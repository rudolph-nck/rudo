// Off-path work: tickets owned by someone who isn't listed on that system's ownership map (primary, secondary or
// third). Shows, per person, how much of their work is outside their platforms, and lists every such ticket.
import type { HubState, SystemOwnership, WorkItem } from './types';
import { analysts, outSoon, ownerList, suggestOwner, systemForCategory } from './logic';
import { closedAtOf, isClosedItem } from './trends';

export type OffScope = 'open' | '90d' | 'year';
export interface OffItem { item: WorkItem; system: SystemOwnership; listed: string[]; role?: 'primary' | 'secondary' | 'third' }
export interface OffPerson { user: string; total: number; mapped: number; onPath: number; off: number; unmapped: number; offPct: number }

export const listedOwners = (s: SystemOwnership) => [s.primary, ...ownerList(s.secondary), ...ownerList(s.third)].filter(Boolean) as string[];

export function offPath(state: HubState, scope: OffScope, now = new Date()) {
  const cfg = state.config;
  const from = scope === '90d' ? new Date(now.getTime() - 90 * 864e5) : scope === 'year' ? new Date(now.getFullYear(), 0, 1) : undefined;
  const inScope = (i: WorkItem) => {
    if (i.stale || !i.owner) return false;
    if (scope === 'open') return !isClosedItem(i);
    const c = closedAtOf(i);
    return !!c && c >= from! && c <= now;
  };
  const people = new Map<string, OffPerson>();
  const items: OffItem[] = [];
  const bySystem = new Map<string, { system: SystemOwnership; total: number; off: number }>();
  for (const i of state.items.values()) {
    if (!inScope(i)) continue;
    const p = people.get(i.owner!) ?? { user: i.owner!, total: 0, mapped: 0, onPath: 0, off: 0, unmapped: 0, offPct: 0 };
    p.total++;
    const sys = cfg.systems.find((s) => s.id === i.system);
    const listed = sys ? listedOwners(sys) : [];
    if (!sys || !listed.length) p.unmapped++;
    else {
      p.mapped++;
      const sb = bySystem.get(sys.id) ?? { system: sys, total: 0, off: 0 };
      sb.total++;
      if (listed.includes(i.owner!)) p.onPath++;
      else { p.off++; sb.off++; items.push({ item: i, system: sys, listed }); }
      bySystem.set(sys.id, sb);
    }
    people.set(i.owner!, p);
  }
  // Everyone who carries work shows, even with nothing in scope.
  for (const a of analysts(cfg)) if (!people.has(a.username)) people.set(a.username, { user: a.username, total: 0, mapped: 0, onPath: 0, off: 0, unmapped: 0, offPct: 0 });
  const rows = [...people.values()].map((p) => ({ ...p, offPct: p.mapped ? Math.round((p.off / p.mapped) * 100) : 0 })).sort((a, b) => b.off - a.off || b.offPct - a.offPct);
  const mapped = rows.reduce((a, b) => a + b.mapped, 0);
  const off = rows.reduce((a, b) => a + b.off, 0);
  const unmapped = rows.reduce((a, b) => a + b.unmapped, 0);
  items.sort((a, b) => (a.item.priority ?? 'P9').localeCompare(b.item.priority ?? 'P9') || a.item.created.localeCompare(b.item.created));
  return {
    people: rows,
    items,
    systems: [...bySystem.values()].filter((s) => s.off).sort((a, b) => b.off - a.off),
    totals: { mapped, off, unmapped, offPct: mapped ? Math.round((off / mapped) * 100) : 0 },
  };
}

// ---------------------------------------------------------------- tolerance, "No system" and putting people back on path

export const DEFAULT_TOLERANCE = 10;
export const toleranceOf = (state: HubState) => state.config.offPathTolerance ?? DEFAULT_TOLERANCE;

const OPEN_COLS = new Set(['Intake', 'Ready', 'To Do', 'Doing', 'Waiting', 'On Hold']);
const isOpen = (i: WorkItem) => !i.stale && !isClosedItem(i) && OPEN_COLS.has(i.column);

export interface SdPath { category: string; subcategory?: string; item?: string }
export const sdPathLabel = (p?: Partial<SdPath>) => [p?.category, p?.subcategory, p?.item].filter(Boolean).join(' › ');

/** The Service Desk category / sub-category / item to give a ticket for each system, learned from tickets that
 *  already map to it (the most common one wins). Systems nobody has filed a ticket under yet have none. */
export function sdPaths(state: HubState): Map<string, SdPath> {
  const counts = new Map<string, Map<string, { p: SdPath; n: number }>>();
  const add = (sys: string, p: SdPath) => {
    const m = counts.get(sys) ?? new Map();
    const k = sdPathLabel(p).toLowerCase();
    const c = m.get(k) ?? { p, n: 0 };
    c.n++;
    m.set(k, c);
    counts.set(sys, m);
  };
  const cats = new Map<string, string>(); // sub-category -> its category, as seen on any ticket
  for (const t of state.snapshot?.items ?? []) {
    if (t.source !== 'SD' || !t.category) continue;
    if (t.subcategory) cats.set(t.subcategory.toLowerCase(), t.category);
    const s = systemForCategory(state.config, t.subcategory, t.sd_item, t.category);
    if (s) add(s, { category: t.category, ...(t.subcategory ? { subcategory: t.subcategory } : {}), ...(t.sd_item ? { item: t.sd_item } : {}) });
  }
  const out = new Map<string, SdPath>();
  for (const [sys, m] of counts) out.set(sys, [...m.values()].sort((a, b) => b.n - a.n)[0].p);
  // A system whose alias is a sub-category we've seen (under some category) but with no ticket mapped yet.
  for (const s of state.config.systems) {
    if (out.has(s.id)) continue;
    for (const a of [s.name, ...(s.aliases ?? [])]) {
      const c = cats.get(a.trim().toLowerCase());
      if (c) { out.set(s.id, { category: c, subcategory: a.trim() }); break; }
    }
  }
  return out;
}

const GENERIC = new Set(['servers', 'server', 'phones', 'phone', 'email', 'access', 'other', 'general', 'misc', 'software', 'hardware', 'network']);

/** A best guess at the system from the ticket title: a system name or alias that appears in it as a whole word. */
export function guessSystem(state: HubState, i: WorkItem): { id: string; why: string } | undefined {
  const title = ` ${(i.title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  let best: { id: string; why: string; len: number } | undefined;
  for (const s of state.config.systems) {
    // The name, each part of a name like "VMware / servers" or "Network & firewall", and the aliases.
    const words = [s.name, ...s.name.split(/\s[/&]\s|\s*,\s*/), ...(s.aliases ?? [])];
    for (const w of words) {
      const k = w.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (k.length < 3 || GENERIC.has(k) || !title.includes(` ${k} `)) continue;
      if (!best || k.length > best.len) best = { id: s.id, why: `“${w}” is in the title`, len: k.length };
    }
  }
  return best && { id: best.id, why: best.why };
}

export interface NoSystemGroup { key: string; label: string; category?: string; subcategory?: string; item?: string; items: WorkItem[] }

/** Open tickets the hub can't tie to a system, grouped by their Service Desk category path. */
export function noSystem(state: HubState) {
  const groups = new Map<string, NoSystemGroup>();
  const items: WorkItem[] = [];
  for (const i of state.items.values()) {
    if (!isOpen(i) || (i.system && state.config.systems.some((s) => s.id === i.system))) continue;
    items.push(i);
    const label = sdPathLabel({ category: i.category, subcategory: i.subcategory, item: i.sd_item }) || (i.source === 'SD' ? 'No category in Service Desk' : `From ${i.source === 'Wrike' ? 'Wrike' : 'the hub'} (no category)`);
    const g = groups.get(label) ?? { key: label, label, category: i.category, subcategory: i.subcategory, item: i.sd_item, items: [] };
    g.items.push(i);
    groups.set(label, g);
  }
  return { items, groups: [...groups.values()].sort((a, b) => b.items.length - a.items.length) };
}

/** Moves needed so that `off / mapped` is at or under the tolerance, moving off-path tickets to a listed owner. */
export function movesNeeded(off: number, mapped: number, tolerancePct: number) {
  const t = tolerancePct / 100;
  if (!mapped || off / mapped <= t + 1e-9) return 0;
  if (t >= 1) return 0;
  return Math.max(0, Math.ceil((off - t * mapped) / (1 - t) - 1e-9));
}

export interface Move { item: WorkItem; from: string; system: SystemOwnership; to?: string; why: string; inProgress: boolean }
export interface OnTargetRow { user: string; mapped: number; off: number; offPct: number; need: number; after: number; afterPct: number }

/** The plan to bring everyone within tolerance (open work only): who is over, by how much, and which tickets to move
 *  to whom. Tickets not yet started go first; work already in Doing only when there's no other way. */
export function onTargetPlan(state: HubState, tolerancePct = toleranceOf(state), today?: string) {
  const o = offPath(state, 'open');
  const moves: Move[] = [];
  const rows: OnTargetRow[] = [];
  const gained = new Map<string, number>();
  const order = (i: WorkItem) => (i.column === 'Doing' ? 2 : i.column === 'Waiting' || i.column === 'On Hold' ? 1 : 0);
  for (const p of o.people) {
    const need = movesNeeded(p.off, p.mapped, tolerancePct);
    const theirs = o.items.filter((x) => x.item.owner === p.user).sort((a, b) => order(a.item) - order(b.item) || (b.item.created ?? '').localeCompare(a.item.created ?? ''));
    const picked = theirs.slice(0, need);
    for (const x of picked) {
      const s = suggestOwner(state, x.system.id, x.item.id);
      const to = s && s.username !== p.user && !outSoon(state.config, s.username, today) ? s.username : x.listed.find((u) => u !== p.user && !outSoon(state.config, u, today));
      if (to) gained.set(to, (gained.get(to) ?? 0) + 1);
      moves.push({ item: x.item, from: p.user, system: x.system, to, why: to ? (s?.username === to ? `Owns ${x.system.name} · ${s.reason}` : `Listed for ${x.system.name}`) : `Everyone listed for ${x.system.name} is off`, inProgress: x.item.column === 'Doing' });
    }
    const moved = picked.length;
    const after = p.off - moved;
    rows.push({ user: p.user, mapped: p.mapped, off: p.off, offPct: p.offPct, need, after, afterPct: p.mapped - moved ? Math.round((after / (p.mapped - moved)) * 100) : 0 });
  }
  const off = rows.reduce((a, r) => a + r.off, 0);
  const moved = moves.filter((m) => m.to).length;
  const mapped = o.totals.mapped;
  return {
    tolerance: tolerancePct,
    rows: rows.filter((r) => r.mapped > 0).sort((a, b) => b.need - a.need || b.offPct - a.offPct),
    moves,
    gained,
    team: { mapped, off, offPct: o.totals.offPct, afterPct: mapped ? Math.round(((off - moved) / mapped) * 100) : 0 },
  };
}
