import type { Compiler } from '../types';
import { buildStandardInput, parseStandardOutput } from './standard-json';

/**
 * Código do Web Worker clássico (criado a partir de um Blob). Carrega o soljson.js com importScripts e
 * expõe `solidity_compile`/`solidity_version` via cwrap. O compilador roda fora da thread da interface.
 */
const WORKER_SOURCE = `
let solc = null;
function whenReady() {
  if (Module.calledRun) return Promise.resolve();
  return new Promise((resolve) => {
    const previous = Module.onRuntimeInitialized;
    Module.onRuntimeInitialized = () => { if (previous) previous(); resolve(); };
  });
}
async function load(url) {
  if (solc) return solc;
  importScripts(url);
  await whenReady();
  solc = {
    compile: Module.cwrap('solidity_compile', 'string', ['string', 'number', 'number']),
    version: Module.cwrap('solidity_version', 'string', []),
    reset: Module.cwrap('solidity_reset', null, []),
  };
  return solc;
}
self.onmessage = async (event) => {
  const { id, url, kind, input } = event.data;
  try {
    const c = await load(url);
    let result;
    if (kind === 'version') {
      result = c.version();
    } else {
      result = c.compile(input, 0, 0);
      c.reset();
    }
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String((error && error.message) || error) });
  }
};
`;

interface WorkerReply {
  id: number;
  ok: boolean;
  result?: string;
  error?: string;
}

class SolcWorker {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: string) => void; reject: (reason: Error) => void }>();

  constructor(private readonly url: string) {}

  request(kind: 'compile' | 'version', input = ''): Promise<string> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, url: this.url, kind, input });
    });
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const blobUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    const worker = new Worker(blobUrl);
    URL.revokeObjectURL(blobUrl);
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const { id, ok, result, error } = event.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (ok) entry.resolve(result ?? '');
      else entry.reject(new Error(`Compilador Solidity: ${error ?? 'erro desconhecido'}`));
    };
    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault();
      this.fail(new Error(`Falha ao carregar o compilador Solidity (${this.url}): ${event.message || 'erro no worker'}`));
    };
    this.worker = worker;
    return worker;
  }

  /** Rejeita tudo o que está pendente e descarta o worker (a próxima chamada recria). */
  private fail(error: Error): void {
    this.worker?.terminate();
    this.worker = null;
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }
}

const workers = new Map<string, SolcWorker>();

function defaultSolcUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}solc/soljson.js`, globalThis.location.href).href;
}

/**
 * Compilador Solidity do navegador: um único Web Worker compartilhado por URL, criado na primeira chamada.
 * @param solcUrl URL do soljson.js; padrão `${import.meta.env.BASE_URL}solc/soljson.js` relativo à página.
 */
export function createBrowserCompiler(solcUrl?: string): Compiler {
  let worker: SolcWorker | null = null;
  const get = (): SolcWorker => {
    if (worker) return worker;
    const url = new URL(solcUrl ?? defaultSolcUrl(), globalThis.location.href).href;
    worker = workers.get(url) ?? new SolcWorker(url);
    workers.set(url, worker);
    return worker;
  };
  return {
    version: () => get().request('version'),
    compile: async (sources) => parseStandardOutput(await get().request('compile', buildStandardInput(sources)), sources),
  };
}
