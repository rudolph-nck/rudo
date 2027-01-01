// Remember the fix: the optional "What fixed it?" line on Done, the line under a similar ticket in Seen this before,
// and the place on a finished ticket where its writer (or the manager) can correct it. Everything here shows only
// with the "Remember the fix" switch on.
import { useState } from 'react';
import { useHub } from '../store/hub';
import { isOn } from '../model/features';
import { FIX_MAX, canAddFix, canCorrectFix, cleanFix, fixEvents, fixHistory, fixShown } from '../model/fixes';
import { findPerson } from '../model/logic';
import type { WorkItem } from '../model/types';

const REMINDER = 'No member details. Card and account numbers are masked when it’s saved.';
const day = (ts: string) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** On the Done sheet: one optional line for the team, apart from the message to the requester. */
export function FixLine({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { state } = useHub();
  if (!isOn(state.config, 'fixes')) return null;
  return (
    <label className="pl-field fx-field">
      <span className="pl-label">What fixed it? <span className="fx-opt" data-testid="fx-hint">Optional. The requester doesn’t see it. No member details.</span></span>
      <input className="pl-input" value={value} maxLength={FIX_MAX} onChange={(e) => onChange(e.target.value)} placeholder="e.g. Cleared the stuck job and restarted the spooler" data-testid="fx-line" />
    </label>
  );
}

/** On a P1 or P2 the owner already writes that line for the person on support: it is kept, not asked for again. */
export function FixShared() {
  const { state } = useHub();
  if (!isOn(state.config, 'fixes')) return null;
  return <p className="pl-quiet fx-quiet" data-testid="fx-shared">Also kept for the team as what fixed it. The requester doesn’t see this line. No member details.</p>;
}

/** Under a similar ticket in Seen this before. Nothing for a ticket without a saved fix. */
export function FixUnder({ item }: { item: WorkItem }) {
  const { state } = useHub();
  const fix = fixShown(state.config, item);
  if (!fix) return null;
  return <div className="fx-under" data-testid="fx-under"><span className="fx-tag">What fixed it</span> {fix.text}</div>;
}

/** On the ticket: the saved fix, its earlier wording, and Correct for the person who wrote it and the manager. */
export function FixNote({ item }: { item: WorkItem }) {
  const { state, me, readOnly, commit } = useHub();
  const cfg = state.config;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  if (!isOn(cfg, 'fixes')) return null;
  const fix = item.fix;
  const mayCorrect = !readOnly && canCorrectFix(cfg, item, me);
  const mayAdd = !readOnly && canAddFix(cfg, item, me);
  if (!fix && !mayAdd) return null;
  const name = (u: string) => findPerson(cfg, u)?.name ?? u;
  const earlier = fixHistory(item);
  const save = async () => {
    if (busy || !cleanFix(draft)) return;
    setBusy(true);
    try { if (await commit(fixEvents(cfg, item.id, draft))) { setEditing(false); setDraft(''); } } finally { setBusy(false); }
  };
  const form = (label: string) => (
    <div className="fx-form">
      <input className="fx-input" value={draft} maxLength={FIX_MAX} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} aria-label={label} placeholder="One line: what fixed it?" data-testid="fx-edit" />
      <button type="button" className="btn sm primary" disabled={busy || !cleanFix(draft) || cleanFix(draft) === fix?.text} onClick={() => void save()} data-testid="fx-save">Save</button>
      {fix && <button type="button" className="btn sm" onClick={() => { setEditing(false); setDraft(''); }}>Cancel</button>}
      <span className="small muted fx-remind">{REMINDER}</span>
    </div>
  );
  return (
    <section className="fx-note" aria-label="What fixed it" data-testid="fx-note">
      <div className="fx-head"><strong>What fixed it</strong> <span className="small muted">For the team. The requester doesn’t see it.</span></div>
      {fix && !editing && (
        <>
          <p className="fx-text" data-testid="fx-text">{fix.text}</p>
          <div className="small muted fx-by">
            {name(fix.by)} · {day(fix.ts)}{earlier.length ? ' · corrected' : ''}
            {mayCorrect && <button type="button" className="linkish" onClick={() => { setDraft(fix.text); setEditing(true); }} data-testid="fx-correct">Correct it</button>}
          </div>
          {earlier.length > 0 && (
            <details className="fx-earlier" data-testid="fx-earlier">
              <summary className="small">Earlier wording ({earlier.length})</summary>
              <ul>{[...earlier].reverse().map((f) => <li key={f.ts} className="small"><span className="fx-was">{f.text}</span> <span className="muted">{name(f.by)} · {day(f.ts)}</span></li>)}</ul>
            </details>
          )}
        </>
      )}
      {fix && editing && form('Correct what fixed it')}
      {!fix && form('What fixed it?')}
    </section>
  );
}
