// Ticket review: the manager goes through one person's open tickets (often in a 1:1 before they're out) and records
// a decision on each: close it, reassign it, send it to another team, put it on hold, keep working it, or a note.
// The decisions show on the owner's My work and on the ticket until they're done.
import type { Directive, HubConfig, HubState, Priority, WorkItem } from './types';
import { DIRECTIVE_LABEL } from './types';
import { findPerson, fmtShortDate, offOn, outSoon, todayISO } from './logic';

const PRI: Record<Priority, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
const COL: Record<string, number> = { Doing: 0, 'To Do': 1, Ready: 2, Waiting: 3, 'On Hold': 4, Intake: 5 };

export const isOpenItem = (i: WorkItem) => i.column !== 'Done' && !i.stale && !i.sourceClosed && !i.backlog;

/** A decision still to act on: not marked done, and the ticket is still open. */
export const directiveOpen = (i: WorkItem): i is WorkItem & { directive: Directive } => !!i.directive && !i.directive.done && isOpenItem(i);

export interface ReviewRow {
  item: WorkItem;
  /** Still theirs, or already moved on (reassigned during this review). */
  moved: boolean;
}

/** Everything open on someone's plate, plus tickets reassigned away from them in a review that's still open. */
export function reviewRows(state: HubState, username: string): ReviewRow[] {
  const rows: ReviewRow[] = [];
  for (const i of state.items.values()) {
    if (!isOpenItem(i)) continue;
    if (i.owner === username) rows.push({ item: i, moved: false });
    else if (i.directive && i.directive.reviewOf === username && i.directive.action === 'reassign' && !i.directive.done) rows.push({ item: i, moved: true });
  }
  return rows.sort((a, b) =>
    Number(a.moved) - Number(b.moved)
    || PRI[a.item.priority ?? 'P4'] - PRI[b.item.priority ?? 'P4']
    || (COL[a.item.column] ?? 9) - (COL[b.item.column] ?? 9)
    || (a.item.created ?? '').localeCompare(b.item.created ?? ''));
}

/** Review decisions waiting on me (on tickets I own now), oldest first. */
export function myDirectives(state: HubState, me: string): (WorkItem & { directive: Directive })[] {
  return [...state.items.values()]
    .filter((i): i is WorkItem & { directive: Directive } => i.owner === me && directiveOpen(i))
    .sort((a, b) => a.directive.ts.localeCompare(b.directive.ts));
}

/** "Out Dec 16 – Jan 5" / "Off today" / "Back Jan 6": what to say about someone's time off in a review. */
export function awayNote(cfg: HubConfig, username: string, today = todayISO()): string | undefined {
  const now = offOn(cfg, username, today);
  if (now) return `Out until ${fmtShortDate(now.to)}`;
  const soon = outSoon(cfg, username, today, 3);
  if (soon) return `Out ${fmtShortDate(soon.from)} – ${fmtShortDate(soon.to)}`;
  return undefined;
}

/** One line per decision, for a Teams message or an email after the 1:1. */
export function reviewSummary(state: HubState, username: string): string {
  const cfg = state.config;
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : '');
  const rows = reviewRows(state, username).filter((r) => r.item.directive && !r.item.directive.done);
  if (!rows.length) return '';
  const lines = rows.map(({ item: i }) => {
    const d = i.directive!;
    const what = d.action === 'reassign' ? `Reassigned to ${name(d.to ?? i.owner)}` : d.action === 'other-team' ? `Send to ${d.team || 'another team'} in Service Desk` : DIRECTIVE_LABEL[d.action];
    return `• ${i.source_id ? `#${i.source_id} ` : ''}${i.title}: ${what}${d.note ? ` (${d.note})` : ''}`;
  });
  return `Ticket review with ${name(username)}, ${fmtShortDate(todayISO())}\n${lines.join('\n')}`;
}
