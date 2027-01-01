// The manager's view: the order of the cards, what each answer writes, Talk first, the lines under the card, and
// who may see the too-much mark.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { myViewDemo } from '../src/components/myview/demo';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { escalationAnswersFor, escalationsFor } from '../src/model/desk';
import { decisionsFor } from '../src/model/decisions';
import { itemsCsv } from '../src/model/csv';
import { watchList } from '../src/model/watch';
import { needsRollDecision } from '../src/model/sprints';
import {
  answerCall, answerProblem, callText, callsFor, commsToday, dispatcherLine, kindOfNeed, nextBusinessMorning, pruneLater, quietCounts, showsMyView, talkText, talkingFirst, teamRows,
  type Call, type CallKind,
} from '../src/model/myview';
import type { HubConfig, HubEvent, HubState } from '../src/model/types';

// The demo, filled to 60 items, with one of each kind of decision waiting on Nick (see components/myview/demo.ts).
const d = demoSeed();
const more = myViewDemo(d.config, 60, d.snapshot.items.length);
const cfg: HubConfig = { ...d.config, features: { ...d.config.features, myView: true, desk: true, dispatch: true, inTicket: true } };
const snapshot = { ...d.snapshot, items: [...d.snapshot.items, ...more.tickets] };
const base: SourcedEvent[] = [...d.events, ...more.events].map((event) => ({ event, file: event.user }));
const now = new Date();
let k = 0;
const play = (extra: { user: string; e: object }[] = []): HubState =>
  replay(cfg, snapshot, [...base, ...extra.map(({ user, e }) => ({ file: user, event: { id: `t${++k}`, ts: new Date(Date.now() + k * 1000).toISOString(), user, ...e } as HubEvent }))]);
const s0 = play();
const cards = (s: HubState, later = {}) => callsFor(s, 'nick', now, later);
const card = (s: HubState, kind: CallKind) => cards(s).find((c) => c.kind === kind)!;
const answered = (s: HubState, c: Call, v: 'yes' | 'no' | 'step', line = '') => {
  const a = answerCall(s, c, v, line, now)!;
  return play(a.events.map((e) => ({ user: 'nick', e })));
};

describe('the switch', () => {
  it('shows for the manager only, and only when it is on', () => {
    expect(showsMyView(cfg, 'manager')).toBe(true);
    expect(showsMyView(cfg, 'viewer')).toBe(false);
    expect(showsMyView(cfg, 'analyst')).toBe(false);
    expect(showsMyView(defaultConfig(), 'manager')).toBe(false);
    expect(showsMyView({ ...cfg, features: { ...cfg.features, myView: false } }, 'manager')).toBe(false);
  });
});

describe('needs your call: the order', () => {
  it('escalations first, then decisions, then priority and approval, then takeovers, then rolled-over work', () => {
    const kinds = cards(s0).map((c) => c.kind);
    const firstOf = (kind: CallKind) => kinds.indexOf(kind);
    expect(kinds[0]).toBe('push');
    for (const kind of ['push', 'decision', 'lower', 'priority', 'approval', 'takeover', 'rolled'] as CallKind[]) expect(firstOf(kind), kind).toBeGreaterThanOrEqual(0);
    const rank = (kind: CallKind) => ({ push: 0, decision: 1, priority: 2, lower: 2, approval: 2, takeover: 3, rolled: 4 })[kind];
    expect(kinds.map(rank)).toEqual([...kinds.map(rank)].sort((a, b) => a - b));
  });
  it('inside a step, a P1 comes before the rest and then the oldest', () => {
    const list = cards(s0).filter((c) => c.kind === 'decision');
    expect(list.length).toBeGreaterThan(3);
    const pr = list.map((c) => Number((c.item.priority ?? 'P4').slice(1)));
    expect(pr).toEqual([...pr].sort((a, b) => a - b));
    const same = list.filter((c) => c.item.priority === list[list.length - 1].item.priority).map((c) => c.since);
    expect(same).toEqual([...same].sort());
  });
  it('a need this build does not know plays as a request for a decision, never dropped', () => {
    expect(kindOfNeed('something-new')).toBe('decision');
    expect(kindOfNeed(undefined)).toBe('push');
  });
  it('only takeovers with paused work to sort out are cards; work with no roll decision due is not', () => {
    for (const c of cards(s0).filter((x) => x.kind === 'takeover')) expect(c.paused!.length).toBeGreaterThan(0);
    for (const c of cards(s0).filter((x) => x.kind === 'rolled')) expect(needsRollDecision(s0.config, c.item, now)).toBe(true);
  });
});

describe('the words on a card', () => {
  it('an escalation carries its history; no requester words', () => {
    const t = callText(s0, card(s0, 'push'), now);
    expect(t.eyebrow).toBe('Escalation');
    expect(t.history!.length).toBeGreaterThanOrEqual(3);
    expect(t.history!.some((h) => /nudged/.test(h.what))).toBe(true);
    expect(t.quote).toBeUndefined();
    expect([t.yes, t.no, t.step]).toEqual(['Send my answer', 'Back to the desk', 'I’ll step in']);
  });
  it('a lower priority shows now and what it would become, with a clear yes and no', () => {
    const c = card(s0, 'lower');
    const t = callText(s0, c, now);
    expect(t.title).toMatch(/^Lower “.+” to P3\?$/);
    expect(t.facts[0][0]).toBe('Now');
    expect(t.facts[1]).toEqual(['If you lower it', expect.stringMatching(/^P3, target /)]);
    expect(t.yes).toBe('Lower it to P3');
    expect(t.no).toBe(`Keep it at ${c.item.priority}`);
    expect(t.quote).toMatch(/restore test/);
  });
  it('an approval says it is not a Service Desk change approval', () => {
    const t = callText(s0, card(s0, 'approval'), now);
    expect([t.yes, t.no]).toEqual(['Approve', 'Not yet']);
    expect(t.foot).toMatch(/not a Service Desk change approval/);
  });
  it('Talk first writes a ticket number and title, nothing about the requester', () => {
    const c = card(s0, 'push');
    const text = talkText(s0, c);
    expect(text).toContain(`#${c.item.source_id}`);
    expect(text).toContain(c.item.title);
    expect(text).toBe(`Hi Trey, can we talk about #${c.item.source_id} “${c.item.title}” before I answer?`);
  });
});

describe('answers go back to the person who asked', () => {
  it('an escalation: the answer closes it and the desk sees it', () => {
    const c = card(s0, 'push');
    expect(answerProblem(s0, c, 'yes', '', now)).toBeTruthy();
    expect(answerCall(s0, c, 'yes', '', now)).toBeUndefined();
    const s = answered(s0, c, 'yes', 'I spoke to Wes. He sends the update today.');
    expect(cards(s).some((x) => x.key === c.key)).toBe(false);
    const back = escalationAnswersFor(s, 'trey', new Date(Date.now() + 60e3)).find((r) => r.ask.id === c.ask!.id)!;
    expect(back.decision?.verdict).toBe('done');
    expect(back.reply).toMatch(/I spoke to Wes/);
  });
  it('“I’ll step in” tells the asker, keeps the card, and puts it behind everything not yet answered', () => {
    const c = card(s0, 'push');
    const s = answered(s0, c, 'step');
    const list = cards(s);
    expect(list[list.length - 1].key).toBe(c.key);
    expect(list[list.length - 1].stepped).toBe(true);
    expect(callText(s, list[list.length - 1], now).yes).toBe('It’s handled');
    expect(escalationAnswersFor(s, 'trey', new Date(Date.now() + 60e3)).find((r) => r.ask.id === c.ask!.id)?.decision?.verdict).toBe('taken');
    // Handled: it leaves.
    const s2 = replay(cfg, snapshot, [...base, ...answerCall(s0, c, 'step', '', now)!.events.map((e, n) => ({ file: 'nick', event: { id: `x${n}`, ts: new Date(Date.now() + 1000).toISOString(), user: 'nick', ...e } as HubEvent })), ...answerCall(s, list[list.length - 1], 'yes', '', now)!.events.map((e, n) => ({ file: 'nick', event: { id: `y${n}`, ts: new Date(Date.now() + 5000).toISOString(), user: 'nick', ...e } as HubEvent }))]);
    expect(cards(s2).some((x) => x.key === c.key)).toBe(false);
  });
  it('a decision: “Send my answer” needs the answer; “Not my call” passes it back', () => {
    const c = card(s0, 'decision');
    expect(answerCall(s0, c, 'yes', '  ', now)).toBeUndefined();
    const s = answered(s0, c, 'yes', 'Wait for the patch.');
    const back = escalationAnswersFor(s, c.person!, new Date(Date.now() + 60e3)).find((r) => r.ask.id === c.ask!.id)!;
    expect(back.decision?.verdict).toBe('done');
    expect(back.reply).toBe('Wait for the patch.');
    const n = answered(s0, c, 'no');
    expect(escalationAnswersFor(n, c.person!, new Date(Date.now() + 60e3)).find((r) => r.ask.id === c.ask!.id)?.decision?.verdict).toBe('no');
  });
  it('an approval: Approve is a yes; Not yet needs the reason', () => {
    const c = card(s0, 'approval');
    expect(answerProblem(s0, c, 'no', '', now)).toBe('Add one line on why');
    const y = answered(s0, c, 'yes');
    expect(escalationAnswersFor(y, c.person!, new Date(Date.now() + 60e3)).find((r) => r.ask.id === c.ask!.id)?.decision?.verdict).toBe('yes');
    const n = answered(s0, c, 'no', 'Not during month end.');
    const back = escalationAnswersFor(n, c.person!, new Date(Date.now() + 60e3)).find((r) => r.ask.id === c.ask!.id)!;
    expect(back.decision?.verdict).toBe('no');
    expect(back.reply).toBe('Not during month end.');
  });
  it('a lower priority: yes changes the priority in the same commit, with the reason in the history; no keeps it', () => {
    const c = card(s0, 'lower');
    const was = c.item.priority;
    const a = answerCall(s0, c, 'yes', '', now)!;
    expect(a.events.map((e) => e.type)).toEqual(['item.reprioritize', 'ask.update']);
    const s = answered(s0, c, 'yes');
    const i = s.items.get(c.item.id)!;
    expect(i.priority).toBe('P3');
    expect(i.priorityLog!.at(-1)).toMatchObject({ user: 'nick', from: was, to: 'P3' });
    expect(i.priorityLog!.at(-1)!.reason).toMatch(/restore test/);
    expect(escalationAnswersFor(s, c.person!, new Date(Date.now() + 60e3)).find((r) => r.ask.id === c.ask!.id)?.decision).toMatchObject({ verdict: 'yes', priority: 'P3' });
    const n = answered(s0, c, 'no');
    expect(n.items.get(c.item.id)!.priority).toBe(was);
    expect(answerCall(s0, c, 'no', '', now)!.events.map((e) => e.type)).toEqual(['ask.update']);
  });
  it('a higher priority: yes raises it', () => {
    const c = card(s0, 'priority');
    const s = answered(s0, c, 'yes');
    expect(s.items.get(c.item.id)!.priority).toBe('P1');
    expect(cards(s).some((x) => x.key === c.key)).toBe(false);
  });
  it('a takeover: both answers are recorded with the existing follow-up; no opens the owner’s tickets', () => {
    const c = card(s0, 'takeover');
    const y = answerCall(s0, c, 'yes', '', now)!;
    expect(y.events).toEqual([{ type: 'priority.followup', data: { alert: c.alert!.id, note: 'Stays with Wes' } }]);
    expect(y.review).toBeUndefined();
    const n = answerCall(s0, c, 'no', 'Michael takes it', now)!;
    expect(n.events[0]).toMatchObject({ type: 'priority.followup', data: { note: 'Needs to move: Michael takes it' } });
    expect(n.review).toBe('wes');
    const s = answered(s0, c, 'yes');
    expect(cards(s).some((x) => x.key === c.key)).toBe(false);
    expect(s.alerts!.find((x) => x.id === c.alert!.id)!.followUp?.by).toBe('nick');
  });
  it('rolled over twice: Keep going needs the reason; Back to the backlog takes it out of the sprint', () => {
    const c = card(s0, 'rolled');
    expect(answerProblem(s0, c, 'yes', '', now)).toBe('Say why it will finish this time');
    const y = answered(s0, c, 'yes', 'The vendor delivered.');
    expect(y.items.get(c.item.id)!.rollDecision).toMatchObject({ action: 'keep', note: 'The vendor delivered.' });
    expect(cards(y).some((x) => x.key === c.key)).toBe(false);
    const n = answered(s0, c, 'no');
    expect(n.items.get(c.item.id)!.sprint).toBeUndefined();
    expect(cards(n).some((x) => x.key === c.key)).toBe(false);
  });
  it('someone else’s press never answers for the manager (the ask is not theirs)', () => {
    const c = card(s0, 'approval');
    const a = answerCall(s0, c, 'yes', '', now)!;
    const s = play(a.events.map((e) => ({ user: c.person!, e })));
    // The asker can't approve their own request: it is still waiting on Nick.
    expect(escalationsFor(s, 'nick').some((x) => x.ask.id === c.ask!.id && !x.ask.decision)).toBe(true);
  });
});

describe('Talk first', () => {
  const local = (y: number, m: number, dd: number, h = 9, min = 0) => new Date(y, m - 1, dd, h, min);
  it('comes back at the opening of the next business day', () => {
    // Nov 23, 2026 is a Monday.
    const mon = nextBusinessMorning(cfg, local(2026, 11, 23, 14, 30));
    expect([mon.getDate(), mon.getHours()]).toEqual([24, 8]);
    const fri = nextBusinessMorning(cfg, local(2026, 11, 27, 16, 0));
    expect([fri.getDate(), fri.getDay()]).toEqual([30, 1]);
    const sat = nextBusinessMorning(cfg, local(2026, 11, 28, 11, 0));
    expect(sat.getDate()).toBe(30);
  });
  it('skips a holiday', () => {
    const hol: HubConfig = { ...cfg, commStandard: { ...(cfg.commStandard ?? {}), holidays: ['2026-11-24'] } as HubConfig['commStandard'] };
    expect(nextBusinessMorning(hol, local(2026, 11, 23, 14, 30)).getDate()).toBe(25);
  });
  it('the card is away until then, then back in its place and marked', () => {
    const c = cards(s0)[0];
    const until = new Date(now.getTime() + 3600e3).toISOString();
    const away = cards(s0, { [c.key]: until });
    expect(away.some((x) => x.key === c.key)).toBe(false);
    expect(away.length).toBe(cards(s0).length - 1);
    expect(talkingFirst(s0, 'nick', now, { [c.key]: until })).toEqual({ count: 1, back: until });
    const back = callsFor(s0, 'nick', new Date(now.getTime() + 2 * 3600e3), { [c.key]: until });
    expect(back[0].key).toBe(c.key);
    expect(back[0].talked).toBe(true);
    expect(talkingFirst(s0, 'nick', new Date(now.getTime() + 2 * 3600e3), { [c.key]: until }).count).toBe(0);
  });
  it('forgets what was answered in the meantime', () => {
    expect(pruneLater({ 'esc:gone': '2099-01-01T00:00:00.000Z', [cards(s0)[0].key]: '2099-01-01T00:00:00.000Z' }, cards(s0).map((c) => c.key))).toEqual({ [cards(s0)[0].key]: '2099-01-01T00:00:00.000Z' });
  });
});

describe('the lines under the card', () => {
  it('the dispatcher’s line: how many to file, the oldest, and who has them', () => {
    const l = dispatcherLine(s0, now);
    expect(l.toFile).toBeGreaterThanOrEqual(6);
    expect(l.text).toMatch(/^Dispatcher \(Trey\) has \d+ to file, oldest \d+ (minutes?|hours?|business days?)/);
    const none = dispatcherLine(replay({ ...defaultConfig(), features: { myView: true } }, { ...snapshot, items: [] }, []), now);
    expect(none.text).toMatch(/has nothing to file$/);
  });
  it('tickets to file and tickets with no owner are not the manager’s cards or counts', () => {
    const keys = quietCounts(s0, 'nick', 'manager', now).map((q) => q.key);
    for (const gone of ['intake', 'unowned', 'approve', 'rolled', 'desk-esc', 'ticket-ask']) expect(keys).not.toContain(gone);
    expect(cards(s0).every((c) => c.item.column !== 'Intake' || !!c.ask)).toBe(true);
  });
  it('ready to close, duplicates and clashes stay as quiet counts, with the numbers Needs you had', () => {
    const old = decisionsFor(s0, 'nick', 'manager', now);
    const quiet = quietCounts(s0, 'nick', 'manager', now);
    for (const key of ['close', 'dupes', 'conflicts', 'escalated', 'standup']) expect(quiet.find((q) => q.key === key)?.count, key).toBe(old.find((o) => o.key === key)?.count);
  });
  it('an escalation is a card and never also a quiet count, with the desk on or off', () => {
    const offDesk = replay({ ...cfg, features: { ...cfg.features, desk: false, inTicket: false } }, snapshot, base);
    expect(callsFor(offDesk, 'nick', now).length).toBe(cards(s0).length);
    const plain = (s: HubState) => (s.asks ?? []).filter((a) => a.to === 'nick' && a.status === 'open' && !a.escalation && !a.nudge).length;
    for (const s of [s0, offDesk]) expect(quietCounts(s, 'nick', 'manager', now).find((q) => q.key === 'asks')?.count ?? 0).toBe(plain(s));
  });
  it('a takeover nobody acknowledged is a quiet count, not a card', () => {
    const all = decisionsFor(s0, 'nick', 'manager', now).find((o) => o.key === 'takeover')?.count ?? 0;
    const asCards = cards(s0).filter((c) => c.kind === 'takeover').length;
    const quiet = quietCounts(s0, 'nick', 'manager', now).find((q) => q.key === 'takeover')?.count ?? 0;
    expect(asCards + quiet).toBe(all);
  });
  it('communication today is one line with four numbers', () => {
    const c = commsToday(s0, now);
    expect(c.text).toMatch(/^\d+ first repl(y|ies) owed · \d+ updates? late · sent today: \d+ first repl(y|ies), \d+ updates?$/);
    const sent = play([{ user: 'wes', e: { type: 'item.reply', item: 'SD:48149', data: { via: 'Service Desk' } } }]);
    const after = commsToday(sent, new Date(Date.now() + 60e3));
    expect(after.firstSent + after.updatesSent).toBe(c.firstSent + c.updatesSent + 1);
  });
});

describe('your team right now', () => {
  it('the manager gets the too-much mark with the reason from the watch list', () => {
    const watch = watchList(s0, now);
    expect(watch.length).toBeGreaterThan(0);
    const rows = teamRows(s0, {}, 'manager', now);
    for (const w of watch) expect(rows.find((r) => r.user === w.user)?.tooMuch).toEqual(w.flags);
    expect(rows.filter((r) => r.tooMuch).length).toBe(watch.length);
  });
  it('a viewer and an analyst get the rows without it', () => {
    for (const role of ['viewer', 'analyst', undefined] as const) {
      const rows = teamRows(s0, {}, role, now);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.some((r) => 'tooMuch' in r)).toBe(false);
      expect(JSON.stringify(rows.map((r) => ({ ...r, item: undefined, unseen: undefined })))).not.toMatch(/open tickets \(team middle|in Doing \(limit|off their platforms/);
    }
  });
  it('the rows carry no minutes and no start or stop times', () => {
    for (const r of teamRows(s0, {}, 'manager', now)) expect(`${r.label} ${(r.tooMuch ?? []).join(' ')}`).not.toMatch(/\b\d+\s*(min|minutes)\b|\d{1,2}:\d{2}/);
  });
  it('the items export carries nothing from the watch list', () => {
    const csv = itemsCsv([...s0.items.values()], s0.config);
    for (const w of watchList(s0, now)) for (const f of w.flags) expect(csv).not.toContain(f);
    expect(csv).not.toMatch(/Too much/i);
  });
});
