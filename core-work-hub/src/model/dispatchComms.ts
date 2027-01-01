// Dispatcher basics, the parts that read the communication clocks: the date of the next update and who is still
// owed a first reply. (Kept apart from dispatch.ts so logic.ts never has to load the clocks.)
import { addBusinessDays, commStatus, standardOf } from './comms';
import { dispatchOn, NEXT_UPDATE_WORKDAYS, workdayAfter } from './dispatch';
import { todayISO } from './logic';
import type { HubConfig, HubState, Priority, WorkItem } from './types';

/**
 * The date to promise for the next update (YYYY-MM-DD). An ungraded ticket follows P4.
 * Switch off: today for a P1 and the standard's weekly update for everything else, as before.
 */
export function nextUpdateDate(cfg: HubConfig, priority: Priority | undefined, now = new Date()): string {
  if (!dispatchOn(cfg)) {
    const std = standardOf(cfg);
    return todayISO(priority === 'P1' ? now : addBusinessDays(std, now, std.updateBusinessDays));
  }
  return workdayAfter(cfg, todayISO(now), NEXT_UPDATE_WORKDAYS[priority ?? 'P4']);
}

/** Does this ticket still owe its requester a first reply? Only Service Desk tickets have that clock. */
export const owesFirstReply = (state: HubState, i: WorkItem, now = new Date()) => commStatus(state, i, now)?.kind === 'first';

/** Filed tickets that still owe a first reply, soonest due first. The dispatcher's list. */
export function firstRepliesOwed(state: HubState, now = new Date()): WorkItem[] {
  const due = new Map<string, number>();
  for (const i of state.items.values()) {
    if (i.column === 'Intake') continue;
    const st = commStatus(state, i, now);
    if (st?.kind === 'first') due.set(i.id, st.due.getTime());
  }
  return [...due.keys()].map((id) => state.items.get(id)!).sort((a, b) => due.get(a.id)! - due.get(b.id)!);
}

