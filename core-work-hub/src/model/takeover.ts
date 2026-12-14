// Priority takeover: when a newly graded (or raised) priority outranks what someone is working on, they must
// acknowledge it, and for P1 / P2 the person on support owns requester communication and must acknowledge too.
// Whoever is covering support right now (the dispatcher, or their backup while they're at lunch) gets that part.
import { findPerson, supportNow } from './logic';
import type { HubConfig, HubState, Priority, PriorityAlert, WorkItem } from './types';

export const DEFAULT_SUPPORT_COMMS: Priority[] = ['P1', 'P2'];
export const supportCommsFor = (cfg: HubConfig): Priority[] => cfg.supportCommsFor ?? DEFAULT_SUPPORT_COMMS;

/** Alerts stop popping up after this long (they stay listed for the manager). */
export const ALERT_POPUP_HOURS = 72;

export interface PendingAlert {
  alert: PriorityAlert;
  item: WorkItem;
  /** What this person has to acknowledge: working it, owning its communication, or both. */
  as: ('owner' | 'support')[];
}

const fresh = (a: PriorityAlert, now: Date) => now.getTime() - new Date(a.ts).getTime() < ALERT_POPUP_HOURS * 3600e3;

/** Alerts waiting for this person's acknowledgment, oldest first. Support's part follows whoever covers right now. */
export function pendingAlerts(state: HubState, me: string, now = new Date()): PendingAlert[] {
  const support = supportNow(state, now).analyst;
  const out: PendingAlert[] = [];
  for (const a of state.alerts ?? []) {
    const item = state.items.get(a.item);
    if (!item || a.closed || !fresh(a, now)) continue;
    const as: PendingAlert['as'] = [];
    if (a.owner === me && !a.ownerAck) as.push('owner');
    if (a.comms && !a.supportAck && support === me) as.push('support');
    if (as.length) out.push({ alert: a, item, as });
  }
  return out.sort((x, y) => x.alert.ts.localeCompare(y.alert.ts));
}

/** Paused work the owner still has to tell the requester about (no update logged on it since they paused it). */
export function pausedToTell(state: HubState, user: string): { alert: PriorityAlert; item: WorkItem }[] {
  const out: { alert: PriorityAlert; item: WorkItem }[] = [];
  for (const a of state.alerts ?? []) {
    if (!a.ownerAck || !a.paused?.length) continue;
    for (const id of a.paused) {
      const item = state.items.get(id);
      if (!item || item.owner !== user || item.column === 'Done' || item.sourceClosed) continue;
      const told = (item.commLog ?? []).some((c) => c.kind !== 'internal' && c.ts >= a.ownerAck!.ts) || (!!item.sd_last_note && item.sd_last_note >= a.ownerAck.ts);
      if (!told) out.push({ alert: a, item });
    }
  }
  return out;
}

/** For the manager: takeovers from the last two weeks, newest first, with what's still open on each. */
export function takeoverReport(state: HubState, now = new Date()) {
  const since = now.getTime() - 14 * 86400e3;
  return (state.alerts ?? [])
    .filter((a) => new Date(a.ts).getTime() >= since)
    .map((a) => {
      const item = state.items.get(a.item);
      const paused = (a.paused ?? []).map((id) => state.items.get(id)).filter((x): x is WorkItem => !!x);
      const needsFollowUp = paused.length > 0 && !a.followUp;
      const waiting = !a.closed && (!a.ownerAck || (a.comms && !a.supportAck));
      return { alert: a, item, paused, needsFollowUp, waiting };
    })
    .filter((r) => r.item)
    .sort((x, y) => y.alert.ts.localeCompare(x.alert.ts));
}

/** A ready-to-send Teams message for the owner, with the ticket's link. */
export function takeoverMessage(state: HubState, a: PriorityAlert, from: string): string {
  const cfg = state.config;
  const item = state.items.get(a.item);
  const owner = findPerson(cfg, a.owner)?.name?.split(' ')[0] ?? a.owner;
  const ref = item?.source_id ? `#${item.source_id}` : '';
  const link = item?.source_url ? `\n${item.source_url}` : '';
  const who = findPerson(cfg, from)?.name ?? from;
  return `Hi ${owner}, ${ref} “${item?.title ?? ''}” is now ${a.priority} and takes priority over what you’re working on. I’m on support and I’ll handle the requester updates; please work it and tell me what you find.${link}\n— ${who}`;
}

/** A ready-to-send note to the requester that their ticket is a priority now (support sends it). */
export function requesterMessage(state: HubState, a: PriorityAlert): string {
  const item = state.items.get(a.item);
  const owner = findPerson(state.config, a.owner)?.name ?? 'our team';
  return `We've made your request ${item?.source_id ? `#${item.source_id} ` : ''}a ${a.priority} priority. ${owner} is working on it now, and I'll keep you updated until it's resolved.`;
}

/** A note to the requester of paused work. */
export function pausedMessage(item: WorkItem): string {
  return `A higher-priority issue needs our attention, so we've had to pause work on your request${item.source_id ? ` #${item.source_id}` : ''} for now. We'll pick it back up as soon as we can and let you know when we do.`;
}
