// My work: focus reasons, urgency order, due groups, and role-based navigation.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { dueGroup, focusPlan, myWork } from '../src/model/mywork';
import { canEditSettings, canOpen, homeFor, sectionOf, sectionsFor } from '../src/sections';
import type { HubConfig, TicketsSnapshot } from '../src/model/types';

const local = (m: number, d: number, h = 9) => new Date(2026, m - 1, d, h);
const cfgWith = (): HubConfig => {
  const c = defaultConfig();
  c.people.forEach((p) => { if (p.username === 'wes') p.sdName = 'Wes W'; });
  return c;
};
let n = 0;
const t = (o: Partial<TicketsSnapshot['items'][0]>) => ({ source: 'SD' as const, source_id: String(5000 + ++n), title: `T${n}`, source_status: 'Open', source_owner: 'Wes W', created: local(11, 19).toISOString(), ...o });
const snapOf = (items: ReturnType<typeof t>[]): TicketsSnapshot => ({ generatedAt: local(11, 20).toISOString(), generatedBy: 't', mode: 'csv', items });

describe('My work', () => {
  const now = local(11, 20, 10); // Friday
  const s = replay(cfgWith(), snapOf([
    t({ title: 'fresh P4', source_priority: 'Low', created: local(11, 20, 9).toISOString() }),
    t({ title: 'P1 fire', source_priority: 'Critical', created: local(11, 20, 8).toISOString() }),
    t({ title: 'old P2', source_priority: 'High', created: local(11, 10).toISOString() }),
    t({ title: 'someone else', source_owner: 'Nobody', source_priority: 'High' }),
    t({ title: 'closed', source_status: 'Closed', closed: local(11, 19).toISOString() }),
  ]), []);
  const w = myWork(s, 'wes', now);

  it('lists only my open work, most urgent first', () => {
    expect(w.open.map((x) => x.item.title)).toEqual(['P1 fire', 'old P2', 'fresh P4']);
    expect(w.doneRecently.map((i) => i.title)).toEqual(['closed']);
  });

  it('says why each item needs attention', () => {
    const by = Object.fromEntries(w.open.map((x) => [x.item.title, x.reasons.map((r) => r.key)]));
    expect(by['P1 fire']).toContain('p1');
    expect(by['old P2']).toContain('past');
    expect(w.focus.map((x) => x.item.title)).toContain('P1 fire');
    expect(w.focus.map((x) => x.item.title)).toContain('old P2');
  });

  it('groups by due date', () => {
    const p2 = w.open.find((x) => x.item.title === 'old P2')!;
    expect(dueGroup(p2, now)).toBe('Overdue');
    const p4 = w.open.find((x) => x.item.title === 'fresh P4')!;
    expect(['Next week', 'Later']).toContain(dueGroup(p4, now));
  });
});

describe('Navigation by role', () => {
  it('managers start on Today (Overview, Stand-up), with menus by job, plus admin tools', () => {
    expect(homeFor('manager')).toBe('overview');
    expect(sectionsFor('manager').filter((x) => !x.admin).map((x) => x.label)).toEqual(['Today', 'My work', 'Work', 'Plan', 'Insights', 'Team']);
    expect(sectionOf('manager', 'standup')?.id).toBe('today');
    expect(sectionOf('manager', 'pandahq')?.id).toBe('insights');
    expect(sectionOf('manager', 'assign')?.id).toBe('board');
    expect(sectionOf('manager', 'timeoff')?.id).toBe('plan');
    for (const s of sectionsFor('manager')) expect(s.tabs.length).toBeLessThanOrEqual(5);
    expect(sectionsFor('manager').filter((x) => x.admin).map((x) => x.id)).toEqual(['audit', 'settings']);
    expect(canOpen('manager', 'settings')).toBe(true);
  });
  it('an analyst given "settings": true sees and edits Settings, but nothing else of the admin tools', () => {
    const cfg = { ...defaultConfig(), people: [{ username: 'noelle', name: 'Noelle', role: 'analyst' as const, settings: true }, { username: 'trey', name: 'Trey', role: 'analyst' as const }] } as unknown as HubConfig;
    expect(canOpen('analyst', 'settings', cfg, 'noelle')).toBe(true);
    expect(canOpen('analyst', 'audit', cfg, 'noelle')).toBe(false);
    expect(canOpen('analyst', 'settings', cfg, 'trey')).toBe(false);
    expect(sectionsFor('analyst', cfg, 'noelle').map((x) => x.id)).toContain('settings');
    expect(sectionOf('analyst', 'settings', undefined, cfg, 'noelle')?.id).toBe('settings');
    expect(canEditSettings('analyst', cfg, 'noelle')).toBe(true);
    expect(canEditSettings('analyst', cfg, 'trey')).toBe(false);
    expect(canEditSettings('viewer', cfg, 'noelle')).toBe(false);
  });
  it('the team starts on My work with a short menu and no admin pages', () => {
    expect(homeFor('analyst')).toBe('mine');
    expect(sectionsFor('analyst').map((x) => x.label)).toEqual(['My work', 'Work', 'Plan', 'Team']);
    expect(sectionOf('analyst', 'standup')?.id).toBe('plan');
    for (const v of ['settings', 'audit', 'overview'] as const) expect(canOpen('analyst', v)).toBe(false);
    for (const v of ['mine', 'board', 'triage', 'priorities', 'standup', 'pandahq', 'rotation', 'timeoff', 'notifications', 'training'] as const) expect(canOpen('analyst', v)).toBe(true);
  });
  it('the extras start off and appear once the manager switches them on', () => {
    for (const v of ['teamscore', 'trends', 'offpath'] as const) expect(canOpen('manager', v)).toBe(false);
    const on = { ...defaultConfig(), features: { teamscore: true, insights: true } };
    for (const v of ['teamscore', 'trends', 'offpath'] as const) expect(canOpen('manager', v, on)).toBe(true);
    expect(canOpen('analyst', 'teamscore', on)).toBe(true);
    // A switch the manager set always wins, including off for something that starts on.
    expect(canOpen('manager', 'standup', { ...defaultConfig(), features: { standup: false } })).toBe(false);
  });
});

describe('Service Desk statuses', () => {
  it('"Resolution Provided" means closed, even in an older hub-config.json that does not list it', async () => {
    const { normalizeConfig } = await import('../src/model/config');
    const older = normalizeConfig({ ...cfgWith(), closedStatuses: ['Closed*', 'Canceled'] });
    expect(older.closedStatuses).toContain('Resolution Provided');
    expect(defaultConfig().closedStatuses).toContain('Resolution Provided');
    const s = replay(older, snapOf([t({ source_id: 'RP1', title: 'resolved one', source_status: 'Resolution Provided', closed: local(11, 19).toISOString() })]), []);
    const it = [...s.items.values()].find((i) => i.source_id === 'RP1')!;
    expect(it.column).toBe('Done');
    expect(myWork(s, 'wes', local(11, 20, 10)).open.some((x) => x.item.source_id === 'RP1')).toBe(false);
  });
});

describe('Focus plan: Now / Up next / the rest', () => {
  const now = local(11, 20, 10);
  const items = [
    t({ source_id: 'F1', title: 'doing one', source_priority: 'Medium' }),
    t({ source_id: 'F2', title: 'doing two', source_priority: 'Medium' }),
    t({ source_id: 'F3', title: 'low', source_priority: 'Low' }),
    t({ source_id: 'F4', title: 'high', source_priority: 'High' }),
    t({ source_id: 'F5', title: 'medium', source_priority: 'Medium' }),
    t({ source_id: 'F6', title: 'fire', source_priority: 'Critical' }),
  ];
  let k = 0;
  const ev = (type: string, item: string, data: Record<string, unknown>) => ({ file: 'nick', event: { id: `f${String(++k).padStart(3, '0')}`, ts: new Date(local(11, 20, 9).getTime() + k * 1000).toISOString(), user: 'nick', type, item, data } as never });
  const g = (id: string, pri: string, bucket = 'Support') => [ev('item.grade', `SD:${id}`, { bucket, priority: pri, impact: 3, urgency: 3, effort: 2 }), ev('item.move', `SD:${id}`, { column: 'To Do' })];
  const events = [...g('F1', 'P3'), ...g('F2', 'P3', 'Project'), ...g('F3', 'P4'), ...g('F4', 'P2', 'Maintenance'), ...g('F5', 'P3'), ...g('F6', 'P1'), ev('item.move', 'SD:F1', { column: 'Doing' }), ev('item.move', 'SD:F2', { column: 'Doing' })];
  const s = replay(cfgWith(), snapOf(items), events);

  it('Now is Doing; with the limit full, Up next is one item plus anything escalated (the P1 first)', () => {
    const p = focusPlan(s, 'wes', now); // default limit 2, both slots taken
    expect(p.now.map((x) => x.item.source_id).sort()).toEqual(['F1', 'F2']);
    expect(p.free).toBe(0);
    expect(p.next.map((x) => x.item.source_id)).toEqual(['F6']);
    expect(p.later.map((x) => x.item.source_id)).toEqual(['F4', 'F5', 'F3']);
  });
  it('room for more: Up next fills the free slots in priority then rank order (at most 3)', () => {
    const c = cfgWith();
    c.people.forEach((p) => { if (p.username === 'wes') p.wipLimit = 5; });
    const p = focusPlan(replay(c, snapOf(items), events), 'wes', now);
    expect(p.free).toBe(3);
    expect(p.next.map((x) => x.item.source_id)).toEqual(['F6', 'F4', 'F5']);
  });
  it('load says where the plate is going, by kind', () => {
    const p = focusPlan(s, 'wes', now);
    expect(p.load.Support).toEqual({ open: 4, doing: 1 });
    expect(p.load.Project).toEqual({ open: 1, doing: 1 });
    expect(p.load.Maintenance).toEqual({ open: 1, doing: 0 });
  });
});
