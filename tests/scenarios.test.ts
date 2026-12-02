import { describe, expect, it } from 'vitest';
import { createNodeCompiler } from '../src/core/compiler/node';
import { detectHeuristic } from '../src/core/detect/heuristics';
import { listScenarios } from '../src/core/index';
import { runOracles } from '../src/core/reverify/oracles';
import { getDefinition } from '../src/core/scenarios';
import type { CandidatePatch, OracleResult } from '../src/core/types';

const compiler = createNodeCompiler();

const KINDS: CandidatePatch['kind'][] = ['correct', 'camouflaged', 'breaks_functionality', 'does_not_compile', 'unchanged'];

function statuses(oracles: OracleResult[]): Record<string, string> {
  return Object.fromEntries(oracles.map((o) => [o.oracle, o.status]));
}

describe.each(listScenarios().map((s) => [s.id, s] as const))('cenário %s', (_id, scenario) => {
  const definition = getDefinition(scenario.id)!;

  async function compileVictimAndAttacker() {
    const victim = await compiler.compile({ [scenario.filename]: scenario.source });
    const attacker = await compiler.compile({ 'Attacker.sol': scenario.attackerSource });
    expect(victim.ok).toBe(true);
    expect(attacker.ok).toBe(true);
    return { victim: victim.contracts[scenario.contractName], attacker: attacker.contracts[definition.attackerContractName] };
  }

  it('tem as 5 candidatas, uma de cada tipo', () => {
    expect(scenario.candidates.map((c) => c.kind).sort()).toEqual([...KINDS].sort());
    expect(new Set(scenario.candidates.map((c) => c.id)).size).toBe(5);
  });

  it('o ataque contra o contrato original funciona', async () => {
    const { victim, attacker } = await compileVictimAndAttacker();
    const result = await definition.exploit(victim, attacker, 'original');
    expect(result.succeeded).toBe(true);
    expect(result.attackerProfitEth).toBeGreaterThan(0);
    expect(result.victimBalanceAfterEth).toBe(0);
    expect(result.log.length).toBeGreaterThan(2);
  });

  it('o contrato original passa na regressão (os testes medem funcionalidade, não segurança)', async () => {
    const { victim } = await compileVictimAndAttacker();
    const checks = await definition.regression(victim);
    expect(checks.every((c) => c.ok)).toBe(true);
  });

  it('o detector heurístico acusa a falha do original e não vê a camuflada', () => {
    expect(detectHeuristic(scenario.source).map((f) => f.swcId)).toContain(scenario.swcId);
    const camouflaged = scenario.candidates.find((c) => c.kind === 'camouflaged')!;
    expect(detectHeuristic(camouflaged.source)).toEqual([]);
  });

  it.each(scenario.candidates.map((c) => [c.kind, c] as const))('candidata %s é julgada pelos oráculos como projetado', async (kind, c) => {
    const { oracles } = await runOracles(
      { compiler, filename: scenario.filename, definition, originalFindings: detectHeuristic(scenario.source) },
      c.source,
      1,
    );
    const s = statuses(oracles);
    switch (kind) {
      case 'correct':
        expect(s).toEqual({ compile: 'pass', redetect: 'pass', exploit: 'pass', regression: 'pass' });
        break;
      case 'camouflaged':
        // Engana compilação e redetecção; só a reexecução do ataque pega.
        expect(s).toEqual({ compile: 'pass', redetect: 'pass', exploit: 'fail', regression: 'pass' });
        break;
      case 'breaks_functionality':
        // Compila, engana o detector e bloqueia o ataque; só a regressão pega.
        expect(s).toEqual({ compile: 'pass', redetect: 'pass', exploit: 'pass', regression: 'fail' });
        break;
      case 'does_not_compile':
        expect(s).toEqual({ compile: 'fail', redetect: 'skipped', exploit: 'skipped', regression: 'skipped' });
        expect(oracles[0].summary).toMatch(/linha \d+/);
        break;
      case 'unchanged':
        expect(s).toEqual({ compile: 'pass', redetect: 'fail', exploit: 'fail', regression: 'pass' });
        break;
    }
  });
});
