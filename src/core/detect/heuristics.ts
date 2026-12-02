import type { Finding, Severity } from '../types';
import {
  conditionsIn,
  escapeRe,
  matchClose,
  outline,
  stateWritePositions,
  type ContractInfo,
  type FunctionInfo,
  type Outline,
} from './solidity-outline';

/**
 * Detector heurístico (por padrões) da Akribe. Determinístico, sem rede — é o detector que o oráculo
 * `redetect` reexecuta. Como todo detector intra-procedimental, ele confia em nomes de modificadores
 * (`nonReentrant`, `onlyOwner`) e não segue chamadas a funções auxiliares: essas são as limitações que
 * as correções "camufladas" da demonstração exploram — e que o oráculo `exploit` pega.
 */

type Rule =
  | 'reentrancy'
  | 'tx-origin'
  | 'owner-change'
  | 'unprotected-ether'
  | 'unprotected-selfdestruct'
  | 'unchecked-call'
  | 'timestamp';

interface RuleSpec {
  swcId: string;
  severity: Severity;
  confidence: number;
  title: (fn: string) => string;
}

const RULES: Record<Rule, RuleSpec> = {
  reentrancy: { swcId: 'SWC-107', severity: 'critical', confidence: 0.8, title: (fn) => `Reentrância em ${fn}()` },
  'tx-origin': { swcId: 'SWC-115', severity: 'high', confidence: 0.9, title: (fn) => `Autenticação com tx.origin em ${fn}()` },
  'owner-change': {
    swcId: 'SWC-105',
    severity: 'critical',
    confidence: 0.85,
    title: (fn) => `Troca de dono sem controle de acesso em ${fn}()`,
  },
  'unprotected-ether': {
    swcId: 'SWC-105',
    severity: 'high',
    confidence: 0.7,
    title: (fn) => `Envio de ETH sem controle de acesso em ${fn}()`,
  },
  'unprotected-selfdestruct': {
    swcId: 'SWC-106',
    severity: 'critical',
    confidence: 0.85,
    title: (fn) => `selfdestruct sem controle de acesso em ${fn}()`,
  },
  'unchecked-call': {
    swcId: 'SWC-104',
    severity: 'medium',
    confidence: 0.6,
    title: (fn) => `Retorno de chamada de baixo nível não verificado em ${fn}()`,
  },
  timestamp: { swcId: 'SWC-116', severity: 'low', confidence: 0.4, title: (fn) => `Dependência de block.timestamp em ${fn}()` },
};

const SEVERITY_RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };

export function severityAtLeast(severity: Severity, min: Severity): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[min];
}

export const PRIVILEGED_NAME = /owner|admin|governance|governor|controller|authority|guardian|operator|manager|dono|responsavel|tesoureir/i;
const GUARD_MODIFIER = /^(nonReentrant|noReentrant|noReentrancy|reentrancyGuard|mutex|lock)$/i;
const ACCESS_MODIFIER = /^only|auth|restricted/i;

interface Context {
  o: Outline;
  contract: ContractInfo;
  privileged: string[];
  mutableState: string[];
}

function isEntryPoint(fn: FunctionInfo): boolean {
  if (fn.kind === 'receive' || fn.kind === 'fallback') return true;
  if (fn.kind !== 'function') return false;
  const a = fn.attributes;
  return (a.includes('external') || a.includes('public')) && !a.includes('view') && !a.includes('pure');
}

/** Condição que compara o chamador (msg.sender/tx.origin) ou uma variável privilegiada com algo. */
function isAuthCondition(cond: string, privileged: string[]): boolean {
  const subjects = ['msg\\.sender', 'tx\\.origin', ...privileged.map((p) => `\\b${escapeRe(p)}\\b`)];
  return subjects.some((s) => new RegExp(`${s}\\s*(==|!=)|(==|!=)\\s*${s}`).test(cond));
}

function hasAccessControl(ctx: Context, fn: FunctionInfo): boolean {
  for (const attr of fn.attributes) {
    if (ACCESS_MODIFIER.test(attr)) return true;
    const mod = ctx.contract.modifiers.find((m) => m.name === attr);
    if (mod && conditionsIn(ctx.o.code, mod.bodyStart, mod.bodyEnd).some((c) => isAuthCondition(c, ctx.privileged))) {
      return true;
    }
  }
  return conditionsIn(ctx.o.code, fn.bodyStart, fn.bodyEnd).some((c) => isAuthCondition(c, ctx.privileged));
}

function hasReentrancyGuard(fn: FunctionInfo): boolean {
  return fn.attributes.some((a) => GUARD_MODIFIER.test(a));
}

/** Expressão do destinatário antes de `.call`/`.transfer`/`.send` (ex.: `msg.sender`, `payable(to)`). */
function receiverBefore(code: string, dot: number): string {
  let i = dot - 1;
  while (i >= 0) {
    const c = code[i];
    if (c === ')' || c === ']') {
      const open = c === ')' ? '(' : '[';
      let depth = 0;
      for (; i >= 0; i--) {
        if (code[i] === c) depth++;
        else if (code[i] === open && --depth === 0) break;
      }
      i--;
    } else if (/[\w.]/.test(c)) {
      i--;
    } else {
      break;
    }
  }
  return code.slice(i + 1, dot).replace(/\s+/g, '');
}

function snippet(source: string, lineStart: number, lineEnd: number): string {
  return source.split('\n').slice(lineStart - 1, lineEnd).join('\n');
}

export function detectHeuristic(source: string): Finding[] {
  const o = outline(source);
  const found: Array<Omit<Finding, 'id'>> = [];
  const add = (rule: Rule, fn: FunctionInfo, startOffset: number, endOffset = startOffset) => {
    const spec = RULES[rule];
    const lineStart = o.lineOf(startOffset);
    const lineEnd = Math.max(lineStart, o.lineOf(endOffset));
    found.push({
      swcId: spec.swcId,
      title: spec.title(fn.name),
      severity: spec.severity,
      functionName: fn.name,
      lineStart,
      lineEnd,
      snippet: snippet(source, lineStart, lineEnd),
      detectors: ['heuristic'],
      confidence: spec.confidence,
    });
  };

  for (const contract of o.contracts) {
    const ctx: Context = {
      o,
      contract,
      privileged: contract.stateVars.filter((v) => v.type.startsWith('address') && PRIVILEGED_NAME.test(v.name)).map((v) => v.name),
      mutableState: contract.stateVars.filter((v) => !v.constant).map((v) => v.name),
    };
    for (const fn of contract.functions) {
      const { bodyStart, bodyEnd } = fn;
      const body = o.code.slice(bodyStart, bodyEnd);
      const entry = isEntryPoint(fn);
      const protectedFn = entry && hasAccessControl(ctx, fn);

      // SWC-107: chamada externa de baixo nível seguida de escrita de estado, sem trava de reentrância.
      if (fn.kind !== 'constructor' && !hasReentrancyGuard(fn)) {
        const call = body.match(/\.\s*call\s*[{(]/);
        if (call) {
          const callAt = bodyStart + (call.index ?? 0);
          const writes = stateWritePositions(o.code, ctx.mutableState, callAt, bodyEnd);
          if (writes.length > 0) add('reentrancy', fn, callAt, writes[writes.length - 1]);
        }
      }

      // SWC-115: tx.origin usado em comparação de autorização.
      for (const m of body.matchAll(/tx\.origin/g)) {
        const at = bodyStart + (m.index ?? 0);
        const lineText = o.code.split('\n')[o.lineOf(at) - 1] ?? '';
        const isAuth = /(==|!=)/.test(lineText) && !/tx\.origin\s*(==|!=)\s*msg\.sender|msg\.sender\s*(==|!=)\s*tx\.origin/.test(lineText);
        if (isAuth) {
          add('tx-origin', fn, at);
          break;
        }
      }

      if (entry && fn.kind !== 'constructor' && !protectedFn) {
        // SWC-105: troca de variável privilegiada (dono/admin) sem controle de acesso.
        const writes = stateWritePositions(o.code, ctx.privileged, bodyStart, bodyEnd);
        if (writes.length > 0) add('owner-change', fn, writes[0]);

        // SWC-105: envio de ETH para destinatário arbitrário sem controle de acesso.
        for (const m of body.matchAll(/\.\s*(call\s*\{[^}]*value|transfer\s*\(|send\s*\()/g)) {
          const dot = bodyStart + (m.index ?? 0);
          if (/^(transfer|send)/.test(m[1])) {
            const open = o.code.indexOf('(', dot);
            const args = o.code.slice(open + 1, matchClose(o.code, open, '(', ')'));
            if (args.split(',').length !== 1) continue; // transfer(to, amount) é de token, não de ETH
          }
          const receiver = receiverBefore(o.code, dot).replace(/^payable\((.*)\)$/, '$1');
          if (receiver !== 'msg.sender') {
            add('unprotected-ether', fn, dot);
            break;
          }
        }

        // SWC-106: selfdestruct acessível a qualquer um.
        const sd = body.match(/\bselfdestruct\s*\(/);
        if (sd) add('unprotected-selfdestruct', fn, bodyStart + (sd.index ?? 0));
      }

      // SWC-104: resultado de call/send ignorado.
      for (const m of body.matchAll(/\.\s*(call|send|delegatecall)\s*[{(]/g)) {
        const at = bodyStart + (m.index ?? 0);
        const stmtStart = Math.max(o.code.lastIndexOf(';', at), o.code.lastIndexOf('{', at), o.code.lastIndexOf('}', at)) + 1;
        const stmtEnd = o.code.indexOf(';', at);
        const stmt = o.code.slice(stmtStart, at).trim();
        if (/^(require|assert|if|return)\b/.test(stmt)) continue;
        const assigned = stmt.match(/\(\s*bool\s+(\w+)|\bbool\s+(\w+)\s*=/);
        const varName = assigned?.[1] ?? assigned?.[2];
        if (varName && new RegExp(`\\b${varName}\\b`).test(o.code.slice(stmtEnd, bodyEnd))) continue;
        add('unchecked-call', fn, at);
        break;
      }

      // SWC-116: block.timestamp/now em condição.
      if (conditionsIn(o.code, bodyStart, bodyEnd).some((c) => /block\.timestamp|\bnow\b/.test(c))) {
        const ts = body.search(/block\.timestamp|\bnow\b/);
        add('timestamp', fn, bodyStart + Math.max(ts, 0));
      }
    }
  }

  found.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.lineStart - b.lineStart);
  return found.map((f, i) => ({ id: `F${i + 1}`, ...f }));
}
