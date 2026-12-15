// Project backlog: tickets closed in Service Desk as "moved to project". They stay closed there and wait here, in
// the team's own order and plan, until someone reopens them in Service Desk to start the work.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { Avatar, Icon, SourceBadge, toast } from '../components/ui';
import { DEFAULT_REOPEN_STATUS, SdStatusDialog, useSd, useSdAssign } from '../components/ServiceDesk';
import { assignable, daysBetween, findPerson, fmtShortDate, systemName } from '../model/logic';
import { PRIORITIES, type Priority, type WorkItem } from '../model/types';

export function Backlog() {
  const { state, grader, readOnly, commit } = useHub();
  const { openItem } = useUi();
  const sd = useSd();
  const sdAssign = useSdAssign();
  const cfg = state.config;
  const edit = grader && !readOnly;
  const [showDropped, setShowDropped] = useState(false);
  const [q, setQ] = useState('');
  const [reopening, setReopening] = useState<WorkItem | null>(null);
  const [noteFor, setNoteFor] = useState<{ id: string; text: string } | null>(null);
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : '');

  const all = useMemo(() => [...state.items.values()].filter((i) => i.backlog || (i.backlogDropped && i.sourceClosed && !i.stale)), [state]);
  const live = all.filter((i) => i.backlog && !i.backlogDropped).sort((a, b) => (a.backlogRank ?? 1e9) - (b.backlogRank ?? 1e9));
  const dropped = all.filter((i) => i.backlogDropped);
  const match = (i: WorkItem) => !q || `${i.title} ${i.source_id ?? ''} ${i.requester ?? ''} ${systemName(cfg.systems, i.system) ?? ''}`.toLowerCase().includes(q.toLowerCase());
  const rows = (showDropped ? dropped : live).filter(match);

  const plan = (i: WorkItem, data: { priority?: Priority | null; owner?: string | null; target?: string | null; note?: string | null }) =>
    commit([{ type: 'backlog.plan', item: i.id, data }]);
  const move = async (i: WorkItem, d: number) => {
    const order = live.map((x) => x.id);
    const at = order.indexOf(i.id);
    const to = at + d;
    if (at < 0 || to < 0 || to >= order.length) return;
    [order[at], order[to]] = [order[to], order[at]];
    await commit([{ type: 'backlog.order', data: { order } }]);
  };
  const toTop = async (i: WorkItem) => {
    await commit([{ type: 'backlog.order', data: { order: [i.id, ...live.map((x) => x.id).filter((x) => x !== i.id)] } }]);
  };
  // Reopen in Service Desk first; only then mark it reopened in the hub (and give it to the planned owner).
  const afterReopen = async (i: WorkItem) => {
    await commit([{ type: 'backlog.reopen', item: i.id, data: {} }]);
    const owner = i.backlogPlan?.owner;
    if (owner) {
      const r = await sdAssign(i, owner, { reassign: true });
      if (r !== 'done' && r !== 'skipped') toast(`Reopened, but Service Desk didn’t assign it to ${name(owner)}: ${r}`);
    }
  };

  const byPri = PRIORITIES.map((p) => [p, live.filter((i) => (i.backlogPlan?.priority ?? i.priority) === p).length] as const);
  const oldest = live.reduce<WorkItem | undefined>((o, i) => (!o || (i.backlogSince ?? '') < (o.backlogSince ?? '') ? i : o), undefined);

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>Project backlog</h1>
          <div className="sub">
            Tickets closed in Service Desk as {(cfg.projectStatuses ?? []).map((s) => `“${s}”`).join(' / ') || 'a project status'}. They stay closed there and wait here in your order.
            Wrike tasks assigned to the team from other spaces wait here too.
            Plan them here; when work starts, reopen the ticket (or take on the Wrike task) and it goes to the top of its To Do list.
          </div>
        </div>
      </div>

      <div className="stats" aria-label="Summary">
        <div className="stat"><div className="v">{live.length}</div><div className="l">Waiting in the backlog</div></div>
        <div className="stat"><div className="v">{byPri.filter(([p]) => p === 'P1' || p === 'P2').reduce((s, [, n]) => s + n, 0)}</div><div className="l">Planned P1 / P2</div></div>
        <div className="stat"><div className="v">{live.filter((i) => i.backlogPlan?.owner).length}</div><div className="l">With a planned owner</div></div>
        <div className="stat"><div className="v">{oldest ? `${daysBetween(oldest.backlogSince ?? oldest.created)}d` : '—'}</div><div className="l">Oldest waiting</div></div>
      </div>

      <div className="row wrap" style={{ gap: 12 }}>
        <label className="field" style={{ maxWidth: 280 }}>
          <span className="sr-only">Search the backlog</span>
          <input className="input" placeholder="Search the backlog" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="toggle sm-toggle"><input type="checkbox" checked={showDropped} onChange={(e) => setShowDropped(e.target.checked)} /> Show taken off ({dropped.length})</label>
      </div>
      {edit && !sd.ready && <div className="banner info">Connect your Service Desk account (Settings → Service Desk) to reopen tickets from here.</div>}

      <section className="panel">
        {rows.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {showDropped ? 'Nothing taken off the backlog.' : live.length ? 'Nothing matches.' : 'The backlog is empty. Tickets closed in Service Desk with a project status show up here after the next sync.'}
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table backlog-table">
              <thead>
                <tr>
                  {!showDropped && <th className="num">#</th>}
                  <th>Ticket</th><th>Priority</th><th>Planned owner</th><th>Target</th><th>Parked</th><th>Note</th><th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((i, n) => {
                  const p = i.backlogPlan;
                  return (
                    <tr key={i.id}>
                      {!showDropped && (
                        <td className="num">
                          <div className="row" style={{ gap: 2 }}>
                            <strong>{i.backlogRank}</strong>
                            {edit && !q && (
                              <>
                                <button className="btn icon ghost sm" aria-label={`Move ${i.title} up`} disabled={n === 0} onClick={() => move(i, -1)}>↑</button>
                                <button className="btn icon ghost sm" aria-label={`Move ${i.title} down`} disabled={n === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                      <td style={{ minWidth: 220 }}>
                        <button className="linkish" style={{ textAlign: 'left' }} onClick={() => openItem(i.id)}>{i.title}</button>
                        <div className="small muted row wrap" style={{ gap: 6 }}>
                          <SourceBadge item={i} />
                          {i.source === 'Wrike' && i.source_space && <span className="chip">From {i.source_space}</span>}
                          {systemName(cfg.systems, i.system) && <span>{systemName(cfg.systems, i.system)}</span>}
                          {i.requester && <span>· {i.requester}</span>}
                        </div>
                      </td>
                      <td>
                        <select className="input" style={{ width: 84 }} aria-label={`Priority for ${i.title}`} disabled={!edit} value={p?.priority ?? i.priority ?? ''} onChange={(e) => plan(i, { priority: (e.target.value || null) as Priority | null })}>
                          <option value="">—</option>
                          {PRIORITIES.map((x) => <option key={x} value={x}>{x}</option>)}
                        </select>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <Avatar user={p?.owner} config={cfg} />
                          <select className="input" style={{ minWidth: 130 }} aria-label={`Planned owner for ${i.title}`} disabled={!edit} value={p?.owner ?? ''} onChange={(e) => plan(i, { owner: e.target.value || null })}>
                            <option value="">Not decided</option>
                            {assignable(cfg).map((x) => <option key={x.username} value={x.username}>{x.name}</option>)}
                          </select>
                        </div>
                      </td>
                      <td>
                        <input className="input" type="month" style={{ width: 150 }} aria-label={`Target month for ${i.title}`} disabled={!edit} value={p?.target?.slice(0, 7) ?? ''} onChange={(e) => plan(i, { target: e.target.value || null })} />
                      </td>
                      <td className="small">{fmtShortDate(i.backlogSince)}<div className="muted">{daysBetween(i.backlogSince ?? i.created)} days</div></td>
                      <td style={{ minWidth: 160 }}>
                        {noteFor?.id === i.id ? (
                          <form className="row" onSubmit={async (e) => { e.preventDefault(); await plan(i, { note: noteFor.text.trim() || null }); setNoteFor(null); }}>
                            <input className="input" autoFocus maxLength={500} aria-label={`Note for ${i.title}`} value={noteFor.text} onChange={(e) => setNoteFor({ id: i.id, text: e.target.value })} />
                            <button className="btn sm primary">Save</button>
                          </form>
                        ) : (
                          <span className="small">
                            {p?.note || <span className="muted">—</span>}{' '}
                            {edit && <button className="linkish small" onClick={() => setNoteFor({ id: i.id, text: p?.note ?? '' })}>{p?.note ? 'Edit' : 'Add'}</button>}
                          </span>
                        )}
                        {showDropped && i.backlogDropped && <div className="small muted">Taken off by {name(i.backlogDropped.by)} {fmtShortDate(i.backlogDropped.ts)}{i.backlogDropped.note ? `: ${i.backlogDropped.note}` : ''}</div>}
                      </td>
                      <td>
                        {edit && (
                          <div className="row" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                            {showDropped ? (
                              <button className="btn sm" onClick={() => commit([{ type: 'backlog.drop', item: i.id, data: { undo: true } }])}>Put back</button>
                            ) : (
                              <>
                                {n > 0 && !q && <button className="btn sm ghost" title="Make this next up" onClick={() => toTop(i)}>Top</button>}
                                {i.source === 'SD' ? (
                                  <button className="btn sm primary" disabled={!sd.canWrite(i)} title={sd.canWrite(i) ? 'Reopen in Service Desk and start the work' : 'Connect Service Desk to reopen from here'} onClick={() => setReopening(i)}>
                                    <Icon name="refresh" size={14} /> Reopen
                                  </button>
                                ) : (
                                  // Wrike work assigned from another space: it's still open there, so taking it on is a hub step only.
                                  <button className="btn sm primary" title="Start the work: it moves to the top of To Do" onClick={() => afterReopen(i)}>
                                    <Icon name="check" size={14} /> Take it on
                                  </button>
                                )}
                                <button className="btn sm ghost" title={i.source === 'SD' ? 'No longer planned: take it off the backlog (it stays closed)' : 'Not ours to plan: take it off the backlog (nothing changes in Wrike)'} onClick={() => {
                                  const note = window.prompt('Why is it no longer planned? (optional)') ?? undefined;
                                  if (note === undefined) return;
                                  void commit([{ type: 'backlog.drop', item: i.id, data: { note } }]);
                                }}>Take off</button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {reopening && (
        <SdStatusDialog
          item={reopening}
          open={!!reopening}
          onClose={() => setReopening(null)}
          initial={cfg.serviceDesk?.reopenStatus ?? DEFAULT_REOPEN_STATUS}
          title={`Reopen #${reopening.source_id} from the backlog`}
          onDone={() => afterReopen(reopening)}
        />
      )}
    </div>
  );
}
