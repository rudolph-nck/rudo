// Capacity forecast: for the next few sprints, how many project hours each person has, what's already spoken for
// (work planned into that sprint, project work they own that isn't in a sprint yet, routine work beyond their
// maintenance time) and what's free. Plus a "what if" for fitting a new project in.
import { addDays, todayISO } from './logic';
import type { Commitment, HubState, WorkItem } from './types';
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
  /** Held back for unplanned work, from how much project time this person really got in recent weeks. */
  reserve: number;
  /** Hours promised to saved commitments in this sprint. */
  committed: number;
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
  reserve: Record<string, Reserve>;
}

export interface Reserve {
  /** Hours a day held back from project time. */
  perDay: number;
  /** Project hours a day they're planned for, and what they really logged (on days they logged time). */
  planned: number;
  actual?: number;
  /** How many days of history it's based on. */
  days: number;
}

/** How much project time someone really gets: over the last 6 weeks, on days they weren't off or on support and
 *  logged any time, the project hours they logged a day against their level's project hours. The gap is held back
 *  from future sprints, so a plan doesn't assume project time that support and interruptions always eat. Needs at
 *  least 8 such days; with less history nothing is held back. */
export function unplannedReserve(state: HubState, u: string, now = new Date()): Reserve {
  const cfg = state.config;
  const today = todayISO(now);
  const from = addDays(today, -42);
  const byDay = new Map<string, { projects: number; any: number }>();
  for (const e of state.time) {
    if (e.user !== u || e.date < from || e.date >= today) continue;
    const d = byDay.get(e.date) ?? { projects: 0, any: 0 };
    d.any += e.hours;
    if (e.bucket === 'projects') d.projects += e.hours;
    byDay.set(e.date, d);
  }
  let days = 0, actual = 0, planned = 0;
  for (const [d, v] of byDay) {
    if (v.any <= 0 || offOn(cfg, u, d)) continue;
    const c = hoursOn(cfg, u, d, 'projects');
    if (c.support) continue;
    days++;
    actual += v.projects;
    planned += c.hours;
  }
  const plannedPerDay = Math.round(((days ? planned / days : hoursOn(cfg, u, today, 'projects').hours) || 0) * 10) / 10;
  if (days < 8) return { perDay: 0, planned: plannedPerDay, days };
  const actualPerDay = actual / days;
  return { perDay: r1(Math.max(0, plannedPerDay - actualPerDay)), planned: plannedPerDay, actual: r1(actualPerDay), days };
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
  const reserve: Record<string, Reserve> = Object.fromEntries(users.map((u) => [u, unplannedReserve(state, u, now)]));
  // Saved commitments: their planned hours per sprint are spoken for. A commitment tied to a project item replaces
  // that item's own estimate, so it isn't counted twice.
  const commitments = cfg.commitments ?? [];
  const tied = new Set(commitments.map((c) => c.item).filter(Boolean) as string[]);
  const cells = users.map((u) => {
    // Owned, not planned into a current/future sprint: queue it by rank so it fills the earliest room.
    const queue = projects
      .filter((i) => i.owner === u && !(i.sprint && i.sprint.n >= first) && !tied.has(i.id))
      .sort((a, b) => (a.rankKey ?? 1e9) - (b.rankKey ?? 1e9))
      .reduce((t, i) => t + planHours(i), 0);
    let left = queue;
    const row = sprints.map((s) => {
      let available = 0, maint = 0, supportDays = 0, offDays = 0, held = 0;
      for (const d of sprintDays(cfg, s)) {
        if (d < today) continue;
        if (offOn(cfg, u, d)) { offDays++; continue; }
        const c = hoursOn(cfg, u, d, 'projects');
        if (c.support) supportDays++;
        else held += Math.min(c.hours, reserve[u].perDay);
        available += c.hours;
        maint += hoursOn(cfg, u, d, 'maintenance').hours;
      }
      const planned = projects.filter((i) => i.owner === u && i.sprint?.n === s.n && !tied.has(i.id)).reduce((t, i) => t + planHours(i), 0);
      const committed = commitments.reduce((t, c) => t + c.take.filter((x) => x.user === u && x.sprint === s.n).reduce((a, x) => a + x.hours, 0), 0);
      const routine = routineHours.get(`${u}|${s.n}`) ?? 0;
      const routineOver = Math.max(0, routine - maint);
      const room = Math.max(0, available - held - planned - committed - routineOver);
      const queued = Math.min(left, room);
      left -= queued;
      const used = held + planned + committed + routineOver + queued;
      return {
        user: u, sprint: s.n, available: r1(available), planned: r1(planned), queued: r1(queued), routine: r1(routine), routineOver: r1(routineOver),
        reserve: r1(held), committed: r1(committed), free: r1(Math.max(0, available - used)), over: r1(Math.max(0, used - available)), supportDays, offDays,
      } satisfies CapCell;
    });
    if (left > 0) spill[u] = r1(left);
    return row;
  });
  const unowned = projects.filter((i) => !i.owner && !(i.sprint && i.sprint.n >= first));
  return { sprints, users, cells, spill, unowned, reserve };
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

export type CommitStatus = 'on-track' | 'slipping' | 'at-risk' | 'done' | 'not-started';
export interface CommitProgress {
  status: CommitStatus;
  /** Hours done so far: time logged on the project item and its tasks, or finished tasks' estimates if more. */
  done: number;
  /** Hours the plan expected done by now. */
  expected: number;
  /** Owners now booked past their project time in a sprint the commitment uses. */
  squeezed: { user: string; sprint: number }[];
  why: string;
}

/** Is a saved commitment on track? Compares hours done (logged on its project item and tasks) with what the plan
 *  expected by today, and flags a sprint where an owner is now overbooked (time off, a support week moved). */
export function commitmentProgress(state: HubState, f: CapForecast, c: Commitment, now = new Date()): CommitProgress {
  const item = c.item ? state.items.get(c.item) : undefined;
  const kids = item ? [...state.items.values()].filter((i) => i.parent_id === item.id) : [];
  const ids = new Set([c.item, ...kids.map((k) => k.id)].filter(Boolean) as string[]);
  const logged = state.time.filter((e) => e.item && ids.has(e.item)).reduce((t, e) => t + e.hours, 0);
  const finished = kids.filter((k) => k.column === 'Done' || k.sourceClosed).reduce((t, k) => t + planHours(k), 0);
  const done = r1(Math.min(c.hours, Math.max(logged, finished)));
  const cur = f.sprints[0];
  // The plan was fitted into what was left of the sprint it was saved in, so count from the save time there.
  const saved = new Date(c.at).getTime();
  let expected = 0;
  for (const t of c.take) {
    if (t.sprint < cur.n) expected += t.hours;
    else if (t.sprint === cur.n) {
      const from = Math.max(cur.start.getTime(), saved);
      const span = cur.end.getTime() - from;
      expected += span > 0 ? t.hours * Math.min(1, Math.max(0, (now.getTime() - from) / span)) : t.hours;
    }
  }
  expected = r1(expected);
  const squeezed: CommitProgress['squeezed'] = [];
  for (const t of c.take) {
    const ui = f.users.indexOf(t.user);
    const k = f.sprints.findIndex((s) => s.n === t.sprint);
    if (ui >= 0 && k >= 0 && f.cells[ui][k].over > 0) squeezed.push({ user: t.user, sprint: t.sprint });
  }
  if (item && (item.column === 'Done' || item.sourceClosed)) return { status: 'done', done: c.hours, expected, squeezed: [], why: 'The project is done.' };
  if (!c.finishN) return { status: 'at-risk', done, expected, squeezed, why: 'It didn’t fit in the forecast when it was saved.' };
  if (c.finishN < cur.n) return { status: 'slipping', done, expected, squeezed, why: `Promised by sprint ${c.finishN}, which has ended.` };
  if (expected <= 0.05 && done <= 0.05) {
    if (squeezed.length) return { status: 'at-risk', done, expected, squeezed, why: 'An owner is now booked past their project time in a sprint it needs.' };
    const now1 = c.take.filter((t) => t.sprint === cur.n).reduce((a, t) => a + t.hours, 0);
    return now1 > 0
      ? { status: 'on-track', done, expected, squeezed, why: `Just started: ${r1(now1)}h planned this sprint.` }
      : { status: 'not-started', done, expected, squeezed, why: `Starts in sprint ${Math.min(...c.take.map((t) => t.sprint))}.` };
  }
  const fresh = now.getTime() - saved < 2 * 86400e3; // give a new commitment two days before calling it slipping
  if (!fresh && done + 0.05 < expected * 0.8) return { status: 'slipping', done, expected, squeezed, why: `${done}h done; the plan expected about ${expected}h by now.` };
  if (squeezed.length) return { status: 'at-risk', done, expected, squeezed, why: 'On pace so far, but an owner is now booked past their project time in a sprint it needs.' };
  return { status: 'on-track', done, expected, squeezed, why: `${done}h done of about ${expected}h expected by now.` };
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
