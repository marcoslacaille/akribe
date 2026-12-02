/** Estado de uma execução, reconstruído a partir do fluxo de AkribeEvent (redutor puro). */
import type {
  AkribeEvent,
  EngineKind,
  Explanation,
  ExploitResult,
  Finding,
  OracleResult,
  Patch,
  Report,
  Stage,
  Verdict,
} from './core';

export type StageStatus = 'idle' | 'running' | 'ok' | 'failed' | 'skipped';
export const STAGES: Stage[] = ['detect', 'explain', 'repair', 'reverify'];

export interface StageState {
  status: StageStatus;
  durationMs: number | null;
  visits: number;
}

export interface LogEntry {
  stage: Stage | null;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface RunState {
  phase: 'idle' | 'running' | 'done' | 'error' | 'aborted';
  runId: string | null;
  engine: EngineKind | null;
  model: string | null;
  contract: { filename: string; sha256: string; lines: number } | null;
  scenarioId: string | null;
  startedAt: string | null;
  stages: Record<Stage, StageState>;
  currentStage: Stage | null;
  findings: Finding[];
  explanations: Record<string, Explanation>;
  patches: Patch[];
  oracles: OracleResult[];
  exploits: Array<{ iteration: number; result: ExploitResult }>;
  logs: LogEntry[];
  verdict: Verdict | null;
  report: Report | null;
  error: string | null;
  events: AkribeEvent[];
  /** Última iteração de correção vista (0 = nenhuma). */
  iteration: number;
  /** Iterações rejeitadas que voltaram como feedback. */
  feedbackCount: number;
}

const freshStages = (): Record<Stage, StageState> => ({
  detect: { status: 'idle', durationMs: null, visits: 0 },
  explain: { status: 'idle', durationMs: null, visits: 0 },
  repair: { status: 'idle', durationMs: null, visits: 0 },
  reverify: { status: 'idle', durationMs: null, visits: 0 },
});

export const initialRunState = (): RunState => ({
  phase: 'idle',
  runId: null,
  engine: null,
  model: null,
  contract: null,
  scenarioId: null,
  startedAt: null,
  stages: freshStages(),
  currentStage: null,
  findings: [],
  explanations: {},
  patches: [],
  oracles: [],
  exploits: [],
  logs: [],
  verdict: null,
  report: null,
  error: null,
  events: [],
  iteration: 0,
  feedbackCount: 0,
});

export type RunAction =
  | { type: 'reset' }
  | { type: 'event'; event: AkribeEvent }
  | { type: 'aborted' }
  | { type: 'failed'; message: string }
  | { type: 'review'; report: Report };

export function runReducer(s: RunState, a: RunAction): RunState {
  switch (a.type) {
    case 'reset':
      return initialRunState();
    case 'aborted':
      return { ...s, phase: s.phase === 'running' ? 'aborted' : s.phase, currentStage: null };
    case 'failed':
      return { ...s, phase: 'error', error: a.message, logs: [...s.logs, { stage: s.currentStage, level: 'error', message: a.message }] };
    case 'review':
      return { ...s, report: a.report };
    case 'event':
      return applyEvent(s, a.event);
  }
}

function applyEvent(s0: RunState, e: AkribeEvent): RunState {
  const s: RunState = { ...s0, events: [...s0.events, e] };
  switch (e.type) {
    case 'run_started':
      return {
        ...initialRunState(),
        events: [e],
        phase: 'running',
        runId: e.runId,
        engine: e.engine,
        model: e.model,
        contract: e.contract,
        scenarioId: e.scenarioId,
        startedAt: e.ts,
      };
    case 'stage_started': {
      const prev = s.stages[e.stage];
      // Voltar a CORRIGIR depois de um REVERIFICAR reprovado = o laço de feedback.
      const loop = e.stage === 'repair' && s.stages.reverify.status === 'failed';
      const stages = { ...s.stages, [e.stage]: { status: 'running', durationMs: prev.durationMs, visits: prev.visits + 1 } } as RunState['stages'];
      if (loop) stages.reverify = { ...stages.reverify, status: 'running' };
      return { ...s, stages, currentStage: e.stage, feedbackCount: s.feedbackCount + (loop ? 1 : 0) };
    }
    case 'stage_finished': {
      const prev = s.stages[e.stage];
      const durationMs = (prev.durationMs ?? 0) + (e.durationMs ?? 0);
      return {
        ...s,
        stages: { ...s.stages, [e.stage]: { ...prev, status: e.status, durationMs } },
        currentStage: s.currentStage === e.stage ? null : s.currentStage,
      };
    }
    case 'log':
      return { ...s, logs: [...s.logs, { stage: e.stage, level: e.level, message: e.message }] };
    case 'finding':
      return { ...s, findings: [...s.findings.filter((f) => f.id !== e.finding.id), e.finding] };
    case 'explanation':
      return { ...s, explanations: { ...s.explanations, [e.findingId]: e.explanation } };
    case 'patch':
      return { ...s, patches: [...s.patches.filter((p) => p.iteration !== e.patch.iteration), e.patch], iteration: Math.max(s.iteration, e.patch.iteration) };
    case 'oracle_result':
      return {
        ...s,
        oracles: [...s.oracles.filter((o) => !(o.iteration === e.result.iteration && o.oracle === e.result.oracle)), e.result],
      };
    case 'exploit_run':
      return {
        ...s,
        exploits: [...s.exploits.filter((x) => !(x.iteration === e.iteration && x.result.target === e.result.target)), { iteration: e.iteration, result: e.result }],
      };
    case 'run_finished': {
      const stages = { ...s.stages };
      for (const st of Object.keys(stages) as Stage[]) {
        if (stages[st].status === 'running') stages[st] = { ...stages[st], status: 'ok' };
      }
      return { ...s, phase: 'done', verdict: e.verdict, report: e.report, stages, currentStage: null };
    }
    case 'error':
      return { ...s, phase: 'error', error: e.message, logs: [...s.logs, { stage: s.currentStage, level: 'error', message: e.message }] };
  }
}

/** Reconstrói o estado de uma lista de eventos (útil para importar execuções). */
export function stateFromEvents(events: AkribeEvent[]): RunState {
  return events.reduce((st, ev) => applyEvent(st, ev), initialRunState());
}
