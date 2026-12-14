// Close-out policy for unresponsive requesters, and approvals with no named raiser left off the list.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { closeOutList, resolutionText } from '../src/model/closeout';
import { raisedByTeam } from '../src/model/approvals';
import type { HubEvent, SourceChange, SourceTicket, TicketsSnapshot } from '../src/model/types';

const now = new Date('2026-12-16T15:00:00');
let k = 0;
const ev = (file: string, daysAgo: number, e: Record<string, unknown>): SourcedEvent => ({ file, event: { ...e, id: `c${++k}`, ts: new Date(now.getTime() - daysAgo * 864e5 + k).toISOString(), user: file } as HubEvent });
const tk = (id: string, extra: Partial<SourceTicket> = {}): SourceTicket => ({ source: 'SD', source_id: id, source_rid: `16043300000${id}`, title: `Ticket ${id}`, source_status: 'Waiting for requester', source_owner: 'Wes', created: new Date(now.getTime() - 20 * 864e5).toISOString(), ...extra } as SourceTicket);
const snap = (items: SourceTicket[]): TicketsSnapshot => ({ generatedAt: now.toISOString(), generatedBy: 't', mode: 'api', items } as TicketsSnapshot);
const fu = (item: string, d: number) => ev('wes', d, { type: 'item.reply', item, data: { via: 'Service Desk', kind: 'follow-up' } });

describe('close-out policy', () => {
  it('2 follow-ups and 2 business days with no reply: ready; fewer: not yet', () => {
    const s = replay(defaultConfig(), snap([tk('1'), tk('2'), tk('3'), tk('4', { source_status: 'Open' })]), [
      fu('SD:1', 9), fu('SD:1', 6), // ready
      fu('SD:2', 9), // one attempt only
      fu('SD:3', 3), fu('SD:3', 0.2), // attempts done, still waiting out the days
      fu('SD:4', 9), fu('SD:4', 6), // not waiting on the requester
    ]);
    const rows = closeOutList(s, now);
    const by = (id: string) => rows.find((r) => r.item.source_id === id);
    expect(by('1')?.ready).toBe(true);
    expect(by('2')).toMatchObject({ ready: false, needed: 1 });
    expect(by('3')).toMatchObject({ ready: false, needed: 0 });
    expect(by('4')).toBeUndefined();
    expect(resolutionText(s.config, 2)).toMatch(/after 2 attempts/);
  });
  it('only follow-ups since it went to waiting count, when the sync knows that date', () => {
    const t = tk('5', { changed: { source_status: new Date(now.getTime() - 7 * 864e5).toISOString() } });
    const s = replay(defaultConfig(), snap([t]), [fu('SD:5', 12), fu('SD:5', 6)]);
    expect(closeOutList(s, now)[0]).toMatchObject({ attempts: 1, ready: false });
  });
  it('the manager can change the policy; "Not yet" snoozes it', () => {
    const items = [tk('6')];
    let s = replay(defaultConfig(), snap(items), [fu('SD:6', 9), ev('nick', 1, { type: 'config.closeOut', data: { attempts: 3, auto: true } })]);
    expect(closeOutList(s, now)[0]).toMatchObject({ ready: false, needed: 2 });
    expect(s.config.closeOut?.auto).toBe(true);
    s = replay(defaultConfig(), snap(items), [fu('SD:6', 9), fu('SD:6', 6), ev('wes', 0.1, { type: 'closeout.skip', item: 'SD:6', data: { until: new Date(now.getTime() + 3 * 864e5).toISOString() } })]);
    expect(closeOutList(s, now)).toHaveLength(0);
    s = replay(defaultConfig(), snap(items), [ev('trey', 1, { type: 'config.closeOut', data: { attempts: 1 } })]);
    expect(s.config.closeOut).toBeUndefined();
  });
});

describe('approvals', () => {
  it('a change Service Desk gave no raiser for is left off', () => {
    expect(raisedByTeam(defaultConfig(), { id: 'CH-9', approvers: [] } as unknown as SourceChange)).toBe(false);
  });
});
