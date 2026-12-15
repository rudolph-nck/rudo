// Project backlog: tickets closed in Service Desk as "moved to project" wait in the hub until reopened.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import type { HubEvent, SourceTicket, TicketsSnapshot } from '../src/model/types';

const now = new Date();
let k = 0;
const ev = (file: string, e: Record<string, unknown>): SourcedEvent => ({ file, event: { ...e, id: `b${++k}`, ts: new Date(now.getTime() - 3600e3 + k * 1000).toISOString(), user: file } as HubEvent });
const tk = (id: string, extra: Partial<SourceTicket> = {}): SourceTicket => ({ source: 'SD', source_id: id, source_rid: `16043300000${id.padStart(7, '0')}`, title: `Ticket ${id}`, source_status: 'Open', created: '2026-10-01T12:00:00Z', ...extra } as SourceTicket);
const snap = (items: SourceTicket[]): TicketsSnapshot => ({ generatedAt: now.toISOString(), generatedBy: 't', mode: 'api', items } as TicketsSnapshot);

describe('project backlog', () => {
  const items = [
    tk('1', { source_status: 'Closed - Moved to Project', closed: '2026-11-01T12:00:00Z' }),
    tk('2', { source_status: 'Closed - Moved to Project', closed: '2026-11-05T12:00:00Z' }),
    tk('3', { source_status: 'Closed', closed: '2026-11-05T12:00:00Z' }),
  ];
  it('a "moved to project" ticket is closed for the numbers and parked in the backlog', () => {
    const s = replay(defaultConfig(), snap(items), []);
    const one = [...s.items.values()].find((i) => i.source_id === '1')!;
    expect(one.backlog).toBe(true);
    expect(one.sourceClosed).toBe(true);
    expect(one.column).toBe('Done');
    expect([...s.items.values()].find((i) => i.source_id === '3')!.backlog).toBeFalsy();
    expect(one.backlogRank).toBe(1); // oldest first until someone orders it
  });
  it('the manager orders and plans it; analysts cannot', () => {
    const [a, b] = [...replay(defaultConfig(), snap(items), []).items.values()].filter((i) => i.backlog).map((i) => i.id);
    const s = replay(defaultConfig(), snap(items), [
      ev('nick', { type: 'backlog.order', data: { order: [b, a] } }),
      ev('nick', { type: 'backlog.plan', item: a, data: { priority: 'P2', owner: 'wes', target: '2027-02', note: 'After the upgrade' } }),
      ev('trey', { type: 'backlog.plan', item: a, data: { owner: 'trey' } }),
    ]);
    expect(s.items.get(b)!.backlogRank).toBe(1);
    expect(s.items.get(a)!.backlogPlan).toMatchObject({ priority: 'P2', owner: 'wes', target: '2027-02', note: 'After the upgrade' });
    expect(s.audit.some((x) => x.rejected && /backlog/.test(x.rejected))).toBe(true);
  });
  it('taking it off hides it; putting it back restores it', () => {
    const a = [...replay(defaultConfig(), snap(items), []).items.values()].find((i) => i.source_id === '1')!.id;
    let s = replay(defaultConfig(), snap(items), [ev('nick', { type: 'backlog.drop', item: a, data: { note: 'Not doing it' } })]);
    expect(s.items.get(a)!.backlog).toBe(false);
    expect(s.items.get(a)!.backlogDropped?.note).toBe('Not doing it');
    s = replay(defaultConfig(), snap(items), [ev('nick', { type: 'backlog.drop', item: a, data: { note: 'x' } }), ev('nick', { type: 'backlog.drop', item: a, data: { undo: true } })]);
    expect(s.items.get(a)!.backlog).toBe(true);
  });
  it('reopened: stays parked until Service Desk says so, then goes to the top of its To Do', () => {
    const cfg = defaultConfig();
    const a = [...replay(cfg, snap(items), []).items.values()].find((i) => i.source_id === '1')!.id;
    const events = [
      ev('nick', { type: 'item.grade', item: a, data: { bucket: 'Project', priority: 'P3', impact: 3, urgency: 3, effort: 3 } }),
      ev('nick', { type: 'backlog.reopen', item: a, data: {} }),
    ];
    let s = replay(cfg, snap(items), events);
    expect(s.items.get(a)!.backlog).toBe(true); // the sync hasn't seen it reopened yet
    const reopened = items.map((t) => (t.source_id === '1' ? { ...t, source_status: 'Open', closed: undefined } : t));
    s = replay(cfg, snap(reopened), events);
    const w = s.items.get(a)!;
    expect(w.backlog).toBeFalsy();
    expect(w.column).toBe('To Do');
    expect(w.rank).toBe(1);
  });
});

describe('Wrike work assigned from another space', () => {
  const wr = (status = 'Active', extra: Record<string, unknown> = {}) => ({
    generatedAt: '2026-12-15T15:00:00.000Z', generatedBy: 't', mode: 'api',
    items: [{ source: 'Wrike', source_id: 'IEAAA1', title: 'Firewall rule for vendor VPN', source_status: status, source_owner: 'Wes', created: '2026-12-10T15:00:00.000Z', source_space: 'IT - Projects', backlog_intake: true, ...extra }],
  }) as never;
  const e = (file: string, n: number, ev: object) => ({ file, event: { id: `wb${n}`, ts: `2026-12-15T16:0${n}:00.000Z`, user: file, ...ev } }) as never;
  it('waits in the backlog (not on the board), marked with its space', () => {
    const w = replay(defaultConfig(), wr(), []).items.get('Wrike:IEAAA1')!;
    expect(w.backlog).toBe(true);
    expect(w.source_space).toBe('IT - Projects');
  });
  it('Take it on moves it into the work; finishing it in Wrike closes it', () => {
    const taken = replay(defaultConfig(), wr(), [e('nick', 1, { type: 'backlog.reopen', item: 'Wrike:IEAAA1', data: {} })]).items.get('Wrike:IEAAA1')!;
    expect(taken.backlog).toBeFalsy();
    expect(['Intake', 'To Do']).toContain(taken.column);
    const done = replay(defaultConfig(), wr('Completed', { closed: '2026-12-15T15:00:00.000Z' }), []).items.get('Wrike:IEAAA1')!;
    expect(done.backlog).toBeFalsy();
    expect(done.column).toBe('Done');
  });
  it('taken off the backlog: stays off the board, listed as taken off', () => {
    const w = replay(defaultConfig(), wr(), [e('nick', 1, { type: 'backlog.drop', item: 'Wrike:IEAAA1', data: { note: 'Not ours' } })]).items.get('Wrike:IEAAA1')!;
    expect(w.backlog).toBe(true);
    expect(w.backlogDropped?.note).toBe('Not ours');
  });
});

describe('parked Wrike work stays out of the working lists', () => {
  it('is hidden (stale) while parked, visible once taken on', () => {
    const s = { generatedAt: '2026-12-15T15:00:00.000Z', generatedBy: 't', mode: 'api', items: [{ source: 'Wrike', source_id: 'IEAAA2', title: 'T', source_status: 'Active', source_owner: 'Wes', created: '2026-12-10T15:00:00.000Z', source_space: 'IT - Projects', backlog_intake: true }] } as never;
    expect(replay(defaultConfig(), s, []).items.get('Wrike:IEAAA2')!.stale).toBe(true);
    const taken = replay(defaultConfig(), s, [{ file: 'nick', event: { id: 'p1', ts: '2026-12-15T16:00:00.000Z', user: 'nick', type: 'backlog.reopen', item: 'Wrike:IEAAA2', data: {} } } as never]);
    expect(taken.items.get('Wrike:IEAAA2')!.stale).toBeFalsy();
  });
});
