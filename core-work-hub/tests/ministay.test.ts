// The small player that stays: the setting kept on the computer, the pause line, and the sheet handed to My work.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { isOn, PIECES, STARTS_OFF } from '../src/model/features';
import { miniAutoKey, parseMiniAuto, pendingSheet, sinceLine, PENDING_FOR_MS } from '../src/model/ministay';

const T0 = new Date(2026, 10, 18, 10, 0, 0).getTime(); // a fixed Wednesday morning
const MIN = 60000;

describe('the switch', () => {
  it('is its own piece, off until switched on, and says it needs the player', () => {
    const p = PIECES.find((x) => x.key === 'miniStay');
    expect(p?.label).toBe('Small player that stays');
    expect(p?.what).toMatch(/Needs the player/);
    expect(STARTS_OFF).toContain('miniStay');
    expect(isOn(defaultConfig(), 'miniStay')).toBe(false);
    // Switching the list view on does not switch this on, nor the other way round.
    const c = defaultConfig();
    c.features = { listView: true };
    expect(isOn(c, 'miniStay')).toBe(false);
    c.features = { miniStay: true };
    expect(isOn(c, 'listView')).toBe(false);
  });
});

describe('Pop out when I start', () => {
  it('is kept per person and is off unless saved on', () => {
    expect(miniAutoKey('wes')).toBe('cwh.mini.auto.wes');
    expect(parseMiniAuto('1')).toBe(true);
    for (const raw of ['0', '', null, undefined, 'true', 1, 'yes']) expect(parseMiniAuto(raw)).toBe(false);
  });
});

describe('the pause line', () => {
  it('says what for and how long, by the whole minute', () => {
    expect(sinceLine('Phone call', T0, T0)).toBe('Phone call · 0 min');
    expect(sinceLine('Phone call', T0, T0 + 59_000)).toBe('Phone call · 0 min');
    expect(sinceLine('Phone call', T0, T0 + 6 * MIN + 30_000)).toBe('Phone call · 6 min');
    expect(sinceLine('Walk-up', T0, T0 + 75 * MIN)).toBe('Walk-up · 1 h 15 min');
  });
  it('never goes negative or odd', () => {
    expect(sinceLine('Email', T0, T0 - 5 * MIN)).toBe('Email · 0 min');
    expect(sinceLine('Email', NaN, T0)).toBe('Email · 0 min');
  });
});

describe('a sheet asked for from the small window on another page', () => {
  it('is handed to My work only if it opens within a few seconds', () => {
    expect(pendingSheet({ sheet: 'done', at: T0 }, T0 + 200)).toBe('done');
    expect(pendingSheet({ sheet: 'stuck', at: T0 }, T0 + PENDING_FOR_MS)).toBe('stuck');
    expect(pendingSheet({ sheet: 'done', at: T0 }, T0 + PENDING_FOR_MS + 1)).toBeUndefined();
    expect(pendingSheet({ sheet: 'done', at: T0 }, T0 - 1)).toBeUndefined();
    expect(pendingSheet(null, T0)).toBeUndefined();
    expect(pendingSheet(undefined, T0)).toBeUndefined();
  });
});
