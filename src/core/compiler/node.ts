import solc from 'solc';
import type { Compiler } from '../types';
import { buildStandardInput, parseStandardOutput } from './standard-json';

/**
 * Compilador para Node (testes), usando o pacote `solc`.
 * Não é exportado por `src/core/index.ts` para não entrar no bundle do navegador.
 */
export function createNodeCompiler(): Compiler {
  return {
    version: async () => solc.version(),
    compile: async (sources) => parseStandardOutput(solc.compile(buildStandardInput(sources)), sources),
  };
}
