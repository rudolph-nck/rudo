// The player: My work as one item at a time. Which item is current, what comes next, what else is in progress,
// and what Done / Stuck should do for each kind of work. Pure, so it's unit-tested. The order is focusPlan()'s own.
import { owedUpdates, planUpdates, type UpdatePlan } from './updates';
import { focusPlan, isEscalated, type MyItem } from './mywork';
import { hasHardDeadline } from './dispatch';
import { checkWip, currentDispatch, findPerson, offOn, supportNow, systemName, todayISO } from './logic';
import { isStatus, statusColumn } from './replay';
import { supportCommsFor } from './takeover';
import { ageOf, dayNo } from './priority';
import { isOpenAsk } from './asks';
import type { Ask, AskRelay, HubState, InterruptKind, TimeBucket, WaitOn, WorkItem } from './types';

// ---------------------------------------------------------------- the seam for the clock (next stage)

/**
 * What the player asks a clock. Today there is none: the sheet's minutes start at 0 and the person sets them.
 * The clock stage supplies a real one through usePlayerClock() (src/components/player/clock.ts).
 */
export interface PlayerClock {
  /** Unconfirmed minutes on this item today (the Done / Stuck sheet starts from this: rounded to 5, nothing under 5). */
  minutesFor(itemId: string): number;
  /** Minutes were confirmed and logged (or skipped at 0): forget them. */
  settle?(itemId: string): void;
  /** The day the clock is on (time is logged on it). Without a clock: today. */
  today?(): string;
}
export const NO_CLOCK: PlayerClock = { minutesFor: () => 0 };

export const STEP_MINUTES = 5;
/** Minutes as the sheet offers them: whole steps of 5, never negative, at most a day. */
export const roundMinutes = (m: number) => Math.max(0, Math.min(24 * 60, Math.round((Number.isFinite(m) ? m : 0) / STEP_MINUTES) * STEP_MINUTES));
/** Hours for time.log from confirmed minutes (two decimals, so 5 minutes is 0.08 and 25 is 0.42). */
export const hoursOf = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
export const fmtMinutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);

/** Minutes already logged on this item today by this person (existing time.log data). */
export function minutesToday(state: HubState, me: string, itemId: string, today = todayISO()): number {
  return Math.round(state.time.filter((t) => t.user === me && t.item === itemId && t.date === today).reduce((s, t) => s + t.hours, 0) * 60);
}

/** The bucket the hub already picks for an item's time (same rule as "Time this week" on My work). */
export function timeBucketFor(i: WorkItem | undefined, onSupport: boolean): TimeBucket {
  if (!i) return onSupport ? 'dispatch' : 'owner_tickets';
  return i.bucket === 'Project' || (!i.bucket && i.source === 'Wrike') ? 'projects' : i.bucket === 'Maintenance' ? 'maintenance' : 'owner_tickets';
}

// ---------------------------------------------------------------- interruptions

export type PauseReason = InterruptKind | 'urgent' | 'break';
export const PAUSE_REASONS: { key: PauseReason; label: string }[] = [
  { key: 'teams', label: 'Teams message' },
  { key: 'walkup', label: 'Walk-up' },
  { key: 'phone', label: 'Phone call' },
  { key: 'email', label: 'Email' },
  { key: 'urgent', label: 'Urgent ticket' },
  { key: 'break', label: 'Break' },
];
export const pauseLabel = (k?: PauseReason) => PAUSE_REASONS.find((r) => r.key === k)?.label;
/** The first four add to the interruption tally; an urgent ticket and a break don't. */
export const tallyKind = (k?: PauseReason): InterruptKind | undefined => (k === 'teams' || k === 'walkup' || k === 'phone' || k === 'email' ? k : undefined);
/** Our rule: anything over 15 minutes becomes a ticket. A break never does. */
export const TICKET_AFTER_MINUTES = 15;
export const offerTicket = (k: PauseReason | undefined, minutes: number) => !!k && k !== 'break' && k !== 'urgent' && minutes > TICKET_AFTER_MINUTES;

// ---------------------------------------------------------------- support shift

const isProject = (i: WorkItem) => i.bucket === 'Project' || (!i.bucket && i.source === 'Wrike');

// ---------------------------------------------------------------- stuck

export const WAIT_LABEL: Record<WaitOn, string> = { requester: 'The requester', vendor: 'A vendor', team: 'Another team', teammate: 'A teammate', manager: 'My manager' };
export const waitPhrase = (on: WaitOn, state?: HubState) =>
  on === 'requester' ? 'the requester' : on === 'vendor' ? 'a vendor' : on === 'team' ? 'another team' : on === 'teammate' ? 'a teammate' : state?.config.people.find((p) => p.role === 'manager')?.name ?? 'the manager';
/** A teammate or the manager goes through the existing Ask for help. */
export const asksForHelp = (on: WaitOn) => on === 'teammate' || on === 'manager';

/** A status saved from the hub that the last sync hasn't brought in yet. */
function pendingStatus(state: HubState, i: WorkItem) {
  const p = i.sdStatusSet;
  if (!p || i.source !== 'SD') return undefined;
  if ((state.snapshot?.generatedAt ?? '') >= p.ts) return undefined;
  return (i.source_status ?? '').trim().toLowerCase() === p.status.toLowerCase() ? undefined : p;
}
/** Closed in Service Desk from the hub; the sync hasn't moved the card yet. It's finished as far as the queue goes. */
export function closedInSd(state: HubState, i: WorkItem): boolean {
  const p = pendingStatus(state, i);
  if (!p) return false;
  const c = state.config;
  return [c.closedStatuses, c.resolvedStatuses, c.projectStatuses].some((l) => isStatus(l ?? [], p.status));
}

/** Still stuck? Not once it has moved on by itself (an answer came in and Service Desk reopened it), and not once the look-again day is here. */
export function isStuck(i: WorkItem, today = todayISO()): boolean {
  const w = i.wait;
  if (!w) return false;
  const parked = i.column === 'Waiting' || i.column === 'On Hold';
  if (parked) return true;
  if (i.columnSince && i.columnSince > w.ts) return false;
  return !w.until || w.until > today;
}
/** The look-again day is today or past: say so where it's listed. */
export const lookAgainDue = (i: WorkItem, today = todayISO()) => !!i.wait?.until && i.wait.until <= today;

const WAIT_WORDS: Partial<Record<WaitOn, RegExp>> = {
  requester: /requester|requestor|customer|client|end.?user|\buser\b|member/i,
  vendor: /vendor|supplier|third.?party|3rd|external|manufacturer/i,
  team: /\bteam\b|department|\bdept\b|internal|another group|other group|\bcore\b|\bit\b/i,
};
export interface WaitStatusPick {
  /** The Service Desk status to set, when exactly one waiting status names this kind of wait. */
  status?: string;
  /** Every configured status that means "waiting" (offered when there's no clear match). */
  options: string[];
  /** No clear match: the person picks. Never silently the first in the list. */
  ask: boolean;
}
/**
 * The Service Desk waiting status that matches who it waits on, by name. `names` is the list the hub offers
 * (sdStatusOptions). A teammate or the manager sets no status: the ticket isn't waiting on anyone outside.
 */
export function matchWaitStatus(state: HubState, names: string[], on: WaitOn): WaitStatusPick {
  const options = names.filter((n) => statusColumn(state.config, n) === 'Waiting');
  if (asksForHelp(on)) return { options, ask: false };
  const re = WAIT_WORDS[on]!;
  const hits = options.filter((n) => re.test(n));
  if (hits.length === 1) return { status: hits[0], options, ask: false };
  return { options, ask: true };
}

/** Look-again choices: tomorrow, in a few days, next week (weekdays only). */
export function lookAgainChoices(now = new Date()): { label: string; date: string }[] {
  const plus = (n: number) => {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    for (let k = 0; k < n; ) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) k++; }
    return d;
  };
  const a = plus(1), b = plus(3), c = plus(5);
  const cal = new Date(now);
  cal.setDate(cal.getDate() + 1);
  const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long' });
  return [
    { label: todayISO(cal) === todayISO(a) ? 'Tomorrow' : day(a), date: todayISO(a) },
    { label: day(b), date: todayISO(b) },
    { label: 'In a week', date: todayISO(c) },
  ];
}
export const fmtDay = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

// ---------------------------------------------------------------- who tells the requester (P1 / P2)

export interface Relay { ask: Ask; item: WorkItem; relay: AskRelay }
/**
 * On a P1 or P2 ticket the person on support writes to the requester, so they hear one voice. Returns who that is
 * right now, or undefined when the owner sends it themselves: not that priority, the owner is on support, or nobody is.
 */
export function relayTo(state: HubState, item: WorkItem, me: string, now = new Date()): string | undefined {
  if (item.source !== 'SD' || !item.priority || !supportCommsFor(state.config).includes(item.priority)) return undefined;
  const support = supportNow(state, now).analyst;
  if (!support || support === me || offOn(state.config, support, todayISO(now))) return undefined;
  return support;
}
/** Requester messages the team has handed me to send (I'm on support), oldest first. */
export function relaysFor(state: HubState, me: string): Relay[] {
  return (state.asks ?? [])
    .filter((a) => a.to === me && isOpenAsk(a) && !!a.relay && state.items.has(a.item))
    .map((a) => ({ ask: a, item: state.items.get(a.item)!, relay: a.relay! }))
    .sort((x, y) => x.ask.ts.localeCompare(y.ask.ts));
}
/** My Done that support is passing on: the ticket is finished for me, even though it's still open in Service Desk. */
export const relayedDone = (state: HubState, me: string, itemId: string) => (state.asks ?? []).some((a) => a.from === me && a.item === itemId && a.relay?.what === 'done' && isOpenAsk(a));

// ---------------------------------------------------------------- templates (short, with the facts filled in)

const sign = (state: HubState, me: string) => `${findPerson(state.config, me)?.name ?? me}, IT Core.`;
const hello = (i: WorkItem) => `Hello${i.requester ? ` ${i.requester}` : ''},`;
const ref = (i: WorkItem) => (i.source === 'SD' && i.source_id ? `ticket #${i.source_id} ("${i.title}")` : `"${i.title}"`);

export function doneMessage(state: HubState, i: WorkItem, me: string): string {
  return `${hello(i)} ${ref(i)} is finished. Please reply if anything still looks off. ${sign(state, me)}`;
}
/** A project: the message is about the part that was finished. The project stays open. */
export function taskDoneMessage(state: HubState, project: WorkItem, task: WorkItem, next: WorkItem | undefined, me: string): string {
  return `${hello(project)} an update on "${project.title}": "${task.title}" is done.${next ? ` Next is "${next.title}".` : ''} ${sign(state, me)}`;
}
export function stuckMessage(state: HubState, i: WorkItem, on: WaitOn, what: string, until: string | undefined, me: string): string {
  const w = what.trim().replace(/[.\s]+$/, '');
  const when = until ? fmtDay(until) : undefined;
  if (on === 'requester') return `${hello(i)} I need something from you before I can go on with ${ref(i)}${w ? `: ${w}` : ''}. ${when ? `I'll look again on ${when}. ` : ''}${sign(state, me)}`;
  const who = on === 'manager' ? 'a decision' : on === 'teammate' ? 'a colleague' : waitPhrase(on);
  return `${hello(i)} ${ref(i)} is held up: we're waiting on ${who}${w ? ` (${w})` : ''}. ${when ? `Your next update will be by ${when}. ` : ''}${sign(state, me)}`;
}
/** What the person on support sends for the owner: written from the facts the owner left, in support's voice. */
export function relayMessage(state: HubState, r: Relay, me: string): string {
  const owner = findPerson(state.config, r.ask.from)?.name ?? r.ask.from;
  const line = (r.ask.note ?? '').replace(/^(Done|Stuck)[^:]*:\s*/i, '').trim().replace(/[.\s]+$/, '');
  if (r.relay.what === 'done') return `${hello(r.item)} ${ref(r.item)} is finished${line ? `: ${line}` : ''}. ${owner} did the work. Please reply if anything still looks off. ${sign(state, me)}`;
  const on = r.relay.on ?? 'vendor';
  const who = on === 'requester' ? 'you' : on === 'manager' ? 'a decision' : on === 'teammate' ? 'a colleague' : waitPhrase(on);
  return `${hello(r.item)} ${ref(r.item)} is held up: ${on === 'requester' ? `${owner} needs something from you` : `we're waiting on ${who}`}${line ? ` (${line})` : ''}. ${r.relay.until ? `Your next update will be by ${fmtDay(r.relay.until)}. ` : ''}${sign(state, me)}`;
}
/** The line support sees on their ask (and an older hub shows as a plain help request). */
export const relayNote = (what: 'done' | 'stuck', line: string) => `${what === 'done' ? 'Done, please tell the requester' : 'Stuck, please tell the requester'}: ${line.trim() || (what === 'done' ? 'finished' : 'held up')}`.slice(0, 300);

// ---------------------------------------------------------------- what Done does

export type DoneKind =
  /** A Service Desk ticket: close it there, wait for Service Desk to confirm, then get next. */
  | { kind: 'sd' }
  /** A project with an open task of mine: Done finishes that task, the project stays open and mine. */
  | { kind: 'task'; task: WorkItem; next?: WorkItem; left: number }
  /** Hub-only work: the existing move to Done, with "requester told" asked in the sheet. */
  | { kind: 'hub' };

/** My open tasks on a project, the one in progress first, then in the order they were made. */
export function myTasks(state: HubState, project: WorkItem, me: string): WorkItem[] {
  const open = [...state.items.values()].filter((k) => k.parent_id === project.id && k.column !== 'Done' && !k.sourceClosed && !k.stale && (k.owner === me || (!k.owner && project.owner === me)));
  return open.sort((a, b) => Number(b.column === 'Doing') - Number(a.column === 'Doing') || a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
}
export function doneKind(state: HubState, item: WorkItem, me: string): DoneKind {
  const tasks = isProject(item) ? myTasks(state, item, me) : [];
  if (tasks.length) return { kind: 'task', task: tasks[0], next: tasks[1], left: tasks.length - 1 };
  const synced = item.source === 'SD' && !!state.snapshot?.items.some((t) => t.source === 'SD' && t.source_id === item.source_id);
  return synced ? { kind: 'sd' } : { kind: 'hub' };
}

// ---------------------------------------------------------------- the queue

export interface PlayerPrefs {
  /** The item this person chose to have on (this PC only; nobody else needs to see it). */
  pin?: string;
  /** Escalated items that have already taken over once: they don't grab the player again after a deliberate switch. */
  tookOver?: string[];
  /** "New tickets to file" was put off at this count: it comes back when more arrive. */
  intakeSeen?: number;
  /** Played already today and still open (a project after one part is done): the others get their turn first. */
  passed?: string[];
  /** Requester messages put off for now (ask ids). */
  relayLater?: string[];
  /** Requester updates sent in a row since the last piece of real work (at most three, then work). */
  updRun?: number;
  /** Requester updates put off for now (ticket ids). */
  updLater?: string[];
  /** The interruption the clock is paused for (its id in the tally, and the item that was on), so its length can be saved on return. */
  intr?: { id: string; item: string };
}

export type PlayerCard = 'takeover' | 'relay' | 'intake' | 'update' | 'handed' | 'item' | 'empty';

export interface PlayerView {
  /** What the middle part shows. Between tasks: a message to send for the team, new tickets to file (on support), then handed-over work, then the item. */
  card: PlayerCard;
  /** The item that is on (or would be next). */
  current?: MyItem;
  /** It's in Doing: Pause / Done / Stuck. Otherwise it's "Here's your next one" with Start. */
  started: boolean;
  /** A P1 or a forced priority took the player over from another item. */
  takeover: boolean;
  /** The rest of Doing: "Also in progress". */
  also: MyItem[];
  /** Everything that could play after this, in the hub's own order. */
  upNext: MyItem[];
  /** Waiting on someone else, on hold, or stuck. */
  waiting: MyItem[];
  /** Projects without a hard deadline, which don't play during my support shift. */
  held: MyItem[];
  /** Handed to me and not acknowledged yet ("Got it"), in queue order. They don't jump the line. */
  handed: MyItem[];
  relays: Relay[];
  onSupport: boolean;
  /** New tickets to file (only counted during my support shift). */
  intake: number;
  limit: number;
  free: number;
  /** Nothing to play: everything is waiting on others, or the queue is clear. */
  empty?: 'waiting' | 'clear';
  /** The top card in Ready that nobody owns, offered when my queue is empty. */
  ready?: WorkItem;
  /** Requester updates this person owes, when they play first (the updatesFirst switch). */
  updates?: UpdatePlan;
}

const PRI: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

/** The top card from Ready: nobody's yet, highest priority, then the manager's rank. */
export function topReady(state: HubState, onSupport = false): WorkItem | undefined {
  return [...state.items.values()]
    .filter((i) => i.column === 'Ready' && !i.owner && !i.ownerFromSource && !i.stale && !!i.bucket && !(onSupport && isProject(i) && !hasHardDeadline(i)))
    .sort((a, b) => (PRI[a.priority ?? 'P4'] ?? 3) - (PRI[b.priority ?? 'P4'] ?? 3) || (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.created.localeCompare(b.created))[0];
}

export function playerView(state: HubState, me: string, now = new Date(), prefs: PlayerPrefs = {}, opts: { updates?: boolean } = {}): PlayerView {
  const plan = focusPlan(state, me, now);
  const today = todayISO(now);
  const onSupport = currentDispatch(state.config, now)?.analyst === me || supportNow(state, now).analyst === me;
  const gone = (x: MyItem) => closedInSd(state, x.item) || relayedDone(state, me, x.item.id);
  const stuck = (x: MyItem) => isStuck(x.item, today);
  const heldBack = (x: MyItem) => onSupport && isProject(x.item) && !hasHardDeadline(x.item) && !x.item.expedite;
  const line = [...plan.now, ...plan.next, ...plan.later].filter((x) => !gone(x));
  const canPlay = line.filter((x) => !stuck(x) && !heldBack(x));
  const held = line.filter((x) => !stuck(x) && heldBack(x));
  const waiting = [...line.filter(stuck), ...plan.parked.filter((x) => !gone(x))];
  const relays = relaysFor(state, me);
  // Requester updates play first: after P1s and forced work, before normal work, at most three in a row. A ticket
  // whose update is in this run waits out of the work queue until it's sent, so it never shows twice. The one that
  // is on, a P1 and a forced priority stay as work (their update goes out from the ticket), and a message the owner
  // already handed over for sending is that ticket's update.
  let updates: UpdatePlan | undefined;
  if (opts.updates) {
    const owed = owedUpdates(state, me, now).filter((u) => !relays.some((r) => r.item.id === u.item.id));
    const keep = canPlay.filter((x) => isEscalated(x) || x.item.id === prefs.pin).map((x) => x.item.id);
    updates = planUpdates(owed, { run: prefs.updRun, later: prefs.updLater, work: canPlay.map((x) => x.item.id), keep });
  }
  const playable = updates ? canPlay.filter((x) => !updates!.hide.has(x.item.id)) : canPlay;
  const doing = playable.filter((x) => x.item.column === 'Doing');
  const intake = onSupport ? [...state.items.values()].filter((i) => i.column === 'Intake' && !i.stale).length : 0;
  const handed = playable.filter((x) => x.item.owner === me && !x.item.acked && x.item.column !== 'Doing');

  // Which item is on. A P1 or a forced priority takes over once; after that the person's own choice stands.
  const pinned = prefs.pin ? playable.find((x) => x.item.id === prefs.pin) : undefined;
  const urgent = playable.find((x) => isEscalated(x) && !(prefs.tookOver ?? []).includes(x.item.id));
  let current: MyItem | undefined;
  let takeover = false;
  if (urgent && !(pinned && isEscalated(pinned))) {
    current = urgent;
    takeover = !!pinned || doing.some((x) => x.item.id !== urgent.item.id);
  } else {
    const fresh = (x: MyItem) => !(prefs.passed ?? []).includes(x.item.id);
    current = pinned ?? doing.find(fresh) ?? playable.find(fresh) ?? doing[0] ?? playable[0];
  }

  // Between tasks (nothing chosen yet), in this order: a message to send for the team (a requester is waiting on it),
  // new tickets to file while on support, then the item. Handed-over work is shown once, but never ahead of a P1.
  const relayNow = relays.filter((r) => !(prefs.relayLater ?? []).includes(r.ask.id));
  let card: PlayerCard = current ? 'item' : 'empty';
  if (!pinned && relayNow.length) card = 'relay';
  else if (!pinned && intake > 0 && intake > (prefs.intakeSeen ?? 0)) card = 'intake';
  else if (urgent && current === urgent) card = takeover ? 'takeover' : 'item';
  else if (!pinned && updates?.now) card = 'update';
  else if (!pinned && handed.length) card = 'handed';

  const also = doing.filter((x) => x !== current);
  const upNext = playable.filter((x) => x !== current && x.item.column !== 'Doing');
  const empty = current ? undefined : waiting.length ? 'waiting' : 'clear';
  return {
    card, current, started: current?.item.column === 'Doing', takeover, also, upNext, waiting, held, handed, relays, onSupport, intake,
    limit: plan.limit, free: plan.free, empty, ready: current ? undefined : topReady(state, onSupport),
    ...(updates ? { updates } : {}),
  };
}

/** What "get next" brings up once the current one is finished or parked: the rest of Doing first, then Up next. */
export const nextAfter = (v: PlayerView): MyItem | undefined => v.also[0] ?? v.upNext[0];
/** Can "get next" start it without asking anything (a limit, a grade, a Service Desk status)? Otherwise it waits behind Start. */
export function canAutoStart(state: HubState, x: MyItem, me: string): boolean {
  const i = x.item;
  if (i.column === 'Doing') return true;
  if (!i.bucket || i.statusDriven || (i.column !== 'To Do' && i.column !== 'Ready')) return false;
  if (i.owner !== me) return false;
  return checkWip(state, i, me, 'Doing').ok;
}

// ---------------------------------------------------------------- words and pictures

export const requesterLine = (i: WorkItem) => (i.requester ? `for ${i.requester}${i.department ? ` in ${i.department}` : ''}` : i.department ? `for ${i.department}` : '');
/** "Day 2 of 3" against its priority target, when it has one. */
export function dayLine(state: HubState, i: WorkItem, now = new Date()): string | undefined {
  if (state.config.features?.priorities === false) return undefined;
  const a = ageOf(state, i, now);
  if (!a || a.backlog) return undefined;
  const d = dayNo(a);
  return d > a.target ? `Day ${d} (the target was ${a.target})` : `Day ${d} of ${a.target}`;
}

/** What kind of work is on sets the panel's colour. The words always say it too. */
export type PanelKind = 'p1' | 'ticket' | 'project' | 'upkeep' | 'update' | 'calm';
export const panelKind = (i: WorkItem): PanelKind => (i.priority === 'P1' || i.expedite ? 'p1' : isProject(i) ? 'project' : i.bucket === 'Maintenance' ? 'upkeep' : 'ticket');
export const kindWords = (i: WorkItem) => (isProject(i) ? 'Project' : i.source === 'SD' && i.source_id ? `Ticket #${i.source_id}` : i.bucket === 'Maintenance' ? 'Maintenance' : 'Hub item');

/** The small built-in pictures. Chosen by system, then by the kind of work. */
export type ArtKey = 'core' | 'scheduler' | 'transfer' | 'documents' | 'digital' | 'atm' | 'payments' | 'lending' | 'code' | 'printer' | 'network' | 'server' | 'mail' | 'people' | 'phone' | 'shield' | 'backup' | 'laptop' | 'folder' | 'project' | 'upkeep' | 'ticket';
const ART_WORDS: [ArtKey, RegExp][] = [
  // The platforms a credit union's core team looks after come first: a product name says more than a general word.
  // Short names are matched as whole words so "ach" is not found in "reach", nor "atm" in "treatment".
  ['code', /power ?ons?\b|python|\bscripts?\b|specfile|powershell/i],
  ['scheduler', /opcon|\bsma\b|batch|job schedul|scheduled job|power automate/i],
  ['transfer', /\bs?ftp\b|file transfer|moveit/i],
  ['atm', /\b[ai]tms?\b|hyosung|\bcards?\b|debit|credit card/i],
  ['payments', /\bach\b|zelle|\bwires?\b|bill ?pay|payments?\b|alacrit/i],
  ['lending', /meridian ?link|temenos|akcelerant|akuvo|open ?close|\bloans?\b|lending|mortgage|collections/i],
  ['digital', /lumin|\bolb\b|online banking|mobile banking|digital banking|glia/i],
  ['documents', /lanvera|synergy|image ?center|imaging|statements?\b|docusign|e-?sign|symform/i],
  ['core', /symitar|episys|\baix\b|\bp(9|10|11)\b|fail ?over|data ?cent(er|re)|core banking|rate changes?/i],
  ['shield', /patriot officer|\bbsa\b|\baml\b|\bofac\b/i],
  ['people', /synapsys/i],
  ['server', /\barcu\b|data warehouse/i],
  ['printer', /print|scan|copier/i],
  ['phone', /phone|voice|teams|call|telephon/i],
  ['folder', /sharepoint|file share|folder|document|drive/i],
  ['mail', /mail|exchange|365|outlook|m365|dmarc/i],
  ['backup', /backup|restore|veeam|\bdr\b|archive|storage|\bsan\b/i],
  ['network', /network|vpn|firewall|wi-?fi|switch|dns|tls|certificate/i],
  ['server', /server|vmware|esx|host|patch|database|sql/i],
  ['shield', /security|mfa|passkey|compliance|intune|defender|audit/i],
  ['people', /directory|entra|account|access|new hire|leaver|onboard|permission/i],
  ['laptop', /laptop|endpoint|desktop|keyboard|display|monitor|workstation/i],
];
export function artFor(state: HubState, i: WorkItem): ArtKey {
  const sys = `${i.system ?? ''} ${systemName(state.config.systems, i.system) ?? ''}`;
  // The title is the more specific of the two, so it gets first say.
  for (const [k, re] of ART_WORDS) if (re.test(i.title)) return k;
  for (const [k, re] of ART_WORDS) if (sys.trim() && re.test(sys)) return k;
  return isProject(i) ? 'project' : i.bucket === 'Maintenance' ? 'upkeep' : 'ticket';
}
