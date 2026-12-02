/** Editor leve: textarea transparente sobre código realçado, com números de linha e faixas de destaque. */
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { tokenizeLines, type Token } from '../solidity';

export interface LineMark {
  start: number;
  end: number;
  tone: 'red' | 'amber' | 'teal' | 'navy';
  active?: boolean;
  label?: string;
}

export function renderTokens(tokens: Token[]): ReactNode[] {
  return tokens.map((t, i) =>
    t.k === 'ws' || t.k === 'id' || t.k === 'op' ? (
      <span key={i} className={t.k === 'op' ? 'tk-op' : undefined}>
        {t.v}
      </span>
    ) : (
      <span key={i} className={`tk-${t.k}`}>
        {t.v}
      </span>
    ),
  );
}

export function CodeEditor({
  value,
  onChange,
  readOnly,
  marks = [],
  scrollToLine,
  ariaLabel = 'Código Solidity',
  className = '',
}: {
  value: string;
  onChange?: (v: string) => void;
  readOnly?: boolean;
  marks?: LineMark[];
  /** Quando muda, rola o editor até a linha (1-based). */
  scrollToLine?: { line: number; nonce: number } | null;
  ariaLabel?: string;
  className?: string;
}) {
  const lines = useMemo(() => tokenizeLines(value), [value]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!scrollToLine || !scrollRef.current || !areaRef.current) return;
    const lh = parseFloat(getComputedStyle(areaRef.current).getPropertyValue('--code-lh')) || 22;
    const top = (scrollToLine.line - 1) * lh;
    const el = scrollRef.current;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: Math.max(0, top - el.clientHeight / 3), behavior: reduce ? 'auto' : 'smooth' });
  }, [scrollToLine]);

  const lineMarks = useMemo(() => {
    const m = new Map<number, LineMark>();
    for (const mk of marks) for (let l = mk.start; l <= mk.end; l++) if (!m.has(l) || mk.active) m.set(l, mk);
    return m;
  }, [marks]);

  return (
    <div className={`editor ${className}`}>
      <div className="editor-scroll" ref={scrollRef}>
        <div className="editor-inner">
          <div className="gutter" aria-hidden="true">
            {lines.map((_, i) => {
              const mk = lineMarks.get(i + 1);
              return (
                <div key={i} className={`gl${mk ? ` gl-${mk.tone}${mk.active ? ' gl-active' : ''}` : ''}`}>
                  {i + 1}
                </div>
              );
            })}
          </div>
          <div className="code-area" ref={areaRef}>
            {marks.map((mk, i) => (
              <div
                key={i}
                className={`line-band band-${mk.tone}${mk.active ? ' band-active' : ''}`}
                style={{ top: `calc(var(--code-pad) + ${mk.start - 1} * var(--code-lh))`, height: `calc(${mk.end - mk.start + 1} * var(--code-lh))` }}
                aria-hidden="true"
              />
            ))}
            <pre className="code-pre" aria-hidden="true">
              {lines.map((toks, i) => (
                <span key={i} className="cl">
                  {toks.length ? renderTokens(toks) : '​'}
                </span>
              ))}
            </pre>
            <textarea
              className="code-input"
              value={value}
              onChange={(e) => onChange?.(e.target.value)}
              readOnly={readOnly}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              wrap="off"
              aria-label={ariaLabel}
              data-gramm="false"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
