// What the player remembers on this PC only: which item is on. None of it goes to the shared folder.
// (Whether it's running or paused is the clock's, in src/clock/useClock.ts, also on this PC only.)
import { useCallback, useEffect, useState } from 'react';
import { todayISO } from '../../model/logic';
import type { PlayerPrefs } from '../../model/player';

export interface LocalPlayer extends PlayerPrefs {
  /** The day `passed` belongs to: it starts fresh each morning. */
  day?: string;
}
const key = (me: string) => `cwh.player.${me}`;
function load(me: string): LocalPlayer {
  try {
    const p = JSON.parse(localStorage.getItem(key(me)) ?? '{}') as LocalPlayer;
    if (!p || typeof p !== 'object') return {};
    if (p.day !== todayISO()) return { pin: p.pin, tookOver: p.tookOver, day: todayISO() };
    return p;
  } catch { return {}; }
}

export function usePlayerPrefs(me: string): [LocalPlayer, (patch: Partial<LocalPlayer> | ((p: LocalPlayer) => Partial<LocalPlayer>)) => void] {
  const [prefs, setPrefs] = useState<LocalPlayer>(() => load(me));
  useEffect(() => { setPrefs(load(me)); }, [me]);
  // Another tab of mine changed it: follow.
  useEffect(() => {
    const f = (e: StorageEvent) => { if (e.key === key(me)) setPrefs(load(me)); };
    window.addEventListener('storage', f);
    return () => window.removeEventListener('storage', f);
  }, [me]);
  const update = useCallback((patch: Partial<LocalPlayer> | ((p: LocalPlayer) => Partial<LocalPlayer>)) => {
    setPrefs((old) => {
      const next = { ...old, ...(typeof patch === 'function' ? patch(old) : patch), day: todayISO() };
      try { localStorage.setItem(key(me), JSON.stringify(next)); } catch { /* private mode: it still works for this visit */ }
      return next;
    });
  }, [me]);
  return [prefs, update];
}
