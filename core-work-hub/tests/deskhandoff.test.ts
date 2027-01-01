// The dispatcher's desk: the handoff note. A handoff Monday at 8:00 AM, a holiday Monday, and the backup covering.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { handoffNote } from '../src/model/assist';
import { cleanHandoff, fillLists, gotItId, handoffFill, handoffFor, handoffPostText, handoffTurn, handoffView, newSince, savedLists, toSaved } from '../src/model/deskhandoff';
import type { HubConfig, HubEvent, HubState, Priority, TicketsSnapshot } from '../src/model/types';

// The default rotation: two-week shifts, Trey until Monday Nov 30, 2026 (8:00 AM), then Tabitha, then Michael.
let n = 0;
const local = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min);
const ev = (file: string, ts: Date, e: object): SourcedEvent => ({ file, event: { id: `e${++n}`, ts: ts.toISOString(), user: file, ...e } as HubEvent });
const TITLES = ['Card terminals offline at the east branch', 'Payroll export fails overnight', 'Badge printer jams', 'Shared calendar missing rooms', 'Loan form drops a field', 'Statement vendor portal times out', 'Old laptop reimage'];
const snapshot: TicketsSnapshot = {
  generatedAt: local(11, 1).toISOString(), generatedBy: 'test', mode: 'csv',
  items: TITLES.map((title, i) => ({ source: 'SD', source_id: String(100 + i), title, description: `Long description of ${title}`, source_status: 'Open', created: local(11, 23, 9, 0).toISOString() })),
};
const id = (k: number) => `SD:${100 + k}`;
const grade = (item: string, priority: Priority, owner?: string) =>
  ev('nick', local(11, 23, 10), { type: 'item.grade', item, data: { bucket: 'Support', priority, impact: 3, urgency: 3, effort: 1, system: 'ad', ...(owner ? { owner } : {}) } });
const move = (item: string, column = 'To Do') => ev('nick', local(11, 23, 11), { type: 'item.move', item, data: { column } });
const base: SourcedEvent[] = [
  grade(id(0), 'P1', 'wes'), move(id(0), 'Doing'),
  grade(id(1), 'P2', 'michael'), move(id(1)),
  // 102 stays in Intake, ungraded: not filed.
  grade(id(3), 'P3'), move(id(3)), // filed, nobody has it
  grade(id(4), 'P3', 'noelle'), move(id(4)),
  ev('noelle', local(11, 25, 14), { type: 'item.reply', item: id(4), data: { via: 'email', kind: 'update', nextUpdate: '2026-12-01' } }),
  grade(id(5), 'P3', 'wes'), move(id(5)),
  ev('wes', local(11, 25, 15), { type: 'item.update', item: id(5), data: { wait: { on: 'vendor', until: '2026-12-03' } } }),
  grade(id(6), 'P4', 'wes'), move(id(6)),
  ev('wes', local(11, 25, 16), { type: 'item.reply', item: id(6), data: { via: 'email', kind: 'update', nextUpdate: '2026-12-10' } }),
];
const cfg = (patch: Partial<HubConfig> = {}, desk = true): HubConfig => ({ ...defaultConfig(), features: desk ? { desk: true } : {}, ...patch });
const state = (c: HubConfig, more: SourcedEvent[] = []): HubState => replay(c, snapshot, [...base, ...more]);

const FRI = local(11, 27, 15, 40);
/** Trey hands over on Friday afternoon, exactly as the desk does. */
const handOver = (c: HubConfig, line = 'Statement vendor calls back Tuesday morning.', at = FRI): SourcedEvent => {
  const s = state(c);
  const v = handoffView(s, 'trey', at)!;
  const note = toSaved(handoffFill(s, at), v.out!.day, v.out!.to, line);
  return ev('trey', at, { type: 'feed.post', data: { id: 'ho-1', text: handoffPostText(c, note), kind: 'headsup', handoff: note } });
};
const gotIt = (who: string, at: Date): SourcedEvent => ev(who, at, { type: 'feed.reply', data: { post: 'ho-1', id: gotItId(who), text: 'Got it.' } });

describe('the switch', () => {
  it('off: nothing shows, and the copied note reads as it did', () => {
    const s = state(cfg({}, false), []);
    expect(handoffView(s, 'trey', FRI)).toBeUndefined();
    const t = handoffNote(s, 'trey', 'tabitha', FRI);
    expect(t).toMatch(/^Dispatch handoff: Trey → Tabitha/);
    expect(t).toMatch(/Open P1s: 1\n/);
    expect(t).toMatch(/Waiting on someone else: \d+/);
    expect(t).not.toMatch(/P2s/);
  });
  it('on: the copied note names P1s and P2s with owners, what is loose, what is promised and what waits on a vendor', () => {
    const t = handoffNote(state(cfg()), 'trey', 'tabitha', FRI);
    expect(t).toMatch(/Open P1s and P2s: 2\n {2}- P1 #100 .*\(Wes\)\n {2}- P2 #101 .*\(Michael\)/);
    expect(t).toMatch(/Not filed or assigned: 2/);
    expect(t).toMatch(/Updates promised in the next 3 business days: 1\n {2}- #104/);
    expect(t).toMatch(/Waiting on a vendor: 1\n {2}- #105/);
  });
});

describe('the last afternoon of a shift', () => {
  it('opens at noon on the last workday before the 8:00 AM handoff, for the dispatcher only', () => {
    const s = state(cfg());
    expect(handoffTurn(s.config, FRI)).toMatchObject({ shift: { analyst: 'trey', to: '2026-11-30' }, next: { analyst: 'tabitha' } });
    expect(handoffTurn(s.config, FRI)!.end.getTime()).toBe(local(11, 30, 8).getTime());
    expect(handoffView(s, 'trey', local(11, 26, 15))).toBeUndefined(); // Thursday
    expect(handoffView(s, 'trey', local(11, 27, 11, 59))).toBeUndefined();
    expect(handoffView(s, 'trey', local(11, 27, 12))?.out).toMatchObject({ day: '2026-11-30', to: 'tabitha' });
    expect(handoffView(s, 'trey', local(11, 28, 10))?.out).toBeTruthy(); // still there over the weekend
    expect(handoffView(s, 'wes', FRI)).toBeUndefined();
    expect(handoffView(s, 'tabitha', FRI)).toBeUndefined();
  });
  it('a holiday on Friday moves the last afternoon back to the workday before', () => {
    const s = state(cfg({ commStandard: { holidays: ['2026-11-26', '2026-11-27'] } }));
    expect(handoffTurn(s.config, FRI)!.opens.getTime()).toBe(local(11, 25, 12).getTime());
    expect(handoffView(s, 'trey', local(11, 25, 13))?.out).toBeTruthy();
  });
  it('fills itself in', () => {
    const s = state(cfg());
    const f = handoffFill(s, FRI);
    expect(f.open.map((r) => [r.item.id, r.pri, r.owner])).toEqual([[id(0), 'P1', 'wes'], [id(1), 'P2', 'michael']]);
    expect(f.unfiled.map((i) => i.id)).toEqual([id(2)]);
    expect(f.unassigned.map((i) => i.id)).toEqual([id(3)]);
    // Friday + 3 business days = Wednesday Dec 2: Dec 1 is on the note, Dec 10 is not.
    expect(f.promised.map((r) => [r.item.id, r.date, r.owner])).toEqual([[id(4), '2026-12-01', 'noelle']]);
    expect(f.vendor.map((r) => [r.item.id, r.owner, r.until])).toEqual([[id(5), 'wes', '2026-12-03']]);
    const l = fillLists(s, f);
    expect(l.open[0]).toMatchObject({ label: `#100 ${TITLES[0]}`, detail: 'Wes', pri: 'P1' });
    expect(l.loose.map((r) => r.detail)).toEqual(['not filed yet', 'no owner yet']);
  });
  it('the backup covering on the last afternoon can hand over', () => {
    const c = cfg({ timeOff: [{ id: 'o1', username: 'trey', from: '2026-11-27', to: '2026-11-27', kind: 'pto' }] });
    const v = handoffView(state(c), 'tabitha', FRI);
    expect(v?.out).toMatchObject({ day: '2026-11-30', to: 'tabitha' });
  });
});

describe('what is saved', () => {
  it('carries ids, owners, dates and the added line: never a title or a description', () => {
    const c = cfg();
    const e = handOver(c);
    const json = JSON.stringify(e.event);
    for (const t of TITLES) expect(json).not.toContain(t);
    expect(json).not.toContain('Long description');
    expect(json).toContain('Statement vendor calls back Tuesday morning.');
    const saved = handoffFor(state(c, [e]), '2026-11-30')!;
    expect(saved.note).toMatchObject({ day: '2026-11-30', to: 'tabitha', open: [{ id: id(0), pri: 'P1', owner: 'wes' }, { id: id(1), pri: 'P2', owner: 'michael' }], unfiled: [id(2)], unassigned: [id(3)], promised: [{ id: id(4), date: '2026-12-01', owner: 'noelle' }], vendor: [{ id: id(5), owner: 'wes', until: '2026-12-03' }] });
    expect(saved.post.text).toBe('Support handoff to Tabitha for Monday, Nov 30. 2 open P1s and P2s, 2 not filed or assigned, 1 update promised, 1 waiting on a vendor. Statement vendor calls back Tuesday morning.');
  });
  it('anything that is not an id, a person or a date is dropped on the way in', () => {
    const h = cleanHandoff({ day: '2026-11-30', to: 'tabitha', title: 'x', open: [{ id: 'SD:1', pri: 'P1', owner: 'wes', title: 'Secret' }, { id: 'has space', pri: 'P1' }, { id: 'SD:2', pri: 'P3' }], unfiled: ['SD:3', 7, 'a b'], unassigned: 'no', promised: [{ id: 'SD:4', date: 'soon' }, { id: 'SD:5', date: '2026-12-01', note: 'text' }], vendor: [{ id: 'SD:6', until: 'x' }], line: `  ${'y'.repeat(400)}  ` })!;
    expect(h.open).toEqual([{ id: 'SD:1', pri: 'P1', owner: 'wes' }]);
    expect(h.unfiled).toEqual(['SD:3']);
    expect(h.unassigned).toEqual([]);
    expect(h.promised).toEqual([{ id: 'SD:5', date: '2026-12-01' }]);
    expect(h.vendor).toEqual([{ id: 'SD:6' }]);
    expect(h.line).toHaveLength(280);
    expect(JSON.stringify(h)).not.toContain('Secret');
    expect(cleanHandoff({ open: [] })).toBeUndefined();
    expect(cleanHandoff('text')).toBeUndefined();
  });
  it('a post whose handoff does not read cleanly is still an ordinary post', () => {
    const s = state(cfg(), [ev('trey', FRI, { type: 'feed.post', data: { id: 'p9', text: 'Heads up', handoff: 'nonsense' } })]);
    expect(s.feed!.find((p) => p.id === 'p9')).toMatchObject({ text: 'Heads up' });
    expect(s.feed!.find((p) => p.id === 'p9')!.handoff).toBeUndefined();
  });
  it('handing over again replaces the note', () => {
    const c = cfg();
    const first = handOver(c, 'First line.');
    const s1 = state(c, [first]);
    const note2 = toSaved(handoffFill(s1, local(11, 27, 16, 30)), '2026-11-30', 'tabitha', 'Second line.');
    const s2 = state(c, [first, ev('trey', local(11, 27, 16, 30), { type: 'feed.remove', data: { post: 'ho-1' } }), ev('trey', local(11, 27, 16, 30), { type: 'feed.post', data: { id: 'ho-2', text: handoffPostText(c, note2), kind: 'headsup', handoff: note2 } })]);
    expect(handoffFor(s2, '2026-11-30')!.note.line).toBe('Second line.');
  });
});

describe('a handoff Monday', () => {
  const c = cfg();
  const note = handOver(c);
  it('8:00 AM: the incoming dispatcher sees it first, and the outgoing one is done', () => {
    const s = state(c, [note]);
    expect(handoffView(s, 'tabitha', local(11, 30, 7, 59))).toBeUndefined();
    expect(handoffView(s, 'trey', local(11, 30, 7, 59))?.out?.saved).toBeTruthy();
    const v = handoffView(s, 'tabitha', local(11, 30, 8, 0))!;
    expect(v.out).toBeUndefined();
    expect(v.in).toMatchObject({ day: '2026-11-30', from: 'trey', first: true });
    expect(v.in!.saved!.note.line).toBe('Statement vendor calls back Tuesday morning.');
    expect(handoffView(s, 'trey', local(11, 30, 8, 0))).toBeUndefined();
    expect(handoffView(s, 'wes', local(11, 30, 8, 0))).toBeUndefined();
  });
  it('Got it is recorded once, and the note stays readable afterwards', () => {
    const at = local(11, 30, 8, 5);
    const s = state(c, [note, gotIt('tabitha', at), gotIt('tabitha', local(11, 30, 8, 6))]);
    const v = handoffView(s, 'tabitha', local(11, 30, 8, 10))!;
    expect(v.in).toMatchObject({ first: false, mine: { ts: at.toISOString() } });
    expect(v.in!.saved!.got).toEqual([{ user: 'tabitha', ts: at.toISOString() }]);
    expect(s.audit.filter((a) => a.event.type === 'feed.reply' && a.rejected)).toHaveLength(1); // the second press
    // Days later it can still be read, with titles looked up here.
    const later = handoffView(s, 'tabitha', local(12, 9, 14))!;
    expect(later.in).toMatchObject({ first: false });
    const l = savedLists(s, later.in!.saved!.note);
    expect(l.open.map((r) => r.label)).toEqual([`#100 ${TITLES[0]}`, `#101 ${TITLES[1]}`]);
    expect(l.promised[0].detail).toMatch(/Dec 1, Noelle/);
    expect(l.vendor[0].detail).toMatch(/Wes, look again .*Dec 3/);
  });
  it('shows what closed and what came in since the note was written', () => {
    // Service Desk closed the P1 over the weekend, and another ticket was raised to P2.
    const closed: TicketsSnapshot = { ...snapshot, items: snapshot.items.map((t, i) => (i === 0 ? { ...t, source_status: 'Closed' } : t)) };
    const s = replay(c, closed, [...base, note, ev('nick', local(11, 29, 10), { type: 'item.reprioritize', item: id(4), data: { priority: 'P2', reason: 'Quarter end' } })]);
    const saved = handoffFor(s, '2026-11-30')!;
    expect(savedLists(s, saved.note).open[0]).toMatchObject({ closed: true, detail: 'closed since' });
    expect(newSince(s, saved.note, local(11, 30, 8)).map((r) => r.id)).toEqual([id(4)]);
  });
  it('someone else pressing a reply with that id, or an ordinary reply, is not Got it', () => {
    const s = state(c, [note, ev('wes', local(11, 30, 8, 1), { type: 'feed.reply', data: { post: 'ho-1', id: gotItId('tabitha'), text: 'Got it.' } }), ev('michael', local(11, 30, 8, 2), { type: 'feed.reply', data: { post: 'ho-1', id: 'r1', text: 'Thanks' } })]);
    expect(handoffFor(s, '2026-11-30')!.got).toEqual([]);
    expect(handoffView(s, 'tabitha', local(11, 30, 9))!.in!.first).toBe(true);
  });
  it('no note handed over: the incoming one is told, through the first workday only', () => {
    const s = state(c);
    expect(handoffView(s, 'tabitha', local(11, 30, 9))!.in).toMatchObject({ from: 'trey', first: false });
    expect(handoffView(s, 'tabitha', local(11, 30, 9))!.in!.saved).toBeUndefined();
    expect(handoffView(s, 'tabitha', local(12, 1, 9))).toBeUndefined();
  });
});

describe('a holiday Monday', () => {
  const c = cfg({ commStandard: { holidays: ['2026-11-30'] } });
  it('the note is still written on Friday afternoon and the handoff is still Monday at 8:00 AM', () => {
    const t = handoffTurn(c, FRI)!;
    expect(t.opens.getTime()).toBe(local(11, 27, 12).getTime());
    expect(t.end.getTime()).toBe(local(11, 30, 8).getTime());
  });
  it('the incoming dispatcher sees it first whenever they open the hub: on the holiday, or on Tuesday', () => {
    const s = state(c, [handOver(c)]);
    expect(handoffView(s, 'tabitha', local(11, 30, 10))!.in!.first).toBe(true);
    expect(handoffView(s, 'tabitha', local(12, 1, 8, 30))!.in!.first).toBe(true);
    const got = state(c, [handOver(c), gotIt('tabitha', local(12, 1, 8, 31))]);
    expect(handoffView(got, 'tabitha', local(12, 1, 9))!.in).toMatchObject({ first: false });
  });
  it('with no note, "nothing was handed over" lasts through Tuesday, the first workday', () => {
    const s = state(c);
    expect(handoffView(s, 'tabitha', local(12, 1, 9))!.in).toMatchObject({ from: 'trey', first: false });
    expect(handoffView(s, 'tabitha', local(12, 2, 9))).toBeUndefined();
  });
});

describe('the backup covering on handoff Monday', () => {
  // Tabitha takes over on Monday but is off that day: Michael, her backup, has the desk.
  const c = cfg({ timeOff: [{ id: 'o1', username: 'tabitha', from: '2026-11-30', to: '2026-11-30', kind: 'pto' }] });
  const note = handOver(c);
  it('the backup sees the note first and presses Got it', () => {
    const s = state(c, [note]);
    expect(handoffView(s, 'michael', local(11, 30, 7, 59))).toBeUndefined();
    expect(handoffView(s, 'michael', local(11, 30, 8, 0))!.in).toMatchObject({ from: 'trey', first: true });
    const got = state(c, [note, gotIt('michael', local(11, 30, 8, 10))]);
    expect(handoffView(got, 'michael', local(11, 30, 9))!.in).toMatchObject({ first: false });
    expect(handoffView(got, 'wes', local(11, 30, 9))).toBeUndefined();
  });
  it('the dispatcher still sees it first when they are back, with the backup’s Got it on it', () => {
    const got = state(c, [note, gotIt('michael', local(11, 30, 8, 10))]);
    const v = handoffView(got, 'tabitha', local(12, 1, 8, 30))!;
    expect(v.in!.first).toBe(true);
    expect(v.in!.saved!.got.map((g) => g.user)).toEqual(['michael']);
    // Michael is no longer covering on Tuesday: nothing on his screen.
    expect(handoffView(got, 'michael', local(12, 1, 8, 30))).toBeUndefined();
  });
  it('someone covering lunch can read the note but is not asked to press Got it', () => {
    const s = state(c, [note, gotIt('tabitha', local(12, 1, 8, 31)), ev('tabitha', local(12, 1, 12), { type: 'away.set', data: { until: local(12, 1, 13).toISOString(), kind: 'lunch' } })]);
    const v = handoffView(s, 'michael', local(12, 1, 12, 15))!;
    expect(v.in).toMatchObject({ first: false });
    expect(v.in!.saved).toBeTruthy();
  });
});
