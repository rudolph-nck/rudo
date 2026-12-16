// The pick-up bin: project work analysts choose for their own sprint, in one honest order (expedited, priority,
// team score, then the board rank). Rules that keep the top of the list moving without paperwork:
//  - you can take any of the first PICK_WINDOW items that fit your hours; reaching further down needs a one-tap reason
//    (recorded, and an item skipped by three people is flagged for Nick);
//  - your hours are your own: project hours this sprint, minus what support and walk-ups usually take, minus what
//    you've already got planned;
//  - unsized work is sized by whoever picks it; 40-hour items are split into tasks first (nobody has 40 project hours in a sprint);
//  - work someone else owns isn't in your bin.
import { needsRollDecision, offOn, planHours, sprintAt, sprintByNumber, sprintDays, sprintEntries, sprintStats, supportOn } from './sprints';
import { criteriaOf, computeTeamScore } from './teamscore';
import { unplannedReserve } from './capacity';
import type { HubState, WorkItem } from './types';

export const PICK_WINDOW = 5;
export const SKIP_REASONS = ['Not my system', 'Too big for my hours', 'Blocked', 'Waiting on a vendor', 'Needs more detail'] as const;
const PRI: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

/** Open project work that can be planned (board projects, Wrike work, and the Service Desk project backlog). */
export function binItems(state: HubState, n: number): WorkItem[] {
  const crit = criteriaOf(state.config);
  const score = new Map<string, number>();
  // Work that has been split is a container: its open tasks are planned, not the parent.
  const openKids = new Set<string>();
  for (const i of state.items.values()) if (i.parent_id && !i.stale && i.column !== 'Done' && !i.sourceClosed) openKids.add(i.parent_id);
  const out = [...state.items.values()].filter((i) => {
    if (i.stale || i.movedTo || i.duplicateOf || openKids.has(i.id)) return false;
    const parent = i.parent_id ? state.items.get(i.parent_id) : undefined;
    if (i.parent_id && !parent) return false;
    const project = i.bucket === 'Project' || i.source === 'Wrike' || i.backlog || (!!parent && (parent.bucket === 'Project' || parent.source === 'Wrike' || !!parent.backlog));
    const open = i.backlog ? !i.movedTo : i.column !== 'Done' && !i.sourceClosed;
    if (!project || !open || i.column === 'Intake') return false;
    return !i.sprint || i.sprint.n < n;
  });
  for (const i of out) score.set(i.id, computeTeamScore(i, crit).score ?? -1);
  return out.sort((a, b) =>
    Number(!!b.expedite) - Number(!!a.expedite)
    || Number(!!b.sprint) - Number(!!a.sprint) // carried over: re-picked first
    || (PRI[a.priority ?? ''] ?? 4) - (PRI[b.priority ?? ''] ?? 4)
    || score.get(b.id)! - score.get(a.id)!
    || (a.backlog ? a.backlogRank ?? 999 : a.rankKey ?? a.rank ?? 999) - (b.backlog ? b.backlogRank ?? 999 : b.rankKey ?? b.rank ?? 999)
    || a.created.localeCompare(b.created));
}

export interface MyRoom { available: number; planned: number; held: number; room: number; days: number }

/** Project hours someone has left to fill in sprint n, after what support and walk-ups usually take. */
export function myRoom(state: HubState, u: string, n: number, now = new Date()): MyRoom {
  const st = sprintStats(state, n, now);
  const p = st.people.find((x) => x.user === u);
  const s = sprintByNumber(state.config, n);
  const days = sprintDays(state.config, s).filter((d) => !offOn(state.config, u, d) && supportOn(state.config, d) !== u).length;
  const perDay = unplannedReserve(state, u, now).perDay;
  const available = p?.available ?? 0;
  const held = Math.round(Math.min(available, perDay * days) * 10) / 10;
  const planned = p?.planned ?? 0;
  return { available, planned, held, room: Math.round((available - held - planned) * 10) / 10, days };
}

export type BinStatus = 'pick' | 'reach' | 'carried' | 'decide' | 'owned' | 'split' | 'no-room';
export interface BinRow { item: WorkItem; status: BinStatus; hours: number; position: number; skippedBy: { user: string; reason: string }[] }

/** The bin as one person sees it: which items they can take now, which need a reason, which they can't. */
export function myBin(state: HubState, u: string, n: number, now = new Date()): { rows: BinRow[]; room: MyRoom } {
  const room = myRoom(state, u, n, now);
  let windowLeft = PICK_WINDOW;
  const rows = binItems(state, n).map((item, k): BinRow => {
    const hours = planHours(item);
    const skippedBy = item.skips ?? [];
    const base = { item, hours, position: k + 1, skippedBy };
    if (item.owner && item.owner !== u) return { ...base, status: 'owned' };
    // Unsized work: the picker sizes it as they take it (smallest size has to fit).
    if ((item.effort ?? 0) >= 5) return { ...base, status: 'split' };
    if ((item.effort ? hours : 0.5) > room.room + 0.01) return { ...base, status: 'no-room' };
    if (item.owner === u && item.sprint) return { ...base, status: needsRollDecision(state.config, item, now) ? 'decide' : 'carried' };
    if (windowLeft > 0) { windowLeft--; return { ...base, status: 'pick' }; }
    return { ...base, status: 'reach' };
  });
  return { rows, room };
}

/** Sprints people can pick into: the current one and the next. */
export const pickableSprints = (state: HubState, at = new Date()) => { const c = sprintAt(state.config, at).n; return [c, c + 1]; };
export const everInSprint = (i: WorkItem) => sprintEntries(i).length > 0;
