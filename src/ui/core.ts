/**
 * Adaptador único entre a interface e o núcleo da Akribe (src/core).
 * Toda a UI importa o núcleo SOMENTE daqui — trocar a implementação é mudar uma linha.
 */
export * from '../core';
import { createBrowserCompiler } from '../core';
import type { Compiler } from '../core/types';

let compiler: Compiler | null = null;

/** Compilador Solidity compartilhado (Web Worker com solc-js), criado sob demanda. */
export function getCompiler(): Compiler {
  if (!compiler) compiler = createBrowserCompiler();
  return compiler;
}
