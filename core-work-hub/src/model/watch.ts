// For the manager: will next month's tickets fit the hours we have, and who looks overloaded (private watch list).
import type { HubState } from './types';
import { addDays, analysts, capacityFor, currentDispatch, doingFor, findPerson, offOn, personWipLimit, todayISO } from './logic';
import { commStatus } from './comms';
import { isOpen } from './priority';
import { closes, periodStart } from './fun';
import type { Forecast } from './trends';
import { offPath } from './offpath';

export interface CapacityDemand {
  /** Average logged ticket and dispatch hours per closed ticket (last 4 weeks), or an assumed 1.5 h. */
  hoursPerTicket: number;
  estimated: boolean;
  /** Expected new tickets and the hours they need, next 4 weeks. */
  tickets: number;
  demand: number;
  /** Ticket and dispatch hours the team has in the next 4 weeks (level splits, minus time off). */
  supply: number;
  gap: number;
}

export function capacityDemand(state: HubState, f: Forecast | undefined, now = new Date()): CapacityDemand | undefined {
  if (!f) return undefined;
  const cfg = state.config;
  const today = todayISO(now);
  const from4 = addDays(today, -28);
  const logged = state.time.filter((t) => t.date >= from4 && t.date <= today && (t.bucket === 'owner_tickets' || t.bucket === 'dispatch')).reduce((s, t) => s + t.hours, 0);
  const closed = closes(state).filter((c) => c.at >= new Date(from4 + 'T00:00:00')).length;
  const estimated = !(logged > 0 && closed >= 5);
  const hoursPerTicket = estimated ? 1.5 : Math.round((logged / closed) * 10) / 10;
  const tickets = f.weeks.slice(1, 5).reduce((s, w) => s + w.expected, 0);
  let supply = 0;
  for (let w = 0; w < 4; w++) {
    const wk = addDays(today, 7 * w + 1);
    for (const p of analysts(cfg)) {
      const h = capacityFor(cfg, p.username, wk).hours;
      const weekly = (h.owner_tickets ?? 0) + (h.dispatch ?? 0);
      const daysOff = [0, 1, 2, 3, 4].filter((d) => !!offOn(cfg, p.username, addDays(wk, d))).length;
      supply += weekly * (1 - daysOff / 5);
    }
  }
  const demand = tickets * hoursPerTicket;
  return { hoursPerTicket, estimated, tickets: Math.round(tickets), demand: Math.round(demand), supply: Math.round(supply), gap: Math.round(supply - demand) };
}

export interface Watch { user: string; flags: string[] }
/** People showing signs of overload. Private to the manager. */
export function watchList(state: HubState, now = new Date()): Watch[] {
  const cfg = state.config;
  const open = [...state.items.values()].filter((i) => !i.stale && isOpen(cfg, i));
  const loads = analysts(cfg).map((p) => open.filter((i) => i.owner === p.username).length).sort((a, b) => a - b);
  const median = loads.length ? loads[Math.floor(loads.length / 2)] : 0;
  const disp = currentDispatch(cfg, todayISO(now))?.analyst;
  const off = offPath(state, 'open', now).people;
  const weekStart = periodStart('week', now).toISOString();
  const out: Watch[] = [];
  for (const p of analysts(cfg)) {
    const u = p.username;
    const flags: string[] = [];
    const doing = doingFor(state, u);
    const limit = personWipLimit(cfg, u);
    if (cfg.features?.wip !== false && doing.length > limit) flags.push(`${doing.length} in Doing (limit ${limit})`);
    const late = open.filter((i) => i.owner === u && (commStatus(state, i, now)?.lateMinutes ?? 0) > 0).length;
    if (late >= 3) flags.push(`${late} requesters owed a late update`);
    const mine = open.filter((i) => i.owner === u).length;
    if (mine >= 8 && mine > median * 1.5) flags.push(`${mine} open tickets (team middle: ${median})`);
    const o = off.find((x) => x.user === u);
    if (o && o.mapped >= 4 && o.offPct >= 50) flags.push(`${o.offPct}% of their work is off their platforms`);
    const intr = (state.interrupts ?? []).filter((x) => x.user === u && x.ts >= weekStart).length;
    if (intr >= 10) flags.push(`${intr} interruptions logged this week`);
    if (disp === u && doing.some((i) => i.bucket === 'Project')) flags.push('On support with a project still in Doing');
    if (flags.length) out.push({ user: u, flags });
  }
  return out.sort((a, b) => b.flags.length - a.flags.length || (findPerson(cfg, a.user)?.name ?? '').localeCompare(findPerson(cfg, b.user)?.name ?? ''));
}
