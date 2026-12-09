// Batch 2: Service Desk activity counts as acknowledging; feedback to the manager; rankings private by default.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { funOf } from '../src/model/fun';
import type { HubEvent, TicketsSnapshot } from '../src/model/types';

let k = 0;
const ev = (file: string, e: Omit<HubEvent, 'id' | 'ts' | 'user'>): SourcedEvent => ({ file, event: { ...e, id: `c${++k}`, ts: new Date(Date.UTC(2026, 11, 9, 9, k)).toISOString(), user: file } as HubEvent });

describe('acknowledging by working the ticket in Service Desk', () => {
  const cfg = defaultConfig();
  cfg.people.forEach((p) => { if (p.username === 'wes') p.sdName = 'Wes W'; });
  const t = (id: string, o: Partial<TicketsSnapshot['items'][0]>) => ({ source: 'SD' as const, source_id: id, title: id, source_status: 'Open', source_owner: 'Wes W', created: '2026-12-08T14:00:00Z', assigned: '2026-12-08T15:00:00Z', ...o });
  const s = replay(cfg, { generatedAt: '2026-12-09T09:00:00Z', generatedBy: 't', mode: 'csv', items: [
    t('A', {}),
    t('B', { responded: '2026-12-08T16:00:00Z' }),
    t('C', { last_note: '2026-12-08T14:30:00Z' }), // a note before it was assigned doesn't count
  ] }, []);
  const get = (id: string) => [...s.items.values()].find((i) => i.source_id === id)!;
  it('a reply after assignment acknowledges it', () => expect([get('B').acked, get('B').ackVia]).toEqual([true, 'sd']));
  it('no activity, or activity before the assignment, still needs acknowledging', () => {
    expect(get('A').acked).toBe(false);
    expect(get('C').acked).toBe(false);
  });
});

describe('feedback', () => {
  const s = replay(defaultConfig(), undefined, [
    ev('wes', { type: 'feedback.add', data: { id: 'f1', text: '  Acknowledge twice is annoying  ', page: 'mine' } }),
    ev('cathy', { type: 'feedback.add', data: { id: 'f2', text: 'Board is busy' } }),
    ev('wes', { type: 'feedback.resolve', data: { id: 'f2', resolved: true } }),
    ev('nick', { type: 'feedback.resolve', data: { id: 'f1', resolved: true, reply: 'Replying in SD now counts' } }),
  ]);
  it('collects feedback with who sent it, and only the manager marks it handled', () => {
    expect(s.feedback!.map((f) => [f.user, f.text, f.page, !!f.resolved])).toEqual([
      ['wes', 'Acknowledge twice is annoying', 'mine', true],
      ['cathy', 'Board is busy', undefined, false],
    ]);
    expect(s.feedback![0].resolved?.reply).toBe('Replying in SD now counts');
    expect(s.audit.find((a) => a.event.type === 'feedback.resolve' && a.file === 'wes')?.rejected).toMatch(/Only the manager/);
  });
});

describe('rankings', () => {
  it('start private to the manager unless the hub turns them on', () => {
    expect(funOf(defaultConfig()).leaderboard).toBe(false);
    expect(funOf({ ...defaultConfig(), fun: { leaderboard: true } }).leaderboard).toBe(true);
  });
});
