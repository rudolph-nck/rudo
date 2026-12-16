// Capacity forecast and the "fit a project in" planner; routine owners (taking turns, on support) and the
// same-weekday-each-month repeat (Patch Tuesday).
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { capacityForecast, fitProject, systemPeople } from '../src/model/capacity';
import { everyLabel, occurrences, routineDescription, routineOwner, upcoming, type Routine } from '../src/model/routines';
import { sprintAt } from '../src/model/sprints';
import type { HubConfig, TicketsSnapshot } from '../src/model/types';

const now = new Date(2026, 11, 2, 12); // Wed, sprint from Nov 30 (Mon handover) to Dec 14
const cfg = (): HubConfig => {
  const c = defaultConfig();
  c.people = c.people.filter((p) => ['nick', 'wes', 'trey'].includes(p.username));
  c.rotation = { order: ['trey', 'wes'], shift: '2weeks', current: { analyst: 'trey', until: '2026-12-14' }, out: [] };
  c.dispatch = [];
  c.timeOff = [{ id: 'o', username: 'wes', from: '2026-12-21', to: '2026-12-24', kind: 'pto' }];
  return c;
};
const snap: TicketsSnapshot = {
  generatedAt: now.toISOString(), generatedBy: 't', mode: 'api',
  items: [
    { source: 'Wrike', source_id: '1', title: 'Firewall upgrade', source_status: 'Active', created: '2026-11-01T12:00:00Z' },
    { source: 'Wrike', source_id: '2', title: 'Storage refresh', source_status: 'Active', created: '2026-11-01T12:00:00Z' },
  ],
} as TicketsSnapshot;
let k = 0;
const ev = (type: string, item: string, data: Record<string, unknown>) => ({ file: 'nick', event: { id: `c${String(++k).padStart(3, '0')}`, ts: new Date(2026, 10, 25, 12).toISOString(), user: 'nick', type, item, data } as never });

describe('capacity forecast', () => {
  const c = cfg();
  const sp = sprintAt(c, now);
  const state = replay(c, snap, [
    ev('item.grade', 'Wrike:1', { bucket: 'Project', priority: 'P3', impact: 3, urgency: 3, effort: 5, owner: 'wes' }), // 40h, planned
    ev('sprint.plan', 'Wrike:1', { n: sp.n }),
    ev('item.grade', 'Wrike:2', { bucket: 'Project', priority: 'P3', impact: 3, urgency: 3, effort: 5, owner: 'wes' }), // 40h, no sprint
  ]);
  const f = capacityForecast(state, now, 4);
  const row = (u: string) => f.cells[f.users.indexOf(u)];
  it('support weeks and time off take project hours away', () => {
    // Trey is on support this sprint: 2h/week of projects; Wes is off 4 days in the next one.
    expect(row('trey')[0].supportDays).toBeGreaterThan(0);
    expect(row('trey')[0].available).toBeLessThan(row('trey')[1].available);
    expect(row('wes')[1].offDays).toBe(4);
    expect(row('wes')[1].supportDays).toBeGreaterThan(0); // Wes takes the next shift
  });
  it('planned work sits in its sprint; owned work with no sprint fills the earliest room; over-booking shows', () => {
    const w = row('wes');
    expect(w[0].planned).toBe(40);
    expect(w[0].over).toBeGreaterThan(0);
    expect(w[0].queued).toBe(0);
    const queued = w.reduce((t, x) => t + x.queued, 0) + (f.spill.wes ?? 0);
    expect(Math.round(queued)).toBe(40);
    expect(w[1].queued + (w[1].free === 0 ? 0 : 0)).toBeGreaterThan(0);
  });
  it('fits a new project into free time, earliest sprints first, and says when it is too big', () => {
    const p = fitProject(f, 30, f.sprints[0].n, ['trey', 'nick'], 1);
    expect(p.finish).toBeDefined();
    expect(p.take.reduce((t, x) => t + x.hours, 0)).toBeCloseTo(30, 0);
    expect(p.take.every((x) => x.user !== 'wes')).toBe(true);
    const big = fitProject(f, 5000, f.sprints[0].n, ['trey'], 0.5);
    expect(big.finish).toBeUndefined();
    expect(big.short).toBeGreaterThan(0);
    const later = fitProject(f, 10, f.sprints[2].n, ['trey'], 1);
    expect(later.take.every((x) => x.sprint >= f.sprints[2].n)).toBe(true);
  });
  it('routine hours past maintenance time come off project time', () => {
    const c2 = cfg();
    c2.routines = [{ id: 'big', title: 'Big weekly job', kind: 'task', every: 'week', first: '2026-12-03', leadDays: 2, owner: 'nick', hours: 12 }];
    const f2 = capacityForecast(replay(c2, snap, []), now, 2);
    const n = f2.cells[f2.users.indexOf('nick')][1];
    expect(n.routine).toBe(24);
    expect(n.routineOver).toBeGreaterThan(0);
    expect(n.free).toBeLessThan(f.cells[f.users.indexOf('nick')][1].free);
  });
  it('a system picks its owners', () => {
    const c3 = cfg();
    c3.systems = [{ id: 'fw', name: 'Firewall', primary: 'Wes', secondary: 'Trey' }];
    expect(systemPeople(replay(c3, snap, []), 'fw')).toEqual(['wes', 'trey']);
  });
});

describe('routine owners and repeats', () => {
  const base: Routine = { id: 'p', title: 'Patch Tuesday', kind: 'task', every: 'monthday', first: '2027-01-12', leadDays: 5 };
  it('same weekday each month: the 2nd Tuesday', () => {
    expect(occurrences(base, '2027-01-01', '2027-04-30')).toEqual(['2027-01-12', '2027-02-09', '2027-03-09', '2027-04-13']);
    expect(everyLabel(base)).toBe('2nd Tuesday of every month');
    const last = { ...base, first: '2027-01-29' }; // 5th Friday → the last Friday
    expect(occurrences(last, '2027-02-01', '2027-03-31')).toEqual(['2027-02-26', '2027-03-26']);
  });
  it('taking turns goes down the list; on support follows the rotation', () => {
    const c = cfg();
    const r: Routine = { ...base, ownerMode: 'rotate', rotate: ['wes', 'trey', 'nick'] };
    expect(['2027-01-12', '2027-02-09', '2027-03-09', '2027-04-13'].map((d) => routineOwner(c, r, d))).toEqual(['wes', 'trey', 'nick', 'wes']);
    const s: Routine = { ...base, ownerMode: 'support' };
    expect(routineOwner(c, s, '2026-12-03')).toBe('trey');
    expect(routineOwner(c, s, '2026-12-17')).toBe('wes');
    expect(routineOwner(c, s, '2027-03-03')).toMatch(/trey|wes/); // months out still resolves
  });
  it('the checklist goes on the ticket; a skipped one makes no ticket', () => {
    const r: Routine = { ...base, steps: '- Snapshot\n2. Approve\n\nReboot', notes: 'Window is 10 PM.' };
    expect(routineDescription(r)).toContain('Window is 10 PM.\n\nSteps:\n☐ Snapshot\n☐ Approve\n☐ Reboot');
    const c = cfg();
    c.routines = [{ ...base, first: '2026-12-08', every: 'week', skips: { '2026-12-08': { reason: 'Change freeze', by: 'nick', ts: '' } } }];
    const up = upcoming(replay(c, snap, []), new Date(2026, 11, 7, 12), 14);
    expect(up.find((o) => o.due === '2026-12-08')?.skipped?.reason).toBe('Change freeze');
  });
  it('a hub ticket linked to a Service Desk ticket hands over once that ticket syncs in', () => {
    const c = cfg();
    const e = (id: string, type: string, item: string, data: Record<string, unknown>) => ({ file: 'nick', event: { id, ts: new Date(2026, 11, 1).toISOString(), user: 'nick', type, item, data } as never });
    const events = [e('a1', 'item.create', 'rt-p-2026-12-08', { source: 'Hub', title: 'Routine: Patch', bucket: 'Maintenance' }), e('a2', 'item.sdlink', 'rt-p-2026-12-08', { rid: '160433000056599001', id: '49001' })];
    const before = replay(c, snap, events);
    expect(before.items.get('rt-p-2026-12-08')!.stale).toBeFalsy();
    const synced = replay(c, { ...snap, items: [...snap.items, { source: 'SD', source_id: '49001', title: 'Routine: Patch', source_status: 'Open', created: '2026-12-01T12:00:00Z' }] } as TicketsSnapshot, events);
    expect(synced.items.get('rt-p-2026-12-08')!.stale).toBe(true);
    expect(synced.items.get('rt-p-2026-12-08')!.duplicateOf).toBe('SD:49001');
  });
});

describe('credible capacity', () => {
  const c = cfg();
  const sp = sprintAt(c, now);
  const base = [
    ev('item.grade', 'Wrike:1', { bucket: 'Project', priority: 'P3', impact: 3, urgency: 3, effort: 5, owner: 'wes' }),
    ev('sprint.plan', 'Wrike:1', { n: sp.n }),
  ];
  // Wes logged 10 workdays in the 6 weeks before his support-free days: 1h of projects a day.
  const logs = Array.from({ length: 14 }, (_, d) => new Date(2026, 10, 2 + d, 12)).filter((d) => d.getDay() > 0 && d.getDay() < 6).map((d) => ({
    file: 'wes', event: { id: `t${d.getDate()}`, ts: d.toISOString(), user: 'wes', type: 'time.log', item: 'Wrike:1', data: { bucket: 'projects', hours: 1, date: d.toISOString().slice(0, 10) } } as never,
  }));
  it('holds back the project time someone really doesn’t get, from what they logged', () => {
    const f = capacityForecast(replay(c, snap, [...base, ...logs]), now, 4);
    const r = f.reserve.wes;
    expect(r.days).toBeGreaterThanOrEqual(8);
    expect(r.actual).toBe(1);
    expect(r.perDay).toBeCloseTo(r.planned - 1, 1);
    expect(f.cells[f.users.indexOf('wes')].some((x) => x.reserve > 0)).toBe(true);
  });
  it('holds nothing back without enough history', () => {
    const f = capacityForecast(replay(c, snap, base), now, 4);
    expect(f.reserve.wes.perDay).toBe(0);
  });
  it('a saved commitment books its hours and reports progress', async () => {
    const { commitmentProgress } = await import('../src/model/capacity');
    const f0 = capacityForecast(replay(c, snap, base), now, 4);
    const plan = fitProject(f0, 10, f0.sprints[1].n, ['trey']);
    const save = { file: 'nick', event: { id: 'z1', ts: new Date(2026, 11, 1, 12).toISOString(), user: 'nick', type: 'config.commitment', data: { id: 'k1', title: 'Storage', hours: 10, owners: ['trey', 'wes', 'nick'], startN: plan.start.n, finishN: plan.finish?.n, take: plan.take } } as never };
    const s = replay(c, snap, [...base, save]);
    const k1 = s.config.commitments![0];
    expect(k1.owners).toEqual(['trey', 'wes']); // two owners at most
    const f = capacityForecast(s, now, 4);
    const tr = f.cells[f.users.indexOf('trey')];
    expect(tr[1].committed).toBeCloseTo(plan.take.filter((t) => t.sprint === f.sprints[1].n).reduce((a, t) => a + t.hours, 0), 1);
    expect(tr[1].free).toBeCloseTo(f0.cells[f0.users.indexOf('trey')][1].free - tr[1].committed, 1);
    expect(commitmentProgress(s, f, k1, now).status).toBe('not-started');
    // Promised by a sprint that has ended → slipping.
    const late = { ...k1, finishN: f.sprints[0].n - 1, take: [{ sprint: f.sprints[0].n - 1, user: 'trey', hours: 10 }] };
    expect(commitmentProgress(s, f, late, now).status).toBe('slipping');
  });
  it('the sprint burns down by hours logged, before items finish', async () => {
    const { sprintStats } = await import('../src/model/sprints');
    const inSprint = Array.from({ length: 3 }, (_, d) => new Date(2026, 11, 1 + d, 12)).map((d, n) => ({
      file: 'wes', event: { id: `s${n}`, ts: d.toISOString(), user: 'wes', type: 'time.log', item: 'Wrike:1', data: { bucket: 'projects', hours: 4, date: d.toISOString().slice(0, 10) } } as never,
    }));
    const st = sprintStats(replay(c, snap, [...base, ...inSprint]), sp.n, now);
    expect(st.loggedHours).toBe(8); // Dec 1 and 2 count by today (Dec 2); Dec 3 is tomorrow
    expect(st.doneHours).toBe(8);
    expect(st.remainingHours).toBe(32);
  });
});
