// Requester updates play first: the order, three in a row, and no ticket shown twice. All made-up people and tickets.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { playerView } from '../src/model/player';
import { owedTitle, owedUpdates, ownerLastLine, planUpdates, suggestedLine, updateDraft, UPDATE_LINES, UPDATES_IN_A_ROW } from '../src/model/updates';
import type { HubConfig, HubEvent, TicketsSnapshot } from '../src/model/types';

const local = (m: number, d: number, h = 9, min = 0) => new Date(2026, m - 1, d, h, min);
const NOW = local(11, 20, 10); // a Friday
const cfgWith = (support = 'trey'): HubConfig => {
  const c = defaultConfig();
  c.people.forEach((p) => { p.sdName = `${p.name} X`; });
  c.rotation = { ...c.rotation!, shift: 'week', current: { analyst: support, until: '2026-11-22' } };
  return c;
};
let n = 0;
type T = TicketsSnapshot['items'][0];
/** A ticket answered once, long enough ago that its next update is late (a P3 owes one every 2.5 business days). */
const late = (o: Partial<T> = {}): T => ({ source: 'SD', source_id: String(8000 + ++n), title: `Late ${n}`, source_status: 'Open', source_owner: 'Wes X', department: 'Lending', created: local(11, 2).toISOString(), responded: local(11, 2, 11).toISOString(), last_note: local(11, 10, 14).toISOString(), ...o });
/** Answered this morning: nothing owed. */
const fine = (o: Partial<T> = {}): T => late({ title: `Fine ${n + 1}`, last_note: local(11, 20, 9).toISOString(), ...o });
const id = (x: { source_id?: string }) => `SD:${x.source_id}`;
const snapOf = (items: T[]): TicketsSnapshot => ({ generatedAt: local(11, 20, 8).toISOString(), generatedBy: 't', mode: 'csv', items });
let seq = 0;
const ev = (user: string, e: Record<string, unknown>, at = new Date(local(11, 3, 8, 30).getTime() + ++seq * 1000)): { event: HubEvent; file: string } => ({ event: { id: `u${seq}`, ts: at.toISOString(), user, ...e } as HubEvent, file: user });
const grade = (x: T, priority = 'P3', owner = 'wes') => [
  ev('nick', { type: 'item.grade', item: id(x), data: { bucket: 'Support', priority, impact: 3, urgency: 3, effort: 2, owner } }),
  ev('nick', { type: 'item.move', item: id(x), data: { column: 'To Do' } }),
  ev(owner, { type: 'item.ack', item: id(x), data: {} }),
];
const doing = (x: T, who = 'wes') => ev(who, { type: 'item.move', item: id(x), data: { column: 'Doing' } });
const build = (items: T[], events: ReturnType<typeof ev>[], cfg = cfgWith()) => replay(cfg, snapOf(items), events);
const on = { updates: true };

describe('who is owed an update', () => {
  it('lists late updates for the person who should send them, most overdue first, one per ticket', () => {
    const a = late({ last_note: local(11, 12).toISOString() }), b = late({ last_note: local(11, 6).toISOString() }), ok = fine();
    const state = build([a, b, ok], [...grade(a), ...grade(b), ...grade(ok)]);
    const owed = owedUpdates(state, 'wes', NOW);
    expect(owed.map((u) => u.item.id)).toEqual([id(b), id(a)]);
    expect(new Set(owed.map((u) => u.item.id)).size).toBe(owed.length);
    expect(owedUpdates(state, 'cathy', NOW)).toEqual([]);
  });

  it('says it the way the queue shows it: who is owed, and when they last heard', () => {
    const a = late({ last_note: local(11, 17, 14).toISOString(), department: 'Lending' }); // the Tuesday before
    const state = build([a], grade(a, 'P2', 'trey'));
    const [u] = owedUpdates(state, 'trey', NOW);
    expect(owedTitle(u, NOW)).toBe('Update owed to Lending, last heard Tuesday');
  });

  it('P1 and P2 updates are for whoever is on support, and carry the owner’s last line', () => {
    const a = late({ source_owner: 'Michael X' });
    const events = [...grade(a, 'P2', 'michael'), doing(a, 'michael'), ev('michael', { type: 'item.comment', item: id(a), data: { text: 'Vendor sent a patch, testing tonight' } })];
    const state = build([a], events, cfgWith('trey'));
    expect(owedUpdates(state, 'michael', NOW)).toEqual([]);
    const [u] = owedUpdates(state, 'trey', NOW);
    expect(u.item.id).toBe(id(a));
    expect(u.forOwner).toBe('michael');
    expect(ownerLastLine(state, u.item)?.text).toBe('Vendor sent a patch, testing tonight');
    // A P3 stays with its owner.
    const b = late({ source_owner: 'Michael X' });
    const s2 = build([b], grade(b, 'P3', 'michael'), cfgWith('trey'));
    expect(owedUpdates(s2, 'michael', NOW).map((x) => x.item.id)).toEqual([id(b)]);
    expect(owedUpdates(s2, 'trey', NOW)).toEqual([]);
  });

  it('something due later this week is not owed yet', () => {
    const a = late({ last_note: local(11, 19, 16).toISOString() }); // yesterday: a P3's next one is due next week
    const state = build([a], grade(a));
    expect(owedUpdates(state, 'wes', NOW)).toEqual([]);
  });
});

describe('the order in the player', () => {
  const four = () => {
    const work = fine({ title: 'Real work' });
    const ups = [late(), late(), late(), late()];
    const events = [...grade(work), doing(work), ...ups.flatMap((u) => grade(u))];
    return { state: build([work, ...ups], events), work, ups, events, items: [work, ...ups] };
  };

  it('with the switch off nothing changes', () => {
    const { state, work } = four();
    const v = playerView(state, 'wes', NOW);
    expect(v.updates).toBeUndefined();
    expect(v.card).toBe('item');
    expect(v.current?.item.id).toBe(id(work));
    expect(v.upNext).toHaveLength(4);
  });

  it('an owed update comes before normal work', () => {
    const { state, work } = four();
    const v = playerView(state, 'wes', NOW, {}, on);
    expect(v.card).toBe('update');
    expect(v.updates?.batch).toHaveLength(UPDATES_IN_A_ROW);
    expect(v.updates?.rest).toBe(1);
    expect(v.updates?.total).toBe(4);
    expect(v.current?.item.id).toBe(id(work)); // the work is still there, behind it
  });

  it('but after a P1 and forced work', () => {
    const { items, events } = four();
    const p1 = fine({ title: 'Branch is down' });
    const s1 = build([...items, p1], [...events, ...grade(p1, 'P1')]);
    const v1 = playerView(s1, 'wes', NOW, {}, on);
    expect(v1.card).toBe('takeover');
    expect(v1.current?.item.id).toBe(id(p1));
    const forced = fine({ title: 'Do this first' });
    const s2 = build([...items, forced], [...events, ...grade(forced, 'P3'), ev('nick', { type: 'item.expedite', item: id(forced), data: { on: true, reason: 'Audit tomorrow' } })]);
    const v2 = playerView(s2, 'wes', NOW, {}, on);
    expect(v2.current?.item.id).toBe(id(forced));
    expect(['takeover', 'item']).toContain(v2.card);
    // Once the P1 has had its turn (the person chose to go on), the updates come before normal work.
    const v3 = playerView(s1, 'wes', NOW, { tookOver: [id(p1)] }, on);
    expect(v3.card).toBe('update');
  });

  it('never more than three in a row, then one piece of real work, then more', () => {
    const { state, work, ups } = four();
    let v = playerView(state, 'wes', NOW, { updRun: 2 }, on);
    expect(v.card).toBe('update');
    expect(v.updates?.batch).toHaveLength(1);
    v = playerView(state, 'wes', NOW, { updRun: 3 }, on);
    expect(v.card).toBe('item');
    expect(v.current?.item.id).toBe(id(work));
    expect(v.updates?.now).toBeUndefined();
    expect(v.updates?.workFirst).toBe(true);
    expect(v.updates?.rest).toBe(4); // the quiet count of the rest
    // The piece of work is finished: the count starts again.
    v = playerView(state, 'wes', NOW, { updRun: 0 }, on);
    expect(v.card).toBe('update');
    void ups;
  });

  it('with no real work to do, updates carry on past three', () => {
    const ups = [late(), late(), late(), late(), late()];
    const state = build(ups, []); // nothing graded: nothing to play
    const owed = owedUpdates(state, 'wes', NOW);
    const p = planUpdates(owed, { run: 3, work: [] });
    expect(p.workFirst).toBe(false);
    expect(p.batch).toHaveLength(3);
    expect(p.rest).toBe(2);
  });

  it('the same ticket never shows twice: its update first, then it takes its normal place', () => {
    const { state, ups, items, events } = four();
    const v = playerView(state, 'wes', NOW, {}, on);
    const inRun = v.updates!.batch.map((u) => u.item.id);
    const asWork = [v.current, ...v.also, ...v.upNext].map((x) => x!.item.id);
    expect(inRun.filter((x) => asWork.includes(x))).toEqual([]);
    // The fourth isn't showing as an update yet, so it keeps its place as work.
    const fourth = owedUpdates(state, 'wes', NOW)[3].item.id;
    expect(asWork).toContain(fourth);
    // Once the update is sent (the hub's own record of a reply), the ticket is back in the work queue.
    const sent = ups.find((u) => id(u) === inRun[0])!;
    const s2 = build(items, [...events, ev('wes', { type: 'item.reply', item: id(sent), data: { via: 'hub', kind: 'update', nextUpdate: '2026-11-24' } }, local(11, 20, 9, 59))]);
    const v2 = playerView(s2, 'wes', NOW, { updRun: 1 }, on);
    expect(v2.updates!.batch.map((u) => u.item.id)).not.toContain(id(sent));
    expect([v2.current, ...v2.also, ...v2.upNext].map((x) => x!.item.id)).toContain(id(sent));
  });

  it('the item that is on stays as work: its update goes out from the ticket, not as a second card', () => {
    const a = late();
    const state = build([a], [...grade(a), doing(a)]);
    const v = playerView(state, 'wes', NOW, { pin: id(a) }, on);
    expect(v.card).toBe('item');
    expect(v.current?.item.id).toBe(id(a));
    expect(v.updates?.total).toBe(0);
  });

  it('a put-off update waits and the next one plays', () => {
    const { state } = four();
    const owed = owedUpdates(state, 'wes', NOW);
    const p = planUpdates(owed, { later: [owed[0].item.id], work: ['x'] });
    expect(p.now?.item.id).toBe(owed[1].item.id);
    expect(p.total).toBe(4);
  });
});

describe('the one-tap lines', () => {
  it('there are five, and each keeps the next-update date', () => {
    const a = late();
    const state = build([a], [...grade(a), doing(a)]);
    const [u] = owedUpdates(state, 'wes', NOW);
    expect(UPDATE_LINES.map((l) => l.label)).toEqual(['Working on it now', 'In the queue, not started yet', 'Waiting on a vendor', 'Need your reply', 'Is this still needed?']);
    for (const l of UPDATE_LINES) {
      const text = updateDraft(state, u, l.key, '2026-11-24', 'wes');
      expect(text).toContain('Next update by Tuesday, November 24');
      expect(text).toContain(`#${a.source_id}`);
      expect(text).not.toMatch(/<|undefined/);
    }
    expect(suggestedLine(u)).toBe('now');
  });

  it('suggests the line that fits what the hub knows', () => {
    const q = late(), v = late({ source_status: 'Waiting for vendor' });
    const state = build([q, v], [...grade(q), ...grade(v)]);
    const owed = owedUpdates(state, 'wes', NOW);
    expect(suggestedLine(owed.find((u) => u.item.id === id(q))!)).toBe('queued');
    expect(suggestedLine(owed.find((u) => u.item.id === id(v))!)).toBe('vendor');
  });
});
