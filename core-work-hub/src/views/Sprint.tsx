// Sprint: the team's two-week cycle (one on-call shift). Project work planned into it burns down; work added after
// it started shows as scope creep. People's project hours against what's planned for them. Support and maintenance
// shown as flow (tickets in, tickets closed), because they aren't planned.
import { useMemo } from 'react';
import { useHub } from '../store/hub';
import { ChartCard, GroupedColumns, LineChart, type Series } from '../components/charts';
import { Icon, toast } from '../components/ui';
import { currentDispatch, findPerson, fmtShortDate, todayISO } from '../model/logic';
import { sprintAt, sprintByNumber, sprintStats, workDone, type Sprint as SprintT } from '../model/sprints';
import { TIME_BUCKETS } from '../model/types';
import { useNav } from '../nav';
import { useNow } from './Notifications';
import { SprintPlanner } from './SprintPlanner';
import { PickupBin } from './PickupBin';

const day = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric' });
const h = (n: number) => `${Math.round(n * 10) / 10}h`;
const BURN: Series[] = [
  { key: 'remaining', label: 'Work left', color: 'var(--accent)' },
  { key: 'scope', label: 'Total planned (jumps = added mid-sprint)', color: 'var(--b-maintenance)' },
  { key: 'ideal', label: 'On pace', color: 'var(--chart-gray)' },
];
const FLOW: Series[] = [
  { key: 'inSupport', label: 'New support tickets', color: 'var(--b-support)' },
  { key: 'inMaint', label: 'New maintenance', color: 'var(--b-maintenance)' },
  { key: 'closed', label: 'Closed', color: 'var(--success)' },
];

export const fmtSprintDates = (s: SprintT) => `${fmtShortDate(todayISO(s.start))} – ${fmtShortDate(s.to)}`;

export function Sprint() {
  const { state, role, commit, readOnly } = useHub();
  const { param, go } = useNav();
  const now = useNow(5 * 60_000);
  const cfg = state.config;
  const current = sprintAt(cfg, now);
  const n = param && /^\d+$/.test(param) ? Number(param) : current.n;
  const st = useMemo(() => sprintStats(state, n, now), [state, n, now]);
  const s = st.sprint;
  const manager = role === 'manager' && !readOnly;
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : 'Unassigned');
  const isPast = now > s.end;
  const isFuture = now < s.start;
  const onCall = currentDispatch(cfg, s.from)?.analyst;
  const dayNo = st.burn.filter((b) => b.remaining !== null).length;
  const creepPct = st.committedHours ? Math.round((st.addedHours / st.committedHours) * 100) : 0;
  const lastBurn = [...st.burn].reverse().find((b) => b.remaining !== null);
  const behind = !!lastBurn && !isFuture && lastBurn.remaining! > lastBurn.ideal + Math.max(4, st.committedHours * 0.1);

  const carryAll = async () => {
    if (!st.carried.length) return;
    if (await commit(st.carried.map((i) => ({ type: 'sprint.plan' as const, item: i.id, data: { n: current.n } }))))
      toast(`${st.carried.length} unfinished item${st.carried.length === 1 ? '' : 's'} moved to Sprint ${current.no}.`);
  };

  const doneNow = workDone;
  const flowIn = st.flow.reduce((t, f) => t + f.inSupport + f.inMaint, 0);
  const flowOut = st.flow.reduce((t, f) => t + f.closed, 0);

  return (
    <div className="page sprint-page">
      <div className="page-head">
        <div className="grow">
          <div className="eyebrow">{s.theme} theme · {fmtSprintDates(s)}{onCall ? ` · ${name(onCall)} on support` : ''}</div>
          <h1>Sprint {s.no} · {s.name}</h1>
          <div className="sub">
            {isFuture
              ? 'Coming up. Plan project work into it: each person’s hours are worked out from their level, support days and time off.'
              : isPast
                ? `Finished. ${h(st.doneHours)} of ${h(st.committedHours + st.addedHours)} planned got done${st.carried.length ? `; ${st.carried.length} item${st.carried.length === 1 ? '' : 's'} didn’t` : ''}.`
                : `Day ${dayNo} of ${st.burn.length}. ${behind ? 'Behind pace: more work left than the line says there should be.' : 'On pace.'}`}
          </div>
        </div>
        <div className="row sprint-nav">
          <button className="btn sm" onClick={() => go('sprint', String(n - 1))} aria-label="Previous sprint">← {n - 1}</button>
          {n !== current.n && <button className="btn sm" onClick={() => go('sprint')}>This sprint</button>}
          <button className="btn sm" onClick={() => go('sprint', String(n + 1))} aria-label="Next sprint">{n + 1} →</button>
        </div>
      </div>

      <div className="mw-tiles tr-tiles" data-testid="sprint-tiles">
        <div className="mw-tile static">
          <span className="t">Planned at the start</span>
          <span className="n">{h(st.committedHours)}</span>
          <span className="d">{st.committed.length} item{st.committed.length === 1 ? '' : 's'} of project work</span>
        </div>
        <div className={`mw-tile static ${creepPct >= 20 ? 'warn' : ''}`}>
          <span className="t">Added mid-sprint</span>
          <span className="n">{h(st.addedHours)}</span>
          <span className="d">{st.added.length} item{st.added.length === 1 ? '' : 's'}{st.committedHours ? ` · ${creepPct}% scope creep` : ''}</span>
        </div>
        <div className="mw-tile static good">
          <span className="t">Done</span>
          <span className="n">{h(st.doneHours)}</span>
          <span className="d">{st.items.filter(doneNow).length} item{st.items.filter(doneNow).length === 1 ? '' : 's'} finished{st.loggedHours ? ` · ${h(st.loggedHours)} logged` : ''}</span>
        </div>
        <div className={`mw-tile static ${behind ? 'bad' : ''}`}>
          <span className="t">Left</span>
          <span className="n">{h(st.remainingHours)}</span>
          <span className="d">{behind ? 'behind pace' : isFuture ? 'not started' : 'on pace'}</span>
        </div>
        <div className="mw-tile static">
          <span className="t">Support & maintenance</span>
          <span className="n">{flowIn} in</span>
          <span className="d">{flowOut} closed this sprint · measured, not planned</span>
        </div>
      </div>

      <div className="sprint-grid">
        <ChartCard
          title="Burndown"
          sub="Hours of planned project work left at the end of each workday. Time logged on an item counts as progress (up to its estimate), so the line moves before items finish. It should reach zero by the last day; a jump up is work added after the sprint started."
          legend={BURN}
          wide
          table={{ head: ['Day', 'Work left', 'Total planned', 'On pace'], rows: st.burn.map((b) => [day(b.day), b.remaining ?? '—', b.scope, b.ideal]) }}
        >
          {st.items.length ? (
            <LineChart
              label="Burndown"
              unit="h"
              labels={st.burn.map((b) => day(b.day))}
              tips={st.burn.map((b) => day(b.day))}
              nowIndex={isPast || isFuture ? undefined : dayNo - 1}
              // Drawn last so "work left" sits on top where it meets the planned line.
              series={[
                { ...BURN[2], values: st.burn.map((b) => b.ideal), dashed: true },
                { ...BURN[1], values: st.burn.map((b) => b.scope) },
                { ...BURN[0], values: st.burn.map((b) => b.remaining) },
              ]}
            />
          ) : (
            <div className="mw-empty muted">Nothing planned into this sprint yet.{manager ? ' Plan it below: drag work onto a person, or try Suggest a plan.' : ''}</div>
          )}
        </ChartCard>

        <section className="panel mw-panel sprint-people" aria-labelledby="sp-people-h">
          <h2 id="sp-people-h">Who has room</h2>
          <div className="small muted">Project hours this sprint (level, support days and time off) against the project work planned for them.</div>
          <ul className="sp-people">
            {st.people.map((p) => {
              const over = p.planned > p.available + 0.05;
              const pct = p.available ? Math.min(100, (p.planned / p.available) * 100) : p.planned ? 100 : 0;
              const topTime = TIME_BUCKETS.map((b) => [b.label, p.logged[b.key] ?? 0] as const).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
              return (
                <li key={p.user} className={over ? 'over' : ''}>
                  <div className="sp-name"><strong>{name(p.user)}</strong>{p.supportDays > 0 && <span className="chip warn">{p.supportDays}d on support</span>}{p.offDays > 0 && <span className="chip src">{p.offDays}d off</span>}</div>
                  <div className="sp-bar" role="meter" aria-valuemin={0} aria-valuemax={p.available} aria-valuenow={p.planned} aria-label={`${name(p.user)}: ${h(p.planned)} planned of ${h(p.available)}`}>
                    <span style={{ width: `${pct}%` }} />
                  </div>
                  <div className="small">
                    <span className={over ? 'danger-text' : ''}>{h(p.planned)} planned of {h(p.available)}</span>
                    {over ? ' · over by ' + h(p.planned - p.available) : p.available - p.planned >= 2 ? ` · room for ${h(p.available - p.planned)}` : ''}
                    {p.done > 0 && <span className="muted"> · {h(p.done)} done</span>}
                  </div>
                  {topTime.length > 0 && <div className="small muted">Time logged: {topTime.slice(0, 3).map(([l, v]) => `${l} ${h(v)}`).join(' · ')}</div>}
                </li>
              );
            })}
          </ul>
        </section>

        <ChartCard
          title="Support & maintenance flow"
          sub={`Tickets that came in and got closed each workday. ${flowIn} in, ${flowOut} closed${flowIn > flowOut ? ': the queue grew' : flowOut > flowIn ? ': the queue shrank' : ''}.`}
          legend={FLOW}
          table={{ head: ['Day', 'New support', 'New maintenance', 'Closed'], rows: st.flow.map((f) => [day(f.day), f.inSupport, f.inMaint, f.closed]) }}
        >
          <GroupedColumns label="Support and maintenance flow" series={FLOW} data={st.flow.map((f) => ({ label: day(f.day), tip: day(f.day), values: { inSupport: f.inSupport, inMaint: f.inMaint, closed: f.closed } }))} />
        </ChartCard>
      </div>

      {manager && isPast && st.carried.length > 0 && (
        <div className="banner warn row wrap"><span className="grow">{st.carried.length} planned item{st.carried.length === 1 ? '' : 's'} didn’t get done.</span><button className="btn sm" onClick={carryAll}>Move {st.carried.length} unfinished to Sprint {current.no}</button></div>
      )}
      {role !== 'manager' && !isPast && n <= current.n + 1 && <PickupBin n={n} label={n === current.n ? 'this sprint' : `Sprint ${sprintByNumber(state.config, n).no}`} />}
      <SprintPlanner st={st} n={n} isPast={isPast} isFuture={isFuture} />
    </div>
  );
}

/** "Sprint 51 · Cortado · ends Dec 14" chip for headers. */
export function SprintChip() {
  const { state } = useHub();
  const { go } = useNav();
  const now = useNow(10 * 60_000);
  const s = sprintByNumber(state.config, sprintAt(state.config, now).n);
  return (
    <button className="chip src sprint-chip" onClick={() => go('sprint')} title={`${s.theme} theme · ${fmtSprintDates(s)}`}>
      <Icon name="target" size={14} /> Sprint {s.no} · {s.name} · ends {fmtShortDate(s.to)}
    </button>
  );
}
