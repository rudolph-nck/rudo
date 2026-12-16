// Sprint planner: the suggested plan respects room, keeps Service Desk technicians, and a size can be set directly.
import { describe, expect, it } from 'vitest';
import { demoSeed } from '../src/demo';
import { replay, type SourcedEvent } from '../src/model/replay';
import { planCandidates, planHours, sprintAt, sprintStats, suggestSprintPlan } from '../src/model/sprints';

const d = demoSeed();
const base = d.events.map((event) => ({ event, file: event.user }));
const s0 = replay(d.config, d.snapshot, base);
const n = sprintAt(s0.config).n + 1; // next sprint: nothing planned yet
let k = 0;
const ev = (file: string, type: string, item: string, data: Record<string, unknown>): SourcedEvent => ({ file, event: { id: `p${++k}`, ts: new Date().toISOString(), user: file, type, item, data } as never });

describe('sprint planner', () => {
  it('suggests work only where it fits, and never over anyone’s hours', () => {
    const { picks } = suggestSprintPlan(s0, n);
    const st = sprintStats(s0, n);
    for (const p of st.people) {
      const add = picks.filter((x) => x.user === p.user).reduce((t, x) => t + x.hours, 0);
      expect(p.planned + add).toBeLessThanOrEqual(p.available + 0.01);
    }
    expect(new Set(picks.map((p) => p.item)).size).toBe(picks.length);
    for (const p of picks) expect(planCandidates(s0, n).some((i) => i.id === p.item)).toBe(true);
  });
  it('keeps Service Desk tickets with their technician', () => {
    const { picks } = suggestSprintPlan(s0, n);
    for (const p of picks) {
      const i = s0.items.get(p.item)!;
      if (i.ownerFromSource) expect(p.user).toBe(i.owner);
    }
  });
  it('planning an item takes it out of the candidates and counts against the owner', () => {
    const i = planCandidates(s0, n).find((x) => x.owner && !x.ownerFromSource)!;
    const s = replay(d.config, d.snapshot, [...base, ev('nick', 'sprint.plan', i.id, { n })]);
    expect(planCandidates(s, n).some((x) => x.id === i.id)).toBe(false);
    const p = sprintStats(s, n).people.find((x) => x.user === i.owner)!;
    expect(p.planned).toBeGreaterThanOrEqual(planHours(i));
  });
  it('the manager can set a size; analysts can’t', () => {
    const i = planCandidates(s0, n)[0];
    const s = replay(d.config, d.snapshot, [...base, ev('nick', 'item.update', i.id, { effort: 5 }), ev('wes', 'item.update', i.id, { effort: 1 })]);
    expect(s.items.get(i.id)!.effort).toBe(5);
    expect(planHours(s.items.get(i.id)!)).toBe(40);
  });
});
