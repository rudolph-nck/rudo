// Hand off: where it stands + next step, owner changes, only the owner (or a grader) can do it.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { myWork } from '../src/model/mywork';

const d = demoSeed();
const base = d.events.map((event) => ({ event, file: event.user }));
const s0 = replay(d.config, d.snapshot, base);
const mine = [...s0.items.values()].find((i) => i.owner === 'trey' && !i.ownerFromSource && i.column !== 'Done' && !i.stale)!;
let k = 0;
const ev = (file: string, data: Record<string, unknown>): SourcedEvent => ({ file, event: { id: `h${++k}`, ts: new Date().toISOString(), user: file, type: 'item.handoff', item: mine.id, data } as never });

describe('hand off', () => {
  it('moves the work with where it stands and the next step', () => {
    const s = replay(d.config, d.snapshot, [...base, ev('trey', { to: 'wes', where: 'Vendor replied, patch staged', next: 'Apply in the Thursday window' })]);
    const it = s.items.get(mine.id)!;
    expect(it.owner).toBe('wes');
    expect(it.acked).toBe(false);
    expect(it.handoff).toMatchObject({ from: 'trey', to: 'wes', next: 'Apply in the Thursday window' });
    expect(it.comments.at(-1)?.text).toMatch(/Next step: Apply in the Thursday window/);
    const row = myWork(s, 'wes').open.find((x) => x.item.id === mine.id);
    expect(row?.reasons.some((r) => /Handed to you/.test(r.label))).toBe(true);
  });
  it('needs both notes, and only the owner (or a grader) can hand off', () => {
    const noNext = replay(d.config, d.snapshot, [...base, ev('trey', { to: 'wes', where: 'Half done', next: '' })]);
    expect(noNext.items.get(mine.id)!.owner).toBe('trey');
    const other = replay(d.config, d.snapshot, [...base, ev('michael', { to: 'michael', where: 'x x x', next: 'y y y' })]);
    expect(other.items.get(mine.id)!.owner).toBe('trey');
    expect(other.audit.some((a) => a.rejected && /hands work off/.test(a.rejected))).toBe(true);
  });
});
