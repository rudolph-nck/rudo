// Everything inside the ticket (the "inTicket" switch), as pure rules.
//
// Steps: a short checklist on any item, Service Desk tickets included. Each change is one small event (an optional
// `step` on item.update: add, tick, untick or remove one step by its id), so two people saving at once both keep
// theirs. Steps stay in the hub: no size, no due date, nothing goes to Service Desk or Wrike.
//
// Get approval, Escalate and "ask to lower a priority" are the hub's one kind of escalation: an Ask for help with a
// structured `escalation` (desk.ts), answered with a `decision`. Nothing here approves anything in Service Desk.
import { isOn } from './features';
import { answerEscalation, escalate, escalationAnswersFor, escalationTarget, escalationsFor } from './desk';
import { isOpenAsk } from './asks';
import { findPerson, roleOf } from './logic';
import { maskNumbers } from './csv';
import { cleanStepText, STEP_MAX, STEPS_MAX } from './replay';
import { PRIORITIES, type Ask, type EscalationNeed, type HubConfig, type HubState, type ItemStep, type NewEvent, type Person, type Priority, type StepChange, type WorkItem } from './types';

export const inTicketOn = (cfg?: HubConfig) => isOn(cfg, 'inTicket');

// ---------------------------------------------------------------- steps

export { STEP_MAX, STEPS_MAX };
/** What is saved for a step: one short line, numbers masked. Typed by the owner; never copied from the ticket. */
export const cleanStep = cleanStepText;
export const newStepId = () => `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
export const stepsOf = (item: Pick<WorkItem, 'steps'>): ItemStep[] => item.steps ?? [];
export function stepCount(item: Pick<WorkItem, 'steps'>): { done: number; total: number; left: number } {
  const s = stepsOf(item);
  const done = s.filter((x) => x.done).length;
  return { done, total: s.length, left: s.length - done };
}
/** "2 of 5", or nothing when the item has no steps. */
export const stepsLine = (item: Pick<WorkItem, 'steps'>): string | undefined => {
  const c = stepCount(item);
  return c.total ? `${c.done} of ${c.total}` : undefined;
};
/** Done doesn't wait for steps, but it says how many are left. */
export const stepsLeftLine = (item: Pick<WorkItem, 'steps'>): string | undefined => {
  const { left } = stepCount(item);
  return left ? `${left} ${left === 1 ? 'step' : 'steps'} still open. You can finish anyway.` : undefined;
};
/** One change to the checklist, as its own event. */
export function stepEvent(itemId: string, change: StepChange): NewEvent {
  const step: StepChange = { id: change.id, op: change.op, ...(change.op === 'add' ? { text: cleanStep(change.text) } : {}) };
  return { type: 'item.update', item: itemId, data: { step } };
}
/** Steps belong to the ticket's owner (the manager, or whoever is on support, can tidy them as they can the rest of the card). */
export const canEditSteps = (item: Pick<WorkItem, 'owner' | 'column'>, me: string, grader: boolean, readOnly: boolean) => !readOnly && (item.owner === me || grader);

// ---------------------------------------------------------------- asking: approval, escalate, lower a priority

/** What a ticket can ask for. ('push' is the desk's own: an update, a Got it or a stuck ticket that didn't move.) */
export type TicketNeed = Exclude<EscalationNeed, 'push'>;
export const TICKET_NEEDS: TicketNeed[] = ['approval', 'decision', 'priority', 'lower', 'outside', 'answer'];
/** The one-tap choices under Escalate, in the order they show. */
export const ESCALATE_NEEDS: TicketNeed[] = ['decision', 'priority', 'lower', 'outside', 'answer'];
export const isTicketNeed = (need: EscalationNeed | undefined): need is TicketNeed => !!need && need !== 'push';
export const isTicketAsk = (a: Pick<Ask, 'escalation'>) => !!a.escalation && isTicketNeed(a.escalation.need);
export const NEED_LABEL: Record<TicketNeed, string> = {
  approval: 'An approval',
  decision: 'A decision',
  priority: 'A higher priority',
  lower: 'A lower priority',
  outside: 'Help from outside the team',
  answer: 'Help getting an answer',
};
export const LINE_MAX = 200;
/** The asker's one line, as saved: short, numbers masked. */
export const cleanLine = (t: string) => maskNumbers(t.replace(/\s+/g, ' ').trim()).slice(0, LINE_MAX).trim();

const RANK: Record<Priority, number> = { P1: 1, P2: 2, P3: 3, P4: 4 };
export const higherThan = (p?: Priority): Priority[] => (p ? PRIORITIES.filter((x) => RANK[x] < RANK[p]).reverse() : []);
export const lowerThan = (p?: Priority): Priority[] => (p ? PRIORITIES.filter((x) => RANK[x] > RANK[p]) : []);
const first = (cfg: HubConfig, u?: string) => (findPerson(cfg, u)?.name ?? u ?? '').split(' ')[0];
export const managerOf = (cfg: HubConfig): Person | undefined => cfg.people.find((p) => p.role === 'manager');

/** Who can be asked for an approval: everyone who works in the hub except the asker, the manager first. */
export function approversFor(cfg: HubConfig, me: string): Person[] {
  return cfg.people.filter((p) => p.role !== 'viewer' && p.username !== me).sort((a, b) => Number(b.role === 'manager') - Number(a.role === 'manager'));
}
/** Where a request goes. An approval: the person picked (the manager by default). Help getting an answer: whoever has the desk, first. The rest: the manager. */
export function requestTarget(state: Pick<HubState, 'config' | 'away'>, need: TicketNeed, from: string, picked?: string, now = new Date()): string | undefined {
  if (need === 'approval') {
    const list = approversFor(state.config, from);
    return list.find((p) => p.username === picked)?.username ?? list[0]?.username;
  }
  return escalationTarget(state, need, from, now);
}
/** The needs this person can ask for on this item right now (no higher than P1, no lower than P4, nobody to ask = not offered). */
export function needsFor(state: Pick<HubState, 'config' | 'away'>, item: WorkItem, me: string, now = new Date()): TicketNeed[] {
  return ESCALATE_NEEDS.filter((n) => !!requestTarget(state, n, me, undefined, now) && (n !== 'priority' || higherThan(item.priority).length > 0) && (n !== 'lower' || lowerThan(item.priority).length > 0));
}

export interface RequestInput { need: TicketNeed; line: string; to?: string; priority?: Priority; change?: boolean }
/**
 * The event that sends a request from a ticket: the desk's own escalate(), so there is one kind of escalation.
 * Nothing is sent without the asker's one line, to oneself, or (for a priority) without a priority that is really
 * higher or lower than the one it has.
 */
export function requestEvent(state: Pick<HubState, 'config' | 'away'>, item: WorkItem, me: string, r: RequestInput, now = new Date(), id?: string): NewEvent | undefined {
  const line = cleanLine(r.line);
  const to = requestTarget(state, r.need, me, r.to, now);
  if (!line || !to || to === me) return undefined;
  let priority: Priority | undefined;
  if (r.need === 'priority' || r.need === 'lower') {
    const ok = r.need === 'priority' ? higherThan(item.priority) : lowerThan(item.priority);
    priority = r.priority && ok.includes(r.priority) ? r.priority : ok[0];
    if (!priority) return undefined;
  }
  return escalate(item.id, to, { need: r.need, ...(item.owner ? { owner: item.owner } : {}), ...(priority ? { priority } : {}), ...(r.need === 'approval' && r.change ? { change: true } : {}) }, line, id);
}

/** Requests sent from this ticket: the open ones, then the answers from the last two weeks, newest first. */
export function requestsOn(state: HubState, itemId: string, now = new Date()): Ask[] {
  const all = (state.asks ?? []).filter((a) => a.item === itemId && isTicketAsk(a) && a.status !== 'withdrawn');
  const open = all.filter(isOpenAsk).sort((a, b) => b.ts.localeCompare(a.ts));
  const closed = all.filter((a) => !isOpenAsk(a) && !!a.updated && now.getTime() - new Date(a.updated).getTime() < 14 * 864e5).sort((a, b) => (b.updated ?? '').localeCompare(a.updated ?? '')).slice(0, 3);
  return [...open, ...closed];
}
/** The open request of this kind from this person on this item (one at a time). */
export const openRequest = (state: HubState, itemId: string, me: string, need: TicketNeed) =>
  (state.asks ?? []).find((a) => a.item === itemId && a.from === me && a.escalation?.need === need && isOpenAsk(a));
/** Requests from tickets waiting on this person's answer: a P1 first, then the oldest. */
export const requestsForMe = (state: HubState, me: string) => escalationsFor(state, me).filter((e) => isTicketNeed(e.escalation.need));

export interface TicketAnswer { ask: Ask; item: WorkItem }
/**
 * Answers for this person's player, from the last few days: to what they asked, and to anything asked about a
 * ticket they own (the dispatcher passing their question on to the manager). An answer that is only "I'm on it"
 * counts once it carries a decision.
 */
export function answersFor(state: HubState, me: string, now = new Date()): TicketAnswer[] {
  const own = escalationAnswersFor(state, me, now).filter((r) => isTicketAsk(r.ask)).map((r) => ({ ask: r.ask, item: r.item }));
  const seen = new Set(own.map((r) => r.ask.id));
  const passed = (state.asks ?? [])
    .filter((a) => !seen.has(a.id) && isTicketAsk(a) && a.from !== me && a.to !== me && (a.status === 'done' || a.status === 'declined') && !!a.updated && now.getTime() - new Date(a.updated).getTime() < 3 * 864e5 && state.items.get(a.item)?.owner === me)
    .map((a) => ({ ask: a, item: state.items.get(a.item)! }));
  return [...own, ...passed].sort((a, b) => (a.ask.updated ?? '').localeCompare(b.ask.updated ?? ''));
}
/** Marks an answer as read on this computer: the ask and the moment it was answered. */
export const answerKey = (a: Pick<Ask, 'id' | 'updated'>) => `${a.id}@${a.updated ?? ''}`;

// ---------------------------------------------------------------- words

const needOf = (a: Pick<Ask, 'escalation'>): TicketNeed => (isTicketNeed(a.escalation?.need) ? a.escalation!.need as TicketNeed : 'decision');
/** For the asker and the team, while it waits: "Waiting for Nick to approve". */
export function waitingLine(cfg: HubConfig, a: Ask): string {
  const to = first(cfg, a.to), p = a.escalation?.priority;
  const taken = a.status === 'on-it';
  switch (needOf(a)) {
    case 'approval': return `Waiting for ${to} to approve`;
    case 'priority': return `${to} was asked for a higher priority${p ? ` (${p})` : ''}`;
    case 'lower': return `${to} was asked to lower the priority${p ? ` to ${p}` : ''}`;
    case 'outside': return taken ? `${to} is getting help from outside the team` : `${to} was asked for help from outside the team`;
    case 'answer': return taken ? `${to} is chasing the answer` : `${to} was asked to help get an answer`;
    default: return taken ? `${to} is looking at this` : `Waiting for a decision from ${to}`;
  }
}
/** For the person asked: "Wes needs your OK". */
export function askLine(cfg: HubConfig, a: Ask, item?: Pick<WorkItem, 'priority'>): string {
  const from = first(cfg, a.from), p = a.escalation?.priority, cur = item?.priority;
  switch (needOf(a)) {
    case 'approval': return `${from} needs your OK`;
    case 'priority': return `${from} asks for a higher priority${p ? `: ${cur && cur !== p ? `${cur} to ${p}` : p}` : ''}`;
    case 'lower': return `${from} asks to lower the priority${p ? `: ${cur && cur !== p ? `${cur} to ${p}` : p}` : ''}`;
    case 'outside': return `${from} needs help from outside the team`;
    case 'answer': return `${from} needs help getting an answer`;
    default: return `${from} needs a decision`;
  }
}
/** The answer in a few words: "Nick approved", "Nick said not yet", "Nick lowered it to P3". The answerer's own line is the ask's reply. */
export function answerLine(cfg: HubConfig, a: Ask): string {
  const who = first(cfg, a.decision?.by ?? a.to);
  if (a.status === 'withdrawn') return 'Withdrawn';
  const v = a.decision?.verdict ?? (a.status === 'declined' ? 'no' : a.status === 'on-it' ? 'taken' : 'done');
  const p = a.decision?.priority ?? a.escalation?.priority;
  switch (needOf(a)) {
    case 'approval': return v === 'yes' ? `${who} approved` : v === 'no' ? `${who} said not yet` : v === 'taken' ? `${who} is looking at it` : `${who} answered`;
    case 'priority': return v === 'yes' ? `${who} made it ${p ?? 'a higher priority'}` : v === 'no' ? `${who} kept the priority as it is` : v === 'taken' ? `${who} is looking at it` : `${who} answered`;
    case 'lower': return v === 'yes' ? `${who} lowered it${p ? ` to ${p}` : ''}` : v === 'no' ? `${who} kept the priority as it is` : v === 'taken' ? `${who} is looking at it` : `${who} answered`;
    case 'answer': return v === 'taken' ? `${who} is chasing the answer` : v === 'no' ? `${who} can’t chase it right now` : `${who} answered`;
    default: return v === 'taken' ? `${who} is on it` : v === 'no' ? `${who} passed it back` : `${who} answered`;
  }
}
/** Good news, not yet, or neither: how the answer is tinted. */
export const answerTone = (a: Ask): 'ok' | 'warn' | 'src' => {
  const v = a.decision?.verdict ?? (a.status === 'declined' ? 'no' : 'done');
  return v === 'yes' ? 'ok' : v === 'no' ? 'warn' : 'src';
};
/** Said wherever an approval is asked for or given. */
export const NOT_A_CHANGE_APPROVAL = 'A yes here is a yes in the hub. It is not a Service Desk change approval, and nothing here approves anything in Service Desk.';
export const NEEDS_CHANGE_RECORD = 'This work needs a change record. That approval happens in Service Desk, not here.';

// ---------------------------------------------------------------- answering

export type AnswerKey = 'yes' | 'no' | 'done' | 'taken' | 'pass';
export interface AnswerChoice { key: AnswerKey; label: string; main?: boolean; /** The answerer's line is required. */ line?: boolean }
/** The buttons the person asked gets. */
export function answerChoices(state: HubState, a: Ask, item: WorkItem, me: string): AnswerChoice[] {
  const p = a.escalation?.priority, cur = item.priority;
  const boss = managerOf(state.config)?.username;
  switch (needOf(a)) {
    case 'approval': return [{ key: 'no', label: 'Not yet', line: true }, { key: 'yes', label: 'Approve', main: true }];
    case 'priority': return [{ key: 'no', label: cur ? `Keep it at ${cur}` : 'Keep it as it is' }, { key: 'yes', label: p ? `Make it ${p}` : 'Raise it', main: true }];
    case 'lower': return [{ key: 'no', label: cur ? `Keep it at ${cur}` : 'Keep it as it is' }, { key: 'yes', label: p ? `Lower it to ${p}` : 'Lower it', main: true }];
    case 'answer': return [
      ...(boss && boss !== me && boss !== a.from ? [{ key: 'pass' as const, label: `Send it to ${first(state.config, boss)}` }] : []),
      ...(a.status === 'open' ? [{ key: 'taken' as const, label: 'I’ll chase it' }] : []),
      { key: 'done', label: 'Send my answer', main: true, line: true },
    ];
    default: return [{ key: 'no', label: 'Not my call' }, { key: 'done', label: 'Send my answer', main: true, line: true }];
  }
}
export const answerPlaceholder = (cfg: HubConfig, a: Ask): string => {
  const from = first(cfg, a.from);
  switch (needOf(a)) {
    case 'approval': return `A line for ${from} (the reason, for Not yet)`;
    case 'priority': case 'lower': return `A line for ${from} (optional)`;
    default: return `Your answer to ${from}`;
  }
};
/**
 * The events for one answer. A yes to a priority also changes it, with the hub's existing priority change and the
 * asker's reason in the history (only the manager's yes does: an analyst can't move a priority by answering).
 * "Send it to the manager" closes the dispatcher's part and asks the manager on the same path.
 */
export function answerEvents(state: HubState, a: Ask, item: WorkItem, key: AnswerKey, line: string, me: string): NewEvent[] {
  const cfg = state.config;
  const note = cleanLine(line);
  const need = needOf(a);
  if (a.to !== me || a.from === me) return [];
  if (key === 'pass') {
    const boss = managerOf(cfg)?.username;
    if (!boss || boss === me) return [];
    return [
      answerEscalation(a, { verdict: 'done' }, `Sent to ${first(cfg, boss)}.${note ? ` ${note}` : ''}`),
      escalate(item.id, boss, { need: 'answer', ...(item.owner ? { owner: item.owner } : {}) }, cleanLine(`${first(cfg, a.from)} needs an answer and the desk couldn’t get one: ${a.note ?? ''}`)),
    ];
  }
  if (key === 'yes' && (need === 'priority' || need === 'lower')) {
    const p = a.escalation?.priority;
    const out: NewEvent[] = [];
    if (p && p !== item.priority && roleOf(cfg, me) === 'manager') {
      const reason = cleanLine(`${first(cfg, a.from)} asked: ${a.note ?? ''}`) || 'Asked from the ticket';
      out.push({ type: 'item.reprioritize', item: item.id, data: { priority: p, reason, ...(need === 'lower' ? { managerAware: true } : {}) } });
    }
    return [...out, answerEscalation(a, { verdict: 'yes', ...(p ? { priority: p } : {}) }, note)];
  }
  const verdict = key === 'yes' ? 'yes' : key === 'no' ? 'no' : key === 'taken' ? 'taken' : 'done';
  return [answerEscalation(a, { verdict }, note)];
}
/** The asker takes it back. */
export const withdrawEvent = (a: Pick<Ask, 'id' | 'item'>): NewEvent => ({ type: 'ask.update', item: a.item, data: { id: a.id, status: 'withdrawn', note: 'No longer needed' } });
