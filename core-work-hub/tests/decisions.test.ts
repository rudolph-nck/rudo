// "Needs you" inbox and the one set of promise numbers.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay } from '../src/model/replay';
import { decisionsFor, decisionTotal, intakeItems, unowned } from '../src/model/decisions';
import { promises } from '../src/model/promises';
import { noOwner } from '../src/model/logic';
import { pastBy } from '../src/model/priority';

const d = demoSeed();
const s = replay(d.config, d.snapshot, d.events.map((event) => ({ event, file: event.user })));
const now = new Date();

describe('needs you', () => {
  const ds = decisionsFor(s, 'nick', 'manager', now);
  it('lists only rows with something in them; the total leaves out the stand-up agenda and counts a ticket once', () => {
    expect(ds.length).toBeGreaterThan(0);
    expect(ds.every((x) => x.count > 0)).toBe(true);
    const rows = ds.filter((x) => !x.agenda);
    const sum = rows.reduce((n, x) => n + x.count, 0);
    const tickets = new Set(rows.flatMap((x) => x.ids ?? []));
    const uncounted = rows.filter((x) => !x.ids).reduce((n, x) => n + x.count, 0);
    expect(decisionTotal(ds)).toBe(tickets.size + uncounted);
    expect(decisionTotal(ds)).toBeLessThanOrEqual(sum);
    expect(rows.every((x) => !x.ids || x.ids.length === x.count)).toBe(true);
    const su = ds.find((x) => x.key === 'standup');
    if (su) expect(decisionTotal([su])).toBe(0);
    expect(decisionTotal([{ key: 'a', label: '', hint: '', count: 2, view: 'board', ids: ['1', '2'] }, { key: 'b', label: '', hint: '', count: 2, view: 'board', ids: ['2', '3'] }])).toBe(3);
    expect(new Set(ds.map((x) => x.key)).size).toBe(ds.length);
  });
  it('Intake and "no owner" use the same counts as their pages', () => {
    const intake = ds.find((x) => x.key === 'intake');
    expect(intake?.count ?? 0).toBe(intakeItems(s).length);
    expect(intakeItems(s).every((i) => !i.stale && i.column === 'Intake')).toBe(true);
    const un = ds.find((x) => x.key === 'unowned');
    expect(un?.count ?? 0).toBe(noOwner(s).length);
    expect(unowned(s)).toEqual(noOwner(s));
  });
  it('urgent rows come first', () => {
    const firstCalm = ds.findIndex((x) => !x.urgent);
    if (firstCalm >= 0) expect(ds.slice(firstCalm).some((x) => x.urgent)).toBe(false);
  });
  it('hidden (stale) items never count', () => {
    const hidden = [...s.items.values()].filter((i) => i.stale);
    expect(hidden.length).toBeGreaterThan(0); // the demo has outside-team Wrike rows
    expect(intakeItems(s).some((i) => i.stale)).toBe(false);
  });
});

describe('promises', () => {
  const p = promises(s, now);
  it('gives percentages in range and counts that are whole numbers', () => {
    expect(p.closedWithin.pct).toBeGreaterThanOrEqual(0);
    expect(p.closedWithin.pct).toBeLessThanOrEqual(100);
    expect(p.updates.pct).toBeGreaterThanOrEqual(0);
    expect(p.updates.pct).toBeLessThanOrEqual(100);
    for (const n of [p.pastTarget, p.p1Open, p.firstLate, p.updates.late]) expect(Number.isInteger(n) && n >= 0).toBe(true);
    expect(p.firstLate).toBeLessThanOrEqual(p.updates.tracked);
  });
  it('nothing closed yet reads 100%, not NaN', () => {
    const empty = replay(d.config, { ...d.snapshot, items: [] }, []);
    expect(promises(empty, now).closedWithin).toEqual({ pct: 100, of: 0 });
  });
});

describe('wording', () => {
  it('says how far past target, not "day 22 of 3"', () => {
    expect(pastBy({ dayOf: 22, target: 3 })).toMatch(/19 days past target/);
    expect(pastBy({ dayOf: 4, target: 3 })).toMatch(/1 day past target/);
  });
});

describe('one meaning of "no owner"', () => {
  it('the Assign page’s graded rows are exactly the No owner tile', async () => {
    const { unassignedQueue } = await import('../src/model/assign');
    const graded = unassignedQueue(s).filter((i) => i.column !== 'Intake').map((i) => i.id).sort();
    expect(graded).toEqual(noOwner(s).map((i) => i.id).sort());
  });
});
