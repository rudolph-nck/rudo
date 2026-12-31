// Sprint: the team's two-week cycle (one on-call shift). The plan comes first (the planner for the manager, the
// pick-up bin for analysts); the burndown and the support and maintenance flow sit in a closed "Sprint charts" block.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { ChartCard, GroupedColumns, LineChart, type Series } from '../components/charts';
import { Icon, toast } from '../components/ui';
import { currentDispatch, findPerson, fmtShortDate, todayISO } from '../model/logic';
import { sprintAt, sprintByNumber, sprintStats, workDone, type Sprint as SprintT } from '../model/sprints';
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

  const doneCount = st.items.filter(workDone).length;
  // Where the planner puts its "Suggest a plan" button: up here with the page controls.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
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
              ? 'Coming up. Hours come from each person’s level, support days and time off.'
              : isPast
                ? `Finished. ${h(st.doneHours)} of ${h(st.committedHours + st.addedHours)} planned got done${st.carried.length ? `; ${st.carried.length} item${st.carried.length === 1 ? '' : 's'} didn’t` : ''}.`
                : `Day ${dayNo} of ${st.burn.length}. ${behind ? 'Behind pace.' : 'On pace.'}`}
          </div>
        </div>
        <div className="row sprint-nav">
          <span ref={setSlot} className="sprint-head-slot" />
          <button className="btn sm" onClick={() => go('sprint', String(n - 1))} aria-label="Previous sprint">← {n - 1}</button>
          {n !== current.n && <button className="btn sm" onClick={() => go('sprint')}>This sprint</button>}
          <button className="btn sm" onClick={() => go('sprint', String(n + 1))} aria-label="Next sprint">{n + 1} →</button>
        </div>
      </div>

      <div className="mw-tiles compact sprint-tiles" data-testid="sprint-tiles">
        <div className={`mw-tile static ${behind ? 'bad' : ''}`}>
          <span className="t">Left</span>
          <span className="n">{h(st.remainingHours)}</span>
          <span className="d">{behind ? 'behind pace' : isFuture ? 'not started' : 'on pace'}</span>
        </div>
        <div className="mw-tile static good">
          <span className="t">Done</span>
          <span className="n">{h(st.doneHours)}</span>
          <span className="d">{doneCount} item{doneCount === 1 ? '' : 's'} finished{st.loggedHours ? ` · ${h(st.loggedHours)} logged` : ''}</span>
        </div>
        <div className={`mw-tile static ${creepPct >= 20 ? 'warn' : ''}`} title="Project work planned at the start of the sprint, and what was added after it started">
          <span className="t">Planned</span>
          <span className="n">{h(st.committedHours + st.addedHours)}</span>
          <span className="d">{h(st.committedHours)} at the start · {h(st.addedHours)} added mid-sprint{st.committedHours && st.addedHours ? ` (${creepPct}%)` : ''}</span>
        </div>
      </div>

      {manager && isPast && st.carried.length > 0 && (
        <div className="banner warn row wrap"><span className="grow">{st.carried.length} planned item{st.carried.length === 1 ? '' : 's'} didn’t get done.</span><button className="btn sm" onClick={carryAll}>Move {st.carried.length} unfinished to Sprint {current.no}</button></div>
      )}
      {role !== 'manager' && !isPast && n <= current.n + 1 && <PickupBin n={n} label={n === current.n ? 'this sprint' : `Sprint ${sprintByNumber(state.config, n).no}`} />}
      <SprintPlanner st={st} n={n} isPast={isPast} isFuture={isFuture} actionSlot={slot} />

      <details className="ov-more sprint-charts" data-testid="sprint-charts">
        <summary><strong>Sprint charts</strong><span className="small muted">Burndown · support and maintenance flow</span></summary>
        <div className="sprint-grid">
          <ChartCard
            title="Burndown"
            sub="Hours of planned project work left each workday. A jump up is work added after the sprint started."
            legend={BURN}
            table={{ head: ['Day', 'Work left', 'Total planned', 'On pace'], rows: st.burn.map((b) => [day(b.day), b.remaining ?? '—', b.scope, b.ideal]) }}
          >
            {st.items.length ? (
              <LineChart
                label="Burndown"
                unit="h"
                height={180}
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
              <div className="mw-empty muted">Nothing planned into this sprint yet.</div>
            )}
          </ChartCard>

          <ChartCard
            title="Support & maintenance flow"
            sub={`Tickets in and closed each workday: ${flowIn} in, ${flowOut} closed${flowIn > flowOut ? ' (the queue grew)' : flowOut > flowIn ? ' (the queue shrank)' : ''}.`}
            legend={FLOW}
            table={{ head: ['Day', 'New support', 'New maintenance', 'Closed'], rows: st.flow.map((f) => [day(f.day), f.inSupport, f.inMaint, f.closed]) }}
          >
            <GroupedColumns label="Support and maintenance flow" height={180} series={FLOW} data={st.flow.map((f) => ({ label: day(f.day), tip: day(f.day), values: { inSupport: f.inSupport, inMaint: f.inMaint, closed: f.closed } }))} />
          </ChartCard>
        </div>
      </details>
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
