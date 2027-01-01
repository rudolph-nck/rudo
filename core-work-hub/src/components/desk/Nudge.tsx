// The owner's side of a nudge, and the manager's side of an escalation.
// A nudge: "Lending is asking about this. Where is it?" with On it / Stuck / Done and a date. It plays in the player
// between tasks; with the player off it is a panel at the top of My work. One press, one answer.
import { useState } from 'react';
import { useHub } from '../../store/hub';
import { useUi } from '../actions';
import { useOnce } from '../player/sheets';
import { Modal, PriorityChip, toast } from '../ui';
import { findPerson, todayISO } from '../../model/logic';
import { fmtDay, lookAgainChoices } from '../../model/player';
import { NUDGE_STATE_LABEL, answerEscalation, answerNote, deskOn, escalationsFor, escalationsOn, historyLines, nudgeQuestion, nudgesFor, type Escalation, type Nudge } from '../../model/desk';
import type { NudgeState } from '../../model/types';
import { RequestAnswer } from '../InTicket';
import { isTicketNeed } from '../../model/inticket';

const first = (n?: string) => (n ?? '').split(' ')[0];
const STATES: NudgeState[] = ['on', 'stuck', 'done'];

/** The answer form. `stage`: on the player's coloured panel; otherwise on a plain My work panel. */
export function NudgeForm({ nudge, stage, onLater }: { nudge: Nudge; stage?: boolean; onLater?: () => void }) {
  const { state, commit, readOnly } = useHub();
  const { openItem } = useUi();
  const { ask, item } = nudge;
  const cfg = state.config;
  const from = first(findPerson(cfg, ask.from)?.name) || ask.from;
  const today = todayISO();
  const days = [{ label: 'Today', date: today }, ...lookAgainChoices().slice(0, 2)];
  const [st, setSt] = useState<NudgeState>(item.wait ? 'stuck' : 'on');
  const [until, setUntil] = useState(item.wait?.until && item.wait.until >= today ? item.wait.until : days[1].date);
  const { busy, run } = useOnce();
  const answer = () => run(async () => {
    const a = { state: st, ...(st !== 'done' && until ? { until } : {}) };
    if (await commit([{ type: 'ask.update', item: item.id, data: { id: ask.id, status: 'done', note: answerNote(a), answer: a } }])) toast(`${from} has your answer.`);
  });
  const b = stage ? 'pl-btn' : 'btn';
  const chip = stage ? 'pl-chip' : 'dk-pick';
  return (
    <div className={stage ? 'pl-between dk-nudge' : 'dk-nudge plain'} data-testid="dk-nudge-form" data-ask={ask.id} data-item={item.id}>
      {stage && <p className="pl-eyebrow">{from} asks: where is this?</p>}
      <h3 className={stage ? 'pl-title' : 'dk-nudge-title'} data-testid="dk-nudge-title">{item.title} {!stage && <PriorityChip p={item.priority} />}</h3>
      <p className={stage ? 'pl-meta' : 'small muted'} data-testid="dk-nudge-q">{stage ? '' : `${from} asks: `}{nudgeQuestion(nudge)}</p>
      <div className={stage ? 'pl-field' : 'dk-field'}>
        <span className={stage ? 'pl-label' : 'dk-label'} id={`ng-s-${ask.id}`}>Status</span>
        <div className={stage ? 'pl-chips big' : 'dk-picks'} role="radiogroup" aria-labelledby={`ng-s-${ask.id}`}>
          {STATES.map((s) => <button key={s} type="button" role="radio" aria-checked={st === s} className={chip} onClick={() => setSt(s)} data-testid={`dk-state-${s}`}>{NUDGE_STATE_LABEL[s]}</button>)}
        </div>
      </div>
      {st !== 'done' && (
        <div className={stage ? 'pl-field' : 'dk-field'}>
          <span className={stage ? 'pl-label' : 'dk-label'} id={`ng-d-${ask.id}`}>Next news</span>
          <div className={stage ? 'pl-chips' : 'dk-picks'} role="radiogroup" aria-labelledby={`ng-d-${ask.id}`}>
            {days.map((d) => <button key={d.date} type="button" role="radio" aria-checked={until === d.date} className={chip} onClick={() => setUntil(d.date)} data-testid={`dk-day-${d.label.toLowerCase()}`}>{d.label}</button>)}
            <input type="date" className={stage ? 'pl-input date' : 'input dk-date'} min={today} value={until} onChange={(e) => e.target.value && setUntil(e.target.value)} aria-label="Another day" />
          </div>
        </div>
      )}
      <p className={stage ? 'pl-sub' : 'small muted'}>{from} writes to the requester from your answer, so you can keep working.{st !== 'done' && until ? ` Nobody asks again before ${fmtDay(until)}.` : ''}</p>
      <div className={stage ? 'pl-row end' : 'row dk-nudge-acts'}>
        {onLater && <button type="button" className={`${b} quiet`} onClick={onLater} data-testid="dk-nudge-later">Later</button>}
        <button type="button" className={stage ? `${b} quiet` : `${b} ghost`} onClick={() => openItem(item.id)}>Open the ticket</button>
        <button type="button" className={stage ? `${b} is-main` : `${b} primary`} disabled={busy || readOnly} onClick={() => void answer()} data-testid="dk-nudge-answer">{stage ? 'Answer and get next' : 'Answer'}</button>
      </div>
    </div>
  );
}

/** With the player off: nudges sit at the top of My work, where what needs you already is. Renders nothing otherwise. */
export function DeskNudges() {
  const { state, me } = useHub();
  if (!deskOn(state.config)) return null;
  const list = nudgesFor(state, me);
  if (!list.length) return null;
  return (
    <section className="panel mw-panel dk-nudges" aria-labelledby="dk-nudges-h" data-testid="dk-nudges">
      <div className="mw-panel-head">
        <h2 id="dk-nudges-h">Dispatch is asking</h2>
        <span className="muted small">{list.length === 1 ? 'One tap answers it' : `${list.length} to answer, one tap each`}</span>
      </div>
      {list.map((n) => <NudgeForm key={n.ask.id} nudge={n} />)}
    </section>
  );
}

function EscalationRow({ e }: { e: Escalation }) {
  const { state, commit, readOnly } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const from = first(findPerson(cfg, e.ask.from)?.name) || e.ask.from;
  const owner = findPerson(cfg, e.escalation.owner)?.name;
  const [text, setText] = useState('');
  const { busy, run } = useOnce();
  const send = (status: 'done' | 'on-it') => run(async () => {
    if (await commit([answerEscalation(e.ask, { verdict: status === 'done' ? 'done' : 'taken' }, text)])) toast(status === 'done' ? `${from} sees your answer on the desk.` : `${from} sees you’re on it.`);
  });
  const lines = historyLines(state, e.escalation);
  return (
    <div className="dk-esc" data-testid="dk-esc" data-item={e.item.id}>
      <div className="dk-esc-head">
        <PriorityChip p={e.item.priority} />
        <button type="button" className="linkish dk-esc-title" onClick={() => openItem(e.item.id)}>{e.item.title}</button>
        <span className="small muted">{[e.item.source === 'SD' && e.item.source_id ? `#${e.item.source_id}` : '', owner ? `${first(owner)} has it` : 'no owner', `from ${from}${e.escalation.early ? ', sent early' : ''}`].filter(Boolean).join(' · ')}</span>
      </div>
      <ul className="dk-esc-history" data-testid="dk-esc-history">
        {lines.length ? lines.map((h, k) => <li key={k}><span className="when">{h.when}</span><span>{h.what}</span></li>) : <li><span>No nudges were sent before this reached you.</span></li>}
      </ul>
      <div className="row dk-esc-answer">
        <input className="input" value={text} onChange={(ev) => setText(ev.target.value)} placeholder={`Your answer to ${from} (optional)`} aria-label={`Answer to ${from}`} maxLength={500} data-testid="dk-esc-text" />
        {e.ask.status === 'open' && <button type="button" className="btn" disabled={busy || readOnly} onClick={() => void send('on-it')} data-testid="dk-esc-onit">I’ll step in</button>}
        <button type="button" className="btn primary" disabled={busy || readOnly} onClick={() => void send('done')} data-testid="dk-esc-done">Answer</button>
      </div>
    </div>
  );
}

/** The manager's escalations from the desk: at the top of what needs them on My work, and as a dialog from Needs you. */
export function DeskEscalations({ dialog, onClose }: { dialog?: boolean; onClose?: () => void }) {
  const { state, me } = useHub();
  if (!escalationsOn(state.config)) return null;
  const list = escalationsFor(state, me);
  // Asked from a ticket (an approval, a decision, a priority): the same path, with its own answer buttons.
  const row = (e: Escalation) => (isTicketNeed(e.escalation.need) ? <RequestAnswer key={e.ask.id} ask={e.ask} item={e.item} title /> : <EscalationRow key={e.ask.id} e={e} />);
  const fromDesk = list.some((e) => !isTicketNeed(e.escalation.need));
  if (dialog) {
    return (
      <Modal open onClose={onClose ?? (() => {})} title={fromDesk || !list.length ? 'Escalated from the desk' : 'Asked from a ticket'} footer={<button className="btn" onClick={onClose}>Close</button>}>
        <div className="dk-escs" data-testid="dk-escs-dialog">
          {list.length ? list.map(row) : <p className="muted">Nothing is waiting on you from the desk.</p>}
        </div>
      </Modal>
    );
  }
  if (!list.length) return null;
  return (
    <section className="panel mw-panel dk-escs" aria-labelledby="dk-escs-h" data-testid="dk-escs">
      <div className="mw-panel-head">
        <h2 id="dk-escs-h">{fromDesk ? 'Escalated from the desk' : 'Asked from a ticket'}</h2>
        <span className="muted small">{!fromDesk ? (list.length === 1 ? 'One answer and it moves again' : `${list.length} waiting on your answer`) : list.length === 1 ? 'One ticket, with its history' : `${list.length} tickets, each with its history`}</span>
      </div>
      {list.map(row)}
    </section>
  );
}
