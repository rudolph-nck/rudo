// The assignment queue: open tickets nobody owns (in the hub or in Service Desk), each with a recommended owner.
// Recommendation: the system's ownership map first (its own primary/secondary rotation), otherwise a team round robin:
// whoever has the least open work, then whoever was given something longest ago. People who are off today are skipped.
// The whole queue is planned in one pass, so "Assign all" spreads the work instead of giving everything to one person.
import { analysts, findPerson, fmtShortDate, outSoon, suggestOwner } from './logic';
import { PRIORITIES, type HubState, type WorkItem } from './types';
import { guessSystem } from './offpath';
import { rotationSkips } from './dispatch';

export interface Recommendation {
  username?: string;
  reason: string;
  /** Where it came from: the system's ownership map, or the team round robin. */
  how: 'map' | 'rotation' | 'none';
  /** The system the ticket belongs to (or looks like, from its title), so the page can show its listed owners. */
  system?: string;
  /** Set when the system is a guess from the title, not from Service Desk's category. */
  guessed?: string;
}
export interface PersonLoad {
  username: string;
  name: string;
  open: number;
  off?: string;
  lastAssigned?: string;
}

const OPEN = new Set(['Intake', 'To Do', 'Ready', 'Doing', 'Waiting', 'On Hold']);

/** Open, nobody owns it in the hub, and Service Desk has no technician. Ready is left out: that's the pick-up pool. */
export function unassignedQueue(state: HubState): WorkItem[] {
  const pri = (i: WorkItem) => (i.priority ? PRIORITIES.indexOf(i.priority) : 4);
  return [...state.items.values()]
    .filter((i) => !i.stale && OPEN.has(i.column) && !i.owner && !i.ownerFromSource)
    .sort((a, b) => pri(a) - pri(b) || (a.created ?? '').localeCompare(b.created ?? ''));
}

/** When each person was last given work (from the audit trail). */
function lastAssignedAt(state: HubState): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of state.audit) {
    if (a.rejected) continue;
    const e = a.event as { type: string; ts: string; data?: { owner?: string | null } };
    if ((e.type === 'item.update' || e.type === 'item.grade') && e.data?.owner) {
      const prev = m.get(e.data.owner);
      if (!prev || prev < e.ts) m.set(e.data.owner, e.ts);
    }
  }
  return m;
}

export function teamLoad(state: HubState, today?: string): PersonLoad[] {
  const last = lastAssignedAt(state);
  const open = new Map<string, number>();
  for (const i of state.items.values()) if (i.owner && OPEN.has(i.column)) open.set(i.owner, (open.get(i.owner) ?? 0) + 1);
  // The round robin is for the analysts; a manager who also takes tickets is assigned by hand (or by the system map).
  return analysts(state.config).filter((p) => p.role === 'analyst').map((p) => {
    // Off today, or out from the next workday (no point handing them work the day before a long absence).
    const off = outSoon(state.config, p.username, today);
    return { username: p.username, name: p.name, open: open.get(p.username) ?? 0, off: off ? fmtShortDate(off.to) : undefined, lastAssigned: last.get(p.username) };
  });
}

/** A recommended owner for every ticket in the queue, planned together (each pick counts toward the next). */
export function planAssignments(state: HubState, queue: WorkItem[], today?: string): Map<string, Recommendation> {
  const load = teamLoad(state, today);
  const extra = new Map<string, number>();
  const given = new Map<string, number>(); // order of picks in this plan, for the tie-break
  let n = 0;
  const out = new Map<string, Recommendation>();
  for (const item of queue) {
    // Platform ownership first: the ticket's system, or failing that a system named in its title.
    const known = item.system && state.config.systems.some((s) => s.id === item.system) ? item.system : undefined;
    const guess = known ? undefined : guessSystem(state, item);
    const sysId = known ?? guess?.id;
    const sysName = state.config.systems.find((s) => s.id === sysId)?.name ?? 'this system';
    const mapPick = sysId ? suggestOwner(state, sysId, item.id) : undefined;
    if (mapPick && !outSoon(state.config, mapPick.username, today)) {
      out.set(item.id, { username: mapPick.username, how: 'map', system: sysId, guessed: guess?.why, reason: `${guess ? `Looks like ${sysName} (${guess.why})` : `Owns ${sysName}`} · ${mapPick.reason}` });
    } else {
      // Dispatcher basics: work on the dispatcher's own systems doesn't come back to them through the rotation.
      const skip = rotationSkips(state.config, sysId, today);
      const avail = load.filter((p) => !p.off && !skip.includes(p.username));
      if (!avail.length) { out.set(item.id, { how: 'none', reason: 'Everyone is off today' }); continue; }
      const total = (p: PersonLoad) => p.open + (extra.get(p.username) ?? 0);
      const pick = [...avail].sort((a, b) =>
        total(a) - total(b)
        || (given.get(a.username) ?? -1) - (given.get(b.username) ?? -1)
        || (a.lastAssigned ?? '').localeCompare(b.lastAssigned ?? '')
        || a.name.localeCompare(b.name))[0];
      const offNote = load.filter((p) => p.off).map((p) => `${p.name} off`).join(', ');
      out.set(item.id, { username: pick.username, how: 'rotation', system: sysId, guessed: guess?.why, reason: `${sysId ? `Nobody listed for ${sysName} is available · ` : 'No system, so '}next in the rotation: ${total(pick)} open${offNote ? ` · ${offNote}` : ''}` });
    }
    const u = out.get(item.id)!.username!;
    extra.set(u, (extra.get(u) ?? 0) + 1);
    given.set(u, n++);
  }
  return out;
}

export const personName = (state: HubState, u?: string) => (u ? findPerson(state.config, u)?.name ?? u : '');
