// Fixing off-path work: tickets with no system (map their category, or set it on the ticket, in the hub and in
// Service Desk), and a plan to keep everyone within the off-path tolerance (move tickets to their platform owners).
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { useSd, useSdAssign, useSdCategorize } from '../components/ServiceDesk';
import { Avatar, Icon, PriorityChip, SourceBadge, toast } from '../components/ui';
import { assignable, fmtAge } from '../model/logic';
import { guessSystem, listedOwners, noSystem, onTargetPlan, sdPathLabel, sdPaths, type Move } from '../model/offpath';
import type { NewEvent, SystemOwnership, WorkItem } from '../model/types';

const nameOf = (cfg: { people: { username: string; name: string }[] }, u?: string) => (u ? cfg.people.find((p) => p.username === u)?.name ?? u : '—');

// ---------------------------------------------------------------- No system

export function NoSystemView() {
  const { state, grader, readOnly, commit, role } = useHub();
  const { openItem } = useUi();
  const sd = useSd();
  const categorize = useSdCategorize();
  const cfg = state.config;
  const ns = useMemo(() => noSystem(state), [state]);
  const paths = useMemo(() => sdPaths(state), [state]);
  const guesses = useMemo(() => new Map(ns.items.map((i) => [i.id, guessSystem(state, i)])), [state, ns]);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [groupPick, setGroupPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const canAct = grader && !readOnly;
  const canMap = role === 'manager' && !readOnly;
  const sys = (id?: string) => cfg.systems.find((s) => s.id === id);
  const chosen = (i: WorkItem) => picks[i.id] ?? guesses.get(i.id)?.id ?? '';
  const systems = [...cfg.systems].sort((a, b) => a.name.localeCompare(b.name));

  const addToMap = async (alias: string, sysId: string) => {
    const s = sys(sysId);
    if (!s || !alias) return;
    if ((s.aliases ?? []).some((a) => a.trim().toLowerCase() === alias.toLowerCase())) return toast(`${s.name} already has “${alias}”.`);
    if (await commit([{ type: 'config.system', data: { ...s, aliases: [...(s.aliases ?? []), alias] } }])) toast(`Added “${alias}” to ${s.name}. Its tickets now count as ${s.name}.`);
  };

  const setSystem = async (items: WorkItem[]) => {
    const rows = items.filter((i) => chosen(i));
    if (!rows.length) return;
    setBusy(true);
    const ok = await commit(rows.map((i): NewEvent => ({ type: 'item.update', item: i.id, data: { system: chosen(i) } })));
    if (!ok) return setBusy(false);
    let done = 0, sdRows = 0;
    const failed: string[] = [];
    const noPath: string[] = [];
    for (const i of rows.filter((x) => x.source === 'SD')) {
      const p = paths.get(chosen(i));
      if (!p) { noPath.push(sys(chosen(i))?.name ?? chosen(i)); continue; }
      sdRows++;
      const r = await categorize(i, p);
      if (r === 'done') done++;
      else if (r !== 'skipped') failed.push(`#${i.source_id}: ${r}`);
    }
    setBusy(false);
    setPicks({});
    toast(`Set the system on ${rows.length === 1 ? 'one ticket' : `${rows.length} tickets`}.${sdRows ? (done === sdRows ? ' Category set in Service Desk too.' : done ? ` ${done} of ${sdRows} set in Service Desk too.` : '') : ''}`);
    if (noPath.length) toast(`No Service Desk category is known yet for ${[...new Set(noPath)].join(', ')}: set the category in Service Desk by hand.`);
    if (failed.length) toast(`Service Desk didn’t take ${failed.length === 1 ? 'one' : failed.length}: ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`);
  };

  const ready = ns.items.filter((i) => chosen(i));
  return (
    <div className="page" data-testid="nosystem">
      <div className="page-head">
        <div className="grow">
          <h1>No system</h1>
          <div className="sub">Open tickets the hub can’t tie to a system, so nobody can tell if they’re on the right person. Fix a whole Service Desk category at once by adding it to the ownership map, or set the system on each ticket: the hub sets it here and sets the matching category in Service Desk.</div>
        </div>
      </div>

      <section className="panel" aria-labelledby="ns-g">
        <div className="panel-head"><h2 id="ns-g" className="grow">By Service Desk category <span className="muted">({ns.groups.length})</span></h2></div>
        <div className="small muted" style={{ padding: '0 16px 10px' }}>Adding a category to a system fixes every ticket filed under it, now and later.</div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Category in Service Desk</th><th>Open tickets</th><th>Add to the map as</th><th><span className="sr-only">Add</span></th></tr></thead>
            <tbody>
              {ns.groups.map((g) => {
                const alias = g.subcategory || g.category || '';
                const pick = groupPick[g.key] ?? '';
                return (
                  <tr key={g.key}>
                    <td><span className="strong">{g.label}</span>{alias && <div className="small muted">adds “{alias}”</div>}</td>
                    <td>{g.items.length}</td>
                    <td>
                      {alias ? (
                        <select className="input" style={{ minWidth: 200 }} value={pick} disabled={!canMap} onChange={(e) => setGroupPick({ ...groupPick, [g.key]: e.target.value })} aria-label={`System for ${g.label}`}>
                          <option value="">Choose a system…</option>
                          {systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                      ) : <span className="small muted">Set it on each ticket below</span>}
                    </td>
                    <td style={{ textAlign: 'right' }}>{alias && <button className="btn sm" disabled={!canMap || !pick} onClick={() => void addToMap(alias, pick)}>Add to map</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!ns.groups.length && <div className="mw-empty muted" style={{ margin: 16 }}>Every open ticket has a system.</div>}
        </div>
      </section>

      {ns.items.length > 0 && (
        <>
          <section className="panel bulk-bar" aria-label="Summary" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <div className="row wrap" style={{ gap: 8 }}><strong>{ns.items.length} with no system</strong><span className="small muted">{ready.length} have a system chosen (from the title, or by you)</span></div>
            <button className="btn primary" disabled={!canAct || busy || !ready.length} onClick={() => void setSystem(ready)}>
              <Icon name="check" size={16} /> {busy ? 'Saving…' : `Set ${ready.length} as shown`}
            </button>
          </section>
          <div className="panel table-wrap">
            <table className="table tk-table">
              <thead><tr><th>Ticket</th><th>Owner</th><th>System</th><th>Service Desk category it gets</th><th><span className="sr-only">Set</span></th></tr></thead>
              <tbody>
                {ns.items.slice(0, 300).map((i) => {
                  const g = guesses.get(i.id);
                  const c = chosen(i);
                  const p = c ? paths.get(c) : undefined;
                  return (
                    <tr key={i.id}>
                      <td>
                        <div className="row" style={{ gap: 6 }}><SourceBadge item={i} />{i.priority && <PriorityChip p={i.priority} />}<span className="small muted">{fmtAge(i.created)}</span></div>
                        <button className="linkish strong tk-title" onClick={() => openItem(i.id)}>{i.title}</button>
                        <div className="small muted">{sdPathLabel({ category: i.category, subcategory: i.subcategory, item: i.sd_item }) || 'No category'}</div>
                      </td>
                      <td className="nowrap">{i.owner ? <div className="row" style={{ gap: 6 }}><Avatar user={i.owner} config={cfg} />{nameOf(cfg, i.owner)}</div> : <span className="muted">Nobody</span>}</td>
                      <td>
                        <select className="input" style={{ minWidth: 180 }} value={c} disabled={!canAct} onChange={(e) => setPicks({ ...picks, [i.id]: e.target.value })} aria-label={`System for ${i.title}`}>
                          <option value="">Choose…</option>
                          {systems.map((s) => <option key={s.id} value={s.id}>{s.name}{s.id === g?.id ? ' (guess)' : ''}</option>)}
                        </select>
                        {c && c === g?.id && !picks[i.id] && <div className="small muted">Guess: {g.why}</div>}
                      </td>
                      <td className="small">{i.source !== 'SD' ? <span className="muted">Not a Service Desk ticket</span> : c ? (p ? sdPathLabel(p) : <span className="muted">Not known yet: set it in Service Desk by hand</span>) : <span className="muted">—</span>}</td>
                      <td style={{ textAlign: 'right' }}><button className="btn sm" disabled={!canAct || !c || busy} onClick={() => void setSystem([i])}>Set</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {ns.items.length > 300 && <div className="small muted" style={{ padding: 12, textAlign: 'center' }}>Showing the first 300 of {ns.items.length}.</div>}
          </div>
          <p className="small muted">{sd.ready ? 'For Service Desk tickets the hub also sets the category, sub-category and item (the ones other tickets for that system use), as you. Nothing else on the ticket changes.' : 'Connect Service Desk (your picture → Service Desk connection) and setting the system here sets the category in Service Desk too.'}</p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Stay within tolerance

export function OnTargetView() {
  const { state, grader, readOnly, commit, role } = useHub();
  const { openItem } = useUi();
  const sd = useSd();
  const sdAssign = useSdAssign();
  const cfg = state.config;
  const plan = useMemo(() => onTargetPlan(state), [state]);
  const [tolDraft, setTolDraft] = useState<string>('');
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [sent, setSent] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const canAct = grader && !readOnly;
  const tol = plan.tolerance;
  const to = (m: Move) => picks[m.item.id] ?? m.to ?? '';
  const live = plan.moves.filter((m) => !sent[m.item.id]);
  const chosen = live.filter((m) => to(m) && !(skip[m.item.id] ?? m.inProgress));
  const over = plan.rows.filter((r) => r.need > 0);

  const saveTol = async () => {
    const n = Math.round(Number(tolDraft));
    if (!Number.isFinite(n) || n < 0 || n > 50) return toast('Use a number from 0 to 50.');
    if (await commit([{ type: 'config.offPath', data: { tolerance: n } }])) { toast(`Off-path tolerance set to ${n}%.`); setTolDraft(''); }
  };

  const move = async (moves: Move[]) => {
    const rows = moves.filter((m) => to(m));
    if (!rows.length) return;
    setBusy(true);
    // Tickets the hub owns: change the owner here. Tickets Service Desk owns: change the technician there (the hub
    // follows on the next sync). Service Desk tickets the hub owns: both.
    const hubEv: NewEvent[] = rows.filter((m) => !m.item.ownerFromSource).map((m) => ({ type: 'item.update', item: m.item.id, data: { owner: to(m) } }));
    if (hubEv.length && !(await commit(hubEv))) return setBusy(false);
    const next = { ...sent };
    const failed: string[] = [];
    const confirmed: NewEvent[] = [];
    let sdDone = 0;
    for (const m of rows) {
      if (m.item.source !== 'SD') { next[m.item.id] = 'Moved'; continue; }
      const r = await sdAssign(m.item, to(m), { reassign: true });
      // Service Desk took it: move the card now too (it holds until the next sync confirms it).
      if (r === 'done' && m.item.ownerFromSource) confirmed.push({ type: 'item.update', item: m.item.id, data: { owner: to(m), sentToSd: true } });
      if (r === 'done') { sdDone++; next[m.item.id] = 'Moved'; }
      else if (r === 'skipped') next[m.item.id] = m.item.ownerFromSource ? 'Not moved: connect Service Desk first' : 'Moved in the hub only';
      else failed.push(`#${m.item.source_id}: ${r}`);
    }
    if (confirmed.length) await commit(confirmed);
    setSent(next);
    setBusy(false);
    const movedN = rows.filter((m) => next[m.item.id] && !next[m.item.id].startsWith('Not moved')).length;
    const notConnected = rows.length - failed.length - movedN;
    if (movedN) toast(`${movedN === 1 ? 'Moved one ticket' : `Moved ${movedN} tickets`}${sdDone ? ` (${sdDone} reassigned in Service Desk)` : ''}.`);
    if (notConnected) toast(`${notConnected === 1 ? 'One ticket wasn’t' : `${notConnected} tickets weren’t`} moved: Service Desk has a technician on ${notConnected === 1 ? 'it' : 'them'}, so connect Service Desk first (your picture → Service Desk connection).`);
    if (failed.length) toast(`Service Desk didn’t take ${failed.length === 1 ? 'one' : failed.length}: ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`);
  };

  const ownersFor = (s: SystemOwnership) => listedOwners(s);
  return (
    <div className="page" data-testid="ontarget">
      <div className="page-head">
        <div className="grow">
          <h1>Stay within {tol}% off-path</h1>
          <div className="sub">Everyone’s open work on mapped systems, against the tolerance: at most {tol}% of a person’s tickets on systems they aren’t listed for. For anyone over, the hub picks the fewest tickets to move back to the system’s listed owners, not-started work first. Moving here reassigns them in Service Desk too.</div>
        </div>
        {role === 'manager' && !readOnly && (
          <div className="row" style={{ gap: 6 }}>
            <label className="small muted" htmlFor="tol">Tolerance</label>
            <input id="tol" className="input" style={{ width: 70 }} inputMode="numeric" placeholder={String(tol)} value={tolDraft} onChange={(e) => setTolDraft(e.target.value.replace(/[^\d]/g, ''))} aria-label="Off-path tolerance in percent" />
            <span className="small muted">%</span>
            <button className="btn sm" disabled={!tolDraft || Number(tolDraft) === tol} onClick={() => void saveTol()}>Save</button>
          </div>
        )}
      </div>

      <div className="mw-tiles tr-tiles">
        <div className={`mw-tile static ${plan.team.offPct > tol ? 'warn' : ''}`}><span className="t">Team off-path now</span><span className="n">{plan.team.offPct}%</span><span className="d">{plan.team.off} of {plan.team.mapped} open tickets · tolerance {tol}%</span></div>
        <div className="mw-tile static"><span className="t">After these moves</span><span className="n">{plan.team.afterPct}%</span><span className="d">{plan.team.afterPct <= tol ? 'within tolerance' : 'still over: see below'}</span></div>
        <div className={`mw-tile static ${over.length ? 'warn' : ''}`}><span className="t">People over {tol}%</span><span className="n">{over.length}</span><span className="d">{over.length ? over.map((r) => nameOf(cfg, r.user)).join(', ') : 'Everyone is within tolerance'}</span></div>
        <div className="mw-tile static"><span className="t">Tickets to move</span><span className="n">{plan.moves.length}</span><span className="d">{plan.moves.filter((m) => m.inProgress).length} already in Doing (not ticked)</span></div>
      </div>

      <section className="panel" aria-labelledby="ot-p">
        <div className="panel-head"><h2 id="ot-p" className="grow">By person</h2></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Person</th><th>Open on mapped systems</th><th>Off-path now</th><th>Move</th><th>After</th><th>Gets back</th></tr></thead>
            <tbody>
              {plan.rows.map((r) => (
                <tr key={r.user}>
                  <td className="nowrap"><div className="row" style={{ gap: 6 }}><Avatar user={r.user} config={cfg} />{nameOf(cfg, r.user)}</div></td>
                  <td>{r.mapped}</td>
                  <td><span className={r.offPct > tol ? 'ot-over' : ''}>{r.offPct}%</span> <span className="small muted">({r.off})</span></td>
                  <td>{r.need || <span className="muted">—</span>}</td>
                  <td>{r.need ? <span className={r.afterPct > tol ? 'ot-over' : 'ot-ok'}>{r.afterPct}%</span> : <span className="muted">—</span>}</td>
                  <td>{plan.gained.get(r.user) ? `+${plan.gained.get(r.user)} on their platforms` : <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!plan.rows.length && <div className="mw-empty muted" style={{ margin: 16 }}>No open work on mapped systems yet. Fix tickets with no system first.</div>}
        </div>
      </section>

      {plan.moves.length > 0 && (
        <>
          <section className="panel bulk-bar" aria-label="Summary" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <div className="row wrap" style={{ gap: 8 }}><strong>{chosen.length} ticked</strong><span className="small muted">Work already in Doing is left unticked: tick it if you still want to move it.</span></div>
            <button className="btn primary" disabled={!canAct || busy || !chosen.length} onClick={() => void move(chosen)}>
              <Icon name="check" size={16} /> {busy ? 'Moving…' : `Move ${chosen.length} ticked`}
            </button>
          </section>
          <div className="panel table-wrap">
            <table className="table tk-table">
              <thead><tr><th><span className="sr-only">Include</span></th><th>Ticket</th><th>System</th><th>From</th><th>Move to</th><th><span className="sr-only">Move</span></th></tr></thead>
              <tbody>
                {plan.moves.map((m) => {
                  const done = sent[m.item.id];
                  const u = to(m);
                  const listed = ownersFor(m.system);
                  return (
                    <tr key={m.item.id} className={done ? 'ot-done' : ''}>
                      <td><input type="checkbox" checked={!done && !(skip[m.item.id] ?? m.inProgress)} disabled={!!done || !canAct} onChange={(e) => setSkip({ ...skip, [m.item.id]: !e.target.checked })} aria-label={`Include ${m.item.title}`} /></td>
                      <td>
                        <div className="row" style={{ gap: 6 }}><SourceBadge item={m.item} />{m.item.priority && <PriorityChip p={m.item.priority} />}<span className="small muted">{m.item.column}{m.inProgress ? ' · in progress' : ''} · {fmtAge(m.item.created)}</span></div>
                        <button className="linkish strong tk-title" onClick={() => openItem(m.item.id)}>{m.item.title}</button>
                      </td>
                      <td className="small">{m.system.name}<div className="muted">Listed: {listed.map((x) => nameOf(cfg, x)).join(', ')}</div></td>
                      <td className="nowrap">{nameOf(cfg, m.from)}</td>
                      <td>
                        {done ? <span className="small">{done}</span> : (
                          <>
                            <select className="input" style={{ minWidth: 160 }} value={u} disabled={!canAct} onChange={(e) => setPicks({ ...picks, [m.item.id]: e.target.value })} aria-label={`Move ${m.item.title} to`}>
                              <option value="">Choose…</option>
                              <optgroup label={`Listed for ${m.system.name}`}>
                                {listed.filter((x) => x !== m.from).map((x) => <option key={x} value={x}>{nameOf(cfg, x)}{x === m.to ? ' (recommended)' : ''}</option>)}
                              </optgroup>
                              <optgroup label="Everyone else (stays off-path)">
                                {assignable(cfg).filter((p) => !listed.includes(p.username) && p.username !== m.from).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
                              </optgroup>
                            </select>
                            <div className="small muted">{picks[m.item.id] && picks[m.item.id] !== m.to ? (listed.includes(picks[m.item.id]) ? 'You changed it' : 'Still off-path with this person') : m.why}</div>
                          </>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>{!done && <button className="btn sm" disabled={!canAct || !u || busy} onClick={() => void move([m])}>Move</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="small muted">{sd.ready ? 'Service Desk tickets are reassigned in Service Desk, as you, to the same person. Nothing else on the ticket changes.' : 'Connect Service Desk (your picture → Service Desk connection) to move tickets Service Desk has a technician on.'}</p>
        </>
      )}
    </div>
  );
}

