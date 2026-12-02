/**
 * Contrato público do núcleo da Akribe (src/core) consumido pela interface (src/ui, src/pages).
 */

/** Os quatro degraus da escada de maturidade funcional. */
export type Stage = 'detect' | 'explain' | 'repair' | 'reverify';

export type Severity = 'critical' | 'high' | 'medium' | 'low';

/**
 * Motor que gerou a execução.
 * - `llm`: Claude via API, com a chave do próprio usuário (BYOK).
 * - `offline`: detector heurístico + correções por template, sem rede (NÃO é IA; rotular assim).
 * - `demo`: demonstração guiada — as tentativas de correção são os candidatos pré-definidos do cenário
 *   (rotular como "candidatos pré-definidos"); útil para mostrar o loop de reverificação ao vivo.
 * - `replay`: reprodução de uma execução gravada anteriormente (ex.: execução real com Claude).
 */
export type EngineKind = 'llm' | 'offline' | 'demo' | 'replay';

/** Oráculos externos que julgam uma correção. */
export type OracleId = 'compile' | 'redetect' | 'exploit' | 'regression';
export type OracleStatus = 'pass' | 'fail' | 'skipped';

export type Verdict = 'reverified' | 'not_reverified' | 'no_findings' | 'needs_human';

export interface Finding {
  id: string; // "F1", "F2"…
  swcId: string; // "SWC-107"
  title: string; // PT-BR, ex.: "Reentrância em withdraw()"
  severity: Severity;
  functionName: string | null;
  lineStart: number; // 1-based
  lineEnd: number;
  snippet: string;
  detectors: Array<'llm' | 'heuristic'>;
  confidence: number; // 0..1
}

export interface Explanation {
  summary: string;
  rootCause: string;
  attackScenario: string[]; // passos
  fixStrategy: string;
  references: string[]; // ex.: ["SWC-107", "The DAO (2016)"]
}

export interface Patch {
  iteration: number; // 1-based
  source: string; // código completo corrigido
  diff: string; // unified diff original → corrigido
  rationale: string;
  generator: 'llm' | 'template' | 'candidate';
  candidateId?: string; // quando generator === 'candidate'
}

export interface ExploitResult {
  target: 'original' | 'patched';
  succeeded: boolean; // o atacante lucrou / atingiu o objetivo
  reverted: boolean; // a transação de ataque reverteu
  victim: string; // nome do contrato vítima
  victimBalanceBeforeEth: number;
  victimBalanceAfterEth: number;
  attackerProfitEth: number;
  log: string[]; // passos legíveis (PT-BR)
}

export interface OracleResult {
  iteration: number; // 0 = contrato original
  oracle: OracleId;
  status: OracleStatus;
  summary: string; // PT-BR
  details?: Record<string, unknown>;
}

export type AkribeEvent =
  | {
      type: 'run_started';
      runId: string;
      engine: EngineKind;
      model: string | null;
      contract: { filename: string; sha256: string; lines: number };
      scenarioId: string | null;
      ts: string; // ISO-8601
    }
  | { type: 'stage_started'; stage: Stage }
  | { type: 'log'; stage: Stage | null; level: 'info' | 'warn'; message: string }
  | { type: 'finding'; finding: Finding }
  | { type: 'explanation'; findingId: string; explanation: Explanation }
  | { type: 'patch'; patch: Patch }
  | { type: 'exploit_run'; iteration: number; result: ExploitResult }
  | { type: 'oracle_result'; result: OracleResult }
  | { type: 'stage_finished'; stage: Stage; status: 'ok' | 'failed' | 'skipped'; durationMs: number }
  | { type: 'run_finished'; verdict: Verdict; report: Report }
  | { type: 'error'; message: string };

export interface HumanReview {
  required: true;
  status: 'pending' | 'approved' | 'rejected';
  auditor: string | null;
  notes: string | null;
  ts: string | null;
}

export interface Report {
  runId: string;
  createdAt: string;
  tool: { name: 'akribe'; version: string };
  engine: EngineKind;
  model: string | null;
  contract: {
    filename: string;
    sha256Original: string;
    sha256Patched: string | null;
    sourceOriginal: string;
    sourcePatched: string | null;
  };
  scenarioId: string | null;
  findings: Finding[];
  explanations: Record<string, Explanation>;
  patch: Patch | null; // correção aceita (ou a última tentativa, se não reverificada)
  iterations: number;
  oracles: OracleResult[];
  exploitRuns: Array<{ iteration: number; result: ExploitResult }>;
  ladder: Record<Stage, boolean>;
  coverage: { exploitHarness: boolean; regressionHarness: boolean }; // false = cobertura parcial
  /** Degraus em que a IA (motor `llm`) falhou e o caminho offline foi usado. Vazio = IA respondeu em todos. */
  aiFallbacks: Stage[];
  verdict: Verdict;
  humanReview: HumanReview;
}

/** Correção candidata usada pelo motor `demo`. */
export interface CandidatePatch {
  id: string;
  label: string; // PT-BR curto, ex.: "Correção CEI + trava"
  kind: 'correct' | 'camouflaged' | 'breaks_functionality' | 'does_not_compile' | 'unchanged';
  description: string; // PT-BR: o que a correção faz e por que engana (ou não) cada oráculo
  source: string;
}

export interface Scenario {
  id: string; // "reentrancy-bank" | "tx-origin-wallet" | "unprotected-vault"
  title: string; // "Banco DAO"
  subtitle: string;
  swcId: string;
  vulnerabilityClass: string; // PT-BR
  description: string; // PT-BR
  story: string; // narrativa curta para a apresentação
  filename: string; // "BancoDAO.sol"
  contractName: string; // nome do contrato vítima (o patch deve preservar)
  source: string; // contrato vulnerável
  attackerSource: string; // contrato atacante (fica fora do arquivo do usuário)
  candidates: CandidatePatch[];
}

/** Compilador Solidity injetável (Web Worker no navegador; pacote `solc` no Node). */
export interface CompileOutput {
  ok: boolean;
  errors: Array<{ severity: 'error' | 'warning'; message: string; line?: number }>;
  contracts: Record<string, { abi: unknown[]; bytecode: `0x${string}` }>; // por nome de contrato
}
export interface Compiler {
  version(): Promise<string>;
  compile(sources: Record<string, string>): Promise<CompileOutput>;
}

export interface PipelineOptions {
  source: string;
  filename?: string;
  scenarioId?: string | null;
  engine: 'auto' | EngineKind; // auto = análise local
  compiler: Compiler;
  maxIterations?: number; // padrão 3
  signal?: AbortSignal;
}
