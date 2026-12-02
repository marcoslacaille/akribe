import type { EngineKind, OracleStatus, Severity, Verdict } from '../core';
import { engineLabel, ORACLE_STATUS_LABEL, SEVERITY_LABEL, VERDICT_HINT, VERDICT_LABEL } from '../labels';
import { Icon, type IconName } from './Icon';

const ENGINE_ICON: Record<EngineKind, IconName> = { llm: 'cpu', offline: 'shield', demo: 'flask', replay: 'replay' };

/** Selo honesto do motor — diz exatamente o que gerou a execução. */
export function EngineBadge({ engine, model, models, prefix }: { engine: EngineKind | null; model?: string | null; models?: Array<{ id: string; label: string }>; prefix?: string }) {
  const label = engineLabel(engine, model, models);
  return (
    <span className="engine-badge" data-engine={engine ?? 'none'} title={`Motor: ${label}`} aria-label={`Motor: ${label}`}>
      <span className="eb-ico">{engine ? <Icon name={ENGINE_ICON[engine]} size={12} strokeWidth={2.4} /> : null}</span>
      <span className="eb-text">
        {prefix ? <span className="muted" style={{ fontWeight: 600 }}>{prefix} </span> : null}
        {label}
      </span>
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={`sev sev-${severity}`}>
      <span className="dot" aria-hidden="true" />
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export function OracleIcon({ status, size = 16 }: { status: OracleStatus | 'pending' | 'running'; size?: number }) {
  if (status === 'running') return <span className="spinner" style={{ width: size, height: size }} aria-label="em execução" />;
  const map = { pass: 'check', fail: 'x', skipped: 'minus', pending: 'minus' } as const;
  return (
    <span className={`oi oi-${status}`} style={{ width: size + 6, height: size + 6 }} aria-label={status === 'pending' ? 'aguardando' : ORACLE_STATUS_LABEL[status as OracleStatus]} role="img">
      <Icon name={map[status]} size={size - 2} strokeWidth={2.8} />
    </span>
  );
}

/** Selo final. O ✓ verde-água só aparece quando o veredito é `reverified`. */
export function Seal({ verdict, size = 'lg', review }: { verdict: Verdict | null; size?: 'lg' | 'sm'; review?: 'pending' | 'approved' | 'rejected' }) {
  if (!verdict) {
    return (
      <div className={`seal seal-${size} seal-idle`} aria-live="polite">
        <span className="seal-ring">
          <Icon name="shield" size={size === 'lg' ? 30 : 20} />
        </span>
        <span className="seal-text">
          <strong>Aguardando reverificação</strong>
          <span>O selo só aparece se a correção passar em todos os oráculos.</span>
        </span>
      </div>
    );
  }
  const ok = verdict === 'reverified';
  const cls = ok ? 'seal-ok' : verdict === 'not_reverified' ? 'seal-fail' : verdict === 'needs_human' ? 'seal-warn' : 'seal-neutral';
  const icon: IconName = ok ? 'check' : verdict === 'not_reverified' ? 'x' : verdict === 'needs_human' ? 'user' : 'info';
  return (
    <div className={`seal seal-${size} ${cls}`} role="status" aria-live="polite">
      <span className="seal-ring">
        <Icon name={icon} size={size === 'lg' ? 34 : 20} strokeWidth={ok ? 3.2 : 2.6} />
      </span>
      <span className="seal-text">
        <strong>{VERDICT_LABEL[verdict]}</strong>
        <span>
          {ok && review === 'approved'
            ? 'Todos os oráculos passaram e o auditor humano aprovou.'
            : ok && review === 'rejected'
              ? 'Os oráculos passaram, mas o auditor humano rejeitou a correção.'
              : VERDICT_HINT[verdict]}
        </span>
      </span>
    </div>
  );
}
