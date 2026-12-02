import { describe, expect, it } from 'vitest';
import { createNodeCompiler } from '../src/core/compiler/node';
import { applyReview, getScenario, renderReportHtml, replayEvents, runPipeline } from '../src/core/index';
import type { AkribeEvent, Report } from '../src/core/types';

const compiler = createNodeCompiler();

async function runDemo(): Promise<AkribeEvent[]> {
  const s = getScenario('reentrancy-bank')!;
  const events: AkribeEvent[] = [];
  for await (const ev of runPipeline({ compiler, source: s.source, scenarioId: s.id, engine: 'demo' })) events.push(ev);
  return events;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

describe('laudo de reverificação', () => {
  it('registra hashes, motor e evidências, e o HTML é autocontido com o JSON embutido', async () => {
    const events = await runDemo();
    const { report } = events.at(-1) as Extract<AkribeEvent, { type: 'run_finished' }>;
    expect(report.contract.sha256Original).toBe(await sha256(report.contract.sourceOriginal));
    expect(report.contract.sha256Patched).toBe(await sha256(report.contract.sourcePatched!));
    expect(report.tool).toEqual({ name: 'akribe', version: '0.1.0' });

    const html = renderReportHtml(report);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('Laudo de Reverificação');
    expect(html).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(html).toContain('✓ Reverificado');
    expect(html).toContain('Simulação (propostas de correção pré-definidas que simulam a IA)');
    expect(html).toContain(report.contract.sha256Original);
    expect(html).not.toMatch(/<(script|link)[^>]+src=|<link[^>]+href=/); // nada externo
    const json = html.match(/<script type="application\/json" id="akribe-laudo">([\s\S]*?)<\/script>/)?.[1];
    expect(JSON.parse(json!)).toEqual(report);
  });

  it('escapa o conteúdo do contrato e das explicações', async () => {
    const events = await runDemo();
    const { report } = events.at(-1) as Extract<AkribeEvent, { type: 'run_finished' }>;
    const tampered: Report = { ...report, contract: { ...report.contract, filename: '<img src=x onerror=alert(1)>.sol' } };
    const html = renderReportHtml(tampered);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;.sol');
  });

  it('applyReview registra o auditor sem alterar o resto do laudo', async () => {
    const events = await runDemo();
    const { report } = events.at(-1) as Extract<AkribeEvent, { type: 'run_finished' }>;
    const reviewed = applyReview(report, { auditor: '  Maria Auditora ', decision: 'approved', notes: 'Conferido.' });
    expect(reviewed.humanReview).toMatchObject({ required: true, status: 'approved', auditor: 'Maria Auditora', notes: 'Conferido.' });
    expect(reviewed.humanReview.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(report.humanReview.status).toBe('pending');
    expect({ ...reviewed, humanReview: report.humanReview }).toEqual(report);
    expect(renderReportHtml(reviewed)).toContain('Maria Auditora');
    expect(() => applyReview(report, { auditor: ' ', decision: 'rejected' })).toThrow();
  });
});

describe('replayEvents', () => {
  it('reproduz a gravação inalterada, avisando que é uma reprodução', async () => {
    const recorded = JSON.parse(JSON.stringify(await runDemo())) as AkribeEvent[];
    const replayed: AkribeEvent[] = [];
    for await (const ev of replayEvents(recorded)) replayed.push(ev);
    expect(replayed[0]).toEqual(recorded[0]);
    expect(replayed[1]).toMatchObject({ type: 'log', level: 'info', message: expect.stringContaining('Reprodução de execução gravada') });
    expect(replayed.slice(2)).toEqual(recorded.slice(1));
  });

  it('respeita a cadência e para ao abortar', async () => {
    const recorded = await runDemo();
    const controller = new AbortController();
    const got: AkribeEvent[] = [];
    const t0 = Date.now();
    for await (const ev of replayEvents(recorded, { delayMs: 20, signal: controller.signal })) {
      got.push(ev);
      if (got.length === 4) controller.abort();
    }
    expect(got).toHaveLength(4);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(40);
  });

  it('rejeita gravações sem eventos válidos', async () => {
    const got: AkribeEvent[] = [];
    for await (const ev of replayEvents([{ foo: 1 } as unknown as AkribeEvent])) got.push(ev);
    expect(got).toEqual([{ type: 'error', message: 'A gravação não contém eventos da Akribe.' }]);
  });
});
