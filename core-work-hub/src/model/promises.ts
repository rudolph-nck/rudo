// "Are we keeping our promises?" One set of numbers, defined once, shown the same way on the Overview, Stand-up
// and the Monthly report, so the answer doesn't depend on which page you're looking at.
import { commSummary } from './comms';
import { closes } from './fun';
import { standup } from './priority';
import type { HubState } from './types';

export interface Promises {
  /** Closed in the last 30 days within the priority's resolve target. */
  closedWithin: { pct: number; of: number };
  /** Open now and past the priority's resolve target (the Stand-up "Past target" list), plus open P1s. */
  pastTarget: number;
  p1Open: number;
  /** Requester updates (communication standard) on time right now. */
  updates: { pct: number; late: number; tracked: number };
  /** Of those, still waiting on the first response and already late. */
  firstLate: number;
}

export const PROMISE_LABEL = {
  closedWithin: 'Closed within target',
  pastTarget: 'Past target now',
  updates: 'Requester updates on time',
  firstLate: 'First response late',
} as const;

export function promises(state: HubState, now = new Date()): Promises {
  const since = now.getTime() - 30 * 86400e3;
  const recent = closes(state).filter((c) => c.at.getTime() >= since && c.at.getTime() <= now.getTime());
  const on = recent.filter((c) => c.onTime).length;
  let past = 0, p1 = 0;
  try { const s = standup(state, now); past = s.past.length; p1 = s.p1.length; } catch { /* no standards set */ }
  const c = commSummary(state, now);
  return {
    closedWithin: { pct: recent.length ? Math.round((on / recent.length) * 100) : 100, of: recent.length },
    pastTarget: past,
    p1Open: p1,
    updates: { pct: c.pct, late: c.late, tracked: c.tracked },
    firstLate: c.firstOverdue,
  };
}
