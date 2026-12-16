// One switch for "which platform am I looking at": everything, Service Desk only, or Wrike only. It's remembered per
// PC and shared by Board, My work, Projects, Backlog and All tickets, so flipping it once flips them all.
import { useEffect, useMemo, useState } from 'react';
import type { HubState, WorkItem } from '../model/types';

export type Platform = '' | 'SD' | 'Wrike';
const KEY = 'cwh.platform';
const EVT = 'cwh-platform';
const read = (): Platform => { try { const v = localStorage.getItem(KEY); return v === 'SD' || v === 'Wrike' ? v : ''; } catch { return ''; } };

export function usePlatform(): [Platform, (p: Platform) => void] {
  const [p, setP] = useState<Platform>(read);
  useEffect(() => {
    const on = () => setP(read());
    window.addEventListener(EVT, on);
    window.addEventListener('storage', on);
    return () => { window.removeEventListener(EVT, on); window.removeEventListener('storage', on); };
  }, []);
  const set = (v: Platform) => { try { localStorage.setItem(KEY, v); } catch { /* per-view only */ } setP(v); window.dispatchEvent(new Event(EVT)); };
  return [p, set];
}

/** Service Desk = support (tickets and the hub's own items); Wrike = projects. Tasks follow their parent. */
export function onPlatform(state: HubState, i: WorkItem, p: Platform): boolean {
  if (!p) return true;
  const root = i.parent_id ? state.items.get(i.parent_id) ?? i : i;
  return p === 'Wrike' ? root.source === 'Wrike' : root.source !== 'Wrike';
}

/** The same state with only the chosen platform's items, for read-only views. */
export function usePlatformState(state: HubState): { state: HubState; platform: Platform } {
  const [p] = usePlatform();
  const filtered = useMemo(() => (p ? { ...state, items: new Map([...state.items].filter(([, i]) => onPlatform(state, i, p))) } : state), [state, p]);
  return { state: filtered, platform: p };
}

export function PlatformSwitch({ counts }: { counts?: Partial<Record<'all' | 'SD' | 'Wrike', number>> }) {
  const [p, set] = usePlatform();
  const opts: [Platform, string, keyof NonNullable<typeof counts>][] = [['', 'All work', 'all'], ['SD', 'Service Desk', 'SD'], ['Wrike', 'Wrike', 'Wrike']];
  return (
    <div className="platform-switch" role="radiogroup" aria-label="Show work from" data-testid="platform-switch">
      {opts.map(([v, label, k]) => (
        <button key={k} role="radio" aria-checked={p === v} className={p === v ? 'on' : ''} onClick={() => set(v)}>
          {label}{counts?.[k] !== undefined && <span className="n">{counts[k]}</span>}
        </button>
      ))}
    </div>
  );
}

/** Open-work counts per platform for the switch. */
export function platformCounts(state: HubState, open: (i: WorkItem) => boolean) {
  let all = 0, sd = 0, wr = 0;
  for (const i of state.items.values()) {
    if (i.stale || !open(i)) continue;
    all++;
    if (onPlatform(state, i, 'Wrike')) wr++; else sd++;
  }
  return { all, SD: sd, Wrike: wr };
}
