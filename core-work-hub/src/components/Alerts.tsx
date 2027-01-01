// Alerts that reach people (switch: alerts). One place raises every desktop alert: the ones the hub had before
// (priority takeovers, late updates) and the new ones (mentions, requests for help, hand-offs and assignments, a P1
// coming in, a nudge answered, an escalation). What to raise is decided in model/alerts.ts; this file asks once,
// holds the person's switch, shows the notification and opens the item on a click.
//
// A notification can only be raised by an open, awake hub tab: there is nothing running in the background.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useHub } from '../store/hub';
import { usePresence } from '../store/presence';
import { isOn } from '../model/features';
import { alertChoice, alertsFor, markAsked, planAlerts, readSeen, saveSeen, setAlertChoice, shouldAsk, type AlertNotice, type DeskFeeds } from '../model/alerts';
import { useUi } from './actions';
import { Icon, toast } from './ui';
import '../calm/alerts.css';

// The dispatcher's desk (nudges, their answers, escalations) is another piece: read it when it is in the build.
const deskModule = Object.values(import.meta.glob('../model/desk.ts', { eager: true }))[0] as Record<string, unknown> | undefined;
const fn = (k: keyof DeskFeeds) => (typeof deskModule?.[k] === 'function' ? (deskModule[k] as DeskFeeds[typeof k]) : undefined);
const desk: DeskFeeds = { nudgesFor: fn('nudgesFor'), nudgeAnswersFor: fn('nudgeAnswersFor'), escalationsFor: fn('escalationsFor') };

const supported = () => typeof Notification !== 'undefined';
const permission = () => (supported() ? Notification.permission : undefined);

// ---- the switch: one per person, kept on this computer, the same one everywhere it is shown
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());
function subscribe(f: () => void) {
  listeners.add(f);
  window.addEventListener('storage', f);
  return () => { listeners.delete(f); window.removeEventListener('storage', f); };
}
// Where site data is blocked, even naming localStorage throws: then alerts simply stay off.
const NO_STORE = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } as unknown as Storage;
const store = (): Storage => { try { return window.localStorage ?? NO_STORE; } catch { return NO_STORE; } };
const snapshot = (me: string) => `${alertChoice(store(), me) ?? ''}|${permission() ?? ''}|${shouldAsk(store(), me, permission()) ? 'ask' : ''}`;

/** The person's desktop-alert switch: whether it is on (and the browser allows it), and how to change it. */
export function useAlertSwitch() {
  const { realMe } = useHub();
  const snap = useSyncExternalStore(subscribe, () => snapshot(realMe));
  const perm = permission();
  const on = alertChoice(store(), realMe) === true && perm === 'granted';
  const set = async (want: boolean): Promise<boolean> => {
    let p = permission();
    if (want && p === 'default') { try { p = await Notification.requestPermission(); } catch { /* stays as it was */ } }
    const ok = want && p === 'granted';
    // "On" only counts once the browser allows it. A blocked or dismissed browser question leaves the switch off.
    if (want && !ok && p === 'default') markAsked(store(), realMe); else setAlertChoice(store(), realMe, ok);
    changed();
    return ok;
  };
  return { on, set, supported: supported(), blocked: perm === 'denied', ask: snap.endsWith('|ask') };
}

/** Profile menu: each person turns their alerts on or off. Shown only while the piece is switched on. */
export function AlertsSwitch() {
  const { state, viewAs } = useHub();
  const sw = useAlertSwitch();
  if (!isOn(state.config, 'alerts') || viewAs || !sw.supported) return null;
  return (
    <button
      role="menuitemcheckbox"
      aria-checked={sw.on}
      className="pm-item alerts-switch"
      disabled={sw.blocked}
      title={sw.blocked ? 'This browser has blocked notifications for the hub. Allow them in the browser’s site settings, then switch this on.' : 'Mentions, requests for help, hand-offs, late updates and priority takeovers show on your desktop while the hub is open.'}
      onClick={async () => {
        const want = !sw.on;
        const ok = await sw.set(want);
        toast(want ? (ok ? 'Desktop alerts are on. Keep the hub open to get them.' : 'The browser didn’t allow notifications, so alerts stay off.') : 'Desktop alerts are off.');
      }}
    >
      <Icon name="bell" size={16} />Desktop alerts<span className="grow" /><span className="muted">{sw.blocked ? 'Blocked' : sw.on ? 'On' : 'Off'}</span>
    </button>
  );
}

function show(n: AlertNotice, open: (n: AlertNotice) => void) {
  try {
    const x = new Notification(n.title, { body: n.body, tag: n.tag, requireInteraction: n.sticky });
    x.onclick = () => { try { window.focus(); } catch { /* ignore */ } open(n); x.close(); };
  } catch { /* the browser refused: the badges in the hub still show it */ }
}

/** Mounted once. Asks once in one line, then raises alerts for the person at this computer. */
export function Alerts() {
  const { state, realMe, viewAs, lastSync } = useHub();
  const { openItem } = useUi();
  const { mine } = usePresence();
  const sw = useAlertSwitch();
  const featureOn = isOn(state.config, 'alerts');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!featureOn) return;
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, [featureOn]);

  const focus = state.focus?.[realMe];
  const dnd = mine.manual === 'dnd' && (!mine.until || new Date(mine.until) > now);
  const hold = dnd || (!!focus && new Date(focus) > now);
  const known = !!state.config.people.find((p) => p.username === realMe);

  useEffect(() => {
    // Not while previewing someone else's view, and not before the first read of the shared folder: an empty hub
    // would make everything look new a moment later.
    if (!featureOn || viewAs || !lastSync || !known) return;
    const plan = planAlerts(alertsFor(state, realMe, new Date(), desk), readSeen(store(), realMe), { on: sw.on, hold });
    saveSeen(store(), realMe, plan.seen);
    if (plan.raise) show(plan.raise, (n) => { if (n.item) openItem(n.item); else if (n.view) location.hash = '/' + n.view; });
  }, [featureOn, viewAs, lastSync, known, state, realMe, sw.on, hold, now, openItem]);

  if (!featureOn || viewAs || !known || !sw.ask) return null;
  return (
    <div className="alerts-ask" role="region" aria-label="Desktop alerts">
      <Icon name="bell" size={16} />
      <span className="grow">Get a desktop alert when you’re mentioned, asked for help or handed something?</span>
      <button className="btn sm primary" onClick={async () => toast((await sw.set(true)) ? 'Desktop alerts are on. Keep the hub open to get them.' : 'The browser didn’t allow notifications, so alerts stay off. You can switch them on in your profile menu.')}>Turn on</button>
      <button className="btn sm ghost" onClick={() => { markAsked(store(), realMe); changed(); }}>Not now</button>
    </div>
  );
}
