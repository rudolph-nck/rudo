// Capacity forecast: for the next few sprints, how many project hours each person has, what's already spoken for
// (work planned into that sprint, project work they own that isn't in a sprint yet, routine work beyond their
// maintenance time) and what's free. Plus a "what if" for fitting a new project in.
import { addDays, todayISO } from './logic';
import type { HubState, WorkItem } from './types';
import { hoursOn, offOn, planHours, sprintAt, sprintByNumber, sprintDays, supportOn, type Sprint } from './sprints';
import { routineOwner, occurrences } from './routines';

export interface CapCell {
  user: string;
  sprint: number;
  /** Project hours they have in the sprint (level, minus support days and time off). */
  available: number;
  /** Work planned into this sprint, not done yet. */
  planned: number;
  /** Project work they own that isn't in a sprint, filled into the first sprints with room. */
  queued: number;
  /** Routine work due in the sprint (hours). Only what goes beyond their maintenance time takes project hours. */
  routine: number;
  routineOver: number;
  free: number;
  /** Booked beyond what they have. */
  over: number;
  supportDays: number;
  offDays: number;
}
export interface CapForecast {
  sprints: Sprint[];
  users: string[];
  /** cells[userIndex][sprintIndex] */
  cells: CapCell[][];
  /** Owned project work that doesn't fit in the forecast window, per person (hours). */
  spill: Record<string, number>;
  /** Open project items with no owner and no sprint (not counted against anyone). */
  unowned: WorkItem[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const open = (i: WorkItem) => !i.stale && i.column !== 'Done' && !i.sourceClosed;

export function capacityForecast(state: HubState, now = new Date(), count = 6): CapForecast {
  const cfg = state.config;
  const today = todayISO(now);
  const first = sprintAt(cfg, now).n;
  const sprints = Array.from({ length: count }, (_, k) => sprintByNumber(cfg, first + k));
  const users = cfg.people.filter((p) => p.role === 'analyst' || p.works).map((p) => p.username);
  const projects = [...state.items.values()].filter((i) => open(i) && i.bucket === 'Project' && !i.parent_id);

  // Routine hours by person and sprint (owner of each occurrence, as it will be assigned).
  const lastDay = sprints[sprints.length - 1].to;
  const routineHours = new Map<string, number>();
  for (const r of cfg.routines ?? []) {
    if (!r.hours) continue;
    for (const due of occurrences(r, today, lastDay)) {
      if (r.skips?.[due]) continue;
      const u = routineOwner(cfg, r, due);
      const s = sprints.find((x) => addDays(x.from, -1) <= due && due < x.to) ?? sprints.find((x) => due <= x.to);
      if (u && s) routineHours.set(`${u}|${s.n}`, (routineHours.get(`${u}|${s.n}`) ?? 0) + r.hours);
    }
  }

  const spill: Record<string, number> = {};
  const cells = users.map((u) => {
    // Owned, not planned into a current/future sprint: queue it by rank so it fills the earliest room.
    const queue = projects
      .filter((i) => i.owner === u && !(i.sprint && i.sprint.n >= first))
      .sort((a, b) => (a.rankKey ?? 1e9) - (b.rankKey ?? 1e9))
      .reduce((t, i) => t + planHours(i), 0);
    let left = queue;
    const row = sprints.map((s) => {
      let available = 0, maint = 0, supportDays = 0, offDays = 0;
      for (const d of sprintDays(cfg, s)) {
        if (d < today) continue;
        if (offOn(cfg, u, d)) { offDays++; continue; }
        const c = hoursOn(cfg, u, d, 'projects');
        if (c.support) supportDays++;
        available += c.hours;
        maint += hoursOn(cfg, u, d, 'maintenance').hours;
      }
      const planned = projects.filter((i) => i.owner === u && i.sprint?.n === s.n).reduce((t, i) => t + planHours(i), 0);
      const routine = routineHours.get(`${u}|${s.n}`) ?? 0;
      const routineOver = Math.max(0, routine - maint);
      const room = Math.max(0, available - planned - routineOver);
      const queued = Math.min(left, room);
      left -= queued;
      const used = planned + routineOver + queued;
      return {
        user: u, sprint: s.n, available: r1(available), planned: r1(planned), queued: r1(queued), routine: r1(routine), routineOver: r1(routineOver),
        free: r1(Math.max(0, available - used)), over: r1(Math.max(0, used - available)), supportDays, offDays,
      } satisfies CapCell;
    });
    if (left > 0) spill[u] = r1(left);
    return row;
  });
  const unowned = projects.filter((i) => !i.owner && !(i.sprint && i.sprint.n >= first));
  return { sprints, users, cells, spill, unowned };
}

export interface FitPlan {
  /** Hours taken per sprint per person. */
  take: { sprint: number; user: string; hours: number }[];
  /** The sprint it finishes in, if it fits in the window. */
  finish?: Sprint;
  /** Hours left over when the window runs out. */
  short: number;
  start: Sprint;
}

/** Fit `hours` of new project work into free time, starting at sprint `startN`, using up to `share` of each
 *  person's free hours. Earliest sprints first; inside a sprint, whoever has the most room first. */
export function fitProject(f: CapForecast, hours: number, startN: number, people: string[], share = 1): FitPlan {
  let left = Math.max(0, hours);
  const take: FitPlan['take'] = [];
  let finish: Sprint | undefined;
  const start = f.sprints.find((s) => s.n === startN) ?? f.sprints[0];
  for (let k = 0; k < f.sprints.length && left > 0.05; k++) {
    const s = f.sprints[k];
    if (s.n < start.n) continue;
    const room = f.users
      .map((u, ui) => ({ u, free: people.includes(u) ? f.cells[ui][k].free * share : 0 }))
      .filter((x) => x.free > 0)
      .sort((a, b) => b.free - a.free);
    for (const x of room) {
      if (left <= 0.05) break;
      const h = Math.min(left, x.free);
      take.push({ sprint: s.n, user: x.u, hours: r1(h) });
      left -= h;
    }
    if (left <= 0.05) finish = s;
  }
  return { take, finish, short: r1(Math.max(0, left)), start };
}

/** People who own a system (primary, secondary, third), in that order. */
export function systemPeople(state: HubState, systemId: string): string[] {
  const s = state.config.systems.find((x) => x.id === systemId);
  if (!s) return [];
  const list = (v?: string | string[]) => (Array.isArray(v) ? v : v ? v.split('/').map((x) => x.trim()) : []);
  const names = [s.primary, ...list(s.secondary), ...list(s.third)].filter(Boolean) as string[];
  const byName = (n: string) => state.config.people.find((p) => p.username === n || p.name.toLowerCase() === n.toLowerCase())?.username;
  return [...new Set(names.map(byName).filter(Boolean) as string[])];
}

export { supportOn };
