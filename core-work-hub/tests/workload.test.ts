// Owner suggestions that respect time off, support weeks and the work already on someone's plate.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { fitFor, outSoon, suggestOwner } from '../src/model/logic';
import { planAssignments } from '../src/model/assign';
import type { HubConfig, HubEvent, TicketsSnapshot } from '../src/model/types';

const TODAY = '2026-12-15'; // a Tuesday
let n = 0;
const ev = (file: string, e: object): SourcedEvent => ({ file, event: { id: `w${++n}`, ts: `2026-12-14T15:${String(n % 60).padStart(2, '0')}:00.000Z`, user: file, ...e } as HubEvent });
const snap = (ids: string[]): TicketsSnapshot => ({
  generatedAt: '2026-12-14T15:00:00.000Z', generatedBy: 't', mode: 'csv',
  items: ids.map((id) => ({ source: 'SD', source_id: id, title: `T${id}`, source_status: 'Open', created: '2026-12-10T15:00:00.000Z' })),
} as TicketsSnapshot);

/** Symitar: Cathy primary, Noelle secondary, Trey third. Nobody on support unless a test says so. */
const config = (): HubConfig => {
  const c = defaultConfig();
  c.systems = [{ id: 'sym', name: 'Symitar', primary: 'cathy', secondary: 'noelle', third: 'trey', criticality: 'High' }];
  c.rotation = undefined;
  c.dispatch = [{ analyst: 'tabitha', from: '2026-11-01', to: '2027-02-01' }];
  c.timeOff = [];
  return c;
};
/** Give someone open tickets on their list: [id, priority, effort]. */
const work = (owner: string, items: [string, string, number][]) => items.flatMap(([id, priority, effort]) => [
  ev('nick', { type: 'item.grade', item: `SD:${id}`, data: { bucket: 'Support', priority, impact: 3, urgency: 3, effort, system: 'sym', owner } }),
  ev('nick', { type: 'item.move', item: `SD:${id}`, data: { column: 'To Do' } }),
]);

describe('time off', () => {
  it('Cathy has the fewest tickets but is out from tomorrow for 3 weeks: she is not recommended', () => {
    const c = config();
    c.timeOff = [{ id: 'x', username: 'cathy', from: '2026-12-16', to: '2027-01-05', kind: 'pto' }];
    const s = replay(c, snap(['1', '2']), work('noelle', [['1', 'P3', 2], ['2', 'P3', 2]]));
    expect(outSoon(c, 'cathy', TODAY)?.to).toBe('2027-01-05');
    const sug = suggestOwner(s, 'sym', undefined, { priority: 'P3', effort: 2, today: TODAY })!;
    expect(sug.username).toBe('noelle');
    expect(sug.reason).toMatch(/Cathy is out Dec 16 – Jan 5/);
  });
  it('time off that starts after the work is done does not matter', () => {
    const c = config();
    c.timeOff = [{ id: 'x', username: 'cathy', from: '2026-12-28', to: '2027-01-02', kind: 'pto' }];
    const s = replay(c, snap([]), []);
    expect(suggestOwner(s, 'sym', undefined, { priority: 'P3', effort: 1, today: TODAY })!.username).toBe('cathy');
  });
  it('the Assign rotation skips someone out from tomorrow too', () => {
    const c = config();
    c.systems = [];
    c.timeOff = [{ id: 'x', username: 'cathy', from: '2026-12-16', to: '2027-01-05', kind: 'pto' }];
    const s = replay(c, snap(['9']), []);
    const plan = planAssignments(s, [s.items.get('SD:9')!], TODAY);
    expect(plan.get('SD:9')!.username).not.toBe('cathy');
  });
});

describe('workload in hours', () => {
  it('a P3 goes to whoever can get to it first, counting the hours already ahead of it', () => {
    // Cathy: two "about a day" P3s ahead (12 h). Noelle: one "<1 hr" P3.
    const s = replay(config(), snap(['1', '2', '3']), [...work('cathy', [['1', 'P3', 3], ['2', 'P3', 3]]), ...work('noelle', [['3', 'P3', 1]])]);
    const sug = suggestOwner(s, 'sym', undefined, { priority: 'P3', effort: 2, today: TODAY })!;
    expect(sug.username).toBe('noelle');
    expect(fitFor(s, 'cathy', { priority: 'P3', effort: 2 }, TODAY).ahead).toBe(12);
  });
  it('a P1 jumps her P3s, so she can take it right away; a P1 already on Noelle\'s list counts against her', () => {
    const s = replay(config(), snap(['1', '2', '3']), [...work('cathy', [['1', 'P3', 3], ['2', 'P3', 3]]), ...work('noelle', [['3', 'P1', 4]])]);
    const sug = suggestOwner(s, 'sym', undefined, { priority: 'P1', effort: 1, today: TODAY })!;
    expect(sug.username).toBe('cathy');
    expect(sug.reason).toMatch(/could finish it today \(nothing ahead of it\)/);
  });
  it('someone on their support week has fewer ticket hours a day', () => {
    const c = config();
    c.dispatch = [{ analyst: 'cathy', from: '2026-12-14', to: '2026-12-25' }];
    const s = replay(c, snap([]), []);
    const busy = fitFor(s, 'cathy', { priority: 'P3', effort: 3 }, TODAY);
    const free = fitFor(s, 'noelle', { priority: 'P3', effort: 3 }, TODAY);
    expect(busy.supportWeek).toBe(true);
    expect(busy.perDay).toBeLessThan(free.perDay);
    expect(suggestOwner(s, 'sym', undefined, { priority: 'P3', effort: 3, today: TODAY })!.username).toBe('noelle');
  });
});

import { myDirectives, reviewRows, reviewSummary } from '../src/model/review';

describe('ticket review decisions', () => {
  const base = () => work('cathy', [['1', 'P3', 2], ['2', 'P2', 3]]);
  it('only the manager records decisions; the owner (or manager) marks them done', () => {
    const s = replay(config(), snap(['1', '2']), [
      ...base(),
      ev('wes', { type: 'item.direct', item: 'SD:1', data: { action: 'close' } }),
      ev('nick', { type: 'item.direct', item: 'SD:2', data: { action: 'other-team', team: 'Dev team', note: 'They own the API' } }),
    ]);
    expect(s.items.get('SD:1')!.directive).toBeUndefined();
    expect(s.items.get('SD:2')!.directive).toMatchObject({ action: 'other-team', team: 'Dev team', by: 'nick', reviewOf: 'cathy' });
    expect(myDirectives(s, 'cathy').map((i) => i.id)).toEqual(['SD:2']);
    expect(reviewSummary(s, 'cathy')).toMatch(/Send to Dev team in Service Desk \(They own the API\)/);
    const t = replay(config(), snap(['1', '2']), [
      ...base(),
      ev('nick', { type: 'item.direct', item: 'SD:2', data: { action: 'close' } }),
      ev('wes', { type: 'item.direct.done', item: 'SD:2', data: {} }),
    ]);
    expect(t.items.get('SD:2')!.directive!.done).toBeUndefined();
    const u = replay(config(), snap(['1', '2']), [
      ...base(),
      ev('nick', { type: 'item.direct', item: 'SD:2', data: { action: 'close' } }),
      ev('cathy', { type: 'item.direct.done', item: 'SD:2', data: {} }),
    ]);
    expect(u.items.get('SD:2')!.directive!.done?.by).toBe('cathy');
    expect(myDirectives(u, 'cathy')).toHaveLength(0);
  });
  it('a reassign decision travels with the ticket: the new owner sees it, the review still lists it as moved', () => {
    const s = replay(config(), snap(['1', '2']), [
      ...base(),
      ev('nick', { type: 'item.direct', item: 'SD:1', data: { action: 'reassign', to: 'noelle', note: 'Half done' } }),
      ev('nick', { type: 'item.update', item: 'SD:1', data: { owner: 'noelle' } }),
    ]);
    expect(myDirectives(s, 'noelle').map((i) => i.id)).toEqual(['SD:1']);
    expect(reviewRows(s, 'cathy').map((r) => [r.item.id, r.moved])).toEqual([['SD:2', false], ['SD:1', true]]);
  });
  it('a decision on a ticket that has since closed is no longer a to-do', () => {
    const closed = snap(['1', '2']);
    closed.items[0].source_status = 'Closed';
    closed.items[0].closed = '2026-12-15T15:00:00.000Z';
    const s = replay(config(), closed, [...base(), ev('nick', { type: 'item.direct', item: 'SD:1', data: { action: 'close' } })]);
    expect(myDirectives(s, 'cathy')).toHaveLength(0);
  });
});
