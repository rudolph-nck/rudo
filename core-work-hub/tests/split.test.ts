// Split into tasks, roll-over decisions and sprint commitments.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { needsRollDecision, rollsOf, sprintAt, sprintByNumber, sprintStats } from '../src/model/sprints';
import { binItems } from '../src/model/pickup';
import type { SourceTicket, TicketsSnapshot } from '../src/model/types';

const d = demoSeed();
const base = d.events.map((event) => ({ event, file: event.user }));
const s0 = replay(d.config, d.snapshot, base);
const cur = sprintAt(s0.config).n;
let k = 0;
const ev = (file: string, type: string, item: string | undefined, data: Record<string, unknown>, ts = new Date().toISOString()): SourcedEvent => ({ file, event: { id: `s${++k}`, ts, user: file, type, ...(item ? { item } : {}), data } as never });
const wrikeItem = [...s0.items.values()].find((i) => i.source === 'Wrike' && !i.parent_id && i.column !== 'Done' && !i.sourceClosed && !i.stale)!;
const sdItem = [...s0.items.values()].find((i) => i.source === 'SD' && !i.stale)!;

describe('split into tasks', () => {
  const tasks = [{ id: 'k1', title: 'Pick a vendor', effort: 2, owner: 'wes' }, { id: 'k2', title: 'Raise the PO', effort: 1 }];
  it('creates graded tasks under the parent, marked for Wrike, and plans them instead of the parent', () => {
    const s = replay(d.config, d.snapshot, [...base, ev('nick', 'sprint.plan', wrikeItem.id, { n: cur }), ev('nick', 'item.split', wrikeItem.id, { tasks })]);
    const k1 = s.items.get('k1')!;
    expect(k1.parent_id).toBe(wrikeItem.id);
    expect(k1.column).toBe('To Do');
    expect(k1.effort).toBe(2);
    expect(k1.owner).toBe('wes');
    expect(k1.wrikePending).toBe(true);
    expect(k1.sprint?.n).toBe(cur);
    expect(s.items.get(wrikeItem.id)!.sprint).toBeUndefined();
    const st = sprintStats(s, cur);
    expect(st.descoped.map((i) => i.id)).not.toContain(wrikeItem.id);
    expect(st.items.map((i) => i.id)).toEqual(expect.arrayContaining(['k1', 'k2']));
    // The parent is now a container: its tasks are in the bin, it isn't.
    const bin = binItems(replay(d.config, d.snapshot, [...base, ev('nick', 'item.split', wrikeItem.id, { tasks })]), cur).map((i) => i.id);
    expect(bin).toContain('k1');
    expect(bin).not.toContain(wrikeItem.id);
  });
  it('refuses Service Desk tickets, oversize or nameless tasks, and analysts splitting someone else’s work', () => {
    expect(replay(d.config, d.snapshot, [...base, ev('nick', 'item.split', sdItem.id, { tasks })]).items.has('k1')).toBe(false);
    expect(replay(d.config, d.snapshot, [...base, ev('nick', 'item.split', wrikeItem.id, { tasks: [{ id: 'k3', title: 'Big', effort: 5 }] })]).items.has('k3')).toBe(false);
    expect(replay(d.config, d.snapshot, [...base, ev('nick', 'item.split', wrikeItem.id, { tasks: [{ id: 'k3', title: '', effort: 1 }] })]).items.has('k3')).toBe(false);
    const other = wrikeItem.owner === 'michael' ? 'tabitha' : 'michael';
    expect(replay(d.config, d.snapshot, [...base, ev(other, 'item.split', wrikeItem.id, { tasks })]).items.has('k1')).toBe(false);
  });
  it('merges the Wrike subtask the sync made back into the hub task (status and owner from Wrike)', () => {
    const num = '777001';
    const row: SourceTicket = { source: 'Wrike', source_id: num, title: 'Pick a vendor', source_status: 'Completed', created: new Date().toISOString(), closed: new Date().toISOString(), source_owner: 'Wes Wilson', hub_id: 'k1', parent_source_id: wrikeItem.source_id } as SourceTicket;
    const snap = { ...d.snapshot, items: [...(d.snapshot as TicketsSnapshot).items, row] } as TicketsSnapshot;
    const s = replay(d.config, snap, [...base, ev('nick', 'item.split', wrikeItem.id, { tasks })]);
    const k1 = s.items.get('k1')!;
    expect(k1.wrikeTask).toBe(`Wrike:${num}`);
    expect(k1.wrikePending).toBe(false);
    expect(k1.column).toBe('Done');
    expect(s.items.get(`Wrike:${num}`)!.stale).toBe(true);
  });
});

describe('roll-overs', () => {
  const item = wrikeItem;
  // In sprint cur-2 and cur-1 until they ended, then carried into this one.
  const e2 = sprintByNumber(s0.config, cur - 2), e1 = sprintByNumber(s0.config, cur - 1);
  const planned = [
    ev('nick', 'sprint.plan', item.id, { n: cur - 2 }, new Date(e2.start.getTime() - 3600e3).toISOString()),
    ev('nick', 'sprint.plan', item.id, { n: cur - 1 }, new Date(e1.start.getTime() + 3600e3).toISOString()),
    ev('nick', 'sprint.plan', item.id, { n: cur }, new Date(Date.now() - 60e3).toISOString()),
  ];
  it('counts sprints it rolled through and asks for a decision after two', () => {
    const s = replay(d.config, d.snapshot, [...base, ...planned]);
    expect(rollsOf(s.config, s.items.get(item.id)!)).toBe(2);
    expect(needsRollDecision(s.config, s.items.get(item.id)!)).toBe(true);
  });
  it('a decision clears it for this sprint; "keep" needs a reason, "blocked" needs what it waits on; backlog takes it out', () => {
    const r = (data: Record<string, unknown>) => replay(d.config, d.snapshot, [...base, ...planned, ev('nick', 'item.rollover', item.id, data)]).items.get(item.id)!;
    expect(needsRollDecision(s0.config, r({ action: 'keep' }))).toBe(true);
    expect(needsRollDecision(s0.config, r({ action: 'keep', note: 'Vendor delivered' }))).toBe(false);
    expect(r({ action: 'blocked' }).rollDecision).toBeUndefined();
    expect(r({ action: 'blocked', blocker: 'Fiserv quote', until: '2027-01-05' }).rollDecision?.blocker).toBe('Fiserv quote');
    expect(r({ action: 'resize', effort: 4 }).effort).toBe(4);
    expect(r({ action: 'backlog' }).sprint).toBeUndefined();
  });
});

describe('sprint commitment', () => {
  it('records who confirmed their plan', () => {
    const s = replay(d.config, d.snapshot, [...base, ev('wes', 'sprint.commit', undefined, { n: cur })]);
    expect(s.sprintCommits?.[String(cur)]?.wes).toBeTruthy();
  });
});
