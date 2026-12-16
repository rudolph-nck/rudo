// Catch-up sweep and routine coverage.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { routineCoverage, ROUTINE_STARTERS, sweepQueue, SWEEP_MIN_AGE } from '../src/model/sweep';

const d = demoSeed();
const base = d.events.map((event) => ({ event, file: event.user }));
const s0 = replay(d.config, d.snapshot, base);
let k = 0;
const ev = (file: string, type: string, item: string, data: Record<string, unknown>): SourcedEvent => ({ file, event: { id: `w${++k}`, ts: new Date().toISOString(), user: file, type, item, data } as never });

describe('catch-up sweep', () => {
  const q = sweepQueue(s0);
  it('lists open work over a month old, oldest first', () => {
    expect(q.length).toBeGreaterThan(0);
    for (const r of q) expect(r.age).toBeGreaterThanOrEqual(SWEEP_MIN_AGE);
    expect(q.map((r) => r.age)).toEqual([...q.map((r) => r.age)].sort((a, b) => b - a));
  });
  it('"still needed" hides it; "asked" keeps it and logs a follow-up; others can’t sweep owned work', () => {
    const r = q[0];
    const kept = replay(d.config, d.snapshot, [...base, ev('nick', 'item.sweep', r.item.id, { verdict: 'keep' })]);
    expect(sweepQueue(kept).some((x) => x.item.id === r.item.id)).toBe(false);
    const asked = replay(d.config, d.snapshot, [...base, ev('nick', 'item.sweep', r.item.id, { verdict: 'asked' })]);
    expect(sweepQueue(asked).find((x) => x.item.id === r.item.id)?.asked).toBeTruthy();
    expect(asked.items.get(r.item.id)!.commLog?.at(-1)?.kind).toBe('follow-up');
    const owned = q.find((x) => x.item.owner && x.item.owner !== 'michael');
    if (owned) expect(replay(d.config, d.snapshot, [...base, ev('michael', 'item.sweep', owned.item.id, { verdict: 'keep' })]).items.get(owned.item.id)!.swept).toBeUndefined();
  });
  it('knows which routine starters are covered', () => {
    const c = routineCoverage(s0);
    expect(c).toHaveLength(ROUTINE_STARTERS.length);
    const withRoutine = { ...s0, config: { ...s0.config, routines: [{ id: 'x', title: 'Experian SSL certificate', kind: 'expiry' as const, every: 'year' as const, first: '2027-01-01', leadDays: 30 }] } };
    expect(routineCoverage(withRoutine).find((x) => x.starter.key === 'certs')!.covered).toHaveLength(1);
  });
});
