// Remember the fix: the optional "What fixed it?" line, masked, used once on a P1, corrected later, and shown by
// Seen this before. All made-up people and tickets.
(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'America/New_York';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { similarClosed } from '../src/model/assist';
import { describeEvent } from '../src/components/describe';
import { FIX_MAX, canAddFix, canCorrectFix, cleanFix, doneFixEvents, fixEvents, fixHistory, fixShown } from '../src/model/fixes';
import { relayNote } from '../src/model/player';
import type { HubConfig, HubEvent, NewEvent, TicketsSnapshot } from '../src/model/types';

const cfgWith = (on = true): HubConfig => {
  const c = defaultConfig();
  c.features = { ...(c.features ?? {}), fixes: on };
  return c;
};
type T = TicketsSnapshot['items'][0];
const t = (o: Partial<T>): T => ({ source: 'SD', source_id: 'x', title: 'T', source_status: 'Open', created: new Date(2026, 10, 2).toISOString(), ...o });
const closed = (id: string, title: string, day: number, o: Partial<T> = {}) => t({ source_id: id, title, subcategory: 'Printers', source_status: 'Closed', closed: new Date(2026, 10, day).toISOString(), ...o });
const snap = (items: T[]): TicketsSnapshot => ({ generatedAt: new Date(2026, 11, 9).toISOString(), generatedBy: 't', mode: 'csv', items });
let seq = 0;
const ev = (user: string, e: NewEvent | Record<string, unknown>): { event: HubEvent; file: string } => ({ event: { id: `e${++seq}`, ts: new Date(Date.UTC(2026, 11, 1, 14, 0, seq)).toISOString(), user, ...e } as HubEvent, file: user });
const as = (user: string, events: NewEvent[]) => events.map((e) => ev(user, e));

const TICKETS = [
  closed('C1', 'Branch printer queue stuck', 20),
  closed('C2', 'Branch printer queue stuck again', 21),
  closed('C3', 'Branch printer queue stuck on floor 2', 22),
  t({ source_id: 'N1', title: 'Branch printer queue stuck', subcategory: 'Printers' }),
];
const get = (s: ReturnType<typeof replay>, id: string) => s.items.get(`SD:${id}`)!;

describe('the line on Done', () => {
  it('a skipped line saves nothing', () => {
    expect(fixEvents(cfgWith(), 'SD:C1', '')).toEqual([]);
    expect(fixEvents(cfgWith(), 'SD:C1', '   \n ')).toEqual([]);
    expect(doneFixEvents(cfgWith(), 'SD:C1', { line: undefined })).toEqual([]);
    const s = replay(cfgWith(), snap(TICKETS), as('wes', fixEvents(cfgWith(), 'SD:C1', '')));
    expect(get(s, 'C1').fix).toBeUndefined();
    expect(get(s, 'C1').comments).toHaveLength(0);
  });
  it('with the switch off nothing is saved at all', () => {
    expect(fixEvents(cfgWith(false), 'SD:C1', 'Restarted the spooler')).toEqual([]);
    expect(fixEvents(defaultConfig(), 'SD:C1', 'Restarted the spooler')).toEqual([]);
  });
  it('is one event: a comment marked as the fix, one line, at most 200 characters', () => {
    const e = fixEvents(cfgWith(), 'SD:C1', '  Restarted the spooler\n on the branch server  ');
    expect(e).toEqual([{ type: 'item.comment', item: 'SD:C1', data: { text: 'Restarted the spooler on the branch server', fix: true } }]);
    expect(cleanFix('x'.repeat(400))).toHaveLength(FIX_MAX);
  });
  it('masks a card or account number before saving, and a cut never leaves half a number', () => {
    const [e] = fixEvents(cfgWith(), 'SD:C1', 'Reset the hold on account 123456789 and card 4111 1111 1111 1111');
    expect((e as { data: { text: string } }).data.text).toBe('Reset the hold on account ••••6789 and card ••••1111');
    const long = `${'y'.repeat(190)} 4111111111111111`;
    expect(cleanFix(long)).not.toMatch(/\d{5,}/);
  });
  it('a number typed straight into the change file is masked on reading too', () => {
    const s = replay(cfgWith(), snap(TICKETS), [ev('wes', { type: 'item.comment', item: 'SD:C1', data: { text: 'Unlocked member 123456789', fix: true } })]);
    expect(get(s, 'C1').fix?.text).toBe('Unlocked member ••••6789');
    expect(get(s, 'C1').comments[0].text).toBe('What fixed it: Unlocked member ••••6789');
  });
});

describe('a P1 or P2 uses the line the owner already writes', () => {
  it('saves that line once, and nothing from a second field', () => {
    const line = 'Failed the print server over to the spare';
    const e = doneFixEvents(cfgWith(), 'SD:C1', { ownerLine: line, line: 'something typed elsewhere' });
    expect(e).toHaveLength(1);
    expect((e[0] as { data: { text: string; fix?: boolean } }).data).toEqual({ text: line, fix: true });
    // What the owner's Done sends on a P1: the message for the person on support, and the same line as the fix.
    const s = replay(cfgWith(), snap(TICKETS), as('wes', [{ type: 'ask.add', item: 'SD:C1', data: { id: 'rl-1', to: 'trey', kind: 'help', note: relayNote('done', line), relay: { what: 'done' } } }, ...e]));
    expect(get(s, 'C1').fix).toMatchObject({ text: line, by: 'wes' });
    expect(fixHistory(get(s, 'C1'))).toEqual([]);
    expect(get(s, 'C1').comments.filter((c) => c.text.startsWith('What fixed it'))).toHaveLength(1);
    expect((s.asks ?? []).filter((a) => a.id === 'rl-1')).toHaveLength(1);
  });
  it('an empty owner line saves no fix', () => {
    expect(doneFixEvents(cfgWith(), 'SD:C1', { ownerLine: ' ', line: 'typed elsewhere' })).toEqual([]);
  });
});

describe('correcting a fix', () => {
  const first = as('wes', fixEvents(cfgWith(), 'SD:C1', 'Restarted the spooler'));
  it('the writer can correct it and the history keeps the earlier wording', () => {
    const s = replay(cfgWith(), snap(TICKETS), [...first, ...as('wes', fixEvents(cfgWith(), 'SD:C1', 'Cleared the stuck job, then restarted the spooler'))]);
    const i = get(s, 'C1');
    expect(i.fix?.text).toBe('Cleared the stuck job, then restarted the spooler');
    expect(fixHistory(i).map((f) => [f.text, f.by])).toEqual([['Restarted the spooler', 'wes']]);
    expect(i.comments.map((c) => c.text)).toEqual(['What fixed it: Restarted the spooler', 'What fixed it (corrected): Cleared the stuck job, then restarted the spooler']);
    expect(canCorrectFix(s.config, i, 'wes')).toBe(true);
  });
  it('the manager can correct it too', () => {
    const s = replay(cfgWith(), snap(TICKETS), [...first, ...as('nick', fixEvents(cfgWith(), 'SD:C1', 'Restarted the spooler service'))]);
    expect(get(s, 'C1').fix).toMatchObject({ text: 'Restarted the spooler service', by: 'nick' });
    expect(fixHistory(get(s, 'C1'))).toHaveLength(1);
    expect(canCorrectFix(s.config, get(s, 'C1'), 'nick')).toBe(true);
  });
  it('someone else cannot: theirs stays an ordinary comment and the fix is unchanged', () => {
    const s = replay(cfgWith(), snap(TICKETS), [...first, ...as('trey', fixEvents(cfgWith(), 'SD:C1', 'It was the cable'))]);
    const i = get(s, 'C1');
    expect(i.fix).toMatchObject({ text: 'Restarted the spooler', by: 'wes' });
    expect(fixHistory(i)).toEqual([]);
    expect(i.comments[1].text).toBe('It was the cable');
    expect(canCorrectFix(s.config, i, 'trey')).toBe(false);
  });
  it('saving the same words again changes nothing', () => {
    const s = replay(cfgWith(), snap(TICKETS), [...first, ...as('wes', fixEvents(cfgWith(), 'SD:C1', 'Restarted the spooler'))]);
    expect(fixHistory(get(s, 'C1'))).toEqual([]);
  });
  it('a finished ticket with none can get one from its owner or the manager, not from anyone else', () => {
    const s = replay(cfgWith(), snap([closed('C9', 'Scanner offline', 20, { source_owner: 'Wes' }), ...TICKETS]), []);
    const i = { ...get(s, 'C9'), owner: 'wes' };
    expect(canAddFix(s.config, i, 'wes')).toBe(true);
    expect(canAddFix(s.config, i, 'nick')).toBe(true);
    expect(canAddFix(s.config, i, 'trey')).toBe(false);
    expect(canAddFix(s.config, { ...get(s, 'N1'), owner: 'wes' }, 'wes')).toBe(false); // still open
  });
  it('reads plainly in the history', () => {
    const [e] = first;
    expect(describeEvent(e.event, cfgWith())).toContain('wrote what fixed it: “Restarted the spooler”');
  });
});

describe('Seen this before', () => {
  const fixC1 = as('wes', fixEvents(cfgWith(), 'SD:C1', 'Restarted the spooler'));
  it('an old ticket with no fix looks as it does now', () => {
    const s = replay(cfgWith(), snap(TICKETS), []);
    const sim = similarClosed(s, get(s, 'N1'));
    expect(sim.map((x) => x.item.source_id)).toEqual(['C3', 'C2', 'C1']);
    expect(sim.map((x) => fixShown(s.config, x.item))).toEqual([undefined, undefined, undefined]);
    // and exactly the order with the switch off
    const off = replay(cfgWith(false), snap(TICKETS), []);
    expect(similarClosed(off, get(off, 'N1')).map((x) => x.item.source_id)).toEqual(['C3', 'C2', 'C1']);
  });
  it('shows the line under the similar ticket', () => {
    const s = replay(cfgWith(), snap(TICKETS), fixC1);
    const sim = similarClosed(s, get(s, 'N1'));
    expect(sim.map((x) => fixShown(s.config, x.item)?.text)).toEqual(['Restarted the spooler', undefined, undefined]);
  });
  it('a ticket with a saved fix comes first when the match is about equal', () => {
    // All three match N1 equally; without a fix the newest is listed first and the oldest (C1) last.
    const s = replay(cfgWith(), snap(TICKETS), fixC1);
    expect(similarClosed(s, get(s, 'N1')).map((x) => x.item.source_id)).toEqual(['C1', 'C3', 'C2']);
    // ...and it gets into a short list it would otherwise miss (Intake shows two).
    expect(similarClosed(s, get(s, 'N1'), 2).map((x) => x.item.source_id)).toEqual(['C1', 'C3']);
  });
  it('a clearly better match still comes first, fix or not', () => {
    const items = [closed('W1', 'Branch printer queue stuck', 20), closed('W2', 'Printer toner low', 21), t({ source_id: 'N1', title: 'Branch printer queue stuck', subcategory: 'Printers' })];
    const s = replay(cfgWith(), snap(items), as('trey', fixEvents(cfgWith(), 'SD:W2', 'Swapped the toner')));
    expect(similarClosed(s, get(s, 'N1')).map((x) => x.item.source_id)).toEqual(['W1', 'W2']);
  });
  it('with the switch off the order and the list are as before, even when fixes were saved earlier', () => {
    const s = replay(cfgWith(false), snap(TICKETS), as('trey', [{ type: 'item.comment', item: 'SD:C2', data: { text: 'Power-cycled the printer', fix: true } }]));
    const sim = similarClosed(s, get(s, 'N1'));
    expect(sim.map((x) => x.item.source_id)).toEqual(['C3', 'C2', 'C1']);
    expect(sim.map((x) => fixShown(s.config, x.item))).toEqual([undefined, undefined, undefined]);
  });
});

describe('an older tab', () => {
  it('a fix is an ordinary comment event with one extra optional field', () => {
    const [e] = fixEvents(cfgWith(), 'SD:C1', 'Restarted the spooler');
    expect(e.type).toBe('item.comment');
    expect(Object.keys((e as { data: object }).data).sort()).toEqual(['fix', 'text']);
  });
});

describe('who may write the first fix', () => {
  it('on a ticket someone else owns, a teammate’s line stays an ordinary comment', () => {
    const owned = [closed('C9', 'Branch printer queue stuck', 23, { source_owner: "wes" })];
    const fix: NewEvent = { type: 'item.comment', item: 'SD:C9', data: { text: 'Restarted the spooler', fix: true } } as NewEvent;
    const s = replay(cfgWith(), snap(owned), as('cathy', [fix]));
    expect(get(s, "C9").owner).toBe("wes");
    expect(get(s, "C9").fix).toBeUndefined();
    const own = replay(cfgWith(), snap(owned), as('wes', [fix]));
    expect(get(own, 'C9').fix?.text).toBe('Restarted the spooler');
  });
});
