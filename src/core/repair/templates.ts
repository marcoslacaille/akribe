import type { Finding } from '../types';
import { PRIVILEGED_NAME } from '../detect/heuristics';
import { conditionsIn, outline, stateWritePositions, type ContractInfo, type FunctionInfo } from '../detect/solidity-outline';

/**
 * Correções por template (motor offline — NÃO é IA): transformações textuais conhecidas para cada classe
 * de achado. Cada template devolve o novo código ou `null` quando não sabe corrigir aquele caso.
 */

export interface TemplateRepair {
  source: string;
  /** Uma linha por transformação aplicada (PT-BR). */
  applied: string[];
  /** Achados sem template aplicável. */
  skipped: Finding[];
}

interface Located {
  contract: ContractInfo;
  fn: FunctionInfo;
}

function locate(source: string, functionName: string | null): Located | null {
  if (!functionName) return null;
  for (const contract of outline(source).contracts) {
    const fn = contract.functions.find((f) => f.name === functionName);
    if (fn) return { contract, fn };
  }
  return null;
}

function indentOf(line: string): string {
  return line.match(/^\s*/)?.[0] ?? '';
}

function lineIndex(source: string, offset: number): number {
  return source.slice(0, offset).split('\n').length - 1;
}

/** Acrescenta um modificador ao cabeçalho da função (antes da chave de abertura do corpo). */
function addModifier(source: string, fn: FunctionInfo, modifier: string): string {
  const brace = fn.bodyStart - 1;
  const head = source.slice(0, brace).replace(/\s*$/, '');
  return `${head} ${modifier} ${source.slice(brace)}`;
}

/** Insere membros logo após a abertura do contrato. */
function insertMembers(source: string, contractName: string, members: string[]): string {
  const code = outline(source).code;
  const m = new RegExp(`\\bcontract\\s+${contractName}\\b[^{]*\\{[^\\n]*\\n`).exec(code);
  if (!m) return source;
  const at = m.index + m[0].length;
  return `${source.slice(0, at)}${members.join('\n')}\n\n${source.slice(at)}`;
}

function reentrancyFix(source: string, finding: Finding): { source: string; note: string } | null {
  const located = locate(source, finding.functionName);
  if (!located) return null;
  const { contract, fn } = located;
  const o = outline(source);
  const body = o.code.slice(fn.bodyStart, fn.bodyEnd);
  const callMatch = body.match(/\.\s*call\s*[{(]/);
  if (!callMatch) return null;
  const callAt = fn.bodyStart + (callMatch.index ?? 0);
  const names = contract.stateVars.filter((v) => !v.constant).map((v) => v.name);
  const writes = stateWritePositions(o.code, names, callAt, fn.bodyEnd);
  if (writes.length === 0) return null;

  const lines = source.split('\n');
  const codeLines = o.code.split('\n');
  const bodyFirst = lineIndex(source, fn.bodyStart);
  const callLine = lineIndex(source, callAt);
  // Início do comando que contém a chamada (pode ocupar mais de uma linha).
  let statementStart = callLine;
  while (statementStart - 1 > bodyFirst && codeLines[statementStart - 1].trim() !== '' && !/[;{}]\s*$/.test(codeLines[statementStart - 1])) {
    statementStart--;
  }

  // Linhas a mover: cada escrita, ou o bloco `unchecked { ... }` que a contém (vira aritmética verificada).
  const moved: string[] = [];
  const remove = new Set<number>();
  let removedUnchecked = false;
  for (const w of writes) {
    const li = lineIndex(source, w);
    if (remove.has(li)) continue;
    let from = li;
    let to = li;
    for (let k = li - 1; k > callLine; k--) {
      if (/\bunchecked\s*\{\s*$/.test(codeLines[k])) {
        let depth = 0;
        let end = k;
        for (let j = k; j < codeLines.length; j++) {
          depth += (codeLines[j].match(/\{/g) ?? []).length - (codeLines[j].match(/\}/g) ?? []).length;
          if (depth === 0) {
            end = j;
            break;
          }
        }
        if (end >= li) {
          from = k;
          to = end;
          removedUnchecked = true;
        }
        break;
      }
    }
    for (let k = from; k <= to; k++) remove.add(k);
    const inner = from === to ? [lines[li]] : lines.slice(from + 1, to);
    moved.push(...inner.filter((l) => l.trim() !== ''));
    // Comentários imediatamente acima do trecho movido deixam de fazer sentido no lugar antigo.
    for (let k = from - 1; k > callLine && /^\s*\/\//.test(lines[k]); k--) remove.add(k);
  }

  // Comentários logo acima da chamada ficam com a chamada; os efeitos entram antes deles.
  let insertAt = statementStart;
  while (insertAt - 1 > bodyFirst && /^\s*\/\//.test(lines[insertAt - 1])) insertAt--;
  const indent = indentOf(lines[callLine]);
  const memberIndent = indentOf(lines[lineIndex(source, fn.start)]);
  const minIndent = Math.min(...moved.map((l) => indentOf(l).length));
  const effects = [
    `${indent}// Checks-effects-interactions: atualiza o estado antes da chamada externa.`,
    ...moved.map((l) => indent + l.slice(minIndent)),
    '',
  ];

  const bodyLast = lineIndex(source, fn.bodyEnd);
  const out: string[] = [];
  let closeAt = -1;
  lines.forEach((line, i) => {
    if (i === insertAt) out.push(...effects);
    if (i === bodyLast) closeAt = out.length;
    if (!remove.has(i)) out.push(line);
  });
  // Remove a linha em branco que sobrou logo antes do fechamento da função.
  const cleaned = out.filter((line, i) => !(i === closeAt - 1 && line.trim() === ''));
  let next = cleaned.join('\n');

  // Trava de reentrância: reaproveita um modificador existente que verifique a trava, ou cria um.
  const relocated = locate(next, finding.functionName);
  if (!relocated) return null;
  const nextO = outline(next);
  const guard = relocated.contract.modifiers.find(
    (m) => /reentran/i.test(m.name) && conditionsIn(nextO.code, m.bodyStart, m.bodyEnd).length > 0,
  );
  const guardName = guard?.name ?? 'nonReentrant';
  if (!relocated.fn.attributes.includes(guardName)) {
    if (!guard) {
      const taken = new Set(relocated.contract.stateVars.map((v) => v.name));
      const lockVar = taken.has('locked') ? 'reentrancyLock' : 'locked';
      next = insertMembers(next, relocated.contract.name, [
        `${memberIndent}/// Trava de reentrância.`,
        `${memberIndent}bool private ${lockVar};`,
        '',
        `${memberIndent}modifier nonReentrant() {`,
        `${indent}require(!${lockVar}, "reentrancia bloqueada");`,
        `${indent}${lockVar} = true;`,
        `${indent}_;`,
        `${indent}${lockVar} = false;`,
        `${memberIndent}}`,
      ]);
    }
    const again = locate(next, finding.functionName);
    if (!again) return null;
    next = addModifier(next, again.fn, guardName);
  }
  const unchecked = removedUnchecked ? ' (o bloco unchecked foi removido: a aritmética volta a ser verificada)' : '';
  return {
    source: next,
    note: `${finding.functionName}(): estado atualizado antes da chamada externa (checks-effects-interactions)${unchecked} e trava ${guardName} aplicada.`,
  };
}

function txOriginFix(source: string, finding: Finding): { source: string; note: string } | null {
  const located = locate(source, finding.functionName);
  if (!located) return null;
  const { fn } = located;
  const body = source.slice(fn.bodyStart, fn.bodyEnd);
  const fixed = body
    .split('\n')
    .map((line) =>
      /(==|!=)/.test(line) && !/msg\.sender/.test(line) ? line.replace(/\btx\.origin\b/g, 'msg.sender') : line,
    )
    .join('\n');
  if (fixed === body) return null;
  return {
    source: source.slice(0, fn.bodyStart) + fixed + source.slice(fn.bodyEnd),
    note: `${finding.functionName}(): autorização passa a usar msg.sender em vez de tx.origin.`,
  };
}

function accessControlFix(source: string, finding: Finding): { source: string; note: string } | null {
  const located = locate(source, finding.functionName);
  if (!located) return null;
  const { contract } = located;
  const o = outline(source);
  const privileged = contract.stateVars.find((v) => v.type.startsWith('address') && PRIVILEGED_NAME.test(v.name));
  if (!privileged) return null;
  const existing = contract.modifiers.find((m) =>
    conditionsIn(o.code, m.bodyStart, m.bodyEnd).some((c) => new RegExp(`msg\\.sender\\s*==\\s*${privileged.name}\\b|\\b${privileged.name}\\s*==\\s*msg\\.sender`).test(c)),
  );
  let next = source;
  let name = existing?.name;
  if (!name) {
    name = `only${privileged.name[0].toUpperCase()}${privileged.name.slice(1)}`;
    next = insertMembers(next, contract.name, [
      `    /// Restringe a função ao ${privileged.name} atual.`,
      `    modifier ${name}() {`,
      `        require(msg.sender == ${privileged.name}, "acesso negado");`,
      '        _;',
      '    }',
    ]);
  }
  const again = locate(next, finding.functionName);
  if (!again || again.fn.attributes.includes(name)) return null;
  return {
    source: addModifier(next, again.fn, name),
    note: `${finding.functionName}(): controle de acesso ${name} aplicado.`,
  };
}

function uncheckedCallFix(source: string, finding: Finding): { source: string; note: string } | null {
  const lines = source.split('\n');
  const i = finding.lineStart - 1;
  const line = lines[i];
  if (!line) return null;
  const indent = indentOf(line);
  const assigned = line.match(/\(\s*bool\s+(\w+)/);
  if (assigned) {
    lines.splice(i + 1, 0, `${indent}require(${assigned[1]}, "falha na chamada externa");`);
  } else if (/^\s*[\w.[\]()]+\s*\.\s*(call|send)\b.*;\s*$/.test(line)) {
    lines.splice(i, 1, `${indent}(bool success, ) = ${line.trim().replace(/;\s*$/, '')};`, `${indent}require(success, "falha na chamada externa");`);
  } else {
    return null;
  }
  return { source: lines.join('\n'), note: `${finding.functionName ?? 'contrato'}(): retorno da chamada de baixo nível agora é verificado.` };
}

const FIXES: Record<string, (source: string, finding: Finding) => { source: string; note: string } | null> = {
  'SWC-107': reentrancyFix,
  'SWC-115': txOriginFix,
  'SWC-105': accessControlFix,
  'SWC-106': accessControlFix,
  'SWC-104': uncheckedCallFix,
};

/** Aplica, em sequência, o template de cada achado (os achados são relocalizados a cada passo pelo nome da função). */
export function repairWithTemplates(source: string, findings: Finding[]): TemplateRepair {
  let current = source;
  const applied: string[] = [];
  const skipped: Finding[] = [];
  for (const finding of findings) {
    const fix = FIXES[finding.swcId];
    const result = fix ? fix(current, finding) : null;
    if (result && result.source !== current) {
      current = result.source;
      applied.push(result.note);
    } else {
      skipped.push(finding);
    }
  }
  return { source: current, applied, skipped };
}
