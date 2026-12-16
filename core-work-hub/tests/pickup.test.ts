// Pick-up bin and Service Desk → Wrike links.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { binItems, myBin, myRoom, PICK_WINDOW } from '../src/model/pickup';
import { sprintAt, sprintStats } from '../src/model/sprints';

const d = demoSeed();
const base = d.events.map((event) => ({ event, file: event.user }));
const s0 = replay(d.config, d.snapshot, base);
const cur = sprintAt(s0.config).n;
let k = 0;
const ev = (file: string, type: string, item: string, data: Record<string, unknown>, ts = new Date().toISOString()): SourcedEvent => ({ file, event: { id: `u${++k}`, ts, user: file, type, item, data } as never });

describe('pick-up bin', () => {
  const bin = binItems(s0, cur);
  const first = bin.find((i) => !i.owner)!;
  it('orders by priority and lets an analyst take one of the first five, sizing it if needed', () => {
    const pri = bin.map((i) => i.priority ?? 'P9');
    expect(pri.filter((p) => p !== 'P9')).toEqual([...pri.filter((p) => p !== 'P9')].sort());
    const rows = myBin(s0, 'michael', cur).rows;
    expect(rows.filter((r) => r.status === 'pick').length).toBeLessThanOrEqual(PICK_WINDOW);
    const s = replay(d.config, d.snapshot, [...base, ev('michael', 'sprint.pick', first.id, { n: cur, ...(first.effort ? {} : { effort: 2 }) })]);
    const it = s.items.get(first.id)!;
    expect(it.owner).toBe('michael');
    expect(it.sprint?.n).toBe(cur);
    expect(it.effort).toBeTruthy();
    expect(sprintStats(s, cur).picked.map((i) => i.id)).toContain(first.id);
    expect(myRoom(s, 'michael', cur).planned).toBeGreaterThan(0);
  });
  it('refuses unsized picks without a size, other people’s work, far-off sprints, and skips without a reason', () => {
    const unsized = bin.find((i) => !i.effort && !i.owner);
    if (unsized) expect(replay(d.config, d.snapshot, [...base, ev('michael', 'sprint.pick', unsized.id, { n: cur })]).items.get(unsized.id)!.sprint).toBeUndefined();
    const owned = [...s0.items.values()].find((i) => i.owner === 'trey' && i.bucket === 'Project' && i.column !== 'Done');
    if (owned) expect(replay(d.config, d.snapshot, [...base, ev('michael', 'sprint.pick', owned.id, { n: cur, effort: 2 })]).items.get(owned.id)!.owner).toBe('trey');
    expect(replay(d.config, d.snapshot, [...base, ev('michael', 'sprint.pick', first.id, { n: cur + 5, effort: 2 })]).items.get(first.id)!.sprint).toBeUndefined();
    const other = bin.find((i) => !i.owner && i.id !== first.id)!;
    const noWhy = replay(d.config, d.snapshot, [...base, ev('michael', 'sprint.pick', other.id, { n: cur, effort: 2, skipped: [first.id] })]);
    expect(noWhy.items.get(other.id)!.sprint).toBeUndefined();
    const why = replay(d.config, d.snapshot, [...base, ev('michael', 'sprint.pick', other.id, { n: cur, effort: 2, skipped: [first.id], reason: 'Not my system' })]);
    expect(why.items.get(first.id)!.skips?.[0]).toMatchObject({ user: 'michael', reason: 'Not my system' });
  });
  it('moving unfinished work to the next sprint keeps it in the old sprint as carried over', () => {
    const it = bin.find((i) => !i.owner)!;
    const t0 = new Date(sprintStats(s0, cur - 1).sprint.start.getTime() - 864e5).toISOString();
    const t1 = new Date(sprintStats(s0, cur).sprint.start.getTime() + 3600e3).toISOString();
    const s = replay(d.config, d.snapshot, [...base, ev('nick', 'sprint.plan', it.id, { n: cur - 1 }, t0), ev('nick', 'sprint.plan', it.id, { n: cur }, t1)]);
    const prev = sprintStats(s, cur - 1);
    expect(prev.items.map((i) => i.id)).toContain(it.id);
    expect(prev.carried.map((i) => i.id)).toContain(it.id);
    expect(sprintStats(s, cur).items.map((i) => i.id)).toContain(it.id);
  });
});

describe('Service Desk → Wrike link', () => {
  it('links an SD ticket to a Wrike item both ways; only graders can', () => {
    const sd = [...s0.items.values()].find((i) => i.source === 'SD' && !i.sourceClosed && !i.movedTo)!;
    const wr = [...s0.items.values()].find((i) => i.source === 'Wrike' && !i.movedFrom && !i.parent_id)!;
    const s = replay(d.config, d.snapshot, [...base, ev('nick', 'item.link', sd.id, { to: wr.id })]);
    expect(s.items.get(sd.id)!.movedTo).toBe(wr.id);
    expect(s.items.get(wr.id)!.movedFrom).toBe(sd.id);
    const no = replay(d.config, d.snapshot, [...base, ev('michael', 'item.link', sd.id, { to: wr.id })]);
    expect(no.items.get(sd.id)!.movedTo).toBeUndefined();
  });
});
