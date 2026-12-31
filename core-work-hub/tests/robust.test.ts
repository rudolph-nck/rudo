import { describe, expect, it } from 'vitest';
import { replay, type SourcedEvent } from '../src/model/replay';
import { defaultConfig, normalizeConfig } from '../src/model/config';
import { currentDispatch, roleOf } from '../src/model/logic';
import { sprintAt } from '../src/model/sprints';
import { occurrences } from '../src/model/routines';
import { commStatus } from '../src/model/comms';
import type { HubConfig, HubEvent, TicketsSnapshot } from '../src/model/types';

let n = 0;
const ts = (min: number) => new Date(Date.UTC(2026, 10, 18, 9, min)).toISOString();
const ev = (file: string, e: object, when = ts(++n)): SourcedEvent => ({ file, event: { id: `r${++n}`, ts: when, user: file, ...e } as HubEvent });
const snap = (rows: object[] = [{}]): TicketsSnapshot => ({ generatedAt: ts(0), generatedBy: 't', mode: 'csv', items: rows.map((t, i) => ({ source: 'SD', source_id: String(1 + i), title: `T${i}`, source_status: 'Open', created: ts(0), ...t })) } as TicketsSnapshot);
const good = (file = 'nick') => ev(file, { type: 'item.grade', item: 'SD:1', data: { bucket: 'Support', priority: 'P3', impact: 3, urgency: 3, effort: 1, owner: 'wes' } });

describe('one bad change never stops the hub', () => {
  const bad: [string, object][] = [
    ['nick', { type: 'sprint.commit' }],
    ['wes', { type: 'item.split', data: {} }],
    ['wes', { type: 'feed.post', data: null }],
    ['wes', { type: 'profile.set' }],
    ['wes', { type: 'kudos.add', data: { id: 'k', to: 5, text: 'x' } }],
    ['wes', { type: 'item.comment', data: { text: 'x' } }],
    ['wes', { type: 'team.rate', item: 'SD:1', data: {} }],
    ['wes', { type: 'item.handoff', item: 'SD:1', data: { to: 'cathy', where: 5, next: 'x' } }],
    ['wes', { type: 'sprint.pick', item: 'SD:1', data: { n: sprintAt(defaultConfig(), new Date(ts(0))).n, effort: 2, skipped: 5 } }],
    ['wes', { type: 'item.link', item: 'SD:1', data: { to: 7 } }],
    ['nick', { type: 'rank.normalize', data: {} }],
    ['wes', { type: 'todo.done' }],
    ['nick', { type: 'backlog.order', data: {} }],
    ['wes', { type: 'item.move', item: 7, data: { column: 'Doing' } }],
    ['nick', { type: 'config.rotation', data: {} }],
    ['nick', { type: 'config.rotation', data: { order: ['wes'], shift: '2weeks', current: { analyst: 'wes', until: 'Jan 10' }, out: [] } }],
    ['nick', { type: 'config.dispatch', data: {} }],
    ['nick', { type: 'config.system', data: { id: 'zz' } }],
    ['nick', { type: 'config.routine', data: { id: 'r1', title: 'Certs', kind: 'task', every: 'week', first: '12/25/2026', leadDays: 3 } }],
    ['nick', { type: 'config.routine', data: { id: 'r2', title: 'Certs', kind: 'task', every: 'week', first: '', leadDays: 3 } }],
    ['nick', { type: 'config.timeoff', data: { id: 't1', username: 'wes', from: '', to: '2026-12-01', kind: 'pto' } }],
    ['nick', { type: 'config.sprints', data: { epoch: '2026-13-45' } }],
    ['nick', { type: 'made.up', data: { x: 1 } }],
  ];
  for (const [file, e] of bad) {
    it(`${(e as { type: string }).type} ${JSON.stringify((e as { data?: unknown }).data ?? null).slice(0, 50)}`, () => {
      const events = [ev(file, e), good(), ev('wes', { type: 'item.comment', item: 'SD:1', data: { text: 'still here' } })];
      const s = replay(defaultConfig(), snap([{ subcategory: 'Something' }, {}]), events);
      // The good changes around it still apply, and the pages that everyone opens still compute.
      expect(s.items.get('SD:1')!.owner).toBe('wes');
      expect(s.items.get('SD:1')!.comments.length).toBe(1);
      expect(() => currentDispatch(s.config, new Date(ts(0)))).not.toThrow();
      expect(() => sprintAt(s.config, new Date(ts(0)))).not.toThrow();
      for (const r of s.config.routines ?? []) expect(() => occurrences(r, '2026-01-01', '2027-01-01')).not.toThrow();
      for (const i of s.items.values()) expect(() => commStatus(s, i, new Date(ts(0)))).not.toThrow();
    });
  }
  it('an unreadable change is shown in the audit log, not hidden', () => {
    const s = replay(defaultConfig(), snap(), [ev('wes', { type: 'item.comment', data: { text: 'x' } })]);
    expect(s.audit[0].rejected).toBeTruthy();
  });
});

describe('a ticket file or settings file with wrong shapes still opens', () => {
  it('tickets with missing or wrong-typed fields', () => {
    const rows = [{ source_status: null }, { source_owner: 12345 }, { created: undefined }, { title: 9 }, null, { source: 5 }];
    const s = replay(defaultConfig(), { generatedAt: ts(0), generatedBy: 't', mode: 'csv', items: rows.map((t, i) => (t === null ? null : { source: 'SD', source_id: String(1 + i), title: `T${i}`, source_status: 'Open', created: ts(0), ...t })) } as never, []);
    expect(s.items.size).toBe(4);
    for (const i of s.items.values()) expect(() => commStatus(s, i, new Date(ts(0)))).not.toThrow();
  });
  it('items that is not a list', () => {
    expect(() => replay(defaultConfig(), { generatedAt: ts(0), items: {} } as never, [])).not.toThrow();
  });
  it('hand-edited settings: a person with no name, a rotation with no "out", a bad date', () => {
    const c = normalizeConfig({ people: [{ username: 'nick', role: 'manager' }, { username: 'newguy', role: 'analyst' }, { name: 'nobody' }], rotation: { current: { analyst: 'newguy', until: '1/10/2027' } }, timeOff: [{ id: 'x', username: 'newguy', from: 'soon', to: 'later' }], dispatch: 'none' } as never);
    expect(c.people.map((p) => p.name)).toEqual(['nick', 'newguy']);
    expect(c.rotation!.out).toEqual([]);
    expect(c.timeOff).toEqual([]);
    const s = replay(c, snap([{ source_owner: 'Somebody Else' }]), [good()]);
    expect(() => currentDispatch(s.config)).not.toThrow();
  });
});

describe('roles go by sign-in name only', () => {
  const cfg = (): HubConfig => ({ ...defaultConfig(), people: [{ username: 'nwilson', name: 'Nick', role: 'manager' }, { username: 'wes', name: 'Wes', role: 'analyst', settings: true }, { username: 'cathy', name: 'Cathy', role: 'analyst' }] } as HubConfig);
  it('a file named after the manager’s display name is not the manager', () => {
    expect(roleOf(cfg(), 'Nick')).toBeUndefined();
    const s = replay(cfg(), snap(), [good('Nick')]);
    expect(s.items.get('SD:1')!.graded).toBeFalsy();
  });
  it('a Service Desk name can’t be set to someone else’s name to borrow their role', () => {
    const s = replay(cfg(), snap(), [ev('wes', { type: 'config.person', data: { username: 'cathy', sdName: 'Nick' } }), ev('wes', { type: 'config.person', data: { username: 'cathy', sdName: 'nwilson' } })]);
    expect(s.config.people.find((p) => p.username === 'cathy')!.sdName).toBeUndefined();
  });
});

describe('time and columns', () => {
  it('time is always logged as yourself, with sane hours and a real day', () => {
    const s = replay(defaultConfig(), snap(), [
      ev('wes', { type: 'time.log', data: { user: 'cathy', bucket: 'projects', hours: 2, date: '2026-11-18' } }),
      ev('wes', { type: 'time.log', data: { bucket: 'projects', hours: 999, date: '2026-11-18' } }),
      ev('wes', { type: 'time.log', data: { bucket: 'projects', hours: 2, date: 'yesterday' } }),
    ]);
    expect(s.time.map((t) => [t.user, t.hours])).toEqual([['wes', 2]]);
  });
  it('a card can’t be moved to a column that doesn’t exist', () => {
    const s = replay(defaultConfig(), snap(), [good(), ev('wes', { type: 'item.move', item: 'SD:1', data: { column: 'Banana' } })]);
    expect(s.items.get('SD:1')!.column).not.toBe('Banana');
  });
  it('a change with a time that isn’t a time doesn’t stop the hub', () => {
    expect(() => replay(defaultConfig(), snap(), [good(), ev('wes', { type: 'item.comment', item: 'SD:1', data: { text: 'hi' } }, '31/12/2026 10:00')])).not.toThrow();
  });
});

describe('support and sprint numbers keep running', () => {
  it('someone is on support even when the rotation was last saved months ago', () => {
    const c = defaultConfig();
    expect(currentDispatch(c, new Date(2027, 5, 15, 12))?.analyst).toBeTruthy();
  });
  it('sprint numbers don’t reset when the rotation is saved in a new year', () => {
    const a = defaultConfig(); a.rotation!.current = { analyst: 'wes', until: '2026-12-27' };
    const b = defaultConfig(); b.rotation!.current = { analyst: 'cathy', until: '2027-01-24' };
    const day = new Date(2027, 0, 5, 12);
    expect(sprintAt(b, day).n).toBe(sprintAt(a, day).n);
  });
});
