// Bulk grading: a suggested grade for every ticket waiting in Intake, so the backlog can be graded in one sitting.
// Uses what the ticket already tells us: Service Desk priority, the system and its criticality (ownership map), the
// owner, how long it has waited, and its wording. The manager reviews and adjusts before anything is saved.
import type { Bucket, Grade, HubState, Priority, WorkItem } from './types';
import { computeScore, suggestOwner, suggestPriority } from './logic';

const PROJECT = /\b(migrat\w*|implement\w*|roll ?out|deploy\w*|new (system|server|platform|site|vendor|process)|build( out)?|project|integrat\w*|replace\w*|redesign|stand up|set ?up new|onboard\w* (a )?new|automat\w*)\b/i;
const MAINT = /\b(patch\w*|renew\w*|certificate|cert|expir\w*|maintenance|clean ?up|audit|review|backup|firmware|upgrade\w*|update the|decommission\w*|license|rotation|quarterly|monthly|annual)\b/i;
const URGENT = /\b(down|outage|not working|cannot|can'?t|unable|error|fail\w*|broken|urgent|asap|critical|locked out|stuck|members? (can'?t|cannot)|production)\b/i;
const QUICK = /\b(reset|unlock|password|access|add (a )?user|remove (a )?user|permission|install|question|how (do|to)|enable|disable|rename|move (a )?file)\b/i;
const WIDE = /\b(all (users|staff|employees|branches)|everyone|members|branch(es)?|company[- ]wide|organization)\b/i;

const CRIT: Record<string, number> = { Critical: 4, High: 3, Medium: 2, Low: 1 };
const URG: Record<Priority, number> = { P1: 5, P2: 4, P3: 3, P4: 2 };
const clamp = (n: number) => Math.max(1, Math.min(5, Math.round(n)));
const RANK: Record<Priority, number> = { P1: 1, P2: 2, P3: 3, P4: 4 };

export interface Suggestion extends Grade {
  score: number;
  /** Service Desk's own priority, if it had one. */
  sdPriority?: Priority;
  why: string[];
}

export function suggestGrade(state: HubState, i: WorkItem, now = new Date()): Suggestion {
  const cfg = state.config;
  const text = `${i.title} ${i.description ?? ''} ${i.subcategory ?? ''}`;
  const why: string[] = [];
  const sys = cfg.systems.find((s) => s.id === i.system);

  let bucket: Bucket;
  if (i.suggested_bucket) { bucket = i.suggested_bucket; why.push(`${i.source} says ${bucket}`); }
  else if (i.source === 'Wrike') { bucket = 'Project'; why.push('Wrike work'); }
  else if (PROJECT.test(text)) { bucket = 'Project'; why.push('sounds like a project'); }
  else if (MAINT.test(text)) { bucket = 'Maintenance'; why.push('sounds like upkeep'); }
  else bucket = 'Support';

  let impact = sys?.criticality ? CRIT[sys.criticality] : 2;
  if (sys?.criticality) why.push(`${sys.name} is ${sys.criticality.toLowerCase()}`);
  if (WIDE.test(text)) { impact += 1; why.push('affects many people'); }

  const sdPriority = i.graded ? undefined : i.priority;
  let urgency = sdPriority ? URG[sdPriority] : URGENT.test(text) ? 4 : 2;
  if (sdPriority) why.push(`Service Desk: ${sdPriority}`);
  else if (URGENT.test(text)) why.push('something is broken');
  const ageDays = (now.getTime() - new Date(i.created).getTime()) / 864e5;
  if (ageDays > 30) { urgency += 1; why.push(`waiting ${Math.floor(ageDays)} days`); }
  if (/waiting for requester/i.test(i.source_status ?? '')) { urgency -= 1; why.push('waiting on the requester'); }

  // A routine request for one person (access, reset, install) isn't urgent just because the system is critical.
  if (QUICK.test(text) && !URGENT.test(text) && !WIDE.test(text) && impact > 2) { impact = 2; why.push('one person’s request'); }
  let effort = bucket === 'Project' ? 4 : bucket === 'Maintenance' ? 2 : QUICK.test(text) ? 1 : 2;
  if (bucket === 'Support' && effort === 1) why.push('quick fix');

  impact = clamp(impact);
  urgency = clamp(urgency);
  effort = clamp(effort);
  const score = computeScore(impact, urgency, effort) ?? 0;
  let priority: Priority = suggestPriority(score) ?? 'P4';
  // Never quietly lower a P1 from Service Desk; only a person does that.
  if (sdPriority === 'P1' && priority !== 'P1') priority = 'P1';
  const owner = i.owner ?? suggestOwner(state, i.system, i.id, { priority, effort, bucket })?.username;
  return { bucket, impact, urgency, effort, priority, system: i.system, owner, score, sdPriority, why };
}

/** Everything waiting to be graded, most pressing suggestion first. */
export function bulkCandidates(state: HubState, now = new Date()) {
  return [...state.items.values()]
    .filter((i) => i.column === 'Intake' && !i.stale && !i.graded && !i.sourceClosed)
    .map((item) => ({ item, s: suggestGrade(state, item, now) }))
    .sort((a, b) => RANK[a.s.priority] - RANK[b.s.priority] || b.s.score - a.s.score || a.item.created.localeCompare(b.item.created));
}
