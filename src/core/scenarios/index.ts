import type { Scenario } from '../types';
import type { ScenarioDefinition } from './definition';
import { reentrancyBank } from './reentrancy-bank';
import { txOriginWallet } from './tx-origin-wallet';
import { unprotectedVault } from './unprotected-vault';

const DEFINITIONS: ScenarioDefinition[] = [reentrancyBank, txOriginWallet, unprotectedVault];

export function listScenarios(): Scenario[] {
  return DEFINITIONS.map((d) => d.scenario);
}

export function getScenario(id: string): Scenario | undefined {
  return getDefinition(id)?.scenario;
}

/** Cenário com harness de exploit/regressão (uso interno do núcleo). */
export function getDefinition(id: string | null | undefined): ScenarioDefinition | undefined {
  return id ? DEFINITIONS.find((d) => d.scenario.id === id) : undefined;
}
