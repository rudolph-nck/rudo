// The player's sheets: Done, Stuck, "What came up?", "What's more urgent?", and the message support sends for an
// owner on a P1 or P2. Each one shows the words before anything is sent, and sends once however often it's pressed.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useHub } from '../../store/hub';

import { useUi } from '../actions';
import { Icon, openLink, toast } from '../ui';
import { DEFAULT_CLOSE_STATUS, sdRid, sdStatusOptions, useSd, useSdStatus } from '../ServiceDesk';
import { findPerson, todayISO } from '../../model/logic';
import { suggestHelpers } from '../../model/asks';
import type { MyItem } from '../../model/mywork';
import {
  PAUSE_REASONS, STEP_MINUTES, WAIT_LABEL, asksForHelp, doneKind, doneMessage, fmtDay, fmtMinutes, hoursOf, lookAgainChoices, matchWaitStatus, relayMessage, relayNote,
  relayTo, roundMinutes, stuckMessage, taskDoneMessage, timeBucketFor, waitPhrase, type PauseReason, type PlayerClock, type Relay,
} from '../../model/player';
import { WAIT_ONS, type NewEvent, type WaitOn, type WorkItem } from '../../model/types';
import { doneFixEvents } from '../../model/fixes';
import { FixLine, FixShared } from '../Fixes';

const newId = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const first = (n?: string) => (n ?? '').split(' ')[0];

/** One press, one send: a second press while the first is still going does nothing. */
export function useOnce() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try { await f(); } finally { lock.current = false; setBusy(false); }
  };
  return { busy, run };
}

async function copyText(text: string) {
  try { await navigator.clipboard?.writeText(text.trim()); toast('Copied.'); } catch { toast('Couldn’t copy: select the text and copy it yourself.'); }
}

/** Copy the words and open the ticket where it lives: the way out when the hub can't send it for you. */
export function CopyOpen({ text, item, label }: { text: string; item: WorkItem; label?: string }) {
  return (
    <div className="pl-row">
      {!!text.trim() && <button type="button" className="pl-btn" onClick={() => void copyText(text)} data-testid="pl-copy"><Icon name="link" size={15} /> Copy message</button>}
      {item.source_url && <button type="button" className="pl-btn" onClick={() => openLink(item.source_url!)} data-testid="pl-open-src">{label ?? (item.source === 'Wrike' ? 'Open in Wrike' : 'Open ticket')}</button>}
    </div>
  );
}

/** Time to log: the person's number, in steps of 5. At 0 nothing is logged. */
function Minutes({ value, onChange }: { value: number; onChange: (m: number) => void }) {
  return (
    <div className="pl-minutes" role="group" aria-label="Time to log">
      <span className="pl-label">Time to log</span>
      <button type="button" className="pl-step" aria-label="5 minutes less" disabled={value <= 0} onClick={() => onChange(roundMinutes(value - STEP_MINUTES))}>−</button>
      <output data-testid="pl-minutes" aria-live="polite">{fmtMinutes(value)}</output>
      <button type="button" className="pl-step" aria-label="5 minutes more" onClick={() => onChange(roundMinutes(value + STEP_MINUTES))}>+</button>
      <span className="pl-quiet">{value === 0 ? 'Nothing is logged at 0.' : 'Logged when you send.'}</span>
    </div>
  );
}

function Sheet({ title, sub, children, onClose, testid }: { title: string; sub?: ReactNode; children: ReactNode; onClose: () => void; testid: string }) {
  return (
    <section className="pl-sheet" aria-label={title} data-testid={testid} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div className="pl-sheet-head">
        <h3>{title}</h3>
        <button type="button" className="pl-x" onClick={onClose} aria-label="Close without sending">Cancel</button>
      </div>
      {sub && <p className="pl-sub">{sub}</p>}
      {children}
    </section>
  );
}

/** The time.log entry for confirmed minutes: the existing event, the bucket the hub already picks, on the clock's day. */
export function timeEvent(item: WorkItem | undefined, onSupport: boolean, minutes: number, day: string): NewEvent[] {
  return minutes > 0 ? [{ type: 'time.log', ...(item ? { item: item.id } : {}), data: { bucket: timeBucketFor(item, onSupport), hours: hoursOf(minutes), date: day } }] : [];
}
function useTimeEvent(item: WorkItem | undefined, onSupport: boolean, clock: PlayerClock) {
  return (minutes: number): NewEvent[] => timeEvent(item, onSupport, minutes, clock.today?.() ?? todayISO());
}

interface SheetProps {
  x: MyItem;
  onSupport: boolean;
  clock: PlayerClock;
  onClose: () => void;
  /** It's finished or parked: bring up the next one. */
  onNext: (fromId: string) => void;
}

// ---------------------------------------------------------------- Done

export function DoneSheet({ x, onSupport, clock, onClose, onNext }: SheetProps) {
  const { state, me, commit } = useHub();
  const { requestMove } = useUi();
  const sd = useSd();
  const setSdStatus = useSdStatus();
  const item = x.item;
  const kind = useMemo(() => doneKind(state, item, me), [state, item, me]);
  const support = kind.kind === 'sd' ? relayTo(state, item, me) : undefined;
  const supportName = first(findPerson(state.config, support)?.name) || support;
  // The line is kept as the fix only if it was written as the one line for support, not seeded as a message to the requester.
  const relayAtOpen = useRef(!!support);
  const [text, setText] = useState(() => (kind.kind === 'task' ? taskDoneMessage(state, item, kind.task, kind.next, me) : support ? '' : doneMessage(state, item, me)));
  const [minutes, setMinutes] = useState(() => roundMinutes(clock.minutesFor(item.id)));
  const [told, setTold] = useState(false);
  const [docs, setDocs] = useState<'done' | 'na' | 'todo'>('na');
  const [problem, setProblem] = useState('');
  // Remember the fix: the optional line for the team (nothing is saved with the switch off, or when it's left empty).
  const [fix, setFix] = useState('');
  const { busy, run } = useOnce();
  const timeEv = useTimeEvent(item, onSupport, clock);
  const closeStatus = DEFAULT_CLOSE_STATUS;
  const canSd = sd.canWrite(item);
  const whyNot = !sd.api || !sd.available ? 'Saving to Service Desk from the hub isn’t set up on this PC.' : !sd.status?.connected ? 'You’re not connected to Service Desk on this PC.' : !sdRid(item) ? 'The hub doesn’t have this ticket’s Service Desk ID yet.' : 'Saving to Service Desk is switched off right now.';

  const finish = async (events: NewEvent[]) => {
    if (events.length) await commit(events);
    clock.settle?.(item.id);
    onNext(item.id);
  };

  const send = () => run(async () => {
    setProblem('');
    if (kind.kind === 'sd' && support) {
      // P1 / P2: the person on support tells the requester. They get the facts; the ticket closes when they send.
      const ok = await commit([{ type: 'ask.add', item: item.id, data: { id: newId('rl'), to: support, kind: 'help', note: relayNote('done', text), relay: { what: 'done' } } }, ...doneFixEvents(state.config, item.id, { ownerLine: relayAtOpen.current ? text : undefined }), ...timeEv(minutes)]);
      if (!ok) { setProblem('The hub couldn’t save that. Try again.'); return; }
      clock.settle?.(item.id);
      toast(`${supportName} will tell the requester and close it.`);
      onNext(item.id);
      return;
    }
    if (kind.kind === 'sd') {
      if (!text.trim()) { setProblem('Write the message first: the requester sees it as the resolution.'); return; }
      // One thing reaches the requester: the close, with these words as its resolution. No separate note.
      const r = await setSdStatus(item, closeStatus, text);
      if (r === 'skipped') { setProblem(whyNot); return; }
      if (r !== 'done') { setProblem(`Service Desk didn’t close it: ${r}`); return; }
      await finish([...timeEv(minutes), ...doneFixEvents(state.config, item.id, { line: fix })]);
      return;
    }
    if (kind.kind === 'task') {
      const ok = await requestMove(kind.task, 'Done', { checks: { told }, extra: timeEv(minutes) });
      if (!ok) { setProblem('That part wasn’t marked done.'); return; }
      clock.settle?.(item.id);
      onNext(item.id);
      return;
    }
    const extra: NewEvent[] = [...timeEv(minutes), ...doneFixEvents(state.config, item.id, { line: fix }), ...(docs === 'todo' ? [{ type: 'todo.add', data: { id: `td-${Date.now().toString(36)}`, text: `Document: ${item.title}` } } as NewEvent] : [])];
    const ok = await requestMove(item, 'Done', { checks: { told, docs }, extra });
    if (!ok) { setProblem('It wasn’t marked done.'); return; }
    clock.settle?.(item.id);
    onNext(item.id);
  });

  if (kind.kind === 'sd' && support) {
    return (
      <Sheet title="Done" testid="pl-done" onClose={onClose} sub={<>On a {item.priority} the requester hears from one person. <strong>{supportName}</strong> is on support and sends the message; you move on.</>}>
        <label className="pl-field">
          <span className="pl-label">One line for {supportName}: what fixed it?</span>
          <input className="pl-input" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="e.g. Restarted the print service on the branch server" autoFocus data-testid="pl-line" />
        </label>
        <FixShared />
        <Minutes value={minutes} onChange={setMinutes} />
        {problem && <p className="pl-problem" role="alert">{problem}</p>}
        <div className="pl-row end">
          <button type="button" className="pl-btn is-main" disabled={busy || !text.trim()} onClick={() => void send()} data-testid="pl-send">Hand to {supportName} and get next</button>
        </div>
      </Sheet>
    );
  }

  if (kind.kind === 'sd') {
    return (
      <Sheet title="Done" testid="pl-done" onClose={onClose} sub={<>This closes #{item.source_id} in Service Desk as <strong>{closeStatus}</strong>. The requester sees these words as the resolution: one message, nothing else is posted.</>}>
        <label className="pl-field">
          <span className="pl-label">Message{item.requester ? ` to ${item.requester}` : ' to the requester'}</span>
          <textarea className="pl-input" value={text} onChange={(e) => setText(e.target.value)} rows={4} autoFocus data-testid="pl-message" />
        </label>
        <FixLine value={fix} onChange={setFix} />
        <Minutes value={minutes} onChange={setMinutes} />
        {!canSd && <p className="pl-problem" role="status" data-testid="pl-reason">{whyNot} Nothing was sent. Copy the message and close it in Service Desk; it leaves your list on the next sync.</p>}
        {problem && <p className="pl-problem" role="alert" data-testid="pl-reason">{problem} The ticket stays with you. Nothing was logged.</p>}
        {(!canSd || problem) && <CopyOpen text={text} item={item} />}
        <div className="pl-row end">
          <button type="button" className="pl-btn is-main" disabled={busy || !canSd} onClick={() => void send()} data-testid="pl-send">{busy ? 'Waiting for Service Desk…' : 'Send and get next'}</button>
        </div>
      </Sheet>
    );
  }

  if (kind.kind === 'task') {
    return (
      <Sheet title="Done with this part" testid="pl-done" onClose={onClose} sub={<>Finishes <strong>{kind.task.title}</strong>. The project stays open{kind.left ? ` (${kind.left} more of yours)` : ''}.</>}>
        {item.requester && (
          <>
            <label className="pl-field">
              <span className="pl-label">Update for {item.requester}</span>
              <textarea className="pl-input" value={text} onChange={(e) => setText(e.target.value)} rows={3} data-testid="pl-message" />
            </label>
            <p className="pl-quiet">The hub can’t post to {item.source === 'Wrike' ? 'Wrike' : 'the requester'} for you. Copy it and send it yourself.</p>
            <CopyOpen text={text} item={item} />
            <label className="pl-check"><input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} /> I sent it</label>
          </>
        )}
        <Minutes value={minutes} onChange={setMinutes} />
        {problem && <p className="pl-problem" role="alert">{problem}</p>}
        <div className="pl-row end">
          <button type="button" className="pl-btn is-main" disabled={busy} onClick={() => void send()} data-testid="pl-send">Done with this part, get next</button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title="Done" testid="pl-done" onClose={onClose}>
      {item.requester && (
        <>
          <label className="pl-field">
            <span className="pl-label">Message to {item.requester}</span>
            <textarea className="pl-input" value={text} onChange={(e) => setText(e.target.value)} rows={3} data-testid="pl-message" />
          </label>
          <p className="pl-quiet">This one isn’t in Service Desk, so the hub can’t send it. Copy it and send it yourself.</p>
          <CopyOpen text={text} item={item} />
          <label className="pl-check"><input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} data-testid="pl-told" /> I told {item.requester}</label>
        </>
      )}
      <div className="pl-field">
        <span className="pl-label">Anything to write down?</span>
        <div className="pl-chips" role="radiogroup" aria-label="Documentation">
          {([['na', 'Nothing to add'], ['done', 'Already written up'], ['todo', 'Remind me to']] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={docs === k} className="pl-chip" onClick={() => setDocs(k)}>{l}</button>
          ))}
        </div>
      </div>
      <FixLine value={fix} onChange={setFix} />
      <Minutes value={minutes} onChange={setMinutes} />
      {problem && <p className="pl-problem" role="alert">{problem}</p>}
      <div className="pl-row end">
        <button type="button" className="pl-btn is-main" disabled={busy} onClick={() => void send()} data-testid="pl-send">Done and get next</button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- Stuck

export function StuckSheet({ x, onSupport, clock, onClose, onNext }: SheetProps) {
  const { state, me, commit } = useHub();
  const { requestMove } = useUi();
  const sd = useSd();
  const setSdStatus = useSdStatus();
  const item = x.item;
  const cfg = state.config;
  const [on, setOn] = useState<WaitOn | undefined>();
  const [what, setWhat] = useState('');
  const choices = useMemo(() => lookAgainChoices(), []);
  const [until, setUntil] = useState(choices[0].date);
  const helpers = useMemo(() => suggestHelpers(state, item, me).filter((h) => findPerson(cfg, h.username)?.role !== 'manager'), [state, item, me, cfg]);
  const manager = cfg.people.find((p) => p.role === 'manager' && p.username !== me);
  const [mate, setMate] = useState('');
  const who = on === 'manager' ? manager?.username : mate || helpers[0]?.username;
  const synced = item.source === 'SD' && !!state.snapshot?.items.some((t) => t.source === 'SD' && t.source_id === item.source_id);
  const statusPick = useMemo(() => (on && synced ? matchWaitStatus(state, sdStatusOptions(state), on) : undefined), [state, on, synced]);
  const [chosen, setChosen] = useState('');
  const status = statusPick?.status ?? (statusPick?.ask ? chosen : '');
  const support = synced ? relayTo(state, item, me) : undefined;
  const supportName = first(findPerson(cfg, support)?.name) || support;
  const template = on ? stuckMessage(state, item, on, what, until, me) : '';
  const [edited, setEdited] = useState<string | undefined>();
  const text = edited ?? template;
  const [minutes, setMinutes] = useState(() => roundMinutes(clock.minutesFor(item.id)));
  const [problem, setProblem] = useState('');
  const { busy, run } = useOnce();
  const timeEv = useTimeEvent(item, onSupport, clock);
  const help = !!on && asksForHelp(on);
  // Who writes to the requester: nobody when it's a colleague we're waiting on (nothing has changed for them yet).
  const tellsRequester = !!on && !help && !!item.requester;
  const ownerSends = tellsRequester && synced && !support;
  const canSd = sd.canWrite(item);
  const wait = (): NewEvent => ({ type: 'item.update', item: item.id, data: { wait: { on: on!, ...(what.trim() ? { what: what.trim().slice(0, 160) } : {}), until } } });
  const whyNot = !sd.status?.connected ? 'You’re not connected to Service Desk on this PC.' : 'The hub can’t save to Service Desk for this ticket right now.';

  const parked = async (events: NewEvent[]) => {
    if (events.length && !(await commit(events))) { setProblem('The hub couldn’t save that. Try again.'); return; }
    clock.settle?.(item.id);
    onNext(item.id);
  };

  const send = (hubOnly = false) => run(async () => {
    setProblem('');
    if (!on) return;
    if (help) {
      if (!who) { setProblem('Nobody to ask right now.'); return; }
      // A teammate or the manager: the existing Ask for help. It stays yours; nothing is sent to the requester.
      await parked([wait(), { type: 'ask.add', item: item.id, data: { id: newId('ask'), to: who, kind: 'help', ...(what.trim() ? { note: what.trim() } : {}) } }, ...timeEv(minutes)]);
      toast(`Asked ${first(findPerson(cfg, who)?.name) || who}. It’s on their My work page.`);
      return;
    }
    if (!synced) {
      const ok = item.column === 'Waiting' ? await commit([wait(), ...timeEv(minutes)]) : await requestMove(item, 'Waiting', { extra: [wait(), ...timeEv(minutes)] });
      if (!ok) { setProblem('It wasn’t moved to Waiting.'); return; }
      clock.settle?.(item.id);
      onNext(item.id);
      return;
    }
    if (hubOnly) { await parked([wait(), ...timeEv(minutes)]); return; }
    if (!status) { setProblem('Pick the Service Desk status first.'); return; }
    const r = await setSdStatus(item, status);
    if (r === 'skipped') { setProblem(whyNot); return; }
    if (r !== 'done') { setProblem(`Service Desk didn’t change it: ${r}`); return; }
    const events: NewEvent[] = [wait(), ...timeEv(minutes)];
    if (support) events.push({ type: 'ask.add', item: item.id, data: { id: newId('rl'), to: support, kind: 'help', note: relayNote('stuck', what), relay: { what: 'stuck', on, until } } });
    else if (ownerSends && text.trim()) {
      try {
        await sd.api!.note(sdRid(item)!, text.trim(), true);
        events.push({ type: 'item.reply', item: item.id, data: { via: 'hub', kind: 'update', nextUpdate: until } });
      } catch (e) {
        await commit(events);
        clock.settle?.(item.id); // the time is logged: a second try must not log it again
        setMinutes(0);
        setProblem(`The status is saved, but the message didn’t post: ${(e as Error).message || 'Service Desk said no'}. Copy it and post it on the ticket.`);
        return;
      }
    }
    await parked(events);
    if (support) toast(`${supportName} will tell the requester.`);
  });

  const ready = !!on && !!what.trim() && !!until && (!help || !!who);
  return (
    <Sheet title="Stuck" testid="pl-stuck" onClose={onClose}>
      <div className="pl-field">
        <span className="pl-label">Who are you waiting on?</span>
        <div className="pl-chips" role="radiogroup" aria-label="Who are you waiting on?">
          {WAIT_ONS.filter((k) => k !== 'manager' || manager).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={on === k} className="pl-chip" onClick={() => { setOn(k); setEdited(undefined); setProblem(''); }} data-testid={`pl-on-${k}`}>{k === 'manager' ? first(manager?.name) || WAIT_LABEL[k] : WAIT_LABEL[k]}</button>
          ))}
        </div>
      </div>
      {on === 'teammate' && helpers.length > 0 && (
        <label className="pl-field">
          <span className="pl-label">Who</span>
          <select className="pl-input" value={who ?? ''} onChange={(e) => setMate(e.target.value)} aria-label="Which teammate">
            {helpers.map((h) => <option key={h.username} value={h.username}>{findPerson(cfg, h.username)?.name ?? h.username}{h.why ? ` (${h.why})` : ''}</option>)}
          </select>
        </label>
      )}
      <label className="pl-field">
        <span className="pl-label">What do you need from them? (one line)</span>
        <input className="pl-input" value={what} maxLength={160} onChange={(e) => setWhat(e.target.value)} placeholder="e.g. The firmware file for the scanner" data-testid="pl-what" />
      </label>
      <div className="pl-field">
        <span className="pl-label">Look again</span>
        <div className="pl-chips">
          {choices.map((c) => <button key={c.date} type="button" className="pl-chip" aria-pressed={until === c.date} onClick={() => setUntil(c.date)}>{c.label}</button>)}
          <input type="date" className="pl-input date" value={until} min={todayISO()} onChange={(e) => e.target.value && setUntil(e.target.value)} aria-label="Look again on" data-testid="pl-until" />
        </div>
      </div>
      {on && synced && !help && (
        <div className="pl-field" data-testid="pl-status">
          <span className="pl-label">Service Desk status</span>
          {statusPick?.status ? (
            <p className="pl-fact">Changes to <strong>{statusPick.status}</strong> when you send.</p>
          ) : (
            <>
              <p className="pl-quiet">None of your Service Desk statuses clearly means “waiting on {waitPhrase(on)}”. Which one?</p>
              <div className="pl-chips" role="radiogroup" aria-label="Service Desk status">
                {(statusPick?.options ?? []).map((o) => <button key={o} type="button" role="radio" aria-checked={chosen === o} className="pl-chip" onClick={() => setChosen(o)}>{o}</button>)}
              </div>
            </>
          )}
        </div>
      )}
      {on && help && <p className="pl-fact">{first(findPerson(cfg, who)?.name) || 'They'} gets this as a request for help. It stays yours, and nothing is sent to the requester.</p>}
      {on && tellsRequester && support && <p className="pl-fact" data-testid="pl-relay-note">On a {item.priority} the requester hears from one person: <strong>{supportName}</strong> is on support and sends the update from what you put above.</p>}
      {on && tellsRequester && !support && (
        <label className="pl-field">
          <span className="pl-label">Message to {item.requester}{ownerSends ? '' : ' (copy it and send it yourself)'}</span>
          <textarea className="pl-input" value={text} onChange={(e) => setEdited(e.target.value)} rows={3} data-testid="pl-message" />
        </label>
      )}
      {on && tellsRequester && !support && !ownerSends && <CopyOpen text={text} item={item} />}
      <Minutes value={minutes} onChange={setMinutes} />
      {on && synced && !help && !canSd && <p className="pl-problem" role="status" data-testid="pl-reason">{whyNot} Nothing was sent. Copy the message, change the ticket in Service Desk, then come back.</p>}
      {problem && <p className="pl-problem" role="alert" data-testid="pl-reason">{problem}</p>}
      {on && synced && !help && (!canSd || problem) && <CopyOpen text={support ? '' : text} item={item} />}
      <div className="pl-row end">
        {on && synced && !help && !canSd && <button type="button" className="pl-btn" disabled={busy || !ready} onClick={() => void send(true)} data-testid="pl-did-it">I changed it there, get next</button>}
        <button type="button" className="pl-btn is-main" disabled={busy || !ready || (synced && !help && (!canSd || !status))} onClick={() => void send()} data-testid="pl-send">
          {busy ? 'Saving…' : help ? 'Ask and get next' : synced ? (support ? `Hand to ${supportName} and get next` : 'Send and get next') : 'Park it and get next'}
        </button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- Pause: "What came up?"

export function PauseSheet({ onPick, onClose }: { onPick: (why?: PauseReason) => void; onClose: () => void }) {
  return (
    <Sheet title="What came up?" testid="pl-pause" onClose={onClose}>
      <div className="pl-chips big">
        {PAUSE_REASONS.map((r) => <button key={r.key} type="button" className="pl-chip" onClick={() => onPick(r.key)} data-testid={`pl-why-${r.key}`}>{r.label}</button>)}
      </div>
      <div className="pl-row end">
        <button type="button" className="pl-btn quiet" onClick={onClose}>Never mind, keep going</button>
        <button type="button" className="pl-btn" onClick={() => onPick(undefined)} data-testid="pl-why-skip">Skip the question</button>
      </div>
    </Sheet>
  );
}

/** An urgent ticket came up: pick what to play instead. The current one goes back on top. */
export function UrgentSheet({ options, onPlay, onNew, onClose }: { options: MyItem[]; onPlay: (x: MyItem) => void; onNew: () => void; onClose: () => void }) {
  return (
    <Sheet title="What’s more urgent?" testid="pl-urgent" onClose={onClose} sub="Pick it and it plays now. What you were on goes back to the top of your list.">
      <ul className="pl-pick">
        {options.slice(0, 6).map((o) => (
          <li key={o.item.id}>
            <button type="button" onClick={() => onPlay(o)} data-testid="pl-urgent-pick">
              <span className="t">{o.item.title}</span>
              <span className="m">{[o.item.priority, o.item.source === 'SD' && o.item.source_id ? `#${o.item.source_id}` : undefined, o.item.requester].filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        ))}
        {options.length === 0 && <li className="pl-quiet">Nothing else is on your list.</li>}
      </ul>
      <div className="pl-row end">
        <button type="button" className="pl-btn" onClick={onNew}>It’s not on my list: new ticket</button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- support sends an owner's message (P1 / P2)

export function RelayCard({ relay, onLater }: { relay: Relay; onLater: () => void }) {
  const { state, me, commit } = useHub();
  const sd = useSd();
  const setSdStatus = useSdStatus();
  const { item, ask } = relay;
  const owner = findPerson(state.config, ask.from)?.name ?? ask.from;
  const done = relay.relay.what === 'done';
  const [text, setText] = useState(() => relayMessage(state, relay, me));
  const [problem, setProblem] = useState('');
  const { busy, run } = useOnce();
  const canSd = sd.canWrite(item);
  const close = (): NewEvent => ({ type: 'ask.update', item: item.id, data: { id: ask.id, status: 'done' } });

  const send = () => run(async () => {
    setProblem('');
    if (!text.trim()) return;
    if (done) {
      const r = await setSdStatus(item, DEFAULT_CLOSE_STATUS, text);
      if (r !== 'done') { setProblem(r === 'skipped' ? 'You’re not connected to Service Desk on this PC.' : `Service Desk didn’t close it: ${r}`); return; }
      await commit([close()]);
      return;
    }
    try { await sd.api!.note(sdRid(item)!, text.trim(), true); } catch (e) { setProblem(`The message didn’t post: ${(e as Error).message || 'Service Desk said no'}`); return; }
    await commit([{ type: 'item.reply', item: item.id, data: { via: 'hub', kind: 'update', ...(relay.relay.until ? { nextUpdate: relay.relay.until } : {}) } }, close()]);
  });

  return (
    <div className="pl-between" data-testid="pl-relay">
      <p className="pl-eyebrow">A message for you to send</p>
      <h2 className="pl-title">{item.title}</h2>
      <p className="pl-meta">{done ? `${owner} finished this ${item.priority}.` : `${owner} is stuck on this ${item.priority}${relay.relay.on ? `, waiting on ${waitPhrase(relay.relay.on, state)}` : ''}${relay.relay.until ? ` until ${fmtDay(relay.relay.until)}` : ''}.`} You’re on support, so the requester hears it from you.</p>
      {ask.note && <p className="pl-fact">From {first(owner)}: “{ask.note.replace(/^(Done|Stuck)[^:]*:\s*/i, '')}”</p>}
      <label className="pl-field">
        <span className="pl-label">Message{item.requester ? ` to ${item.requester}` : ' to the requester'}{done ? ' (closes the ticket with this as the resolution)' : ''}</span>
        <textarea className="pl-input" value={text} onChange={(e) => setText(e.target.value)} rows={4} data-testid="pl-message" />
      </label>
      {!canSd && <p className="pl-problem" role="status" data-testid="pl-reason">You’re not connected to Service Desk on this PC. Copy it and send it from the ticket.</p>}
      {problem && <p className="pl-problem" role="alert" data-testid="pl-reason">{problem}</p>}
      {(!canSd || problem) && <CopyOpen text={text} item={item} />}
      <div className="pl-row end">
        <button type="button" className="pl-btn quiet" onClick={onLater}>Later</button>
        {!canSd && <button type="button" className="pl-btn" disabled={busy} onClick={() => void run(async () => { await commit([close()]); })}>I sent it myself</button>}
        <button type="button" className="pl-btn is-main" disabled={busy || !canSd || !text.trim()} onClick={() => void send()} data-testid="pl-send">{busy ? 'Waiting for Service Desk…' : done ? 'Send and close it' : 'Send'}</button>
      </div>
    </div>
  );
}
