import type { CandidatePatch, ExploitResult, Scenario } from '../types';
import type { CompiledContract } from '../evm/sandbox';

/** Um teste de usuário honesto (oráculo `regression`). */
export interface RegressionCheck {
  name: string;
  ok: boolean;
  detail: string;
}

/**
 * Cenário completo: dados públicos (`Scenario`) + harness de exploit e de regressão.
 * O harness se liga ao contrato corrigido pelo NOME do contrato e pelos NOMES das funções públicas.
 */
export interface ScenarioDefinition {
  scenario: Scenario;
  /** Nome do contrato atacante dentro de `scenario.attackerSource`. */
  attackerContractName: string;
  exploit(victim: CompiledContract, attacker: CompiledContract, target: ExploitResult['target']): Promise<ExploitResult>;
  regression(victim: CompiledContract): Promise<RegressionCheck[]>;
}

/**
 * Aplica edições textuais exatas ao contrato original para montar uma correção candidata.
 * Cada trecho deve ocorrer exatamente uma vez — assim as candidatas nunca divergem do original sem querer.
 */
export function edit(source: string, edits: Array<[find: string, replace: string]>): string {
  let out = source;
  for (const [find, replace] of edits) {
    const first = out.indexOf(find);
    if (first === -1 || out.indexOf(find, first + 1) !== -1) {
      throw new Error(`Edição de candidata inválida (trecho ausente ou repetido): ${find.slice(0, 60)}`);
    }
    out = out.slice(0, first) + replace + out.slice(first + find.length);
  }
  return out;
}

export function candidate(
  scenarioId: string,
  kind: CandidatePatch['kind'],
  label: string,
  description: string,
  source: string,
): CandidatePatch {
  return { id: `${scenarioId}/${kind}`, kind, label, description, source };
}

/** Lucro (ETH) com tolerância a arredondamento de ponto flutuante. */
export function gained(after: number, before: number): number {
  const delta = after - before;
  return Math.abs(delta) < 1e-9 ? 0 : delta;
}
