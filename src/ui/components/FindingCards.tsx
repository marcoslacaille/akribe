import type { Explanation, Finding } from '../core';
import { SeverityBadge } from './Badges';
import { Icon } from './Icon';
import { Fragment, type ReactNode } from 'react';

/** Texto com `código` inline (crases) renderizado como <code>. */
export function Rich({ text }: { text: string }): ReactNode {
  const parts = text.split(/`([^`]+)`/g);
  return parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : <Fragment key={i}>{p}</Fragment>));
}

export function FindingCard({ finding, selected, highlighted, onSelect }: { finding: Finding; selected: boolean; highlighted: boolean; onSelect: () => void }) {
  const lines = finding.lineStart === finding.lineEnd ? `linha ${finding.lineStart}` : `linhas ${finding.lineStart}–${finding.lineEnd}`;
  return (
    <button type="button" className={`finding${selected ? ' finding-selected' : ''} finding-${finding.severity}`} onClick={onSelect} aria-pressed={selected}>
      <span className="finding-top">
        <SeverityBadge severity={finding.severity} />
        <span className="chip chip-outline mono">{finding.swcId}</span>
        <span className="finding-id muted tiny">{finding.id}</span>
      </span>
      <span className="finding-title">{finding.title}</span>
      <span className="finding-meta">
        <span>
          <Icon name="code" size={14} /> {finding.functionName ? <code>{finding.functionName}()</code> : 'contrato'} · {lines}
        </span>
        <span>
          {finding.detectors.map((d) => (
            <span key={d} className={`chip ${d === 'llm' ? 'chip-teal' : 'chip-gray'}`} style={{ marginLeft: 4 }}>
              {d === 'llm' ? 'IA' : 'Heurístico'}
            </span>
          ))}
          <span className="tiny muted" style={{ marginLeft: 6 }}>
            confiança {Math.round(finding.confidence * 100)}%
          </span>
        </span>
      </span>
      <span className="finding-hint tiny">{selected && highlighted ? 'Linhas destacadas no editor' : 'Clique para destacar no editor'}</span>
    </button>
  );
}

export function ExplanationCard({ finding, explanation }: { finding?: Finding; explanation: Explanation }) {
  return (
    <article className="explain card">
      <div className="card-head">
        {finding ? <SeverityBadge severity={finding.severity} /> : null}
        <h3>{finding?.title ?? 'Explicação'}</h3>
      </div>
      <div className="card-body">
        <p className="explain-summary"><Rich text={explanation.summary} /></p>
        <div className="explain-grid">
          <div>
            <div className="label">Causa-raiz</div>
            <p className="small"><Rich text={explanation.rootCause} /></p>
            <div className="label">Estratégia de correção</div>
            <p className="small"><Rich text={explanation.fixStrategy} /></p>
          </div>
          <div>
            <div className="label">Cenário de ataque, passo a passo</div>
            <ol className="attack-steps">
              {explanation.attackScenario.map((s, i) => (
                <li key={i}><Rich text={s} /></li>
              ))}
            </ol>
          </div>
        </div>
        {explanation.references.length ? (
          <div className="explain-refs">
            <span className="tiny muted">Referências:</span>
            {explanation.references.map((r) => (
              <span key={r} className="chip chip-outline">
                {r}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
}
