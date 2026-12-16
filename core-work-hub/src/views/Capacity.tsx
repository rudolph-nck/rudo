// Capacity: when the team has room for project work, sprint by sprint, and a planner for fitting a new project in.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { ChartCard, StackedColumns, type Series } from '../components/charts';
import { Icon, toast } from '../components/ui';
import { addDays, findPerson, fmtShortDate } from '../model/logic';
import { capacityForecast, commitmentProgress, fitProject, systemPeople, type CapCell, type CommitStatus } from '../model/capacity';
import { sprintLabel } from '../model/sprints';
import { fmtSprintDates } from './Sprint';
import { useNow } from './Notifications';

const h = (n: number) => `${Math.round(n * 10) / 10}h`;
const PARTS: Series[] = [
  { key: 'planned', label: 'Planned into the sprint', color: 'var(--accent)' },
  { key: 'committed', label: 'Promised to a commitment', color: 'var(--b-support)' },
  { key: 'queued', label: 'Project work they already own', color: 'var(--b-project)' },
  { key: 'reserve', label: 'Held back for unplanned work', color: 'var(--warn)' },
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
    c.committed ? `${h(c.committed)} promised to commitments` : '',
    c.reserve ? `${h(c.reserve)} held back for unplanned work` : '',
    c.queued ? `${h(c.queued)} of project work they own` : '',
    c.routine ? `${h(c.routine)} routine work${c.routineOver ? ` (${h(c.routineOver)} past maintenance time)` : ' (fits in maintenance time)'}` : '',
    c.over ? `Over by ${h(c.over)}` : `${h(c.free)} free`,
  ].filter(Boolean).join('\n');
}

const STATUS: Record<CommitStatus, [string, string]> = {
  'on-track': ['On track', 'ok'],
  'not-started': ['Not started', 'src'],
  'at-risk': ['At risk', 'warn'],
  slipping: ['Slipping', 'bad'],
  done: ['Done', 'ok'],
};

export function Capacity() {
  const { state, role, readOnly, commit } = useHub();
  const { openItem } = useUi();
  const canCommit = role === 'manager' && !readOnly;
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
  // A project goes to one or two named people, not spread thin across the team. Default: whoever has the most
  // free project time from the start sprint on (not the manager).
  const team = f.users.filter((u) => findPerson(cfg, u)?.role !== 'manager');
  const roomFrom = (u: string, n: number) => { const ui = f.users.indexOf(u); return f.sprints.reduce((t, s, k) => t + (s.n >= n ? f.cells[ui][k].free : 0), 0); };
  const byRoom = (n: number, among: string[]) => [...among].sort((a, b) => roomFrom(b, n) - roomFrom(a, n));
  const [lead, setLead] = useState<string>(() => byRoom(f.sprints[0].n, team)[0] ?? f.users[0]);
  const [second, setSecond] = useState<string>('');
  const people = useMemo(() => [lead, second].filter((u, k, a) => u && a.indexOf(u) === k), [lead, second]);
  const [share, setShare] = useState(0.75);
  const plan = useMemo(() => fitProject(f, hours, startN, people, share), [f, hours, startN, people, share]);
  const pickSystem = (id: string) => {
    setSystem(id);
    const owners = id ? systemPeople(state, id).filter((u) => f.users.includes(u)) : [];
    const pick = owners.length ? owners : byRoom(startN, team);
    setLead(pick[0] ?? lead);
    setSecond(owners.length > 1 ? owners[1] : '');
  };
  const [linkItem, setLinkItem] = useState('');
  const projectItems = useMemo(() => [...state.items.values()].filter((i) => !i.stale && i.bucket === 'Project' && !i.parent_id && i.column !== 'Done').sort((a, b) => a.title.localeCompare(b.title)), [state.items]);
  const save = () => {
    if (!people.length) return;
    void commit([{ type: 'config.commitment', data: { id: `c${Date.now().toString(36)}`, title: title.trim() || 'New project', hours, owners: people, startN: plan.start.n, ...(plan.finish ? { finishN: plan.finish.n } : {}), take: plan.take, ...(linkItem ? { item: linkItem } : {}) } }]).then(() => toast('Saved as a commitment. Its hours are now spoken for.'));
  };
  const commitments = (cfg.commitments ?? []).map((c) => ({ c, p: commitmentProgress(state, f, c, now) }));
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
        <div className="small cap-reserve" data-testid="cap-reserve">
          <strong>Held back for unplanned work:</strong>{' '}
          {f.users.map((u) => f.reserve[u]).every((r) => r.days < 8)
            ? 'nothing yet. Once people have logged time for a couple of weeks, the hub holds back the project time support and interruptions usually take.'
            : f.users.filter((u) => f.reserve[u].perDay > 0).map((u) => `${name(u)} ${h(f.reserve[u].perDay)} a day (logs about ${h(f.reserve[u].actual ?? 0)} of ${h(f.reserve[u].planned)} project time)`).join(' · ') || 'nobody: people are getting the project time they’re planned for.'}
        </div>
      </section>

      <section className="panel mw-panel cap-plan" aria-labelledby="cap-plan-h" data-testid="cap-plan">
        <div className="mw-panel-head"><h2 id="cap-plan-h">Fit a project in</h2><span className="small muted">Try a size, a start and one or two owners, and see when it could be done. Save it as a commitment to hold those hours and track it.</span></div>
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
        <div className="cap-form cap-owners">
          <label className="field"><span>Lead</span>
            <select className="input" value={lead} onChange={(e) => { setLead(e.target.value); if (e.target.value === second) setSecond(''); }}>
              {f.users.map((u) => <option key={u} value={u}>{name(u)} · {h(roomFrom(u, startN))} free</option>)}
            </select>
          </label>
          <label className="field"><span>Second person (optional)</span>
            <select className="input" value={second} onChange={(e) => setSecond(e.target.value)}>
              <option value="">Nobody: lead only</option>
              {f.users.filter((u) => u !== lead).map((u) => <option key={u} value={u}>{name(u)} · {h(roomFrom(u, startN))} free</option>)}
            </select>
          </label>
          {canCommit && (
            <label className="field grow"><span>Project item (optional, tracks progress)</span>
              <select className="input" value={linkItem} onChange={(e) => setLinkItem(e.target.value)}>
                <option value="">Not on the board yet</option>
                {projectItems.map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}
              </select>
            </label>
          )}
        </div>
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
        <div className="row" style={{ gap: 8 }}>
          {canCommit && <button className="btn sm primary" onClick={save} disabled={!people.length}>Save as a commitment</button>}
          <button className="btn sm" onClick={() => { void navigator.clipboard?.writeText(summary()).then(() => toast('Copied. Paste it into an email or Teams.'), () => toast('Couldn’t copy here.')); }}>Copy summary</button>
        </div>
      </section>

      <section className="panel mw-panel" aria-labelledby="cap-commit-h" data-testid="commitments">
        <div className="mw-panel-head wrap"><h2 id="cap-commit-h">Commitments</h2><span className="small muted">Projects promised by a sprint. Progress is time logged on the project item and its tasks (or finished tasks’ estimates) against what the plan expected by today.</span></div>
        {commitments.length === 0 ? (
          <div className="mw-empty muted">Nothing committed yet. Fit a project in above and save it.</div>
        ) : (
          <ul className="cap-commits">
            {commitments.map(({ c, p }) => (
              <li key={c.id} className={`cap-commit ${p.status}`}>
                <div className="grow">
                  <div className="row wrap" style={{ gap: 8 }}>
                    <strong>{c.title}</strong>
                    <span className={`chip ${STATUS[p.status][1]}`}>{STATUS[p.status][0]}</span>
                    {c.item && state.items.get(c.item) && <button className="linkish small" onClick={() => openItem(c.item!)}>Open project</button>}
                  </div>
                  <div className="small muted">
                    {h(c.hours)} · {c.owners.map(name).join(' and ')} · {c.finishN ? `by sprint ${c.finishN} (${fmtShortDate(f.sprints.find((s) => s.n === c.finishN)?.to ?? '')})` : 'didn’t fit when saved'}
                  </div>
                  <div className="small">{p.why}</div>
                  <div className="cap-bar" aria-hidden><span className="exp" style={{ width: `${Math.min(100, (p.expected / c.hours) * 100)}%` }} /><span className="done" style={{ width: `${Math.min(100, (p.done / c.hours) * 100)}%` }} /></div>
                </div>
                {canCommit && <button className="btn sm ghost" onClick={() => { if (confirm(`Remove the commitment “${c.title}”? Its hours become free again.`)) void commit([{ type: 'config.commitment', data: { ...c, deleted: true } }]); }}>Remove</button>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
