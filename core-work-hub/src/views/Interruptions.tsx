// The team's interruptions, for the manager: how many, how, by whom and when. Fed by the one-click tally on
// everyone's My work page and the optional "who was it?" remark.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { ChartCard, RankedBars, StackedColumns, StackedRows, type Series } from '../components/charts';
import { findPerson } from '../model/logic';
import { INTERRUPT_KINDS, interruptReport, interruptTime, sourceLabel, type InterruptPeriod } from '../model/interrupts';
import { isOn } from '../model/features';
import { fmtHm } from '../model/listview';
import { INTERRUPT_LABEL } from '../model/types';
import { useNow } from './Notifications';

const SERIES: Series[] = [
  { key: 'teams', label: INTERRUPT_LABEL.teams, color: 'var(--b-support)' },
  { key: 'walkup', label: INTERRUPT_LABEL.walkup, color: 'var(--b-project)' },
  { key: 'phone', label: INTERRUPT_LABEL.phone, color: 'var(--b-maintenance)' },
  { key: 'email', label: INTERRUPT_LABEL.email, color: 'var(--chart-gray)' },
];
const PERIOD: Record<InterruptPeriod, string> = { week: 'This week', '30d': 'Last 30 days', '90d': 'Last 90 days' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const perDay = (v: number) => (v > 0 && v < 0.1 ? '<0.1' : String(Math.round(v * 10) / 10));
const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;
const when = (ts: string) => new Date(ts).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function Interruptions() {
  const { state, me, role } = useHub();
  const now = useNow(5 * 60_000);
  const [period, setPeriod] = useState<InterruptPeriod>('30d');
  const [who, setWho] = useState('');
  const r = useMemo(() => interruptReport(state, period, now), [state, period, now]);
  // How long they took (the "listView" switch): the manager sees everyone's, each person their own, nobody else's.
  const timeRows = useMemo(() => (isOn(state.config, 'listView') ? interruptTime(state, me, period, now) : []), [state, me, period, now]);
  const name = (u: string) => findPerson(state.config, u)?.name ?? u;
  const people = r.people;
  const busiest = people[0]?.total ? people[0] : undefined;
  const hours = r.byHour.map((v, h) => ({ h, v })).filter(({ h, v }) => (h >= 7 && h <= 18) || v > 0);
  const remarks = r.remarks.filter((x) => !who || x.user === who);
  const named = r.total - r.notSaid;

  return (
    <div className="page" data-testid="interruptions">
      <div className="page-head">
        <div className="grow">
          <h1>Interruptions</h1>
          <div className="sub">Logged by the team with one click on My work (Teams ping, walk-up, phone call, email), plus who it was when they say. Use it to spot the load nobody sees and where to send people next time. It counts what people log, so it’s a floor, not the full picture.</div>
        </div>
        <div className="seg" role="radiogroup" aria-label="Period">
          {(Object.keys(PERIOD) as InterruptPeriod[]).map((p) => <button key={p} role="radio" aria-checked={period === p} onClick={() => setPeriod(p)}>{PERIOD[p]}</button>)}
        </div>
      </div>

      <div className="mw-tiles">
        <div className="mw-tile static"><span className="t">Interruptions</span><span className="n">{r.total}</span><span className="d">{PERIOD[period].toLowerCase()} · {r.days} workday{r.days === 1 ? '' : 's'}</span></div>
        <div className="mw-tile static"><span className="t">Per person per day</span><span className="n">{perDay(people.length ? r.total / r.days / people.length : 0)}</span><span className="d">team average</span></div>
        <div className="mw-tile static"><span className="t">Most often by</span><span className="n" style={{ fontSize: 22 }}>{r.topKind && r.byKind[r.topKind] ? INTERRUPT_LABEL[r.topKind] : '—'}</span><span className="d">{r.topKind && r.total ? `${Math.round((r.byKind[r.topKind] / r.total) * 100)}% of them` : 'Nothing logged'}</span></div>
        <div className="mw-tile static"><span className="t">Top source</span><span className="n" style={{ fontSize: 22 }}>{r.sources[0]?.label ?? '—'}</span><span className="d">{r.sources[0] ? `${r.sources[0].count} · ${named} of ${r.total} say who` : r.total ? 'Nobody has said who yet' : 'Nothing logged'}</span></div>
        <div className="mw-tile static"><span className="t">Most interrupted</span><span className="n" style={{ fontSize: 22 }}>{busiest ? name(busiest.user) : '—'}</span><span className="d">{busiest ? `${busiest.total} · ${perDay(busiest.total / r.days)} a day` : 'Nobody'}</span></div>
      </div>

      <div className="viz-grid">
        <ChartCard
          title="By person"
          sub="How each person was interrupted. Click a person to filter the remarks below."
          legend={SERIES}
          table={{ head: ['Person', 'Total', 'Per day', ...SERIES.map((s) => s.label), 'Said who'], rows: people.map((p) => [name(p.user), p.total, p.perDay, ...INTERRUPT_KINDS.map((k) => p.byKind[k]), p.withRemark]) }}
        >
          <StackedRows
            rows={people.map((p) => ({ label: `${name(p.user)} · ${perDay(p.total / r.days)}/day`, total: p.total, parts: INTERRUPT_KINDS.map((k) => ({ key: k, value: p.byKind[k] })) }))}
            series={SERIES}
            label="Interruptions per person, by channel"
            onRow={(label) => { const p = people.find((x) => label.startsWith(name(x.user) + ' ·')); if (p) setWho(p.user === who ? '' : p.user); }}
          />
        </ChartCard>
        <ChartCard
          title="Who interrupts"
          sub={r.notSaid ? `From the remarks people added. ${r.notSaid} of ${r.total} didn’t say who.` : 'From the remarks people added.'}
          table={{ head: ['Who / department', 'Total', ...SERIES.map((s) => s.label)], rows: r.sources.map((s) => [s.label, s.count, ...INTERRUPT_KINDS.map((k) => s.kinds[k])]) }}
        >
          {r.sources.length ? <RankedBars rows={r.sources.slice(0, 10).map((s) => ({ label: s.label, value: s.count }))} label="Interruptions by who or department" /> : <div className="small muted">Nobody has said who yet. After each click on My work, people can pick a person or type a department.</div>}
        </ChartCard>
        <ChartCard
          title="Each week"
          sub="The whole team, last 12 weeks."
          legend={SERIES}
          table={{ head: ['Week of', 'Total', ...SERIES.map((s) => s.label)], rows: r.weekly.map((w) => [w.start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), w.total, ...INTERRUPT_KINDS.map((k) => w.kinds[k])]) }}
        >
          <StackedColumns
            cols={r.weekly.map((w) => ({ label: w.start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), total: w.total, parts: INTERRUPT_KINDS.map((k) => ({ key: k, value: w.kinds[k] })) }))}
            series={SERIES}
            height={190}
            label="Team interruptions per week, by channel"
          />
        </ChartCard>
        <ChartCard
          title="Time of day"
          sub={`When they happen, ${PERIOD[period].toLowerCase()}. Busiest weekday: ${r.total ? DAYS[r.byWeekday.indexOf(Math.max(...r.byWeekday))] : '—'}.`}
          table={{ head: ['Hour', 'Interruptions'], rows: hours.map(({ h, v }) => [hourLabel(h), v]) }}
        >
          <StackedColumns
            cols={hours.map(({ h, v }) => ({ label: hourLabel(h), total: v, parts: [{ key: 'n', value: v }] }))}
            series={[{ key: 'n', label: 'Interruptions', color: 'var(--accent)' }]}
            height={190}
            label="Interruptions by hour of day"
          />
        </ChartCard>
      </div>

      {timeRows.length > 0 && (
        <section className="panel" aria-labelledby="ir-time-h" data-testid="ir-time">
          <div className="panel-head">
            <h2 id="ir-time-h" className="grow">Time lost to interruptions <span className="muted">({PERIOD[period].toLowerCase()})</span></h2>
          </div>
          <p className="small muted" style={{ margin: '0 16px 10px' }}>
            Timed from Pause (with a reason) until the person came back to their work. An interruption nobody came back from that day has no time, rather than a guess.
            {role === 'manager' ? ' You see everyone’s; each person sees only their own row.' : ' This is your own row. Only you and your manager see it; teammates see counts.'}
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Person</th><th className="num">Total</th>{SERIES.map((x) => <th key={x.key} className="num">{x.label}</th>)}<th className="num">Timed</th></tr></thead>
              <tbody>
                {timeRows.map((t) => (
                  <tr key={t.user} data-testid="ir-time-row" data-user={t.user}>
                    <td className="nowrap">{name(t.user)}</td>
                    <td className="num strong">{fmtHm(t.minutes)}</td>
                    {INTERRUPT_KINDS.map((k) => <td key={k} className="num">{t.byKind[k] ? fmtHm(t.byKind[k]) : <span className="muted">—</span>}</td>)}
                    <td className="num small">{t.timed} of {t.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="panel" aria-labelledby="ir-h">
        <div className="panel-head">
          <h2 id="ir-h" className="grow">Remarks <span className="muted">({remarks.length})</span></h2>
          <select className="input" style={{ width: 200, minHeight: 38 }} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person">
            <option value="">Everyone</option>
            {people.filter((p) => p.total).map((p) => <option key={p.user} value={p.user}>{name(p.user)} ({p.withRemark})</option>)}
          </select>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>Person</th><th>How</th><th>Who / department</th><th>Note</th></tr></thead>
            <tbody>
              {remarks.slice(0, 200).map((x, k) => (
                <tr key={x.id ?? k}>
                  <td className="nowrap small">{when(x.ts)}</td>
                  <td className="nowrap">{name(x.user)}</td>
                  <td className="nowrap small">{INTERRUPT_LABEL[x.kind]}</td>
                  <td>{x.who || x.dept ? sourceLabel(state, x) : <span className="muted">—</span>}</td>
                  <td className="small">{x.note ?? <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!remarks.length && <div className="mw-empty muted" style={{ margin: 16 }}>No remarks {who ? `from ${name(who)} ` : ''}{PERIOD[period].toLowerCase()}.</div>}
        </div>
      </section>
    </div>
  );
}
