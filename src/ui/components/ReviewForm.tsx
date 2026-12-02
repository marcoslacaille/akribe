/** Revisão humana: o auditor nomeado aprova ou rejeita a correção (applyReview do núcleo). */
import { useState, type FormEvent } from 'react';
import type { Report } from '../core';
import { fmtDateTime } from '../labels';
import { Icon } from './Icon';

export function ReviewForm({ report, onSubmit }: { report: Report; onSubmit: (r: { auditor: string; decision: 'approved' | 'rejected'; notes?: string }) => void }) {
  const hr = report.humanReview;
  const [auditor, setAuditor] = useState(hr.auditor ?? '');
  const [decision, setDecision] = useState<'approved' | 'rejected'>(hr.status === 'rejected' ? 'rejected' : 'approved');
  const [notes, setNotes] = useState(hr.notes ?? '');
  const [editing, setEditing] = useState(hr.status === 'pending');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!auditor.trim()) return;
    onSubmit({ auditor: auditor.trim(), decision, notes: notes.trim() || undefined });
    setEditing(false);
  };

  if (!editing && hr.status !== 'pending') {
    const ok = hr.status === 'approved';
    return (
      <div className={`review-done ${ok ? 'review-ok' : 'review-no'}`} role="status">
        <span className="review-ico">
          <Icon name={ok ? 'check' : 'x'} size={18} strokeWidth={3} />
        </span>
        <div>
          <strong>{ok ? 'Aprovado' : 'Rejeitado'} por {hr.auditor}</strong>
          <div className="tiny muted">{fmtDateTime(hr.ts)}</div>
          {hr.notes ? <p className="small" style={{ margin: '6px 0 0' }}>“{hr.notes}”</p> : null}
        </div>
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setEditing(true)}>
          Refazer
        </button>
      </div>
    );
  }

  return (
    <form className="review-form" onSubmit={submit}>
      <label className="field">
        <span>Auditor(a) responsável</span>
        <input className="input" value={auditor} onChange={(e) => setAuditor(e.target.value)} placeholder="Nome completo" required autoComplete="name" />
      </label>
      <fieldset className="decision">
        <legend className="label">Decisão</legend>
        <label className={`decision-opt${decision === 'approved' ? ' on ok' : ''}`}>
          <input type="radio" name="decision" value="approved" checked={decision === 'approved'} onChange={() => setDecision('approved')} />
          <Icon name="check" size={16} strokeWidth={3} /> Aprovar
        </label>
        <label className={`decision-opt${decision === 'rejected' ? ' on no' : ''}`}>
          <input type="radio" name="decision" value="rejected" checked={decision === 'rejected'} onChange={() => setDecision('rejected')} />
          <Icon name="x" size={15} strokeWidth={3} /> Rejeitar
        </label>
      </fieldset>
      <label className="field">
        <span>Notas (opcional)</span>
        <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: revisei o diff e a evidência do ataque reexecutado." rows={2} />
      </label>
      <button type="submit" className="btn btn-primary" disabled={!auditor.trim()}>
        <Icon name="user" size={16} /> Registrar revisão no laudo
      </button>
    </form>
  );
}
