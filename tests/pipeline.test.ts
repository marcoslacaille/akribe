import { describe, expect, it } from 'vitest';
import { createNodeCompiler } from '../src/core/compiler/node';
import { getScenario, listScenarios, runPipeline } from '../src/core/index';
import type { AkribeEvent, PipelineOptions } from '../src/core/types';

const compiler = createNodeCompiler();

async function collect(opts: Partial<PipelineOptions> & Pick<PipelineOptions, 'source' | 'engine'>): Promise<AkribeEvent[]> {
  const events: AkribeEvent[] = [];
  for await (const ev of runPipeline({ compiler, ...opts })) events.push(ev);
  return events;
}

/** Sequência compacta dos eventos estruturais (sem logs), para conferir a ordem do contrato. */
function shape(events: AkribeEvent[]): string[] {
  return events
    .filter((e) => e.type !== 'log')
    .map((e) => {
      switch (e.type) {
        case 'stage_started':
          return `start:${e.stage}`;
        case 'stage_finished':
          return `end:${e.stage}:${e.status}`;
        case 'oracle_result':
          return `oracle:${e.result.oracle}:${e.result.status}`;
        case 'exploit_run':
          return `exploit:${e.result.target}:${e.iteration}`;
        case 'patch':
          return `patch:${e.patch.iteration}:${e.patch.generator}`;
        default:
          return e.type;
      }
    });
}

const reverifyOk = (i: number) => [
  'oracle:compile:pass',
  'oracle:redetect:pass',
  'oracle:exploit:pass',
  'oracle:regression:pass',
  `exploit:patched:${i}`,
  'end:reverify:ok',
];

describe.each(listScenarios().map((s) => [s.id] as const))('pipeline — %s', (id) => {
  const scenario = getScenario(id)!;

  it('motor offline: detecta, explica, corrige por template e reverifica', async () => {
    const events = await collect({ source: scenario.source, scenarioId: id, engine: 'offline' });
    expect(shape(events)).toEqual([
      'run_started',
      'start:detect',
      'finding',
      'end:detect:ok',
      'start:explain',
      'explanation',
      'end:explain:ok',
      'start:repair',
      'patch:1:template',
      'end:repair:ok',
      'start:reverify',
      'exploit:original:0',
      ...reverifyOk(1),
      'run_finished',
    ]);
    const started = events[0] as Extract<AkribeEvent, { type: 'run_started' }>;
    expect(started).toMatchObject({ engine: 'offline', model: null, scenarioId: id });
    expect(started.contract.sha256).toMatch(/^[0-9a-f]{64}$/);
    const original = events.find((e) => e.type === 'exploit_run' && e.iteration === 0) as Extract<AkribeEvent, { type: 'exploit_run' }>;
    expect(original.result.succeeded).toBe(true);
    const finished = events.at(-1) as Extract<AkribeEvent, { type: 'run_finished' }>;
    expect(finished.verdict).toBe('reverified');
    expect(finished.report).toMatchObject({
      engine: 'offline',
      verdict: 'reverified',
      iterations: 1,
      ladder: { detect: true, explain: true, repair: true, reverify: true },
      coverage: { exploitHarness: true, regressionHarness: true },
      humanReview: { required: true, status: 'pending' },
    });
    expect(finished.report.patch?.diff).toContain(`+++ b/${scenario.filename}`);
  });

  it('motor demo: quebra funcionalidade → camuflada → correta, cada uma julgada pelos oráculos', async () => {
    const events = await collect({ source: scenario.source, scenarioId: id, engine: 'demo' });
    expect(shape(events)).toEqual([
      'run_started',
      'start:detect',
      'finding',
      'end:detect:ok',
      'start:explain',
      'explanation',
      'end:explain:ok',
      'start:repair',
      'patch:1:candidate',
      'end:repair:ok',
      'start:reverify',
      'exploit:original:0',
      'oracle:compile:pass',
      'oracle:redetect:pass',
      'oracle:exploit:pass',
      'oracle:regression:fail',
      'exploit:patched:1',
      'end:reverify:failed',
      'start:repair',
      'patch:2:candidate',
      'end:repair:ok',
      'start:reverify',
      'oracle:compile:pass',
      'oracle:redetect:pass',
      'oracle:exploit:fail',
      'oracle:regression:pass',
      'exploit:patched:2',
      'end:reverify:failed',
      'start:repair',
      'patch:3:candidate',
      'end:repair:ok',
      'start:reverify',
      ...reverifyOk(3),
      'run_finished',
    ]);
    const patches = events.filter((e) => e.type === 'patch').map((e) => e.patch.candidateId);
    expect(patches).toEqual([`${id}/breaks_functionality`, `${id}/camouflaged`, `${id}/correct`]);
    const finished = events.at(-1) as Extract<AkribeEvent, { type: 'run_finished' }>;
    expect(finished.report.iterations).toBe(3);
    expect(finished.report.oracles).toHaveLength(12);
    expect(finished.report.exploitRuns.map((r) => r.iteration)).toEqual([0, 1, 2, 3]);
    expect(finished.report.patch?.candidateId).toBe(`${id}/correct`);
  });
});

describe('pipeline — casos de borda', () => {
  it('contrato sem achados termina com no_findings e degraus pulados', async () => {
    const source = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract Contador {
    uint256 public total;

    function increment() external {
        total += 1;
    }
}
`;
    const events = await collect({ source, engine: 'offline' });
    expect(shape(events)).toEqual([
      'run_started',
      'start:detect',
      'end:detect:ok',
      'start:explain',
      'end:explain:skipped',
      'start:repair',
      'end:repair:skipped',
      'start:reverify',
      'end:reverify:skipped',
      'run_finished',
    ]);
    expect((events.at(-1) as Extract<AkribeEvent, { type: 'run_finished' }>).verdict).toBe('no_findings');
  });

  it('contrato colado sem cenário: oráculos dinâmicos ficam skipped e o veredito pede revisão humana', async () => {
    const source = getScenario('tx-origin-wallet')!.source;
    const events = await collect({ source, filename: 'MinhaCarteira.sol', engine: 'offline' });
    const oracles = events.filter((e) => e.type === 'oracle_result').map((e) => `${e.result.oracle}:${e.result.status}`);
    expect(oracles).toEqual(['compile:pass', 'redetect:pass', 'exploit:skipped', 'regression:skipped']);
    expect(events.some((e) => e.type === 'exploit_run')).toBe(false);
    const finished = events.at(-1) as Extract<AkribeEvent, { type: 'run_finished' }>;
    expect(finished.verdict).toBe('needs_human');
    expect(finished.report.coverage).toEqual({ exploitHarness: false, regressionHarness: false });
  });

  it('auto sem chave usa o motor offline; demo sem cenário cai para offline com aviso', async () => {
    const source = getScenario('unprotected-vault')!.source;
    const auto = await collect({ source, scenarioId: 'unprotected-vault', engine: 'auto' });
    expect(auto[0]).toMatchObject({ type: 'run_started', engine: 'offline' });
    const demo = await collect({ source, engine: 'demo' });
    expect(demo[0]).toMatchObject({ type: 'run_started', engine: 'offline' });
    expect(demo[1]).toMatchObject({ type: 'log', level: 'warn' });
  });

  it('respeita maxIterations: demo com 2 iterações termina não reverificado', async () => {
    const s = getScenario('reentrancy-bank')!;
    const events = await collect({ source: s.source, scenarioId: s.id, engine: 'demo', maxIterations: 2 });
    const finished = events.at(-1) as Extract<AkribeEvent, { type: 'run_finished' }>;
    expect(finished.verdict).toBe('not_reverified');
    expect(finished.report.patch?.candidateId).toBe('reentrancy-bank/camouflaged');
    expect(finished.report.ladder.reverify).toBe(false);
  });

  it('o motor replay não roda pelo pipeline', async () => {
    const events = await collect({ source: 'contract X {}', engine: 'replay' });
    expect(events).toEqual([{ type: 'error', message: expect.stringContaining('replayEvents') }]);
  });

  it('cancelamento encerra com evento de erro', async () => {
    const controller = new AbortController();
    const s = getScenario('reentrancy-bank')!;
    const events: AkribeEvent[] = [];
    for await (const ev of runPipeline({ compiler, source: s.source, scenarioId: s.id, engine: 'demo', signal: controller.signal })) {
      events.push(ev);
      if (ev.type === 'patch') controller.abort();
    }
    expect(events.at(-1)).toEqual({ type: 'error', message: 'Execução cancelada.' });
    expect(events.some((e) => e.type === 'run_finished')).toBe(false);
  });
});
