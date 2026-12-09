// Batch 4: interruptions, focus, kudos; capacity vs demand; the manager's watch list.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { capacityDemand, watchList } from '../src/model/watch';
import type { Forecast } from '../src/model/trends';
import type { HubEvent, TicketsSnapshot } from '../src/model/types';

const now = new Date(2026, 11, 9, 11);
let k = 0;
const ev = (file: string, e: Omit<HubEvent, 'id' | 'ts' | 'user'>, at = now): SourcedEvent => ({ file, event: { ...e, id: `w${++k}`, ts: new Date(at.getTime() - 3600e3 + k * 1000).toISOString(), user: file } as HubEvent });

describe('interruptions, focus and kudos', () => {
  const s = replay(defaultConfig(), undefined, [
    ev('wes', { type: 'interrupt.log', data: { kind: 'teams' } }),
    ev('wes', { type: 'interrupt.log', data: { kind: 'walkup' } }),
    ev('wes', { type: 'focus.set', data: { until: '2026-12-09T17:00:00.000Z' } }),
    ev('cathy', { type: 'focus.set', data: { until: '2026-12-09T15:00:00.000Z' } }),
    ev('cathy', { type: 'focus.set', data: { until: null } }),
    ev('wes', { type: 'kudos.add', data: { id: 'k1', to: 'cathy', text: 'Covered my P1' } }),
    ev('wes', { type: 'kudos.add', data: { id: 'k2', to: 'wes', text: 'Me!' } }),
  ]);
  it('records them per person', () => {
    expect(s.interrupts!.map((x) => x.kind)).toEqual(['teams', 'walkup']);
    expect(Object.keys(s.focus!)).toEqual(['wes']);
    expect(s.kudos!.map((x) => [x.from, x.to])).toEqual([['wes', 'cathy']]);
    expect(s.audit.find((a) => (a.event.data as { id?: string }).id === 'k2')?.rejected).toMatch(/thank yourself/);
  });
});

describe('capacity vs demand', () => {
  const f = { weeks: [{ expected: 20 }, { expected: 25 }, { expected: 25 }, { expected: 25 }, { expected: 25 }] } as unknown as Forecast;
  it('assumes 1.5 h a ticket until time is logged, and compares with the team’s ticket hours', () => {
    const c = capacityDemand(replay(defaultConfig(), undefined, []), f, now)!;
    expect([c.estimated, c.hoursPerTicket, c.tickets, c.demand]).toEqual([true, 1.5, 100, 150]);
    expect(c.supply).toBeGreaterThan(0);
    expect(c.gap).toBe(c.supply - c.demand);
  });
});

describe('watch list', () => {
  it('flags someone swamped with interruptions, and no one else', () => {
    const events = Array.from({ length: 11 }, () => ev('trey', { type: 'interrupt.log', data: { kind: 'teams' } }));
    const w = watchList(replay(defaultConfig(), undefined, events), now);
    expect(w.map((x) => x.user)).toEqual(['trey']);
    expect(w[0].flags.join()).toMatch(/11 interruptions/);
  });
  it('flags a heavy open load against the team', () => {
    const cfg = defaultConfig();
    cfg.people.forEach((p) => { if (p.username === 'wes') p.sdName = 'Wes W'; });
    const items: TicketsSnapshot['items'] = Array.from({ length: 10 }, (_, n) => ({ source: 'SD', source_id: `H${n}`, title: `T${n}`, source_status: 'Open', source_owner: 'Wes W', created: '2026-12-01T14:00:00Z' }));
    const w = watchList(replay(cfg, { generatedAt: now.toISOString(), generatedBy: 't', mode: 'csv', items }, []), now);
    expect(w.find((x) => x.user === 'wes')?.flags.join()).toMatch(/10 open tickets/);
  });
});
