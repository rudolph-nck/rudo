import type { AwayKind, Rotation, ShiftLength, Bucket, Column, DispatchShift, HubConfig, HubState, Level, Person, Priority, Role, SystemOwnership, TimeBucket, WorkItem } from './types';
import { LEVEL_LABEL } from './types';
import { dispatchOn, dispatchOwner, pausedOnSupport } from './dispatch';

// ---------------------------------------------------------------- dates

/** A calendar day (YYYY-MM-DD) that really exists, else undefined: a typo like a five-digit year must not break the page. */
export const validDay = (v: unknown): string | undefined =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T12:00:00Z')) && new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v ? v : undefined;

export const todayISO = (d = new Date()) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
export const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return todayISO(d);
};
export const daysBetween = (fromIso: string, to = new Date()) =>
  Math.max(0, Math.floor((to.getTime() - new Date(fromIso).getTime()) / 86400000));

export const isOverdue = (item: WorkItem, today = todayISO()) =>
  item.column !== 'Done' && !!item.next_update_due && item.next_update_due < today;

export const fmtShortDate = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export const fmtAge = (iso: string) => {
  const d = daysBetween(iso);
  if (d === 0) return 'today';
  if (d < 14) return `${d}d`;
  if (d < 70) return `${Math.floor(d / 7)}w`;
  return `${Math.floor(d / 30)}mo`;
};

// ---------------------------------------------------------------- scoring

/** score = (impact × urgency) ÷ effort. Range 0.2 – 25. */
export function computeScore(impact?: number, urgency?: number, effort?: number): number | undefined {
  if (!impact || !urgency || !effort) return undefined;
  return Math.round(((impact * urgency) / effort) * 10) / 10;
}

/** Suggested priority from the score. The team decides; this only pre-selects a button. */
export function suggestPriority(score?: number): Priority | undefined {
  if (score === undefined) return undefined;
  if (score >= 15) return 'P1';
  if (score >= 8) return 'P2';
  if (score >= 3) return 'P3';
  return 'P4';
}

const PRIORITY_ORDER: Record<Priority, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };

/** Map free-text Service Desk priority ("High", "P2 - High", "Urgent") to P1–P4. */
export function mapSourcePriority(raw?: string): Priority | undefined {
  if (!raw) return undefined;
  const s = raw.toLowerCase();
  const m = s.match(/\bp\s*([1-4])\b/);
  if (m) return ('P' + m[1]) as Priority;
  if (/(critical|urgent|emergency|highest)/.test(s)) return 'P1';
  if (/(high|vip)/.test(s)) return 'P2';
  if (/(medium|normal|moderate)/.test(s)) return 'P3';
  if (/(low|lowest|planning)/.test(s)) return 'P4';
  return undefined;
}

// ---------------------------------------------------------------- people & roles

export function findPerson(config: HubConfig, key?: string): Person | undefined {
  if (!key) return undefined;
  const k = String(key).trim().toLowerCase();
  return config.people.find(
    (p) => p.username.toLowerCase() === k || p.name.toLowerCase() === k || (p.sdName && p.sdName.toLowerCase() === k),
  );
}

/** The person whose sign-in name this is. Roles and permissions go by this alone: a display name or a Service Desk
 *  name that happens to match someone else must never lend their role. */
export function personByUsername(config: HubConfig, username?: string): Person | undefined {
  if (!username) return undefined;
  const k = String(username).trim().toLowerCase();
  return config.people.find((p) => p.username.toLowerCase() === k);
}

/**
 * Hub person for a Service Desk technician name ("Wesley Wilson", "Cathy E. Garcia"). Tries sdName, then
 * username/name, then a unique first-name match among non-viewers ("Wes" ~ "Wesley"). Undefined when the
 * technician isn't on the hub (e.g. someone on another team).
 */
/** The ownership map's names as hub usernames. A map that says "noelle" or "Noelle Smith" when her username is
 *  something else would otherwise never match her tickets (counts of 0, her own work looking off-path). */
export function canonicalizeSystems(config: HubConfig): void {
  const canon = (u?: string) => {
    if (!u?.trim()) return u;
    return (findPerson(config, u) ?? personForSourceName(config, u))?.username ?? u.trim();
  };
  for (const s of config.systems ?? []) {
    s.primary = canon(s.primary);
    if (Array.isArray(s.secondary)) s.secondary = s.secondary.map((x) => canon(x)!).filter(Boolean);
    else s.secondary = canon(s.secondary);
    if (Array.isArray(s.third)) s.third = s.third.map((x) => canon(x)!).filter(Boolean);
    else s.third = canon(s.third);
  }
}

export function personForSourceName(config: HubConfig, raw?: string): Person | undefined {
  const name = raw?.trim();
  if (!name || /^(not assigned|-|unassigned)$/i.test(name)) return undefined;
  const k = name.toLowerCase().replace(/^retained until [\d/]+ - /, '').replace(/\s+/g, ' ');
  const known = (p: Person) => [p.sdName, ...(p.aliases ?? [])].filter((x): x is string => !!x).map((x) => x.trim().toLowerCase().replace(/\s+/g, ' '));
  // 1. Exact: Service Desk name or any alternate name (e.g. the person's Wrike name).
  const exact = config.people.find((p) => known(p).includes(k));
  if (exact) return exact;
  const direct = findPerson(config, name);
  if (direct) return direct;
  // 1b. A login instead of a display name ("mcariglino", "DOMAIN\\mcariglino", "mcariglino@corp.com"): the
  //     person's email name, or first initial + last name of their full name.
  const login = k.replace(/^.*\\/, '').replace(/@.*$/, '');
  if (/^[a-z0-9._-]{3,}$/.test(login)) {
    const logins = (p: Person) => {
      const out = new Set<string>();
      const mail = p.email?.trim().toLowerCase().split('@')[0];
      if (mail) out.add(mail);
      for (const full of [...known(p), p.name.trim().toLowerCase()]) {
        const q = full.replace(/[^a-z ]/g, '').split(' ').filter(Boolean);
        if (q.length > 1) { out.add(q[0][0] + q[q.length - 1]); out.add(q[0] + '.' + q[q.length - 1]); }
      }
      return out;
    };
    const byLogin = config.people.filter((p) => p.role !== 'viewer' && logins(p).has(login));
    if (byLogin.length === 1) return byLogin[0];
  }
  // 2. Same last name and same first three letters as a known full name ("Catherine Garcia" ~ "Cathy E. Garcia").
  const parts = k.split(' ');
  const [first, last] = [parts[0], parts[parts.length - 1]];
  const fuzzy = config.people.filter((p) =>
    p.role !== 'viewer' &&
    known(p).some((kn) => {
      const q = kn.split(' ');
      return parts.length > 1 && q.length > 1 && q[q.length - 1] === last && q[0].slice(0, 3) === first.slice(0, 3);
    }),
  );
  if (fuzzy.length === 1) return fuzzy[0];
  // 3. Unique first-name match for people with no known full name yet ("Wesley Wilson" ~ "Wes").
  const hits = config.people.filter((p) => {
    if (p.role === 'viewer' || known(p).length) return false;
    const n = p.name.trim().toLowerCase();
    return first === n || (n.length >= 3 && first.startsWith(n)) || (first.length >= 3 && n.startsWith(first));
  });
  return hits.length === 1 ? hits[0] : undefined;
}

/** Several assignees ("Michael Cariglino, Wesley Wilson"): the hub owner is the first one on the team. */
export function ownersFromSource(config: HubConfig, raw?: string): { owner?: string; matched: string[]; names: string[] } {
  const names = (raw ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  const matched = names.map((n) => personForSourceName(config, n)?.username).filter((u): u is string => !!u);
  return { owner: matched[0], matched: [...new Set(matched)], names };
}

/** System from the ownership map whose name or aliases match an SD sub-category (or category). */
export function systemForCategory(config: HubConfig, ...cats: (string | undefined)[]) {
  for (const c of cats.flatMap((x) => (x ?? '').split(',').map((y) => y.trim()))) {
    const k = c?.trim().toLowerCase();
    if (!k) continue;
    const s = config.systems.find((x) => x.name.toLowerCase() === k || x.aliases?.some((a) => a.trim().toLowerCase() === k));
    if (s) return s.id;
  }
  return undefined;
}

/** People who carry work: every analyst, plus a manager marked `works: true` (Nick). Team view, capacity and WIP use this. */
export const analysts = (config: HubConfig) => config.people.filter((p) => p.role === 'analyst' || (p.role === 'manager' && p.works));
export const assignable = (config: HubConfig) => config.people.filter((p) => p.role !== 'viewer');

export const roleOf = (config: HubConfig, username: string): Role | undefined => personByUsername(config, username)?.role;

/**
 * Manager always; analysts when analystsCanGrade; and whoever is on level 1 support on `date` (triage is the
 * support job), unless supportCanTriage is false.
 */
export const canGrade = (config: HubConfig, username: string, at: string | Date = new Date()) => {
  const r = roleOf(config, username);
  if (r === 'manager' || (r === 'analyst' && config.analystsCanGrade)) return true;
  return r === 'analyst' && config.supportCanTriage !== false && currentDispatch(config, at)?.analyst === username;
};

/** Time-off entry covering `date` for this person, if any. */
export const offOn = (config: HubConfig, username: string | undefined, date = todayISO()) =>
  username ? (config.timeOff ?? []).find((t) => t.username === username && t.from <= date && date <= t.to) : undefined;

/** Time-off entries that overlap a date range. */
export const offDuring = (config: HubConfig, username: string, from: string, to: string) =>
  (config.timeOff ?? []).filter((t) => t.username === username && t.from <= to && t.to >= from);

export const initials = (p?: Person, fallback?: string) => {
  if (p?.initials) return p.initials;
  const n = p?.name ?? fallback ?? '?';
  const parts = n.trim().split(/\s+/);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : n.slice(0, 2)).toUpperCase();
};

// ---------------------------------------------------------------- dispatch

/** Last day of a shift that starts on `from`. */
export function shiftEnd(from: string, len: ShiftLength): string {
  if (len === 'week') return addDays(from, 6);
  if (len === '2weeks') return addDays(from, 13);
  const d = new Date(from + 'T12:00:00');
  // A month later, minus a day: Dec 1 -> Dec 31, Dec 15 -> Jan 14.
  const n = new Date(d.getFullYear(), d.getMonth() + 1, d.getDate(), 12);
  return addDays(todayISO(n), -1);
}

/** First day of a shift that ends on `to` (inverse of shiftEnd). */
export function shiftStart(to: string, len: ShiftLength): string {
  if (len === 'week') return addDays(to, -6);
  if (len === '2weeks') return addDays(to, -13);
  const d = new Date(addDays(to, 1) + 'T12:00:00');
  return todayISO(new Date(d.getFullYear(), d.getMonth() - 1, d.getDate(), 12));
}

const isOut = (r: Rotation, username: string, onDate: string) =>
  r.out.some((o) => o.username === username && (!o.until || o.until >= onDate));

/**
 * Level 1 shifts from the rotation: the current shift, then the running order from the person after the current
 * one, skipping anyone out on the shift's start date. Backup = whoever is up next.
 */
export function rotationShifts(config: HubConfig, count = 12): DispatchShift[] {
  const r = config.rotation;
  if (!r || !r.order?.length || !r.current?.analyst || !validDay(r.current.until)) return []; // no real end date: no schedule to work out
  const eligible = (d: string) => r.order.filter((u) => !isOut(r, u, d));
  const out: DispatchShift[] = [];
  let idx = r.order.indexOf(r.current.analyst);
  let from = shiftStart(r.current.until, r.shift);
  out.push({ analyst: r.current.analyst, from, to: r.current.until, escalation: r.escalation, generated: true });
  from = addDays(r.current.until, 1);
  for (let n = 0; n < count && out.length < count + 1; n++) {
    if (!eligible(from).length) break;
    let guard = 0;
    do {
      idx = (idx + 1) % r.order.length;
    } while (isOut(r, r.order[idx], from) && ++guard <= r.order.length);
    const to = shiftEnd(from, r.shift);
    out.push({ analyst: r.order[idx], from, to, escalation: r.escalation, generated: true });
    from = addDays(to, 1);
  }
  out.forEach((s, i) => (s.backup = out[i + 1]?.analyst));
  return out;
}

/** The `n` shifts before the current one, walking the running order backwards (for shift history). */
export function pastShifts(config: HubConfig, n = 6): DispatchShift[] {
  const r = config.rotation;
  if (!r || !r.order?.length || !r.current?.analyst || !validDay(r.current.until)) return [];
  const out: DispatchShift[] = [];
  let idx = r.order.indexOf(r.current.analyst);
  let to = addDays(shiftStart(r.current.until, r.shift), -1);
  for (let k = 0; k < n; k++) {
    const from = shiftStart(to, r.shift);
    let guard = 0;
    do {
      idx = (idx - 1 + r.order.length) % r.order.length;
    } while (isOut(r, r.order[idx], from) && ++guard <= r.order.length);
    out.unshift({ analyst: r.order[idx], from, to, escalation: r.escalation, generated: true });
    to = addDays(from, -1);
  }
  return out;
}

/**
 * The schedule people see: rotation shifts with covers and swaps cut into them. A cover replaces the rotation for
 * exactly its dates; the rest of the original shift stays with the rotation person.
 */
export function schedule(config: HubConfig, count = 12, back = 0): DispatchShift[] {
  const covers = config.dispatch.map((s) => ({ ...s, generated: false, escalation: s.escalation ?? config.rotation?.escalation })).sort((a, b) => a.from.localeCompare(b.from));
  const out: DispatchShift[] = [];
  const base = [...pastShifts(config, back), ...rotationShifts(config, count)];
  for (const shift of base) {
    let cursor = shift.from;
    for (const c of covers.filter((c) => c.from <= shift.to && c.to >= shift.from)) {
      if (c.from > cursor) out.push({ ...shift, from: cursor, to: addDays(c.from, -1) });
      cursor = addDays(c.to, 1) > cursor ? addDays(c.to, 1) : cursor;
    }
    if (cursor <= shift.to) out.push({ ...shift, from: cursor });
  }
  covers.forEach((c) => {
    const under = base.find((s) => s.from <= c.from && c.from <= s.to);
    out.push({ ...c, coverFor: c.coverFor ?? under?.analyst });
  });
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

/** Upcoming shifts whose person has time off during it with no cover in place for those days. */
export function coverageGaps(config: HubConfig, count = 12, today = todayISO()) {
  return schedule(config, count)
    .filter((s) => s.to >= today)
    .flatMap((s) =>
      offDuring(config, s.analyst, s.from, s.to).map((t) => ({
        shift: s,
        off: t,
        from: t.from > s.from ? t.from : s.from,
        to: t.to < s.to ? t.to : s.to,
      })),
    );
}

/** Hour the rotation hands over on a shift's last day (8 = the shift "until Dec 14" ends Dec 14 at 8 AM, and the
 *  next person takes over then). 24 = at the end of the last day. */
export const DEFAULT_HANDOVER_HOUR = 8;
export const handoverHour = (config: HubConfig) => {
  const h = config.rotation?.handoverHour;
  return typeof h === 'number' && h >= 0 && h <= 24 ? h : DEFAULT_HANDOVER_HOUR;
};

/** The rotation day a moment falls in. Rotation shifts are stored as whole dates; a shift running `from`..`to`
 *  really runs from the day before `from` at the handover hour to `to` at the handover hour. Shifting the clock
 *  forward by (24 - hour) maps that span onto its dates. */
export function rotationDay(config: HubConfig, at: Date = new Date()): string {
  const h = handoverHour(config);
  return todayISO(new Date(at.getTime() + (24 - h) * 3600000));
}

/** When a shift starts and ends, as moments. Rotation shifts hand over at the handover hour; covers and swaps are
 *  whole calendar days. */
export function shiftStartAt(config: HubConfig, s: DispatchShift): Date {
  if (!s.generated) return new Date(s.from + 'T00:00:00');
  const h = handoverHour(config);
  const d = new Date(addDays(s.from, -1) + 'T00:00:00');
  d.setHours(h);
  return d;
}
export function shiftEndAt(config: HubConfig, s: DispatchShift): Date {
  if (!s.generated) return new Date(addDays(s.to, 1) + 'T00:00:00');
  const h = handoverHour(config);
  const d = new Date(s.to + 'T00:00:00');
  d.setHours(h);
  return d;
}
const fmtHour = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: d.getMinutes() ? '2-digit' : undefined });
/** "Dec 14, 8 AM" for a rotation shift's end; "Dec 14" (end of that day) for a cover. */
export function fmtShiftEnd(config: HubConfig, s: DispatchShift): string {
  if (!s.generated || handoverHour(config) === 24) return fmtShortDate(s.to);
  return `${fmtShortDate(s.to)}, ${fmtHour(shiftEndAt(config, s))}`;
}
/** "Dec 7, 8 AM" for a rotation shift's start; "Dec 8" for a cover. */
export function fmtShiftStart(config: HubConfig, s: DispatchShift): string {
  if (!s.generated || handoverHour(config) === 24) return fmtShortDate(s.from);
  const d = shiftStartAt(config, s);
  return `${fmtShortDate(todayISO(d))}, ${fmtHour(d)}`;
}
export const fmtShiftRange = (config: HubConfig, s: DispatchShift) => `${fmtShiftStart(config, s)} – ${fmtShiftEnd(config, s)}`;

/** The shift in `shifts` that holds a moment (or a whole date, given a string): covers by calendar date first,
 *  then rotation shifts by rotation day. */
export function shiftAt(config: HubConfig, shifts: DispatchShift[], at: string | Date = new Date()): DispatchShift | undefined {
  const day = typeof at === 'string' ? at : todayISO(at);
  const rday = typeof at === 'string' ? at : rotationDay(config, at);
  return (
    shifts.find((s) => !s.generated && s.from <= day && day <= s.to) ??
    shifts.find((s) => s.generated && s.from <= rday && rday <= s.to)
  );
}

/** Who is on support at a moment (default now). A string date means that whole day, as before. */
export function currentDispatch(config: HubConfig, at: string | Date = new Date(), ahead = 2): DispatchShift | undefined {
  // A cover/swap wins over the rotation for its dates. `ahead`: how many future shifts to project (for planning).
  const covers = config.dispatch.map((s) => ({ ...s, generated: false }));
  // The saved rotation only names the current shift; the order runs on from there. Project far enough to reach
  // `at`, so support doesn't go unowned just because nobody re-saved the rotation for a few shifts.
  const until = config.rotation?.current?.until;
  const day = typeof at === 'string' ? at : todayISO(at);
  if (until && validDay(until) && validDay(day) && day > until) {
    const per = config.rotation?.shift === 'week' ? 7 : config.rotation?.shift === '2weeks' ? 14 : 28;
    const gap = Math.round((Date.parse(day + 'T12:00:00Z') - Date.parse(until + 'T12:00:00Z')) / 864e5);
    ahead = Math.max(ahead, Math.min(80, Math.ceil(gap / per) + 2));
  }
  return shiftAt(config, [...covers, ...rotationShifts(config, ahead)], at);
}
export interface SupportNow {
  /** Who handles support right now: the dispatcher, or their backup while the dispatcher is away or off. */
  analyst?: string;
  dispatcher?: string;
  /** The dispatcher's backup: the shift's backup, else whoever is next in the rotation. */
  backup?: string;
  covering: boolean;
  away?: { until: string; kind: AwayKind };
  offToday: boolean;
}

/** Who is on support at this moment. If the dispatcher has stepped away (lunch, a meeting) or is off today, their
 *  backup covers; if the backup is away or off too, the escalation point does. */
export function supportNow(state: Pick<HubState, 'config' | 'away'>, now = new Date()): SupportNow {
  const cfg = state.config;
  const today = todayISO(now);
  const cur = currentDispatch(cfg, now);
  if (!cur) return { covering: false, offToday: false };
  const backup = cur.backup ?? nextDispatch(cfg, now)?.analyst;
  const awayOf = (u?: string) => { const a = u ? state.away?.[u] : undefined; return a && new Date(a.until) > now ? a : undefined; };
  const away = awayOf(cur.analyst);
  const offToday = !!offOn(cfg, cur.analyst, today);
  const free = (u?: string) => !!u && u !== cur.analyst && !offOn(cfg, u, today) && !awayOf(u);
  if (away || offToday) {
    const cover = free(backup) ? backup : free(cur.escalation) ? cur.escalation : undefined;
    if (cover) return { analyst: cover, dispatcher: cur.analyst, backup, covering: true, away, offToday };
  }
  return { analyst: cur.analyst, dispatcher: cur.analyst, backup, covering: false, away, offToday };
}

export function nextDispatch(config: HubConfig, at: string | Date = new Date()): DispatchShift | undefined {
  const cur = currentDispatch(config, at);
  const after = cur ? cur.to : typeof at === 'string' ? at : rotationDay(config, at);
  return schedule(config, 3).filter((s) => s.from > after).sort((a, b) => a.from.localeCompare(b.from))[0];
}

// ---------------------------------------------------------------- ranking

/** Ranked list (To Do by default, or Ready) of a bucket, in rank order. */
export function rankedList(state: HubState, bucket: Bucket, column: Column = 'To Do'): WorkItem[] {
  return [...state.items.values()]
    .filter((i) => i.column === column && i.bucket === bucket && !i.stale)
    .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9));
}

/**
 * Rank key for dropping an item at `index` within `list` (which must not contain the item).
 * Midpoint between neighbours; returns undefined when the gap is too small, so the caller normalizes.
 */
export function rankKeyAt(list: WorkItem[], index: number): number | undefined {
  const prev = list[index - 1]?.rankKey;
  const next = list[index]?.rankKey;
  if (prev === undefined && next === undefined) return 1;
  if (prev === undefined) return (next as number) - 1;
  if (next === undefined) return prev + 1;
  const mid = (prev + next) / 2;
  if (next - prev < 1e-6 || mid === prev || mid === next) return undefined;
  return mid;
}

/** Where score ordering would put a newly graded item: after all higher priorities / better scores. */
export function suggestedRankIndex(list: WorkItem[], priority: Priority, score = 0): number {
  const idx = list.findIndex((other) => {
    const op = PRIORITY_ORDER[other.priority ?? 'P4'];
    const p = PRIORITY_ORDER[priority];
    if (p !== op) return p < op;
    return score > (other.score ?? 0);
  });
  return idx === -1 ? list.length : idx;
}

// ---------------------------------------------------------------- owner suggestion

export interface OwnerSuggestion {
  username: string;
  slot: 'primary' | 'secondary' | 'third';
  reason: string;
}

/**
 * Suggests the owner for a system from the ownership map, alternating between primary and secondary.
 * Whoever owns fewer graded items for the system is next; ties go to whoever did not get the most recent one.
 */
function suggestOwnerRaw(state: HubState, systemId?: string, excludeItem?: string): OwnerSuggestion | undefined {
  const sys = state.config.systems.find((s) => s.id === systemId);
  if (!sys) return undefined;
  const primary = sys.primary;
  const secondary = ownerList(sys.secondary)[0];
  if (!primary && !secondary) return undefined;
  if (!secondary) return { username: primary!, slot: 'primary', reason: 'Only owner on the map' };
  if (!primary) return { username: secondary, slot: 'secondary', reason: 'No primary on the map' };
  const graded = [...state.items.values()].filter((i) => i.system === sys.id && i.graded && i.id !== excludeItem);
  const pc = graded.filter((i) => i.owner === primary).length;
  const sc = graded.filter((i) => i.owner === secondary).length;
  const last = graded
    .filter((i) => i.owner === primary || i.owner === secondary)
    .sort((a, b) => (b.graded ?? '').localeCompare(a.graded ?? ''))[0];
  const nameOf = (u: string) => findPerson(state.config, u)?.name ?? u;
  if (pc === sc) {
    if (last?.owner === primary)
      return { username: secondary, slot: 'secondary', reason: `Last ${sys.name} item went to ${nameOf(primary)}` };
    return { username: primary, slot: 'primary', reason: last ? `Last ${sys.name} item went to ${nameOf(secondary)}` : 'First item for this system' };
  }
  return pc < sc
    ? { username: primary, slot: 'primary', reason: `${nameOf(primary)} ${pc} vs ${nameOf(secondary)} ${sc} on ${sys.name}` }
    : { username: secondary, slot: 'secondary', reason: `${nameOf(secondary)} ${sc} vs ${nameOf(primary)} ${pc} on ${sys.name}` };
}

// ---------------------------------------------------------------- when could someone get to it

/** Hands-on hours for a ticket effort grade 1..5 (midpoints of "<1 hr", "1–4 hrs", "~1 day", "2–3 days", "1 wk+"). */
export const TICKET_EFFORT_HOURS = [0.5, 2.5, 6, 20, 40];
/** Hours a piece of ticket work takes. Projects run on their own weekly time slice, so they don't queue here. */
export function effortHours(i: { effort?: number; bucket?: Bucket }): number {
  if (i.bucket === 'Project') return 0;
  return TICKET_EFFORT_HOURS[Math.min(5, Math.max(1, i.effort ?? 2)) - 1];
}

export const isWorkday = (cfg: HubConfig, iso: string) => {
  const dow = new Date(iso + 'T12:00:00').getDay();
  return dow !== 0 && dow !== 6 && !(cfg.commStandard?.holidays ?? []).includes(iso);
};

/** Someone's time off that starts today or within the next `days` workdays (for "out tomorrow for 3 weeks"). */
export function outSoon(cfg: HubConfig, username: string, today = todayISO(), days = 1) {
  let d = today;
  for (let k = 0; k <= days; ) {
    const off = offOn(cfg, username, d);
    if (off && off.kind !== 'partial') return off;
    d = addDays(d, 1);
    if (isWorkday(cfg, d)) k++;
    if (d > addDays(today, 14)) break;
  }
  return undefined;
}

export interface Fit {
  username: string;
  /** Hours of equal-or-higher priority ticket work already on their plate (To Do and Doing). */
  ahead: number;
  /** This ticket's hours. */
  hours: number;
  /** Ticket hours they have in a working day (less on their support week). */
  perDay: number;
  /** First workday they could start it, and the workday they'd finish it. */
  start: string;
  finish: string;
  /** Time off that interrupts the work (or starts before they'd get to it). */
  off?: ReturnType<typeof offOn>;
  supportWeek: boolean;
}

/**
 * When `username` could finish a ticket of this size and priority: the work already ahead of it on their list
 * (same or higher priority), their daily ticket hours (lower on a support week), and their time off.
 */
export function fitFor(state: HubState, username: string, t: { priority?: Priority; effort?: number; bucket?: Bucket; excludeItem?: string }, today = todayISO()): Fit {
  const cfg = state.config;
  const rank = (p?: Priority) => PRIORITY_ORDER[p ?? 'P4'];
  const mine = rank(t.priority);
  const ahead = [...state.items.values()]
    .filter((i) => i.owner === username && i.id !== t.excludeItem && !i.stale && (i.column === 'To Do' || i.column === 'Doing') && rank(i.priority) <= mine)
    .reduce((h, i) => h + effortHours(i), 0);
  const hours = effortHours({ effort: t.effort, bucket: t.bucket === 'Project' ? 'Support' : t.bucket });
  let need = ahead + hours;
  let d = today;
  let start = '';
  let off: Fit['off'];
  let supportWeek = false;
  let perDay = 0;
  for (let guard = 0; guard < 120; guard++, d = addDays(d, 1)) {
    if (!isWorkday(cfg, d)) continue;
    const o = offOn(cfg, username, d);
    const cap = capacityFor(cfg, username, d);
    const day = Math.max(0.5, (cap.hours.owner_tickets + cap.hours.maintenance) / 5) * (o?.kind === 'partial' ? 0.5 : 1);
    if (d === today || !perDay) { perDay = day; supportWeek = cap.label === 'Support week'; }
    if (o && o.kind !== 'partial') { off = off ?? o; continue; }
    if (!start && need - hours <= day) start = d;
    need -= day;
    if (need <= 0) return { username, ahead, hours, perDay, start: start || d, finish: d, off, supportWeek };
  }
  return { username, ahead, hours, perDay, start: start || d, finish: d, off, supportWeek };
}

const workdaysBetween = (cfg: HubConfig, from: string, to: string) => {
  let n = 0;
  for (let d = from; d < to; d = addDays(d, 1)) if (isWorkday(cfg, d)) n++;
  return n;
};
const fmtWhen = (cfg: HubConfig, iso: string, today: string) => {
  if (iso === today) return 'today';
  const n = workdaysBetween(cfg, today, iso);
  if (n <= 1) return 'tomorrow';
  return n < 5 ? new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' }) : fmtShortDate(iso);
};

/** The reason line for a fit: "can finish it today (2.5 h ahead)" / "out Dec 16 – Jan 5". */
export function fitReason(cfg: HubConfig, f: Fit, today = todayISO()): string {
  const who = findPerson(cfg, f.username)?.name ?? f.username;
  const ahead = f.ahead ? `${Math.round(f.ahead * 2) / 2} h ahead of it` : 'nothing ahead of it';
  const bits = [`${who} could finish it ${fmtWhen(cfg, f.finish, today)} (${ahead})`];
  if (f.supportWeek) bits.push('on support');
  return bits.join(', ');
}

export interface SuggestOpts { priority?: Priority; effort?: number; bucket?: Bucket; today?: string }

/**
 * Owner suggestion from the ownership map. Everyone listed for the system (primary, secondary, then third) is
 * checked for when they could actually finish it: work already ahead of it on their list, their ticket hours per
 * day (less on a support week), and time off. Anyone off today or out from tomorrow is skipped. The earliest
 * finish wins; on the same day the primary/secondary order and the usual alternation decide.
 */
export function suggestOwner(state: HubState, systemId?: string, excludeItem?: string, opts: SuggestOpts = {}): OwnerSuggestion | undefined {
  // Dispatcher basics: the November 20 rule (primary for a P1, otherwise fewer open tickets, then alternate).
  if (dispatchOn(state.config)) return dispatchOwner(state, systemId, excludeItem, opts);
  const base = suggestOwnerRaw(state, systemId, excludeItem);
  const sys = state.config.systems.find((x) => x.id === systemId);
  if (!base || !sys) return base;
  const cfg = state.config;
  const today = opts.today ?? todayISO();
  const item = excludeItem ? state.items.get(excludeItem) : undefined;
  const t = { priority: opts.priority ?? item?.priority, effort: opts.effort ?? item?.effort, bucket: opts.bucket ?? item?.bucket, excludeItem };
  const name = (u: string) => findPerson(cfg, u)?.name ?? u;
  const slots: [string, OwnerSuggestion['slot']][] = [
    ...(sys.primary ? [[sys.primary, 'primary'] as [string, OwnerSuggestion['slot']]] : []),
    ...ownerList(sys.secondary).map((u): [string, OwnerSuggestion['slot']] => [u, 'secondary']),
    ...ownerList(sys.third).map((u): [string, OwnerSuggestion['slot']] => [u, 'third']),
  ].filter(([u], i, a) => a.findIndex(([x]) => x === u) === i);
  const outNote = (u: string) => {
    const o = outSoon(cfg, u, today);
    return o ? `${name(u)} is out ${o.from <= today ? 'until' : `${fmtShortDate(o.from)} –`} ${fmtShortDate(o.to)}` : undefined;
  };
  const skipped = slots.map(([u]) => outNote(u)).filter(Boolean) as string[];
  const avail = slots.filter(([u]) => !outSoon(cfg, u, today));
  // Third backups only when nobody on primary/secondary can take it.
  const front = avail.filter(([, s]) => s !== 'third');
  const pool = front.length ? front : avail;
  if (!pool.length) return { ...base, reason: `Everyone listed for ${sys.name} is out (${skipped.join('; ')})` };
  const fits = pool.map(([u, slot]) => ({ u, slot, f: fitFor(state, u, t, today) }));
  const order = (u: string) => (u === base.username ? 0 : 1);
  const listed = (u: string) => slots.findIndex(([x]) => x === u);
  fits.sort((a, b) => a.f.finish.localeCompare(b.f.finish) || order(a.u) - order(b.u) || listed(a.u) - listed(b.u));
  const best = fits[0];
  const others = fits.slice(1).map((x) => `${name(x.u)} ${fmtWhen(cfg, x.f.finish, today)}`);
  const reason = [fitReason(cfg, best.f, today), others.length ? `vs ${others.join(', ')}` : '', ...skipped].filter(Boolean).join(' · ');
  return { username: best.u, slot: best.slot, reason };
}

/** A map slot as a list: "wes", ["trey", "noelle"] or nothing. */
export const ownerList = (v?: string | string[]) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);

export const systemName = (systems: SystemOwnership[], id?: string) => systems.find((s) => s.id === id)?.name ?? id;

// ---------------------------------------------------------------- WIP

export interface WipCheck {
  ok: boolean;
  messages: string[];
}

export const personWipLimit = (config: HubConfig, username: string) =>
  findPerson(config, username)?.wipLimit ?? config.defaultWipLimit;

export const doingFor = (state: HubState, username: string) =>
  [...state.items.values()].filter((i) => i.column === 'Doing' && i.owner === username && !i.stale);

/**
 * With the player on: a ticket the person just closed, or parked as waiting, in Service Desk from the hub has left
 * their hands, but its card stays in Doing until the next sync moves it. It doesn't count against a limit meanwhile.
 * With the player off this is never true, so limits count exactly as before.
 */
export function leftInServiceDesk(state: HubState, i: WorkItem): boolean {
  if (state.config.features?.player !== true) return false;
  const p = i.sdStatusSet;
  if (!p || i.source !== 'SD' || i.column !== 'Doing') return false;
  if ((state.snapshot?.generatedAt ?? '') >= p.ts) return false;
  const set = p.status.trim().toLowerCase();
  if ((i.source_status ?? '').trim().toLowerCase() === set) return false;
  const c = state.config;
  const inList = (l?: string[]) => (l ?? []).some((x) => { const k = x.trim().toLowerCase(); return k.endsWith('*') ? set.startsWith(k.slice(0, -1)) : k === set; });
  return inList(c.closedStatuses) || inList(c.resolvedStatuses) || inList(c.projectStatuses) || !!i.wait;
}
/** What counts against a person's limit right now. */
export const countedDoingFor = (state: HubState, username: string) => doingFor(state, username).filter((i) => !leftInServiceDesk(state, i));

/** Would moving `item` into Doing (owned by `owner`) break a limit? */
/** Weekly hours per bucket (about 40 h), by level; "support" applies to whoever is on their support shift. */
export const DEFAULT_CAPACITY_BY_LEVEL: Record<Level | 'support', Record<TimeBucket, number>> = {
  senior: { projects: 16, maintenance: 8, owner_tickets: 10, dispatch: 2, documentation: 4 },
  mid: { projects: 12, maintenance: 8, owner_tickets: 12, dispatch: 4, documentation: 4 },
  junior: { projects: 4, maintenance: 8, owner_tickets: 14, dispatch: 8, documentation: 6 },
  support: { projects: 2, maintenance: 4, owner_tickets: 8, dispatch: 20, documentation: 6 },
};

/** Whether someone is on support on any weekday from `fromISO` for `days` days. */
export function onSupportBetween(cfg: HubConfig, username: string, fromISO: string, days = 7): boolean {
  for (let k = 0; k < days; k++) if (currentDispatch(cfg, addDays(fromISO, k))?.analyst === username) return true;
  return false;
}

/** The weekly time split someone is measured against: support week first, then their level, then the team model. */
export function capacityFor(cfg: HubConfig, username: string, weekFromISO = todayISO()): { hours: Record<TimeBucket, number>; label: string } {
  const by = { ...DEFAULT_CAPACITY_BY_LEVEL, ...(cfg.capacityByLevel ?? {}) } as Record<Level | 'support', Record<TimeBucket, number>>;
  if (onSupportBetween(cfg, username, weekFromISO, 5)) return { hours: by.support, label: 'Support week' };
  const lvl = findPerson(cfg, username)?.level;
  if (lvl) return { hours: by[lvl], label: LEVEL_LABEL[lvl] };
  return { hours: cfg.capacityModel, label: 'Team model' };
}

export function checkWip(state: HubState, item: WorkItem, owner: string | undefined, toColumn: Column): WipCheck {
  const msgs: string[] = [];
  if (toColumn !== 'Doing' || (item.column === 'Doing' && item.owner === owner)) return { ok: true, messages: [] };
  // Forced priorities skip WIP limits; the move is logged with the expedite reason.
  if (item.expedite) return { ok: true, messages: [] };
  // WIP limits switched off during rollout (Settings → Rollout).
  if (state.config.features?.wip === false) return { ok: true, messages: [] };
  const cfg = state.config;
  const others = [...state.items.values()].filter((i) => i.column === 'Doing' && i.id !== item.id && !i.stale && !leftInServiceDesk(state, i));
  if (owner) {
    const p = findPerson(cfg, owner);
    const mine = others.filter((i) => i.owner === owner);
    const limit = personWipLimit(cfg, owner);
    if (mine.length + 1 > limit) msgs.push(`${p?.name ?? owner} would have ${mine.length + 1} in Doing (limit ${limit}).`);
    // On a support shift, projects pause: support work comes first.
    const shift = currentDispatch(cfg);
    // Dispatcher basics: a project with a hard deadline (a due date on the item) keeps moving.
    if (shift?.analyst === owner && pausedOnSupport(cfg, item)) msgs.push(`${p?.name ?? owner} is on support until ${fmtShiftEnd(cfg, shift)}: ${dispatchOn(cfg) ? 'projects without a hard deadline' : 'projects'} are paused during a support shift.`);
    const bl = item.bucket ? p?.bucketWip?.[item.bucket] : undefined;
    if (item.bucket && bl !== undefined) {
      const n = mine.filter((i) => i.bucket === item.bucket).length + 1;
      if (n > bl) msgs.push(`${p?.name ?? owner} would have ${n} ${item.bucket} items in Doing (limit ${bl}).`);
    }
  }
  if (item.bucket) {
    const tl = cfg.bucketWip[item.bucket];
    if (tl !== undefined) {
      const n = others.filter((i) => i.bucket === item.bucket).length + 1;
      if (n > tl) msgs.push(`The team would have ${n} ${item.bucket} items in Doing (bucket limit ${tl}).`);
    }
  }
  return { ok: msgs.length === 0, messages: msgs };
}

// ---------------------------------------------------------------- "needs you" tiles

export function needsAck(state: HubState, me: string, role: Role | undefined) {
  return [...state.items.values()].filter(
    (i) => !i.stale && i.owner && !i.acked && i.column !== 'Done' && i.column !== 'Intake' && (role === 'manager' || role === 'viewer' || i.owner === me),
  );
}
/** The hub's one meaning of "no owner": graded, open, nobody owns it here and no team member owns it in the source.
 *  (Intake is counted separately: grading sets the owner.) The Assign page's graded rows are exactly these. */
export function noOwner(state: HubState) {
  return [...state.items.values()].filter((i) => !i.stale && !i.owner && !i.ownerFromSource && i.column !== 'Done' && i.column !== 'Intake');
}
export function readyToClose(state: HubState, me: string, role: Role | undefined) {
  const items = [...state.items.values()];
  return items.filter((i) => {
    if (i.stale || i.column === 'Done') return false;
    if (role === 'analyst' && i.owner !== me) return false;
    if (i.sourceResolved) return true;
    const kids = items.filter((k) => k.parent_id === i.id);
    return kids.length > 0 && kids.every((k) => k.column === 'Done');
  });
}

export function priorityRank(p?: Priority) {
  return p ? PRIORITY_ORDER[p] : 9;
}
