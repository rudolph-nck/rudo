import { WinsStrip } from '../components/Wins';
import { NeedsYou } from '../components/NeedsYou';
import { MyView } from '../components/MyView';
import { showsMyView } from '../model/myview';
import { PromiseStrip } from '../components/Promises';
import { isAdmin } from '../sections';
import type { WorkItem } from '../model/types';
import { TakeoverPanel } from '../components/PriorityAlert';
import { TeamCloseOuts } from '../components/CloseOut';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { allocation } from '../model/allocation';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { Avatar, BucketDot, download, Icon, PriorityChip, SourceBadge } from '../components/ui';
import { BUCKET_SERIES, ChartCard, GroupedColumns, Meter, RankedBars, StackedColumns, StackedRows, type Series } from '../components/charts';
import { overview } from '../model/analytics';
import { assignStats } from '../model/fun';
import { addDays, analysts, fmtShortDate, offOn, todayISO } from '../model/logic';
import { itemsCsv, toCsv } from '../model/csv';
import { BUCKETS, BUCKET_LABEL, COLUMN_LABEL, type Bucket } from '../model/types';
import { useNav } from '../nav';

const FLOW: Series[] = [
  { key: 'opened', label: 'Opened', color: 'var(--chart-gray)' },
  { key: 'closed', label: 'Closed', color: 'var(--accent)' },
];
const RANGES = [8, 12, 26] as const;

const d1 = (n?: number) => (n === undefined ? '–' : n < 10 ? n.toFixed(1) : Math.round(n).toString());

export function Stat({ label, value, unit, note, tone, icon }: { label: string; value: string | number; unit?: string; note?: string; tone?: 'bad' | 'warn' | 'ok'; icon?: string }) {
  return (
    <div className="stat2">
      <div className="l">{label}</div>
      <div className="v">
        {value}
        {unit && <span className="u">{unit}</span>}
      </div>
      {note && (
        <div className={`n ${tone ?? ''}`}>
          {icon && <Icon name={icon} size={13} />}
          {note}
        </div>
      )}
    </div>
  );
}

export interface MenuItem { label: string; onSelect: () => void; icon?: string; disabled?: boolean }

/** One button that opens a short list of actions (Export, or the "more" button on a row). Arrow keys move, Esc closes. */
export function MenuButton({ label, items, children, className = 'btn sm', align = 'right' }: { label: string; items: MenuItem[]; children?: ReactNode; className?: string; align?: 'left' | 'right' }) {
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const close = () => setPos(null);
  const place = () => {
    const r = btn.current!.getBoundingClientRect();
    const w = 200;
    const h = items.length * 40 + 14;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, align === 'right' ? r.right - w : r.left));
    setPos({ top: r.bottom + h + 4 > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4, left });
  };
  useEffect(() => {
    if (!pos) return;
    menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const away = (e: Event) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close(); };
    const scrolled = () => close();
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', scrolled);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('scroll', scrolled, true); window.removeEventListener('resize', scrolled); };
  }, [pos]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); btn.current?.focus(); return; }
    if (e.key === 'Tab') { close(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const bs = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const k = bs.indexOf(document.activeElement as HTMLButtonElement);
    bs[(k + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus();
  };
  return (
    <>
      <button ref={btn} className={className} aria-haspopup="menu" aria-expanded={!!pos} aria-label={children ? undefined : label} title={children ? undefined : label} onClick={() => (pos ? close() : place())}>
        {children ?? <Icon name="more" size={16} />}
      </button>
      {pos && createPortal(
        <div ref={menu} className="menu floating" role="menu" aria-label={label} style={{ top: pos.top, left: pos.left }} onKeyDown={onKey}>
          {items.map((it) => (
            <button key={it.label} role="menuitem" disabled={it.disabled} onClick={() => { close(); btn.current?.focus(); it.onSelect(); }}>
              {it.icon && <Icon name={it.icon} size={15} />} {it.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

export function Overview() {
  const { state, role } = useHub();
  const { openItem } = useUi();
  const { go, param } = useNav();
  const cfg = state.config;
  const admin = isAdmin(role);
  const [bucket, setBucket] = useState<Bucket | ''>('');
  const [owner, setOwner] = useState('');
  const [weeks, setWeeks] = useState<(typeof RANGES)[number]>(12);
  // The glance (team load, held up) is always the whole team; the filters only drive the charts folded away below.
  const base = useMemo(() => overview(state), [state]);
  const o = useMemo(() => (bucket || owner || weeks !== 12 ? overview(state, { bucket: bucket || undefined, owner: owner || undefined }, weeks) : base), [state, base, bucket, owner, weeks]);
  const assign = useMemo(() => assignStats(state), [state]);
  // "Overloaded" means the same thing here as on Sprint and Allocation: project hours planned against hours available.
  const sprintOver = useMemo(() => {
    const m = new Map<string, number>();
    try { for (const p of allocation(state).people) if (p.flags.includes('over')) m.set(p.user, p.sprint.planned - p.sprint.available); } catch { /* no sprint settings */ }
    return m;
  }, [state]);
  const hrs = (h?: number) => (h === undefined ? '—' : h < 1 ? `${Math.round(h * 60)}m` : `${Math.round(h)}h`);
  const h1 = (n: number) => `${Math.round(n * 10) / 10}h`;
  const fmtWeek = (w: string) => new Date(w + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const showTakeovers = !admin || param === 'takeovers';
  useEffect(() => {
    if (param === 'takeovers') document.getElementById('ov-takeovers')?.scrollIntoView({ block: 'start' });
  }, [param]);

  const exportWeekly = () => download(`core-hub-weekly-${todayISO()}.csv`, toCsv([['week_start', 'opened', 'closed'], ...o.flow.map((s) => [s.week, s.opened, s.closed])]));
  const exportPeople = () =>
    download(
      `core-hub-team-${todayISO()}.csv`,
      toCsv([
        ['analyst', 'doing', 'wip_limit', 'queue', 'waiting', 'on_hold', 'stale', 'overdue_updates', 'oldest_open_days', 'done_14d', 'median_cycle_days_30d'],
        ...base.rows.map((r) => [r.name, r.doing, r.limit, r.queue, r.waiting, r.onHold, r.stale, r.overdue, r.oldestDays, r.done14, r.medianCycle?.toFixed(1)]),
      ]),
    );
  const rows = [...base.rows]
    .map((r) => ({ ...r, over: sprintOver.get(r.username), score: r.attention + (sprintOver.has(r.username) ? 3 : 0) }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const outside = [...state.items.values()].filter((i) => i.outsideTeam && i.column !== 'Done' && !i.sourceClosed);

  return (
    <div className="page ov-page">
      <div className="page-head">
        <div>
          <h1>Overview</h1>
        </div>
        <div className="topbar-actions">
          <MenuButton
            label="Export"
            items={[
              { label: 'Monthly report', icon: 'log', onSelect: () => go('report') },
              { label: 'Items CSV', icon: 'download', onSelect: () => download(`core-hub-items-${todayISO()}.csv`, itemsCsv([...state.items.values()], cfg)) },
              { label: 'Weekly CSV', icon: 'download', onSelect: exportWeekly },
              { label: 'Team CSV', icon: 'download', onSelect: exportPeople },
            ]}
          >
            <Icon name="download" size={16} /> Export
          </MenuButton>
        </div>
      </div>
      {showsMyView(cfg, role) ? <MyView /> : admin && <NeedsYou />}
      <PromiseStrip compact />

      <section className="panel" aria-labelledby="team-h">
        <div className="viz-head ov-team-head">
          <h2 id="team-h" className="grow" title="Sorted by what needs attention first: sprint over capacity, over WIP, overdue updates, stalled work, waiting, unacknowledged.">Team load</h2>
          <span className="small muted">Select a person to review their tickets.</span>
        </div>
        <div className="table-wrap">
          <table className="table team-load">
            <thead>
              <tr>
                <th>Person</th>
                <th>Doing / limit</th>
                <th className="num">Queue</th>
                <th className="num">Waiting</th>
                <th className="num">On hold</th>
                <th>Needs attention</th>
                <th className="num">Oldest open</th>
                <th className="num">Done (14d)</th>
                <th className="num">Cycle (median)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.username} className="team-load-row" onClick={() => go('review', r.username)}>
                  <td>
                    <button className="btn ghost sm team-load-name" onClick={(e) => { e.stopPropagation(); go('review', r.username); }} title={`Review ${r.name}’s tickets`}>
                      <Avatar user={r.username} config={cfg} /> {r.name}
                    </button>
                  </td>
                  <td>
                    <div className="row" style={{ gap: 10 }}>
                      <Meter value={r.doing} max={r.limit} label={`${r.name}: ${r.doing} of ${r.limit} in Doing`} />
                      <span className={r.doing > r.limit ? 'danger-text' : ''} style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{r.doing}/{r.limit}</span>
                    </div>
                  </td>
                  <td className="num">{r.queue || ''}</td>
                  <td className="num">{r.waiting || ''}</td>
                  <td className="num">{r.onHold || ''}</td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      {r.over !== undefined && <span className="chip bad" title="Project hours planned this sprint against the hours they have (the same sum as Sprint and Allocation).">Sprint over by {h1(r.over)}</span>}
                      {r.doing > r.limit && <span className="chip bad"><Icon name="bell" size={12} />Over WIP</span>}
                      {r.overdue > 0 && <span className="chip bad"><Icon name="clock" size={12} />{r.overdue} update{r.overdue === 1 ? '' : 's'} late</span>}
                      {r.stale > 0 && <span className="chip warn">{r.stale} stalled</span>}
                      {r.unacked > 0 && <span className="chip warn">{r.unacked} not acked</span>}
                      {offOn(cfg, r.username) && <span className="chip bad">Off · back {fmtShortDate(addDays(offOn(cfg, r.username)!.to, 1))}</span>}
                      {r.score === 0 && <span className="chip ok"><Icon name="check" size={12} />On track</span>}
                    </div>
                  </td>
                  <td className="num">{r.oldestDays !== undefined ? `${r.oldestDays}d` : ''}</td>
                  <td className="num">{r.done14 || ''}</td>
                  <td className="num">{r.medianCycle !== undefined ? `${d1(r.medianCycle)}d` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {showTakeovers && (
        <div id="ov-takeovers">
          <TakeoverPanel />
        </div>
      )}

      <div className="viz-grid">
        <section className="panel viz-card" aria-labelledby="held-h">
          <div className="viz-head">
            <div className="grow">
              <h2 id="held-h">Held up</h2>
              <div className="small muted">Longest stuck first. {base.held.length} items.</div>
            </div>
          </div>
          <ul className="held">
            {base.held.slice(0, 10).map((h) => (
              <li key={h.item.id}>
                <span className={`days ${h.days >= 14 ? 'bad' : h.days >= 7 ? 'warn' : ''}`}>
                  <strong>{h.days}</strong>d
                </span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <button className="t" onClick={() => openItem(h.item.id)}>{h.item.title}</button>
                  <div className="row small muted" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <BucketDot b={h.item.bucket} />
                    <PriorityChip p={h.item.priority} />
                    <SourceBadge item={h.item} />
                    <span className={`chip ${h.kind === 'stale' ? 'warn' : 'src'}`}>{h.kind === 'hold' ? 'On hold' : h.kind === 'stale' ? 'Stalled' : 'Waiting'}</span>
                    <span className="why">{h.why}</span>
                  </div>
                </div>
                <Avatar user={h.item.owner} config={cfg} external={h.item.owner ? undefined : h.item.source_owner} />
              </li>
            ))}
            {base.held.length === 0 && <li className="muted">Nothing is held up. Nice.</li>}
          </ul>
        </section>
        <ChartCard title="What it’s waiting on" sub="Held-up items by reason." table={{ head: ['Reason', 'Items'], rows: base.waitingOn.map((w) => [w.label, w.value]) }}>
          <RankedBars label="Held-up items by reason" rows={base.waitingOn} color="var(--b-support)" />
        </ChartCard>
      </div>

      <details className="ov-fold" data-testid="ov-also">
        <summary><strong>Ready to close and this week’s wins</strong> <span className="small muted">requesters who stopped replying, what the team closed{outside.length ? ', Wrike items that belong to other teams' : ''}</span></summary>
        <TeamCloseOuts />
        <WinsStrip />
        <OutsideTeamWrike items={outside} />
      </details>

      <details className="ov-more">
        <summary><strong>Flow and workload charts</strong> <span className="small muted">opened vs closed, where the work is, age, systems, time to assign</span></summary>
      <div className="toolbar" role="group" aria-label="Chart filters">
        <div className="seg" role="group" aria-label="Bucket">
          <button aria-pressed={bucket === ''} onClick={() => setBucket('')}>All</button>
          {BUCKETS.map((b) => (
            <button key={b} aria-pressed={bucket === b} onClick={() => setBucket(b)}>
              <span className={`dot ${b}`} />
              {BUCKET_LABEL[b]}
            </button>
          ))}
        </div>
        <div className="filters">
          <select aria-label="Person" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Whole team</option>
            {analysts(cfg).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
          </select>
        </div>
        <div className="seg" role="group" aria-label="Time range" style={{ marginLeft: 'auto' }}>
          {RANGES.map((r) => (
            <button key={r} aria-pressed={weeks === r} onClick={() => setWeeks(r)}>{r} weeks</button>
          ))}
        </div>
      </div>
      <div className="viz-grid">
        <ChartCard
          title="Flow: opened vs closed"
          sub={`Per week, last ${weeks} weeks. Closed above opened means the backlog is shrinking.`}
          legend={FLOW}
          table={{ head: ['Week of', 'Opened', 'Closed'], rows: o.flow.map((f) => [fmtWeek(f.week), f.opened, f.closed]) }}
        >
          <GroupedColumns
            label={`Opened and closed per week for the last ${weeks} weeks`}
            series={FLOW}
            data={o.flow.map((f) => ({ label: fmtWeek(f.week), tip: `Week of ${fmtWeek(f.week)}`, values: { opened: f.opened, closed: f.closed } }))}
          />
        </ChartCard>
        <ChartCard
          title="Where the work is"
          sub="Open items by column and bucket. Select a row to open the board."
          legend={BUCKET_SERIES}
          table={{ head: ['Column', ...BUCKET_SERIES.map((s) => s.label), 'Total'], rows: o.byColumn.map((r) => [COLUMN_LABEL[r.column], ...r.parts.map((p) => p.value), r.total]) }}
        >
          <StackedRows label="Open items by column, stacked by bucket" series={BUCKET_SERIES} rows={o.byColumn.map((r) => ({ ...r, label: COLUMN_LABEL[r.column] }))} onRow={(l) => (l === 'Intake' ? go('triage') : go('board'))} />
        </ChartCard>
      </div>

      <div className="viz-grid">
        <ChartCard
          title="Age of open work"
          sub="Days since the request was opened. 90+ days is flagged."
          legend={BUCKET_SERIES}
          table={{ head: ['Age', ...BUCKET_SERIES.map((s) => s.label), 'Total'], rows: o.aging.map((a) => [a.band, ...a.parts.map((p) => p.value), a.total]) }}
        >
          <StackedColumns label="Open items by age band, stacked by bucket" series={BUCKET_SERIES} cols={o.aging.map((a) => ({ label: a.band, total: a.total, parts: a.parts }))} danger="90+ days" />
        </ChartCard>
        <ChartCard title="Open work by system" sub="From the ownership map, or the Service Desk sub-category until graded." table={{ head: ['System', 'Open'], rows: o.bySystem.map((s) => [s.label, s.value]) }}>
          <RankedBars label="Open items by system" rows={o.bySystem} />
        </ChartCard>
      </div>

      <div className="viz-grid">
        <ChartCard
          title="Time to assign"
          sub={<>Median business hours from opened to assigned in Service Desk, by week opened. This month <strong>{hrs(assign.thisMonthMedian)}</strong> (last month {hrs(assign.lastMonthMedian)}); <strong>{assign.within1h}%</strong> assigned within an hour (last 90 days).</>}
          table={{ head: ['Week of', 'Median hours', 'Tickets'], rows: assign.weekly.map((w) => [w.week, w.median ?? '', w.n]) }}
        >
          <GroupedColumns label="Median business hours to assign, by week" series={[{ key: 'median', label: 'Median hours to assign', color: 'var(--accent)' }]} data={assign.weekly.map((w) => ({ label: w.week, tip: `${w.n} tickets`, values: { median: w.median ?? 0 } }))} />
        </ChartCard>
        <section className="panel viz-card" aria-labelledby="unassigned-h">
          <div className="viz-head">
            <div className="grow">
              <h2 id="unassigned-h">Waiting for an owner</h2>
              <div className="small muted">Open Service Desk tickets with no technician, longest first. {assign.waiting.length} now{assign.waiting.length > 6 ? ' (top 6 shown)' : ''}.</div>
            </div>
          </div>
          <ul className="held">
            {assign.waiting.slice(0, 6).map((w) => (
              <li key={w.item.id}>
                <span className={`days ${w.hours >= 9 ? 'bad' : w.hours >= 4 ? 'warn' : ''}`}><strong>{hrs(w.hours)}</strong></span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <button className="t" onClick={() => openItem(w.item.id)}>{w.item.title}</button>
                  <div className="row small muted" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <PriorityChip p={w.item.priority} />
                    <SourceBadge item={w.item} />
                    {w.item.department && <span className="why">{w.item.department}</span>}
                  </div>
                </div>
              </li>
            ))}
            {assign.waiting.length === 0 && <li className="muted">Every open ticket has an owner.</li>}
          </ul>
        </section>
      </div>

      </details>
    </div>
  );
}

/** Wrike items in the team folder that only people outside the team are on: hidden from the hub, counted here. */
function OutsideTeamWrike({ items }: { items: WorkItem[] }) {
  if (!items.length) return null;
  const by = new Map<string, WorkItem[]>();
  for (const i of items) {
    const k = (i.source_owner ?? '').split(',')[0].trim() || 'Someone';
    by.set(k, [...(by.get(k) ?? []), i]);
  }
  const groups = [...by.entries()].sort((a, b) => b[1].length - a[1].length);
  return (
    <details className="panel outside-wrike" data-testid="outside-wrike">
      <summary>
        <strong>{items.length}</strong> item{items.length === 1 ? '' : 's'} in your Wrike folder belong{items.length === 1 ? 's' : ''} to people outside the team ({groups.slice(0, 3).map(([n, l]) => `${n} ${l.length}`).join(', ')}{groups.length > 3 ? ', …' : ''}). They’re left out of the team’s work, Intake and capacity, and come back on their own if a teammate is added in Wrike.
      </summary>
      {groups.map(([n, list]) => (
        <div key={n} className="outside-group">
          <h3 className="small">{n} · {list.length}</h3>
          <ul className="plain-list small">
            {list.map((i) => (
              <li key={i.id}>{i.source_url ? <a href={i.source_url} target="_blank" rel="noreferrer">{i.title}</a> : i.title}{i.source_status ? <span className="muted"> · {i.source_status}</span> : null}</li>
            ))}
          </ul>
        </div>
      ))}
    </details>
  );
}
