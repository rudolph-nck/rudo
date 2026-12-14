// Priority takeover: a new priority that outranks someone's work must be acknowledged by them, and for P1/P2 by
// whoever is on support right now (the backup while the dispatcher is at lunch), who also owns the communication.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { currentDispatch, supportNow } from '../src/model/logic';
import { commStatus } from '../src/model/comms';
import { pausedToTell, pendingAlerts, takeoverMessage, takeoverReport } from '../src/model/takeover';
import type { HubEvent, SourceTicket, TicketsSnapshot } from '../src/model/types';

const now = new Date();
let k = 0;
const ev = (file: string, e: Record<string, unknown>): SourcedEvent => ({ file, event: { ...e, id: `p${++k}`, ts: new Date(now.getTime() - 600e3 + k * 1000).toISOString(), user: file } as HubEvent });
const tk = (id: string, extra: Partial<SourceTicket> = {}): SourceTicket => ({ source: 'SD', source_id: id, source_rid: `16043300000${id.padStart(7, '0')}`, title: `Ticket ${id}`, source_status: 'Open', created: now.toISOString(), requester: 'Pat Requester', source_url: `https://sd.example/${id}`, ...extra } as SourceTicket);
const snap = (items: SourceTicket[]): TicketsSnapshot => ({ generatedAt: now.toISOString(), generatedBy: 't', mode: 'api', items } as TicketsSnapshot);
const grade = (item: string, priority: string, owner?: string) => ({ type: 'item.grade', item, data: { bucket: 'Support', priority, impact: 4, urgency: 4, effort: 2, owner } });

function setup() {
  const cfg = defaultConfig();
  const sup = currentDispatch(cfg)!.analyst; // whoever the rotation has on support today
  const worker = ['trey', 'tabitha', 'michael', 'wes', 'noelle'].find((u) => u !== sup)!;
  const tickets = [tk('100'), tk('200'), tk('300')];
  const base = replay(cfg, snap(tickets), []);
  const id = (n: string) => [...base.items.values()].find((i) => i.source_id === n)!.id;
  // The worker is busy on a P3 in Doing.
  const busy: SourcedEvent[] = [ev('nick', grade(id('200'), 'P3', worker)), ev('nick', { type: 'item.move', item: id('200'), data: { column: 'Doing' } })];
  return { cfg, sup, worker, tickets, id, busy };
}

describe('priority takeover', () => {
  it('a P1 graded onto someone busy pops up for them and for support, listing what it bumps', () => {
    const { cfg, sup, worker, tickets, id, busy } = setup();
    const s = replay(cfg, snap(tickets), [...busy, ev(sup, grade(id('100'), 'P1', worker))]);
    expect(s.alerts).toHaveLength(1);
    const a = s.alerts![0];
    expect(a).toMatchObject({ owner: worker, priority: 'P1', comms: true, displaced: [id('200')] });
    expect(pendingAlerts(s, worker)[0].as).toEqual(['owner']);
    expect(pendingAlerts(s, sup)[0].as).toEqual(['support']);
    expect(takeoverMessage(s, a, sup)).toContain('https://sd.example/100');
  });
  it('support owns the communication on P1/P2; the owner still sees it', () => {
    const { cfg, sup, worker, tickets, id, busy } = setup();
    const s = replay(cfg, snap(tickets), [...busy, ev(sup, grade(id('100'), 'P2', worker))]);
    const st = commStatus(s, s.items.get(id('100'))!)!;
    expect(st.responsible).toBe(sup);
    expect(st.why).toMatch(/support handles communication/);
    // A P3 stays with its owner
    expect(commStatus(s, s.items.get(id('200'))!)!.responsible).toBe(worker);
  });
  it('while the dispatcher is at lunch, the backup gets the support pop-up', () => {
    const { cfg, sup, worker, tickets, id, busy } = setup();
    const lunch = ev(sup, { type: 'away.set', data: { until: new Date(now.getTime() + 3600e3).toISOString(), kind: 'lunch' } });
    const s = replay(cfg, snap(tickets), [...busy, ev('nick', grade(id('100'), 'P1', worker)), lunch]);
    const backup = supportNow(s).analyst!;
    expect(backup).not.toBe(sup);
    expect(pendingAlerts(s, sup)).toHaveLength(0);
    if (backup === worker) expect(pendingAlerts(s, backup)[0].as).toEqual(['owner', 'support']);
    else expect(pendingAlerts(s, backup)[0].as).toEqual(['support']);
  });
  it('acknowledging clears the pop-ups; paused work needs the requester told and the manager to follow up', () => {
    const { cfg, sup, worker, tickets, id, busy } = setup();
    const graded = [...busy, ev(sup, grade(id('100'), 'P1', worker))];
    const aid = replay(cfg, snap(tickets), graded).alerts![0].id;
    const acks = [
      ev(worker, { type: 'priority.ack', data: { alert: aid, as: 'owner', paused: [id('200')] } }),
      ev(worker, { type: 'item.move', item: id('200'), data: { column: 'On Hold', reason: 'Paused for #100 (P1)' } }),
      ev(sup, { type: 'priority.ack', data: { alert: aid, as: 'support' } }),
    ];
    let s = replay(cfg, snap(tickets), [...graded, ...acks]);
    expect(pendingAlerts(s, worker)).toHaveLength(0);
    expect(pendingAlerts(s, sup)).toHaveLength(0);
    expect(s.items.get(id('200'))!.column).toBe('On Hold');
    expect(pausedToTell(s, worker).map((r) => r.item.id)).toEqual([id('200')]);
    expect(takeoverReport(s)[0].needsFollowUp).toBe(true);
    s = replay(cfg, snap(tickets), [...graded, ...acks,
      ev(worker, { type: 'item.reply', item: id('200'), data: { via: 'Service Desk', kind: 'update', note: 'Told them' } }),
      ev('nick', { type: 'priority.followup', data: { alert: aid, note: 'Wes takes it' } })]);
    expect(pausedToTell(s, worker)).toHaveLength(0);
    expect(takeoverReport(s)[0].needsFollowUp).toBe(false);
  });
  it('a P3 that bumps nothing raises no alert; someone else cannot acknowledge for the owner', () => {
    const { cfg, worker, tickets, id, busy } = setup();
    let s = replay(cfg, snap(tickets), [...busy, ev('nick', grade(id('300'), 'P4', worker))]);
    expect(s.alerts).toHaveLength(0);
    s = replay(cfg, snap(tickets), [...busy, ev('nick', grade(id('100'), 'P1', worker))]);
    const aid = s.alerts![0].id;
    s = replay(cfg, snap(tickets), [...busy, ev('nick', grade(id('100'), 'P1', worker)), ev(['trey', 'wes', 'noelle'].find((u) => u !== worker)!, { type: 'priority.ack', data: { alert: aid, as: 'owner' } })]);
    expect(s.alerts![0].ownerAck).toBeUndefined();
  });
});
