// Sprints: numbering on the on-call grid, names, burndown with scope added mid-sprint, capacity and flow.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { sprintAt, sprintByNumber, sprintDays, sprintEpoch, sprintStats } from '../src/model/sprints';
import type { HubConfig, TicketsSnapshot } from '../src/model/types';

const cfg = (): HubConfig => {
  const c = defaultConfig();
  c.rotation = { order: ['trey', 'wes'], shift: '2weeks', current: { analyst: 'trey', until: '2026-12-14' }, out: [] };
  c.dispatch = [];
  return c;
};

describe('sprint numbering and names', () => {
  it('runs on the on-call grid, about two years back, so January 2027 is in the 50s', () => {
    const c = cfg();
    const now = sprintAt(c, new Date(2026, 11, 10, 12));
    expect(now.from).toBe('2026-12-01');
    expect(now.to).toBe('2026-12-14');
    expect(sprintEpoch(c) <= '2025-01-14' && sprintEpoch(c) >= '2025-01-01').toBe(true);
    const jan = sprintAt(c, new Date(2027, 0, 5, 12));
    expect(jan.n).toBeGreaterThanOrEqual(50);
    expect(jan.n).toBeLessThan(60);
    expect(jan.n).toBe(now.n + 2);
  });
  it('hands over at 8 AM like the on-call shift', () => {
    const c = cfg();
    expect(sprintAt(c, new Date(2026, 11, 14, 7)).to).toBe('2026-12-14');
    expect(sprintAt(c, new Date(2026, 11, 14, 9)).from).toBe('2026-12-15');
  });
  it('a built-in theme name unless the manager renamed it', () => {
    const c = cfg();
    const s = sprintAt(c, new Date(2026, 11, 10, 12));
    expect(s.name.length).toBeGreaterThan(2);
    c.sprints = { names: { [String(s.n)]: { name: 'Snowbound', theme: 'Winter' } } };
    expect(sprintByNumber(c, s.n)).toMatchObject({ name: 'Snowbound', theme: 'Winter' });
  });
  it('ten workdays: from the Monday handover to the next', () => {
    const c = cfg();
    const d = sprintDays(c, sprintAt(c, new Date(2026, 11, 10, 12)));
    expect(d).toHaveLength(10);
    expect(d[0]).toBe('2026-11-30');
    expect(d[9]).toBe('2026-12-11');
  });
});

describe('sprint burndown', () => {
  const c = cfg();
  const sp = sprintAt(c, new Date(2026, 11, 10, 12));
  const snap: TicketsSnapshot = {
    generatedAt: new Date(2026, 11, 10, 12).toISOString(), generatedBy: 't', mode: 'api',
    items: [
      { source: 'Wrike', source_id: '1', title: 'Firewall upgrade', source_status: 'Active', created: '2026-11-01T12:00:00Z' },
      { source: 'Wrike', source_id: '2', title: 'VPN vendor', source_status: 'Completed', created: '2026-11-01T12:00:00Z', closed: new Date(2026, 11, 2, 15).toISOString() },
      { source: 'Wrike', source_id: '3', title: 'Added later', source_status: 'Active', created: '2026-12-03T12:00:00Z' },
      { source: 'SD', source_id: '9', title: 'Printer', source_status: 'Open', created: new Date(2026, 11, 1, 10).toISOString() },
    ],
  } as TicketsSnapshot;
  let k = 0;
  const ev = (when: Date, type: string, item: string, data: Record<string, unknown>) => ({ file: 'nick', event: { id: `s${String(++k).padStart(3, '0')}`, ts: when.toISOString(), user: 'nick', type, item, data } as never });
  const before = new Date(2026, 10, 29, 12);
  const events = [
    ev(before, 'item.grade', 'Wrike:1', { bucket: 'Project', priority: 'P3', impact: 3, urgency: 3, effort: 4, owner: 'wes' }),
    ev(before, 'item.grade', 'Wrike:2', { bucket: 'Project', priority: 'P3', impact: 3, urgency: 3, effort: 3, owner: 'wes' }),
    ev(before, 'sprint.plan', 'Wrike:1', { n: sp.n }),
    ev(before, 'sprint.plan', 'Wrike:2', { n: sp.n }),
    ev(new Date(2026, 11, 3, 12), 'item.grade', 'Wrike:3', { bucket: 'Project', priority: 'P3', impact: 3, urgency: 3, effort: 3, owner: 'wes' }),
    ev(new Date(2026, 11, 3, 12), 'sprint.plan', 'Wrike:3', { n: sp.n }),
  ];
  const st = sprintStats(replay(c, snap, events), sp.n, new Date(2026, 11, 10, 12));
  it('committed at the start vs added after (scope creep)', () => {
    expect(st.committed.map((i) => i.source_id).sort()).toEqual(['1', '2']);
    expect(st.added.map((i) => i.source_id)).toEqual(['3']);
    expect(st.committedHours).toBe(26);
    expect(st.addedHours).toBe(6);
  });
  it('the line drops when work finishes and jumps when scope is added; future days are empty', () => {
    const b = st.burn;
    expect(b[0]).toMatchObject({ day: '2026-11-30', scope: 26, remaining: 26 });
    expect(b.find((p) => p.day === '2026-12-02')!.remaining).toBe(20);
    expect(b.find((p) => p.day === '2026-12-03')!.remaining).toBe(26);
    expect(b.find((p) => p.day === '2026-12-03')!.scope).toBe(32);
    expect(b.find((p) => p.day === '2026-12-11')!.remaining).toBeNull();
    expect(b[b.length - 1].ideal).toBe(0);
  });
  it('people: planned hours against their project hours; flow counts tickets in and closed', () => {
    const wes = st.people.find((p) => p.user === 'wes')!;
    expect(wes.planned).toBe(32);
    expect(wes.available).toBeGreaterThan(0);
    expect(st.flow.find((f) => f.day === '2026-12-01')!.inSupport).toBe(1);
  });
  it('only Nick plans sprints', () => {
    const s = replay(c, snap, [...events, { file: 'wes', event: { id: 'zz', ts: new Date(2026, 11, 4).toISOString(), user: 'wes', type: 'sprint.plan', item: 'Wrike:1', data: { n: null } } as never }]);
    expect(s.items.get('Wrike:1')!.sprint?.n).toBe(sp.n);
  });
});
