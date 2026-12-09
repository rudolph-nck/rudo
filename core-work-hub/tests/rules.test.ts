// Behind the curtain: unassigned counted the way Service Desk counts it, reconciliation, and the ticket inspector.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { explainItem, isUnassigned, reconcileUnassigned, statusTable, unmatchedTechnicians } from '../src/model/rules';
import { bucketColours, themeCss } from '../src/model/appearance';
import type { HubEvent, TicketsSnapshot } from '../src/model/types';

let n = 0;
const at = new Date(2026, 11, 8, 9).toISOString();
const ev = (item: string, owner: string): SourcedEvent => ({ file: 'nick', event: { id: `e${++n}`, ts: at, user: 'nick', type: 'item.grade', item, data: { bucket: 'Support', priority: 'P3', impact: 3, urgency: 3, effort: 1, system: 'ad', owner } } as HubEvent });
const snap = (items: Partial<TicketsSnapshot['items'][0]>[]): TicketsSnapshot => ({
  generatedAt: at, generatedBy: 't', mode: 'csv',
  items: items.map((t, i) => ({ source: 'SD', source_id: String(500 + i), title: `T${i}`, source_status: 'Open', created: new Date(2026, 11, 1).toISOString(), ...t })),
});

describe('unassigned matches Service Desk', () => {
  const s = replay(defaultConfig(), snap([
    {}, // 500: nobody
    {}, // 501: graded with a hub owner, still no technician in SD
    { source_owner: 'Wes' }, // 502: technician
    { source_owner: 'Not Assigned', source_status: 'Closed' }, // 503: closed
    { source_owner: 'Unassigned', source_status: 'Resolution Provided' }, // 504: counts as closed
    { source_owner: 'Jordan Outsider' }, // 505: technician not on the team
  ]), [ev('SD:501', 'cathy')]);
  const get = (id: string) => s.items.get(`SD:${id}`)!;
  it('a hub owner does not make a Service Desk ticket assigned', () => {
    expect(get('501').owner).toBe('cathy');
    expect(isUnassigned(s.config, get('501'))).toBe(true);
    expect(isUnassigned(s.config, get('500'))).toBe(true);
    expect(isUnassigned(s.config, get('502'))).toBe(false);
    expect(isUnassigned(s.config, get('505'))).toBe(false);
  });
  it('reconciles: open vs hub-only vs excluded by status', () => {
    const r = reconcileUnassigned(s);
    expect(r.noTech.length).toBe(4);
    expect(r.open.map((i) => i.source_id)).toEqual(['500', '501']);
    expect(r.hubOwnerOnly.map((i) => i.source_id)).toEqual(['501']);
    expect(r.nobody.map((i) => i.source_id)).toEqual(['500']);
    expect(r.excluded.flatMap((g) => g.items).length).toBe(2);
    expect(r.byStatus.find((x) => x.status === 'Resolution Provided')?.open).toBe(0);
  });
  it('lists statuses and unmatched technicians', () => {
    expect(statusTable(s).find((x) => x.status === 'Closed')?.kind).toBe('closed');
    expect(unmatchedTechnicians(s)).toEqual([{ name: 'Jordan Outsider', count: 1 }]);
  });
  it('the inspector flags a hub-only owner', () => {
    const w = explainItem(s, get('501'));
    const u = w.find((x) => x.label === 'Unassigned?')!;
    expect(u.value).toBe('Yes');
    expect(u.flag).toBe(true);
  });
});

describe('bucket colours follow the theme', () => {
  it('each palette has its own set; a muted custom theme gets the quiet one', () => {
    expect(bucketColours('addition', false, false)).not.toEqual(bucketColours('indigo', false, false));
    expect(bucketColours('slate', true, false)).not.toEqual(bucketColours('sand', true, false));
    expect(bucketColours('custom', true, false)).toEqual(bucketColours('slate', true, false));
    expect(themeCss({ palette: 'addition' })).toContain('--b-support: #0092c4');
    expect(themeCss({ palette: 'forest' })).toContain('--chart-gray');
  });
});
