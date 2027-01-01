// The manager's view (the "myView" switch): what the top of Overview shows the manager, as pure rules.
// "Needs your call" plays one decision at a time, most urgent first: escalations with their history, a request for
// a decision, a higher or lower priority or an approval, priority takeovers to sort out, work that rolled over twice.
//
// Nothing here is a new kind of record. An escalation is the hub's one escalation (an Ask for help with an
// `escalation`, answered through answerEscalation); a takeover is closed with priority.followup and rolled-over work
// with item.rollover, the same events their own pages use. "Talk first" is kept on the manager's own computer.
// The too-much mark comes from watchList() and is handed out to the manager only.
import { isOn } from './features';
import { addBusinessMinutes, businessMinutesBetween, commStatus, standardOf, workdayMinutes } from './comms';
import { firstRepliesOwed } from './dispatchComms';
import { answerEscalation, escalationsFor, historyLines, isDeskAsk, teamNow, type Standing } from './desk';
import { asksForMe } from './asks';
import { NEEDS_CHANGE_RECORD, NOT_A_CHANGE_APPROVAL, answerChoices, answerEvents, type AnswerKey } from './inticket';
import { decisionsFor, intakeItems, unowned, type Decision } from './decisions';
import { approvalsFor } from './approvals';
import { currentDispatch, doingFor, findPerson, personWipLimit, supportNow, todayISO } from './logic';
import { fmtResolve, priorityStandardOf } from './priority';
import { needsRollDecision, rollsOf } from './sprints';
import { takeoverReport } from './takeover';
import { watchList } from './watch';
import type { PresenceRecord } from './presence';
import type { Ask, AskEscalation, HubConfig, HubState, NewEvent, Priority, PriorityAlert, Role, WorkItem } from './types';

// ---------------------------------------------------------------- the switch

export const myViewOn = (cfg?: HubConfig) => isOn(cfg, 'myView');
/** The view is the manager's alone: a viewer and an analyst keep the Overview they have. */
export const showsMyView = (cfg: HubConfig | undefined, role: Role | undefined) => myViewOn(cfg) && role === 'manager';

// ---------------------------------------------------------------- the cards

export type CallKind = 'push' | 'decision' | 'priority' | 'lower' | 'approval' | 'takeover' | 'rolled';
/** The order the doc gives. A higher or lower priority and an approval share a step. */
const GROUP: Record<CallKind, number> = { push: 0, decision: 1, priority: 2, lower: 2, approval: 2, takeover: 3, rolled: 4 };
const PRI: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
const PRIS: Priority[] = ['P1', 'P2', 'P3', 'P4'];

export interface Call {
  /** Stable for as long as the decision is open: what "Talk first" remembers. */
  key: string;
  kind: CallKind;
  item: WorkItem;
  /** Who asked, or whose work it is: the answer goes back to them, and "Talk first" writes to them. */
  person?: string;
  /** When it started waiting. */
  since: string;
  ask?: Ask;
  escalation?: AskEscalation;
  /** The manager already said "I'll step in": it stays until it is handled, behind everything not yet answered. */
  stepped?: boolean;
  alert?: PriorityAlert;
  paused?: WorkItem[];
  rolls?: number;
  /** It was put off with "Talk first" and the day has come. */
  talked?: boolean;
}

/** What kind of card an escalation is. Anything this build doesn't know is shown as a request for a decision. */
export function kindOfNeed(need?: string): CallKind {
  switch (need ?? 'push') {
    case 'push': return 'push';
    case 'priority': return 'priority';
    case 'lower': return 'lower';
    case 'approval': return 'approval';
    default: return 'decision';
  }
}

/** "Talk first" on this computer: card key -> when it comes back (ISO). */
export type Later = Record<string, string>;

/** Every decision that is the manager's, in playing order. `later` hides what was put off until its time. */
export function callsFor(state: HubState, me: string, now = new Date(), later: Later = {}): Call[] {
  const out: Call[] = [];
  for (const e of escalationsFor(state, me)) {
    const stepped = e.ask.status === 'on-it';
    out.push({ key: `esc:${e.ask.id}`, kind: kindOfNeed(e.escalation.need), item: e.item, person: e.ask.from, since: e.ask.ts, ask: e.ask, escalation: e.escalation, ...(stepped ? { stepped } : {}) });
  }
  for (const r of takeoverReport(state, now)) {
    if (!r.needsFollowUp || !r.item) continue;
    out.push({ key: `tko:${r.alert.id}`, kind: 'takeover', item: r.item, person: r.alert.owner, since: r.alert.ts, alert: r.alert, paused: r.paused });
  }
  for (const i of state.items.values()) {
    if (i.stale || !i.sprint || !needsRollDecision(state.config, i, now)) continue;
    out.push({ key: `roll:${i.id}`, kind: 'rolled', item: i, ...(i.owner ? { person: i.owner } : {}), since: i.created ?? '', rolls: rollsOf(state.config, i, now) });
  }
  const t = now.toISOString();
  return out
    .filter((c) => !(later[c.key] && later[c.key] > t))
    .map((c) => (later[c.key] ? { ...c, talked: true } : c))
    .sort((a, b) => Number(!!a.stepped) - Number(!!b.stepped) || GROUP[a.kind] - GROUP[b.kind] || (PRI[a.item.priority ?? 'P4'] ?? 3) - (PRI[b.item.priority ?? 'P4'] ?? 3) || a.since.localeCompare(b.since) || a.key.localeCompare(b.key));
}

/** Put off with "Talk first" and still open: how many, and when the first one is back. */
export function talkingFirst(state: HubState, me: string, now = new Date(), later: Later = {}): { count: number; back?: string } {
  const open = new Set(callsFor(state, me, now, {}).map((c) => c.key));
  const t = now.toISOString();
  const waiting = Object.entries(later).filter(([k, until]) => open.has(k) && until > t).map(([, until]) => until).sort();
  return { count: waiting.length, ...(waiting.length ? { back: waiting[0] } : {}) };
}

/** The opening of the next business day: when a card put off with "Talk first" comes back. Weekends and holidays are skipped. */
export function nextBusinessMorning(cfg: HubConfig, now = new Date()): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  return addBusinessMinutes(standardOf(cfg), d, 0);
}
/** Keep what is still to come and what came back for a decision that is still open; forget the rest. */
export function pruneLater(later: Later, openKeys: string[]): Later {
  const open = new Set(openKeys);
  return Object.fromEntries(Object.entries(later).filter(([k]) => open.has(k)).slice(-200));
}

// ---------------------------------------------------------------- the words on a card

const first = (cfg: HubConfig, u?: string) => (findPerson(cfg, u)?.name ?? u ?? '').split(' ')[0];
const ref = (i: WorkItem) => (i.source === 'SD' && i.source_id ? `#${i.source_id}` : '');
const lowerOf = (p?: Priority): Priority => PRIS[Math.min(3, PRIS.indexOf(p ?? 'P3') + 1)];
const higherOf = (p?: Priority): Priority => PRIS[Math.max(0, PRIS.indexOf(p ?? 'P3') - 1)];

/** The priority a "higher" or "lower" request asks for (one step when the request names none). */
export function askedPriority(c: Call): Priority | undefined {
  if (c.kind === 'lower') return c.escalation?.priority ?? lowerOf(c.item.priority);
  if (c.kind === 'priority') return c.escalation?.priority ?? higherOf(c.item.priority);
  return undefined;
}

export type Verdict = 'yes' | 'no' | 'step';
export interface CallText {
  /** What kind of decision, in a word or two. */
  eyebrow: string;
  title: string;
  /** Who it came from and when, in one line. */
  from: string;
  /** The asker's own line (an Ask for help note). Never requester words. */
  quote?: string;
  facts: [string, string][];
  history?: { when: string; what: string }[];
  yes: string;
  no: string;
  /** "I'll step in": keeps it open and tells the asker. Only where a plain answer may not be enough yet. */
  step?: string;
  /** The line the manager may add, and which button needs it. */
  line: { label: string; neededFor: Verdict[] };
  /** Said quietly under the facts. */
  foot?: string;
}

const when = (iso: string, now: Date) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return todayISO(d) === todayISO(now) ? `today at ${t}` : `${d.toLocaleDateString(undefined, { weekday: 'long' })} at ${t}`;
};

/** Everything a card says. */
export function callText(state: HubState, c: Call, now = new Date()): CallText {
  const cfg = state.config;
  const who = first(cfg, c.person) || 'Someone';
  const i = c.item;
  const owner = first(cfg, i.owner);
  const ps = priorityStandardOf(cfg);
  const target = (p: Priority) => `${p}, target ${fmtResolve(ps[p], p)}`;
  const about = [i.priority, ref(i), owner ? `${owner} has it` : 'no owner'].filter(Boolean).join(' · ');
  const asked = `${who} asked ${when(c.since, now)}`;
  switch (c.kind) {
    case 'push': {
      const e = c.escalation!;
      const why = e.why === 'update' ? 'The requester is owed an update' : e.why === 'gotit' ? `No “Got it” from ${first(cfg, e.owner) || 'the owner'}` : e.why === 'stuck' ? 'It’s stuck and nothing moved' : 'The desk needs you';
      return {
        eyebrow: c.stepped ? 'Escalation · you stepped in' : 'Escalation',
        title: i.title,
        from: `From ${who} on the desk, ${when(c.since, now)}${e.early ? ', sent early' : ''}`,
        facts: [['Ticket', about], ['Why it’s here', why]],
        history: historyLines(state, e, now),
        yes: c.stepped ? 'It’s handled' : 'Send my answer',
        no: 'Back to the desk',
        ...(c.stepped ? {} : { step: 'I’ll step in' }),
        line: { label: `Your answer to ${who}`, neededFor: c.stepped ? [] : ['yes'] },
      };
    }
    case 'approval':
      return {
        eyebrow: 'Approval',
        title: `${who} needs your OK`,
        from: `For “${i.title}” · ${asked}`,
        ...(c.ask?.note ? { quote: c.ask.note } : {}),
        facts: [['Ticket', about]],
        yes: 'Approve',
        no: 'Not yet',
        line: { label: 'Why not yet (for “Not yet”)', neededFor: ['no'] },
        foot: (c.escalation as { change?: boolean } | undefined)?.change ? `${NEEDS_CHANGE_RECORD} ${NOT_A_CHANGE_APPROVAL}` : NOT_A_CHANGE_APPROVAL,
      };
    case 'lower':
    case 'priority': {
      const to = askedPriority(c)!;
      const down = c.kind === 'lower';
      return {
        eyebrow: 'Priority',
        title: down ? `Lower “${i.title}” to ${to}?` : `Raise “${i.title}” to ${to}?`,
        from: asked,
        ...(c.ask?.note ? { quote: c.ask.note } : {}),
        facts: [['Now', i.priority ? target(i.priority) : 'No priority yet'], [down ? 'If you lower it' : 'If you raise it', target(to)], ['Ticket', [ref(i), owner ? `${owner} has it` : 'no owner'].filter(Boolean).join(' · ')]],
        yes: down ? `Lower it to ${to}` : `Make it ${to === 'P1' ? 'a P1' : to}`,
        no: i.priority ? `Keep it at ${i.priority}` : 'Keep it as it is',
        line: { label: 'A line to go with it (optional)', neededFor: [] },
        ...(down ? {} : { foot: 'This changes the priority with your name and the reason in the history. To force it past everything else, open the ticket.' }),
      };
    }
    case 'decision': {
      const need = c.escalation?.need as string | undefined;
      return {
        eyebrow: c.stepped ? 'Decision · you stepped in' : need === 'outside' ? 'Help from outside the team' : need === 'answer' ? 'Help getting an answer' : 'Decision',
        title: need === 'outside' ? `${who} needs help from outside the team` : need === 'answer' ? `${who} needs help getting an answer` : `${who} needs a decision`,
        from: `For “${i.title}” · ${asked}`,
        ...(c.ask?.note ? { quote: c.ask.note } : {}),
        facts: [['Ticket', about]],
        yes: c.stepped ? 'It’s handled' : 'Send my answer',
        no: 'Not my call',
        ...(c.stepped ? {} : { step: 'I’ll step in' }),
        line: { label: `Your answer to ${who}`, neededFor: c.stepped ? [] : ['yes'] },
      };
    }
    case 'takeover': {
      const a = c.alert!;
      const paused = c.paused ?? [];
      return {
        eyebrow: 'Priority takeover',
        title: `${who} paused ${paused.length === 1 ? 'one thing' : `${paused.length} things`} for a ${a.priority}. Does the paused work stay with ${who}?`,
        from: `“${i.title}” took over ${when(a.ts, now)}`,
        facts: [[`The ${a.priority}`, [ref(i), i.title].filter(Boolean).join(' ')], ...paused.slice(0, 4).map((p, k): [string, string] => [k === 0 ? 'Paused' : '', [p.priority, ref(p), p.title].filter(Boolean).join(' · ')]), ...(paused.length > 4 ? [['', `and ${paused.length - 4} more`] as [string, string]] : [])],
        yes: `Yes, it stays with ${who}`,
        no: 'No, it needs to move',
        line: { label: 'What you decided (optional)', neededFor: [] },
        foot: `“No” records that it needs to move and opens ${who}’s tickets, where you can hand the work on.`,
      };
    }
    case 'rolled':
      return {
        eyebrow: 'Rolled over twice',
        title: `“${i.title}” has rolled through ${c.rolls === 2 ? 'two' : c.rolls} sprints. Keep it in this one?`,
        from: owner ? `${owner} has it` : 'Nobody owns it',
        facts: [['Work', [i.priority, i.title].filter(Boolean).join(' · ')], ['Owner', owner || 'No owner']],
        yes: 'Keep going',
        no: 'Back to the backlog',
        line: { label: 'Why it will finish this time (for “Keep going”)', neededFor: ['yes'] },
        foot: 'To split it, mark it blocked or re-size it, open it.',
      };
  }
}

/** The Teams message "Talk first" opens. Ticket number and title only: no requester details. */
export function talkText(state: HubState, c: Call): string {
  const who = first(state.config, c.person) || 'there';
  const t = [ref(c.item), `“${c.item.title}”`].filter(Boolean).join(' ');
  if (c.kind === 'takeover') return `Hi ${who}, can we talk about the work you paused for ${t}? I’d like to sort it out with you before I decide.`;
  if (c.kind === 'rolled') return `Hi ${who}, ${t} has rolled over twice. Can we talk before I decide what happens to it?`;
  return `Hi ${who}, can we talk about ${t} before I answer?`;
}

// ---------------------------------------------------------------- the answer

export interface Answer {
  events: NewEvent[];
  /** What the toast says afterwards. */
  said: string;
  /** "No" on a takeover: the owner's tickets open next. */
  review?: string;
}
/** Why this button can't be pressed yet, if it can't. */
export function answerProblem(state: HubState, c: Call, verdict: Verdict, line: string, now = new Date()): string | undefined {
  const t = callText(state, c, now);
  if (verdict === 'step' && !t.step) return 'Not on this card';
  if (c.ask && c.kind !== 'push' && !c.stepped) {
    const need = answerChoices(state, c.ask, c.item, c.ask.to).find((x) => x.key === (verdict === 'step' ? 'taken' : verdict === 'no' ? 'no' : c.kind === 'decision' ? 'done' : 'yes'))?.line;
    if (need && !line.trim()) return verdict === 'no' ? 'Add one line on why' : 'Write your answer first';
  }
  if (t.line.neededFor.includes(verdict) && !line.trim()) return verdict === 'no' ? 'Add one line on why' : c.kind === 'rolled' ? 'Say why it will finish this time' : 'Write your answer first';
  return undefined;
}

/**
 * The events for one press. An escalation is answered through answerEscalation, so the asker's player shows it; a
 * priority change is committed with it, by the existing item.reprioritize. Takeovers and rolled-over work use the
 * events their own pages use.
 */
export function answerCall(state: HubState, c: Call, verdict: Verdict, line = '', now = new Date()): Answer | undefined {
  if (answerProblem(state, c, verdict, line, now)) return undefined;
  const cfg = state.config;
  const who = first(cfg, c.person) || 'They';
  const note = line.trim();
  const i = c.item;
  if (c.ask) {
    // The desk's Escalate now: answered the way the desk's own list answers it.
    if (c.kind === 'push') {
      if (verdict === 'step') return { events: [answerEscalation(c.ask, { verdict: 'taken' }, note)], said: `${who} sees that you’re stepping in. It stays here until it’s handled.` };
      return verdict === 'yes'
        ? { events: [answerEscalation(c.ask, { verdict: 'done' }, note)], said: `${who} has your answer on the desk.` }
        : { events: [answerEscalation(c.ask, { verdict: 'no' }, note)], said: `Back with ${who} on the desk.` };
    }
    // Asked from inside a ticket: the ticket's own answer, so a card and the ticket can never answer differently.
    const yesKey: AnswerKey = c.kind === 'decision' ? 'done' : 'yes';
    const key: AnswerKey = verdict === 'step' ? 'taken' : verdict === 'yes' ? yesKey : 'no';
    const events = answerEvents(state, c.ask, i, key, note, c.ask.to);
    if (!events.length) return undefined;
    const to = askedPriority(c);
    const said = verdict === 'step' ? `${who} sees that you’re stepping in. It stays here until it’s handled.`
      : c.kind === 'approval' ? (verdict === 'yes' ? `Approved. ${who} can go ahead.` : `Not yet. ${who} sees why.`)
      : c.kind === 'lower' || c.kind === 'priority' ? (verdict === 'yes' ? `${c.kind === 'lower' ? 'Lowered' : 'Raised'} to ${to}. ${who} sees it.` : `Kept${i.priority ? ` at ${i.priority}` : ''}. ${who} sees it.`)
      : verdict === 'yes' ? `${who} has your answer.` : `${who} sees it’s not yours to call.`;
    return { events, said };
  }
  if (c.kind === 'takeover' && c.alert) {
    const stays = verdict === 'yes';
    const said = stays ? `Stays with ${who}` : 'Needs to move';
    return { events: [{ type: 'priority.followup', data: { alert: c.alert.id, note: [said, note].filter(Boolean).join(': ').slice(0, 300) } }], said: stays ? `Recorded: it stays with ${who}.` : `Recorded. Here are ${who}’s tickets.`, ...(stays ? {} : { review: c.alert.owner }) };
  }
  if (c.kind === 'rolled') {
    return verdict === 'yes'
      ? { events: [{ type: 'item.rollover', item: i.id, data: { action: 'keep', note } }], said: 'Recorded: it keeps going this sprint.' }
      : { events: [{ type: 'item.rollover', item: i.id, data: { action: 'backlog', ...(note ? { note } : {}) } }], said: 'Back in the backlog.' };
  }
  return undefined;
}

// ---------------------------------------------------------------- the lines under the card

const ageWords = (cfg: HubConfig, from: string, now: Date) => {
  const std = standardOf(cfg);
  const mins = businessMinutesBetween(std, new Date(from), now);
  const day = workdayMinutes(std);
  if (mins >= day) { const d = Math.floor(mins / day); return `${d} business day${d === 1 ? '' : 's'}`; }
  if (mins >= 60) { const h = Math.round(mins / 60); return `${h} hour${h === 1 ? '' : 's'}`; }
  return mins < 1 ? 'just in' : `${Math.round(mins)} minute${Math.round(mins) === 1 ? '' : 's'}`;
};

export interface DispatcherLine {
  /** Who has the desk right now (the dispatcher, or whoever covers). */
  who?: string;
  toFile: number;
  noOwner: number;
  /** "Dispatcher has 6 to file, oldest 2 hours". */
  text: string;
}
/** Tickets to file and tickets with no owner are the dispatcher's. The manager gets one line, never the tickets. */
export function dispatcherLine(state: HubState, now = new Date()): DispatcherLine {
  const cfg = state.config;
  const who = supportNow(state, now).analyst ?? currentDispatch(cfg, now)?.analyst;
  const intake = intakeItems(state);
  const un = unowned(state);
  const label = who ? `Dispatcher (${first(cfg, who)})` : 'Dispatcher';
  const oldest = (list: WorkItem[]) => list.map((i) => i.created).filter(Boolean).sort()[0];
  const parts: string[] = [];
  if (intake.length) { const o = oldest(intake); parts.push(`${intake.length} to file${o ? `, oldest ${ageWords(cfg, o, now)}` : ''}`); }
  if (un.length) parts.push(`${un.length} with no owner`);
  return { ...(who ? { who } : {}), toFile: intake.length, noOwner: un.length, text: parts.length ? `${label} has ${parts.join(', and ')}` : `${label} has nothing to file` };
}

export interface CommsToday { firstOwed: number; updatesLate: number; firstSent: number; updatesSent: number; text: string }
/** Communication today, in one line: first replies owed, updates late, and how many of each were logged today. */
export function commsToday(state: HubState, now = new Date()): CommsToday {
  const today = todayISO(now);
  let updatesLate = 0, firstSent = 0, updatesSent = 0;
  for (const i of state.items.values()) {
    if (i.stale) continue;
    const st = commStatus(state, i, now);
    if (st && st.kind !== 'first' && st.lateMinutes > 0) updatesLate++;
    for (const c of i.commLog ?? []) {
      if (c.kind === 'internal' || todayISO(new Date(c.ts)) !== today) continue;
      if (c.kind === 'first') firstSent++; else updatesSent++;
    }
  }
  const firstOwed = firstRepliesOwed(state, now).length;
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return { firstOwed, updatesLate, firstSent, updatesSent, text: `${n(firstOwed, 'first reply', 'first replies')} owed · ${n(updatesLate, 'update', 'updates')} late · sent today: ${n(firstSent, 'first reply', 'first replies')}, ${n(updatesSent, 'update', 'updates')}` };
}

/** Service Desk changes waiting on the manager's approval: their own line, because the approval happens there. */
export const changesToApprove = (state: HubState, me: string) => approvalsFor(state, me);

/**
 * Everything else the old Needs you list counted, as quiet counts: nothing that waited there is dropped.
 * Left out because they have their own place above: the cards (escalations and requests from a ticket, takeovers
 * with paused work, rolled-over work), the dispatcher's line (to grade, no owner) and the Service Desk changes.
 */
export function quietCounts(state: HubState, me: string, role: Role | undefined, now = new Date()): Decision[] {
  const cards = new Set(callsFor(state, me, now, {}).filter((c) => c.kind === 'takeover').map((c) => c.alert!.id));
  const out: Decision[] = [];
  for (const d of decisionsFor(state, me, role, now)) {
    if (['desk-esc', 'ticket-ask', 'rolled', 'intake', 'unowned', 'approve'].includes(d.key)) continue;
    if (d.key === 'asks') {
      // Plain requests for help only: an escalation is a card above, whichever switches are on.
      const plain = asksForMe(state, me).filter((a) => a.status === 'open' && !a.escalation && !isDeskAsk(state.config, a)).length;
      if (plain) out.push({ ...d, count: plain });
      continue;
    }
    if (d.key === 'takeover') {
      const rest = takeoverReport(state, now).filter((r) => (r.needsFollowUp || (r.waiting && r.alert.by !== me)) && !cards.has(r.alert.id));
      if (rest.length) out.push({ ...d, label: 'Takeovers not acknowledged yet', hint: 'the owner or support still has to acknowledge', count: rest.length, urgent: false, ids: rest.map((r) => r.alert.item) });
      continue;
    }
    out.push(d);
  }
  return out;
}

// ---------------------------------------------------------------- your team right now

export interface TeamRow extends Standing {
  /** Why this person has too much, from watchList(). Present for the manager only. */
  tooMuch?: string[];
}
/**
 * The desk's rows, one per person. The too-much mark and its reason are added for the manager and for nobody else:
 * with any other role the rows come back exactly as the desk shows them.
 */
export function teamRows(state: HubState, presence: Record<string, PresenceRecord | undefined>, role: Role | undefined, now = new Date(), opts: { player?: boolean } = {}): TeamRow[] {
  const rows = teamNow(state, presence, now, opts);
  if (role !== 'manager') return rows;
  const flags = new Map(watchList(state, now).map((w) => [w.user, w.flags]));
  return rows.map((r) => (flags.has(r.user) ? { ...r, tooMuch: flags.get(r.user)! } : r));
}

/** The manager's own work, one tap away: what they have in progress against their own limit. */
export function ownWork(state: HubState, me: string): { doing: number; limit: number } {
  return { doing: doingFor(state, me).length, limit: personWipLimit(state.config, me) };
}
