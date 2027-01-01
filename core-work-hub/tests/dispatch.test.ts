// Dispatcher basics: every rule behind the switch, with explicit clocks. Off must read exactly as before.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { addBusinessDays, addBusinessMinutes, commStatus, commTemplate, noticesFor, standardOf } from '../src/model/comms';
import { priorityStandardOf, responseTargets } from '../src/model/priority';
import { checkWip, suggestOwner, supportNow } from '../src/model/logic';
import { planAssignments } from '../src/model/assign';
import { dispatchOwner, firstReplyOwner, firstReplyText, hasHardDeadline, holdNeedsApproval, overrideNeedsReason, reasonNeeded } from '../src/model/dispatch';
import { firstRepliesOwed, nextUpdateDate, owesFirstReply } from '../src/model/dispatchComms';
import { effectiveGrade, withReasonCheck, type Draft } from '../src/components/GradeForm';
import { LESSONS, setDispatchWording } from '../src/training/lessons';
import type { HubConfig, HubEvent, Priority, TicketsSnapshot, WorkItem } from '../src/model/types';

// Trey is on support and tabitha is his backup.
// Nov 23, 2026 is a Monday.
let n = 0;
const local = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min);
const ev = (file: string, ts: Date, e: object): SourcedEvent => ({ file, event: { id: `e${++n}`, ts: ts.toISOString(), user: file, ...e } as HubEvent });
const snap = (items: Partial<TicketsSnapshot['items'][0]>[]): TicketsSnapshot => ({
  generatedAt: local(11, 1).toISOString(),
  generatedBy: 'test',
  mode: 'csv',
  items: items.map((t, i) => ({ source: 'SD', source_id: String(100 + i), title: `T${i}`, source_status: 'Open', created: local(11, 23, 9, 0).toISOString(), ...t })),
});
const grade = (ts: Date, item: string, priority: Priority, owner = 'wes', extra: object = {}) =>
  ev('nick', ts, { type: 'item.grade', item, data: { bucket: 'Support', priority, impact: 3, urgency: 3, effort: 1, system: 'ad', owner, ...extra } });
const move = (ts: Date, item: string, column = 'To Do') => ev('nick', ts, { type: 'item.move', item, data: { column } });
// Trey's shift is pinned (a cover entry wins over the rotation), so the tests don't depend on the handoff day.
const PINNED = [{ analyst: 'trey', backup: 'tabitha', from: '2000-01-01', to: '2099-12-31' }] as HubConfig['dispatch'];
const on = (patch: Partial<HubConfig> = {}): HubConfig => ({ ...defaultConfig(), dispatch: PINNED, features: { dispatch: true }, ...patch });
const off = (patch: Partial<HubConfig> = {}): HubConfig => ({ ...defaultConfig(), dispatch: PINNED, ...patch });
const MON = '2026-11-23';

describe('the next-update date fits the priority', () => {
  it('on: P1 today, P2 the next business day, P3 two business days, P4 a week', () => {
    const now = local(11, 23, 10); // Monday
    expect(nextUpdateDate(on(), 'P1', now)).toBe('2026-11-23');
    expect(nextUpdateDate(on(), 'P2', now)).toBe('2026-11-24');
    expect(nextUpdateDate(on(), 'P3', now)).toBe('2026-11-25');
    expect(nextUpdateDate(on(), 'P4', now)).toBe('2026-11-30');
    expect(nextUpdateDate(on(), undefined, now)).toBe('2026-11-30'); // ungraded follows P4
  });
  it('on: weekends and the holidays in the settings do not count', () => {
    const fri = local(11, 27, 16);
    expect(nextUpdateDate(on(), 'P2', fri)).toBe('2026-11-30'); // Friday → Monday
    expect(nextUpdateDate(on(), 'P3', fri)).toBe('2026-12-01');
    const hol = on({ commStandard: { holidays: ['2026-11-26'] } as HubConfig['commStandard'] });
    expect(nextUpdateDate(hol, 'P2', local(11, 25, 10))).toBe('2026-11-27'); // Thursday is a holiday
    expect(nextUpdateDate(hol, 'P3', local(11, 25, 10))).toBe('2026-11-30');
    expect(nextUpdateDate(on(), 'P2', local(11, 28, 11))).toBe('2026-11-30'); // filed on a Saturday
  });
  it('off: as before, today for a P1 and a week for everything else', () => {
    const now = local(11, 23, 10);
    expect(nextUpdateDate(off(), 'P1', now)).toBe('2026-11-23');
    for (const p of ['P2', 'P3', 'P4'] as Priority[]) expect(nextUpdateDate(off(), p, now)).toBe('2026-11-30');
  });
});

describe('the first reply', () => {
  const build = (cfg: HubConfig, p: Priority = 'P3', owner = 'wes') => replay(cfg, snap([{ requester: 'Dana' }]), [grade(local(11, 23, 9, 5), 'SD:100', p, owner), move(local(11, 23, 9, 5), 'SD:100')]);
  it('on: written from the dispatcher and names the owner, with the number and the next-update date', () => {
    const s = build(on());
    const t = firstReplyText(s, s.items.get('SD:100')!, { owner: 'wes', next: '2026-11-25', me: 'trey', today: MON });
    expect(t).toContain('this is Trey with IT Core');
    expect(t).toContain('#100');
    expect(t).toContain('Wes has it');
    expect(t).toMatch(/by Wednesday, November 25/);
    expect(t).not.toMatch(/taken ownership/);
    // The same words come out of the shared template, so Log update drafts them too.
    expect(commTemplate(s, s.items.get('SD:100')!, 'first', '2026-11-25', 'trey')).toContain('Wes has it');
  });
  it('on: the owner writing their own says “I have it”, and a P1 says today', () => {
    const s = build(on(), 'P1', 'trey');
    const t = firstReplyText(s, s.items.get('SD:100')!, { owner: 'trey', next: MON, me: 'trey', today: MON });
    expect(t).toContain('I have it, and you\'ll hear from me again today');
  });
  it('off: the draft is the old one', () => {
    const s = build(off());
    expect(commTemplate(s, s.items.get('SD:100')!, 'first', '2026-11-25', 'wes')).toContain("I've taken ownership of ticket #100");
  });
  it('on: until it is sent, the first reply is the dispatcher’s, whatever the priority (off: the owner’s for P3 and P4)', () => {
    const now = local(11, 23, 9, 30);
    for (const p of ['P3', 'P4'] as Priority[]) {
      const a = build(on(), p);
      const st = commStatus(a, a.items.get('SD:100')!, now)!;
      expect([st.kind, st.responsible]).toEqual(['first', 'trey']);
      expect(st.why).toBe('First reply: the dispatcher sends it');
      const b = build(off(), p);
      expect(commStatus(b, b.items.get('SD:100')!, now)!.responsible).toBe('wes');
    }
    const p2 = build(on(), 'P2');
    expect(commStatus(p2, p2.items.get('SD:100')!, now)!.responsible).toBe('trey');
  });
  it('on: while the dispatcher is at lunch, the backup covering owes it', () => {
    const s = build(on());
    const now = local(11, 23, 12, 10);
    s.away = { trey: { until: local(11, 23, 13, 0).toISOString(), kind: 'lunch' } };
    expect(supportNow(s, now).analyst).toBe('tabitha');
    expect(firstReplyOwner(s, now)).toBe('tabitha');
    expect(commStatus(s, s.items.get('SD:100')!, now)!.responsible).toBe('tabitha');
    expect(noticesFor(s, 'tabitha', local(11, 23, 12, 10)).map((x) => x.item.id)).toEqual([]); // not due soon yet: nothing to nag about
    // Back from lunch: it is the dispatcher's again.
    expect(commStatus(s, s.items.get('SD:100')!, local(11, 23, 13, 5))!.responsible).toBe('trey');
  });
  it('posting it stops the first-response clock, and the ticket leaves the owed list', () => {
    const base = [grade(local(11, 23, 9, 5), 'SD:100', 'P3'), move(local(11, 23, 9, 5), 'SD:100')];
    const before = replay(on(), snap([{}]), base);
    expect(owesFirstReply(before, before.items.get('SD:100')!, local(11, 23, 9, 30))).toBe(true);
    expect(firstRepliesOwed(before, local(11, 23, 9, 30)).map((i) => i.id)).toEqual(['SD:100']);
    const after = replay(on(), snap([{}]), [...base, ev('trey', local(11, 23, 9, 40), { type: 'item.reply', item: 'SD:100', data: { via: 'hub', kind: 'first', nextUpdate: '2026-11-25' } })]);
    const st = commStatus(after, after.items.get('SD:100')!, local(11, 23, 9, 45))!;
    expect(st.kind).toBe('update');
    expect(after.items.get('SD:100')!.next_update_due).toBe('2026-11-25');
    expect(firstRepliesOwed(after, local(11, 23, 9, 45))).toEqual([]);
  });
  it('a ticket that already has a first response in Service Desk owes none; tickets still in Intake are not listed', () => {
    const s = replay(on(), snap([{ responded: local(11, 23, 9, 20).toISOString() }, {}]), [grade(local(11, 23, 9, 5), 'SD:100', 'P3'), move(local(11, 23, 9, 5), 'SD:100')]);
    expect(owesFirstReply(s, s.items.get('SD:100')!, local(11, 23, 9, 30))).toBe(false);
    expect(owesFirstReply(s, s.items.get('SD:101')!, local(11, 23, 9, 30))).toBe(true); // ungraded, still in Intake
    expect(firstRepliesOwed(s, local(11, 23, 9, 30))).toEqual([]);
  });
});

describe('P1 first reply', () => {
  const p1Due = (cfg: HubConfig) => {
    const s = replay(cfg, snap([{}]), [grade(local(11, 23, 9, 1), 'SD:100', 'P1')]);
    return commStatus(s, s.items.get('SD:100')!, local(11, 23, 9, 30))!.due;
  };
  it('on: 2 business hours, and hourly updates stay', () => {
    const ps = priorityStandardOf(on());
    expect([ps.P1.respond, ps.P1.respondUnit, ps.P1.update, ps.P1.updateUnit]).toEqual([2, 'h', 1, 'h']);
    expect(p1Due(on()).getHours()).toBe(11);
    expect(responseTargets(on()).p1First).toBe('2 business hours');
  });
  it('off: the stored built-in value is untouched (1 business hour)', () => {
    expect(priorityStandardOf(off()).P1.respond).toBe(1);
    expect(p1Due(off()).getHours()).toBe(10);
  });
  it('on: a value saved in Settings wins, so an old saved 1 stays until it is changed there', () => {
    const saved = on({ priorityStandard: { P1: { respond: 1, respondUnit: 'h', update: 1, updateUnit: 'h', resolveDays: 1 } } });
    expect(priorityStandardOf(saved).P1.respond).toBe(1);
    expect(priorityStandardOf(on({ priorityStandard: { P1: { respond: 3, respondUnit: 'h', update: 1, updateUnit: 'h', resolveDays: 1 } } })).P1.respond).toBe(3);
  });
  it('the training wording follows the switch', () => {
    const comms = LESSONS.find((l) => l.id === 'comms')!;
    setDispatchWording(off());
    expect(comms.why).toContain('P1 within an hour and hourly');
    setDispatchWording(on());
    expect(comms.why).toContain('P1 within 2 business hours and hourly');
    expect(JSON.stringify(LESSONS)).not.toMatch(/within an hour and hourly|projects pause\./);
    setDispatchWording(undefined);
    expect(JSON.stringify(LESSONS)).toContain('During your support week, projects pause.');
  });
});

describe('owner suggestions', () => {
  // ad: cathy (primary), wes (secondary), michael (third). network: trey (primary, on support), michael, wes.
  const state = (cfg: HubConfig, events: SourcedEvent[] = [], items: Partial<TicketsSnapshot['items'][0]>[] = [{}]) => replay(cfg, snap(items), events);
  const opts = (priority: Priority) => ({ priority, effort: 2, bucket: 'Support' as const, today: MON });
  it('a P1 goes to the primary', () => {
    const r = dispatchOwner(state(on()), 'ad', 'SD:100', opts('P1'))!;
    expect([r.username, r.slot]).toEqual(['cathy', 'primary']);
    expect(r.reason).toMatch(/^P1 goes to the primary for Active Directory/);
    expect(r.reason).toContain('Would finish soonest:'); // the earlier rule, kept as a note
  });
  it('a P1 with the primary out goes to the secondary, then the third backup', () => {
    const out = (u: string) => ({ id: 'o-' + u, username: u, from: '2026-11-20', to: '2026-11-27', kind: 'pto' as const });
    const a = dispatchOwner(state(on({ timeOff: [out('cathy')] })), 'ad', 'SD:100', opts('P1'))!;
    expect([a.username, a.slot]).toEqual(['wes', 'secondary']);
    expect(a.reason).toContain('Cathy is out');
    const b = dispatchOwner(state(on({ timeOff: [out('cathy'), out('wes')] })), 'ad', 'SD:100', opts('P1'))!;
    expect([b.username, b.slot]).toEqual(['michael', 'third']);
    // Nobody listed can take it: no suggestion, so the hub asks.
    expect(dispatchOwner(state(on({ timeOff: [out('cathy'), out('wes'), out('michael')] })), 'ad', 'SD:100', opts('P1'))).toBeUndefined();
  });
  it('the dispatcher owning the system: it goes to the secondary, then the third backup, never back to them', () => {
    for (const p of ['P1', 'P3'] as Priority[]) {
      const r = dispatchOwner(state(on()), 'network', 'SD:100', opts(p))!;
      expect([r.username, r.slot]).toEqual(['michael', 'secondary']);
      expect(r.reason).toContain('Trey is on support');
    }
    const secOut = on({ timeOff: [{ id: 'o', username: 'michael', from: '2026-11-20', to: '2026-11-27', kind: 'pto' }] });
    const r = dispatchOwner(state(secOut), 'network', 'SD:100', opts('P3'))!;
    expect([r.username, r.slot]).toEqual(['wes', 'third']);
    // A system where the dispatcher is only the third backup is not affected.
    expect(dispatchOwner(state(on()), 'm365', 'SD:100', opts('P1'))!.username).toBe('wes');
  });
  it('the backup covering lunch changes who files, not who is on the support shift', () => {
    const s = state(on());
    s.away = { trey: { until: new Date(Date.now() + 3600e3).toISOString(), kind: 'lunch' } };
    // Trey is still the one on the support shift, so his own system still goes to the secondary...
    expect(dispatchOwner(s, 'network', 'SD:100', opts('P2'))!.username).toBe('michael');
    // ...and the backup (tabitha) can still be suggested for her own systems while she covers.
    expect(dispatchOwner(s, 'endpoint', 'SD:100', opts('P1'))!.username).toBe('tabitha');
  });
  it('the rest: whoever of primary and secondary has fewer open tickets', () => {
    // Cathy has two open tickets, Wes one.
    const evs = [grade(local(11, 20, 9), 'SD:101', 'P3', 'cathy'), move(local(11, 20, 9), 'SD:101'), grade(local(11, 20, 10), 'SD:102', 'P3', 'cathy'), move(local(11, 20, 10), 'SD:102'), grade(local(11, 20, 11), 'SD:103', 'P3', 'wes'), move(local(11, 20, 11), 'SD:103')];
    const s = state(on(), evs, [{}, {}, {}, {}]);
    const r = dispatchOwner(s, 'ad', 'SD:100', opts('P3'))!;
    expect([r.username, r.slot]).toEqual(['wes', 'secondary']);
    expect(r.reason).toMatch(/^Fewer open tickets: Cathy 2, Wes 1/);
    // A P1 on the same system still goes to the primary, whatever the counts.
    expect(dispatchOwner(s, 'ad', 'SD:100', opts('P1'))!.username).toBe('cathy');
  });
  it('the rest, when even: primary and secondary alternate', () => {
    const none = state(on());
    expect(dispatchOwner(none, 'ad', 'SD:100', opts('P3'))!.username).toBe('cathy'); // first one: the primary
    // One each, and the last ad ticket went to cathy: wes is next.
    const a = state(on(), [grade(local(11, 20, 9), 'SD:101', 'P3', 'wes'), move(local(11, 20, 9), 'SD:101'), grade(local(11, 20, 10), 'SD:102', 'P3', 'cathy'), move(local(11, 20, 10), 'SD:102')], [{}, {}, {}]);
    const ra = dispatchOwner(a, 'ad', 'SD:100', opts('P3'))!;
    expect(ra.username).toBe('wes');
    expect(ra.reason).toMatch(/^Even at 1 open each · the last Active Directory .* ticket went to Cathy/);
    // The other way round: the last one went to wes, so cathy is next.
    const b = state(on(), [grade(local(11, 20, 9), 'SD:101', 'P3', 'cathy'), move(local(11, 20, 9), 'SD:101'), grade(local(11, 20, 10), 'SD:102', 'P3', 'wes'), move(local(11, 20, 10), 'SD:102')], [{}, {}, {}]);
    expect(dispatchOwner(b, 'ad', 'SD:100', opts('P3'))!.username).toBe('cathy');
  });
  it('suggestOwner follows the switch, and off is the old rule (soonest finish, dispatcher not skipped)', () => {
    expect(suggestOwner(state(on()), 'network', 'SD:100', opts('P3'))!.username).toBe('michael');
    const old = suggestOwner(state(off()), 'network', 'SD:100', opts('P3'))!;
    expect(old.reason).toMatch(/could finish it/);
    expect(old.reason).not.toMatch(/Would finish soonest|on support ·/);
  });
  it('the team rotation does not hand the dispatcher work on their own systems', () => {
    // Everyone else listed for network is out, so the map has nobody: the rotation picks, but never trey.
    const out = (u: string) => ({ id: 'o-' + u, username: u, from: '2000-01-01', to: '2099-12-31', kind: 'pto' as const });
    const cfg = on({ timeOff: [out('michael'), out('wes')] });
    const s = replay(cfg, snap([{ subcategory: 'x' }]), []);
    s.items.get('SD:100')!.system = 'network';
    const rec = planAssignments(s, [s.items.get('SD:100')!]).get('SD:100')!;
    expect(rec.how).toBe('rotation');
    expect(rec.username).toBeTruthy();
    expect(rec.username).not.toBe('trey');
  });
});

describe('projects on a support shift', () => {
  const proj = (extra: Partial<WorkItem>): WorkItem => ({ id: 'H:1', source: 'Hub', title: 'P', column: 'To Do', bucket: 'Project', owner: 'trey', created: local(11, 2).toISOString(), source_status: '', ...extra } as WorkItem);
  // checkWip reads today's shift, so pin the shift to whenever the test runs.
  const shift = (cfg: HubConfig): HubConfig => cfg;
  it('the due date on the item is the hard deadline (Wrike brings its own); a Service Desk SLA time is not one', () => {
    expect(hasHardDeadline(proj({ due_by: '2027-01-29' }))).toBe(true);
    expect(hasHardDeadline(proj({ source: 'Wrike', due_by: '2027-01-29T17:00:00Z' }))).toBe(true);
    expect(hasHardDeadline(proj({}))).toBe(false);
    expect(hasHardDeadline(proj({ source: 'SD', due_by: '2027-01-29T17:00:00Z' }))).toBe(false);
    expect(hasHardDeadline(proj({ due_by: 'soon' }))).toBe(false);
  });
  it('on: a project with a hard deadline keeps moving, one without still pauses', () => {
    const s = replay(shift(on()), snap([]), []);
    expect(checkWip(s, proj({ due_by: '2027-01-29' }), 'trey', 'Doing').ok).toBe(true);
    const r = checkWip(s, proj({}), 'trey', 'Doing');
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toMatch(/projects without a hard deadline are paused during a support shift/);
    // Someone who is not on support is not affected, and neither is ticket work.
    expect(checkWip(s, proj({ owner: 'wes' }), 'wes', 'Doing').ok).toBe(true);
    expect(checkWip(s, proj({ bucket: 'Support' }), 'trey', 'Doing').ok).toBe(true);
  });
  it('off: every project pauses, with the old words', () => {
    const s = replay(shift(off()), snap([]), []);
    for (const due_by of [undefined, '2027-01-29']) {
      const r = checkWip(s, proj({ due_by }), 'trey', 'Doing');
      expect(r.ok).toBe(false);
      expect(r.messages[0]).toMatch(/: projects are paused during a support shift\.$/);
    }
  });
  it('putting a hard-deadline project on hold asks for the manager’s approval (only with the switch on)', () => {
    expect(holdNeedsApproval(on(), proj({ due_by: '2027-01-29' }))).toBe(true);
    expect(holdNeedsApproval(on(), proj({}))).toBe(false);
    expect(holdNeedsApproval(on(), proj({ bucket: 'Support', due_by: '2027-01-29' }))).toBe(false);
    expect(holdNeedsApproval(off(), proj({ due_by: '2027-01-29' }))).toBe(false);
  });
});

describe('a priority change needs a written reason', () => {
  it('on: up or down; off: only when lowering', () => {
    expect(reasonNeeded(on(), 'P3', 'P2')).toBe(true);
    expect(reasonNeeded(on(), 'P2', 'P3')).toBe(true);
    expect(reasonNeeded(on(), 'P3', 'P3')).toBe(false);
    expect(reasonNeeded(off(), 'P3', 'P2')).toBe(false);
    expect(reasonNeeded(off(), 'P2', 'P3')).toBe(true);
  });
  it('filing with a different priority than suggested: the draft is not a grade until it has its reason', () => {
    const item = { id: 'SD:100' } as WorkItem;
    const d: Draft = { bucket: 'Support', impact: 3, urgency: 3, effort: 2, priority: 'P2', priorityTouched: true };
    const sug = () => 'P3' as Priority;
    expect(overrideNeedsReason(on(), 'P3', 'P2')).toBe(true);
    const checked = withReasonCheck(on(), item, d, sug);
    expect([checked.reasonNeeded, checked.suggested]).toEqual([true, 'P3']);
    expect(effectiveGrade(checked, 'wes')).toBeUndefined();
    const g = effectiveGrade({ ...checked, reason: ' Audit finding due Friday ' }, 'wes')!;
    expect([g.priority, g.reason, g.suggested]).toEqual(['P2', 'Audit finding due Friday', 'P3']);
    // Going back to the suggested priority needs nothing, and sends nothing extra.
    const back = withReasonCheck(on(), item, { ...checked, priority: 'P3' }, sug);
    expect(back.reasonNeeded).toBeUndefined();
    expect(effectiveGrade(back, 'wes')).toEqual({ bucket: 'Support', priority: 'P3', impact: 3, urgency: 3, effort: 2, system: undefined, owner: 'wes' });
    // Off: the draft and the grade are exactly what they were.
    expect(withReasonCheck(off(), item, d, sug)).toBe(d);
    expect(effectiveGrade(d, 'wes')).toEqual({ bucket: 'Support', priority: 'P2', impact: 3, urgency: 3, effort: 2, system: undefined, owner: 'wes' });
  });
  it('the reason is kept in the priority history, at filing and on a re-grade; a grade without one reads as before', () => {
    const filed = replay(on(), snap([{}]), [grade(local(11, 23, 9, 5), 'SD:100', 'P2', 'wes', { reason: 'Audit finding due Friday', suggested: 'P3' })]);
    expect(filed.items.get('SD:100')!.priorityLog).toEqual([{ ts: local(11, 23, 9, 5).toISOString(), user: 'nick', from: 'P3', to: 'P2', reason: 'Audit finding due Friday' }]);
    expect(filed.items.get('SD:100')!.bumps ?? 0).toBe(0);
    const plain = replay(on(), snap([{}]), [grade(local(11, 23, 9, 5), 'SD:100', 'P2')]);
    expect(plain.items.get('SD:100')!.priorityLog).toBeUndefined();
    const again = replay(on(), snap([{}]), [grade(local(11, 23, 9, 5), 'SD:100', 'P3'), grade(local(11, 24, 9, 5), 'SD:100', 'P2', 'wes', { reason: 'Vendor moved the date up' })]);
    expect(again.items.get('SD:100')!.priorityLog).toEqual([{ ts: local(11, 24, 9, 5).toISOString(), user: 'nick', from: 'P3', to: 'P2', reason: 'Vendor moved the date up' }]);
    const old = replay(off(), snap([{}]), [grade(local(11, 23, 9, 5), 'SD:100', 'P3'), grade(local(11, 24, 9, 5), 'SD:100', 'P2')]);
    expect(old.items.get('SD:100')!.priorityLog).toEqual([{ ts: local(11, 24, 9, 5).toISOString(), user: 'nick', from: 'P3', to: 'P2' }]);
  });
});

describe('missed updates move faster (explicit clocks)', () => {
  // A ticket graded Monday 9:05, first reply sent 9:40 with no promised date, so the next update follows the standard.
  const build = (cfg: HubConfig, p: Priority, owner = 'wes') =>
    replay(cfg, snap([{}]), [grade(local(11, 23, 9, 5), 'SD:100', p, owner), move(local(11, 23, 9, 5), 'SD:100'), ev('trey', local(11, 23, 9, 40), { type: 'item.reply', item: 'SD:100', data: { via: 'hub', kind: 'first' } })]);
  const at = (d: Date, mins: number) => new Date(d.getTime() + mins * 60000);
  const sees = (s: ReturnType<typeof build>, who: string, now: Date) => noticesFor(s, who, now).some((x) => x.item.id === 'SD:100' && (who !== 'nick' || x.status.level === 'manager'));

  for (const p of ['P3', 'P4'] as Priority[]) {
    it(`${p}, on: the dispatcher sees it as soon as it is late, the manager one business day later and not before`, () => {
      const s = build(on(), p);
      const item = s.items.get('SD:100')!;
      const std = standardOf(s.config);
      const due = commStatus(s, item, local(11, 23, 10))!.due;
      const dayLater = addBusinessDays(std, due, 1);
      // One minute before it is due: nobody is chased.
      expect(commStatus(s, item, at(due, -1))!.lateMinutes).toBe(0);
      expect(sees(s, 'nick', at(due, -1))).toBe(false);
      // Ten minutes late: the owner still owes it, the dispatcher sees it, the manager does not.
      const st = commStatus(s, item, at(due, 10))!;
      expect([st.kind, st.level, st.responsible, st.dispatcherSees]).toEqual(['update', 'overdue', 'wes', true]);
      expect(noticesFor(s, 'trey', at(due, 10)).find((x) => x.item.id === 'SD:100')?.role).toBe('support');
      expect(noticesFor(s, 'wes', at(due, 10)).find((x) => x.item.id === 'SD:100')?.role).toBe('owner');
      expect(noticesFor(s, 'nick', at(due, 10)).some((x) => x.item.id === 'SD:100')).toBe(false);
      // One minute short of a business day: still not the manager's.
      expect(commStatus(s, item, at(dayLater, -1))!.level).toBe('overdue');
      expect(sees(s, 'nick', at(dayLater, -1))).toBe(false);
      // One business day after it was due: it reaches the manager.
      const m = commStatus(s, item, at(dayLater, 1))!;
      expect([m.level, m.responsible, m.why]).toEqual(['manager', 'nick', 'Escalated to the manager']);
      expect(sees(s, 'nick', at(dayLater, 1))).toBe(true);
    });
  }
  it('P3, off: as before, support after one business day (9 h) and the manager after two', () => {
    const s = build(off(), 'P3');
    const item = s.items.get('SD:100')!;
    const std = standardOf(s.config);
    const due = commStatus(s, item, local(11, 23, 10))!.due;
    const early = commStatus(s, item, at(due, 10))!;
    expect([early.level, early.dispatcherSees]).toEqual(['overdue', undefined]);
    expect(noticesFor(s, 'trey', at(due, 10)).some((x) => x.item.id === 'SD:100')).toBe(false);
    expect(commStatus(s, item, addBusinessMinutes(std, due, 9 * 60 - 5))!.level).toBe('overdue');
    expect(commStatus(s, item, addBusinessMinutes(std, due, 9 * 60 + 5))!.level).toBe('support');
    expect(noticesFor(s, 'trey', addBusinessMinutes(std, due, 9 * 60 + 5)).find((x) => x.item.id === 'SD:100')?.role).toBe('support');
    expect(commStatus(s, item, addBusinessMinutes(std, due, 18 * 60 + 5))!.level).toBe('manager');
  });
  it('P2, on: the note is the dispatcher’s, so there is no dispatcher step; it reaches the manager after one business day and not before', () => {
    const s = build(on(), 'P2');
    const item = s.items.get('SD:100')!;
    const std = standardOf(s.config);
    const due = commStatus(s, item, local(11, 23, 10))!.due;
    const dayLater = addBusinessDays(std, due, 1);
    const st = commStatus(s, item, at(due, 10))!;
    expect([st.level, st.responsible, st.dispatcherSees]).toEqual(['overdue', 'trey', undefined]);
    expect(st.why).toBe('P2: support handles communication');
    expect(sees(s, 'nick', at(due, 10))).toBe(false);
    expect(noticesFor(s, 'nick', at(due, 10)).some((x) => x.item.id === 'SD:100')).toBe(false);
    // Half a business day late, and one minute short of a full one: still not the manager's.
    expect(commStatus(s, item, at(due, 270))!.level).toBe('overdue');
    expect(commStatus(s, item, at(dayLater, -1))!.level).toBe('overdue');
    expect(sees(s, 'nick', at(dayLater, -1))).toBe(false);
    const m = commStatus(s, item, at(dayLater, 1))!;
    expect([m.level, m.responsible]).toEqual(['manager', 'nick']);
    expect(sees(s, 'nick', at(dayLater, 1))).toBe(true);
  });
  it('P2, off: unchanged (the late note goes to the manager at the support step)', () => {
    const s = build(off(), 'P2');
    const item = s.items.get('SD:100')!;
    const std = standardOf(s.config);
    const due = commStatus(s, item, local(11, 23, 10))!.due;
    expect(commStatus(s, item, at(due, 10))!.level).toBe('overdue');
    expect(commStatus(s, item, addBusinessMinutes(std, due, 9 * 60 + 5))!.level).toBe('manager');
  });
  it('P1 is unchanged by the switch: 15 minutes, then the manager', () => {
    for (const cfg of [on(), off()]) {
      const s = build(cfg, 'P1');
      const item = s.items.get('SD:100')!;
      const due = commStatus(s, item, local(11, 23, 10))!.due;
      expect(due.getTime()).toBe(local(11, 23, 10, 40).getTime()); // hourly updates stay
      const a = commStatus(s, item, at(due, 10))!;
      expect([a.level, a.responsible, a.dispatcherSees]).toEqual(['overdue', 'trey', undefined]);
      const b = commStatus(s, item, at(due, 16))!;
      expect([b.level, b.responsible]).toEqual(['manager', 'nick']);
    }
  });
  it('on: a late first reply is the dispatcher’s own note, so it goes to the manager after one business day too', () => {
    const s = replay(on(), snap([{}]), [grade(local(11, 23, 9, 5), 'SD:100', 'P3'), move(local(11, 23, 9, 5), 'SD:100')]);
    const item = s.items.get('SD:100')!;
    const std = standardOf(s.config);
    const due = commStatus(s, item, local(11, 23, 10))!.due; // P3: one business day
    const st = commStatus(s, item, at(due, 30))!;
    expect([st.kind, st.level, st.responsible, st.dispatcherSees]).toEqual(['first', 'overdue', 'trey', undefined]);
    expect(commStatus(s, item, at(addBusinessDays(std, due, 1), 1))!.level).toBe('manager');
  });
});
