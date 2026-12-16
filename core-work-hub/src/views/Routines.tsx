// Routine work and expiries: what's coming due (by week, with hours), how each one has gone lately, and (for the
// manager) the routines themselves: who does them (one person, taking turns, or whoever is on support), the
// checklist that goes on every ticket, and whether the ticket is made in Service Desk too.
import { useEffect, useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { techIdFor, useSd } from '../components/ServiceDesk';
import { Avatar, Icon, toast } from '../components/ui';
import { addDays, assignable, currentDispatch, findPerson, fmtShortDate, todayISO } from '../model/logic';
import { dueToCreate, EVERY_LABEL, everyLabel, occurrences, routineDescription, routineRecord, upcoming, type Every, type Occurrence, type Routine } from '../model/routines';
import { BUCKETS, type HubState, type NewEvent, type WorkItem } from '../model/types';
import { isAdmin } from '../sections';
import { useNav } from '../nav';
import { ROUTINE_STARTERS } from '../model/sweep';

/** The hub ticket for one occurrence of a routine. */
export function routineCreateEvent(o: Occurrence): NewEvent {
  const r = o.routine;
  return {
    type: 'item.create',
    item: o.id,
    data: {
      source: 'Hub',
      title: `${r.kind === 'expiry' ? 'Expires' : 'Routine'}: ${r.title} (due ${fmtShortDate(o.due)})`,
      description: routineDescription(r),
      bucket: r.bucket ?? 'Maintenance',
      owner: o.owner,
      due_by: o.due,
      system: r.system,
    },
  };
}

/** Which routine (and due date) a hub ticket was made for. */
export function routineOf(state: HubState, i: WorkItem): { routine: Routine; due: string } | undefined {
  const m = i.id.match(/^rt-(.+)-(\d{4}-\d{2}-\d{2})$/);
  const routine = m ? state.config.routines?.find((r) => r.id === m[1]) : undefined;
  return routine && m ? { routine, due: m[2] } : undefined;
}

/** The group most of the team's Service Desk tickets sit in (for tickets the hub creates), unless set. */
function teamGroup(state: HubState): string | undefined {
  if (state.config.serviceDesk?.group) return state.config.serviceDesk.group;
  const n = new Map<string, number>();
  for (const t of state.snapshot?.items ?? []) if (t.source === 'SD' && t.group) n.set(t.group, (n.get(t.group) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const FAIL_KEY = 'cwh.routine.sdfail';
/** Creates routine tickets when they come due. Runs on the manager's and the dispatcher's hub only. Routines marked
 *  for Service Desk get a Service Desk ticket too, made by whoever's hub created the hub ticket (so it happens once). */
export function RoutineRunner() {
  const { state, me, role, readOnly, viewAs, commit, lastSync } = useHub();
  const sd = useSd();
  const due = useMemo(() => dueToCreate(state), [state]);
  const runs = !readOnly && !viewAs && (role === 'manager' || currentDispatch(state.config)?.analyst === me);
  useEffect(() => {
    if (!lastSync || !runs || !due.length) return;
    void commit(due.slice(0, 10).map(routineCreateEvent));
  }, [due.map((o) => o.id).join(','), lastSync]); // eslint-disable-line react-hooks/exhaustive-deps

  const toSd = useMemo(
    () => [...state.items.values()].filter((i) => i.id.startsWith('rt-') && !i.sdTicket && !i.stale && i.createdBy === me && i.column !== 'Done' && routineOf(state, i)?.routine.sd),
    [state, me],
  );
  useEffect(() => {
    if (!runs || !sd.ready || !sd.api?.create || !toSd.length) return;
    let failed: Record<string, number> = {};
    try { failed = JSON.parse(localStorage.getItem(FAIL_KEY) || '{}'); } catch { /* ignore */ }
    const todo = toSd.filter((i) => !(failed[i.id] > Date.now() - 3600_000) && !sessionStorage.getItem('cwh.sdmade.' + i.id)).slice(0, 5);
    if (!todo.length) return;
    void (async () => {
      for (const i of todo) {
        sessionStorage.setItem('cwh.sdmade.' + i.id, '1');
        const p = i.owner ? findPerson(state.config, i.owner) : undefined;
        try {
          const res = await sd.api!.create!({
            subject: i.title.replace(/[<>"{}]/g, '').slice(0, 250),
            description: i.description ?? '',
            group: teamGroup(state),
            tech: p ? { id: techIdFor(state, p.username), email: p.email, name: p.sdName || p.name } : undefined,
            due: i.due_by,
          });
          await commit([{ type: 'item.sdlink', item: i.id, data: { rid: res.rid, id: res.id } }]);
          toast(`Service Desk ticket #${res.id} created for “${i.title}”${res.note ? ` (${res.note})` : ''}.`);
        } catch (e) {
          failed[i.id] = Date.now();
          try { localStorage.setItem(FAIL_KEY, JSON.stringify(failed)); } catch { /* ignore */ }
          toast(`Couldn’t create the Service Desk ticket for “${i.title}”: ${(e as Error).message}. It’s in the hub; trying again in an hour.`);
        }
      }
    })();
  }, [toSd.map((i) => i.id).join(','), sd.ready, runs]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

const blank = (): Routine => ({ id: `r${Date.now().toString(36)}`, title: '', kind: 'task', every: 'month', first: addDays(todayISO(), 7), leadDays: 7, bucket: 'Maintenance', ownerMode: 'fixed' });
const PER_YEAR: Record<Every, number> = { once: 0, week: 52, month: 12, monthday: 12, quarter: 4, year: 1 };
const weekOf = (iso: string) => { const d = new Date(iso + 'T12:00:00'); return addDays(iso, -((d.getDay() + 6) % 7)); };
const h = (n: number) => `${Math.round(n * 10) / 10}h`;

export function Routines() {
  const { state, role, me, readOnly, commit } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const { param } = useNav();
  const starter = param?.startsWith('new:') ? ROUTINE_STARTERS.find((x) => x.key === param.slice(4)) : undefined;
  const [draft, setDraft] = useState<Routine | null>(() => (starter && role === 'manager' ? { ...blank(), ...starter.routine } : null));
  const occ = useMemo(() => upcoming(state, new Date(), 120), [state]);
  const today = todayISO();
  const edit = role === 'manager' && !readOnly;
  const canMake = !readOnly && (role === 'manager' || currentDispatch(cfg)?.analyst === me);
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : '—');
  const open = (o: Occurrence) => !(o.item && (o.item.column === 'Done' || o.item.sourceClosed)) && !o.skipped;
  const next30 = occ.filter((o) => o.due <= addDays(today, 30) && open(o));
  const expiring = occ.filter((o) => o.routine.kind === 'expiry' && o.due <= addDays(today, 60) && open(o));
  const records = (cfg.routines ?? []).flatMap((r) => routineRecord(state, r, new Date(), 6));
  const scored = records.filter((x) => x.result === 'on time' || x.result === 'late');
  const onTime = scored.length ? Math.round((100 * scored.filter((x) => x.result === 'on time').length) / scored.length) : undefined;

  const save = async () => {
    if (!draft || !draft.title.trim()) return;
    const d: Routine = { ...draft, title: draft.title.trim(), leadDays: Math.max(0, Math.round(draft.leadDays)), hours: draft.hours && draft.hours > 0 ? Math.round(draft.hours * 10) / 10 : undefined };
    if (d.ownerMode === 'rotate' && !d.rotate?.length) return toast('Pick who takes turns.');
    if (await commit([{ type: 'config.routine', data: d }])) { toast('Routine saved.'); setDraft(null); }
  };
  const skip = async (o: Occurrence) => {
    const why = window.prompt(`Skip “${o.routine.title}” due ${fmtShortDate(o.due)}? Say why (it’s kept on the routine).`);
    if (!why?.trim()) return;
    const r = o.routine;
    if (await commit([{ type: 'config.routine', data: { ...r, skips: { ...(r.skips ?? {}), [o.due]: { reason: why.trim(), by: me, ts: new Date().toISOString() } } } }])) toast('Skipped. No ticket will be made for that one.');
  };
  const unskip = async (o: Occurrence) => {
    const r = o.routine;
    const rest = { ...(r.skips ?? {}) };
    delete rest[o.due];
    await commit([{ type: 'config.routine', data: { ...r, skips: rest } }]);
  };
  const makeNow = async (o: Occurrence) => { if (await commit([routineCreateEvent(o)])) toast('Ticket made.'); };
  const statusOf = (o: Occurrence): [string, string] => {
    if (o.skipped) return ['', 'Skipped'];
    if (o.item) return o.item.column === 'Done' || o.item.sourceClosed ? ['ok', 'Done'] : ['src', o.item.source === 'SD' ? `SD #${o.item.source_id}` : o.item.sdTicket ? `SD #${o.item.sdTicket.id} (syncing)` : 'Ticket open'];
    if (o.opensOn <= today) return ['warn', 'Ticket being created'];
    return ['', `Ticket appears ${fmtShortDate(o.opensOn)}`];
  };
  const ownerHow = (r: Routine) => (r.ownerMode === 'support' ? 'whoever is on support' : r.ownerMode === 'rotate' ? `takes turns: ${(r.rotate ?? []).map(name).join(' → ')}` : r.owner ? name(r.owner) : 'dispatcher assigns');
  const weeks = [...new Set(occ.map((o) => weekOf(o.due)))];

  return (
    <div className="page rt-page">
      <div className="page-head">
        <div className="grow">
          <h1>Routine work</h1>
          <div className="sub">Patching, reviews and expiry dates. Each becomes a ticket by itself a few days before it’s due, with its checklist, for the right person, so nothing quietly expires.</div>
        </div>
        {edit && <div className="topbar-actions"><button className="btn primary" onClick={() => setDraft(blank())}><Icon name="plus" /> Add routine or expiry</button></div>}
      </div>

      <div className="mw-tiles rt-tiles">
        <div className="mw-tile static"><div className="t">Due in 30 days</div><div className="n">{next30.length}</div><div className="d">{h(next30.reduce((t, o) => t + (o.routine.hours ?? 0), 0))} of work</div></div>
        <div className={`mw-tile static ${expiring.length ? 'warn' : ''}`}><div className="t">Expiring in 60 days</div><div className="n">{expiring.length}</div><div className="d">{expiring.length ? expiring.map((o) => o.routine.title).slice(0, 2).join(', ') : 'nothing soon'}</div></div>
        <div className={`mw-tile static ${onTime !== undefined && onTime < 80 ? 'bad' : onTime !== undefined ? 'ok' : ''}`}><div className="t">Done on time</div><div className="n">{onTime === undefined ? '—' : `${onTime}%`}</div><div className="d">{scored.length ? `last ${scored.length} finished` : 'none finished yet'}</div></div>
        <div className="mw-tile static"><div className="t">Routine work a year</div><div className="n">{h((cfg.routines ?? []).reduce((t, r) => t + (r.hours ?? 0) * PER_YEAR[r.every], 0))}</div><div className="d">from the hours on each routine</div></div>
      </div>

      {draft && (
        <section className="panel mw-panel routine-form" aria-label="Routine">
          <div className="rt-form">
            <label className="field grow"><span>What</span><input className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="e.g. Experian certificate" autoFocus /></label>
            <label className="field"><span>Kind</span>
              <select className="input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Routine['kind'], every: e.target.value === 'expiry' ? 'year' : draft.every, leadDays: e.target.value === 'expiry' ? Math.max(draft.leadDays, 30) : draft.leadDays })}>
                <option value="task">Routine task</option><option value="expiry">Expiry (certificate, password, license)</option>
              </select>
            </label>
            <label className="field"><span>{draft.kind === 'expiry' ? 'Expires on' : 'First due'}</span><input className="input" type="date" max="9999-12-31" value={draft.first} onChange={(e) => setDraft({ ...draft, first: e.target.value })} /></label>
            <label className="field"><span>Repeats</span>
              <select className="input" value={draft.every} onChange={(e) => setDraft({ ...draft, every: e.target.value as Every })}>
                {(Object.keys(EVERY_LABEL) as Every[]).map((k) => <option key={k} value={k}>{EVERY_LABEL[k]}</option>)}
              </select>
            </label>
            <label className="field"><span>Ticket appears (days before)</span><input className="input" type="number" min={0} max={120} value={draft.leadDays} onChange={(e) => setDraft({ ...draft, leadDays: Number(e.target.value) })} style={{ width: 110 }} /></label>
            <label className="field"><span>Takes about (hours)</span><input className="input" type="number" min={0} max={200} step={0.5} value={draft.hours ?? ''} onChange={(e) => setDraft({ ...draft, hours: e.target.value === '' ? undefined : Number(e.target.value) })} style={{ width: 110 }} /></label>
            <label className="field"><span>Who does it</span>
              <select className="input" value={draft.ownerMode ?? 'fixed'} onChange={(e) => setDraft({ ...draft, ownerMode: e.target.value as Routine['ownerMode'] })}>
                <option value="fixed">One person</option><option value="rotate">Take turns</option><option value="support">Whoever is on support</option>
              </select>
            </label>
            {(draft.ownerMode ?? 'fixed') === 'fixed' && (
              <label className="field"><span>Person</span>
                <select className="input" value={draft.owner ?? ''} onChange={(e) => setDraft({ ...draft, owner: e.target.value || undefined })}>
                  <option value="">Dispatcher assigns</option>
                  {assignable(cfg).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
                </select>
              </label>
            )}
            <label className="field"><span>System</span>
              <select className="input" value={draft.system ?? ''} onChange={(e) => setDraft({ ...draft, system: e.target.value || undefined })}>
                <option value="">—</option>
                {cfg.systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Bucket</span>
              <select className="input" value={draft.bucket ?? 'Maintenance'} onChange={(e) => setDraft({ ...draft, bucket: e.target.value as Routine['bucket'] })}>
                {BUCKETS.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
          </div>
          {draft.ownerMode === 'rotate' && (
            <fieldset className="rt-turns"><legend className="small muted">Takes turns, in this order (each time it comes due, the next person)</legend>
              {assignable(cfg).map((p) => (
                <label key={p.username} className="row" style={{ gap: 6 }}>
                  <input type="checkbox" checked={!!draft.rotate?.includes(p.username)} onChange={(e) => setDraft({ ...draft, rotate: e.target.checked ? [...(draft.rotate ?? []), p.username] : (draft.rotate ?? []).filter((u) => u !== p.username) })} /> {p.name}
                  {draft.rotate?.includes(p.username) && <span className="chip">{draft.rotate.indexOf(p.username) + 1}</span>}
                </label>
              ))}
            </fieldset>
          )}
          <div className="rt-form">
            <label className="field grow"><span>Steps (one per line; they go on every ticket as a checklist)</span><textarea className="input" rows={4} value={draft.steps ?? ''} onChange={(e) => setDraft({ ...draft, steps: e.target.value || undefined })} placeholder={'Snapshot the VMs\nApprove the patches\nReboot in the window\nCheck services came back'} /></label>
            <label className="field grow"><span>Notes for whoever does it</span><textarea className="input" rows={4} value={draft.notes ?? ''} onChange={(e) => setDraft({ ...draft, notes: e.target.value || undefined })} placeholder="Where the renewal portal is, who to tell" /></label>
          </div>
          <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={!!draft.sd} onChange={(e) => setDraft({ ...draft, sd: e.target.checked || undefined })} /> Create the ticket in Service Desk too (assigned to the person, in the team’s group), so it’s tracked where the rest of the tickets are</label>
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn primary" disabled={!draft.title.trim()} onClick={() => void save()}>Save</button>
          </div>
        </section>
      )}

      <section className="panel mw-panel" aria-labelledby="rt-h">
        <div className="mw-panel-head"><h2 id="rt-h" className="grow">Coming up</h2><span className="small muted">Next 4 months, by week</span></div>
        {occ.length ? (
          <div className="rt-weeks">
            {weeks.map((w) => {
              const list = occ.filter((o) => weekOf(o.due) === w);
              const hours = list.filter(open).reduce((t, o) => t + (o.routine.hours ?? 0), 0);
              return (
                <div key={w} className="rt-week">
                  <div className="rt-week-head"><strong>Week of {fmtShortDate(w)}</strong>{w < weekOf(today) ? <span className="chip bad">Overdue</span> : w === weekOf(today) ? <span className="chip">This week</span> : null}<span className="small muted">{list.length} item{list.length === 1 ? '' : 's'}{hours ? ` · ${h(hours)}` : ''}</span></div>
                  <ul className="rt-list">
                    {list.map((o) => {
                      const [tone, label] = statusOf(o);
                      const soon = o.due <= addDays(today, 7) && open(o);
                      return (
                        <li key={o.id} className={o.skipped ? 'skipped' : ''}>
                          <div className="rt-due"><strong className={soon ? 'danger-text' : ''}>{fmtShortDate(o.due)}</strong><div className="small muted">{new Date(o.due + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' })}</div></div>
                          <div className="grow">
                            <div className="row wrap" style={{ gap: 6 }}>
                              {o.routine.kind === 'expiry' ? <span className="chip bad">Expiry</span> : <span className="chip src">Routine</span>}
                              {o.item ? <button className="linkish strong" onClick={() => openItem(o.item!.id)}>{o.routine.title}</button> : <strong>{o.routine.title}</strong>}
                              {o.routine.sd && <span className="chip">Service Desk</span>}
                            </div>
                            <div className="small muted">{everyLabel(o.routine)}{o.routine.hours ? ` · about ${h(o.routine.hours)}` : ''}{o.routine.system ? ` · ${cfg.systems.find((s) => s.id === o.routine.system)?.name ?? o.routine.system}` : ''}{o.skipped ? ` · skipped: “${o.skipped.reason}”` : ''}</div>
                          </div>
                          <div className="rt-owner">{o.owner ? <span className="row nowrap" style={{ gap: 6 }}><Avatar user={o.owner} config={cfg} />{name(o.owner)}</span> : <span className="muted">Dispatcher assigns</span>}{o.routine.ownerMode === 'rotate' && <div className="small muted">taking turns</div>}{o.routine.ownerMode === 'support' && <div className="small muted">on support then</div>}</div>
                          <span className={`chip ${tone}`}>{label}</span>
                          <div className="rt-act">
                            {!o.item && !o.skipped && canMake && <button className="btn sm" onClick={() => void makeNow(o)}>Make ticket now</button>}
                            {!o.item && !o.skipped && edit && <button className="btn sm ghost" onClick={() => void skip(o)}>Skip this one</button>}
                            {o.skipped && edit && <button className="btn sm ghost" onClick={() => void unskip(o)}>Undo skip</button>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="small muted" style={{ padding: 16 }}>{isAdmin(role) ? 'Nothing set up yet. Add patching, reviews and certificate expiries so they turn into tickets on time.' : 'Nothing scheduled.'}</div>
        )}
      </section>

      {(cfg.routines?.length ?? 0) > 0 && (
        <section className="panel mw-panel" aria-labelledby="rl-h">
          <div className="mw-panel-head"><h2 id="rl-h" className="grow">All routines</h2><span className="small muted">Dots: the last few, oldest first (green on time, red late, grey skipped, outline still open)</span></div>
          <ul className="routine-list">
            {[...(cfg.routines ?? [])].sort((a, b) => a.title.localeCompare(b.title)).map((r) => {
              const rec = routineRecord(state, r, new Date(), 6);
              const nextDue = occurrences(r, today, addDays(today, 800))[0];
              return (
                <li key={r.id}>
                  <span className={`chip ${r.kind === 'expiry' ? 'bad' : 'src'}`}>{r.kind === 'expiry' ? 'Expiry' : 'Routine'}</span>
                  <div className="grow">
                    <strong>{r.title}</strong>
                    <div className="small muted">{everyLabel(r)}{nextDue ? ` · next ${fmtShortDate(nextDue)}` : ''} · ticket {r.leadDays} days before · {ownerHow(r)}{r.hours ? ` · about ${h(r.hours)} each${PER_YEAR[r.every] > 1 ? `, ${h(r.hours * PER_YEAR[r.every])} a year` : ''}` : ''}{r.steps ? ` · ${r.steps.split('\n').filter((l) => l.trim()).length}-step checklist` : ''}{r.sd ? ' · made in Service Desk' : ''}</div>
                  </div>
                  {rec.length > 0 && <span className="rt-dots" aria-label={`Last ${rec.length}: ${rec.map((x) => x.result).join(', ')}`}>{rec.map((x) => <span key={x.due} className={`rt-dot ${x.result.replace(' ', '-')}`} title={`${fmtShortDate(x.due)}: ${x.result}`} />)}</span>}
                  {edit && <button className="btn sm" onClick={() => setDraft({ ...r })}>Edit</button>}
                  {edit && <button className="btn sm ghost danger" onClick={() => { if (confirm(`Remove “${r.title}”? Tickets already created stay.`)) void commit([{ type: 'config.routine', data: { ...r, deleted: true } }]); }}>Remove</button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
