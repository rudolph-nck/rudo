import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { currentDispatch, fmtShiftEnd, nextDispatch, rotationShifts, shiftEndAt, shiftStartAt, supportNow } from '../src/model/logic';

// Default config: two-week shifts, Tabitha until Dec 14, then Michael.
const at = (iso: string) => new Date(iso); // local time (no Z)

describe('on-call hands over at 8 AM on the last day', () => {
  it('the outgoing person holds support until 8 AM, then the next person takes it', () => {
    const cfg = defaultConfig();
    expect(currentDispatch(cfg, at('2026-12-14T07:59:00'))?.analyst).toBe('tabitha');
    expect(currentDispatch(cfg, at('2026-12-14T08:00:00'))?.analyst).toBe('michael');
    expect(currentDispatch(cfg, at('2026-12-14T12:14:00'))?.analyst).toBe('michael');
    expect(nextDispatch(cfg, at('2026-12-14T07:00:00'))?.analyst).toBe('michael');
    expect(supportNow({ config: cfg, away: {} }, at('2026-12-14T09:00:00')).analyst).toBe('michael');
  });
  it('a shift runs from the previous handoff to its own handoff', () => {
    const cfg = defaultConfig();
    const tab = rotationShifts(cfg, 1).find((s) => s.analyst === 'tabitha')!;
    expect(shiftStartAt(cfg, tab).getTime()).toBe(at('2026-11-30T08:00:00').getTime());
    expect(shiftEndAt(cfg, tab).getTime()).toBe(at('2026-12-14T08:00:00').getTime());
    expect(fmtShiftEnd(cfg, tab)).toMatch(/8/);
  });
  it('a whole date still means that date, and covers stay whole calendar days', () => {
    const cfg = defaultConfig();
    expect(currentDispatch(cfg, '2026-12-14')?.analyst).toBe('tabitha');
    cfg.dispatch = [{ analyst: 'wes', from: '2026-12-16', to: '2026-12-16' }];
    expect(currentDispatch(cfg, at('2026-12-16T07:00:00'))?.analyst).toBe('wes');
    expect(currentDispatch(cfg, at('2026-12-16T20:00:00'))?.analyst).toBe('wes');
    expect(currentDispatch(cfg, at('2026-12-17T07:00:00'))?.analyst).toBe('michael');
  });
  it('handover hour 24 keeps the old end-of-day behaviour', () => {
    const cfg = defaultConfig();
    cfg.rotation!.handoverHour = 24;
    expect(currentDispatch(cfg, at('2026-12-14T20:00:00'))?.analyst).toBe('tabitha');
    expect(currentDispatch(cfg, at('2026-12-15T00:30:00'))?.analyst).toBe('michael');
  });
});

import { personForSourceName } from '../src/model/logic';
describe('Service Desk technician given as a login', () => {
  it('matches the email name, or first initial + last name', () => {
    const cfg = defaultConfig();
    const m = cfg.people.find((p) => p.username === 'michael')!;
    m.sdName = 'Michael Cariglino';
    expect(personForSourceName(cfg, 'mcariglino')?.username).toBe('michael');
    expect(personForSourceName(cfg, 'CORP\\mcariglino')?.username).toBe('michael');
    delete m.sdName;
    m.email = 'mcariglino@corp.example';
    expect(personForSourceName(cfg, 'mcariglino')?.username).toBe('michael');
    expect(personForSourceName(cfg, 'jdoe')).toBeUndefined();
  });
});
