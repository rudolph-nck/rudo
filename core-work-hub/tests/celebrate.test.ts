// Celebrations: what counts as caught up, and which moment gets the big one.
import { describe, expect, it } from 'vitest';
import { celebrationFor } from '../src/model/celebrate';

const after = (o: Partial<{ sent: number; owed: number; total: number; focus: number; open: number; doneToday: number }>) => ({ sent: 0, owed: 0, total: 0, focus: 0, open: 3, doneToday: 0, ...o });

describe('celebrations', () => {
  it('the last update owed today is the big one; others are a small pop with progress', () => {
    expect(celebrationFor('reply', { owed: 1, focus: 0, open: 3 }, after({ sent: 10, total: 10 })).size).toBe('big');
    expect(celebrationFor('reply', { owed: 1, focus: 0, open: 3 }, after({ sent: 10, total: 10 })).sub).toMatch(/10 requesters/);
    const small = celebrationFor('reply', { owed: 4, focus: 0, open: 3 }, after({ sent: 7, owed: 3, total: 10 }));
    expect(small.size).toBe('small');
    expect(small.sub).toBe('7 of 10 today · 3 to go');
  });
  it('an update when nothing was owed is just a small pop', () => {
    expect(celebrationFor('reply', { owed: 0, focus: 0, open: 3 }, after({ sent: 1, total: 1 })).size).toBe('small');
  });
  it('finishing: plate clear > nothing needs focus > done with points', () => {
    expect(celebrationFor('done', { owed: 0, focus: 1, open: 1 }, after({ open: 0 })).title).toBe('Your plate is clear!');
    expect(celebrationFor('done', { owed: 0, focus: 1, open: 3 }, after({ open: 2, focus: 0 })).title).toBe('Nothing needs your focus');
    const d = celebrationFor('done', { owed: 0, focus: 0, open: 3 }, after({ open: 2, doneToday: 3 }), { title: 'Fix VPN', points: 7 });
    expect([d.size, d.sub]).toEqual(['medium', 'Fix VPN · +7 pts · 3 finished today']);
  });
});
