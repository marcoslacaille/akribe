import { version as AKRIBE_VERSION } from '../../package.json';
import type {
  EngineKind,
  ExploitResult,
  Explanation,
  Finding,
  OracleResult,
  Patch,
  Report,
  Severity,
  Stage,
  Verdict,
} from './types';
import { AKRIBE_LOGO_SVG } from './brand';
import { formatEth, sha256Hex } from './util/text';

export interface ReportInput {
  runId: string;
  createdAt: string;
  engine: EngineKind;
  model: string | null;
  filename: string;
  sourceOriginal: string;
  scenarioId: string | null;
  findings: Finding[];
  explanations: Record<string, Explanation>;
  /** Correção aceita ou, se nenhuma passou, a última tentativa. */
  patch: Patch | null;
  accepted: boolean;
  iterations: number;
  oracles: OracleResult[];
  exploitRuns: Array<{ iteration: number; result: ExploitResult }>;
  coverage: Report['coverage'];
  /** Degraus em que a IA falhou e o caminho offline foi usado. */
  aiFallbacks?: Stage[];
  verdict: Verdict;
}

export async function buildReport(input: ReportInput): Promise<Report> {
  const sourcePatched = input.patch?.source ?? null;
  return {
    runId: input.runId,
    createdAt: input.createdAt,
    tool: { name: 'akribe', version: AKRIBE_VERSION },
    engine: input.engine,
    model: input.model,
    contract: {
      filename: input.filename,
      sha256Original: await sha256Hex(input.sourceOriginal),
      sha256Patched: sourcePatched === null ? null : await sha256Hex(sourcePatched),
      sourceOriginal: input.sourceOriginal,
      sourcePatched,
    },
    scenarioId: input.scenarioId,
    findings: input.findings,
    explanations: input.explanations,
    patch: input.patch,
    iterations: input.iterations,
    oracles: input.oracles,
    exploitRuns: input.exploitRuns,
    ladder: {
      detect: true,
      explain: Object.keys(input.explanations).length > 0,
      repair: input.patch !== null,
      reverify: input.verdict === 'reverified',
    },
    coverage: input.coverage,
    aiFallbacks: input.aiFallbacks ?? [],
    verdict: input.verdict,
    humanReview: { required: true, status: 'pending', auditor: null, notes: null, ts: null },
  };
}

/** Registra a decisão do auditor humano (a correção só deve ser aplicada após aprovação). */
export function applyReview(
  report: Report,
  r: { auditor: string; decision: 'approved' | 'rejected'; notes?: string },
): Report {
  const auditor = r.auditor.trim();
  if (!auditor) throw new Error('Informe o nome do auditor responsável pela revisão.');
  return {
    ...report,
    humanReview: {
      required: true,
      status: r.decision,
      auditor,
      notes: r.notes?.trim() ? r.notes.trim() : null,
      ts: new Date().toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Laudo HTML autocontido
// ---------------------------------------------------------------------------------------------------------------

const ENGINE_LABELS: Record<EngineKind, string> = {
  llm: 'IA (Claude, com a chave do usuário)',
  offline: 'Análise local — detector heurístico + correções por template, no navegador',
  demo: 'Simulação (propostas de correção pré-definidas que simulam a IA)',
  replay: 'Reprodução de execução gravada',
};

const GENERATOR_LABELS: Record<Patch['generator'], string> = {
  llm: 'gerada pela IA',
  template: 'gerada por template (sem IA)',
  candidate: 'proposta simulada da IA (pré-definida)',
};

const VERDICTS: Record<Verdict, { label: string; tone: string; text: string }> = {
  reverified: {
    label: '✓ Reverificado',
    tone: 'ok',
    text:
      'A correção passou em todos os oráculos: compila, o detector não acusa mais a falha, o mesmo ataque falhou na ' +
      'EVM local e os testes de usuário honesto continuam passando.',
  },
  not_reverified: {
    label: '✗ Não reverificado',
    tone: 'bad',
    text: 'Nenhuma tentativa de correção passou em todos os oráculos. A última tentativa não deve ser aplicada.',
  },
  no_findings: {
    label: 'Sem achados',
    tone: 'neutral',
    text: 'Os detectores não encontraram vulnerabilidades. Ausência de achados não é prova de segurança.',
  },
  needs_human: {
    label: 'Requer revisão humana',
    tone: 'warn',
    text:
      'A correção compila e o detector não acusa mais a falha, mas não havia harness de ataque e de regressão para ' +
      'este contrato (cobertura parcial): o ataque não foi reexecutado.',
  },
};

const SEVERITY_LABELS: Record<Severity, string> = { critical: 'Crítica', high: 'Alta', medium: 'Média', low: 'Baixa' };
const STAGE_LABELS: Record<Stage, string> = { detect: 'Detectar', explain: 'Explicar', repair: 'Corrigir', reverify: 'Reverificar' };
const ORACLE_LABELS: Record<OracleResult['oracle'], string> = {
  compile: 'Compilação',
  redetect: 'Redetecção',
  exploit: 'Ataque reexecutado',
  regression: 'Regressão',
};
const STATUS_LABELS: Record<OracleResult['status'], string> = { pass: 'passou', fail: 'falhou', skipped: 'não executado' };
const REVIEW_LABELS = { pending: 'Pendente', approved: 'Aprovada', rejected: 'Rejeitada' } as const;

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function dateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${d.toLocaleString('pt-BR', { timeZone: 'UTC' })} UTC`;
}

function row(label: string, value: string): string {
  return `<tr><th>${esc(label)}</th><td>${value}</td></tr>`;
}

function renderDiff(diff: string): string {
  const lines = diff
    .split('\n')
    .filter((l) => !/^(={3,}|Index:)/.test(l))
    .map((l) => {
      const cls = l.startsWith('+++') || l.startsWith('---') ? 'meta' : l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : '';
      return `<span class="${cls}">${esc(l) || ' '}</span>`;
    });
  return `<pre class="diff">${lines.join('\n')}</pre>`;
}

function renderExploit(title: string, r: ExploitResult | undefined): string {
  if (!r) return `<div class="card"><h3>${esc(title)}</h3><p class="muted">Não executado.</p></div>`;
  const tone = r.succeeded ? 'bad' : 'ok';
  return `<div class="card ${tone}">
  <h3>${esc(title)}</h3>
  <p class="big">${esc(r.victim)}: ${esc(formatEth(r.victimBalanceBeforeEth))} → <strong>${esc(formatEth(r.victimBalanceAfterEth))}</strong></p>
  <p>${r.succeeded ? `Ataque bem-sucedido — lucro do atacante: <strong>${esc(formatEth(r.attackerProfitEth))}</strong>` : `Ataque bloqueado${r.reverted ? ' (transação revertida)' : ''} — o atacante não lucrou.`}</p>
  <ol class="log">${r.log.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
</div>`;
}

const STYLE = `
:root{--navy:#0F2A44;--teal:#14A39A;--bg:#F4F7FA;--muted:#5B6B7B;--line:#E3E8EE;--red:#D64545;--amber:#E0A100}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--navy);font:15px/1.55 Inter,'Helvetica Neue',Helvetica,Arial,sans-serif}
main{max-width:980px;margin:0 auto;padding:32px 24px 48px}
header{display:flex;align-items:center;gap:24px;border-bottom:3px solid var(--navy);padding-bottom:16px}
header svg{width:150px;height:auto;flex:none}
h1{margin:0;font-size:28px;font-weight:700}
h2{font-size:19px;font-weight:700;margin:32px 0 12px;padding-bottom:6px;border-bottom:1px solid var(--line)}
h3{margin:0 0 8px;font-size:16px}
.tag{margin:4px 0 0;color:var(--teal);font-weight:700;letter-spacing:.02em}
.muted{color:var(--muted)}
section{background:#fff;border:1px solid var(--line);border-radius:10px;padding:4px 20px 18px;margin-top:20px}
.verdict{display:flex;gap:18px;align-items:center;padding:18px 20px}
.badge{font-weight:700;font-size:20px;padding:10px 16px;border-radius:8px;color:#fff;white-space:nowrap}
.ok .badge,.badge.ok{background:var(--teal)}.bad .badge,.badge.bad{background:var(--red)}
.warn .badge{background:var(--amber)}.neutral .badge{background:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.kv th{width:200px;color:var(--muted);font-weight:600}
code,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;word-break:break-all}
.ladder{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.step{border:1px solid var(--line);border-radius:8px;padding:10px;text-align:center;font-weight:700}
.step.done{border-color:var(--teal);color:var(--teal)}.step.todo{color:var(--muted)}
.pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:700;color:#fff}
.pill.pass{background:var(--teal)}.pill.fail{background:var(--red)}.pill.skipped{background:var(--muted)}
.sev-critical,.sev-high{color:var(--red);font-weight:700}.sev-medium{color:var(--amber);font-weight:700}
pre.diff{background:#0F2A44;color:#E3E8EE;padding:14px;border-radius:8px;overflow:auto;font-size:12.5px;line-height:1.45}
pre.diff .add{color:#7EE0D6;display:block;background:rgba(20,163,154,.18)}
pre.diff .del{color:#FFB3B3;display:block;background:rgba(214,69,69,.2)}
pre.diff .hunk{color:#9FB3C8}pre.diff .meta{color:#9FB3C8}
.cards{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.card{border:1px solid var(--line);border-radius:8px;padding:14px;border-top:4px solid var(--muted)}
.card.bad{border-top-color:var(--red)}.card.ok{border-top-color:var(--teal)}
.big{font-size:18px;margin:4px 0}.log{padding-left:18px;color:var(--muted);font-size:13px}
.explain{border-left:3px solid var(--teal);padding-left:14px;margin:14px 0}
footer{margin-top:32px;text-align:center;color:var(--muted);font-size:13px}
footer strong{color:var(--navy)}
@media (max-width:700px){.cards,.ladder{grid-template-columns:1fr}.kv th{width:auto}}
@media print{body{background:#fff}section{break-inside:avoid}}
`;

/** Gera o Laudo de Reverificação em HTML autocontido (marca em SVG inline; o JSON do laudo vai embutido). */
export function renderReportHtml(report: Report): string {
  const v = VERDICTS[report.verdict];
  const original = report.exploitRuns.find((e) => e.result.target === 'original')?.result;
  const patchedRuns = report.exploitRuns.filter((e) => e.result.target === 'patched');
  const patched = patchedRuns[patchedRuns.length - 1]?.result;
  const coverage =
    report.coverage.exploitHarness && report.coverage.regressionHarness
      ? 'Completa (ataque e regressão reexecutados)'
      : 'Parcial — sem harness de ataque/regressão para este contrato';

  const identification = [
    row('Execução', `<span class="mono">${esc(report.runId)}</span>`),
    row('Data/hora', esc(dateTime(report.createdAt))),
    row('Motor', esc(ENGINE_LABELS[report.engine])),
    row('Modelo', esc(report.model ?? '—')),
    ...(report.aiFallbacks?.length
      ? [row('IA indisponível', esc(`${report.aiFallbacks.map((s) => STAGE_LABELS[s]).join(', ')} — estes degraus usaram o caminho offline (sem IA)`))]
      : []),
    row('Arquivo', `<span class="mono">${esc(report.contract.filename)}</span>`),
    row('SHA-256 original', `<span class="mono">${esc(report.contract.sha256Original)}</span>`),
    row('SHA-256 corrigido', `<span class="mono">${esc(report.contract.sha256Patched ?? '—')}</span>`),
    row('Cenário', esc(report.scenarioId ?? 'contrato do usuário')),
    row('Iterações', esc(report.iterations)),
    row('Cobertura', esc(coverage)),
    row('Ferramenta', esc(`${report.tool.name} ${report.tool.version} · solc 0.8.26 · EVM local (@ethereumjs/evm)`)),
  ].join('');

  const ladder = (Object.keys(STAGE_LABELS) as Stage[])
    .map((s) => `<div class="step ${report.ladder[s] ? 'done' : 'todo'}">${report.ladder[s] ? '✓' : '—'} ${esc(STAGE_LABELS[s])}</div>`)
    .join('');

  const findings = report.findings.length
    ? `<table><thead><tr><th>ID</th><th>SWC</th><th>Achado</th><th>Severidade</th><th>Linhas</th><th>Detectores</th><th>Confiança</th></tr></thead><tbody>${report.findings
        .map(
          (f) =>
            `<tr><td>${esc(f.id)}</td><td>${esc(f.swcId)}</td><td>${esc(f.title)}</td><td class="sev-${f.severity}">${esc(SEVERITY_LABELS[f.severity])}</td><td>${f.lineStart}–${f.lineEnd}</td><td>${esc(f.detectors.map((d) => (d === 'llm' ? 'IA' : 'heurístico')).join(' + '))}</td><td>${Math.round(f.confidence * 100)}%</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="muted">Nenhum achado.</p>';

  const explanations = report.findings
    .filter((f) => report.explanations[f.id])
    .map((f) => {
      const e = report.explanations[f.id];
      return `<div class="explain"><h3>${esc(f.id)} — ${esc(f.title)}</h3>
<p>${esc(e.summary)}</p>
<p><strong>Causa-raiz.</strong> ${esc(e.rootCause)}</p>
${e.attackScenario.length ? `<p><strong>Cenário de ataque.</strong></p><ol>${e.attackScenario.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
<p><strong>Estratégia de correção.</strong> ${esc(e.fixStrategy)}</p>
<p class="muted">Referências: ${esc(e.references.join(' · '))}</p></div>`;
    })
    .join('');

  const patch = report.patch
    ? `<p><strong>Correção ${esc(GENERATOR_LABELS[report.patch.generator])}</strong> · iteração ${report.patch.iteration}${
        report.verdict === 'reverified'
          ? ' · <span class="pill pass">aceita</span>'
          : report.verdict === 'needs_human'
            ? ' · <span class="pill skipped">aceita com cobertura parcial</span>'
            : ' · <span class="pill fail">não aceita</span>'
      }</p>
<p>${esc(report.patch.rationale)}</p>${renderDiff(report.patch.diff)}`
    : '<p class="muted">Nenhuma correção foi gerada.</p>';

  const oracles = report.oracles.length
    ? `<table><thead><tr><th>Iteração</th><th>Oráculo</th><th>Resultado</th><th>Evidência</th></tr></thead><tbody>${report.oracles
        .map(
          (o) =>
            `<tr><td>${o.iteration}</td><td>${esc(ORACLE_LABELS[o.oracle])}</td><td><span class="pill ${o.status}">${esc(STATUS_LABELS[o.status])}</span></td><td>${esc(o.summary)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="muted">Nenhum oráculo foi executado.</p>';

  const review = report.humanReview;
  const reviewHtml = `<table class="kv">${[
    row('Situação', esc(REVIEW_LABELS[review.status])),
    row('Auditor', esc(review.auditor ?? '—')),
    row('Observações', esc(review.notes ?? '—')),
    row('Data/hora', esc(dateTime(review.ts))),
  ].join('')}</table>${review.status === 'pending' ? '<p class="muted">A correção só deve ser aplicada após a aprovação de um auditor humano nomeado.</p>' : ''}`;

  const json = JSON.stringify(report).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Laudo de Reverificação — ${esc(report.contract.filename)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header>${AKRIBE_LOGO_SVG}<div><h1>Laudo de Reverificação</h1><p class="tag">Detecta. Explica. Corrige. Reverifica.</p></div></header>
<section class="verdict ${v.tone}"><span class="badge">${esc(v.label)}</span><p>${esc(v.text)}</p></section>
<section><h2>Identificação</h2><table class="kv">${identification}</table></section>
<section><h2>Escada de maturidade</h2><div class="ladder">${ladder}</div></section>
<section><h2>Achados</h2>${findings}</section>
${explanations ? `<section><h2>Explicações</h2>${explanations}</section>` : ''}
<section><h2>Correção</h2>${patch}</section>
<section><h2>Ataque antes e depois</h2><div class="cards">${renderExploit('Contrato original', original)}${renderExploit('Contrato corrigido', patched)}</div></section>
<section><h2>Oráculos por iteração</h2>${oracles}</section>
<section><h2>Revisão humana</h2>${reviewHtml}</section>
<footer><p><strong>Não basta achar a falha. É preciso provar que ela sumiu.</strong></p>
<p>Gerado por ${esc(report.tool.name)} ${esc(report.tool.version)} em ${esc(dateTime(report.createdAt))}. Os hashes SHA-256 identificam exatamente o código avaliado.</p></footer>
</main>
<script type="application/json" id="akribe-laudo">${json}</script>
</body>
</html>
`;
}
