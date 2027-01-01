// Dispatcher basics: the rules from "How IT Core Prioritizes Work" (November 20) that the hub used to do differently.
// Every helper takes the config (or the state), so the "Dispatcher basics" switch decides: off = the earlier rule.
// This file leans only on logic.ts (which calls it back); what needs the communication clocks is in dispatchComms.ts.
import { isOn } from './features';
import { addDays, currentDispatch, findPerson, fitFor, fitReason, fmtShortDate, isWorkday, outSoon, ownerList, supportNow, todayISO, validDay, type OwnerSuggestion, type SuggestOpts } from './logic';
import type { HubConfig, HubState, Priority, WorkItem } from './types';

export const dispatchOn = (cfg?: HubConfig) => isOn(cfg, 'dispatch');

// ---------------------------------------------------------------- the next-update date

/** Workdays until the next update we promise: P1 today, P2 the next business day, P3 two business days, P4 a week. */
export const NEXT_UPDATE_WORKDAYS: Record<Priority, number> = { P1: 0, P2: 1, P3: 2, P4: 5 };

/** The nth workday after a day (weekends and the holidays in the settings don't count). */
export function workdayAfter(cfg: HubConfig, iso: string, n: number): string {
  let d = iso;
  for (let k = 0, guard = 0; k < n && guard < 400; guard++) {
    d = addDays(d, 1);
    if (isWorkday(cfg, d)) k++;
  }
  return d;
}

// ---------------------------------------------------------------- the first reply

const longDay = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

/**
 * The first reply, from whoever is filing (the dispatcher), naming the owner: the ticket number, who has it and the
 * date of the next update. A template with the blanks filled in; the person reads it and can change it before it goes.
 */
export function firstReplyText(state: HubState, i: WorkItem, o: { owner?: string; next: string; me: string; today?: string }): string {
  const cfg = state.config;
  const name = (u: string) => findPerson(cfg, u)?.name ?? u;
  const mine = !!o.owner && o.owner === o.me;
  const has = !o.owner ? 'We have it' : mine ? 'I have it' : `${name(o.owner)} has it`;
  const when = o.next <= (o.today ?? todayISO()) ? 'again today' : `by ${longDay(o.next)}`;
  return `Hello${i.requester ? ` ${i.requester}` : ''}, this is ${name(o.me)} with IT Core. Your ticket is #${i.source_id} ("${i.title}"). ${has}, and you'll hear from ${mine ? 'me' : 'us'} ${when}.`;
}

/** Who sends a first reply right now: the dispatcher, or whoever covers while they're at lunch, away or off. */
export const firstReplyOwner = (state: Pick<HubState, 'config' | 'away'>, now = new Date()) => supportNow(state, now).analyst;

// ---------------------------------------------------------------- owner suggestions

const OPEN = new Set(['Intake', 'To Do', 'Ready', 'Doing', 'Waiting', 'On Hold']);
/** Open tickets someone owns (projects run on their own time, so they don't count here). */
export const openTickets = (state: HubState, username: string, excludeItem?: string) =>
  [...state.items.values()].filter((i) => i.owner === username && i.id !== excludeItem && !i.stale && OPEN.has(i.column) && i.bucket !== 'Project').length;

/**
 * The owner to suggest for a ticket on a system, by the November 20 rule:
 *  - a P1 goes to the primary, unless they're out or on support; then the secondary, then the third backup;
 *  - anything else goes to whoever of the primary and secondary has fewer open tickets, and when they're even the
 *    two alternate (whoever did not get the last one for this system);
 *  - people who are out are skipped, and so is the person on support: what lands on the dispatcher's own systems
 *    goes to that system's secondary, then its third backup;
 *  - the third backup is only suggested when neither primary nor secondary can take it.
 * Nothing when the system has nobody who can take it: the caller then asks for an owner.
 * Who would finish it soonest (the earlier rule) stays as a note in the reason.
 */
export function dispatchOwner(state: HubState, systemId?: string, excludeItem?: string, opts: SuggestOpts = {}): OwnerSuggestion | undefined {
  const cfg = state.config;
  const sys = cfg.systems.find((s) => s.id === systemId);
  if (!sys) return undefined;
  const today = opts.today ?? todayISO();
  const item = excludeItem ? state.items.get(excludeItem) : undefined;
  const priority = opts.priority ?? item?.priority;
  const name = (u: string) => findPerson(cfg, u)?.name ?? u;
  const slots = ([
    ...(sys.primary ? [[sys.primary, 'primary']] : []),
    ...ownerList(sys.secondary).map((u) => [u, 'secondary']),
    ...ownerList(sys.third).map((u) => [u, 'third']),
  ] as [string, OwnerSuggestion['slot']][]).filter(([u], n, a) => a.findIndex(([x]) => x === u) === n);
  if (!slots.length) return undefined;
  const dispatcher = currentDispatch(cfg, today)?.analyst;
  const skipped: string[] = [];
  const avail = slots.filter(([u]) => {
    const o = outSoon(cfg, u, today);
    if (o) skipped.push(`${name(u)} is out ${o.from <= today ? 'until' : `${fmtShortDate(o.from)} –`} ${fmtShortDate(o.to)}`);
    else if (u === dispatcher) skipped.push(`${name(u)} is on support`);
    return !o && u !== dispatcher;
  });
  if (!avail.length) return undefined;
  const front = avail.filter(([, s]) => s !== 'third');
  let pick: [string, OwnerSuggestion['slot']];
  let why: string;
  if (!front.length) {
    pick = avail[0];
    why = `Third backup for ${sys.name}`;
  } else if (priority === 'P1' || front.length === 1) {
    pick = front[0];
    why = `${priority === 'P1' ? 'P1 goes to the ' : ''}${pick[1] === 'primary' ? 'primary' : 'secondary'} for ${sys.name}`;
    why = why[0].toUpperCase() + why.slice(1);
  } else {
    const open = new Map(front.map(([u]) => [u, openTickets(state, u, excludeItem)]));
    const least = Math.min(...open.values());
    const tied = front.filter(([u]) => open.get(u) === least);
    if (tied.length === 1) {
      pick = tied[0];
      why = `Fewer open tickets: ${front.map(([u]) => `${name(u)} ${open.get(u)}`).join(', ')}`;
    } else {
      // Even: alternate. Whoever got the last graded item for this system sits this one out.
      const last = [...state.items.values()]
        .filter((i) => i.system === sys.id && i.graded && i.id !== excludeItem && tied.some(([u]) => u === i.owner))
        .sort((a, b) => (b.graded ?? '').localeCompare(a.graded ?? ''))[0];
      pick = tied.find(([u]) => u !== last?.owner) ?? tied[0];
      why = `Even at ${least} open each · ${last ? `the last ${sys.name} ticket went to ${name(last.owner!)}` : `first ${sys.name} ticket, so the primary`}`;
    }
  }
  // The earlier rule, kept as a note: who could finish it soonest.
  const t = { priority, effort: opts.effort ?? item?.effort, bucket: opts.bucket ?? item?.bucket, excludeItem };
  const soonest = (front.length ? front : avail).map(([u]) => fitFor(state, u, t, today)).sort((a, b) => a.finish.localeCompare(b.finish))[0];
  const note = soonest ? `Would finish soonest: ${fitReason(cfg, soonest, today)}` : '';
  return { username: pick[0], slot: pick[1], reason: [why, note, ...skipped].filter(Boolean).join(' · ') };
}

/** People the team rotation should leave out for a ticket: the person on support, when it is one of their own systems. */
export function rotationSkips(cfg: HubConfig, systemId?: string, today = todayISO()): string[] {
  if (!dispatchOn(cfg) || !systemId) return [];
  const sys = cfg.systems.find((s) => s.id === systemId);
  const dispatcher = currentDispatch(cfg, today)?.analyst;
  if (!sys || !dispatcher) return [];
  return [sys.primary, ...ownerList(sys.secondary), ...ownerList(sys.third)].includes(dispatcher) ? [dispatcher] : [];
}

// ---------------------------------------------------------------- projects on a support shift

/**
 * A hard deadline: the due date on the item. Wrike projects bring theirs from Wrike (the task's or project's due
 * date); hub-made work has the one typed in. A Service Desk ticket's "due by" is its SLA time, not a deadline.
 */
export const hasHardDeadline = (i: Pick<WorkItem, 'due_by' | 'source'>) => i.source !== 'SD' && !!validDay((i.due_by ?? '').slice(0, 10));

/** On a support shift: projects with a hard deadline keep moving, the others pause. (Switch off: every project pauses.) */
export const pausedOnSupport = (cfg: HubConfig, i: Pick<WorkItem, 'bucket' | 'due_by' | 'source'>) => i.bucket === 'Project' && !(dispatchOn(cfg) && hasHardDeadline(i));

/** Putting a hard-deadline project on hold is the manager's call: the hold form says so and asks for the reason. */
export const holdNeedsApproval = (cfg: HubConfig, i: Pick<WorkItem, 'bucket' | 'due_by' | 'source'>) => dispatchOn(cfg) && i.bucket === 'Project' && hasHardDeadline(i);

// ---------------------------------------------------------------- priority changes

/** A priority change needs a written reason, up or down. (Switch off: only lowering does.) */
export const reasonNeeded = (cfg: HubConfig, from: Priority | undefined, to: Priority) =>
  from !== to && (dispatchOn(cfg) || (!!from && Number(to[1]) > Number(from[1])));

/** Filing with a different priority than the hub suggested needs one short line. */
export const overrideNeedsReason = (cfg: HubConfig, suggested: Priority | undefined, chosen: Priority | undefined) =>
  dispatchOn(cfg) && !!suggested && !!chosen && suggested !== chosen;

// ---------------------------------------------------------------- P1 first reply

/** Built-in P1 first reply with the switch on: 2 business hours. A value saved in Settings → Priority standard wins. */
export const P1_FIRST_REPLY_HOURS = 2;
