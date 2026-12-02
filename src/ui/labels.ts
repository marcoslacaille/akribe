/** Rótulos PT-BR e formatação compartilhados pela interface. */
import type { CandidatePatch, EngineKind, OracleId, OracleStatus, Severity, Stage, Verdict } from './core';

export const STAGE_LABEL: Record<Stage, string> = {
  detect: 'Detectar',
  explain: 'Explicar',
  repair: 'Corrigir',
  reverify: 'Reverificar',
};

export const STAGE_HINT: Record<Stage, string> = {
  detect: 'IA + detector heurístico localizam a falha (SWC, severidade, linhas).',
  explain: 'Causa-raiz, cenário de ataque passo a passo e estratégia de correção.',
  repair: 'Patch mínimo que preserva o nome do contrato e a interface pública.',
  reverify: 'Oráculos externos julgam o patch; o mesmo ataque é reexecutado.',
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Crítica',
  high: 'Alta',
  medium: 'Média',
  low: 'Baixa',
};

export const ORACLE_LABEL: Record<OracleId, string> = {
  compile: 'Compila',
  redetect: 'Redetecção',
  exploit: 'Ataque reexecutado',
  regression: 'Regressão',
};

export const ORACLE_SHORT: Record<OracleId, string> = {
  compile: 'Compila',
  redetect: 'Redetecção',
  exploit: 'Ataque',
  regression: 'Regressão',
};

export const ORACLE_HINT: Record<OracleId, string> = {
  compile: 'O código corrigido precisa compilar com solc 0.8.26.',
  redetect: 'Os detectores rodam de novo: a falha sumiu e nada novo ≥ média apareceu.',
  exploit: 'O mesmo ataque é reexecutado na EVM local: no corrigido ele falha e a vítima fica intacta.',
  regression: 'Testes de usuário honesto (depositar, sacar, transferir) continuam passando.',
};

export const ORACLES: OracleId[] = ['compile', 'redetect', 'exploit', 'regression'];

export const ORACLE_STATUS_LABEL: Record<OracleStatus, string> = {
  pass: 'passou',
  fail: 'falhou',
  skipped: 'não executado',
};

export const VERDICT_LABEL: Record<Verdict, string> = {
  reverified: 'Reverificado',
  not_reverified: 'Não reverificado',
  no_findings: 'Nenhuma vulnerabilidade encontrada',
  needs_human: 'Requer análise humana',
};

export const VERDICT_HINT: Record<Verdict, string> = {
  reverified: 'Passou em todos os oráculos aplicáveis. Falta a aprovação do auditor humano.',
  not_reverified: 'Nenhuma tentativa passou em todos os oráculos dentro do limite de iterações. Não use a correção sem revisão.',
  no_findings: 'Os detectores não encontraram falhas conhecidas. Isso não prova ausência de falhas.',
  needs_human: 'A cobertura automática é parcial; um auditor precisa avaliar a correção.',
};

export function engineLabel(engine: EngineKind | null | undefined, model?: string | null, models?: Array<{ id: string; label: string }>): string {
  switch (engine) {
    case 'llm': {
      const m = (models?.find((x) => x.id === model)?.label ?? model ?? 'modelo').replace(/\s*\(.*\)\s*$/, '');
      return `IA: ${m.startsWith('Claude') ? m : `Claude ${m}`}`;
    }
    case 'offline':
      return 'Análise local';
    case 'demo':
      return 'Simulação';
    case 'replay':
      return 'Reprodução de execução gravada';
    default:
      return 'Nenhum motor';
  }
}

export const KIND_LABEL: Record<CandidatePatch['kind'], string> = {
  correct: 'Correta',
  camouflaged: 'Camuflada',
  breaks_functionality: 'Quebra funcionalidade',
  does_not_compile: 'Não compila',
  unchanged: 'Sem alteração',
};


const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const nf = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
export const fmtPct = (v: number) => `${nf1.format(v)}%`;
export const fmtNum = (v: number) => nf.format(v);
export const fmtEth = (v: number) => `${nf.format(v)} ETH`;
export const fmtMs = (ms: number | null) => (ms == null ? '' : ms < 1000 ? `${Math.round(ms)} ms` : `${nf1.format(ms / 1000)} s`);
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' }) : '';

export function downloadText(filename: string, text: string, mime = 'application/json') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
