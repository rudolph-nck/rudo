// CAB change approvals: which changes are waiting on whom.
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay } from '../src/model/replay';
import { approvalsFor, isPendingApproval } from '../src/model/approvals';
import type { SourceChange, TicketsSnapshot } from '../src/model/types';

const now = new Date();
const h = (n: number) => new Date(now.getTime() + n * 36e5).toISOString();
const change = (id: string, approvers: SourceChange['approvers'], extra: Partial<SourceChange> = {}): SourceChange => ({ id, url: `https://sd/ui/changes/${id}/details`, title: id, approvers, ...extra });
const state = (changes: SourceChange[]) => {
  const cfg = defaultConfig();
  cfg.people.forEach((p) => (p.email = `${p.username}@corp.example`));
  const snap: TicketsSnapshot = { generatedAt: now.toISOString(), generatedBy: 't', mode: 'api', items: [], changes };
  return replay(cfg, snap, []);
};

describe('change approvals', () => {
  it('pending vs answered vs not yet sent', () => {
    expect(['Pending Approval', 'Awaiting approval', 'Sent for approval'].map(isPendingApproval)).toEqual([true, true, true]);
    expect(['Approved', 'Rejected', 'Denied', 'Yet to Send', 'Not yet sent', '', undefined].map(isPendingApproval)).toEqual([false, false, false, false, false, false, false]);
  });
  it('lists only changes still waiting on me, oldest first, matched by email or name', () => {
    const cfg = defaultConfig();
    const nick = cfg.people.find((p) => p.username === 'nick')!;
    const s = state([
      change('CH-2', [{ name: 'Someone Else', email: 'nick@corp.example', status: 'Pending Approval', sent: h(-2) }]),
      change('CH-1', [{ name: nick.name, status: 'Pending Approval', level: 'CAB', sent: h(-30) }, { name: 'Trey', status: 'Approved', level: 'CAB' }]),
      change('CH-3', [{ name: nick.name, status: 'Approved', sent: h(-50) }]),
      change('CH-4', [{ name: nick.name, status: 'Yet to Send', level: 'Level 2' }]),
      change('CH-5', [{ name: 'Wes', status: 'Pending Approval' }]),
    ]);
    const mine = approvalsFor(s, 'nick');
    expect(mine.map((x) => x.change.id)).toEqual(['CH-1', 'CH-2']);
    expect(mine[0].others.map((o) => o.status)).toEqual(['Approved']);
    expect(approvalsFor(s, 'wes').map((x) => x.change.id)).toEqual(['CH-5']);
  });
  it('no changes in the snapshot (sync without the changes scope) is just an empty list', () => {
    expect(approvalsFor(state([]), 'nick')).toEqual([]);
    const s = replay(defaultConfig(), undefined, []);
    expect(approvalsFor(s, 'nick')).toEqual([]);
  });
});
