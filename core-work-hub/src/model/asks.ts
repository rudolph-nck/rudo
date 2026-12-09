// Asking a teammate for help, a second look, or to pair on a ticket, and @mentions in comments.
// Both show up on the other person's My work page so nothing gets lost in Teams.
import type { Ask, HubConfig, HubState, Person, WorkItem } from './types';
import { assignable, offOn, todayISO } from './logic';

const DAY = 864e5;
const OPEN = new Set(['open', 'on-it']);
export const isOpenAsk = (a: Ask) => OPEN.has(a.status);

/** Requests waiting on me, oldest first (on-it after new ones). */
export function asksForMe(state: HubState, me: string): Ask[] {
  return (state.asks ?? [])
    .filter((a) => a.to === me && isOpenAsk(a) && state.items.has(a.item))
    .sort((a, b) => Number(a.status === 'on-it') - Number(b.status === 'on-it') || a.ts.localeCompare(b.ts));
}

/** What I asked: still open, plus anything answered in the last week. */
export function myAsks(state: HubState, me: string, now = new Date()): Ask[] {
  return (state.asks ?? [])
    .filter((a) => a.from === me && state.items.has(a.item) && (isOpenAsk(a) || (!!a.updated && now.getTime() - new Date(a.updated).getTime() < 7 * DAY && a.status !== 'withdrawn')))
    .sort((a, b) => (b.updated ?? b.ts).localeCompare(a.updated ?? a.ts));
}

/** Open requests on one ticket. */
export const asksOn = (state: HubState, itemId: string) => (state.asks ?? []).filter((a) => a.item === itemId);

/** Who an @word refers to: a username, a first name, or a full name without spaces ("@CathyGarcia"). */
export function personForMention(cfg: HubConfig, word: string): Person | undefined {
  const k = word.toLowerCase();
  const people = assignable(cfg);
  return (
    people.find((p) => p.username.toLowerCase() === k) ??
    people.find((p) => p.name.replace(/\s+/g, '').toLowerCase() === k) ??
    (() => {
      const firsts = people.filter((p) => p.name.split(/\s+/)[0].toLowerCase() === k);
      return firsts.length === 1 ? firsts[0] : undefined;
    })()
  );
}

/** Usernames mentioned in a piece of text. */
export function mentionsIn(cfg: HubConfig, text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(^|[^\w@])@([A-Za-z][\w.-]*)/g)) {
    const p = personForMention(cfg, m[2].replace(/[.-]+$/, ''));
    if (p) out.add(p.username);
  }
  return [...out];
}

export interface Mention { item: WorkItem; by: string; text: string; ts: string; id: string }

/** Comments that mention me in the last `days`, newest first (not my own). */
export function mentionsOf(state: HubState, me: string, now = new Date(), days = 14): Mention[] {
  const since = now.getTime() - days * DAY;
  const out: Mention[] = [];
  for (const i of state.items.values())
    for (const c of i.comments)
      if (c.user !== me && new Date(c.ts).getTime() >= since && mentionsIn(state.config, c.text).includes(me)) out.push({ item: i, by: c.user, text: c.text, ts: c.ts, id: c.id });
  return out.sort((a, b) => b.ts.localeCompare(a.ts));
}

const names = (v?: string | string[]) => (Array.isArray(v) ? v : (v ?? '').split('/')).map((x) => x.trim()).filter(Boolean);

/**
 * Who to ask about a ticket: the system's owners first (primary, then backups), then everyone else.
 * People who are off today are left out, and so is the asker. If someone else owns the ticket, they come first.
 */
export function suggestHelpers(state: HubState, item: WorkItem, me: string): { username: string; why?: string }[] {
  const cfg = state.config;
  const today = todayISO();
  const sys = cfg.systems.find((s) => s.id === item.system);
  const ranked: { username: string; why?: string }[] = [];
  const add = (u: string | undefined, why?: string) => {
    const p = u ? cfg.people.find((x) => x.username === u || x.name.toLowerCase() === u.toLowerCase() || x.name.split(' ')[0].toLowerCase() === u.toLowerCase()) : undefined;
    if (!p || p.role === 'viewer' || p.username === me || ranked.some((r) => r.username === p.username) || offOn(cfg, p.username, today)) return;
    ranked.push({ username: p.username, why });
  };
  if (item.owner && item.owner !== me) add(item.owner, 'Owns this ticket');
  if (sys) {
    add(sys.primary, `Primary on ${sys.name}`);
    names(sys.secondary).forEach((u) => add(u, `Backup on ${sys.name}`));
    names(sys.third).forEach((u) => add(u, `Backup on ${sys.name}`));
  }
  for (const p of assignable(cfg)) add(p.username);
  return ranked;
}

/** What to type after @ so it points at exactly this person: their first name if no one shares it, else the full name run together. */
export function mentionToken(cfg: HubConfig, p: Person): string {
  const first = p.name.split(/\s+/)[0];
  if (/^[A-Za-z][\w.-]*$/.test(first) && personForMention(cfg, first)?.username === p.username) return first;
  const full = p.name.replace(/[^\w.-]+/g, '');
  if (/^[A-Za-z]/.test(full) && personForMention(cfg, full)?.username === p.username) return full;
  return p.username;
}

/** Teammates for the @ picker: names or usernames starting with what's typed (any word of the name), me last. */
export function mentionMatches(cfg: HubConfig, query: string, me?: string, max = 6): Person[] {
  const q = query.toLowerCase();
  const people = assignable(cfg).filter((p) => p.role !== 'viewer');
  const hit = (p: Person) => !q || p.username.toLowerCase().startsWith(q) || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.replace(/\s+/g, '').toLowerCase().startsWith(q);
  return people
    .filter(hit)
    .sort((a, b) => Number(a.username === me) - Number(b.username === me) || Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
    .slice(0, max);
}

/** The @word being typed just before the caret, if any. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | undefined {
  const m = /(^|[^\w@])@([A-Za-z][\w.-]*)?$/.exec(text.slice(0, caret));
  if (!m) return undefined;
  return { start: caret - (m[2]?.length ?? 0) - 1, query: m[2] ?? '' };
}
