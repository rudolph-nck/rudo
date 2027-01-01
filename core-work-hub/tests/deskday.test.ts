// The dispatcher's desk: the rest of the day. Every workday, never a weekend or holiday; a missed day shows once.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { agedOffer, dayList, updatesOwedToday } from '../src/model/deskday';
import { handoffFill, handoffPostText, toSaved } from '../src/model/deskhandoff';
import { occurrences, type Routine } from '../src/model/routines';
import type { HubConfig, HubEvent, HubState, Priority, TicketsSnapshot } from '../src/model/types';

// The default rotation: Trey on support Nov 17-30, 2026; Tabitha is his backup. Nov 23 is a Monday.
let n = 0;
const local = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min);
const ev = (file: string, ts: Date, e: object): SourcedEvent => ({ file, event: { id: `e${++n}`, ts: ts.toISOString(), user: file, ...e } as HubEvent });
const snapshot: TicketsSnapshot = {
  generatedAt: local(11, 1).toISOString(), generatedBy: 'test', mode: 'csv',
  items: [
    { source: 'SD', source_id: '200', title: 'Old request nobody has', source_status: 'Open', created: local(9, 1).toISOString() },
    { source: 'SD', source_id: '201', title: 'Fresh request', source_status: 'Open', created: local(11, 23).toISOString() },
    { source: 'SD', source_id: '202', title: 'P2 with an update due', source_status: 'Open', created: local(11, 19).toISOString() },
  ],
};
const grade = (item: string, priority: Priority, owner?: string, at = local(11, 19, 10)) =>
  ev('nick', at, { type: 'item.grade', item, data: { bucket: 'Support', priority, impact: 3, urgency: 3, effort: 1, system: 'ad', ...(owner ? { owner } : {}) } });
const move = (item: string, column = 'To Do', who = 'nick', at = local(11, 19, 11)) => ev(who, at, { type: 'item.move', item, data: { column } });
const base: SourcedEvent[] = [
  grade('SD:200', 'P3'), move('SD:200'),
  grade('SD:201', 'P3', undefined, local(11, 23, 10)), move('SD:201', 'To Do', 'nick', local(11, 23, 11)),
  grade('SD:202', 'P2', 'wes'), move('SD:202'),
  // The first reply went out on Thursday with the next update promised for Tuesday.
  ev('trey', local(11, 19, 12), { type: 'item.reply', item: 'SD:202', data: { via: 'email', kind: 'first', nextUpdate: '2026-11-24' } }),
];
const cfg = (patch: Partial<HubConfig> = {}, desk = true): HubConfig => ({ ...defaultConfig(), features: desk ? { desk: true } : {}, ...patch });
const state = (c: HubConfig, more: SourcedEvent[] = []): HubState => replay(c, snapshot, [...base, ...more]);
const tick = (who: string, at: Date, day: string, key: string, off = false) => ev(who, at, { type: 'desk.tick', data: { day, key, ...(off ? { off: true } : {}) } });
const row = (l: ReturnType<typeof dayList>, key: string) => l!.rows.find((r) => r.key === key)!;
const TUE = local(11, 24, 10);

describe('who gets the list, and when', () => {
  it('only with the switch on, only for whoever has the desk', () => {
    expect(dayList(state(cfg({}, false)), 'trey', TUE)).toBeUndefined();
    expect(dayList(state(cfg()), 'trey', TUE)!.rows.map((r) => r.key)).toEqual(['standup', 'runsheet', 'mail', 'aged', 'updates']);
    expect(dayList(state(cfg()), 'wes', TUE)).toBeUndefined();
    expect(dayList(state(cfg()), 'nick', TUE)).toBeUndefined();
  });
  it('every workday, never on a weekend or one of the holidays in the settings', () => {
    const s = state(cfg());
    for (const d of [23, 24, 25, 26, 27]) expect(dayList(s, 'trey', local(11, d, 10))?.day).toBe(`2026-11-${d}`);
    expect(dayList(s, 'trey', local(11, 28, 10))).toBeUndefined(); // Saturday
    expect(dayList(s, 'trey', local(11, 29, 10))).toBeUndefined(); // Sunday
    expect(dayList(state(cfg({ commStandard: { holidays: ['2026-11-26'] } })), 'trey', local(11, 26, 10))).toBeUndefined();
  });
  it('the backup gets it while covering a day off', () => {
    const s = state(cfg({ timeOff: [{ id: 'o1', username: 'trey', from: '2026-11-24', to: '2026-11-24', kind: 'pto' }] }));
    expect(dayList(s, 'tabitha', TUE)).toBeTruthy();
    expect(dayList(s, 'michael', TUE)).toBeUndefined();
  });
  it('Routine work cannot carry it: the shortest routine repeats weekly, and each due date files a ticket', () => {
    const weekly: Routine = { id: 'r', title: 'x', kind: 'task', every: 'week', first: '2026-11-23', leadDays: 0 };
    expect(occurrences(weekly, '2026-11-23', '2026-11-27')).toEqual(['2026-11-23']);
  });
});

describe('ticks itself off where the hub can tell', () => {
  it('stand-up: a check-in recorded today ticks it; otherwise it is one tap', () => {
    expect(row(dayList(state(cfg()), 'trey', TUE), 'standup')).toMatchObject({ label: 'Stand-up with Nick', done: false, tick: 'standup' });
    const s = state(cfg(), [ev('trey', local(11, 24, 9, 20), { type: 'item.standup', item: 'SD:202', data: { status: 'on-track' } })]);
    expect(row(dayList(s, 'trey', TUE), 'standup')).toMatchObject({ done: true, auto: true, hint: '1 check-in recorded' });
    expect(row(dayList(s, 'trey', TUE), 'standup').tick).toBeUndefined();
    // Yesterday's check-in doesn't count for today.
    const y = state(cfg(), [ev('trey', local(11, 23, 9, 20), { type: 'item.standup', item: 'SD:202', data: { status: 'on-track' } })]);
    expect(row(dayList(y, 'trey', TUE), 'standup').done).toBe(false);
    const t = state(cfg(), [tick('trey', TUE, '2026-11-24', 'standup')]);
    expect(row(dayList(t, 'trey', TUE), 'standup')).toMatchObject({ done: true, manual: true });
  });
  it('an aged ticket moved to Ready today ticks it; a fresh one does not', () => {
    const s0 = state(cfg());
    expect(agedOffer(s0, TUE)?.id).toBe('SD:200');
    expect(row(dayList(s0, 'trey', TUE), 'aged')).toMatchObject({ done: false, offer: { id: 'SD:200' } });
    const fresh = state(cfg(), [move('SD:201', 'Ready', 'trey', local(11, 24, 9, 30))]);
    expect(row(dayList(fresh, 'trey', TUE), 'aged').done).toBe(false);
    const aged = state(cfg(), [move('SD:200', 'Ready', 'trey', local(11, 24, 9, 30))]);
    expect(aged.items.get('SD:200')!.column).toBe('Ready');
    expect(row(dayList(aged, 'trey', TUE), 'aged')).toMatchObject({ done: true, auto: true });
  });
  it('someone covering who cannot move tickets still gets the one tap, without the offer', () => {
    const s = state(cfg({ timeOff: [{ id: 'o1', username: 'trey', from: '2026-11-24', to: '2026-11-24', kind: 'pto' }] }));
    const r = row(dayList(s, 'tabitha', TUE), 'aged');
    expect(r.offer).toBeUndefined();
    expect(r.tick).toBe('aged');
  });
  it('updates sent: ticked when nothing is owed today', () => {
    const s = state(cfg());
    expect(updatesOwedToday(s, TUE)).toBe(1);
    expect(row(dayList(s, 'trey', TUE), 'updates')).toMatchObject({ done: false, hint: '1 still owed today' });
    const sent = state(cfg(), [ev('trey', local(11, 24, 9, 40), { type: 'item.reply', item: 'SD:202', data: { via: 'email', kind: 'update', nextUpdate: '2026-11-30' } })]);
    expect(row(dayList(sent, 'trey', TUE), 'updates')).toMatchObject({ done: true, auto: true, hint: 'Nothing owed today' });
    expect(row(dayList(sent, 'trey', TUE), 'updates').tick).toBeUndefined();
  });
  it('the handoff note joins the list on the last afternoon, and ticks when it is handed over', () => {
    const c = cfg();
    expect(dayList(state(c), 'trey', local(11, 27, 11))!.rows.some((r) => r.key === 'handoff')).toBe(false);
    const fri = local(11, 27, 14);
    expect(row(dayList(state(c), 'trey', fri), 'handoff')).toMatchObject({ done: false });
    const note = toSaved(handoffFill(state(c), fri), '2026-11-30', 'tabitha');
    const s = state(c, [ev('trey', fri, { type: 'feed.post', data: { id: 'ho-1', text: handoffPostText(c, note), kind: 'headsup', handoff: note } })]);
    expect(row(dayList(s, 'trey', local(11, 27, 15)), 'handoff')).toMatchObject({ done: true });
  });
});

describe('one tap for what the hub cannot see', () => {
  it('the run sheet and the three mailbox checks are small ticks: a day and a key, no words', () => {
    const e = tick('trey', TUE, '2026-11-24', 'mail1');
    expect(Object.keys((e.event as { data: object }).data)).toEqual(['day', 'key']);
    const s = state(cfg(), [e, tick('trey', TUE, '2026-11-24', 'runsheet')]);
    const l = dayList(s, 'trey', TUE)!;
    expect(row(l, 'runsheet')).toMatchObject({ done: true, manual: true });
    expect(row(l, 'mail').slots!.map((x) => [x.key, x.done, x.later])).toEqual([['mail1', true, false], ['mail2', false, true], ['mail3', false, true]]);
    expect(row(l, 'mail').done).toBe(false);
    expect(l.done).toBe(1);
    // Midday and end of day open up as the day goes on.
    expect(row(dayList(s, 'trey', local(11, 24, 11, 30)), 'mail').slots![1].later).toBe(false);
    expect(row(dayList(s, 'trey', local(11, 24, 15, 29)), 'mail').slots![2].later).toBe(true);
    expect(row(dayList(s, 'trey', local(11, 24, 15, 30)), 'mail').slots![2].later).toBe(false);
  });
  it('tapping again unticks, pressing twice ticks once, and a tick by whoever covered counts for the day', () => {
    const c = cfg();
    const twice = state(c, [tick('trey', TUE, '2026-11-24', 'runsheet'), tick('trey', TUE, '2026-11-24', 'runsheet')]);
    expect(Object.keys(twice.deskTicks!['2026-11-24'])).toEqual(['runsheet']);
    const un = state(c, [tick('trey', TUE, '2026-11-24', 'runsheet'), tick('trey', local(11, 24, 10, 5), '2026-11-24', 'runsheet', true)]);
    expect(row(dayList(un, 'trey', local(11, 24, 10, 6)), 'runsheet').done).toBe(false);
    const cover = state(c, [tick('tabitha', local(11, 24, 12, 30), '2026-11-24', 'mail2')]);
    expect(row(dayList(cover, 'trey', local(11, 24, 13)), 'mail').slots![1].done).toBe(true);
  });
  it('a tick that does not read cleanly is ignored, and viewers cannot tick', () => {
    const s = state(cfg(), [tick('trey', TUE, 'tomorrow', 'runsheet'), tick('trey', TUE, '2026-11-24', 'lunch'), tick('matt', TUE, '2026-11-24', 'runsheet')]);
    expect(s.deskTicks).toEqual({});
    expect(s.audit.find((a) => a.file === 'matt' && a.event.type === 'desk.tick')?.rejected).toMatch(/read-only/);
  });
  it('only the last few weeks of ticks are kept', () => {
    const many: SourcedEvent[] = [];
    for (let d = 0; d < 80; d++) { const day = new Date(2026, 7, 1 + d, 10); many.push(tick('trey', day, `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`, 'runsheet')); }
    expect(Object.keys(state(cfg(), many).deskTicks!)).toHaveLength(45);
  });
});

describe('a missed day shows as missed and does not pile up', () => {
  const c = cfg();
  const mon = [tick('trey', local(11, 23, 9), '2026-11-23', 'mail1'), tick('trey', local(11, 23, 9, 5), '2026-11-23', 'runsheet')];
  it('yesterday’s gaps show as one line, and today starts empty', () => {
    const l = dayList(state(c, mon), 'trey', TUE)!;
    expect(l.missed).toEqual({ day: '2026-11-23', what: ['stand-up', 'the core mailbox at midday', 'the core mailbox at the end of the day', 'an aged ticket to Ready'] });
    expect(l.rows.filter((r) => r.done)).toHaveLength(0);
    expect(row(l, 'runsheet').done).toBe(false);
  });
  it('a whole day missed is one line about that day only: the day before it is gone', () => {
    const l = dayList(state(c, mon), 'trey', local(11, 25, 10))!; // Wednesday: nothing was ticked on Tuesday
    expect(l.missed).toEqual({ day: '2026-11-24', what: ['stand-up', 'the Core run sheet', 'the core mailbox', 'an aged ticket to Ready'] });
  });
  it('a full day leaves nothing to say', () => {
    const full = [...mon, ...['standup', 'mail2', 'mail3', 'aged'].map((k) => tick('trey', local(11, 23, 16), '2026-11-23', k))];
    expect(dayList(state(c, full), 'trey', TUE)!.missed).toBeUndefined();
  });
  it('what the hub saw yesterday counts without a tap', () => {
    const l = dayList(state(c, [...mon, ev('trey', local(11, 23, 9, 30), { type: 'item.standup', item: 'SD:202', data: { status: 'on-track' } }), move('SD:200', 'Ready', 'trey', local(11, 23, 14))]), 'trey', TUE)!;
    expect(l.missed!.what).toEqual(['the core mailbox at midday', 'the core mailbox at the end of the day']);
  });
  it('Monday looks back to Friday, or to Thursday when Friday was a holiday', () => {
    const fri = [tick('trey', local(11, 20, 9), '2026-11-20', 'mail1')];
    expect(dayList(state(c, fri), 'trey', local(11, 23, 10))!.missed!.day).toBe('2026-11-20');
    const hol = cfg({ commStandard: { holidays: ['2026-11-20'] } });
    expect(dayList(state(hol, [tick('trey', local(11, 19, 9), '2026-11-19', 'mail1')]), 'trey', local(11, 23, 10))!.missed!.day).toBe('2026-11-19');
  });
  it('the first day the list is used, nothing is called missed', () => {
    expect(dayList(state(c), 'trey', TUE)!.missed).toBeUndefined();
    expect(dayList(state(c, [tick('trey', TUE, '2026-11-24', 'mail1')]), 'trey', local(11, 24, 11))!.missed).toBeUndefined();
  });
});
