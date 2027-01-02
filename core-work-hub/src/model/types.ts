// Core Work Hub data model.
//
// Two kinds of data, kept strictly apart:
//  * Source-owned fields (title, requester, status...) come from tickets.json (Service Desk sync or CSV import)
//    or from the item.create event of a hub-entered item. The hub never edits them for synced items.
//  * Hub-owned fields (bucket, column, rank, grade, owner, next update...) only ever come from events in the
//    per-person change files (changes/<username>.jsonl). State = snapshot + replay(events in time order).

export type Source = 'SD' | 'Wrike' | 'Hub';
export type Bucket = 'Project' | 'Maintenance' | 'Support';
export type Column = 'Intake' | 'To Do' | 'Ready' | 'Doing' | 'On Hold' | 'Waiting' | 'Done';
export type Priority = 'P1' | 'P2' | 'P3' | 'P4';
export type Role = 'manager' | 'analyst' | 'viewer';
export type StandupStatus = 'on-track' | 'at-risk' | 'blocked';
export const STANDUP_LABEL: Record<StandupStatus, string> = { 'on-track': 'On track', 'at-risk': 'At risk', blocked: 'Blocked' };
export type Level = 'senior' | 'mid' | 'junior';
export const LEVEL_LABEL: Record<Level, string> = { senior: 'Senior', mid: 'Mid', junior: 'Junior' };
export type TimeBucket = 'projects' | 'maintenance' | 'owner_tickets' | 'dispatch' | 'documentation';

export const BUCKETS: Bucket[] = ['Project', 'Maintenance', 'Support'];
export const COLUMNS: Column[] = ['Intake', 'To Do', 'Ready', 'Doing', 'On Hold', 'Waiting', 'Done'];
/** Columns kept in a force-ranked order per bucket. */
export const RANKED_COLUMNS: Column[] = ['To Do', 'Ready'];
export const isRanked = (c?: Column) => !!c && RANKED_COLUMNS.includes(c);
export const COLUMN_LABEL: Record<Column, string> = { Intake: 'Intake', 'To Do': 'To Do', Ready: 'Ready to pick up', Doing: 'Doing', 'On Hold': 'On Hold', Waiting: 'Waiting', Done: 'Done' };
export const PRIORITIES: Priority[] = ['P1', 'P2', 'P3', 'P4'];
export const TIME_BUCKETS: { key: TimeBucket; label: string }[] = [
  { key: 'projects', label: 'Projects' },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'owner_tickets', label: 'Owner tickets' },
  { key: 'dispatch', label: 'Dispatch' },
  { key: 'documentation', label: 'Documentation' },
];
export const BUCKET_LABEL: Record<Bucket, string> = { Project: 'Projects', Maintenance: 'Maintenance', Support: 'Support' };

/** One row of tickets.json, written by the sync script (or the CSV importer). Metadata only, never descriptions. */
export interface SourceTicket {
  source: Source;
  source_id: string;
  source_url?: string;
  /** Service Desk's long internal ID (the API uses it), e.g. 160433000056590076. */
  source_rid?: string;
  title: string;
  requester?: string;
  source_status: string;
  /** Raw priority text from the source, e.g. "High". Seeds the hub priority until the item is graded. */
  source_priority?: string;
  /** Technician / assignee display name or username from the source. Seeds owner until the hub sets one. */
  source_owner?: string;
  /** Service Desk's ID for the technician (so the hub can assign someone by ID, not by name). */
  source_owner_id?: string;
  group?: string;
  category?: string;
  /** Service Desk sub-category ("Symitar Quest", "Meridian Link"…); seeds the item's system via the ownership map. */
  subcategory?: string;
  /** Service Desk "item" (the level under sub-category), when the ticket has one. */
  sd_item?: string;
  department?: string;
  /** Service Desk SLA due date. */
  due_by?: string;
  /** Service Desk first-response time ("Responded Time"). */
  responded?: string;
  /** When Service Desk first assigned a technician ("Assigned Time"). */
  assigned?: string;
  /** Last requester-visible note/reply in Service Desk (API sync, or a report column). */
  last_note?: string;
  /** Service Desk "Last Updated Time": any change, not only comments. */
  last_modified?: string;
  created: string;
  closed?: string;
  /** Per-field timestamps of when the *source* last changed that field (set by the sync), used for conflicts. */
  changed?: { source_owner?: string; source_priority?: string; source_status?: string };
  /** Wrike: the space it came from ("IT Core", "IT - Projects"). */
  source_space?: string;
  /** Wrike: assigned only to Nick or the team group (a request for the team: Intake, no owner). */
  team_request?: boolean;
  /** Service Desk: the Wrike project the sync created from this ticket ("Wrike:123456"). */
  moved_to?: string;
  /** Wrike: the parent task or project's id (subtasks and tasks inside a project). */
  parent_source_id?: string;
  /** Wrike: the hub task this Wrike item was created for (split tasks). */
  hub_id?: string;
}

export interface TicketsSnapshot {
  generatedAt: string;
  generatedBy: string;
  /** "api" (sync script), "csv" (import) or "demo". */
  mode: string;
  items: SourceTicket[];
  /** Set by auto-import: which export file this snapshot came from, so it's only imported once. */
  importedFrom?: { file: string; lastModified: number; size: number };
  /** Open Service Desk changes and their approvers (CAB), from the sync script. Read-only: approving happens in Service Desk. */
  changes?: SourceChange[];
  /** When the change list was last read. */
  changesAt?: string;
  /** Why the last change read failed (the list above is then the previous one). */
  changesError?: string;
}

/** One approver on a change, at one approval level. */
export interface ChangeApprover {
  name: string;
  email?: string;
  /** As Service Desk words it: "Pending Approval", "Approved", "Rejected", "Yet to Send"... */
  status: string;
  level?: string;
  stage?: string;
  /** When the approval request was sent to them. */
  sent?: string;
  acted?: string;
}

/** An open Service Desk change, as the sync script writes it. */
export interface SourceChange {
  id: string;
  /** Service Desk's long internal ID (newer syncs). */
  rid?: string;
  url: string;
  title: string;
  status?: string;
  stage?: string;
  requester?: string;
  owner?: string;
  created?: string;
  start?: string;
  end?: string;
  type?: string;
  risk?: string;
  approval_status?: string;
  approvers: ChangeApprover[];
}

export interface AvatarStyle {
  /** One of AVATAR_COLORS. */
  color?: string;
  /** Shown instead of initials. */
  emoji?: string;
  /** Small square image as a data: URL (about 128 px). Wins over emoji. */
  photo?: string;
}

export interface Person {
  /** Windows username; names the change file changes/<username>.jsonl. */
  username: string;
  name: string;
  role: Role;
  /** Initials override for the avatar. */
  initials?: string;
  /** Set by the person themselves (profile.set): colour, emoji instead of initials, or a small photo. */
  avatar?: AvatarStyle;
  /** Set by the person themselves (profile.set): light/dark and colour theme. */
  appearance?: import('./appearance').Appearance;
  /** Doing limit for this analyst. */
  wipLimit?: number;
  /** Experience level: picks the weekly time split the Team page compares against. */
  level?: Level;
  /** A manager who also takes tickets: shows in the Team view, capacity strip and WIP limits. */
  works?: boolean;
  /** An analyst who may also change Settings (hub-config.json). Roles and people stay in hub-config.json. */
  settings?: boolean;
  /** Optional per-bucket Doing limit for this analyst. */
  bucketWip?: Partial<Record<Bucket, number>>;
  /** Name/username as it appears in Service Desk, to map technician -> analyst. */
  sdName?: string;
  /** Service Desk technician ID (optional: the hub normally learns it from the sync). Used to assign them. */
  sdId?: string;
  /** Other spellings of the person's name in source systems (e.g. their Wrike name "Catherine Garcia"). */
  aliases?: string[];
  /** Work email / Teams sign-in, for "Message in Teams" links. */
  email?: string;
}

export interface SystemOwnership {
  id: string;
  name: string;
  /** Service Desk sub-categories (or categories) that belong to this system, e.g. ["Symitar Quest", "SymXchange"]. */
  aliases?: string[];
  primary?: string;
  /** One person, or several in order (e.g. "Trey / Noelle"). The first is used for alternating with primary. */
  secondary?: string | string[];
  /** Third backup: one person or several in order (e.g. "Michael / Trey / Cathy"). */
  third?: string | string[];
  criticality?: 'Critical' | 'High' | 'Medium' | 'Low';
  /** Link to the runbook or how-to for this system (shown when a ticket for it arrives). */
  runbook?: string;
}

export interface DispatchShift {
  analyst: string;
  backup?: string;
  /** Escalation point for the shift (from the rotation). */
  escalation?: string;
  /** True for shifts computed from the rotation (not a hand-entered cover/swap). */
  generated?: boolean;
  /** For a cover: whose shift it replaces, and a short note. */
  coverFor?: string;
  note?: string;
  /** ISO dates, inclusive. */
  from: string;
  to: string;
}

export interface CommStandard {
  /** Business hours per weekday (0 = Sunday), as [start, end] minutes after midnight, local time. */
  hours: Partial<Record<number, [number, number]>>;
  /** ISO dates with no business hours. */
  holidays: string[];
  p1FirstResponseHours: number;
  firstResponseBusinessDays: number;
  p1UpdateHours: number;
  updateBusinessDays: number;
  /** Requester follow-up gap, wall-clock hours. */
  followUpHours: number;
  p1FollowUpHours: number;
  followUpAttempts: number;
  /** Remind the owner this long (business time) before a deadline. */
  dueSoonHours: number;
  p1DueSoonMinutes: number;
  /** Business time late before it escalates to support, then to the manager. */
  escalateToSupportAfterHours: number;
  escalateToManagerAfterHours: number;
  p1EscalateToSupportAfterMinutes: number;
  p1EscalateToManagerAfterMinutes: number;
  /** Without note times from Service Desk, treat its "Last Updated Time" as the last update. */
  sdLastUpdatedCountsAsUpdate: boolean;
  /** Go-live date ("YYYY-MM-DD"): clocks start no earlier than this, so old tickets don't all escalate on day one. */
  enforceFrom?: string;
}

export interface TeamCriterion {
  key: string;
  label: string;
  hint?: string;
  /** Relative weight; weights don't need to add to 100. */
  weight: number;
  /** Higher rating = lower score (effort). */
  invert?: boolean;
  /** What each rating means, for 1..5 (index 0 = rating 1). */
  levels?: string[];
  /** Short button captions for 1..5, e.g. "≤2 days" for effort. */
  short?: string[];
  /** Effort only: points per rating (velocity) and hands-on hours [min, max] per rating. */
  points?: number[];
  hours?: [number, number | null][];
}

export type TimeOffKind = 'pto' | 'holiday' | 'training' | 'partial' | 'out';
export const TIME_OFF_KINDS: { key: TimeOffKind; label: string }[] = [
  { key: 'pto', label: 'Time off' },
  { key: 'holiday', label: 'Holiday' },
  { key: 'training', label: 'Training / conference' },
  { key: 'partial', label: 'Partial day' },
  { key: 'out', label: 'Out of office' },
];
export interface TimeOff {
  id: string;
  username: string;
  /** ISO dates, inclusive. */
  from: string;
  to: string;
  kind: TimeOffKind;
  /** Who covers their work while they're out. */
  cover?: string;
  /** Visible to the whole team: keep personal details out. */
  note?: string;
}

export interface Expedite {
  /** Who asked for it, e.g. "Executive team", "CEO", "Matt". */
  requestedBy: string;
  /** Who approved holding other work, e.g. "Matt". */
  approvedBy?: string;
  reason: string;
  /** Optional target date. */
  due?: string;
  /** Other items put on hold to make room (recorded for the audit trail). */
  holds?: string[];
}

export type ShiftLength = 'week' | '2weeks' | 'month';

export interface Rotation {
  /** Running order of usernames. */
  order: string[];
  shift: ShiftLength;
  /** Who is on now, and the last day of their shift: the schedule runs on from here. */
  current: { analyst: string; until: string };
  /** Escalation point behind level 1. */
  escalation?: string;
  /** People temporarily out of the rotation. No `until` = until further notice. Keep reasons private. */
  out: { username: string; until?: string }[];
  /** Hour (0-24) the shift hands over on its last day. Default 8: "until Dec 14" ends Dec 14 at 8 AM. */
  handoverHour?: number;
}

/** Per-priority communication and resolution targets (the IT Core priority standard). Business time. */
export interface PriorityTarget {
  /** First response: amount and unit (business hours or business days). */
  respond: number;
  respondUnit: 'h' | 'd';
  /** Updates while open. */
  update: number;
  updateUnit: 'h' | 'd';
  /** Target to resolve, in business days (P1 1 = by the end of the business day). */
  resolveDays: number;
}
export interface PriorityStandard {
  P1: PriorityTarget;
  P2: PriorityTarget;
  P3: PriorityTarget;
  P4: PriorityTarget;
  /** Resolution clocks start no earlier than this date (YYYY-MM-DD); older tickets are the backlog. */
  startFrom?: string;
  /** Share of the target after which an item is "at risk" (0.5 = halfway). */
  atRiskPct: number;
  /** Times an item can be passed over before it's flagged as repeatedly bumped. */
  bumpFlag: number;
  /** Flag a department whose work hasn't been touched in this many business days. */
  deptIdleDays: number;
  /** Backlog tickets to clear each week (the backlog has its own goal instead of all going "past target" at once). */
  backlogWeeklyGoal: number;
  /** How many backlog tickets go on the daily must-discuss list. */
  backlogDaily: number;
}

export interface HubConfig {
  teamName: string;
  people: Person[];
  systems: SystemOwnership[];
  /** Hand-entered covers and swaps. They take precedence over the rotation for their dates. */
  dispatch: DispatchShift[];
  /** Level 1 support rotation: computed shift by shift from this. */
  rotation?: Rotation;
  /** Team time off, visible to everyone; Nick maintains it. */
  timeOff: TimeOff[];
  /** The person on support may grade and rank during their shift (triage is the support job). Default true. */
  supportCanTriage?: boolean;
  /** Link to the team's Teams channel (for pasting digests). */
  teamsChannelUrl?: string;
  /** Team score criteria for projects. Defaults to value, risk, urgency, reach, effort. */
  teamCriteria?: TeamCriterion[];
  /** Communication standard (response and update targets, business hours, escalation). */
  commStandard?: Partial<CommStandard>;
  /** Panda HQ: team goals, prizes, whether individual rankings show. */
  fun?: Partial<import('./fun').FunConfig>;
  /** Rollout: parts of the hub the manager has switched off (missing = on). */
  features?: Partial<Record<import('./features').FeatureKey, boolean>>;
  /** Routine work and expiry dates that turn into tickets by themselves. */
  routines?: import('./routines').Routine[];
  /** Saved "Fit a project in" results: hours promised to named owners by a sprint, tracked as on track or slipping. */
  commitments?: Commitment[];
  /** The team's default colour theme (e.g. the brand), for anyone who hasn't picked their own. */
  appearanceDefault?: import('./appearance').Appearance;
  /** Priority standard (P1-P4 response, update and resolution targets; aging and bump rules). */
  priorityStandard?: Partial<PriorityStandard>;
  /** Team-wide Doing limit per bucket (sum over everyone). */
  bucketWip: Partial<Record<Bucket, number>>;
  defaultWipLimit: number;
  /** Weekly hours per capacity bucket from the communication standards. */
  capacityModel: Record<TimeBucket, number>;
  /** Weekly hours per bucket by level, and for anyone on their support week. Falls back to capacityModel. */
  capacityByLevel?: Partial<Record<Level | 'support', Record<TimeBucket, number>>>;
  /** Service Desk statuses that move a card to Done automatically. */
  closedStatuses: string[];
  /** Statuses that mean "ready to close" (resolved but not yet closed). */
  resolvedStatuses: string[];
  /** Link pattern per source; {id} is the ticket/task number. Used when a row has no link of its own. */
  ticketUrls: Partial<Record<Source, string>>;
  /**
   * Auto-import of a Service Desk export dropped in the hub folder's import\ folder (e.g. by an hourly
   * scheduled export). Any open hub imports it when it changes. On by default; set enabled: false once the API sync runs.
   */
  autoImport?: { enabled?: boolean; file?: string; settleSeconds?: number };
  /** CAB approvals on My work: besides the team, also list changes raised by these people (Service Desk names, e.g. "Matt"). */
  cab?: { alsoFrom?: string[] };
  /** Off-path tolerance, in percent: how much of anyone's work may sit outside their platforms (default 10). */
  offPathTolerance?: number;
  /** Saving to Service Desk from the hub (each person's own sign-in). writes: false turns it off for the team. */
  /** changeUrl: link pattern for a change, {rid} = its long ID (hub-config.json; overrides the sync's link). */
  serviceDesk?: {
    writes?: boolean;
    changeUrl?: string;
    /** Status names offered when changing a ticket's status from the hub (statuses seen on synced tickets are added). */
    statuses?: string[];
    /** Status used to reopen a ticket from the backlog. Default "Open". */
    reopenStatus?: string;
    /** Status used to move a ticket to the project backlog from the hub. Default "Closed - Moved to Project". */
    projectStatus?: string;
    /** Group for tickets the hub creates (routine work). Default: the group most of the team's tickets are in. */
    group?: string;
    /** Where new tickets made from the hub are filed: a request template, request type, category or status name
     *  (the helper finds which). Default "New Work". */
    newUnder?: string;
  };
  /**
   * Wrike: where the team's project work lives (the sync reads and files work there). handoff: false stops the hub
   * from closing Service Desk tickets graded as projects ("Closed - Moved to Project"), so they aren't sent to Wrike.
   */
  wrike?: { space?: string; folder?: string; handoff?: boolean };
  /** Sprint numbering and names (see model/sprints.ts). */
  sprints?: import('./sprints').SprintSettings;
  /** Close-out policy for tickets waiting on an unresponsive requester (see model/closeout.ts). */
  closeOut?: Partial<import('./closeout').CloseOutPolicy>;
  /** Priorities whose requester communication the person on support owns (default P1 and P2). */
  supportCommsFor?: Priority[];
  /** Service Desk statuses that put a closed ticket in the project backlog (exact or "Prefix*", case-insensitive). */
  projectStatuses?: string[];
  /**
   * Service Desk statuses that put a card in a column automatically (case-insensitive; a trailing * matches
   * any ending, e.g. "Waiting*"). Closed statuses always mean Done.
   */
  statusColumns: Record<string, Column | null>;
  /** Columns that Service Desk status controls for synced tickets: the hub won't move SD cards into or out of them. */
  sourceDrivenColumns: Column[];
  /** When true, analysts may grade and rank too (team grading in standup from any seat). */
  analystsCanGrade: boolean;
  /** Days without a next-update date before a Doing/Waiting item counts as overdue. */
  defaultUpdateDays: number;
}

// ---------------------------------------------------------------------------------------------
// Events: one JSON object per line in changes/<username>.jsonl. Append-only; this IS the audit log.

interface EventBase {
  /** Random id, unique per event. */
  id: string;
  /** When it happened. For changes saved by the desktop helper this is the helper's clock (_t), not the page's. */
  ts: string;
  /** The page's own clock, kept when the helper's time replaced it. */
  clientTs?: string;
  /** Tamper-evident fields the helper adds: its clock, the previous line's hash, other files' latest hashes, this line's hash. */
  _t?: string;
  _p?: string;
  _w?: Record<string, string>;
  _h?: string;
  /** Username of the writer. Replay trusts the *file name* over this field. */
  user: string;
  /** Values of the touched fields just before the change, for the audit trail. */
  before?: Record<string, unknown>;
}

export interface Grade {
  bucket: Bucket;
  priority: Priority;
  impact: number;
  urgency: number;
  effort: number;
  system?: string;
  owner?: string;
  /** Dispatcher basics: why the priority differs from the suggested one (or changed on a re-grade). Kept in the priority history. */
  reason?: string;
  /** The priority the hub suggested when `reason` explains an override at filing. */
  suggested?: Priority;
}

export type HubEvent = EventBase &
  (
    | { type: 'item.create'; item: string; data: { source: Source; source_id?: string; source_url?: string; title: string; description?: string; requester?: string; bucket?: Bucket; parent_id?: string; owner?: string; column?: Column; due_by?: string; system?: string } }
    | { type: 'item.grade'; item: string; data: Grade }
    | { type: 'item.move'; item: string; data: { column: Column; rankKey?: number; override?: string; reason?: string; release?: boolean; /** Swapped in: the item taken out of Doing to make room. */ swapOut?: string; checks?: { told?: boolean; docs?: 'done' | 'na' | 'todo' } } }
    | { type: 'item.rank'; item: string; data: { rankKey: number } }
    | { type: 'rank.normalize'; data: { bucket: Bucket; column?: Column; order: string[] } }
    | { type: 'item.update'; item: string; data: { owner?: string | null; /** The same owner was already set in Service Desk by the hub. */ sentToSd?: boolean; priority?: Priority; next_update_due?: string | null; title?: string; description?: string; parent_id?: string | null; bucket?: Bucket; system?: string; /** Size 1-5 (manager, e.g. from sprint planning). */ effort?: number; /** Stuck (the player): who it waits on, what is needed, when to look again. null = moving again. */ wait?: { on: WaitOn; what?: string; until?: string } | null; /** Inside the ticket: one change to the owner's checklist (add, tick, untick or remove one step by its id). An older tab ignores it. */ step?: StepChange } }
    | { type: 'item.ack'; item: string; data: Record<string, never> }
    | { type: 'item.comment'; item: string; data: { text: string; /** Remember the fix: this comment is the one line on what fixed it (an older tab shows it as a plain comment). */ fix?: boolean } }
    | { type: 'item.handoff'; item: string; data: { to: string; where: string; next: string; sentToSd?: boolean } }
    | { type: 'item.sdstatus'; item: string; data: { status: string } }
    | { type: 'item.reply'; item: string; data: { via: string; kind?: 'first' | 'update' | 'follow-up' | 'internal'; nextUpdate?: string; note?: string } }
    | { type: 'time.log'; item?: string; data: { bucket: TimeBucket; hours: number; date: string; note?: string } }
    | { type: 'profile.set'; data: { color?: string | null; emoji?: string | null; photo?: string | null; appearance?: import('./appearance').Appearance | null; /** The desk's rest-of-the-day list: one thing ticked (or unticked) by hand. Rides on this event because an older tab already reads it as a change with nothing in it. */ tick?: { day: string; key: DeskTickKey; off?: boolean } } }
    | { type: 'todo.add'; data: { id: string; text: string; due?: string; notes?: string; for?: string } }
    | { type: 'todo.update'; data: { id: string; text?: string; due?: string | null; notes?: string | null } }
    | { type: 'todo.done'; data: { id: string; done: boolean } }
    | { type: 'todo.delete'; data: { id: string } }
    | { type: 'note.set'; data: { text: string } }
    | { type: 'feedback.add'; data: { id: string; text: string; page?: string } }
    | { type: 'interrupt.log'; data: { kind: InterruptKind; id?: string; who?: string; dept?: string; note?: string } }
    | { type: 'away.set'; data: { until: string | null; kind?: AwayKind } }
    // Project backlog: tickets closed in Service Desk with a "moved to project" status, planned in the hub.
    | { type: 'backlog.plan'; item: string; data: { priority?: Priority | null; owner?: string | null; target?: string | null; note?: string | null } }
    | { type: 'backlog.drop'; item: string; data: { note?: string; undo?: boolean } }
    | { type: 'backlog.reopen'; item: string; data: Record<string, never> }
    | { type: 'backlog.order'; data: { order: string[] } }
    // Priority takeover: a new priority bumps someone's work. They (and support, for P1/P2) must acknowledge it.
    | { type: 'priority.ack'; data: { alert: string; as: 'owner' | 'support'; paused?: string[] } }
    | { type: 'priority.followup'; data: { alert: string; note?: string } }
    | { type: 'interrupt.note'; data: { id: string; who?: string; dept?: string; note?: string; /** How long it took (whole minutes). An event with this sets the length and leaves the remark alone. */ minutes?: number } }
    | { type: 'focus.set'; data: { until: string | null } }
    | { type: 'kudos.add'; data: { id: string; to: string; text: string; item?: string } }
    | { type: 'ask.add'; item: string; data: { id: string; to: string; kind: AskKind; note?: string; /** The player: a Done or Stuck on a P1/P2 that the person on support tells the requester about. */ relay?: AskRelay; /** The dispatcher's desk: "where is this?" to the owner. */ nudge?: AskNudge; /** The dispatcher's desk: sent to the manager, with the history in structured form only. */ escalation?: AskEscalation } }
    | { type: 'ask.update'; item: string; data: { id: string; status: AskStatus; note?: string; /** The owner's answer to a nudge: On it / Stuck / Done and the date of the next news. */ answer?: { state: NudgeState; until?: string }; /** The answer to an escalation: yes / no / I'll take it / done, and a priority or a date when that is the answer. */ decision?: { verdict: EscalationVerdict; priority?: Priority; until?: string } } }
    | { type: 'feedback.resolve'; data: { id: string; resolved: boolean; reply?: string } }
    | { type: 'config.capacity'; data: { level: Level | 'support'; hours: Record<TimeBucket, number> } }
    | { type: 'config.person'; data: { username: string; level?: Level | null; wipLimit?: number; bucketWip?: Partial<Record<Bucket, number>>; sdName?: string; aliases?: string[] } }
    | { type: 'config.bucketWip'; data: Partial<Record<Bucket, number>> }
    | { type: 'config.dispatch'; data: { shifts: DispatchShift[] } }
    | { type: 'config.rotation'; data: Rotation }
    | { type: 'config.timeoff'; data: TimeOff & { deleted?: boolean } }
    | { type: 'team.rate'; item: string; data: { ratings: Record<string, number> } }
    | { type: 'team.score'; item: string; data: { score: number | null; reason?: string } }
    | { type: 'item.expedite'; item: string; data: Expedite | { clear: true; reason?: string } }
    | { type: 'item.reprioritize'; item: string; data: { priority: Priority; reason: string; toldRequester?: boolean; managerAware?: boolean } }
    | { type: 'training.done'; data: { lesson: string } }
    | { type: 'config.fun'; data: Partial<import('./fun').FunConfig> }
    | { type: 'config.cab'; data: { alsoFrom: string[] } }
    | { type: 'config.offPath'; data: { tolerance: number } }
    | { type: 'config.closeOut'; data: Partial<import('./closeout').CloseOutPolicy> }
    | { type: 'config.sprints'; data: { epoch?: string | null; yearly?: boolean; names?: Record<string, { name?: string; theme?: string; no?: string } | null> } }
    | { type: 'sprint.plan'; item: string; data: { n: number | null } }
    /** Link a Service Desk ticket to the Wrike item the work moved to (null = unlink). */
    | { type: 'item.link'; item: string; data: { to: string | null } }
    | { type: 'item.sweep'; item: string; data: { verdict: SweepVerdict; note?: string } }
    /** Break work into tasks. Tasks of a Wrike item are created in Wrike as subtasks by the sync. */
    | { type: 'item.split'; item: string; data: { tasks: { id: string; title: string; effort: number; owner?: string }[] } }
    /** What to do about work that keeps rolling from sprint to sprint. */
    | { type: 'item.rollover'; item: string; data: { action: RollAction; note?: string; blocker?: string; until?: string; effort?: number } }
    /** An analyst confirms their plan for a sprint. */
    | { type: 'sprint.commit'; item?: undefined; data: { n: number } }
    /** Team room: a post, a reply, a reaction, or taking your own post down (the audit log keeps it). */
    | { type: 'feed.post'; item?: undefined; data: { id: string; text: string; kind?: FeedKind; item?: string; /** The dispatcher's desk: the handoff note at the end of a support shift (ids, owners and dates only). */ handoff?: HandoffNote } }
    | { type: 'feed.reply'; item?: undefined; data: { post: string; id: string; text: string } }
    | { type: 'feed.react'; item?: undefined; data: { post: string; emoji: string; on: boolean } }
    | { type: 'feed.remove'; item?: undefined; data: { post: string } }
    /** The dispatcher's desk: one thing on the rest-of-the-day list ticked off by hand (or unticked). */
    /** An analyst takes project work into their own sprint (n), or hands it back (n null). Reaching past the pick window needs a reason; the items passed over are recorded. */
    | { type: 'sprint.pick'; item: string; data: { n: number | null; reason?: string; skipped?: string[]; /** Size set by the picker for unsized work (1-4). */ effort?: number } }
    | { type: 'item.dup'; item: string; data: { of?: string | null; notDupOf?: string } }
    | { type: 'item.sdlink'; item: string; data: { rid: string; id: string } }
    | { type: 'closeout.skip'; item: string; data: { until: string | null; note?: string } }
    | { type: 'item.direct'; item: string; data: { action: DirectiveAction | null; note?: string; to?: string; team?: string } }
    | { type: 'item.direct.done'; item: string; data: { note?: string } }
    | { type: 'config.serviceDesk'; data: { writes?: boolean; group?: string | null; newUnder?: string | null } }
    | { type: 'config.features'; data: Partial<Record<import('./features').FeatureKey, boolean>> }
    | { type: 'config.appearanceDefault'; data: { appearance: import('./appearance').Appearance | null } }
    | { type: 'config.routine'; data: import('./routines').Routine & { deleted?: boolean } }
    | { type: 'config.commitment'; data: Omit<Commitment, 'at' | 'by'> & { deleted?: boolean } }
    | { type: 'item.standup'; item: string; data: { status: StandupStatus; note?: string } }
    | { type: 'item.commit'; item: string; data: { date: string | null; note?: string } }
    | { type: 'config.priorityStandard'; data: Partial<PriorityStandard> }
    | { type: 'config.system'; data: SystemOwnership & { deleted?: boolean } }
  );

export type HubEventType = HubEvent['type'];
/** Distributive Omit so each event variant keeps its own data shape. */
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type NewEvent = DistOmit<HubEvent, 'id' | 'ts' | 'user'>;

// ---------------------------------------------------------------------------------------------
// Derived state

export interface Comment { id: string; ts: string; user: string; text: string }

export interface WorkItem {
  id: string;
  source: Source;
  source_id?: string;
  source_rid?: string;
  source_url?: string;
  title: string;
  description?: string;
  requester?: string;
  source_status: string;
  source_owner?: string;
  bucket?: Bucket;
  column: Column;
  /** Sort key inside the bucket's ranked list (To Do or Ready). Display rank (1..n, unique) is derived from it. */
  rankKey?: number;
  rank?: number;
  priority?: Priority;
  impact?: number;
  urgency?: number;
  effort?: number;
  score?: number;
  system?: string;
  owner?: string;
  /** Owner acknowledged the assignment. Reset whenever owner changes. */
  acked: boolean;
  /** How it was acknowledged: in the hub, or by the owner working it in Service Desk (a reply or note). */
  ackVia?: 'hub' | 'sd';
  next_update_due?: string;
  /** Why it was taken off the plate (set when moved to On Hold or released to Ready from Doing). */
  hold?: { reason: string; since: string; user: string; from?: Column };
  parent_id?: string;
  created: string;
  graded?: string;
  started?: string;
  done?: string;
  /** Service Desk SLA due date. */
  /** Communication-standard inputs from Service Desk. */
  sd_responded?: string;
  /** When Service Desk assigned a technician: time-to-assign analytics. */
  sd_assigned?: string;
  sd_last_note?: string;
  sd_last_modified?: string;
  /** Requester communication logged in the hub ("I posted the update"). */
  commLog?: { ts: string; user: string; kind: 'first' | 'update' | 'follow-up' | 'internal'; note?: string }[];
  due_by?: string;
  /** Bucket the source suggests (Wrike "Work Type"); grading pre-selects it. */
  suggested_bucket?: Bucket;
  /** Wrike: the space it came from. */
  source_space?: string;
  /** Service Desk ticket that became a Wrike project: the Wrike card's id ("Wrike:123456"). */
  movedTo?: string;
  /** Marked by the manager as the same work as another item (hidden so it counts once). */
  duplicateOf?: string;
  /** Items the manager said are NOT the same work as this one. */
  notDup?: string[];
  /** Who created it in the hub (hub-made items only). */
  createdBy?: string;
  /** The Service Desk ticket the hub made for it (routine work). Once that ticket syncs in, it takes over. */
  sdTicket?: { rid: string; id: string };
  /** Status last saved in Service Desk from the hub (shown until the next sync catches up). */
  sdStatusSet?: { status: string; ts: string; by: string };
  /** Stuck from the player: who it waits on, the one line on what is needed, and the day to look again. */
  wait?: { on: WaitOn; what?: string; until?: string; ts: string; by: string };
  /** Inside the ticket: the owner's short checklist. Hub-only work notes: no size, no due date, never sent to Service Desk or Wrike. */
  steps?: ItemStep[];
  /** The sprint this work is planned into, and when (after the sprint started = scope added mid-sprint). */
  sprint?: { n: number; ts: string; by: string };
  /** Every sprint it has been in (from / to), so moving it on doesn't rewrite the old sprint's history. */
  /** People who passed over this item in the pick-up bin, and why. */
  skips?: { user: string; reason: string; ts: string }[];
  sprintLog?: { n: number; from: string; to?: string; by: string; picked?: boolean; /** Came from / left because of a split into tasks. */ split?: boolean }[];
  /** Wrike card created from a Service Desk ticket: that ticket's id ("SD:48093"). */
  movedFrom?: string;
  /** Everyone assigned in the source (Wrike can have several). */
  source_owners?: string[];
  /** Forced priority: "drop everything" from leadership. Wins over grades, ranks and team scores. */
  expedite?: Expedite & { ts: string; by: string };
  /** Times this item was passed over: someone picked up work ranked below it, it was jumped in the ranking, or its priority was lowered. */
  bumps?: number;
  bumpLog?: { ts: string; by: string; why: string }[];
  /** Every priority change after grading, with the reason. */
  priorityLog?: { ts: string; user: string; from?: Priority; to: Priority; reason?: string; toldRequester?: boolean; managerAware?: boolean }[];
  /** Stand-up check-ins by Nick or the person on support (latest last). */
  standupLog?: { ts: string; user: string; status: StandupStatus; note?: string }[];
  /** A date the team committed to at stand-up (YYYY-MM-DD). */
  commitment?: { date: string; by: string; ts: string; note?: string };
  /** Team score inputs (projects): latest ratings per person, and a score the team set. */
  team?: { ratings: Record<string, Record<string, number>>; set?: { score: number; by: string; ts: string; reason?: string } };
  /** When the card entered its current column (for "stuck for N days"). */
  columnSince?: string;
  /** Last time anything happened to the item (any event or source change). */
  touched: string;
  comments: Comment[];
  /** Remember the fix: one line for the team on what fixed it (numbers masked), and the earlier versions when it was corrected. */
  fix?: FixLine;
  fixLog?: FixLine[];
  /** The last hand-off: who passed it on, where it stood and the next step, so the new owner can pick it up cold. */
  handoff?: { from: string; to: string; where: string; next: string; ts: string };
  /** Snapshot no longer lists the item (e.g. aged out after 90 days closed). */
  stale?: boolean;
  /** Wrike item in the team folder assigned only to people outside the team: hidden (stale), counted on the Overview. */
  outsideTeam?: boolean;
  /** Source says closed (auto-Done). */
  sourceClosed?: boolean;
  sourceResolved?: boolean;
  /** Owner comes from the Service Desk technician (reassign in Service Desk, not here). */
  ownerFromSource?: boolean;
  /** The hub reassigned it in Service Desk after the last sync; the card shows the new owner until a sync confirms it. */
  ownerPending?: boolean;
  subcategory?: string;
  /** Service Desk category and item, as the sync last saw them (for mapping tickets to systems). */
  category?: string;
  sd_item?: string;
  /** Requester's department (Service Desk), for spotting departments whose work keeps waiting. */
  department?: string;
  /** Set when the card's column comes from its Service Desk status (it can't be moved in the hub). */
  statusDriven?: Column;
  /** In the project backlog: closed in Service Desk with a project status, kept here until it's reopened. */
  backlog?: boolean;
  /** When it went to the backlog (Service Desk closed date). */
  backlogSince?: string;
  /** The hub's own plan for it while it waits: independent of Service Desk. */
  backlogPlan?: { priority?: Priority; owner?: string; target?: string; note?: string; by: string; ts: string };
  /** Taken off the backlog without reopening (no longer planned). */
  backlogDropped?: { by: string; ts: string; note?: string };
  /** Position in the backlog (1 = next up). */
  backlogRank?: number;
  /** Close-out recommendation snoozed until (ISO). */
  closeOutSkip?: string;
  /** The manager's decision from a ticket review (close it, send it to another team, a note...), until it's done. */
  directive?: Directive;
  /** Reopened from the backlog in the hub: when. */
  reopenedAt?: string;
  /** Last backlog-sweep decision: still needed, or the requester was asked. */
  swept?: { verdict: SweepVerdict; by: string; ts: string; note?: string };
  /** Split into tasks: when and by whom. */
  splitAt?: string;
  /** A task split from a Wrike item that the sync hasn't created in Wrike yet. */
  wrikePending?: boolean;
  /** The Wrike subtask the sync made for this hub task ("Wrike:123"). */
  wrikeTask?: string;
  /** Latest decision on rolled-over work, for the sprint it was made in. */
  rollDecision?: { n: number; action: RollAction; note?: string; blocker?: string; until?: string; by: string; ts: string };
  /** Times it was moved out of Done in the hub (re-open rate). */
  reopens?: number;
}

export type SweepVerdict = 'keep' | 'asked';
export type RollAction = 'split' | 'blocked' | 'resize' | 'backlog' | 'keep';

export interface Conflict { ts: string; item: string; field: string; hubValue: unknown; sourceValue: unknown; hubUser: string }

export interface AuditEntry {
  event: HubEvent;
  /** File the event came from (username). */
  file: string;
  /** Set when replay refused the event (permission or validation). */
  rejected?: string;
}

/** A project fitted into capacity and promised: who does it, how many hours per sprint, done by which sprint. */
export interface Commitment {
  id: string;
  title: string;
  hours: number;
  /** One or two named owners: a project goes to people, not to the whole team. */
  owners: string[];
  startN: number;
  /** The sprint it was promised by (undefined when it didn't fit when saved). */
  finishN?: number;
  /** Planned hours per sprint per owner, as fitted when saved. */
  take: { sprint: number; user: string; hours: number }[];
  /** The project item it became, once there is one: its logged hours and finished tasks count as progress. */
  item?: string;
  at: string;
  by: string;
}

export interface TimeEntry { id: string; ts: string; user: string; item?: string; bucket: TimeBucket; hours: number; date: string; note?: string }

export interface HubState {
  config: HubConfig;
  items: Map<string, WorkItem>;
  audit: AuditEntry[];
  conflicts: Conflict[];
  time: TimeEntry[];
  snapshot?: TicketsSnapshot;
  /** Training lessons each person has finished: username -> lesson id -> when. */
  training?: Record<string, Record<string, string>>;
  /** To-dos: each person's own (private to them in the hub) and ones a manager gave them. */
  todos?: Map<string, Todo>;
  /** Scratch notes, one per person (private to them in the hub). */
  notes?: Record<string, { text: string; ts: string }>;
  /** "This is annoying" / suggestions from the team, for the manager. */
  feedback?: Feedback[];
  /** One-click interruption tally (Teams pings, walk-ups ...). */
  interrupts?: Interrupt[];
  /** Stepped away (lunch, a meeting): until when. While the dispatcher is away, their backup is on support. */
  away?: Record<string, { until: string; kind: AwayKind }>;
  /** Heads-down until (ISO), per person. */
  focus?: Record<string, string>;
  /** Thank-yous between teammates. */
  kudos?: { id: string; from: string; to: string; text: string; item?: string; ts: string }[];
  /** Teammates asking each other for help, a second look, or to pair on a ticket. */
  asks?: Ask[];
  /** Sprint plans confirmed by each person: sprint number -> username -> when. */
  sprintCommits?: Record<string, Record<string, string>>;
  /** Team room posts, newest last. */
  feed?: FeedPost[];
  /** The dispatcher's desk, rest of the day: day -> thing -> who ticked it and when. Only the last few weeks are kept. */
  deskTicks?: Record<string, Partial<Record<DeskTickKey, { by: string; ts: string }>>>;
  /** Priority takeovers: a newly graded or raised priority that the owner (and support) must acknowledge. */
  alerts?: PriorityAlert[];
}

/** A priority that takes precedence over what someone is working on. Derived from the grade / priority change. */
export interface PriorityAlert {
  /** The id of the event that raised it. */
  id: string;
  item: string;
  /** The key analyst who works it. */
  owner: string;
  priority: Priority;
  by: string;
  ts: string;
  /** The owner's Doing work it outranks (when it was raised). */
  displaced: string[];
  /** Support owns requester communication on it (P1 / P2). */
  comms: boolean;
  ownerAck?: { ts: string };
  supportAck?: { ts: string; by: string };
  /** What the owner paused for it when they acknowledged. */
  paused?: string[];
  /** The manager has sorted out the paused work with the owner. */
  followUp?: { ts: string; by: string; note?: string };
  /** The ticket has since closed (nothing more to acknowledge). */
  closed?: boolean;
}

export type AskKind = 'help' | 'review' | 'pair';
/** Who a stuck item waits on (the player's Stuck sheet). */
export type WaitOn = 'requester' | 'vendor' | 'team' | 'teammate' | 'manager';
export const WAIT_ONS: WaitOn[] = ['requester', 'vendor', 'team', 'teammate', 'manager'];
/** Structured facts for the person on support to tell the requester (no message text is kept here). */
export interface AskRelay { what: 'done' | 'stuck'; on?: WaitOn; until?: string }
/** The dispatcher's desk. Why the owner is being asked: an update is due or late, no "Got it", or stuck. Structured only. */
export type NudgeWhy = 'update' | 'gotit' | 'stuck';
export interface AskNudge { why: NudgeWhy; /** When it was missed (ISO). */ missed?: string }
export type NudgeState = 'on' | 'stuck' | 'done';
/** The owner's answer to a nudge. `until` is the day the requester hears next (YYYY-MM-DD); `ts` is when they answered. */
export interface NudgeAnswer { state: NudgeState; until?: string; ts: string }
/**
 * What goes to the manager with an escalation: times, people and states only. Never requester text or ticket notes.
 * nudges: each nudge with its answer, oldest first. told: when the requester last heard from us, and from whom.
 */
export interface AskEscalation {
  /**
   * What is needed. 'push': the desk's Escalate now (an update, a Got it or a stuck ticket that didn't move).
   * 'decision', 'priority' (a higher priority) and 'outside' (help from outside the team) are asked from inside a
   * ticket; 'answer' (help getting an answer) goes to the dispatcher first. Missing means 'push'.
   */
  need?: EscalationNeed;
  /** For a push: what was missed. */
  why?: NudgeWhy;
  missed?: string;
  owner?: string;
  /** Sent with "Escalate now", before the time in the table was up. */
  early?: boolean;
  nudges?: { ts: string; by: string; answer?: NudgeAnswer }[];
  told?: { ts: string; by?: string };
  /** For 'priority': the priority asked for. */
  priority?: Priority;
  /** For 'approval': the asker said the work also needs a change record. That approval happens in Service Desk, never here. */
  change?: boolean;
}
/**
 * Inside the ticket adds two more, on the same path: 'approval' (a yes from the person picked, the manager by default;
 * the asker's one line is the ask's note) and 'lower' (ask to lower the priority; `priority` is the one asked for).
 */
export type EscalationNeed = 'push' | 'decision' | 'priority' | 'outside' | 'answer' | 'approval' | 'lower';
/** Inside the ticket: one line of a checklist, and one change to it. Each change is its own event, so two people saving at once both keep theirs. */
export interface ItemStep { id: string; text: string; done: boolean; by: string; ts: string; doneBy?: string; doneTs?: string }
export interface StepChange { id: string; op: 'add' | 'tick' | 'untick' | 'remove'; text?: string }
/** The answer to an escalation, in a shape the asker's player can show. The answerer's own line is the ask's reply. */
export type EscalationVerdict = 'yes' | 'no' | 'taken' | 'done';
export interface EscalationAnswer { verdict: EscalationVerdict; priority?: Priority; until?: string; ts: string; by: string }
export type AskStatus = 'open' | 'on-it' | 'done' | 'declined' | 'withdrawn';
export const ASK_LABEL: Record<AskKind, string> = { help: 'Help', review: 'Second look', pair: 'Pair on it' };
export const ASK_STATUS_LABEL: Record<AskStatus, string> = { open: 'Waiting', 'on-it': 'On it', done: 'Done', declined: 'Can’t right now', withdrawn: 'Withdrawn' };
export interface Ask {
  id: string;
  item: string;
  from: string;
  to: string;
  kind: AskKind;
  note?: string;
  relay?: AskRelay;
  nudge?: AskNudge;
  answer?: NudgeAnswer;
  escalation?: AskEscalation;
  /** The answer to an escalation, for the asker's player. */
  decision?: EscalationAnswer;
  ts: string;
  status: AskStatus;
  /** Latest reply from the helper (or why it was withdrawn). */
  reply?: string;
  updated?: string;
}

/** What the manager decided for a ticket in a review (often a 1:1 before someone is out). */
export type DirectiveAction = 'close' | 'reassign' | 'other-team' | 'hold' | 'keep' | 'note';
export const DIRECTIVE_LABEL: Record<DirectiveAction, string> = {
  close: 'Close it',
  reassign: 'Reassign',
  'other-team': 'Send to another team',
  hold: 'Put on hold',
  keep: 'Keep working it',
  note: 'Just a note',
};
export interface Directive {
  action: DirectiveAction;
  note?: string;
  /** Reassign: who it went to. */
  to?: string;
  /** Send to another team: which team (done by hand in Service Desk). */
  team?: string;
  by: string;
  ts: string;
  /** Whose ticket it was when the decision was made (the review it came from). */
  reviewOf?: string;
  done?: { by: string; ts: string; note?: string };
}

export interface Todo {
  id: string;
  /** Whose list it's on. */
  owner: string;
  /** Who added it: the owner (a personal to-do) or a manager (an assigned one). */
  by: string;
  text: string;
  notes?: string;
  due?: string;
  created: string;
  doneAt?: string;
  doneBy?: string;
}
export const isAssigned = (t: Todo) => t.by !== t.owner;

export type AwayKind = 'lunch' | 'meeting' | 'away';
export const AWAY_LABEL: Record<AwayKind, string> = { lunch: 'At lunch', meeting: 'In a meeting', away: 'Away' };

export type InterruptKind = 'teams' | 'walkup' | 'phone' | 'email';
/** One logged interruption. who = a hub username (a teammate, the manager, the boss); dept = a department or
 *  anyone not on the hub; note = a few words. All optional: the click alone still counts. */
export interface Interrupt {
  id?: string; user: string; kind: InterruptKind; ts: string; who?: string; dept?: string; note?: string;
  /** How long it took, in whole minutes (1 to 480), saved when the person came back to their work. Absent when it was never timed. */
  minutes?: number;
}
export const INTERRUPT_LABEL: Record<InterruptKind, string> = { teams: 'Teams ping', walkup: 'Walk-up', phone: 'Phone call', email: 'Email' };

export interface Feedback {
  id: string;
  user: string;
  text: string;
  page?: string;
  ts: string;
  resolved?: { ts: string; by: string; reply?: string };
}

export type FeedKind = 'post' | 'win' | 'headsup' | 'question';
export interface FeedReply { id: string; by: string; text: string; ts: string }
export interface FeedPost {
  id: string;
  by: string;
  text: string;
  kind: FeedKind;
  ts: string;
  item?: string;
  /** People @mentioned in the post. */
  mentions: string[];
  replies: FeedReply[];
  /** emoji → usernames */
  reactions: Record<string, string[]>;
  removed?: { by: string; ts: string };
  /** The dispatcher's desk: this post is a handoff note. */
  handoff?: HandoffNote;
}

/** What a handoff note keeps in the shared folder: ticket ids, owners and dates, and the one line the dispatcher added. Never titles or descriptions. */
export interface HandoffNote {
  /** The day the shift hands over (the outgoing shift's last day), YYYY-MM-DD. */
  day: string;
  /** Who takes over. */
  to?: string;
  /** Open P1s and P2s. */
  open: { id: string; pri: 'P1' | 'P2'; owner?: string }[];
  /** Still in Intake. */
  unfiled: string[];
  /** Filed, but nobody has it. */
  unassigned: string[];
  /** Updates and dates promised in the next three business days. */
  promised: { id: string; date: string; owner?: string }[];
  /** Waiting on a vendor. */
  vendor: { id: string; owner?: string; until?: string }[];
  /** The one line the outgoing dispatcher added. */
  line?: string;
}

/** The rest-of-the-day list: the things a person ticks by hand. */
export type DeskTickKey = 'standup' | 'runsheet' | 'mail1' | 'mail2' | 'mail3' | 'aged';
export const DESK_TICK_KEYS: DeskTickKey[] = ['standup', 'runsheet', 'mail1', 'mail2', 'mail3', 'aged'];

/** Remember the fix: the line, who wrote it and when. */
export interface FixLine { text: string; by: string; ts: string }
