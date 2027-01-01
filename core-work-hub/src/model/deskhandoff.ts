// The dispatcher's desk: the handoff note at the end of a support shift.
//
// On the last afternoon of a shift the note fills itself in from the hub: open P1s and P2s with owners, anything not
// filed or assigned, updates promised in the next three business days, and anything waiting on a vendor. The outgoing
// dispatcher adds one line and hands it over; the incoming one sees it first and presses Got it.
//
// What is saved (as a Team room post with an optional `handoff` field, so older tabs simply see a post) carries ticket
// ids, owners, dates and that one line. Titles are looked up on each computer and never saved here.
import type { DispatchShift, FeedPost, HandoffNote, HubConfig, HubState, WorkItem } from './types';
import { addDays, findPerson, isWorkday, pastShifts, rotationDay, rotationShifts, shiftEndAt, shiftStartAt, supportNow, todayISO, validDay } from './logic';
import { isOn } from './features';
import { maskNumbers } from './csv';

const DAY = 864e5;
const MAX_ROWS = 40;
export const HANDOFF_LINE_MAX = 280;
/** Updates promised in this many business days go on the note. */
export const PROMISED_WORKDAYS = 3;

const openNow = (cfg: HubConfig, i: WorkItem) => {
  if (i.column === 'Done' || i.stale || i.sourceClosed) return false;
  const s = (i.source_status ?? '').trim().toLowerCase();
  return !(cfg.closedStatuses ?? []).some((x) => { const p = x.trim().toLowerCase(); return p.endsWith('*') ? s.startsWith(p.slice(0, -1)) : s === p; });
};
const workdayAfter = (cfg: HubConfig, iso: string, n: number) => {
  let d = iso;
  for (let k = 0, guard = 0; k < n && guard < 60; guard++) { d = addDays(d, 1); if (isWorkday(cfg, d)) k++; }
  return d;
};

// ---------------------------------------------------------------- whose turn

export interface HandoffTurn {
  /** The rotation shift that holds this moment, the one before and the one after. */
  shift: DispatchShift;
  prev?: DispatchShift;
  next?: DispatchShift;
  start: Date;
  end: Date;
  /** Noon on the last workday before the shift ends: from here the outgoing dispatcher sees the note. */
  opens: Date;
}

/** The rotation shift at a moment, with the handoffs on either side. Covers and swaps don't move a handoff. */
export function handoffTurn(cfg: HubConfig, now = new Date()): HandoffTurn | undefined {
  const r = cfg.rotation;
  const until = validDay(r?.current?.until);
  if (!r || !until) return undefined;
  const per = r.shift === 'week' ? 7 : r.shift === '2weeks' ? 14 : 28;
  const gap = Math.round((Date.parse(todayISO(now) + 'T12:00:00Z') - Date.parse(until + 'T12:00:00Z')) / DAY);
  const ahead = Math.max(2, Math.min(80, Math.ceil(gap / per) + 2));
  const all = [...pastShifts(cfg, 2), ...rotationShifts(cfg, ahead)];
  const rday = rotationDay(cfg, now);
  const k = all.findIndex((s) => s.from <= rday && rday <= s.to);
  if (k < 0) return undefined;
  const shift = all[k];
  const end = shiftEndAt(cfg, shift);
  let opens = new Date(end.getTime() - 20 * 3600000);
  for (let d = todayISO(end), n = 0; n < 14; n++, d = addDays(d, -1)) {
    const noon = new Date(d + 'T12:00:00');
    if (isWorkday(cfg, d) && noon < end) { opens = noon; break; }
  }
  return { shift, prev: all[k - 1], next: all[k + 1], start: shiftStartAt(cfg, shift), end, opens };
}

// ---------------------------------------------------------------- the note fills itself in

export interface HandoffFill {
  open: { item: WorkItem; pri: 'P1' | 'P2'; owner?: string }[];
  unfiled: WorkItem[];
  unassigned: WorkItem[];
  promised: { item: WorkItem; date: string; owner?: string }[];
  vendor: { item: WorkItem; owner?: string; until?: string }[];
}

const onVendor = (i: WorkItem) => i.wait?.on === 'vendor' || /vendor|3rd party|third[- ]party/i.test(i.source_status ?? '');

/** What goes on the note right now. */
export function handoffFill(state: HubState, now = new Date()): HandoffFill {
  const cfg = state.config;
  const today = todayISO(now);
  const limit = workdayAfter(cfg, today, PROMISED_WORKDAYS);
  const all = [...state.items.values()].filter((i) => openNow(cfg, i)).sort((a, b) => a.created.localeCompare(b.created));
  const open = all
    .filter((i) => i.priority === 'P1' || i.priority === 'P2')
    .map((i) => ({ item: i, pri: i.priority as 'P1' | 'P2', owner: i.owner }))
    .sort((a, b) => a.pri.localeCompare(b.pri));
  const unfiled = all.filter((i) => i.column === 'Intake');
  // Ready is the pick-up bin: nobody has those on purpose.
  const unassigned = all.filter((i) => i.column !== 'Intake' && i.column !== 'Ready' && !i.owner && !i.source_owner);
  const promised = all
    .map((i) => {
      const dates = [validDay(i.next_update_due), validDay(i.commitment?.date)].filter((d): d is string => !!d && d <= limit).sort();
      return dates.length ? { item: i, date: dates[0], owner: i.owner } : undefined;
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => a.date.localeCompare(b.date));
  const vendor = all.filter(onVendor).map((i) => ({ item: i, owner: i.owner, until: i.wait?.on === 'vendor' ? validDay(i.wait.until) : undefined }));
  return { open, unfiled, unassigned, promised, vendor };
}

/** The part of the note that is saved: ids, owners and dates. */
export function toSaved(fill: HandoffFill, day: string, to: string | undefined, line?: string): HandoffNote {
  const t = maskNumbers((line ?? '').replace(/\s+/g, ' ').trim()).slice(0, HANDOFF_LINE_MAX);
  return {
    day,
    ...(to ? { to } : {}),
    open: fill.open.slice(0, MAX_ROWS).map((r) => ({ id: r.item.id, pri: r.pri, ...(r.owner ? { owner: r.owner } : {}) })),
    unfiled: fill.unfiled.slice(0, MAX_ROWS).map((i) => i.id),
    unassigned: fill.unassigned.slice(0, MAX_ROWS).map((i) => i.id),
    promised: fill.promised.slice(0, MAX_ROWS).map((r) => ({ id: r.item.id, date: r.date, ...(r.owner ? { owner: r.owner } : {}) })),
    vendor: fill.vendor.slice(0, MAX_ROWS).map((r) => ({ id: r.item.id, ...(r.owner ? { owner: r.owner } : {}), ...(r.until ? { until: r.until } : {}) })),
    ...(t ? { line: t } : {}),
  };
}

/** A saved note as the hub can safely use it. Anything that isn't an id, a person or a date is dropped. */
export function cleanHandoff(raw: unknown, mask: (s: string) => string = (s) => s): HandoffNote | undefined {
  const h = raw as Partial<Record<keyof HandoffNote, unknown>> | null | undefined;
  if (!h || typeof h !== 'object' || Array.isArray(h)) return undefined;
  const day = typeof h.day === 'string' ? validDay(h.day) : undefined;
  if (!day) return undefined;
  const id = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 80 && !/\s/.test(v) ? v : undefined);
  const who = (v: unknown) => (typeof v === 'string' && /^[\w.-]{1,40}$/.test(v) ? v : undefined);
  const date = (v: unknown) => (typeof v === 'string' ? validDay(v) : undefined);
  const rows = <T>(v: unknown, f: (x: Record<string, unknown>) => T | undefined): T[] =>
    (Array.isArray(v) ? v : []).slice(0, MAX_ROWS).map((x) => (x && typeof x === 'object' ? f(x as Record<string, unknown>) : undefined)).filter((x): x is T => x !== undefined);
  const ids = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, MAX_ROWS).map(id).filter((x): x is string => !!x);
  const line = typeof h.line === 'string' ? mask(h.line.replace(/\s+/g, ' ').trim()).slice(0, HANDOFF_LINE_MAX) : '';
  const to = who(h.to);
  return {
    day,
    ...(to ? { to } : {}),
    open: rows(h.open, (x) => { const i = id(x.id); const o = who(x.owner); return i && (x.pri === 'P1' || x.pri === 'P2') ? { id: i, pri: x.pri as 'P1' | 'P2', ...(o ? { owner: o } : {}) } : undefined; }),
    unfiled: ids(h.unfiled),
    unassigned: ids(h.unassigned),
    promised: rows(h.promised, (x) => { const i = id(x.id); const d = date(x.date); const o = who(x.owner); return i && d ? { id: i, date: d, ...(o ? { owner: o } : {}) } : undefined; }),
    vendor: rows(h.vendor, (x) => { const i = id(x.id); const o = who(x.owner); const u = date(x.until); return i ? { id: i, ...(o ? { owner: o } : {}), ...(u ? { until: u } : {}) } : undefined; }),
    ...(line ? { line } : {}),
  };
}

export interface HandoffCounts { open: number; loose: number; promised: number; vendor: number }
export const handoffCounts = (n: Pick<HandoffNote, 'open' | 'unfiled' | 'unassigned' | 'promised' | 'vendor'> | HandoffFill): HandoffCounts =>
  ({ open: n.open.length, loose: n.unfiled.length + n.unassigned.length, promised: n.promised.length, vendor: n.vendor.length });
/** "2 open P1s and P2s, 1 not filed or assigned, 3 updates promised, 1 waiting on a vendor." */
export function handoffSummary(c: HandoffCounts): string {
  const parts = [
    c.open ? `${c.open} open P1${c.open === 1 ? ' or P2' : 's and P2s'}` : '',
    c.loose ? `${c.loose} not filed or assigned` : '',
    c.promised ? `${c.promised} update${c.promised === 1 ? '' : 's'} promised` : '',
    c.vendor ? `${c.vendor} waiting on a vendor` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Nothing open that needs a word';
}

const nameOf = (cfg: HubConfig, u?: string) => (u ? findPerson(cfg, u)?.name ?? u : undefined);
const firstName = (cfg: HubConfig, u?: string) => nameOf(cfg, u)?.split(' ')[0];
const fmtDay = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const fmtShort = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/** The words of the Team room post: who to, the counts, and the added line. No ticket titles. */
export function handoffPostText(cfg: HubConfig, note: HandoffNote): string {
  const to = firstName(cfg, note.to);
  return `Support handoff${to ? ` to ${to}` : ''} for ${fmtDay(note.day)}. ${handoffSummary(handoffCounts(note))}.${note.line ? ` ${note.line}` : ''}`;
}

// ---------------------------------------------------------------- reading a note

export interface NoteRow { id: string; label: string; detail?: string; pri?: 'P1' | 'P2'; closed?: boolean; item?: WorkItem }
export interface NoteLists { open: NoteRow[]; loose: NoteRow[]; promised: NoteRow[]; vendor: NoteRow[] }

const label = (i: WorkItem | undefined, id: string) => (i ? `#${i.source_id ?? i.id} ${i.title}` : `#${id.replace(/^[A-Za-z]+:/, '')}`);
const ownerText = (cfg: HubConfig, u?: string) => firstName(cfg, u) ?? 'no owner yet';

/** The note as it fills itself in, ready to show. */
export function fillLists(state: HubState, fill: HandoffFill): NoteLists {
  const cfg = state.config;
  return {
    open: fill.open.map((r) => ({ id: r.item.id, label: label(r.item, r.item.id), detail: ownerText(cfg, r.owner), pri: r.pri, item: r.item })),
    loose: [
      ...fill.unfiled.map((i) => ({ id: i.id, label: label(i, i.id), detail: 'not filed yet', item: i })),
      ...fill.unassigned.map((i) => ({ id: i.id, label: label(i, i.id), detail: 'no owner yet', item: i })),
    ],
    promised: fill.promised.map((r) => ({ id: r.item.id, label: label(r.item, r.item.id), detail: `${fmtShort(r.date)}, ${ownerText(cfg, r.owner)}`, item: r.item })),
    vendor: fill.vendor.map((r) => ({ id: r.item.id, label: label(r.item, r.item.id), detail: `${ownerText(cfg, r.owner)}${r.until ? `, look again ${fmtShort(r.until)}` : ''}`, item: r.item })),
  };
}

/** A saved note, with titles looked up here and anything closed since marked. */
export function savedLists(state: HubState, note: HandoffNote): NoteLists {
  const cfg = state.config;
  const row = (id: string, detail?: string, pri?: 'P1' | 'P2'): NoteRow => {
    const item = state.items.get(id);
    const closed = !item || !openNow(cfg, item);
    return { id, label: label(item, id), detail: closed ? (item ? 'closed since' : 'no longer listed') : detail, pri, closed, item };
  };
  return {
    open: note.open.map((r) => row(r.id, ownerText(cfg, r.owner), r.pri)),
    loose: [...note.unfiled.map((id) => row(id, 'not filed yet')), ...note.unassigned.map((id) => row(id, 'no owner yet'))],
    promised: note.promised.map((r) => row(r.id, `${fmtShort(r.date)}, ${ownerText(cfg, r.owner)}`)),
    vendor: note.vendor.map((r) => row(r.id, `${ownerText(cfg, r.owner)}${r.until ? `, look again ${fmtShort(r.until)}` : ''}`)),
  };
}

/** Open P1s and P2s that came in after the note was handed over. */
export function newSince(state: HubState, note: HandoffNote, now = new Date()): NoteRow[] {
  const had = new Set(note.open.map((r) => r.id));
  return fillLists(state, handoffFill(state, now)).open.filter((r) => !had.has(r.id));
}

// ---------------------------------------------------------------- who sees what

export interface SavedHandoff { post: FeedPost; note: HandoffNote; got: { user: string; ts: string }[] }
export const gotItId = (user: string) => `got-${user}`;

/** The latest note handed over for a handoff day. */
export function handoffFor(state: Pick<HubState, 'feed'>, day: string): SavedHandoff | undefined {
  const post = [...(state.feed ?? [])].reverse().find((p) => !p.removed && p.handoff?.day === day);
  if (!post?.handoff) return undefined;
  const got = post.replies.filter((r) => r.id === gotItId(r.by)).map((r) => ({ user: r.by, ts: r.ts }));
  return { post, note: post.handoff, got };
}

export interface HandoffView {
  turn: HandoffTurn;
  /** The last afternoon of the shift: the note to hand over. */
  out?: { day: string; to?: string; saved?: SavedHandoff };
  /** This shift's incoming note. `first`: this person hasn't pressed Got it, so it shows before anything else. */
  in?: { day: string; from?: string; saved?: SavedHandoff; first: boolean; mine?: { ts: string } };
}

/** What the handoff shows this person on the desk right now, if anything. */
export function handoffView(state: HubState, me: string, now = new Date()): HandoffView | undefined {
  const cfg = state.config;
  if (!isOn(cfg, 'desk')) return undefined;
  const turn = handoffTurn(cfg, now);
  if (!turn) return undefined;
  const sup = supportNow(state, now);
  const dispatcher = turn.shift.analyst === me || sup.dispatcher === me;
  const covering = sup.covering && sup.analyst === me;
  if (!dispatcher && !covering) return undefined;
  const view: HandoffView = { turn };
  if (now >= turn.opens && now < turn.end) view.out = { day: turn.shift.to, to: turn.next?.analyst, saved: handoffFor(state, turn.shift.to) };
  const inDay = addDays(turn.shift.from, -1);
  const saved = handoffFor(state, inDay);
  if (saved) {
    const mine = saved.got.find((g) => g.user === me);
    // Someone covering a whole day off takes the desk as the dispatcher would, so they read the note first too.
    // Someone covering lunch can read it, but isn't asked.
    const asked = saved.post.by !== me && (dispatcher || (covering && sup.offToday));
    view.in = { day: inDay, from: saved.post.by, saved, first: asked && !mine, mine: mine ? { ts: mine.ts } : undefined };
  } else if (turn.prev && turn.prev.analyst !== me) {
    // Nothing was handed over. Say so through the first workday of the shift, then let it go.
    let first = todayISO(turn.start);
    for (let n = 0; n < 14 && !isWorkday(cfg, first); n++) first = addDays(first, 1);
    if (todayISO(now) <= first) view.in = { day: inDay, from: turn.prev.analyst, first: false };
  }
  return view.out || view.in ? view : undefined;
}

// ---------------------------------------------------------------- the copied note (Rotation page)

/** The note as text, for the Rotation page's copy button while the desk is on. Stays on this computer's clipboard. */
export function deskHandoffText(state: HubState, from: string | undefined, to: string | undefined, now = new Date()): string {
  const cfg = state.config;
  const l = fillLists(state, handoffFill(state, now));
  const sec = (title: string, rows: NoteRow[]) => `${title}: ${rows.length}${rows.length ? '\n' + rows.slice(0, 12).map((r) => `  - ${r.pri ? r.pri + ' ' : ''}${r.label}${r.detail ? ` (${r.detail})` : ''}`).join('\n') : ''}`;
  return [
    `Dispatch handoff: ${nameOf(cfg, from) ?? 'the dispatcher'} → ${nameOf(cfg, to) ?? 'the next dispatcher'}, ${now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}`,
    sec('Open P1s and P2s', l.open),
    sec('Not filed or assigned', l.loose),
    sec(`Updates promised in the next ${PROMISED_WORKDAYS} business days`, l.promised),
    sec('Waiting on a vendor', l.vendor),
    'Anything else to know: ',
  ].join('\n');
}
