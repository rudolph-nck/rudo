// Catch-up: clean up the old open work calmly, in passes (duplicates, probably dead, asked with no answer, really a
// project, quick wins), twenty rows at a time. Each row gets a decision: still needed (it leaves the sweep for 60
// days), ask the requester (copies a message and logs a follow-up; nothing is sent), or close it. Hub-only items can
// be decided several at a time; Service Desk tickets are always closed one at a time, in their own dialog.
import { useEffect, useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { useUi } from '../components/actions';
import { Icon, Modal, PriorityChip, SourceBadge, toast } from '../components/ui';
import { SdStatusDialog, useSd } from '../components/ServiceDesk';
import { findPerson } from '../model/logic';
import { pileTrend, routineCoverage, STILL_NEEDED_TEXT, SWEEP_BATCH, SWEEP_HOLD_DAYS, SWEEP_PASSES, sweepPasses, sweepProgress, untrackedHours, type SweepPass, type SweepRow } from '../model/sweep';
import type { WorkItem } from '../model/types';
import { useNow } from './Notifications';

const DAY = 86400e3;
/** Passes where rows are decided here (and can be ticked for a bulk decision). */
const DECIDE: SweepPass[] = ['all', 'dead', 'asked'];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Sweep() {
  const { state, me, role, commit, readOnly, grader } = useHub();
  const { go } = useNav();
  const { openItem } = useUi();
  const sd = useSd();
  const now = useNow(10 * 60_000);
  const manager = role === 'manager';
  const [who, setWho] = useState<string | undefined>(manager ? undefined : me);
  const [pass, setPass] = useState<SweepPass>('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [closing, setClosing] = useState<WorkItem | null>(null);
  const [confirmClose, setConfirmClose] = useState<WorkItem[] | null>(null);
  const passes = useMemo(() => sweepPasses(state, who, now), [state, who, now]);
  const pile = useMemo(() => pileTrend(state, now), [state, now]);
  const prog = useMemo(() => sweepProgress(state, now), [state, now]);
  const coverage = useMemo(() => routineCoverage(state), [state]);
  const untracked = useMemo(() => untrackedHours(state, now), [state, now]);
  const rows: SweepRow[] = pass === 'dupes' ? [] : passes[pass];
  const batch = rows.slice(0, SWEEP_BATCH);
  const pairs = passes.dupes.slice(0, SWEEP_BATCH);
  const total = pass === 'dupes' ? passes.dupes.length : rows.length;
  const name = (u?: string) => (u ? findPerson(state.config, u)?.name ?? u : 'Nobody');
  const people = state.config.people.filter((p) => p.role === 'analyst' || p.works);
  const mayAct = (i: WorkItem) => !readOnly && (grader || i.owner === me || !i.owner);
  const decide = DECIDE.includes(pass);
  const tickable = decide ? batch.filter((r) => mayAct(r.item)) : [];
  const chosen = tickable.filter((r) => picked.has(r.item.id));
  const info = SWEEP_PASSES.find((x) => x.key === pass)!;
  useEffect(() => setPicked(new Set()), [pass, who]);

  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); } catch { /* clipboard blocked: the toast shows the text */ } };
  const keep = async (r: SweepRow) => {
    if (await commit([{ type: 'item.sweep', item: r.item.id, data: { verdict: 'keep' } }])) toast(`Kept. It comes back to the sweep in ${SWEEP_HOLD_DAYS} days if it's still open.`);
  };
  const ask = async (r: SweepRow) => {
    const text = STILL_NEEDED_TEXT(r.item);
    await copy(text);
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

  // Several at once. Nothing here writes to Service Desk or Wrike, and nothing is sent to anyone.
  const keepMany = async () => {
    if (await commit(chosen.map((r) => ({ type: 'item.sweep' as const, item: r.item.id, data: { verdict: 'keep' as const } })))) {
      toast(`Kept ${chosen.length}. They come back in ${SWEEP_HOLD_DAYS} days if still open.`);
      setPicked(new Set());
    }
  };
  const askMany = async () => {
    const todo = chosen.filter((r) => !r.asked);
    if (!todo.length) return toast('The requesters of these were already asked.');
    await copy(todo.map((r) => `${r.item.source === 'Hub' ? '' : `${r.item.source === 'SD' ? '#' : 'Wrike '}${r.item.source_id ?? ''}: `}${STILL_NEEDED_TEXT(r.item)}`).join('\n\n'));
    if (await commit(todo.map((r) => ({ type: 'item.sweep' as const, item: r.item.id, data: { verdict: 'asked' as const } })))) {
      toast(`${plural(todo.length, 'message')} copied as one list. Nothing was sent: paste each one yourself. Logged as follow-ups.`);
      setPicked(new Set());
    }
  };
  const hubChosen = chosen.filter((r) => r.item.source === 'Hub').map((r) => r.item);
  const closeMany = async () => {
    const items = confirmClose ?? [];
    setConfirmClose(null);
    if (items.length && await commit(items.map((i) => ({ type: 'item.move' as const, item: i.id, data: { column: 'Done' as const } })))) {
      toast(`Closed ${items.length}.`);
      setPicked(new Set());
    }
  };
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allTicked = tickable.length > 0 && chosen.length === tickable.length;
  const covered = coverage.filter((c) => c.covered.length).length;
  const untrackedTotal = Math.round(untracked.reduce((t, u) => t + u.hours, 0) * 10) / 10;

  return (
    <div className="page sweep" data-testid="sweep">
      <div className="page-head sweep-top">
        <h1>Catch-up</h1>
        <div className="sweep-pile" data-testid="sweep-pile" title={`Open work now, and what was open 4 weeks ago (work that was merged as a duplicate is left out of both). ${prog.closedThisWeek} closed and ${prog.sweptThisWeek} swept this week.`}>
          Pile: <b>{pile.open}</b> open, was <b>{pile.before}</b> four weeks ago
        </div>
      </div>

      <section className="panel" aria-label="Sweep">
        <div className="sweep-head">
          <div className="seg sweep-passes" role="group" aria-label="Cleanup pass">
            {SWEEP_PASSES.map((x) => (
              <button key={x.key} type="button" aria-pressed={pass === x.key} onClick={() => setPass(x.key)} data-testid={`sweep-pass-${x.key}`} title={x.hint}>
                {x.label} <span className="muted">{passes[x.key].length}</span>
              </button>
            ))}
          </div>
          <label className="field inline sweep-who">
            <span>Whose</span>
            <select className="input" value={who ?? '*'} onChange={(e) => setWho(e.target.value === '*' ? undefined : e.target.value)} data-testid="sweep-who">
              <option value="*">Everyone</option>
              <option value={me}>Mine</option>
              {manager && <option value="">Nobody owns it</option>}
              {manager && people.filter((p) => p.username !== me).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
            </select>
          </label>
        </div>

        <div className="sweep-bar">
          {tickable.length > 0 && (
            <label className="sweep-all">
              <input type="checkbox" checked={allTicked} onChange={() => setPicked(allTicked ? new Set() : new Set(tickable.map((r) => r.item.id)))} data-testid="sweep-select-all" />
              <span>Select all on this page</span>
            </label>
          )}
          {chosen.length === 0 ? (
            <span className="small muted grow" data-testid="sweep-hint">{info.hint}{total > SWEEP_BATCH ? ` Showing ${SWEEP_BATCH} of ${total}.` : ''}</span>
          ) : (
            <div className="row sweep-bulk grow" data-testid="sweep-bulk">
              <b>{chosen.length} selected</b>
              <button className="btn sm" onClick={keepMany}>Still needed</button>
              <button className="btn sm" onClick={askMany} title="Copies one list of 'still needed?' messages and logs a follow-up on each. Nothing is sent.">Ask requesters</button>
              <button className="btn sm" disabled={!hubChosen.length} onClick={() => setConfirmClose(hubChosen)}
                title={hubChosen.length < chosen.length ? 'Only hub items close in bulk. Close Service Desk and Wrike work one at a time.' : undefined}>
                Close {hubChosen.length} hub {hubChosen.length === 1 ? 'item' : 'items'}
              </button>
              {hubChosen.length < chosen.length && <span className="small muted">Service Desk and Wrike work closes one at a time.</span>}
            </div>
          )}
          {pass === 'dupes' && <button className="btn sm" onClick={() => go('dupes')} data-testid="sweep-open-dupes">Open Duplicate work</button>}
        </div>

        {pass === 'dupes' ? (
          pairs.length === 0 ? <p className="muted sweep-empty">Nothing looks duplicated.</p> : (
            <ul className="sweep-list">
              {pairs.map((p) => (
                <li key={p.a.id + p.b.id} className="sweep-row" data-testid="sweep-pair">
                  <div className="grow sweep-main">
                    <div className="sweep-pair">
                      <button className="linkish sweep-title" onClick={() => openItem(p.a.id)}>{p.a.title}</button>
                      <span className="muted">and</span>
                      <button className="linkish sweep-title" onClick={() => openItem(p.b.id)}>{p.b.title}</button>
                    </div>
                    <div className="small muted sweep-meta"><SourceBadge item={p.a} /> <SourceBadge item={p.b} /> <span>{p.why}</span></div>
                  </div>
                  <div className="row sweep-actions"><button className="btn sm" onClick={() => go('dupes')}>Compare</button></div>
                </li>
              ))}
            </ul>
          )
        ) : batch.length === 0 ? <p className="muted sweep-empty">{pass === 'all' ? 'Nothing old left here.' : 'Nothing in this pass.'}</p> : (
          <ul className="sweep-list">
            {batch.map((r) => {
              const can = mayAct(r.item);
              return (
                <li key={r.item.id} className="sweep-row" data-testid="sweep-row">
                  {decide && tickable.length > 0 && (
                    <input type="checkbox" className="sweep-tick" disabled={!can} checked={can && picked.has(r.item.id)} onChange={() => toggle(r.item.id)} aria-label={`Select ${r.item.title}`} />
                  )}
                  <div className="grow sweep-main">
                    <button className="linkish sweep-title" onClick={() => openItem(r.item.id)}>{r.item.title}</button>
                    <div className="small muted sweep-meta">
                      <SourceBadge item={r.item} /> <PriorityChip p={r.item.priority} />
                      <span>{r.age} days old</span>
                      <span>· {r.idle ? `quiet ${plural(r.idle, 'day')}` : 'touched today'}</span>
                      <span>· {name(r.item.owner)}</span>
                      {r.item.backlog && <span>· project backlog</span>}
                      {r.asked && <span className="warn-text">· requester asked {plural(Math.floor((now.getTime() - new Date(r.asked).getTime()) / DAY), 'day')} ago</span>}
                    </div>
                  </div>
                  <div className="row sweep-actions">
                    {decide && can && pass === 'asked' && <button className="btn sm primary" onClick={() => close(r)}>Close</button>}
                    {decide && can && <button className="btn sm" onClick={() => keep(r)} title={`Still needed: hide it from the sweep for ${SWEEP_HOLD_DAYS} days`}>Still needed</button>}
                    {decide && can && !r.asked && <button className="btn sm" onClick={() => ask(r)} title="Copy a 'still needed?' message for the requester and log a follow-up. Nothing is sent.">Ask requester</button>}
                    {decide && can && pass !== 'asked' && <button className="btn sm" onClick={() => close(r)}>Close</button>}
                    {pass === 'project' && <button className="btn sm" onClick={() => openItem(r.item.id)} title={grader && r.item.source === 'SD' ? 'Open it to make it a Wrike project' : undefined}>{grader && r.item.source === 'SD' ? 'Make it a project…' : 'Open'}</button>}
                    {pass === 'quick' && <button className="btn sm" onClick={() => openItem(r.item.id)}>Open</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <details className="panel sweep-more">
        <summary><h2>Routine work with a home</h2><span className="small muted">{covered} of {coverage.length} covered</span></summary>
        <ul className="sweep-cover" aria-label="Routine work coverage">
          {coverage.map(({ starter, covered: has }) => (
            <li key={starter.key} className={has.length ? 'tone-good' : 'tone-warn'} data-testid="routine-starter">
              <Icon name={has.length ? 'check' : 'flag'} size={16} />
              <div className="grow">
                <b>{starter.title}</b>
                <div className="small muted">{has.length ? `Covered: ${has.map((r) => r.title).slice(0, 3).join(', ')}${has.length > 3 ? '…' : ''}` : starter.why}</div>
              </div>
              {manager && !readOnly && <button className="btn sm" onClick={() => go('routines', `new:${starter.key}`)}>{has.length ? 'Add another' : 'Add it'}</button>}
            </li>
          ))}
        </ul>
        {!manager && <div className="small muted">Ask Nick to add routines.</div>}
      </details>

      <details className="panel sweep-more">
        <summary><h2>Time with no ticket</h2><span className="small muted" title="Hours logged in the last 4 weeks that aren't tied to any item">{untrackedTotal}h in 4 weeks</span></summary>
        {untracked.length === 0 ? <p className="muted">Every logged hour is tied to an item.</p> : (
          <table className="table">
            <thead><tr><th>Person</th><th className="num">Hours</th></tr></thead>
            <tbody>{untracked.map((u) => <tr key={u.user}><td>{name(u.user)}</td><td className="num">{u.hours}h</td></tr>)}</tbody>
          </table>
        )}
      </details>

      {closing && <SdStatusDialog item={closing} open onClose={() => setClosing(null)} initial={state.config.closeOut?.closeStatus ?? 'Closed'} title={`Close #${closing.source_id}`} />}
      <Modal open={!!confirmClose} onClose={() => setConfirmClose(null)} title={`Close ${plural(confirmClose?.length ?? 0, 'hub item')}?`}
        footer={<><button className="btn" onClick={() => setConfirmClose(null)}>Cancel</button><button className="btn primary" onClick={closeMany} data-testid="sweep-confirm-close">Close {confirmClose?.length ?? 0}</button></>}>
        <ul className="sweep-confirm">{(confirmClose ?? []).map((i) => <li key={i.id}>{i.title}</li>)}</ul>
        <p className="small muted">These exist only in the hub. They move to Done; nothing is sent to anyone.</p>
      </Modal>
    </div>
  );
}
