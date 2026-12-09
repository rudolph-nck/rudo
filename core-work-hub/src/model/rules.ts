// "Behind the curtain": the rules the hub applies to Service Desk data, written out with live counts,
// so a manager can reconcile the hub's numbers with Service Desk or an older dashboard.
import type { HubConfig, HubState, WorkItem } from './types';
import { isStatus, statusColumn } from './replay';
import { mapSourcePriority, ownersFromSource, systemForCategory } from './logic';
import { isOpen } from './priority';

const NO_TECH = /^(not assigned|unassigned|-)$/i;

/** Service Desk has a technician on the ticket. */
export const hasTechnician = (i: { source_owner?: string }) => !!i.source_owner && !NO_TECH.test(i.source_owner.trim());

/**
 * Unassigned, the way Service Desk counts it: an open Service Desk ticket with no technician
 * (even if someone owns it in the hub), or an open hub/Wrike item with no owner.
 */
export const isUnassigned = (cfg: HubConfig, i: WorkItem) => isOpen(cfg, i) && (i.source === 'SD' ? !hasTechnician(i) : !i.owner);

/** How the hub treats a Service Desk status. */
export function statusTreatment(cfg: HubConfig, status: string): { kind: 'closed' | 'resolved' | 'column' | 'open'; label: string } {
  if (isStatus(cfg.closedStatuses, status)) return { kind: 'closed', label: 'Closed: goes to Done and stops counting as open' };
  if (isStatus(cfg.resolvedStatuses, status)) return { kind: 'resolved', label: 'Resolved: still open in the hub until Service Desk closes it' };
  const col = statusColumn(cfg, status);
  if (col && col !== 'Intake') return { kind: 'column', label: `Open, shown in ${col}` };
  return { kind: 'open', label: 'Counts as open' };
}

export interface Reconcile {
  /** Every ticket in the latest Service Desk export with no technician (any status). */
  noTech: WorkItem[];
  /** Of those, open in the hub: the number on the dashboard. */
  open: WorkItem[];
  /** Open, no technician, but someone owns it in the hub (graded or assigned here). */
  hubOwnerOnly: WorkItem[];
  /** Open, no owner anywhere. */
  nobody: WorkItem[];
  /** No technician but the hub doesn't count it as open, grouped by why. */
  excluded: { why: string; items: WorkItem[] }[];
  /** No-technician tickets by Service Desk status, with how the hub treats that status. */
  byStatus: { status: string; count: number; open: number; treatment: string }[];
}

export function reconcileUnassigned(state: HubState): Reconcile {
  const cfg = state.config;
  const sd = [...state.items.values()].filter((i) => i.source === 'SD');
  const noTech = sd.filter((i) => !hasTechnician(i));
  const open = noTech.filter((i) => isOpen(cfg, i));
  const groups = new Map<string, WorkItem[]>();
  for (const i of noTech) {
    if (open.includes(i)) continue;
    const why = i.stale
      ? 'No longer in the Service Desk export'
      : isStatus(cfg.closedStatuses, i.source_status)
        ? `Status "${i.source_status}" counts as closed`
        : i.column === 'Done'
          ? 'Moved to Done in the hub while still open in Service Desk'
          : 'Other';
    groups.set(why, [...(groups.get(why) ?? []), i]);
  }
  const statuses = new Map<string, { count: number; open: number }>();
  for (const i of noTech) {
    const s = statuses.get(i.source_status) ?? { count: 0, open: 0 };
    s.count++;
    if (open.includes(i)) s.open++;
    statuses.set(i.source_status, s);
  }
  return {
    noTech,
    open,
    hubOwnerOnly: open.filter((i) => !!i.owner),
    nobody: open.filter((i) => !i.owner),
    excluded: [...groups].map(([why, items]) => ({ why, items })).sort((a, b) => b.items.length - a.items.length),
    byStatus: [...statuses]
      .map(([status, s]) => ({ status: status || '(blank)', ...s, treatment: statusTreatment(cfg, status).label }))
      .sort((a, b) => b.count - a.count),
  };
}

/** Every Service Desk status in the data, with counts and treatment. */
export function statusTable(state: HubState) {
  const cfg = state.config;
  const m = new Map<string, number>();
  for (const i of state.items.values()) if (i.source === 'SD') m.set(i.source_status, (m.get(i.source_status) ?? 0) + 1);
  return [...m].map(([status, count]) => ({ status: status || '(blank)', count, ...statusTreatment(cfg, status) })).sort((a, b) => b.count - a.count);
}

/** Technician names in Service Desk that don't match anyone in Settings → People. */
export function unmatchedTechnicians(state: HubState) {
  const m = new Map<string, number>();
  for (const i of state.items.values()) {
    if (i.source !== 'SD' || !hasTechnician(i) || !isOpen(state.config, i)) continue;
    const r = ownersFromSource(state.config, i.source_owner);
    for (const n of r.names) if (!ownersFromSource(state.config, n).owner && !NO_TECH.test(n)) m.set(n, (m.get(n) ?? 0) + 1);
  }
  return [...m].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

/** Service Desk sub-categories on open tickets that don't map to a system. */
export function unmatchedCategories(state: HubState) {
  const m = new Map<string, number>();
  for (const i of state.items.values()) {
    if (i.source !== 'SD' || !isOpen(state.config, i) || !i.subcategory) continue;
    if (!systemForCategory(state.config, i.subcategory)) m.set(i.subcategory, (m.get(i.subcategory) ?? 0) + 1);
  }
  return [...m].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

/** The ticket's row in the latest Service Desk export. */
export const sourceRow = (state: HubState, i: WorkItem) => (i.source_id ? state.snapshot?.items.find((t) => t.source === i.source && t.source_id === i.source_id) : undefined);

export interface Why { label: string; value: string; why: string; flag?: boolean }

/** Plain-language trace of why one ticket sits where it does. */
export function explainItem(state: HubState, i: WorkItem, now = new Date()): Why[] {
  const cfg = state.config;
  const out: Why[] = [];
  const st = statusTreatment(cfg, i.source_status);
  out.push({
    label: 'Open or closed',
    value: isOpen(cfg, i) ? 'Open' : 'Closed',
    why: i.source === 'SD'
      ? `Service Desk status "${i.source_status || '(blank)'}". ${st.label}.${i.column === 'Done' && st.kind !== 'closed' ? ' It was moved to Done in the hub.' : ''}`
      : `${i.source} item in the ${i.column} column.`,
  });
  out.push({ label: 'Column', value: i.column, why: i.statusDriven ? `Set by the Service Desk status (can't be moved in the hub).` : i.bucket ? 'Where the team last put it.' : 'Not graded yet, so it waits in Intake.' });
  if (i.source === 'SD') {
    const tech = hasTechnician(i);
    out.push({
      label: 'Unassigned?',
      value: isUnassigned(cfg, i) ? 'Yes' : 'No',
      why: tech
        ? `Service Desk technician: ${i.source_owner}.`
        : i.owner
          ? `No technician in Service Desk. The hub has ${i.owner} as owner, but Service Desk still counts it as unassigned until the technician is set there.`
          : 'No technician in Service Desk and no owner in the hub.',
      flag: !tech && !!i.owner,
    });
    const r = ownersFromSource(cfg, i.source_owner);
    out.push({
      label: 'Hub owner',
      value: i.owner ?? 'nobody',
      why: i.ownerFromSource
        ? r.owner ? `Taken from the Service Desk technician "${i.source_owner}".` : `Service Desk names "${i.source_owner}", who doesn't match anyone in Settings → People.`
        : i.owner ? 'Set in the hub (grading or assigning).' : 'Nobody yet.',
      flag: i.ownerFromSource && !r.owner,
    });
    out.push({ label: 'Acknowledged', value: i.acked ? `Yes (${i.ackVia === 'sd' ? 'worked in Service Desk' : 'in the hub'})` : 'No', why: 'A reply or note in Service Desk after assignment counts, as does Acknowledge in the hub.' });
    const raw = sourceRow(state, i);
    const sp = mapSourcePriority(raw?.source_priority);
    out.push({
      label: 'Priority',
      value: i.priority ?? 'none',
      why: i.graded
        ? `Graded in the hub${i.priorityLog?.length ? `, changed ${i.priorityLog.length} time(s)` : ''}.${raw?.source_priority ? ` Service Desk says "${raw.source_priority}".` : ''}`
        : sp ? `From the Service Desk priority "${raw?.source_priority}".` : raw?.source_priority ? `Service Desk priority "${raw.source_priority}" doesn't map to P1–P4.` : 'No grade yet.',
    });
    if (raw?.group) out.push({ label: 'Service Desk group', value: raw.group, why: 'Only tickets in the export reach the hub, so a different group or filter in Service Desk changes the counts.' });
    const sys = systemForCategory(cfg, i.subcategory);
    out.push({
      label: 'System',
      value: cfg.systems.find((s) => s.id === i.system)?.name ?? i.system ?? 'none',
      why: i.graded ? 'Chosen at grading.' : i.subcategory ? (sys ? `Matched from the sub-category "${i.subcategory}".` : `The sub-category "${i.subcategory}" doesn't match a system or alias.`) : 'No sub-category in Service Desk.',
      flag: !i.graded && !!i.subcategory && !sys,
    });
  } else {
    out.push({ label: 'Owner', value: i.owner ?? 'nobody', why: i.owner ? `Assigned in ${i.source === 'Wrike' ? 'Wrike or the hub' : 'the hub'}.` : 'Nobody yet.' });
  }
  const age = Math.floor((now.getTime() - new Date(i.created).getTime()) / 864e5);
  out.push({ label: 'Age', value: `${age} day${age === 1 ? '' : 's'}`, why: `Created ${i.created.slice(0, 10)}.` });
  return out;
}
