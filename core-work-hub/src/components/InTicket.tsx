// Everything inside the ticket (the "inTicket" switch): a short checklist of steps, Get approval, Escalate and ask to
// lower a priority, in the ticket part beside the player and in the ticket pop-over. With the switch off nothing here
// renders. Approval and Escalate are the hub's one kind of escalation (an Ask for help with a structured part); the
// answer shows on the ticket and in the asker's player. Nothing here approves anything in Service Desk.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { Icon, PriorityChip, openLink, toast } from './ui';
import { ExpediteDialog } from './Expedite';
import { useOnce } from './player/sheets';
import { findPerson, supportNow } from '../model/logic';
import { isOpenAsk } from '../model/asks';
import {
  NEED_LABEL, NEEDS_CHANGE_RECORD, NOT_A_CHANGE_APPROVAL, LINE_MAX, STEP_MAX, STEPS_MAX, answerChoices, answerEvents, answerKey, answerLine, answerPlaceholder,
  answerTone, answersFor, approversFor, askLine, canEditSteps, cleanLine, cleanStep, higherThan, inTicketOn, lowerThan, managerOf, needsFor, newStepId, openRequest,
  requestEvent, requestTarget, requestsForMe, requestsOn, stepCount, stepEvent, stepsLeftLine, stepsLine, stepsOf, waitingLine, withdrawEvent,
  type AnswerKey, type TicketNeed,
} from '../model/inticket';
import type { Ask, Priority, WorkItem } from '../model/types';

const first = (n?: string) => (n ?? '').split(' ')[0];

// ---------------------------------------------------------------- answers read on this computer

const seenKey = (me: string) => `cwh.inticket.seen.${me}`;
const readSeen = (me: string): string[] => { try { const v = JSON.parse(localStorage.getItem(seenKey(me)) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const SEEN_EVENT = 'cwh-inticket-seen';
/** Which answers this person has already read, on this computer (a convenience, not a record). */
function useSeen(me: string): [string[], (key: string) => void] {
  const [seen, setSeen] = useState(() => readSeen(me));
  useEffect(() => {
    const sync = () => setSeen(readSeen(me));
    sync();
    window.addEventListener(SEEN_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener(SEEN_EVENT, sync); window.removeEventListener('storage', sync); };
  }, [me]);
  const mark = (key: string) => {
    const next = [...new Set([...readSeen(me), key])].slice(-200);
    try { localStorage.setItem(seenKey(me), JSON.stringify(next)); } catch { /* per-PC convenience only */ }
    setSeen(next);
    window.dispatchEvent(new Event(SEEN_EVENT));
  };
  return [seen, mark];
}

// ---------------------------------------------------------------- steps

/** The checklist. The owner types a step and presses Enter, and ticks it off. Anyone else reads it. */
export function TicketSteps({ item }: { item: WorkItem }) {
  const { state, me, grader, readOnly, commit } = useHub();
  const { openItem, openSplit } = useUi();
  const [text, setText] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);
  const lock = useRef(false);
  if (!inTicketOn(state.config)) return null;
  const steps = stepsOf(item);
  const can = canEditSteps(item, me, grader, readOnly);
  if (!steps.length && !can) return null;
  const c = stepCount(item);
  const full = steps.length >= STEPS_MAX;
  const add = async () => {
    const t = cleanStep(text);
    if (!t || lock.current || full) return;
    lock.current = true;
    setText('');
    try {
      if (!(await commit([stepEvent(item.id, { id: newStepId(), op: 'add', text: t })]))) setText(t);
    } finally { lock.current = false; box.current?.focus({ preventScroll: true }); }
  };
  const linked = item.movedTo ? state.items.get(item.movedTo) : undefined;
  const toWrike = () => {
    const card = root.current?.parentElement?.querySelector<HTMLElement>('[data-testid=wrike-link]');
    if (!card) return false;
    card.closest('details')?.setAttribute('open', '');
    card.scrollIntoView({ block: 'center' });
    card.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    return true;
  };
  const boss = first(managerOf(state.config)?.name) || 'the manager';
  const canSplit = !readOnly && !item.parent_id && (item.owner === me || grader);
  return (
    <section className="it-steps" aria-labelledby={`it-steps-h-${item.id}`} data-testid="it-steps" ref={root}>
      <div className="it-head">
        <h3 id={`it-steps-h-${item.id}`}>Steps</h3>
        <span className="small muted" data-testid="it-steps-count">{c.total ? `${c.done} of ${c.total} done` : 'None yet'}</span>
      </div>
      {steps.length > 0 && (
        <ul className="it-step-list">
          {steps.map((s) => (
            <li key={s.id} className={s.done ? 'is-done' : ''} data-testid="it-step" data-step={s.id}>
              <label>
                <input type="checkbox" checked={s.done} disabled={!can} onChange={(e) => void commit([stepEvent(item.id, { id: s.id, op: e.target.checked ? 'tick' : 'untick' })])} />
                <span>{s.text}</span>
              </label>
              {can && <button type="button" className="it-x" onClick={() => void commit([stepEvent(item.id, { id: s.id, op: 'remove' })])} aria-label={`Remove the step: ${s.text}`} title="Remove this step">×</button>}
            </li>
          ))}
        </ul>
      )}
      {can && (
        <form className="it-add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input ref={box} className="input" value={text} maxLength={STEP_MAX} onChange={(e) => setText(e.target.value)} placeholder={full ? `${STEPS_MAX} steps is the most a checklist holds` : 'Add a step'} aria-label="New step" autoComplete="off" disabled={full} data-testid="it-step-new" />
          <button type="submit" className="btn" disabled={!cleanStep(text) || full} data-testid="it-step-add">Add</button>
        </form>
      )}
      {can && (
        <p className="small muted it-quiet" data-testid="it-steps-note">
          Your own work notes. They stay in the hub: no size, no due date, no member details.{' '}
          {item.source === 'SD' ? (
            linked
              ? <>Bigger than a checklist? It’s already a Wrike project: <button type="button" className="linkish" onClick={() => openItem(linked.id)} data-testid="it-bigger">split it into tasks there</button>.</>
              : <>If a step needs its own owner or more than a day, it’s a project: <button type="button" className="linkish" onClick={() => { if (!toWrike()) toast(`A Service Desk ticket isn’t split. Ask ${boss}, or whoever is on support, to open it as a Wrike project. Then it can be split into tasks.`); }} data-testid="it-bigger">open it as a Wrike project</button>, then Split into tasks. A Service Desk ticket isn’t split.</>
          ) : canSplit
            ? <>If a step needs its own owner or more than a day, <button type="button" className="linkish" onClick={() => openSplit(item)} data-testid="it-bigger">split it into tasks</button>.</>
            : <>If a step needs its own owner or more than a day, it’s a task: the owner can split this into tasks.</>}
        </p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- the answer, for the person asked

function ChangeNote({ item, ask }: { item: WorkItem; ask: Ask }) {
  if (ask.escalation?.need !== 'approval') return null;
  const needs = !!ask.escalation.change;
  return (
    <p className="small muted it-quiet" data-testid="it-change-note">
      {needs && <><strong>{NEEDS_CHANGE_RECORD}</strong>{' '}{item.source_url && <><a href={item.source_url} target="_blank" rel="noreferrer" onClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey) { e.preventDefault(); openLink(item.source_url!); } }}>Open {item.source === 'SD' && item.source_id ? `#${item.source_id}` : 'it'} in Service Desk</a>.{' '}</>}</>}
      {!needs && NOT_A_CHANGE_APPROVAL}
    </p>
  );
}

/**
 * One request waiting on the signed-in person: what is asked, the asker's line, and the answer buttons.
 * `title`: show which ticket it is about (in a list); on the ticket itself it's left out.
 */
export function RequestAnswer({ ask, item, title }: { ask: Ask; item: WorkItem; title?: boolean }) {
  const { state, me, readOnly, commit, role } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [forcing, setForcing] = useState(false);
  const forced = useRef(false);
  const { busy, run } = useOnce();
  const from = first(findPerson(cfg, ask.from)?.name) || ask.from;
  const choices = answerChoices(state, ask, item, me);
  const need = ask.escalation?.need;
  const send = (key: AnswerKey, needsLine?: boolean, label?: string) => run(async () => {
    setProblem('');
    if (needsLine && !cleanLine(text)) { setProblem(key === 'no' ? `Add one line for ${from}: what would make it a yes?` : `Write your answer to ${from} first.`); return; }
    const events = answerEvents(state, ask, item, key, text, me);
    if (!events.length) return;
    if (await commit(events)) toast(key === 'pass' ? `${first(managerOf(cfg)?.name)} has it now. ${from} can see that.` : `${from} sees it on the ticket and in their player${label ? `: ${label.toLowerCase()}` : ''}.`);
  });
  // "Force priority" is the manager's existing step. Once it is forced, the request is answered with a yes.
  useEffect(() => {
    if (!forced.current || !item.expedite || !isOpenAsk(ask)) return;
    forced.current = false;
    void commit(answerEvents(state, { ...ask, escalation: { ...ask.escalation, priority: undefined } }, item, 'yes', text || 'Forced to the top.', me));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.expedite]);
  return (
    <div className="it-req is-mine" data-testid="it-answer" data-ask={ask.id} data-need={need} data-item={item.id}>
      {title && (
        <div className="it-req-head">
          <PriorityChip p={item.priority} />
          <button type="button" className="linkish it-req-title" onClick={() => openItem(item.id)}>{item.title}</button>
          {item.source === 'SD' && item.source_id && <span className="small muted">#{item.source_id}</span>}
        </div>
      )}
      <p className="it-req-line"><strong data-testid="it-answer-what">{askLine(cfg, ask, item)}</strong></p>
      {ask.note && <p className="it-req-note" data-testid="it-answer-note">“{ask.note}”</p>}
      <ChangeNote item={item} ask={ask} />
      {!readOnly && (
        <>
          <input className="input" value={text} maxLength={LINE_MAX} onChange={(e) => setText(e.target.value)} placeholder={answerPlaceholder(cfg, ask)} aria-label={answerPlaceholder(cfg, ask)} data-testid="it-answer-text" />
          {problem && <p className="it-problem" role="alert" data-testid="it-answer-problem">{problem}</p>}
          <div className="it-acts">
            {need === 'priority' && role === 'manager' && !item.expedite && item.column !== 'Done' && (
              <button type="button" className="btn sm ghost" onClick={() => { forced.current = true; setForcing(true); }} data-testid="it-force"><Icon name="flag" size={14} /> Force priority</button>
            )}
            <span className="grow" />
            {choices.map((c) => (
              <button key={c.key} type="button" className={`btn${c.main ? ' primary' : ''}`} disabled={busy} onClick={() => void send(c.key, c.line, c.label)} data-testid={`it-answer-${c.key}`}>{c.label}</button>
            ))}
          </div>
        </>
      )}
      {forcing && <ExpediteDialog item={item} onClose={() => { setForcing(false); if (!item.expedite) forced.current = false; }} />}
    </div>
  );
}

// ---------------------------------------------------------------- on the ticket: what was asked, and the answers

/** Requests sent from this ticket, at the top of it: waiting, or answered. The person asked answers right here. */
export function TicketRequests({ item }: { item: WorkItem }) {
  const { state, me, readOnly, commit } = useHub();
  if (!inTicketOn(state.config)) return null;
  const cfg = state.config;
  const list = requestsOn(state, item.id);
  if (!list.length) return null;
  const name = (u?: string) => first(findPerson(cfg, u)?.name) || u || '';
  return (
    <div className="it-reqs" data-testid="it-reqs">
      {list.map((a) => {
        if (isOpenAsk(a) && a.to === me) return <RequestAnswer key={a.id} ask={a} item={item} />;
        if (isOpenAsk(a)) {
          return (
            <div key={a.id} className="it-req" data-testid="it-waiting" data-ask={a.id} data-need={a.escalation?.need}>
              <p className="it-req-line"><strong>{waitingLine(cfg, a)}</strong>{a.note ? <>: {a.note}</> : null}</p>
              {a.from === me ? (
                <p className="small muted it-quiet">
                  Keep going meanwhile, or press Stuck if you can’t.{a.reply ? ` ${name(a.to)}: ${a.reply}` : ''}{' '}
                  {!readOnly && <button type="button" className="linkish" onClick={() => void commit([withdrawEvent(a)])} data-testid="it-withdraw">Take it back</button>}
                </p>
              ) : <p className="small muted it-quiet">Asked by {name(a.from)}.{a.reply ? ` ${name(a.to)}: ${a.reply}` : ''}</p>}
              <ChangeNote item={item} ask={a} />
            </div>
          );
        }
        return (
          <div key={a.id} className={`it-req is-${answerTone(a)}`} data-testid="it-answered" data-ask={a.id} data-need={a.escalation?.need} data-verdict={a.decision?.verdict ?? ''}>
            <p className="it-req-line"><strong>{answerLine(cfg, a)}</strong>{a.reply ? <>: {a.reply}</> : '.'}</p>
            <p className="small muted it-quiet">
              {a.from === me ? 'You asked' : `${name(a.from)} asked`}{a.note ? `: “${a.note}”` : ''}
            </p>
            {a.escalation?.need === 'approval' && a.decision?.verdict === 'yes' && <ChangeNote item={item} ask={a} />}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- on the ticket: what do you need?

const ICONS = {
  approval: <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8 12.5l3 3 5-6" /></svg>,
  escalate: <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>,
  ask: <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v11h-8l-5 4v-4H4z" /></svg>,
  hand: <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>,
};

function Chips<T extends string>({ label, options, value, onPick, testid }: { label: string; options: { value: T; label: string }[]; value: T; onPick: (v: T) => void; testid: string }) {
  return (
    <div className="it-chips" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className="it-chip" onClick={() => onPick(o.value)} data-testid={`${testid}-${o.value}`}>{o.label}</button>)}
    </div>
  );
}

/**
 * The bar at the foot of the ticket: Get approval, Escalate, Ask a teammate, Hand off. The first two are new and send
 * on the hub's one escalation path; the other two open what the ticket already has.
 */
export function TicketNeeds({ item, onHandoff }: { item: WorkItem; onHandoff?: () => void }) {
  const { state, me, grader, readOnly, commit } = useHub();
  const cfg = state.config;
  const [mode, setMode] = useState<'approval' | 'escalate' | null>(null);
  const [who, setWho] = useState('');
  const [need, setNeed] = useState<TicketNeed | ''>('');
  const [pri, setPri] = useState<Priority | ''>('');
  const [line, setLine] = useState('');
  const [change, setChange] = useState(false);
  const { busy, run } = useOnce();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (mode) input.current?.focus({ preventScroll: true }); }, [mode]);
  if (!inTicketOn(cfg) || readOnly || item.column === 'Done' || item.sourceClosed || item.stale) return null;
  const approvers = approversFor(cfg, me);
  const needs = needsFor(state, item, me);
  const close = () => { setMode(null); setLine(''); setChange(false); setNeed(''); setPri(''); setWho(''); };
  const openHelp = () => {
    const fold = root.current?.parentElement?.querySelector<HTMLDetailsElement>('details[data-fold=help]');
    if (!fold) return;
    fold.open = true;
    fold.scrollIntoView({ block: 'center' });
    fold.querySelector<HTMLElement>('.ask-section button')?.focus({ preventScroll: true });
  };
  const bar = (
    <div className="it-need-grid" data-testid="it-need-bar">
      {approvers.length > 0 && <button type="button" className="btn" onClick={() => setMode('approval')} data-testid="it-approval">{ICONS.approval}Get approval</button>}
      {needs.length > 0 && <button type="button" className="btn" onClick={() => setMode('escalate')} data-testid="it-escalate">{ICONS.escalate}Escalate</button>}
      <button type="button" className="btn" onClick={openHelp} data-testid="it-ask">{ICONS.ask}Ask a teammate</button>
      {onHandoff && <button type="button" className="btn" onClick={onHandoff} data-testid="it-handoff">{ICONS.hand}Hand off</button>}
    </div>
  );
  if (!mode) return <div className="it-need" ref={root} data-testid="it-need">{bar}</div>;

  const theNeed: TicketNeed = mode === 'approval' ? 'approval' : need || needs[0];
  const to = requestTarget(state, theNeed, me, who || undefined);
  const toName = first(findPerson(cfg, to)?.name) || to || '';
  const priChoices = theNeed === 'priority' ? higherThan(item.priority) : theNeed === 'lower' ? lowerThan(item.priority) : [];
  const thePri = priChoices.includes(pri as Priority) ? (pri as Priority) : priChoices[0];
  const already = openRequest(state, item.id, me, theNeed);
  const onSupport = supportNow(state).analyst;
  const where = mode === 'approval' ? `${toName} answers from their own list. Keep going meanwhile, or press Stuck if you can’t.`
    : theNeed === 'answer' ? (to === onSupport ? `Goes to ${toName} on support first.` : `Nobody else is on support right now, so it goes to ${toName}.`)
      : theNeed === 'lower' ? `Goes to ${toName} to approve or keep.${grader ? ' On support you can also change it yourself, with a written reason, as now.' : ''}`
        : theNeed === 'priority' ? `Goes to ${toName}, who can answer or force the priority.`
          : `Goes to ${toName}.`;
  const send = () => run(async () => {
    const ev = requestEvent(state, item, me, { need: theNeed, line, ...(mode === 'approval' && to ? { to } : {}), ...(thePri ? { priority: thePri } : {}), change });
    if (!ev) return;
    if (await commit([ev])) {
      toast(mode === 'approval' ? `${toName} has it. Keep going, or press Stuck if you can’t.` : `${toName} has it. The answer shows here and in your player.`);
      close();
    }
  });
  const ok = !!cleanLine(line) && !!to && !already;
  return (
    <div className="it-need is-open" ref={root} data-testid="it-need">
      <form className="it-form" onSubmit={(e) => { e.preventDefault(); if (ok && !busy) void send(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }} data-testid={`it-form-${mode}`}>
        <p className="it-q">{mode === 'approval' ? 'Who do you need a yes from?' : 'What do you need?'}</p>
        {mode === 'approval'
          ? <Chips label="Who approves" options={approvers.map((p) => ({ value: p.username, label: first(p.name) || p.username }))} value={to ?? ''} onPick={setWho} testid="it-who" />
          : <Chips label="What do you need" options={needs.map((n) => ({ value: n, label: NEED_LABEL[n] }))} value={theNeed} onPick={(n) => { setNeed(n); setPri(''); }} testid="it-need-pick" />}
        {priChoices.length > 1 && <Chips label={theNeed === 'lower' ? 'Lower it to' : 'Raise it to'} options={priChoices.map((p) => ({ value: p, label: `${theNeed === 'lower' ? 'Lower to' : 'Make it'} ${p}` }))} value={thePri} onPick={setPri} testid="it-pri" />}
        {priChoices.length === 1 && <p className="small muted it-quiet">{item.priority} to {thePri}.</p>}
        <input ref={input} className="input" value={line} maxLength={LINE_MAX} onChange={(e) => setLine(e.target.value)} required
          placeholder={mode === 'approval' ? 'One line: what, and why' : theNeed === 'lower' ? 'The reason, in one line' : 'Add one line on why'}
          aria-label={mode === 'approval' ? 'What you need a yes for, and why' : 'One line on why'} autoComplete="off" data-testid="it-line" />
        {mode === 'approval' && (
          <label className="it-check"><input type="checkbox" checked={change} onChange={(e) => setChange(e.target.checked)} data-testid="it-change" /> This work also needs a change record</label>
        )}
        {mode === 'approval' && <p className="small muted it-quiet" data-testid="it-form-note">{change ? NEEDS_CHANGE_RECORD : NOT_A_CHANGE_APPROVAL}</p>}
        <div className="it-acts">
          <span className="small muted grow" data-testid="it-where">{already ? `You already asked ${first(findPerson(cfg, already.to)?.name)} for this. It’s waiting, above.` : where}</span>
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!ok || busy} data-testid="it-send">Send</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- in the player

/** Under the title of what's on: "Steps: 2 of 5". Nothing when the item has none. */
export function PlayerSteps({ item }: { item: WorkItem }) {
  const { state } = useHub();
  const line = inTicketOn(state.config) ? stepsLine(item) : undefined;
  if (!line) return null;
  return <p className="pl-meta" data-testid="pl-steps">Steps: <strong>{line}</strong></p>;
}

/** On Done: steps don't block closing, but the sheet says how many are left. */
export function StepsLeft({ item, children }: { item: WorkItem; children: ReactNode }) {
  const { state } = useHub();
  const line = inTicketOn(state.config) ? stepsLeftLine(item) : undefined;
  return <>{line && <p className="pl-line quiet it-left" role="status" data-testid="pl-steps-left">{line}</p>}{children}</>;
}

/** An answer to something asked from the item that's on, as one quiet line in the player. */
export function PlayerAnswer({ item }: { item: WorkItem }) {
  const { state, me } = useHub();
  const [seen, mark] = useSeen(me);
  if (!inTicketOn(state.config)) return null;
  const a = answersFor(state, me).filter((x) => x.item.id === item.id && !seen.includes(answerKey(x.ask))).pop();
  if (!a) return null;
  return (
    <div className="pl-line" role="status" data-testid="pl-answer" data-ask={a.ask.id} data-verdict={a.ask.decision?.verdict ?? ''}>
      <span><strong>{answerLine(state.config, a.ask)}</strong>{a.ask.reply ? `: ${a.ask.reply}` : '.'}</span>
      <button type="button" className="pl-btn" onClick={() => mark(answerKey(a.ask))} data-testid="pl-answer-ok">Got it</button>
    </div>
  );
}

/** The player's left side: what is waiting on this person's answer, and answers that came back for them. */
export function PlayerAsks() {
  const { state, me } = useHub();
  const { openItem } = useUi();
  const [seen, mark] = useSeen(me);
  if (!inTicketOn(state.config)) return null;
  const cfg = state.config;
  const mine = requestsForMe(state, me);
  const back = answersFor(state, me).filter((x) => !seen.includes(answerKey(x.ask)));
  if (!mine.length && !back.length) return null;
  return (
    <>
      {mine.length > 0 && (
        <>
          <h2>Waiting on your answer <span className="n">{mine.length}</span></h2>
          <ul className="pl-list" data-testid="pl-requests">
            {mine.map((e) => (
              <li key={e.ask.id} className="pl-item k-update">
                <button type="button" onClick={() => openItem(e.item.id)} data-testid="pl-request-row" data-ask={e.ask.id}>
                  <span className="pl-row-text"><span className="t">{e.item.title}</span><span className="m">{askLine(cfg, e.ask, e.item)}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {back.length > 0 && (
        <>
          <h2>Answers for you <span className="n">{back.length}</span></h2>
          <ul className="pl-list" data-testid="pl-answers">
            {back.map((x) => (
              <li key={x.ask.id} className="pl-item k-update">
                <button type="button" onClick={() => { mark(answerKey(x.ask)); openItem(x.item.id); }} data-testid="pl-answer-row" data-ask={x.ask.id}>
                  <span className="pl-row-text"><span className="t">{x.item.title}</span><span className="m">{answerLine(cfg, x.ask)}{x.ask.reply ? `: ${x.ask.reply}` : ''}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
