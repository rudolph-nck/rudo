// Duplicate work across Service Desk, the project backlog and Wrike; marking it counts the work once.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { duplicateScan } from '../src/model/dupes';
import type { SourceTicket, TicketsSnapshot } from '../src/model/types';

const snap = (items: Partial<SourceTicket>[]): TicketsSnapshot => ({ generatedAt: '2026-12-15T12:00:00Z', generatedBy: 't', mode: 'api', items: items.map((i, k) => ({ source: 'SD', source_id: String(100 + k), source_status: 'Open', created: '2026-12-01T12:00:00Z', title: '', ...i })) } as TicketsSnapshot);
const items = [
  { source_id: '1', title: 'Passkeys rollout for branch managers', requester: 'Security', source_status: 'Closed - Moved to Project', closed: '2026-12-02T12:00:00Z' },
  { source: 'Wrike' as const, source_id: '9', title: 'Roll out passkeys to branch managers', requester: 'Security', source_status: 'Active' },
  { source_id: '2', title: 'Printer offline on the 2nd floor' },
  { source_id: '3', title: 'VPN drops every 20 minutes' },
];
let k = 0;
const ev = (type: string, item: string, data: Record<string, unknown>, file = 'nick') => ({ file, event: { id: `d${++k}`, ts: `2026-12-15T13:00:0${k}Z`, user: file, type, item, data } as never });

describe('duplicate work', () => {
  it('finds a backlog ticket and a Wrike project that are the same job, and nothing else', () => {
    const p = duplicateScan(replay(defaultConfig(), snap(items), []));
    expect(p).toHaveLength(1);
    expect([p[0].a.id, p[0].b.id].sort()).toEqual(['SD:1', 'Wrike:9']);
    expect(p[0].why).toMatch(/same requester/);
  });
  it('same work: the copy is hidden everywhere (out of the backlog) and can be undone', () => {
    let s = replay(defaultConfig(), snap(items), [ev('item.dup', 'SD:1', { of: 'Wrike:9' })]);
    expect(s.items.get('SD:1')).toMatchObject({ duplicateOf: 'Wrike:9', stale: true, backlog: false });
    expect(duplicateScan(s)).toHaveLength(0);
    s = replay(defaultConfig(), snap(items), [ev('item.dup', 'SD:1', { of: 'Wrike:9' }), ev('item.dup', 'SD:1', { of: null })]);
    expect(s.items.get('SD:1')!.backlog).toBe(true);
  });
  it('different work: the pair stops coming back; analysts cannot mark', () => {
    expect(duplicateScan(replay(defaultConfig(), snap(items), [ev('item.dup', 'Wrike:9', { notDupOf: 'SD:1' })]))).toHaveLength(0);
    const s = replay(defaultConfig(), snap(items), [ev('item.dup', 'SD:1', { of: 'Wrike:9' }, 'wes')]);
    expect(s.items.get('SD:1')!.duplicateOf).toBeUndefined();
  });
});
