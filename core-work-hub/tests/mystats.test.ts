// My stats: one person's own numbers.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { myStats } from '../src/model/mystats';
import { analysts } from '../src/model/logic';
import type { SourceTicket, TicketsSnapshot } from '../src/model/types';

// A fixed mid-year day: with the real date, the first days of January put yesterday's closes in last year.
const now = new Date(2026, 5, 17, 12);
const ago = (d: number) => new Date(now.getTime() - d * 864e5).toISOString();
const tk = (id: string, extra: Partial<SourceTicket> = {}): SourceTicket => ({ source: 'SD', source_id: id, title: `T${id}`, source_status: 'Open', created: ago(3), ...extra } as SourceTicket);

describe('my stats', () => {
  const cfg = defaultConfig();
  const [a, b] = analysts(cfg);
  const closed = (id: string, who: string, openedDaysAgo: number, closedDaysAgo: number) => tk(id, { source_owner: who, source_status: 'Closed', created: ago(openedDaysAgo), closed: ago(closedDaysAgo) });
  const snap: TicketsSnapshot = {
    generatedAt: now.toISOString(), generatedBy: 't', mode: 'api',
    items: [closed('1', a.name, 2, 0), closed('2', a.name, 5, 1), closed('3', a.name, 200, 120), closed('4', b.name, 1, 0), tk('5', { source_owner: a.name })],
  };
  const s = replay(cfg, snap, []);
  it('counts only that person’s closes', () => {
    const m = myStats(s, a.username, now);
    expect(m.closed.year).toBeGreaterThanOrEqual(2);
    expect(m.recentCloses).toBe(2);
    expect(m.weekly.reduce((n, w) => n + w.onTime + w.late, 0)).toBe(2);
    expect(myStats(s, b.username, now).recentCloses).toBe(1);
  });
  it('typical time to close and what is open now', () => {
    const m = myStats(s, a.username, now);
    expect(m.medianDays).toBeCloseTo(3, 0);
    expect(m.open.total).toBe(1);
    expect(m.weekly).toHaveLength(12);
  });
});
