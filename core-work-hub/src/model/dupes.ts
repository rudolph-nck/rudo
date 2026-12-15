// Duplicate work: the same job tracked twice (two Service Desk tickets, a ticket and a Wrike task, a backlog ticket
// and a Wrike project). Pairs of open work with near-identical wording, strongest first. Marking one as "same work"
// hides it everywhere so the work counts once; "not duplicates" stops the pair coming back. Pure (unit-tested).
import type { HubState, WorkItem } from './types';
import { words } from './assist';
import { isClosedItem } from './trends';

export interface DupPair { a: WorkItem; b: WorkItem; score: number; why: string }

const live = (i: WorkItem) => !i.stale && !i.duplicateOf && !i.movedTo && (i.backlog || !isClosedItem(i));

function jaccard(a: Set<string>, b: Set<string>) {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  const u = a.size + b.size - n;
  return u ? n / u : 0;
}

export function duplicateScan(state: HubState, limit = 60): DupPair[] {
  const items = [...state.items.values()].filter(live).filter((i) => !i.parent_id);
  const w = new Map(items.map((i) => [i.id, words(i.title)]));
  const out: DupPair[] = [];
  for (let x = 0; x < items.length; x++) {
    for (let y = x + 1; y < items.length; y++) {
      const a = items[x], b = items[y];
      if (a.movedFrom === b.id || b.movedFrom === a.id) continue;
      if (a.notDup?.includes(b.id) || b.notDup?.includes(a.id)) continue;
      const wa = w.get(a.id)!, wb = w.get(b.id)!;
      if (wa.size < 2 || wb.size < 2) continue;
      const same = a.title.trim().toLowerCase() === b.title.trim().toLowerCase();
      const j = jaccard(wa, wb);
      const sameSys = !!a.system && a.system === b.system;
      const sameReq = !!a.requester && a.requester === b.requester;
      const score = same ? 1 : j + (sameSys ? 0.1 : 0) + (sameReq ? 0.1 : 0);
      if (!same && (j < 0.5 || score < 0.6)) continue;
      const why = same ? 'Same title' : [`${Math.round(j * 100)}% the same words`, sameSys && 'same system', sameReq && 'same requester'].filter(Boolean).join(' · ');
      out.push({ a, b, score, why: a.source !== b.source ? `${why} · ${a.source} and ${b.source}` : why });
    }
  }
  return out.sort((p, q) => q.score - p.score || Number(q.a.source !== q.b.source) - Number(p.a.source !== p.b.source)).slice(0, limit);
}

/** Work marked as a duplicate of something else (to undo, or to close in Service Desk). */
export const markedDuplicates = (state: HubState) => [...state.items.values()].filter((i) => i.duplicateOf);
