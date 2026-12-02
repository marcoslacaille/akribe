import type {
  AkribeEvent,
  CandidatePatch,
  EngineKind,
  ExploitResult,
  Explanation,
  Finding,
  OracleResult,
  Patch,
  PipelineOptions,
  Stage,
  Verdict,
} from './types';
import { detectHeuristic, severityAtLeast } from './detect/heuristics';
import { explainOffline } from './explain/offline';
import { repairWithTemplates } from './repair/templates';
import { allApplicablePass, compileCached, exploitOriginal, runOracles, type ReverifyContext } from './reverify/oracles';
import { buildReport } from './report';
import { getDefinition } from './scenarios';
import { countLines, newRunId, sha256Hex, unifiedDiff } from './util/text';

/** Ordem das tentativas no motor `demo`: cada oráculo rejeita algo antes da correção certa. */
const DEMO_ORDER: CandidatePatch['kind'][] = ['breaks_functionality', 'camouflaged', 'correct'];

type RunEngine = Exclude<EngineKind, 'replay'>;

/** Ordena os achados por gravidade (mais grave primeiro) e linha, e numera F1, F2… */
function rankFindings(found: Finding[]): Finding[] {
  const rank = (sev: Finding['severity']) => (severityAtLeast(sev, 'critical') ? 3 : severityAtLeast(sev, 'high') ? 2 : severityAtLeast(sev, 'medium') ? 1 : 0);
  return [...found].sort((a, b) => rank(b.severity) - rank(a.severity) || a.lineStart - b.lineStart).map((f, i) => ({ ...f, id: `F${i + 1}` }));
}

class Cancelled extends Error {}

/**
 * Executa o loop Akribe (detectar → explicar → corrigir ⇄ reverificar → laudo) emitindo eventos na ordem do contrato:
 * `run_started`; por degrau `stage_started`…`stage_finished`; CORRIGIR e REVERIFICAR se alternam a cada iteração
 * (`patch` → `exploit_run` original na 1ª iteração → `oracle_result`×4 → `exploit_run` corrigido); `run_finished`.
 * Falhas da IA viram avisos (`log` warn) e o passo cai para o caminho offline; o loop nunca é interrompido por elas.
 */
export async function* runPipeline(opts: PipelineOptions): AsyncGenerator<AkribeEvent> {
  try {
    yield* run(opts);
  } catch (e) {
    if (e instanceof Cancelled) {
      yield { type: 'error', message: 'Execução cancelada.' };
    } else {
      yield { type: 'error', message: `Falha inesperada na execução: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
}

async function* run(opts: PipelineOptions): AsyncGenerator<AkribeEvent> {
  if (opts.engine === 'replay') {
    yield { type: 'error', message: 'O motor "replay" reproduz uma execução gravada: use replayEvents() com os eventos exportados.' };
    return;
  }
  const checkAbort = () => {
    if (opts.signal?.aborted) throw new Cancelled();
  };
  const definition = getDefinition(opts.scenarioId) ?? null;
  const scenario = definition?.scenario ?? null;
  const source = opts.source;
  const filename = opts.filename ?? scenario?.filename ?? 'Contrato.sol';
  const maxIterations = Math.max(1, Math.floor(opts.maxIterations ?? 3));
  const notes: string[] = [];
  if (opts.scenarioId && !scenario) notes.push(`Cenário "${opts.scenarioId}" desconhecido: exploit e regressão ficam sem harness.`);

  let engine: RunEngine;
  if (opts.engine === 'demo' && !scenario) {
    engine = 'offline';
    notes.push('A simulação precisa de um cenário com propostas pré-definidas: a execução segue na análise local.');
  } else {
    engine = opts.engine === 'demo' ? 'demo' : 'offline';
  }

  const runId = newRunId();
  const startedAt = new Date().toISOString();
  yield {
    type: 'run_started',
    runId,
    engine,
    model: null,
    contract: { filename, sha256: await sha256Hex(source), lines: countLines(source) },
    scenarioId: scenario?.id ?? null,
    ts: startedAt,
  };
  for (const message of notes) yield { type: 'log', stage: null, level: 'warn', message };

  let stageStart = 0;
  const startStage = (stage: Stage): AkribeEvent => {
    stageStart = Date.now();
    return { type: 'stage_started', stage };
  };
  const finishStage = (stage: Stage, status: 'ok' | 'failed' | 'skipped'): AkribeEvent => ({
    type: 'stage_finished',
    stage,
    status,
    durationMs: Date.now() - stageStart,
  });
  const log = (stage: Stage | null, level: 'info' | 'warn', message: string): AkribeEvent => ({ type: 'log', stage, level, message });

  // 1. DETECTAR — detector heurístico sempre; IA quando houver chave.
  checkAbort();
  yield startStage('detect');
  const original = await compileCached(opts.compiler, { [filename]: source });
  if (!original.ok) {
    const first = original.errors.find((e) => e.severity === 'error');
    yield log('detect', 'warn', `O contrato original não compila${first ? ` (${first.line ? `linha ${first.line}: ` : ''}${first.message})` : ''}.`);
  }
  const heuristic = detectHeuristic(source);
  yield log('detect', 'info', `Detector heurístico: ${heuristic.length} achado(s).`);
  const findings = rankFindings(heuristic);
  for (const finding of findings) yield { type: 'finding', finding };
  yield finishStage('detect', 'ok');

  const explanations: Record<string, Explanation> = {};
  const oracles: OracleResult[] = [];
  const exploitRuns: Array<{ iteration: number; result: ExploitResult }> = [];
  let accepted: Patch | null = null;
  let lastPatch: Patch | null = null;
  let iterations = 0;

  if (findings.length === 0) {
    for (const stage of ['explain', 'repair', 'reverify'] as const) {
      yield startStage(stage);
      yield finishStage(stage, 'skipped');
    }
  } else {
    // 2. EXPLICAR
    checkAbort();
    yield startStage('explain');
    for (const finding of findings) {
      explanations[finding.id] ??= explainOffline(finding);
      yield { type: 'explanation', findingId: finding.id, explanation: explanations[finding.id] };
    }
    yield finishStage('explain', 'ok');

    // 3 ⇄ 4. CORRIGIR e REVERIFICAR, em laço, com o veredito dos oráculos como feedback.
    const ctx: ReverifyContext = { compiler: opts.compiler, filename, definition, originalFindings: findings };
    let previous: { source: string; failures: OracleResult[] } | undefined;
    const templatePatches = new Set<string>();

    const templatePatch = (base: string, targets: Finding[]): { source: string; rationale: string } | null => {
      const repaired = repairWithTemplates(base, targets);
      if (repaired.applied.length === 0 || templatePatches.has(repaired.source)) return null;
      templatePatches.add(repaired.source);
      const skipped = repaired.skipped.length ? ` Sem template para: ${repaired.skipped.map((f) => f.id).join(', ')}.` : '';
      return { source: repaired.source, rationale: `Correção por template (sem IA): ${repaired.applied.join(' ')}${skipped}` };
    };

    for (let iteration = 1; iteration <= maxIterations; iteration++) {
      checkAbort();
      yield startStage('repair');
      let attempt: { source: string; rationale: string; generator: Patch['generator']; candidateId?: string } | null = null;
      if (engine === 'demo' && scenario) {
        const kind = DEMO_ORDER[iteration - 1];
        const cand = scenario.candidates.find((c) => c.kind === kind);
        if (cand) attempt = { source: cand.source, rationale: cand.description, generator: 'candidate', candidateId: cand.id };
        else yield log('repair', 'warn', 'Não há mais candidatos pré-definidos para tentar.');
      } else {
        const base = previous?.source ?? source;
        const t = templatePatch(base, previous ? detectHeuristic(base) : findings);
        if (t) attempt = { ...t, generator: 'template' };
      }
      if (!attempt) {
        if (engine !== 'demo') yield log('repair', 'warn', 'Nenhuma nova correção pôde ser gerada.');
        yield finishStage('repair', 'failed');
        break;
      }
      const patch: Patch = {
        iteration,
        source: attempt.source,
        diff: unifiedDiff(filename, source, attempt.source),
        rationale: attempt.rationale,
        generator: attempt.generator,
        ...(attempt.candidateId ? { candidateId: attempt.candidateId } : {}),
      };
      lastPatch = patch;
      iterations = iteration;
      yield { type: 'patch', patch };
      yield finishStage('repair', 'ok');

      checkAbort();
      yield startStage('reverify');
      if (iteration === 1) {
        const before = await exploitOriginal(ctx, source);
        if (before) {
          exploitRuns.push({ iteration: 0, result: before });
          yield { type: 'exploit_run', iteration: 0, result: before };
        } else {
          yield log('reverify', 'info', 'Sem harness de exploit para este contrato: o ataque não será reexecutado (cobertura parcial).');
        }
      }
      const result = await runOracles(ctx, patch.source, iteration);
      for (const r of result.oracles) {
        oracles.push(r);
        yield { type: 'oracle_result', result: r };
      }
      if (result.exploit) {
        exploitRuns.push({ iteration, result: result.exploit });
        yield { type: 'exploit_run', iteration, result: result.exploit };
      }
      const passed = allApplicablePass(result.oracles);
      yield finishStage('reverify', passed ? 'ok' : 'failed');
      if (passed) {
        accepted = patch;
        break;
      }
      const failures = result.oracles.filter((o) => o.status === 'fail');
      previous = { source: patch.source, failures };
      if (iteration < maxIterations) {
        yield log(
          'reverify',
          'info',
          `Iteração ${iteration} rejeitada (${failures.map((o) => o.oracle).join(', ')}): o veredito volta como feedback para a próxima tentativa.`,
        );
      }
    }
  }

  let verdict: Verdict;
  if (findings.length === 0) verdict = 'no_findings';
  else if (!accepted) verdict = 'not_reverified';
  else verdict = definition ? 'reverified' : 'needs_human';

  const report = await buildReport({
    runId,
    createdAt: startedAt,
    engine,
    model: null,
    filename,
    sourceOriginal: source,
    scenarioId: scenario?.id ?? null,
    findings,
    explanations,
    patch: accepted ?? lastPatch,
    accepted: accepted !== null,
    iterations,
    oracles,
    exploitRuns,
    coverage: { exploitHarness: definition !== null, regressionHarness: definition !== null },
    aiFallbacks: [],
    verdict,
  });
  yield { type: 'run_finished', verdict, report };
}
