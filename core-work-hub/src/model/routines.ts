// Routine work and expiry dates: patching, quarterly reviews, certificate and password expiries. Each one turns
// into a ticket by itself, a set number of days before it's due, so nothing quietly expires.
import type { Bucket, HubState, WorkItem } from './types';
import { addDays, todayISO } from './logic';

export type Every = 'once' | 'week' | 'month' | 'quarter' | 'year';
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
}
export const EVERY_LABEL: Record<Every, string> = { once: 'Once', week: 'Every week', month: 'Every month', quarter: 'Every quarter', year: 'Every year' };

function step(iso: string, every: Every, n: number) {
  if (every === 'week') return addDays(iso, 7 * n);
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
  if (r.every === 'once') return r.first >= from && r.first <= to ? [r.first] : [];
  const out: string[] = [];
  for (let n = 0, d = r.first; d <= to && n < 600; n++, d = step(r.first, r.every, n)) if (d >= from) out.push(d);
  return out;
}

export const routineItemId = (r: Routine, due: string) => `rt-${r.id}-${due}`;

export interface Occurrence { routine: Routine; due: string; id: string; item?: WorkItem; opensOn: string }
/** What's coming up in the next `days` days (and anything still open from before). */
export function upcoming(state: HubState, now = new Date(), days = 120): Occurrence[] {
  const today = todayISO(now);
  const out: Occurrence[] = [];
  for (const r of state.config.routines ?? []) {
    for (const due of occurrences(r, addDays(today, -60), addDays(today, days))) {
      const id = routineItemId(r, due);
      const item = state.items.get(id);
      if (due < today && (!item || item.column === 'Done' || item.sourceClosed)) continue;
      out.push({ routine: r, due, id, item, opensOn: addDays(due, -Math.max(0, r.leadDays)) });
    }
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

/** Occurrences whose ticket should exist by now but doesn't yet. */
export const dueToCreate = (state: HubState, now = new Date()) => upcoming(state, now, 400).filter((o) => !o.item && o.opensOn <= todayISO(now));
