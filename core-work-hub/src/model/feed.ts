// The team room timeline: posts plus the thank-yous people already send (kudos), newest first, and what's new
// since you last looked.
import type { FeedKind, FeedPost, HubState, WorkItem } from './types';
import { mentionsIn } from './asks';

export const KIND_LABEL: Record<FeedKind, string> = { post: 'Post', win: 'Win', headsup: 'Heads-up', question: 'Question' };
export const KIND_ICON: Record<FeedKind, string> = { post: '💬', win: '🎉', headsup: '⚠️', question: '❓' };

export type Entry =
  | { kind: 'post'; ts: string; post: FeedPost }
  | { kind: 'kudos'; ts: string; id: string; from: string; to: string; text: string; item?: string };

export function timeline(state: HubState): Entry[] {
  const out: Entry[] = [
    ...(state.feed ?? []).map((post) => ({ kind: 'post' as const, ts: post.ts, post })),
    ...(state.kudos ?? []).map((k) => ({ kind: 'kudos' as const, ts: k.ts, id: k.id, from: k.from, to: k.to, text: k.text, item: k.item })),
  ];
  return out.sort((a, b) => b.ts.localeCompare(a.ts));
}

/** Latest activity on a post (it or its newest reply). */
export const lastActivity = (p: FeedPost) => p.replies.reduce((t, r) => (r.ts > t ? r.ts : t), p.ts);

/** Posts and replies by others since `seen`, and how many of them mention you. */
/** "#48199" or "INC-48199" in a post: the hub items it points at (Service Desk number or Wrike ID). */
export const TICKET_REF = /(?:#|\bINC-?)(\d{3,12})\b/gi;
export function ticketRefs(state: HubState, text: string): WorkItem[] {
  const out = new Map<string, WorkItem>();
  for (const m of text.matchAll(TICKET_REF)) {
    const it = findTicket(state, m[1]);
    if (it) out.set(it.id, it);
  }
  return [...out.values()];
}
export function findTicket(state: HubState, num: string): WorkItem | undefined {
  const direct = state.items.get(`SD:${num}`) ?? state.items.get(`SD:INC-${num}`) ?? state.items.get(`Wrike:${num}`);
  if (direct) return direct;
  for (const i of state.items.values()) if (i.source_id && i.source_id.replace(/\D/g, '') === num) return i;
  return undefined;
}
/** A post or any of its replies points at a ticket this person owns. */
export const refsMine = (state: HubState, p: FeedPost, me: string) =>
  [p.text, ...p.replies.map((r) => r.text)].some((t) => ticketRefs(state, t).some((i) => i.owner === me));

export function unread(state: HubState, me: string, seen?: string): { n: number; mentions: number } {
  let n = 0;
  let mentions = 0;
  for (const p of state.feed ?? []) {
    if (p.removed) continue;
    if (p.by !== me && (!seen || p.ts > seen)) { n++; if (p.mentions.includes(me) || ticketRefs(state, p.text).some((i) => i.owner === me)) mentions++; }
    // Replies count when it's your thread (you posted or replied) or they mention you.
    const mine = p.by === me || p.replies.some((r) => r.by === me);
    for (const r of p.replies) {
      if (r.by === me || (seen && r.ts <= seen)) continue;
      const tagged = mentionsIn(state.config, r.text).includes(me) || ticketRefs(state, r.text).some((i) => i.owner === me);
      if (mine || tagged) { n++; if (tagged) mentions++; }
    }
  }
  for (const k of state.kudos ?? []) if (k.to === me && (!seen || k.ts > seen)) { n++; mentions++; }
  return { n, mentions };
}

const KEY = (me: string) => `cwh.feedSeen.${me}`;
export function feedSeen(me: string): string | undefined {
  try { return localStorage.getItem(KEY(me)) ?? undefined; } catch { return undefined; }
}
export function markFeedSeen(me: string, ts = new Date().toISOString()) {
  try { localStorage.setItem(KEY(me), ts); } catch { /* ignore */ }
  window.dispatchEvent(new Event('cwh-feed-seen'));
}

/** Set by "Discuss in the Team room" on a ticket: the composer starts with its number. */
export const ROOM_DRAFT = 'cwh.roomDraft';
