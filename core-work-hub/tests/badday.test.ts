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
