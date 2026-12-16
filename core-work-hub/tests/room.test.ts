// Team room (feed), presence, and sprint numbers that match the Wrike folders.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { unread, timeline } from '../src/model/feed';
import { presenceOf, cleanPresence } from '../src/model/presence';
import { matchPastedSprints, sprintAt, sprintByNumber, yearlyNo } from '../src/model/sprints';
import { defaultConfig } from '../src/model/config';

const d = demoSeed();
const base = d.events.map((event) => ({ event, file: event.user }));
let k = 0;
const T0 = Date.now();
const ev = (file: string, type: string, data: Record<string, unknown>, dt = 0): SourcedEvent => ({ file, event: { id: `r${++k}`, ts: new Date(T0 + dt * 1000).toISOString(), user: file, type, data } as never });
const run = (...evs: SourcedEvent[]) => replay(d.config, d.snapshot, [...base, ...evs]);

describe('team room', () => {
  it('posts, replies, reacts, masks numbers and finds mentions', () => {
    const s = run(
      ev('wes', 'feed.post', { id: 'p1', text: 'Cutover done, thanks @Trey! Card 4111 1111 1111 1111 was the test one.', kind: 'win' }, 1),
      ev('trey', 'feed.reply', { post: 'p1', id: 'r1', text: 'Anytime' }, 2),
      ev('nick', 'feed.react', { post: 'p1', emoji: '🎉', on: true }, 3),
      ev('trey', 'feed.react', { post: 'p1', emoji: '🎉', on: true }, 4),
      ev('trey', 'feed.react', { post: 'p1', emoji: '🎉', on: false }, 5),
    );
    const p = s.feed!.find((x) => x.id === 'p1')!;
    expect(p.kind).toBe('win');
    expect(p.text).not.toMatch(/4111 1111 1111 1111/);
    expect(p.mentions).toEqual(['trey']);
    expect(p.replies.map((r) => r.text)).toEqual(['Anytime']);
    expect(p.reactions['🎉']).toEqual(['nick']);
    expect(timeline(s)[0].kind).toBeDefined();
  });
  it('refuses empty posts, odd reactions, viewers, and taking down someone else’s post (unless manager)', () => {
    const viewer = d.config.people.find((p) => p.role === 'viewer')?.username;
    const s = run(
      ev('wes', 'feed.post', { id: 'p1', text: 'Hello team' }, 1),
      ev('wes', 'feed.post', { id: 'p2', text: '   ' }, 2),
      ev('trey', 'feed.react', { post: 'p1', emoji: '💩', on: true }, 3),
      ev('trey', 'feed.remove', { post: 'p1' }, 4),
      ...(viewer ? [ev(viewer, 'feed.post', { id: 'p3', text: 'hi' }, 5)] : []),
    );
    expect(s.feed!.map((p) => p.id)).toEqual(['p1']);
    expect(s.feed![0].reactions).toEqual({});
    expect(s.feed![0].removed).toBeUndefined();
    const s2 = run(ev('wes', 'feed.post', { id: 'p1', text: 'Hello team' }, 1), ev('nick', 'feed.remove', { post: 'p1' }, 2), ev('trey', 'feed.reply', { post: 'p1', id: 'x', text: 'late' }, 3));
    expect(s2.feed![0].removed?.by).toBe('nick');
    expect(s2.feed![0].replies).toHaveLength(0);
    expect(s2.audit.some((a) => a.event.type === 'feed.remove' && !a.rejected)).toBe(true);
  });
  it('counts what’s new for you: others’ posts, replies in your threads, and mentions', () => {
    const s = run(
      ev('wes', 'feed.post', { id: 'p1', text: 'Question for @Michael' }, 1),
      ev('michael', 'feed.post', { id: 'p2', text: 'My post' }, 2),
      ev('trey', 'feed.reply', { post: 'p2', id: 'r1', text: 'Reply to Michael' }, 3),
      ev('trey', 'feed.reply', { post: 'p1', id: 'r2', text: 'Not for Michael' }, 4),
    );
    const seen = new Date(T0).toISOString();
    const u = unread({ ...s, kudos: [] }, 'michael', seen);
    expect(u.n).toBe(2); // Wes's post (mentions him) + Trey's reply on his own post
    expect(u.mentions).toBe(1);
    expect(unread({ ...s, kudos: [] }, 'michael', new Date(T0 + 10_000).toISOString()).n).toBe(0);
  });
});

describe('presence', () => {
  const cfg = { ...d.config, timeOff: [] };
  const now = new Date();
  const at = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  it('works out available / away / busy / offline / out like Teams', () => {
    expect(presenceOf(cfg, 'wes', { activity: 'active', seen: at(0.5) }, now).shown).toBe('available');
    expect(presenceOf(cfg, 'wes', { activity: 'idle', seen: at(0.5) }, now).shown).toBe('away');
    expect(presenceOf(cfg, 'wes', { activity: 'hidden', seen: at(0.5) }, now).shown).toBe('away');
    expect(presenceOf(cfg, 'wes', { activity: 'active', seen: at(10) }, now).shown).toBe('offline');
    expect(presenceOf(cfg, 'wes', { activity: 'closed', seen: at(0.1) }, now).shown).toBe('offline');
    expect(presenceOf(cfg, 'wes', undefined, now).shown).toBe('offline');
    expect(presenceOf(cfg, 'wes', { activity: 'idle', seen: at(0.5), manual: 'dnd' }, now).shown).toBe('dnd');
    expect(presenceOf(cfg, 'wes', { activity: 'closed', seen: at(60), manual: 'out', note: 'Vacation' }, now)).toMatchObject({ shown: 'out', note: 'Vacation' });
    // A status that has run out goes back to automatic
    expect(presenceOf(cfg, 'wes', { activity: 'active', seen: at(0.5), manual: 'busy', until: at(5) }, now).shown).toBe('available');
  });
  it('shows time off as out, whatever the page says', () => {
    const today = now.toISOString().slice(0, 10);
    const c2 = { ...cfg, timeOff: [{ username: 'wes', from: today, to: today }] } as typeof cfg;
    expect(presenceOf(c2, 'wes', { activity: 'active', seen: at(0.2) }, now).shown).toBe('out');
  });
  it('keeps only known fields', () => {
    const r = cleanPresence({ activity: 'weird' as never, manual: 'nope' as never, note: ' hi ', until: 'garbage' }, 'T');
    expect(r).toEqual({ activity: 'active', seen: 'T', note: 'hi' });
  });
});

describe('sprints numbered like Wrike', () => {
  // Hub sprints lined up with the Wrike folders: 2026's Sprint 01 Double Jump ran 12-30 to 01-12.
  const cfg = { ...defaultConfig(), sprints: { epoch: '2024-01-02', yearly: true } } as ReturnType<typeof defaultConfig>;
  const now = new Date('2026-12-16T15:00:00');
  // The Wrike sprint folders as named (2025's last five, then 2026; "Rush Mode" really started 10-20).
  const text = `Sprint 21 Bonus Round (10-21 - 11-3)
Sprint 22 Boss Rush (11-4 - 11-17)
Sprint 23 Achievement Earned (11-18 - 12-1)
Sprint 24 Challenge Mode (12-2 - 12-15)
Sprint 25 Checkpoint (12-16 - 12-29)
Sprint 01 Double Jump (12-30 - 01-12)
Sprint 02 Infinite Health (01-13 - 01-26)
Sprint 03 Final Boss (01-27 - 02-09)
Sprint 04 Loot Box (02-10 - 02-23)
Sprint 05 Invincibility (02-24 - 03-09)
Sprint 06 Ultimate Boss (03-10 - 03-23)
Sprint 07 Energy Replenished (03-24 - 04-06)
Sprint 08 Maxed Out (04-07 - 04-20)
Sprint 09 Game Save (04-21 - 05-04)
Sprint 10 Speed Run (05-05 - 05-18)
Sprint 11 High Score (05-19 - 06-01)
Sprint 12 Fast Travel (06-02 - 06-15)
Sprint 13 Whimsyshire (06-16 - 06-29)
Sprint 14 Mini Boss (06-30 - 07-13)
Sprint 15 GOAT (07-14 - 07-27)
Sprint 16 Survival Mode (07-28 - 08-10)
Sprint 17 Main Quest (08-11 - 08-24)
Sprint 18 Infinite Run (08-25 - 09-07)
Sprint 19 Save Point (09-08 - 09-21)
Sprint 20 Mini Game (09-22 - 10-05)
Sprint 21 Bonus Level (10-06 - 10-19)
Sprint 22 Rush Mode (10-10 - 11-02)
Sprint 23 Super Boss (11-03 - 11-16)
Sprint 24 Farming (11-17 - 11-30)
Sprint 25 Expansion Pack (12-01 - 12-14)
Sprint 26 Invulnerability (12-15 - 12-28)`;
  it('numbers by year: the first sprint ending in January is 01', () => {
    expect(sprintAt(cfg, now).no).toBe('26');
    expect(yearlyNo('2025-12-30')).toBe('01');
    expect(yearlyNo('2026-12-29')).toBe('01');
    expect(yearlyNo('2025-12-16')).toBe('26');
  });
  it('matches pasted Wrike folder names to the right sprints across two years, typo and all', () => {
    const r = matchPastedSprints(cfg, text, now);
    expect(r).toHaveLength(31);
    expect(r.every((x) => !x.why)).toBe(true);
    const by = (name: string) => r.find((x) => x.name === name)!;
    expect(sprintByNumber(cfg, by('Invulnerability').n!).from).toBe('2026-12-15');
    expect(sprintByNumber(cfg, by('Double Jump').n!).from).toBe('2025-12-30');
    expect(sprintByNumber(cfg, by('Bonus Round').n!).from).toBe('2025-10-21');
    expect(sprintByNumber(cfg, by('Rush Mode').n!).from).toBe('2026-10-20'); // "10-10" typo in the folder name
    expect(by('Checkpoint').no).toBe('25');
  });
  it('saves names with Wrike’s own numbers; plans keep their sprint', () => {
    const r = matchPastedSprints(cfg, text, now).filter((x) => x.n !== undefined);
    const names = Object.fromEntries(r.map((x) => [String(x.n), { name: x.name, no: x.no }]));
    const s = replay({ ...d.config, sprints: { epoch: '2024-01-02' } }, d.snapshot, [{ file: 'nick', event: { id: 'c1', ts: new Date().toISOString(), user: 'nick', type: 'config.sprints', data: { names, yearly: true } } as never }]);
    const cur = sprintByNumber(s.config, sprintAt(cfg, now).n);
    expect(`Sprint ${cur.no} · ${cur.name}`).toBe('Sprint 26 · Invulnerability');
    expect(sprintByNumber(s.config, r.find((x) => x.name === 'Checkpoint')!.n!).no).toBe('25');
    expect(s.config.sprints?.yearly).toBe(true);
  });
  it('can say how far off the hub’s dates are', () => {
    const off = { ...cfg, sprints: { epoch: '2024-01-05', yearly: true } } as typeof cfg;
    const r = matchPastedSprints(off, text, now);
    expect(r.at(-1)!.offset).toBe(3);
    expect(r.at(-1)!.shift).toBe(-3);
  });
});

import { validDay } from '../src/model/replay';
describe('bad dates typed into a date box', () => {
  it('only keeps real calendar days', () => {
    expect(validDay('2026-12-18')).toBe('2026-12-18');
    expect(validDay('20261-12-18')).toBeUndefined();
    expect(validDay('')).toBeUndefined();
    expect(validDay(undefined)).toBeUndefined();
  });
});

import { findTicket, ticketRefs, refsMine } from '../src/model/feed';
describe('ticket numbers in the Team room', () => {
  it('finds the ticket and tells its owner', () => {
    const s0 = run();
    const t = [...s0.items.values()].find((i) => i.source === 'SD' && i.owner && i.source_id)!;
    const num = t.source_id!.replace(/\D/g, '');
    expect(findTicket(s0, num)?.id).toBe(t.id);
    expect(ticketRefs(s0, `please look at #${num} and INC-${num} and #1`).map((i) => i.id)).toEqual([t.id]);
    const other = d.config.people.find((p) => p.username !== t.owner && p.role !== 'viewer')!.username;
    const s = run(ev(other, 'feed.post', { id: 'tr1', text: `#${num} can you chase this?` }));
    const post = s.feed!.find((p) => p.id === 'tr1')!;
    expect(refsMine(s, post, t.owner!)).toBe(true);
    expect(unread(s, t.owner!, new Date(T0 - 1000).toISOString()).mentions).toBeGreaterThan(0);
  });
});

describe('Settings access without being a manager', () => {
  it('an analyst with "settings": true can change settings; one without it cannot; nobody can change roles by an event', () => {
    const cfg = structuredClone(d.config);
    const wes = cfg.people.find((p) => p.role === 'analyst')!;
    const other = cfg.people.find((p) => p.role === 'analyst' && p.username !== wes.username)!;
    wes.settings = true;
    const s = replay(cfg, d.snapshot, [...base,
      ev(wes.username, 'config.features', { fun: false }, 1),
      ev(other.username, 'config.features', { fun: true }, 2),
    ]);
    const mine = s.audit.find((a) => a.file === wes.username && a.event.type === 'config.features')!;
    const theirs = s.audit.find((a) => a.file === other.username && a.event.type === 'config.features')!;
    expect(mine.rejected).toBeUndefined();
    expect(theirs.rejected).toBeTruthy();
    expect(s.config.people.find((p) => p.username === wes.username)?.role).toBe('analyst');
  });
});
