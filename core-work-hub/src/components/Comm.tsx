import { SdConnectDialog, sdRid, useSd } from './ServiceDesk';
import { useRef, useState } from 'react';
import { useHub } from '../store/hub';
import { commStatus, commTemplate, fmtBusiness, standardOf, type CommKind, type CommStatus } from '../model/comms';
import { findPerson, todayISO, validDay } from '../model/logic';
import { responseTargets } from '../model/priority';
import { nextUpdateDate } from '../model/dispatchComms';
import type { NewEvent, WorkItem } from '../model/types';
import { Icon, Modal, Tip, openLink, toast } from './ui';

/** The blank in the suggested status update (see commTemplate). */
const BLANK = '<what changed>';
const fmtDue = (d: Date) => d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Small status chip for cards and lists. Nothing when the ticket is on track. */
export function CommChip({ item }: { item: WorkItem }) {
  const { state } = useHub();
  const st = commStatus(state, item);
  if (!st || st.level === 'ok') return null;
  const std = standardOf(state.config);
  const cls = st.level === 'soon' ? 'warn' : 'bad';
  const short = st.kind === 'first' ? 'Response' : st.kind === 'follow-up' ? 'Follow-up' : 'Update';
  const lateBy = st.lateMinutes ? fmtBusiness(std, st.lateMinutes).replace(' business day', ' day') : '';
  const text =
    st.level === 'soon'
      ? `${short} due ${fmtDue(st.due)}`
      : st.level === 'overdue'
        ? `${short} late · ${lateBy}`
        : st.level === 'support'
          ? 'Escalated to support'
          : 'Escalated to Nick';
  return (
    <Tip
      className={`chip ${cls}`}
      content={
        <>
          <strong>{st.label}</strong>
          <p>Due {fmtDue(st.due)}{st.lateMinutes ? `, ${fmtBusiness(std, st.lateMinutes)} late` : ''}.</p>
          <p>{st.why}{st.responsible ? `: ${findPerson(state.config, st.responsible)?.name ?? st.responsible}` : ''}.</p>
          {st.last && <p className="muted">Last update {st.last.at.toLocaleString()} ({sourceText(st.last.source)}).</p>}
        </>
      }
    >
      <Icon name="bell" size={12} /> {text}
    </Tip>
  );
}

export const sourceText = (s: NonNullable<CommStatus['last']>['source']) =>
  s === 'sd-note' ? 'note in Service Desk' : s === 'sd-response' ? 'first response in Service Desk' : s === 'hub' ? 'logged in the hub' : 'Service Desk “Last Updated”, any change';

/**
 * Log that the requester was updated in Service Desk. Shows a ready-to-paste note that follows the standard
 * (ticket number, owner's name, date of the next update), opens the ticket, then records it and resets the clock.
 */
export function LogUpdateDialog({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const { state, me, commit } = useHub();
  const std = standardOf(state.config);
  const st = commStatus(state, item);
  const [kind, setKind] = useState<CommKind>(st?.kind ?? 'update');
  // The date fits the priority when Dispatcher basics is on (P1 today, P2 next business day, P3 two, P4 a week).
  const defaultNext = nextUpdateDate(state.config, item.priority);
  const [next, setNext] = useState(item.next_update_due && item.next_update_due > todayISO() ? item.next_update_due : defaultNext);
  const [text, setText] = useState(() => commTemplate(state, item, st?.kind ?? 'update', defaultNext, me));
  // The suggested wording follows the date and the kind only while it's still the suggestion. Once you've typed
  // your own note, changing the date leaves it alone.
  const suggested = useRef(text);
  const resuggest = (k: typeof kind, day: string) => {
    if (!validDay(day)) return;
    const t = commTemplate(state, item, k, day, me);
    if (text === suggested.current) setText(t);
    suggested.current = text === suggested.current ? t : suggested.current;
  };
  const dateOk = !!validDay(next);
  const [posted, setPosted] = useState(false); // the note is on the ticket; only the hub's record is left to save
  const [note, setNote] = useState('');
  const attempts = st?.attempts ?? 0;
  const sd = useSd();
  const direct = sd.canWrite(item);
  const [posting, setPosting] = useState(false);
  const [showToRequester, setShowToRequester] = useState(true);
  const [connectOpen, setConnectOpen] = useState(false);

  const save = async (postedFromHub = false) => {
    const ev: NewEvent[] = [];
    if (kind === 'first' && !item.owner && !item.ownerFromSource) ev.push({ type: 'item.update', item: item.id, data: { owner: me } });
    if (kind === 'first' && (item.owner === me || (!item.owner && !item.ownerFromSource)) && !item.acked) ev.push({ type: 'item.ack', item: item.id, data: {} });
    ev.push({ type: 'item.reply', item: item.id, data: { via: postedFromHub ? 'hub' : 'Service Desk', kind, nextUpdate: next, note: note.trim() || undefined } });
    if (!dateOk) return void toast('Pick the date of the next update.');
    if (await commit(ev)) {
      toast(`${postedFromHub ? `Posted on #${item.source_id} in Service Desk as you.` : 'Logged.'} Next update due ${new Date(next + 'T12:00:00').toLocaleDateString()}.`);
      onClose();
    }
  };

  // No "I posted it" click needed: the sync reads the ticket's last note, so the reminder clears by itself at the
  // next sync once the note is on the ticket.
  const copyAndOpen = async () => {
    try { await navigator.clipboard?.writeText(text.trim()); } catch { /* clipboard blocked: the note is still on screen */ }
    openLink(item.source_url!);
    toast('Note copied. Paste it on the ticket; the reminder clears by itself at the next sync (within 15 minutes).');
    onClose();
  };

  const postToSd = async () => {
    if (!sd.api || !text.trim()) return;
    if (!dateOk) return void toast('Pick the date of the next update.');
    if (posted) return void save(true); // already on the ticket: don't post it (and email the requester) twice
    setPosting(true);
    try {
      await sd.api.note(sdRid(item)!, text.trim(), showToRequester);
    } catch (e) {
      setPosting(false);
      toast(`Not posted. Service Desk said: ${(e as Error).message}`);
      return;
    }
    setPosting(false);
    setPosted(true);
    await save(true);
  };

  // The suggested "Status update" has a blank to fill in. Posting it as it is sends the requester "<what changed>".
  const blank = text.includes(BLANK);
  const toTicket = direct || (item.source === 'SD' && !!item.source_url); // the main button puts the note on the ticket
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const selectBlank = () => {
    const el = noteBox.current;
    const at = el ? el.value.indexOf(BLANK) : -1;
    if (!el || at < 0) return;
    el.focus();
    el.setSelectionRange(at, at + BLANK.length);
  };
  const cancel = <button className="btn" onClick={onClose}>Cancel</button>;
  const told = <button className="btn" onClick={() => save(false)} title="You already put a note on the ticket, or called, emailed or messaged them: record it here so the clock resets">Already told them</button>;

  return (
    <Modal
      open
      onClose={onClose}
      title={<span title={item.title}>Update the requester · #{item.source_id}</span>}
      footer={direct ? (
        <>
          {cancel}
          {told}
          <button className="btn primary" disabled={posting || !text.trim() || !dateOk || (blank && !posted)} onClick={postToSd}><Icon name="check" size={16} /> {posting ? 'Posting…' : posted ? 'Posted. Save it in the hub' : 'Post to Service Desk as you'}</button>
        </>
      ) : item.source === 'SD' && item.source_url ? (
        <>
          {cancel}
          {told}
          <button className="btn primary" disabled={blank || !text.trim()} onClick={copyAndOpen} title={`Copies the note and opens #${item.source_id} in Service Desk to paste it`}><Icon name="link" size={16} /> Copy note and open the ticket</button>
        </>
      ) : (
        <>
          {cancel}
          <button className="btn primary" onClick={() => save(false)}><Icon name="check" size={16} /> I updated the requester</button>
        </>
      )}
    >
      {st && (
        <div className={`banner lu-due ${st.lateMinutes ? 'error' : st.level === 'soon' ? 'warn' : 'info'}`}>
          {st.label} {st.lateMinutes ? `was due ${fmtDue(st.due)} (${fmtBusiness(std, st.lateMinutes)} late)` : `due ${fmtDue(st.due)}`}.
          {st.last ? ` Last update ${fmtDue(st.last.at)} (${sourceText(st.last.source)}).` : ' No update recorded yet.'}
        </div>
      )}
      <div className="row wrap lu-top">
        <div className="seg" role="radiogroup" aria-label="Kind of update">
          {(['first', 'update', 'follow-up'] as const).map((k) => (
            <button key={k} role="radio" aria-checked={kind === k} onClick={() => { setKind(k); resuggest(k, next); }}>
              {k === 'first' ? 'First response' : k === 'follow-up' ? 'Requester follow-up' : 'Status update'}
            </button>
          ))}
        </div>
        <label className="lu-next">
          <span>Next update by</span>
          <input className="input" type="date" max="9999-12-31" min={todayISO()} value={next} onChange={(e) => { setNext(e.target.value); resuggest(kind, e.target.value); }} />
        </label>
      </div>
      {kind === 'follow-up' && attempts >= 1 && (
        <div className="banner warn">
          {attempts + 1 >= standardOf(state.config).followUpAttempts
            ? 'This is the third attempt: per the standard, close the ticket in Service Desk as “Requester Unresponsive”.'
            : 'Second attempt: per the standard, copy the requester’s manager.'}
        </div>
      )}
      <label className="field">
        <span>{direct ? 'Note for the requester' : 'Note for the requester (paste into Service Desk)'}</span>
        <textarea ref={noteBox} className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} data-autofocus={BLANK} aria-describedby={blank && toTicket ? 'lu-blank' : undefined} />
      </label>
      {blank && toTicket && !posted && (
        <p id="lu-blank" className="small lu-blank" style={{ margin: 0 }}>
          Say what changed in place of <button className="linkish" onClick={selectBlank}>{BLANK}</button> before it goes on the ticket.
        </p>
      )}
      {direct && (
        <label className="sd-post-note">
          <input type="checkbox" checked={showToRequester} onChange={(e) => setShowToRequester(e.target.checked)} />
          The requester can see this note (and gets the usual Service Desk email)
        </label>
      )}
      {!direct && sd.available && !sd.status?.connected && item.source === 'SD' && (
        <p className="small muted" style={{ margin: 0 }}>
          <button className="linkish" onClick={() => setConnectOpen(true)}>Connect Service Desk</button> and the hub posts it for you.
        </p>
      )}
      <details className="lu-team">
        <summary>Add a note for the team</summary>
        <label className="field">
          <span>Hub note (optional)</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Called the requester; vendor ETA Friday" />
        </label>
      </details>
      {connectOpen && <SdConnectDialog open onClose={() => setConnectOpen(false)} />}
    </Modal>
  );
}

/** One line for the top of the ticket: what the requester is owed next, and when. */
export function CommNext({ item }: { item: WorkItem }) {
  const { state } = useHub();
  const st = commStatus(state, item);
  if (!st) return null;
  const std = standardOf(state.config);
  return (
    <span className="comm-next" data-testid="comm-next">
      {st.label} due {fmtDue(st.due)}{' '}
      {st.level !== 'ok' && <span className={`chip ${st.level === 'soon' ? 'warn' : 'bad'}`}>{st.lateMinutes ? `${fmtBusiness(std, st.lateMinutes)} late` : 'due soon'}</span>}
    </span>
  );
}

/** Is there a communication clock on this ticket at all? (No clock, no "Log update".) */
export const useHasComm = (item: WorkItem) => !!commStatus(useHub().state, item);

/** Communication standard for the card details: last update, who acts, the target, and what was logged. */
export function CommSection({ item }: { item: WorkItem }) {
  const { state } = useHub();
  const st = commStatus(state, item);
  if (!st) return null;
  const std = standardOf(state.config);
  const tg = responseTargets(state.config);
  const name = (u?: string) => findPerson(state.config, u)?.name ?? u ?? '—';
  return (
    <section className="stack">
      <dl className="kv">
        <dt>Next</dt>
        <dd>
          <strong>{st.label}</strong> due {fmtDue(st.due)}{' '}
          {st.level !== 'ok' && <span className={`chip ${st.level === 'soon' ? 'warn' : 'bad'}`}>{st.lateMinutes ? `${fmtBusiness(std, st.lateMinutes)} late` : 'due soon'}</span>}
        </dd>
        <dt>Last update</dt>
        <dd>{st.last ? `${st.last.at.toLocaleString()} · ${sourceText(st.last.source)}${st.last.by ? ` by ${name(st.last.by)}` : ''}` : 'None recorded'}</dd>
        <dt>Who acts</dt>
        <dd>{name(st.responsible)} <span className="muted small">({st.why})</span></dd>
        <dt>Target</dt>
        <dd className="small">
          {st.critical
            ? `P1: first response within ${tg.p1First}, then updates every ${tg.p1Update} until resolved.`
            : `First response within ${tg.first}, then updates at least every ${tg.update}.`}
        </dd>
      </dl>
      {(item.commLog ?? []).length > 0 && (
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          {[...(item.commLog ?? [])].reverse().slice(0, 5).map((c) => (
            <li key={c.ts}>{new Date(c.ts).toLocaleString()} · {name(c.user)} logged {c.kind === 'first' ? 'a first response' : c.kind === 'follow-up' ? 'a follow-up' : 'an update'}{c.note ? `: ${c.note}` : ''}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
