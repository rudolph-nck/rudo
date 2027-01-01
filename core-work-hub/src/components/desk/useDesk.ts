// Small pieces the desk's screen shares: everyone's presence (for "Where everything stands"), what this computer
// remembers (which screen is showing, manager's replies already read), and ids for nudges and escalations.
import { useCallback, useEffect, useState } from 'react';
import { useHub } from '../../store/hub';
import type { PresenceRecord } from '../../model/presence';

export const deskId = (p: 'ng' | 'es') => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Everyone's presence file, read about twice a minute. Empty where the hub has no helper for it. */
export function useDeskPresence(): Record<string, PresenceRecord | undefined> {
  const { store } = useHub();
  const api = store.presence;
  const [records, setRecords] = useState<Record<string, PresenceRecord | undefined>>({});
  useEffect(() => {
    if (!api) return;
    let alive = true;
    const read = () => void api.read().then((r) => { if (alive) setRecords(r); }, () => undefined);
    read();
    const t = setInterval(read, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [api]);
  return records;
}

export interface DeskLocal {
  /** Manager's replies to escalations already read here (ask ids). */
  seen?: string[];
}
const KEY = (me: string) => `cwh.desk.${me}`;
function load(me: string): DeskLocal {
  try { const v = JSON.parse(localStorage.getItem(KEY(me)) ?? '{}') as DeskLocal; return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
export function useDeskLocal(me: string): [DeskLocal, (patch: Partial<DeskLocal>) => void] {
  const [v, setV] = useState<DeskLocal>(() => load(me));
  const set = useCallback((patch: Partial<DeskLocal>) => {
    setV((old) => {
      const next = { ...old, ...patch, seen: (patch.seen ?? old.seen ?? []).slice(-50) };
      try { localStorage.setItem(KEY(me), JSON.stringify(next)); } catch { /* this computer only */ }
      return next;
    });
  }, [me]);
  return [v, set];
}

/** Which screen My work shows while on support: the desk, or the person's own work. Kept for this tab only. */
const MODE = (me: string) => `cwh.desk.mode.${me}`;
export function useDeskMode(me: string): ['desk' | 'mine', (m: 'desk' | 'mine') => void] {
  const [mode, setMode] = useState<'desk' | 'mine'>(() => { try { return sessionStorage.getItem(MODE(me)) === 'mine' ? 'mine' : 'desk'; } catch { return 'desk'; } });
  const set = useCallback((m: 'desk' | 'mine') => { try { sessionStorage.setItem(MODE(me), m); } catch { /* ignore */ } setMode(m); }, [me]);
  return [mode, set];
}

/** Is the person typing somewhere right now? A nudge waits rather than take the place of a box they are in. */
export function useTyping(): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const is = (e: Element | null) => !!e && (e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range'].includes((e as HTMLInputElement).type)) || (e as HTMLElement).isContentEditable);
    const f = () => setTyping(is(document.activeElement));
    const out = () => setTimeout(f, 0);
    document.addEventListener('focusin', f);
    document.addEventListener('focusout', out);
    f();
    return () => { document.removeEventListener('focusin', f); document.removeEventListener('focusout', out); };
  }, []);
  return typing;
}
