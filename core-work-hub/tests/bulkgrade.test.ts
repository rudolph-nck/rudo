// Bulk grading suggestions and the branded theme.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { bulkCandidates, suggestGrade } from '../src/model/bulkgrade';
import { cleanAppearance, themeCss } from '../src/model/appearance';
import type { HubConfig, TicketsSnapshot } from '../src/model/types';

const now = new Date(2026, 11, 9, 10);
let n = 0;
type T = TicketsSnapshot['items'][0];
const t = (o: Partial<T>): T => ({ source: 'SD', source_id: String(8000 + ++n), title: `T${n}`, source_status: 'Open', created: new Date(2026, 11, 7).toISOString(), ...o });
const cfg = (): HubConfig => {
  const c = defaultConfig();
  c.systems = [{ id: 'sym', name: 'Symitar', aliases: ['Symitar Quest'], primary: 'cathy', criticality: 'Critical' }, { id: 'sp', name: 'SharePoint', aliases: ['SharePoint'], primary: 'noelle', criticality: 'Medium' }];
  return c;
};

describe('bulk grade suggestions', () => {
  const s = replay(cfg(), { generatedAt: now.toISOString(), generatedBy: 't', mode: 'csv', items: [
    t({ source_id: 'A', title: 'Symitar error: members cannot see balances', subcategory: 'Symitar Quest', source_priority: 'High' }),
    t({ source_id: 'B', title: 'Access request for new hire', subcategory: 'Symitar Quest' }),
    t({ source_id: 'C', title: 'Migrate department file shares to SharePoint', subcategory: 'SharePoint' }),
    t({ source_id: 'D', title: 'Renew the Experian certificate' }),
    t({ source_id: 'E', title: 'Question about a report', source_priority: 'Low', created: new Date(2026, 9, 1).toISOString(), source_status: 'Waiting for Requester' }),
  ] }, []);
  const get = (id: string) => [...s.items.values()].find((i) => i.source_id === id)!;
  const g = (id: string) => suggestGrade(s, get(id), now);
  it('a broken critical system that affects members is urgent (P1 stays a person’s call)', () => {
    expect(g('A')).toMatchObject({ bucket: 'Support', priority: 'P2', impact: 5 });
  });
  it('a routine request on a critical system is not', () => {
    expect(['P3', 'P4']).toContain(g('B').priority);
    expect(g('B').why).toContain('one person’s request');
  });
  it('spots projects and upkeep from the wording, and suggests the system owner', () => {
    expect(g('C')).toMatchObject({ bucket: 'Project', effort: 4, owner: 'noelle' });
    expect(g('D').bucket).toBe('Maintenance');
  });
  it('old and waiting-on-requester tickets are weighed', () => {
    expect(g('E').why.join()).toMatch(/waiting \d+ days.*waiting on the requester/);
  });
  it('lists everything in Intake, most pressing first', () => {
    const c = bulkCandidates(s, now);
    expect(c).toHaveLength(5);
    expect(c[0].item.source_id).toBe('A');
  });
});

describe('branded theme', () => {
  it('uses the brand colours and Open Sans, in light and dark', () => {
    const css = themeCss({ palette: 'addition' });
    expect(css).toContain('#00538b'); // Button Blue for buttons
    expect(css).toContain('#00b2e3'); // Yosemite / Vivid Blue signature line
    expect(css).toContain('#53575a'); // Anchor Gray
    expect(css).toContain("'Open Sans'");
    expect(css).toContain("[data-theme='dark']");
    expect(cleanAppearance({ palette: 'addition' })).toEqual({ palette: 'addition' });
  });
  it('can be the team default', () => {
    const s = replay(defaultConfig(), undefined, [{ file: 'nick', event: { id: 'a1', ts: now.toISOString(), user: 'nick', type: 'config.appearanceDefault', data: { appearance: { palette: 'addition', mode: 'dark' } } } }]);
    expect(s.config.appearanceDefault).toEqual({ palette: 'addition' });
  });
});
