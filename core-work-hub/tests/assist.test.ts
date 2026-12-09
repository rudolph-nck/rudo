// Batch 3: similar tickets, duplicates, outages, department updates, handoff note, worth documenting, routines.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { departmentUpdate, duplicatesOf, handoffNote, outages, similarClosed, worthDocumenting } from '../src/model/assist';
import { dueToCreate, occurrences, upcoming, type Routine } from '../src/model/routines';
import type { HubConfig, TicketsSnapshot } from '../src/model/types';

const now = new Date(2026, 11, 9, 10, 30); // Wed Dec 9, 10:30
let n = 0;
type T = TicketsSnapshot['items'][0];
const t = (o: Partial<T>): T => ({ source: 'SD', source_id: String(7000 + ++n), title: `T${n}`, source_status: 'Open', created: new Date(2026, 11, 1).toISOString(), ...o });
const snap = (items: T[]): TicketsSnapshot => ({ generatedAt: now.toISOString(), generatedBy: 't', mode: 'csv', items });
const cfgWith = (): HubConfig => {
  const c = defaultConfig();
  c.systems = [{ id: 'vpn', name: 'VPN', aliases: ['VPN'], primary: 'wes' }, { id: 'lumin', name: 'Lumin Digital', aliases: ['Lumin'], runbook: 'https://example.com/lumin' }];
  return c;
};

describe('assist', () => {
  const s = replay(cfgWith(), snap([
    t({ source_id: 'C1', title: 'VPN token not working for remote user', subcategory: 'VPN', source_status: 'Closed', closed: new Date(2026, 10, 20).toISOString() }),
    t({ source_id: 'C2', title: 'Printer jam on floor 2', subcategory: 'Printers', source_status: 'Closed', closed: new Date(2026, 10, 21).toISOString() }),
    t({ source_id: 'N1', title: 'VPN token not working', subcategory: 'VPN', requester: 'Pat', department: 'Payments' }),
    t({ source_id: 'N2', title: 'vpn token not working', requester: 'Pat', department: 'Payments', created: new Date(2026, 11, 3).toISOString() }),
    ...[0, 10, 20].map((m) => t({ source_id: `L${m}`, title: `Lumin login error ${m}`, subcategory: 'Lumin', created: new Date(2026, 11, 9, 10, m).toISOString() })),
    ...[1, 2, 3].map((d) => t({ source_id: `D${d}`, title: `Reset Lumin password ${d}`, subcategory: 'Lumin', source_status: 'Closed', closed: new Date(2026, 11, d + 1).toISOString() })),
    ...[1, 2, 3].map((d) => t({ source_id: `P${d}`, title: `Printer offline ${d}`, subcategory: 'Printers', source_status: 'Closed', closed: new Date(2026, 11, d + 1).toISOString() })),
  ]), []);
  const get = (id: string) => [...s.items.values()].find((i) => i.source_id === id)!;
  it('finds the closed ticket most like a new one', () => {
    expect(similarClosed(s, get('N1')).map((x) => x.item.source_id)[0]).toBe('C1');
  });
  it('flags a likely duplicate (same requester, same words)', () => {
    expect(duplicatesOf(s, get('N1')).map((x) => x.source_id)).toEqual(['N2']);
  });
  it('spots a possible outage: 3 tickets about one system within an hour', () => {
    const o = outages(s, now);
    expect(o.map((x) => [x.label, x.items.length])).toEqual([['Lumin Digital', 3]]);
  });
  it('writes a department update', () => {
    const text = departmentUpdate(s, 'Payments', now);
    expect(text).toMatch(/^Hi Payments team/);
    expect(text).toMatch(/#N1: VPN token not working/);
    expect(text).toMatch(/#N2:/);
  });
  it('drafts the handoff note', () => {
    expect(handoffNote(s, 'trey', 'tabitha', now)).toMatch(/Dispatch handoff: .* → .*\n/);
  });
  it('suggests documenting a repeat fix only when its system has no runbook', () => {
    expect(worthDocumenting(s, now).map((d) => d.label)).toEqual(['Printers']);
  });
});

describe('routines', () => {
  const monthly: Routine = { id: 'patch', title: 'Patch', kind: 'task', every: 'month', first: '2026-10-31', leadDays: 5 };
  it('repeats monthly, keeping to the end of short months', () => {
    expect(occurrences(monthly, '2026-10-01', '2027-03-01')).toEqual(['2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28']);
  });
  it('creates a ticket a set number of days before it’s due, once', () => {
    const cfg = cfgWith();
    cfg.routines = [{ id: 'exp', title: 'Experian cert', kind: 'expiry', every: 'year', first: '2026-12-20', leadDays: 30 }, { ...monthly, first: '2026-12-31' }];
    const s = replay(cfg, undefined, []);
    expect(dueToCreate(s, now).map((o) => o.id)).toEqual(['rt-exp-2026-12-20']);
    const s2 = replay(cfg, undefined, [{ file: 'nick', event: { id: 'e1', ts: now.toISOString(), user: 'nick', type: 'item.create', item: 'rt-exp-2026-12-20', data: { source: 'Hub', title: 'Expires: Experian cert', due_by: '2026-12-20' } } }]);
    expect(dueToCreate(s2, now)).toEqual([]);
    expect(upcoming(s2, now).find((o) => o.id === 'rt-exp-2026-12-20')?.item?.due_by).toBe('2026-12-20');
  });
});
