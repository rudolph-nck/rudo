// Who's around: online / away / busy / do not disturb / out / offline, like Teams.
// Each person's hub writes a tiny presence\<username>.json in the hub folder about once a minute while it's open
// (never into the change files, so the audit log doesn't fill up with heartbeats). Everyone reads all of them.
import { offOn, todayISO } from './logic';
import type { HubConfig } from './types';

/** What the page reports about itself. */
export type Activity = 'active' | 'idle' | 'hidden' | 'closed';
/** What a person sets by hand. Cleared with "Reset status" (back to automatic). */
export type ManualStatus = 'available' | 'busy' | 'dnd' | 'brb' | 'out';

export interface PresenceRecord {
  activity: Activity;
  /** When the page last wrote (set by the helper from its own clock). */
  seen: string;
  manual?: ManualStatus;
  /** Short status message, e.g. "At Branch 2 until noon". */
  note?: string;
  /** The manual status ends at this time (ISO). */
  until?: string;
  /** The item this person has on now (an item id, never a title). Overwritten with the rest; no history. */
  item?: string;
  /** On it / Paused / Stuck for that item. Nothing about minutes or why. */
  state?: NowState;
}
export type NowState = 'on' | 'paused' | 'stuck';
export const NOW_STATES: NowState[] = ['on', 'paused', 'stuck'];
/** An item id as the change files use it (the helper checks the same). */
const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9:._#-]{0,79}$/;

export type Shown = 'available' | 'busy' | 'dnd' | 'brb' | 'away' | 'out' | 'offline';
export const SHOWN_LABEL: Record<Shown, string> = {
  available: 'Available',
  busy: 'Busy',
  dnd: 'Do not disturb',
  brb: 'Be right back',
  away: 'Away',
  out: 'Out of office',
  offline: 'Offline',
};
export const MANUAL_OPTIONS: ManualStatus[] = ['available', 'busy', 'dnd', 'brb', 'out'];

/** A page that hasn't written for this long is closed (or the PC is asleep). */
export const STALE_MS = 3 * 60_000;
/** No mouse or keyboard in the hub for this long, or the window hidden this long, is Away. */
export const IDLE_MS = 10 * 60_000;

export interface PersonPresence {
  shown: Shown;
  label: string;
  note?: string;
  /** Why it shows what it shows, for the tooltip. */
  why: string;
  /** Last time the hub was open, when offline. */
  lastSeen?: string;
}

const ago = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

export function presenceOf(cfg: HubConfig, username: string, rec: PresenceRecord | undefined, now = new Date()): PersonPresence {
  const off = offOn(cfg, username, todayISO(now));
  const manual = rec?.manual && (!rec.until || new Date(rec.until) > now) ? rec.manual : undefined;
  const note = rec?.note && (!rec.until || new Date(rec.until) > now) ? rec.note : undefined;
  const age = rec ? now.getTime() - new Date(rec.seen).getTime() : Infinity;
  const open = !!rec && rec.activity !== 'closed' && age < STALE_MS;
  const until = rec?.until && manual ? ` until ${new Date(rec.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
  const out = (why: string): PersonPresence => ({ shown: 'out', label: SHOWN_LABEL.out, note, why });
  if (off) return out('On time off today (Time off calendar)');
  if (manual === 'out') return out(`Set by them${until}`);
  if (!open) return { shown: 'offline', label: SHOWN_LABEL.offline, note, why: rec ? `Hub closed · last seen ${ago(age)}` : 'Hasn’t opened the hub on this version yet', lastSeen: rec?.seen };
  if (manual && manual !== 'available') return { shown: manual, label: SHOWN_LABEL[manual], note, why: `Set by them${until}` };
  if (rec!.activity === 'idle' || rec!.activity === 'hidden') return { shown: 'away', label: SHOWN_LABEL.away, note, why: rec!.activity === 'hidden' ? 'Hub window minimised or in the background' : 'No activity in the hub for 10+ minutes' };
  return { shown: 'available', label: SHOWN_LABEL.available, note, why: manual === 'available' ? 'Set by them' : 'Using the hub now' };
}

/** Clean up what a page sends before it's saved (the helper does the same on the PC). */
export function cleanPresence(r: Partial<PresenceRecord>, seen: string): PresenceRecord {
  const activity: Activity = (['active', 'idle', 'hidden', 'closed'] as const).includes(r.activity as Activity) ? (r.activity as Activity) : 'active';
  const manual = MANUAL_OPTIONS.includes(r.manual as ManualStatus) ? (r.manual as ManualStatus) : undefined;
  const note = typeof r.note === 'string' && r.note.trim() ? r.note.trim().slice(0, 80) : undefined;
  const until = typeof r.until === 'string' && !Number.isNaN(Date.parse(r.until)) ? new Date(r.until).toISOString() : undefined;
  const item = typeof r.item === 'string' && ITEM_ID.test(r.item) ? r.item : undefined;
  const state = NOW_STATES.includes(r.state as NowState) ? (r.state as NowState) : undefined;
  return { activity, seen, ...(manual ? { manual } : {}), ...(note ? { note } : {}), ...(until && (manual || note) ? { until } : {}), ...(item ? { item } : {}), ...(state ? { state } : {}) };
}

/** Sort order for the roster: who you can reach first. */
export const SHOWN_ORDER: Shown[] = ['available', 'busy', 'brb', 'dnd', 'away', 'out', 'offline'];
