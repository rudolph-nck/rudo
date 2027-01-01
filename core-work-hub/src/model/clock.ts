// The player's clock. One per person, kept on their own computer (localStorage), never in the shared folder.
// Nothing here counts ticks: every number is worked out from saved start times, so a slowed or sleeping
// page, a refresh, or a second window on the same computer all read the same answer.
//
// Time sits in `pending` (per day, per item) until the person has seen the minutes and confirmed them; only then
// does the caller write a time.log entry. There is no way to edit a logged entry afterwards, so nothing is
// logged unseen.

/** Business hours for one weekday as [start, end] minutes after local midnight. */
export type DayHours = Partial<Record<number, [number, number]>>;

export interface ClockRules {
  hours: DayHours;
  /** ISO dates with no business hours. */
  holidays: string[];
}

export type InterruptKind = 'teams' | 'walkup' | 'phone' | 'email' | 'urgent' | 'break';

export interface ClockState {
  v: 1;
  /** The item being timed and when this stretch began (ms). */
  running?: { item: string; start: number };
  /** Unconfirmed time, in ms, by local day (YYYY-MM-DD) and item. */
  pending: Record<string, Record<string, number>>;
  /** Last moment a hub window on this computer was alive (ms). A long gap means sleep or a closed hub. */
  seen: number;
  /** Last moment the person touched the clock or the player (ms). */
  touched: number;
  /** A stretch the hub wasn't watching (closed, or the computer slept): asked about once on return. */
  gap?: { item: string; from: number; to: number };
  /** Why the clock was stopped by itself, so the player can say so in one line. */
  stopped?: { item: string; why: 'away' | 'sleep' | 'eod'; at: number };
  /** What the person paused for, and when, so the length can be kept on resume. */
  interrupted?: { item: string; kind: InterruptKind; at: number };
}

export const MIN = 60_000;
/** No heartbeat for this long while running = the hub was closed or the computer slept. */
export const GAP_AFTER = 5 * MIN;
/** "Still on this?" after this long without a touch. */
export const STALE_AFTER = 120 * MIN;
/** An interruption longer than this should become a ticket. */
export const TICKET_AFTER = 15 * MIN;

export const emptyClock = (now: number): ClockState => ({ v: 1, pending: {}, seen: now, touched: now });

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const midnightAfter = (ms: number) => { const d = new Date(ms); d.setHours(24, 0, 0, 0); return d.getTime(); };

/** When business hours end on the day of `ms`, or undefined on a day with none (weekend, holiday). */
export function endOfBusiness(rules: ClockRules | undefined, ms: number): number | undefined {
  if (!rules) return undefined;
  const d = new Date(ms);
  if (rules.holidays.includes(dayKey(ms))) return undefined;
  const h = rules.hours[d.getDay()];
  if (!h) return undefined;
  const end = new Date(ms);
  end.setHours(0, h[1], 0, 0);
  return end.getTime();
}

/** Add a stretch to pending, each day's part on its own day. */
function add(pending: ClockState['pending'], item: string, from: number, to: number): ClockState['pending'] {
  if (!(to > from)) return pending;
  const out: ClockState['pending'] = { ...pending };
  let a = from;
  while (a < to) {
    const b = Math.min(to, midnightAfter(a));
    const k = dayKey(a);
    out[k] = { ...(out[k] ?? {}), [item]: (out[k]?.[item] ?? 0) + (b - a) };
    a = b;
  }
  return out;
}

/** Stop the running stretch at `at`, keeping its time. */
function bank(s: ClockState, at: number): ClockState {
  if (!s.running) return s;
  const { item, start } = s.running;
  const next: ClockState = { ...s, pending: add(s.pending, item, start, Math.max(start, at)) };
  delete next.running;
  return next;
}

/**
 * Bring the state up to `now`: called on load, on every heartbeat and before any action. Handles a gap (hub closed or the
 * computer asleep) and the end of business hours. Never adds time the hub didn't see.
 */
export function settle(s: ClockState, now: number, rules?: ClockRules): ClockState {
  let out = s;
  if (out.running) {
    const { item, start } = out.running;
    if (now - out.seen > GAP_AFTER) {
      // Nobody was watching since `seen`: keep time up to then, and ask once about the rest.
      const from = Math.max(start, out.seen);
      out = bank(out, from);
      out = { ...out, gap: { item, from, to: now }, stopped: { item, why: 'sleep', at: from } };
    } else {
      const eod = endOfBusiness(rules, start);
      // Started inside business hours and the day has ended since: stop at the end of the day.
      if (eod !== undefined && start < eod && now >= eod) {
        out = bank(out, eod);
        out = { ...out, stopped: { item, why: 'eod', at: eod } };
      }
    }
  }
  return { ...out, seen: now };
}

/** Start or resume an item. Whatever was running stops and keeps its time (one clock per person). */
export function start(s: ClockState, item: string, now: number, rules?: ClockRules): ClockState {
  let out = bank(settle(s, now, rules), now);
  out = { ...out, running: { item, start: now }, touched: now };
  delete out.stopped;
  if (out.gap?.item === item) delete out.gap;
  return out;
}

/** Pause. `kind` is what came up, if the person said. */
export function pause(s: ClockState, now: number, kind?: InterruptKind, rules?: ClockRules): ClockState {
  const settled = settle(s, now, rules);
  const item = settled.running?.item;
  const out: ClockState = { ...bank(settled, now), touched: now };
  if (item && kind) out.interrupted = { item, kind, at: now };
  else delete out.interrupted;
  return out;
}

/** Away was set (lunch, a meeting): pause and say why. */
export function away(s: ClockState, now: number, rules?: ClockRules): ClockState {
  const settled = settle(s, now, rules);
  if (!settled.running) return settled;
  const item = settled.running.item;
  return { ...bank(settled, now), stopped: { item, why: 'away', at: now } };
}

/** Resume after a pause. Returns how long the interruption lasted, so it can be kept and, past 15 minutes, become a ticket. */
export function resume(s: ClockState, item: string, now: number, rules?: ClockRules): { state: ClockState; interruption?: { kind: InterruptKind; ms: number; ticket: boolean } } {
  const i = s.interrupted;
  const state = start(s, item, now, rules);
  delete state.interrupted;
  if (!i || i.kind === 'break') return { state };
  const ms = Math.max(0, now - i.at);
  return { state, interruption: { kind: i.kind, ms, ticket: ms > TICKET_AFTER } };
}

/** "Away 40 minutes. Count it?" Yes adds the gap to the item (each day's part on its own day); no forgets it. */
export function answerGap(s: ClockState, count: boolean): ClockState {
  if (!s.gap) return s;
  const out: ClockState = { ...s, pending: count ? add(s.pending, s.gap.item, s.gap.from, s.gap.to) : s.pending };
  delete out.gap;
  return out;
}

/** The person is still here (any use of the player). */
export const touch = (s: ClockState, now: number): ClockState => ({ ...s, touched: now });

/** Running for over two hours without a touch: one soft line, never a pop-up. */
export function stale(s: ClockState, now: number): { item: string; ms: number } | undefined {
  if (!s.running || now - s.touched < STALE_AFTER) return undefined;
  return { item: s.running.item, ms: now - s.running.start };
}

/** Keep: it was real work. */
export const keep = touch;

/** Trim: drop everything since the last touch and stop. */
export function trim(s: ClockState, now: number): ClockState {
  if (!s.running) return s;
  const at = Math.max(s.running.start, s.touched);
  return { ...bank(s, at), touched: now };
}

/** Unconfirmed time on an item for one day, including the running stretch. */
export function elapsed(s: ClockState, item: string, now: number, day = dayKey(now)): number {
  let ms = s.pending[day]?.[item] ?? 0;
  if (s.running?.item === item) {
    const from = Math.max(s.running.start, new Date(`${day}T00:00:00`).getTime());
    const to = Math.min(now, midnightAfter(from));
    if (dayKey(from) === day && to > from) ms += to - from;
  }
  return ms;
}

/** Minutes to offer for logging: rounded to 5, and nothing under 5. */
export function roundMinutes(ms: number): number {
  const m = ms / MIN;
  if (m < 5) return 0;
  return Math.round(m / 5) * 5;
}

/** The person confirmed (or zeroed) an item's time for a day: forget it here. The caller logs what they confirmed. */
export function confirm(s: ClockState, item: string, day: string, now: number): ClockState {
  let out = s;
  // Confirming the item that is running banks the stretch first, so the minutes just shown are the minutes cleared.
  if (out.running?.item === item) {
    out = bank(out, now);
  }
  const d = { ...(out.pending[day] ?? {}) };
  delete d[item];
  const pending = { ...out.pending };
  if (Object.keys(d).length) pending[day] = d;
  else delete pending[day];
  return { ...out, pending, touched: now };
}

/** Time from earlier days that was never confirmed: asked about first, in one line. */
export function unconfirmedBefore(s: ClockState, today: string): { day: string; item: string; minutes: number }[] {
  return Object.keys(s.pending)
    .filter((d) => d < today)
    .sort()
    .flatMap((day) => Object.entries(s.pending[day]).map(([item, ms]) => ({ day, item, minutes: roundMinutes(ms) })));
}

/** Forget unconfirmed crumbs under 5 minutes from earlier days, which would never be offered. */
export function sweepCrumbs(s: ClockState, today: string): ClockState {
  const pending: ClockState['pending'] = {};
  for (const [day, items] of Object.entries(s.pending)) {
    const kept = Object.fromEntries(Object.entries(items).filter(([, ms]) => day >= today || roundMinutes(ms) > 0));
    if (Object.keys(kept).length) pending[day] = kept;
  }
  return { ...s, pending };
}

/** What the rest of the team may see about this person's clock: the item and one word. Never minutes, never a reason. */
export function publicState(s: ClockState, stuck: (item: string) => boolean, current?: string): { item: string; state: 'on' | 'paused' | 'stuck' } | undefined {
  const item = s.running?.item ?? current;
  if (!item) return undefined;
  return { item, state: stuck(item) ? 'stuck' : s.running ? 'on' : 'paused' };
}

/** Read what was saved, tolerating anything odd in storage. */
export function parseClock(raw: string | null, now: number): ClockState {
  try {
    const o = JSON.parse(raw ?? '') as ClockState;
    if (o && o.v === 1 && typeof o.pending === 'object' && o.pending) {
      return { ...o, seen: Number(o.seen) || now, touched: Number(o.touched) || now };
    }
  } catch { /* fall through */ }
  return emptyClock(now);
}

export const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = pad(s % 60);
  return h ? `${h}:${pad(m)}:${x}` : `${m}:${x}`;
};
export const fmtSpan = (ms: number) => {
  const m = Math.round(ms / MIN);
  return m >= 60 ? `${Math.floor(m / 60)}h ${pad(m % 60)}m` : `${m} minutes`;
};
