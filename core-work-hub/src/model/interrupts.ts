// The team's interruptions: who gets interrupted, how (Teams, walk-up, phone, email), by whom, and when.
// Built from the one-click tally on My work plus the optional remark (a person on the hub, a department, a note).
import { analysts, findPerson } from './logic';
import { periodStart } from './fun';
import { INTERRUPT_LABEL, type HubState, type Interrupt, type InterruptKind } from './types';

export type InterruptPeriod = 'week' | '30d' | '90d';
export const INTERRUPT_KINDS = Object.keys(INTERRUPT_LABEL) as InterruptKind[];

export interface InterruptPerson { user: string; total: number; byKind: Record<InterruptKind, number>; perDay: number; withRemark: number }

const zero = () => Object.fromEntries(INTERRUPT_KINDS.map((k) => [k, 0])) as Record<InterruptKind, number>;

/** Weekdays from `from` up to and including `to` (at least 1). */
export function workdays(from: Date, to: Date) {
  let n = 0;
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  while (d <= to) {
    const g = d.getDay();
    if (g !== 0 && g !== 6) n++;
    d.setDate(d.getDate() + 1);
  }
  return Math.max(1, n);
}

export function periodFrom(p: InterruptPeriod, now: Date) {
  if (p === 'week') return periodStart('week', now);
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (p === '30d' ? 29 : 89));
  return d;
}

/** Where it came from, as one label: a hub person's name, a department, or "Not said". */
export function sourceLabel(state: HubState, x: Interrupt) {
  if (x.who) {
    const p = findPerson(state.config, x.who);
    return p ? `${p.name}${p.role === 'manager' ? ' (manager)' : p.role === 'viewer' ? ' (leadership)' : ''}` : x.who;
  }
  return x.dept?.trim() || 'Not said';
}

export function interruptReport(state: HubState, period: InterruptPeriod, now = new Date(), weeks = 12) {
  const from = periodFrom(period, now);
  const all = state.interrupts ?? [];
  const inRange = all.filter((x) => { const t = new Date(x.ts); return t >= from && t <= now; });
  const days = workdays(from, now);

  const people = new Map<string, InterruptPerson>();
  for (const a of analysts(state.config)) people.set(a.username, { user: a.username, total: 0, byKind: zero(), perDay: 0, withRemark: 0 });
  const byKind = zero();
  const sources = new Map<string, { label: string; count: number; kinds: Record<InterruptKind, number> }>();
  const byHour = Array.from({ length: 24 }, () => 0);
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const x of inRange) {
    const p = people.get(x.user) ?? { user: x.user, total: 0, byKind: zero(), perDay: 0, withRemark: 0 };
    p.total++;
    p.byKind[x.kind]++;
    if (x.who || x.dept || x.note) p.withRemark++;
    people.set(x.user, p);
    byKind[x.kind]++;
    const label = sourceLabel(state, x);
    const s = sources.get(label) ?? { label, count: 0, kinds: zero() };
    s.count++;
    s.kinds[x.kind]++;
    sources.set(label, s);
    const t = new Date(x.ts);
    byHour[t.getHours()]++;
    byWeekday[t.getDay()]++;
  }
  const rows = [...people.values()].map((p) => ({ ...p, perDay: Math.round((p.total / days) * 10) / 10 }))
    .sort((a, b) => b.total - a.total || (findPerson(state.config, a.user)?.name ?? a.user).localeCompare(findPerson(state.config, b.user)?.name ?? b.user));

  // Team per week, oldest first, for the trend (independent of the period picked).
  const thisWeek = periodStart('week', now);
  const weekly = Array.from({ length: weeks }, (_, k) => {
    const start = new Date(thisWeek);
    start.setDate(start.getDate() - (weeks - 1 - k) * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const kinds = zero();
    for (const x of all) { const t = new Date(x.ts); if (t >= start && t < end) kinds[x.kind]++; }
    return { start, kinds, total: INTERRUPT_KINDS.reduce((a, k) => a + kinds[k], 0) };
  });

  const total = inRange.length;
  const topKind = INTERRUPT_KINDS.reduce<InterruptKind | undefined>((best, k) => (byKind[k] > (best ? byKind[best] : 0) ? k : best), undefined);
  const named = [...sources.values()].filter((s) => s.label !== 'Not said').sort((a, b) => b.count - a.count);
  const notSaid = sources.get('Not said')?.count ?? 0;
  const remarks = inRange.filter((x) => x.who || x.dept || x.note).sort((a, b) => b.ts.localeCompare(a.ts));
  return { from, days, total, byKind, topKind, people: rows, sources: named, notSaid, byHour, byWeekday, weekly, remarks };
}

// ---------------------------------------------------------------- how long they took (the "listView" switch)

export interface InterruptTime { user: string; minutes: number; timed: number; count: number; byKind: Record<InterruptKind, number> }
/** Minutes are for the manager and for the person themselves. Teammates (and leadership viewers) see counts only. */
export const canSeeInterruptTime = (state: HubState, viewer: string, user: string) => viewer === user || findPerson(state.config, viewer)?.role === 'manager';
/**
 * Time lost to interruptions per person and kind, for the period: only the rows this viewer may see, and only people
 * with at least one interruption. Interruptions that were never timed count in `count`, never as a guess in minutes.
 */
export function interruptTime(state: HubState, viewer: string, period: InterruptPeriod, now = new Date()): InterruptTime[] {
  const from = periodFrom(period, now);
  const rows = new Map<string, InterruptTime>();
  for (const x of state.interrupts ?? []) {
    const t = new Date(x.ts);
    if (t < from || t > now || !canSeeInterruptTime(state, viewer, x.user)) continue;
    const r = rows.get(x.user) ?? { user: x.user, minutes: 0, timed: 0, count: 0, byKind: zero() };
    r.count++;
    if (typeof x.minutes === 'number') { r.minutes += x.minutes; r.timed++; r.byKind[x.kind] += x.minutes; }
    rows.set(x.user, r);
  }
  return [...rows.values()].sort((a, b) => b.minutes - a.minutes || (findPerson(state.config, a.user)?.name ?? a.user).localeCompare(findPerson(state.config, b.user)?.name ?? b.user));
}
