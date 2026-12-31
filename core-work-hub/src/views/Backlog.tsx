// Project backlog: tickets closed in Service Desk as "moved to project". They stay closed there and wait here, in
// the team's own order and plan, until someone reopens them in Service Desk to start the work.
import { useEffect, useMemo, useRef, useState } from 'react';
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
  // The row's "more" menu: fixed to the button so the table's own scroll box can't clip it.
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => { if (!(e.target instanceof Node) || !menuRef.current?.contains(e.target)) setMenu(null); };
    const t = window.setTimeout(() => { document.addEventListener('click', close); document.addEventListener('scroll', close, true); });
    return () => { window.clearTimeout(t); document.removeEventListener('click', close); document.removeEventListener('scroll', close, true); };
  }, [menu]);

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

  const p12 = byPri.filter(([p]) => p === 'P1' || p === 'P2').reduce((t, [, c]) => t + c, 0);
  const withOwner = live.filter((i) => i.backlogPlan?.owner).length;
  const statuses = (cfg.projectStatuses ?? []).map((x) => `“${x}”`).join(' / ') || 'a project status';
  const sdHint = 'Connect your Service Desk account (Settings → Service Desk) to reopen tickets from here';

  return (
    <div className="page backlog-page">
      <div className="page-head">
        <div className="grow">
          <h1 title={`Tickets closed in Service Desk as ${statuses}. They stay closed there and wait here in your order. When work starts, reopen the ticket (or take on the Wrike task) and it goes to the top of its To Do list.`}>Project backlog</h1>
          <div className="sub">Tickets closed in Service Desk as {statuses}. Plan them here; reopen one to start the work.</div>
        </div>
      </div>

      <div className="row wrap bk-bar" style={{ gap: 12 }}>
        <label className="field" style={{ maxWidth: 280 }}>
          <span className="sr-only">Search the backlog</span>
          <input className="input" placeholder="Search the backlog" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="toggle sm-toggle"><input type="checkbox" checked={showDropped} onChange={(e) => setShowDropped(e.target.checked)} /> Show taken off ({dropped.length})</label>
        <div className="backlog-stats" aria-label="Summary">
          <span><b>{live.length}</b> waiting</span>
          {p12 > 0 && <span><b>{p12}</b> planned P1 / P2</span>}
          {withOwner > 0 && <span><b>{withOwner}</b> with a planned owner</span>}
          {oldest && <span>oldest <b>{daysBetween(oldest.backlogSince ?? oldest.created)}d</b></span>}
        </div>
      </div>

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
                  <th>Ticket</th><th>Priority</th><th>Planned owner</th><th>Target</th><th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((i, n) => {
                  const p = i.backlogPlan;
                  const parked = daysBetween(i.backlogSince ?? i.created);
                  return (
                    <tr key={i.id}>
                      {!showDropped && (
                        <td className="num bk-rank">
                          <div className="row" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                            <strong>{i.backlogRank}</strong>
                            {edit && !q && (
                              <span className="bk-arrows">
                                <button className="btn icon ghost sm" aria-label={`Move ${i.title} up`} disabled={n === 0} onClick={() => move(i, -1)}>↑</button>
                                <button className="btn icon ghost sm" aria-label={`Move ${i.title} down`} disabled={n === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
                              </span>
                            )}
                          </div>
                        </td>
                      )}
                      <td className="bk-ticket">
                        <button className="linkish" style={{ textAlign: 'left' }} onClick={() => openItem(i.id)}>{i.title}</button>
                        {p?.note && noteFor?.id !== i.id && (
                          <button className="bk-note" title={`Note: ${p.note}${edit ? ' (click to edit)' : ''}`} aria-label={`Note for ${i.title}: ${p.note}`} disabled={!edit} onClick={() => setNoteFor({ id: i.id, text: p.note ?? '' })}><Icon name="chat" size={14} /></button>
                        )}
                        <div className="small muted row wrap" style={{ gap: 6 }}>
                          <SourceBadge item={i} />
                          {i.source === 'Wrike' && i.source_space && <span className="chip">From {i.source_space}</span>}
                          {systemName(cfg.systems, i.system) && <span>{systemName(cfg.systems, i.system)}</span>}
                          {i.requester && <span>· {i.requester}</span>}
                          <span title={`Parked ${fmtShortDate(i.backlogSince)}`}>· Parked {parked} day{parked === 1 ? '' : 's'}</span>
                        </div>
                        {noteFor?.id === i.id && (
                          <form className="row bk-note-form" onSubmit={async (e) => { e.preventDefault(); await plan(i, { note: noteFor.text.trim() || null }); setNoteFor(null); }}>
                            <input className="input" autoFocus maxLength={500} placeholder="Note" aria-label={`Note for ${i.title}`} value={noteFor.text} onChange={(e) => setNoteFor({ id: i.id, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') setNoteFor(null); }} />
                            <button className="btn sm primary">Save</button>
                            <button type="button" className="btn sm ghost" onClick={() => setNoteFor(null)}>Cancel</button>
                          </form>
                        )}
                        {showDropped && i.backlogDropped && <div className="small muted">Taken off by {name(i.backlogDropped.by)} {fmtShortDate(i.backlogDropped.ts)}{i.backlogDropped.note ? `: ${i.backlogDropped.note}` : ''}</div>}
                      </td>
                      <td>
                        <select className="input" style={{ width: 76 }} aria-label={`Priority for ${i.title}`} disabled={!edit} value={p?.priority ?? i.priority ?? ''} onChange={(e) => plan(i, { priority: (e.target.value || null) as Priority | null })}>
                          <option value="">—</option>
                          {PRIORITIES.map((x) => <option key={x} value={x}>{x}</option>)}
                        </select>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                          {p?.owner && <Avatar user={p.owner} config={cfg} />}
                          <select className="input bk-owner" aria-label={`Planned owner for ${i.title}`} disabled={!edit} value={p?.owner ?? ''} onChange={(e) => plan(i, { owner: e.target.value || null })}>
                            <option value="">Not decided</option>
                            {assignable(cfg).map((x) => <option key={x.username} value={x.username}>{x.name}</option>)}
                          </select>
                        </div>
                      </td>
                      <td>
                        <input className="input bk-target" type="month" aria-label={`Target month for ${i.title}`} disabled={!edit} value={p?.target?.slice(0, 7) ?? ''} onChange={(e) => plan(i, { target: e.target.value || null })} />
                      </td>
                      <td className="bk-acts">
                        {edit && (
                          <div className="row" style={{ gap: 4, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                            {showDropped ? (
                              <button className="btn sm" onClick={() => commit([{ type: 'backlog.drop', item: i.id, data: { undo: true } }])}>Put back</button>
                            ) : (
                              <>
                                {i.source === 'SD' ? (
                                  // The hint sits on a wrapper: a disabled button doesn't always show its own tooltip.
                                  <span title={sd.canWrite(i) ? 'Reopen in Service Desk and start the work' : sdHint}>
                                    <button className="btn sm primary" disabled={!sd.canWrite(i)} aria-describedby={sd.canWrite(i) ? undefined : 'bk-sd-hint'} onClick={() => setReopening(i)}>
                                      <Icon name="refresh" size={14} /> Reopen
                                    </button>
                                  </span>
                                ) : (
                                  // Wrike work assigned from another space: it's still open there, so taking it on is a hub step only.
                                  <button className="btn sm primary" title="Start the work: it moves to the top of To Do" onClick={() => afterReopen(i)}>
                                    <Icon name="check" size={14} /> Take it on
                                  </button>
                                )}
                                <button className="btn icon sm" aria-haspopup="menu" aria-expanded={menu?.id === i.id} aria-label={`More for ${i.title}`} title="More" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu?.id === i.id ? null : { id: i.id, x: Math.max(8, r.right - 200), y: r.bottom + 4 }); }}>
                                  <Icon name="more" />
                                </button>
                                {menu?.id === i.id && (
                                  <div className="menu floating" role="menu" ref={menuRef} style={{ left: menu.x, top: menu.y }} onKeyDown={(e) => { if (e.key === 'Escape') setMenu(null); }}>
                                    {n > 0 && !q && <button role="menuitem" autoFocus onClick={() => { setMenu(null); void toTop(i); }}>Move to top</button>}
                                    <button role="menuitem" autoFocus={!(n > 0 && !q)} onClick={() => { setMenu(null); setNoteFor({ id: i.id, text: p?.note ?? '' }); }}>{p?.note ? 'Edit note' : 'Add a note'}</button>
                                    <button role="menuitem" title={i.source === 'SD' ? 'No longer planned: it stays closed in Service Desk' : 'Not ours to plan: nothing changes in Wrike'} onClick={() => {
                                      setMenu(null);
                                      const note = window.prompt('Why is it no longer planned? (optional)') ?? undefined;
                                      if (note === undefined) return;
                                      void commit([{ type: 'backlog.drop', item: i.id, data: { note } }]);
                                    }}>Take off the backlog</button>
                                  </div>
                                )}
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
        {edit && !sd.ready && <span id="bk-sd-hint" className="sr-only">{sdHint}.</span>}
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
