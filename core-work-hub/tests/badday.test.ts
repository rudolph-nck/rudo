import { it, expect } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { commStatus, noticesFor } from '../src/model/comms';

// A five-digit year typed into a date box (Trey, Dec 2026) crashed the page for everyone.
it('a mistyped next-update date does not crash the hub', () => {
  const d = demoSeed();
  const base: SourcedEvent[] = d.events.map((event) => ({ event, file: event.user }));
  const s0 = replay(d.config, d.snapshot, base);
  const open = [...s0.items.values()].filter((i) => i.column !== 'Done' && i.column !== 'Intake').slice(0, 3);
  const ts = new Date().toISOString();
  const mk = (id: string, type: string, item: string, data: Record<string, unknown>): SourcedEvent => ({ file: 'trey', event: { id, ts, user: 'trey', type, item, data } as never });
  const s = replay(d.config, d.snapshot, [...base, mk('b1', 'item.update', open[0].id, { next_update_due: '20261-12-18' }), mk('b2', 'item.reply', open[1].id, { kind: 'update', nextUpdate: '20261-12-18' })]);
  expect(s.items.get(open[0].id)!.next_update_due).toBeUndefined();
  for (const i of s.items.values()) commStatus(s, i);
  for (const p of d.config.people) noticesFor(s, p.username);
  const i = s.items.get(open[2].id)!;
  i.next_update_due = '20261-12-18';
  expect(() => commStatus(s, i)).not.toThrow();
});

import { pendingSdStatus } from '../src/components/ServiceDesk';
it('a status saved from the hub shows until the sync brings it in', () => {
  const d = demoSeed();
  const base: SourcedEvent[] = d.events.map((event) => ({ event, file: event.user }));
  const s0 = replay(d.config, d.snapshot, base);
  const t = [...s0.items.values()].find((i) => i.source === 'SD' && i.column !== 'Done')!;
  const later = new Date(Date.parse(d.snapshot?.generatedAt ?? new Date().toISOString()) + 60_000).toISOString();
  const s = replay(d.config, d.snapshot, [...base, { file: 'trey', event: { id: 's1', ts: later, user: 'trey', type: 'item.sdstatus', item: t.id, data: { status: 'Resolved' } } as never }]);
  expect(pendingSdStatus(s, s.items.get(t.id)!)?.status).toBe('Resolved');
  // a newer sync wins
  const s2 = replay(d.config, d.snapshot ? { ...d.snapshot, generatedAt: new Date(Date.parse(later) + 60_000).toISOString() } : undefined, [...base, { file: 'trey', event: { id: 's1', ts: later, user: 'trey', type: 'item.sdstatus', item: t.id, data: { status: 'Resolved' } } as never }]);
  expect(pendingSdStatus(s2, s2.items.get(t.id)!)).toBeUndefined();
});

import { newTicketUnder, sdRid, teamGroup } from '../src/components/ServiceDesk';
it('a Service Desk ticket made from the hub: settings, its ID, and no duplicate', () => {
  const d = demoSeed();
  const base: SourcedEvent[] = d.events.map((event) => ({ event, file: event.user }));
  const ts = new Date().toISOString();
  const e = (id: string, file: string, type: string, data: Record<string, unknown>, item?: string): SourcedEvent => ({ file, event: { id, ts, user: file, type, data, ...(item ? { item } : {}) } as never });
  const s = replay(d.config, d.snapshot, [...base,
    e('c1', 'nick', 'config.serviceDesk', { group: 'IT Core', newUnder: 'New Work' }),
    e('n1', 'wes', 'item.create', { source: 'SD', title: 'Replace the core switch', source_id: '49123' }, 'SD:49123'),
    e('n2', 'wes', 'item.sdlink', { rid: '160433000099', id: '49123' }, 'SD:49123'),
  ]);
  expect(teamGroup(s)).toBe('IT Core');
  expect(newTicketUnder(s)).toBe('New Work');
  expect(s.config.serviceDesk?.writes).not.toBe(false); // other settings untouched
  const it = s.items.get('SD:49123')!;
  expect(sdRid(it)).toBe('160433000099');
  expect(it.duplicateOf).toBeUndefined();
  const s2 = replay(s.config, d.snapshot, [...base, e('c2', 'nick', 'config.serviceDesk', { newUnder: null })]);
  expect(newTicketUnder(s2)).toBe('New Work');
  const s3 = replay(d.config, d.snapshot, [...base, e('c3', 'wes', 'config.serviceDesk', { group: 'Hackers' })]);
  expect(s3.config.serviceDesk?.group).toBeUndefined(); // only the manager changes Settings
});
