import type { CompileOutput, Compiler, ExploitResult, Finding, OracleResult } from '../types';
import type { CompiledContract } from '../evm/sandbox';
import type { ScenarioDefinition } from '../scenarios/definition';
import { detectHeuristic, severityAtLeast } from '../detect/heuristics';
import { formatEth } from '../util/text';

/**
 * Oráculos externos da Akribe: julgam uma correção sem confiar em quem a gerou.
 * - compile: compila com solc 0.8.26;
 * - redetect: o detector heurístico roda de novo (a falha sumiu e nada novo ≥ média apareceu);
 * - exploit: o mesmo ataque é reexecutado na EVM local contra o contrato corrigido;
 * - regression: testes de usuário honesto continuam passando.
 */

const cache = new WeakMap<Compiler, Map<string, Promise<CompileOutput>>>();

/** Compila com memoização por compilador (o loop recompila os mesmos textos). */
export function compileCached(compiler: Compiler, sources: Record<string, string>): Promise<CompileOutput> {
  let perCompiler = cache.get(compiler);
  if (!perCompiler) {
    perCompiler = new Map();
    cache.set(compiler, perCompiler);
  }
  const key = JSON.stringify(sources);
  let pending = perCompiler.get(key);
  if (!pending) {
    pending = compiler.compile(sources);
    perCompiler.set(key, pending);
    pending.catch(() => perCompiler?.delete(key));
  }
  return pending;
}

export interface ReverifyContext {
  compiler: Compiler;
  filename: string;
  /** Cenário com harness; `null` para contratos colados (exploit/regressão ficam `skipped`). */
  definition: ScenarioDefinition | null;
  /** Achados do contrato original, referência do `redetect`. */
  originalFindings: Finding[];
}

export interface OracleRun {
  oracles: OracleResult[];
  /** Resultado do ataque contra a correção (quando há harness e a correção compila). */
  exploit: ExploitResult | null;
}

async function compileAttacker(ctx: ReverifyContext): Promise<CompiledContract | null> {
  const def = ctx.definition;
  if (!def) return null;
  const out = await compileCached(ctx.compiler, { [`${def.attackerContractName}.sol`]: def.scenario.attackerSource });
  const attacker = out.contracts[def.attackerContractName];
  if (!out.ok || !attacker) throw new Error(`O contrato atacante do cenário ${def.scenario.id} não compilou.`);
  return attacker;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Ataque contra o contrato ORIGINAL (iteração 0): prova que o harness reproduz a falha. */
export async function exploitOriginal(ctx: ReverifyContext, source: string): Promise<ExploitResult | null> {
  const def = ctx.definition;
  if (!def) return null;
  const out = await compileCached(ctx.compiler, { [ctx.filename]: source });
  const victim = out.contracts[def.scenario.contractName];
  const attacker = await compileAttacker(ctx);
  if (!out.ok || !victim || !attacker) return null;
  return def.exploit(victim, attacker, 'original');
}

function redetect(ctx: ReverifyContext, source: string, iteration: number): OracleResult {
  const found = detectHeuristic(source);
  const originalSwcs = new Set(ctx.originalFindings.map((f) => f.swcId));
  const persisting = found.filter((f) => originalSwcs.has(f.swcId));
  const introduced = found.filter((f) => !originalSwcs.has(f.swcId) && severityAtLeast(f.severity, 'medium'));
  const llmOnly = ctx.originalFindings.filter((f) => !f.detectors.includes('heuristic')).map((f) => f.id);
  const llmNote = llmOnly.length > 0 ? ` Achados apontados só pela IA (${llmOnly.join(', ')}) não são reavaliados por este oráculo.` : '';
  const describe = (fs: Finding[]) => fs.map((f) => `${f.swcId} (${f.title}, linha ${f.lineStart})`).join('; ');
  const pass = persisting.length === 0 && introduced.length === 0;
  let summary: string;
  if (pass) {
    summary = `Detector heurístico reexecutado: a vulnerabilidade não é mais detectada e nenhum achado novo de severidade média ou maior apareceu.${llmNote}`;
  } else if (persisting.length > 0) {
    summary = `Detector heurístico reexecutado: a vulnerabilidade continua presente — ${describe(persisting)}.${llmNote}`;
  } else {
    summary = `Detector heurístico reexecutado: a correção introduziu achado(s) novo(s) — ${describe(introduced)}.${llmNote}`;
  }
  return {
    iteration,
    oracle: 'redetect',
    status: pass ? 'pass' : 'fail',
    summary,
    details: { detector: 'heuristic', persisting, introduced, llmOnlyNotRechecked: llmOnly },
  };
}

/** Roda os quatro oráculos sobre uma correção, na ordem compile → redetect → exploit → regression. */
export async function runOracles(ctx: ReverifyContext, source: string, iteration: number): Promise<OracleRun> {
  const oracles: OracleResult[] = [];
  const out = await compileCached(ctx.compiler, { [ctx.filename]: source });
  const errors = out.errors.filter((e) => e.severity === 'error');
  oracles.push({
    iteration,
    oracle: 'compile',
    status: out.ok ? 'pass' : 'fail',
    summary: out.ok
      ? `Compila com solc ${await ctx.compiler.version()}${out.errors.length ? ` (${out.errors.length} aviso(s))` : ''}.`
      : `Não compila: ${errors.map((e) => (e.line ? `linha ${e.line}: ${e.message}` : e.message)).slice(0, 3).join(' | ')}`,
    details: { errors: out.errors },
  });

  if (!out.ok) {
    const skip = (oracle: OracleResult['oracle']): OracleResult => ({
      iteration,
      oracle,
      status: 'skipped',
      summary: 'Não executado: a correção não compila.',
      details: { reason: 'compile_failed' },
    });
    oracles.push(skip('redetect'), skip('exploit'), skip('regression'));
    return { oracles, exploit: null };
  }

  oracles.push(redetect(ctx, source, iteration));

  const def = ctx.definition;
  if (!def) {
    const noHarness = (oracle: OracleResult['oracle']): OracleResult => ({
      iteration,
      oracle,
      status: 'skipped',
      summary:
        oracle === 'exploit'
          ? 'Sem harness de exploit para este contrato: o ataque não pôde ser reexecutado (cobertura parcial).'
          : 'Sem testes de regressão para este contrato (cobertura parcial).',
      details: { reason: 'no_harness' },
    });
    oracles.push(noHarness('exploit'), noHarness('regression'));
    return { oracles, exploit: null };
  }

  const victim = out.contracts[def.scenario.contractName];
  if (!victim) {
    const missing = `O contrato ${def.scenario.contractName} não existe na correção: o nome do contrato deve ser preservado.`;
    oracles.push(
      { iteration, oracle: 'exploit', status: 'fail', summary: missing, details: { reason: 'contract_missing' } },
      { iteration, oracle: 'regression', status: 'fail', summary: missing, details: { reason: 'contract_missing' } },
    );
    return { oracles, exploit: null };
  }

  let exploit: ExploitResult | null = null;
  try {
    const attacker = await compileAttacker(ctx);
    if (!attacker) throw new Error('contrato atacante indisponível');
    exploit = await def.exploit(victim, attacker, 'patched');
    const blocked = !exploit.succeeded;
    oracles.push({
      iteration,
      oracle: 'exploit',
      status: blocked ? 'pass' : 'fail',
      summary: blocked
        ? `Ataque reexecutado e bloqueado: ${exploit.victim} manteve ${formatEth(exploit.victimBalanceAfterEth)} e o atacante não lucrou.`
        : `Ataque reexecutado com sucesso: ${exploit.victim} ${formatEth(exploit.victimBalanceBeforeEth)} → ${formatEth(exploit.victimBalanceAfterEth)}; atacante lucrou ${formatEth(exploit.attackerProfitEth)}.`,
      details: { exploit },
    });
  } catch (e) {
    oracles.push({ iteration, oracle: 'exploit', status: 'fail', summary: `Falha ao executar o ataque: ${errorText(e)}`, details: {} });
  }

  try {
    const checks = await def.regression(victim);
    const failed = checks.filter((c) => !c.ok);
    oracles.push({
      iteration,
      oracle: 'regression',
      status: failed.length === 0 ? 'pass' : 'fail',
      summary:
        failed.length === 0
          ? `${checks.length}/${checks.length} testes de usuário honesto passaram.`
          : `${failed.length} de ${checks.length} testes de usuário honesto falharam: ${failed.map((c) => `${c.name} (${c.detail})`).join('; ')}.`,
      details: { checks },
    });
  } catch (e) {
    oracles.push({ iteration, oracle: 'regression', status: 'fail', summary: `Falha ao executar a regressão: ${errorText(e)}`, details: {} });
  }
  return { oracles, exploit };
}

/** Aceita se nenhum oráculo falhou e os aplicáveis passaram (`skipped` só por falta de harness). */
export function allApplicablePass(oracles: OracleResult[]): boolean {
  return oracles.every((o) => o.status === 'pass' || (o.status === 'skipped' && o.details?.reason === 'no_harness'));
}
