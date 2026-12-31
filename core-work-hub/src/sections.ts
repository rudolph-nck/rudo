// Navigation by job: Today (decisions), My work, Work (the queue), Plan (who and when), Insights, Admin.
// Each section is one sidebar entry and its pages are tabs in the top bar. Pages that do the same job share a tab
// and switch with a small sub-menu under the top bar (Board / By priority, Intake / Assign / Duplicates, ...), so no
// section has more than five tabs and nothing is cut off at laptop width. Old #/links still work.
import type { HubConfig, Role } from './model/types';
import { isOn, type FeatureKey } from './model/features';
import type { View } from './nav';

export interface SectionTab {
  view: View;
  label: string;
  /** Pages that share this tab, shown as a sub-menu. The first is the tab's own page. */
  sub?: { view: View; label: string }[];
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

/** Every page a tab stands for (itself plus its sub-pages). */
export const tabViews = (t: SectionTab): View[] => (t.sub ? t.sub.map((x) => x.view) : [t.view]);

const MINE: Section = { id: 'mine', icon: 'me', label: 'My work', tabs: [{ view: 'mine', label: 'My work' }, { view: 'mystats', label: 'My stats' }] };

function work(manager: boolean): Section {
  return {
    id: 'board',
    icon: 'board',
    label: 'Work',
    tabs: [
      { view: 'board', label: 'Board', sub: [{ view: 'board', label: 'Board' }, { view: 'priorities', label: 'By priority' }] },
      { view: 'triage', label: 'Intake', sub: [{ view: 'triage', label: 'Intake' }, { view: 'assign', label: 'Assign' }, ...(manager ? [{ view: 'dupes' as View, label: 'Duplicates' }] : [])] },
      { view: 'projects', label: 'Projects', sub: [{ view: 'projects', label: 'Active' }, { view: 'backlog', label: 'Backlog' }, { view: 'teamscore', label: 'Team score' }] },
      { view: 'tickets', label: 'All tickets', sub: [{ view: 'tickets', label: 'All tickets' }, { view: 'sweep', label: 'Catch-up' }] },
    ],
  };
}

const TEAM: Section = { id: 'room', icon: 'chat', label: 'Team', tabs: [{ view: 'room', label: 'Team room' }] };

const CALENDAR: SectionTab = { view: 'rotation', label: 'Calendar', sub: [{ view: 'rotation', label: 'Rotation' }, { view: 'timeoff', label: 'Time off' }] };

/** Which switch (Settings → Rollout) a page belongs to. */
const FEATURE_OF: Partial<Record<View, FeatureKey>> = { standup: 'standup', pandahq: 'pandahq', priorities: 'priorities', teamscore: 'teamscore', trends: 'insights', explore: 'insights', offpath: 'insights' };
const shown = (v: View, cfg?: HubConfig) => { const f = FEATURE_OF[v]; return !f || isOn(cfg, f); };

/** Settings for someone given access to it in hub-config.json ("settings": true) without being a manager. */
export const canEditSettings = (role?: Role, cfg?: HubConfig, me?: string) =>
  role === 'manager' || (role === 'analyst' && !!me && !!cfg?.people.find((p) => p.username === me)?.settings);

export function sectionsFor(role?: Role, cfg?: HubConfig, me?: string): Section[] {
  const extra = !isAdmin(role) && canEditSettings(role, cfg, me) ? [SETTINGS] : [];
  return [...allSections(role), ...extra]
    .map((s) => ({
      ...s,
      tabs: s.tabs
        .map((t) => {
          if (!t.sub) return t;
          const sub = t.sub.filter((x) => shown(x.view, cfg));
          return sub.length > 1 ? { ...t, view: sub[0].view, sub } : sub.length === 1 ? { view: sub[0].view, label: t.label } : undefined;
        })
        .filter((t): t is SectionTab => !!t && shown(t.view, cfg)),
    }))
    .filter((s) => s.tabs.length > 0);
}

const SETTINGS: Section = { id: 'settings', icon: 'gear', label: 'Settings', tabs: [{ view: 'settings', label: 'Settings' }], admin: true };

function allSections(role?: Role): Section[] {
  if (isAdmin(role))
    return [
      {
        id: 'today',
        icon: 'inbox',
        label: 'Today',
        tabs: [
          { view: 'overview', label: 'Overview' },
          { view: 'standup', label: 'Stand-up' },
          { view: 'review', label: 'Ticket review' },
        ],
      },
      MINE,
      work(true),
      {
        id: 'plan',
        icon: 'calendar',
        label: 'Plan',
        tabs: [
          { view: 'sprint', label: 'Sprint' },
          // One place for "who is carrying what": this sprint, the weeks ahead, and person by person.
          { view: 'alloc', label: 'Workload', sub: [{ view: 'alloc', label: 'Allocation' }, { view: 'capacity', label: 'Capacity' }, { view: 'team', label: 'People' }] },
          CALENDAR,
          { view: 'routines', label: 'Routine work' },
        ],
      },
      {
        id: 'insights',
        icon: 'chart',
        label: 'Insights',
        tabs: [
          { view: 'leader', label: 'Leadership' },
          { view: 'trends', label: 'Trends', sub: [{ view: 'trends', label: 'Trends' }, { view: 'explore', label: 'Ask' }] },
          { view: 'offpath', label: 'Off-path' },
          { view: 'interrupts', label: 'Interruptions' },
          { view: 'pandahq', label: 'Panda HQ' },
        ],
      },
      TEAM,
      { id: 'audit', icon: 'log', label: 'Audit log', tabs: [{ view: 'audit', label: 'Audit log', sub: [{ view: 'audit', label: 'Audit log' }, { view: 'rules', label: 'Behind the curtain' }] }], admin: true },
      SETTINGS,
    ];
  // An analyst's menu is the few places they work in every day. Stand-up, People and Routine work still open
  // (search, links, the manager's screen in the meeting) but don't take a menu slot.
  return [
    MINE,
    work(false),
    { id: 'plan', icon: 'calendar', label: 'Plan', tabs: [{ view: 'sprint', label: 'Sprint' }, CALENDAR] },
    { ...TEAM, tabs: [...TEAM.tabs, { view: 'pandahq', label: 'Panda HQ' }] },
  ];
}

/** Pages an analyst can open that are not in their menu (found by search or a link). */
const ANALYST_EXTRA: { view: View; label: string }[] = [{ view: 'standup', label: 'Stand-up' }, { view: 'team', label: 'People' }, { view: 'routines', label: 'Routine work' }];
export const extraPages = (role?: Role, cfg?: HubConfig) => (isAdmin(role) ? [] : ANALYST_EXTRA.filter((x) => shown(x.view, cfg)));

/** Pages reached from the top bar, the profile menu (Help and training) or links, not from the side menu. */
const ALWAYS: View[] = ['notifications', 'list', 'training', 'bulkgrade'];

export const homeFor = (role?: Role): View => (isAdmin(role) ? 'overview' : 'mine');

export function canOpen(role: Role | undefined, view: View, cfg?: HubConfig, me?: string): boolean {
  if (view === 'report') return isAdmin(role);
  return ALWAYS.includes(view) || extraPages(role, cfg).some((x) => x.view === view) || sectionsFor(role, cfg, me).some((s) => s.tabs.some((t) => tabViews(t).includes(view)));
}

/** The tab a page sits under (its own tab, or the tab whose sub-menu holds it). */
export const tabOf = (s: Section | undefined, view: View): SectionTab | undefined => s?.tabs.find((t) => tabViews(t).includes(view));

/** The section a page belongs to. A page in two sections stays in the one you came from (`prefer`). */
export function sectionOf(role: Role | undefined, view: View, prefer?: string, cfg?: HubConfig, me?: string): Section | undefined {
  const all = sectionsFor(role, cfg, me);
  if (view === 'list' || view === 'bulkgrade') return all.find((s) => s.id === 'board');
  if (view === 'report') return all.find((s) => s.id === 'today');
  const has = (s: Section) => s.tabs.some((t) => tabViews(t).includes(view));
  const kept = prefer ? all.find((s) => s.id === prefer && has(s)) : undefined;
  return kept ?? all.find(has) ?? (extraPages(role, cfg).some((x) => x.view === view) ? all.find((s) => s.id === 'plan') : undefined);
}
