import { supportCommsFor } from './takeover';
import type { CloseOutPolicy } from './closeout';
import { computeScore, findPerson, personByUsername, validDay, mapSourcePriority, roleOf, canGrade, canonicalizeSystems, ownersFromSource, systemForCategory } from './logic';
import { fillLink, maskNumbers } from './csv';
import { recordFix } from './fixes';
import { cleanHandoff } from './deskhandoff';
import { mentionsIn } from './asks';
import { computeTeamScore, criteriaOf, isProject } from './teamscore';
import { sprintAt } from './sprints';
import type { Ask, AuditEntry, AvatarStyle, Bucket, Conflict, FeedKind, FeedPost, Feedback, HubConfig, HubEvent, HubState, Interrupt, PriorityAlert, SourceTicket, TicketsSnapshot, TimeEntry, Todo, WorkItem } from './types';
import { AWAY_LABEL, BUCKETS, COLUMNS, DESK_TICK_KEYS, DIRECTIVE_LABEL, INTERRUPT_LABEL, RANKED_COLUMNS, WAIT_ONS, isRanked } from './types';
import { sanitizeConfig } from './config';
import { validColor, validEmoji, validPhoto } from './avatar';
import { cleanAppearance } from './appearance';


export { validDay };
export interface SourcedEvent {
  event: HubEvent;
  /** Username taken from the change file name. This, not event.user, decides who did it. */
  file: string;
}

export const itemIdFor = (source: string, sourceId: string) => `${source}:${sourceId}`;

/** Total order every browser agrees on: time, then file, then event id. */
export function sortEvents(events: SourcedEvent[]): SourcedEvent[] {
  return [...events].sort(
    (a, b) => a.event.ts.localeCompare(b.event.ts) || a.file.localeCompare(b.file) || a.event.id.localeCompare(b.event.id),
  );
}

/** Column a source status puts a card in, from config.statusColumns (exact or "Prefix*", case-insensitive). */
export function statusColumn(config: HubConfig, status: string): WorkItem['column'] | undefined {
  const s = status.trim().toLowerCase();
  const entries = Object.entries(config.statusColumns ?? {});
  // Exact names win over "Prefix*" patterns, so "Waiting for CORE": null can opt out of "Waiting*".
  const exact = entries.find(([k]) => !k.endsWith('*') && k.trim().toLowerCase() === s);
  if (exact) return exact[1] ?? undefined;
  const pre = entries.find(([k]) => k.endsWith('*') && s.startsWith(k.trim().toLowerCase().slice(0, -1)));
  return pre?.[1] ?? undefined;
}

/** Link to the item in its source system: its own link, or the configured pattern for that source. */
export function linkFor(config: HubConfig, source: string, id?: string, own?: string) {
  if (own) return own;
  return fillLink(config.ticketUrls?.[source as keyof HubConfig['ticketUrls']], id);
}

/** True when Service Desk status, not the hub, decides whether a synced ticket sits in this column. */
export const sourceDrives = (config: HubConfig, it: { source: string; stale?: boolean }, col: WorkItem['column'], synced: boolean) =>
  synced && it.source === 'SD' && (config.sourceDrivenColumns ?? []).includes(col);

/** Status list match, case-insensitive; "Closed*" matches "Closed - Moved to Project" etc. */
const PRANK: Record<string, number> = { P1: 1, P2: 2, P3: 3, P4: 4 };
/** The one-line reason on a grade, when it has one (older grades and older tabs send none). */
const gradeReason = (g: { reason?: unknown }) => (typeof g.reason === 'string' && g.reason.trim() ? g.reason.trim().slice(0, 300) : undefined);

export function isStatus(list: string[], status: string) {
  const s = status.trim().toLowerCase();
  return list.some((x) => {
    const k = x.trim().toLowerCase();
    return k.endsWith('*') ? s.startsWith(k.slice(0, -1)) : k === s;
  });
}

function fromTicket(t: SourceTicket, config: HubConfig): WorkItem {
  const owner = ownersFromSource(config, t.source_owner).owner;
  // Wrike "Work Type": Maintenance stays Maintenance; Project / Upgrade (and anything else from Wrike) is a project.
  const wt = (t.category ?? '').toLowerCase();
  const suggested_bucket = t.source === 'Wrike' ? (/maint/.test(wt) ? 'Maintenance' : /support|incident/.test(wt) ? 'Support' : 'Project') : undefined;
  return {
    id: itemIdFor(t.source, t.source_id),
    source: t.source,
    source_id: t.source_id,
    source_url: linkFor(config, t.source, t.source_id, t.source_url),
    source_rid: t.source_rid,
    title: t.title,
    requester: t.requester,
    source_status: t.source_status,
    source_owner: t.source_owner,
    column: 'Intake',
    priority: mapSourcePriority(t.source_priority),
    // Seeded from the SD sub-category through the ownership map's aliases; grading can change it.
    system: systemForCategory(config, t.subcategory, t.sd_item, t.category),
    subcategory: t.subcategory,
    category: t.category,
    sd_item: t.sd_item,
    department: t.department,
    suggested_bucket,
    source_space: t.source_space,
    source_owners: ownersFromSource(config, t.source_owner).names,
    due_by: t.due_by,
    sd_responded: t.responded,
    sd_assigned: t.assigned,
    sd_last_note: t.last_note,
    sd_last_modified: t.last_modified,
    owner,
    ownerFromSource: !!t.source_owner,
    // A technician assigned in Service Desk is not a hub acknowledgment.
    acked: false,
    created: t.created,
    touched: t.created,
    comments: [],
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Why a split can't be applied (checked for everyone, managers included). */
export function splitProblem(config: HubConfig, items: Map<string, WorkItem>, d: { tasks?: { id: string; title: string; effort: number; owner?: string }[] }, parent: WorkItem): string | undefined {
  if (parent.source === 'SD') return 'A Service Desk ticket that needs splitting is a project: open it as a Wrike project first';
  if (parent.parent_id) return 'Split the parent, not a task';
  const ts = d.tasks ?? [];
  if (!ts.length || ts.length > 15) return 'Split into 1 to 15 tasks';
  const ids = new Set<string>();
  for (const t of ts) {
    if (!t.id || ids.has(t.id) || items.has(t.id)) return 'Task ids must be new';
    ids.add(t.id);
    if (!t.title?.trim() || t.title.trim().length < 3) return 'Every task needs a name';
    if (!Number.isInteger(t.effort) || t.effort < 1 || t.effort > 4) return 'Every task needs a size up to 20 hours';
    if (t.owner && !findPerson(config, t.owner)) return `"${t.owner}" is not in hub-config.json`;
  }
  return undefined;
}

export function rollProblem(d: { action?: string; note?: string; blocker?: string; until?: string; effort?: number }): string | undefined {
  if (!['split', 'blocked', 'resize', 'backlog', 'keep'].includes(d.action ?? '')) return 'Pick what to do with it';
  if (d.action === 'keep' && !d.note?.trim()) return 'Say why it should keep going';
  if (d.action === 'blocked' && !d.blocker?.trim()) return 'Say what it is waiting on';
  if (d.action === 'resize' && !(Number.isInteger(d.effort) && d.effort! >= 1 && d.effort! <= 5)) return 'Pick a new size';
  return undefined;
}

/**
 * Permission check for one event, by the role of the file's owner.
 * Returns a reason string when the event must be ignored.
 */
// ---------------------------------------------------------------- team room

export const FEED_KINDS: FeedKind[] = ['post', 'win', 'headsup', 'question'];
export const FEED_EMOJI = ['👍', '🎉', '❤️', '😂', '👀', '🙏'];
export const FEED_MAX = 2000;
/** Trim, cap, and mask anything that looks like a card or account number (the folder is shared). */
const cleanFeedText = (t: string) => maskNumbers(t.trim()).slice(0, FEED_MAX);

export function feedProblem(config: HubConfig, feed: FeedPost[], file: string, e: HubEvent): string | undefined {
  const d = e.data as Record<string, unknown>;
  const text = typeof d.text === 'string' ? d.text.trim() : '';
  const post = typeof d.post === 'string' ? feed.find((x) => x.id === d.post) : undefined;
  switch (e.type) {
    case 'feed.post':
      if (typeof d.id !== 'string' || !d.id || feed.some((x) => x.id === d.id)) return 'Post already exists';
      if (!text) return 'Nothing to post';
      return text.length > FEED_MAX ? `Keep posts under ${FEED_MAX} characters` : undefined;
    case 'feed.reply':
      if (!post || post.removed) return 'That post is gone';
      if (typeof d.id !== 'string' || !d.id || post.replies.some((r) => r.id === d.id)) return 'Reply already exists';
      if (!text) return 'Nothing to reply';
      return text.length > FEED_MAX ? `Keep replies under ${FEED_MAX} characters` : undefined;
    case 'feed.react':
      if (!post || post.removed) return 'That post is gone';
      return FEED_EMOJI.includes(String(d.emoji)) ? undefined : 'Not one of the reactions';
    case 'feed.remove':
      if (!post || post.removed) return 'That post is gone';
      return post.by === file || roleOf(config, file) === 'manager' ? undefined : 'Only the person who posted it (or the manager) can take it down';
  }
  return undefined;
}

export function rejectReason(config: HubConfig, file: string, e: HubEvent, item?: WorkItem): string | undefined {
  const role = roleOf(config, file);
  if (!role) return `"${file}" is not in hub-config.json`;
  if (e.type === 'profile.set' || e.type === 'training.done' || e.type === 'feedback.add' || e.type === 'interrupt.log' || e.type === 'interrupt.note' || e.type === 'focus.set' || e.type === 'away.set') return undefined; // about the file's owner only
  if (e.type === 'kudos.add') return e.data.to === file ? 'You can’t thank yourself' : findPerson(config, e.data.to) ? undefined : `"${e.data.to}" is not in hub-config.json`;
  if (e.type === 'feed.remove') return undefined; // checked against the post in replay
  if (e.type === 'feedback.resolve') return role === 'manager' ? undefined : 'Only the manager marks feedback as handled';
  if (role === 'viewer') return 'Viewers are read-only';
  if (e.type === 'ask.add') return e.data.to === file ? 'You can’t ask yourself' : findPerson(config, e.data.to) ? undefined : `"${e.data.to}" is not in hub-config.json`;
  if (e.type === 'ask.update') return undefined; // checked against the ask itself in replay
  if (e.type === 'feed.post' || e.type === 'feed.reply' || e.type === 'feed.react') return undefined;
  if (role === 'manager') return undefined;
  if (e.type.startsWith('config.') && personByUsername(config, file)?.settings) return undefined; // given Settings access in hub-config.json
  const grader = canGrade(config, file, new Date(e.ts));
  const own = !!item && (item.owner === file || (!item.owner && e.type === 'item.move'));
  switch (e.type) {
    case 'item.create':
      return e.data.column && e.data.column !== 'Intake' ? 'Analysts submit new work to Intake' : undefined;
    case 'item.handoff':
      if (!findPerson(config, e.data.to)) return `"${e.data.to}" is not in hub-config.json`;
      if (!e.data.where?.trim() || !e.data.next?.trim()) return 'A hand-off says where it stands and the next step';
      return own || grader ? undefined : 'Only the owner (or Nick, or the person on support) hands work off';
    case 'item.comment':
    case 'item.reply':
    case 'item.sdstatus':
    case 'time.log':
    case 'team.rate':
      return undefined;
    case 'team.score':
      return grader ? undefined : 'Only Nick (or the person on support) records the team’s decision';
    case 'item.expedite':
      return 'Only Nick can force a priority';
    case 'item.reprioritize':
      return grader ? undefined : 'Only Nick (or the person on support) changes priority';
    case 'item.standup':
      return grader ? undefined : 'Only Nick or the person on support records stand-up check-ins';
    case 'item.commit':
      return grader || item?.owner === file ? undefined : 'Only the owner, support or Nick sets a commitment';
    case 'item.ack':
      return item?.owner === file ? undefined : 'Only the owner can acknowledge';
    case 'item.grade':
    case 'item.rank':
    case 'rank.normalize':
      return grader ? undefined : 'Only the manager grades and ranks';
    case 'closeout.skip':
      return grader || own ? undefined : 'Only the owner, support or the manager snoozes a close-out';
    case 'sprint.plan':
      return 'Only Nick plans sprints';
    case 'item.sweep':
      if (!item) return 'No such item';
      if (e.data.verdict !== 'keep' && e.data.verdict !== 'asked') return 'Say whether it is still needed or the requester was asked';
      return own || grader || !item.owner ? undefined : 'Only the owner (or Nick) sweeps this item';
    case 'item.split':
    case 'item.rollover':
      return own || grader ? undefined : 'Only the owner (or Nick, or the person on support) can do this';
    case 'sprint.commit':
      return undefined;
    case 'item.link':
      if (!grader) return 'Only Nick (or the person on support) links tickets to Wrike';
      if (item?.source !== 'SD') return 'Link a Service Desk ticket to Wrike';
      return e.data.to === null || e.data.to.startsWith('Wrike:') ? undefined : 'Link it to a Wrike item';
    case 'sprint.pick': {
      const d = e.data;
      if (!item) return 'No such item';
      if (d.n === null) return item.owner === file && item.sprint ? undefined : 'You can only hand back work in your own sprint';
      const cur = sprintAt(config, new Date(e.ts)).n;
      if (d.n !== cur && d.n !== cur + 1) return 'Pick into this sprint or the next one';
      if (item.owner && item.owner !== file) return 'Someone else owns this';
      if (!item.effort && !(Number.isInteger(d.effort) && d.effort! >= 1 && d.effort! <= 4)) return 'Give it a size when you pick it';
      if ((item.effort ?? 0) >= 5) return 'Split it into tasks first: 40 hours won’t fit in a sprint';
      if (d.skipped?.length && !d.reason?.trim()) return 'Taking something past the first five needs a reason';
      return undefined;
    }
    case 'item.dup':
      return grader ? undefined : 'Only Nick (or the person on support) marks duplicate work';
    case 'item.sdlink':
      return grader || item?.createdBy === file ? undefined : 'Only whoever made the ticket links it to Service Desk';
    case 'item.direct':
      return roleOf(config, file) === 'manager' ? undefined : 'Only the manager records review decisions';
    case 'item.direct.done':
      return own || roleOf(config, file) === 'manager' ? undefined : 'Only the owner or the manager marks a review decision done';
    case 'priority.ack':
      return undefined; // checked against the alert in replay
    case 'priority.followup':
      return 'Only the manager closes out paused work';
    case 'backlog.plan':
    case 'backlog.drop':
    case 'backlog.reopen':
    case 'backlog.order':
      return grader ? undefined : 'Only the manager (or the person on support) plans the backlog';
    case 'item.move':
      if (!COLUMNS.includes(e.data.column)) return 'No such column';
      if (e.data.override && !grader && !item?.expedite) return 'Only the manager can override a WIP limit';
      if (grader) return undefined;
      if (item?.column === 'Intake' && !item.graded && !item.parent_id) return 'Ungraded items stay in Intake';
      return own ? undefined : 'Analysts move their own cards';
    case 'item.update': {
      const d = e.data;
      if (grader) return undefined;
      if (d.step !== undefined && !own) return 'Steps belong to the ticket’s owner';
      if (d.priority !== undefined || d.bucket !== undefined || d.system !== undefined || d.effort !== undefined) return 'Only the manager grades';
      if ((d.title !== undefined || d.description !== undefined) && item?.source !== 'Hub') return 'Source fields are read-only';
      if (d.owner === null && item?.owner === file) return undefined; // giving back your own card
      if (d.owner !== undefined && d.owner !== file) return 'Analysts can only take ownership themselves';
      if (d.owner === file && item?.owner && item.owner !== file) return 'Item already has an owner';
      if (d.owner === undefined && !own) return 'Analysts update their own cards';
      return undefined;
    }
    default:
      return 'Only the manager changes settings';
  }
}

// The dispatcher's desk: optional fields on ask.add / ask.update. Anything that doesn't read cleanly is dropped and
// the ask stays an ordinary help request.
const NUDGE_WHYS = ['update', 'gotit', 'stuck'];
const NUDGE_STATES = ['on', 'stuck', 'done'];
const isoTime = (v: unknown) => (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);
function cleanNudge(v: unknown): import('./types').AskNudge | undefined {
  const n = v as { why?: unknown; missed?: unknown } | null | undefined;
  if (!n || typeof n !== 'object' || !NUDGE_WHYS.includes(n.why as string)) return undefined;
  const missed = isoTime(n.missed);
  return { why: n.why as import('./types').NudgeWhy, ...(missed ? { missed } : {}) };
}
function cleanAnswer(v: unknown, ts: string): import('./types').NudgeAnswer | undefined {
  const a = v as { state?: unknown; until?: unknown; ts?: unknown } | null | undefined;
  if (!a || typeof a !== 'object' || !NUDGE_STATES.includes(a.state as string)) return undefined;
  const until = validDay(typeof a.until === 'string' ? a.until : undefined);
  return { state: a.state as import('./types').NudgeState, ...(until ? { until } : {}), ts: isoTime(a.ts) ?? ts };
}
const ESC_NEEDS = ['push', 'decision', 'priority', 'outside', 'answer', 'approval', 'lower'];
const ESC_VERDICTS = ['yes', 'no', 'taken', 'done'];
const PRIORITIES = ['P1', 'P2', 'P3', 'P4'];
function cleanDecision(v: unknown, ts: string, by: string): import('./types').EscalationAnswer | undefined {
  const d = v as { verdict?: unknown; priority?: unknown; until?: unknown } | null | undefined;
  if (!d || typeof d !== 'object' || !ESC_VERDICTS.includes(d.verdict as string)) return undefined;
  const until = validDay(typeof d.until === 'string' ? d.until : undefined);
  return { verdict: d.verdict as import('./types').EscalationVerdict, ...(PRIORITIES.includes(d.priority as string) ? { priority: d.priority as import('./types').Priority } : {}), ...(until ? { until } : {}), ts, by };
}
function cleanEscalation(v: unknown): import('./types').AskEscalation | undefined {
  const x = v as Record<string, unknown> | null | undefined;
  if (!x || typeof x !== 'object') return undefined;
  const need = ESC_NEEDS.includes(x.need as string) ? (x.need as import('./types').EscalationNeed) : undefined;
  const why = NUDGE_WHYS.includes(x.why as string) ? (x.why as import('./types').NudgeWhy) : undefined;
  if (!need && !why) return undefined;
  const pri = PRIORITIES.includes(x.priority as string) ? (x.priority as import('./types').Priority) : undefined;
  const user = (u: unknown) => (typeof u === 'string' && /^[\w.-]{1,40}$/.test(u) ? u : undefined);
  const missed = isoTime(x.missed);
  const owner = user(x.owner);
  const nudges = (Array.isArray(x.nudges) ? x.nudges : []).slice(-12).map((n: { ts?: unknown; by?: unknown; answer?: unknown }) => {
    const ts = isoTime(n?.ts), by = user(n?.by);
    if (!ts || !by) return undefined;
    const answer = cleanAnswer(n.answer, ts);
    return { ts, by, ...(answer ? { answer } : {}) };
  }).filter((n): n is NonNullable<typeof n> => !!n);
  const t = x.told as { ts?: unknown; by?: unknown } | undefined;
  const toldTs = isoTime(t?.ts);
  const toldBy = user(t?.by);
  return { ...(need ? { need } : {}), ...(why ? { why } : {}), ...(pri ? { priority: pri } : {}), ...(missed ? { missed } : {}), ...(owner ? { owner } : {}), ...(x.early === true ? { early: true } : {}), ...(x.change === true ? { change: true } : {}), ...(nudges.length ? { nudges } : {}), ...(toldTs ? { told: { ts: toldTs, ...(toldBy ? { by: toldBy } : {}) } } : {}) };
}

// Inside the ticket: the owner's checklist. Every change is one small event (add, tick, untick or remove one step by
// its id), so two people saving at the same moment both keep theirs. The text is a short hub-only work note: cut to
// length and with anything that looks like an account or card number masked.
export const STEP_MAX = 80;
export const STEPS_MAX = 20;
export const cleanStepText = (t: unknown): string => (typeof t === 'string' ? maskNumbers(t.replace(/\s+/g, ' ').trim()).slice(0, STEP_MAX).trim() : '');
function applyStep(w: WorkItem, v: unknown, file: string, ts: string) {
  const c = v as { id?: unknown; op?: unknown; text?: unknown } | null;
  if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !/^[\w-]{1,40}$/.test(c.id)) return;
  const steps = w.steps ?? [];
  const at = steps.findIndex((x) => x.id === c.id);
  if (c.op === 'add') {
    const text = cleanStepText(c.text);
    if (!text || at >= 0 || steps.length >= STEPS_MAX) return;
    w.steps = [...steps, { id: c.id, text, done: false, by: file, ts }];
  } else if (c.op === 'tick' || c.op === 'untick') {
    if (at < 0) return;
    const x = steps[at];
    const base = { id: x.id, text: x.text, by: x.by, ts: x.ts };
    w.steps = steps.map((y, n) => (n !== at ? y : c.op === 'tick' ? { ...base, done: true, doneBy: file, doneTs: ts } : { ...base, done: false }));
  } else if (c.op === 'remove' && at >= 0) {
    const left = steps.filter((_, n) => n !== at);
    w.steps = left.length ? left : undefined;
  }
}

/** Build the whole hub state from config + snapshot + every event. Pure and deterministic. */
const UNREADABLE = 'Unreadable change (skipped)';
const TIME_BUCKET_OK: Record<string, true> = { projects: true, maintenance: true, owner_tickets: true, dispatch: true, documentation: true };
/** The ticket file as the hub can safely use it: a list of rows that each say where they came from. */
function cleanSnapshot(s: TicketsSnapshot | undefined): TicketsSnapshot | undefined {
  if (!s || typeof s !== 'object') return undefined;
  const text = (v: unknown) => (v === undefined || v === null ? undefined : typeof v === 'string' ? v : String(v));
  const items = (Array.isArray(s.items) ? s.items : []).filter((t) => t && typeof t === 'object' && typeof t.source === 'string' && (typeof t.source_id === 'string' || typeof t.source_id === 'number'))
    .map((t) => {
      const o = { ...t } as Record<string, unknown>;
      for (const k of ['source_id', 'title', 'source_status', 'source_owner', 'source_priority', 'requester', 'category', 'subcategory', 'group']) if (k in o) o[k] = text(o[k]);
      o.source_id = String(o.source_id);
      if (typeof o.title !== 'string') o.title = '(no title)';
      if (typeof o.source_status !== 'string') o.source_status = 'Open';
      if (typeof o.created !== 'string' || Number.isNaN(Date.parse(o.created))) o.created = typeof s.generatedAt === 'string' && !Number.isNaN(Date.parse(s.generatedAt)) ? s.generatedAt : new Date(0).toISOString();
      return o as unknown as TicketsSnapshot['items'][number];
    });
  return { ...s, items };
}

export function replay(baseConfig: HubConfig, rawSnapshot: TicketsSnapshot | undefined, sourced: SourcedEvent[]): HubState {
  const snapshot = cleanSnapshot(rawSnapshot);
  const config: HubConfig = sanitizeConfig(structuredClone(baseConfig));
  canonicalizeSystems(config);
  const items = new Map<string, WorkItem>();
  const audit: AuditEntry[] = [];
  const conflicts: Conflict[] = [];
  const time: TimeEntry[] = [];
  const training: Record<string, Record<string, string>> = {};
  const todos = new Map<string, Todo>();
  const notes: Record<string, { text: string; ts: string }> = {};
  const feedback: Feedback[] = [];
  const interrupts: Interrupt[] = [];
  const focus: Record<string, string> = {};
  const away: NonNullable<HubState['away']> = {};
  let backlogOrder: string[] = [];
  const alerts: PriorityAlert[] = [];
  const TAKEOVER = new Set(['item.grade', 'item.update', 'item.reprioritize', 'item.expedite']);
  const kudos: NonNullable<HubState['kudos']> = [];
  const asks: Ask[] = [];
  const sprintCommits: Record<string, Record<string, string>> = {};
  const feed: FeedPost[] = [];
  const deskTicks: NonNullable<HubState['deskTicks']> = {};
  /** When/by whom the hub last set owner / priority, for sync conflict detection. */
  /** Service Desk ticket -> Wrike item, linked by hand in the hub (the sync's moved_to wins when both exist). */
  const links = new Map<string, string>();
  const hubSet = new Map<string, { owner?: { ts: string; user: string; sentToSd?: boolean }; priority?: { ts: string; user: string; sentToSd?: boolean } }>();
  const tickets = new Map<string, SourceTicket>();
  /** Who has acknowledged each item (so an SD-assigned owner's earlier ack still counts). */
  const ackers = new Map<string, Set<string>>();

  for (const t of snapshot?.items ?? []) {
    const it = fromTicket(t, config);
    items.set(it.id, it);
    tickets.set(it.id, t);
  }

  const maxKey = (bucket: Bucket | undefined, column: WorkItem['column']) => {
    let m = 0;
    for (const i of items.values()) if (i.column === column && i.bucket === bucket && i.rankKey !== undefined) m = Math.max(m, i.rankKey);
    return m;
  };
  /** Passed over: picked-up work ranked below it, jumped in the ranking, or priority lowered. */
  const bump = (w: WorkItem, ts: string, by: string, why: string) => {
    if (w.column === 'Done' || w.sourceClosed) return;
    w.bumps = (w.bumps ?? 0) + 1;
    w.bumpLog = [...(w.bumpLog ?? []), { ts, by, why }].slice(-10);
  };
  const markHubSet = (id: string, field: 'owner' | 'priority', ts: string, user: string, sentToSd = false) => {
    const h = hubSet.get(id) ?? {};
    h[field] = { ts, user, sentToSd };
    hubSet.set(id, h);
  };
  const setSprint = (it: WorkItem, n: number | null, ts: string, by: string, picked?: boolean, split?: boolean) => {
    if (n !== null && (!Number.isInteger(n) || n <= 0 || n >= 10000)) return;
    if ((it.sprint?.n ?? null) === n) return;
    const log = it.sprintLog ?? [];
    const open = log.find((x) => !x.to);
    if (open) { open.to = ts; if (split) open.split = true; }
    if (n === null) delete it.sprint;
    else {
      it.sprint = { n, ts, by };
      log.push({ n, from: ts, by, ...(picked ? { picked: true } : {}), ...(split ? { split: true } : {}) });
    }
    it.sprintLog = log;
  };
  const setColumn = (it: WorkItem, column: WorkItem['column'], ts: string, rankKey?: number) => {
    if (isRanked(column)) {
      if (it.column !== column || rankKey !== undefined) it.rankKey = rankKey ?? maxKey(it.bucket, column) + 1;
    } else it.rankKey = undefined;
    if (column === 'Doing' && !it.started) it.started = ts;
    if (column === 'Done') it.done = ts;
    else {
      // Reopened: keep a count, so the re-open rate isn't lost when `done` is cleared.
      if (it.column === 'Done') it.reopens = (it.reopens ?? 0) + 1;
      it.done = undefined;
    }
    if (it.column !== column) it.columnSince = ts;
    it.column = column;
  };

  /**
   * To-dos and scratch notes. A person's own to-dos and notes apply to them only and stay out of the audit log
   * (private in the hub); a to-do a manager gives someone is logged, and both of them can see it.
   */
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
  const personal = (e: HubEvent, file: string) => {
    const role = roleOf(config, file);
    if (!role) return;
    if (e.type === 'note.set') {
      if (typeof e.data.text === 'string') notes[file] = { text: e.data.text.slice(0, 20000), ts: e.ts };
      return;
    }
    const log = (t: Todo | undefined, rejected?: string) => { if (t && t.by !== t.owner) audit.push({ event: e, file, ...(rejected ? { rejected } : {}) }); };
    if (e.type === 'todo.add') {
      const d = e.data;
      const id = str(d.id, 64);
      const text = str(d.text, 500);
      if (!id || !text || todos.has(id)) return;
      const forOther = d.for && d.for !== file;
      const t: Todo = { id, owner: forOther ? d.for! : file, by: file, text, created: e.ts };
      if (forOther && role !== 'manager') return log(t, 'Only a manager can give someone a to-do');
      if (forOther && !findPerson(config, d.for)) return log(t, `"${d.for}" is not in hub-config.json`);
      const notesText = str(d.notes, 2000);
      if (notesText) t.notes = notesText;
      if (d.due && DATE.test(d.due)) t.due = d.due;
      todos.set(id, t);
      return log(t);
    }
    if (e.type !== 'todo.update' && e.type !== 'todo.done' && e.type !== 'todo.delete') return;
    const t = todos.get(String(e.data.id));
    if (!t) return;
    if (e.type === 'todo.done') {
      if (file !== t.owner && file !== t.by) return log(t, 'Only the person it’s for (or who gave it) can tick it off');
      if (e.data.done) { t.doneAt = e.ts; t.doneBy = file; } else { t.doneAt = undefined; t.doneBy = undefined; }
      return log(t);
    }
    if (file !== t.by) return log(t, 'Only the person who added a to-do can change or remove it');
    if (e.type === 'todo.delete') {
      todos.delete(t.id);
      return log(t);
    }
    const d = e.data;
    const text = d.text !== undefined ? str(d.text, 500) : undefined;
    if (text) t.text = text;
    if (d.due === null) t.due = undefined;
    else if (d.due && DATE.test(d.due)) t.due = d.due;
    if (d.notes === null) t.notes = undefined;
    else if (d.notes !== undefined) t.notes = str(d.notes, 2000) || undefined;
    return log(t);
  };

  for (const { event: e, file } of sortEvents(sourced)) {
   // One change that can't be read (typed by hand, damaged, from a newer or older version) is skipped and shown
   // in the audit log. It must never stop the hub from opening for everyone.
   try {
    if (e.data === undefined || e.data === null || typeof e.data !== 'object' || Array.isArray(e.data) || ('item' in e && e.item !== undefined && typeof e.item !== 'string')) {
      audit.push({ event: e, file, rejected: UNREADABLE });
      continue;
    }
    if (e.type === 'note.set' || e.type === 'todo.add' || e.type === 'todo.update' || e.type === 'todo.done' || e.type === 'todo.delete') {
      personal(e, file);
      continue;
    }
    const itemId = 'item' in e ? e.item : undefined;
    const it = itemId ? items.get(itemId) : undefined;
    if (itemId && !it && e.type !== 'item.create' && e.type !== 'time.log') {
      audit.push({ event: e, file, rejected: 'Unknown item (not in snapshot)' });
      continue;
    }
    if (e.type === 'item.create' && items.has(e.item)) {
      audit.push({ event: e, file, rejected: 'Item already exists' });
      continue;
    }
    if (e.type === 'item.move' && it && tickets.has(it.id) && (sourceDrives(config, it, e.data.column, true) || sourceDrives(config, it, it.column, true))) {
      audit.push({ event: e, file, rejected: `Service Desk status controls ${sourceDrives(config, it, e.data.column, true) ? e.data.column : it.column} for tickets` });
      continue;
    }
    if (e.type === 'team.score' && e.data.score !== null && it) {
      const s = Math.round(e.data.score * 10) / 10;
      const clash = [...items.values()].find((o) => o.id !== it.id && isProject(o) && computeTeamScore(o, criteriaOf(config)).score === s);
      if (clash) {
        audit.push({ event: e, file, rejected: `Team score ${s} is already “${clash.title}”; scores must be unique` });
        continue;
      }
    }
    if (e.type === 'ask.update') {
      const a = asks.find((x) => x.id === e.data.id);
      const bad = !a
        ? 'Unknown request'
        : e.data.status === 'withdrawn'
          ? (a.from === file ? undefined : 'Only the person who asked can withdraw it')
          : a.to === file ? undefined : 'Only the person asked can answer it';
      if (bad) {
        audit.push({ event: e, file, rejected: bad });
        continue;
      }
    }
    if (e.type.startsWith('feed.')) {
      const why = feedProblem(config, feed, file, e);
      if (why) {
        audit.push({ event: e, file, rejected: why });
        continue;
      }
    }
    const bad = e.type === 'item.split' ? splitProblem(config, items, e.data, it!) : e.type === 'item.rollover' ? rollProblem(e.data) : e.type === 'sprint.commit' && !(Number.isInteger(e.data.n) && e.data.n > 0) ? 'No such sprint' : undefined;
    if (bad) {
      audit.push({ event: e, file, rejected: bad });
      continue;
    }
    const why = rejectReason(config, file, e, it);
    if (why) {
      audit.push({ event: e, file, rejected: why });
      continue;
    }
    audit.push({ event: e, file });
    if (it) it.touched = e.ts > it.touched ? e.ts : it.touched;
    const before = it && TAKEOVER.has(e.type) ? { p: it.priority, o: it.owner, graded: it.graded } : undefined;

    switch (e.type) {
      case 'item.create': {
        const d = e.data;
        const n: WorkItem = {
          id: e.item,
          source: d.source,
          source_id: d.source_id,
          source_url: linkFor(config, d.source, d.source_id, d.source_url),
          title: d.title,
          description: d.description,
          requester: d.requester,
          source_status: 'Open',
          bucket: d.bucket,
          column: 'Intake',
          parent_id: d.parent_id,
          owner: d.owner,
          acked: !!d.owner && d.owner === file,
          due_by: validDay(d.due_by),
          system: d.system,
          created: e.ts,
          touched: e.ts,
          comments: [],
          createdBy: file,
        };
        items.set(n.id, n);
        if (d.column && d.column !== 'Intake') setColumn(n, d.column, e.ts);
        break;
      }
      case 'item.grade': {
        const g = e.data;
        const w = it!;
        if (w.graded && w.priority && g.priority && PRANK[g.priority] !== PRANK[w.priority]) {
          w.priorityLog = [...(w.priorityLog ?? []), { ts: e.ts, user: file, from: w.priority, to: g.priority, ...(gradeReason(g) ? { reason: gradeReason(g) } : {}) }];
          if (PRANK[g.priority] > PRANK[w.priority]) bump(w, e.ts, file, `Lowered ${w.priority} → ${g.priority}`);
        } else if (!w.graded && gradeReason(g) && g.suggested && PRANK[g.suggested] && g.suggested !== g.priority) {
          // Filed with a different priority than the hub suggested: the reason goes in the priority history.
          w.priorityLog = [...(w.priorityLog ?? []), { ts: e.ts, user: file, from: g.suggested, to: g.priority, reason: gradeReason(g) }];
        }
        const bucketChanged = w.bucket !== g.bucket;
        w.bucket = g.bucket;
        w.priority = g.priority;
        w.impact = g.impact;
        w.urgency = g.urgency;
        w.effort = g.effort;
        w.system = g.system;
        if (g.owner !== undefined && g.owner !== w.owner) {
          w.owner = g.owner || undefined;
          w.acked = !!w.owner && w.owner === file;
          markHubSet(w.id, 'owner', e.ts, file);
        }
        markHubSet(w.id, 'priority', e.ts, file);
        w.graded = w.graded ?? e.ts;
        if (bucketChanged && isRanked(w.column)) w.rankKey = maxKey(w.bucket, w.column) + 1;
        break;
      }
      case 'item.move': {
        const w = it!;
        const from = w.column;
        // Picking up work passes over everything ranked above it in the same bucket.
        if (e.data.column === 'Doing' && isRanked(from) && w.bucket) {
          for (const y of items.values()) {
            if (y === w || y.bucket !== w.bucket || !isRanked(y.column)) continue;
            const ahead = (y.column === 'Ready' && (from !== 'Ready' || (y.rankKey ?? 0) < (w.rankKey ?? 0))) || (y.column === 'To Do' && from === 'To Do' && (y.rankKey ?? 0) < (w.rankKey ?? 0));
            if (ahead) bump(y, e.ts, file, `Passed over for ${w.source_id ? '#' + w.source_id : w.title}`);
          }
        }
        setColumn(w, e.data.column, e.ts, canGrade(config, file, new Date(e.ts)) ? e.data.rankKey : undefined);
        // Taking work off someone's plate: keep the reason on the card until it moves on.
        if (e.data.column === 'On Hold' || (e.data.reason && from === 'Doing' && isRanked(e.data.column)))
          w.hold = { reason: e.data.reason ?? '', since: e.ts, user: file, from };
        else if (e.data.column !== from) w.hold = undefined;
        // Back in progress, or finished: it isn't waiting on anyone any more.
        if (e.data.column === 'Doing' || e.data.column === 'Done') w.wait = undefined;
        if (e.data.release && w.owner) {
          w.owner = undefined;
          w.acked = false;
          markHubSet(w.id, 'owner', e.ts, file);
        }
        break;
      }
      case 'item.rank': {
        const w = it!;
        if (!isRanked(w.column)) break;
        const before = w.rankKey ?? 0;
        const after = e.data.rankKey;
        // Moved up over others: they were bumped. Moved down: this one was bumped.
        if (after < before) {
          for (const y of items.values())
            if (y !== w && y.bucket === w.bucket && y.column === w.column && (y.rankKey ?? 0) >= after && (y.rankKey ?? 0) < before) bump(y, e.ts, file, `Jumped by ${w.source_id ? '#' + w.source_id : w.title}`);
        } else if (after > before) bump(w, e.ts, file, 'Ranked lower');
        w.rankKey = after;
        break;
      }
      case 'rank.normalize':
        e.data.order.forEach((id, i) => {
          const x = items.get(id);
          if (x && x.column === (e.data.column ?? 'To Do') && x.bucket === e.data.bucket) x.rankKey = i + 1;
        });
        break;
      case 'item.update': {
        const d = e.data;
        const w = it!;
        if (d.owner !== undefined && (d.owner || undefined) !== w.owner) {
          w.owner = d.owner || undefined;
          w.acked = !!w.owner && w.owner === file;
          markHubSet(w.id, 'owner', e.ts, file, d.sentToSd === true);
        }
        if (d.effort !== undefined && Number.isInteger(d.effort) && d.effort >= 1 && d.effort <= 5) w.effort = d.effort;
        if (d.priority !== undefined) {
          if (w.priority && d.priority !== w.priority) {
            w.priorityLog = [...(w.priorityLog ?? []), { ts: e.ts, user: file, from: w.priority, to: d.priority }];
            if (PRANK[d.priority] > PRANK[w.priority]) bump(w, e.ts, file, `Lowered ${w.priority} → ${d.priority}`);
          }
          w.priority = d.priority;
          markHubSet(w.id, 'priority', e.ts, file);
        }
        if (d.next_update_due !== undefined) w.next_update_due = validDay(d.next_update_due);
        if (d.wait !== undefined) {
          const on = d.wait && WAIT_ONS.includes(d.wait.on) ? d.wait.on : undefined;
          const what = d.wait && typeof d.wait.what === 'string' ? d.wait.what.trim().slice(0, 160) : '';
          const until = d.wait ? validDay(d.wait.until) : undefined;
          w.wait = on ? { on, ...(what ? { what } : {}), ...(until ? { until } : {}), ts: e.ts, by: file } : undefined;
        }
        if (d.step !== undefined) applyStep(w, d.step, file, e.ts);
        if (d.title !== undefined) w.title = d.title;
        if (d.description !== undefined) w.description = d.description;
        if (d.parent_id !== undefined) w.parent_id = d.parent_id || undefined;
        if (d.system !== undefined) w.system = d.system;
        if (d.bucket !== undefined && d.bucket !== w.bucket) {
          w.bucket = d.bucket;
          if (isRanked(w.column)) w.rankKey = maxKey(w.bucket, w.column) + 1;
        }
        break;
      }
      case 'item.ack':
        it!.acked = true;
        ackers.set(it!.id, (ackers.get(it!.id) ?? new Set()).add(file));
        break;
      case 'item.comment': {
        // Remember the fix: a comment marked as the fix also becomes the ticket's "what fixed it" line.
        const fixed = e.data.fix === true ? recordFix(it!, e.data.text, file, e.ts, roleOf(config, file) === 'manager', canGrade(config, file, new Date(e.ts))) : undefined;
        it!.comments.push({ id: e.id, ts: e.ts, user: file, text: fixed ?? e.data.text });
        break;
      }
      case 'item.handoff': {
        const w = it!;
        const d = e.data;
        if (!findPerson(config, d.to) || !d.where?.trim() || !d.next?.trim()) break;
        const where = d.where.trim().slice(0, 500), next = d.next.trim().slice(0, 300);
        const from = w.owner ?? file;
        w.handoff = { from, to: d.to, where, next, ts: e.ts };
        w.comments.push({ id: e.id, ts: e.ts, user: file, text: `Handed off to ${findPerson(config, d.to)?.name ?? d.to}. Where it stands: ${where} Next step: ${next}` });
        if (w.owner !== d.to) {
          w.owner = d.to;
          w.acked = d.to === file;
          markHubSet(w.id, 'owner', e.ts, file, d.sentToSd === true);
        }
        break;
      }
      case 'item.reply': {
        const w = it!;
        w.commLog = [...(w.commLog ?? []), { ts: e.ts, user: file, kind: e.data.kind ?? 'update', note: e.data.note }];
        if (validDay(e.data.nextUpdate)) w.next_update_due = validDay(e.data.nextUpdate);
        break;
      }
      case 'team.rate': {
        const w = it!;
        const clean: Record<string, number> = {};
        for (const [k, v] of Object.entries(e.data.ratings)) if (Number.isInteger(v) && v >= 1 && v <= 5) clean[k] = v;
        w.team = { ...(w.team ?? { ratings: {} }), ratings: { ...(w.team?.ratings ?? {}), [file]: { ...(w.team?.ratings[file] ?? {}), ...clean } } };
        break;
      }
      case 'item.expedite': {
        const w = it!;
        if ('clear' in e.data) w.expedite = undefined;
        else {
          w.expedite = { ...e.data, ts: e.ts, by: file };
          w.priority = 'P1';
          markHubSet(w.id, 'priority', e.ts, file);
        }
        break;
      }
      case 'team.score': {
        const w = it!;
        if (e.data.score === null) {
          if (w.team) w.team = { ...w.team, set: undefined };
        } else {
          w.team = { ...(w.team ?? { ratings: {} }), set: { score: Math.round(e.data.score * 10) / 10, by: file, ts: e.ts, reason: e.data.reason } };
        }
        break;
      }
      case 'time.log':
        // Built field by field: the entry is always the file owner's, with sane hours and a real day.
        if (typeof e.data.hours === 'number' && e.data.hours > 0 && e.data.hours <= 24 && validDay(e.data.date) && e.data.bucket in TIME_BUCKET_OK) {
          time.push({ id: e.id, ts: e.ts, user: file, item: e.item, bucket: e.data.bucket, hours: e.data.hours, date: e.data.date, ...(typeof e.data.note === 'string' && e.data.note ? { note: e.data.note.slice(0, 500) } : {}) });
        }
        break;
      case 'item.reprioritize': {
        const w = it!;
        const d = e.data;
        w.priorityLog = [...(w.priorityLog ?? []), { ts: e.ts, user: file, from: w.priority, to: d.priority, reason: d.reason, toldRequester: d.toldRequester, managerAware: d.managerAware }];
        if (w.priority && PRANK[d.priority] > PRANK[w.priority]) bump(w, e.ts, file, `Lowered ${w.priority} → ${d.priority}: ${d.reason}`);
        w.priority = d.priority;
        markHubSet(w.id, 'priority', e.ts, file);
        break;
      }
      case 'interrupt.log':
        if (e.data.kind in INTERRUPT_LABEL) interrupts.push({ user: file, kind: e.data.kind, ts: e.ts, ...interruptRemark(config, e.data), ...(e.data.id ? { id: String(e.data.id).slice(0, 40) } : {}) });
        break;
      case 'interrupt.note': {
        // Remarks added after the click: only to your own entry.
        const x = interrupts.find((y) => y.id === e.data.id && y.user === file);
        // How long it took: its own kind of note. The remark stays as it is (the event repeats it only so that an
        // older open tab, which rewrites the remark from every note, keeps it). Anything but 1 to 480 whole minutes is ignored.
        if (x && (e.data as { minutes?: unknown }).minutes !== undefined) {
          const m = (e.data as { minutes?: unknown }).minutes;
          if (typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= 480) x.minutes = m;
          break;
        }
        if (x) { delete x.who; delete x.dept; delete x.note; Object.assign(x, interruptRemark(config, e.data)); }
        break;
      }
      case 'priority.ack': {
        const a = alerts.find((x) => x.id === e.data.alert);
        if (!a) break;
        if (e.data.as === 'owner' && a.owner === file && !a.ownerAck) {
          a.ownerAck = { ts: e.ts };
          const mine = (e.data.paused ?? []).filter((id) => items.get(id)?.owner === file);
          if (mine.length) a.paused = mine;
        } else if (e.data.as === 'support' && !a.supportAck && (roleOf(config, file) === 'manager' || canGrade(config, file, new Date(e.ts)))) a.supportAck = { ts: e.ts, by: file };
        break;
      }
      case 'priority.followup': {
        const a = alerts.find((x) => x.id === e.data.alert);
        if (a) a.followUp = { ts: e.ts, by: file, ...(e.data.note?.trim() ? { note: e.data.note.trim().slice(0, 300) } : {}) };
        break;
      }
      case 'backlog.plan': {
        const w = it!;
        const d = e.data;
        const p = { ...(w.backlogPlan ?? {}) } as NonNullable<WorkItem['backlogPlan']>;
        const put = <K extends 'priority' | 'owner' | 'target' | 'note'>(k: K, v: unknown) => {
          if (v === undefined) return;
          if (v === null || v === '') delete p[k];
          else (p as Record<string, unknown>)[k] = typeof v === 'string' ? v.slice(0, k === 'note' ? 500 : 60) : v;
        };
        put('priority', d.priority && ['P1', 'P2', 'P3', 'P4'].includes(d.priority) ? d.priority : d.priority === null ? null : undefined);
        put('owner', d.owner === null ? null : d.owner && findPerson(config, d.owner) ? d.owner : undefined);
        put('target', d.target === null ? null : typeof d.target === 'string' && /^\d{4}-\d{2}(-\d{2})?$/.test(d.target) ? d.target : undefined);
        put('note', typeof d.note === 'string' ? d.note.trim() : d.note);
        w.backlogPlan = { ...p, by: file, ts: e.ts };
        break;
      }
      case 'backlog.drop':
        if (e.data.undo) delete it!.backlogDropped;
        else it!.backlogDropped = { by: file, ts: e.ts, ...(e.data.note?.trim() ? { note: e.data.note.trim().slice(0, 300) } : {}) };
        break;
      case 'backlog.reopen':
        it!.reopenedAt = e.ts;
        delete it!.backlogDropped;
        break;
      case 'backlog.order':
        backlogOrder = e.data.order.filter((x) => typeof x === 'string').slice(0, 2000);
        break;
      case 'away.set':
        if (e.data.until && !Number.isNaN(Date.parse(e.data.until))) away[file] = { until: e.data.until, kind: e.data.kind && e.data.kind in AWAY_LABEL ? e.data.kind : 'away' };
        else delete away[file];
        break;
      case 'focus.set':
        if (e.data.until) focus[file] = e.data.until;
        else delete focus[file];
        break;
      case 'kudos.add': {
        const text = typeof e.data.text === 'string' ? e.data.text.trim().slice(0, 500) : '';
        if (text && !kudos.some((k) => k.id === e.data.id)) kudos.push({ id: String(e.data.id), from: file, to: e.data.to, text, item: e.data.item, ts: e.ts });
        break;
      }
      case 'ask.add': {
        const KINDS = ['help', 'review', 'pair'];
        if (asks.some((a) => a.id === e.data.id) || !KINDS.includes(e.data.kind)) break;
        const note = typeof e.data.note === 'string' ? e.data.note.trim().slice(0, 1000) : '';
        const r = e.data.relay;
        const relay = r && (r.what === 'done' || r.what === 'stuck') ? { what: r.what, ...(r.on && WAIT_ONS.includes(r.on) ? { on: r.on } : {}), ...(validDay(r.until) ? { until: validDay(r.until)! } : {}) } : undefined;
        const nudge = cleanNudge(e.data.nudge);
        const escalation = cleanEscalation(e.data.escalation);
        asks.push({ id: String(e.data.id), item: e.item, from: file, to: e.data.to, kind: e.data.kind, ...(note ? { note } : {}), ...(relay ? { relay } : {}), ...(nudge ? { nudge } : {}), ...(escalation ? { escalation } : {}), ts: e.ts, status: 'open' });
        break;
      }
      case 'ask.update': {
        const a = asks.find((x) => x.id === e.data.id)!;
        if (!['open', 'on-it', 'done', 'declined', 'withdrawn'].includes(e.data.status)) break;
        a.status = e.data.status;
        a.updated = e.ts;
        const note = typeof e.data.note === 'string' ? e.data.note.trim().slice(0, 1000) : '';
        if (note) a.reply = note;
        const ans = a.nudge ? cleanAnswer(e.data.answer, e.ts) : undefined;
        if (ans) a.answer = ans;
        // Only the person asked can give the answer: never the one who asked (an approval can't be one's own).
        const dec = a.escalation && file === a.to && file !== a.from ? cleanDecision(e.data.decision, e.ts, file) : undefined;
        if (dec) a.decision = dec;
        break;
      }
      case 'feedback.add': {
        const text = typeof e.data.text === 'string' ? e.data.text.trim().slice(0, 2000) : '';
        if (text && !feedback.some((f) => f.id === e.data.id)) feedback.push({ id: String(e.data.id), user: file, text, page: typeof e.data.page === 'string' ? e.data.page.slice(0, 40) : undefined, ts: e.ts });
        break;
      }
      case 'feedback.resolve': {
        const f = feedback.find((x) => x.id === e.data.id);
        if (f) f.resolved = e.data.resolved ? { ts: e.ts, by: file, reply: typeof e.data.reply === 'string' ? e.data.reply.slice(0, 1000) : undefined } : undefined;
        break;
      }
      case 'training.done':
        training[file] = { ...(training[file] ?? {}), [e.data.lesson]: e.ts };
        break;
      case 'item.standup': {
        const w = it!;
        w.standupLog = [...(w.standupLog ?? []), { ts: e.ts, user: file, status: e.data.status, note: e.data.note }].slice(-20);
        break;
      }
      case 'item.commit': {
        const w = it!;
        w.commitment = validDay(e.data.date) ? { date: e.data.date!, by: file, ts: e.ts, note: e.data.note } : undefined;
        break;
      }
      case 'config.routine': {
        const { deleted, ...r } = e.data;
        const list = (config.routines ?? []).filter((x) => x.id !== r.id);
        config.routines = deleted ? list : [...list, r];
        break;
      }
      case 'config.commitment': {
        const { deleted, ...c } = e.data;
        if (typeof c.id !== 'string' || !c.id) break;
        const list = (config.commitments ?? []).filter((x) => x.id !== c.id);
        const owners = Array.isArray(c.owners) ? c.owners.filter((u) => typeof u === 'string').slice(0, 2) : [];
        const ok = !deleted && owners.length > 0 && Number(c.hours) > 0 && Number.isInteger(c.startN);
        config.commitments = ok
          ? [...list, { id: c.id, title: String(c.title ?? '').slice(0, 120) || 'Project', hours: Number(c.hours), owners, startN: c.startN, ...(Number.isInteger(c.finishN) ? { finishN: c.finishN } : {}), take: (c.take ?? []).filter((t) => owners.includes(t.user) && t.hours > 0), ...(c.item ? { item: c.item } : {}), at: e.ts, by: file }]
          : list;
        break;
      }
      case 'config.appearanceDefault': {
        const ap = e.data.appearance ? cleanAppearance({ ...e.data.appearance, mode: undefined }) : undefined;
        if (ap) config.appearanceDefault = ap;
        else delete config.appearanceDefault;
        break;
      }
      case 'config.serviceDesk':
      {
        const c = { ...(config.serviceDesk ?? {}) };
        if (typeof e.data.writes === 'boolean') c.writes = e.data.writes;
        for (const k of ['group', 'newUnder'] as const) {
          const v = e.data[k];
          if (v === null || v === '') delete c[k];
          else if (typeof v === 'string' && v.trim().length <= 100) c[k] = v.trim();
        }
        config.serviceDesk = c;
      }
        break;
      case 'config.cab':
        config.cab = { ...(config.cab ?? {}), alsoFrom: (e.data.alsoFrom ?? []).map((x) => String(x).trim()).filter(Boolean) };
        break;
      case 'config.closeOut': {
        const d = e.data;
        const c: Partial<CloseOutPolicy> = { ...(config.closeOut ?? {}) };
        if (Array.isArray(d.waitingStatuses)) c.waitingStatuses = d.waitingStatuses.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 80)).slice(0, 20);
        if (Number.isFinite(d.attempts)) c.attempts = Math.max(1, Math.min(10, Math.round(d.attempts!)));
        if (Number.isFinite(d.waitDays)) c.waitDays = Math.max(0, Math.min(30, Math.round(d.waitDays!)));
        if (typeof d.closeStatus === 'string' && d.closeStatus.trim()) c.closeStatus = d.closeStatus.trim().slice(0, 60);
        if (typeof d.resolution === 'string' && d.resolution.trim()) c.resolution = d.resolution.trim().slice(0, 2000);
        if (typeof d.auto === 'boolean') c.auto = d.auto;
        config.closeOut = c;
        break;
      }
      case 'closeout.skip':
        if (e.data.until && !Number.isNaN(Date.parse(e.data.until))) it!.closeOutSkip = e.data.until;
        else delete it!.closeOutSkip;
        break;
      case 'item.direct': {
        const d = e.data;
        if (!d.action || !(d.action in DIRECTIVE_LABEL)) { delete it!.directive; break; }
        const note = typeof d.note === 'string' ? d.note.trim().slice(0, 2000) : '';
        it!.directive = {
          action: d.action, by: file, ts: e.ts, reviewOf: it!.owner,
          ...(note ? { note } : {}),
          ...(d.action === 'reassign' && typeof d.to === 'string' && d.to ? { to: d.to } : {}),
          ...(d.action === 'other-team' && typeof d.team === 'string' && d.team.trim() ? { team: d.team.trim().slice(0, 80) } : {}),
        };
        break;
      }
      case 'item.direct.done':
        if (it!.directive && !it!.directive.done) {
          const note = typeof e.data.note === 'string' ? e.data.note.trim().slice(0, 500) : '';
          it!.directive = { ...it!.directive, done: { by: file, ts: e.ts, ...(note ? { note } : {}) } };
        }
        break;
      case 'item.sdstatus': {
        const st = typeof e.data.status === 'string' ? e.data.status.trim().slice(0, 60) : '';
        if (st) it!.sdStatusSet = { status: st, ts: e.ts, by: file };
        break;
      }
      case 'item.sdlink': {
        if (/^\d{1,25}$/.test(e.data.rid) && /^\d{1,25}$/.test(e.data.id)) it!.sdTicket = { rid: e.data.rid, id: e.data.id };
        break;
      }
      case 'item.dup': {
        const d = e.data;
        if (d.of === null) delete it!.duplicateOf;
        else if (typeof d.of === 'string' && d.of !== it!.id && items.has(d.of)) it!.duplicateOf = d.of;
        if (typeof d.notDupOf === 'string' && items.has(d.notDupOf)) {
          it!.notDup = [...new Set([...(it!.notDup ?? []), d.notDupOf])];
          const o = items.get(d.notDupOf)!;
          o.notDup = [...new Set([...(o.notDup ?? []), it!.id])];
        }
        break;
      }
      case 'item.sweep': {
        const w = it!;
        w.swept = { verdict: e.data.verdict, by: file, ts: e.ts, ...(e.data.note?.trim() ? { note: e.data.note.trim().slice(0, 500) } : {}) };
        if (e.data.verdict === 'asked') w.commLog = [...(w.commLog ?? []), { ts: e.ts, user: file, kind: 'follow-up', note: 'Asked the requester: still needed?' }];
        break;
      }
      case 'item.split': {
        const w = it!;
        const n = w.sprint?.n;
        for (const t of e.data.tasks) {
          const k: WorkItem = {
            id: t.id, source: 'Hub', title: t.title.trim().slice(0, 200), source_status: 'Open', column: 'Intake', parent_id: w.id,
            bucket: w.bucket ?? 'Project', priority: w.priority, impact: w.impact, urgency: w.urgency, system: w.system,
            effort: t.effort, owner: t.owner || undefined, acked: !!t.owner && t.owner === file, graded: e.ts,
            created: e.ts, touched: e.ts, comments: [], createdBy: file,
            ...(w.source === 'Wrike' ? { wrikePending: true } : {}),
          };
          items.set(k.id, k);
          setColumn(k, 'To Do', e.ts);
          if (n) setSprint(k, n, e.ts, file, false, true);
        }
        if (n) setSprint(w, null, e.ts, file, false, true);
        w.splitAt = e.ts;
        w.comments.push({ id: e.id, ts: e.ts, user: file, text: `Split into ${e.data.tasks.length} task${e.data.tasks.length === 1 ? '' : 's'}: ${e.data.tasks.map((t) => t.title.trim()).join('; ')}` });
        break;
      }
      case 'item.rollover': {
        const w = it!;
        const d = e.data;
        const n = sprintAt(config, new Date(e.ts)).n;
        w.rollDecision = { n, action: d.action, by: file, ts: e.ts, ...(d.note?.trim() ? { note: d.note.trim().slice(0, 500) } : {}), ...(d.blocker?.trim() ? { blocker: d.blocker.trim().slice(0, 200) } : {}), ...(d.until && DATE_RE.test(d.until) ? { until: d.until } : {}) };
        if (d.action === 'resize' && d.effort) w.effort = d.effort;
        if (d.action === 'backlog') setSprint(w, null, e.ts, file);
        break;
      }
      case 'feed.post': {
        feed.push({ id: e.data.id, by: file, text: cleanFeedText(e.data.text), kind: FEED_KINDS.includes(e.data.kind as FeedKind) ? (e.data.kind as FeedKind) : 'post', ts: e.ts, ...(e.data.item && items.has(e.data.item) ? { item: e.data.item } : {}), mentions: mentionsIn(config, e.data.text).filter((u) => u !== file), replies: [], reactions: {} });
        // The dispatcher's desk: a handoff note rides on the post as ids, owners and dates (older tabs see the post only).
        const handoff = e.data.handoff === undefined ? undefined : cleanHandoff(e.data.handoff, maskNumbers);
        if (handoff) feed[feed.length - 1].handoff = handoff;
        break;
      }
      case 'feed.reply': {
        feed.find((x) => x.id === e.data.post)!.replies.push({ id: e.data.id, by: file, text: cleanFeedText(e.data.text), ts: e.ts });
        break;
      }
      case 'feed.react': {
        const p = feed.find((x) => x.id === e.data.post)!;
        const who = new Set(p.reactions[e.data.emoji] ?? []);
        if (e.data.on) who.add(file); else who.delete(file);
        if (who.size) p.reactions[e.data.emoji] = [...who]; else delete p.reactions[e.data.emoji];
        break;
      }
      case 'feed.remove': {
        feed.find((x) => x.id === e.data.post)!.removed = { by: file, ts: e.ts };
        break;
      }
      case 'sprint.commit': {
        const k = String(e.data.n);
        sprintCommits[k] = { ...(sprintCommits[k] ?? {}), [file]: e.ts };
        break;
      }
      case 'item.link':
        if (e.data.to) links.set(it!.id, e.data.to);
        else links.delete(it!.id);
        break;
      case 'sprint.pick': {
        const w = it!;
        const d = e.data;
        if (d.n === null) { setSprint(w, null, e.ts, file); break; }
        if (!w.effort && d.effort) w.effort = d.effort;
        setSprint(w, d.n, e.ts, file, true);
        if (!w.owner) { w.owner = file; w.acked = true; markHubSet(w.id, 'owner', e.ts, file, false); }
        for (const id of (d.skipped ?? []).slice(0, 50)) {
          const s = items.get(id);
          if (s && s.id !== w.id) s.skips = [...(s.skips ?? []).filter((x) => x.user !== file), { user: file, reason: (d.reason ?? '').slice(0, 80), ts: e.ts }];
        }
        break;
      }
      case 'sprint.plan': {
        const n = e.data.n;
        setSprint(it!, n ?? null, e.ts, file);
        break;
      }
      case 'config.sprints': {
        const d = e.data;
        const c = { ...(config.sprints ?? {}), names: { ...(config.sprints?.names ?? {}) } };
        if (d.epoch === null) delete c.epoch;
        else if (validDay(d.epoch)) c.epoch = d.epoch as string;
        for (const [k, v] of Object.entries(d.names ?? {})) {
          if (!/^\d{1,4}$/.test(k)) continue;
          const name = typeof v?.name === 'string' ? v.name.trim().slice(0, 60) : '';
          const theme = typeof v?.theme === 'string' ? v.theme.trim().slice(0, 60) : '';
          const no = typeof v?.no === 'string' && /^\d{1,4}$/.test(v.no) ? v.no : '';
          if (!v || (!name && !theme && !no)) delete c.names[k];
          else c.names[k] = { ...(name ? { name } : {}), ...(theme ? { theme } : {}), ...(no ? { no } : {}) };
        }
        if (typeof d.yearly === 'boolean') c.yearly = d.yearly;
        config.sprints = c;
        break;
      }
      case 'config.offPath': {
        const t = Number(e.data.tolerance);
        if (Number.isFinite(t)) config.offPathTolerance = Math.max(0, Math.min(50, Math.round(t)));
        break;
      }
      case 'config.features':
        config.features = { ...(config.features ?? {}), ...e.data };
        break;
      case 'config.fun': {
        const cur = config.fun ?? {};
        config.fun = { ...cur, ...e.data, goals: { ...(cur.goals ?? {}), ...(e.data.goals ?? {}) } as never, prizes: { ...(cur.prizes ?? {}), ...(e.data.prizes ?? {}) } as never };
        break;
      }
      case 'config.capacity':
        config.capacityByLevel = { ...(config.capacityByLevel ?? {}), [e.data.level]: e.data.hours };
        break;
      case 'config.priorityStandard': {
        const cur = config.priorityStandard ?? {};
        const next = { ...cur, ...e.data } as typeof cur;
        for (const k of ['P1', 'P2', 'P3', 'P4'] as const) if (e.data[k]) next[k] = { ...(cur[k] ?? {}), ...e.data[k] } as never;
        config.priorityStandard = next;
        break;
      }
      case 'profile.set': {
        const t = e.data.tick;
        if (t && typeof t === 'object') {
          // The dispatcher's desk: one thing on the rest-of-the-day list, ticked (or unticked) by hand. Not for viewers.
          const day = validDay(t.day);
          if (!day || !DESK_TICK_KEYS.includes(t.key) || roleOf(config, file) === 'viewer') break;
          const d = { ...(deskTicks[day] ?? {}) };
          if (t.off) delete d[t.key]; else d[t.key] = { by: file, ts: e.ts };
          deskTicks[day] = d;
          const days = Object.keys(deskTicks).sort();
          for (const old of days.slice(0, Math.max(0, days.length - 45))) delete deskTicks[old];
          break;
        }
        // Applies to whoever wrote the file: nobody can restyle someone else.
        const p = config.people.find((x) => x.username === file);
        if (p) {
          const a: AvatarStyle = { ...p.avatar };
          const d = e.data;
          if (d.color === null) delete a.color;
          else if (validColor(d.color)) a.color = d.color;
          if (d.emoji === null) delete a.emoji;
          else if (validEmoji(d.emoji)) a.emoji = d.emoji;
          if (d.photo === null) delete a.photo;
          else if (validPhoto(d.photo)) a.photo = d.photo;
          p.avatar = a;
          if (d.appearance === null) delete p.appearance;
          else if (d.appearance !== undefined) {
            const ap = cleanAppearance(d.appearance);
            if (ap) p.appearance = ap;
          }
        }
        break;
      }
      case 'config.person': {
        const p = config.people.find((x) => x.username === e.data.username);
        if (p) {
          if (e.data.wipLimit !== undefined) p.wipLimit = e.data.wipLimit;
          if (e.data.level !== undefined) p.level = e.data.level ?? undefined;
          // A Service Desk name can't be someone else's sign-in or display name.
          const taken = (v: string) => config.people.some((x) => x !== p && (x.username.toLowerCase() === v.trim().toLowerCase() || x.name.toLowerCase() === v.trim().toLowerCase()));
          if (e.data.sdName !== undefined) p.sdName = typeof e.data.sdName === 'string' && e.data.sdName.trim() && !taken(e.data.sdName) ? e.data.sdName : undefined;
          if (e.data.aliases !== undefined) p.aliases = e.data.aliases;
          if (e.data.bucketWip !== undefined) p.bucketWip = e.data.bucketWip;
        }
        break;
      }
      case 'config.bucketWip':
        config.bucketWip = { ...config.bucketWip, ...e.data };
        for (const k of Object.keys(e.data) as Bucket[]) if (e.data[k] === undefined || (e.data[k] as unknown) === null) delete config.bucketWip[k];
        break;
      case 'config.dispatch':
        config.dispatch = e.data.shifts;
        break;
      case 'config.rotation':
        config.rotation = e.data;
        break;
      case 'config.timeoff': {
        const { deleted, ...t } = e.data;
        config.timeOff = (config.timeOff ?? []).filter((x) => x.id !== t.id);
        if (!deleted) config.timeOff.push(t);
        break;
      }
      case 'config.system': {
        const { deleted, ...sys } = e.data;
        const idx = config.systems.findIndex((s) => s.id === sys.id);
        if (deleted) {
          if (idx >= 0) config.systems.splice(idx, 1);
        } else if (idx >= 0) config.systems[idx] = sys;
        else config.systems.push(sys);
        break;
      }
    }
    // A priority that now outranks the owner's work (or is P1/P2): they, and support, must acknowledge it.
    if (before && it && !it.stale && it.owner && it.priority && it.column !== 'Done') {
      const w = it;
      const pri = w.priority!;
      // Only when this change set the priority or the owner: a note or a date on an ungraded ticket is not news.
      const touchedGrade = e.type !== 'item.update' || e.data.priority !== undefined || e.data.owner !== undefined;
      const raised = touchedGrade && (!before.graded || !before.p || PRANK[pri] < PRANK[before.p]);
      if (raised || w.owner !== before.o) {
        const displaced = [...items.values()].filter((x) => x.id !== w.id && !x.stale && x.owner === w.owner && x.column === 'Doing' && PRANK[x.priority ?? 'P4'] > PRANK[pri]).map((x) => x.id);
        const comms = supportCommsFor(config).includes(pri);
        if (comms || displaced.length) {
          // One live alert per ticket: a newer one replaces an older one nobody has acknowledged yet.
          for (let n = alerts.length - 1; n >= 0; n--) if (alerts[n].item === w.id && !alerts[n].ownerAck && !alerts[n].supportAck) alerts.splice(n, 1);
          alerts.push({ id: e.id, item: w.id, owner: w.owner!, priority: pri, by: file, ts: e.ts, displaced, comms, ...(w.owner === file ? { ownerAck: { ts: e.ts } } : {}) });
        }
      }
    }
    if (e.type.startsWith('config.')) sanitizeConfig(config);
   } catch {
    const last = audit[audit.length - 1];
    if (last && last.event === e) last.rejected = UNREADABLE;
    else audit.push({ event: e, file, rejected: UNREADABLE });
    sanitizeConfig(config);
   }
  }

  // ---- Sync rules (source wins on conflicts; closed in source => Done).
  for (const [id, t] of tickets) {
    const w = items.get(id)!;
    const h = hubSet.get(id);
    // Service Desk assigns the work: when SD has a technician, that person owns the card. The hub only
    // assigns tickets that are unassigned in SD (and reminds you to set the same person there).
    if (t.source === 'Wrike' && h?.owner) {
      // Wrike work: the hub assigns it (grading a team request to someone). The hub's choice stands; the sync
      // doesn't change Wrike's assignee, so it isn't snapped back to whoever Wrike shows.
      w.ownerFromSource = false;
    } else if (t.source_owner && !/^(not assigned|unassigned|-)$/i.test(t.source_owner.trim())) {
      const srcOwner = ownersFromSource(config, t.source_owner).owner;
      // The hub changed the owner after this snapshot was taken (a reassign sent to Service Desk): keep the hub's
      // owner until a sync from after that change arrives, instead of snapping back to the old technician.
      const snapAt = snapshot?.generatedAt ?? '';
      const pending = !!h?.owner?.sentToSd && !!snapAt && h.owner.ts > snapAt && !(t.changed?.source_owner && t.changed.source_owner > h.owner.ts);
      if (pending && w.owner) {
        w.ownerFromSource = true;
        w.ownerPending = true;
      } else {
      if (h?.owner && srcOwner !== w.owner)
        conflicts.push({ ts: t.changed?.source_owner ?? snapshot?.generatedAt ?? h.owner.ts, item: id, field: 'owner', hubValue: w.owner, sourceValue: srcOwner ?? t.source_owner, hubUser: h.owner.user });
      if (srcOwner !== w.owner) w.owner = srcOwner;
      w.ownerFromSource = true;
      // Working the ticket in Service Desk (a reply or a note after it was assigned) counts as acknowledging it,
      // so nobody has to click Acknowledge in the hub for something they've already answered.
      const sdActive = [w.sd_responded, w.sd_last_note].some((x) => x && (!w.sd_assigned || x >= w.sd_assigned));
      const hubAck = ackers.get(id)?.has(srcOwner ?? '') ?? false;
      w.acked = !!srcOwner && (hubAck || sdActive);
      w.ackVia = !srcOwner ? undefined : hubAck ? 'hub' : sdActive ? 'sd' : undefined;
      }
    } else w.ownerFromSource = false;
    // Settings changes (aliases added later) apply to ungraded tickets too.
    if (!w.graded) w.system = systemForCategory(config, t.subcategory, t.sd_item, t.category) ?? w.system;
    const srcPri = mapSourcePriority(t.source_priority);
    if (t.changed?.source_priority && h?.priority && t.changed.source_priority > h.priority.ts && srcPri && srcPri !== w.priority) {
      conflicts.push({ ts: t.changed.source_priority, item: id, field: 'priority', hubValue: w.priority, sourceValue: srcPri, hubUser: h.priority.user });
      w.priority = srcPri;
    }
    const inProject = isStatus(config.projectStatuses ?? [], t.source_status);
    w.source_space = t.source_space;
    const linkTo = t.moved_to ?? links.get(id);
    const moved = linkTo ? items.get(linkTo) : undefined;
    if (moved) {
      // Became a Wrike project (the sync made it in the team's Projects folder): the Wrike card is the live one.
      // The ticket stays closed for the numbers but leaves the backlog; its grade, owner and requester carry over.
      w.movedTo = moved.id;
      w.backlog = false;
      moved.movedFrom = w.id;
      moved.requester = w.requester ?? moved.requester;
      if (!moved.graded && w.graded) {
        Object.assign(moved, { bucket: w.bucket, priority: w.priority, impact: w.impact, urgency: w.urgency, effort: w.effort, system: w.system, graded: w.graded });
        if (!moved.owner && w.owner) moved.owner = w.owner;
        if (moved.column === 'Intake') {
          moved.column = 'To Do';
          moved.columnSince = w.graded;
          moved.rankKey = maxKey(moved.bucket, 'To Do') + 1;
        }
      }
    }
    if (inProject && !moved) {
      // Closed in Service Desk as "moved to project": closed for the numbers, parked in the hub's backlog.
      w.backlog = !w.backlogDropped;
      w.backlogSince = t.closed ?? t.last_modified ?? w.created;
    } else if (w.reopenedAt && (!w.columnSince || w.columnSince < w.reopenedAt) && !isStatus(config.closedStatuses, t.source_status)) {
      // Reopened from the backlog: back into the work, at the top of its bucket's To Do (or Intake if never graded).
      const col = w.bucket ? 'To Do' : 'Intake';
      if (w.column !== col) {
        w.column = col;
        w.columnSince = w.reopenedAt;
        w.rankKey = col === 'To Do' ? -1e9 : undefined;
      }
    }
    if (inProject || isStatus(config.closedStatuses, t.source_status)) {
      w.sourceClosed = true;
      w.statusDriven = 'Done';
      if (w.column !== 'Done') {
        w.column = 'Done';
        w.columnSince = t.closed;
        w.rankKey = undefined;
        w.done = t.closed ?? snapshot?.generatedAt ?? w.touched;
      }
    } else {
      if (isStatus(config.resolvedStatuses, t.source_status)) w.sourceResolved = true;
      // e.g. "Waiting for vendor" / "On Hold" in Service Desk -> Waiting. When the status changes back,
      // the card returns to whatever column the hub last put it in (replay is recomputed from scratch).
      const sc = statusColumn(config, t.source_status);
      if (sc && sc !== 'Intake' && (w.bucket || sc === 'Done')) {
        w.statusDriven = sc;
        if (w.column !== sc) {
          w.column = sc;
          w.rankKey = undefined;
          w.columnSince = undefined;
        }
      }
    }
  }

  // ---- Wrike structure: subtasks and tasks inside a project sit under their parent. A task the hub split off and the
  // sync then created in Wrike stays the hub's card (it keeps its sprint history); the Wrike copy is hidden, and its
  // status and assignee flow into the hub card, so Wrike stays the place everyone else looks.
  for (const [id, t] of tickets) {
    const w = items.get(id);
    if (!w || t.source !== 'Wrike') continue;
    const h = t.hub_id ? items.get(t.hub_id) : undefined;
    if (h && h.id !== id) {
      h.wrikeTask = id;
      h.wrikePending = false;
      h.source_url = h.source_url ?? w.source_url;
      h.source_id = h.source_id ?? w.source_id;
      if (w.sourceClosed && h.column !== 'Done') { h.column = 'Done'; h.done = w.done ?? w.touched; h.rankKey = undefined; h.columnSince = h.done; }
      if (w.sourceClosed) h.sourceClosed = true;
      if (w.owner && w.owner !== h.owner && findPerson(config, w.owner)) { h.owner = w.owner; h.ownerFromSource = true; }
      w.duplicateOf = h.id;
      continue;
    }
    if (t.parent_source_id && !w.parent_id) {
      const pid = `Wrike:${t.parent_source_id}`;
      if (pid !== id && items.has(pid)) w.parent_id = pid;
    }
  }

  // ---- A hub ticket the hub also created in Service Desk: once that ticket syncs in, it's the one that counts.
  for (const i of items.values()) if (i.sdTicket && !i.duplicateOf && i.id !== `SD:${i.sdTicket.id}` && items.has(`SD:${i.sdTicket.id}`)) i.duplicateOf = `SD:${i.sdTicket.id}`;

  // ---- Wrike work in the team folder that only people outside the team are on: not the team's work. Hidden
  // everywhere (counted on the Overview) until a teammate is added in Wrike or the hub gives it an owner.
  for (const [id, t] of tickets) {
    const w = items.get(id)!;
    if (t.source !== 'Wrike' || t.team_request || w.movedFrom || w.owner || !t.source_owner?.trim() || hubSet.get(id)?.owner) continue;
    if (ownersFromSource(config, t.source_owner).matched.length) continue;
    w.outsideTeam = true;
    w.stale = true;
    w.backlog = false;
  }

  // ---- Duplicate work counts once: the copy is hidden everywhere (it can be un-marked on the Duplicates page).
  for (const i of items.values()) if (i.duplicateOf && items.has(i.duplicateOf)) { i.stale = true; i.backlog = false; }

  // ---- Forced priorities stay P1 even if re-graded.
  for (const i of items.values()) if (i.expedite && i.column !== 'Done') i.priority = 'P1';

  // ---- Unique integer ranks per bucket; forced priorities go to the top.
  for (const b of BUCKETS)
    for (const c of RANKED_COLUMNS) {
      const list = [...items.values()].filter((i) => i.column === c && i.bucket === b);
      list.sort((a, b2) => Number(!!b2.expedite) - Number(!!a.expedite) || (a.rankKey ?? 0) - (b2.rankKey ?? 0) || a.id.localeCompare(b2.id));
      list.forEach((i, n) => (i.rank = n + 1));
    }
  for (const i of items.values()) {
    if (!isRanked(i.column)) i.rank = undefined;
    i.score = computeScore(i.impact, i.urgency, i.effort);
  }

  // ---- Backlog order: the planned order first, then the rest oldest first.
  {
    const inBacklog = [...items.values()].filter((i) => i.backlog);
    const pos = new Map(backlogOrder.map((id, i) => [id, i]));
    inBacklog
      .sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9) || (a.backlogSince ?? '').localeCompare(b.backlogSince ?? ''))
      .forEach((i, n) => (i.backlogRank = n + 1));
  }

  for (const a of alerts) {
    const w = items.get(a.item);
    a.closed = !w || w.column === 'Done' || !!w.sourceClosed || !!w.stale;
  }

  canonicalizeSystems(config);
  return { config, items, audit, conflicts, time, snapshot, training, todos, notes, feedback, interrupts, focus, away, kudos, asks, alerts, sprintCommits, feed, deskTicks };
}

/** Who / which department / a short note, cleaned: who must be someone on the hub; text is kept short. */
function interruptRemark(config: HubConfig, d: { who?: string; dept?: string; note?: string }) {
  const out: { who?: string; dept?: string; note?: string } = {};
  if (d.who && findPerson(config, d.who)) out.who = d.who;
  const dept = typeof d.dept === 'string' ? d.dept.trim().slice(0, 60) : '';
  if (dept) out.dept = dept;
  const note = typeof d.note === 'string' ? d.note.trim().slice(0, 200) : '';
  if (note) out.note = note;
  return out;
}
