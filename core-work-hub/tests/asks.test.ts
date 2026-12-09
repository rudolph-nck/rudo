// Asking a teammate for help / a second look, and @mentions.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import { asksForMe, mentionAt, mentionMatches, mentionToken, mentionsIn, mentionsOf, myAsks, suggestHelpers } from '../src/model/asks';
import type { HubEvent, TicketsSnapshot } from '../src/model/types';

let n = 0;
const now = new Date();
const ev = (file: string, e: object, minsAgo = 10): SourcedEvent => ({ file, event: { id: `e${++n}`, ts: new Date(now.getTime() - minsAgo * 60000 + n).toISOString(), user: file, ...e } as HubEvent });
const snap: TicketsSnapshot = { generatedAt: now.toISOString(), generatedBy: 't', mode: 'csv', items: [{ source: 'SD', source_id: '900', title: 'VPN drops', source_status: 'Open', source_owner: 'Wes', created: now.toISOString() }] };
const cfg = () => { const c = defaultConfig(); c.systems = [{ id: 'vpn', name: 'VPN', primary: 'trey', secondary: 'Noelle' }]; return c; };
const ask = (from: string, to: string, id = 'a1', kind = 'review') => ev(from, { type: 'ask.add', item: 'SD:900', data: { id, to, kind, note: 'Check my fix?' } });
const upd = (file: string, status: string, id = 'a1', note?: string) => ev(file, { type: 'ask.update', item: 'SD:900', data: { id, status, note } }, 5);

describe('asks', () => {
  it('Wes asks Cathy for a second look; it shows on her My work, and his', () => {
    const s = replay(cfg(), snap, [ask('wes', 'cathy')]);
    expect(asksForMe(s, 'cathy').map((a) => [a.from, a.kind, a.status])).toEqual([['wes', 'review', 'open']]);
    expect(myAsks(s, 'wes').length).toBe(1);
    expect(s.items.get('SD:900')!.owner).toBe('wes'); // ownership doesn't change
  });
  it('only the person asked answers; only the asker withdraws', () => {
    const s = replay(cfg(), snap, [ask('wes', 'cathy'), upd('trey', 'done'), upd('cathy', 'withdrawn'), upd('cathy', 'on-it')]);
    expect(s.asks![0].status).toBe('on-it');
    expect(s.audit.filter((a) => a.rejected).map((a) => a.rejected)).toEqual(['Only the person asked can answer it', 'Only the person who asked can withdraw it']);
    const s2 = replay(cfg(), snap, [ask('wes', 'cathy'), upd('cathy', 'done', 'a1', 'Looks good')]);
    expect(asksForMe(s2, 'cathy')).toEqual([]);
    expect(myAsks(s2, 'wes')[0].reply).toBe('Looks good');
  });
  it('can’t ask yourself, someone unknown, or as a viewer', () => {
    const s = replay(cfg(), snap, [ask('wes', 'wes', 'x1'), ask('wes', 'ghost', 'x2'), ask('matt', 'wes', 'x3')]);
    expect(s.asks).toEqual([]);
    expect(s.audit.every((a) => a.rejected)).toBe(true);
  });
  it('suggests the system’s owners first, skipping the asker', () => {
    const s = replay(cfg(), { ...snap, items: [{ ...snap.items[0], source_owner: undefined }] }, [ev('nick', { type: 'item.grade', item: 'SD:900', data: { bucket: 'Support', priority: 'P3', impact: 3, urgency: 3, effort: 1, system: 'vpn', owner: 'wes' } })]);
    const h = suggestHelpers(s, s.items.get('SD:900')!, 'wes');
    expect(h.slice(0, 2).map((x) => [x.username, x.why])).toEqual([['trey', 'Primary on VPN'], ['noelle', 'Backup on VPN']]);
    expect(h.some((x) => x.username === 'wes')).toBe(false);
  });
});

describe('mentions', () => {
  it('reads @username, @FirstName and ignores emails and unknown names', () => {
    const c = defaultConfig();
    expect(mentionsIn(c, '@cathy and @Wes, can you look? cc bob@example.com @nobody')).toEqual(['cathy', 'wes']);
  });
  it('lists comments that mention me, not my own', () => {
    const s = replay(cfg(), snap, [ev('wes', { type: 'item.comment', item: 'SD:900', data: { text: '@Cathy any idea?' } }), ev('cathy', { type: 'item.comment', item: 'SD:900', data: { text: 'note to self @cathy' } })]);
    expect(mentionsOf(s, 'cathy').map((m) => m.by)).toEqual(['wes']);
  });
  it('@ picker: finds the word being typed, matches names, and inserts a token that points at that person', () => {
    expect(mentionAt('hey @ca', 7)).toEqual({ start: 4, query: 'ca' });
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionAt('mail me@corp', 12)).toBeUndefined();
    expect(mentionAt('@Cathy done', 11)).toBeUndefined();
    const c = cfg();
    expect(mentionMatches(c, 'ca').map((p) => p.username)).toContain('cathy');
    expect(mentionMatches(c, '', 'wes', 50).at(-1)?.username).toBe('wes');
    for (const p of c.people.filter((x) => x.role !== 'viewer')) expect(mentionsIn(c, '@' + mentionToken(c, p))).toEqual([p.username]);
    // Two people with the same first name: the token is the full name run together.
    c.people.push({ username: 'cathyb', name: 'Cathy Brown', role: 'analyst' });
    const brown = c.people.find((p) => p.username === 'cathyb')!;
    expect(mentionToken(c, brown)).toBe('CathyBrown');
    expect(mentionsIn(c, '@CathyBrown and @Cathy')).toEqual(['cathyb', 'cathy']);
  });
});
