// The dispatcher's desk (the "desk" switch): what the person on support sees on My work, as pure rules.
// One thing plays at a time, in this order: P1s, messages from owners waiting to go to a requester, new work to
// file, answers that came back, updates that are due or late, requests for help.
//
// Nothing here changes how long anyone has to answer: the times are the ones Dispatcher basics already uses
// (commStatus and the communication standard). A nudge is an ordinary ask.add with an optional `nudge` field, its
// answer an ask.update with an optional `answer`, and an escalation an ask to the manager with an optional
// `escalation` that carries times, people and states only. An older hub shows all three as plain help requests.
import { isOn } from './features';
import { dispatchOn } from './dispatch';
import { addBusinessDays, addBusinessMinutes, commStatus, endOfBusinessDay, standardOf, type CommStatus } from './comms';
import { analysts, currentDispatch, findPerson, offOn, supportNow, todayISO } from './logic';
import { asksForMe, isOpenAsk } from './asks';
import { closedInSd, fmtDay, relaysFor, relayTo, waitPhrase, type Relay } from './player';
import { writerOf } from './updates';
import { priorityStandardOf } from './priority';
import { suggestGrade } from './bulkgrade';
import { presenceOf, type PresenceRecord } from './presence';
import type { Ask, AskEscalation, AskNudge, EscalationAnswer, EscalationVerdict, HubConfig, HubState, NewEvent, NudgeAnswer, NudgeState, NudgeWhy, Priority, WorkItem } from './types';

// ---------------------------------------------------------------- the switch, and who is at the desk

/** The desk builds on Dispatcher basics (the Intake card, the first reply, the times). Without it the desk stays off. */
export const deskOn = (cfg?: HubConfig) => isOn(cfg, 'desk') && dispatchOn(cfg);
/**
 * Escalations have somewhere to be answered: the desk is on, or "inside the ticket" is (a ticket's Get approval and
 * Escalate use the same path, and must work with the desk off).
 */
export const escalationsOn = (cfg?: HubConfig) => deskOn(cfg) || isOn(cfg, 'inTicket');

export interface DeskSeat {
  /** My work opens on the desk for this person right now. */
  on: boolean;
  /** They are covering for the dispatcher (lunch, away, a day off). */
  covering: boolean;
  /** The dispatcher for this shift. */
  dispatcher?: string;
  /** Who handles support this minute. */
  analyst?: string;
}
/** Who sits at the desk: the dispatcher for the shift, and whoever covers while they are at lunch, away or off. */
export function deskFor(state: Pick<HubState, 'config' | 'away'>, me: string, now = new Date()): DeskSeat {
  if (!deskOn(state.config)) return { on: false, covering: false };
  const s = supportNow(state, now);
  const dispatcher = currentDispatch(state.config, now)?.analyst;
  const covering = s.covering && s.analyst === me;
  return { on: dispatcher === me || s.analyst === me, covering, dispatcher, analyst: s.analyst };
}

// ---------------------------------------------------------------- nudges and their answers

const PRI: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
const byPri = (a: WorkItem, b: WorkItem) => (PRI[a.priority ?? 'P4'] ?? 3) - (PRI[b.priority ?? 'P4'] ?? 3);
const closed = (i: WorkItem) => i.column === 'Done' || !!i.sourceClosed || !!i.stale;

export interface Nudge { ask: Ask; item: WorkItem; nudge: AskNudge }
/** Nudges waiting for this person's answer: a P1 first, then the oldest. */
export function nudgesFor(state: HubState, user: string): Nudge[] {
  return (state.asks ?? [])
    .filter((a) => a.to === user && !!a.nudge && isOpenAsk(a) && !a.answer && state.items.has(a.item))
    .map((a) => ({ ask: a, item: state.items.get(a.item)!, nudge: a.nudge! }))
    .sort((x, y) => byPri(x.item, y.item) || x.ask.ts.localeCompare(y.ask.ts));
}
/** Every nudge sent about one item, oldest first. */
export const nudgeLog = (state: HubState, itemId: string): Ask[] =>
  (state.asks ?? []).filter((a) => a.item === itemId && !!a.nudge && a.status !== 'withdrawn').sort((a, b) => a.ts.localeCompare(b.ts));

const ANSWER_KEPT_MS = 7 * 864e5;
export interface NudgeReply { ask: Ask; item: WorkItem; answer: NudgeAnswer }
/** Has anyone written to the requester (or said "they know already") since this moment? */
const toldSince = (i: WorkItem, ts: string) => (i.commLog ?? []).some((c) => c.ts > ts) || (!!i.sd_last_note && i.sd_last_note > ts);
/**
 * Answers that came back and haven't been dealt with: nobody has written to the requester (or said they already know)
 * since the owner answered. Whoever is at the desk sees them, and so does the person who sent the nudge.
 */
export function nudgeAnswersFor(state: HubState, dispatcherUser: string, now = new Date()): NudgeReply[] {
  const seat = deskFor(state, dispatcherUser, now).on;
  return (state.asks ?? [])
    .filter((a) => !!a.nudge && !!a.answer && a.status !== 'withdrawn' && (a.from === dispatcherUser || seat) && a.to !== dispatcherUser && state.items.has(a.item))
    .map((a) => ({ ask: a, item: state.items.get(a.item)!, answer: a.answer! }))
    .filter((r) => !closed(r.item) && now.getTime() - new Date(r.answer.ts).getTime() < ANSWER_KEPT_MS && !toldSince(r.item, r.answer.ts))
    // One per ticket: the latest answer is the one to pass on.
    .filter((r, _k, all) => !all.some((o) => o.item.id === r.item.id && o.answer.ts > r.answer.ts))
    .sort((x, y) => byPri(x.item, y.item) || x.answer.ts.localeCompare(y.answer.ts));
}

// ---------------------------------------------------------------- escalations: the one path in the hub
//
// An escalation is an Ask for help with an optional structured `escalation` (what is needed, and for a push the
// history). The desk's Escalate now, a ticket's Escalate and the manager's cards all use these builders and selectors.
// The answer is an ask.update with an optional `decision`, which the asker's player can show.

export interface Escalation { ask: Ask; item: WorkItem; escalation: AskEscalation }
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** The event that escalates an item to someone. `note` is the asker's own short line; never requester text or ticket notes. */
export function escalate(item: string, to: string, escalation: AskEscalation, note: string, id = newId('es')): NewEvent {
  return { type: 'ask.add', item, data: { id, to, kind: 'help', note: note.slice(0, 300), escalation } };
}
/** The event that answers one. 'taken' keeps it open ("I'll step in"); anything else closes it. */
export function answerEscalation(ask: Pick<Ask, 'id' | 'item'>, decision: { verdict: EscalationVerdict; priority?: Priority; until?: string }, note?: string): NewEvent {
  const status = decision.verdict === 'taken' ? 'on-it' : decision.verdict === 'no' ? 'declined' : 'done';
  return { type: 'ask.update', item: ask.item, data: { id: ask.id, status, ...(note?.trim() ? { note: note.trim().slice(0, 500) } : {}), decision } };
}
/** Who gets an escalation: help getting an answer goes to whoever has the desk first; everything else to the manager. */
export function escalationTarget(state: Pick<HubState, 'config' | 'away'>, need: AskEscalation['need'], from: string, now = new Date()): string | undefined {
  const boss = state.config.people.find((p) => p.role === 'manager')?.username;
  if (need === 'answer') { const d = supportNow(state, now).analyst; if (d && d !== from) return d; }
  return boss && boss !== from ? boss : undefined;
}

/** Escalations waiting on this person (the manager, or the dispatcher for "help getting an answer"): a P1 first, then the oldest. */
export function escalationsFor(state: HubState, user: string): Escalation[] {
  return (state.asks ?? [])
    .filter((a) => a.to === user && !!a.escalation && isOpenAsk(a) && state.items.has(a.item))
    .map((a) => ({ ask: a, item: state.items.get(a.item)!, escalation: a.escalation! }))
    .sort((x, y) => byPri(x.item, y.item) || x.ask.ts.localeCompare(y.ask.ts));
}
/** An escalation on this item that hasn't been answered yet. */
export const openEscalation = (state: HubState, itemId: string) => (state.asks ?? []).find((a) => a.item === itemId && !!a.escalation && isOpenAsk(a));

export interface EscalationReply { ask: Ask; item: WorkItem; escalation: AskEscalation; decision?: EscalationAnswer; reply?: string }
/** Answers to escalations this person sent, from the last few days: what the asker's player shows. */
export function escalationAnswersFor(state: HubState, asker: string, now = new Date(), opts: { desk?: boolean } = {}): EscalationReply[] {
  return (state.asks ?? [])
    .filter((a) => !!a.escalation && (a.from === asker || (!!opts.desk && (a.escalation.need ?? 'push') === 'push')) && a.to !== asker && (a.status === 'done' || a.status === 'declined' || (a.status === 'on-it' && !!a.decision)) && !!a.updated && now.getTime() - new Date(a.updated).getTime() < 3 * 864e5 && state.items.has(a.item))
    .sort((a, b) => (a.updated ?? '').localeCompare(b.updated ?? ''))
    .map((a) => ({ ask: a, item: state.items.get(a.item)!, escalation: a.escalation!, ...(a.decision ? { decision: a.decision } : {}), ...(a.reply ? { reply: a.reply } : {}) }));
}
/** The same, as asks, for the desk: the desk's own pushes come to whoever sits at it. */
export function escalationRepliesFor(state: HubState, user: string, now = new Date()): Ask[] {
  return escalationAnswersFor(state, user, now, { desk: deskFor(state, user, now).on }).filter((r) => r.ask.status !== 'on-it').map((r) => r.ask);
}
export const VERDICT_LABEL: Record<EscalationVerdict, string> = { yes: 'Yes', no: 'No', taken: 'I’ll step in', done: 'Handled' };

// ---------------------------------------------------------------- words (templates with the blanks filled in)

const firstName = (cfg: HubConfig, u?: string) => (findPerson(cfg, u)?.name ?? u ?? '').split(' ')[0];
const ticketRef = (i: WorkItem) => (i.source === 'SD' && i.source_id ? `ticket #${i.source_id} ("${i.title}")` : `"${i.title}"`);
/** Who is asking, in a word: the department when the ticket has one. Shown on screen only, never saved. */
export const askerOf = (i: WorkItem) => i.department?.trim() || i.requester?.trim() || 'The requester';

export const NUDGE_STATE_LABEL: Record<NudgeState, string> = { on: 'On it', stuck: 'Stuck', done: 'Done' };
export const NUDGE_WHY_LABEL: Record<NudgeWhy, string> = { update: 'An update is due', gotit: 'No “Got it” yet', stuck: 'Stuck' };

/** What the owner reads: "Lending is asking about this. Where is it?" */
export function nudgeQuestion(n: Pick<Nudge, 'item' | 'nudge'>): string {
  if (n.nudge.why === 'gotit') return 'This one is yours now. Have you seen it, and where is it?';
  return `${askerOf(n.item)} is asking about this. Where is it?`;
}
/** The line saved with the nudge (an older hub shows it as a help request). No requester words in it. */
export const nudgeNote = (why: NudgeWhy) =>
  why === 'gotit' ? 'Dispatch is asking: have you seen this one, and where is it?' : why === 'stuck' ? 'Dispatch is asking: this one is stuck. Where is it, and when is the next news?' : 'Dispatch is asking: an update is due on this one. Where is it, and when is the next news?';
/** The line saved with the answer: the state and the date, nothing else. */
export const answerNote = (a: { state: NudgeState; until?: string }) => `${NUDGE_STATE_LABEL[a.state]}.${a.state !== 'done' && a.until ? ` Next news ${fmtDay(a.until)}.` : ''}`;

/** The note to the requester, drafted from the owner's answer. A draft on the desk: nothing goes until someone presses send. */
export function nudgeDraft(state: HubState, item: WorkItem, answer: { state: NudgeState; until?: string }, owner: string | undefined, me: string, now = new Date()): string {
  const cfg = state.config;
  const hello = `Hello${item.requester ? ` ${item.requester}` : ''},`;
  const who = firstName(cfg, owner) || 'The owner';
  const sign = `${findPerson(cfg, me)?.name ?? me}, IT Core.`;
  const when = !answer.until ? '' : answer.until <= todayISO(now) ? ' You’ll hear from us again today.' : ` You’ll hear from us again by ${fmtDay(answer.until)}.`;
  if (answer.state === 'done') return `${hello} ${ticketRef(item)}: ${who} reports it’s finished. Please reply if anything still looks off. ${sign}`;
  if (answer.state === 'stuck') {
    const on = item.wait ? ` We’re waiting on ${item.wait.on === 'requester' ? 'you' : item.wait.on === 'manager' ? 'a decision' : item.wait.on === 'teammate' ? 'a colleague' : waitPhrase(item.wait.on)}.` : '';
    return `${hello} an update on ${ticketRef(item)}: it’s held up.${on} ${who} has it.${when} ${sign}`;
  }
  return `${hello} an update on ${ticketRef(item)}: ${who} is working on it.${when} ${sign}`;
}

// ---------------------------------------------------------------- who writes to the requester

export type WriterRole = 'dispatcher' | 'owner';
export type WriteWhat = 'first' | 'update' | 'finish';
/** The table from How IT Core Prioritizes Work (since January 1): on a P1 or P2 the dispatcher writes everything. */
export const WHO_WRITES: Record<Priority, Record<WriteWhat, WriterRole>> = {
  P1: { first: 'dispatcher', update: 'dispatcher', finish: 'dispatcher' },
  P2: { first: 'dispatcher', update: 'dispatcher', finish: 'dispatcher' },
  P3: { first: 'dispatcher', update: 'owner', finish: 'owner' },
  P4: { first: 'dispatcher', update: 'owner', finish: 'owner' },
};
export interface Writer {
  role: WriterRole;
  /** The person, as the hub has it this minute (the backup while the dispatcher is at lunch; the manager when nobody else is in). */
  who?: string;
  /** How often, for updates: from the priority standard ("every hour", "every business day"). */
  every?: string;
  /** Not who the table names: the owner is off or there is none, or the owner is the dispatcher. */
  standIn?: boolean;
}
const everyWords = (n: number, unit: 'h' | 'd') => (unit === 'h' ? (n === 1 ? 'every hour' : `every ${n} hours`) : n === 1 ? 'every business day' : `every ${n} business days`);
/**
 * Who writes to the requester on this ticket: the table above, with the hub's existing rules for who that is right
 * now (writerOf and relayTo, which Dispatcher basics and the player already use). An ungraded ticket follows P4.
 */
export function whoWrites(state: HubState, item: WorkItem, what: WriteWhat, now = new Date()): Writer {
  const p = item.priority ?? 'P4';
  const role = WHO_WRITES[p][what];
  const pt = priorityStandardOf(state.config)[p];
  const every = what === 'update' ? everyWords(pt.update, pt.updateUnit) : undefined;
  let who: string | undefined;
  if (what === 'finish') who = (item.owner ? relayTo(state, item, item.owner, now) : undefined) ?? item.owner ?? supportNow(state, now).analyst;
  else who = writerOf(state, item, what, now);
  const named = role === 'dispatcher' ? supportNow(state, now).analyst : item.owner;
  return { role, who, ...(every ? { every } : {}), ...(who !== named ? { standIn: true } : {}) };
}
/** A P3 or P4 update the owner missed: the dispatcher can send it from the owner's last answer. */
export const canSendForOwner = (item: WorkItem, st: CommStatus | undefined) => !!st && st.kind !== 'first' && st.lateMinutes > 0 && WHO_WRITES[item.priority ?? 'P4'].update === 'owner';

// ---------------------------------------------------------------- needs a push, and when it goes to the manager

/**
 * Where a ticket stands against the escalation table. Time since it was missed, in business time; never the number
 * of nudges.
 *   due        an update is due today and not late yet: a nudge is there if wanted
 *   nudge      missed: nudge now (P1: at once; P2 to P4: the same day)
 *   nudged     nudged, and it isn't time for the next step
 *   again      P2 to P4: the next business morning, nudge again
 *   call       P1: 15 business minutes with no answer, call the owner
 *   manager    it's time for the manager (P1: 30 business minutes; P2 to P4: one business day after it was missed)
 *   off        the owner is off today, so there's nobody to nudge: send it from their last answer, or escalate
 *   hold       the owner answered with a date: the count is stopped until then
 *   escalated  the manager has it
 */
export type PushStepKind = 'due' | 'nudge' | 'nudged' | 'again' | 'call' | 'manager' | 'off' | 'hold' | 'escalated';
export interface PushStep {
  step: PushStepKind;
  /** When it goes to the manager if nothing changes. */
  managerAt?: Date;
  /** P2 to P4: the next business morning. */
  againAt?: Date;
  /** P1: when the desk says to call. */
  callAt?: Date;
  /** The count is stopped through this day (YYYY-MM-DD). */
  heldUntil?: string;
  ownerOff: boolean;
}
export interface Push {
  item: WorkItem;
  why: NudgeWhy;
  /** When it was missed. Not set while an update is only due today. */
  missed?: Date;
  status?: CommStatus;
  /** Nudges since it was missed (or since the last hold ended), oldest first. */
  nudges: Ask[];
  step: PushStep;
}

/** Midnight at the start of the next calendar day (set by the clock, so daylight-saving days work). */
const nextMidnight = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() + 1); return x; };
const endOfDay = (std: ReturnType<typeof standardOf>, iso: string) => endOfBusinessDay(std, new Date(`${iso}T00:00:00`));

/**
 * The escalation table, as times. P1: call at 15 business minutes, the manager at 30 (the standard's own numbers).
 * P2 to P4: nudge again the next business morning, the manager one business day after it was missed.
 */
export function escalationTimes(cfg: HubConfig, priority: Priority | undefined, missed: Date): { callAt?: Date; againAt?: Date; managerAt: Date } {
  const std = standardOf(cfg);
  if (priority === 'P1') return { callAt: addBusinessMinutes(std, missed, std.p1EscalateToSupportAfterMinutes), managerAt: addBusinessMinutes(std, missed, std.p1EscalateToManagerAfterMinutes) };
  return { againAt: addBusinessMinutes(std, nextMidnight(missed), 0), managerAt: addBusinessDays(std, missed, 1) };
}

/** What was missed on this ticket, if anything: an update, a "Got it", or a look-again date. The earliest miss wins. */
function missedOn(state: HubState, i: WorkItem, now: Date): { why: NudgeWhy; missed?: Date; status?: CommStatus } | undefined {
  const std = standardOf(state.config);
  const today = todayISO(now);
  const st = commStatus(state, i, now);
  const found: { why: NudgeWhy; missed?: Date }[] = [];
  if (st && st.kind !== 'first') {
    const end = endOfBusinessDay(std, now);
    const todayEnds = todayISO(end) === today ? end : now;
    if (st.lateMinutes > 0 || st.due <= now) found.push({ why: 'update', missed: st.due });
    else if (st.due <= todayEnds) found.push({ why: 'update' });
  }
  // No “Got it”: handed to someone who hasn't pressed it and hasn't started it either.
  if (i.owner && !i.acked && i.graded && i.column !== 'Doing') {
    // Handed over when it was graded, or when a priority takeover named this owner (whichever is later).
    const alerts = (state.alerts ?? []).filter((a) => a.item === i.id && a.owner === i.owner).map((a) => a.ts);
    const handed = new Date([i.graded, ...alerts].sort().pop()!);
    // A P1 is missed from the moment it's handed over; anything else at the end of that business day.
    const at = i.priority === 'P1' ? handed : endOfBusinessDay(std, handed);
    if (now >= at) found.push({ why: 'gotit', missed: at });
  }
  const w = i.wait;
  if (w) {
    const parked = i.column === 'Waiting' || i.column === 'On Hold';
    const movedOn = !parked && !!i.columnSince && i.columnSince > w.ts;
    if (!movedOn) {
      if (!w.until) found.push({ why: 'stuck', missed: new Date(w.ts) });
      else if (w.until < today) found.push({ why: 'stuck', missed: endOfDay(std, w.until) });
    }
  }
  const pick = found.filter((f) => f.missed).sort((x, y) => x.missed!.getTime() - y.missed!.getTime())[0] ?? found[0];
  return pick ? { ...pick, ...(st ? { status: st } : {}) } : undefined;
}

/** Where one ticket stands: what was missed, the nudges since, and the step the table says is next. Undefined: nothing to push. */
export function pushFor(state: HubState, i: WorkItem, now = new Date()): Push | undefined {
  if (closed(i) || i.column === 'Intake' || closedInSd(state, i)) return undefined;
  const cfg = state.config;
  const std = standardOf(cfg);
  const m = missedOn(state, i, now);
  if (!m) return undefined;
  const today = todayISO(now);
  const ownerOff = !!i.owner && !!offOn(cfg, i.owner, today);
  const log = nudgeLog(state, i.id);
  // A nudge answered with a date stops the count until that date. Answered without one (Done): for that day.
  const lastAnswer = [...log].reverse().find((a) => a.answer)?.answer;
  let missed = m.missed;
  let heldUntil: string | undefined;
  if (lastAnswer) {
    const until = lastAnswer.until && lastAnswer.until >= todayISO(new Date(lastAnswer.ts)) ? lastAnswer.until : todayISO(new Date(lastAnswer.ts));
    if (until >= today) heldUntil = until;
    else if (missed) { const from = endOfDay(std, until); if (from > missed) missed = from; }
  }
  // The manager answered an escalation: the count starts again from their answer.
  const bossAt = (state.asks ?? []).filter((a) => a.item === i.id && !!a.escalation && (a.escalation.need ?? 'push') === 'push' && !isOpenAsk(a) && a.status !== 'withdrawn' && !!a.updated).map((a) => a.updated!).sort().pop();
  if (missed && bossAt && new Date(bossAt) > missed) missed = new Date(bossAt);
  const since = missed ?? new Date(`${today}T00:00:00`);
  const nudges = log.filter((a) => new Date(a.ts) >= since || (isOpenAsk(a) && !a.answer));
  const times = missed ? escalationTimes(cfg, i.priority, missed) : undefined;
  const base = { ownerOff, ...(times ?? {}) };
  const done = (step: PushStepKind): Push => ({ item: i, why: m.why, ...(missed ? { missed } : {}), ...(m.status ? { status: m.status } : {}), nudges, step: { step, ...base, ...(heldUntil ? { heldUntil } : {}) } });
  if ((state.asks ?? []).some((a) => a.item === i.id && !!a.escalation && (a.escalation.need ?? 'push') === 'push' && isOpenAsk(a))) return done('escalated');
  if (heldUntil) return done('hold');
  const last = nudges[nudges.length - 1];
  if (!missed || !times) return done(last ? 'nudged' : 'due');
  if (now >= times.managerAt) return done('manager');
  if (i.priority === 'P1') {
    // Nobody to call when the owner is off: it goes to the manager at once.
    if (ownerOff) return done('manager');
    if (times.callAt && now >= times.callAt) return done('call');
    return done(last ? 'nudged' : 'nudge');
  }
  if (ownerOff) return done('off');
  if (!last) return done('nudge');
  if (times.againAt && now >= times.againAt && new Date(last.ts) < times.againAt) return done('again');
  return done('nudged');
}

const STEP_RANK: Record<PushStepKind, number> = { manager: 0, call: 1, again: 2, nudge: 3, off: 4, due: 5, nudged: 6, hold: 7, escalated: 8 };
/** Needs a push: every ticket with an update due today or late, no Got it by the end of the day, or stuck past its date (or with none). */
export function pushList(state: HubState, now = new Date()): Push[] {
  const out: Push[] = [];
  for (const i of state.items.values()) {
    const p = pushFor(state, i, now);
    if (p) out.push(p);
  }
  return out.sort((a, b) => byPri(a.item, b.item) || STEP_RANK[a.step.step] - STEP_RANK[b.step.step] || (a.missed?.getTime() ?? Infinity) - (b.missed?.getTime() ?? Infinity) || a.item.id.localeCompare(b.item.id));
}
/** Still the desk's to act on (not waiting on an answer, held by a date, or with the manager). */
export const pushActs = (p: Push) => !['nudged', 'hold', 'escalated'].includes(p.step.step);

/** One line on what the table says next. Days and clock times only; never how long someone has taken. */
export function pushLine(state: HubState, p: Push, now = new Date()): string {
  const cfg = state.config;
  const owner = firstName(cfg, p.item.owner) || 'the owner';
  const boss = firstName(cfg, cfg.people.find((x) => x.role === 'manager')?.username) || 'the manager';
  const at = (d?: Date) => (!d ? '' : todayISO(d) === todayISO(now) ? `at ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `on ${d.toLocaleDateString(undefined, { weekday: 'long' })}`);
  switch (p.step.step) {
    case 'due': return `Due today. A nudge is there if you want ${owner}’s line first.`;
    case 'nudge': return p.item.priority === 'P1' ? `A P1: nudge ${owner} now.` : `Missed today. Nudge ${owner}; it goes to ${boss} ${at(p.step.managerAt)} if nothing changes.`;
    case 'nudged': return p.missed ? `Nudged. ${p.item.priority === 'P1' ? `Call ${owner} ${at(p.step.callAt)} if there’s no answer.` : `It goes to ${boss} ${at(p.step.managerAt)} if nothing changes.`}` : `Nudged. ${owner} sees it between tasks.`;
    case 'again': return `No answer since yesterday’s nudge. Nudge again; it goes to ${boss} ${at(p.step.managerAt)}.`;
    case 'call': return `No answer in 15 minutes. Call ${owner}. It goes to ${boss} ${at(p.step.managerAt)}.`;
    case 'manager':
      if (p.step.ownerOff && p.item.priority === 'P1') return `${owner} is off today, so this P1 goes to ${boss} now.`;
      return `${p.item.priority === 'P1' ? 'It was missed more than 30 minutes ago' : 'It was missed a business day ago'}. It’s time for ${boss}: send it, with the history.`;
    case 'off': return `${owner} is off today. Send the update from their last line, or escalate.`;
    case 'hold': return `${owner} answered. The count is stopped until ${p.step.heldUntil ? fmtDay(p.step.heldUntil) : 'then'}.`;
    case 'escalated': return `${boss} has it, with the history.`;
  }
}

/** What goes to the manager: when it was missed, each nudge and answer, and when the requester last heard. Structured only. */
export function escalationOf(state: HubState, p: Push, now = new Date()): AskEscalation {
  const i = p.item;
  const log = nudgeLog(state, i.id).slice(-12);
  const last = p.status?.last ?? commStatus(state, i, now)?.last;
  return {
    need: 'push',
    why: p.why,
    ...(p.missed ? { missed: p.missed.toISOString() } : {}),
    ...(i.owner ? { owner: i.owner } : {}),
    ...(p.step.step !== 'manager' ? { early: true } : {}),
    ...(log.length ? { nudges: log.map((a) => ({ ts: a.ts, by: a.from, ...(a.answer ? { answer: a.answer } : {}) })) } : {}),
    ...(last ? { told: { ts: last.at.toISOString(), ...(last.by ? { by: last.by } : {}) } } : {}),
  };
}
/** The line saved with the escalation (an older hub shows it as a help request). No requester words in it. */
export const escalationNote = (state: HubState, e: AskEscalation) =>
  `From dispatch: ${e.why === 'update' ? 'the requester is owed an update' : e.why === 'gotit' ? 'no “Got it” from the owner' : e.why === 'stuck' ? 'it’s stuck' : 'this needs you'}${e.owner ? `, and ${firstName(state.config, e.owner)} has it` : ''}. ${e.nudges?.length ? `${e.nudges.length === 1 ? 'One nudge' : `${e.nudges.length} nudges`}, ${e.nudges.some((n) => n.answer) ? 'answered' : 'no answer'}.` : 'Not nudged yet.'} Can you step in?`;

/** The history as lines for the manager (and for the desk's "So far"), oldest first. */
export function historyLines(state: HubState, e: AskEscalation, now = new Date()): { when: string; what: string }[] {
  const cfg = state.config;
  const stamp = (iso: string) => {
    const d = new Date(iso);
    const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return todayISO(d) === todayISO(now) ? `Today, ${t}` : `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${t}`;
  };
  const rows: { ts: string; what: string }[] = [];
  if (e.told) rows.push({ ts: e.told.ts, what: `The requester last heard from ${e.told.by ? firstName(cfg, e.told.by) : 'us'}` });
  if (e.missed && e.why) rows.push({ ts: e.missed, what: e.why === 'update' ? 'The update was missed' : e.why === 'gotit' ? `No “Got it” from ${firstName(cfg, e.owner) || 'the owner'}` : 'Stuck, and the look-again date passed (or there was none)' });
  for (const n of e.nudges ?? []) {
    rows.push({ ts: n.ts, what: `${firstName(cfg, n.by)} nudged ${firstName(cfg, e.owner) || 'the owner'}` });
    if (n.answer) rows.push({ ts: n.answer.ts, what: `${firstName(cfg, e.owner) || 'The owner'} answered: ${answerNote(n.answer).replace(/\.$/, '')}` });
  }
  if (e.nudges?.length && !e.nudges[e.nudges.length - 1].answer) rows.push({ ts: '9999', what: 'No answer to the last nudge' });
  return rows.sort((a, b) => a.ts.localeCompare(b.ts)).map((r) => ({ when: r.ts === '9999' ? '' : stamp(r.ts), what: r.what }));
}

// ---------------------------------------------------------------- where everything stands

export type StandingStatus = 'on' | 'paused' | 'stuck' | 'between' | 'offline' | 'off';
export interface Standing {
  user: string;
  name: string;
  status: StandingStatus;
  /** On it / Paused / Stuck on the vendor / Between tasks / Offline / Off today. */
  label: string;
  item?: WorkItem;
  /** Handed to them and no Got it yet. */
  unseen: WorkItem[];
}
/**
 * One line per person: the item they have on and On it, Paused or Stuck on whom. With the player on it comes from
 * the presence file (the item and one word) and the ticket's own waiting fields; with it off, from Doing and Waiting.
 * Someone offline or off shows as that, never as an old status. No minutes, no reasons for a pause.
 */
export function standing(state: HubState, records: Record<string, PresenceRecord | undefined>, now = new Date(), opts: { player?: boolean } = {}): Standing[] {
  const cfg = state.config;
  const player = opts.player ?? isOn(cfg, 'player');
  const mine = (u: string) => [...state.items.values()].filter((i) => i.owner === u && !closed(i));
  const stuckLabel = (i?: WorkItem) => {
    const w = i?.wait;
    if (w) return `Stuck on ${waitPhrase(w.on, state)}${w.until ? `, look again ${fmtDay(w.until)}` : ''}`;
    return i?.column === 'Waiting' && i.source_status ? `Stuck: ${i.source_status.toLowerCase()}` : 'Stuck';
  };
  return analysts(cfg).map((p) => {
    const u = p.username;
    const own = mine(u);
    const unseen = own.filter((i) => !i.acked && i.column !== 'Intake' && i.column !== 'Doing' && !!i.graded);
    const base = { user: u, name: p.name, unseen };
    const pres = presenceOf(cfg, u, records[u], now);
    if (pres.shown === 'out') return { ...base, status: 'off' as const, label: 'Off today' };
    if (pres.shown === 'offline') return { ...base, status: 'offline' as const, label: 'Offline' };
    if (player) {
      const rec = records[u];
      const item = rec?.item ? state.items.get(rec.item) : undefined;
      if (!item || closed(item)) return { ...base, status: 'between' as const, label: 'Between tasks' };
      const s = rec?.state ?? 'on';
      return { ...base, status: s, item, label: s === 'on' ? 'On it' : s === 'paused' ? 'Paused' : stuckLabel(item) };
    }
    const doing = own.filter((i) => i.column === 'Doing' && !i.wait).sort((a, b) => byPri(a, b) || (b.started ?? '').localeCompare(a.started ?? ''))[0];
    if (doing) return { ...base, status: 'on' as const, item: doing, label: 'On it' };
    const stuck = own.filter((i) => !!i.wait || i.column === 'Waiting').sort(byPri)[0];
    if (stuck) return { ...base, status: 'stuck' as const, item: stuck, label: stuckLabel(stuck) };
    return { ...base, status: 'between' as const, label: 'Nothing in progress' };
  });
}

/** The same rows under the name the manager's view uses: one line per person, from presence and the ticket's own fields. */
export const teamNow = (state: HubState, presence: Record<string, PresenceRecord | undefined>, now = new Date(), opts: { player?: boolean } = {}): Standing[] => standing(state, presence, now, opts);

// ---------------------------------------------------------------- the queue: one thing plays at a time

export type DeskKind = 'p1' | 'relay' | 'new' | 'answer' | 'push' | 'help';
export const DESK_ORDER: DeskKind[] = ['p1', 'relay', 'new', 'answer', 'push', 'help'];
export interface DeskEntry {
  /** Stable for as long as the entry is the same thing to do. */
  key: string;
  kind: DeskKind;
  item: WorkItem;
  /** What the card is, whatever group it plays in (a P1 to file plays first but is still new work). */
  card: 'new' | 'relay' | 'answer' | 'reply' | 'push' | 'help';
  relay?: Relay;
  reply?: NudgeReply;
  push?: Push;
  ask?: Ask;
}

/** New work waiting to be filed, oldest first. */
export const intakeFor = (state: HubState): WorkItem[] => [...state.items.values()].filter((i) => i.column === 'Intake' && !i.stale && !i.sourceClosed && !closedInSd(state, i)).sort((a, b) => a.created.localeCompare(b.created));
const looksP1 = (state: HubState, i: WorkItem, now: Date) => {
  if (i.priority === 'P1') return true;
  try { return suggestGrade(state, i, now).priority === 'P1'; } catch { return false; }
};

/**
 * Everything waiting on the desk, in playing order: P1s, messages from owners waiting to go to a requester, new work
 * to file, answers that came back, updates that are due or late, requests for help. `seen` are manager's replies
 * already read on this computer.
 */
export function deskQueue(state: HubState, me: string, now = new Date(), opts: { seen?: string[] } = {}): DeskEntry[] {
  const out: DeskEntry[] = [];
  for (const i of intakeFor(state)) out.push({ key: `new:${i.id}`, kind: looksP1(state, i, now) ? 'p1' : 'new', card: 'new', item: i });
  for (const r of relaysFor(state, me)) out.push({ key: `relay:${r.ask.id}`, kind: 'relay', card: 'relay', item: r.item, relay: r });
  for (const r of nudgeAnswersFor(state, me, now)) out.push({ key: `answer:${r.ask.id}`, kind: 'answer', card: 'answer', item: r.item, reply: r });
  for (const a of escalationRepliesFor(state, me, now)) if (!(opts.seen ?? []).includes(a.id)) out.push({ key: `reply:${a.id}`, kind: 'answer', card: 'reply', item: state.items.get(a.item)!, ask: a });
  const answered = new Set(out.filter((e) => e.card === 'answer').map((e) => e.item.id));
  const relayed = new Set(out.filter((e) => e.card === 'relay').map((e) => e.item.id));
  for (const p of pushList(state, now)) {
    // The owner's line is already here to send, or their answer is: that is the thing to do, not another push.
    if (!pushActs(p) || answered.has(p.item.id) || relayed.has(p.item.id)) continue;
    out.push({ key: `push:${p.item.id}`, kind: p.item.priority === 'P1' ? 'p1' : 'push', card: 'push', item: p.item, push: p });
  }
  for (const a of asksForMe(state, me)) if (a.status === 'open' && !a.relay && !a.nudge && (!a.escalation || a.escalation.need === 'answer')) out.push({ key: `help:${a.id}`, kind: 'help', card: 'help', item: state.items.get(a.item)!, ask: a });
  const rank = (e: DeskEntry) => DESK_ORDER.indexOf(e.kind);
  return out.map((e, n) => ({ e, n })).sort((a, b) => rank(a.e) - rank(b.e) || a.n - b.n).map((x) => x.e);
}

/** Nudged and waiting for the owner's answer. */
export const nudgedWaiting = (state: HubState, now = new Date()): Push[] => pushList(state, now).filter((p) => p.step.step === 'nudged');

/** A nudge or an escalation, while the desk is on: they have their own place, so the plain help list leaves them out. */
export const isDeskAsk = (cfg: HubConfig | undefined, a: Ask) => (deskOn(cfg) && (!!a.nudge || !!a.escalation)) || (isOn(cfg, 'inTicket') && !!a.escalation);
