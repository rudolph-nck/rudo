// Leadership dashboard: the numbers a manager needs to steer the team and explain it upward. Each metric is
// defined once here (plain words in `how`), so the page, the copied summary and the tests agree.
//
// Closures here never count work that only changed place: a ticket closed as "moved to project", parked in the
// backlog, or marked a duplicate is not a close. A Wrike project made from a ticket is not a new arrival either.
import { closes } from './fun';
import { capacityFor, findPerson, systemForCategory, TICKET_EFFORT_HOURS } from './logic';
import { planHours, sprintAt, sprintByNumber, sprintEntries, sprintStats, workDone, type SprintStats } from './sprints';
import { weekStart } from './trends';
import type { HubState, WorkItem } from './types';

const DAY = 86400e3;
const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/** Real work: not a stale row, not a duplicate, not a child task (tasks count through their parent). */
const real = (i: WorkItem) => !i.stale && !i.duplicateOf && !i.outsideTeam;
/** Closed for good (not moved, parked or merged). */
export const trulyClosed = (i: WorkItem) => (i.column === 'Done' || !!i.sourceClosed) && !i.backlog && !i.movedTo && !i.duplicateOf && !!i.done;
/** Still to do: open in the hub, or parked in the project backlog. */
export const stillOpen = (i: WorkItem) => real(i) && !i.parent_id && !i.backlogDropped && (i.backlog || (i.column !== 'Done' && !i.sourceClosed)) && !i.movedTo;

// ---------------------------------------------------------------- sprints

export interface SprintRow {
  n: number;
  label: string;
  /** Committed hours finished ÷ committed hours (say / do). */
  sayDo: number;
  committedHours: number;
  committedDone: number;
  /** Planned items not done by the end ÷ planned items. */
  carryRate: number;
  carried: number;
  items: number;
  /** Hours that weren't in the plan at the start (added mid-sprint + project work done unplanned) ÷ hours done. */
  unplannedTax: number;
  addedHours: number;
  doneHours: number;
  /** Picked up by analysts themselves. */
  picked: number;
  current: boolean;
}

function sprintRow(st: SprintStats, now: Date): SprintRow {
  const end = now < st.sprint.end ? now : st.sprint.end;
  const doneBy = (i: WorkItem) => workDone(i) && !!i.done && new Date(i.done) <= end;
  const committedDone = st.committed.filter(doneBy).reduce((t, i) => t + planHours(i), 0);
  const unplannedHours = st.unplannedDone.reduce((t, i) => t + planHours(i), 0);
  const doneTotal = st.doneHours + unplannedHours;
  return {
    n: st.sprint.n,
    label: `Sprint ${st.sprint.no}`,
    sayDo: pct(committedDone, st.committedHours),
    committedHours: st.committedHours,
    committedDone: r1(committedDone),
    carryRate: pct(st.carried.length, st.items.length),
    carried: st.carried.length,
    items: st.items.length,
    unplannedTax: pct(st.addedHours + unplannedHours, doneTotal),
    addedHours: st.addedHours,
    doneHours: r1(doneTotal),
    picked: st.picked.length,
    current: now >= st.sprint.start && now < st.sprint.end,
  };
}

// ---------------------------------------------------------------- weekly flow

export interface FlowWeek { start: string; label: string; arrived: number; closed: number; open: number }

function flowWeeks(items: WorkItem[], weeks: number, now: Date): FlowWeek[] {
  const cur = weekStart(now);
  const out: FlowWeek[] = [];
  for (let k = weeks; k >= 1; k--) {
    const s = new Date(cur.getTime() - k * 7 * DAY);
    const e = new Date(s.getTime() + 7 * DAY);
    const inW = (iso?: string) => !!iso && new Date(iso) >= s && new Date(iso) < e;
    const arrived = items.filter((i) => !i.parent_id && !i.movedFrom && inW(i.created)).length;
    const closed = items.filter((i) => !i.parent_id && trulyClosed(i) && inW(i.done)).length;
    const open = items.filter((i) => {
      if (i.parent_id || i.movedTo || i.backlogDropped) return false;
      if (new Date(i.created) >= e) return false;
      if (i.backlog) return true;
      const shut = i.column === 'Done' || i.sourceClosed;
      return !shut || !i.done || new Date(i.done) >= e;
    }).length;
    out.push({ start: s.toISOString().slice(0, 10), label: `${s.getMonth() + 1}/${s.getDate()}`, arrived, closed, open });
  }
  return out;
}

// ---------------------------------------------------------------- the whole dashboard

export interface Mover { text: string; tone: 'good' | 'bad' | 'neutral'; weight: number }
export interface Insight { title: string; detail: string; tone: 'good' | 'warn' | 'bad'; action?: string; go?: string }

/** One platform's side of the Service Desk vs Wrike comparison. */
export interface PlatformSide {
  key: 'SD' | 'Wrike';
  label: string;
  weeks: { label: string; arrived: number; closed: number }[];
  /** Average a week over 12 weeks / the last 4. */
  arrive: number; arrive4: number; close: number;
  open: number; unowned: number; medianAge: number; p90Age: number;
  /** Hours logged on it in the last 28 days. */
  hours28: number;
  /** Closed in the last 90 days within the priority's target (Service Desk) or by the due date (Wrike). */
  onTime: number | null; onTimeOf: number;
  /** Where it comes from: Service Desk category, Wrike space. Last 90 days. */
  top: { name: string; n: number }[];
}
export interface Platforms { sd: PlatformSide; wrike: PlatformSide; hubOnly: { arrived90: number; open: number }; promoted90: number }

export interface Leadership {
  now: string;
  sprints: SprintRow[];
  flow: FlowWeek[];
  open: { total: number; support: number; project: number; backlog: number; ungraded: number };
  /** Average weekly arrivals / closes over the last 12 full weeks. */
  pace: { arrive: number; close: number; net: number; recentClose: number };
  /** Weeks to clear the open pile at the current pace (null = never: more arrives than closes). */
  weeksToClear: number | null;
  /** Closes per week needed to clear in `goalWeeks`. */
  closesNeeded: { goalWeeks: number; perWeek: number };
  aging: { bands: { label: string; n: number }[]; p90: number; median: number; over180: number; staleUntouched: number };
  /** Last 28 days of logged time. */
  time: {
    total: number;
    byBucket: { key: string; label: string; hours: number }[];
    projectShare: number;
    projectTarget: number;
    people: { user: string; name: string; logged: number; projectShare: number; target: number }[];
    byPriority: { key: string; hours: number }[];
    unlinked: number;
  };
  waiting: { n: number; medianDays: number; share: number; longest: { id: string; title: string; days: number }[] };
  concentration: { system: string; owner: string; share: number; closes: number; backup: boolean }[];
  promise: { month: string; pct: number; of: number }[];
  reopen: { rate: number; n: number; of: number };
  estimates: { effort: number; planned: number; median: number; n: number }[];
  carriedTwice: { id: string; title: string; sprints: number; owner?: string }[];
  departments: { name: string; open: number; arrived90: number; hours90: number }[];
  platforms: Platforms;
  movers: Mover[];
  insights: Insight[];
}

const BUCKET_LABEL: Record<string, string> = { projects: 'Projects', maintenance: 'Maintenance', owner_tickets: 'Owned tickets', dispatch: 'Support desk', documentation: 'Documentation' };

export function leadership(state: HubState, now = new Date()): Leadership {
  const cfg = state.config;
  const items = [...state.items.values()].filter(real);
  const byId = state.items;

  // Sprints: the last six that have ended, plus the one running.
  const cur = sprintAt(cfg, now);
  const sprints: SprintRow[] = [];
  for (let n = Math.max(1, cur.n - 6); n <= cur.n; n++) {
    const s = sprintByNumber(cfg, n);
    if (s.start > now) continue;
    sprints.push(sprintRow(sprintStats(state, n, now), now));
  }

  const flow = flowWeeks(items, 12, now);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const arrive = r1(avg(flow.map((w) => w.arrived)));
  const close = r1(avg(flow.map((w) => w.closed)));
  const recentClose = r1(avg(flow.slice(-4).map((w) => w.closed)));

  const openItems = items.filter(stillOpen);
  const open = {
    total: openItems.length,
    support: openItems.filter((i) => !i.backlog && i.bucket !== 'Project' && i.source !== 'Wrike' && i.bucket).length,
    project: openItems.filter((i) => !i.backlog && (i.bucket === 'Project' || i.source === 'Wrike')).length,
    backlog: openItems.filter((i) => i.backlog).length,
    ungraded: openItems.filter((i) => !i.backlog && !i.bucket && i.source !== 'Wrike').length,
  };
  const net = r1(arrive - close);
  const weeksToClear = close > arrive ? Math.ceil(open.total / (close - arrive)) : null;
  const goalWeeks = 26;
  const closesNeeded = { goalWeeks, perWeek: Math.ceil(arrive + open.total / goalWeeks) };

  // Aging of what's still open.
  const ageDays = (i: WorkItem) => Math.max(0, (now.getTime() - new Date(i.created).getTime()) / DAY);
  const ages = openItems.map(ageDays);
  const bandDefs: [string, number, number][] = [['Under a week', 0, 7], ['1–4 weeks', 7, 30], ['1–3 months', 30, 90], ['3–6 months', 90, 180], ['6–12 months', 180, 365], ['Over a year', 365, Infinity]];
  const aging = {
    bands: bandDefs.map(([label, a, b]) => ({ label, n: ages.filter((d) => d >= a && d < b).length })),
    p90: Math.round(quantile(ages, 0.9)),
    median: Math.round(median(ages)),
    over180: ages.filter((d) => d >= 180).length,
    staleUntouched: openItems.filter((i) => ageDays(i) >= 90 && now.getTime() - new Date(i.touched).getTime() >= 30 * DAY).length,
  };

  // Time: where the hours went in the last 28 days, against the capacity split.
  const since = new Date(now.getTime() - 28 * DAY).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const recent = state.time.filter((e) => e.date >= since && e.date <= today);
  const total = r1(recent.reduce((t, e) => t + e.hours, 0));
  const buckets = Object.keys(BUCKET_LABEL).map((k) => ({ key: k, label: BUCKET_LABEL[k], hours: r1(recent.filter((e) => e.bucket === k).reduce((t, e) => t + e.hours, 0)) }));
  const workers = cfg.people.filter((p) => p.role === 'analyst' || p.works);
  const share = (h: Record<string, number>) => { const t = Object.values(h).reduce((a, b) => a + b, 0); return t ? (h.projects ?? 0) / t : 0; };
  const people = workers.map((p) => {
    const mine = recent.filter((e) => e.user === p.username);
    const logged = mine.reduce((t, e) => t + e.hours, 0);
    const proj = mine.filter((e) => e.bucket === 'projects').reduce((t, e) => t + e.hours, 0);
    return { user: p.username, name: p.name, logged: r1(logged), projectShare: pct(proj, logged), target: Math.round(share(capacityFor(cfg, p.username, since).hours) * 100) };
  });
  const targetHours = workers.map((p) => capacityFor(cfg, p.username, since).hours);
  const tProj = targetHours.reduce((t, h) => t + (h.projects ?? 0), 0);
  const tAll = targetHours.reduce((t, h) => t + Object.values(h).reduce((a, b) => a + b, 0), 0);
  const priOf = (id?: string): string => {
    if (!id) return 'No item';
    let it = byId.get(id);
    if (it?.parent_id && !it.priority) it = byId.get(it.parent_id) ?? it;
    return it?.priority ?? 'Not graded';
  };
  const priKeys = ['P1', 'P2', 'P3', 'P4', 'Not graded', 'No item'];
  const byPriority = priKeys.map((k) => ({ key: k, hours: r1(recent.filter((e) => priOf(e.item) === k).reduce((t, e) => t + e.hours, 0)) }));
  const time = { total, byBucket: buckets, projectShare: pct(buckets[0].hours, total), projectTarget: pct(tProj, tAll), people, byPriority, unlinked: byPriority[5].hours };

  // Waiting: open work sitting on someone else.
  const waitingItems = openItems.filter((i) => !i.backlog && i.column === 'Waiting');
  const waitDays = (i: WorkItem) => (i.columnSince ? Math.max(0, (now.getTime() - new Date(i.columnSince).getTime()) / DAY) : ageDays(i));
  const activeOpen = openItems.filter((i) => !i.backlog).length;
  const waiting = {
    n: waitingItems.length,
    medianDays: Math.round(median(waitingItems.map(waitDays))),
    share: pct(waitingItems.length, activeOpen),
    longest: waitingItems.map((i) => ({ id: i.id, title: i.title, days: Math.round(waitDays(i)) })).sort((a, b) => b.days - a.days).slice(0, 5),
  };

  // Concentration: systems where one person closes most of the work, or nobody backs them up.
  const since90 = now.getTime() - 90 * DAY;
  const cls = closes(state).filter((c) => c.at.getTime() >= since90 && c.at.getTime() <= now.getTime() && !c.item.movedTo && !c.item.backlog && !c.item.duplicateOf);
  const bySys = new Map<string, Map<string, number>>();
  for (const c of cls) {
    const sys = c.item.system ?? systemForCategory(cfg, c.item.subcategory, c.item.category);
    if (!sys || !c.user) continue;
    const m = bySys.get(sys) ?? new Map<string, number>();
    m.set(c.user, (m.get(c.user) ?? 0) + 1);
    bySys.set(sys, m);
  }
  const concentration = [...bySys.entries()]
    .map(([id, m]) => {
      const n = [...m.values()].reduce((a, b) => a + b, 0);
      const [owner, top] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
      const s = cfg.systems.find((x) => x.id === id);
      return { system: s?.name ?? id, owner: findPerson(cfg, owner)?.name ?? owner, share: pct(top, n), closes: n, backup: m.size > 1 || !!s?.secondary };
    })
    .filter((x) => x.closes >= 4 && (x.share >= 70 || !x.backup))
    .sort((a, b) => b.share * b.closes - a.share * a.closes)
    .slice(0, 6);

  // Promise rate by month (closed within the priority's target).
  const all = closes(state).filter((c) => !c.item.movedTo && !c.item.backlog && !c.item.duplicateOf);
  const promise: Leadership['promise'] = [];
  for (let k = 5; k >= 0; k--) {
    const m = new Date(now.getFullYear(), now.getMonth() - k, 1);
    const e = new Date(m.getFullYear(), m.getMonth() + 1, 1);
    const inM = all.filter((c) => c.at >= m && c.at < e);
    promise.push({ month: m.toLocaleString('en-US', { month: 'short' }), pct: pct(inM.filter((c) => c.onTime).length, inM.length), of: inM.length });
  }

  // Re-open rate: hub items moved back out of Done (last 90 days of closes).
  const closed90 = items.filter((i) => (trulyClosed(i) && new Date(i.done!).getTime() >= since90) || ((i.reopens ?? 0) > 0 && new Date(i.touched).getTime() >= since90));
  const reopened = closed90.filter((i) => (i.reopens ?? 0) > 0).length;
  const reopen = { rate: pct(reopened, closed90.length), n: reopened, of: closed90.length };

  // Estimates: logged hours ÷ planned hours, by size, for finished sized work.
  const kids = new Map<string, string[]>();
  for (const i of state.items.values()) if (i.parent_id) kids.set(i.parent_id, [...(kids.get(i.parent_id) ?? []), i.id]);
  const loggedOn = (i: WorkItem) => { const ids = new Set([i.id, ...(kids.get(i.id) ?? [])]); return state.time.reduce((t, e) => t + (e.item && ids.has(e.item) ? e.hours : 0), 0); };
  const estimates = [1, 2, 3, 4, 5].map((effort) => {
    const done = items.filter((i) => i.effort === effort && trulyClosed(i)).map(loggedOn).filter((h) => h > 0);
    return { effort, planned: TICKET_EFFORT_HOURS[effort - 1], median: r1(median(done)), n: done.length };
  });

  // Work that keeps rolling from sprint to sprint.
  const carriedTwice = openItems
    .map((i) => ({ i, n: new Set(sprintEntries(i).map((x) => x.n)).size }))
    .filter((x) => x.n >= 3 && !workDone(x.i))
    .sort((a, b) => b.n - a.n)
    .slice(0, 8)
    .map(({ i, n }) => ({ id: i.id, title: i.title, sprints: n, owner: i.owner }));

  // Demand by department: what they bring vs the hours it takes.
  const depts = new Map<string, { open: number; arrived90: number; hours90: number }>();
  const d = (name?: string) => { const k = name?.trim() || ''; if (!k) return undefined; if (!depts.has(k)) depts.set(k, { open: 0, arrived90: 0, hours90: 0 }); return depts.get(k)!; };
  for (const i of openItems) { const x = d(i.department); if (x) x.open++; }
  for (const i of items) if (new Date(i.created).getTime() >= since90 && !i.movedFrom) { const x = d(i.department); if (x) x.arrived90++; }
  const s90 = new Date(since90).toISOString().slice(0, 10);
  for (const e of state.time) if (e.item && e.date >= s90) { const it = byId.get(e.item); const top = it?.parent_id ? byId.get(it.parent_id) : it; const x = d(top?.department); if (x) x.hours90 += e.hours; }
  const departments = [...depts.entries()].map(([name, v]) => ({ name, ...v, hours90: r1(v.hours90) })).sort((a, b) => b.hours90 + b.arrived90 * 2 - (a.hours90 + a.arrived90 * 2)).slice(0, 8);

  const L: Leadership = {
    now: now.toISOString(), sprints, flow, open, pace: { arrive, close, net, recentClose }, weeksToClear, closesNeeded, aging, time, waiting,
    concentration, promise, reopen, estimates, carriedTwice, departments, platforms: platforms(state, items, now), movers: [], insights: [],
  };
  L.movers = whatChanged(L);
  L.insights = insights(L);
  return L;
}

// ---------------------------------------------------------------- Service Desk vs Wrike

/** Which platform an item belongs to, by its top-level item's source (split tasks of a Wrike item are Wrike). */
const rootSource = (byId: Map<string, WorkItem>, i: WorkItem) => (i.parent_id ? byId.get(i.parent_id)?.source ?? i.source : i.source);

function platforms(state: HubState, items: WorkItem[], now: Date): Platforms {
  const byId = state.items;
  const since90 = now.getTime() - 90 * DAY;
  const since28 = new Date(now.getTime() - 28 * DAY).toISOString().slice(0, 10);
  const cur = weekStart(now);
  const onTimeById = new Map(closes(state).map((c) => [c.item.id, c.onTime]));
  const side = (key: 'SD' | 'Wrike'): PlatformSide => {
    const mine = items.filter((i) => !i.parent_id && i.source === key);
    const weeks: PlatformSide['weeks'] = [];
    for (let k = 12; k >= 1; k--) {
      const s = new Date(cur.getTime() - k * 7 * DAY);
      const e = new Date(s.getTime() + 7 * DAY);
      const inW = (iso?: string) => !!iso && new Date(iso) >= s && new Date(iso) < e;
      weeks.push({ label: `${s.getMonth() + 1}/${s.getDate()}`, arrived: mine.filter((i) => !i.movedFrom && inW(i.created)).length, closed: mine.filter((i) => trulyClosed(i) && inW(i.done)).length });
    }
    const avg = (xs: number[]) => r1(xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const open = mine.filter(stillOpen);
    const ages = open.map((i) => Math.max(0, (now.getTime() - new Date(i.created).getTime()) / DAY));
    const closed90 = mine.filter((i) => trulyClosed(i) && new Date(i.done!).getTime() >= since90);
    const timed = closed90.filter((i) => (key === 'SD' ? onTimeById.has(i.id) : !!i.due_by));
    const hit = timed.filter((i) => (key === 'SD' ? onTimeById.get(i.id) : new Date(i.done!).getTime() <= new Date(i.due_by!).getTime() + DAY)).length;
    const from = new Map<string, number>();
    for (const i of mine) if (!i.movedFrom && new Date(i.created).getTime() >= since90) {
      const k = (key === 'SD' ? i.category : i.source_space)?.trim() || (key === 'SD' ? 'No category' : 'No space');
      from.set(k, (from.get(k) ?? 0) + 1);
    }
    let hours28 = 0;
    for (const e of state.time) if (e.item && e.date >= since28) { const it = byId.get(e.item); if (it && rootSource(byId, it) === key) hours28 += e.hours; }
    return {
      key, label: key === 'SD' ? 'Service Desk' : 'Wrike', weeks,
      arrive: avg(weeks.map((w) => w.arrived)), arrive4: avg(weeks.slice(-4).map((w) => w.arrived)), close: avg(weeks.map((w) => w.closed)),
      open: open.length, unowned: open.filter((i) => !i.owner && !i.backlog).length,
      medianAge: Math.round(median(ages)), p90Age: Math.round(quantile(ages, 0.9)), hours28: r1(hours28),
      onTime: timed.length >= 3 ? pct(hit, timed.length) : null, onTimeOf: timed.length,
      top: [...from.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 5),
    };
  };
  const hub = items.filter((i) => !i.parent_id && i.source !== 'SD' && i.source !== 'Wrike');
  return {
    sd: side('SD'), wrike: side('Wrike'),
    hubOnly: { arrived90: hub.filter((i) => new Date(i.created).getTime() >= since90).length, open: hub.filter(stillOpen).length },
    promoted90: items.filter((i) => i.source === 'Wrike' && i.movedFrom && new Date(i.created).getTime() >= since90).length,
  };
}

// ---------------------------------------------------------------- what changed (auto-written)

function whatChanged(L: Leadership): Mover[] {
  const out: Mover[] = [];
  const done = L.sprints.filter((s) => !s.current && s.committedHours > 0);
  const [prev, last] = done.slice(-2);
  if (last && prev) {
    const dSay = last.sayDo - prev.sayDo;
    if (Math.abs(dSay) >= 5) out.push({ text: `Say/do ${dSay > 0 ? 'rose' : 'fell'} from ${prev.sayDo}% to ${last.sayDo}% in ${last.label}.`, tone: dSay > 0 ? 'good' : 'bad', weight: Math.abs(dSay) });
    const dTax = last.unplannedTax - prev.unplannedTax;
    if (Math.abs(dTax) >= 5) out.push({ text: `Unplanned work took ${last.unplannedTax}% of the hours in ${last.label} (was ${prev.unplannedTax}%).`, tone: dTax > 0 ? 'bad' : 'good', weight: Math.abs(dTax) });
    const dCarry = last.carryRate - prev.carryRate;
    if (Math.abs(dCarry) >= 10) out.push({ text: `${last.carried} planned item${last.carried === 1 ? '' : 's'} rolled over from ${last.label} (${last.carryRate}% vs ${prev.carryRate}%).`, tone: dCarry > 0 ? 'bad' : 'good', weight: Math.abs(dCarry) * 0.8 });
  }
  const f = L.flow;
  if (f.length >= 8) {
    const sum = (xs: FlowWeek[], k: 'arrived' | 'closed') => xs.reduce((t, w) => t + w[k], 0);
    const a4 = sum(f.slice(-4), 'arrived'), a8 = sum(f.slice(-8, -4), 'arrived');
    const c4 = sum(f.slice(-4), 'closed'), c8 = sum(f.slice(-8, -4), 'closed');
    if (a8 >= 5 && Math.abs(a4 - a8) / a8 >= 0.15) out.push({ text: `New work ${a4 > a8 ? 'up' : 'down'} ${Math.round(Math.abs(a4 - a8) / a8 * 100)}% over the last 4 weeks (${a4} vs ${a8}).`, tone: a4 > a8 ? 'bad' : 'good', weight: Math.abs(a4 - a8) / a8 * 60 });
    if (c8 >= 5 && Math.abs(c4 - c8) / c8 >= 0.15) out.push({ text: `Closes ${c4 > c8 ? 'up' : 'down'} ${Math.round(Math.abs(c4 - c8) / c8 * 100)}% over the last 4 weeks (${c4} vs ${c8}).`, tone: c4 > c8 ? 'good' : 'bad', weight: Math.abs(c4 - c8) / c8 * 60 });
    const o1 = f.at(-1)!.open, o4 = f.at(-5)!.open;
    if (o4 >= 5 && o1 !== o4) out.push({ text: `Open work ${o1 > o4 ? 'grew' : 'shrank'} by ${Math.abs(o1 - o4)} in a month (${o4} → ${o1}).`, tone: o1 > o4 ? 'bad' : 'good', weight: Math.abs(o1 - o4) / Math.max(1, o4) * 80 });
  }
  const pm = L.promise.filter((p) => p.of >= 3);
  if (pm.length >= 2) {
    const [a, b] = pm.slice(-2);
    if (Math.abs(b.pct - a.pct) >= 8) out.push({ text: `On-time closes ${b.pct > a.pct ? 'improved' : 'slipped'} to ${b.pct}% in ${b.month} (from ${a.pct}% in ${a.month}).`, tone: b.pct > a.pct ? 'good' : 'bad', weight: Math.abs(b.pct - a.pct) });
  }
  if (!out.length) out.push({ text: 'No big swings since the last sprint: the numbers below are steady.', tone: 'neutral', weight: 0 });
  return out.sort((a, b) => b.weight - a.weight).slice(0, 4);
}

// ---------------------------------------------------------------- insights (the things to act on)

function insights(L: Leadership): Insight[] {
  const out: Insight[] = [];
  if (L.weeksToClear === null && L.open.total > 0) {
    out.push({ tone: 'bad', title: 'The pile only grows at this pace', detail: `About ${L.pace.arrive} items arrive a week and ${L.pace.close} close for good. To clear the ${L.open.total} open items in ${L.closesNeeded.goalWeeks} weeks the team needs about ${L.closesNeeded.perWeek} closes a week, or fewer items through the door.`, action: 'Start a backlog sweep', go: 'sweep' });
  } else if (L.weeksToClear !== null && L.weeksToClear > 26) {
    out.push({ tone: 'warn', title: `About ${L.weeksToClear} weeks to clear at this pace`, detail: `Closing ${L.pace.close}/week against ${L.pace.arrive} arriving. Each extra close a week takes roughly ${Math.max(1, Math.round(L.weeksToClear - L.open.total / (L.pace.close + 1 - L.pace.arrive)))} weeks off.`, action: 'Start a backlog sweep', go: 'sweep' });
  } else if (L.weeksToClear !== null) {
    out.push({ tone: 'good', title: `On course to clear in about ${L.weeksToClear} weeks`, detail: `Closing ${L.pace.close}/week against ${L.pace.arrive} arriving.` });
  }
  if (L.aging.staleUntouched >= 5) out.push({ tone: 'warn', title: `${L.aging.staleUntouched} items are over 90 days old and untouched for a month`, detail: 'Old untouched work is often no longer needed. Asking the requester "still needed?" usually closes a third of it with no work.', action: 'Sweep the oldest', go: 'sweep' });
  const hi = L.time.byPriority.filter((p) => p.key === 'P1' || p.key === 'P2').reduce((t, p) => t + p.hours, 0);
  const lo = L.time.byPriority.filter((p) => p.key === 'P3' || p.key === 'P4').reduce((t, p) => t + p.hours, 0);
  if (hi + lo > 10 && lo > hi * 1.5) out.push({ tone: 'warn', title: 'Most hours go to low-priority work', detail: `${r1(lo)}h on P3/P4 vs ${r1(hi)}h on P1/P2 in the last 4 weeks. Check that P1/P2 work isn't waiting behind easier tickets.`, action: 'Open priorities', go: 'priorities' });
  if (L.time.total > 0 && L.time.unlinked / L.time.total > 0.3) out.push({ tone: 'warn', title: `${pct(L.time.unlinked, L.time.total)}% of logged time isn't tied to any item`, detail: 'Routine and undocumented work (certificates, releases, patching) is invisible in the numbers until it has a home. Add it as routine work so it is planned and counted.', action: 'Add routine work', go: 'routines' });
  if (L.time.total > 0 && L.time.projectShare + 10 < L.time.projectTarget) out.push({ tone: 'warn', title: `Projects get ${L.time.projectShare}% of the time (target ${L.time.projectTarget}%)`, detail: 'Support is eating project time. Protect project blocks, or lower the project commitments to what really fits.', action: 'Open capacity', go: 'capacity' });
  const done = L.sprints.filter((s) => !s.current && s.committedHours > 0);
  const sayDo = done.length ? Math.round(done.reduce((t, s) => t + s.sayDo, 0) / done.length) : undefined;
  if (sayDo !== undefined && sayDo < 70) out.push({ tone: 'warn', title: `The team finishes ${sayDo}% of what it plans`, detail: 'Plans are bigger than the room. Plan to about 80% of free hours and let people pick up more from the bin.', action: 'Open the sprint', go: 'sprint' });
  const tax = done.length ? Math.round(done.reduce((t, s) => t + s.unplannedTax, 0) / done.length) : 0;
  if (tax >= 30) out.push({ tone: 'warn', title: `Unplanned work takes ${tax}% of sprint hours`, detail: 'Hold that much back when planning (the reserve does this), and look at what keeps arriving mid-sprint: it is often a fixable root cause.' });
  for (const c of L.concentration.slice(0, 2)) out.push({ tone: c.backup ? 'warn' : 'bad', title: `${c.system} depends on ${c.owner}`, detail: `${c.share}% of its last ${c.closes} closes.${c.backup ? '' : ' No backup is named.'} Pair someone on the next few tickets.`, action: 'Open the ownership map', go: 'team' });
  if (L.carriedTwice.length) out.push({ tone: 'warn', title: `${L.carriedTwice.length} item${L.carriedTwice.length === 1 ? ' has' : 's have'} rolled through 3+ sprints`, detail: 'Work that never finishes is usually too big, blocked or not really wanted. Split it, unblock it, or drop it.' });
  if (L.waiting.n >= 5 && L.waiting.medianDays >= 7) out.push({ tone: 'warn', title: `${L.waiting.n} items waiting, typically ${L.waiting.medianDays} days`, detail: 'Waiting work looks busy but nothing moves. Chase the longest waits or close them out.' });
  const est = L.estimates.filter((e) => e.n >= 3 && e.median > e.planned * 1.5);
  if (est.length) out.push({ tone: 'warn', title: 'Some sizes run long', detail: est.map((e) => `size ${e.effort} plans ${e.planned}h, takes ~${e.median}h`).join('; ') + '. Plans built on these sizes will overrun.' });
  if (L.reopen.of >= 10 && L.reopen.rate >= 10) out.push({ tone: 'warn', title: `${L.reopen.rate}% of closed work came back`, detail: 'Re-opened work is double work. Check the close-out step for those items.' });
  return out;
}

/** Plain-text summary for email/Teams. */
export function summaryText(L: Leadership, team = 'IT Core'): string {
  const last = L.sprints.filter((s) => !s.current).at(-1);
  const lines = [
    `${team}: work status (${new Date(L.now).toLocaleDateString()})`,
    '',
    ...L.movers.map((m) => `• ${m.text}`),
    '',
    `Open work: ${L.open.total} (${L.open.support} support, ${L.open.project} project, ${L.open.backlog} in the project backlog${L.open.ungraded ? `, ${L.open.ungraded} not graded` : ''}).`,
    `Pace (12-week average): ${L.pace.arrive} arrive / ${L.pace.close} close a week. ${L.weeksToClear === null ? 'At this pace the pile does not shrink.' : `About ${L.weeksToClear} weeks to clear.`}`,
    `Age: median ${L.aging.median} days, 90% under ${L.aging.p90} days; ${L.aging.over180} items over 6 months.`,
    last ? `${last.label}: finished ${last.sayDo}% of what was planned; ${last.carried} item(s) rolled over; unplanned work ${last.unplannedTax}% of hours.` : '',
    `Coming in (a week, 12-week average): Service Desk ${L.platforms.sd.arrive} (last 4 weeks ${L.platforms.sd.arrive4}), Wrike ${L.platforms.wrike.arrive} (last 4 weeks ${L.platforms.wrike.arrive4}). Open: Service Desk ${L.platforms.sd.open}, Wrike ${L.platforms.wrike.open}.`,
    L.time.total ? `Time (4 weeks): projects ${L.time.projectShare}% of logged hours (target ${L.time.projectTarget}%).` : '',
    '',
    'To act on:',
    ...L.insights.filter((i) => i.tone !== 'good').slice(0, 5).map((i) => `• ${i.title}`),
  ];
  return lines.filter((l, k, a) => !(l === '' && a[k - 1] === '')).join('\n').trim();
}

