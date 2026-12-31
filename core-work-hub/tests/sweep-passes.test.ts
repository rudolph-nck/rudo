// Catch-up passes: each pass's filter, with boundary days, and the "pile then and now" numbers.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay } from '../src/model/replay';
import { askedQueue, ASKED_WAIT_DAYS, deadQueue, DEAD_AGE_DAYS, DEAD_IDLE_DAYS, dupQueue, pileTrend, PILE_LOOKBACK_DAYS, projectQueue, quickQueue, sizedHours, SWEEP_HOLD_DAYS, SWEEP_PASSES, sweepPasses } from '../src/model/sweep';
import type { HubState, WorkItem } from '../src/model/types';

const d = demoSeed();
const s0 = replay(d.config, d.snapshot, d.events.map((event) => ({ event, file: event.user })));
const NOW = new Date('2026-06-15T12:00:00Z');
const ago = (days: number, extraMs = 0) => new Date(NOW.getTime() - days * 86400e3 - extraMs).toISOString();
const mk = (id: string, over: Partial<WorkItem> = {}): WorkItem => ({ id, source: 'SD', source_id: id, title: `Item ${id} zebra${id}`, source_status: 'Open', column: 'To Do', acked: false, created: ago(10), touched: ago(1), comments: [], ...over });
const st = (...items: WorkItem[]): HubState => ({ ...s0, items: new Map(items.map((i) => [i.id, i])) });
const ids = (rows: { item: WorkItem }[]) => rows.map((r) => r.item.id);

describe('probably dead', () => {
  it('needs 90 days open and 90 days quiet, to the day', () => {
    const s = st(
      mk('both', { created: ago(DEAD_AGE_DAYS), touched: ago(DEAD_IDLE_DAYS) }),
      mk('young', { created: ago(DEAD_AGE_DAYS, -60_000), touched: ago(DEAD_AGE_DAYS, -60_000) }),
      mk('busy', { created: ago(400), touched: ago(DEAD_IDLE_DAYS, -60_000) }),
      mk('older', { created: ago(400), touched: ago(200) }),
    );
    expect(ids(deadQueue(s, undefined, NOW))).toEqual(['older', 'both']);
  });
  it('leaves out closed work, work kept lately, work already asked about, and drop-everything work', () => {
    const old = { created: ago(300), touched: ago(300) };
    const s = st(
      mk('done', { ...old, column: 'Done', done: ago(5) }),
      mk('srcClosed', { ...old, sourceClosed: true }),
      mk('kept', { ...old, swept: { verdict: 'keep', by: 'nick', ts: ago(SWEEP_HOLD_DAYS - 1) } }),
      mk('keptLongAgo', { ...old, swept: { verdict: 'keep', by: 'nick', ts: ago(SWEEP_HOLD_DAYS) } }),
      mk('asked', { ...old, swept: { verdict: 'asked', by: 'nick', ts: ago(120) } }),
      mk('exp', { ...old, expedite: { ts: ago(1), by: 'nick' } as never }),
      mk('task', { ...old, parent_id: 'x' }),
    );
    expect(ids(deadQueue(s, undefined, NOW))).toEqual(['keptLongAgo']);
  });
  it('filters by owner ("" = nobody)', () => {
    const old = { created: ago(300), touched: ago(300) };
    const s = st(mk('w', { ...old, owner: 'wes' }), mk('n', old), mk('t', { ...old, owner: 'trey' }));
    expect(ids(deadQueue(s, 'wes', NOW))).toEqual(['w']);
    expect(ids(deadQueue(s, '', NOW))).toEqual(['n']);
    expect(deadQueue(s, undefined, NOW)).toHaveLength(3);
  });
});

describe('asked, no answer', () => {
  it('lists open work asked about 7 or more days ago, longest wait first', () => {
    const asked = (days: number, extraMs = 0) => ({ swept: { verdict: 'asked' as const, by: 'nick', ts: ago(days, extraMs) } });
    const s = st(
      mk('exact', asked(ASKED_WAIT_DAYS)),
      mk('justUnder', asked(ASKED_WAIT_DAYS, -60_000)),
      mk('long', asked(30)),
      mk('closedSince', { ...asked(30), column: 'Done', done: ago(2) }),
      mk('kept', { swept: { verdict: 'keep', by: 'nick', ts: ago(30) } }),
      mk('never'),
    );
    expect(ids(askedQueue(s, undefined, NOW))).toEqual(['long', 'exact']);
  });
});

describe('really a project', () => {
  it('uses the size on the item: over 8 hours (effort 4 or 5), or a Service Desk ticket graded Project', () => {
    expect([1, 2, 3, 4, 5].map((effort) => sizedHours(mk('x', { effort })))).toEqual([0.5, 2.5, 6, 20, 40]);
    expect(sizedHours(mk('x'))).toBeUndefined();
    const s = st(
      mk('day', { effort: 3, bucket: 'Support' }),
      mk('big', { effort: 4, bucket: 'Support' }),
      mk('huge', { effort: 5, source: 'Hub', bucket: 'Maintenance' }),
      mk('unsized'),
      mk('sdProject', { bucket: 'Project' }),
      mk('hubProject', { bucket: 'Project', source: 'Hub', effort: 5 }),
      mk('wrike', { source: 'Wrike', effort: 5 }),
      mk('backlog', { effort: 5, backlog: true, sourceClosed: true }),
      mk('moved', { effort: 5, movedTo: 'Wrike:1' }),
      mk('closed', { effort: 5, column: 'Done' }),
    );
    expect(ids(projectQueue(s, undefined, NOW)).sort()).toEqual(['big', 'huge', 'sdProject']);
  });
});

describe('quick wins', () => {
  it('lists only work sized at an hour or less; unsized work is never guessed', () => {
    const s = st(
      mk('half', { effort: 1, bucket: 'Support', created: ago(3) }),
      mk('halfOld', { effort: 1, source: 'Wrike', created: ago(50) }),
      mk('two', { effort: 2 }),
      mk('unsizedP4', { priority: 'P4', title: 'Short' }),
      mk('proj', { effort: 1, bucket: 'Project' }),
      mk('backlog', { effort: 1, backlog: true, sourceClosed: true }),
      mk('closed', { effort: 1, sourceClosed: true }),
    );
    expect(ids(quickQueue(s, undefined, NOW))).toEqual(['halfOld', 'half']);
  });
});

describe('duplicates', () => {
  it('reuses the duplicate finder on open work, and the owner filter matches either side', () => {
    const s = st(
      mk('a', { title: 'Reset the Symitar print queue', owner: 'wes' }),
      mk('b', { title: 'Reset the Symitar print queue', source: 'Wrike' }),
      mk('c', { title: 'Reset the Symitar print queue', column: 'Done', sourceClosed: true }),
      mk('e', { title: 'Order new badge reader hardware' }),
    );
    expect(dupQueue(s).map((p) => [p.a.id, p.b.id])).toEqual([['a', 'b']]);
    expect(dupQueue(s, 'wes')).toHaveLength(1);
    expect(dupQueue(s, '')).toHaveLength(1);
    expect(dupQueue(s, 'trey')).toHaveLength(0);
  });
});

describe('all passes together', () => {
  it('has a count for every tab, in the agreed order', () => {
    expect(SWEEP_PASSES.map((p) => p.key)).toEqual(['all', 'dupes', 'dead', 'asked', 'project', 'quick']);
    const p = sweepPasses(s0);
    for (const k of SWEEP_PASSES) expect(Array.isArray(p[k.key])).toBe(true);
    for (const k of SWEEP_PASSES) expect(k.hint.split('. ').length).toBeLessThanOrEqual(3);
  });
});

describe('pile then and now', () => {
  it('counts what was open four weeks ago from created and closed dates', () => {
    const L = PILE_LOOKBACK_DAYS;
    const s = st(
      mk('openOld', { created: ago(100) }),
      mk('openNew', { created: ago(3) }),
      mk('openedOnTheDay', { created: ago(L) }),
      mk('closedSince', { created: ago(100), column: 'Done', done: ago(5) }),
      mk('closedBefore', { created: ago(100), column: 'Done', done: ago(L + 1) }),
      mk('closedOnTheDay', { created: ago(100), column: 'Done', done: ago(L) }),
      mk('bornAndClosedSince', { created: ago(10), column: 'Done', done: ago(2) }),
      mk('closedNoDate', { created: ago(100), sourceClosed: true }),
      mk('dup', { created: ago(100), duplicateOf: 'openOld' }),
      mk('task', { created: ago(100), parent_id: 'openOld' }),
      mk('backlog', { created: ago(100), backlog: true, sourceClosed: true, done: ago(60) }),
      mk('dropped', { created: ago(100), backlog: true, sourceClosed: true, done: ago(60), backlogDropped: { by: 'nick', ts: ago(4) } }),
      mk('movedSince', { created: ago(100), sourceClosed: true, done: ago(6), movedTo: 'Wrike:9' }),
    );
    // now: openOld, openNew, openedOnTheDay, backlog
    // then: openOld, openedOnTheDay, closedSince, backlog, dropped, movedSince
    expect(pileTrend(s, NOW)).toEqual({ open: 4, before: 6 });
  });
  it('never reports anything but whole numbers', () => {
    const p = pileTrend(s0);
    expect(Number.isInteger(p.open) && Number.isInteger(p.before)).toBe(true);
    expect(pileTrend(st(), NOW)).toEqual({ open: 0, before: 0 });
  });
});
