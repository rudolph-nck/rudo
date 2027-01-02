// The player's clock on this computer: state in localStorage (one key per person), shared by every hub window on the
// computer through the storage event, and brought up to date from saved times on each heartbeat. Nothing here is sent
// anywhere: other people never see it run.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHub } from '../store/hub';
import { standardOf } from '../model/comms';
import {
  MIN, answerGap, away as awayClock, confirm as confirmClock, dayKey, elapsed, keep as keepClock, parseClock, pause as pauseClock,
  resume as resumeClock, roundMinutes, settle, stale as staleOf, start as startClock, sweepCrumbs, touch as touchClock, trim as trimClock,
  publicState, unconfirmedBefore, type ClockRules, type ClockState, type InterruptKind,
} from '../model/clock';

const keyFor = (me: string) => `cwh.clock.${me}`;
/** Tests can move the clock's "now" without waiting: window.__cwhClockSkew = ms to add. */
export const nowMs = () => Date.now() + (Number((globalThis as { __cwhClockSkew?: number }).__cwhClockSkew) || 0);

function read(me: string): ClockState {
  let raw: string | null = null;
  try { raw = localStorage.getItem(keyFor(me)); } catch { /* private mode: the clock lives for this page only */ }
  return parseClock(raw, nowMs());
}
function write(me: string, s: ClockState) {
  try { localStorage.setItem(keyFor(me), JSON.stringify(s)); } catch { /* private mode */ }
}

/**
 * Keep the clock's heartbeat going from anywhere in the hub (not only My work), so time on another hub page is not
 * mistaken for a closed hub. Called from the page's presence beat while the player is on. Never starts anything.
 */
export function beatClock(me: string, rules?: ClockRules) {
  const s = read(me);
  if (!s.running) return;
  const t = nowMs();
  write(me, sweepCrumbs(settle(s, t, rules), dayKey(t)));
}
/** What this person's clock may show the team: the item and one word (see publicState). Nothing else leaves this PC. */
export function clockPublic(me: string, stuck: (item: string) => boolean, current?: string) {
  return publicState(read(me), stuck, current);
}

export interface Clock {
  /** Today, as the clock sees it (a day key). Time is logged on this day. */
  day: string;
  /** What the person paused for, when they said (for the label on the player). */
  interrupted?: InterruptKind;
  /** Re-renders once a second while running (display only: the numbers come from saved times). */
  now: number;
  state: ClockState;
  running?: string;
  /** Unconfirmed ms on an item today. */
  elapsed: (item: string) => number;
  /** Minutes to offer when confirming: rounded to 5, nothing under 5. */
  minutes: (item: string) => number;
  start: (item: string) => void;
  pause: (kind?: InterruptKind) => void;
  /** Resume; tells you how long the interruption lasted. */
  resume: (item: string) => { kind: InterruptKind; ms: number; ticket: boolean } | undefined;
  /** The person confirmed today's minutes for an item (the caller logs them). */
  confirm: (item: string, day?: string) => void;
  touch: () => void;
  keep: () => void;
  trim: () => void;
  answerGap: (count: boolean) => void;
  stale?: { item: string; ms: number };
  earlier: { day: string; item: string; minutes: number }[];
}

export function useClock(): Clock {
  const { state: hub, realMe: me } = useHub();
  const rules: ClockRules | undefined = useMemo(() => {
    const c = standardOf(hub.config);
    return { hours: c.hours, holidays: c.holidays };
  }, [hub.config]);
  const [s, setS] = useState<ClockState>(() => settle(read(me), nowMs(), rules));
  const [now, setNow] = useState(nowMs);
  const ref = useRef(s);
  ref.current = s;

  /** Read the latest from storage (another window may have changed it), apply, save. */
  const apply = useCallback((f: (s: ClockState, now: number) => ClockState) => {
    const t = nowMs();
    const next = f(read(me), t);
    write(me, next);
    ref.current = next;
    setS(next);
    setNow(t);
    return next;
  }, [me]);

  // Heartbeat: keeps "seen" fresh so a gap (sleep, closed hub) can be told from work in another window, and applies
  // the end of business hours. A throttled background tab still beats about once a minute, well inside the gap limit.
  useEffect(() => {
    const beat = () => apply((x, t) => sweepCrumbs(settle(x, t, rules), dayKey(t)));
    beat();
    const h = setInterval(beat, 30_000);
    const onStorage = (e: StorageEvent) => { if (e.key === keyFor(me)) { const x = read(me); ref.current = x; setS(x); } };
    const onShow = () => { if (document.visibilityState === 'visible') beat(); };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', beat);
    return () => { clearInterval(h); window.removeEventListener('storage', onStorage); document.removeEventListener('visibilitychange', onShow); window.removeEventListener('focus', beat); };
  }, [apply, me, rules]);

  // Display tick, only while something is running.
  const running = s.running?.item;
  useEffect(() => {
    if (!running) return;
    const h = setInterval(() => setNow(nowMs()), 1000);
    return () => clearInterval(h);
  }, [running]);

  // Away set in the hub (lunch, a meeting) pauses the clock by itself.
  const awayUntil = hub.away?.[me]?.until;
  useEffect(() => {
    if (awayUntil && new Date(awayUntil).getTime() > nowMs() && ref.current.running) apply((x, t) => awayClock(x, t, rules));
  }, [awayUntil, apply, rules]);

  return useMemo<Clock>(() => ({
    now,
    day: dayKey(now),
    interrupted: s.interrupted?.kind,
    state: s,
    running,
    elapsed: (item) => elapsed(s, item, now),
    minutes: (item) => roundMinutes(elapsed(s, item, now)),
    start: (item) => { apply((x, t) => startClock(x, item, t, rules)); },
    pause: (kind) => { apply((x, t) => pauseClock(x, t, kind, rules)); },
    resume: (item) => {
      let out: { kind: InterruptKind; ms: number; ticket: boolean } | undefined;
      apply((x, t) => { const r = resumeClock(x, item, t, rules); out = r.interruption; return r.state; });
      return out;
    },
    confirm: (item, day) => { apply((x, t) => confirmClock(x, item, day ?? dayKey(t), t)); },
    touch: () => { if (nowMs() - ref.current.touched > MIN) apply((x, t) => touchClock(x, t)); },
    keep: () => { apply((x, t) => keepClock(x, t)); },
    trim: () => { apply((x, t) => trimClock(x, t)); },
    answerGap: (count) => { apply((x) => answerGap(x, count)); },
    stale: staleOf(s, now),
    earlier: unconfirmedBefore(s, dayKey(now)),
  }), [s, now, running, apply, rules]);
}
