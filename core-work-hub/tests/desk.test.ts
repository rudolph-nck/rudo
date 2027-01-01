// The dispatcher's desk: the two tables (who writes; when it goes to the manager), cover, and what an older hub sees.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { decisionsFor } from '../src/model/decisions';
import { asksForMe } from '../src/model/asks';
import {
  WHO_WRITES, answerNote, canSendForOwner, deskFor, deskOn, deskQueue, escalationNote, escalationOf, escalationTimes, escalationsFor, historyLines, isDeskAsk,
  nudgeAnswersFor, nudgeDraft, nudgeNote, nudgesFor, pushFor, pushList, standing, whoWrites, type Push,
} from '../src/model/desk';
import type { HubConfig, HubEvent, HubState, Priority, TicketsSnapshot } from '../src/model/types';

// Trey is on support and tabitha is his backup. Nov 23, 2026 is a Monday.
let n = 0;
const local = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min);
const ev = (file: string, ts: Date, e: object): SourcedEvent => ({ file, event: { id: `e${++n}`, ts: ts.toISOString(), user: file, ...e } as HubEvent });
const snap = (items: Partial<TicketsSnapshot['items'][0]>[]): TicketsSnapshot => ({
  generatedAt: local(11, 1).toISOString(),
  generatedBy: 'test',
  mode: 'csv',
  items: items.map((t, i) => ({ source: 'SD', source_id: String(100 + i), title: `T${i}`, source_status: 'Open', created: local(11, 23, 9, 0).toISOString(), ...t })),
});
const grade = (ts: Date, item: string, priority: Priority, owner = 'wes') =>
  ev('nick', ts, { type: 'item.grade', item, data: { bucket: 'Support', priority, impact: 3, urgency: 3, effort: 1, system: 'ad', owner } });
const move = (ts: Date, item: string, column = 'To Do', by = 'nick') => ev(by, ts, { type: 'item.move', item, data: { column } });
const ack = (ts: Date, item: string, by = 'wes') => ev(by, ts, { type: 'item.ack', item, data: {} });
const stuck = (ts: Date, item: string, by = 'wes', until?: string) => ev(by, ts, { type: 'item.update', item, data: { wait: { on: 'vendor', ...(until ? { until } : {}) } } });
const nudge = (ts: Date, item: string, id: string, to = 'wes', by = 'trey') => ev(by, ts, { type: 'ask.add', item, data: { id, to, kind: 'help', note: nudgeNote('stuck'), nudge: { why: 'stuck' } } });
const answer = (ts: Date, item: string, id: string, a: { state: 'on' | 'stuck' | 'done'; until?: string }, by = 'wes') =>
  ev(by, ts, { type: 'ask.update', item, data: { id, status: 'done', note: answerNote(a), answer: a } });
const PINNED = [{ analyst: 'trey', backup: 'tabitha', from: '2000-01-01', to: '2099-12-31' }] as HubConfig['dispatch'];
const on = (patch: Partial<HubConfig> = {}): HubConfig => ({ ...defaultConfig(), dispatch: PINNED, ...patch, features: { dispatch: true, desk: true, ...(patch.features ?? {}) } });
const step = (s: HubState, id: string, now: Date) => pushFor(s, s.items.get(id)!, now)?.step.step;

/** A P3 of Wes's, filed and acknowledged on Monday, that he marks stuck with no date at `at`. */
const stuckP3 = (cfg: HubConfig, at: Date, more: SourcedEvent[] = [], p: Priority = 'P3') =>
  replay(cfg, snap([{ requester: 'Dana', department: 'Lending' }]), [grade(local(11, 23, 9, 5), 'SD:100', p), move(local(11, 23, 9, 5), 'SD:100'), ack(local(11, 23, 9, 10), 'SD:100'), stuck(at, 'SD:100'), ...more]);

describe('the switch', () => {
  it('the desk needs Dispatcher basics: on its own it stays off', () => {
    expect(deskOn({ ...defaultConfig(), features: { desk: true } })).toBe(false);
    expect(deskOn({ ...defaultConfig(), features: { dispatch: true } })).toBe(false);
    expect(deskOn(on())).toBe(true);
    const s = replay({ ...defaultConfig(), dispatch: PINNED, features: { desk: true } }, snap([{}]), []);
    expect(deskFor(s, 'trey', local(11, 23, 10)).on).toBe(false);
  });
  it('off: a nudge or an escalation left in the files is an ordinary help request again', () => {
    const events = [grade(local(11, 23, 9, 5), 'SD:100', 'P3'), move(local(11, 23, 9, 5), 'SD:100'), nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1')];
    const offState = replay({ ...defaultConfig(), dispatch: PINNED }, snap([{}]), events);
    const a = asksForMe(offState, 'wes')[0];
    expect(a.note).toBe(nudgeNote('stuck'));
    expect(isDeskAsk(offState.config, a)).toBe(false);
    expect(decisionsFor(offState, 'wes', 'analyst', local(11, 23, 15)).find((d) => d.key === 'asks')?.count).toBe(1);
    // On: it has its own place, so the plain help count leaves it out.
    const onState = replay(on(), snap([{}]), events);
    expect(isDeskAsk(onState.config, asksForMe(onState, 'wes')[0])).toBe(true);
    expect(decisionsFor(onState, 'wes', 'analyst', local(11, 23, 15)).find((d) => d.key === 'asks')).toBeUndefined();
  });
});

describe('who writes to the requester', () => {
  it('the table: the dispatcher on a P1 or P2; on a P3 or P4 the dispatcher when filing, then the owner', () => {
    for (const p of ['P1', 'P2'] as Priority[]) expect(WHO_WRITES[p]).toEqual({ first: 'dispatcher', update: 'dispatcher', finish: 'dispatcher' });
    for (const p of ['P3', 'P4'] as Priority[]) expect(WHO_WRITES[p]).toEqual({ first: 'dispatcher', update: 'owner', finish: 'owner' });
  });
  const build = (p: Priority, cfg = on()) => replay(cfg, snap([{ requester: 'Dana' }]), [grade(local(11, 23, 9, 5), 'SD:100', p), move(local(11, 23, 9, 5), 'SD:100')]);
  const now = local(11, 23, 10);
  it('names the person: Trey on a P1 (every hour) and a P2 (every business day)', () => {
    const p1 = build('P1');
    expect(whoWrites(p1, p1.items.get('SD:100')!, 'first', now)).toMatchObject({ role: 'dispatcher', who: 'trey' });
    expect(whoWrites(p1, p1.items.get('SD:100')!, 'update', now)).toMatchObject({ role: 'dispatcher', who: 'trey', every: 'every hour' });
    expect(whoWrites(p1, p1.items.get('SD:100')!, 'finish', now)).toMatchObject({ role: 'dispatcher', who: 'trey' });
    const p2 = build('P2');
    expect(whoWrites(p2, p2.items.get('SD:100')!, 'update', now)).toMatchObject({ role: 'dispatcher', who: 'trey', every: 'every business day' });
    expect(whoWrites(p2, p2.items.get('SD:100')!, 'finish', now)).toMatchObject({ role: 'dispatcher', who: 'trey' });
  });
  it('a P3 or P4: Trey writes when filing, Wes writes the updates and the finish', () => {
    for (const p of ['P3', 'P4'] as Priority[]) {
      const s = build(p);
      const i = s.items.get('SD:100')!;
      expect(whoWrites(s, i, 'first', now)).toMatchObject({ role: 'dispatcher', who: 'trey' });
      expect(whoWrites(s, i, 'update', now)).toMatchObject({ role: 'owner', who: 'wes' });
      expect(whoWrites(s, i, 'update', now).standIn).toBeUndefined();
      expect(whoWrites(s, i, 'finish', now)).toMatchObject({ role: 'owner', who: 'wes' });
    }
  });
  it('the owner is off: the dispatcher stands in on a P3, and says so', () => {
    const s = build('P3', on({ timeOff: [{ id: 'o', username: 'wes', from: '2026-11-23', to: '2026-11-23', kind: 'pto' }] }));
    expect(whoWrites(s, s.items.get('SD:100')!, 'update', now)).toMatchObject({ role: 'owner', who: 'trey', standIn: true });
  });
  it('the backup covering lunch is the dispatcher for that hour', () => {
    const s = build('P2');
    s.away = { trey: { until: local(11, 23, 13).toISOString(), kind: 'lunch' } };
    expect(whoWrites(s, s.items.get('SD:100')!, 'update', local(11, 23, 12, 30))).toMatchObject({ role: 'dispatcher', who: 'tabitha' });
    expect(whoWrites(s, s.items.get('SD:100')!, 'update', local(11, 23, 13, 5))).toMatchObject({ role: 'dispatcher', who: 'trey' });
  });
  it('a missed P3 or P4 update can be sent by the dispatcher from the owner’s last answer; a P1 or P2 is theirs anyway', () => {
    const late = { kind: 'update', lateMinutes: 30 } as never;
    const due = { kind: 'update', lateMinutes: 0 } as never;
    const s3 = build('P3'); const s1 = build('P1');
    expect(canSendForOwner(s3.items.get('SD:100')!, late)).toBe(true);
    expect(canSendForOwner(s3.items.get('SD:100')!, due)).toBe(false);
    expect(canSendForOwner(s1.items.get('SD:100')!, late)).toBe(false);
  });
});

describe('when it goes to the manager: by time since it was missed', () => {
  it('the times. P1: call at 15 business minutes, the manager at 30. P2 to P4: again the next morning, the manager one business day on', () => {
    const cfg = on();
    const p1 = escalationTimes(cfg, 'P1', local(11, 23, 10));
    expect(p1.callAt).toEqual(local(11, 23, 10, 15));
    expect(p1.managerAt).toEqual(local(11, 23, 10, 30));
    for (const p of ['P2', 'P3', 'P4'] as Priority[]) {
      const t = escalationTimes(cfg, p, local(11, 23, 14));
      expect(t.againAt).toEqual(local(11, 24, 8, 30));
      expect(t.managerAt).toEqual(local(11, 24, 14));
      expect(t.callAt).toBeUndefined();
    }
  });
  it('a P1 missed near closing: the minutes carry over to the next morning', () => {
    const t = escalationTimes(on(), 'P1', local(11, 23, 17, 20)); // closes 5:30
    expect(t.callAt).toEqual(local(11, 24, 8, 35));
    expect(t.managerAt).toEqual(local(11, 24, 8, 50));
  });
  it('the late start on a Thursday: the next morning starts at 10:00', () => {
    const t = escalationTimes(on(), 'P3', local(11, 25, 16)); // missed Wednesday 4:00 PM
    expect(t.againAt).toEqual(local(11, 26, 10, 0));
    expect(t.managerAt.getDate()).toBe(26);
    expect(t.managerAt.getTime()).toBeGreaterThanOrEqual(local(11, 26, 10).getTime());
    // A P1 missed before Thursday opens counts from 10:00.
    expect(escalationTimes(on(), 'P1', local(11, 26, 8, 40)).managerAt).toEqual(local(11, 26, 10, 30));
  });
  it('a holiday does not count', () => {
    const cfg = on({ commStandard: { holidays: ['2026-11-26'] } as HubConfig['commStandard'] });
    const t = escalationTimes(cfg, 'P2', local(11, 25, 16));
    expect(t.againAt).toEqual(local(11, 27, 8, 30)); // Thursday is the holiday: Friday morning
    expect(t.managerAt).toEqual(local(11, 27, 16));
    // And a weekend: missed Friday afternoon, again Monday morning.
    expect(escalationTimes(on(), 'P4', local(11, 27, 15)).againAt).toEqual(local(11, 30, 8, 30));
  });

  it('P3: nudge the same day, again the next morning, the manager one business day after it was missed', () => {
    const at = local(11, 23, 14);
    expect(step(stuckP3(on(), at), 'SD:100', local(11, 23, 14, 5))).toBe('nudge');
    const one = [nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1')];
    expect(step(stuckP3(on(), at, one), 'SD:100', local(11, 23, 16))).toBe('nudged');
    expect(step(stuckP3(on(), at, one), 'SD:100', local(11, 24, 8, 29))).toBe('nudged');
    expect(step(stuckP3(on(), at, one), 'SD:100', local(11, 24, 8, 31))).toBe('again');
    const two = [...one, nudge(local(11, 24, 9), 'SD:100', 'ng-2')];
    expect(step(stuckP3(on(), at, two), 'SD:100', local(11, 24, 11))).toBe('nudged');
    expect(step(stuckP3(on(), at, two), 'SD:100', local(11, 24, 13, 59))).toBe('nudged');
    expect(step(stuckP3(on(), at, two), 'SD:100', local(11, 24, 14, 1))).toBe('manager');
  });
  it('the number of nudges changes nothing: five on Monday is still Monday, none by Tuesday afternoon is still the manager', () => {
    const at = local(11, 23, 14);
    const five = [1, 2, 3, 4, 5].map((k) => nudge(local(11, 23, 14, 10 + k), 'SD:100', `ng-${k}`));
    expect(step(stuckP3(on(), at, five), 'SD:100', local(11, 23, 17))).toBe('nudged');
    expect(step(stuckP3(on(), at), 'SD:100', local(11, 24, 14, 1))).toBe('manager');
  });
  it('P1 with no Got it: nudge at once, call the owner at 15 minutes, the manager at 30', () => {
    const build = (more: SourcedEvent[] = []) => replay(on(), snap([{ requester: 'Dana' }]), [grade(local(11, 23, 10), 'SD:100', 'P1'), move(local(11, 23, 10), 'SD:100'), ...more]);
    expect(step(build(), 'SD:100', local(11, 23, 10, 1))).toBe('nudge');
    const one = [nudge(local(11, 23, 10, 2), 'SD:100', 'ng-1')];
    expect(step(build(one), 'SD:100', local(11, 23, 10, 14))).toBe('nudged');
    expect(step(build(one), 'SD:100', local(11, 23, 10, 16))).toBe('call');
    expect(step(build(), 'SD:100', local(11, 23, 10, 16))).toBe('call'); // by the time, nudged or not
    expect(step(build(one), 'SD:100', local(11, 23, 10, 31))).toBe('manager');
    // Got it: nothing to push for that.
    expect(pushFor(build([ack(local(11, 23, 10, 5), 'SD:100')]), build([ack(local(11, 23, 10, 5), 'SD:100')]).items.get('SD:100')!, local(11, 23, 10, 20))?.why).not.toBe('gotit');
  });
  it('a P3 with no Got it is only missed at the end of the day it was handed over', () => {
    const s = replay(on(), snap([{ requester: 'Dana' }]), [grade(local(11, 23, 10), 'SD:100', 'P3'), move(local(11, 23, 10), 'SD:100')]);
    expect(pushList(s, local(11, 23, 16)).filter((p) => p.why === 'gotit')).toHaveLength(0);
    const p = pushFor(s, s.items.get('SD:100')!, local(11, 24, 9))!;
    expect(p.why).toBe('gotit');
    expect(p.missed).toEqual(local(11, 23, 17, 30));
    // One business day after Monday's close is Tuesday's close, which is the same moment of business time as Wednesday's opening.
    expect(p.step.managerAt).toEqual(local(11, 25, 8, 30));
    expect(step(s, 'SD:100', local(11, 24, 17))).not.toBe('manager');
    expect(step(s, 'SD:100', local(11, 25, 8, 31))).toBe('manager');
  });
  it('the owner is off: nobody to nudge. A P3 keeps its day; a P1 goes to the manager at once', () => {
    const offTue = on({ timeOff: [{ id: 'o', username: 'wes', from: '2026-11-24', to: '2026-11-24', kind: 'pto' }] });
    const s = stuckP3(offTue, local(11, 23, 16, 30));
    expect(step(s, 'SD:100', local(11, 23, 16, 40))).toBe('nudge'); // Monday: he is in
    const tue = pushFor(s, s.items.get('SD:100')!, local(11, 24, 9))!;
    expect(tue.step.step).toBe('off');
    expect(tue.step.ownerOff).toBe(true);
    expect(tue.step.managerAt).toEqual(local(11, 24, 16, 30)); // the same time as if he were in
    expect(step(s, 'SD:100', local(11, 24, 16, 31))).toBe('manager');
    const p1 = replay(offTue, snap([{ requester: 'Dana' }]), [grade(local(11, 24, 10), 'SD:100', 'P1'), move(local(11, 24, 10), 'SD:100')]);
    expect(step(p1, 'SD:100', local(11, 24, 10, 1))).toBe('manager');
  });
  it('a nudge answered with a date stops the count until that date, then it starts again from there', () => {
    const at = local(11, 23, 14);
    const answered = [nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1'), answer(local(11, 23, 15), 'SD:100', 'ng-1', { state: 'stuck', until: '2026-11-25' })];
    const s = stuckP3(on(), at, answered);
    const tue = pushFor(s, s.items.get('SD:100')!, local(11, 24, 14, 30))!; // past the one business day
    expect(tue.step).toMatchObject({ step: 'hold', heldUntil: '2026-11-25' });
    expect(step(s, 'SD:100', local(11, 25, 17))).toBe('hold'); // Wednesday, still held
    const thu = pushFor(s, s.items.get('SD:100')!, local(11, 26, 10, 5))!;
    expect(thu.step.step).toBe('nudge'); // the date has passed: nudge the same day
    expect(thu.missed).toEqual(local(11, 25, 17, 30));
    expect(thu.step.managerAt!.getTime()).toBeGreaterThan(local(11, 26, 10, 5).getTime());
    // It holds whether or not the requester has been told since.
    const told = stuckP3(on(), at, [...answered, ev('trey', local(11, 23, 15, 5), { type: 'item.reply', item: 'SD:100', data: { via: 'hub', kind: 'update', nextUpdate: '2026-11-25' } })]);
    expect(step(told, 'SD:100', local(11, 24, 14, 30))).toBe('hold');
  });
  it('Escalate now: the manager has it, the history goes with it, and their answer starts the count again', () => {
    const at = local(11, 23, 14);
    const nudges = [nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1'), answer(local(11, 23, 14, 40), 'SD:100', 'ng-1', { state: 'on' }), nudge(local(11, 24, 9), 'SD:100', 'ng-2')];
    const before = stuckP3(on(), at, nudges);
    const now = local(11, 24, 9, 30);
    const p = pushFor(before, before.items.get('SD:100')!, now) as Push;
    const e = escalationOf(before, p, now);
    expect(e).toMatchObject({ need: 'push', why: 'stuck', owner: 'wes', early: true, missed: p.missed!.toISOString() });
    expect(e.nudges).toHaveLength(2);
    expect(e.nudges![0]).toMatchObject({ by: 'trey', answer: { state: 'on' } });
    expect(e.nudges![1].answer).toBeUndefined();
    const lines = historyLines(before, e, now).map((l) => l.what);
    expect(lines).toEqual(expect.arrayContaining(['Trey nudged Wes', 'Wes answered: On it', 'No answer to the last nudge']));
    // Only times, people and states travel: nothing the requester wrote, and no ticket text.
    const sent = JSON.stringify({ note: escalationNote(before, e), escalation: e });
    expect(sent).not.toMatch(/T0|Dana|Lending/);

    const esc = ev('trey', now, { type: 'ask.add', item: 'SD:100', data: { id: 'es-1', to: 'nick', kind: 'help', note: escalationNote(before, e), escalation: { ...e, text: 'should be dropped' } } });
    const after = stuckP3(on(), at, [...nudges, esc]);
    expect(escalationsFor(after, 'nick')).toHaveLength(1);
    expect(escalationsFor(after, 'nick')[0].escalation).not.toHaveProperty('text');
    expect(step(after, 'SD:100', local(11, 24, 15))).toBe('escalated');
    const top = decisionsFor(after, 'nick', 'manager', local(11, 24, 15));
    expect(top[0]).toMatchObject({ key: 'desk-esc', count: 1, urgent: true, view: 'mine', param: 'escalations' });
    expect(top.find((d) => d.key === 'asks')).toBeUndefined();

    const replied = stuckP3(on(), at, [...nudges, esc, ev('nick', local(11, 24, 15, 30), { type: 'ask.update', item: 'SD:100', data: { id: 'es-1', status: 'done', note: 'I called the vendor.' } })]);
    expect(escalationsFor(replied, 'nick')).toHaveLength(0);
    const again = pushFor(replied, replied.items.get('SD:100')!, local(11, 24, 15, 40))!;
    expect(again.missed).toEqual(local(11, 24, 15, 30));
    expect(again.step.step).toBe('nudged'); // the second nudge is still waiting for Wes
    expect(again.step.managerAt).toEqual(local(11, 25, 15, 30));
    expect(deskQueue(replied, 'trey', local(11, 24, 15, 40)).some((q) => q.card === 'reply' && q.ask?.reply === 'I called the vendor.')).toBe(true);
    expect(deskQueue(replied, 'trey', local(11, 24, 15, 40), { seen: ['es-1'] }).some((q) => q.card === 'reply')).toBe(false);
  });
});

describe('nudges and their answers', () => {
  const at = local(11, 23, 14);
  it('a nudge is the owner’s to answer once; the answer comes back to the desk until the requester is told', () => {
    const asked = stuckP3(on(), at, [nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1')]);
    expect(nudgesFor(asked, 'wes').map((x) => x.ask.id)).toEqual(['ng-1']);
    expect(nudgesFor(asked, 'trey')).toHaveLength(0);
    expect(nudgeAnswersFor(asked, 'trey', local(11, 23, 14, 30))).toHaveLength(0);

    const a = answer(local(11, 23, 15), 'SD:100', 'ng-1', { state: 'on', until: '2026-11-24' });
    const back = stuckP3(on(), at, [nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1'), a]);
    expect(nudgesFor(back, 'wes')).toHaveLength(0);
    const r = nudgeAnswersFor(back, 'trey', local(11, 23, 15, 5));
    expect(r).toHaveLength(1);
    expect(r[0].answer).toMatchObject({ state: 'on', until: '2026-11-24' });
    expect(deskQueue(back, 'trey', local(11, 23, 15, 5)).map((q) => q.card)).toContain('answer');
    // The draft is made from the answer. It is only a draft: nothing in the files says it was sent.
    const draft = nudgeDraft(back, back.items.get('SD:100')!, r[0].answer, 'wes', 'trey', local(11, 23, 15, 5));
    expect(draft).toContain('Hello Dana');
    expect(draft).toContain('#100');
    expect(draft).toContain('Wes');
    expect(draft).toMatch(/by Tuesday, November 24/);
    expect(back.items.get('SD:100')!.commLog ?? []).toHaveLength(0);

    // Pressed twice, or sent from two windows: the second answer changes nothing the first didn't.
    const twice = stuckP3(on(), at, [nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1'), a, answer(local(11, 23, 15, 0), 'SD:100', 'ng-1', { state: 'on', until: '2026-11-24' })]);
    expect(nudgeAnswersFor(twice, 'trey', local(11, 23, 15, 5))).toHaveLength(1);

    const told = stuckP3(on(), at, [nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1'), a, ev('trey', local(11, 23, 15, 10), { type: 'item.reply', item: 'SD:100', data: { via: 'hub', kind: 'update', nextUpdate: '2026-11-24' } })]);
    expect(nudgeAnswersFor(told, 'trey', local(11, 23, 15, 15))).toHaveLength(0);
  });
  it('only the owner can answer, and a dispatcher can’t nudge themselves', () => {
    const s = stuckP3(on(), at, [nudge(local(11, 23, 14, 10), 'SD:100', 'ng-1'), answer(local(11, 23, 15), 'SD:100', 'ng-1', { state: 'done' }, 'cathy'), nudge(local(11, 23, 14, 12), 'SD:100', 'ng-self', 'trey', 'trey')]);
    expect(nudgesFor(s, 'wes')).toHaveLength(1);
    expect(nudgesFor(s, 'trey')).toHaveLength(0);
  });
  it('what an older hub sees: a plain help request with a plain line, and fields that don’t read cleanly are dropped', () => {
    const odd = ev('trey', local(11, 23, 14, 10), { type: 'ask.add', item: 'SD:100', data: { id: 'x-1', to: 'wes', kind: 'help', note: 'hello', nudge: { why: 'shout', missed: 'soon' }, escalation: 'nope' } });
    const s = stuckP3(on(), at, [odd, ev('wes', local(11, 23, 15), { type: 'ask.update', item: 'SD:100', data: { id: 'x-1', status: 'on-it', answer: { state: 'on' } } })]);
    const a = asksForMe(s, 'wes')[0];
    expect(a).toMatchObject({ id: 'x-1', kind: 'help', note: 'hello', status: 'on-it' });
    expect(a.nudge).toBeUndefined();
    expect(a.escalation).toBeUndefined();
    expect(a.answer).toBeUndefined(); // an answer only means something on a nudge
    expect(nudgeNote('update')).toMatch(/^Dispatch is asking/);
    expect(answerNote({ state: 'stuck', until: '2026-11-25' })).toBe('Stuck. Next news Wednesday, November 25.');
    expect(answerNote({ state: 'done', until: '2026-11-25' })).toBe('Done.');
  });
});

describe('cover: the backup has the desk while the dispatcher is at lunch', () => {
  const at = local(11, 23, 11);
  const events = [nudge(local(11, 23, 11, 10), 'SD:100', 'ng-1'), answer(local(11, 23, 12, 10), 'SD:100', 'ng-1', { state: 'on', until: '2026-11-24' })];
  it('My work opens on the desk for the backup during lunch, and not after', () => {
    const s = stuckP3(on(), at, events);
    const noon = local(11, 23, 12, 30);
    expect(deskFor(s, 'tabitha', noon)).toMatchObject({ on: false });
    s.away = { trey: { until: local(11, 23, 13).toISOString(), kind: 'lunch' } };
    expect(deskFor(s, 'tabitha', noon)).toMatchObject({ on: true, covering: true, dispatcher: 'trey', analyst: 'tabitha' });
    expect(deskFor(s, 'trey', noon)).toMatchObject({ on: true, covering: false }); // it is still his desk when he is back
    expect(deskFor(s, 'wes', noon).on).toBe(false);
    // The answer to Trey's nudge comes to whoever has the desk.
    expect(nudgeAnswersFor(s, 'tabitha', noon).map((r) => r.ask.id)).toEqual(['ng-1']);
    expect(deskQueue(s, 'tabitha', noon).map((q) => q.card)).toContain('answer');
    expect(deskFor(s, 'tabitha', local(11, 23, 13, 1)).on).toBe(false);
    expect(nudgeAnswersFor(s, 'tabitha', local(11, 23, 13, 1))).toHaveLength(0);
    expect(nudgeAnswersFor(s, 'trey', local(11, 23, 13, 1))).toHaveLength(1);
  });
  it('the dispatcher is off for the day: the backup has the desk all day', () => {
    const s = stuckP3(on({ timeOff: [{ id: 'o', username: 'trey', from: '2026-11-23', to: '2026-11-23', kind: 'pto' }] }), at);
    expect(deskFor(s, 'tabitha', local(11, 23, 10))).toMatchObject({ on: true, covering: true });
  });
});

describe('the desk plays one thing at a time, in order', () => {
  it('P1s, messages from owners, new work, answers that came back, pushes, requests for help', () => {
    const s = replay(on(), snap([
      { requester: 'Dana', title: 'Stuck one' }, // 100: stuck, answered
      { requester: 'Eli', title: 'New one' }, // 101: in Intake
      { requester: 'Fay', title: 'Relay one' }, // 102: the owner's line to pass on
      { requester: 'Gus', title: 'Push one' }, // 103: stuck, nothing done yet
      { requester: 'Hal', title: 'Help one' }, // 104
      { requester: 'Ivy', title: 'Everything is down for all members', source_priority: 'Urgent' }, // 105: a P1 to file
    ]), [
      ...['SD:100', 'SD:102', 'SD:103', 'SD:104'].flatMap((id) => [grade(local(11, 23, 9, 5), id, id === 'SD:102' ? 'P2' : 'P3'), move(local(11, 23, 9, 5), id), ack(local(11, 23, 9, 6), id)]),
      stuck(local(11, 23, 10), 'SD:100'), nudge(local(11, 23, 10, 5), 'SD:100', 'ng-1'), answer(local(11, 23, 10, 30), 'SD:100', 'ng-1', { state: 'on', until: '2026-11-24' }),
      ev('wes', local(11, 23, 10, 40), { type: 'ask.add', item: 'SD:102', data: { id: 'rl-1', to: 'trey', kind: 'help', note: 'Stuck, please tell the requester: waiting on the vendor', relay: { what: 'stuck', on: 'vendor' } } }),
      stuck(local(11, 23, 10, 50), 'SD:103'),
      ev('cathy', local(11, 23, 10, 55), { type: 'ask.add', item: 'SD:104', data: { id: 'hp-1', to: 'trey', kind: 'help', note: 'Can you look?' } }),
    ]);
    const q = deskQueue(s, 'trey', local(11, 23, 11));
    const cards = q.filter((e) => ['SD:100', 'SD:101', 'SD:102', 'SD:103', 'SD:104', 'SD:105'].includes(e.item.id)).map((e) => `${e.kind}:${e.item.id}`);
    expect(cards.indexOf('relay:SD:102')).toBeLessThan(cards.indexOf('new:SD:101'));
    expect(cards.indexOf('new:SD:101')).toBeLessThan(cards.indexOf('answer:SD:100'));
    expect(cards.indexOf('answer:SD:100')).toBeLessThan(cards.indexOf('push:SD:103'));
    expect(cards.indexOf('push:SD:103')).toBeLessThan(cards.indexOf('help:SD:104'));
    expect(q[0].kind).toBe('p1');
    // The answered one is an answer to pass on, not a second push.
    expect(q.filter((e) => e.item.id === 'SD:100').map((e) => e.card)).toEqual(['answer']);
  });
});

describe('where everything stands', () => {
  const s = replay(on(), snap([{ title: 'Doing one' }, { title: 'Waiting one' }]), [
    grade(local(11, 23, 9, 5), 'SD:100', 'P3', 'wes'), move(local(11, 23, 9, 5), 'SD:100'), ack(local(11, 23, 9, 6), 'SD:100'), move(local(11, 23, 9, 30), 'SD:100', 'Doing', 'wes'),
    grade(local(11, 23, 9, 5), 'SD:101', 'P3', 'cathy'), move(local(11, 23, 9, 5), 'SD:101'), stuck(local(11, 23, 10), 'SD:101', 'cathy', '2026-11-25'),
  ]);
  const now = local(11, 23, 11);
  const seen = new Date(now.getTime() - 30_000).toISOString();
  const line = (list: ReturnType<typeof standing>, u: string) => list.find((p) => p.user === u)!;
  it('with the player on: the item and one word from presence, and a stuck one names whom it waits on', () => {
    const list = standing(s, { wes: { activity: 'active', seen, item: 'SD:100', state: 'on' }, cathy: { activity: 'active', seen, item: 'SD:101', state: 'stuck' }, michael: { activity: 'active', seen, item: 'SD:100', state: 'paused' }, noelle: { activity: 'active', seen } }, now, { player: true });
    expect(line(list, 'wes')).toMatchObject({ status: 'on', label: 'On it' });
    expect(line(list, 'wes').item?.id).toBe('SD:100');
    expect(line(list, 'cathy').label).toBe('Stuck on a vendor, look again Wednesday, November 25');
    expect(line(list, 'michael').label).toBe('Paused'); // never why, never for how long
    expect(line(list, 'noelle')).toMatchObject({ status: 'between', label: 'Between tasks' });
    expect(JSON.stringify(list)).not.toMatch(/minute|lunch|break/i);
  });
  it('offline or off shows as that, not as an old status', () => {
    const old = new Date(now.getTime() - 20 * 60_000).toISOString();
    const cfg = on({ timeOff: [{ id: 'o', username: 'cathy', from: '2026-11-23', to: '2026-11-23', kind: 'pto' }] });
    const st = { ...s, config: cfg };
    const list = standing(st, { wes: { activity: 'active', seen: old, item: 'SD:100', state: 'on' }, cathy: { activity: 'active', seen, item: 'SD:101', state: 'stuck' } }, now, { player: true });
    expect(line(list, 'wes')).toMatchObject({ status: 'offline', label: 'Offline' });
    expect(line(list, 'wes').item).toBeUndefined();
    expect(line(list, 'cathy')).toMatchObject({ status: 'off', label: 'Off today' });
    expect(line(list, 'tabitha').status).toBe('offline'); // no presence file at all
  });
  it('with the player off: from Doing and Waiting', () => {
    const list = standing(s, { wes: { activity: 'active', seen }, cathy: { activity: 'active', seen }, michael: { activity: 'active', seen } }, now, { player: false });
    expect(line(list, 'wes')).toMatchObject({ status: 'on', label: 'On it' });
    expect(line(list, 'wes').item?.id).toBe('SD:100');
    expect(line(list, 'cathy').status).toBe('stuck');
    expect(line(list, 'cathy').label).toMatch(/^Stuck on a vendor/);
    expect(line(list, 'michael')).toMatchObject({ status: 'between', label: 'Nothing in progress' });
    // Cathy was handed hers and hasn't pressed Got it: the desk shows it.
    expect(line(list, 'cathy').unseen.map((i) => i.id)).toEqual(['SD:101']);
    expect(line(list, 'wes').unseen).toHaveLength(0);
  });
});
