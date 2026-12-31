// Leadership: one page for the manager to steer the team and share upward. What changed, the headline numbers,
// the things to act on, then the evidence. Copy a plain-text summary for email/Teams, or print to PDF.
import { useMemo, useRef } from 'react';
import { useHub } from '../store/hub';
import { useNav, type View } from '../nav';
import { Icon, toast } from '../components/ui';
import { ChartCard, GroupedColumns, LineChart, RankedBars, type Series } from '../components/charts';
import { leadership, summaryText, type Insight } from '../model/leadership';
import { findPerson } from '../model/logic';
import { useNow } from './Notifications';
import { useUi } from '../components/actions';

const FLOW: Series[] = [
  { key: 'arrived', label: 'Arrived', color: 'var(--chart-gray)' },
  { key: 'closed', label: 'Closed for good', color: 'var(--accent)' },
];
const SPRINT: Series[] = [
  { key: 'committed', label: 'Planned at start (h)', color: 'var(--chart-gray)' },
  { key: 'done', label: 'Planned and finished (h)', color: 'var(--accent)' },
];
const PLAT: Series[] = [
  { key: 'sd', label: 'Service Desk', color: 'var(--accent)' },
  { key: 'wrike', label: 'Wrike', color: 'var(--chart-wrike)' },
];
const TONE_ICON: Record<string, string> = { good: 'check', bad: 'flag', warn: 'flag', neutral: 'eye' };

export function Leadership() {
  const { state } = useHub();
  const { go } = useNav();
  const { openItem } = useUi();
  const now = useNow(10 * 60_000);
  const L = useMemo(() => leadership(state, now), [state, now]);
  const name = (u?: string) => (u ? findPerson(state.config, u)?.name ?? u : 'Nobody');
  const finished = L.sprints.filter((s) => !s.current && s.committedHours > 0);
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : undefined);
  const sayDo = avg(finished.slice(-3).map((s) => s.sayDo));
  const tax = avg(finished.slice(-3).map((s) => s.unplannedTax));
  const lastPromise = [...L.promise].reverse().find((p) => p.of > 0);
  const copy = async () => {
    try { await navigator.clipboard.writeText(summaryText(L, state.config.teamName || 'IT Core')); toast('Summary copied. Paste it into an email or Teams.'); }
    catch { toast('Could not copy here. Use Print instead.'); }
  };
  const act = (i: Insight) => i.go && go(i.go as View);
  // Panels with nothing in them aren't drawn at all.
  const changed = L.movers.filter((m) => m.tone !== 'neutral');
  const promised = L.promise.filter((p) => p.of > 0);
  const noItem = L.time.byPriority.find((b) => b.key === 'No item')?.hours ?? 0;
  const priorityHours = L.time.byPriority.reduce((t, b) => t + b.hours, 0);
  const showPriority = priorityHours > 0 && noItem / priorityHours <= 0.8;
  const sized = L.estimates.some((e) => e.n > 0);
  const more = useRef<HTMLDetailsElement>(null);
  const print = () => { if (more.current) more.current.open = true; window.setTimeout(() => window.print(), 50); };

  return (
    <div className="page lead" data-testid="leadership">
      <div className="page-head">
        <div className="grow">
          <h1>Leadership</h1>
          <div className="sub">How work and sprints are moving, and what to do about it. Only managers see this page.</div>
        </div>
        <div className="row no-print">
          <button className="btn" onClick={copy} data-testid="copy-summary"><Icon name="link" size={16} /> Copy summary</button>
          <button className="btn primary" onClick={print}><Icon name="download" size={16} /> Print / PDF</button>
        </div>
      </div>

      {changed.length > 0 && (
        <section className="panel lead-changed" aria-label="What changed">
          <h2>What changed</h2>
          <ul>
            {changed.map((m) => (
              <li key={m.text} className={`tone-${m.tone}`}><Icon name={TONE_ICON[m.tone]} size={16} /> {m.text}</li>
            ))}
          </ul>
        </section>
      )}

      <div className="lead-kpis" role="list">
        <Kpi n={L.open.total} label="Open work" d={`${L.open.support} support · ${L.open.project} project · ${L.open.backlog} backlog${L.open.ungraded ? ` · ${L.open.ungraded} not graded` : ''}`} onClick={() => go('tickets')} />
        <Kpi n={L.weeksToClear === null ? 'Growing' : `${L.weeksToClear}w`} label="Weeks to clear" d={`${L.pace.arrive} in / ${L.pace.close} closed a week`} tone={L.weeksToClear === null || L.weeksToClear > 26 ? 'bad' : 'good'} />
        <Kpi n={sayDo === undefined ? '–' : `${sayDo}%`} label="Say / do" d="Planned hours finished, last 3 sprints" tone={sayDo === undefined ? undefined : sayDo >= 80 ? 'good' : sayDo >= 60 ? 'warn' : 'bad'} onClick={() => go('sprint')} />
        <Kpi n={tax === undefined ? '–' : `${tax}%`} label="Unplanned work" d="Share of sprint hours not in the plan" tone={tax === undefined ? undefined : tax <= 20 ? 'good' : tax <= 35 ? 'warn' : 'bad'} />
        <Kpi n={L.time.total ? `${L.time.projectShare}%` : '–'} label="Project time" d={`Target ${L.time.projectTarget}% · last 4 weeks`} tone={!L.time.total ? undefined : L.time.projectShare + 10 < L.time.projectTarget ? 'warn' : 'good'} onClick={() => go('capacity')} />
        <Kpi n={lastPromise ? `${lastPromise.pct}%` : '–'} label="Closed on time" d={lastPromise ? `${lastPromise.month} · ${lastPromise.of} closes` : 'No closes yet'} tone={!lastPromise ? undefined : lastPromise.pct >= 85 ? 'good' : lastPromise.pct >= 70 ? 'warn' : 'bad'} />
      </div>

      <section className="panel" aria-label="What to act on">
        <h2>What to act on</h2>
        {L.insights.length === 0 && <p className="muted">Nothing stands out. Keep going.</p>}
        <ul className="lead-insights">
          {L.insights.map((i) => (
            <li key={i.title} className={`tone-${i.tone}`}>
              <Icon name={TONE_ICON[i.tone]} size={18} />
              <div className="grow">
                <b>{i.title}</b>
                <div className="small muted">{i.detail}</div>
              </div>
              {i.action && i.go && <button className="btn sm no-print" onClick={() => act(i)}>{i.action}</button>}
            </li>
          ))}
        </ul>
      </section>

      <details className="ov-more lead-more" ref={more} data-testid="lead-charts">
        <summary><strong>All charts</strong><span className="small muted">Service Desk vs Wrike, flow, age, sprints, hours, people</span></summary>
      <PlatformCompare P={L.platforms} />

      <div className="viz-grid">
        <ChartCard wide title="New vs closed, week by week" sub="Closed for good: moved-to-project, parked and duplicate tickets don't count." legend={FLOW}
          table={{ head: ['Week of', 'Arrived', 'Closed', 'Open at end'], rows: L.flow.map((w) => [w.label, w.arrived, w.closed, w.open]) }}>
          <GroupedColumns label="Arrived and closed per week" series={FLOW} data={L.flow.map((w) => ({ label: w.label, tip: `Week of ${w.label}`, values: { arrived: w.arrived, closed: w.closed } }))} />
        </ChartCard>

        <ChartCard title="Open work" sub={L.weeksToClear === null ? `Growing about ${Math.max(0, L.pace.net)} a week` : `About ${L.weeksToClear} weeks to clear`}
          table={{ head: ['Week of', 'Open'], rows: L.flow.map((w) => [w.label, w.open]) }}>
          <LineChart label="Open work at the end of each week" labels={L.flow.map((w) => w.label)} tips={L.flow.map((w) => `Week of ${w.label}`)} series={[{ key: 'open', label: 'Open', color: 'var(--accent)', values: L.flow.map((w) => w.open) }]} height={200} />
        </ChartCard>

        <ChartCard title="How old the open work is" sub={`Median ${L.aging.median} days · 90% under ${L.aging.p90} days`}
          table={{ head: ['Age', 'Items'], rows: L.aging.bands.map((b) => [b.label, b.n]) }}>
          <RankedBars label="Open work by age" rows={L.aging.bands.map((b) => ({ label: b.label, value: b.n }))} />
        </ChartCard>

        {finished.length >= 3 && <ChartCard wide title="Sprints: planned vs finished" sub="Hours planned at the start of each sprint and how many of those got done. Added mid-sprint work is shown in the table." legend={SPRINT}
          table={{ head: ['Sprint', 'Planned (h)', 'Finished (h)', 'Say/do', 'Rolled over', 'Added mid-sprint (h)', 'Unplanned', 'Picked up by analysts'], rows: L.sprints.map((s) => [s.label + (s.current ? ' (now)' : ''), s.committedHours, s.committedDone, `${s.sayDo}%`, s.carried, s.addedHours, `${s.unplannedTax}%`, s.picked]) }}>
          <GroupedColumns label="Planned and finished hours per sprint" series={SPRINT} data={L.sprints.map((s) => ({ label: s.label.replace('Sprint ', 'S') + (s.current ? '*' : ''), tip: `${s.label}${s.current ? ' (running)' : ''} · say/do ${s.sayDo}%`, values: { committed: s.committedHours, done: s.committedDone } }))} />
        </ChartCard>}

        {L.time.total > 0 && <ChartCard title="Where the hours went" sub={`${L.time.total}h logged in the last 4 weeks`}
          table={{ head: ['Kind of work', 'Hours'], rows: L.time.byBucket.map((b) => [b.label, b.hours]) }}>
          <RankedBars label="Logged hours by kind of work" unit="h" rows={L.time.byBucket.map((b) => ({ label: b.label, value: b.hours }))} />
        </ChartCard>}

        {showPriority && <ChartCard title="Hours by priority" sub="Is the effort going to the most important work?"
          table={{ head: ['Priority', 'Hours'], rows: L.time.byPriority.map((b) => [b.key, b.hours]) }}>
          <RankedBars label="Logged hours by priority" unit="h" rows={L.time.byPriority.map((b) => ({ label: b.key, value: b.hours }))} />
        </ChartCard>}

        {promised.length >= 2 && <ChartCard title="Closed within target" sub="Share of closes inside the priority's resolve target, by month"
          table={{ head: ['Month', 'On time', 'Closes'], rows: L.promise.map((p) => [p.month, `${p.pct}%`, p.of]) }}>
          <LineChart label="On-time closes by month" unit="%" labels={L.promise.map((p) => p.month)} tips={L.promise.map((p) => `${p.month} · ${p.of} closes`)} series={[{ key: 'pct', label: 'On time', color: 'var(--accent)', values: L.promise.map((p) => (p.of ? p.pct : null)) }]} height={200} />
        </ChartCard>}
      </div>

      <div className="grid2">
        {L.time.total > 0 && <section className="panel" aria-label="Project time by person">
          <h2>Project time by person</h2>
          <div className="small muted">Last 4 weeks: share of each person's logged hours on projects, against their capacity split.</div>
          <table className="table">
            <thead><tr><th>Person</th><th className="num">Logged</th><th className="num">Projects</th><th className="num">Target</th></tr></thead>
            <tbody>
              {L.time.people.filter((p) => p.logged > 0 || !L.time.total).map((p) => (
                <tr key={p.user}><td>{p.name}</td><td className="num">{p.logged}h</td><td className={`num ${p.logged && p.projectShare + 10 < p.target ? 'warn-text' : ''}`}>{p.logged ? `${p.projectShare}%` : '–'}</td><td className="num">{p.target}%</td></tr>
              ))}
            </tbody>
          </table>
        </section>}

        {L.concentration.length > 0 && <section className="panel" aria-label="Single points of failure">
          <h2>Single points of failure</h2>
          <div className="small muted">Systems where one person did 70%+ of the closes in 90 days, or no backup is named.</div>
          {(
            <table className="table">
              <thead><tr><th>System</th><th>Depends on</th><th className="num">Share</th><th className="num">Closes</th></tr></thead>
              <tbody>{L.concentration.map((c) => <tr key={c.system}><td>{c.system}</td><td>{c.owner}{c.backup ? '' : ' · no backup'}</td><td className="num">{c.share}%</td><td className="num">{c.closes}</td></tr>)}</tbody>
            </table>
          )}
        </section>}

        {L.carriedTwice.length > 0 && <section className="panel" aria-label="Rolling from sprint to sprint">
          <h2>Rolling from sprint to sprint</h2>
          <div className="small muted">Open work that has been in 3 or more sprints.</div>
          {(
            <ul className="lead-list">{L.carriedTwice.map((c) => <li key={c.id}><button className="linkish" onClick={() => openItem(c.id)}>{c.title}</button> <span className="muted small">· {c.sprints} sprints · {name(c.owner)}</span></li>)}</ul>
          )}
        </section>}

        {L.waiting.longest.length > 0 && <section className="panel" aria-label="Waiting longest">
          <h2>Waiting longest</h2>
          <div className="small muted">{L.waiting.n} item{L.waiting.n === 1 ? '' : 's'} waiting on someone else ({L.waiting.share}% of active work), typically {L.waiting.medianDays} days.</div>
          {(
            <ul className="lead-list">{L.waiting.longest.map((w) => <li key={w.id}><button className="linkish" onClick={() => openItem(w.id)}>{w.title}</button> <span className="muted small">· {w.days} days</span></li>)}</ul>
          )}
        </section>}

        {sized && <section className="panel" aria-label="How good are the sizes">
          <h2>How good are the sizes</h2>
          <div className="small muted">Finished work: hours logged against what each size plans for.</div>
          <table className="table">
            <thead><tr><th>Size</th><th className="num">Plans</th><th className="num">Really takes</th><th className="num">Items</th></tr></thead>
            <tbody>{L.estimates.map((e) => <tr key={e.effort}><td>{e.effort}</td><td className="num">{e.planned}h</td><td className={`num ${e.n >= 3 && e.median > e.planned * 1.5 ? 'warn-text' : ''}`}>{e.n ? `${e.median}h` : '–'}</td><td className="num">{e.n}</td></tr>)}</tbody>
          </table>
          <div className="small muted">Re-opened: {L.reopen.n} of {L.reopen.of} closed in 90 days ({L.reopen.rate}%).</div>
        </section>}

        {L.departments.length > 0 && <section className="panel" aria-label="Demand by department">
          <h2>Demand by department</h2>
          <div className="small muted">Who brings the work (last 90 days) and the hours it takes.</div>
          {(
            <table className="table">
              <thead><tr><th>Department</th><th className="num">New (90d)</th><th className="num">Open</th><th className="num">Hours (90d)</th></tr></thead>
              <tbody>{L.departments.map((x) => <tr key={x.name}><td>{x.name}</td><td className="num">{x.arrived90}</td><td className="num">{x.open}</td><td className="num">{x.hours90}</td></tr>)}</tbody>
            </table>
          )}
        </section>}
      </div>
      </details>
      <p className="small muted lead-foot">Built from the hub's own records on {new Date(L.now).toLocaleString()}. Each number's definition is in the Admin guide (Leadership page).</p>
    </div>
  );
}

function Kpi({ n, label, d, tone, onClick }: { n: number | string; label: string; d: string; tone?: 'good' | 'warn' | 'bad'; onClick?: () => void }) {
  const body = (
    <>
      <span className="n">{n}</span>
      <span className="l">{label}{tone && <i className={`dot tone-${tone}`} aria-label={tone === 'good' ? 'on track' : tone === 'warn' ? 'watch' : 'needs action'} />}</span>
      <span className="d">{d}</span>
    </>
  );
  return onClick ? <button role="listitem" className="lead-kpi link" onClick={onClick}>{body}</button> : <div role="listitem" className="lead-kpi">{body}</div>;
}


/** Service Desk and Wrike side by side: what's coming in where, and how each is keeping up. */
function PlatformCompare({ P }: { P: ReturnType<typeof leadership>['platforms'] }) {
  const { sd, wrike } = P;
  const rows: [string, string | number, string | number][] = [
    ['New a week (12-week average)', sd.arrive, wrike.arrive],
    ['New a week (last 4 weeks)', sd.arrive4, wrike.arrive4],
    ['Closed a week (12-week average)', sd.close, wrike.close],
    ['Open now', sd.open, wrike.open],
    ['Open with no owner', sd.unowned, wrike.unowned],
    ['Median age of open (days)', sd.medianAge, wrike.medianAge],
    ['90% of open younger than (days)', sd.p90Age, wrike.p90Age],
    ['Hours logged (4 weeks)', `${sd.hours28}h`, `${wrike.hours28}h`],
    ['Closed on time (90 days)', sd.onTime === null ? '–' : `${sd.onTime}% of ${sd.onTimeOf}`, wrike.onTime === null ? '–' : `${wrike.onTime}% of ${wrike.onTimeOf}`],
  ];
  return (
    <div className="plat-grid" data-testid="platform-compare">
      <ChartCard title="Coming in: Service Desk vs Wrike" sub="New items each week by where they were raised. Service Desk tickets moved to Wrike as projects count once, in Service Desk." legend={PLAT}
        table={{ head: ['Week of', 'Service Desk new', 'Wrike new', 'Service Desk closed', 'Wrike closed'], rows: sd.weeks.map((w, k) => [w.label, w.arrived, wrike.weeks[k]?.arrived ?? 0, w.closed, wrike.weeks[k]?.closed ?? 0]) }}>
        <GroupedColumns label="New items per week, Service Desk and Wrike" series={PLAT} data={sd.weeks.map((w, k) => ({ label: w.label, tip: `Week of ${w.label}`, values: { sd: w.arrived, wrike: wrike.weeks[k]?.arrived ?? 0 } }))} />
      </ChartCard>
      <section className="panel" aria-label="Service Desk vs Wrike">
        <h2>Side by side</h2>
        <table className="table plat-table">
          <thead><tr><th></th><th><span className="dot" style={{ background: 'var(--accent)' }} />Service Desk</th><th><span className="dot" style={{ background: 'var(--chart-wrike)' }} />Wrike</th></tr></thead>
          <tbody>{rows.map(([l, a, b]) => <tr key={l}><td>{l}</td><td>{a}</td><td>{b}</td></tr>)}</tbody>
        </table>
        <p className="small muted">{P.promoted90} Service Desk ticket{P.promoted90 === 1 ? '' : 's'} became Wrike projects in 90 days. Hub-only work: {P.hubOnly.arrived90} new in 90 days, {P.hubOnly.open} open. On time: Service Desk by the priority's resolve target, Wrike by the due date.</p>
        <div className="plat-from">
          {[sd, wrike].map((x) => (
            <div key={x.key}>
              <h3>{x.label}: where it comes from (90 days)</h3>
              {x.top.length ? <ul className="plat-top">{x.top.map((t) => <li key={t.name}><span className="grow">{t.name}</span><b>{t.n}</b></li>)}</ul> : <p className="small muted">Nothing new.</p>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
