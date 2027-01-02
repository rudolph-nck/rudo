// The mini player: a small window that stays on top of other apps (Edge's Document Picture-in-Picture), with the
// title, the clock, Pause / Resume, Done and Stuck. It only opens from a click on "Pop out", and it closes with the hub
// tab. Where the browser or a company policy doesn't offer it, the button isn't shown and everything else works as before.
//
// The small window has no code of its own: the hub draws into it (a React portal), so it is always the same item, the
// same clock and the same buttons as the hub tab. The time is worked out from the saved start time each second, with
// the small window's own timer (a visible window's timers aren't slowed down the way a background tab's are).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { elapsed, fmtClock, type ClockState } from '../../model/clock';
import { sinceLine } from '../../model/ministay';

interface PipApi { requestWindow: (o?: { width?: number; height?: number }) => Promise<Window>; window?: Window | null }
const pipApi = (): PipApi | undefined => {
  const a = (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
  return a && typeof a.requestWindow === 'function' ? a : undefined;
};
const nowMs = () => Date.now() + (Number((globalThis as { __cwhClockSkew?: number }).__cwhClockSkew) || 0);

const SMALL = { width: 340, height: 210 };
const TALL = { width: 440, height: 640 };

/** Bring the hub's own styles into the small window: the build is one file, so its <style> elements are all there is. */
function copyStyles(w: Window) {
  const doc = w.document;
  for (const el of Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))) doc.head.appendChild(el.cloneNode(true));
  for (const a of Array.from(document.documentElement.attributes)) doc.documentElement.setAttribute(a.name, a.value);
  doc.title = 'Now working on';
  doc.body.className = 'pl-mini-body';
}

export interface Mini {
  /** The browser offers it and hasn't refused it: show the Pop out button. */
  supported: boolean;
  /** The small window, while it's open. */
  win: Window | null;
  /** `quiet`: opened by Start rather than by Pop out. If the browser says no, nothing changes and nothing is shown. */
  open: (quiet?: boolean) => Promise<void>;
  close: () => void;
  /** Ask the browser to bring the hub tab forward. Resolves to whether it has the focus a moment later. */
  focusHub: () => Promise<boolean>;
  /** Make room for a sheet in the small window, or go back to the small size. The browser may say no; that's fine. */
  resize: (tall: boolean) => void;
}

export function useMini(): Mini {
  const [win, setWin] = useState<Window | null>(null);
  const [blocked, setBlocked] = useState(false);
  const ref = useRef<Window | null>(null);
  ref.current = win;

  const open = useCallback(async (quiet?: boolean) => {
    const api = pipApi();
    if (!api || ref.current) return;
    try {
      const w = await api.requestWindow(SMALL);
      copyStyles(w);
      // Closed by the person, or along with the hub tab.
      w.addEventListener('pagehide', () => setWin((cur) => (cur === w ? null : cur)));
      setWin(w);
    } catch {
      if (quiet !== true) setBlocked(true); // a policy or the browser said no: the button goes away and nothing else changes
    }
  }, []);
  const close = useCallback(() => { try { ref.current?.close(); } catch { /* already gone */ } setWin(null); }, []);
  // Leaving the player (another hub page) closes it: it can't show anything without the player behind it.
  useEffect(() => () => { try { ref.current?.close(); } catch { /* already gone */ } }, []);

  const focusHub = useCallback(() => new Promise<boolean>((done) => {
    try { window.focus(); } catch { /* not allowed: the check below says so */ }
    const w = ref.current ?? window;
    w.setTimeout(() => done(document.hasFocus()), 350);
  }), []);
  const resize = useCallback((tall: boolean) => {
    const s = tall ? TALL : SMALL;
    try { ref.current?.resizeTo(s.width, s.height); } catch { /* the window scrolls instead */ }
  }, []);

  return { supported: !!pipApi() && !blocked, win, open, close, focusHub, resize };
}

/** The clock in the small window: from the saved start time, redrawn by that window's own timer. */
function MiniClock({ win, state, item, off }: { win: Window; state: ClockState; item: string; off: boolean }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const h = win.setInterval(() => setTick((n) => n + 1), 1000);
    return () => win.clearInterval(h);
  }, [win]);
  return <span className={`pl-clock${off ? ' off' : ''}`} role="timer" aria-label="Time on it today, not logged yet" data-testid="mini-clock">{fmtClock(elapsed(state, item, nowMs()))}</span>;
}

/** What the pause is for and how long it has been ("Phone call · 6 min"), redrawn by the small window's own timer. */
function MiniSince({ win, label, at }: { win: Window; label: string; at: number }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const h = win.setInterval(() => setTick((n) => n + 1), 1000);
    return () => win.clearInterval(h);
  }, [win]);
  return <p className="pl-since" role="status" data-testid="mini-since">{sinceLine(label, at, nowMs())}</p>;
}

export interface MiniProps {
  win: Window;
  /** The colour of the panel, as in the hub. */
  kind: string;
  /** What's on, when it's an item that has been started. */
  on?: { id: string; title: string; label: string; paused: boolean };
  /** Paused for a reason (the "miniStay" switch): what for, and since when. */
  since?: { label: string; at: number };
  /** Shown when nothing is on: what the hub is showing instead. */
  idle: string;
  clock: ClockState;
  /** One quiet line from the hub ("Away 40 minutes. Count it?"), if there is one. */
  line?: ReactNode;
  /** A sheet to show here instead, when the hub tab couldn't be brought forward. */
  sheet?: ReactNode;
  /** "What came up?", shown here. */
  pausing?: ReactNode;
  readOnly?: boolean;
  onPause: () => void;
  onResume: () => void;
  onDone: () => void;
  onStuck: () => void;
  onHub: () => void;
}

export function MiniPlayer({ win, kind, on, since, idle, clock, line, sheet, pausing, readOnly, onPause, onResume, onDone, onStuck, onHub }: MiniProps) {
  const body = (
    <div className="player-page">
      <section className={`pl-stage pl-mini k-${kind}`} aria-label="Now working on" data-testid="mini" data-item={on?.id ?? ''}>
        {sheet ?? pausing ?? (on ? (
          <>
            <p className="pl-eyebrow" data-testid="mini-label">{on.label}</p>
            <h2 className="pl-title" title={on.title} data-testid="mini-title">{on.title}</h2>
            <div className="pl-mini-row">
              <MiniClock win={win} state={clock} item={on.id} off={on.paused} />
              <button type="button" className="pl-x" onClick={onHub} data-testid="mini-hub">Open the hub</button>
            </div>
            {on.paused && since && <MiniSince win={win} label={since.label} at={since.at} />}
            {line}
            <div className="pl-mini-row">
              {on.paused
                ? <button type="button" className="pl-btn is-main" disabled={readOnly} onClick={onResume} data-testid="mini-resume">Resume</button>
                : <button type="button" className="pl-btn" disabled={readOnly} onClick={onPause} data-testid="mini-pause">Pause</button>}
              <button type="button" className={`pl-btn${on.paused ? '' : ' is-main'}`} disabled={readOnly} onClick={onDone} data-testid="mini-done">Done</button>
              <button type="button" className="pl-btn" disabled={readOnly} onClick={onStuck} data-testid="mini-stuck">Stuck</button>
            </div>
          </>
        ) : (
          <>
            <p className="pl-eyebrow">Nothing is playing</p>
            <p className="pl-meta" data-testid="mini-idle">{idle}</p>
            <div className="pl-mini-row"><button type="button" className="pl-btn is-main" onClick={onHub} data-testid="mini-hub">Open the hub</button></div>
          </>
        ))}
      </section>
    </div>
  );
  return createPortal(body, win.document.body);
}
