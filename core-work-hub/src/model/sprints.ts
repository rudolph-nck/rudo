// Sprints: the team's two-week cycle, one per on-call shift (it starts and ends at the 8 AM handover). Numbered from
// when the team started (about two years back unless set), named from a theme list the manager can rename in Settings.
// Project work is planned into a sprint and burns down; support and maintenance are measured as flow, not planned.
import { addDays, currentDispatch, DEFAULT_CAPACITY_BY_LEVEL, findPerson, handoverHour, isWorkday, shiftStart, suggestOwner, TICKET_EFFORT_HOURS, todayISO } from './logic';
import type { HubConfig, HubState, TimeBucket, WorkItem } from './types';

export interface SprintSettings {
  /** First day (rotation day) of sprint 1, YYYY-MM-DD. Default: on the rotation's grid, about two years back. */
  epoch?: string;
  /** Names the manager set or pasted in, by sprint number. */
  names?: Record<string, { name?: string; theme?: string }>;
}

export interface Sprint {
  n: number;
  name: string;
  theme: string;
  /** Rotation days, inclusive (the shift "from" and "to"). */
  from: string;
  to: string;
  /** Starts the day before `from` at the handover hour, ends on `to` at the handover hour (like the on-call shift). */
  start: Date;
  end: Date;
}

/** Built-in themes, six sprints each (about a quarter), names A to F. Renamed sprints keep their own name. */
export const SPRINT_THEMES: { theme: string; names: string[] }[] = [
  { theme: 'Coffee', names: ['Americano', 'Breve', 'Cortado', 'Doppio', 'Espresso', 'Flat White'] },
  { theme: 'Weather', names: ['Aurora', 'Blizzard', 'Cyclone', 'Downpour', 'Eclipse', 'Fogbank'] },
  { theme: 'Gemstones', names: ['Amethyst', 'Beryl', 'Citrine', 'Diamond', 'Emerald', 'Fluorite'] },
  { theme: 'Constellations', names: ['Andromeda', 'Boötes', 'Cassiopeia', 'Draco', 'Eridanus', 'Fornax'] },
  { theme: 'Trees', names: ['Aspen', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir'] },
  { theme: 'Sea creatures', names: ['Anglerfish', 'Barracuda', 'Cuttlefish', 'Dolphin', 'Eel', 'Flounder'] },
  { theme: 'Mountains', names: ['Aconcagua', 'Blanc', 'Cotopaxi', 'Denali', 'Elbrus', 'Fuji'] },
  { theme: 'Dinosaurs', names: ['Allosaurus', 'Brachiosaurus', 'Compsognathus', 'Diplodocus', 'Edmontosaurus', 'Gallimimus'] },
  { theme: 'Cheeses', names: ['Asiago', 'Brie', 'Cheddar', 'Dubliner', 'Emmental', 'Feta'] },
  { theme: 'Trash pandas', names: ['Alley Cat', 'Bin Diver', 'Curbside', 'Dumpster Dive', 'Eggshell', 'Full Moon'] },
  { theme: 'Space missions', names: ['Apollo', 'Bluebird', 'Cassini', 'Dawn', 'Explorer', 'Freedom'] },
  { theme: 'Rivers', names: ['Amazon', 'Brazos', 'Colorado', 'Danube', 'Euphrates', 'Fraser'] },
];

const DAY = 864e5;
const dnum = (iso: string) => Math.round(Date.parse(iso + 'T12:00:00Z') / DAY);
const LEN = 14;

/** A sprint start on the rotation's grid (the current shift's first day), or today's grid if there's no rotation. */
function gridStart(cfg: HubConfig): string {
  const r = cfg.rotation;
  if (r?.current?.until) return shiftStart(r.current.until, '2weeks');
  return todayISO();
}

/** Day 1 of sprint 1: set in Settings, or the grid day about two years before the start of next year. */
export function sprintEpoch(cfg: HubConfig): string {
  const s = cfg.sprints;
  if (s?.epoch && /^\d{4}-\d{2}-\d{2}$/.test(s.epoch)) return s.epoch;
  const g = gridStart(cfg);
  const target = `${Number(g.slice(0, 4)) - 1}-01-01`;
  const back = Math.floor((dnum(g) - dnum(target)) / LEN);
  return addDays(g, -back * LEN);
}

const at = (cfg: HubConfig, iso: string) => {
  const d = new Date(iso + 'T00:00:00');
  d.setHours(Math.min(23, handoverHour(cfg)));
  return d;
};

export function sprintByNumber(cfg: HubConfig, n: number): Sprint {
  const from = addDays(sprintEpoch(cfg), (n - 1) * LEN);
  const to = addDays(from, LEN - 1);
  const custom = cfg.sprints?.names?.[String(n)];
  const t = SPRINT_THEMES[Math.floor((((n - 1) % (SPRINT_THEMES.length * 6)) + SPRINT_THEMES.length * 6) % (SPRINT_THEMES.length * 6) / 6)];
  const auto = t.names[(((n - 1) % 6) + 6) % 6];
  return { n, name: custom?.name || auto, theme: custom?.theme || t.theme, from, to, start: at(cfg, addDays(from, -1)), end: at(cfg, to) };
}

/** The sprint a moment falls in (by rotation day: before the 8 AM handover still counts as the day before). */
export function sprintAt(cfg: HubConfig, when: Date = new Date()): Sprint {
  const h = handoverHour(cfg);
  const day = todayISO(new Date(when.getTime() + (24 - h) * 3600000));
  return sprintByNumber(cfg, Math.floor((dnum(day) - dnum(sprintEpoch(cfg))) / LEN) + 1);
}

export const sprintLabel = (s: Sprint) => `Sprint ${s.n} · ${s.name}`;

/** Workdays in a sprint: it runs from the 8 AM handover the day before `from` to the 8 AM handover on `to`. */
export function sprintDays(cfg: HubConfig, s: Sprint): string[] {
  const out: string[] = [];
  for (let d = addDays(s.from, -1); d < s.to; d = addDays(d, 1)) if (isWorkday(cfg, d)) out.push(d);
  return out;
}

/** Shifts to project so a date is covered (the rotation is generated forward from the current shift). */
export const shiftsAhead = (cfg: HubConfig, d: string) => Math.max(2, Math.ceil((dnum(d) - dnum(cfg.rotation?.current?.until ?? todayISO())) / 7) + 2);

/** Who is on support on a day, looking as far ahead as needed. */
export const supportOn = (cfg: HubConfig, d: string) => currentDispatch(cfg, d, shiftsAhead(cfg, d))?.analyst;

/** Hours someone has on a day for a capacity bucket: the support split on their support days, else their level's. */
export function hoursOn(cfg: HubConfig, u: string, d: string, bucket: TimeBucket = 'projects'): { hours: number; support: boolean } {
  const by = { ...DEFAULT_CAPACITY_BY_LEVEL, ...(cfg.capacityByLevel ?? {}) };
  if (supportOn(cfg, d) === u) return { hours: by.support[bucket] / 5, support: true };
  const lvl = findPerson(cfg, u)?.level;
  return { hours: (lvl ? by[lvl][bucket] : cfg.capacityModel[bucket]) / 5, support: false };
}
const projectHoursOn = (cfg: HubConfig, u: string, d: string) => hoursOn(cfg, u, d, 'projects');

/** Whole days off (PTO, holiday, training, out). Partial days still count as available. */
export const offOn = (cfg: HubConfig, u: string, d: string) => (cfg.timeOff ?? []).some((t) => t.username === u && t.kind !== 'partial' && t.from <= d && d <= t.to);

/** Planned hours for a piece of work (effort 1-5 → 0.5, 2.5, 6, 20, 40 h; projects use the same scale). */
export const planHours = (i: { effort?: number }) => TICKET_EFFORT_HOURS[Math.min(5, Math.max(1, i.effort ?? 3)) - 1];

/** Finished by t. A Service Desk ticket parked in the project backlog is closed there but the work isn't done. */
export const workDone = (i: WorkItem) => !i.backlog && (i.column === 'Done' || !!i.sourceClosed);

/** Sprints this open work was in that ended without it being finished (split-offs don't count against it). */
export function rollsOf(cfg: HubConfig, i: WorkItem, now = new Date()): number {
  if (workDone(i)) return 0;
  const cur = sprintAt(cfg, now).n;
  return new Set(sprintEntries(i).filter((x) => x.n < cur && !x.split && (!x.to || new Date(x.to) >= sprintByNumber(cfg, x.n).end)).map((x) => x.n)).size;
}
/** Rolled through two sprints with no decision for the current one: someone has to decide what happens to it. */
export const ROLL_LIMIT = 2;
export function needsRollDecision(cfg: HubConfig, i: WorkItem, now = new Date()): boolean {
  return rollsOf(cfg, i, now) >= ROLL_LIMIT && i.rollDecision?.n !== sprintAt(cfg, now).n;
}
const doneBy = (i: WorkItem, t: Date) => workDone(i) && !!i.done && new Date(i.done) <= t;

export interface BurnPoint { day: string; scope: number; remaining: number | null; ideal: number }
export interface PersonSprint { user: string; available: number; planned: number; done: number; supportDays: number; offDays: number; logged: Partial<Record<TimeBucket, number>> }
export interface SprintStats {
  sprint: Sprint;
  items: WorkItem[];
  committed: WorkItem[];
  added: WorkItem[];
  committedHours: number;
  addedHours: number;
  /** Hours done: finished items in full, plus time logged on unfinished ones (up to their estimate). */
  doneHours: number;
  /** Time logged on the sprint's items and their tasks. */
  loggedHours: number;
  remainingHours: number;
  burn: BurnPoint[];
  people: PersonSprint[];
  /** Support and maintenance flow per workday: tickets in and closed. */
  flow: { day: string; inSupport: number; inMaint: number; closed: number }[];
  /** Project work done this sprint that wasn't planned into it. */
  unplannedDone: WorkItem[];
  /** Planned, not done by the end (past sprints). */
  carried: WorkItem[];
  /** Taken out of the sprint after it started. */
  descoped: WorkItem[];
  /** Picked up by the analyst themselves (from the pick-up bin). */
  picked: WorkItem[];
}

/** The sprints an item has been in. Items planned before the log existed have only `sprint`. */
export const sprintEntries = (i: WorkItem): { n: number; from: string; to?: string; picked?: boolean; split?: boolean }[] => i.sprintLog ?? (i.sprint ? [{ n: i.sprint.n, from: i.sprint.ts }] : []);

export function sprintStats(state: HubState, n: number, now = new Date()): SprintStats {
  const cfg = state.config;
  const s = sprintByNumber(cfg, n);
  const all = [...state.items.values()].filter((i) => !i.stale);
  // In the sprint = in it now, or (for a finished sprint) still in it when it ended. Moving unfinished work on to the
  // next sprint keeps it in this sprint's numbers as carried over; taking it out mid-sprint counts as descoped.
  const cut = now < s.end ? now : s.end;
  // `from` is only checked against the sprint's end: pages pass a clock that ticks every few minutes, and work planned
  // a moment ago must show at once.
  const entryOf = (i: WorkItem) => sprintEntries(i).filter((x) => x.n === n && new Date(x.from) <= s.end && (!x.to || (now >= s.end && new Date(x.to) >= s.end))).at(-1);
  const entries = new Map<string, { from: string; picked?: boolean; split?: boolean }>();
  for (const i of all) { const e = entryOf(i); if (e) entries.set(i.id, e); }
  const items = all.filter((i) => entries.has(i.id));
  // A task split off committed work is committed too (the parent was planned at the start, only its shape changed).
  const startOf = (i: WorkItem): string => {
    const e = entries.get(i.id)!;
    if (!e.split || !i.parent_id) return e.from;
    const p = state.items.get(i.parent_id);
    const pe = p && sprintEntries(p).find((x) => x.n === n && x.split);
    return pe ? pe.from : e.from;
  };
  const committed = items.filter((i) => new Date(startOf(i)) <= s.start);
  const added = items.filter((i) => new Date(startOf(i)) > s.start);
  const descoped = all.filter((i) => !entries.has(i.id) && sprintEntries(i).some((x) => x.n === n && !x.split && x.to && new Date(x.to) > s.start && new Date(x.to) < s.end));
  const sum = (xs: WorkItem[]) => xs.reduce((t, i) => t + planHours(i), 0);
  const days = sprintDays(cfg, s);
  const committedHours = sum(committed);
  // End of a workday = the next morning's handover, so a day's closes count on that day.
  const endOf = (d: string) => at(cfg, addDays(d, 1));
  // Burn down by hours, not only whole items: time logged on an item (or its tasks) counts as progress, up to its
  // estimate; a finished item counts in full.
  const kidsOf = new Map<string, string[]>();
  for (const i of all) if (i.parent_id) kidsOf.set(i.parent_id, [...(kidsOf.get(i.parent_id) ?? []), i.id]);
  const loggedBy = (i: WorkItem, day: string) => {
    const ids = new Set([i.id, ...(kidsOf.get(i.id) ?? [])]);
    return state.time.reduce((t, e) => t + (e.item && ids.has(e.item) && e.date <= day ? e.hours : 0), 0);
  };
  const left = (i: WorkItem, t: Date, day: string) => (doneBy(i, t) ? 0 : Math.max(0, planHours(i) - loggedBy(i, day)));
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const burn: BurnPoint[] = days.map((d, k) => {
    const t = endOf(d);
    const inScope = items.filter((i) => new Date(entries.get(i.id)!.from) <= t);
    const scope = sum(inScope);
    const remaining = d > todayISO(now) ? null : r1(inScope.reduce((a, i) => a + left(i, t, d), 0));
    return { day: d, scope, remaining, ideal: Math.round(committedHours * (1 - k / Math.max(1, days.length - 1)) * 10) / 10 };
  });
  const cutoff = now < s.end ? now : s.end;
  const cutDay = todayISO(cutoff);
  const doneHours = r1(items.reduce((a, i) => a + planHours(i) - left(i, cutoff, cutDay), 0));
  const loggedHours = r1(items.reduce((a, i) => a + loggedBy(i, cutDay), 0));
  const users = cfg.people.filter((p) => p.role === 'analyst' || p.works).map((p) => p.username);
  const people: PersonSprint[] = users.map((u) => {
    let available = 0, supportDays = 0, offDays = 0;
    for (const d of days) {
      if (offOn(cfg, u, d)) { offDays++; continue; }
      const c = projectHoursOn(cfg, u, d);
      if (c.support) supportDays++;
      available += c.hours;
    }
    const mine = items.filter((i) => i.owner === u);
    const logged: Partial<Record<TimeBucket, number>> = {};
    for (const e of state.time) if (e.user === u && e.date >= addDays(s.from, -1) && e.date <= s.to) logged[e.bucket] = (logged[e.bucket] ?? 0) + e.hours;
    return { user: u, available: Math.round(available * 10) / 10, planned: sum(mine), done: sum(mine.filter((i) => doneBy(i, cut))), supportDays, offDays, logged };
  });
  const flowItems = all.filter((i) => i.bucket !== 'Project' && i.source !== 'Wrike');
  const flow = days.map((d) => ({
    day: d,
    inSupport: flowItems.filter((i) => i.created.slice(0, 10) === d && i.bucket !== 'Maintenance').length,
    inMaint: flowItems.filter((i) => i.created.slice(0, 10) === d && i.bucket === 'Maintenance').length,
    closed: flowItems.filter((i) => (i.column === 'Done' || i.sourceClosed) && (i.done ?? '').slice(0, 10) === d).length,
  }));
  const unplannedDone = all.filter((i) => i.bucket === 'Project' && !sprintEntries(i).length && i.done && new Date(i.done) > s.start && new Date(i.done) <= s.end);
  const carried = now > s.end ? items.filter((i) => !doneBy(i, s.end)) : [];
  const picked = items.filter((i) => entries.get(i.id)!.picked);
  return { sprint: s, items, committed, added, descoped, picked, committedHours, addedHours: sum(added), doneHours, loggedHours, remainingHours: r1(sum(items) - doneHours), burn, people, flow, unplannedDone, carried };
}

/** Project work that could go into sprint n: open, Project (or ungraded Wrike), not already in it or a later one. */
export function planCandidates(state: HubState, n: number): WorkItem[] {
  const pri = (i: WorkItem) => (i.priority ? ['P1', 'P2', 'P3', 'P4'].indexOf(i.priority) : 4);
  return [...state.items.values()]
    .filter((i) => !i.stale && !i.movedTo && !i.parent_id && i.column !== 'Done' && !i.sourceClosed && (i.bucket === 'Project' || (i.source === 'Wrike' && !i.bucket)) && (!i.sprint || i.sprint.n < n))
    .sort((a, b) => Number(b.column === 'Doing') - Number(a.column === 'Doing') || Number(!!b.sprint) - Number(!!a.sprint) || pri(a) - pri(b) || (a.rank ?? 999) - (b.rank ?? 999) || a.title.localeCompare(b.title));
}

export interface PlanPick { item: string; user: string; hours: number; why: string }

/**
 * A first draft of the sprint: take work in order (already started, carried over, priority, rank) and give each to
 * whoever already owns it, else the system's listed owner, else whoever has the most room, as long as it fits.
 * Service Desk tickets with a technician stay with that technician (the hub doesn't move them on a guess).
 */
export function suggestSprintPlan(state: HubState, n: number, now = new Date(), candidates?: WorkItem[]): { picks: PlanPick[]; skipped: { item: string; why: string }[] } {
  const st = sprintStats(state, n, now);
  const room = new Map(st.people.map((p) => [p.user, p.available - p.planned]));
  const picks: PlanPick[] = [];
  const skipped: { item: string; why: string }[] = [];
  const nameOf = (u: string) => findPerson(state.config, u)?.name ?? u;
  for (const i of candidates ?? planCandidates(state, n)) {
    if ((i.effort ?? 0) >= 5) { skipped.push({ item: i.id, why: 'split it into tasks first (40 hours)' }); continue; }
    const hours = planHours(i);
    const fits = (u?: string) => !!u && room.has(u) && room.get(u)! >= hours - 0.01;
    let user: string | undefined, why = '';
    if (i.owner && (i.ownerFromSource || !room.has(i.owner))) {
      if (fits(i.owner)) { user = i.owner; why = i.ownerFromSource ? 'their ticket in Service Desk' : 'already theirs'; }
      else { skipped.push({ item: i.id, why: room.has(i.owner) ? `${nameOf(i.owner)} has no room left` : `${nameOf(i.owner)} isn’t planned in sprints` }); continue; }
    } else if (fits(i.owner)) { user = i.owner; why = 'already theirs'; }
    else {
      const sys = state.config.systems.find((s) => s.id === i.system);
      const owner = sys ? suggestOwner(state, sys.id, i.id)?.username : undefined;
      if (fits(owner)) { user = owner; why = `owns ${sys!.name}`; }
      else {
        const most = [...room.entries()].filter(([u]) => fits(u)).sort((a, b) => b[1] - a[1])[0];
        if (most) { user = most[0]; why = 'most room'; }
      }
    }
    if (!user) { skipped.push({ item: i.id, why: 'nobody has room for it' }); continue; }
    room.set(user, room.get(user)! - hours);
    picks.push({ item: i.id, user, hours, why });
  }
  return { picks, skipped };
}
