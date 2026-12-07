// Restart the connection to the hub helper (desktop icon only): the page asks the helper to start a fresh copy of
// itself, which opens a new window; if the helper isn't answering, it explains how to restart it from Windows.
import { useEffect, useState } from 'react';
import type { HubStore } from '../store/storage';
import { Icon } from './ui';

type Phase = 'idle' | 'restarting' | 'dead';
let phase: Phase = 'idle';
let detail = '';
const subs = new Set<() => void>();
const set = (p: Phase, d = '') => { phase = p; detail = d; subs.forEach((f) => f()); };

export async function restartHelper(store: HubStore) {
  if (!store.restart) return;
  set('restarting');
  try {
    await store.restart();
  } catch (e) {
    set('dead', (e as Error).message);
  }
}

export const canRestart = (store: HubStore) => store.kind === 'launcher' && !!store.restart;

export function RestartButton({ store, className = 'btn sm' }: { store: HubStore; className?: string }) {
  if (!canRestart(store)) return null;
  return (
    <button className={className} onClick={() => void restartHelper(store)}>
      <Icon name="refresh" size={16} /> Restart the connection
    </button>
  );
}

export function RestartOverlay() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((x) => x + 1);
    subs.add(f);
    return () => { subs.delete(f); };
  }, []);
  if (phase === 'idle') return null;
  return (
    <div className="restart-overlay" role="dialog" aria-modal="true" aria-labelledby="restart-h">
      <div className="restart-card">
        {phase === 'restarting' ? (
          <>
            <h2 id="restart-h">Restarting the hub…</h2>
            <p>A fresh connection is starting and the hub opens in a new Edge window in a few seconds. You can close this one.</p>
            <p className="small muted">Nothing is lost: every change is already saved in the shared folder.</p>
          </>
        ) : (
          <>
            <h2 id="restart-h">The helper isn’t answering</h2>
            <p>This window can’t restart it, so restart it from Windows:</p>
            <ol>
              <li>Open the <strong>Start menu</strong>, type <strong>Restart Core Work Hub</strong> and open it.</li>
              <li>Or double-click the <strong>Core Work Hub</strong> icon on your desktop: it replaces a stuck helper.</li>
            </ol>
            {detail && <p className="small muted">{detail}</p>}
          </>
        )}
        <button className="btn" onClick={() => set('idle')}>Close</button>
      </div>
    </div>
  );
}
