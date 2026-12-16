// Panda HQ loot (test upgrade): a close's named loot is looks only, never points.
import { describe, expect, it } from 'vitest';
import { LOOT, LOOT_ORDER, lootForClose } from '../src/model/pandaLoot';

describe('Panda HQ loot', () => {
  const cases: [string, string, boolean, boolean, string][] = [
    ['P1 always Blammo!', 'P1', true, true, 'can'],
    ['P2 late = Mmm Pie!', 'P2', false, false, 'pizza'],
    ['P2 on time = Shiny', 'P2', false, true, 'shiny'],
    ['P2 backlog beats Shiny', 'P2', true, true, 'fish'],
    ['P3 backlog = Feesh', 'P3', true, false, 'fish'],
    ['P3 = Yum Yum', 'P3', false, true, 'wrapper'],
    ['P4 = Nanners', 'P4', false, false, 'banana'],
    ['P4 backlog = Feesh', 'P4', true, true, 'fish'],
  ];
  for (const [title, priority, backlog, onTime, want] of cases)
    it(title, () => {
      const close = Object.freeze({ priority, backlog, onTime, points: 13 });
      expect(lootForClose(close)).toBe(want);
      expect(close.points).toBe(13);
    });
  it('the legend has each kind once', () => {
    expect(new Set(LOOT_ORDER).size).toBe(Object.keys(LOOT).length);
    expect(LOOT_ORDER.every((k) => LOOT[k]?.label && LOOT[k]?.color)).toBe(true);
  });
});
