// My stats: one person's own numbers. How much they closed, how fast, how often on time, the trend, what's on
// their plate now and how their tickets stand against the communication standard. No ranking against teammates.
import { commStatus } from './comms';
import { closes, periodStart, type BadgeId, type Close } from './fun';
import { leaderboard } from './fun';
import type { HubState } from './types';

export interface WeekStat {
  week: Date;
  onTime: number;
  late: number;
}

export interface MyStats {
  closed: { week: number; month: number; year: number; lastMonth: number };
  points: { month: number; year: number };
  /** Share closed within the priority's target, last 90 days (undefined with no closes). */
  onTimePct?: number;
  /** Median calendar days from opened to closed, last 90 days. */
  medianDays?: number;
  recentCloses: number;
  p1Year: number;
  backlogYear: number;
  weekly: WeekStat[];
  bestWeek: number;
  open: { total: number; doing: number; waiting: number; pastDue: number };
  comms: { tracked: number; onTrack: number; dueSoon: number; late: number };
  badges: BadgeId[];
}

const DAY = 864e5;

function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function myStats(state: HubState, user: string, now = new Date(), weeks = 12): MyStats {
  const mine: Close[] = closes(state).filter((c) => c.user === user);
  const since = (d: Date) => mine.filter((c) => c.at >= d);
  const monthStart = periodStart('month', now);
  const lastMonthStart = new Date(monthStart.getFullYear(), monthStart.getMonth() - 1, 1);
  const year = since(periodStart('year', now));
  const month = since(monthStart);
  const recent = since(new Date(now.getTime() - 90 * DAY));

  const thisWeek = periodStart('week', now);
  const weekly: WeekStat[] = Array.from({ length: weeks }, (_, k) => {
    const from = new Date(thisWeek);
    from.setDate(from.getDate() - 7 * (weeks - 1 - k));
    const to = new Date(from);
    to.setDate(to.getDate() + 7);
    const w = mine.filter((c) => c.at >= from && c.at < to);
    return { week: from, onTime: w.filter((c) => c.onTime).length, late: w.filter((c) => !c.onTime).length };
  });

  const today = now.toISOString().slice(0, 10);
  const open = [...state.items.values()].filter((i) => i.owner === user && i.column !== 'Done' && !i.sourceClosed && !i.stale);
  const comms = { tracked: 0, onTrack: 0, dueSoon: 0, late: 0 };
  for (const i of open) {
    const s = commStatus(state, i, now);
    if (!s) continue;
    comms.tracked++;
    if (s.level === 'ok') comms.onTrack++;
    else if (s.level === 'soon') comms.dueSoon++;
    else comms.late++;
  }

  return {
    closed: { week: since(thisWeek).length, month: month.length, year: year.length, lastMonth: mine.filter((c) => c.at >= lastMonthStart && c.at < monthStart).length },
    points: { month: month.reduce((s, c) => s + c.points, 0), year: year.reduce((s, c) => s + c.points, 0) },
    onTimePct: recent.length ? Math.round((recent.filter((c) => c.onTime).length / recent.length) * 100) : undefined,
    medianDays: median(recent.map((c) => Math.max(0, (c.at.getTime() - new Date(c.item.created).getTime()) / DAY))),
    recentCloses: recent.length,
    p1Year: year.filter((c) => c.priority === 'P1').length,
    backlogYear: year.filter((c) => c.backlog).length,
    weekly,
    bestWeek: Math.max(0, ...weekly.map((w) => w.onTime + w.late)),
    open: {
      total: open.length,
      doing: open.filter((i) => i.column === 'Doing').length,
      waiting: open.filter((i) => i.column === 'Waiting' || i.column === 'On Hold').length,
      pastDue: open.filter((i) => (i.due_by && i.due_by.slice(0, 10) < today) || (i.next_update_due && i.next_update_due < today)).length,
    },
    comms,
    badges: leaderboard(state, 'year', now).find((s) => s.user === user)?.badges ?? [],
  };
}
