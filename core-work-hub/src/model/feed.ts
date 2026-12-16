// The team room timeline: posts plus the thank-yous people already send (kudos), newest first, and what's new
// since you last looked.
import type { FeedKind, FeedPost, HubState } from './types';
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
export function unread(state: HubState, me: string, seen?: string): { n: number; mentions: number } {
  let n = 0;
  let mentions = 0;
  for (const p of state.feed ?? []) {
    if (p.removed) continue;
    if (p.by !== me && (!seen || p.ts > seen)) { n++; if (p.mentions.includes(me)) mentions++; }
    // Replies count when it's your thread (you posted or replied) or they mention you.
    const mine = p.by === me || p.replies.some((r) => r.by === me);
    for (const r of p.replies) {
      if (r.by === me || (seen && r.ts <= seen)) continue;
      const tagged = mentionsIn(state.config, r.text).includes(me);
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
