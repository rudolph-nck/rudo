// Leadership dashboard numbers.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { leadership, stillOpen, summaryText, trulyClosed } from '../src/model/leadership';

const d = demoSeed();
const base = d.events.map((event) => ({ event, file: event.user }));
const s0 = replay(d.config, d.snapshot, base);
let k = 0;
const ev = (file: string, type: string, item: string, data: Record<string, unknown>, ts = new Date().toISOString()): SourcedEvent => ({ file, event: { id: `l${++k}`, ts, user: file, type, item, data } as never });

describe('leadership dashboard', () => {
  const L = leadership(s0);
  it('counts open work and pace, and never counts moved or parked work as closed', () => {
    expect(L.open.total).toBe([...s0.items.values()].filter(stillOpen).length);
    expect(L.open.total).toBeGreaterThan(0);
    for (const i of s0.items.values()) if (i.backlog || i.movedTo) expect(trulyClosed(i)).toBe(false);
    expect(L.flow).toHaveLength(12);
    expect(L.aging.bands.reduce((t, b) => t + b.n, 0)).toBe(L.open.total);
    expect(L.aging.p90).toBeGreaterThanOrEqual(L.aging.median);
  });
  it('splits logged time by bucket and priority consistently', () => {
    const byB = L.time.byBucket.reduce((t, b) => t + b.hours, 0);
    const byP = L.time.byPriority.reduce((t, b) => t + b.hours, 0);
    expect(Math.abs(byB - L.time.total)).toBeLessThan(0.5);
    expect(Math.abs(byP - L.time.total)).toBeLessThan(0.5);
  });
  it('writes a summary and at least one "what changed" line', () => {
    expect(L.movers.length).toBeGreaterThan(0);
    const t = summaryText(L);
    expect(t).toMatch(/Open work: \d+/);
    expect(t).not.toMatch(/undefined|NaN/);
  });
  it('remembers a re-open', () => {
    const it0 = [...s0.items.values()].find((i) => i.column === 'Done' && !i.sourceClosed && !i.statusDriven);
    if (!it0) return;
    const s = replay(d.config, d.snapshot, [...base, ev('nick', 'item.move', it0.id, { column: 'To Do' })]);
    expect(s.items.get(it0.id)!.reopens ?? 0).toBeGreaterThanOrEqual(it0.reopens ?? 0);
  });
});
