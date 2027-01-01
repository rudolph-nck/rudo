// What plays on the desk besides new work: a ticket that needs a push (nudge, escalate), an answer that came back
// (with the note to the requester drafted), the manager's reply to an escalation, and a plain request for help.
// A note reaches a requester only from a box the person has read, by the button they press.
import { isOn } from '../../model/features';
import { RequestAnswer } from '../InTicket';
import { isTicketNeed } from '../../model/inticket';
import { useRef, useState } from 'react';
import { useHub } from '../../store/hub';
import { useUi } from '../actions';
import { AnswerAsk } from '../Asks';
import { LogUpdateDialog } from '../Comm';
import { sdRid, useSd } from '../ServiceDesk';
import { CopyOpen, useOnce } from '../player/sheets';
import { PriorityChip, toast } from '../ui';
import { findPerson, todayISO } from '../../model/logic';
import { heardDay, ownerLastLine } from '../../model/updates';
import { fmtDay, waitPhrase } from '../../model/player';
import {
  NUDGE_STATE_LABEL, NUDGE_WHY_LABEL, askerOf, canSendForOwner, VERDICT_LABEL, escalate, escalationNote, escalationOf, historyLines, nudgeDraft, nudgeNote, pushLine, whoWrites,
  type NudgeReply, type Push,
} from '../../model/desk';
import type { Ask, NewEvent, NudgeWhy, WorkItem } from '../../model/types';
import { deskId } from './useDesk';

const first = (n?: string) => (n ?? '').split(' ')[0];

/** One press sends one nudge: "where is this?" to the owner. It plays for them between tasks. */
export function useNudge() {
  const { commit } = useHub();
  return async (item: WorkItem, why: NudgeWhy, missed?: Date) => {
    if (!item.owner) return false;
    return commit([{ type: 'ask.add', item: item.id, data: { id: deskId('ng'), to: item.owner, kind: 'help', note: nudgeNote(why), nudge: { why, ...(missed ? { missed: missed.toISOString() } : {}) } } }]);
  };
}

/** A ticket that needs a push: what the requester last heard, who has it, what has happened so far, and the next step. */
export function PushCard({ push }: { push: Push }) {
  const { state, me, commit, readOnly } = useHub();
  const { openItem } = useUi();
  const nudge = useNudge();
  const { busy, run } = useOnce();
  const [write, setWrite] = useState(false);
  const [sure, setSure] = useState(false);
  const cfg = state.config;
  const { item, step } = push;
  const now = new Date();
  const owner = findPerson(cfg, item.owner)?.name ?? item.owner;
  const boss = cfg.people.find((p) => p.role === 'manager');
  const last = push.status?.last;
  const writer = whoWrites(state, item, 'update', now);
  const mine = item.owner === me;
  const line = ownerLastLine(state, item);
  const history = historyLines(state, escalationOf(state, push, now), now);
  const canNudge = !readOnly && !!item.owner && !mine && !step.ownerOff && step.step !== 'escalated' && step.step !== 'hold';
  // Already asked and not answered: no second nudge until the table says "again" (the next business morning).
  const nudged = step.step === 'nudged' || (step.step !== 'again' && push.nudges.some((a) => a.status !== 'withdrawn' && !a.answer && (a.status === 'open' || a.status === 'on-it')));
  // The dispatcher writes on a P1 or P2, and can send a P3 or P4 update the owner missed from the owner's last line.
  const canWrite = !readOnly && push.why === 'update' && !!push.status && (writer.who === me || canSendForOwner(item, push.status) || step.ownerOff);
  const canEscalate = !readOnly && !!boss && boss.username !== me && step.step !== 'escalated';

  // The one to press: the dispatcher's own update first; then what the escalation table says is next.
  const main = canWrite && writer.who === me ? 'write' : step.step === 'manager' && canEscalate ? 'esc' : canNudge && !nudged ? 'nudge' : canWrite ? 'write' : canEscalate && !canNudge ? 'esc' : '';
  const doNudge = () => run(async () => {
    if (await nudge(item, push.why, push.missed)) toast(`${first(owner)} sees it between tasks. It never pops up over their work.`);
  });
  const sendUp = () => run(async () => {
    if (!boss) return;
    const e = escalationOf(state, push, new Date());
    if (await commit([escalate(item.id, boss.username, e, escalationNote(state, e), deskId('es'))])) { setSure(false); toast(`${first(boss.name)} has it, with the history.`); }
  });

  return (
    <div className="dk-card" data-testid="dk-push" data-item={item.id} data-step={step.step}>
      <p className="pl-eyebrow">{step.step === 'escalated' ? 'With the manager' : 'Needs a push'}</p>
      <h2 className="pl-title" data-testid="dk-title">{item.title}</h2>
      <p className="pl-meta">
        {push.why === 'update'
          ? `${askerOf(item)} last heard from us ${last ? heardDay(last.at, now) : 'never'}.`
          : push.why === 'gotit' ? `Handed to ${first(owner)}, and no “Got it” yet.`
            : `Stuck${item.wait ? ` on ${waitPhrase(item.wait.on, state)}` : ''}${item.wait?.until ? `, and the look-again date (${fmtDay(item.wait.until)}) has passed` : ', with no date to look again'}.`}
      </p>
      <dl className="dk-rows on-stage">
        <div><dt>Owner</dt><dd><strong>{owner ?? 'Nobody'}</strong>{step.ownerOff ? ' · off today' : mine ? ' · that’s you' : ''} <PriorityChip p={item.priority} /></dd></div>
        <div><dt>{push.why === 'update' ? 'Update' : 'What'}</dt><dd>{push.why === 'update' && push.status ? `${push.status.lateMinutes > 0 ? 'Was due' : 'Due'} ${todayISO(push.status.due) === todayISO(now) ? `today at ${push.status.due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : heardDay(push.status.due, now)} · ${writer.role === 'dispatcher' ? 'the dispatcher writes' : `${first(owner) || 'the owner'} writes`}${writer.every ? `, ${writer.every}` : ''}` : NUDGE_WHY_LABEL[push.why]}</dd></div>
      </dl>
      {line && <p className="pl-fact" data-testid="dk-lastline">{first(line.name)}’s last line: “{line.text}”</p>}
      {history.length > 0 && (
        <div className="dk-history" data-testid="dk-history">
          <p className="pl-label">So far</p>
          <ul>{history.map((h, k) => <li key={k}><span className="when">{h.when}</span><span>{h.what}</span></li>)}</ul>
        </div>
      )}
      <p className="pl-meta" data-testid="dk-next">{pushLine(state, push, now)}</p>
      {canNudge && !nudged && <p className="pl-sub">The nudge plays for {first(owner)} between tasks. It never pops up over their work.</p>}

      {sure ? (
        <div className="pl-sheet" role="alertdialog" aria-label="Escalate now?" data-testid="dk-esc-sure">
          <p className="pl-sub"><strong>{first(boss?.name)} gets this with the history above:</strong> when it was missed, each nudge and answer, and when the requester last heard. No ticket text goes with it.</p>
          <div className="pl-row end">
            <button type="button" className="pl-btn quiet" onClick={() => setSure(false)}>Not yet</button>
            <button type="button" className="pl-btn is-main" disabled={busy} onClick={() => void sendUp()} data-testid="dk-esc-send">Send to {first(boss?.name)}</button>
          </div>
        </div>
      ) : (
        <div className="pl-row end dk-acts">
          <button type="button" className="pl-btn quiet" onClick={() => openItem(item.id)}>Open the ticket</button>
          {canEscalate && <button type="button" className={`pl-btn${main === 'esc' ? ' is-main' : ''}`} onClick={() => setSure(true)} data-testid="dk-escalate">Escalate now</button>}
          {canWrite && <button type="button" className={`pl-btn${main === 'write' ? ' is-main' : ''}`} onClick={() => setWrite(true)} data-testid="dk-write">{writer.who === me ? 'Write the update' : `Send it for ${first(owner)}`}</button>}
          {canNudge && <button type="button" className={`pl-btn${main === 'nudge' ? ' is-main' : ''}`} disabled={busy || nudged} onClick={() => void doNudge()} data-testid="dk-nudge">{nudged ? `${first(owner)} has been nudged` : step.step === 'again' ? `Nudge ${first(owner)} again` : `Nudge ${first(owner)}`}</button>}
        </div>
      )}
      {write && <LogUpdateDialog item={item} onClose={() => setWrite(false)} />}
    </div>
  );
}

/** An answer came back. The note to the requester is drafted from it; it goes when the dispatcher sends it. */
export function AnswerCard({ reply }: { reply: NudgeReply }) {
  const { state, me, commit, readOnly } = useHub();
  const { openItem } = useUi();
  const sd = useSd();
  const { ask, item, answer } = reply;
  const cfg = state.config;
  const owner = findPerson(cfg, ask.to)?.name ?? ask.to;
  const [text, setText] = useState(() => nudgeDraft(state, item, answer, ask.to, me));
  const [problem, setProblem] = useState('');
  const posted = useRef(false);
  const { busy, run } = useOnce();
  const canSd = sd.canWrite(item);
  const next = answer.state !== 'done' && answer.until ? answer.until : undefined;
  // The hub's record that the requester has been told. It is what takes this answer off the desk.
  const told = (via: string): NewEvent => ({ type: 'item.reply', item: item.id, data: { via, kind: 'update', ...(next ? { nextUpdate: next } : {}) } });

  const send = () => run(async () => {
    setProblem('');
    if (!text.trim() || !sd.api) return;
    // One note, ever: if it posted but the hub couldn't record it, a second press only records it.
    if (!posted.current) {
      try { await sd.api.note(sdRid(item)!, text.trim(), true); } catch (e) { setProblem(`The note didn’t post: ${(e as Error).message || 'Service Desk said no'}. Nothing was sent.`); return; }
      posted.current = true;
    }
    if (await commit([told('hub')])) toast(`Sent to ${askerOf(item)} on #${item.source_id}.`);
    else setProblem('The note was sent, but the hub couldn’t record it. Press Send again to record it; it won’t be sent twice.');
  });
  const know = () => run(async () => { if (await commit([told('desk')])) toast('Noted. Nothing was sent.'); });

  return (
    <div className="dk-card" data-testid="dk-answer" data-item={item.id}>
      <p className="pl-eyebrow">An answer came back</p>
      <h2 className="pl-title" data-testid="dk-title">{item.title}</h2>
      <p className="pl-meta" data-testid="dk-answer-line"><strong>{first(owner)} answered: {NUDGE_STATE_LABEL[answer.state].toLowerCase()}</strong>{next ? ` · next news ${fmtDay(next)}` : ''}</p>
      <label className="pl-field">
        <span className="pl-label">Pass it on to {askerOf(item)}{answer.state === 'done' ? ' (the ticket stays open until it’s closed)' : ''}</span>
        <textarea className="pl-input" rows={4} value={text} onChange={(e) => setText(e.target.value)} disabled={readOnly} data-testid="dk-answer-note" />
      </label>
      {!canSd && <p className="pl-problem" role="status" data-testid="dk-reason">{item.source === 'SD' ? 'You’re not connected to Service Desk on this PC. Copy it and send it from the ticket, then press “They know already”.' : 'This one isn’t a Service Desk ticket. Tell them yourself, then press “They know already”.'}</p>}
      {problem && <p className="pl-problem" role="alert" data-testid="dk-reason">{problem}</p>}
      {(!canSd || problem) && <CopyOpen text={text} item={item} />}
      <div className="pl-row end dk-acts">
        <button type="button" className="pl-btn quiet" onClick={() => openItem(item.id)}>Open the ticket</button>
        <button type="button" className="pl-btn" disabled={busy || readOnly} onClick={() => void know()} data-testid="dk-know">They know already</button>
        <button type="button" className="pl-btn is-main" disabled={busy || readOnly || !canSd || !text.trim()} onClick={() => void send()} data-testid="dk-send">{busy ? 'Waiting for Service Desk…' : 'Send and get next'}</button>
      </div>
    </div>
  );
}

/** The manager answered an escalation. Read it; it leaves the desk on this computer. */
export function ReplyCard({ ask, item, onSeen }: { ask: Ask; item: WorkItem; onSeen: () => void }) {
  const { state } = useHub();
  const { openItem } = useUi();
  const boss = findPerson(state.config, ask.to)?.name ?? ask.to;
  return (
    <div className="dk-card" data-testid="dk-reply" data-item={item.id}>
      <p className="pl-eyebrow">{first(boss)} answered your escalation</p>
      <h2 className="pl-title" data-testid="dk-title">{item.title}</h2>
      <p className="pl-fact" data-testid="dk-reply-text">{ask.decision ? `${VERDICT_LABEL[ask.decision.verdict]}. ` : ''}{ask.reply ? `“${ask.reply}”` : ask.status === 'declined' ? `${first(boss)} can’t step in right now.` : `${first(boss)} marked it handled.`}</p>
      <p className="pl-meta">The count starts again from {first(boss)}’s answer.</p>
      <div className="pl-row end dk-acts">
        <button type="button" className="pl-btn quiet" onClick={() => openItem(item.id)}>Open the ticket</button>
        <button type="button" className="pl-btn is-main" onClick={onSeen} data-testid="dk-reply-ok">Got it, next</button>
      </div>
    </div>
  );
}

/** A teammate asked for help: the hub's own answer buttons, on the desk. */
export function HelpCard({ ask, item }: { ask: Ask; item: WorkItem }) {
  const { state } = useHub();
  const { openItem } = useUi();
  const from = findPerson(state.config, ask.from)?.name ?? ask.from;
  return (
    <div className="dk-card" data-testid="dk-help" data-item={item.id}>
      <p className="pl-eyebrow">Someone needs help</p>
      <h2 className="pl-title" data-testid="dk-title">{item.title}</h2>
      <p className="pl-meta">{first(from)} asked you for {ask.kind === 'review' ? 'a review' : ask.kind === 'pair' ? 'a pairing session' : 'help'}.</p>
      {ask.note && <p className="pl-fact">“{ask.note}”</p>}
      {/* Asked from inside a ticket ("help getting an answer"): the same answer buttons as on the ticket, including passing it to the manager. */}
      <div className="dk-paper slim">{isOn(state.config, 'inTicket') && isTicketNeed(ask.escalation?.need) ? <RequestAnswer ask={ask} item={item} /> : <AnswerAsk ask={ask} />}</div>
      <div className="pl-row end dk-acts"><button type="button" className="pl-btn quiet" onClick={() => openItem(item.id)}>Open the ticket</button></div>
    </div>
  );
}
