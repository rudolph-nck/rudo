import type { HubConfig } from './types';
import { validDay } from './logic';

/**
 * Starting config. The real one lives in hub-config.json in the shared folder and is edited by Nick.
 * Usernames are placeholders: replace them with Windows usernames before go-live.
 * Systems are SAMPLE rows: replace them with the real ownership map.
 */
/** Service Desk statuses that always mean closed, even if a hub-config.json doesn't list them. */
export const ALWAYS_CLOSED = ['Resolution Provided'];

export function defaultConfig(): HubConfig {
  return {
    teamName: 'IT Core',
    people: [
      { username: 'nick', name: 'Nick', role: 'manager', works: true, wipLimit: 2 },
      { username: 'wes', name: 'Wes', role: 'analyst', wipLimit: 2 },
      { username: 'cathy', name: 'Cathy', role: 'analyst', wipLimit: 2 },
      { username: 'noelle', name: 'Noelle', role: 'analyst', wipLimit: 2 },
      { username: 'trey', name: 'Trey', role: 'analyst', wipLimit: 2 },
      { username: 'michael', name: 'Michael', role: 'analyst', wipLimit: 2 },
      { username: 'tabitha', name: 'Tabitha', role: 'analyst', wipLimit: 2 },
      { username: 'matt', name: 'Matt', role: 'viewer' },
    ],
    systems: [
      { id: 'm365', name: 'Microsoft 365 / Exchange', primary: 'wes', secondary: 'cathy', third: 'trey', criticality: 'High' },
      { id: 'ad', name: 'Active Directory / Entra ID', primary: 'cathy', secondary: 'wes', third: 'michael', criticality: 'High' },
      { id: 'network', name: 'Network & firewall', primary: 'trey', secondary: 'michael', third: 'wes', criticality: 'High' },
      { id: 'vmware', name: 'VMware / servers', primary: 'michael', secondary: 'trey', third: 'noelle', criticality: 'High' },
      { id: 'backup', name: 'Backup & DR', primary: 'noelle', secondary: 'michael', third: 'trey', criticality: 'High' },
      { id: 'endpoint', name: 'Endpoints / Intune', primary: 'tabitha', secondary: 'noelle', third: 'cathy', criticality: 'Medium' },
      { id: 'voice', name: 'Teams Voice / phones', primary: 'noelle', secondary: 'tabitha', third: 'wes', criticality: 'Medium' },
      { id: 'print', name: 'Printing & scanning', primary: 'tabitha', secondary: 'cathy', criticality: 'Low' },
    ],
    dispatch: [],
    timeOff: [],
    supportCanTriage: true,
    // Level 1 support rotation. Nick is the escalation point. Cathy is out of the rotation until further notice.
    rotation: {
      order: ['trey', 'tabitha', 'michael', 'wes', 'noelle', 'cathy'],
      shift: '2weeks',
      current: { analyst: 'trey', until: '2026-11-30' },
      escalation: 'nick',
      out: [{ username: 'cathy' }],
    },
    bucketWip: {},
    defaultWipLimit: 2,
    capacityModel: { projects: 14, maintenance: 8, owner_tickets: 10, dispatch: 4, documentation: 4 },
    // "Closed*" covers "Closed - Requester Unresponsive", "Closed - Moved to Project", "Closed - Requires 3rd Party".
    // "Resolution Provided" is closed in Service Desk Cloud.
    closedStatuses: ['Closed*', 'Canceled', 'Cancelled', 'Rejected', 'Completed', ...ALWAYS_CLOSED],
    resolvedStatuses: ['Resolved'],
    // Closed this way in Service Desk = parked in the hub's project backlog until it's reopened.
    projectStatuses: ['Closed - Moved to Project', 'Moved to Project', 'Project*'],
    ticketUrls: {
      // {id} = "INC-79744", {num} = "79744". Open a ticket in Service Desk and copy its address to confirm the pattern.
      SD: 'https://servicedesk.example.com/WorkOrder.do?woMode=viewWO&woID={num}',
      Wrike: 'https://www.wrike.com/open.htm?id={id}',
    },
    // "Waiting for CORE" means the ball is in our court, so it stays wherever the hub has it.
    statusColumns: { 'Waiting for CORE': null, 'Waiting*': 'Waiting', 'On Hold': 'Waiting', Onhold: 'Waiting', 'Pending*': 'Waiting' },
    sourceDrivenColumns: ['Waiting', 'Done'],
    analystsCanGrade: false,
    defaultUpdateDays: 2,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);

/**
 * Makes the settings safe to use, in place: anything of the wrong shape (a date that isn't a date, a person with
 * no name, a list that isn't a list) is dropped or defaulted. Settings come from a hand-edited file and from
 * changes saved by people, and one bad value must never stop the hub from opening for everyone.
 */
export function sanitizeConfig(c: HubConfig): HubConfig {
  const d = defaultConfig();
  c.people = (Array.isArray(c.people) ? c.people : []).filter((p) => isObj(p) && typeof p.username === 'string' && !!p.username.trim());
  if (!c.people.length) c.people = d.people;
  for (const p of c.people) {
    if (typeof p.name !== 'string' || !p.name.trim()) p.name = p.username;
    if (p.sdName !== undefined && typeof p.sdName !== 'string') delete p.sdName;
    if (p.aliases !== undefined) p.aliases = strs(p.aliases);
  }
  c.systems = (Array.isArray(c.systems) ? c.systems : d.systems).filter((s) => isObj(s) && typeof s.id === 'string' && typeof s.name === 'string' && !!s.name.trim());
  for (const s of c.systems) if (s.aliases !== undefined) s.aliases = strs(s.aliases);
  c.dispatch = (Array.isArray(c.dispatch) ? c.dispatch : []).filter((s) => isObj(s) && typeof s.analyst === 'string' && !!validDay(s.from) && !!validDay(s.to) && s.from <= s.to);
  c.timeOff = (Array.isArray(c.timeOff) ? c.timeOff : []).filter((t) => isObj(t) && typeof t.id === 'string' && typeof t.username === 'string' && !!validDay(t.from) && !!validDay(t.to));
  const r: Record<string, unknown> = isObj(c.rotation) ? (c.rotation as unknown as Record<string, unknown>) : { ...d.rotation };
  const cur = isObj(r.current) ? r.current : {};
  c.rotation = {
    ...(r as unknown as HubConfig['rotation']),
    order: strs(r.order),
    shift: r.shift === 'week' || r.shift === '2weeks' || r.shift === 'month' ? r.shift : '2weeks',
    current: { analyst: typeof cur.analyst === 'string' ? cur.analyst : '', until: validDay(cur.until) ?? '' },
    out: (Array.isArray(r.out) ? r.out : []).filter((o) => isObj(o) && typeof o.username === 'string').map((o) => ({ username: o.username as string, ...(validDay(o.until) ? { until: o.until as string } : {}) })),
  };
  if (c.routines !== undefined) c.routines = (Array.isArray(c.routines) ? c.routines : []).filter((x) => isObj(x) && typeof x.id === 'string' && typeof x.title === 'string' && typeof x.every === 'string' && !!validDay(x.first));
  if (c.sprints && !isObj(c.sprints)) delete c.sprints;
  if (c.sprints?.epoch !== undefined && !validDay(c.sprints.epoch)) delete c.sprints.epoch;
  if (!isObj(c.bucketWip)) c.bucketWip = {};
  for (const k of ['closedStatuses', 'resolvedStatuses', 'projectStatuses', 'sourceDrivenColumns'] as const) {
    if (c[k] !== undefined) (c as unknown as Record<string, unknown>)[k] = strs(c[k]);
  }
  return c;
}

/** Fills anything missing from a hand-edited hub-config.json with defaults, so a partial file still works. */
export function normalizeConfig(raw: Partial<HubConfig>): HubConfig {
  return sanitizeConfig(fillConfig(isObj(raw) ? (raw as Partial<HubConfig>) : {}));
}

function fillConfig(raw: Partial<HubConfig>): HubConfig {
  const d = defaultConfig();
  return {
    ...d,
    ...raw,
    people: Array.isArray(raw.people) && raw.people.length ? raw.people : d.people,
    systems: raw.systems ?? d.systems,
    dispatch: raw.dispatch ?? [],
    timeOff: raw.timeOff ?? [],
    supportCanTriage: raw.supportCanTriage ?? true,
    rotation: raw.rotation ?? d.rotation,
    bucketWip: raw.bucketWip ?? {},
    capacityModel: { ...d.capacityModel, ...(raw.capacityModel ?? {}) },
    // Statuses that always mean closed are added to an older config's own list.
    closedStatuses: Array.isArray(raw.closedStatuses) ? [...strs(raw.closedStatuses), ...ALWAYS_CLOSED.filter((x) => !strs(raw.closedStatuses).some((y) => y.toLowerCase() === x.toLowerCase()))] : d.closedStatuses,
    resolvedStatuses: raw.resolvedStatuses ?? d.resolvedStatuses,
    projectStatuses: raw.projectStatuses ?? d.projectStatuses,
    ticketUrls: { ...d.ticketUrls, ...(raw.ticketUrls ?? {}) },
    statusColumns: raw.statusColumns ?? d.statusColumns,
    sourceDrivenColumns: raw.sourceDrivenColumns ?? d.sourceDrivenColumns,
  };
}
