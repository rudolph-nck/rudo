// Allocation: who is carrying what, across Service Desk and Wrike, against what each person should handle.
// One row per person: their capacity split, their Service Desk load, their Wrike load, their sprint, and the flags
// that say work isn't moving (over capacity, past target, rolled over, gone quiet, Now over its limit).
import { capacityFor, doingFor, personWipLimit } from './logic';
import { myRoom } from './pickup';
import { standup } from './priority';
import { needsRollDecision, planHours, sprintAt, sprintStats, workDone } from './sprints';
import type { HubState, TimeBucket, WorkItem } from './types';

const DAY = 86400e3;
export type Plat = 'SD' | 'Wrike' | 'Hub';
/** Where an item lives: its own source, or its parent's (a split task of a Wrike item lives in Wrike). */
export const platOf = (state: HubState, i: WorkItem): Plat => {
  const root = i.parent_id ? state.items.get(i.parent_id) ?? i : i;
  return root.source === 'Wrike' ? 'Wrike' : root.source === 'SD' ? 'SD' : i.source === 'SD' ? 'SD' : 'Hub';
};
/** Open and the team's to do (project backlog included; moved-to-Wrike, duplicates and stale rows not). */
export const openWork = (i: WorkItem) => !i.stale && !i.duplicateOf && !i.movedTo && !i.backlogDropped && (i.backlog || (i.column !== 'Done' && !i.sourceClosed));
/** No activity for this many days counts as gone quiet (waiting work excluded: it has its own clock). */
export const QUIET_DAYS = 14;

export interface Load { count: number; hours: number; past: number; waiting: number; quiet: number; oldest: number; inSprint: number; overdue: number }
export type Flag = 'over' | 'wip' | 'decide' | 'past' | 'quiet' | 'idle' | 'uncommitted';
export const FLAG_LABEL: Record<Flag, string> = {
  over: 'Sprint over capacity',
  wip: 'Now over the limit',
  decide: 'Rolled over: needs a decision',
  past: 'Tickets past target',
  quiet: `Work gone quiet (${QUIET_DAYS}+ days)`,
  idle: 'Free hours, nothing picked',
  uncommitted: 'Sprint plan not confirmed',
};

export interface PersonAlloc {
  user: string;
  name: string;
  /** Weekly hours they should spend per kind of work (support week, level, or team model). */
  should: Record<TimeBucket, number>;
  shouldLabel: string;
  sd: Load;
  wrike: Load;
  hub: Load;
  sprint: { planned: number; available: number; room: number; committed?: string; sayDo?: number };
  doing: number;
  wipLimit: number;
  flags: Flag[];
  items: { item: WorkItem; plat: Plat; age: number; idle: number; past: boolean; decide: boolean; inSprint: boolean; tasks?: { open: number; done: number } }[];
}

export interface Allocation {
  sprint: number;
  people: PersonAlloc[];
  unowned: { sd: WorkItem[]; wrike: WorkItem[]; hub: WorkItem[] };
  totals: { sd: Load; wrike: Load; hub: Load };
}

const emptyLoad = (): Load => ({ count: 0, hours: 0, past: 0, waiting: 0, quiet: 0, oldest: 0, inSprint: 0, overdue: 0 });

export function allocation(state: HubState, now = new Date()): Allocation {
  const cfg = state.config;
  const n = sprintAt(cfg, now).n;
  const today = now.toISOString().slice(0, 10);
  let pastIds = new Set<string>();
  try { pastIds = new Set(standup(state, now).past.map((r) => r.item.id)); } catch { /* no standards configured */ }
  const open = [...state.items.values()].filter(openWork);
  // A split parent is a container: listed (it's the owner's project), but its hours are its tasks' hours.
  const parents = new Set(open.filter((i) => i.parent_id).map((i) => i.parent_id!));
  const work = open;
  const kidsOf = new Map<string, { open: number; done: number }>();
  for (const i of state.items.values()) {
    if (!i.parent_id || i.stale) continue;
    const k = kidsOf.get(i.parent_id) ?? { open: 0, done: 0 };
    if (i.column === 'Done' || i.sourceClosed) k.done++; else k.open++;
    kidsOf.set(i.parent_id, k);
  }
  const last = sprintStats(state, n - 1, now);
  const workers = cfg.people.filter((p) => p.role === 'analyst' || p.works);
  const totals = { sd: emptyLoad(), wrike: emptyLoad(), hub: emptyLoad() };
  const add = (l: Load, r: PersonAlloc['items'][number]) => {
    l.count++;
    if (!parents.has(r.item.id)) l.hours += planHours(r.item);
    if (r.past) l.past++;
    if (r.item.column === 'Waiting') l.waiting++;
    else if (r.idle >= QUIET_DAYS && !r.item.backlog) l.quiet++;
    l.oldest = Math.max(l.oldest, r.age);
    if (r.inSprint) l.inSprint++;
    if (r.item.due_by && r.item.due_by.slice(0, 10) < today) l.overdue++;
  };
  const row = (i: WorkItem): PersonAlloc['items'][number] => ({
    item: i,
    plat: platOf(state, i),
    age: Math.floor((now.getTime() - new Date(i.created).getTime()) / DAY),
    idle: Math.floor((now.getTime() - new Date(i.touched).getTime()) / DAY),
    past: pastIds.has(i.id),
    decide: needsRollDecision(cfg, i, now),
    inSprint: i.sprint?.n === n,
    ...(kidsOf.has(i.id) ? { tasks: kidsOf.get(i.id)! } : {}),
  });
  const people = workers.map((p): PersonAlloc => {
    const cap = capacityFor(cfg, p.username, today);
    const items = work.filter((i) => i.owner === p.username).map(row).sort((a, b) => Number(b.decide) - Number(a.decide) || Number(b.past) - Number(a.past) || b.age - a.age);
    const sd = emptyLoad(), wrike = emptyLoad(), hub = emptyLoad();
    for (const r of items) { const l = r.plat === 'SD' ? sd : r.plat === 'Wrike' ? wrike : hub; add(l, r); add(r.plat === 'SD' ? totals.sd : r.plat === 'Wrike' ? totals.wrike : totals.hub, r); }
    const room = myRoom(state, p.username, n, now);
    const lp = last.people.find((x) => x.user === p.username);
    const committedLast = last.committed.filter((i) => i.owner === p.username);
    const cHours = committedLast.reduce((t, i) => t + planHours(i), 0);
    const cDone = committedLast.filter((i) => workDone(i) && i.done && new Date(i.done) <= last.sprint.end).reduce((t, i) => t + planHours(i), 0);
    const doing = doingFor(state, p.username).length;
    const wipLimit = personWipLimit(cfg, p.username);
    const committed = state.sprintCommits?.[String(n)]?.[p.username];
    const flags: Flag[] = [];
    if (room.planned > room.available + 0.05) flags.push('over');
    if (doing > wipLimit) flags.push('wip');
    if (items.some((r) => r.decide)) flags.push('decide');
    if (sd.past + wrike.past + hub.past) flags.push('past');
    if (sd.quiet + wrike.quiet + hub.quiet) flags.push('quiet');
    if (room.room >= 6 && !items.some((r) => r.inSprint)) flags.push('idle');
    if (p.role === 'analyst' && items.some((r) => r.inSprint) && !committed) flags.push('uncommitted');
    return {
      user: p.username, name: p.name, should: cap.hours, shouldLabel: cap.label, sd, wrike, hub,
      sprint: { planned: room.planned, available: room.available, room: room.room, committed, sayDo: cHours && lp ? Math.round((cDone / cHours) * 100) : undefined },
      doing, wipLimit, flags, items,
    };
  });
  const noOwner = work.filter((i) => !i.owner && i.column !== 'Intake');
  for (const t of Object.values(totals)) t.hours = Math.round(t.hours * 10) / 10;
  for (const p of people) for (const l of [p.sd, p.wrike, p.hub]) l.hours = Math.round(l.hours * 10) / 10;
  return {
    sprint: n,
    people,
    unowned: { sd: noOwner.filter((i) => platOf(state, i) === 'SD'), wrike: noOwner.filter((i) => platOf(state, i) === 'Wrike'), hub: noOwner.filter((i) => platOf(state, i) === 'Hub') },
    totals,
  };
}
