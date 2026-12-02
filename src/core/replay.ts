import type { AkribeEvent } from './types';

const EVENT_TYPES = new Set<AkribeEvent['type']>([
  'run_started',
  'stage_started',
  'log',
  'finding',
  'explanation',
  'patch',
  'exploit_run',
  'oracle_result',
  'stage_finished',
  'run_finished',
  'error',
]);

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
  });
}

function isEvent(value: unknown): value is AkribeEvent {
  return typeof value === 'object' && value !== null && EVENT_TYPES.has((value as { type?: AkribeEvent['type'] }).type as AkribeEvent['type']);
}

/**
 * Reproduz uma execução gravada (ex.: uma execução real com Claude exportada em JSON), com cadência opcional.
 * Os eventos saem inalterados — o laudo continua registrando o motor e o modelo ORIGINAIS —, e um aviso logo após
 * `run_started` deixa claro que se trata de uma reprodução. Interrompe ao abortar o `signal`.
 */
export async function* replayEvents(
  events: AkribeEvent[],
  opts: { delayMs?: number; signal?: AbortSignal } = {},
): AsyncGenerator<AkribeEvent> {
  const valid = Array.isArray(events) ? events.filter(isEvent) : [];
  if (valid.length === 0) {
    yield { type: 'error', message: 'A gravação não contém eventos da Akribe.' };
    return;
  }
  const delay = Math.max(0, opts.delayMs ?? 0);
  for (const [i, event] of valid.entries()) {
    if (opts.signal?.aborted) return;
    if (i > 0) await wait(delay, opts.signal);
    if (opts.signal?.aborted) return;
    yield event;
    if (event.type === 'run_started') {
      yield {
        type: 'log',
        stage: null,
        level: 'info',
        message: `Reprodução de execução gravada em ${event.ts} (motor original: ${event.engine}${event.model ? `, modelo ${event.model}` : ''}).`,
      };
    }
  }
}
