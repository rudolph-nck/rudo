// Allocation (who carries what in Service Desk and Wrike) and the Service Desk vs Wrike comparison.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { allocation, openWork, platOf } from '../src/model/allocation';
import { leadership, summaryText } from '../src/model/leadership';
import { sprintAt } from '../src/model/sprints';

const d = demoSeed();
const base = d.events.map((event) => ({ event, file: event.user }));
const s0 = replay(d.config, d.snapshot, base);
let k = 0;
const ev = (file: string, type: string, item: string | undefined, data: Record<string, unknown>): SourcedEvent => ({ file, event: { id: `a${++k}`, ts: new Date().toISOString(), user: file, type, ...(item ? { item } : {}), data } as never });

describe('allocation', () => {
  const A = allocation(s0);
  it('splits each person’s open work by platform and never double counts', () => {
    for (const p of A.people) {
      const owned = [...s0.items.values()].filter((i) => i.owner === p.user && openWork(i));
      expect(p.sd.count + p.wrike.count + p.hub.count).toBeLessThanOrEqual(owned.length);
      expect(p.items.filter((r) => r.plat === 'SD').length).toBe(p.sd.count);
      expect(p.items.filter((r) => r.plat === 'Wrike').length).toBe(p.wrike.count);
      for (const r of p.items) expect(r.plat).toBe(platOf(s0, r.item));
    }
    expect(A.totals.sd.count).toBe(A.people.reduce((t, p) => t + p.sd.count, 0));
  });
  it('flags a sprint over capacity and an unconfirmed plan, and clears it once confirmed', () => {
    const over = A.people.find((p) => p.flags.includes('over'));
    expect(over).toBeDefined();
    expect(over!.sprint.planned).toBeGreaterThan(over!.sprint.available);
    const p = A.people.find((x) => x.flags.includes('uncommitted'))!;
    expect(p).toBeDefined();
    const s = replay(d.config, d.snapshot, [...base, ev(p.user, 'sprint.commit', undefined, { n: sprintAt(s0.config).n })]);
    const after = allocation(s).people.find((x) => x.user === p.user)!;
    expect(after.sprint.committed).toBeTruthy();
    expect(after.flags).not.toContain('uncommitted');
  });
  it('treats split tasks of a Wrike item as Wrike work', () => {
    const w = [...s0.items.values()].find((i) => i.source === 'Wrike' && !i.parent_id && openWork(i) && !i.stale)!;
    const s = replay(d.config, d.snapshot, [...base, ev('nick', 'item.split', w.id, { tasks: [{ id: 'x1', title: 'First part', effort: 2, owner: 'michael' }] })]);
    expect(platOf(s, s.items.get('x1')!)).toBe('Wrike');
    expect(allocation(s).people.find((p) => p.user === 'michael')!.items.some((r) => r.item.id === 'x1' && r.plat === 'Wrike')).toBe(true);
  });
});

describe('Service Desk vs Wrike', () => {
  const L = leadership(s0);
  const { sd, wrike } = L.platforms;
  it('has twelve weeks a side and adds up to the whole', () => {
    expect(sd.weeks).toHaveLength(12);
    expect(wrike.weeks).toHaveLength(12);
    const both = sd.weeks.map((w, i) => w.arrived + wrike.weeks[i].arrived);
    L.flow.forEach((f, i) => expect(both[i]).toBeLessThanOrEqual(f.arrived));
    expect(sd.open + wrike.open + L.platforms.hubOnly.open).toBe(L.open.total);
    expect(sd.p90Age).toBeGreaterThanOrEqual(sd.medianAge);
  });
  it('is in the copied summary', () => {
    expect(summaryText(L)).toMatch(/Coming in .*Service Desk [\d.]+.*Wrike [\d.]+/);
  });
});
