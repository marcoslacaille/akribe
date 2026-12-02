/** Oráculos por iteração — deixa o laço de feedback visível: tentativa → oráculos → rejeitada → nova tentativa. */
import { Fragment } from 'react';
import type { OracleId, OracleResult, Patch, Scenario } from '../core';
import { ORACLE_HINT, ORACLE_LABEL, ORACLE_SHORT, ORACLES } from '../labels';
import { OracleIcon } from './Badges';
import { Icon } from './Icon';

function attemptLabel(p: Patch, scenario?: Scenario): string {
  if (p.generator === 'candidate') {
    const c = scenario?.candidates.find((x) => x.id === p.candidateId);
    return c ? `proposta simulada “${c.label}”` : 'proposta simulada da IA';
  }
  if (p.generator === 'llm') return 'patch gerado pela IA';
  return 'correção automática';
}

export function OraclesTable({
  oracles,
  patches,
  scenario,
  reverifyRunning,
  accepted,
  maxIterations,
}: {
  oracles: OracleResult[];
  patches: Patch[];
  scenario?: Scenario;
  reverifyRunning: boolean;
  accepted: number | null;
  maxIterations: number;
}) {
  const iterations = patches.map((p) => p.iteration).sort((a, b) => a - b);
  const byIt = (it: number, o: OracleId) => oracles.find((x) => x.iteration === it && x.oracle === o);
  const lastIt = iterations[iterations.length - 1];
  return (
    <section className="card" aria-labelledby="oracles-title">
      <div className="card-head">
        <Icon name="scale" size={18} />
        <h3 id="oracles-title">Oráculos por iteração</h3>
        <span className="tiny muted hide-sm">aceita só se passar em todos · máx. {maxIterations} iterações</span>
      </div>
      {iterations.length === 0 ? (
        <div className="card-body">
          <p className="small muted" style={{ margin: 0 }}>
            Cada tentativa de correção passa por quatro oráculos externos. Se algum reprovar, o resultado volta ao motor como feedback e uma nova tentativa é gerada.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="tbl oracle-tbl">
            <thead>
              <tr>
                <th scope="col">Tentativa</th>
                {ORACLES.map((o) => (
                  <th key={o} scope="col" className="center" title={`${ORACLE_LABEL[o]}: ${ORACLE_HINT[o]}`}>
                    {ORACLE_SHORT[o]}
                  </th>
                ))}
                <th scope="col" className="center">
                  Resultado
                </th>
              </tr>
            </thead>
            <tbody>
              {iterations.map((it) => {
                const p = patches.find((x) => x.iteration === it)!;
                const results = ORACLES.map((o) => byIt(it, o));
                const failed = results.filter((r): r is OracleResult => !!r && r.status === 'fail');
                const complete = results.every(Boolean);
                const live = it === lastIt && reverifyRunning && !complete;
                const isAccepted = accepted === it;
                const rejected = failed.length > 0 && (complete || !live);
                return (
                  <Fragment key={it}>
                    <tr className={isAccepted ? 'row-accepted' : rejected ? 'row-rejected' : ''}>
                      <th scope="row">
                        <span className="att-it">Iteração {it}</span> <span className="small muted att-label">· {attemptLabel(p, scenario)}</span>
                      </th>
                      {ORACLES.map((o, k) => {
                        const r = results[k];
                        const firstMissing = results.findIndex((x) => !x);
                        return (
                          <td key={o} className="center" title={r ? `${ORACLE_LABEL[o]}: ${r.summary}` : ORACLE_HINT[o]}>
                            <OracleIcon status={r ? r.status : live && firstMissing === k ? 'running' : 'pending'} />
                          </td>
                        );
                      })}
                      <td className="center">
                        {isAccepted ? (
                          <span className="chip chip-teal">
                            <Icon name="check" size={13} strokeWidth={3} /> Aceita
                          </span>
                        ) : rejected ? (
                          <span className="chip chip-red">
                            <Icon name="x" size={12} strokeWidth={3} /> Rejeitada
                          </span>
                        ) : live ? (
                          <span className="chip chip-gray">Julgando…</span>
                        ) : complete ? (
                          <span className="chip chip-gray">Concluída</span>
                        ) : (
                          <span className="chip chip-gray">—</span>
                        )}
                      </td>
                    </tr>
                    {rejected ? (
                      <tr className="row-feedback">
                        <td colSpan={6}>
                          <span className="fb" title={failed.map((f) => `${ORACLE_LABEL[f.oracle]} — ${f.summary}`).join(' · ')}>
                            <Icon name="loop" size={14} />
                            <span className="fb-text">
                              <strong>Feedback ao motor:</strong> {failed.map((f) => `${ORACLE_LABEL[f.oracle]} — ${f.summary}`).join(' · ')}
                            </span>
                          </span>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
