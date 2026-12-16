// Search anything: titles and IDs, plus who asked, the system, comments, hand-off notes, requester updates, time-log
// notes, task titles and the linked Service Desk / Wrike item. One place, so the search box and All tickets agree.
import { findPerson } from './logic';
import type { HubState, WorkItem } from './types';

export interface SearchIndex { get(id: string): { text: string; parts: [string, string][] } | undefined }

/** Build once per state: item id -> searchable text, with where each part came from (for "matched in a comment"). */
export function buildSearchIndex(state: HubState): SearchIndex {
  const kids = new Map<string, string[]>();
  for (const i of state.items.values()) if (i.parent_id) kids.set(i.parent_id, [...(kids.get(i.parent_id) ?? []), i.title]);
  const notes = new Map<string, string[]>();
  for (const t of state.time) if (t.item && t.note) notes.set(t.item, [...(notes.get(t.item) ?? []), t.note]);
  const sys = new Map(state.config.systems.map((s) => [s.id, s.name]));
  const cache = new Map<string, { text: string; parts: [string, string][] }>();
  return {
    get(id) {
      const hit = cache.get(id);
      if (hit) return hit;
      const i = state.items.get(id);
      if (!i) return undefined;
      const linked = i.movedTo ?? i.movedFrom ? state.items.get((i.movedTo ?? i.movedFrom)!) : undefined;
      const parts: [string, string][] = [
        ['title', `${i.source} ${i.source === 'SD' ? '#' : ''}${i.source_id ?? ''} ${i.title}`],
        ['details', [i.requester, i.department, i.subcategory, i.source_owner, i.source_status, i.system ? sys.get(i.system) : '', findPerson(state.config, i.owner)?.name, i.description].filter(Boolean).join(' ')],
        ['comment', i.comments.map((c) => c.text).join(' ')],
        ['hand-off', i.handoff ? `${i.handoff.where} ${i.handoff.next}` : ''],
        ['update', (i.commLog ?? []).map((c) => c.note ?? '').join(' ')],
        ['time note', (notes.get(i.id) ?? []).join(' ')],
        ['task', (kids.get(i.id) ?? []).join(' ')],
        ['linked', linked ? `${linked.source} ${linked.source_id ?? ''} ${linked.title}` : ''],
      ];
      const v = { text: parts.map((p) => p[1]).join(' ').toLowerCase(), parts: parts.filter((p) => p[1]) };
      cache.set(id, v);
      return v;
    },
  };
}

/** Every word must appear somewhere. Returns where the first word that isn't in the title was found, for a hint. */
export function matchItem(idx: SearchIndex, i: WorkItem, q: string): { ok: boolean; where?: string } {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { ok: true };
  const e = idx.get(i.id);
  if (!e || !words.every((w) => e.text.includes(w))) return { ok: false };
  const title = e.parts[0][1].toLowerCase();
  const off = words.find((w) => !title.includes(w));
  if (!off) return { ok: true };
  return { ok: true, where: e.parts.find(([, t]) => t.toLowerCase().includes(off))?.[0] };
}
