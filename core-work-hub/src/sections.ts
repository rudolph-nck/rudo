// Role-aware navigation: managers get the Overview hub and admin tools; the team gets a lighter menu that starts on My work.
// Each section is one sidebar entry; sections with several pages show them as tabs in the top bar (old #/links still work).
import type { HubConfig, Role } from './model/types';
import { isOn, type FeatureKey } from './model/features';
import type { View } from './nav';

export interface SectionTab {
  view: View;
  label: string;
}
export interface Section {
  id: string;
  icon: string;
  label: string;
  tabs: SectionTab[];
  /** Shown in the lower "Admin" group of the sidebar. */
  admin?: boolean;
}

export const isAdmin = (role?: Role) => role === 'manager' || role === 'viewer';

const BOARD: Section = {
  id: 'board',
  icon: 'board',
  label: 'Board',
  tabs: [
    { view: 'board', label: 'Board' },
    { view: 'projects', label: 'Projects' },
    { view: 'tickets', label: 'All tickets' },
    { view: 'triage', label: 'Intake' },
    { view: 'assign', label: 'Assign' },
    { view: 'backlog', label: 'Backlog' },
    { view: 'priorities', label: 'Priorities' },
  ],
};
const MINE: Section = { id: 'mine', icon: 'me', label: 'My work', tabs: [{ view: 'mine', label: 'My work' }, { view: 'mystats', label: 'My stats' }] };

/** Which switch (Settings → Rollout) a page belongs to. */
const FEATURE_OF: Partial<Record<View, FeatureKey>> = { standup: 'standup', pandahq: 'pandahq', priorities: 'priorities', teamscore: 'teamscore', trends: 'insights', explore: 'insights', offpath: 'insights' };

export function sectionsFor(role?: Role, cfg?: HubConfig): Section[] {
  return allSections(role)
    .map((s) => ({ ...s, tabs: s.tabs.filter((t) => { const f = FEATURE_OF[t.view]; return !f || isOn(cfg, f); }) }))
    .filter((s) => s.tabs.length > 0);
}

function allSections(role?: Role): Section[] {
  if (isAdmin(role))
    return [
      {
        id: 'overview',
        icon: 'chart',
        label: 'Overview',
        tabs: [
          { view: 'overview', label: 'Dashboard' },
          { view: 'trends', label: 'Trends' },
          { view: 'explore', label: 'Ask' },
          { view: 'offpath', label: 'Off-path' },
          { view: 'dupes', label: 'Duplicates' },
          { view: 'tickets', label: 'All tickets' },
          { view: 'standup', label: 'Stand-up' },
          { view: 'pandahq', label: 'Panda HQ' },
        ],
      },
      MINE,
      BOARD,
      {
        id: 'team',
        icon: 'team',
        label: 'Team',
        tabs: [
          { view: 'sprint', label: 'Sprint' },
          { view: 'capacity', label: 'Capacity' },
          { view: 'team', label: 'People' },
          { view: 'review', label: 'Ticket review' },
          { view: 'teamscore', label: 'Team score' },
          { view: 'rotation', label: 'Rotation' },
          { view: 'timeoff', label: 'Time off' },
          { view: 'routines', label: 'Routine work' },
          { view: 'interrupts', label: 'Interruptions' },
        ],
      },
      { id: 'audit', icon: 'log', label: 'Audit log', tabs: [{ view: 'audit', label: 'Audit log' }, { view: 'rules', label: 'Behind the curtain' }], admin: true },
      { id: 'settings', icon: 'gear', label: 'Settings', tabs: [{ view: 'settings', label: 'Settings' }], admin: true },
    ];
  return [
    MINE,
    BOARD,
    {
      id: 'team',
      icon: 'team',
      label: 'Team',
      tabs: [
        { view: 'sprint', label: 'Sprint' },
        { view: 'standup', label: 'Stand-up' },
        { view: 'pandahq', label: 'Panda HQ' },
        { view: 'team', label: 'People' },
        { view: 'teamscore', label: 'Team score' },
        { view: 'rotation', label: 'Rotation' },
        { view: 'timeoff', label: 'Time off' },
        { view: 'routines', label: 'Routine work' },
      ],
    },
  ];
}

/** Pages reached from the top bar, the profile menu (Help and training) or links, not from the side menu. */
const ALWAYS: View[] = ['notifications', 'list', 'training', 'bulkgrade'];

export const homeFor = (role?: Role): View => (isAdmin(role) ? 'overview' : 'mine');

export function canOpen(role: Role | undefined, view: View, cfg?: HubConfig): boolean {
  if (view === 'report') return isAdmin(role);
  return ALWAYS.includes(view) || sectionsFor(role, cfg).some((s) => s.tabs.some((t) => t.view === view));
}

/** The section a page belongs to. A page in two sections (All tickets) stays in the one you came from (`prefer`). */
export function sectionOf(role: Role | undefined, view: View, prefer?: string, cfg?: HubConfig): Section | undefined {
  const all = sectionsFor(role, cfg);
  if (view === 'list' || view === 'bulkgrade') return all.find((s) => s.id === 'board');
  if (view === 'report') return all.find((s) => s.id === 'overview');
  const kept = prefer ? all.find((s) => s.id === prefer && s.tabs.some((t) => t.view === view)) : undefined;
  return kept ?? all.find((s) => s.tabs.some((t) => t.view === view));
}
