// Assignment queue: what's unassigned, and the round-robin recommendation.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { planAssignments, teamLoad, unassignedQueue } from '../src/model/assign';
import { analysts, todayISO } from '../src/model/logic';
import type { HubConfig, SourceTicket, TicketsSnapshot } from '../src/model/types';

const tk = (id: string, extra: Partial<SourceTicket> = {}): SourceTicket => ({ source: 'SD', source_id: id, title: `T${id}`, source_status: 'Open', created: new Date(Date.now() - Number(id) * 6e4).toISOString(), ...extra } as SourceTicket);
const build = (tickets: SourceTicket[], tweak?: (c: HubConfig) => void) => {
  const cfg = defaultConfig();
  cfg.systems = [];
  tweak?.(cfg);
  const snap: TicketsSnapshot = { generatedAt: new Date().toISOString(), generatedBy: 't', mode: 'api', items: tickets };
  return replay(cfg, snap, []);
};

describe('assignment queue', () => {
  it('lists open tickets with no hub owner and no Service Desk technician', () => {
    const team = analysts(defaultConfig());
    const s = build([tk('1'), tk('2', { source_owner: team[0].name }), tk('3', { source_status: 'Closed', closed: new Date().toISOString() })]);
    expect(unassignedQueue(s).map((i) => i.source_id)).toEqual(['1']);
  });
  it('spreads a batch round robin instead of giving it all to one person', () => {
    const s = build(['1', '2', '3', '4', '5', '6'].map((id) => tk(id)));
    const team = teamLoad(s).map((p) => p.username);
    const plan = planAssignments(s, unassignedQueue(s));
    const counts = new Map<string, number>();
    for (const r of plan.values()) counts.set(r.username!, (counts.get(r.username!) ?? 0) + 1);
    const n = [...counts.values()];
    expect(Math.max(...n) - Math.min(...n)).toBeLessThanOrEqual(1);
    expect(counts.size).toBe(Math.min(6, team.length));
    expect([...plan.values()].every((r) => r.how === 'rotation')).toBe(true);
  });
  it('skips people who are off today and favours whoever has the least open work', () => {
    const team = analysts(defaultConfig()).filter((p) => p.role === 'analyst'); // the round robin is analysts only
    const [a, b] = team;
    const busyTickets = team.filter((p) => p.username !== b.username).flatMap((p, k) => [tk(`9${k}1`, { source_owner: p.name }), tk(`9${k}2`, { source_owner: p.name })]);
    const s = build([tk('1'), ...busyTickets], (c) => { c.timeOff = [{ id: 'x', username: a.username, from: todayISO(), to: todayISO() } as never]; });
    const rec = planAssignments(s, unassignedQueue(s)).get('SD:1')!;
    expect(rec.username).toBe(b.username);
    expect(teamLoad(s).find((p) => p.username === a.username)!.off).toBeTruthy();
  });
});
