// My work: a personal dashboard. What needs focus now, the line-up, and the same work by status or by due date.
import { useEffect, useMemo, useRef, useState } from 'react';
import { PlatformSwitch, usePlatformState } from '../components/Platform';
import { myRoom } from '../model/pickup';
import { sprintAt } from '../model/sprints';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { Icon, Modal, PriorityChip, SourceBadge, openLink, toast } from '../components/ui';
import { PointsChip, PointsGuide } from '../components/Points';
import { HandoffDialog } from '../components/Handoff';
import { MoveMenu } from '../components/Card';
import { MyTodos, ScratchNotes } from '../components/Todos';
import { AsksPanel } from '../components/Asks';
import { ApprovalsPanel } from '../components/Approvals';
import { UpdatesRing } from '../components/Celebrate';
import { SdConnectNudge } from '../components/ServiceDesk';
import { GettingStarted } from '../components/Welcome';
import { AwayButton, FocusButton, InterruptTally } from '../components/Wellbeing';
import { PausedToTell } from '../components/PriorityAlert';
import { MyCloseOuts } from '../components/CloseOut';
import { closeOutList } from '../model/closeout';
import { MyDirectives } from '../components/Directives';
import { isOn } from '../model/features';
import { Player } from './Player';
import { useWorkView } from '../components/player/view';
import { Desk } from './Desk';
import { deskFor } from '../model/desk';
import { DeskEscalations, DeskNudges } from '../components/desk/Nudge';
import { useDeskMode } from '../components/desk/useDesk';
import { LogUpdateDialog } from '../components/Comm';
import { addDays, capacityFor, findPerson, fmtShiftEnd, fmtShiftStart, fmtShortDate, schedule, shiftAt, shiftEndAt, todayISO } from '../model/logic';
import { BUCKET_LABEL, COLUMN_LABEL, LEVEL_LABEL, TIME_BUCKETS, type Bucket, type Column, type TimeBucket, type WorkItem } from '../model/types';
import { DUE_GROUPS, dueGroup, focusPlan, isEscalated, KIND_LABEL, myWork, type MyItem, type WorkKind } from '../model/mywork';
import { BADGES, leaderboard } from '../model/fun';
import { useNow } from './Notifications';
import { noticesFor } from '../model/comms';
import { owedUpdates } from '../model/updates';
import { useNav } from '../nav';
import { SprintChip } from './Sprint';

type Mode = 'lineup' | 'board' | 'due' | 'table';
type Filter = 'all' | 'focus' | 'week' | 'ack';
const MODES: [Mode, string, string][] = [
  ['lineup', 'list', 'Line-up'],
  ['board', 'board', 'By status'],
  ['due', 'timeline', 'By due date'],
  ['table', 'table', 'Table'],
];
const BOARD_COLS: Column[] = ['To Do', 'Ready', 'Doing', 'On Hold', 'Waiting'];

const pref = <T extends string>(k: string, d: T): T => {
  try { return (localStorage.getItem('cwh.mine.' + k) as T) || d; } catch { return d; }
};
const save = (k: string, v: string) => { try { localStorage.setItem('cwh.mine.' + k, v); } catch { /* ignore */ } };

const greeting = (d: Date) => (d.getHours() < 12 ? 'Good morning' : d.getHours() < 17 ? 'Good afternoon' : 'Good evening');

function dueText(x: MyItem, now: Date) {
  if (!x.due) return '—';
  const g = dueGroup(x, now);
  const when = g === 'Today' ? 'Today' : g === 'Tomorrow' ? 'Tomorrow' : fmtShortDate(todayISO(x.due));
  return `${x.dueKind === 'promised' ? 'Promised' : x.dueKind === 'due' ? 'Due' : 'Target'} ${when}`;
}

function AgeBar({ x }: { x: MyItem }) {
  if (!x.age || x.age.backlog) return x.age?.backlog ? <span className="chip src" title="Opened before the standard started: cleared against the weekly backlog goal">Backlog</span> : null;
  const pct = Math.min(1, x.age.pct);
  const tone = x.age.stage === 'past' || x.age.stage === 'double' ? 'bad' : x.age.stage === 'risk' ? 'warn' : x.age.stage === 'waiting' ? 'muted' : 'ok';
  return (
    <span className={`mw-age ${tone}`} title={`Day ${Math.max(1, Math.ceil(x.age.dayOf))} of ${x.age.target} business days for ${x.age.priority}`}>
      <span className="bar"><span style={{ width: `${Math.round(pct * 100)}%` }} /></span>
    </span>
  );
}

function Bucket({ b }: { b?: Bucket }) {
  return b ? (
    <span className={`chip bucket-badge ${b}`} title={`${BUCKET_LABEL[b]} work`}>
      <span className={`dot ${b}`} aria-hidden />
      {b}
    </span>
  ) : null;
}

export function MyWork() {
  const { state: hubState, me, readOnly, commit, role } = useHub();
  const { state } = usePlatformState(hubState);
  const freeHours = useMemo(() => (role === 'manager' ? 0 : myRoom(hubState, me, sprintAt(hubState.config).n).room), [hubState, me, role]);
  const { openItem, openNew, requestMove } = useUi();
  const now = useNow();
  const cfg = state.config;
  const meP = findPerson(cfg, me);
  const w = useMemo(() => myWork(state, me, now), [state, me, now]);
  const plan = useMemo(() => focusPlan(state, me, now), [state, me, now]);
  // Everything they own stays one click away, folded by default so the day starts with the short list.
  const [showAll, setShowAllState] = useState(() => pref<string>('all', '0') === '1');
  const setShowAll = (v: boolean) => { setShowAllState(v); save('all', v ? '1' : '0'); };
  const [mode, setMode] = useState<Mode>(() => pref('mode', 'lineup'));
  const [filter, setFilter] = useState<Filter>('all');
  const [bucket, setBucket] = useState<Bucket | 'all'>('all');
  const [q, setQ] = useState('');
  const [logging, setLogging] = useState<WorkItem | null>(null);
  const [handing, setHanding] = useState<WorkItem | null>(null);
  const [howOpen, setHowOpen] = useState(false);
  const { go, param } = useNav();
  // The dispatcher's desk (the "desk" switch): whoever is on support or covering gets the desk here, their own work one tap away.
  const [deskMode, setDeskMode] = useDeskMode(me);
  const [workView, setWorkView] = useWorkView(me); // Player or List (the "listView" switch); this computer only
  const onDesk = useMemo(() => deskFor(hubState, me, now).on, [hubState, me, now]);
  // Arriving from a "Needs you" tile: go straight to that section.
  useEffect(() => {
    const id = param === 'approvals' ? 'mw-appr-h' : param === 'asks' ? 'mw-asks-h' : undefined;
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 150);
  }, [param]);
  // Folded in from Notifications: what requesters are waiting on from this person (the bell counts the same).
  // Left out when the same ticket is already a row above (Now / Up next / Waiting on others) or in Ready to close.
  const waiting = useMemo(() => {
    const shown = new Set([...plan.now, ...plan.next, ...plan.parked].map((x) => x.item.id));
    for (const r of closeOutList(state, now)) if (r.ready && r.item.owner === me) shown.add(r.item.id);
    // While the player's queue is showing the updates this person owes, they aren't listed here as well.
    const queued = isOn(cfg, 'player') && isOn(cfg, 'updatesFirst') ? new Set(owedUpdates(state, me, now).map((u) => u.item.id)) : undefined;
    return noticesFor(state, me, now).filter((n) => (n.role !== 'manager' || n.status.level === 'manager') && !shown.has(n.item.id) && !queued?.has(n.item.id));
  }, [state, me, now, plan, cfg]);
  // Needs attention but folded away under "Everything else you own": said on the fold so the count adds up.
  const foldedFocus = plan.later.filter((x) => x.focus).length;
  // Picking a tile (or opening the fold) brings the list it changes into view.
  const allRef = useRef<HTMLElement>(null);
  const [jump, setJump] = useState(0);
  useEffect(() => {
    if (!jump) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    allRef.current?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  }, [jump]);
  const pointsOn = isOn(cfg, 'pandahq');
  const { viewAs } = useHub();
  const today = todayISO(now);
  const doneToday = w.doneRecently.filter((i) => (i.done ?? '').slice(0, 10) === today || (i.done && new Date(i.done).toDateString() === now.toDateString())).length;

  const shown = w.open.filter((x) => {
    if (bucket !== 'all' && x.item.bucket !== bucket) return false;
    if (q && !`${x.item.title} ${x.item.source_id ?? ''} ${x.item.requester ?? ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === 'focus') return x.focus;
    if (filter === 'ack') return x.reasons.some((r) => r.key === 'ack');
    if (filter === 'week') return !!x.due && ['Overdue', 'Today', 'Tomorrow', 'This week'].includes(dueGroup(x, now));
    return true;
  });

  // Context: support week, time off, capacity split
  const shifts = schedule(cfg, 12);
  const supportNow = shiftAt(cfg, shifts, now);
  const onNow = supportNow?.analyst === me ? supportNow : undefined;
  const nextShift = shifts.find((s) => s.analyst === me && s !== supportNow && shiftEndAt(cfg, s) > now);
  // Teammates out today (not me), so nobody waits on someone who isn't there. Shown here instead of a badge on Team.
  const outNow = (cfg.timeOff ?? []).filter((t) => t.username !== me && t.from <= today && today <= t.to).sort((a, b) => a.to.localeCompare(b.to));
  const outLine = (t: (typeof outNow)[number]) =>
    `${findPerson(cfg, t.username)?.name ?? t.username} until ${t.to === today ? 'end of today' : fmtShortDate(t.to)}${t.cover ? ` (${t.cover === me ? 'you’re covering' : `${findPerson(cfg, t.cover)?.name ?? t.cover} covering`})` : ''}`;
  const myOff = (cfg.timeOff ?? []).filter((t) => t.username === me && t.to >= today).sort((a, b) => a.from.localeCompare(b.from));
  const monday = addDays(today, -((now.getDay() + 6) % 7));
  const cap = capacityFor(cfg, me, monday);
  const logged = state.time.filter((t) => t.user === me && t.date >= monday && t.date <= addDays(monday, 6));
  const loggedBy = (b: TimeBucket) => logged.filter((t) => t.bucket === b).reduce((s, t) => s + t.hours, 0);
  const totalLogged = logged.reduce((s, t) => s + t.hours, 0);
  const totalCap = Object.values(cap.hours).reduce((s, n) => s + n, 0);
  const standing = useMemo(() => leaderboard(state, 'week', now).find((s) => s.user === me), [state, now, me]);

  const ack = (i: WorkItem) => commit([{ type: 'item.ack', item: i.id, data: {} }]);

  // One main action per row (the most useful next step) plus a "…" menu with everything else, so nothing needs
  // the drawer: start, finish, park, log an update, open the source.
  const primary = (x: MyItem): { label: string; menu?: string; run: () => void; cls: string } | undefined => {
    const i = x.item;
    if (x.reasons.some((r) => r.key === 'ack')) return { label: 'Acknowledge', run: () => void ack(i), cls: 'primary' };
    // A late update comes first; one that's only due soon doesn't hide the card's own next step (it stays in the menu).
    if (x.reasons.some((r) => r.key === 'comm' || (r.key === 'commSoon' && i.column !== 'Doing'))) return { label: 'Log update', run: () => setLogging(i), cls: '' };
    if (i.column === 'Doing') return { label: 'Done', menu: 'Mark done', run: () => void requestMove(i, 'Done'), cls: '' };
    if ((i.column === 'To Do' || i.column === 'Ready') && !i.statusDriven) return { label: 'Start', run: () => void requestMove(i, 'Doing'), cls: '' };
    if (i.column === 'Waiting' || i.column === 'On Hold') return { label: 'Resume', run: () => void requestMove(i, 'Doing'), cls: '' };
    return undefined;
  };
  const actions = (x: MyItem) => {
    if (readOnly) return null;
    const i = x.item;
    const p = primary(x);
    const more: { label: string; run: () => void }[] = [];
    const add = (label: string, run: () => void) => { if (label !== p?.label && label !== p?.menu) more.push({ label, run }); };
    if (i.column !== 'Doing' && i.column !== 'Done') add('Start', () => void requestMove(i, 'Doing'));
    add('Log update', () => setLogging(i));
    if (i.column !== 'Done') add('Mark done', () => void requestMove(i, 'Done'));
    if (i.column !== 'Waiting') add('Waiting on someone', () => void requestMove(i, 'Waiting'));
    if (i.column !== 'On Hold') add('Put on hold', () => void requestMove(i, 'On Hold'));
    if (i.column === 'Doing') add('Put back in Up next', () => void requestMove(i, 'To Do'));
    if (i.column !== 'Done') add('Hand off…', () => setHanding(i));
    if (i.source_url) add(`Open in ${i.source === 'SD' ? 'Service Desk' : i.source}`, () => openLink(i.source_url!));
    return (
      <div className="mw-acts">
        {p && <button className={`btn sm ${p.cls}`} onClick={p.run} aria-label={`${p.menu ?? p.label}: ${i.title}`}>{p.label}</button>}
        <MoveMenu item={i} actions={more} />
      </div>
    );
  };

  const row = (x: MyItem, n?: number, escalated = false) => (
    <li key={x.item.id} className={`mw-row ${x.focus ? 'focus' : ''}`}>
      {n !== undefined && <span className="mw-n" aria-hidden>{n}</span>}
      <div className="mw-main">
        <div className="mw-chips">
          {escalated && <span className="chip bad" title="Escalated by Nick or Service Desk (P1)">Escalated</span>}
          <PriorityChip p={x.item.priority} />
          <Bucket b={x.item.bucket} />
          <SourceBadge item={x.item} />
          <span className="chip src mw-col">{COLUMN_LABEL[x.item.column]}</span>
        </div>
        <button className="mw-title" onClick={() => openItem(x.item.id)}>{x.item.title}</button>
        {x.reasons.some((r) => r.key !== 'p1') && (
          <div className="mw-reasons">
            {x.reasons.filter((r) => r.key !== 'p1').map((r) => <span key={r.key} className={`chip ${r.tone === 'info' ? 'src' : r.tone === 'good' ? 'ok' : r.tone}`}>{r.label}</span>)}
          </div>
        )}
      </div>
      <div className="mw-side">
        <span className={`small ${x.due && x.due < now ? 'danger-text' : 'muted'}`}>{dueText(x, now)}</span>
        <AgeBar x={x} />
        {pointsOn && <PointsChip item={x.item} />}
      </div>
      <div className="mw-act">{actions(x)}</div>
    </li>
  );

  const list = (items: MyItem[], numbered = false, empty = 'Nothing here.') =>
    items.length ? <ol className="mw-list">{items.map((x, k) => row(x, numbered ? k + 1 : undefined))}</ol> : <div className="mw-empty muted">{empty}</div>;

  const tiles: [Filter, string, number, string, string][] = [
    ['focus', 'Needs focus', w.focus.length, w.focus.length ? 'bad' : 'ok', 'Late, past target, due today or waiting on you'],
    ['all', 'Open', w.open.length, '', `${w.doing} in Doing · limit ${w.wipLimit}`],
    ['week', 'Due this week', w.dueThisWeek, w.overdue ? 'warn' : '', w.overdue ? `${w.overdue} overdue` : 'Commitments and targets'],
    ['ack', 'To acknowledge', w.toAck, w.toAck ? 'warn' : 'ok', w.toAck ? 'New assignments' : 'All caught up'],
  ];

  const page = (
    <div className="page my-work">
      <div className="page-head">
        <div className="grow">
          <h1>{greeting(now)}, {meP?.name?.split(' ')[0] ?? me}</h1>
          {!w.focus.length && (
            <div className="sub">{w.open.length ? 'Nothing urgent. Work your line-up from the top.' : 'Your plate is clear. Pick something up from the Board.'}</div>
          )}
          <div className="mw-context">
            <PlatformSwitch />
            <SprintChip />
            {outNow.length > 0 && (
              <span className="chip src" data-testid="out-today" title={outNow.map(outLine).join(' · ')}>
                <Icon name="calendar" size={14} /> Out today: {outNow.length <= 2 ? outNow.map(outLine).join(' · ') : outNow.map((t) => findPerson(cfg, t.username)?.name ?? t.username).join(', ')}
              </span>
            )}
            {role !== 'manager' && !viewAs && freeHours >= 2 && <button className="chip ok" data-testid="pickup-nudge" onClick={() => go('sprint')}>{Math.floor(freeHours)}h of project time free this sprint · Pick up work →</button>}
            {onNow && (viewAs
              ? <span className="chip warn"><Icon name="clock" size={14} /> On support until {fmtShiftEnd(cfg, onNow)}: {isOn(cfg, 'dispatch') ? 'projects without a hard deadline pause' : 'projects pause'}</span>
              : <button className="chip warn" data-testid="on-support" title="New requests come to you first, and your projects wait. Open Intake." onClick={() => go('triage')}><Icon name="clock" size={14} /> You’re on support until {fmtShiftEnd(cfg, onNow)} · Open Intake →</button>)}
            {myOff[0] && <span className="chip src"><Icon name="calendar" size={14} /> Off {fmtShortDate(myOff[0].from)}{myOff[0].to !== myOff[0].from ? `–${fmtShortDate(myOff[0].to)}` : ''}</span>}
            {meP?.level && <span className="chip src">{LEVEL_LABEL[meP.level]} · {cap.label === LEVEL_LABEL[meP.level] ? 'normal week' : cap.label}</span>}
            {w.doing > w.wipLimit && isOn(cfg, 'wip') && <span className="chip bad">Over your WIP limit: {w.doing} of {w.wipLimit} in Doing</span>}
          </div>
        </div>
        <div className="mw-head-acts">
        <UpdatesRing />
        {!readOnly && (
          <div className="topbar-actions">
            <AwayButton />
            <FocusButton />
            <button className="btn primary" onClick={() => openNew()}><Icon name="plus" /> New work</button>
          </div>
        )}
        </div>
      </div>

      <div className="mw-grid">
        <div className="mw-col-main">
          {/* The dispatcher's desk: what the desk is asking comes first. Both render nothing unless there is something. */}
          <DeskEscalations />
          {!isOn(cfg, 'player') && <DeskNudges />}
          <section className="panel mw-panel mw-focus" aria-labelledby="mw-focus-h" data-testid="focus-plan">
            <div className="mw-panel-head wrap">
              <h2 id="mw-focus-h"><Icon name="target" size={18} /> {viewAs ? 'Their focus' : 'Your focus'}</h2>
              <span className="muted small">
                {plan.now.length} of {plan.limit} in progress{plan.free ? ` · room for ${plan.free} more` : ' · full'}
              </span>
              <LoadBar load={plan.load} />
            </div>
            <h3 className="mw-fh">Now</h3>
            {plan.now.length ? list(plan.now) : <div className="mw-empty muted">Nothing in progress. Start the first one below.</div>}
            <h3 className="mw-fh">Up next{plan.free === 0 && plan.next.length ? <span className="muted small"> · when something in Now is done</span> : null}</h3>
            {plan.next.length ? (
              <ol className="mw-list">{plan.next.map((x, k) => row(x, k + 1, isEscalated(x)))}</ol>
            ) : <div className="mw-empty muted">Nothing waiting for you. Pick something up from the Board.</div>}
            {plan.parked.length > 0 && (
              <>
                <h3 className="mw-fh">Waiting on others <span className="muted small">· nudge or resume when you hear back</span></h3>
                <ol className="mw-list mw-parked" data-testid="waiting-on">{plan.parked.map((x) => row(x))}</ol>
              </>
            )}
            <div className="mw-fold">
              <button className="linkish" aria-expanded={showAll} onClick={() => { if (!showAll) setJump((k) => k + 1); setShowAll(!showAll); }}>
                {showAll ? 'Hide the rest' : `Everything else you own (${plan.later.length})`}
              </button>
              {!showAll && foldedFocus > 0 && <span className="small muted"> · {foldedFocus} {foldedFocus === 1 ? 'needs' : 'need'} attention</span>}
            </div>
          </section>
{/* Counts, and filters for the full list below (picking one scrolls to it). */}
          <div className="mw-tiles compact" role="group" aria-label="Show">
            {tiles.map(([f, label, n, tone, sub]) => (
              <button key={f} className={`mw-tile ${tone}`} aria-pressed={filter === f} title={sub} onClick={() => { setFilter(filter === f && f !== 'all' ? 'all' : f); setShowAll(true); setJump((k) => k + 1); }}>
                <span className="t">{label}</span>
                <span className="n">{n}</span>
              </button>
            ))}
            <div className="mw-tile static good">
              <span className="t">Closed this week</span>
              <span className="n">{standing?.closes ?? 0}{doneToday > 0 && <span className="mw-today"> · {doneToday} today</span>}</span>
              {pointsOn && <button className="linkish small mw-how" onClick={() => setHowOpen(true)}>How points work</button>}
            </div>
          </div>
          <div className="mw-needs">
          {onDesk && <p className="dk-back-line" data-testid="dk-back-line">You’re on support. <button type="button" className="btn sm" onClick={() => setDeskMode('desk')} data-testid="dk-to-desk">Back to the desk</button></p>}
          {!readOnly && <SdConnectNudge />}
          <PausedToTell />
          <MyDirectives />
          <MyCloseOuts />
          <ApprovalsPanel />
          <AsksPanel />
          {waiting.length > 0 && (
            <section className="panel mw-panel mw-waiting" aria-labelledby="mw-wait-h">
              <div className="mw-panel-head">
                <h2 id="mw-wait-h"><Icon name="bell" size={18} /> Requesters waiting on you</h2>
                <span className="muted small">{waiting.length} owed a response or update</span>
                {waiting.length > 4 && <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={() => go('notifications')}>All {waiting.length} →</button>}
              </div>
              <ul className="mw-wait-list">
                {waiting.slice(0, 4).map((n) => (
                  <li key={n.item.id} className={n.status.lateMinutes > 0 ? 'late' : ''}>
                    <span className={`chip ${n.status.lateMinutes > 0 ? 'bad' : 'warn'}`}>{n.status.lateMinutes > 0 ? `${n.status.label} late` : `${n.status.label} due ${n.status.due.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`}</span>
                    <button className="mw-title" onClick={() => openItem(n.item.id)}>{n.item.title}</button>
                    {n.role !== 'owner' && <span className="small muted">{n.role === 'support' ? 'You’re on support' : 'Escalated to you'}</span>}
                    {!readOnly && <button className="btn sm" onClick={() => setLogging(n.item)}>Log update</button>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          </div>

          {showAll && <section ref={allRef} className="panel mw-panel mw-all" aria-labelledby="mw-all-h">
            <div className="mw-panel-head wrap">
              <h2 id="mw-all-h">{filter === 'focus' ? 'Needs focus' : filter === 'week' ? 'Due this week' : filter === 'ack' ? 'To acknowledge' : 'My line-up'}</h2>
              {filter !== 'all' && <button className="btn sm ghost" onClick={() => setFilter('all')}>Show all</button>}
              <div className="seg mw-modes" role="radiogroup" aria-label="View" style={{ marginLeft: 'auto' }}>
                {MODES.map(([m, icon, label]) => (
                  <button key={m} role="radio" aria-checked={mode === m} onClick={() => { setMode(m); save('mode', m); }} title={label}>
                    <Icon name={icon} size={15} /><span className="lbl">{label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="mw-filters">
              <div className="seg" role="radiogroup" aria-label="Bucket">
                {(['all', 'Project', 'Maintenance', 'Support'] as const).map((b) => (
                  <button key={b} role="radio" aria-checked={bucket === b} onClick={() => setBucket(b)}>{b === 'all' ? 'All' : b}</button>
                ))}
              </div>
              <label className="mw-search">
                <Icon name="search" size={16} />
                <input className="input" placeholder="Search my work" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search my work" />
              </label>
            </div>

            {mode === 'lineup' && list(shown, true, filter === 'all' && !q && bucket === 'all' ? 'Nothing open. Nice.' : 'Nothing matches.')}

            {mode === 'board' && (
              <div className="mw-board">
                {!shown.length && <div className="mw-empty muted">Nothing matches.</div>}
                {BOARD_COLS.map((c) => {
                  const col = shown.filter((x) => x.item.column === c);
                  if (!col.length) return null;
                  return (
                    <div key={c} className="mw-bcol" aria-label={COLUMN_LABEL[c]}>
                      <div className="mw-bhead">{COLUMN_LABEL[c]} <span className="muted">{col.length}</span></div>
                      {col.map((x) => (
                        <button key={x.item.id} className={`mw-bcard ${x.focus ? 'focus' : ''}`} onClick={() => openItem(x.item.id)}>
                          <span className="mw-chips"><PriorityChip p={x.item.priority} /><Bucket b={x.item.bucket} /></span>
                          <span className="mw-btitle">{x.item.title}</span>
                          {x.reasons[0] && <span className={`chip ${x.reasons[0].tone === 'info' ? 'src' : x.reasons[0].tone}`}>{x.reasons[0].label}</span>}
                          <span className="small muted">{dueText(x, now)}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}

            {mode === 'due' && (
              <div className="mw-due">
                {DUE_GROUPS.map((g) => {
                  const items = shown.filter((x) => dueGroup(x, now) === g).sort((a, b) => (a.due?.getTime() ?? 0) - (b.due?.getTime() ?? 0) || b.urgency - a.urgency);
                  if (!items.length) return null;
                  return (
                    <div key={g} className={`mw-dgroup ${g === 'Overdue' ? 'bad' : g === 'Today' ? 'warn' : ''}`}>
                      <h3>{g} <span className="muted">{items.length}</span></h3>
                      {list(items)}
                    </div>
                  );
                })}
                {!shown.length && <div className="mw-empty muted">Nothing matches.</div>}
              </div>
            )}

            {mode === 'table' && (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Item</th><th>Status</th><th>Due</th><th>Next update</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {shown.map((x) => (
                      <tr key={x.item.id}>
                        <td>
                          <div className="row" style={{ gap: 6 }}><PriorityChip p={x.item.priority} /><Bucket b={x.item.bucket} /><SourceBadge item={x.item} /></div>
                          <button className="btn ghost sm" style={{ padding: 0, fontWeight: 700, minHeight: 32, textAlign: 'left', whiteSpace: 'normal' }} onClick={() => openItem(x.item.id)}>{x.item.title}</button>
                        </td>
                        <td>{COLUMN_LABEL[x.item.column]}</td>
                        <td className={x.due && x.due < now ? 'danger-text' : ''}>{dueText(x, now)}</td>
                        <td>{x.comm ? `${x.comm.label} · ${x.comm.due.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : x.item.next_update_due ? fmtShortDate(x.item.next_update_due) : '—'}</td>
                        <td>{actions(x)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!shown.length && <div className="mw-empty muted">Nothing matches.</div>}
              </div>
            )}
          </section>}
        </div>

        <aside className="mw-rail" aria-label="My week">
          <section className="panel mw-card mw-time">
            <h2>Time this week</h2>
            <div className="small muted">{totalLogged}h logged of about {totalCap}h · {cap.label}</div>
            <div className="mw-cap">
              {TIME_BUCKETS.filter((b) => cap.hours[b.key] > 0 || loggedBy(b.key) > 0).map((b) => {
                const got = loggedBy(b.key);
                const want = cap.hours[b.key];
                return (
                  <div key={b.key} className="mw-cap-row">
                    <span className="small">{b.label}</span>
                    <span className="bar"><span style={{ width: `${Math.min(100, want ? (got / want) * 100 : 100)}%` }} className={got > want ? 'over' : ''} /></span>
                    <span className="small muted">{got}/{want}h</span>
                  </div>
                );
              })}
            </div>
            {!readOnly && <LogTime today={today} suggest={timeBucketFor(plan.now[0]?.item, !!onNow)} />}
          </section>

          <GettingStarted />
          {isOn(cfg, 'todos') && <MyTodos />}
          {isOn(cfg, 'todos') && <ScratchNotes />}
          <InterruptTally />
          <section className="panel mw-card">
            <h2>Coming up</h2>
            <ul className="mw-up">
              {onNow && <li><Icon name="clock" size={16} /><span>On support now, until <strong>{fmtShiftEnd(cfg, onNow)}</strong></span></li>}
              {nextShift && <li><Icon name="clock" size={16} /><span>Next support week from <strong>{fmtShiftStart(cfg, nextShift)}</strong></span></li>}
              {myOff.slice(0, 2).map((t) => <li key={t.id}><Icon name="calendar" size={16} /><span>Off <strong>{fmtShortDate(t.from)}{t.to !== t.from ? `–${fmtShortDate(t.to)}` : ''}</strong>{t.cover ? ` · ${findPerson(cfg, t.cover)?.name ?? t.cover} covers` : ''}</span></li>)}
              {w.open.filter((x) => x.dueKind === 'promised' && x.due && x.due >= now).slice(0, 3).map((x) => (
                <li key={x.item.id}><Icon name="flag" size={16} /><span>Promised <strong>{fmtShortDate(todayISO(x.due!))}</strong>: <button className="linkish" onClick={() => openItem(x.item.id)}>{x.item.title}</button></span></li>
              ))}
              {!onNow && !nextShift && !myOff.length && <li className="muted small">Nothing scheduled.</li>}
            </ul>
          </section>

          <section className="panel mw-card">
            <h2>Recently closed</h2>
            {w.doneRecently.length ? (
              <ul className="mw-up">
                {w.doneRecently.slice(0, 5).map((i) => <li key={i.id}><Icon name="check" size={16} /><button className="linkish" onClick={() => openItem(i.id)}>{i.title}</button></li>)}
              </ul>
            ) : <div className="small muted">Nothing closed in the last 7 days.</div>}
            {standing && standing.badges.length > 0 && (
              <div className="mw-badges">{standing.badges.map((b) => <span key={b} className="chip src" title={BADGES[b].how}>{BADGES[b].icon} {BADGES[b].label}</span>)}</div>
            )}
            {role !== 'viewer' && <div className="small muted" style={{ marginTop: 6 }}>Closes count toward the team goal in Panda HQ.</div>}
          </section>
        </aside>
      </div>
      {logging && <LogUpdateDialog item={logging} onClose={() => setLogging(null)} />}
      {handing && <HandoffDialog item={handing} onClose={() => setHanding(null)} />}
      <Modal open={howOpen} onClose={() => setHowOpen(false)} title="How points work"><PointsGuide /></Modal>
    </div>
  );
  // The player (behind its switch) goes on top, with this page folded below it. Off: exactly this page.
  const escDialog = param === 'escalations' ? <DeskEscalations dialog onClose={() => go('mine')} /> : null;
  if (onDesk && deskMode === 'desk') return <>{<Desk rest={page} onMine={() => setDeskMode('mine')} />}{escDialog}</>;
  const toDesk = onDesk ? <button type="button" className="btn sm" onClick={() => setDeskMode('desk')} data-testid="dk-to-desk">Back to the desk</button> : undefined;
  return <>{isOn(cfg, 'player') ? <Player rest={page} head={toDesk} choice={isOn(cfg, 'listView') ? { view: workView, set: setWorkView } : undefined} /> : page}{escDialog}</>;
}

const KIND_ORDER: WorkKind[] = ['Support', 'Maintenance', 'Project', 'Ungraded'];
/** Where the plate is going: open work by kind, with how much of each is in progress. */
function LoadBar({ load }: { load: Record<WorkKind, { open: number; doing: number }> }) {
  const total = KIND_ORDER.reduce((s, k) => s + load[k].open, 0);
  if (!total) return null;
  return (
    <div className="mw-load" style={{ marginLeft: 'auto' }} aria-label="Open work by kind">
      <span className="mw-load-bar" aria-hidden>
        {KIND_ORDER.filter((k) => load[k].open).map((k) => <span key={k} className={`seg-${k}`} style={{ flexGrow: load[k].open }} />)}
      </span>
      <span className="mw-load-legend small">
        {KIND_ORDER.filter((k) => load[k].open).map((k) => (
          <span key={k}><span className={`dot ${k === 'Ungraded' ? '' : k}`} aria-hidden /> {KIND_LABEL[k]} {load[k].open}{load[k].doing ? ` (${load[k].doing} now)` : ''}</span>
        ))}
      </span>
    </div>
  );
}

/** Where time most likely goes right now: the kind of work in Now (dispatch on a support week with nothing in Now). */
function timeBucketFor(i: WorkItem | undefined, onSupport: boolean): TimeBucket {
  if (!i) return onSupport ? 'dispatch' : 'owner_tickets';
  return i.bucket === 'Project' || (!i.bucket && i.source === 'Wrike') ? 'projects' : i.bucket === 'Maintenance' ? 'maintenance' : 'owner_tickets';
}

function LogTime({ today, suggest }: { today: string; suggest: TimeBucket }) {
  const { commit } = useHub();
  const [hours, setHours] = useState('');
  // Follows the card in Now until the person picks a bucket themselves.
  const [chosen, setBucket] = useState<TimeBucket>();
  const bucket = chosen ?? suggest;
  const ok = Number(hours) > 0 && Number(hours) <= 24;
  return (
    <form className="mw-log" aria-label="Log time for today" onSubmit={async (e) => {
      e.preventDefault();
      if (!ok) return;
      if (await commit([{ type: 'time.log', data: { bucket, hours: Number(hours), date: today } }])) { setHours(''); toast('Time logged.'); }
    }}>
      <input className="input" type="number" min={0.25} step={0.25} max={24} placeholder="Hrs" aria-label="Hours" value={hours} onChange={(e) => setHours(e.target.value)} />
      <select className="input" aria-label="Capacity bucket" value={bucket} onChange={(e) => setBucket(e.target.value as TimeBucket)}>
        {TIME_BUCKETS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
      </select>
      <button className="btn" disabled={!ok}>Log</button>
    </form>
  );
}
