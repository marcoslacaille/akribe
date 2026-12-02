import type { CompileOutput } from '../types';
import { lineAt } from '../util/text';

/** Versão do solc embarcada (pacote `solc` e `public/solc/soljson.js`). */
export const SOLC_VERSION = '0.8.26';

/** Monta a entrada "standard JSON" do solc pedindo só ABI e bytecode de criação. */
export function buildStandardInput(sources: Record<string, string>): string {
  return JSON.stringify({
    language: 'Solidity',
    sources: Object.fromEntries(Object.entries(sources).map(([name, content]) => [name, { content }])),
    settings: {
      optimizer: { enabled: false, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  });
}

interface SolcError {
  severity: string;
  type?: string;
  message: string;
  formattedMessage?: string;
  sourceLocation?: { file: string; start: number; end: number };
}

interface SolcOutput {
  errors?: SolcError[];
  contracts?: Record<string, Record<string, { abi: unknown[]; evm?: { bytecode?: { object?: string } } }>>;
}

/** Converte a saída "standard JSON" do solc para `CompileOutput` (com número de linha quando houver). */
export function parseStandardOutput(raw: string, sources: Record<string, string>): CompileOutput {
  let output: SolcOutput;
  try {
    output = JSON.parse(raw) as SolcOutput;
  } catch {
    return { ok: false, errors: [{ severity: 'error', message: 'Saída do compilador ilegível.' }], contracts: {} };
  }
  const errors: CompileOutput['errors'] = [];
  for (const e of output.errors ?? []) {
    if (e.severity !== 'error' && e.severity !== 'warning') continue;
    const loc = e.sourceLocation;
    const source = loc ? sources[loc.file] : undefined;
    errors.push({
      severity: e.severity,
      message: e.type ? `${e.type}: ${e.message}` : e.message,
      ...(source !== undefined && loc && loc.start >= 0 ? { line: lineAt(source, loc.start) } : {}),
    });
  }
  const contracts: CompileOutput['contracts'] = {};
  for (const perFile of Object.values(output.contracts ?? {})) {
    for (const [name, c] of Object.entries(perFile)) {
      const object = c.evm?.bytecode?.object ?? '';
      contracts[name] = { abi: c.abi, bytecode: `0x${object}` };
    }
  }
  return { ok: !errors.some((e) => e.severity === 'error'), errors, contracts };
}
