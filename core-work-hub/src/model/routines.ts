// Routine work and expiry dates: patching, quarterly reviews, certificate and password expiries. Each one turns
// into a ticket by itself, a set number of days before it's due, so nothing quietly expires.
import type { Bucket, HubConfig, HubState, WorkItem } from './types';
import { addDays, todayISO, validDay, TICKET_EFFORT_HOURS } from './logic';
import { supportOn } from './sprints';

export type Every = 'once' | 'week' | 'month' | 'monthday' | 'quarter' | 'year';
export interface Routine {
  id: string;
  title: string;
  kind: 'task' | 'expiry';
  every: Every;
  /** First (or only) due date, YYYY-MM-DD. */
  first: string;
  owner?: string;
  system?: string;
  bucket?: Bucket;
  /** Days before the due date that the ticket appears. */
  leadDays: number;
  notes?: string;
  /** How long it usually takes, in hours (feeds the capacity forecast and the ticket's effort). */
  hours?: number;
  /** Who gets it: one person (owner), taking turns down a list, or whoever is on support that day. */
  ownerMode?: 'fixed' | 'rotate' | 'support';
  rotate?: string[];
  /** Checklist, one step per line; it goes on every ticket. */
  steps?: string;
  /** Create the ticket in Service Desk (as whoever's hub makes it), not only in the hub. */
  sd?: boolean;
  /** Occurrences skipped on purpose (due date → why). */
  skips?: Record<string, { reason: string; by: string; ts: string }>;
}
export const EVERY_LABEL: Record<Every, string> = { once: 'Once', week: 'Every week', month: 'Every month (same date)', monthday: 'Every month (same weekday, e.g. 2nd Tuesday)', quarter: 'Every quarter', year: 'Every year' };
const ORD = ['1st', '2nd', '3rd', '4th', 'last'];
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** "Every month" for a same-weekday routine reads better as "2nd Tuesday of every month". */
export function everyLabel(r: Pick<Routine, 'every' | 'first'>): string {
  if (r.every !== 'monthday') return EVERY_LABEL[r.every].replace(/ \(.*\)$/, '');
  const d = new Date(r.first + 'T12:00:00');
  return `${ORD[Math.min(4, Math.ceil(d.getDate() / 7) - 1)]} ${WD[d.getDay()]} of every month`;
}

function step(iso: string, every: Every, n: number) {
  if (every === 'week') return addDays(iso, 7 * n);
  if (every === 'monthday') {
    // Same weekday and week of the month as the first date (the 5th week means the last one).
    const f = new Date(iso + 'T12:00:00');
    const nth = Math.ceil(f.getDate() / 7);
    const d = new Date(f.getFullYear(), f.getMonth() + n, 1, 12);
    const wd = f.getDay();
    const firstWd = 1 + ((wd - d.getDay() + 7) % 7);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    let day = firstWd + 7 * (nth - 1);
    while (day > last) day -= 7;
    d.setDate(day);
    return todayISO(d);
  }
  const d = new Date(iso + 'T12:00:00');
  const m = every === 'month' ? n : every === 'quarter' ? 3 * n : 12 * n;
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + m);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return todayISO(d);
}

/** Due dates of a routine between two dates (inclusive). */
export function occurrences(r: Routine, from: string, to: string): string[] {
  if (!validDay(r.first)) return []; // a routine saved without a real date has no due dates (and must not break the page)
  if (r.every === 'once') return r.first >= from && r.first <= to ? [r.first] : [];
  const out: string[] = [];
  for (let n = 0, d = r.first; d <= to && n < 600; n++, d = step(r.first, r.every, n)) if (d >= from) out.push(d);
  return out;
}

export const routineItemId = (r: Routine, due: string) => `rt-${r.id}-${due}`;

/** Who does this occurrence: the fixed owner, the next person in the turn list, or whoever is on support. */
export function routineOwner(cfg: HubConfig, r: Routine, due: string): string | undefined {
  if (r.ownerMode === 'support') return supportOn(cfg, due);
  if (r.ownerMode === 'rotate' && r.rotate?.length) {
    const n = r.every === 'once' ? 0 : occurrences(r, r.first, due).length - 1;
    return r.rotate[((n % r.rotate.length) + r.rotate.length) % r.rotate.length];
  }
  return r.owner;
}

/** The effort step (1-5) closest to the routine's hours. */
export function routineEffort(r: Routine): number | undefined {
  if (!r.hours || r.hours <= 0) return undefined;
  let best = 0;
  TICKET_EFFORT_HOURS.forEach((h, k) => { if (Math.abs(h - r.hours!) < Math.abs(TICKET_EFFORT_HOURS[best] - r.hours!)) best = k; });
  return best + 1;
}

/** The ticket text: notes, then the checklist. */
export function routineDescription(r: Routine): string {
  const steps = (r.steps ?? '').split('\n').map((l) => l.trim().replace(/^[-*•\d.)\s]+/, '')).filter(Boolean);
  return [
    r.notes,
    steps.length ? `Steps:\n${steps.map((l) => `☐ ${l}`).join('\n')}` : '',
    `Created automatically from Routine work (${everyLabel(r).toLowerCase()}).`,
  ].filter(Boolean).join('\n\n');
}

export interface Occurrence { routine: Routine; due: string; id: string; item?: WorkItem; opensOn: string; owner?: string; skipped?: { reason: string; by: string; ts: string } }
/** What's coming up in the next `days` days (and anything still open from before). */
export function upcoming(state: HubState, now = new Date(), days = 120): Occurrence[] {
  const today = todayISO(now);
  const out: Occurrence[] = [];
  for (const r of state.config.routines ?? []) {
    for (const due of occurrences(r, addDays(today, -60), addDays(today, days))) {
      const id = routineItemId(r, due);
      // Once its Service Desk ticket has synced in, that ticket is the one to follow.
      const own = state.items.get(id);
      const item = own?.duplicateOf ? state.items.get(own.duplicateOf) ?? own : own;
      const skipped = r.skips?.[due];
      if (due < today && (!item || item.column === 'Done' || item.sourceClosed || skipped)) continue;
      out.push({ routine: r, due, id, item, opensOn: addDays(due, -Math.max(0, r.leadDays)), owner: item?.owner ?? routineOwner(state.config, r, due), skipped });
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

/** Occurrences whose ticket should exist by now but doesn't yet. */
export const dueToCreate = (state: HubState, now = new Date()) => upcoming(state, now, 400).filter((o) => !o.item && !o.skipped && o.opensOn <= todayISO(now));

/** How the last few came out: done on or before the due date, late, or skipped. */
export function routineRecord(state: HubState, r: Routine, now = new Date(), n = 4): { due: string; result: 'on time' | 'late' | 'skipped' | 'open' }[] {
  const today = todayISO(now);
  const past = occurrences(r, addDays(today, -400), today).filter((d) => d < today).slice(-n);
  return past.map((due) => {
    if (r.skips?.[due]) return { due, result: 'skipped' as const };
    const own = state.items.get(routineItemId(r, due));
    const it = own?.duplicateOf ? state.items.get(own.duplicateOf) ?? own : own;
    if (!it || !(it.column === 'Done' || it.sourceClosed)) return { due, result: 'open' as const };
    return { due, result: (it.done ?? '').slice(0, 10) <= due ? ('on time' as const) : ('late' as const) };
  });
}
