// The small player that stays (the "miniStay" switch). Mounted once, around the hub's pages: it owns the small
// window, and while My work is not on screen it keeps the player running behind it, drawing only the small window.
// So there is still one clock and one set of actions: the player's own.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useHub } from '../../store/hub';
import { isOn } from '../../model/features';
import type { PendingSheet } from '../../model/ministay';
import { ErrorBoundary } from '../ErrorBoundary';
import { Player } from '../../views/Player';
import { useMini } from './Mini';
import { MiniStayCtx, type SharedMini } from './miniShared';
import '../../calm/ministay.css';

export function MiniStayProvider({ children }: { children: ReactNode }) {
  const { state } = useHub();
  const on = isOn(state.config, 'player') && isOn(state.config, 'miniStay');
  const mini = useMini();
  const [pages, setPages] = useState(0);
  const pending = useRef<PendingSheet | null>(null);
  const attach = useCallback(() => { setPages((n) => n + 1); return () => setPages((n) => Math.max(0, n - 1)); }, []);
  // Switched off while it was open: it goes back to how it was.
  const close = mini.close;
  useEffect(() => { if (!on) close(); }, [on, close]);
  const value = useMemo<SharedMini | null>(() => (on ? { mini, attach, pending } : null), [on, mini, attach]);
  return (
    <MiniStayCtx.Provider value={value}>
      {children}
      {on && mini.win && pages === 0 && <ErrorBoundary fallback={null}><Player rest={null} headless /></ErrorBoundary>}
    </MiniStayCtx.Provider>
  );
}
