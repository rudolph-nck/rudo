// My stats: how someone has been doing, their own numbers only. Managers can pick anyone on the team.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { ChartCard, StackedColumns, type Series } from '../components/charts';
import { Icon } from '../components/ui';
import { analysts, findPerson } from '../model/logic';
import { BADGES } from '../model/fun';
import { myStats } from '../model/mystats';
import { isAdmin } from '../sections';

const SERIES: Series[] = [
  { key: 'onTime', label: 'On time', color: 'var(--accent)' },
  { key: 'late', label: 'Past target', color: 'var(--chart-gray)' },
];
const fmtWeek = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const days = (n?: number) => (n === undefined ? '–' : n < 1 ? '<1' : n < 10 ? n.toFixed(1) : String(Math.round(n)));

const Tile = ({ label, value, note, tone }: { label: string; value: string | number; note?: string; tone?: 'ok' }) => (
  <div className={`mw-tile static ${tone ?? ''}`}><div className="t">{label}</div><div className="n">{value}</div>{note && <div className="d">{note}</div>}</div>
);

export function MyStats() {
  const { state, me, role } = useHub();
  const team = analysts(state.config);
  const canPick = isAdmin(role);
  const [who, setWho] = useState(me);
  const user = canPick ? who : me;
  const s = useMemo(() => myStats(state, user), [state, user]);
  const person = findPerson(state.config, user);
  const first = (person?.name ?? user).split(' ')[0];
  const self = user === me;
  const vsLast = s.closed.lastMonth ? s.closed.month - s.closed.lastMonth : undefined;

  return (
    <div className="page mystats" data-testid="mystats">
      <div className="ms-head">
        <div className="grow">
          <h1 title={`${self ? 'Your own numbers' : `${first}'s own numbers`}, from tickets closed in the hub and Service Desk. Only you${canPick ? ' and managers' : ''} see this page${self ? '' : ` as ${first}`}.`}>{self ? 'My stats' : `${first}'s stats`}</h1>
        </div>
        {canPick && (
          <label className="small">
            Person{' '}
            <select value={user} onChange={(e) => setWho(e.target.value)} aria-label="Whose stats">
              {!team.some((p) => p.username === me) && <option value={me}>{findPerson(state.config, me)?.name ?? me}</option>}
              {team.map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className="mw-tiles compact ms-tiles">
        {s.closed.week > 0 && <Tile label="Closed this week" value={s.closed.week} />}
        <Tile label="Closed this month" value={s.closed.month} note={vsLast === undefined ? undefined : vsLast >= 0 ? `${vsLast} more than last month` : `${-vsLast} fewer than last month`} tone={vsLast !== undefined && vsLast > 0 ? 'ok' : undefined} />
        {s.closed.year > 0 && <Tile label="Closed this year" value={s.closed.year} note={s.p1Year || s.backlogYear ? [s.p1Year && `${s.p1Year} P1`, s.backlogYear && `${s.backlogYear} from the backlog`].filter(Boolean).join(' · ') : undefined} />}
        {s.onTimePct !== undefined && <Tile label="On time" value={`${s.onTimePct}%`} note={`of ${s.recentCloses} closed in the last 90 days`} tone={s.onTimePct >= 90 ? 'ok' : undefined} />}
        {s.medianDays !== undefined && <Tile label="Typical time to close" value={`${days(s.medianDays)} days`} note="median, last 90 days" />}
        {s.points.year > 0 && <Tile label="Points this month" value={s.points.month} note={`${s.points.year} this year`} />}
      </div>

      <ChartCard
        wide
        title="Closed per week"
        sub={`Last ${s.weekly.length} weeks${s.bestWeek ? ` · best week: ${s.bestWeek}` : ''}`}
        legend={SERIES}
        table={{ head: ['Week of', 'On time', 'Past target', 'Total'], rows: s.weekly.map((w) => [fmtWeek(w.week), w.onTime, w.late, w.onTime + w.late]) }}
      >
        <StackedColumns
          label={`Tickets ${self ? 'you' : first} closed per week, on time and past target`}
          series={SERIES}
          height={170}
          cols={s.weekly.map((w) => ({ label: fmtWeek(w.week), total: w.onTime + w.late, parts: [{ key: 'onTime', value: w.onTime }, { key: 'late', value: w.late }] }))}
        />
      </ChartCard>

      <div className="ms-two">
        <section className="panel" aria-labelledby="ms-now">
          <h2 id="ms-now"><Icon name="chat" size={18} /> Communication standard</h2>
          {s.comms.tracked ? (
            <ul className="ms-list">
              <li><strong>{s.comms.onTrack}</strong> of {s.comms.tracked} tickets up to date</li>
              <li><strong>{s.comms.dueSoon}</strong> update due soon</li>
              <li className={s.comms.late ? 'ms-warn' : undefined}><strong>{s.comms.late}</strong> update overdue</li>
            </ul>
          ) : (
            <p className="muted small">No open Service Desk tickets to track.</p>
          )}
        </section>
        <section className="panel" aria-labelledby="ms-badges">
          <h2 id="ms-badges"><Icon name="star" size={18} /> Badges this year</h2>
          {s.badges.length ? (
            <ul className="ms-badges">
              {s.badges.map((b) => (
                <li key={b}><span aria-hidden>{BADGES[b].icon}</span> <strong>{BADGES[b].label}</strong> <span className="muted small">{BADGES[b].how}</span></li>
              ))}
            </ul>
          ) : (
            <p className="muted small">None yet. Close a P1, three backlog tickets, or five in a row on business days to earn one.</p>
          )}
          <p className="muted small">Points: P1 8, P2 5, P3 3, P4 2, plus 2 for on time and 3 for a backlog ticket.</p>
        </section>
      </div>
    </div>
  );
}
