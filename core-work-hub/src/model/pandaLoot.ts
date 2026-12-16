// Pure display mapping. Does not award points or modify WorkItems.
export type JunkKind = 'bag' | 'box' | 'can' | 'banana' | 'fish' | 'pizza' | 'wrapper' | 'shiny';
export type LootKind = Exclude<JunkKind, 'bag' | 'box'>;
export const LOOT: Record<LootKind, { label: string; color: string; meaning: string }> = {
  pizza: { label: 'Mmm Pie!', color: '#e7a34c', meaning: 'P2 close (not on time or backlog)' },
  can: { label: 'Blammo!', color: '#3186a3', meaning: 'P1 close' },
  banana: { label: 'Nanners', color: '#f6ce53', meaning: 'P4 close (not backlog)' },
  fish: { label: 'Feesh', color: '#e1e7ea', meaning: 'Backlog close (except P1)' },
  wrapper: { label: 'Yum Yum', color: '#9365b5', meaning: 'P3 close (not backlog)' },
  shiny: { label: 'Shiny', color: '#b7dce7', meaning: 'On-time P2 close (not backlog)' },
};
export const LOOT_ORDER: LootKind[] = ['pizza', 'can', 'banana', 'fish', 'wrapper', 'shiny'];
export function lootForClose(close: { priority: string; backlog: boolean; onTime: boolean }): LootKind {
  if (close.priority === 'P1') return 'can';
  if (close.backlog) return 'fish';
  if (close.priority === 'P2') return close.onTime ? 'shiny' : 'pizza';
  return close.priority === 'P3' ? 'wrapper' : 'banana';
}

