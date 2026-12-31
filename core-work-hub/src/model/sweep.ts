// Catch-up: sweep the old open work in small batches (still needed? close it? make it a project?), and give the
// undocumented routine work (certificates, releases, patching ...) a home so it is planned and counted.
import { duplicateScan, type DupPair } from './dupes';
import { leadership, stillOpen } from './leadership';
import { TICKET_EFFORT_HOURS } from './logic';
import type { Routine } from './routines';
import type { HubState, WorkItem } from './types';

const DAY = 86400e3;
export const SWEEP_BATCH = 20;
/** Work younger than this isn't backlog yet. */
export const SWEEP_MIN_AGE = 30;
/** A "still needed" answer holds this long before the item comes back to the sweep. */
export const SWEEP_HOLD_DAYS = 60;
/** "Probably dead": open at least this long ... */
export const DEAD_AGE_DAYS = 90;
/** ... and nothing has happened to it for at least this long. */
export const DEAD_IDLE_DAYS = 90;
/** "Asked, no answer": the requester was asked at least this many days ago and it is still open. */
export const ASKED_WAIT_DAYS = 7;
/** "Really a project": a ticket sized over this many hands-on hours (more than a day of work). */
export const PROJECT_OVER_HOURS = 8;
/** "Quick wins": sized at this many hands-on hours or less. */
export const QUICK_MAX_HOURS = 1;
/** The pile is compared with this many days ago. */
export const PILE_LOOKBACK_DAYS = 28;

export interface SweepRow { item: WorkItem; age: number; idle: number; asked?: string }

/** Open work over a month old that hasn't been swept recently, oldest first. `owner` '' = unowned, undefined = all. */
export function sweepQueue(state: HubState, owner?: string, now = new Date()): SweepRow[] {
  const t = now.getTime();
  return [...state.items.values()]
    .filter((i) => stillOpen(i) && !i.expedite)
    .filter((i) => owner === undefined || (owner === '' ? !i.owner : i.owner === owner))
    .map((i) => ({ item: i, age: Math.floor((t - new Date(i.created).getTime()) / DAY), idle: Math.floor((t - new Date(i.touched).getTime()) / DAY), asked: i.swept?.verdict === 'asked' ? i.swept.ts : undefined }))
    .filter((r) => r.age >= SWEEP_MIN_AGE && !(r.item.swept && t - new Date(r.item.swept.ts).getTime() < SWEEP_HOLD_DAYS * DAY && r.item.swept.verdict === 'keep'))
    .sort((a, b) => b.age - a.age);
}

export type SweepPass = 'all' | 'dupes' | 'dead' | 'asked' | 'project' | 'quick';
export const SWEEP_PASSES: { key: SweepPass; label: string; hint: string }[] = [
  { key: 'all', label: 'Everything old', hint: `Open over ${SWEEP_MIN_AGE} days, oldest first. Decide each one.` },
  { key: 'dupes', label: 'Duplicates', hint: 'The same job tracked twice. Keep one and the other stops counting.' },
  { key: 'dead', label: 'Probably dead', hint: `Open ${DEAD_AGE_DAYS}+ days and nothing has happened for ${DEAD_IDLE_DAYS}+ days. Close it, or ask.` },
  { key: 'asked', label: 'Asked, no answer', hint: `Asked ${ASKED_WAIT_DAYS}+ days ago and still open. Ready to close.` },
  { key: 'project', label: 'Really a project', hint: 'Tickets sized at more than a day of work. Open one to move it to projects.' },
  { key: 'quick', label: 'Quick wins', hint: 'Sized at an hour or less. Open one and finish it.' },
];

const days = (from: string | undefined, t: number) => (from ? Math.floor((t - new Date(from).getTime()) / DAY) : 0);
const ownedBy = (i: WorkItem, owner?: string) => owner === undefined || (owner === '' ? !i.owner : i.owner === owner);
const toRow = (i: WorkItem, t: number): SweepRow => ({ item: i, age: days(i.created, t), idle: days(i.touched, t), asked: i.swept?.verdict === 'asked' ? i.swept.ts : undefined });
const heldAsKept = (i: WorkItem, t: number) => i.swept?.verdict === 'keep' && t - new Date(i.swept.ts).getTime() < SWEEP_HOLD_DAYS * DAY;
/** The size someone actually gave it, in hands-on hours. Ungraded work has no size (no guessing from priority or title). */
export const sizedHours = (i: WorkItem): number | undefined => (i.effort && i.effort >= 1 && i.effort <= 5 ? TICKET_EFFORT_HOURS[Math.round(i.effort) - 1] : undefined);
const openRows = (state: HubState, owner: string | undefined, t: number) =>
  [...state.items.values()].filter((i) => stillOpen(i) && !i.expedite && ownedBy(i, owner)).map((i) => toRow(i, t)).sort((a, b) => b.age - a.age);

/** Pass 2: open 90+ days, nothing has happened for 90+ days, nobody said "still needed" lately, requester not asked yet. */
export function deadQueue(state: HubState, owner?: string, now = new Date()): SweepRow[] {
  const t = now.getTime();
  return openRows(state, owner, t).filter((r) => r.age >= DEAD_AGE_DAYS && r.idle >= DEAD_IDLE_DAYS && !r.asked && !heldAsKept(r.item, t));
}

/** Pass 3: the requester was asked a week or more ago and the item is still open. Longest wait first. */
export function askedQueue(state: HubState, owner?: string, now = new Date()): SweepRow[] {
  const t = now.getTime();
  return openRows(state, owner, t).filter((r) => r.asked && t - new Date(r.asked).getTime() >= ASKED_WAIT_DAYS * DAY).sort((a, b) => a.asked!.localeCompare(b.asked!));
}

/**
 * Pass 4: Service Desk or hub tickets, still open as tickets, that are sized over a day of work (effort "2-3 days"
 * or "1 wk+"), plus Service Desk tickets graded Project that never left Service Desk. Wrike items, hub projects and
 * the project backlog are projects already.
 */
export function projectQueue(state: HubState, owner?: string, now = new Date()): SweepRow[] {
  const t = now.getTime();
  return openRows(state, owner, t).filter((r) => r.item.source !== 'Wrike' && !r.item.backlog
    && (r.item.bucket === 'Project' ? r.item.source === 'SD' : (sizedHours(r.item) ?? 0) > PROJECT_OVER_HOURS));
}

/** Pass 5: open work somebody sized at an hour or less. Not the project backlog, not projects. */
export function quickQueue(state: HubState, owner?: string, now = new Date()): SweepRow[] {
  const t = now.getTime();
  return openRows(state, owner, t).filter((r) => !r.item.backlog && r.item.bucket !== 'Project' && (sizedHours(r.item) ?? Infinity) <= QUICK_MAX_HOURS);
}

/** Pass 1: pairs the duplicate finder sees among open work (either side matches the owner filter). */
export function dupQueue(state: HubState, owner?: string): DupPair[] {
  return duplicateScan(state).filter((p) => ownedBy(p.a, owner) || ownedBy(p.b, owner));
}

export interface SweepPasses { all: SweepRow[]; dupes: DupPair[]; dead: SweepRow[]; asked: SweepRow[]; project: SweepRow[]; quick: SweepRow[] }
export function sweepPasses(state: HubState, owner?: string, now = new Date()): SweepPasses {
  return { all: sweepQueue(state, owner, now), dupes: dupQueue(state, owner), dead: deadQueue(state, owner, now), asked: askedQueue(state, owner, now), project: projectQueue(state, owner, now), quick: quickQueue(state, owner, now) };
}

/**
 * The pile now and four weeks ago. "Then" counts work that existed then and is either still open, or has a closed
 * date after that day. Work that left the pile with no date on it (merged as a duplicate, or moved to a project
 * with no closed date) can't be placed in time and is left out of both numbers.
 */
export function pileTrend(state: HubState, now = new Date(), lookbackDays = PILE_LOOKBACK_DAYS): { open: number; before: number } {
  const then = now.getTime() - lookbackDays * DAY;
  let open = 0, before = 0;
  for (const i of state.items.values()) {
    const isOpen = stillOpen(i);
    if (isOpen) open++;
    if (i.stale || i.duplicateOf || i.outsideTeam || i.parent_id) continue;
    if (new Date(i.created).getTime() > then) continue;
    const left = i.backlogDropped?.ts ?? i.done;
    if (isOpen || (left && new Date(left).getTime() > then)) before++;
  }
  return { open, before };
}

/** What the sweep has done this week and in total (last 90 days). */
export function sweepProgress(state: HubState, now = new Date()) {
  const t = now.getTime();
  const wk = new Date(now); wk.setHours(0, 0, 0, 0); wk.setDate(wk.getDate() - ((wk.getDay() + 6) % 7));
  const all = [...state.items.values()];
  const sweptSince = (from: number) => all.filter((i) => i.swept && new Date(i.swept.ts).getTime() >= from);
  const L = leadership(state, now);
  const closedThisWeek = all.filter((i) => !i.parent_id && !i.movedTo && !i.backlog && !i.duplicateOf && (i.column === 'Done' || i.sourceClosed) && i.done && new Date(i.done) >= wk && new Date(i.done).getTime() <= t).length;
  return {
    sweptThisWeek: sweptSince(wk.getTime()).length,
    kept: sweptSince(t - 90 * DAY).filter((i) => i.swept!.verdict === 'keep').length,
    asked: sweptSince(t - 90 * DAY).filter((i) => i.swept!.verdict === 'asked').length,
    closedThisWeek,
    goal: L.closesNeeded.perWeek,
    open: L.open.total,
    weeksToClear: L.weeksToClear,
    pace: L.pace,
    bands: L.aging.bands,
  };
}

// ---------------------------------------------------------------- undocumented routine work

export interface Starter { key: string; title: string; why: string; words: string[]; routine: Omit<Routine, 'id' | 'first'> }

/** The routine work most IT core teams do but rarely ticket. Each one becomes a routine with one click. */
export const ROUTINE_STARTERS: Starter[] = [
  { key: 'certs', title: 'Certificate renewals (SSL/TLS, vendor, signing)', why: 'An expired certificate is an outage. Track each one with its expiry date.', words: ['cert', 'ssl', 'tls'], routine: { title: 'Certificate renewal: ', kind: 'expiry', every: 'year', leadDays: 45, bucket: 'Maintenance', hours: 2, ownerMode: 'fixed' } },
  { key: 'release', title: 'Core / vendor releases and upgrades', why: 'Release prep, testing and install are real hours that never show up as tickets.', words: ['release', 'upgrade', 'patch release', 'version'], routine: { title: 'Core release: prep, test and install', kind: 'task', every: 'quarter', leadDays: 21, bucket: 'Maintenance', hours: 12, ownerMode: 'fixed', steps: 'Read the release notes\nTest in the test environment\nSchedule the change (CAB)\nInstall\nVerify and tell the users' } },
  { key: 'patch', title: 'Monthly patching', why: 'Patch Tuesday work, every month, whether or not anyone opens a ticket.', words: ['patch', 'windows update', 'wsus'], routine: { title: 'Monthly patching', kind: 'task', every: 'monthday', leadDays: 3, bucket: 'Maintenance', hours: 4, ownerMode: 'rotate' } },
  { key: 'licenses', title: 'License and contract renewals', why: 'Renewals sneak up; a lapsed license stops work.', words: ['license', 'licence', 'renewal', 'contract'], routine: { title: 'License renewal: ', kind: 'expiry', every: 'year', leadDays: 60, bucket: 'Maintenance', hours: 1, ownerMode: 'fixed' } },
  { key: 'access', title: 'User access reviews', why: 'Examiners ask for them; doing them on a schedule beats a scramble.', words: ['access review', 'entitlement', 'user review'], routine: { title: 'Quarterly user access review', kind: 'task', every: 'quarter', leadDays: 14, bucket: 'Maintenance', hours: 6, ownerMode: 'fixed' } },
  { key: 'dr', title: 'Backup restore and DR tests', why: 'A backup nobody has restored is a hope, not a backup.', words: ['restore', 'disaster', 'dr test', 'backup'], routine: { title: 'Backup restore test', kind: 'task', every: 'quarter', leadDays: 7, bucket: 'Maintenance', hours: 3, ownerMode: 'rotate' } },
  { key: 'accounts', title: 'Service account and password rotation', why: 'Rotation is easy to forget and painful when it breaks a job at 2 AM.', words: ['service account', 'password rotation', 'rotate password', 'credential'], routine: { title: 'Service account password rotation', kind: 'task', every: 'quarter', leadDays: 7, bucket: 'Maintenance', hours: 2, ownerMode: 'fixed' } },
  { key: 'jobs', title: 'Nightly / month-end job checks', why: 'Month-end and year-end processing need eyes on them every time.', words: ['month-end', 'month end', 'year-end', 'eod', 'nightly', 'batch'], routine: { title: 'Month-end processing check', kind: 'task', every: 'month', leadDays: 2, bucket: 'Maintenance', hours: 2, ownerMode: 'support' } },
];

/** Which starters already have a routine (by words in its title, notes or steps). */
export function routineCoverage(state: HubState): { starter: Starter; covered: Routine[] }[] {
  const rs = state.config.routines ?? [];
  return ROUTINE_STARTERS.map((starter) => ({
    starter,
    covered: rs.filter((r) => { const t = `${r.title} ${r.notes ?? ''} ${r.steps ?? ''}`.toLowerCase(); return starter.words.some((w) => t.includes(w)); }),
  }));
}

/** Logged time with no item, per person, last 4 weeks: the size of the undocumented work. */
export function untrackedHours(state: HubState, now = new Date()) {
  const since = new Date(now.getTime() - 28 * DAY).toISOString().slice(0, 10);
  const by = new Map<string, number>();
  for (const e of state.time) if (!e.item && e.date >= since) by.set(e.user, (by.get(e.user) ?? 0) + e.hours);
  return [...by.entries()].map(([user, hours]) => ({ user, hours: Math.round(hours * 10) / 10 })).sort((a, b) => b.hours - a.hours);
}

/** The text an analyst sends the requester. */
export const STILL_NEEDED_TEXT = (i: WorkItem) =>
  `Hi${i.requester ? ` ${i.requester.split(/[ ,]/)[0]}` : ''}, we're reviewing older requests. Is "${i.title}" still needed? If we don't hear back in a week we'll close it; you can always reply to reopen it.`;
