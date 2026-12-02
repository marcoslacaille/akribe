import { createTwoFilesPatch } from 'diff';

/** SHA-256 em hexadecimal (Web Crypto: navegador e Node ≥ 20). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function countLines(source: string): number {
  return source.length === 0 ? 0 : source.replace(/\n$/, '').split('\n').length;
}

/** Diff unificado original → corrigido (cabeçalhos a/ e b/, como no git). */
export function unifiedDiff(filename: string, before: string, after: string): string {
  return createTwoFilesPatch(`a/${filename}`, `b/${filename}`, before, after, undefined, undefined, { context: 3 });
}

/** Código com números de linha. */
export function withLineNumbers(source: string): string {
  const lines = source.split('\n');
  const width = String(lines.length).length;
  return lines.map((line, i) => `${String(i + 1).padStart(width, ' ')} | ${line}`).join('\n');
}

/** Linha (1-based) de um deslocamento de caractere. */
export function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

export function newRunId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `run-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${rand}`;
}

/** Formata ETH com vírgula decimal (PT-BR). */
export function formatEth(value: number): string {
  const rounded = Math.round(value * 1e4) / 1e4;
  return `${rounded.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} ETH`;
}
