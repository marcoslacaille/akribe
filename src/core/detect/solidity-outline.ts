/**
 * Leitura estrutural leve de Solidity (sem AST): contratos, funções, modificadores e variáveis de estado.
 * Suficiente para os detectores por padrão da Akribe — e, de propósito, com as mesmas limitações de um
 * detector intra-procedimental (não segue chamadas a funções auxiliares nem avalia o corpo de modificadores).
 */

export interface FunctionInfo {
  kind: 'function' | 'constructor' | 'receive' | 'fallback' | 'modifier';
  name: string;
  /** Identificadores após a lista de parâmetros (visibilidade, mutabilidade e modificadores). */
  attributes: string[];
  /** Deslocamentos no texto: início da declaração e conteúdo entre as chaves do corpo. */
  start: number;
  bodyStart: number;
  bodyEnd: number;
}

export interface StateVar {
  name: string;
  type: string;
  constant: boolean;
}

export interface ContractInfo {
  name: string;
  functions: FunctionInfo[];
  modifiers: FunctionInfo[];
  stateVars: StateVar[];
}

export interface Outline {
  /** Código com comentários e conteúdo de strings apagados (mesmo comprimento e mesmas quebras de linha). */
  code: string;
  contracts: ContractInfo[];
  lineOf(offset: number): number;
}

/** Apaga comentários e o conteúdo de strings, preservando posições e quebras de linha. */
export function stripCommentsAndStrings(source: string): string {
  const out = source.split('');
  let i = 0;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < out.length; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? source.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < source.length && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

/** Índice do fechamento correspondente ao `open` em `pos` (ou o fim do texto). */
export function matchClose(code: string, pos: number, open = '{', close = '}'): number {
  let depth = 0;
  for (let i = pos; i < code.length; i++) {
    if (code[i] === open) depth++;
    else if (code[i] === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return code.length;
}

function parseAttributes(header: string): string[] {
  // header: tudo depois da lista de parâmetros; remove "returns (...)" e "override(...)".
  const cleaned = header.replace(/returns\s*\([^)]*\)/g, ' ').replace(/override\s*\([^)]*\)/g, ' override ');
  const attrs: string[] = [];
  for (const m of cleaned.matchAll(/[A-Za-z_]\w*(\s*\([^)]*\))?/g)) attrs.push(m[0].replace(/\s*\(.*$/s, ''));
  return attrs;
}

function parseStateVars(statements: string[]): StateVar[] {
  const vars: StateVar[] = [];
  for (const raw of statements) {
    const stmt = raw.trim().replace(/\s+/g, ' ');
    if (!stmt || /^(event|error|using|pragma|import|type)\b/.test(stmt)) continue;
    const decl = stmt.split(/=(?!>)/)[0].trim();
    const name = decl.match(/([A-Za-z_]\w*)\s*$/)?.[1];
    if (!name) continue;
    const type = decl.startsWith('mapping') ? 'mapping' : decl.split(' ')[0];
    vars.push({ name, type, constant: /\b(constant|immutable)\b/.test(decl) });
  }
  return vars;
}

function parseContract(code: string, name: string, bodyStart: number, bodyEnd: number): ContractInfo {
  const functions: FunctionInfo[] = [];
  const modifiers: FunctionInfo[] = [];
  const statements: string[] = [];
  let statement = '';
  let i = bodyStart;
  const member = /^(function|modifier|constructor|receive|fallback|struct|enum)\b/;
  while (i < bodyEnd) {
    const rest = code.slice(i, i + 12);
    const atWordStart = i === bodyStart || !/\w/.test(code[i - 1]);
    const kw = atWordStart ? rest.match(member)?.[1] : undefined;
    if (kw === 'struct' || kw === 'enum') {
      const open = code.indexOf('{', i);
      i = matchClose(code, open) + 1;
      continue;
    }
    if (kw) {
      const open = code.indexOf('{', i);
      const semi = code.indexOf(';', i);
      if (open === -1 || (semi !== -1 && semi < open)) {
        i = semi === -1 ? bodyEnd : semi + 1; // declaração sem corpo
        continue;
      }
      const header = code.slice(i, open);
      const paren = header.indexOf('(');
      const closeParen = paren === -1 ? -1 : matchClose(header, paren, '(', ')');
      const fnName =
        kw === 'function' || kw === 'modifier' ? (header.match(/^\w+\s+([A-Za-z_]\w*)/)?.[1] ?? '?') : kw;
      const close = matchClose(code, open);
      const info: FunctionInfo = {
        kind: kw as FunctionInfo['kind'],
        name: fnName,
        attributes: parseAttributes(closeParen === -1 ? '' : header.slice(closeParen + 1)).filter(Boolean),
        start: i,
        bodyStart: open + 1,
        bodyEnd: close,
      };
      (kw === 'modifier' ? modifiers : functions).push(info);
      i = close + 1;
      statement = '';
      continue;
    }
    const c = code[i];
    if (c === '{') {
      i = matchClose(code, i) + 1;
      continue;
    }
    if (c === ';') {
      statements.push(statement);
      statement = '';
    } else {
      statement += c;
    }
    i++;
  }
  return { name, functions, modifiers, stateVars: parseStateVars(statements) };
}

export function outline(source: string): Outline {
  const code = stripCommentsAndStrings(source);
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') lineStarts.push(i + 1);
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const contracts: ContractInfo[] = [];
  for (const m of code.matchAll(/\b(?:abstract\s+)?(contract|library)\s+([A-Za-z_]\w*)[^{;]*\{/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    contracts.push(parseContract(code, m[2], open + 1, matchClose(code, open)));
  }
  return { code, contracts, lineOf };
}

/** Condições de `require(...)`, `assert(...)` e `if (...)` dentro de um trecho. */
export function conditionsIn(code: string, from: number, to: number): string[] {
  const conds: string[] = [];
  const re = /\b(require|assert|if)\s*\(/g;
  re.lastIndex = from;
  for (let m = re.exec(code); m && m.index < to; m = re.exec(code)) {
    const open = m.index + m[0].length - 1;
    conds.push(code.slice(open + 1, matchClose(code, open, '(', ')')));
  }
  return conds;
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Posições de escritas nas variáveis `names` (atribuição, ++/--, delete) dentro de [from, to). */
export function stateWritePositions(code: string, names: string[], from: number, to: number): number[] {
  const positions: number[] = [];
  const body = code.slice(from, to);
  for (const name of names) {
    const n = escapeRe(name);
    const patterns = [
      new RegExp(`(?<![\\w.])${n}(\\s*\\[[^\\]]*\\])*(\\.\\w+)*\\s*(\\+\\+|--|(\\+|-|\\*|/|%|\\||&|\\^|<<|>>)?=(?!=))`, 'g'),
      new RegExp(`(\\+\\+|--)\\s*${n}\\b`, 'g'),
      new RegExp(`\\bdelete\\s+${n}\\b`, 'g'),
    ];
    for (const re of patterns) for (const m of body.matchAll(re)) positions.push(from + (m.index ?? 0));
  }
  return positions.sort((a, b) => a - b);
}
