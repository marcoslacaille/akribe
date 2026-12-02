/** "Ataque ao vivo": saldos da vítima antes/depois do mesmo ataque, no original e no corrigido. */
import { useEffect, useState } from 'react';
import type { ExploitResult } from '../core';
import { fmtEth } from '../labels';
import { Icon } from './Icon';

const pct = (v: number, max: number) => (max > 0 ? Math.max(0, Math.min(100, (v / max) * 100)) : 0);

/** Barra "depois": parte que sobrou (verde-água se intacta) e parte drenada (vermelho), animadas a partir do saldo inicial. */
function AfterBar({ before, after, max, intact, animate }: { before: number; after: number; max: number; intact: boolean; animate: boolean }) {
  const [shown, setShown] = useState(animate ? before : after);
  useEffect(() => {
    if (!animate) {
      setShown(after);
      return;
    }
    setShown(before);
    const t = setTimeout(() => setShown(after), 150);
    return () => clearTimeout(t);
  }, [before, after, animate]);
  const lostW = pct(before - shown, max);
  return (
    <div className="bal-track" aria-hidden="true">
      <div className={`bal-fill ${intact ? 'bal-teal' : 'bal-remain'}`} style={{ width: `${pct(shown, max)}%` }} />
      {lostW > 0 ? (
        <div className="bal-lost" style={{ left: `${pct(shown, max)}%`, width: `${lostW}%` }}>
          {lostW > 30 ? <span>−{fmtEth(before - shown)}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export function AttackRow({ label, sub, result, animate = true }: { label: string; sub?: string; result: ExploitResult; animate?: boolean }) {
  const drained = result.victimBalanceAfterEth < result.victimBalanceBeforeEth - 1e-9;
  const bad = drained || result.succeeded;
  const max = Math.max(result.victimBalanceBeforeEth, result.victimBalanceAfterEth, 1e-9);
  const summary = `${label}: saldo de ${result.victim} ${fmtEth(result.victimBalanceBeforeEth)} antes e ${fmtEth(result.victimBalanceAfterEth)} depois do ataque; lucro do atacante ${fmtEth(result.attackerProfitEth)}.`;
  return (
    <div className={`attack-row ${bad ? 'attack-red' : 'attack-teal'}`} role="group" aria-label={summary}>
      <div className="attack-row-head">
        <div>
          <div className="attack-label">{label}</div>
          {sub ? <div className="tiny muted">{sub}</div> : null}
        </div>
        <span className={`chip ${bad ? 'chip-red' : 'chip-teal'}`}>
          <Icon name={bad ? 'alert' : 'shield'} size={13} strokeWidth={2.4} />
          {bad ? (result.victimBalanceAfterEth <= 1e-9 ? 'Drenado' : 'Explorado') : result.reverted ? 'Ataque revertido' : 'Intacto'}
        </span>
      </div>
      <div className="bal-grid">
        <span className="bal-k">Antes</span>
        <div className="bal-track" aria-hidden="true">
          <div className="bal-fill bal-before" style={{ width: `${pct(result.victimBalanceBeforeEth, max)}%` }} />
        </div>
        <span className="bal-v mono">{fmtEth(result.victimBalanceBeforeEth)}</span>
        <span className="bal-k">Depois</span>
        <AfterBar before={result.victimBalanceBeforeEth} after={result.victimBalanceAfterEth} max={max} intact={!bad} animate={animate} />
        <span className={`bal-v mono ${bad ? 'txt-red' : 'txt-teal'}`}>{fmtEth(result.victimBalanceAfterEth)}</span>
      </div>
      <div className="attack-nums">
        <span className="muted">
          Vítima: <strong className="ink">{result.victim}</strong>
        </span>
        <span className={result.attackerProfitEth > 0 ? 'txt-red' : 'muted'}>
          Lucro do atacante:{' '}
          <strong className="mono">
            {result.attackerProfitEth > 0 ? '+' : ''}
            {fmtEth(result.attackerProfitEth)}
          </strong>
        </span>
      </div>
    </div>
  );
}

export function AttackPanel({
  original,
  patched,
  waitingText,
  story,
}: {
  original: ExploitResult | null;
  patched: { iteration: number; result: ExploitResult } | null;
  waitingText?: string;
  story?: string;
}) {
  const [showLog, setShowLog] = useState(false);
  return (
    <section className="card attack-card" aria-labelledby="attack-title">
      <div className="card-head">
        <span className="live-dot" data-on={!!original} aria-hidden="true" />
        <h3 id="attack-title">Ataque ao vivo</h3>
        <span className="tiny muted hide-sm">mesmo ataque, na EVM local, antes e depois</span>
        {original ? (
          <button type="button" className="btn btn-ghost btn-sm spacer" onClick={() => setShowLog((v) => !v)} aria-expanded={showLog}>
            {showLog ? 'Ocultar passos' : 'Passo a passo'}
          </button>
        ) : null}
      </div>
      <div className="card-body attack-body">
        {!original ? (
          <div className="attack-empty">
            <Icon name="bolt" size={22} />
            <div>
              <strong>{waitingText ?? 'O ataque é reexecutado no degrau Reverificar.'}</strong>
              {story ? <p className="small muted" style={{ margin: '4px 0 0' }}>{story}</p> : null}
            </div>
          </div>
        ) : (
          <>
            <div className="attack-pair">
              <AttackRow label="Contrato original" sub="iteração 0 — antes da correção" result={original} />
              {patched ? (
                <AttackRow key={patched.iteration} label="Contrato corrigido" sub={`iteração ${patched.iteration} — o mesmo ataque`} result={patched.result} />
              ) : (
                <div className="attack-pending">
                  <span className="spinner" /> Aguardando a reexecução no contrato corrigido…
                </div>
              )}
            </div>
            {showLog ? (
              <div className="attack-log">
                <div>
                  <div className="label">Original</div>
                  <ol>
                    {original.log.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ol>
                </div>
                {patched ? (
                  <div>
                    <div className="label">Corrigido (iteração {patched.iteration})</div>
                    <ol>
                      {patched.result.log.map((l, i) => (
                        <li key={i}>{l}</li>
                      ))}
                    </ol>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
