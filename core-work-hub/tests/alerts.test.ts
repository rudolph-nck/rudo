// Alerts that reach people: who hears about what, once only, grouped, held during Focus / Do not disturb except a
// P1, and never with a requester's name or a ticket's title in the words.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { currentDispatch } from '../src/model/logic';
import { alertChoice, alertsFor, markAsked, planAlerts, readSeen, saveSeen, setAlertChoice, shouldAsk, type AlertItem, type AlertStore, type DeskFeeds } from '../src/model/alerts';
import * as desk from '../src/model/desk';
import type { HubEvent, SourceTicket, TicketsSnapshot } from '../src/model/types';

const now = new Date();
let k = 0;
const ev = (file: string, e: Record<string, unknown>): SourcedEvent => ({ file, event: { ...e, id: `al${++k}`, ts: new Date(now.getTime() - 600e3 + k * 1000).toISOString(), user: file } as HubEvent });
const REQUESTER = 'Pat Requester';
const tk = (id: string): SourceTicket => ({ source: 'SD', source_id: id, source_rid: `16043300000${id.padStart(7, '0')}`, title: `Payroll export for ${REQUESTER} ${id}`, source_status: 'Open', created: now.toISOString(), requester: REQUESTER, source_url: `https://sd.example/${id}` } as SourceTicket);
const snap = (items: SourceTicket[]): TicketsSnapshot => ({ generatedAt: now.toISOString(), generatedBy: 't', mode: 'api', items } as TicketsSnapshot);
const grade = (item: string, priority: string, owner?: string) => ({ type: 'item.grade', item, data: { bucket: 'Support', priority, impact: 4, urgency: 4, effort: 2, owner } });

function setup() {
  const cfg = defaultConfig();
  const sup = currentDispatch(cfg)!.analyst;
  const [a, b] = ['trey', 'tabitha', 'michael', 'wes', 'noelle'].filter((u) => u !== sup);
  const tickets = ['100', '200', '300', '400'].map(tk);
  const base = replay(cfg, snap(tickets), []);
  const id = (n: string) => [...base.items.values()].find((i) => i.source_id === n)!.id;
  const boss = cfg.people.find((p) => p.role === 'manager')!.username;
  const state = (events: SourcedEvent[]) => replay(cfg, snap(tickets), events);
  return { cfg, sup, a, b, boss, id, state };
}
/** Filed the way the hub does it: graded, then out of Intake. */
const file = (by: string, item: string, priority: string, owner: string): SourcedEvent[] => [ev(by, grade(item, priority, owner)), ev(by, { type: 'item.move', item, data: { column: 'To Do' } })];
const kinds = (l: AlertItem[]) => l.map((x) => x.kind);
const store = (): AlertStore & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, getItem: (key) => m.get(key) ?? null, setItem: (key, v) => void m.set(key, v) }; };
const on = { on: true, hold: false };

describe('who gets an alert', () => {
  it('mentioned, asked for help, handed or assigned something', () => {
    const { a, b, boss, id, state } = setup();
    const s = state([
      ...file(boss, id('100'), 'P3', a), // assigned to a by the manager
      ...file(boss, id('200'), 'P3', b),
      ev(b, { type: 'item.handoff', item: id('200'), data: { to: a, where: 'Half done', next: 'Restart it' } }),
      ...file(boss, id('300'), 'P4', b),
      ev(b, { type: 'ask.add', item: id('300'), data: { id: 'k1', to: a, kind: 'help', note: `${REQUESTER} keeps calling` } }),
      ev(b, { type: 'item.comment', item: id('300'), data: { text: `@${a} can you look? ${REQUESTER} is waiting` } }),
    ]);
    const mine = alertsFor(s, a, now);
    expect(kinds(mine).sort()).toEqual(['ask', 'assign', 'handoff', 'mention']);
    expect(mine.find((x) => x.kind === 'handoff')!.item).toBe(id('200'));
    expect(mine.find((x) => x.kind === 'assign')!.text).toBe('#100 was assigned to you.');
    // Nobody else hears about a's things, and b's own comment and ask don't come back to b.
    expect(alertsFor(s, b, now).filter((x) => x.kind !== 'assign')).toEqual([]);
  });
  it('taking work yourself is not an alert, and Got it ends the assignment one', () => {
    const { a, boss, id, state } = setup();
    expect(alertsFor(state(file(a, id('100'), 'P3', a)), a, now)).toEqual([]);
    const filed = file(boss, id('100'), 'P3', a);
    expect(kinds(alertsFor(state(filed), a, now))).toEqual(['assign']);
    expect(alertsFor(state([...filed, ev(a, { type: 'item.ack', item: id('100'), data: {} })]), a, now)).toEqual([]);
  });
  it('the words carry the ticket number and plain words, never the requester or the title', () => {
    const { a, b, sup, boss, id, state } = setup();
    const s = state([
      ...file(boss, id('100'), 'P1', a),
      ...file(boss, id('200'), 'P3', b),
      ev(b, { type: 'item.handoff', item: id('200'), data: { to: a, where: `${REQUESTER} called twice`, next: 'Call back' } }),
      ev(b, { type: 'ask.add', item: id('300'), data: { id: 'k1', to: a, kind: 'review', note: `${REQUESTER} keeps calling` } }),
      ev(b, { type: 'item.comment', item: id('300'), data: { text: `@${a} ${REQUESTER} is waiting` } }),
      ev(b, { type: 'feed.post', data: { id: 'f1', text: `@${a} about ${REQUESTER}` } }),
    ]);
    const desk: DeskFeeds = { escalationsFor: () => [{ id: 'x1', item: id('400') }], nudgeAnswersFor: () => [{ id: 'x2', item: id('400'), by: a }], nudgesFor: () => [{ id: 'x3', item: id('100') }] };
    const all = [a, sup, boss].flatMap((u) => alertsFor(s, u, now, desk));
    expect(all.length).toBeGreaterThan(6);
    const plan = planAlerts(all, [], on);
    for (const text of [...all.map((x) => x.text), plan.raise!.title, ...plan.raise!.body.split('\n')]) {
      expect(text).not.toMatch(/Pat|Requester|Payroll/);
      expect(text.length).toBeLessThan(90);
    }
    expect(all.every((x) => /#\d+|team room/.test(x.text))).toBe(true);
  });
  it('a P1 coming in reaches whoever is on support, and its owner, once each', () => {
    const { a, b, sup, boss, id, state } = setup();
    const filed = file(boss, id('100'), 'P1', a);
    const s = state(filed);
    const forSup = alertsFor(s, sup, now);
    expect(forSup.map((x) => [x.kind, x.p1, x.item])).toEqual([['takeover', true, id('100')]]);
    expect(forSup[0].text).toBe('A P1 came in: #100. You’re on support, so the updates are yours.');
    expect(alertsFor(s, a, now).filter((x) => x.p1).map((x) => x.kind)).toEqual(['takeover']);
    expect(alertsFor(s, b, now)).toEqual([]);
    // Once support has acknowledged the takeover, the same P1 is not announced a second time as "came in".
    const acked = state([...filed, ev(sup, { type: 'priority.ack', data: { alert: s.alerts![0].id, as: 'support' } })]);
    expect(kinds(alertsFor(acked, sup, now))).toEqual(['p1']);
    const p1 = planAlerts(forSup, [], on);
    expect(planAlerts(alertsFor(acked, sup, now), p1.seen, on).raise).toBeUndefined();
  });
  it('the backup covering lunch gets the P1, not the dispatcher who stepped away', () => {
    const { cfg, a, sup, boss, id, state } = setup();
    const backup = currentDispatch(cfg)!.backup!;
    const s = state([ev(sup, { type: 'away.set', data: { until: new Date(now.getTime() + 30 * 60000).toISOString(), kind: 'lunch' } }), ...file(boss, id('100'), 'P1', a === backup ? 'wes' : a)]);
    expect(alertsFor(s, backup, now).some((x) => x.p1 && x.item === id('100'))).toBe(true);
    expect(alertsFor(s, sup, now).some((x) => x.item === id('100'))).toBe(false);
  });
  it('a nudge answered goes to support, an escalation to the manager, and a nudge alerts its owner only on a P1', () => {
    const { a, b, sup, boss, id, state } = setup();
    const s = state([...file(boss, id('100'), 'P1', a), ev(a, { type: 'item.ack', item: id('100'), data: {} }), ...file(boss, id('200'), 'P3', a), ev(a, { type: 'item.ack', item: id('200'), data: {} })]);
    const desk: DeskFeeds = {
      nudgesFor: (_s, u) => (u === a ? [{ id: 'n1', item: id('100') }, { id: 'n2', item: id('200') }] : []),
      nudgeAnswersFor: (_s, u) => (u === sup ? [{ nudge: { id: 'n2', item: id('200'), owner: a }, answer: { by: a, ts: now.toISOString() } }] : []),
      escalationsFor: (_s, u) => (u === boss ? [{ id: 'e1', item: s.items.get(id('200')) }] : []),
    };
    expect(alertsFor(s, a, now, desk).filter((x) => x.kind === 'nudge').map((x) => [x.item, x.p1])).toEqual([[id('100'), true]]);
    const ans = alertsFor(s, sup, now, desk).filter((x) => x.kind === 'answer');
    expect(ans.map((x) => x.item)).toEqual([id('200')]);
    expect(ans[0].text).toMatch(/answered your nudge on #200\.$/);
    expect(alertsFor(s, boss, now, desk).filter((x) => x.kind === 'escalation').map((x) => [x.item, x.text])).toEqual([[id('200'), '#200 was escalated to you.']]);
    expect(alertsFor(s, b, now, desk)).toEqual([]);
    // The desk not in the build, or throwing, never breaks the other alerts.
    expect(() => alertsFor(s, boss, now, { escalationsFor: () => { throw new Error('x'); } })).not.toThrow();
    expect(alertsFor(s, sup, now).filter((x) => x.kind === 'answer')).toEqual([]);
  });
});

describe('with the dispatcher’s desk in the build', () => {
  it('a real nudge, its answer and an escalation reach the right people, and a nudge is not announced as a request for help', () => {
    const { a, b, sup, boss, id, state } = setup();
    const filed = [...file(boss, id('100'), 'P1', a), ev(a, { type: 'item.ack', item: id('100'), data: {} }), ...file(boss, id('200'), 'P3', a), ev(a, { type: 'item.ack', item: id('200'), data: {} }), ...file(boss, id('300'), 'P3', b), ev(b, { type: 'item.ack', item: id('300'), data: {} })];
    const nudged = [...filed,
      ev(sup, { type: 'ask.add', item: id('100'), data: { id: 'nu1', to: a, kind: 'help', nudge: { why: 'update' } } }),
      ev(sup, { type: 'ask.add', item: id('200'), data: { id: 'nu2', to: a, kind: 'help', nudge: { why: 'update' } } }),
      ev(sup, { type: 'ask.add', item: id('300'), data: { id: 'es1', to: boss, kind: 'help', escalation: { why: 'stuck', owner: b, early: true } } }),
    ];
    const s1 = state(nudged);
    expect(desk.nudgesFor(s1, a)).toHaveLength(2);
    // The owner: only the P1 nudge is an alert, and neither nudge reads as "asked for help".
    const forOwner = alertsFor(s1, a, now, desk).filter((x) => x.kind === 'nudge' || x.kind === 'ask');
    expect(forOwner.map((x) => [x.kind, x.item, x.p1])).toEqual([['nudge', id('100'), true]]);
    // The manager: the escalation, once, as an escalation.
    const forBoss = alertsFor(s1, boss, now, desk).filter((x) => x.kind === 'escalation' || x.kind === 'ask');
    expect(forBoss.map((x) => [x.kind, x.item, x.text])).toEqual([['escalation', id('300'), '#300 was escalated to you.']]);
    expect(alertsFor(s1, boss, now).filter((x) => x.kind === 'escalation')).toHaveLength(1); // also without the desk's lists
    // An escalation to the dispatcher (help getting an answer) reaches them the same way.
    const toDesk = state([...filed, ev(b, { type: 'ask.add', item: id('300'), data: { id: 'es2', to: sup, kind: 'help', escalation: { why: 'stuck', owner: b } } })]);
    expect(alertsFor(toDesk, sup, now, desk).filter((x) => x.kind === 'escalation' || x.kind === 'ask').map((x) => [x.kind, x.item])).toEqual([['escalation', id('300')]]);
    // The owner answers: whoever is on support hears, once; a second answer is news again.
    const answered = [...nudged, ev(a, { type: 'ask.update', item: id('200'), data: { id: 'nu2', status: 'done', answer: { state: 'on' } } })];
    const s2 = state(answered);
    const ans = alertsFor(s2, sup, now, desk).filter((x) => x.kind === 'answer');
    expect(ans.map((x) => [x.item, x.p1])).toEqual([[id('200'), false]]);
    expect(ans[0].text).toMatch(/^\w+ answered your nudge on #200\.$/);
    expect(alertsFor(s2, a, now, desk).some((x) => x.kind === 'answer')).toBe(false);
    expect(alertsFor(s2, b, now, desk).some((x) => x.kind === 'answer')).toBe(false);
    const told = planAlerts(ans, [], on);
    expect(told.raise!.keys).toEqual([ans[0].key]);
    expect(planAlerts(alertsFor(s2, sup, now, desk).filter((x) => x.kind === 'answer'), told.seen, on).raise).toBeUndefined();
  });
});

describe('once only, grouped, held', () => {
  const one = (key: string, p1 = false, kind: AlertItem['kind'] = 'ask'): AlertItem => ({ key, kind, item: key, text: `Line ${key}.`, p1 });
  it('raises each thing once', () => {
    const first = planAlerts([one('a')], [], on);
    expect(first.raise).toMatchObject({ title: 'Line a.', item: 'a', keys: ['a'] });
    const again = planAlerts([one('a')], first.seen, on);
    expect(again.raise).toBeUndefined();
    const more = planAlerts([one('a'), one('b')], again.seen, on);
    expect(more.raise!.keys).toEqual(['b']);
    expect(planAlerts([one('a'), one('b')], more.seen, on).raise).toBeUndefined();
  });
  it('the first look on a computer takes what is already there as known', () => {
    const p = planAlerts([one('a'), one('b', true)], undefined, on);
    expect(p.raise).toBeUndefined();
    expect(planAlerts([one('a'), one('b', true), one('c')], p.seen, on).raise!.keys).toEqual(['c']);
  });
  it('with the switch off nothing is raised and nothing piles up for later', () => {
    const off = planAlerts([one('a'), one('p', true)], [], { on: false, hold: false });
    expect(off.raise).toBeUndefined();
    expect(planAlerts([one('a'), one('p', true)], off.seen, on).raise).toBeUndefined();
  });
  it('several at once are grouped into one, and a click opens the first', () => {
    const p = planAlerts(['a', 'b', 'c', 'd', 'e', 'f'].map((x) => one(x)), [], on);
    expect(p.raise!.title).toBe('6 things need you in the hub');
    expect(p.raise!.body.split('\n')).toEqual(['Line a.', 'Line b.', 'Line c.', 'Line d.', 'and 2 more']);
    expect(p.raise!.item).toBe('a');
    expect(p.raise!.keys).toHaveLength(6);
    expect(p.raise!.sticky).toBe(false);
    const withP1 = planAlerts([one('p', true, 'p1'), one('a'), one('b')], [], on);
    expect(withP1.raise).toMatchObject({ title: 'A P1 and 2 more in the hub', sticky: true, item: 'p' });
  });
  it('Focus and Do not disturb hold them until after, then they come as one', () => {
    const held = planAlerts([one('a'), one('b')], [], { on: true, hold: true });
    expect(held.raise).toBeUndefined();
    expect(held.held).toEqual(['a', 'b']);
    const still = planAlerts([one('a'), one('b'), one('c')], held.seen, { on: true, hold: true });
    expect(still.raise).toBeUndefined();
    const after = planAlerts([one('a'), one('b'), one('c')], still.seen, on);
    expect(after.raise!.title).toBe('3 things need you in the hub');
    expect(planAlerts([one('a'), one('b'), one('c')], after.seen, on).raise).toBeUndefined();
  });
  it('a P1 gets through Focus, alone, and is not repeated afterwards', () => {
    const during = planAlerts([one('p', true, 'p1'), one('a')], [], { on: true, hold: true });
    expect(during.raise).toMatchObject({ title: 'Line p.', keys: ['p'], sticky: true });
    expect(during.held).toEqual(['a']);
    const after = planAlerts([one('p', true, 'p1'), one('a')], during.seen, on);
    expect(after.raise!.keys).toEqual(['a']);
  });
  it('a real Focus block: the hand-off waits, the P1 takeover does not', () => {
    const { a, b, boss, id, state } = setup();
    const focus = ev(a, { type: 'focus.set', data: { until: new Date(now.getTime() + 3600e3).toISOString() } });
    const s = state([focus, ...file(boss, id('200'), 'P3', b), ev(b, { type: 'item.handoff', item: id('200'), data: { to: a, where: 'x', next: 'y' } }), ...file(boss, id('100'), 'P1', a)]);
    const hold = !!s.focus?.[a] && new Date(s.focus[a]) > now;
    expect(hold).toBe(true);
    const p = planAlerts(alertsFor(s, a, now), [], { on: true, hold });
    expect(p.raise!.title).toMatch(/^P1 takes priority: #100\./);
    expect(p.held).toHaveLength(1);
    expect(planAlerts(alertsFor(s, a, now), p.seen, on).raise!.title).toMatch(/handed #200 to you\.$/);
  });
  it('an assignment that left and came back is told again; anything else stays told', () => {
    const p = planAlerts([{ ...one('as|1'), kind: 'assign' }, one('m|1')], [], on);
    const gone = planAlerts([one('m|1')], p.seen, on);
    expect(planAlerts([{ ...one('as|1'), kind: 'assign' }, one('m|1')], gone.seen, on).raise!.keys).toEqual(['as|1']);
  });
});

describe('the person’s switch', () => {
  it('asks once, and not when they already opted in before or the browser blocks it', () => {
    const s = store();
    expect(shouldAsk(s, 'wes', 'default')).toBe(true);
    expect(shouldAsk(s, 'wes', 'denied')).toBe(false);
    expect(shouldAsk(s, 'wes', undefined)).toBe(false);
    markAsked(s, 'wes');
    expect(shouldAsk(s, 'wes', 'default')).toBe(false);
    expect(shouldAsk(s, 'trey', 'default')).toBe(true); // each person is asked for themselves
    const old = store();
    old.setItem('cwh.alerts', '1'); // opted in on the Notifications page before this piece
    expect(shouldAsk(old, 'wes', 'granted')).toBe(false);
    expect(alertChoice(old, 'wes')).toBe(true);
  });
  it('one switch, per person, which also answers the question', () => {
    const s = store();
    expect(alertChoice(s, 'wes')).toBeUndefined();
    setAlertChoice(s, 'wes', true);
    expect(alertChoice(s, 'wes')).toBe(true);
    expect(s.getItem('cwh.alerts')).toBe('1'); // the old opt-in follows, so switching the piece off keeps their choice
    expect(alertChoice(s, 'trey')).toBeUndefined(); // someone else at the same browser decides for themselves
    expect(shouldAsk(s, 'trey', 'granted')).toBe(true);
    setAlertChoice(s, 'wes', false);
    expect(alertChoice(s, 'wes')).toBe(false);
    expect(shouldAsk(s, 'wes', 'default')).toBe(false);
  });
  it('remembers what was told, and a first look is told apart from an empty list', () => {
    const s = store();
    expect(readSeen(s, 'wes')).toBeUndefined();
    saveSeen(s, 'wes', []);
    expect(readSeen(s, 'wes')).toEqual([]);
    saveSeen(s, 'wes', ['a', 'b']);
    expect(readSeen(s, 'wes')).toEqual(['a', 'b']);
    expect(readSeen(s, 'trey')).toBeUndefined();
  });
});
