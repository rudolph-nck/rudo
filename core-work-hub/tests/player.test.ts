// The player: which item is on, what comes next, and what Done / Stuck do. All made-up people and tickets.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { describeEvent } from '../src/components/describe';
import {
  canAutoStart, doneKind, doneMessage, hoursOf, isStuck, lookAgainChoices, matchWaitStatus, minutesToday, nextAfter, NO_CLOCK, offerTicket, playerView,
  relayMessage, relayTo, relaysFor, roundMinutes, stuckMessage, tallyKind, taskDoneMessage, timeBucketFor, topReady,
  artFor,
} from '../src/model/player';
import type { HubConfig, HubEvent, TicketsSnapshot } from '../src/model/types';

const local = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min);
const NOW = local(11, 20, 10); // a Friday
const cfgWith = (support?: string): HubConfig => {
  const c = defaultConfig();
  c.people.forEach((p) => { p.sdName = `${p.name} X`; });
  c.rotation = { ...c.rotation!, shift: 'week', current: { analyst: support ?? 'trey', until: '2026-11-22' } };
  c.serviceDesk = { ...(c.serviceDesk ?? {}), statuses: ['Open', 'In Progress', 'Waiting for requester', 'Waiting for vendor', 'Waiting on another team', 'On Hold', 'Closed'] };
  return c;
};
let n = 0;
const t = (o: Partial<TicketsSnapshot['items'][0]>) => ({ source: 'SD' as const, source_id: String(7000 + ++n), title: `T${n}`, source_status: 'Open', source_owner: 'Wes X', created: local(11, 18).toISOString(), ...o });
const snapOf = (items: ReturnType<typeof t>[]): TicketsSnapshot => ({ generatedAt: local(11, 20, 8).toISOString(), generatedBy: 't', mode: 'csv', items });
let seq = 0;
const ev = (user: string, e: Record<string, unknown>, at = new Date(local(11, 20, 8, 30).getTime() + ++seq * 1000)): { event: HubEvent; file: string } => ({ event: { id: `e${seq}`, ts: at.toISOString(), user, ...e } as HubEvent, file: user });
const grade = (item: string, priority: string, bucket = 'Support', owner = 'wes') => ev('nick', { type: 'item.grade', item, data: { bucket, priority, impact: 3, urgency: 3, effort: 2, owner } });
const move = (user: string, item: string, column: string) => ev(user, { type: 'item.move', item, data: { column } });
const ack = (user: string, item: string) => ev(user, { type: 'item.ack', item, data: {} });
const hub = (item: string, title: string, extra: Record<string, unknown> = {}) => ev('nick', { type: 'item.create', item, data: { source: 'Hub', title, ...extra } });

/** Wes with one ticket in Doing and two waiting in To Do (a P3 and a P4), all acknowledged. */
function basic(extra: ReturnType<typeof ev>[] = [], cfg = cfgWith(), more: ReturnType<typeof t>[] = []) {
  const a = t({ title: 'Mailbox over quota' }), b = t({ title: 'Scanner offline' }), c = t({ title: 'Keyboard swap' });
  const id = (x: { source_id: string }) => `SD:${x.source_id}`;
  const events = [
    grade(id(a), 'P3'), move('nick', id(a), 'To Do'), move('wes', id(a), 'Doing'), ack('wes', id(a)),
    grade(id(b), 'P3'), move('nick', id(b), 'To Do'), ack('wes', id(b)),
    grade(id(c), 'P4'), move('nick', id(c), 'To Do'), ack('wes', id(c)),
    ...extra,
  ];
  return { state: replay(cfg, snapOf([a, b, c, ...more]), events), a: id(a), b: id(b), c: id(c) };
}

describe('which item is on, and what comes next', () => {
  it('plays what is in Doing, with the rest in the hub’s own order', () => {
    const { state, a, b, c } = basic();
    const v = playerView(state, 'wes', NOW);
    expect(v.card).toBe('item');
    expect(v.current?.item.id).toBe(a);
    expect(v.started).toBe(true);
    expect(v.upNext.map((x) => x.item.id)).toEqual([b, c]);
    expect(nextAfter(v)?.item.id).toBe(b);
    expect(v.takeover).toBe(false);
  });

  it('a P1 waiting takes over from the item that is on, once', () => {
    const p1 = t({ title: 'Branch can’t log in' });
    const id = `SD:${p1.source_id}`;
    const { state, a } = basic([grade(id, 'P1'), move('nick', id, 'To Do'), ack('wes', id)], cfgWith(), [p1]);
    const v = playerView(state, 'wes', NOW, { pin: a });
    expect(v.card).toBe('takeover');
    expect(v.current?.item.id).toBe(id);
    expect(v.takeover).toBe(true);
    expect(v.also.map((x) => x.item.id)).toEqual([a]); // the other one waits, still in progress
    // After it has taken over, switching back on purpose stands.
    const back = playerView(state, 'wes', NOW, { pin: a, tookOver: [id] });
    expect(back.current?.item.id).toBe(a);
    expect(back.takeover).toBe(false);
  });

  it('a forced priority takes over the same way', () => {
    const { state, a, c } = basic();
    const forced = replay(cfgWith(), state.snapshot, [...state.audit.map((x) => ({ event: x.event, file: x.file })), ev('nick', { type: 'item.expedite', item: c, data: { reason: 'Exam Monday', by: 'nick', ts: NOW.toISOString() } })]);
    const v = playerView(forced, 'wes', NOW, { pin: a });
    expect(forced.items.get(c)?.expedite).toBeTruthy();
    expect(v.current?.item.id).toBe(c);
    expect(v.takeover).toBe(true);
  });

  it('with the limit full, the next one is the other item in progress, and nothing new starts by itself', () => {
    const { state, a, b, c } = basic();
    const full = replay(cfgWith(), state.snapshot, [...state.audit.map((x) => ({ event: x.event, file: x.file })), move('wes', b, 'Doing')]);
    const v = playerView(full, 'wes', NOW, { pin: a });
    expect(v.free).toBe(0);
    expect(v.also.map((x) => x.item.id)).toEqual([b]);
    expect(nextAfter(v)?.item.id).toBe(b);
    expect(canAutoStart(full, v.also[0], 'wes')).toBe(true); // already in Doing
    expect(v.upNext.map((x) => x.item.id)).toEqual([c]);
    expect(canAutoStart(full, v.upNext[0], 'wes')).toBe(false); // would break the limit: it waits behind Start
  });

  it('on a support shift: new tickets to file come first, and projects without a hard deadline do not play', () => {
    const fresh = t({ title: 'New request', source_owner: undefined });
    const { state, b } = basic([
      hub('proj-soft', 'Room refresh'), grade('proj-soft', 'P2', 'Project'), move('nick', 'proj-soft', 'To Do'), ack('wes', 'proj-soft'),
      hub('proj-hard', 'Archive move', { due_by: '2026-12-15' }), grade('proj-hard', 'P2', 'Project'), move('nick', 'proj-hard', 'To Do'), ack('wes', 'proj-hard'),
    ], cfgWith('wes'), [fresh]);
    const v = playerView(state, 'wes', NOW);
    expect(v.onSupport).toBe(true);
    expect(v.intake).toBe(1);
    expect(v.card).toBe('intake');
    const ids = [v.current, ...v.also, ...v.upNext].map((x) => x?.item.id);
    expect(ids).toContain('proj-hard');
    expect(ids).not.toContain('proj-soft');
    expect(v.held.map((x) => x.item.id)).toEqual(['proj-soft']);
    expect(ids).toContain(b);
    // Put off at this count: the item plays. More arriving brings the card back.
    expect(playerView(state, 'wes', NOW, { intakeSeen: 1 }).card).toBe('item');
    // Someone who is mid-item isn't pulled off it: the card waits until they're between tasks.
    expect(playerView(state, 'wes', NOW, { pin: v.current!.item.id }).card).toBe('item');
    // Off support, both projects play and Intake isn't theirs.
    const off = playerView(replay(cfgWith('trey'), state.snapshot, state.audit.map((x) => ({ event: x.event, file: x.file }))), 'wes', NOW);
    expect(off.intake).toBe(0);
    expect([off.current, ...off.upNext].map((x) => x?.item.id)).toContain('proj-soft');
  });

  it('all waiting: nothing plays, it says so, and offers the top card from Ready', () => {
    const w1 = t({ title: 'Port request', source_status: 'Waiting for vendor' });
    const state = replay(cfgWith(), snapOf([w1]), [
      grade(`SD:${w1.source_id}`, 'P3'), move('nick', `SD:${w1.source_id}`, 'To Do'),
      hub('r1', 'Clean up stale accounts'), ev('nick', { type: 'item.grade', item: 'r1', data: { bucket: 'Support', priority: 'P3', impact: 2, urgency: 2, effort: 1 } }), move('nick', 'r1', 'Ready'),
      hub('r2', 'Push update ring'), ev('nick', { type: 'item.grade', item: 'r2', data: { bucket: 'Maintenance', priority: 'P2', impact: 2, urgency: 2, effort: 1 } }), move('nick', 'r2', 'Ready'),
    ]);
    const v = playerView(state, 'wes', NOW);
    expect(v.current).toBeUndefined();
    expect(v.card).toBe('empty');
    expect(v.empty).toBe('waiting');
    expect(v.waiting.map((x) => x.item.title)).toEqual(['Port request']);
    expect(v.ready?.id).toBe('r2'); // the P2 before the P3
    expect(topReady(state)?.id).toBe('r2');
  });

  it('empty queue: clear, with one card from Ready (or none)', () => {
    const state = replay(cfgWith(), snapOf([]), [hub('r1', 'Clean up stale accounts'), ev('nick', { type: 'item.grade', item: 'r1', data: { bucket: 'Support', priority: 'P3', impact: 2, urgency: 2, effort: 1 } }), move('nick', 'r1', 'Ready')]);
    const v = playerView(state, 'wes', NOW);
    expect(v.empty).toBe('clear');
    expect(v.ready?.id).toBe('r1');
    expect(playerView(replay(cfgWith(), snapOf([]), []), 'wes', NOW).ready).toBeUndefined();
  });

  it('handed-over work keeps its place in line and is shown once between tasks', () => {
    const h = t({ title: 'Handed over' });
    const id = `SD:${h.source_id}`;
    const { state, a, b } = basic([grade(id, 'P4'), move('nick', id, 'To Do')], cfgWith(), [h]);
    const v = playerView(state, 'wes', NOW);
    expect(v.handed.map((x) => x.item.id)).toEqual([id]);
    expect(v.card).toBe('handed'); // between tasks (nothing chosen yet)
    expect(v.current?.item.id).toBe(a); // it did not jump the line
    expect(v.upNext[0].item.id).toBe(b);
    expect(playerView(state, 'wes', NOW, { pin: a }).card).toBe('item'); // never over the item that's on
    const got = replay(cfgWith(), state.snapshot, [...state.audit.map((x) => ({ event: x.event, file: x.file })), ack('wes', id)]);
    expect(playerView(got, 'wes', NOW).card).toBe('item');
  });
});

describe('Stuck', () => {
  it('saves who, what and when as separate fields, and clears them when it moves again', () => {
    const state0 = replay(cfgWith(), snapOf([]), [hub('h1', 'Move DMARC policy', { requester: 'Security' }), grade('h1', 'P3'), move('nick', 'h1', 'To Do'), move('wes', 'h1', 'Doing')]);
    const evs = state0.audit.map((x) => ({ event: x.event, file: x.file }));
    const stuck = [ev('wes', { type: 'item.update', item: 'h1', data: { wait: { on: 'vendor', what: 'The change window from the mail host', until: '2026-11-24' } } }), move('wes', 'h1', 'Waiting')];
    const s = replay(cfgWith(), snapOf([]), [...evs, ...stuck]);
    const w = s.items.get('h1')!.wait!;
    expect(w.on).toBe('vendor');
    expect(w.what).toBe('The change window from the mail host');
    expect(w.until).toBe('2026-11-24');
    expect(w.by).toBe('wes');
    expect(isStuck(s.items.get('h1')!, '2026-11-20')).toBe(true);
    const v = playerView(s, 'wes', NOW);
    expect(v.waiting.map((x) => x.item.id)).toEqual(['h1']);
    expect(v.current).toBeUndefined();
    expect(describeEvent(stuck[0].event, s.config)).toMatch(/waiting on the vendor \(The change window from the mail host\), look again 2026-11-24/);
    // Resumed: the fields go.
    const back = replay(cfgWith(), snapOf([]), [...evs, ...stuck, move('wes', 'h1', 'Doing')]);
    expect(back.items.get('h1')!.wait).toBeUndefined();
    // Bad values are dropped rather than trusted.
    const bad = replay(cfgWith(), snapOf([]), [...evs, ev('wes', { type: 'item.update', item: 'h1', data: { wait: { on: 'nobody', what: 'x', until: 'soon' } } })]);
    expect(bad.items.get('h1')!.wait).toBeUndefined();
  });

  it('a stuck ticket that is not parked yet leaves the queue until the look-again day', () => {
    const { state, a, b } = basic([]);
    const evs = state.audit.map((x) => ({ event: x.event, file: x.file }));
    const s = replay(cfgWith(), state.snapshot, [...evs, ev('wes', { type: 'item.update', item: a, data: { wait: { on: 'teammate', what: 'A second look at the rule', until: '2026-11-23' } } })]);
    const v = playerView(s, 'wes', NOW);
    expect(v.current?.item.id).toBe(b);
    expect(v.waiting.map((x) => x.item.id)).toContain(a);
    expect(playerView(s, 'wes', local(11, 23, 9)).current?.item.id).toBe(a); // back by itself on the day
  });

  it('picks the Service Desk waiting status that matches who it waits on, and asks when unsure', () => {
    const c = cfgWith();
    const s = replay(c, snapOf([]), []);
    const names = c.serviceDesk!.statuses!;
    expect(matchWaitStatus(s, names, 'requester')).toMatchObject({ status: 'Waiting for requester', ask: false });
    expect(matchWaitStatus(s, names, 'vendor')).toMatchObject({ status: 'Waiting for vendor', ask: false });
    expect(matchWaitStatus(s, names, 'team')).toMatchObject({ status: 'Waiting on another team', ask: false });
    // No status names a vendor: it asks, and never takes the first in the list.
    const few = ['Open', 'On Hold', 'Waiting for requester', 'Closed'];
    const m = matchWaitStatus(s, few, 'vendor');
    expect(m.status).toBeUndefined();
    expect(m.ask).toBe(true);
    expect(m.options).toEqual(['On Hold', 'Waiting for requester']);
    // Two that both fit: it asks.
    expect(matchWaitStatus(s, ['Waiting for vendor', 'Waiting on external vendor'], 'vendor').ask).toBe(true);
    // A teammate or the manager goes through Ask for help: no Service Desk status.
    expect(matchWaitStatus(s, names, 'teammate').status).toBeUndefined();
    expect(matchWaitStatus(s, names, 'teammate').ask).toBe(false);
    expect(matchWaitStatus(s, names, 'manager').status).toBeUndefined();
  });

  it('look-again choices are weekdays', () => {
    const ch = lookAgainChoices(NOW); // Friday
    expect(ch[0]).toEqual({ label: 'Monday', date: '2026-11-23' });
    expect(ch.every((x) => ![0, 6].includes(new Date(x.date + 'T12:00:00').getDay()))).toBe(true);
    expect(lookAgainChoices(local(11, 17))[0].label).toBe('Tomorrow');
  });
});

describe('Done, by kind of work', () => {
  it('a Service Desk ticket closes in Service Desk; hub work uses the hub’s own move; a project finishes my current task', () => {
    const { state, a } = basic([
      hub('proj', 'File share move', { requester: 'Matt' }), grade('proj', 'P2', 'Project'), move('nick', 'proj', 'To Do'),
      hub('k1', 'Inventory permissions', { parent_id: 'proj', owner: 'wes' }), hub('k2', 'Create the site', { parent_id: 'proj', owner: 'wes' }), hub('k3', 'Pilot one folder', { parent_id: 'proj', owner: 'cathy' }),
      hub('solo', 'Battery swap', { requester: 'Facilities' }), grade('solo', 'P3'),
    ]);
    expect(doneKind(state, state.items.get(a)!, 'wes').kind).toBe('sd');
    expect(doneKind(state, state.items.get('solo')!, 'wes').kind).toBe('hub');
    const d = doneKind(state, state.items.get('proj')!, 'wes');
    expect(d.kind).toBe('task');
    if (d.kind === 'task') {
      expect(d.task.id).toBe('k1');
      expect(d.next?.id).toBe('k2');
      expect(d.left).toBe(1);
      expect(taskDoneMessage(state, state.items.get('proj')!, d.task, d.next, 'wes')).toBe('Hello Matt, an update on "File share move": "Inventory permissions" is done. Next is "Create the site". Wes, IT Core.');
    }
    expect(doneMessage(state, state.items.get(a)!, 'wes')).toMatch(/^Hello, ticket #\d+ \("Mailbox over quota"\) is finished\. Please reply if anything still looks off\. Wes, IT Core\.$/);
    expect(stuckMessage(state, state.items.get('solo')!, 'vendor', 'the new battery.', '2026-11-24', 'wes')).toBe('Hello Facilities, "Battery swap" is held up: we\'re waiting on a vendor (the new battery). Your next update will be by Tuesday, November 24. Wes, IT Core.');
  });

  it('a ticket closed from the hub is finished for the queue before the sync catches up', () => {
    const { state, a, b } = basic([]);
    const evs = state.audit.map((x) => ({ event: x.event, file: x.file }));
    const s = replay(cfgWith(), state.snapshot, [...evs, ev('wes', { type: 'item.sdstatus', item: a, data: { status: 'Closed' } })]);
    const v = playerView(s, 'wes', NOW, { pin: a });
    expect(v.current?.item.id).toBe(b);
    expect([...v.also, ...v.upNext, ...v.waiting].map((x) => x.item.id)).not.toContain(a);
  });
});

describe('P1 and P2: the person on support tells the requester', () => {
  it('hands the facts to support, moves the owner on, and needs no hand-off when the owner is on support or nobody is', () => {
    const p2 = t({ title: 'Statements won’t print', requester: 'Dana Example' });
    const id = `SD:${p2.source_id}`;
    const { state, b } = basic([grade(id, 'P2'), move('nick', id, 'To Do'), move('wes', id, 'Doing'), ack('wes', id)], cfgWith('trey'), [p2]);
    const item = state.items.get(id)!;
    expect(relayTo(state, item, 'wes', NOW)).toBe('trey');
    expect(relayTo(state, state.items.get(b)!, 'wes', NOW)).toBeUndefined(); // a P3: the owner sends it
    expect(relayTo(replay(cfgWith('wes'), state.snapshot, []), item, 'wes', NOW)).toBeUndefined(); // owner is on support
    const none = cfgWith(); none.rotation = { ...none.rotation!, order: [], current: { analyst: '', until: '2026-11-22' } }; none.dispatch = [];
    expect(relayTo(replay(none, state.snapshot, []), item, 'wes', NOW)).toBeUndefined(); // nobody on support

    const evs = state.audit.map((x) => ({ event: x.event, file: x.file }));
    const s = replay(cfgWith('trey'), state.snapshot, [...evs, ev('wes', { type: 'ask.add', item: id, data: { id: 'rl-1', to: 'trey', kind: 'help', note: 'Done, please tell the requester: the print queue was stuck', relay: { what: 'done' } } })]);
    const rs = relaysFor(s, 'trey');
    expect(rs).toHaveLength(1);
    expect(rs[0].relay).toEqual({ what: 'done' });
    expect(relayMessage(s, rs[0], 'trey')).toBe(`Hello Dana Example, ticket #${p2.source_id} ("Statements won’t print") is finished: the print queue was stuck. Wes did the work. Please reply if anything still looks off. Trey, IT Core.`);
    // Support sees it first, between tasks.
    expect(playerView(s, 'trey', NOW).card).toBe('relay');
    // The owner's screen has moved on without waiting.
    const mine = playerView(s, 'wes', NOW, { pin: id });
    expect(mine.current?.item.id).not.toBe(id);
    expect([...mine.also, ...mine.upNext].map((x) => x.item.id)).not.toContain(id);
    // An older hub reads the same change as a plain help request (no new kind of change in the files).
    expect(describeEvent(s.audit[s.audit.length - 1].event, s.config)).toBeTruthy();
    expect(s.audit[s.audit.length - 1].rejected).toBeUndefined();
    // Sent: it leaves support's list.
    const sent = replay(cfgWith('trey'), state.snapshot, [...s.audit.map((x) => ({ event: x.event, file: x.file })), ev('trey', { type: 'ask.update', item: id, data: { id: 'rl-1', status: 'done' } })]);
    expect(relaysFor(sent, 'trey')).toHaveLength(0);
  });
});

describe('minutes and interruptions', () => {
  it('rounds to 5, logs nothing at 0, and reads today’s logged time from the existing entries', () => {
    expect([0, 2, 3, 7, 12, 58, -4].map(roundMinutes)).toEqual([0, 0, 5, 5, 10, 60, 0]);
    expect(hoursOf(25)).toBe(0.42);
    expect(hoursOf(60)).toBe(1);
    expect(NO_CLOCK.minutesFor('x')).toBe(0); // without a clock the sheet starts at 0
    const { state, a } = basic();
    const evs = state.audit.map((x) => ({ event: x.event, file: x.file }));
    const s = replay(cfgWith(), state.snapshot, [...evs,
      ev('wes', { type: 'time.log', item: a, data: { bucket: 'owner_tickets', hours: hoursOf(25), date: '2026-11-20' } }),
      ev('wes', { type: 'time.log', item: a, data: { bucket: 'owner_tickets', hours: 1, date: '2026-11-19' } }),
      ev('cathy', { type: 'time.log', item: a, data: { bucket: 'owner_tickets', hours: 2, date: '2026-11-20' } }),
    ]);
    expect(minutesToday(s, 'wes', a, '2026-11-20')).toBe(25);
    expect(timeBucketFor(s.items.get(a), false)).toBe('owner_tickets');
    expect(timeBucketFor(undefined, true)).toBe('dispatch');
  });

  it('the first four reasons count as interruptions; an urgent ticket and a break do not', () => {
    expect((['teams', 'walkup', 'phone', 'email', 'urgent', 'break'] as const).map(tallyKind)).toEqual(['teams', 'walkup', 'phone', 'email', undefined, undefined]);
    expect(offerTicket('phone', 16)).toBe(true);
    expect(offerTicket('phone', 15)).toBe(false);
    expect(offerTicket('break', 40)).toBe(false);
    expect(offerTicket(undefined, 40)).toBe(false);
  });
});

describe('the limit after closing or parking in Service Desk from the hub', () => {
  it('does not count the card while the sync catches up, and only with the player on', async () => {
    const { checkWip, countedDoingFor, doingFor } = await import('../src/model/logic');
    const a = t({ title: 'Closed from the hub' }), b = t({ title: 'Still going' }), c = t({ title: 'Next one' });
    const ids = [a, b, c].map((x) => `SD:${x.source_id}`);
    const base = [...ids.map((id) => grade(id, 'P3')), move('wes', ids[0], 'Doing'), move('wes', ids[1], 'Doing')];
    const closed = ev('wes', { type: 'item.sdstatus', item: ids[0], data: { status: 'Closed' } });
    const on = cfgWith(); on.features = { ...(on.features ?? {}), player: true };
    on.people.forEach((p) => { if (p.username === 'wes') p.wipLimit = 2; });
    const off = { ...on, features: { ...on.features, player: false } };
    const sOn = replay(on, snapOf([a, b, c]), [...base, closed]);
    expect(doingFor(sOn, 'wes').length).toBe(2);
    expect(countedDoingFor(sOn, 'wes').length).toBe(1);
    expect(checkWip(sOn, sOn.items.get(ids[2])!, 'wes', 'Doing').ok).toBe(true);
    const sOff = replay(off, snapOf([a, b, c]), [...base, closed]);
    expect(countedDoingFor(sOff, 'wes').length).toBe(2);
    expect(checkWip(sOff, sOff.items.get(ids[2])!, 'wes', 'Doing').ok).toBe(false);
    // Before the close it counts, player on or not.
    const before = replay(on, snapOf([a, b, c]), base);
    expect(checkWip(before, before.items.get(ids[2])!, 'wes', 'Doing').ok).toBe(false);
  });
});

describe('pictures for the core team’s platforms', () => {
  const pic = (title: string) => artFor({ config: { systems: [] } } as unknown as Parameters<typeof artFor>[0], { title, bucket: 'Support' } as unknown as Parameters<typeof artFor>[1]);
  it.each([
    ['Symitar failover to the primary data center', 'core'], ['Upgrade secondary box from p9 to p11', 'core'], ['Rate changes for January', 'core'],
    ['OpCon job failed overnight', 'scheduler'], ['Power Automate flow stopped', 'scheduler'], ['SFTP folder for a new vendor', 'transfer'],
    ['Lanvera statements missing', 'documents'], ['DocuSign template update', 'documents'], ['Synergy search slow', 'documents'],
    ['Lumin Digital login errors', 'digital'], ['OLB outage', 'digital'], ['Glia chat not loading', 'digital'],
    ['Hyosung ATM offline at branch', 'atm'], ['ACH file rejected', 'payments'], ['Zelle enrolment failing', 'payments'],
    ['MeridianLink decision rules', 'lending'], ['Temenos queue stuck', 'lending'], ['Akuvo import', 'lending'], ['OpenClose sync', 'lending'],
    ['Run PowerOn for the dev team', 'code'], ['Python job for report', 'code'], ['Patriot Officer alert export', 'shield'],
    ['Synapsys tracker missing', 'people'], ['ARCU load failed', 'server'], ['Server patching window', 'server'],
    ['Printer on floor 2', 'printer'],
  ])('%s → %s', (title, want) => { expect(pic(title)).toBe(want); });
  it('short names only match as whole words', () => {
    expect(pic('Reach the vendor about treatment')).toBe('ticket');
    expect(pic('Discard old laptop')).toBe('laptop');
    expect(pic('Teach the batch team')).toBe('scheduler');
  });
});
