// Opt-in demo data for the manager's view: ?demo&myview=400 fills the demo up to that many items and puts one of
// each kind of decision in front of the manager (with a few more behind them). Every title is invented.
import { sprintAt, sprintByNumber } from '../../model/sprints';
import type { HubConfig, HubEvent, SourceTicket } from '../../model/types';

const THINGS = ['Label printer', 'Badge reader', 'Scanner', 'Wall display', 'Desk phone', 'Docking station', 'Shared calendar', 'Time clock', 'Headset', 'Kiosk tablet', 'Receipt printer', 'Door sensor', 'Laptop battery', 'Spare monitor', 'Mail folder', 'Sign-in sheet'];
const PLACES = ['east hallway', 'training room', 'mail room', 'lobby', 'records office', 'break room', 'loading dock', 'second floor', 'north annex', 'front counter', 'storage room', 'meeting room C'];
const TROUBLES = ['is slow to start', 'shows the wrong time', 'needs a new cable', 'drops its connection', 'has the old name', 'won’t wake up', 'prints a blank page', 'needs a second user added', 'beeps on startup', 'is missing a setting'];
const ASKERS = ['Facilities', 'Records', 'Accounts', 'Front Desk', 'Payroll', 'Training', 'Mail Room', 'Purchasing'];
const OWNERS = ['wes', 'trey', 'cathy', 'noelle', 'michael', 'tabitha'];

/** `current` is how many items the demo already has. Returns what to add to its tickets and events. */
export function myViewDemo(config: HubConfig, total: number, current: number): { tickets: SourceTicket[]; events: HubEvent[] } {
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  const H = 3600e3, D = 24 * H;
  const boss = config.people.find((p) => p.role === 'manager')?.username ?? 'nick';
  const tickets: SourceTicket[] = [];
  const events: HubEvent[] = [];
  let seq = 0;
  // The filing happened a day and a half ago, in the order written here; what follows it carries its own time.
  const ev = (user: string, e: { type: string; item?: string; data: unknown }, ts?: string): HubEvent =>
    ({ id: `mv-demo-${String(++seq).padStart(4, '0')}`, ts: ts ?? new Date(now - 40 * 3600e3 + seq * 1000).toISOString(), user, ...e }) as HubEvent;
  const n = Math.max(0, Math.min(2000, Math.floor(total) - current));
  const id = (k: number) => `SD:${61000 + k}`;
  for (let k = 0; k < n; k++) {
    const age = 1 + (k % 19);
    const unfiled = k < 6;
    tickets.push({
      source: 'SD', source_id: String(61000 + k), source_url: `https://servicedesk.example.com/WorkOrder.do?woMode=viewWO&woID=${61000 + k}`, source_rid: `16043300000${61000 + k}`,
      title: `${THINGS[k % THINGS.length]} in the ${PLACES[(k * 5) % PLACES.length]} ${TROUBLES[(k * 7) % TROUBLES.length]}`,
      requester: ASKERS[k % ASKERS.length], source_status: 'Open', source_priority: k % 9 === 0 ? 'Medium' : 'Low', group: 'IT Core',
      created: unfiled ? iso((1 + k * 0.4) * H) : iso(age * D + 3 * H),
      ...(unfiled ? {} : { responded: iso(age * D + 2 * H), last_note: iso(D) }),
    } as SourceTicket);
    if (unfiled) continue;
    // Tabitha carries more than the others, so the view has someone with too much.
    const owner = k % 5 === 0 ? 'tabitha' : OWNERS[k % OWNERS.length];
    events.push(ev(boss, { type: 'item.grade', item: id(k), data: { bucket: k === 20 ? 'Project' : 'Support', priority: k % 9 === 0 ? 'P3' : 'P4', impact: 2, urgency: 2, effort: 1, system: config.systems.find((x) => x.primary === owner)?.id ?? 'endpoint', owner } }));
    events.push(ev(boss, { type: 'item.move', item: id(k), data: { column: 'To Do' } }));
    events.push(ev(owner, { type: 'item.ack', item: id(k), data: {} }));
  }
  // One of each kind of decision, on the demo's own tickets, and a few more requests behind them.
  const ask = (from: string, item: string, note: string, escalation: Record<string, unknown>, hoursAgo: number) =>
    events.push(ev(from, { type: 'ask.add', item, data: { id: `mv-ask-${seq + 1}`, to: boss, kind: 'help', note, escalation } }, iso(hoursAgo * H)));
  ask('trey', 'SD:48149', 'From dispatch: the requester is owed an update, and Wes has it. Two nudges, no answer. Can you step in?', { need: 'push', why: 'update', missed: iso(26 * H), owner: 'wes', nudges: [{ ts: iso(22 * H), by: 'trey' }, { ts: iso(3 * H), by: 'trey' }], told: { ts: iso(3 * D), by: 'wes' } }, 1);
  ask('wes', 'SD:48088', 'Do we fix the copy job ourselves or wait for the vendor’s patch next month?', { need: 'decision' }, 2);
  ask('tabitha', 'SD:48180', 'The patches are staged and nothing is waiting on them. It can go behind the restore test.', { need: 'lower', priority: 'P3' }, 3);
  ask('michael', 'SD:48118', 'The volume is at 94% and imaging stops when it fills.', { need: 'priority', priority: 'P1' }, 4);
  ask('noelle', 'SD:48160', 'Run the restore test during office hours on Thursday', { need: 'approval' }, 5);
  for (let k = 6; k < Math.min(n, 18); k++) ask(OWNERS[k % OWNERS.length], id(k), 'Can this wait until the room is free next week, or do we book it now?', { need: 'decision' }, 6 + k);
  // A takeover with paused work: Wes was on one thing when a P1 landed on him, and paused it.
  if (n >= 20) {
    events.push(ev('wes', { type: 'item.move', item: id(18), data: { column: 'Doing' } }, iso(30 * H)));
    const up = ev(boss, { type: 'item.grade', item: id(19), data: { bucket: 'Support', priority: 'P1', impact: 5, urgency: 5, effort: 1, system: 'endpoint', owner: 'wes' } }, iso(6 * H));
    events.push(up, ev('wes', { type: 'priority.ack', data: { alert: up.id, as: 'owner', paused: [id(18)] } }, iso(5.5 * H)));
  }
  // Work that rolled through two sprints and is in this one with no decision yet.
  const cur = sprintAt(config, new Date(now)).n;
  if (cur > 2 && n > 20) {
    const s2 = sprintByNumber(config, cur - 2), s1 = sprintByNumber(config, cur - 1);
    events.push(
      ev(boss, { type: 'sprint.plan', item: id(20), data: { n: cur - 2 } }, new Date(s2.start.getTime() + H).toISOString()),
      ev(boss, { type: 'sprint.plan', item: id(20), data: { n: cur - 1 } }, new Date(s1.start.getTime() + H).toISOString()),
      ev(boss, { type: 'sprint.plan', item: id(20), data: { n: cur } }, iso(10 * 60e3)),
    );
  }
  return { tickets, events: events.sort((a, b) => a.ts.localeCompare(b.ts)) };
}
