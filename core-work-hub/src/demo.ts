import { defaultConfig } from './model/config';
import { PIECES, type PieceKey } from './model/features';
import { addDays, todayISO } from './model/logic';
import type { Bucket, Column, HubConfig, HubEvent, Priority, SourceChange, SourceTicket, TicketsSnapshot } from './model/types';
import { sprintAt } from './model/sprints';
import { myViewDemo } from './components/myview/demo';

/** Sample board so the hub can be tried without the shared folder. Clearly labelled as demo data in the UI. */
export function demoSeed(): { config: HubConfig; snapshot: TicketsSnapshot; events: HubEvent[] } {
  const config = defaultConfig();
  // The demo shows everything, including the extras a real hub starts without.
  config.features = { todos: true, priorities: true, standup: true, wip: true, teamscore: true, pandahq: true, pandaplus: true, insights: true };
  // The new pieces stay off in the demo unless asked for: ?demo&feat=player,updatesFirst,dispatch,twoPc
  try {
    for (const k of (new URLSearchParams(location.search).get('feat') ?? '').split(',')) if (PIECES.some((p) => p.key === k)) config.features[k as PieceKey] = true;
  } catch { /* no page (unit tests) */ }
  const today = todayISO();
  const monday = addDays(today, -((new Date().getDay() + 6) % 7));
  // Demo rotation: the same running order, with the current shift ending this coming Sunday.
  config.rotation = { ...config.rotation!, shift: 'week', current: { analyst: 'trey', until: addDays(monday, 6) } };
  // Demo time off: Noelle out today with Michael covering; Tabitha off during her support week (no cover yet).
  config.timeOff = [
    { id: 'off-1', username: 'noelle', from: addDays(today, -1), to: addDays(today, 2), kind: 'pto', cover: 'michael' },
    { id: 'off-2', username: 'tabitha', from: addDays(monday, 9), to: addDays(monday, 10), kind: 'training' },
    { id: 'off-3', username: 'wes', from: addDays(monday, 18), to: addDays(monday, 22), kind: 'holiday', cover: 'cathy' },
    // Cathy is out from tomorrow for three weeks: recommendations skip her, and Nick reviews her tickets with her today.
    { id: 'off-4', username: 'cathy', from: addDays(today, 1), to: addDays(today, 21), kind: 'out' },
  ];
  config.bucketWip = { Project: 4 };
  // Demo routine work and expiries (none come due yet, so they don't add tickets on their own).
  // The first 2nd-Tuesday-of-the-month on or after a date (Patch Tuesday).
  const secondTuesday = (from: string) => {
    for (let k = 0; k < 3; k++) {
      const d = new Date(from + 'T12:00:00');
      d.setDate(1); d.setMonth(d.getMonth() + k);
      d.setDate(1 + ((2 - d.getDay() + 7) % 7) + 7);
      const iso = d.toISOString().slice(0, 10);
      if (iso >= from) return iso;
    }
    return from;
  };
  config.routines = [
    { id: 'patch', title: 'Patch Tuesday: server group A', kind: 'task', every: 'monthday', first: secondTuesday(addDays(today, 8)), leadDays: 5, owner: 'michael', bucket: 'Maintenance', hours: 6, ownerMode: 'rotate', rotate: ['michael', 'trey', 'tabitha'], sd: true, steps: 'Snapshot the VMs\nApprove the patches in WSUS\nReboot in the maintenance window\nCheck services came back\nNote anything that failed on the ticket' },
    { id: 'experian', title: 'Experian certificate', kind: 'expiry', every: 'year', first: addDays(today, 45), leadDays: 30, owner: 'wes', bucket: 'Maintenance', hours: 2, notes: 'Renew in the Experian portal, then send the new cert to the vendor contact.' },
    { id: 'access', title: 'Quarterly access review', kind: 'task', every: 'quarter', first: addDays(today, 40), leadDays: 10, bucket: 'Maintenance', hours: 8, ownerMode: 'support' },
  ];
  if (config.systems[0]) config.systems[0].runbook = 'https://example.com/runbooks/' + config.systems[0].id;
  // Demo-only Teams addresses so the "Message in Teams" buttons show. Real ones go in hub-config.json.
  config.people.forEach((p) => (p.email = `${p.username}@example.com`));
  config.teamsChannelUrl = 'https://teams.microsoft.com/l/channel/example';

  const now = Date.now();
  const ago = (days: number, h = 0) => new Date(now - days * 86400000 - h * 3600000).toISOString();
  let seq = 0;
  const ev = (user: string, daysAgo: number, e: Omit<HubEvent, 'id' | 'ts' | 'user'>): HubEvent =>
    ({ id: `demo-${String(++seq).padStart(4, '0')}`, ts: new Date(now - daysAgo * 86400000 - 3600000 + seq * 10000).toISOString(), user, ...e }) as HubEvent;

  type Row = [id: string, title: string, requester: string, status: string, pri: string, tech: string, ageDays: number];
  // Opt-in, for trying the dispatcher's desk: ?demo&desk=morning adds an urgent ticket that has just come in.
  let deskMorning = false;
  try { deskMorning = new URLSearchParams(location.search).get('desk') === 'morning'; } catch { /* no page (unit tests) */ }
  const sd: Row[] = [
    ...(deskMorning ? [['48230', 'Online banking sign-in is down for all members', 'Member Services', 'Open', 'Urgent', '', 0] as Row] : []),
    ['48211', 'VPN disconnects every 20 minutes for remote staff', 'Dana Ortiz', 'Open', 'High', '', 1],
    ['48207', 'New hire setup: 3 branch tellers starting Monday', 'HR Operations', 'Open', 'Medium', '', 2],
    ['48199', 'Shared mailbox permissions for Lending team', 'Priya Shah', 'Open', 'Low', '', 3],
    ['48190', 'Printer on 2nd floor shows offline', 'Front desk', 'Open', 'Low', '', 0],
    ['48188', 'Renew wildcard TLS certificate (expires in 21 days)', 'Nick', 'Open', 'High', 'Trey', 6],
    ['48180', 'Patch Tuesday: server group B', 'Change board', 'Open', 'Medium', 'Michael', 8],
    ['48174', 'Teams phone number port for call center', 'Call Center', 'Waiting for vendor', 'Medium', 'Noelle', 12],
    ['48166', 'Intune compliance policy failing on 14 laptops', 'Security', 'Open', 'High', 'Tabitha', 5],
    ['48160', 'Quarterly restore test: file server', 'Audit', 'Open', 'Medium', 'Noelle', 10],
    ['48155', 'Disable accounts for 4 leavers', 'HR Operations', 'Resolved', 'High', 'Cathy', 4],
    ['48151', 'Firewall rule review (quarterly)', 'Audit', 'Open', 'Medium', 'Trey', 16],
    ['48149', 'Mailbox over quota: Finance shared inbox', 'Finance', 'Open', 'Medium', 'Wes', 3],
    ['48140', 'Replace failing disk in host ESX-04', 'Monitoring', 'Closed', 'High', 'Michael', 9],
    ['48133', 'Conference room display not detecting laptops', 'Facilities', 'Closed', 'Low', 'Tabitha', 14],
    ['48120', 'MFA re-registration for 6 users', 'Service Desk', 'Closed', 'Medium', 'Cathy', 18],
    ['48118', 'Expand SAN volume for document imaging', 'Monitoring', 'Open', 'Medium', 'Michael', 20],
    ['48102', 'Scan-to-email broken after password change', 'Branch 4', 'Open', 'Low', 'Tabitha', 7],
    ['48093', 'Laptop keyboard replacement: need a time to swap it', 'Branch 2', 'Waiting for requester', 'Low', 'Wes', 12],
    // Off-path: Wes has a Backup & DR ticket (Noelle and Michael own that platform).
    ['48088', 'Veeam copy job failing for the file server', 'Operations', 'Open', 'Medium', 'Wes', 4],
    // Closed in Service Desk as "moved to project": they wait in the hub's project backlog until reopened.
    ['48096', 'Replace branch Wi-Fi access points (end of life)', 'Facilities', 'Closed - Moved to Project', 'Medium', '', 26],
    ['48081', 'Automate new-hire account setup', 'HR Operations', 'Closed - Moved to Project', 'Low', '', 34],
    ['48064', 'Move call recordings to cheaper storage', 'Call Center', 'Closed - Moved to Project', 'Low', '', 41],
    ['48071', 'Passkeys rollout for branch managers', 'Security', 'Closed - Moved to Project', 'Medium', '', 20],
  ];
  const tickets: SourceTicket[] = sd.map(([id, title, req, status, pri, tech, age]) => ({
    source: 'SD',
    source_id: id,
    source_url: `https://servicedesk.example.com/WorkOrder.do?woMode=viewWO&woID=${id}`,
    source_rid: `16043300000${id}`,
    title,
    requester: req,
    source_status: status,
    source_priority: pri,
    source_owner: tech || undefined,
    source_owner_id: tech ? `5000${[...tech].reduce((a, c) => a + c.charCodeAt(0), 0)}` : undefined,
    group: 'IT Core',
    created: ago(age, 3),
    closed: status.startsWith('Closed') ? ago(Math.max(0, age - 3)) : undefined,
    // Communication standard: most tickets have a first response and a recent note; a few are behind.
    responded: ['48211', '48207', '48190'].includes(id) || age < 1 ? undefined : ago(age, 2),
    last_note: ({ '48174': ago(9), '48151': ago(8), '48118': ago(6) } as Record<string, string>)[id] ?? (age > 2 ? ago(2) : undefined),
  }));

  // Wrike items the sync reads from the team folder: a request for the team (Intake), and work that only people
  // outside the team are on (hidden, counted on the Overview).
  const wk = (id: string, title: string, age: number, extra: Partial<SourceTicket>): SourceTicket =>
    ({ source: 'Wrike', source_id: id, source_url: `https://www.wrike.com/open.htm?id=${id}`, title, source_status: 'Active', created: ago(age, 4), source_space: 'IT Core', ...extra }) as SourceTicket;
  tickets.push(
    wk('4412001', 'Set up SFTP folder for the new card vendor', 1, { team_request: true, requester: 'Matt' }),
    wk('4412002', 'Network closet cleanup at Main branch', 9, { source_owner: 'Riley Outside' }),
    wk('4412003', 'Quote for replacement door badge readers', 14, { source_owner: 'Riley Outside' }),
  );

  const events: HubEvent[] = [];
  const grade = (item: string, d: number, bucket: Bucket, priority: Priority, i: number, u: number, e: number, system: string, owner?: string) =>
    events.push(ev('nick', d, { type: 'item.grade', item, data: { bucket, priority, impact: i, urgency: u, effort: e, system, owner } } as never));
  const move = (user: string, item: string, d: number, column: Column, override?: string) =>
    events.push(ev(user, d, { type: 'item.move', item, data: { column, ...(override ? { override } : {}) } } as never));
  const next = (user: string, item: string, d: number, due: string) =>
    events.push(ev(user, d, { type: 'item.update', item, data: { next_update_due: due } } as never));
  const ack = (user: string, item: string, d: number) => events.push(ev(user, d, { type: 'item.ack', item, data: {} } as never));

  // Hub-entered and Wrike items
  const create = (user: string, item: string, d: number, source: 'Hub' | 'Wrike', title: string, extra: Record<string, unknown> = {}) =>
    events.push(ev(user, d, { type: 'item.create', item, data: { source, title, ...extra } } as never));
  create('nick', 'hub-sp-migration', 30, 'Wrike', 'Migrate department file shares to SharePoint', { source_id: '4410021', source_url: 'https://www.wrike.com/open.htm?id=4410021', requester: 'Matt' });
  create('nick', 'hub-sp-1', 29, 'Hub', 'Inventory share permissions for Lending', { parent_id: 'hub-sp-migration' });
  create('nick', 'hub-sp-2', 29, 'Hub', 'Create Lending SharePoint site + groups', { parent_id: 'hub-sp-migration' });
  create('nick', 'hub-sp-3', 29, 'Hub', 'Pilot migration: Lending (one folder)', { parent_id: 'hub-sp-migration' });
  create('nick', 'hub-backup-docs', 21, 'Wrike', 'Write runbook: Veeam restore for core file server', { source_id: '4410388', source_url: 'https://www.wrike.com/open.htm?id=4410388' });
  create('wes', 'hub-dmarc', 2, 'Hub', 'Move DMARC policy from p=none to quarantine', { requester: 'Security', description: 'Reports clean for 30 days. Needs change window.' });
  create('noelle', 'hub-ups', 1, 'Hub', 'UPS battery replacement in server room (calendar)', { requester: 'Facilities' });
  create('nick', 'hub-ready-mfa', 4, 'Hub', 'Clean up stale MFA methods for 12 accounts', { requester: 'Security' });
  create('nick', 'hub-ready-patch', 4, 'Hub', 'Push Edge update ring to pilot group', { requester: 'Change board' });
  create('nick', 'hub-passkeys', 12, 'Wrike', 'Roll out passkeys to branch managers', { source_id: '4411250', source_url: 'https://www.wrike.com/open.htm?id=4411250', requester: 'Security' });
  create('nick', 'hub-wifi', 25, 'Wrike', 'Branch Wi-Fi refresh: survey 3 branches', { source_id: '4409902', source_url: 'https://www.wrike.com/open.htm?id=4409902' });

  grade('SD:48188', 5, 'Maintenance', 'P1', 5, 5, 2, 'network', 'trey');
  move('nick', 'SD:48188', 5, 'To Do');
  move('trey', 'SD:48188', 3, 'Doing');
  ack('trey', 'SD:48188', 3);
  next('trey', 'SD:48188', 3, addDays(today, -1));

  grade('SD:48180', 7, 'Maintenance', 'P2', 4, 4, 2, 'vmware', 'michael');
  move('nick', 'SD:48180', 7, 'To Do');
  move('michael', 'SD:48180', 2, 'Doing');
  ack('michael', 'SD:48180', 2);
  next('michael', 'SD:48180', 2, addDays(today, 1));

  grade('SD:48174', 11, 'Support', 'P2', 3, 3, 3, 'voice', 'noelle');
  move('nick', 'SD:48174', 11, 'To Do');
  move('noelle', 'SD:48174', 9, 'Doing');
  // Waiting comes from its Service Desk status ("Waiting for vendor"), not a hub move.
  ack('noelle', 'SD:48174', 9);
  next('noelle', 'SD:48174', 6, addDays(today, -2));

  grade('SD:48166', 4, 'Support', 'P1', 4, 5, 2, 'endpoint', 'tabitha');
  move('nick', 'SD:48166', 4, 'To Do');
  move('tabitha', 'SD:48166', 1, 'Doing');
  next('tabitha', 'SD:48166', 1, addDays(today, 2));

  grade('SD:48160', 9, 'Maintenance', 'P3', 3, 2, 2, 'backup', 'noelle');
  move('nick', 'SD:48160', 9, 'To Do');
  grade('SD:48155', 4, 'Support', 'P2', 4, 4, 1, 'ad', 'cathy');
  move('nick', 'SD:48155', 4, 'To Do');
  move('cathy', 'SD:48155', 3, 'Doing');
  ack('cathy', 'SD:48155', 3);
  grade('SD:48151', 15, 'Maintenance', 'P3', 3, 2, 3, 'network', 'trey');
  move('nick', 'SD:48151', 15, 'To Do');
  grade('SD:48149', 2, 'Support', 'P3', 2, 3, 1, 'm365', 'wes');
  move('nick', 'SD:48149', 2, 'To Do');
  grade('SD:48140', 9, 'Maintenance', 'P1', 5, 5, 2, 'vmware', 'michael');
  move('nick', 'SD:48140', 9, 'To Do');
  move('michael', 'SD:48140', 8, 'Doing');
  grade('SD:48133', 13, 'Support', 'P4', 2, 2, 2, 'endpoint', 'tabitha');
  move('nick', 'SD:48133', 13, 'To Do');
  grade('SD:48120', 17, 'Support', 'P3', 3, 3, 1, 'ad', 'cathy');
  move('nick', 'SD:48120', 17, 'To Do');
  grade('SD:48118', 19, 'Maintenance', 'P3', 3, 2, 2, 'vmware', 'michael');
  move('nick', 'SD:48118', 19, 'To Do');
  grade('SD:48102', 6, 'Support', 'P4', 2, 2, 2, 'print', 'tabitha');
  grade('SD:48088', 3, 'Support', 'P3', 3, 3, 2, 'backup', 'wes');
  move('nick', 'SD:48088', 3, 'To Do');
  move('nick', 'SD:48102', 6, 'To Do');

  grade('hub-sp-migration', 28, 'Project', 'P2', 4, 3, 5, 'm365', 'wes');
  move('nick', 'hub-sp-migration', 28, 'To Do');
  move('wes', 'hub-sp-migration', 20, 'Doing');
  ack('wes', 'hub-sp-migration', 20);
  next('wes', 'hub-sp-migration', 4, addDays(today, 3));
  grade('hub-sp-1', 28, 'Project', 'P2', 3, 3, 1, 'm365', 'wes');
  move('nick', 'hub-sp-1', 28, 'To Do');
  move('wes', 'hub-sp-1', 18, 'Done');
  grade('hub-sp-2', 28, 'Project', 'P2', 3, 3, 1, 'm365', 'cathy');
  move('nick', 'hub-sp-2', 28, 'To Do');
  grade('hub-sp-3', 28, 'Project', 'P2', 3, 3, 1, 'm365');
  move('nick', 'hub-sp-3', 28, 'To Do');
  grade('hub-backup-docs', 20, 'Project', 'P3', 3, 2, 2, 'backup', 'noelle');
  move('nick', 'hub-backup-docs', 20, 'To Do');
  grade('hub-wifi', 24, 'Project', 'P3', 3, 2, 4, 'network', 'trey');
  grade('hub-passkeys', 10, 'Project', 'P3', 3, 3, 3, 'ad', 'noelle');
  move('nick', 'hub-passkeys', 10, 'To Do');
  move('nick', 'hub-wifi', 24, 'To Do');

  // Sprint: project work planned at the start of this sprint, plus one item added mid-sprint (scope creep).
  {
    const sp = sprintAt(config, new Date(now));
    const since = (now - sp.start.getTime()) / 86400000;
    const plan = (item: string, daysAgo: number, n = sp.n) => events.push(ev('nick', daysAgo, { type: 'sprint.plan', item, data: { n } } as never));
    ['hub-sp-migration', 'hub-sp-2', 'hub-backup-docs', 'hub-wifi'].forEach((i) => plan(i, since + 1));
    plan('hub-sp-1', since + 15, sp.n - 1);
    if (since >= 1.5) plan('hub-sp-3', since / 2);
  }

  // Ready to pick up: ranked, nobody owns them yet.
  const ready = (item: string, d: number) => events.push(ev('nick', d, { type: 'item.move', item, data: { column: 'Ready' } } as never));
  grade('hub-ready-mfa', 3, 'Support', 'P3', 3, 2, 1, 'ad');
  ready('hub-ready-mfa', 2);
  grade('hub-ready-patch', 3, 'Maintenance', 'P2', 3, 4, 1, 'endpoint');
  ready('hub-ready-patch', 2);
  // Reprioritized: Wi-Fi survey was in Doing, taken off Trey's plate for the cert renewal.
  move('trey', 'hub-wifi', 10, 'Doing');
  events.push(ev('nick', 3, { type: 'item.move', item: 'hub-wifi', data: { column: 'On Hold', reason: 'Paused for the TLS renewal and Patch Tuesday; resume after Dec 5' } } as never));

  // Trey is on support this week: he replied to two new tickets and assigned one to himself.
  events.push(ev('trey', 0, { type: 'item.reply', item: 'SD:48211', data: { via: 'Service Desk' } } as never));
  // Two follow-ups with no reply: the close-out policy recommends closing it.
  events.push(ev('wes', 8, { type: 'item.reply', item: 'SD:48093', data: { via: 'Service Desk', kind: 'follow-up' } } as never));
  events.push(ev('wes', 5, { type: 'item.reply', item: 'SD:48093', data: { via: 'Service Desk', kind: 'follow-up' } } as never));
  events.push(ev('trey', 0, { type: 'item.reply', item: 'SD:48207', data: { via: 'Service Desk' } } as never));
  events.push(ev('trey', 0, { type: 'item.comment', item: 'SD:48190', data: { text: 'Printer queue restarted; watching it.' } } as never));

  // Team score ratings for the demo projects. Backup runbook and Wi-Fi survey come out tied, to show a tie-break.
  const tr = (user: string, item: string, r: number[]) =>
    events.push(ev(user, 1, { type: 'team.rate', item, data: { ratings: { value: r[0], risk: r[1], urgency: r[2], reach: r[3], effort: r[4] } } } as never));
  tr('nick', 'hub-sp-migration', [4, 3, 3, 5, 4]);
  tr('wes', 'hub-sp-migration', [5, 3, 4, 5, 4]);
  tr('cathy', 'hub-sp-migration', [4, 2, 3, 4, 5]);
  tr('nick', 'hub-backup-docs', [3, 5, 3, 2, 2]);
  tr('noelle', 'hub-backup-docs', [3, 5, 3, 2, 2]);
  tr('nick', 'hub-wifi', [3, 5, 3, 2, 2]);
  tr('trey', 'hub-wifi', [3, 5, 3, 2, 2]);

  events.push(ev('wes', 4, { type: 'item.comment', item: 'hub-sp-migration', data: { text: 'Lending pilot scheduled for next Thursday after hours.' } } as never));
  // Teammates asking each other for help, and an @mention.
  events.push(ev('wes', 0, { type: 'ask.add', item: 'SD:48190', data: { id: 'ask-demo-1', to: 'nick', kind: 'review', note: 'Printer queue keeps stalling after the restart. Can you sanity-check before I close it?' } } as never));
  events.push(ev('cathy', 1, { type: 'ask.add', item: 'SD:48174', data: { id: 'ask-demo-2', to: 'wes', kind: 'help', note: 'Have you seen this one before?' } } as never));
  events.push(ev('wes', 0, { type: 'ask.update', item: 'SD:48174', data: { id: 'ask-demo-2', status: 'on-it' } } as never));
  events.push(ev('trey', 0, { type: 'item.comment', item: 'SD:48188', data: { text: '@Nick the CA wants a manager approval on the CSR. Can you sign off today?' } } as never));
  events.push(ev('trey', 3, { type: 'item.comment', item: 'SD:48188', data: { text: 'CSR submitted to the CA, waiting on validation email.' } } as never));
  const logs: [string, string, number, number][] = [
    ['wes', 'projects', 6, 1], ['wes', 'owner_tickets', 3, 2], ['wes', 'documentation', 1, 3],
    ['trey', 'maintenance', 5, 1], ['trey', 'dispatch', 4, 2], ['michael', 'maintenance', 7, 1],
    ['noelle', 'owner_tickets', 4, 1], ['noelle', 'projects', 2, 2], ['cathy', 'dispatch', 8, 1],
    ['cathy', 'owner_tickets', 5, 2], ['tabitha', 'owner_tickets', 6, 1], ['tabitha', 'maintenance', 2, 3],
  ];
  logs.forEach(([user, bucket, hours, d]) => events.push(ev(user, d, { type: 'time.log', data: { bucket, hours, date: addDays(today, -d) } } as never)));

  // Opt-in, for trying the desk's handoff: ?demo&handoff=out puts Trey on the last afternoon of his shift (open it
  // after noon); ?demo&handoff=in starts his shift this morning with a note handed over by the dispatcher before him.
  try {
    const want = new URLSearchParams(location.search).get('handoff');
    if (want === 'out' || want === 'in') {
      const here = new Date(Date.now() + (Number((globalThis as { __cwhClockSkew?: number }).__cwhClockSkew) || 0));
      const day = todayISO(here);
      const workday = (d: string) => { const w = new Date(d + 'T12:00:00').getDay(); return w !== 0 && w !== 6; };
      if (want === 'out') {
        // The handoff is at 8:00 AM on the next workday.
        let until = addDays(day, 1);
        while (!workday(until)) until = addDays(until, 1);
        config.rotation = { ...config.rotation!, shift: 'week', current: { analyst: 'trey', until } };
      } else {
        // The handoff was at 8:00 AM on the last workday (today, on a workday).
        let handed = day;
        while (!workday(handed)) handed = addDays(handed, -1);
        config.rotation = { ...config.rotation!, shift: 'week', current: { analyst: 'trey', until: addDays(handed, 7) } };
        let next = addDays(day, 1);
        while (!workday(next)) next = addDays(next, 1);
        const note = { day: handed, to: 'trey', open: [{ id: 'SD:48211', pri: 'P2', owner: 'wes' }], unfiled: ['SD:48190'], unassigned: [], promised: [{ id: 'SD:48207', date: next, owner: 'trey' }], vendor: [{ id: 'SD:48188', owner: 'trey' }], line: 'The certificate authority calls back about the CSR tomorrow morning.' };
        events.push(ev('noelle', 0, { type: 'feed.post', data: { id: 'ho-demo', kind: 'headsup', text: 'Support handoff to Trey. 1 open P1 or P2, 1 not filed or assigned, 1 update promised, 1 waiting on a vendor. The certificate authority calls back about the CSR tomorrow morning.', handoff: note } } as never));
      }
    }
  } catch { /* no page (unit tests) */ }

  // Change approvals (CAB) waiting on the manager, as the Service Desk sync writes them.
  const hrs = (h: number) => new Date(Date.now() + h * 36e5).toISOString();
  const cab = 'https://servicedesk.example.com/app/itdesk/ui/changes/';
  const changes: SourceChange[] = [
    {
      id: 'CH-214', url: cab + '9001/details', title: 'Core banking quarterly patch (DNA 4.6.2)', status: 'Requested', stage: 'CAB Evaluation',
      requester: 'Wes', created: hrs(-60), start: hrs(30), end: hrs(33), type: 'Normal', risk: 'Medium',
      approvers: [
        { name: 'Nick', email: 'nick@example.com', status: 'Pending Approval', level: 'CAB', sent: hrs(-58) },
        { name: 'IT Security', status: 'Approved', level: 'CAB', sent: hrs(-58), acted: hrs(-20) },
      ],
    },
    {
      id: 'CH-219', url: cab + '9006/details', title: 'Replace expiring SSL certificate on the online banking gateway', status: 'Requested', stage: 'CAB Evaluation',
      requester: 'Trey', created: hrs(-5), start: hrs(120), type: 'Standard', risk: 'Low',
      approvers: [{ name: 'Nick', email: 'nick@example.com', status: 'Pending Approval', level: 'CAB', sent: hrs(-4) }],
    },
    {
      id: 'CH-220', url: cab + '9008/details', title: 'Lending: new loan origination printer drivers', status: 'Requested', stage: 'CAB Evaluation',
      requester: 'Dana Lopez', created: hrs(-30), type: 'Standard', risk: 'Low',
      approvers: [{ name: 'Nick', email: 'nick@example.com', status: 'Pending Approval', level: 'CAB', sent: hrs(-29) }],
    },
    {
      id: 'CH-201', url: cab + '8990/details', title: 'Firewall rule change for card processor', status: 'Approved', stage: 'Implementation',
      requester: 'Cathy', created: hrs(-200), approvers: [{ name: 'Nick', email: 'nick@example.com', status: 'Approved', level: 'CAB', acted: hrs(-150) }],
    },
  ];

  // Opt-in, for trying the manager's view: ?demo&myview=400 fills the demo up to 400 items (invented titles) and puts
  // one of each kind of decision in front of the manager.
  try {
    const want = Number(new URLSearchParams(location.search).get('myview'));
    if (want > 0) {
      const more = myViewDemo(config, want, tickets.length + events.filter((e) => e.type === 'item.create').length);
      tickets.push(...more.tickets);
      events.push(...more.events);
    }
  } catch { /* no page (unit tests) */ }

  return {
    config,
    snapshot: { generatedAt: new Date().toISOString(), generatedBy: 'demo', mode: 'demo', items: tickets, changes, changesAt: new Date().toISOString() },
    events,
  };
}
