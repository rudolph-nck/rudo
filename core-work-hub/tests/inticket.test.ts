// Everything inside the ticket: steps (one small event per change), Get approval, Escalate and "lower a priority" on
// the hub's one escalation path, who may answer, and what a hub with the switch off (or an older tab) makes of it.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { decisionsFor } from '../src/model/decisions';
import { asksForMe } from '../src/model/asks';
import { deskQueue, escalationAnswersFor, escalationsFor, escalationsOn, isDeskAsk, openEscalation } from '../src/model/desk';
import {
  NEEDS_CHANGE_RECORD, NOT_A_CHANGE_APPROVAL, STEPS_MAX, STEP_MAX, answerChoices, answerEvents, answerLine, answersFor, approversFor, askLine, canEditSteps, cleanLine, cleanStep,
  inTicketOn, needsFor, openRequest, requestEvent, requestTarget, requestsForMe, requestsOn, stepCount, stepEvent, stepsLeftLine, stepsLine, waitingLine, withdrawEvent,
} from '../src/model/inticket';
import { describeEvent } from '../src/components/describe';
import type { HubConfig, HubEvent, HubState, NewEvent, Priority, TicketsSnapshot } from '../src/model/types';

// Nov 23, 2026 is a Monday. Trey is on support; Nick is the manager; Wes owns the ticket.
let n = 0;
const local = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min);
const ev = (file: string, ts: Date, e: object): SourcedEvent => ({ file, event: { id: `e${++n}`, ts: ts.toISOString(), user: file, ...e } as HubEvent });
const as = (file: string, ts: Date, e: NewEvent | undefined): SourcedEvent => { expect(e).toBeDefined(); return ev(file, ts, e!); };
const snap = (items: Partial<TicketsSnapshot['items'][0]>[] = [{}]): TicketsSnapshot => ({
  generatedAt: local(11, 1).toISOString(), generatedBy: 'test', mode: 'csv',
  items: items.map((t, i) => ({ source: 'SD', source_id: String(100 + i), title: `T${i}`, source_status: 'Open', created: local(11, 23, 9, 0).toISOString(), ...t })),
});
const PINNED = [{ analyst: 'trey', backup: 'tabitha', from: '2000-01-01', to: '2099-12-31' }] as HubConfig['dispatch'];
const cfgOn = (features: HubConfig['features'] = {}): HubConfig => ({ ...defaultConfig(), dispatch: PINNED, features: { inTicket: true, ...features } });
const grade = (item = 'SD:100', priority: Priority = 'P2', owner = 'wes') => [
  ev('nick', local(11, 23, 9, 5), { type: 'item.grade', item, data: { bucket: 'Support', priority, impact: 3, urgency: 3, effort: 1, system: 'ad', owner } }),
  ev('nick', local(11, 23, 9, 5), { type: 'item.move', item, data: { column: 'To Do' } }),
];
const NOW = local(11, 23, 11);
const base = (more: SourcedEvent[] = [], cfg = cfgOn(), p: Priority = 'P2') => replay(cfg, snap(), [...grade('SD:100', p), ...more]);
const item = (s: HubState) => s.items.get('SD:100')!;
const stepAdd = (file: string, ts: Date, id: string, text: string) => ev(file, ts, stepEvent('SD:100', { id, op: 'add', text }));
const rejected = (s: HubState) => s.audit.filter((a) => a.rejected).map((a) => a.rejected);

describe('steps', () => {
  it('type a step, tick it off: the player line says 2 of 5 and Done mentions what is left', () => {
    const adds = ['one', 'two', 'three', 'four', 'five'].map((t, k) => stepAdd('wes', local(11, 23, 10, k), `st-${k}`, `Step ${t}`));
    const s = base([...adds, ev('wes', local(11, 23, 10, 10), stepEvent('SD:100', { id: 'st-0', op: 'tick' })), ev('wes', local(11, 23, 10, 11), stepEvent('SD:100', { id: 'st-3', op: 'tick' }))]);
    expect(item(s).steps?.map((x) => x.text)).toEqual(['Step one', 'Step two', 'Step three', 'Step four', 'Step five']);
    expect(stepCount(item(s))).toEqual({ done: 2, total: 5, left: 3 });
    expect(stepsLine(item(s))).toBe('2 of 5');
    expect(stepsLeftLine(item(s))).toBe('3 steps still open. You can finish anyway.');
    expect(item(s).steps![0]).toMatchObject({ done: true, doneBy: 'wes', by: 'wes' });
    expect(rejected(s)).toEqual([]);
  });
  it('an item with no steps says nothing, and one step left is singular', () => {
    const s = base();
    expect(stepsLine(item(s))).toBeUndefined();
    expect(stepsLeftLine(item(s))).toBeUndefined();
    const one = base([stepAdd('wes', local(11, 23, 10), 'st-a', 'Only one')]);
    expect(stepsLeftLine(item(one))).toBe('1 step still open. You can finish anyway.');
  });
  it('untick and remove work by the step’s id; removing the last one leaves no list', () => {
    const s = base([
      stepAdd('wes', local(11, 23, 10), 'st-a', 'A'), stepAdd('wes', local(11, 23, 10, 1), 'st-b', 'B'),
      ev('wes', local(11, 23, 10, 2), stepEvent('SD:100', { id: 'st-a', op: 'tick' })), ev('wes', local(11, 23, 10, 3), stepEvent('SD:100', { id: 'st-a', op: 'untick' })),
      ev('wes', local(11, 23, 10, 4), stepEvent('SD:100', { id: 'st-b', op: 'remove' })),
    ]);
    expect(item(s).steps).toEqual([{ id: 'st-a', text: 'A', done: false, by: 'wes', ts: local(11, 23, 10).toISOString() }]);
    const none = base([stepAdd('wes', local(11, 23, 10), 'st-a', 'A'), ev('wes', local(11, 23, 10, 4), stepEvent('SD:100', { id: 'st-a', op: 'remove' }))]);
    expect(none.items.get('SD:100')!.steps).toBeUndefined();
  });
  it('two people saving at the same moment both keep theirs (each change is its own event, in its own file)', () => {
    const at = local(11, 23, 10, 30);
    // The owner and the manager add a step in the same second, and each ticks a different one a moment later.
    const wes = [stepAdd('wes', local(11, 23, 10), 'st-w0', 'Restart the service'), stepAdd('wes', at, 'st-w1', 'Clear the queue'), ev('wes', new Date(at.getTime() + 1000), stepEvent('SD:100', { id: 'st-w0', op: 'tick' }))];
    const nick = [stepAdd('nick', at, 'st-n1', 'Tell the branch'), ev('nick', new Date(at.getTime() + 1000), stepEvent('SD:100', { id: 'st-w1', op: 'tick' }))];
    const a = base([...wes, ...nick]);
    const b = base([...nick, ...wes]); // the files are read in another order: the result is the same
    for (const s of [a, b]) {
      expect(item(s).steps?.map((x) => x.id).sort()).toEqual(['st-n1', 'st-w0', 'st-w1']);
      expect(item(s).steps?.filter((x) => x.done).map((x) => x.id).sort()).toEqual(['st-w0', 'st-w1']);
      expect(rejected(s)).toEqual([]);
    }
    expect(item(a).steps).toEqual(item(b).steps);
  });
  it('the same step id twice adds once; a tick for a step that was removed changes nothing', () => {
    const s = base([stepAdd('wes', local(11, 23, 10), 'st-a', 'A'), stepAdd('wes', local(11, 23, 10, 1), 'st-a', 'A again'), ev('wes', local(11, 23, 10, 2), stepEvent('SD:100', { id: 'st-gone', op: 'tick' }))]);
    expect(item(s).steps).toHaveLength(1);
    expect(item(s).steps![0].text).toBe('A');
  });
  it('steps are short work notes: cut to length, numbers masked, at most twenty, and nothing else from the event is kept', () => {
    expect(cleanStep('  Check   card 4111 1111 1111 1111 on the account  ')).toBe('Check card ••••1111 on the account');
    expect(cleanStep('x'.repeat(300))).toHaveLength(STEP_MAX);
    expect(cleanStep(42 as unknown as string)).toBe('');
    const raw = ev('wes', local(11, 23, 10), { type: 'item.update', item: 'SD:100', data: { step: { id: 'st-a', op: 'add', text: `Member 123456789012 ${'y'.repeat(200)}`, description: 'the whole ticket text', size: 5, due: '2026-12-01' } } });
    const many = Array.from({ length: STEPS_MAX + 5 }, (_, k) => stepAdd('wes', local(11, 23, 11, k), `st-m${k}`, `More ${k}`));
    const s = base([raw, ...many]);
    const st = item(s).steps!;
    expect(st).toHaveLength(STEPS_MAX);
    expect(st[0].text.startsWith('Member ••••9012 ')).toBe(true);
    expect(st[0].text.length).toBeLessThanOrEqual(STEP_MAX);
    expect(Object.keys(st[0]).sort()).toEqual(['by', 'done', 'id', 'text', 'ts']); // no size, no due date, no description
    // What the builder writes to the shared folder is already cleaned.
    expect(stepEvent('SD:100', { id: 'st-z', op: 'add', text: 'Call 4111111111111111 back' })).toEqual({ type: 'item.update', item: 'SD:100', data: { step: { id: 'st-z', op: 'add', text: 'Call ••••1111 back' } } });
    expect(stepEvent('SD:100', { id: 'st-z', op: 'tick', text: 'ignored' })).toEqual({ type: 'item.update', item: 'SD:100', data: { step: { id: 'st-z', op: 'tick' } } });
  });
  it('steps belong to the owner: another analyst’s step is refused, the manager’s is kept', () => {
    const s = base([stepAdd('cathy', local(11, 23, 10), 'st-c', 'Not mine'), stepAdd('nick', local(11, 23, 10, 1), 'st-n', 'From the manager'), stepAdd('wes', local(11, 23, 10, 2), 'st-w', 'Mine')]);
    expect(item(s).steps?.map((x) => x.id)).toEqual(['st-n', 'st-w']);
    expect(rejected(s)).toEqual(['Steps belong to the ticket’s owner']);
    expect(canEditSteps(item(s), 'wes', false, false)).toBe(true);
    expect(canEditSteps(item(s), 'cathy', false, false)).toBe(false);
    expect(canEditSteps(item(s), 'nick', true, false)).toBe(true);
    expect(canEditSteps(item(s), 'wes', false, true)).toBe(false);
  });
  it('steps don’t move the card, change its priority, or raise an alert, and a damaged one is skipped', () => {
    const before = base();
    const s = base([stepAdd('wes', local(11, 23, 10), 'st-a', 'A'), ev('wes', local(11, 23, 10, 1), { type: 'item.update', item: 'SD:100', data: { step: 'nope' } }), ev('wes', local(11, 23, 10, 2), { type: 'item.update', item: 'SD:100', data: { step: { id: 'bad id!', op: 'add', text: 'x' } } }), ev('wes', local(11, 23, 10, 3), { type: 'item.update', item: 'SD:100', data: { step: { id: 'st-b', op: 'explode' } } })]);
    const { steps, touched, ...rest } = item(s);
    expect(steps).toHaveLength(1);
    expect(touched! > item(before).touched!).toBe(true); // working through the steps counts as touching the card, as any change by its owner does
    expect(rest).toEqual({ ...item(before), touched: undefined });
    const plain = (x: HubState) => (x.alerts ?? []).map(({ id: _id, ...r }) => r);
    expect(plain(s)).toEqual(plain(before));
  });
  it('history says it in plain words', () => {
    const cfg = cfgOn();
    expect(describeEvent({ id: 'x', ts: '', user: 'wes', ...stepEvent('SD:100', { id: 'st-a', op: 'add', text: 'Restart it' }) } as HubEvent, cfg)).toBe('added a step: “Restart it”');
    expect(describeEvent({ id: 'x', ts: '', user: 'wes', ...stepEvent('SD:100', { id: 'st-a', op: 'tick' }) } as HubEvent, cfg)).toBe('ticked off a step');
  });
});

describe('get approval', () => {
  const ask = (s: HubState, line = 'Restart the print server during office hours', extra: object = {}) => as('wes', local(11, 23, 10), requestEvent(s, item(s), 'wes', { need: 'approval', line, ...extra }, NOW, 'es-ap'));
  it('goes to the manager by default, or to whoever is picked, on the hub’s one escalation path', () => {
    const s0 = base();
    expect(requestTarget(s0, 'approval', 'wes')).toBe('nick');
    expect(requestTarget(s0, 'approval', 'wes', 'cathy')).toBe('cathy');
    expect(requestTarget(s0, 'approval', 'wes', 'wes')).toBe('nick'); // never oneself
    expect(approversFor(s0.config, 'wes')[0].username).toBe('nick');
    expect(approversFor(s0.config, 'wes').some((p) => p.username === 'wes' || p.role === 'viewer')).toBe(false);
    const e = ask(s0);
    expect(e.event).toMatchObject({ type: 'ask.add', item: 'SD:100', data: { id: 'es-ap', to: 'nick', kind: 'help', note: 'Restart the print server during office hours', escalation: { need: 'approval', owner: 'wes' } } });
    const s = base([e]);
    expect(escalationsFor(s, 'nick').map((x) => x.ask.id)).toEqual(['es-ap']);
    expect(requestsForMe(s, 'nick')).toHaveLength(1);
    expect(openEscalation(s, 'SD:100')?.id).toBe('es-ap');
    expect(openRequest(s, 'SD:100', 'wes', 'approval')?.id).toBe('es-ap');
    expect(waitingLine(s.config, requestsOn(s, 'SD:100', NOW)[0])).toBe('Waiting for Nick to approve');
    expect(askLine(s.config, requestsOn(s, 'SD:100', NOW)[0], item(s))).toBe('Wes needs your OK');
  });
  it('needs the one line, and masks a number in it', () => {
    const s = base();
    expect(requestEvent(s, item(s), 'wes', { need: 'approval', line: '   ' })).toBeUndefined();
    expect(cleanLine('Refund to 4111 1111 1111 1111 now')).toBe('Refund to ••••1111 now');
    const e = requestEvent(s, item(s), 'wes', { need: 'approval', line: 'Refund to 4111 1111 1111 1111 now' });
    expect((e as { data: { note: string } }).data.note).toBe('Refund to ••••1111 now');
  });
  it('Approve: the answer shows on the ticket and in the asker’s player', () => {
    const s1 = base([ask(base())]);
    const a = requestsForMe(s1, 'nick')[0];
    expect(answerChoices(s1, a.ask, a.item, 'nick').map((c) => c.label)).toEqual(['Not yet', 'Approve']);
    const yes = answerEvents(s1, a.ask, a.item, 'yes', 'Go ahead after 2 PM', 'nick');
    expect(yes).toHaveLength(1);
    const s = base([ask(base()), as('nick', local(11, 23, 10, 30), yes[0])]);
    const ans = answersFor(s, 'wes', NOW);
    expect(ans).toHaveLength(1);
    expect(ans[0].ask.decision).toMatchObject({ verdict: 'yes', by: 'nick' });
    expect(answerLine(s.config, ans[0].ask)).toBe('Nick approved');
    expect(ans[0].ask.reply).toBe('Go ahead after 2 PM');
    expect(escalationAnswersFor(s, 'wes', NOW)).toHaveLength(1); // the same answer, by the desk's own selector
    expect(requestsForMe(s, 'nick')).toHaveLength(0);
    expect(requestsOn(s, 'SD:100', NOW).map((x) => x.status)).toEqual(['done']);
    expect(openRequest(s, 'SD:100', 'wes', 'approval')).toBeUndefined();
  });
  it('Not yet, with the reason', () => {
    const s1 = base([ask(base())]);
    const a = requestsForMe(s1, 'nick')[0];
    expect(answerChoices(s1, a.ask, a.item, 'nick').find((c) => c.key === 'no')?.line).toBe(true);
    const s = base([ask(base()), as('nick', local(11, 23, 10, 30), answerEvents(s1, a.ask, a.item, 'no', 'Wait until the branch closes', 'nick')[0])]);
    const ans = answersFor(s, 'wes', NOW)[0].ask;
    expect(ans.status).toBe('declined');
    expect(ans.decision?.verdict).toBe('no');
    expect(answerLine(s.config, ans)).toBe('Nick said not yet');
    expect(ans.reply).toBe('Wait until the branch closes');
  });
  it('an analyst can’t approve their own request: not by answering it, and not by taking it back with a yes attached', () => {
    const s1 = base([ask(base())]);
    const a = requestsOn(s1, 'SD:100', NOW)[0];
    expect(answerEvents(s1, a, item(s1), 'yes', 'sure', 'wes')).toEqual([]); // the hub builds nothing for the asker
    // Typed by hand into the asker's own change file:
    const forged = ev('wes', local(11, 23, 10, 30), { type: 'ask.update', item: 'SD:100', data: { id: 'es-ap', status: 'done', note: 'Approved', decision: { verdict: 'yes' } } });
    const s2 = base([ask(base()), forged]);
    expect(rejected(s2)).toEqual(['Only the person asked can answer it']);
    expect(requestsOn(s2, 'SD:100', NOW)[0]).toMatchObject({ status: 'open' });
    expect(requestsOn(s2, 'SD:100', NOW)[0].decision).toBeUndefined();
    const sly = ev('wes', local(11, 23, 10, 30), { type: 'ask.update', item: 'SD:100', data: { id: 'es-ap', status: 'withdrawn', note: 'Approved', decision: { verdict: 'yes' } } });
    const s3 = base([ask(base()), sly]);
    const w = (s3.asks ?? []).find((x) => x.id === 'es-ap')!;
    expect(w.status).toBe('withdrawn');
    expect(w.decision).toBeUndefined();
    expect(answersFor(s3, 'wes', NOW)).toEqual([]);
    expect(requestsOn(s3, 'SD:100', NOW)).toEqual([]);
    // Nor can a third person answer it.
    const other = ev('cathy', local(11, 23, 10, 31), { type: 'ask.update', item: 'SD:100', data: { id: 'es-ap', status: 'done', decision: { verdict: 'yes' } } });
    expect(rejected(base([ask(base()), other]))).toEqual(['Only the person asked can answer it']);
    // And nobody asks themselves.
    const self = ev('wes', local(11, 23, 10), { type: 'ask.add', item: 'SD:100', data: { id: 'es-self', to: 'wes', kind: 'help', note: 'x', escalation: { need: 'approval' } } });
    expect(rejected(base([self]))).toEqual(['You can’t ask yourself']);
  });
  it('the asker can take it back', () => {
    const s1 = base([ask(base())]);
    const s = base([ask(base()), as('wes', local(11, 23, 10, 40), withdrawEvent(requestsOn(s1, 'SD:100', NOW)[0]))]);
    expect(requestsForMe(s, 'nick')).toEqual([]);
    expect(rejected(s)).toEqual([]);
  });
  it('a yes in the hub is not a Service Desk change approval, and a change record is said so', () => {
    expect(NOT_A_CHANGE_APPROVAL).toMatch(/not a Service Desk change approval/);
    expect(NEEDS_CHANGE_RECORD).toMatch(/happens in Service Desk, not here/);
    const s0 = base();
    const s = base([ask(s0, 'Patch the core switch tonight', { change: true })]);
    expect(requestsOn(s, 'SD:100', NOW)[0].escalation).toMatchObject({ need: 'approval', change: true });
    // Approving it writes one hub event and nothing else: no Service Desk status, no change approval.
    const a = requestsForMe(s, 'nick')[0];
    const out = answerEvents(s, a.ask, a.item, 'yes', '', 'nick');
    expect(out.map((e) => e.type)).toEqual(['ask.update']);
  });
});

describe('escalate', () => {
  it('a decision, a higher priority or help from outside goes to the manager; help getting an answer goes to the dispatcher first', () => {
    const s = base();
    expect(needsFor(s, item(s), 'wes', NOW)).toEqual(['decision', 'priority', 'lower', 'outside', 'answer']);
    expect(requestTarget(s, 'decision', 'wes', undefined, NOW)).toBe('nick');
    expect(requestTarget(s, 'priority', 'wes', undefined, NOW)).toBe('nick');
    expect(requestTarget(s, 'outside', 'wes', undefined, NOW)).toBe('nick');
    expect(requestTarget(s, 'lower', 'wes', undefined, NOW)).toBe('nick');
    expect(requestTarget(s, 'answer', 'wes', undefined, NOW)).toBe('trey');
    expect(requestTarget(s, 'answer', 'trey', undefined, NOW)).toBe('nick'); // the dispatcher's own ticket: the manager
    expect(needsFor(s, item(s), 'nick', NOW)).toEqual(['answer']); // the manager has nobody above to escalate to; the desk can still help chase an answer
  });
  it('no higher than P1 and no lower than P4', () => {
    const p1 = base([], cfgOn(), 'P1');
    expect(needsFor(p1, item(p1), 'wes', NOW)).not.toContain('priority');
    const p4 = base([], cfgOn(), 'P4');
    expect(needsFor(p4, item(p4), 'wes', NOW)).not.toContain('lower');
    expect(requestEvent(p1, item(p1), 'wes', { need: 'priority', line: 'x' })).toBeUndefined();
  });
  it('a decision: the manager answers in a line, or says it isn’t their call', () => {
    const s0 = base();
    const e = as('wes', local(11, 23, 10), requestEvent(s0, item(s0), 'wes', { need: 'decision', line: 'Replace the reader or repair it?' }, NOW, 'es-d'));
    const s1 = base([e]);
    const a = requestsForMe(s1, 'nick')[0];
    expect(askLine(s1.config, a.ask, a.item)).toBe('Wes needs a decision');
    expect(answerChoices(s1, a.ask, a.item, 'nick').map((c) => c.label)).toEqual(['Not my call', 'Send my answer']);
    const s = base([e, as('nick', local(11, 23, 10, 20), answerEvents(s1, a.ask, a.item, 'done', 'Replace it', 'nick')[0])]);
    const ans = answersFor(s, 'wes', NOW)[0].ask;
    expect(answerLine(s.config, ans)).toBe('Nick answered');
    expect(ans.reply).toBe('Replace it');
    expect(ans.decision?.verdict).toBe('done');
  });
  it('a higher priority: the manager’s yes changes it with the hub’s own priority change, and the reason is in the history', () => {
    const s0 = base([], cfgOn(), 'P3');
    const e = as('wes', local(11, 23, 10), requestEvent(s0, item(s0), 'wes', { need: 'priority', line: 'Two branches are down now' }, NOW, 'es-p'));
    expect((e.event as { data: { escalation: object } }).data.escalation).toMatchObject({ need: 'priority', priority: 'P2' });
    const s1 = base([e], cfgOn(), 'P3');
    const a = requestsForMe(s1, 'nick')[0];
    expect(askLine(s1.config, a.ask, a.item)).toBe('Wes asks for a higher priority: P3 to P2');
    expect(answerChoices(s1, a.ask, a.item, 'nick').map((c) => c.label)).toEqual(['Keep it at P3', 'Make it P2']);
    const yes = answerEvents(s1, a.ask, a.item, 'yes', '', 'nick');
    expect(yes.map((x) => x.type)).toEqual(['item.reprioritize', 'ask.update']);
    const s = base([e, ...yes.map((x, k) => as('nick', local(11, 23, 10, 20 + k), x))], cfgOn(), 'P3');
    expect(item(s).priority).toBe('P2');
    expect(item(s).priorityLog?.slice(-1)[0]).toMatchObject({ user: 'nick', from: 'P3', to: 'P2', reason: 'Wes asked: Two branches are down now' });
    expect(answerLine(s.config, answersFor(s, 'wes', NOW)[0].ask)).toBe('Nick made it P2');
    expect(rejected(s)).toEqual([]);
    // Keep: nothing changes but the answer.
    const no = answerEvents(s1, a.ask, a.item, 'no', 'One branch has a workaround', 'nick');
    expect(no.map((x) => x.type)).toEqual(['ask.update']);
    const kept = base([e, as('nick', local(11, 23, 10, 20), no[0])], cfgOn(), 'P3');
    expect(item(kept).priority).toBe('P3');
    expect(answerLine(kept.config, answersFor(kept, 'wes', NOW)[0].ask)).toBe('Nick kept the priority as it is');
  });
  it('analysts still can’t force or change a priority: asking is all the ticket gives them', () => {
    const s0 = base([], cfgOn(), 'P3');
    const e = as('wes', local(11, 23, 10), requestEvent(s0, item(s0), 'wes', { need: 'priority', line: 'Please' }, NOW, 'es-p'));
    const force = ev('wes', local(11, 23, 10, 5), { type: 'item.expedite', item: 'SD:100', data: { requestedBy: 'Wes', reason: 'because' } });
    const change = ev('wes', local(11, 23, 10, 6), { type: 'item.reprioritize', item: 'SD:100', data: { priority: 'P1', reason: 'because' } });
    const s = base([e, force, change], cfgOn(), 'P3');
    expect(item(s).priority).toBe('P3');
    expect(item(s).expedite).toBeUndefined();
    expect(rejected(s)).toEqual(['Only Nick can force a priority', 'Only Nick (or the person on support) changes priority']);
  });
  it('ask to lower a priority, with the reason: the manager approves or keeps', () => {
    const s0 = base();
    const e = as('wes', local(11, 23, 10), requestEvent(s0, item(s0), 'wes', { need: 'lower', line: 'Lending can write the rates in by hand for now', priority: 'P4' }, NOW, 'es-l'));
    expect((e.event as { data: { escalation: object } }).data.escalation).toMatchObject({ need: 'lower', priority: 'P4' });
    const s1 = base([e]);
    const a = requestsForMe(s1, 'nick')[0];
    expect(askLine(s1.config, a.ask, a.item)).toBe('Wes asks to lower the priority: P2 to P4');
    expect(answerChoices(s1, a.ask, a.item, 'nick').map((c) => c.label)).toEqual(['Keep it at P2', 'Lower it to P4']);
    const yes = answerEvents(s1, a.ask, a.item, 'yes', '', 'nick');
    const s = base([e, ...yes.map((x, k) => as('nick', local(11, 23, 10, 20 + k), x))]);
    expect(item(s).priority).toBe('P4');
    expect(item(s).priorityLog?.slice(-1)[0]).toMatchObject({ user: 'nick', from: 'P2', to: 'P4', managerAware: true });
    expect(answerLine(s.config, answersFor(s, 'wes', NOW)[0].ask)).toBe('Nick lowered it to P4');
    // Without a named priority it asks for one step down.
    expect((requestEvent(s0, item(s0), 'wes', { need: 'lower', line: 'x' }) as { data: { escalation: { priority: string } } }).data.escalation.priority).toBe('P3');
    // The dispatcher can still change one with a written reason, as now.
    const byDesk = base([ev('trey', local(11, 23, 10), { type: 'item.reprioritize', item: 'SD:100', data: { priority: 'P3', reason: 'Workaround in place' } })]);
    expect(item(byDesk).priority).toBe('P3');
    expect(rejected(byDesk)).toEqual([]);
  });
  it('help getting an answer: the dispatcher chases it, answers it, or sends it on to the manager', () => {
    const s0 = base();
    const e = as('wes', local(11, 23, 10), requestEvent(s0, item(s0), 'wes', { need: 'answer', line: 'The vendor hasn’t replied since Thursday' }, NOW, 'es-a'));
    const s1 = base([e]);
    const a = requestsForMe(s1, 'trey')[0];
    expect(askLine(s1.config, a.ask, a.item)).toBe('Wes needs help getting an answer');
    expect(answerChoices(s1, a.ask, a.item, 'trey').map((c) => c.label)).toEqual(['Send it to Nick', 'I’ll chase it', 'Send my answer']);
    // I'll chase it: it stays open, and the asker sees who has it.
    const chase = base([e, as('trey', local(11, 23, 10, 10), answerEvents(s1, a.ask, a.item, 'taken', '', 'trey')[0])]);
    expect(waitingLine(chase.config, requestsOn(chase, 'SD:100', NOW)[0])).toBe('Trey is chasing the answer');
    expect(requestsForMe(chase, 'trey')).toHaveLength(1);
    // Send it to Nick: the dispatcher's part closes and the manager has it, on the same path.
    const pass = answerEvents(s1, a.ask, a.item, 'pass', '', 'trey');
    expect(pass.map((x) => x.type)).toEqual(['ask.update', 'ask.add']);
    const sent = base([e, ...pass.map((x, k) => as('trey', local(11, 23, 10, 15 + k), x))]);
    expect(requestsForMe(sent, 'trey')).toHaveLength(0);
    const up = requestsForMe(sent, 'nick');
    expect(up).toHaveLength(1);
    expect(up[0].ask).toMatchObject({ from: 'trey', to: 'nick' });
    // The manager's answer reaches the ticket's owner too, though the dispatcher passed it on.
    const done = base([e, ...pass.map((x, k) => as('trey', local(11, 23, 10, 15 + k), x)), as('nick', local(11, 23, 10, 40), answerEvents(sent, up[0].ask, up[0].item, 'done', 'I called their account manager', 'nick')[0])]);
    const forWes = answersFor(done, 'wes', NOW);
    expect(forWes.map((x) => x.ask.reply)).toEqual(['Sent to Nick.', 'I called their account manager']);
  });
});

describe('where it shows, and the switches', () => {
  const ask = (s: HubState, need: 'approval' | 'decision' | 'answer' = 'approval') => as('wes', local(11, 23, 10), requestEvent(s, item(s), 'wes', { need, line: 'One line' }, NOW, `es-${need}`));
  it('with the desk off, inside the ticket still has somewhere to be answered', () => {
    expect(inTicketOn(cfgOn())).toBe(true);
    expect(escalationsOn(cfgOn())).toBe(true);
    expect(escalationsOn({ ...defaultConfig() })).toBe(false);
    const s = base([ask(base())]);
    const d = decisionsFor(s, 'nick', 'manager', NOW);
    expect(d.find((x) => x.key === 'ticket-ask')).toMatchObject({ count: 1, view: 'mine', param: 'escalations', ids: ['SD:100'] });
    expect(d.find((x) => x.key === 'desk-esc')).toBeUndefined();
    expect(d.find((x) => x.key === 'asks')).toBeUndefined(); // not counted twice as a plain help request
    expect(isDeskAsk(s.config, asksForMe(s, 'nick')[0])).toBe(true);
  });
  it('with the desk on too, the desk’s own row keeps only what the desk sent up', () => {
    const cfg = cfgOn({ desk: true, dispatch: true });
    const push = ev('trey', local(11, 23, 10), { type: 'ask.add', item: 'SD:100', data: { id: 'es-push', to: 'nick', kind: 'help', note: 'From dispatch', escalation: { need: 'push', why: 'stuck', owner: 'wes' } } });
    const s = base([push, ask(base([], cfg))], cfg);
    const d = decisionsFor(s, 'nick', 'manager', NOW);
    expect(d.find((x) => x.key === 'desk-esc')?.count).toBe(1);
    expect(d.find((x) => x.key === 'ticket-ask')?.count).toBe(1);
    // Help getting an answer plays on the desk with the other requests for help.
    const s2 = base([ask(base([], cfg), 'answer')], cfg);
    expect(deskQueue(s2, 'trey', NOW).filter((x) => x.card === 'help').map((x) => x.ask?.id)).toEqual(['es-answer']);
  });
  it('switched off: what was asked is an ordinary help request again, and steps are still kept', () => {
    const events = [ask(base()), stepAdd('wes', local(11, 23, 10, 1), 'st-a', 'A')];
    const off = replay({ ...defaultConfig(), dispatch: PINNED }, snap(), [...grade(), ...events]);
    expect(inTicketOn(off.config)).toBe(false);
    const a = asksForMe(off, 'nick')[0];
    expect(a.note).toBe('One line');
    expect(isDeskAsk(off.config, a)).toBe(false);
    const d = decisionsFor(off, 'nick', 'manager', NOW);
    expect(d.find((x) => x.key === 'ticket-ask')).toBeUndefined();
    expect(d.find((x) => x.key === 'asks')?.count).toBe(1);
    expect(off.items.get('SD:100')!.steps).toHaveLength(1);
    expect(rejected(off)).toEqual([]);
  });
  it('a need this hub doesn’t know stays an ordinary help request, and the answer to a plain one carries no decision', () => {
    const odd = ev('wes', local(11, 23, 10), { type: 'ask.add', item: 'SD:100', data: { id: 'x-1', to: 'nick', kind: 'help', note: 'hello', escalation: { need: 'promotion', change: 'yes', priority: 'P9' } } });
    const plain = ev('wes', local(11, 23, 10, 1), { type: 'ask.add', item: 'SD:100', data: { id: 'x-2', to: 'nick', kind: 'help', note: 'plain' } });
    const s = base([odd, plain, ev('nick', local(11, 23, 10, 5), { type: 'ask.update', item: 'SD:100', data: { id: 'x-2', status: 'done', decision: { verdict: 'yes' } } })]);
    expect((s.asks ?? []).find((a) => a.id === 'x-1')?.escalation).toBeUndefined();
    expect((s.asks ?? []).find((a) => a.id === 'x-2')?.decision).toBeUndefined();
    expect(requestsOn(s, 'SD:100', NOW)).toEqual([]);
  });
  it('an answer answered with the plain Done button (an older tab) still reads sensibly', () => {
    const s = base([ask(base()), ev('nick', local(11, 23, 10, 5), { type: 'ask.update', item: 'SD:100', data: { id: 'es-approval', status: 'done', note: 'ok' } })]);
    const a = answersFor(s, 'wes', NOW)[0].ask;
    expect(a.decision).toBeUndefined();
    expect(answerLine(s.config, a)).toBe('Nick answered'); // not "approved": only Approve says that
  });
});
