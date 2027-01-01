// "Needs you": every kind of decision waiting on the manager, counted in one place. The Overview shows it first
// and the sidebar badge is its total, so nothing waiting on Nick hides on a page he didn't open today.
import type { View } from '../nav';
import { approvalsFor } from './approvals';
import { asksForMe } from './asks';
import { deskOn, escalationsFor, escalationsOn, isDeskAsk } from './desk';
import { isOn } from './features';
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
  /** What is behind the count (ticket ids where there are tickets), so one ticket under two rows adds one to the total. */
  ids?: string[];
  /** A meeting agenda, not a decision: shown as a link and left out of the total. */
  agenda?: boolean;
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
  // The dispatcher's desk: what the desk sent up comes first, with its history, and is answered where it opens.
  // Inside the ticket: an approval, a decision or a priority someone asked for from a ticket rides the same path and
  // is answered in the same place. With that switch off nothing of the kind exists and this is the desk's row alone.
  if (escalationsOn(state.config)) {
    const all = escalationsFor(state, me);
    const asked = isOn(state.config, 'inTicket') ? all.filter((e) => (e.escalation.need ?? 'push') !== 'push') : [];
    const esc = all.filter((e) => !asked.includes(e));
    if (deskOn(state.config) || esc.length) add({ key: 'desk-esc', label: 'Escalated from the desk', hint: 'a requester is waiting and the desk needs you; the history is attached', count: esc.length, urgent: true, view: 'mine', param: 'escalations', ids: esc.map((e) => e.item.id) });
    add({ key: 'ticket-ask', label: 'Asked from a ticket', hint: 'an approval, a decision or a priority to answer', count: asked.length, urgent: asked.some((e) => e.item.priority === 'P1'), view: 'mine', param: 'escalations', ids: asked.map((e) => e.item.id) });
  }
  const notices = noticesFor(state, me, now).filter((n) => n.role === 'manager' && n.status.level === 'manager');
  add({ key: 'escalated', label: 'Escalated to you', hint: 'requesters owed an update, past the support step', count: notices.length, urgent: true, view: 'notifications', ids: notices.map((n) => n.item.id) });
  // Not the ones this person raised themselves by grading or assigning and that are simply waiting to be seen:
  // the owner still gets the acknowledgement, but your own filing shouldn't come back as a decision for you.
  const tk = takeoverReport(state, now).filter((r) => r.needsFollowUp || (r.waiting && r.alert.by !== me));
  add({ key: 'takeover', label: 'Priority takeovers', hint: 'not acknowledged yet, or paused work to sort out', count: tk.length, urgent: true, view: 'overview', param: 'takeovers', ids: tk.map((r) => r.alert.item) });
  add({ key: 'approve', label: 'Changes to approve', hint: 'CAB approvals waiting on you', count: approvalsFor(state, me).length, view: 'mine', param: 'approvals' });
  add({ key: 'asks', label: 'Teammates asking you', hint: 'help requests', count: asksForMe(state, me).filter((a) => a.status === 'open' && !isDeskAsk(state.config, a)).length, view: 'mine', param: 'asks' });
  let su = 0;
  try { su = standup(state, now).mustDiscuss; } catch { su = 0; }
  add({ key: 'standup', label: 'Stand-up agenda', hint: 'past target, last day today, or P1', count: su, view: 'standup', agenda: true });
  const rolled = [...state.items.values()].filter((i) => !i.stale && i.sprint && needsRollDecision(state.config, i, now));
  add({ key: 'rolled', label: 'Rolled over twice', hint: 'split, unblock, re-size or send back', count: rolled.length, view: 'alloc', ids: rolled.map((i) => i.id) });
  const intake = intakeItems(state);
  add({ key: 'intake', label: 'To grade', hint: 'in Intake', count: intake.length, view: 'triage', ids: intake.map((i) => i.id) });
  const un = unowned(state);
  add({ key: 'unowned', label: 'No owner', hint: 'graded work nobody owns', count: un.length, view: 'assign', ids: un.map((i) => i.id) });
  const close = readyToClose(state, me, role);
  add({ key: 'close', label: 'Ready to close', hint: 'resolved, or every task under it done', count: close.length, view: 'list', param: 'close', ids: close.map((i) => i.id) });
  add({ key: 'conflicts', label: 'Priority clashes', hint: 'two people’s work fighting for the same slot', count: priorityConflicts(state, now).length, view: 'priorities' });
  let dupes = 0;
  try { dupes = duplicateScan(state).length; } catch { dupes = 0; }
  add({ key: 'dupes', label: 'Possible duplicates', hint: 'same work in two places', count: dupes, view: 'dupes' });
  return out;
}

/**
 * How many things are waiting on the manager. The stand-up agenda is a meeting, not a decision, so it is left out;
 * a ticket that sits under several rows (an escalated P1 that is also a takeover) counts once.
 */
export function decisionTotal(ds: Decision[]): number {
  const seen = new Set<string>();
  let n = 0;
  for (const d of ds) {
    if (d.agenda) continue;
    if (!d.ids) { n += d.count; continue; }
    for (const id of d.ids) if (!seen.has(id)) { seen.add(id); n++; }
  }
  return n;
}
