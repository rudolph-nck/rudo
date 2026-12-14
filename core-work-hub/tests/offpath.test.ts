// Off-path tolerance, "No system", interruptions with remarks, and who is on support while the dispatcher is away.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { addDays, supportNow, todayISO } from '../src/model/logic';
import { guessSystem, movesNeeded, noSystem, onTargetPlan, sdPaths } from '../src/model/offpath';
import { interruptReport } from '../src/model/interrupts';
import { planAssignments, unassignedQueue } from '../src/model/assign';
import type { HubEvent, SourceTicket, TicketsSnapshot } from '../src/model/types';

const now = new Date();
let k = 0;
const ev = (file: string, e: Omit<HubEvent, 'id' | 'ts' | 'user'>, at = now): SourcedEvent => ({ file, event: { ...e, id: `t${++k}`, ts: new Date(at.getTime() - 60e3 + k * 10).toISOString(), user: file } as HubEvent });
const tk = (id: string, extra: Partial<SourceTicket> = {}): SourceTicket => ({ source: 'SD', source_id: id, source_rid: `16043300000${id.padStart(7, '0')}`, title: `Ticket ${id}`, source_status: 'Open', created: now.toISOString(), ...extra } as SourceTicket);
const snap = (items: SourceTicket[]): TicketsSnapshot => ({ generatedAt: now.toISOString(), generatedBy: 't', mode: 'api', items } as TicketsSnapshot);

describe('off-path tolerance', () => {
  it('moves needed to get within tolerance', () => {
    expect(movesNeeded(2, 20, 10)).toBe(0);
    expect(movesNeeded(3, 20, 10)).toBe(2); // 1 of 18 = 5.6%; moving only 1 leaves 2 of 19 = 10.5%
    expect(movesNeeded(5, 10, 10)).toBe(5);
    expect(movesNeeded(0, 0, 10)).toBe(0);
  });
  it('plans moves back to the listed owners, not-started work first, and the team ends within tolerance', () => {
    const cfg = defaultConfig();
    const items = [
      // Tabitha: 5 on Endpoints (hers), 3 on Network (Trey's): 3 of 8 = 38% off-path
      ...['1', '2', '3', '4', '5'].map((id) => tk(id, { source_owner: 'Tabitha', category: 'Desktop', subcategory: 'Endpoints / Intune' })),
      ...['6', '7', '8'].map((id) => tk(id, { source_owner: 'Tabitha', category: 'Infrastructure', subcategory: 'Network & firewall' })),
      ...['9', '10'].map((id) => tk(id, { source_owner: 'Trey', category: 'Infrastructure', subcategory: 'Network & firewall' })),
    ];
    const s = replay(cfg, snap(items), []);
    const p = onTargetPlan(s, 10);
    const tab = p.rows.find((r) => r.user === 'tabitha')!;
    expect(tab.offPct).toBe(38);
    expect(tab.need).toBe(3);
    expect(tab.afterPct).toBe(0);
    expect(p.moves).toHaveLength(3);
    expect(p.moves.every((m) => ['trey', 'michael', 'wes'].includes(m.to!))).toBe(true);
    expect(p.team.afterPct).toBeLessThanOrEqual(10);
    // The tolerance is a team setting
    const s2 = replay(cfg, snap(items), [ev('nick', { type: 'config.offPath', data: { tolerance: 40 } })]);
    expect(onTargetPlan(s2).moves).toHaveLength(0);
  });
});

describe('no system', () => {
  const cfg = defaultConfig();
  const items = [
    tk('1', { category: 'Core', subcategory: 'Symitar Quest', title: 'Quest report broken' }),
    tk('2', { category: 'Core', subcategory: 'Symitar Quest' }),
    tk('3', { title: 'VMware host keeps rebooting' }),
    tk('4', { category: 'Infrastructure', subcategory: 'Network & firewall', source_owner: 'Trey' }),
  ];
  const s = replay(cfg, snap(items), []);
  it('lists open tickets with no system, grouped by Service Desk category', () => {
    const ns = noSystem(s);
    expect(ns.items).toHaveLength(3);
    expect(ns.groups[0].label).toBe('Core › Symitar Quest');
    expect(ns.groups[0].items).toHaveLength(2);
  });
  it('guesses a system from the title', () => {
    expect(guessSystem(s, s.items.get('SD-3') ?? [...s.items.values()].find((i) => i.source_id === '3')!)?.id).toBe('vmware');
  });
  it('learns the Service Desk category to give each system', () => {
    expect(sdPaths(s).get('network')).toEqual({ category: 'Infrastructure', subcategory: 'Network & firewall' });
  });
  it('adding a category to the map fixes its tickets', () => {
    const sys = cfg.systems.find((x) => x.id === 'vmware')!;
    const s2 = replay(cfg, snap(items), [ev('nick', { type: 'config.system', data: { ...sys, aliases: ['Symitar Quest'] } })]);
    expect(noSystem(s2).items).toHaveLength(1);
  });
  it('Assign recommends by platform, from the title when the category is unmapped', () => {
    const q = unassignedQueue(s);
    const plan = planAssignments(s, q);
    const vm = q.find((i) => i.source_id === '3')!;
    expect(plan.get(vm.id)?.how).toBe('map');
    expect(plan.get(vm.id)?.system).toBe('vmware');
    expect(plan.get(vm.id)?.reason).toMatch(/Looks like VMware/);
  });
});

describe('interruptions with remarks', () => {
  const cfg = defaultConfig();
  const events = [
    ev('trey', { type: 'interrupt.log', data: { kind: 'walkup', id: 'i1' } }),
    ev('trey', { type: 'interrupt.note', data: { id: 'i1', who: 'nick', note: 'printer question' } }),
    ev('trey', { type: 'interrupt.log', data: { kind: 'teams', id: 'i2', dept: 'Lending' } }),
    ev('wes', { type: 'interrupt.note', data: { id: 'i2', dept: 'Hacked' } }), // not Wes's to change
    ev('wes', { type: 'interrupt.log', data: { kind: 'phone', id: 'i3', who: 'nobody-here' } }),
  ];
  const s = replay(cfg, undefined, events);
  it('keeps who / department / note, only on your own entries', () => {
    expect(s.interrupts?.find((x) => x.id === 'i1')).toMatchObject({ who: 'nick', note: 'printer question' });
    expect(s.interrupts?.find((x) => x.id === 'i2')?.dept).toBe('Lending');
    expect(s.interrupts?.find((x) => x.id === 'i3')?.who).toBeUndefined();
  });
  it('team report: per person, by channel and by who', () => {
    const r = interruptReport(s, 'week', new Date(now.getTime() + 1000));
    expect(r.total).toBe(3);
    expect(r.people.find((p) => p.user === 'trey')?.total).toBe(2);
    expect(r.sources.map((x) => x.label)).toEqual(expect.arrayContaining(['Nick (manager)', 'Lending']));
    expect(r.notSaid).toBe(1);
    expect(r.weekly).toHaveLength(12);
  });
});

describe('dispatcher away: the backup covers', () => {
  const cfg = defaultConfig();
  cfg.rotation = { ...cfg.rotation!, current: { analyst: 'trey', until: addDays(todayISO(now), 5) }, out: [] };
  it('the backup is the next person in the rotation', () => {
    const s = replay(cfg, undefined, []);
    expect(supportNow(s, now)).toMatchObject({ analyst: 'trey', backup: 'tabitha', covering: false });
  });
  it('while the dispatcher is at lunch, the backup is on support; after, the dispatcher again', () => {
    const until = new Date(now.getTime() + 30 * 60e3).toISOString();
    const s = replay(cfg, undefined, [ev('trey', { type: 'away.set', data: { until, kind: 'lunch' } })]);
    expect(supportNow(s, now)).toMatchObject({ analyst: 'tabitha', dispatcher: 'trey', covering: true });
    expect(supportNow(s, new Date(now.getTime() + 31 * 60e3)).analyst).toBe('trey');
  });
  it('if the backup is away too, the escalation point covers', () => {
    const until = new Date(now.getTime() + 30 * 60e3).toISOString();
    const s = replay(cfg, undefined, [ev('trey', { type: 'away.set', data: { until, kind: 'lunch' } }), ev('tabitha', { type: 'away.set', data: { until, kind: 'meeting' } })]);
    expect(supportNow(s, now).analyst).toBe('nick');
  });
  it('“I’m back” ends it', () => {
    const until = new Date(now.getTime() + 30 * 60e3).toISOString();
    const s = replay(cfg, undefined, [ev('trey', { type: 'away.set', data: { until, kind: 'lunch' } }), ev('trey', { type: 'away.set', data: { until: null } })]);
    expect(supportNow(s, now).analyst).toBe('trey');
  });
});

describe('ownership map names that are not usernames', () => {
  it('"noelle" on the map counts her real tickets (username nmartin) and is not recommended at 0', () => {
    const cfg = defaultConfig();
    cfg.people = cfg.people.map((p) => (p.username === 'noelle' ? { ...p, username: 'nmartin', name: 'Noelle Martin' } : p));
    cfg.systems = [...cfg.systems.filter((s) => s.id !== 'sym'), { id: 'sym', name: 'Symitar', primary: 'Cathy', secondary: 'noelle', criticality: 'High' }];
    const st = replay(cfg, undefined, []);
    const sys = st.config.systems.find((s) => s.id === 'sym')!;
    expect(sys.primary).toBe('cathy');
    expect(sys.secondary).toBe('nmartin');
  });
});

describe('reassigning a ticket Service Desk owns', () => {
  const old = new Date(now.getTime() - 3600e3);
  const ticket = (owner: string) => tk('77', { source_owner: owner, category: 'Infrastructure', subcategory: 'Network & firewall' });
  const moved = [ev('nick', { type: 'item.update', item: 'SD:77', data: { owner: 'trey', sentToSd: true } } as never)];
  it('the card moves right away and stays moved until a newer sync arrives', () => {
    const st = replay(defaultConfig(), { ...snap([ticket('Tabitha')]), generatedAt: old.toISOString() }, moved);
    const w = st.items.get('SD:77')!;
    expect(w.owner).toBe('trey');
    expect(w.ownerPending).toBe(true);
    expect(st.conflicts).toHaveLength(0);
  });
  it('a later sync that shows the new technician confirms it with no conflict', () => {
    const later = new Date(now.getTime() + 60e3).toISOString();
    const st = replay(defaultConfig(), { ...snap([ticket('Trey')]), generatedAt: later }, moved);
    expect(st.items.get('SD:77')!.owner).toBe('trey');
    expect(st.items.get('SD:77')!.ownerPending).toBeFalsy();
    expect(st.conflicts).toHaveLength(0);
  });
  it('if Service Desk still has the old technician after a newer sync, Service Desk wins and it is flagged', () => {
    const later = new Date(now.getTime() + 60e3).toISOString();
    const st = replay(defaultConfig(), { ...snap([ticket('Tabitha')]), generatedAt: later }, moved);
    expect(st.items.get('SD:77')!.owner).toBe('tabitha');
    expect(st.conflicts.map((c) => c.field)).toEqual(['owner']);
  });
});
