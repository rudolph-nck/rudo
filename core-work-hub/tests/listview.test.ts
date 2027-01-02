// List view with the timer, and how long interruptions took. Fixed dates only; all made-up people and tickets.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { isOn, PIECES, STARTS_OFF } from '../src/model/features';
import { playerView } from '../src/model/player';
import { barMode, fmtHm, interruptionTime, listSections, parseWorkView, rowMinutes, whereTodayWent, workViewKey, type BarFacts } from '../src/model/listview';
import { canSeeInterruptTime, interruptTime } from '../src/model/interrupts';
import type { HubEvent, TicketsSnapshot } from '../src/model/types';

const local = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min);
const NOW = local(11, 18, 14); // a Wednesday afternoon
const DAY = '2026-11-18';
let n = 0;
const t = (title: string) => ({ source: 'SD' as const, source_id: String(8000 + ++n), title, source_status: 'Open', source_owner: 'Wes', created: local(11, 16).toISOString() });
let seq = 0;
const ev = (user: string, e: Record<string, unknown>, at = new Date(local(11, 18, 8, 30).getTime() + ++seq * 1000)): { event: HubEvent; file: string } => ({ event: { id: `e${++seq}`, ts: at.toISOString(), user, ...e } as HubEvent, file: user });
const grade = (item: string, priority = 'P3', bucket = 'Support') => ev('nick', { type: 'item.grade', item, data: { bucket, priority, impact: 3, urgency: 3, effort: 2, owner: 'wes' } });
const move = (user: string, item: string, column: string) => ev(user, { type: 'item.move', item, data: { column } });
const ack = (item: string) => ev('wes', { type: 'item.ack', item, data: {} });
const logTime = (user: string, bucket: string, hours: number, date = DAY, item?: string) => ev(user, { type: 'time.log', ...(item ? { item } : {}), data: { bucket, hours, date } });
const intr = (user: string, id: string, kind = 'phone', at = local(11, 18, 10)) => ev(user, { type: 'interrupt.log', data: { kind, id } }, at);
const remark = (user: string, id: string, data: Record<string, unknown>, at = local(11, 18, 10, 30)) => ev(user, { type: 'interrupt.note', data: { id, ...data } }, at);
const took = (file: string, id: string, minutes: unknown, extra: Record<string, unknown> = {}) => ev(file, { type: 'interrupt.note', data: { id, minutes, ...extra } }, local(11, 18, 11));

type Ids = { a: string; b: string; c: string };
function world(more: ReturnType<typeof ev>[] | ((ids: Ids) => ReturnType<typeof ev>[]) = []) {
  const a = t('Mailbox over quota'), b = t('Scanner offline'), c = t('Keyboard swap');
  const snap: TicketsSnapshot = { generatedAt: local(11, 18, 8).toISOString(), generatedBy: 't', mode: 'csv', items: [a, b, c] };
  const id = (x: { source_id: string }) => `SD:${x.source_id}`;
  const events = [
    grade(id(a)), move('nick', id(a), 'To Do'), move('wes', id(a), 'Doing'), ack(id(a)),
    grade(id(b)), move('nick', id(b), 'To Do'), ack(id(b)),
    grade(id(c), 'P4'), move('nick', id(c), 'To Do'), ack(id(c)),
    ev('nick', { type: 'item.create', item: 'hub-proj', data: { source: 'Hub', title: 'Move the file shares', bucket: 'Project', owner: 'wes' } }),
  ];
  events.push(...(typeof more === 'function' ? more({ a: id(a), b: id(b), c: id(c) }) : more));
  return { state: replay(defaultConfig(), snap, events), a: id(a), b: id(b), c: id(c) };
}

describe('the switch and the choice', () => {
  it('is a piece that starts off and says it needs the player', () => {
    const p = PIECES.find((x) => x.key === 'listView');
    expect(p?.label).toBe('List view with the timer');
    expect(p?.what).toMatch(/Needs the player/);
    expect(STARTS_OFF).toContain('listView');
    expect(isOn(defaultConfig(), 'listView')).toBe(false);
  });
  it('remembers only "list"; anything else is the player', () => {
    expect(workViewKey('wes')).toBe('cwh.mywork.view.wes');
    expect(parseWorkView('list')).toBe('list');
    for (const raw of ['player', '', null, undefined, 'LIST', '{"a":1}', 7]) expect(parseWorkView(raw)).toBe('player');
  });
});

describe('the clock bar', () => {
  const base: BarFacts = { current: 'A', started: true, takeover: false, elapsed: 0 };
  it('says timing only when the clock is on the current item', () => {
    expect(barMode({ ...base, running: 'A' })).toBe('timing');
    expect(barMode({ ...base, running: 'B' })).toBe('other');
    expect(barMode({ ...base, current: undefined, running: 'B' })).toBe('other');
  });
  it('is idle when nothing was started, and after opening the hub on work already in progress', () => {
    expect(barMode({ started: false, takeover: false, elapsed: 0 })).toBe('idle');
    expect(barMode(base)).toBe('idle');
    expect(barMode({ ...base, pin: 'A' })).toBe('idle'); // chosen on an earlier day, no time on it today
    expect(barMode({ ...base, started: false })).toBe('idle');
  });
  it('is paused after a pause with or without a reason, and when the hub stopped it', () => {
    expect(barMode({ ...base, interrupted: 'A' })).toBe('paused');
    expect(barMode({ ...base, stopped: 'A' })).toBe('paused');
    expect(barMode({ ...base, pin: 'A', elapsed: 1000 })).toBe('paused');
    expect(barMode({ ...base, interrupted: 'B' })).toBe('idle'); // a pause on something else
  });
  it('shows a takeover that has not been started', () => {
    expect(barMode({ ...base, started: false, takeover: true })).toBe('urgent');
  });
});

describe('sections', () => {
  it('uses the player’s own queue: in progress, then up next in its order', () => {
    const { state, a, b, c } = world();
    const v = playerView(state, 'wes', NOW);
    const s = listSections(v);
    expect(s.doing.map((x) => x.item.id)).toEqual([a]);
    expect(s.next.map((x) => x.item.id)).toEqual(v.upNext.map((x) => x.item.id));
    expect(s.next.map((x) => x.item.id)).toEqual(expect.arrayContaining([b, c]));
    // Every item the player would show is in exactly one section.
    const all = [...s.doing, ...s.next].map((x) => x.item.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual([v.current!, ...v.also, ...v.upNext].map((x) => x.item.id).sort());
  });
  it('keeps In progress in one order whichever item the clock is on', () => {
    const { state, a, b } = world((ids) => [move('wes', ids.b, 'Doing')]);
    const one = listSections(playerView(state, 'wes', NOW, { pin: a }));
    const two = listSections(playerView(state, 'wes', NOW, { pin: b }));
    expect(playerView(state, 'wes', NOW, { pin: a }).current!.item.id).toBe(a);
    expect(playerView(state, 'wes', NOW, { pin: b }).current!.item.id).toBe(b);
    expect(one.doing.length).toBe(2);
    expect(one.doing.map((x) => x.item.id)).toEqual(two.doing.map((x) => x.item.id));
  });
  it('puts a current item that has not been started at the top of Up next', () => {
    const { state, a } = world((ids) => [move('wes', ids.a, 'To Do')]);
    const v = playerView(state, 'wes', NOW);
    expect(v.started).toBe(false);
    const s = listSections(v);
    expect(s.doing).toEqual([]);
    expect(s.next[0].item.id).toBe(v.current!.item.id);
    expect(a).toBeTruthy();
  });
});

describe('where today went', () => {
  it('adds logged time and the clock, each in the hub’s own bucket', () => {
    const { state, a } = world((ids) => [
      logTime('wes', 'owner_tickets', 0.5, DAY, ids.a), logTime('wes', 'projects', 1), logTime('wes', 'dispatch', 0.25),
      logTime('wes', 'projects', 2, '2026-11-17'), // another day
      logTime('cathy', 'projects', 3), // someone else
    ]);
    const s = whereTodayWent(state, 'wes', DAY, { [a]: 12 * 60000, 'hub-proj': 20 * 60000 + 30000, gone: 0 }, false);
    const by = Object.fromEntries(s.rows.map((r) => [r.key, r.minutes]));
    expect(by).toEqual({ owner_tickets: 42, projects: 81, maintenance: 0, dispatch: 15 });
    expect(s.rows.map((r) => r.label)).toEqual(['Owner tickets', 'Projects', 'Maintenance', 'Dispatch']);
    expect(s.logged).toBe(105);
    expect(s.onClock).toBe(32);
    expect(s.total).toBe(138);
  });
  it('always shows the three everyday buckets, and nothing for an empty day', () => {
    const { state } = world();
    const s = whereTodayWent(state, 'wes', DAY, {}, false);
    expect(s.rows.map((r) => r.key)).toEqual(['owner_tickets', 'projects', 'maintenance']);
    expect(s.total).toBe(0);
    expect(s.interruptions).toEqual({ count: 0, timed: 0, minutes: 0 });
  });
  it('counts today’s interruptions, and minutes only for the ones that were timed', () => {
    const { state } = world([
      intr('wes', 'i1'), took('wes', 'i1', 6), intr('wes', 'i2', 'teams'), intr('wes', 'i3', 'email'), took('wes', 'i3', 14),
      intr('wes', 'i0', 'phone', local(11, 17, 10)), took('wes', 'i0', 30), // yesterday
      intr('cathy', 'c1'), took('cathy', 'c1', 50),
    ]);
    expect(whereTodayWent(state, 'wes', DAY, {}, false).interruptions).toEqual({ count: 3, timed: 2, minutes: 20 });
  });
  it('row time is logged minutes plus whole minutes on the clock', () => {
    const { state, a } = world((ids) => [logTime('wes', 'owner_tickets', 0.25, DAY, ids.a)]);
    expect(rowMinutes(state, 'wes', a, DAY, 59_000)).toBe(15);
    expect(rowMinutes(state, 'wes', a, DAY, 12 * 60000 + 59_000)).toBe(27);
    expect(rowMinutes(state, 'wes', a, '2026-11-17', 0)).toBe(0);
    expect(fmtHm(27)).toBe('0h 27m');
    expect(fmtHm(125)).toBe('2h 05m');
  });
});

describe('how long an interruption took: replay', () => {
  const minutesOf = (extra: ReturnType<typeof ev>[], id = 'i1') => world(extra).state.interrupts!.find((x) => x.id === id)?.minutes;
  it('old-shape events still read: a count with no minutes, and a remark', () => {
    const { state } = world([intr('wes', 'i1'), remark('wes', 'i1', { dept: 'Lending', note: 'rate sheet' })]);
    const x = state.interrupts!.find((y) => y.id === 'i1')!;
    expect(x).toMatchObject({ user: 'wes', kind: 'phone', dept: 'Lending', note: 'rate sheet' });
    expect(x.minutes).toBeUndefined();
    expect(world([ev('wes', { type: 'interrupt.log', data: { kind: 'walkup' } })]).state.interrupts).toHaveLength(1); // no id at all
  });
  it('saves whole minutes from 1 to 480, last write wins', () => {
    expect(minutesOf([intr('wes', 'i1'), took('wes', 'i1', 6)])).toBe(6);
    expect(minutesOf([intr('wes', 'i1'), took('wes', 'i1', 1)])).toBe(1);
    expect(minutesOf([intr('wes', 'i1'), took('wes', 'i1', 480)])).toBe(480);
    expect(minutesOf([intr('wes', 'i1'), took('wes', 'i1', 6), took('wes', 'i1', 9)])).toBe(9);
  });
  it('ignores bad values, and keeps an earlier good one', () => {
    for (const bad of [0, -3, 481, 2.5, '12', null, NaN, true, {}]) {
      expect(minutesOf([intr('wes', 'i1'), took('wes', 'i1', bad)])).toBeUndefined();
      expect(minutesOf([intr('wes', 'i1'), took('wes', 'i1', 7), took('wes', 'i1', bad)])).toBe(7);
    }
  });
  it('ignores someone else’s id, even the manager’s', () => {
    expect(minutesOf([intr('wes', 'i1'), took('cathy', 'i1', 12)])).toBeUndefined();
    expect(minutesOf([intr('wes', 'i1'), took('nick', 'i1', 12)])).toBeUndefined();
    expect(minutesOf([took('wes', 'nope', 12), intr('wes', 'i1')])).toBeUndefined();
  });
  it('leaves the remark alone, and a later remark leaves the minutes alone', () => {
    const said = remark('wes', 'i1', { dept: 'Lending', note: 'rate sheet' });
    const a = world([intr('wes', 'i1'), said, took('wes', 'i1', 6)]).state.interrupts![0];
    expect(a).toMatchObject({ dept: 'Lending', note: 'rate sheet', minutes: 6 });
    const b = world([intr('wes', 'i1'), took('wes', 'i1', 6), remark('wes', 'i1', { who: 'cathy' }, local(11, 18, 11, 30))]).state.interrupts![0];
    expect(b).toMatchObject({ who: 'cathy', minutes: 6 });
    expect(b.dept).toBeUndefined();
    // A bad value with a different remark on it changes nothing at all.
    const c = world([intr('wes', 'i1'), said, took('wes', 'i1', 999, { dept: 'Other' })]).state.interrupts![0];
    expect(c).toMatchObject({ dept: 'Lending', note: 'rate sheet' });
    expect(c.minutes).toBeUndefined();
  });
});

describe('how long an interruption took: what is saved', () => {
  const { state } = world([intr('wes', 'i1'), remark('wes', 'i1', { dept: 'Lending', note: 'rate sheet' }), intr('cathy', 'c1')]);
  const mine = state.interrupts!;
  const paused = { id: 'i1', item: 'A' };
  it('saves whole minutes and repeats the remark, so an older open tab keeps it', () => {
    expect(interruptionTime(mine, 'wes', paused, 'A', 'phone', 6 * 60000 + 20000)).toEqual({ type: 'interrupt.note', data: { id: 'i1', minutes: 6, dept: 'Lending', note: 'rate sheet' } });
  });
  it('saves nothing for a break, an urgent ticket or a pause with no reason', () => {
    for (const why of ['break', 'urgent', undefined] as const) expect(interruptionTime(mine, 'wes', paused, 'A', why, 600000)).toBeUndefined();
  });
  it('saves nothing rather than a guess', () => {
    expect(interruptionTime(mine, 'wes', paused, 'A', 'teams', 20000)).toBeUndefined(); // under half a minute
    expect(interruptionTime(mine, 'wes', paused, 'A', 'teams', 481 * 60000)).toBeUndefined(); // longer than a working day
    expect(interruptionTime(mine, 'wes', paused, 'A', 'teams', NaN)).toBeUndefined();
    expect(interruptionTime(mine, 'wes', undefined, 'A', 'teams', 600000)).toBeUndefined(); // nothing was tallied
    expect(interruptionTime(mine, 'wes', paused, 'B', 'teams', 600000)).toBeUndefined(); // the pause was on another item
    expect(interruptionTime(mine, 'wes', { id: 'c1', item: 'A' }, 'A', 'teams', 600000)).toBeUndefined(); // not my interruption
    expect(interruptionTime(mine, 'wes', { id: 'gone', item: 'A' }, 'A', 'teams', 600000)).toBeUndefined();
  });
});

describe('how long interruptions took: who sees it', () => {
  const { state } = world([
    intr('wes', 'i1'), took('wes', 'i1', 6), intr('wes', 'i2', 'teams'), intr('wes', 'i3', 'teams'), took('wes', 'i3', 14),
    intr('cathy', 'c1', 'walkup'), took('cathy', 'c1', 50), intr('trey', 't1', 'email'),
    intr('wes', 'old', 'phone', local(8, 3, 10)), took('wes', 'old', 200), // before the period
  ]);
  it('the manager sees everyone, most time first', () => {
    const rows = interruptTime(state, 'nick', '30d', NOW);
    expect(rows.map((r) => [r.user, r.minutes, r.timed, r.count])).toEqual([['cathy', 50, 1, 1], ['wes', 20, 2, 3], ['trey', 0, 0, 1]]);
    expect(rows[1].byKind).toEqual({ teams: 14, walkup: 0, phone: 6, email: 0 });
  });
  it('a person sees only their own row', () => {
    expect(interruptTime(state, 'wes', '30d', NOW).map((r) => r.user)).toEqual(['wes']);
    expect(interruptTime(state, 'cathy', '30d', NOW).map((r) => [r.user, r.minutes])).toEqual([['cathy', 50]]);
    expect(interruptTime(state, 'noelle', '30d', NOW)).toEqual([]);
  });
  it('a leadership viewer and someone not on the hub see nobody’s', () => {
    expect(interruptTime(state, 'matt', '30d', NOW)).toEqual([]);
    expect(interruptTime(state, 'stranger', '30d', NOW)).toEqual([]);
    expect(canSeeInterruptTime(state, 'matt', 'wes')).toBe(false);
    expect(canSeeInterruptTime(state, 'nick', 'wes')).toBe(true);
    expect(canSeeInterruptTime(state, 'wes', 'wes')).toBe(true);
    expect(canSeeInterruptTime(state, 'wes', 'cathy')).toBe(false);
  });
});
