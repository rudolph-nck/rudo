// Close-out policy: a ticket waiting on the requester, after enough follow-up attempts with no reply, is
// recommended for closing (and can be closed automatically when the manager turns that on).
import { addBusinessDays, standardOf } from './comms';
import { isStatus } from './replay';
import type { HubConfig, HubState, WorkItem } from './types';

export interface CloseOutPolicy {
  /** Statuses that mean "waiting on the requester" (exact or "Prefix*", case-insensitive). */
  waitingStatuses: string[];
  /** Follow-up attempts needed before closing. */
  attempts: number;
  /** Business days to wait after the last attempt. */
  waitDays: number;
  /** Status to close with. */
  closeStatus: string;
  /** Resolution text Service Desk gets ({attempts} = how many attempts). */
  resolution: string;
  /** Close them automatically from the manager's hub (when it's open and connected to Service Desk). */
  auto: boolean;
}

export const DEFAULT_CLOSE_OUT: CloseOutPolicy = {
  waitingStatuses: ['Waiting for requester*', 'Waiting on requester*', 'Awaiting requester*', 'Pending requester*', 'Waiting for customer*', 'Waiting for user*'],
  attempts: 2,
  waitDays: 2,
  closeStatus: 'Closed - Requester Unresponsive',
  resolution: 'Closed after {attempts} attempts to reach you with no reply. Reply to this ticket or contact the service desk if you still need help, and we will reopen it.',
  auto: false,
};

export const closeOutOf = (cfg: HubConfig): CloseOutPolicy => ({ ...DEFAULT_CLOSE_OUT, ...(cfg.closeOut ?? {}) });

export interface CloseOutRow {
  item: WorkItem;
  attempts: number;
  lastAttempt?: string;
  /** When it becomes eligible (last attempt + wait). */
  eligibleAt?: Date;
  /** Ready to close now. */
  ready: boolean;
  /** Attempts still needed (0 when ready or only waiting out the days). */
  needed: number;
}

/** Requester-visible follow-ups since it went to waiting (or, without that date, the unbroken run of follow-ups). */
export function attemptsOf(i: WorkItem, waitingSince?: string) {
  const log = (i.commLog ?? []).filter((c) => c.kind !== 'internal');
  let runs: typeof log;
  if (waitingSince) runs = log.filter((c) => c.kind === 'follow-up' && c.ts >= waitingSince);
  else {
    runs = [];
    for (let n = log.length - 1; n >= 0 && log[n].kind === 'follow-up'; n--) runs.unshift(log[n]);
  }
  return { attempts: runs.length, last: runs[runs.length - 1]?.ts };
}

/** Open Service Desk tickets waiting on the requester, with where each stands against the policy. */
export function closeOutList(state: HubState, now = new Date()): CloseOutRow[] {
  const cfg = state.config;
  const pol = closeOutOf(cfg);
  const std = standardOf(cfg);
  const tickets = new Map((state.snapshot?.items ?? []).filter((t) => t.source === 'SD').map((t) => [t.source_id, t]));
  const out: CloseOutRow[] = [];
  for (const i of state.items.values()) {
    if (i.source !== 'SD' || i.stale || i.column === 'Done' || i.sourceClosed || i.backlog) continue;
    if (!isStatus(pol.waitingStatuses, i.source_status ?? '')) continue;
    if (i.closeOutSkip && i.closeOutSkip > now.toISOString()) continue;
    const since = tickets.get(i.source_id ?? '')?.changed?.source_status;
    const { attempts, last } = attemptsOf(i, since);
    const eligibleAt = last ? addBusinessDays(std, new Date(last), pol.waitDays) : undefined;
    const ready = attempts >= pol.attempts && !!eligibleAt && eligibleAt <= now;
    out.push({ item: i, attempts, lastAttempt: last, eligibleAt, ready, needed: Math.max(0, pol.attempts - attempts) });
  }
  return out.sort((a, b) => Number(b.ready) - Number(a.ready) || (a.eligibleAt?.getTime() ?? 9e15) - (b.eligibleAt?.getTime() ?? 9e15));
}

export const resolutionText = (cfg: HubConfig, attempts: number) => closeOutOf(cfg).resolution.replace(/\{attempts\}/g, String(attempts));
