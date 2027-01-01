// Requester updates play first (the "updatesFirst" switch; needs the player).
// Pure: who is owed an update from this person right now, which ones play next, and the wording of the one-tap lines.
// Who is owed what and when is commStatus()'s to say; nothing here changes how long anyone has to answer.
import { commStatus, commTemplate, endOfBusinessDay, standardOf, type CommStatus } from './comms';
import { dispatchOn } from './dispatch';
import { findPerson, offOn, supportNow, todayISO } from './logic';
import { supportCommsFor } from './takeover';
import type { HubState, WorkItem } from './types';

/** No more than this many updates in a row; then one piece of real work. */
export const UPDATES_IN_A_ROW = 3;

export interface OwedUpdate {
  item: WorkItem;
  status: CommStatus;
  /** It's mine to send because I'm on support (P1 and P2: one voice), not because I own it. */
  forOwner?: string;
}

/**
 * Who writes to the requester on this ticket, as the hub has it now: the person on support for a P1 or P2 (one voice)
 * and for a first reply under Dispatcher basics; otherwise the owner; support (then the manager) when there is no
 * owner or the owner is off. A late one escalating to support or the manager makes them see it too, it doesn't change
 * who writes. (commStatus().responsible names who should act on the escalation, so it can't be used for this.)
 */
export function writerOf(state: HubState, i: WorkItem, kind: CommStatus['kind'], now = new Date()): string | undefined {
  const cfg = state.config;
  const today = todayISO(now);
  const support = supportNow(state, now).analyst;
  const supportIn = !!support && !offOn(cfg, support, today);
  if (i.priority && supportCommsFor(cfg).includes(i.priority) && supportIn) return support;
  if (dispatchOn(cfg) && kind === 'first' && supportIn) return support;
  if (!i.owner || offOn(cfg, i.owner, today)) return support ?? cfg.people.find((p) => p.role === 'manager')?.username;
  return i.owner;
}

/**
 * Updates this person owes a requester now: late, or due before the end of today's business hours.
 * Most overdue first; among equals a P1 first, then the oldest due time. One per ticket.
 */
export function owedUpdates(state: HubState, me: string, now = new Date()): OwedUpdate[] {
  const std = standardOf(state.config);
  // "Today" only on a business day, during hours: after hours nothing new becomes owed until it's late.
  const end = endOfBusinessDay(std, now);
  const todayEnds = todayISO(end) === todayISO(now) ? end : now;
  const out: OwedUpdate[] = [];
  for (const i of state.items.values()) {
    const st = commStatus(state, i, now);
    if (!st || writerOf(state, i, st.kind, now) !== me) continue;
    if (!(st.lateMinutes > 0 || st.due <= now || st.due <= todayEnds)) continue;
    out.push({ item: i, status: st, ...(i.owner && i.owner !== me ? { forOwner: i.owner } : {}) });
  }
  return out.sort((a, b) =>
    Number(b.status.due <= now) - Number(a.status.due <= now)
    || Number(b.status.critical) - Number(a.status.critical)
    || a.status.due.getTime() - b.status.due.getTime()
    || a.item.id.localeCompare(b.item.id));
}

export interface UpdatePlan {
  /** The update that plays now, if it's an update's turn. */
  now?: OwedUpdate;
  /** The updates of this run, in order (at most three), starting with `now`. */
  batch: OwedUpdate[];
  /** Owed beyond this run: a quiet count. */
  rest: number;
  /** Everything owed by this person, including ones put off for now. */
  total: number;
  /** Tickets held out of the work queue while their update is in this run: the same ticket never shows twice. */
  hide: Set<string>;
  /** Three have gone out in a row and there is real work to do: one piece of work comes first. */
  workFirst: boolean;
}

export interface UpdateTurn {
  /** Updates sent in a row since the last piece of real work. */
  run?: number;
  /** Put off for now (ticket ids). */
  later?: string[];
  /** The work queue, in order (ids of what could play). */
  work?: string[];
  /** Tickets that stay in the work queue whatever happens (the one that's on, a P1, a forced priority): their update
   *  is sent from the ticket itself, so it isn't queued as well. */
  keep?: string[];
}

/** Which updates play next: at most three in a row, then one piece of real work, then more. */
export function planUpdates(owed: OwedUpdate[], turn: UpdateTurn = {}): UpdatePlan {
  const keep = new Set(turn.keep ?? []);
  const later = new Set(turn.later ?? []);
  const mine = owed.filter((u) => !keep.has(u.item.id));
  const ready = mine.filter((u) => !later.has(u.item.id));
  const run = Math.max(0, turn.run ?? 0);
  const work = turn.work ?? [];
  // After three in a row one piece of real work comes first, when there is any. With no work to do, updates carry on.
  const workFirst = run >= UPDATES_IN_A_ROW && work.length > 0;
  const room = workFirst ? 0 : run >= UPDATES_IN_A_ROW ? UPDATES_IN_A_ROW : UPDATES_IN_A_ROW - run;
  const batch = ready.slice(0, room);
  const hide = new Set(batch.map((u) => u.item.id));
  return { now: batch[0], batch, rest: mine.length - batch.length, total: mine.length, hide, workFirst };
}

// ---------------------------------------------------------------- words

/** "Tuesday", "yesterday", "today", or "Dec 12" when it's more than a week back. */
export function heardDay(at: Date, now = new Date()): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return at.toLocaleDateString(undefined, { weekday: 'long' });
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** "Update owed to Lending, last heard Tuesday". */
export function owedTitle(u: OwedUpdate, now = new Date()): string {
  const who = u.item.department || u.item.requester || 'the requester';
  const what = u.status.kind === 'first' ? 'First reply' : u.status.kind === 'follow-up' ? 'Follow-up' : 'Update';
  const heard = u.status.last ? `last heard ${heardDay(u.status.last.at, now)}` : `asked ${heardDay(new Date(u.item.created), now)}, no reply yet`;
  return `${what} owed to ${who}, ${heard}`;
}

export const UPDATE_LINES = [
  { key: 'now', label: 'Working on it now', text: 'we’re working on it now' },
  { key: 'queued', label: 'In the queue, not started yet', text: 'it’s in our queue and we haven’t started it yet' },
  { key: 'vendor', label: 'Waiting on a vendor', text: 'we’re waiting on a vendor' },
  { key: 'reply', label: 'Need your reply', text: 'we need your reply to continue' },
  { key: 'needed', label: 'Is this still needed?', text: 'can you tell us if this is still needed? If it is, it stays in our queue' },
] as const;
export type UpdateLine = (typeof UPDATE_LINES)[number]['key'];

/** The line that most likely fits, from what the hub already knows. The person can tap another. */
export function suggestedLine(u: OwedUpdate): UpdateLine {
  const i = u.item;
  if (u.status.kind === 'follow-up' || i.wait?.on === 'requester') return 'reply';
  if (i.wait?.on === 'vendor' || /vendor/i.test(i.source_status ?? '')) return 'vendor';
  if (i.column === 'Doing') return 'now';
  return 'queued';
}

const BLANK = '<what changed>';
/** The draft for one line: the hub's own update template with its blank filled in. The next-update date stays in it. */
export function updateDraft(state: HubState, u: OwedUpdate, line: UpdateLine, nextUpdate: string, me: string): string {
  const l = UPDATE_LINES.find((x) => x.key === line) ?? UPDATE_LINES[0];
  return commTemplate(state, u.item, 'update', nextUpdate, me).replace(BLANK, l.text);
}

/** The owner's last line on a ticket the person on support writes about, so they have something to send. */
export function ownerLastLine(state: HubState, item: WorkItem): { by: string; name: string; text: string; ts: string } | undefined {
  const owner = item.owner;
  if (!owner) return undefined;
  const lines: { ts: string; text: string }[] = [];
  for (const c of item.comments ?? []) if (c.user === owner && c.text.trim()) lines.push({ ts: c.ts, text: c.text.trim() });
  if (item.wait && item.wait.by === owner && item.wait.what) lines.push({ ts: item.wait.ts, text: item.wait.what });
  for (const a of state.asks ?? []) if (a.item === item.id && a.from === owner && a.note?.trim()) lines.push({ ts: a.ts, text: a.note.trim().replace(/^(Done|Stuck)[^:]*:\s*/i, '') });
  const last = lines.sort((a, b) => a.ts.localeCompare(b.ts)).pop();
  if (!last) return undefined;
  const name = findPerson(state.config, owner)?.name ?? owner;
  return { by: owner, name, text: last.text.length > 240 ? `${last.text.slice(0, 237)}…` : last.text, ts: last.ts };
}
