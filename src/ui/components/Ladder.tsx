/** A escada de maturidade (detectar → explicar → corrigir → reverificar) como visual-herói da execução. */
import type { Stage, Verdict } from '../core';
import { STAGE_LABEL, VERDICT_LABEL } from '../labels';
import { STAGES, type RunState } from '../runState';
import { Icon } from './Icon';

export type PanelId = Stage | 'laudo';

const STATUS_TEXT = {
  idle: 'Aguardando',
  running: 'Em andamento…',
  ok: 'Concluído',
  failed: 'Reprovado',
  skipped: 'Não executado',
} as const;

export function Ladder({
  run,
  meta,
  active,
  onSelect,
  maxIterations,
}: {
  run: RunState;
  meta: Partial<Record<PanelId, string>>;
  active: PanelId;
  onSelect: (p: PanelId) => void;
  maxIterations: number;
}) {
  const verdict: Verdict | null = run.verdict;
  const loopLive = run.stages.reverify.status === 'failed' || (run.feedbackCount > 0 && run.phase === 'running');
  const loopUsed = run.feedbackCount > 0;
  return (
    <div className="ladder-wrap">
      <div className="ladder" role="tablist" aria-label="Escada de maturidade — degraus da execução">
        {STAGES.map((st, i) => {
          const s = run.stages[st];
          const status = st === 'reverify' && s.status === 'failed' && run.phase === 'running' ? 'failed' : s.status;
          return (
            <button
              key={st}
              type="button"
              role="tab"
              id={`tab-${st}`}
              aria-selected={active === st}
              aria-controls="stage-panel"
              className={`rung rung-${status} rung-step-${i}`}
              onClick={() => onSelect(st)}
            >
              <span className="rung-top">
                <span className="rung-num" aria-hidden="true">
                  {status === 'ok' ? <Icon name="check" size={15} strokeWidth={3} /> : status === 'failed' ? <Icon name="x" size={14} strokeWidth={3} /> : status === 'running' ? <span className="spinner spinner-light" /> : i + 1}
                </span>
                <span className="rung-name">{STAGE_LABEL[st]}</span>
                {(st === 'repair' || st === 'reverify') && run.iteration > 0 ? (
                  <span className="rung-iter" title="Iteração atual / máximo">
                    {run.iteration}/{maxIterations}
                  </span>
                ) : null}
              </span>
              <span className="rung-status">{STATUS_TEXT[status]}</span>
              <span className="rung-meta">{meta[st] ?? ' '}</span>
              <span className="rung-riser" aria-hidden="true" />
            </button>
          );
        })}
        <button
          type="button"
          role="tab"
          id="tab-laudo"
          aria-selected={active === 'laudo'}
          aria-controls="stage-panel"
          className={`rung rung-seal ${verdict === 'reverified' ? 'seal-on' : verdict ? 'seal-off' : ''}`}
          onClick={() => onSelect('laudo')}
        >
          <span className="rung-top">
            <span className="seal-mini" aria-hidden="true">
              {verdict === 'reverified' ? <Icon name="check" size={20} strokeWidth={3.2} /> : verdict === 'not_reverified' ? <Icon name="x" size={18} strokeWidth={3} /> : <Icon name="file" size={17} />}
            </span>
            <span className="rung-name">{verdict ? VERDICT_LABEL[verdict] : 'Laudo'}</span>
          </span>
          <span className="rung-status">{verdict ? (run.report?.humanReview.status === 'approved' ? 'Aprovado pelo auditor' : run.report?.humanReview.status === 'rejected' ? 'Rejeitado pelo auditor' : 'Revisão humana pendente') : 'Selo + revisão humana'}</span>
          <span className="rung-meta">{meta.laudo ?? ' '}</span>
          <span className="rung-riser" aria-hidden="true" />
        </button>
      </div>
      <div className={`loop-row${loopUsed ? ' loop-used' : ''}${loopLive ? ' loop-live' : ''}`} aria-hidden={!loopUsed}>
        <div className="loop-u">
          <span className="loop-label">
            <Icon name="loop" size={14} />
            {loopUsed ? `feedback dos oráculos · ${run.feedbackCount} ${run.feedbackCount === 1 ? 'tentativa rejeitada' : 'tentativas rejeitadas'}` : 'reprovou? o resultado volta como feedback'}
          </span>
        </div>
      </div>
    </div>
  );
}
