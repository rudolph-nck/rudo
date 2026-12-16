// Catch-up: get through the old open work twenty at a time, and give undocumented routine work a home.
// Each row gets a decision: still needed (it leaves the sweep for 60 days), ask the requester (logged as a
// follow-up, so the close-out rule can close it if nobody answers), close it, or open it to make it a project.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { useUi } from '../components/actions';
import { Icon, PriorityChip, SourceBadge, toast } from '../components/ui';
import { SdStatusDialog, useSd } from '../components/ServiceDesk';
import { findPerson } from '../model/logic';
import { routineCoverage, STILL_NEEDED_TEXT, SWEEP_BATCH, SWEEP_HOLD_DAYS, sweepProgress, sweepQueue, untrackedHours, type SweepRow } from '../model/sweep';
import type { WorkItem } from '../model/types';
import { useNow } from './Notifications';

export function Sweep() {
  const { state, me, role, commit, readOnly, grader } = useHub();
  const { go } = useNav();
  const { openItem } = useUi();
  const sd = useSd();
  const now = useNow(10 * 60_000);
  const manager = role === 'manager';
  const [who, setWho] = useState<string | undefined>(manager ? undefined : me);
  const [closing, setClosing] = useState<WorkItem | null>(null);
  const queue = useMemo(() => sweepQueue(state, who, now), [state, who, now]);
  const prog = useMemo(() => sweepProgress(state, now), [state, now]);
  const coverage = useMemo(() => routineCoverage(state), [state]);
  const untracked = useMemo(() => untrackedHours(state, now), [state, now]);
  const batch = queue.slice(0, SWEEP_BATCH);
  const name = (u?: string) => (u ? findPerson(state.config, u)?.name ?? u : 'Nobody');
  const people = state.config.people.filter((p) => p.role === 'analyst' || p.works);
  const mayAct = (i: WorkItem) => !readOnly && (grader || i.owner === me || !i.owner);

  const keep = async (r: SweepRow) => {
    if (await commit([{ type: 'item.sweep', item: r.item.id, data: { verdict: 'keep' } }])) toast(`Kept. It comes back to the sweep in ${SWEEP_HOLD_DAYS} days if it's still open.`);
  };
  const ask = async (r: SweepRow) => {
    const text = STILL_NEEDED_TEXT(r.item);
    try { await navigator.clipboard.writeText(text); } catch { /* clipboard blocked: the toast shows the text */ }
    if (await commit([{ type: 'item.sweep', item: r.item.id, data: { verdict: 'asked' } }]))
      toast(r.item.source === 'SD' ? 'Message copied: paste it as a reply in Service Desk. Logged as a follow-up.' : `Logged. Message: ${text}`);
  };
  const close = async (r: SweepRow) => {
    if (r.item.source === 'SD') {
      if (!sd.canWrite(r.item)) return toast(sd.ready ? 'This ticket can’t be changed from the hub.' : 'Connect your Service Desk account first (Settings → Service Desk).');
      return setClosing(r.item);
    }
    if (r.item.source === 'Wrike') return openItem(r.item.id);
    if (await commit([{ type: 'item.move', item: r.item.id, data: { column: 'Done' } }])) toast('Closed.');
  };

  return (
    <div className="page sweep" data-testid="sweep">
      <div className="page-head">
        <div className="grow">
          <h1>Catch-up</h1>
          <div className="sub">Get through the old open work twenty at a time, and give routine work a home so it stops being invisible.</div>
        </div>
      </div>

      <div className="lead-kpis sweep-kpis" role="list">
        <div role="listitem" className="lead-kpi"><span className="n">{prog.open}</span><span className="l">Open work</span><span className="d">{prog.bands.filter((b) => b.label !== 'Under a week' && b.label !== '1–4 weeks').reduce((t, b) => t + b.n, 0)} over a month old</span></div>
        <div role="listitem" className="lead-kpi"><span className="n">{prog.weeksToClear === null ? '∞' : `${prog.weeksToClear}w`}</span><span className="l">Weeks to clear</span><span className="d">{prog.pace.arrive} in / {prog.pace.close} closed a week</span></div>
        <div role="listitem" className="lead-kpi"><span className="n">{prog.closedThisWeek}<small className="muted"> / {prog.goal}</small></span><span className="l">Closed this week</span><span className="d">Goal to clear in 6 months</span></div>
        <div role="listitem" className="lead-kpi"><span className="n">{prog.sweptThisWeek}</span><span className="l">Swept this week</span><span className="d">{prog.kept} kept · {prog.asked} asked (90 days)</span></div>
      </div>

      <section className="panel" aria-label="Sweep">
        <div className="sweep-head">
          <div className="grow">
            <h2>Oldest first · {Math.min(SWEEP_BATCH, queue.length)} of {queue.length}</h2>
            <div className="small muted">Open over {30} days and not swept in the last {SWEEP_HOLD_DAYS} days. Decide each one; the next one moves up.</div>
          </div>
          <label className="field inline">
            <span>Whose</span>
            <select className="input" value={who ?? '*'} onChange={(e) => setWho(e.target.value === '*' ? undefined : e.target.value)} data-testid="sweep-who">
              <option value="*">Everyone</option>
              <option value={me}>Mine</option>
              {manager && <option value="">Nobody owns it</option>}
              {manager && people.filter((p) => p.username !== me).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
            </select>
          </label>
        </div>
        {batch.length === 0 ? <p className="muted">Nothing old left here. Nice work.</p> : (
          <ul className="sweep-list">
            {batch.map((r) => (
              <li key={r.item.id} className="sweep-row" data-testid="sweep-row">
                <div className="grow">
                  <button className="linkish sweep-title" onClick={() => openItem(r.item.id)}>{r.item.title}</button>
                  <div className="small muted sweep-meta">
                    <SourceBadge item={r.item} /> <PriorityChip p={r.item.priority} />
                    <span>{r.age} days old</span>
                    <span>· {r.idle ? `no activity for ${r.idle} day${r.idle === 1 ? '' : 's'}` : 'touched today'}</span>
                    <span>· {name(r.item.owner)}</span>
                    {r.item.backlog && <span>· project backlog</span>}
                    {r.asked && <span className="warn-text">· requester asked {Math.floor((now.getTime() - new Date(r.asked).getTime()) / 86400e3)} days ago</span>}
                  </div>
                </div>
                {mayAct(r.item) && (
                  <div className="row sweep-actions">
                    <button className="btn sm" onClick={() => keep(r)} title={`Still needed: hide it from the sweep for ${SWEEP_HOLD_DAYS} days`}>Still needed</button>
                    {!r.asked && <button className="btn sm" onClick={() => ask(r)} title="Copy a 'still needed?' message for the requester and log a follow-up">Ask requester</button>}
                    <button className="btn sm" onClick={() => close(r)}>Close</button>
                    {r.item.bucket !== 'Project' && !r.item.backlog && r.item.source === 'SD' && grader && <button className="btn sm ghost" onClick={() => openItem(r.item.id)} title="Open it to make it a Wrike project">Make it a project…</button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid2">
        <section className="panel" aria-label="Routine work coverage">
          <h2>Routine work with a home</h2>
          <div className="small muted">Work the team does on a schedule but rarely tickets. Give each a routine and it gets a ticket, an owner and hours in the plan.</div>
          <ul className="sweep-cover">
            {coverage.map(({ starter, covered }) => (
              <li key={starter.key} className={covered.length ? 'tone-good' : 'tone-warn'} data-testid="routine-starter">
                <Icon name={covered.length ? 'check' : 'flag'} size={16} />
                <div className="grow">
                  <b>{starter.title}</b>
                  <div className="small muted">{covered.length ? `Covered: ${covered.map((r) => r.title).slice(0, 3).join(', ')}${covered.length > 3 ? '…' : ''}` : starter.why}</div>
                </div>
                {manager && !readOnly && <button className="btn sm" onClick={() => go('routines', `new:${starter.key}`)}>{covered.length ? 'Add another' : 'Add it'}</button>}
              </li>
            ))}
          </ul>
          {!manager && <div className="small muted">Ask Nick to add routines.</div>}
        </section>

        <section className="panel" aria-label="Time with no ticket">
          <h2>Time with no ticket</h2>
          <div className="small muted">Hours logged in the last 4 weeks that aren't tied to any item: the size of the undocumented work.</div>
          {untracked.length === 0 ? <p className="muted">Every logged hour is tied to an item.</p> : (
            <table className="table">
              <thead><tr><th>Person</th><th className="num">Hours</th></tr></thead>
              <tbody>{untracked.map((u) => <tr key={u.user}><td>{name(u.user)}</td><td className="num">{u.hours}h</td></tr>)}</tbody>
            </table>
          )}
        </section>
      </div>
      {closing && <SdStatusDialog item={closing} open onClose={() => setClosing(null)} initial={state.config.closeOut?.closeStatus ?? 'Closed'} title={`Close #${closing.source_id}`} />}
    </div>
  );
}
