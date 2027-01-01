import { describe, expect, it } from 'vitest';
import {
  GAP_AFTER, MIN, answerGap, away, confirm, dayKey, elapsed, emptyClock, endOfBusiness, parseClock, pause, publicState,
  resume, roundMinutes, settle, stale, start, sweepCrumbs, trim, unconfirmedBefore, type ClockRules, type ClockState,
} from '../src/model/clock';

// Monday 4 January 2027, local time.
const at = (h: number, m = 0, day = 4) => new Date(2027, 0, day, h, m, 0, 0).getTime();
const rules: ClockRules = { hours: { 1: [480, 1020], 2: [480, 1020], 3: [480, 1020], 4: [480, 1020], 5: [480, 1020] }, holidays: [] };
/** Heartbeats every minute from a to b, as an open hub would send. */
const beat = (s: ClockState, a: number, b: number) => { for (let t = a; t <= b; t += MIN) s = settle(s, t, rules); return s; };

describe('the clock', () => {
  it('opens paused and only starts on Play', () => {
    const s = settle(emptyClock(at(8)), at(8, 30), rules);
    expect(s.running).toBeUndefined();
    expect(elapsed(s, 'a', at(9))).toBe(0);
  });

  it('counts from the saved start time, whatever happens to ticks', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = beat(s, at(9), at(9, 40));
    expect(elapsed(s, 'a', at(9, 40))).toBe(40 * MIN);
  });

  it('survives a refresh and is the same in two windows on one computer', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    const saved = JSON.stringify(settle(s, at(9, 2), rules));
    const one = settle(parseClock(saved, at(9, 3)), at(9, 3), rules);
    const two = settle(parseClock(saved, at(9, 3)), at(9, 3), rules);
    expect(elapsed(one, 'a', at(9, 10))).toBe(10 * MIN);
    expect(elapsed(two, 'a', at(9, 10))).toBe(elapsed(one, 'a', at(9, 10)));
    s = parseClock('not json', at(9));
    expect(s.running).toBeUndefined();
  });

  it('one clock per person: starting another item stops the first and keeps its minutes', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = beat(s, at(9), at(9, 20));
    s = start(s, 'b', at(9, 20), rules);
    s = beat(s, at(9, 20), at(9, 30));
    expect(s.running?.item).toBe('b');
    expect(elapsed(s, 'a', at(9, 30))).toBe(20 * MIN);
    expect(elapsed(s, 'b', at(9, 30))).toBe(10 * MIN);
  });

  it('switching items or pausing logs nothing: finishing one leaves the other’s minutes waiting for its own sheet', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = beat(s, at(9), at(9, 20));
    s = start(s, 'b', at(9, 20), rules);
    s = beat(s, at(9, 20), at(9, 30));
    s = confirm(s, 'b', dayKey(at(9, 30)), at(9, 30)); // b's sheet was sent
    expect(s.running).toBeUndefined();
    expect(elapsed(s, 'b', at(9, 31))).toBe(0);
    expect(roundMinutes(elapsed(s, 'a', at(9, 31)))).toBe(20); // a's are still there
    s = start(s, 'a', at(10), rules);
    s = beat(s, at(10), at(10, 10));
    expect(roundMinutes(elapsed(s, 'a', at(10, 10)))).toBe(30); // and they add up when it plays again
    // Never finished today: tomorrow it is asked about first, on its own day.
    s = pause(s, at(10, 10), undefined, rules);
    expect(unconfirmedBefore(s, dayKey(at(9, 0, 5)))).toEqual([{ day: dayKey(at(9)), item: 'a', minutes: 30 }]);
  });

  it('a P1 taking over pauses the clock on the other item', () => {
    let s = start(emptyClock(at(10)), 'work', at(10), rules);
    s = start(beat(s, at(10), at(10, 15)), 'p1', at(10, 15), rules);
    expect(elapsed(s, 'work', at(11))).toBe(15 * MIN);
    expect(s.running).toEqual({ item: 'p1', start: at(10, 15) });
  });

  it('keeps running behind other windows: no use of the hub is not a reason to stop', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = beat(s, at(9), at(11)); // two hours of heartbeats, no touches
    expect(s.running?.item).toBe('a');
    expect(elapsed(s, 'a', at(11))).toBe(120 * MIN);
  });

  it('sleep or a closed hub: keeps what it saw and asks once about the rest', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = beat(s, at(9), at(9, 30));
    s = settle(s, at(10, 10), rules); // nothing for 40 minutes
    expect(s.running).toBeUndefined();
    expect(elapsed(s, 'a', at(10, 10))).toBe(30 * MIN);
    expect(s.gap).toEqual({ item: 'a', from: at(9, 30), to: at(10, 10) });
    expect(elapsed(answerGap(s, true), 'a', at(10, 10))).toBe(70 * MIN);
    expect(elapsed(answerGap(s, false), 'a', at(10, 10))).toBe(30 * MIN);
    expect(answerGap(s, true).gap).toBeUndefined();
    // A short blip is not a gap.
    const blip = settle(beat(start(emptyClock(at(9)), 'a', at(9), rules), at(9), at(9, 5)), at(9, 5) + GAP_AFTER - 1000, rules);
    expect(blip.running?.item).toBe('a');
  });

  it('Away pauses it and says why', () => {
    let s = start(emptyClock(at(12)), 'a', at(12), rules);
    s = away(beat(s, at(12), at(12, 10)), at(12, 10), rules);
    expect(s.running).toBeUndefined();
    expect(s.stopped?.why).toBe('away');
    expect(elapsed(s, 'a', at(13))).toBe(10 * MIN);
  });

  it('stops at the end of business hours', () => {
    expect(endOfBusiness(rules, at(16))).toBe(at(17));
    expect(endOfBusiness(rules, at(10, 0, 9))).toBeUndefined(); // Saturday
    expect(endOfBusiness({ ...rules, holidays: ['2027-01-04'] }, at(10))).toBeUndefined();
    let s = start(emptyClock(at(16, 30)), 'a', at(16, 30), rules);
    s = beat(s, at(16, 30), at(17, 20));
    expect(s.running).toBeUndefined();
    expect(s.stopped?.why).toBe('eod');
    expect(elapsed(s, 'a', at(17, 20))).toBe(30 * MIN);
    // Started after hours on purpose: it runs.
    const late = beat(start(emptyClock(at(18)), 'a', at(18), rules), at(18), at(18, 30));
    expect(late.running?.item).toBe('a');
  });

  it('past midnight: each day keeps its own time', () => {
    const r: ClockRules = { hours: {}, holidays: [] };
    let s = start(emptyClock(at(23, 40)), 'a', at(23, 40), r);
    for (let t = at(23, 40); t <= at(0, 25, 5); t += MIN) s = settle(s, t, r);
    s = pause(s, at(0, 25, 5), undefined, r);
    expect(s.pending[dayKey(at(23, 40))].a).toBe(20 * MIN);
    expect(s.pending[dayKey(at(0, 25, 5))].a).toBe(25 * MIN);
    expect(unconfirmedBefore(s, dayKey(at(1, 0, 5)))).toEqual([{ day: '2027-01-04', item: 'a', minutes: 20 }]);
  });

  it('Still on this? after two hours without a touch, with Keep and Trim', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = beat(s, at(9), at(11, 10));
    expect(stale(s, at(10, 59))).toBeUndefined();
    expect(stale(s, at(11, 10))).toEqual({ item: 'a', ms: 130 * MIN });
    const t = trim(s, at(11, 10));
    expect(t.running).toBeUndefined();
    expect(elapsed(t, 'a', at(11, 10))).toBe(0);
    // Touched at 9:50, forgotten until 12:00: Trim keeps the 50 minutes.
    let u = start(emptyClock(at(9)), 'a', at(9), rules);
    u = { ...beat(u, at(9), at(12)), touched: at(9, 50) };
    expect(elapsed(trim(u, at(12)), 'a', at(12))).toBe(50 * MIN);
  });

  it('rounds to 5 minutes and skips anything under 5', () => {
    expect(roundMinutes(0)).toBe(0);
    expect(roundMinutes(4.9 * MIN)).toBe(0);
    expect(roundMinutes(5 * MIN)).toBe(5);
    expect(roundMinutes(7 * MIN)).toBe(5);
    expect(roundMinutes(8 * MIN)).toBe(10);
    expect(roundMinutes(62 * MIN)).toBe(60);
  });

  it('nothing is logged until confirmed: confirming clears exactly what was shown', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = beat(s, at(9), at(9, 25));
    const shown = roundMinutes(elapsed(s, 'a', at(9, 25)));
    expect(shown).toBe(25);
    s = confirm(s, 'a', dayKey(at(9, 25)), at(9, 25));
    expect(s.running).toBeUndefined();
    expect(elapsed(s, 'a', at(9, 40))).toBe(0);
    expect(s.pending).toEqual({});
  });

  it('a zero: nothing to confirm and crumbs from earlier days are forgotten', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = pause(s, at(9, 2), undefined, rules);
    expect(roundMinutes(elapsed(s, 'a', at(9, 2)))).toBe(0);
    expect(unconfirmedBefore(sweepCrumbs(s, '2027-01-05'), '2027-01-05')).toEqual([]);
  });

  it('an interruption keeps its length, and past 15 minutes should become a ticket', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    s = pause(beat(s, at(9), at(9, 10)), at(9, 10), 'walkup', rules);
    const short = resume(s, 'a', at(9, 18), rules);
    expect(short.interruption).toEqual({ kind: 'walkup', ms: 8 * MIN, ticket: false });
    const long = resume(s, 'a', at(9, 30), rules);
    expect(long.interruption).toEqual({ kind: 'walkup', ms: 20 * MIN, ticket: true });
    expect(long.state.running).toEqual({ item: 'a', start: at(9, 30) });
    expect(elapsed(long.state, 'a', at(9, 30))).toBe(10 * MIN);
    // A break records nothing.
    const b = resume(pause(start(emptyClock(at(9)), 'a', at(9), rules), at(9, 5), 'break', rules), 'a', at(9, 40), rules);
    expect(b.interruption).toBeUndefined();
  });

  it('what others may see is the item and one word: no minutes, no reason', () => {
    let s = start(emptyClock(at(9)), 'a', at(9), rules);
    expect(publicState(s, () => false)).toEqual({ item: 'a', state: 'on' });
    s = pause(s, at(9, 10), 'phone', rules);
    const p = publicState(s, () => false, 'a');
    expect(p).toEqual({ item: 'a', state: 'paused' });
    expect(Object.keys(p!).sort()).toEqual(['item', 'state']);
    expect(publicState(s, () => true, 'a')).toEqual({ item: 'a', state: 'stuck' });
    expect(publicState(emptyClock(at(9)), () => false)).toBeUndefined();
  });
});
