/** Realce leve de Solidity (sem dependências): tokeniza o texto e devolve tokens por linha. */

export type TokenKind = 'com' | 'str' | 'num' | 'kw' | 'type' | 'bi' | 'fn' | 'id' | 'op' | 'ws';
export interface Token {
  k: TokenKind;
  v: string;
}

const KEYWORDS = new Set(
  (
    'pragma solidity contract interface library abstract is function modifier event error struct enum mapping ' +
    'returns return if else for while do break continue new delete emit revert require assert using constructor ' +
    'receive fallback public private internal external view pure payable constant immutable override virtual ' +
    'memory storage calldata indexed anonymous unchecked try catch import from as true false this super'
  ).split(' '),
);
const TYPES = new Set(['address', 'bool', 'string', 'bytes', 'uint', 'int', 'byte', 'var']);
const BUILTINS = new Set(['msg', 'tx', 'block', 'abi', 'type', 'keccak256', 'sha256', 'selfdestruct', 'gasleft', 'payable']);

const RE = new RegExp(
  [
    '(\\/\\/[^\\n]*)', // 1 comentário de linha
    '(\\/\\*[\\s\\S]*?(?:\\*\\/|$))', // 2 bloco
    '("(?:[^"\\\\\\n]|\\\\.)*"?|\'(?:[^\'\\\\\\n]|\\\\.)*\'?)', // 3 string
    '(\\b0x[0-9a-fA-F]+\\b|\\b\\d[\\d_]*(?:\\.\\d+)?(?:e\\d+)?\\b)', // 4 número
    '([A-Za-z_$][\\w$]*)', // 5 identificador
    '(\\s+)', // 6 espaço
    '([^\\sA-Za-z_$0-9])', // 7 operador / pontuação
  ].join('|'),
  'g',
);

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  let lastIdent = '';
  while ((m = RE.exec(src))) {
    if (m[0] === '') {
      RE.lastIndex++;
      continue;
    }
    if (m[1] || m[2]) out.push({ k: 'com', v: m[0] });
    else if (m[3]) out.push({ k: 'str', v: m[0] });
    else if (m[4]) out.push({ k: 'num', v: m[0] });
    else if (m[5]) {
      const w = m[5];
      let k: TokenKind = 'id';
      if (KEYWORDS.has(w)) k = 'kw';
      else if (TYPES.has(w) || /^u?int\d+$/.test(w) || /^bytes\d+$/.test(w)) k = 'type';
      else if (BUILTINS.has(w)) k = 'bi';
      else if (lastIdent === 'function' || lastIdent === 'modifier' || lastIdent === 'contract' || lastIdent === 'event') k = 'fn';
      else {
        const rest = src.slice(RE.lastIndex);
        if (/^\s*\(/.test(rest)) k = 'fn';
      }
      out.push({ k, v: w });
      lastIdent = w;
      continue;
    } else if (m[6]) out.push({ k: 'ws', v: m[0] });
    else out.push({ k: 'op', v: m[0] });
    if (!m[6]) lastIdent = '';
  }
  return out;
}

/** Divide os tokens em linhas (um token de várias linhas é quebrado). */
export function tokenizeLines(src: string): Token[][] {
  const lines: Token[][] = [[]];
  for (const t of tokenize(src)) {
    const parts = t.v.split('\n');
    parts.forEach((p, i) => {
      if (i > 0) lines.push([]);
      if (p) lines[lines.length - 1].push({ k: t.k, v: p });
    });
  }
  return lines;
}
