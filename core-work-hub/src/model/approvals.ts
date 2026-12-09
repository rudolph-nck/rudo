// Change approvals (CAB) waiting on someone. Read-only: the hub lists them and links to Service Desk,
// where the approval itself happens (it has to be done as the approver, not as the sync account).
import type { ChangeApprover, HubConfig, HubState, Person, SourceChange } from './types';
import { personForSourceName } from './logic';

/** Waiting for this approver's answer. "Yet to send" (a later level that hasn't started) doesn't count. */
export function isPendingApproval(status?: string): boolean {
  const s = (status ?? '').toLowerCase();
  if (!s || /approved|rejected|denied|cancel|yet to|not sent|not yet/.test(s)) return false;
  return /pending|await|waiting|sent|requested|in progress/.test(s);
}

/** Is this approver this hub person? Email first (exact), then the name matching used for technicians. */
export function approverIs(cfg: HubConfig, a: ChangeApprover, person: Person): boolean {
  if (a.email && person.email && a.email.trim().toLowerCase() === person.email.trim().toLowerCase()) return true;
  return personForSourceName(cfg, a.name)?.username === person.username;
}

export interface PendingApproval {
  change: SourceChange;
  approval: ChangeApprover;
  /** When it started waiting on this person: sent time, else when the change was raised. */
  since?: string;
  /** How the other approvers at the same level stand. */
  others: ChangeApprover[];
}

/** Changes waiting on this person's approval, oldest first. */
export function approvalsFor(state: HubState, me: string): PendingApproval[] {
  const cfg = state.config;
  const person = cfg.people.find((p) => p.username === me);
  if (!person) return [];
  const out: PendingApproval[] = [];
  for (const change of state.snapshot?.changes ?? []) {
    const mine = (change.approvers ?? []).find((a) => isPendingApproval(a.status) && approverIs(cfg, a, person));
    if (!mine) continue;
    out.push({
      change,
      approval: mine,
      since: mine.sent ?? change.created,
      others: change.approvers.filter((a) => a !== mine && (a.level ?? '') === (mine.level ?? '')),
    });
  }
  return out.sort((a, b) => (a.since ?? '').localeCompare(b.since ?? ''));
}
