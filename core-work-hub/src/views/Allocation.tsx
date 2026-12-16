// Allocation: who is carrying what, in Service Desk and Wrike, against what each person should handle. Open a person
// to see their work by platform and move it: reassign (in Service Desk too when connected; Wrike assignees change in
// Wrike), decide on rolled-over work, split what's too big. Only the team uses the hub, so every change lands back in
// the platform everyone else watches.
import { Fragment, useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { useUi } from '../components/actions';
import { useSdAssign } from '../components/ServiceDesk';
import { Avatar, PriorityChip, SourceBadge, toast } from '../components/ui';
import { Meter } from '../components/charts';
import { allocation, FLAG_LABEL, type Load, type PersonAlloc, type Plat } from '../model/allocation';
import { findPerson } from '../model/logic';
import { planHours, sprintTitle } from '../model/sprints';
import type { NewEvent, WorkItem } from '../model/types';
import { useNow } from './Notifications';

const PLAT_LABEL: Record<Plat, string> = { SD: 'Service Desk', Wrike: 'Wrike', Hub: 'Hub only' };
const h = (n: number) => `${Math.round(n * 10) / 10}h`;

export function Allocation() {
  const { state, commit, readOnly, grader } = useHub();
  const { go } = useNav();
  const { openItem, openRollover, openSplit } = useUi();
  const sdAssign = useSdAssign();
  const now = useNow(5 * 60_000);
  const A = useMemo(() => allocation(state, now), [state, now]);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cfg = state.config;
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : 'Nobody');
  const people = cfg.people.filter((p) => p.role === 'analyst' || p.works);

  /** Give work to someone, in its platform too: Service Desk via the API, Wrike only in Wrike (the sync brings it back). */
  const reassign = async (i: WorkItem, to: string) => {
    if (!to || to === i.owner) return;
    const root = i.parent_id ? state.items.get(i.parent_id) ?? i : i;
    if ((i.source === 'Wrike' || i.wrikeTask) && i.ownerFromSource) return toast(`Wrike assigns “${i.title}”. Change the assignee in Wrike; the next sync shows it here.`);
    setBusy(true);
    const sd = i.source === 'SD' ? await sdAssign(i, to, { reassign: true }) : 'skipped';
    if (i.source === 'SD' && i.ownerFromSource && sd !== 'done') { setBusy(false); return toast(`Service Desk has ${name(i.owner)} as technician: change it there${sd !== 'skipped' ? ` (${sd})` : ''}.`); }
    const ev: NewEvent[] = [{ type: 'item.update', item: i.id, data: { owner: to, ...(sd === 'done' ? { sentToSd: true } : {}) } }];
    const ok = await commit(ev);
    setBusy(false);
    if (ok) toast(`${i.title} → ${name(to)}${sd === 'done' ? ' (Service Desk too)' : root.source === 'Wrike' && i.wrikePending ? ' (the Wrike subtask is assigned when the sync creates it)' : ''}.`);
  };

  return (
    <div className="page alloc" data-testid="allocation">
      <div className="page-head">
        <div className="grow">
          <h1>Allocation</h1>
          <div className="sub">Who is carrying what in Service Desk and Wrike, against what each person should handle. {sprintTitle(cfg, A.sprint)}.</div>
        </div>
      </div>

      <div className="lead-kpis alloc-kpis" role="list">
        <PlatKpi label="Service Desk" l={A.totals.sd} unowned={A.unowned.sd.length} />
        <PlatKpi label="Wrike" l={A.totals.wrike} unowned={A.unowned.wrike.length} />
        <div role="listitem" className="lead-kpi"><span className="n">{A.people.filter((p) => p.flags.length).length}<small className="muted"> / {A.people.length}</small></span><span className="l">People with a flag</span><span className="d">{A.people.reduce((t, p) => t + p.items.filter((r) => r.decide).length, 0)} rolled-over items need a decision</span></div>
        <button role="listitem" className="lead-kpi link" onClick={() => go('assign')}><span className="n">{A.unowned.sd.length + A.unowned.wrike.length + A.unowned.hub.length}</span><span className="l">No owner</span><span className="d">Graded work nobody owns · Assign →</span></button>
      </div>

      <section className="panel" aria-label="People">
        <div className="table-wrap">
          <table className="table alloc-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Should handle a week</th>
                <th className="num">Service Desk</th>
                <th className="num">Wrike</th>
                <th>{sprintTitle(cfg, A.sprint)}</th>
                <th className="num">Now</th>
                <th>Flags</th>
              </tr>
            </thead>
            <tbody>
              {A.people.map((p) => (
                <Fragment key={p.user}>
                  <tr className={`alloc-row ${open === p.user ? 'open' : ''}`} data-testid={`alloc-${p.user}`}>
                    <td>
                      <button className="linkish alloc-person" onClick={() => setOpen(open === p.user ? null : p.user)} aria-expanded={open === p.user}>
                        <Avatar user={p.user} config={cfg} /> <b>{p.name}</b>
                      </button>
                      <div className="small muted">{p.shouldLabel}</div>
                    </td>
                    <td className="small">Projects {h(p.should.projects)} · Tickets {h(p.should.owner_tickets + p.should.dispatch)} · Upkeep {h(p.should.maintenance + p.should.documentation)}</td>
                    <td className="num"><LoadCell l={p.sd} /></td>
                    <td className="num"><LoadCell l={p.wrike} wrike /></td>
                    <td>
                      <div className="row" style={{ gap: 6 }}><Meter value={p.sprint.planned} max={p.sprint.available} label={`${p.name}: planned of free project hours`} /><span className={`small ${p.sprint.planned > p.sprint.available + 0.05 ? 'danger-text' : 'muted'}`}>{h(p.sprint.planned)} of {h(p.sprint.available)}</span></div>
                      <div className="small muted">{p.sprint.committed ? 'Plan confirmed' : 'Not confirmed'}{p.sprint.sayDo !== undefined ? ` · last sprint ${p.sprint.sayDo}% done` : ''}</div>
                    </td>
                    <td className={`num ${p.doing > p.wipLimit ? 'danger-text' : ''}`}>{p.doing}/{p.wipLimit}</td>
                    <td>{p.flags.length ? <div className="alloc-flags">{p.flags.map((f) => <span key={f} className={`chip ${f === 'idle' || f === 'uncommitted' ? 'warn' : 'bad'}`}>{FLAG_LABEL[f]}</span>)}</div> : <span className="chip ok">Moving</span>}</td>
                  </tr>
                  {open === p.user && (
                    <tr className="alloc-detail"><td colSpan={7}><PersonWork p={p} people={people} busy={busy || readOnly} grader={grader} onOpen={openItem} onReassign={reassign} onDecide={openRollover} onSplit={openSplit} /></td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {(A.unowned.sd.length + A.unowned.wrike.length + A.unowned.hub.length > 0) && (
        <section className="panel" aria-label="No owner">
          <h2>No owner yet</h2>
          <div className="alloc-plats">
            {(['SD', 'Wrike', 'Hub'] as Plat[]).map((pl) => {
              const list = pl === 'SD' ? A.unowned.sd : pl === 'Wrike' ? A.unowned.wrike : A.unowned.hub;
              if (!list.length) return null;
              return (
                <div key={pl}>
                  <h3>{PLAT_LABEL[pl]} · {list.length}</h3>
                  <ul className="alloc-list">
                    {list.slice(0, 12).map((i) => (
                      <li key={i.id}>
                        <PriorityChip p={i.priority} /> <SourceBadge item={i} /> <button className="linkish" onClick={() => openItem(i.id)}>{i.title}</button>
                        {grader && !readOnly && <AssignTo people={people} value="" onPick={(u) => void reassign(i, u)} label={`Assign ${i.title}`} />}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}
      <p className="small muted">Should handle: each person’s weekly split by level (or their support week), from Settings. Service Desk and Wrike: open work they own, in hours by size; “past” is past the priority’s target, “quiet” is no activity for 14+ days. Split tasks of a Wrike item count as Wrike.</p>
    </div>
  );
}

function PlatKpi({ label, l, unowned }: { label: string; l: Load; unowned: number }) {
  return (
    <div role="listitem" className="lead-kpi">
      <span className="n">{l.count}</span>
      <span className="l">{label} open</span>
      <span className="d">{h(l.hours)} · {l.past} past target · {l.quiet} quiet · {unowned} no owner</span>
    </div>
  );
}

function LoadCell({ l, wrike }: { l: Load; wrike?: boolean }) {
  if (!l.count) return <span className="muted">–</span>;
  return (
    <div className="alloc-load">
      <b>{l.count}</b> <span className="muted small">· {h(l.hours)}</span>
      <div className="small">
        {l.past > 0 && <span className="danger-text">{l.past} past · </span>}
        {l.quiet > 0 && <span className="warn-text">{l.quiet} quiet · </span>}
        {wrike ? <span className="muted">{l.inSprint} in sprint{l.overdue ? ` · ${l.overdue} overdue` : ''}</span> : <span className="muted">{l.waiting} waiting</span>}
      </div>
    </div>
  );
}

function AssignTo({ people, value, onPick, label }: { people: { username: string; name: string }[]; value: string; onPick: (u: string) => void; label: string }) {
  return (
    <select className="input sm" value={value} onChange={(e) => onPick(e.target.value)} aria-label={label}>
      <option value="">{value ? 'Reassign…' : 'Assign to…'}</option>
      {people.filter((p) => p.username !== value).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
    </select>
  );
}

function PersonWork({ p, people, busy, grader, onOpen, onReassign, onDecide, onSplit }: { p: PersonAlloc; people: { username: string; name: string }[]; busy: boolean; grader: boolean; onOpen: (id: string) => void; onReassign: (i: WorkItem, to: string) => void; onDecide: (i: WorkItem) => void; onSplit: (i: WorkItem) => void }) {
  return (
    <div className="alloc-plats" data-testid="alloc-detail">
      {(['SD', 'Wrike', 'Hub'] as Plat[]).map((pl) => {
        const rows = p.items.filter((r) => r.plat === pl);
        if (!rows.length) return null;
        return (
          <div key={pl}>
            <h3>{PLAT_LABEL[pl]} · {rows.length}</h3>
            <ul className="alloc-list">
              {rows.map((r) => (
                <li key={r.item.id} className={r.decide ? 'decide' : ''}>
                  <div className="grow">
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <PriorityChip p={r.item.priority} /><SourceBadge item={r.item} />
                      <button className="linkish" onClick={() => onOpen(r.item.id)}>{r.item.title}</button>
                    </div>
                    <div className="small muted">
                      {r.item.backlog ? 'Project backlog' : r.item.column} · {r.age}d old{r.idle >= 14 && r.item.column !== 'Waiting' ? <span className="warn-text"> · quiet {r.idle}d</span> : ''}
                      {r.past ? <span className="danger-text"> · past target</span> : ''}{r.inSprint ? ' · in this sprint' : ''}{r.tasks ? ` · tasks ${r.tasks.done}/${r.tasks.open + r.tasks.done} done` : ` · ${h(planHours(r.item))}`}
                      {r.item.wrikePending ? ' · Wrike subtask on the next sync' : ''}
                    </div>
                  </div>
                  {!busy && (
                    <div className="row" style={{ gap: 6 }}>
                      {r.decide && <button className="btn sm danger" onClick={() => onDecide(r.item)}>Decide</button>}
                      {!r.tasks && (r.item.effort ?? 0) >= 4 && !r.item.parent_id && r.plat !== 'SD' && <button className="btn sm ghost" onClick={() => onSplit(r.item)}>Split</button>}
                      {grader && <AssignTo people={people} value={p.user} onPick={(u) => onReassign(r.item, u)} label={`Reassign ${r.item.title}`} />}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {!p.items.length && <p className="muted">Nothing open. {p.sprint.room >= 6 ? `${h(p.sprint.room)} of project time free this sprint.` : ''}</p>}
    </div>
  );
}
