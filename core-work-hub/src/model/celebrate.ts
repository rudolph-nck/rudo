// Small wins worth celebrating: requester updates sent today vs still owed today, and work finished today.
import type { HubState } from './types';
import { noticesFor } from './comms';
import { todayISO } from './logic';

const endOfToday = (now: Date) => { const d = new Date(now); d.setHours(23, 59, 59, 999); return d; };

export interface UpdatesToday {
  /** Requester updates I logged in the hub today (not internal notes). */
  sent: number;
  /** Requester updates that are mine to send and are due by the end of today (or already late). */
  owed: number;
  /** Today's goal: sent + still owed. */
  total: number;
}

export function updatesToday(state: HubState, me: string, now = new Date()): UpdatesToday {
  const today = todayISO(now);
  const sentItems = new Set<string>();
  for (const a of state.audit) {
    const e = a.event;
    if (a.rejected || a.file !== me || e.type !== 'item.reply' || e.data.kind === 'internal') continue;
    if (todayISO(new Date(e.ts)) === today) sentItems.add(e.item);
  }
  const eod = endOfToday(now);
  const owed = noticesFor(state, me, now).filter((n) => (n.item.owner === me || n.status.responsible === me) && n.status.due <= eod && !sentItems.has(n.item.id)).length;
  const sent = sentItems.size;
  return { sent, owed, total: sent + owed };
}

/** Work I finished today (moved to Done in the hub, or closed at the source). */
export function doneToday(state: HubState, me: string, now = new Date()): number {
  const today = todayISO(now);
  let n = 0;
  for (const i of state.items.values()) if (i.owner === me && i.column === 'Done' && i.done && todayISO(new Date(i.done)) === today) n++;
  return n;
}

export type CelebrationSize = 'small' | 'medium' | 'big';
export interface Celebration { size: CelebrationSize; title: string; sub?: string; key?: string }

/** Pick the one celebration an action deserves. `before`/`after` are the numbers either side of my action. */
export function celebrationFor(
  kind: 'reply' | 'done' | 'helped',
  before: { owed: number; focus: number; open: number },
  after: UpdatesToday & { focus: number; open: number; doneToday: number },
  extra: { title?: string; points?: number; helped?: string } = {},
): Celebration {
  if (kind === 'reply') {
    if (after.owed === 0 && before.owed > 0)
      return { size: 'big', key: 'comms', title: 'All caught up on updates!', sub: `You kept ${after.sent} requester${after.sent === 1 ? '' : 's'} in the loop today. That's what good service feels like.` };
    return { size: 'small', title: 'Update sent', sub: after.total > 1 ? `${after.sent} of ${after.total} today${after.owed ? ` · ${after.owed} to go` : ''}` : undefined };
  }
  if (kind === 'done') {
    if (after.open === 0 && before.open > 0) return { size: 'big', key: 'clear', title: 'Your plate is clear!', sub: `Everything you own is done. ${after.doneToday} finished today.` };
    if (after.focus === 0 && before.focus > 0) return { size: 'big', key: 'focus', title: 'Nothing needs your focus', sub: 'Everything urgent is handled. Nice work.' };
    return { size: 'medium', title: 'Done!', sub: [extra.title, extra.points ? `+${extra.points} pts` : '', after.doneToday > 1 ? `${after.doneToday} finished today` : ''].filter(Boolean).join(' · ') };
  }
  return { size: 'small', title: 'Thanks for helping', sub: extra.helped ? `${extra.helped} will see you finished.` : undefined };
}
