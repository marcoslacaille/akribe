/** Visualizador de diff colorido (unificado ou lado a lado), com realce de Solidity. */
import { useMemo, useState } from 'react';
import { parsePatch, structuredPatch, type StructuredPatch } from 'diff';
import { tokenizeLines } from '../solidity';
import { renderTokens } from './CodeEditor';

type Row =
  | { t: 'hunk'; text: string }
  | { t: 'ctx' | 'add' | 'del'; oldNo: number | null; newNo: number | null; text: string };

function rowsFromPatch(p: StructuredPatch): Row[] {
  const rows: Row[] = [];
  for (const h of p.hunks) {
    rows.push({ t: 'hunk', text: `@@ −${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@` });
    let o = h.oldStart;
    let n = h.newStart;
    for (const line of h.lines) {
      const c = line[0];
      const text = line.slice(1);
      if (c === '\\') continue;
      if (c === '+') rows.push({ t: 'add', oldNo: null, newNo: n++, text });
      else if (c === '-') rows.push({ t: 'del', oldNo: o++, newNo: null, text });
      else rows.push({ t: 'ctx', oldNo: o++, newNo: n++, text });
    }
  }
  return rows;
}

type Pair = { t: 'hunk'; text: string } | { t: 'pair'; left: Row | null; right: Row | null };

function pairRows(rows: Row[]): Pair[] {
  const out: Pair[] = [];
  let i = 0;
  while (i < rows.length) {
    const r = rows[i];
    if (r.t === 'hunk') {
      out.push({ t: 'hunk', text: r.text });
      i++;
    } else if (r.t === 'ctx') {
      out.push({ t: 'pair', left: r, right: r });
      i++;
    } else {
      const dels: Row[] = [];
      const adds: Row[] = [];
      while (i < rows.length && rows[i].t === 'del') dels.push(rows[i++]);
      while (i < rows.length && rows[i].t === 'add') adds.push(rows[i++]);
      const n = Math.max(dels.length, adds.length);
      for (let k = 0; k < n; k++) out.push({ t: 'pair', left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return out;
}

function Code({ text }: { text: string }) {
  const toks = tokenizeLines(text)[0] ?? [];
  return <>{toks.length ? renderTokens(toks) : '​'}</>;
}

export function DiffViewer({ original, patched, diffText, filename }: { original: string | null; patched: string; diffText?: string; filename: string }) {
  const [mode, setMode] = useState<'unified' | 'split'>('unified');
  const patch = useMemo<StructuredPatch | null>(() => {
    if (original != null) return structuredPatch(filename, filename, original, patched, '', '', { context: 3 });
    if (diffText) return parsePatch(diffText)[0] ?? null;
    return null;
  }, [original, patched, diffText, filename]);
  const rows = useMemo(() => (patch ? rowsFromPatch(patch) : []), [patch]);
  const pairs = useMemo(() => pairRows(rows), [rows]);
  const added = rows.filter((r) => r.t === 'add').length;
  const removed = rows.filter((r) => r.t === 'del').length;

  return (
    <div className="diff">
      <div className="diff-head">
        <span className="mono diff-file">{filename}</span>
        <span className="diff-stat">
          <span className="add">+{added}</span> <span className="del">−{removed}</span>
        </span>
        <div className="seg" role="group" aria-label="Formato do diff" style={{ marginLeft: 'auto' }}>
          <button type="button" aria-pressed={mode === 'unified'} onClick={() => setMode('unified')}>
            Unificado
          </button>
          <button type="button" aria-pressed={mode === 'split'} onClick={() => setMode('split')}>
            Lado a lado
          </button>
        </div>
      </div>
      <div className="diff-scroll">
        {rows.length === 0 ? (
          <p className="muted small" style={{ padding: 16, margin: 0 }}>
            Sem diferenças em relação ao original.
          </p>
        ) : mode === 'unified' ? (
          <table className="diff-table" aria-label="Diff unificado">
            <tbody>
              {rows.map((r, i) =>
                r.t === 'hunk' ? (
                  <tr key={i} className="d-hunk">
                    <td colSpan={4}>{r.text}</td>
                  </tr>
                ) : (
                  <tr key={i} className={`d-${r.t}`}>
                    <td className="d-no">{r.oldNo ?? ''}</td>
                    <td className="d-no">{r.newNo ?? ''}</td>
                    <td className="d-sign">{r.t === 'add' ? '+' : r.t === 'del' ? '−' : ''}</td>
                    <td className="d-code">
                      <Code text={r.text} />
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        ) : (
          <table className="diff-table diff-split" aria-label="Diff lado a lado">
            <colgroup>
              <col className="col-no" />
              <col />
              <col className="col-no" />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th colSpan={2}>Original</th>
                <th colSpan={2}>Corrigido</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((p, i) =>
                p.t === 'hunk' ? (
                  <tr key={i} className="d-hunk">
                    <td colSpan={4}>{p.text}</td>
                  </tr>
                ) : (
                  <tr key={i}>
                    <td className={`d-no ${p.left ? `d-${p.left.t}` : 'd-empty'}`}>{p.left && p.left.t !== 'hunk' ? p.left.oldNo : ''}</td>
                    <td className={`d-code half ${p.left ? `d-${p.left.t === 'ctx' ? 'ctx' : 'del'}` : 'd-empty'}`}>{p.left && p.left.t !== 'hunk' ? <Code text={p.left.text} /> : null}</td>
                    <td className={`d-no ${p.right ? `d-${p.right.t}` : 'd-empty'}`}>{p.right && p.right.t !== 'hunk' ? p.right.newNo : ''}</td>
                    <td className={`d-code half ${p.right ? `d-${p.right.t === 'ctx' ? 'ctx' : 'add'}` : 'd-empty'}`}>{p.right && p.right.t !== 'hunk' ? <Code text={p.right.text} /> : null}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
