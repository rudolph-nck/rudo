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

/** Raised by someone on the team (a person in the hub). Changes from other teams aren't for us, even if we're on their approver list. */
export function raisedByTeam(cfg: HubConfig, c: SourceChange): boolean {
  if (!c.requester?.trim()) return false; // Service Desk didn't say who raised it: left off with the other teams' changes
  const p = personForSourceName(cfg, c.requester);
  if (p && p.role !== 'viewer') return true;
  return isAlsoFrom(cfg, c.requester);
}

/** On the "also show changes raised by" list (Settings). "Matt" matches "Matt" and "Matt Jones"; a full name matches exactly. */
export function isAlsoFrom(cfg: HubConfig, requester: string): boolean {
  const r = requester.trim().toLowerCase().replace(/\s+/g, ' ');
  return (cfg.cab?.alsoFrom ?? []).some((n) => {
    const k = n.trim().toLowerCase().replace(/\s+/g, ' ');
    return !!k && (r === k || r.startsWith(k + ' '));
  });
}

/** Changes waiting on this person's approval that someone outside the team raised (left off the list). */
export function otherTeamApprovals(state: HubState, me: string): number {
  return approvalsFor(state, me, true).filter((x) => !raisedByTeam(state.config, x.change)).length;
}

/** Changes waiting on this person's approval, raised by the team, oldest first. */
export function approvalsFor(state: HubState, me: string, includeOtherTeams = false): PendingApproval[] {
  const cfg = state.config;
  const person = cfg.people.find((p) => p.username === me);
  if (!person) return [];
  const out: PendingApproval[] = [];
  for (const change of state.snapshot?.changes ?? []) {
    if (!includeOtherTeams && !raisedByTeam(cfg, change)) continue;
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

/**
 * Where "Open in Service Desk" goes for a change. hub-config.json can set serviceDesk.changeUrl ("…{rid}…");
 * otherwise the sync's link, except the old …/ui/changes/<id>/details form, which Service Desk doesn't serve.
 */
export function changeLink(cfg: HubConfig, c: SourceChange): string {
  const old = /^(.*)\/ui\/changes\/(\d+)\/details\/?$/.exec(c.url ?? '');
  const rid = c.rid || old?.[2];
  const tpl = cfg.serviceDesk?.changeUrl?.trim();
  if (tpl && rid && /^https?:\/\//i.test(tpl)) return tpl.replace(/\{rid\}/g, encodeURIComponent(rid));
  if (old) return `${old[1]}/ChangeDetails.cc?CHANGEID=${encodeURIComponent(old[2])}`;
  return c.url;
}
