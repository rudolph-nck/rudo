// Assign: every open ticket nobody owns, with a recommended owner (system map first, then the team round robin).
// Manager and dispatcher assign one at a time or all at once; everyone else can look, and take one themselves.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { useSdAssign, useSd } from '../components/ServiceDesk';
import { Avatar, Icon, PriorityChip, SourceBadge, toast } from '../components/ui';
import { planAssignments, teamLoad, unassignedQueue, personName } from '../model/assign';
import { assignable, fmtAge } from '../model/logic';
import { listedOwners, offPath, toleranceOf } from '../model/offpath';
import type { NewEvent, WorkItem } from '../model/types';

export function Assign() {
  const { state, grader, readOnly, commit } = useHub();
  const { openItem } = useUi();
  const sdAssign = useSdAssign();
  const sd = useSd();
  const cfg = state.config;
  const queue = useMemo(() => unassignedQueue(state), [state]);
  const plan = useMemo(() => planAssignments(state, queue), [state, queue]);
  const load = useMemo(() => teamLoad(state), [state]);
  const offNow = useMemo(() => new Map(offPath(state, 'open').people.map((p) => [p.user, p])), [state]);
  const tol = toleranceOf(state);
  // Would giving this ticket to u put them off-path, and over the tolerance? (counts this plan's other picks too)
  const offCheck = (i: WorkItem, u: string, sysId?: string) => {
    const s = cfg.systems.find((x) => x.id === sysId);
    if (!s || !u) return undefined;
    const listed = listedOwners(s);
    if (!listed.length || listed.includes(u)) return undefined;
    const p = offNow.get(u);
    const extra = queue.filter((q) => q.id !== i.id && who(q) === u).reduce((a, q) => {
      const qs = cfg.systems.find((x) => x.id === (plan.get(q.id)?.system));
      return qs && listedOwners(qs).length ? { off: a.off + (listedOwners(qs).includes(u) ? 0 : 1), mapped: a.mapped + 1 } : a;
    }, { off: 0, mapped: 0 });
    const off = (p?.off ?? 0) + extra.off + 1;
    const mapped = (p?.mapped ?? 0) + extra.mapped + 1;
    const pct = Math.round((off / mapped) * 100);
    return { pct, over: pct > tol, system: s.name };
  };
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const canAct = grader && !readOnly;
  const who = (i: WorkItem) => picks[i.id] ?? plan.get(i.id)?.username ?? '';
  const planned = (u: string) => queue.filter((i) => who(i) === u).length;

  const assign = async (items: WorkItem[]) => {
    const rows = items.filter((i) => who(i));
    if (!rows.length) return;
    setBusy(true);
    const ev: NewEvent[] = rows.map((i) => ({ type: 'item.update', item: i.id, data: { owner: who(i) } }));
    const ok = await commit(ev);
    setBusy(false);
    if (!ok) return;
    // Service Desk too: one at a time, as you. Anything it refuses is listed so it can be fixed by hand.
    let done = 0;
    const failed: string[] = [];
    for (const i of rows.filter((x) => x.source === 'SD')) {
      const r = await sdAssign(i, who(i));
      if (r === 'done') done++;
      else if (r !== 'skipped') failed.push(`#${i.source_id}: ${r}`);
    }
    const sdRows = rows.filter((i) => i.source === 'SD').length;
    const sdNote = !sdRows ? '' : done === sdRows ? ' Assigned in Service Desk too.' : done ? ` ${done} of ${sdRows} assigned in Service Desk too.` : ' Set the technician in Service Desk too.';
    toast(`${rows.length === 1 ? `Assigned to ${personName(state, who(rows[0]))}.` : `Assigned ${rows.length} tickets.`}${sdNote}`);
    if (failed.length) toast(`Service Desk didn’t take ${failed.length === 1 ? 'one' : failed.length}: ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`);
    setPicks({});
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 title="Open tickets nobody owns yet, in the hub or in Service Desk. The recommended owner is the system’s listed owner on the ownership map; with no system, the next person in the round robin (least open work first). People who are off are skipped.">Assign</h1>
        </div>
      </div>
      {!canAct && <div className="banner info">{readOnly ? 'Read-only view.' : 'The manager and whoever is dispatching assign these. You can take one yourself from the ticket.'}</div>}

      <section className="panel assign-load" aria-label="Open work per person">
        {load.map((p) => (
          <div key={p.username} className={`assign-person ${p.off ? 'off' : ''}`} title={p.off ? `${p.name} is off until ${p.off}` : `${p.name}: ${p.open} open`}>
            <Avatar user={p.username} config={cfg} />
            <span className="grow">
              <span className="strong">{p.name}</span>
              <span className="small muted"> {p.off ? `off until ${p.off}` : `${p.open} open`}</span>
            </span>
            {!p.off && planned(p.username) > 0 && <span className="chip src" aria-label={`${planned(p.username)} more planned`}>+{planned(p.username)}</span>}
          </div>
        ))}
      </section>

      {queue.length === 0 ? (
        <div className="panel mw-empty muted">Nothing to assign. Every open ticket has an owner.</div>
      ) : (
        <>
          <section className="panel bulk-bar" aria-label="Summary" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <div className="row wrap" style={{ gap: 8 }}>{(() => { const n = queue.filter((i) => i.column === 'Intake').length; return n ? <><strong>{queue.length} to assign</strong><span className="small muted"><span data-testid="assign-noowner">{queue.length - n} with no owner</span>, {n} not graded yet</span></> : <strong data-testid="assign-noowner">{queue.length} with no owner</strong>; })()}</div>
            <div className="row wrap" style={{ gap: 8, marginLeft: 'auto' }}>
              <button className="btn primary" disabled={!canAct || busy} onClick={() => void assign(queue)} title={sd.ready ? 'Service Desk tickets get the same technician in Service Desk too, as you. Nothing else on the ticket changes.' : undefined}>
                <Icon name="check" size={16} /> {busy ? 'Assigning…' : `Assign all ${queue.length} as shown`}
              </button>
            </div>
          </section>
          <div className="panel table-wrap">
            <table className="table assign-table">
              <thead><tr><th>Ticket</th><th>Priority</th><th>Recommended</th><th><span className="sr-only">Assign</span></th></tr></thead>
              <tbody>
                {queue.map((i) => {
                  const rec = plan.get(i.id);
                  const u = who(i);
                  const changed = !!picks[i.id] && picks[i.id] !== rec?.username;
                  return (
                    <tr key={i.id}>
                      <td>
                        <div className="row" style={{ gap: 6 }}><SourceBadge item={i} /><span className="small muted">{fmtAge(i.created)}{i.requester ? ` · ${i.requester}` : ''} · {i.column === 'Intake' ? 'not graded yet' : i.column}</span></div>
                        <button className="linkish strong tk-title" onClick={() => openItem(i.id)}>{i.title}</button>
                      </td>
                      <td>{i.priority ? <PriorityChip p={i.priority} /> : <span className="small muted">—</span>}</td>
                      <td>
                        <div className="assign-rec">
                          {u && <Avatar user={u} config={cfg} />}
                          <select className="input" value={u} disabled={!canAct} aria-label={`Owner for ${i.title}`} onChange={(e) => setPicks({ ...picks, [i.id]: e.target.value })}>
                            <option value="">Choose…</option>
                            {assignable(cfg).map((p) => <option key={p.username} value={p.username}>{p.name}{p.username === rec?.username ? ' (recommended)' : ''}</option>)}
                          </select>
                          {(() => {
                            const why = changed ? `You changed it (recommended: ${personName(state, rec?.username)})` : rec?.reason ?? '';
                            const sys = cfg.systems.find((x) => x.id === rec?.system);
                            const listed = sys ? listedOwners(sys) : [];
                            const chk = sys ? offCheck(i, u, rec?.system) : undefined;
                            const offNote = chk ? `Off-path for ${personName(state, u)}: their off-path work would be ${chk.pct}%${chk.over ? `, over the ${tol}% tolerance` : ''}` : '';
                            const platText = sys ? `${sys.name}${rec?.guessed ? ' (guess)' : ''}: ${listed.length ? listed.map((x) => `${personName(state, x)}${x === sys.primary ? ' (primary)' : ''}`).join(', ') : 'nobody listed'}` : '';
                            return (
                              <div className="assign-notes small" title={[why, platText, offNote].filter(Boolean).join('\n')}>
                                <div className="muted assign-why">{why}</div>
                                <div className="assign-plat">
                                  {chk?.over ? <span className="ot-over">{offNote}</span> : sys ? <><span className="strong">{sys.name}</span>{rec?.guessed ? <span className="muted"> (guess)</span> : null}: {listed.length ? listed.map((x, k) => <span key={x} className={x === u ? 'strong' : 'muted'}>{k ? ', ' : ''}{personName(state, x)}{x === sys.primary ? ' (primary)' : ''}</span>) : <span className="muted">nobody listed</span>}{chk ? <span className="muted"> · off-path {chk.pct}%</span> : null}</> : null}
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button className="btn sm" disabled={!canAct || !u || busy} onClick={() => void assign([i])}>Assign</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!sd.ready && <p className="small muted">Connect Service Desk (your picture → Service Desk connection) and assigning here sets the technician in Service Desk too.</p>}
        </>
      )}
    </div>
  );
}
