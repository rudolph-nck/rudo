// "Needs you": every kind of decision waiting on the manager, counted in one place. The Overview shows it first
// and the sidebar badge is its total, so nothing waiting on Nick hides on a page he didn't open today.
import type { View } from '../nav';
import { approvalsFor } from './approvals';
import { asksForMe } from './asks';
import { noticesFor } from './comms';
import { duplicateScan } from './dupes';
import { priorityConflicts } from './analytics';
import { standup } from './priority';
import { takeoverReport } from './takeover';
import { noOwner, readyToClose } from './logic';
import type { HubState, Role, WorkItem } from './types';
import { needsRollDecision } from './sprints';

export interface Decision {
  key: string;
  label: string;
  /** Why it's here, in a few words. */
  hint: string;
  count: number;
  /** Red when something is already late. */
  urgent?: boolean;
  view: View;
  param?: string;
}

/** Waiting to be graded (Intake), the same count everywhere. */
export const intakeItems = (state: HubState): WorkItem[] => [...state.items.values()].filter((i) => i.column === 'Intake' && !i.stale);

/**
 * One definition of "no owner" for the whole hub: graded, open work with no owner in the hub and no technician in
 * Service Desk / assignee in Wrike. (Intake is counted separately: grading assigns it.)
 */
export const unowned = (state: HubState): WorkItem[] => noOwner(state);

export function decisionsFor(state: HubState, me: string, role: Role | undefined, now = new Date()): Decision[] {
  const out: Decision[] = [];
  const add = (d: Decision) => { if (d.count > 0) out.push(d); };
  const notices = noticesFor(state, me, now).filter((n) => n.role === 'manager' && n.status.level === 'manager');
  add({ key: 'escalated', label: 'Escalated to you', hint: 'requesters owed an update, past the support step', count: notices.length, urgent: true, view: 'notifications' });
  const tk = takeoverReport(state, now).filter((r) => r.waiting || r.needsFollowUp);
  add({ key: 'takeover', label: 'Priority takeovers', hint: 'not acknowledged yet, or paused work to sort out', count: tk.length, urgent: true, view: 'overview', param: 'takeovers' });
  add({ key: 'approve', label: 'Changes to approve', hint: 'CAB approvals waiting on you', count: approvalsFor(state, me).length, view: 'mine' });
  add({ key: 'asks', label: 'Teammates asking you', hint: 'help requests', count: asksForMe(state, me).filter((a) => a.status === 'open').length, view: 'mine' });
  let su = 0;
  try { su = standup(state, now).mustDiscuss; } catch { su = 0; }
  add({ key: 'standup', label: 'For stand-up', hint: 'past target, last day today, or P1', count: su, view: 'standup' });
  const rolled = [...state.items.values()].filter((i) => !i.stale && i.sprint && needsRollDecision(state.config, i, now)).length;
  add({ key: 'rolled', label: 'Rolled over twice', hint: 'split, unblock, re-size or send back', count: rolled, view: 'alloc' });
  add({ key: 'intake', label: 'To grade', hint: 'in Intake', count: intakeItems(state).length, view: 'triage' });
  add({ key: 'unowned', label: 'No owner', hint: 'graded work nobody owns', count: unowned(state).length, view: 'assign' });
  add({ key: 'close', label: 'Ready to close', hint: 'resolved, or every task under it done', count: readyToClose(state, me, role).length, view: 'list', param: 'close' });
  add({ key: 'conflicts', label: 'Priority clashes', hint: 'two people’s work fighting for the same slot', count: priorityConflicts(state, now).length, view: 'priorities' });
  let dupes = 0;
  try { dupes = duplicateScan(state).length; } catch { dupes = 0; }
  add({ key: 'dupes', label: 'Possible duplicates', hint: 'same work in two places', count: dupes, view: 'dupes' });
  return out;
}

export const decisionTotal = (ds: Decision[]) => ds.reduce((n, d) => n + d.count, 0);
