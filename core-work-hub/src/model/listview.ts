// My work as a list with the timer (the "listView" switch): the same queue, clock and rules as the player, shown as
// rows. Pure, so it's unit-tested. Nothing here decides order or limits: that stays with playerView().
import { minutesToday, tallyKind, timeBucketFor, type PauseReason, type PlayerView } from './player';
import type { MyItem } from './mywork';
import { TIME_BUCKETS, type HubState, type Interrupt, type TimeBucket } from './types';

// ---------------------------------------------------------------- the person's choice (this computer only)

export type WorkView = 'player' | 'list';
export const workViewKey = (user: string) => `cwh.mywork.view.${user}`;
/** Anything but a saved "list" is the player. */
export const parseWorkView = (raw: unknown): WorkView => (raw === 'list' ? 'list' : 'player');

// ---------------------------------------------------------------- the clock bar

/**
 * What the bar at the top says. `timing`: the clock is running on the item. `paused`: the person paused it (or the
 * hub did, and said why). `urgent`: a P1 or forced priority took over and hasn't been started. `other`: the clock is
 * on something that isn't the current item (another window moved it). `idle`: nothing is being timed.
 */
export type BarMode = 'timing' | 'paused' | 'urgent' | 'other' | 'idle';
export interface BarFacts {
  /** The item the clock is running on. */
  running?: string;
  /** The current item (playerView().current) and whether it is in progress. */
  current?: string;
  started: boolean;
  takeover: boolean;
  /** The item the person chose (this computer only). */
  pin?: string;
  /** The item a pause-with-a-reason is for, and the item the hub stopped by itself (away, end of day, sleep). */
  interrupted?: string;
  stopped?: string;
  /** Unconfirmed time on the current item today, in ms. */
  elapsed: number;
}
export function barMode(f: BarFacts): BarMode {
  if (f.running && f.running !== f.current) return 'other';
  if (!f.current) return 'idle';
  if (f.running === f.current) return 'timing';
  if (!f.started) return f.takeover ? 'urgent' : 'idle';
  if (f.interrupted === f.current || f.stopped === f.current || (f.pin === f.current && f.elapsed > 0)) return 'paused';
  return 'idle';
}

// ---------------------------------------------------------------- sections

export const FIRST_SCREEN = 5;
const byRank = (a: MyItem, b: MyItem) => (a.item.rank ?? 1e9) - (b.item.rank ?? 1e9) || a.item.created.localeCompare(b.item.created) || a.item.id.localeCompare(b.item.id);
/** In progress (in a steady order, so rows don't move when the clock does) and Up next (the player's own order). */
export function listSections(v: Pick<PlayerView, 'current' | 'started' | 'also' | 'upNext'>): { doing: MyItem[]; next: MyItem[] } {
  const doing = [...(v.current && v.started ? [v.current] : []), ...v.also].sort(byRank);
  const next = [...(v.current && !v.started ? [v.current] : []), ...v.upNext];
  return { doing, next };
}

// ---------------------------------------------------------------- time

/** "1h 05m": minutes as the list shows them. */
export const fmtHm = (minutes: number) => { const m = Math.max(0, Math.round(minutes)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

/** Time on one item today: what is logged in the hub plus what is still on this computer's clock (whole minutes). */
export const rowMinutes = (state: HubState, me: string, itemId: string, day: string, clockMs: number) => minutesToday(state, me, itemId, day) + Math.floor(Math.max(0, clockMs) / 60000);

export interface DaySplit {
  /** Logged plus still on the clock, in minutes. */
  total: number;
  logged: number;
  onClock: number;
  /** By the hub's own time buckets. The three everyday ones are always there; the others only when they have time. */
  rows: { key: TimeBucket; label: string; minutes: number }[];
  interruptions: { count: number; timed: number; minutes: number };
}
const ALWAYS: TimeBucket[] = ['owner_tickets', 'projects', 'maintenance'];
const ORDER: TimeBucket[] = ['owner_tickets', 'projects', 'maintenance', 'dispatch', 'documentation'];

/**
 * Where today went for one person: their logged time for `day` by bucket, plus the unconfirmed time on this
 * computer's clock (`clock`: ms by item id, the running stretch included), put in the bucket the hub would log it to.
 */
export function whereTodayWent(state: HubState, me: string, day: string, clock: Record<string, number>, onSupport: boolean): DaySplit {
  const by = Object.fromEntries(ORDER.map((k) => [k, 0])) as Record<TimeBucket, number>;
  let logged = 0;
  for (const t of state.time) {
    if (t.user !== me || t.date !== day) continue;
    const m = t.hours * 60;
    by[t.bucket] = (by[t.bucket] ?? 0) + m;
    logged += m;
  }
  let onClock = 0;
  for (const [id, ms] of Object.entries(clock)) {
    if (!(ms > 0)) continue;
    const m = ms / 60000;
    by[timeBucketFor(state.items.get(id), onSupport)] += m;
    onClock += m;
  }
  const rows = ORDER.filter((k) => ALWAYS.includes(k) || Math.round(by[k]) > 0).map((k) => ({ key: k, label: TIME_BUCKETS.find((b) => b.key === k)?.label ?? k, minutes: Math.round(by[k]) }));
  const mine = (state.interrupts ?? []).filter((x) => x.user === me && localDay(x.ts) === day);
  const timedOnes = mine.filter((x) => typeof x.minutes === 'number');
  return {
    total: rows.reduce((s, r) => s + r.minutes, 0), logged: Math.round(logged), onClock: Math.floor(onClock), rows,
    interruptions: { count: mine.length, timed: timedOnes.length, minutes: timedOnes.reduce((s, x) => s + (x.minutes ?? 0), 0) },
  };
}
const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (ts: string) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// ---------------------------------------------------------------- how long an interruption took

export const INTERRUPT_MAX_MINUTES = 480;
/**
 * The event that saves how long an interruption took, or nothing. Only for the four tallied kinds (not a break, not
 * an urgent ticket), only when the pause that is ending is the one that was tallied, and only for 1 to 480 whole
 * minutes: under half a minute or over a working day is not saved rather than guessed. The remark already on the
 * entry is repeated, because an older open tab rewrites the remark from every note it reads.
 */
export function interruptionTime(
  mine: Interrupt[], me: string, paused: { id: string; item: string } | undefined, item: string, kind: PauseReason | undefined, ms: number,
): { type: 'interrupt.note'; data: { id: string; minutes: number; who?: string; dept?: string; note?: string } } | undefined {
  if (!paused || paused.item !== item || !tallyKind(kind)) return undefined;
  const minutes = Math.round(ms / 60000);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > INTERRUPT_MAX_MINUTES) return undefined;
  const x = mine.find((y) => y.id === paused.id && y.user === me);
  if (!x) return undefined;
  return { type: 'interrupt.note', data: { id: paused.id, minutes, ...(x.who ? { who: x.who } : {}), ...(x.dept ? { dept: x.dept } : {}), ...(x.note ? { note: x.note } : {}) } };
}
