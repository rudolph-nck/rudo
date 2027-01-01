// Presence for the whole page: notices whether you're using the hub, writes your presence file about once a minute
// (and at once when something changes), and reads everyone else's every 30 seconds.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useHub } from './hub';
import type { HubState } from '../model/types';
import { isOn } from '../model/features';
import { standardOf } from '../model/comms';
import { beatClock, clockPublic } from '../clock/useClock';
import { IDLE_MS, presenceOf, type Activity, type ManualStatus, type PersonPresence, type PresenceRecord } from '../model/presence';

interface PresenceCtx {
  /** username → what to show. Everyone in the config, whether or not they've opened the hub. */
  people: Record<string, PersonPresence>;
  /** Your own manual status and message. */
  mine: { manual?: ManualStatus; note?: string; until?: string };
  setMine: (m: { manual?: ManualStatus; note?: string; until?: string }) => Promise<void>;
  supported: boolean;
}

const Ctx = createContext<PresenceCtx>({ people: {}, mine: {}, setMine: async () => {}, supported: false });
export const usePresence = () => useContext(Ctx);

const BEAT_MS = 60_000;
const READ_MS = 30_000;

export function PresenceProvider({ children }: { children: ReactNode }) {
  const { store, realMe, state } = useHub();
  const api = store.presence;
  const [records, setRecords] = useState<Record<string, PresenceRecord>>({});
  const [mine, setMineState] = useState<PresenceCtx['mine']>({});
  const [now, setNow] = useState(() => new Date());
  const lastInput = useRef(Date.now());
  const sent = useRef<{ activity?: Activity; at: number; key?: string }>({ at: 0 });
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const loaded = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const playerOn = isOn(state.config, 'player');
  const nowPlaying = useRef<(() => { item?: string; state?: 'on' | 'paused' | 'stuck' } | undefined) | undefined>(undefined);
  nowPlaying.current = playerOn ? () => playerNow(stateRef.current, realMe) : undefined;
  // The player's clock keeps its heartbeat on every hub page, so time spent on the Board isn't read as a closed hub.
  useEffect(() => {
    if (!playerOn) return;
    const c = standardOf(stateRef.current.config);
    const f = () => beatClock(realMe, { hours: c.hours, holidays: c.holidays });
    const t = setInterval(f, 30_000);
    return () => clearInterval(t);
  }, [playerOn, realMe]);

  const activity = (): Activity => (document.visibilityState === 'hidden' ? 'hidden' : Date.now() - lastInput.current > IDLE_MS ? 'idle' : 'active');

  const read = useCallback(async () => {
    if (!api) return;
    try {
      const r = await api.read();
      setRecords(r);
      setNow(new Date());
      // Pick up your own manual status from last time (or another PC) once, at start.
      if (!loaded.current) {
        loaded.current = true;
        const own = r[realMe];
        if (own) setMineState({ manual: own.manual, note: own.note, until: own.until });
      }
    } catch { /* the helper may be restarting: try again next time */ }
  }, [api, realMe]);

  const beat = useCallback(async (force = false, leaving = false) => {
    if (!api || !loaded.current) return;
    const a: Activity = leaving ? 'closed' : activity();
    // The player (when its switch is on): which item is on, and On it / Paused / Stuck. Never minutes, never why.
    const m = { ...mineRef.current, ...(nowPlaying.current?.() ?? {}) };
    const key = JSON.stringify(m);
    if (!force && a === sent.current.activity && key === sent.current.key && Date.now() - sent.current.at < BEAT_MS - 2000) return;
    sent.current = { activity: a, at: Date.now(), key };
    try { await api.write(realMe, { activity: a, ...m }, leaving); } catch { /* next beat */ }
  }, [api, realMe]);

  useEffect(() => {
    if (!api) return;
    let alive = true;
    void read().then(() => (alive ? beat(true) : undefined)).then(() => (alive ? read() : undefined));
    const onInput = () => {
      const was = Date.now() - lastInput.current > IDLE_MS;
      lastInput.current = Date.now();
      if (was) void beat(true); // back from Away: say so now
    };
    const onVis = () => void beat(true);
    const onLeave = () => void beat(true, true);
    const evs = ['pointerdown', 'keydown', 'wheel', 'mousemove', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, onInput, { passive: true }));
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onLeave);
    const t1 = setInterval(() => void beat(), 15_000);
    const t2 = setInterval(() => void read(), READ_MS);
    return () => {
      alive = false;
      evs.forEach((e) => window.removeEventListener(e, onInput));
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onLeave);
      clearInterval(t1);
      clearInterval(t2);
    };
  }, [api, read, beat]);

  const setMine = useCallback(async (m: PresenceCtx['mine']) => {
    setMineState(m);
    mineRef.current = m;
    await beat(true);
    await read();
  }, [beat, read]);

  const people = useMemo(() => {
    const out: Record<string, PersonPresence> = {};
    for (const p of state.config.people) out[p.username] = presenceOf(state.config, p.username, records[p.username], now);
    return out;
  }, [records, now, state.config]);

  return <Ctx.Provider value={{ people, mine, setMine, supported: !!api }}>{children}</Ctx.Provider>;
}

/** What the team may see of my player: the item that's on and one word. Read from this PC's own clock and pin. */
function playerNow(state: HubState, me: string): { item?: string; state?: 'on' | 'paused' | 'stuck' } | undefined {
  let pin: string | undefined;
  try { pin = (JSON.parse(localStorage.getItem(`cwh.player.${me}`) ?? '{}') as { pin?: string }).pin; } catch { /* nothing chosen */ }
  const open = (id?: string) => { const i = id ? state.items.get(id) : undefined; return i && i.column !== 'Done' ? i : undefined; };
  return clockPublic(me, (id) => { const i = state.items.get(id); return !!i && (!!i.wait || i.column === 'Waiting' || i.column === 'On Hold'); }, open(pin)?.id);
}

/** The coloured dot, with a label for screen readers. */
export function PresenceDot({ p, size = 10 }: { p?: PersonPresence; size?: number }) {
  if (!p) return null;
  return <span className={`pres-dot pres-${p.shown}`} style={{ width: size, height: size }} role="img" aria-label={p.label} title={`${p.label}${p.note ? ` · ${p.note}` : ''} (${p.why})`} />;
}
