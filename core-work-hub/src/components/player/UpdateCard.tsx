// An owed requester update, played in the player before normal work ("Requester updates play first").
// The draft is filled in; one tap picks the line that fits and the person can edit it. Nothing goes out until they
// press Send. The post is the hub's existing update step: a requester-visible note on the ticket as the signed-in
// person, then the hub's own record of the reply with the next-update date (which is what resets the update clock).
import { useRef, useState } from 'react';
import { useHub } from '../../store/hub';
import { sdRid, useSd } from '../ServiceDesk';
import { commTemplate } from '../../model/comms';
import { nextUpdateDate } from '../../model/dispatchComms';
import { todayISO, validDay } from '../../model/logic';
import { fmtBusiness, standardOf } from '../../model/comms';
import { UPDATE_LINES, owedTitle, ownerLastLine, suggestedLine, updateDraft, type OwedUpdate, type UpdateLine, type UpdatePlan } from '../../model/updates';
import type { NewEvent } from '../../model/types';
import { CopyOpen, useOnce } from './sheets';

const first = (n?: string) => (n ?? '').split(' ')[0];

export function UpdateCard({ u, plan, onSent, onLater }: { u: OwedUpdate; plan: UpdatePlan; onSent: () => void; onLater: () => void }) {
  const { state, me, commit, readOnly } = useHub();
  const sd = useSd();
  const { item, status } = u;
  const kind = status.kind;
  const defaultNext = nextUpdateDate(state.config, item.priority);
  const [next, setNext] = useState(item.next_update_due && item.next_update_due > todayISO() ? item.next_update_due : defaultNext);
  // A first reply starts from the hub's first-reply wording; everything else from the line that most likely fits.
  const [line, setLine] = useState<UpdateLine | null>(kind === 'first' ? null : suggestedLine(u));
  const draft = (l: UpdateLine | null, day: string) => (l ? updateDraft(state, u, l, day, me) : commTemplate(state, item, 'first', day, me));
  const [text, setText] = useState(() => draft(line, next));
  const suggested = useRef(text);
  const [posted, setPosted] = useState(false); // the note is on the ticket; only the hub's record is left to save
  const [problem, setProblem] = useState('');
  const { busy, run } = useOnce();
  const canSd = sd.canWrite(item);
  const dateOk = !!validDay(next);
  const owner = u.forOwner ? ownerLastLine(state, item) : undefined;
  const ownerName = u.forOwner ? first(state.config.people.find((p) => p.username === u.forOwner)?.name) || u.forOwner : '';
  const late = status.lateMinutes > 0 ? `${fmtBusiness(standardOf(state.config), status.lateMinutes)} late` : 'due today';
  const after = plan.batch.length - 1;

  const pick = (l: UpdateLine) => {
    setLine(l);
    const t = draft(l, dateOk ? next : defaultNext);
    setText(t);
    suggested.current = t;
  };
  const changeDate = (day: string) => {
    setNext(day);
    if (!validDay(day) || text !== suggested.current) return; // their own words stay as they are
    const t = draft(line, day);
    setText(t);
    suggested.current = t;
  };

  /** The hub's record of the reply, exactly as Log update saves it. The words themselves never go to the shared folder. */
  const record = (via: 'hub' | 'Service Desk'): NewEvent[] => {
    const ev: NewEvent[] = [];
    if (kind === 'first' && !item.owner && !item.ownerFromSource) ev.push({ type: 'item.update', item: item.id, data: { owner: me } });
    if (kind === 'first' && (item.owner === me || (!item.owner && !item.ownerFromSource)) && !item.acked) ev.push({ type: 'item.ack', item: item.id, data: {} });
    ev.push({ type: 'item.reply', item: item.id, data: { via, kind, nextUpdate: next } });
    return ev;
  };

  const send = () => run(async () => {
    setProblem('');
    if (!text.trim() || !dateOk || !sd.api) return;
    if (!posted) {
      try {
        await sd.api.note(sdRid(item)!, text.trim(), true);
      } catch (e) {
        setProblem(`Not posted. Service Desk said: ${(e as Error).message || 'no'}`);
        return; // it stays in the queue
      }
      setPosted(true); // from here a second press saves the record; it never posts (and emails the requester) twice
    }
    if (await commit(record('hub'))) onSent();
    else setProblem('Posted on the ticket, but the hub couldn’t save its record. Press Send again: it won’t post twice.');
  });
  const told = () => run(async () => { if (dateOk && (await commit(record('Service Desk')))) onSent(); });

  return (
    <div className="pl-between pl-update" data-testid="pl-update" data-item={item.id}>
      <p className="pl-eyebrow">{u.forOwner ? 'A requester is waiting · you’re on support' : 'A requester is waiting'}</p>
      <h2 className="pl-title" data-testid="pl-update-title">{owedTitle(u)}</h2>
      <p className="pl-meta">{[`#${item.source_id}`, item.priority, item.title].filter(Boolean).join(' · ')} · {late}</p>
      {u.forOwner && (
        <p className="pl-fact" data-testid="pl-owner-line">
          {owner ? <>From {first(owner.name)}: “{owner.text}”</> : <>Nothing from {ownerName} on it yet. Their ticket is on the right.</>}
        </p>
      )}
      <div className="pl-chips" role="radiogroup" aria-label="Which line fits">
        {UPDATE_LINES.map((l) => (
          <button key={l.key} type="button" role="radio" className="pl-chip" aria-checked={line === l.key} onClick={() => pick(l.key)} data-testid={`pl-line-${l.key}`}>{l.label}</button>
        ))}
      </div>
      <label className="pl-field">
        <span className="pl-label">Message{item.requester ? ` to ${item.requester}` : ' to the requester'}</span>
        <textarea className="pl-input" value={text} onChange={(e) => setText(e.target.value)} rows={4} data-testid="pl-message" />
      </label>
      <label className="pl-field pl-inline">
        <span className="pl-label">Next update by</span>
        <input type="date" className="pl-input pl-date" value={next} min={todayISO()} onChange={(e) => changeDate(e.target.value)} data-testid="pl-next-date" />
      </label>
      {!canSd && <p className="pl-problem" role="status" data-testid="pl-reason">You’re not connected to Service Desk on this PC. Copy it and send it from the ticket.</p>}
      {problem && <p className="pl-problem" role="alert" data-testid="pl-reason">{problem}</p>}
      {(!canSd || problem) && <CopyOpen text={text} item={item} />}
      <p className="pl-count" data-testid="pl-update-count">
        {after > 0 ? `${after} more after this` : 'Last one for now'}{plan.rest > 0 ? ` · ${plan.rest} more waiting` : ''}
      </p>
      <div className="pl-row end">
        <button type="button" className="pl-btn quiet" onClick={onLater} data-testid="pl-update-later">Later</button>
        <button type="button" className="pl-btn" disabled={busy || readOnly || !dateOk} onClick={() => void told()} title="You already put a note on the ticket, or called, emailed or messaged them" data-testid="pl-update-told">Already told them</button>
        <button type="button" className="pl-btn is-main" disabled={busy || readOnly || !canSd || !text.trim() || !dateOk} onClick={() => void send()} data-testid="pl-send">{busy ? 'Waiting for Service Desk…' : posted ? 'Save and get next' : 'Send and get next'}</button>
      </div>
    </div>
  );
}
