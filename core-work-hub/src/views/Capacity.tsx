// Capacity: when the team has room for project work, sprint by sprint, and a planner for fitting a new project in.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { ChartCard, StackedColumns, type Series } from '../components/charts';
import { Icon, toast } from '../components/ui';
import { addDays, findPerson, fmtShortDate } from '../model/logic';
import { capacityForecast, fitProject, systemPeople, type CapCell } from '../model/capacity';
import { sprintLabel } from '../model/sprints';
import { fmtSprintDates } from './Sprint';
import { useNow } from './Notifications';

const h = (n: number) => `${Math.round(n * 10) / 10}h`;
const PARTS: Series[] = [
  { key: 'planned', label: 'Planned into the sprint', color: 'var(--accent)' },
  { key: 'queued', label: 'Project work they already own', color: 'var(--b-project)' },
  { key: 'routineOver', label: 'Routine work past maintenance time', color: 'var(--b-maintenance)' },
  { key: 'free', label: 'Free', color: 'var(--chart-gray)' },
];
const SIZES = [
  { label: 'Small', hours: 20 },
  { label: 'Medium', hours: 40 },
  { label: 'Large', hours: 80 },
  { label: 'Extra large', hours: 160 },
];

function cellTip(c: CapCell, name: string) {
  return [
    `${name}: ${h(c.available)} of project time`,
    c.supportDays ? `${c.supportDays} day${c.supportDays === 1 ? '' : 's'} on support` : '',
    c.offDays ? `${c.offDays} day${c.offDays === 1 ? '' : 's'} off` : '',
    c.planned ? `${h(c.planned)} planned into the sprint` : '',
    c.queued ? `${h(c.queued)} of project work they own` : '',
    c.routine ? `${h(c.routine)} routine work${c.routineOver ? ` (${h(c.routineOver)} past maintenance time)` : ' (fits in maintenance time)'}` : '',
    c.over ? `Over by ${h(c.over)}` : `${h(c.free)} free`,
  ].filter(Boolean).join('\n');
}

export function Capacity() {
  const { state } = useHub();
  const now = useNow(10 * 60_000);
  const cfg = state.config;
  const [wide, setWide] = useState(false);
  const f = useMemo(() => capacityForecast(state, now, 12), [state, now]);
  const shown = wide ? f.sprints.length : 6;
  const name = (u: string) => findPerson(cfg, u)?.name ?? u;
  const sum = (k: number, key: keyof CapCell) => f.cells.reduce((t, row) => t + (row[k][key] as number), 0);
  const nextFree = sum(0, 'free');
  const windowFree = f.sprints.slice(0, 6).reduce((t, _, k) => t + sum(k, 'free'), 0);
  const spill = Object.values(f.spill).reduce((t, x) => t + x, 0);

  // Planner
  const [title, setTitle] = useState('');
  const [hours, setHours] = useState(40);
  const [startN, setStartN] = useState(f.sprints[0].n);
  const [system, setSystem] = useState('');
  // The team, not the manager, by default (tick Nick in if you'll take some of it).
  const team = f.users.filter((u) => findPerson(cfg, u)?.role !== 'manager');
  const [people, setPeople] = useState<string[]>(team);
  const [share, setShare] = useState(0.75);
  const plan = useMemo(() => fitProject(f, hours, startN, people, share), [f, hours, startN, people, share]);
  const pickSystem = (id: string) => {
    setSystem(id);
    const owners = id ? systemPeople(state, id).filter((u) => f.users.includes(u)) : [];
    setPeople(owners.length ? owners : team);
  };
  const bySprint = f.sprints.filter((s) => plan.take.some((t) => t.sprint === s.n));
  const summary = () => {
    const lines = [
      `${title.trim() || 'New project'}: about ${h(hours)}, starting no earlier than ${sprintLabel(plan.start)} (${fmtSprintDates(plan.start)}).`,
      plan.finish ? `Fits by the end of ${sprintLabel(plan.finish)} (${fmtShortDate(plan.finish.to)}), using up to ${Math.round(share * 100)}% of people's free project time.` : `Doesn't fit in the next ${f.sprints.length} sprints: ${h(plan.short)} short.`,
      ...bySprint.map((s) => `${sprintLabel(s)}: ${plan.take.filter((t) => t.sprint === s.n).map((t) => `${name(t.user)} ${h(t.hours)}`).join(', ')}`),
    ];
    return lines.join('\n');
  };

  return (
    <div className="page cap-page">
      <div className="page-head">
        <div className="grow">
          <h1>Capacity</h1>
          <div className="sub">When the team has room for project work, sprint by sprint. Support weeks, time off, work planned into sprints, project work people already own and routine work come off first; what’s left is free.</div>
        </div>
      </div>

      <div className="mw-tiles cap-tiles">
        <div className="mw-tile static"><div className="t">Free this sprint</div><div className="n">{h(nextFree)}</div><div className="d">{sprintLabel(f.sprints[0])}, rest of it</div></div>
        <div className="mw-tile static"><div className="t">Free, next 6 sprints</div><div className="n">{h(windowFree)}</div><div className="d">through {fmtShortDate(f.sprints[5].to)}</div></div>
        <div className={`mw-tile static ${spill ? 'warn' : ''}`}><div className="t">Owned work with no room</div><div className="n">{h(spill)}</div><div className="d">{spill ? 'doesn’t fit in 12 sprints' : 'everything owned fits'}</div></div>
        <div className="mw-tile static"><div className="t">Projects with no owner</div><div className="n">{f.unowned.length}</div><div className="d">not counted against anyone</div></div>
      </div>

      <ChartCard
        wide
        title="Team project hours by sprint"
        sub="What each sprint’s project time is already spoken for, and what’s free. Hover a column for the numbers."
        legend={PARTS}
        action={<button className="btn sm ghost" onClick={() => setWide(!wide)}>{wide ? 'Show 6 sprints' : 'Show 12 sprints'}</button>}
        table={{ head: ['Sprint', 'Dates', ...PARTS.map((p) => p.label), 'Project time'], rows: f.sprints.slice(0, shown).map((s, k) => [sprintLabel(s), fmtSprintDates(s), ...PARTS.map((p) => Math.round(sum(k, p.key as keyof CapCell) * 10) / 10), Math.round(sum(k, 'available') * 10) / 10]) }}
      >
        <StackedColumns
          label="Team project hours by sprint"
          series={PARTS}
          height={240}
          cols={f.sprints.slice(0, shown).map((s, k) => ({ label: `${s.n}`, total: Math.round(PARTS.reduce((t, p) => t + sum(k, p.key as keyof CapCell), 0)), parts: PARTS.map((p) => ({ key: p.key, value: Math.round(sum(k, p.key as keyof CapCell)) })) }))}
        />
      </ChartCard>

      <section className="panel mw-panel" aria-labelledby="cap-who-h">
        <div className="mw-panel-head wrap"><h2 id="cap-who-h">Who has room, when</h2><span className="small muted">Free project hours per sprint. Darker means more room.</span></div>
        <div className="table-wrap">
          <table className="table cap-table">
            <thead>
              <tr>
                <th>Person</th>
                {f.sprints.slice(0, shown).map((s) => <th key={s.n} className="cap-sp"><div>{s.n} · {s.name}</div><div className="small muted">{fmtShortDate(addDays(s.from, -1))}</div></th>)}
              </tr>
            </thead>
            <tbody>
              {f.users.map((u, ui) => (
                <tr key={u}>
                  <th scope="row">{name(u)}{f.spill[u] ? <div className="small danger-text">{h(f.spill[u])} owned, no room</div> : null}</th>
                  {f.cells[ui].slice(0, shown).map((c) => {
                    const lvl = c.over ? 'over' : c.free <= 0 ? 0 : Math.min(4, Math.ceil(c.free / 7));
                    return (
                      <td key={c.sprint} className={`cap-cell l${lvl}`} title={cellTip(c, name(u))} tabIndex={0} aria-label={cellTip(c, name(u)).replace(/\n/g, '. ')}>
                        <strong>{c.over ? `−${h(c.over)}` : h(c.free)}</strong>
                        <div className="cap-tags">
                          {c.supportDays > 0 && <span className="chip warn">Support</span>}
                          {c.offDays > 0 && <span className="chip">{c.offDays}d off</span>}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="small muted">Red means booked past their project time. Owned project work without a sprint fills the earliest room first, in rank order. Items without an effort count as 6h.</div>
      </section>

      <section className="panel mw-panel cap-plan" aria-labelledby="cap-plan-h" data-testid="cap-plan">
        <div className="mw-panel-head"><h2 id="cap-plan-h">Fit a project in</h2><span className="small muted">Try a size and a start, see when it could be done and who it would lean on. Nothing is saved.</span></div>
        <div className="cap-form">
          <label className="field grow cap-name"><span>Project</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. New core firewall" /></label>
          <label className="field"><span>About how many hours</span><input className="input" type="number" min={1} max={2000} value={hours} onChange={(e) => setHours(Math.max(1, Number(e.target.value) || 1))} style={{ width: 110 }} /></label>
          <div className="field"><span>Or a size</span><div className="row wrap" style={{ gap: 6 }}>{SIZES.map((z) => <button key={z.label} className={`btn sm ${hours === z.hours ? 'primary' : ''}`} onClick={() => setHours(z.hours)}>{z.label} · {z.hours}h</button>)}</div></div>
          <label className="field"><span>Start no earlier than</span>
            <select className="input" value={startN} onChange={(e) => setStartN(Number(e.target.value))}>
              {f.sprints.map((s) => <option key={s.n} value={s.n}>{sprintLabel(s)} · {fmtShortDate(addDays(s.from, -1))}</option>)}
            </select>
          </label>
          <label className="field"><span>System (picks its owners)</span>
            <select className="input" value={system} onChange={(e) => pickSystem(e.target.value)}>
              <option value="">Any — whole team</option>
              {cfg.systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="field"><span>Use up to</span>
            <select className="input" value={share} onChange={(e) => setShare(Number(e.target.value))}>
              <option value={0.5}>50% of free time</option><option value={0.75}>75% of free time</option><option value={1}>All free time</option>
            </select>
          </label>
        </div>
        <fieldset className="cap-people"><legend className="small muted">Who can work on it</legend>
          {f.users.map((u) => (
            <label key={u} className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={people.includes(u)} onChange={(e) => setPeople(e.target.checked ? [...people, u] : people.filter((x) => x !== u))} /> {name(u)}
            </label>
          ))}
        </fieldset>
        <div className={`cap-answer ${plan.finish ? 'ok' : 'bad'}`} role="status">
          <Icon name={plan.finish ? 'check' : 'clock'} size={18} />
          {plan.finish ? (
            <span><strong>Fits by the end of {sprintLabel(plan.finish)}</strong> ({fmtShortDate(plan.finish.to)}){plan.finish.n === plan.start.n ? ', inside the first sprint' : `, ${plan.finish.n - plan.start.n + 1} sprints`}.</span>
          ) : (
            <span><strong>Doesn’t fit in the next {f.sprints.length} sprints</strong>: {h(plan.short)} short. Add people, use more of their free time, or take something else off the plate.</span>
          )}
        </div>
        {bySprint.length > 0 && (
          <ul className="cap-take">
            {bySprint.map((s) => (
              <li key={s.n}><strong>{sprintLabel(s)}</strong> <span className="small muted">{fmtSprintDates(s)}</span>
                <span className="cap-who">{plan.take.filter((t) => t.sprint === s.n).map((t) => <span key={t.user} className="chip">{name(t.user)} {h(t.hours)}</span>)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="row"><button className="btn sm" onClick={() => { void navigator.clipboard?.writeText(summary()).then(() => toast('Copied. Paste it into an email or Teams.'), () => toast('Couldn’t copy here.')); }}>Copy summary</button></div>
      </section>
    </div>
  );
}
