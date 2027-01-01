// Alerts that reach people: what to show on the desktop, worked out from the hub's state. Nothing here touches the
// browser: it says who should hear about what, in which words, and which of those are new since last time.
//
// The words never carry requester details or a ticket's title (an alert can show on a shared screen): the ticket
// number, a teammate's first name and a few plain words.
import { asksForMe, mentionsOf } from './asks';
import { noticesFor } from './comms';
import { findPerson, supportNow } from './logic';
import { pendingAlerts } from './takeover';
import type { HubState, WorkItem } from './types';

export type AlertKind = 'p1' | 'takeover' | 'escalation' | 'nudge' | 'answer' | 'late' | 'ask' | 'handoff' | 'assign' | 'mention';

export interface AlertItem {
  /** Stable for the same happening, so it is raised once. */
  key: string;
  /** Other keys this one stands for (the same P1 seen two ways): marked as told together. */
  also?: string[];
  kind: AlertKind;
  /** The hub item to open on a click. */
  item?: string;
  /** Where to go when there is no item to open (a page of the hub). */
  view?: string;
  /** The one line shown. No requester, no title. */
  text: string;
  /** A P1 gets through Focus and Do not disturb. */
  p1: boolean;
}

/** What the dispatcher's desk tells us, when it is there. Shapes are read loosely so either side can change. */
export interface DeskFeeds {
  nudgesFor?: (state: HubState, user: string, now?: Date) => unknown[];
  nudgeAnswersFor?: (state: HubState, dispatcher: string, now?: Date) => unknown[];
  escalationsFor?: (state: HubState, manager: string, now?: Date) => unknown[];
}

const RANK: Record<AlertKind, number> = { p1: 0, takeover: 1, escalation: 2, nudge: 3, answer: 4, late: 5, ask: 6, handoff: 7, assign: 8, mention: 9 };

/** "#4821", or plain words for work that has no ticket number. Never the title. */
export const alertRef = (i?: Pick<WorkItem, 'source_id' | 'source'>) => (i?.source_id ? `#${i.source_id}` : i?.source === 'Wrike' ? 'a project task' : 'a hub item');

const first = (state: HubState, u?: string) => (findPerson(state.config, u)?.name ?? u ?? 'Someone').split(/\s+/)[0];
const open = (i?: WorkItem): i is WorkItem => !!i && !i.stale && i.column !== 'Done' && !i.sourceClosed;

// ---- reading the desk's lists without depending on their exact shape
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
/** One row of a desk list: { ask, item, nudge | answer | escalation } today; plain { id, item, by } is read too. */
function deskRow(state: HubState, row: unknown): { id: string; item?: WorkItem; by?: string } | undefined {
  const r = rec(row);
  const ask = rec(r.ask);
  const inner = rec(r.nudge ?? r.escalation);
  const answer = rec(r.answer);
  const it = r.item ?? ask.item ?? inner.item;
  const itemId = str(it) ?? str(rec(it).id);
  const item = itemId ? state.items.get(itemId) : undefined;
  const base = str(ask.id) ?? str(r.id) ?? str(inner.id) ?? itemId;
  if (!base) return undefined;
  // A second answer to the same nudge is news again.
  const id = str(answer.ts) ? `${base}@${str(answer.ts)}` : base;
  // For an answer: the owner who gave it (the person the nudge went to).
  const by = str(answer.by) ?? (r.answer ? str(ask.to) : undefined) ?? str(r.by) ?? str(ask.from) ?? str(r.from);
  return { id, item, by };
}
function safe(f: (() => unknown[]) | undefined): unknown[] {
  try { const v = f?.(); return Array.isArray(v) ? v : []; } catch { return []; }
}

/**
 * Everything this person should have heard about, as it stands right now. Order: most pressing first.
 * The same happening always gives the same key, so `planAlerts` can tell what is new.
 */
export function alertsFor(state: HubState, me: string, now = new Date(), desk: DeskFeeds = {}): AlertItem[] {
  const out: AlertItem[] = [];
  const person = findPerson(state.config, me);
  if (!person) return out;
  const support = supportNow(state, now).analyst === me;
  const covered = new Set<string>(); // items already announced as a takeover: no second line for "a P1 came in"
  const mineNow = new Map<string, AlertItem>(); // takeovers I own: they already say the item is mine

  // Priority takeovers, as today: the owner, and whoever is on support (or covering) for a P1 / P2.
  for (const p of pendingAlerts(state, me, now)) {
    const a = p.alert;
    covered.add(a.item);
    const sup = p.as.includes('support');
    const own = p.as.includes('owner');
    const text = a.priority === 'P1' && sup && !own
      ? `A P1 came in: ${alertRef(p.item)}. You’re on support, so the updates are yours.`
      : `${a.priority} takes priority: ${alertRef(p.item)}. ${own ? 'It comes before your current work.' : 'You’re on support, so the updates are yours.'}`;
    const line: AlertItem = { key: `t|${a.id}`, also: a.priority === 'P1' ? [`p1|${a.item}`] : [], kind: 'takeover', item: a.item, text, p1: a.priority === 'P1' };
    if (own) mineNow.set(a.item, line);
    out.push(line);
  }

  // A P1 comes in: whoever is on support, or covering, hears about it even before anyone has graded or taken it.
  if (support) {
    for (const i of state.items.values()) {
      if (i.priority !== 'P1' || !open(i) || covered.has(i.id)) continue;
      out.push({ key: `p1|${i.id}`, kind: 'p1', item: i.id, text: `A P1 came in: ${alertRef(i)}.`, p1: true });
    }
  }

  // Escalated to the manager by the dispatcher.
  if (person.role === 'manager') {
    for (const row of safe(desk.escalationsFor && (() => desk.escalationsFor!(state, me, now)))) {
      const r = deskRow(state, row);
      if (!r) continue;
      out.push({ key: `e|${r.id}`, kind: 'escalation', item: r.item?.id, view: r.item ? undefined : 'list', text: `${alertRef(r.item)} was escalated to you.`, p1: r.item?.priority === 'P1' });
    }
  }

  // A nudge never pops up over what the owner is doing, except on a P1.
  for (const row of safe(desk.nudgesFor && (() => desk.nudgesFor!(state, me, now)))) {
    const r = deskRow(state, row);
    if (!r || r.item?.priority !== 'P1') continue;
    out.push({ key: `n|${r.id}`, kind: 'nudge', item: r.item.id, text: `The dispatcher is asking where ${alertRef(r.item)} stands (P1).`, p1: true });
  }

  // An owner answered a nudge: whoever is on support, or covering.
  if (support) {
    for (const row of safe(desk.nudgeAnswersFor && (() => desk.nudgeAnswersFor!(state, me, now)))) {
      const r = deskRow(state, row);
      if (!r) continue;
      out.push({ key: `na|${r.id}`, kind: 'answer', item: r.item?.id, view: r.item ? undefined : 'mine', text: `${r.by && r.by !== me ? first(state, r.by) : 'The owner'} answered your nudge on ${alertRef(r.item)}.`, p1: false });
    }
  }

  // Late updates, exactly the ones the desktop alert announced before this piece (same rule, same steps).
  for (const n of noticesFor(state, me, now)) {
    if (n.status.level === 'soon' && !n.status.critical) continue;
    out.push({ key: `late|${n.item.id}|${n.status.kind}|${n.status.level}`, kind: 'late', item: n.item.id, text: `${n.status.label} ${n.status.lateMinutes ? 'overdue' : 'due'}: ${alertRef(n.item)}.`, p1: false });
  }

  // Asked for help (and the Done / Stuck line a P1 or P2 owner sends to the dispatcher).
  for (const a of asksForMe(state, me)) {
    // A nudge travels as a request too (so an older hub tab still shows it): it has its own rule above.
    if (a.status !== 'open' || rec(a).nudge) continue;
    const i = state.items.get(a.item);
    // So does an escalation, whoever it is for (the manager, or the dispatcher for help getting an answer).
    if (rec(a).escalation) { out.push({ key: `e|${a.id}`, kind: 'escalation', item: a.item, text: `${alertRef(i)} was escalated to you.`, p1: i?.priority === 'P1' }); continue; }
    const what = a.relay ? `has news to pass on for ${alertRef(i)}` : a.kind === 'review' ? `asked for a second look at ${alertRef(i)}` : a.kind === 'pair' ? `asked to pair on ${alertRef(i)}` : `asked for help on ${alertRef(i)}`;
    out.push({ key: `a|${a.id}`, kind: 'ask', item: a.item, text: `${first(state, a.from)} ${what}.`, p1: false });
  }

  // Handed or assigned something, until it is acknowledged (Got it).
  for (const i of state.items.values()) {
    if (i.owner !== me || i.acked || !open(i) || i.column === 'Intake') continue;
    const handed = !!i.handoff && i.handoff.to === me && i.handoff.from !== me;
    const takeover = mineNow.get(i.id);
    if (takeover) takeover.also!.push(handed ? `h|${i.id}|${i.handoff!.ts}` : `as|${i.id}`); // one line for one ticket
    else if (handed) out.push({ key: `h|${i.id}|${i.handoff!.ts}`, kind: 'handoff', item: i.id, text: `${first(state, i.handoff!.from)} handed ${alertRef(i)} to you.`, p1: false });
    else out.push({ key: `as|${i.id}`, kind: 'assign', item: i.id, text: `${alertRef(i)} was assigned to you.`, p1: false });
  }

  // Mentioned: in a ticket's comments, or in the team room.
  for (const m of mentionsOf(state, me, now)) out.push({ key: `m|${m.id}`, kind: 'mention', item: m.item.id, text: `${first(state, m.by)} mentioned you on ${alertRef(m.item)}.`, p1: false });
  const since = now.getTime() - 14 * 864e5;
  for (const p of state.feed ?? []) {
    if (p.removed || p.by === me || !p.mentions.includes(me) || new Date(p.ts).getTime() < since) continue;
    const i = p.item ? state.items.get(p.item) : undefined;
    out.push({ key: `fm|${p.id}`, kind: 'mention', item: i?.id, view: i ? undefined : 'room', text: `${first(state, p.by)} mentioned you in the team room.`, p1: false });
  }

  // One line per key, most pressing first (the order they were found in breaks ties).
  const seen = new Set<string>();
  return out
    .filter((a) => (seen.has(a.key) ? false : (seen.add(a.key), true)))
    .map((a, n) => ({ a, n }))
    .sort((x, y) => RANK[x.a.kind] - RANK[y.a.kind] || x.n - y.n)
    .map((x) => x.a);
}

// ---------------------------------------------------------------- once only, grouped, held

export interface AlertNotice {
  title: string;
  body: string;
  /** The operating system keeps one notification per tag, so two hub windows don't show the same thing twice. */
  tag: string;
  /** Stays on screen until clicked (a P1 or a priority takeover, as before). */
  sticky: boolean;
  /** What a click opens: the first line's item, or a page of the hub. */
  item?: string;
  view?: string;
  keys: string[];
}

export interface AlertPlan {
  /** At most one: several at once are grouped. */
  raise?: AlertNotice;
  /** What has been told (or deliberately skipped) so far: save this for next time. */
  seen: string[];
  /** Waiting for Focus or Do not disturb to end. */
  held: string[];
}

export interface PlanOptions {
  /** The person's switch is on and the browser allows notifications. Off: nothing is raised and nothing piles up. */
  on: boolean;
  /** Focus or Do not disturb right now: everything waits except a P1. */
  hold: boolean;
}

export const SEEN_LIMIT = 800;
const LINES = 4;

/**
 * Decide what to raise now.
 *  - `seen === undefined` is the very first look on this computer: what is already there is taken as known, so
 *    switching alerts on doesn't announce two weeks of history.
 *  - Each key is raised once. While the switch is off, new things are taken as known too (no backlog later).
 *  - During Focus / Do not disturb only P1s are raised; the rest stay unseen and come as one alert afterwards.
 *  - Several at once become one notification.
 */
export function planAlerts(cands: AlertItem[], seen: string[] | undefined, o: PlanOptions): AlertPlan {
  const keysOf = (a: AlertItem) => [a.key, ...(a.also ?? [])];
  const known = new Set(seen ?? []);
  // An assignment that went away and came back (reassigned, then returned) may be told again.
  const live = new Set(cands.flatMap(keysOf));
  for (const k of [...known]) if (k.startsWith('as|') && !live.has(k)) known.delete(k);
  const take = (list: AlertItem[]) => { for (const a of list) for (const k of keysOf(a)) known.add(k); };
  const done = (raise?: AlertNotice, held: string[] = []): AlertPlan => ({ raise, seen: [...known].slice(-SEEN_LIMIT), held });

  const fresh = cands.filter((a) => !known.has(a.key));
  if (seen === undefined || !o.on) { take(fresh); return done(); }
  const now = o.hold ? fresh.filter((a) => a.p1) : fresh;
  const held = o.hold ? fresh.filter((a) => !a.p1) : [];
  take(now);
  if (!now.length) return done(undefined, held.map((a) => a.key));
  const top = now[0];
  const sticky = now.some((a) => a.p1 || a.kind === 'takeover');
  const tag = `cwh-${top.key}`;
  if (now.length === 1) return done({ title: top.text, body: 'Core Work Hub. Click to open it.', tag, sticky, item: top.item, view: top.view, keys: keysOf(top) }, held.map((a) => a.key));
  const p1s = now.filter((a) => a.p1).length;
  const rest = now.length - p1s;
  const title = p1s ? `${p1s === 1 ? 'A P1' : `${p1s} P1s`}${rest ? ` and ${rest} more` : ''} in the hub` : `${now.length} things need you in the hub`;
  const lines = now.slice(0, LINES).map((a) => a.text);
  if (now.length > LINES) lines.push(`and ${now.length - LINES} more`);
  return done({ title, body: lines.join('\n'), tag, sticky, item: top.item, view: top.view, keys: now.flatMap(keysOf) }, held.map((a) => a.key));
}

// ---------------------------------------------------------------- the person's switch (kept on their computer)

/** Just enough of localStorage, so tests can pass their own. */
export interface AlertStore { getItem(k: string): string | null; setItem(k: string, v: string): void }

const LEGACY = 'cwh.alerts'; // the opt-in the Notifications page has always used
const LEGACY_BY = 'cwh.alerts.by'; // who last set it here, so a second person at this browser is asked for themselves
const ownKey = (me: string) => `cwh.alerts.u.${me}`;
const askedKey = (me: string) => `cwh.alertsAsked.${me}`;
const seenKey = (me: string) => `cwh.alertSeen.${me}`;

/** The person's choice: on, off, or not made yet. Someone who opted in before this piece stays opted in. */
export function alertChoice(s: AlertStore, me: string): boolean | undefined {
  try {
    const own = s.getItem(ownKey(me));
    if (own === '1' || own === '0') return own === '1';
    const by = s.getItem(LEGACY_BY);
    return s.getItem(LEGACY) === '1' && (by === null || by === me) ? true : undefined;
  } catch { return undefined; }
}
/** One switch for every kind of alert. Also kept under the old name, so the hub behaves the same if this piece is switched off again. */
export function setAlertChoice(s: AlertStore, me: string, on: boolean) {
  try { s.setItem(ownKey(me), on ? '1' : '0'); s.setItem(LEGACY, on ? '1' : '0'); s.setItem(LEGACY_BY, me); s.setItem(askedKey(me), '1'); } catch { /* private window: ask again next time */ }
}
/** Ask once: not when they already chose, were already asked, or the browser has blocked notifications. */
export function shouldAsk(s: AlertStore, me: string, permission: string | undefined): boolean {
  if (!permission || permission === 'denied') return false;
  try { if (s.getItem(askedKey(me)) === '1') return false; } catch { return false; }
  return alertChoice(s, me) === undefined;
}
export function markAsked(s: AlertStore, me: string) { try { s.setItem(askedKey(me), '1'); } catch { /* ignore */ } }

export function readSeen(s: AlertStore, me: string): string[] | undefined {
  try {
    const raw = s.getItem(seenKey(me));
    if (raw === null) return undefined;
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return undefined; }
}
export function saveSeen(s: AlertStore, me: string, seen: string[]) { try { s.setItem(seenKey(me), JSON.stringify(seen.slice(-SEEN_LIMIT))); } catch { /* ignore */ } }
