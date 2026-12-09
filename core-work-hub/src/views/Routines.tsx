// Routine work and expiries: what's coming due, and (for the manager) the list of routines that create tickets.
import { useEffect, useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { Avatar, Icon, toast } from '../components/ui';
import { addDays, assignable, currentDispatch, findPerson, fmtShortDate, todayISO } from '../model/logic';
import { dueToCreate, EVERY_LABEL, upcoming, type Every, type Routine } from '../model/routines';
import { BUCKETS, type NewEvent } from '../model/types';
import { isAdmin } from '../sections';

/** Creates routine tickets when they come due. Runs on the manager's and the dispatcher's hub only. */
export function RoutineRunner() {
  const { state, me, role, readOnly, viewAs, commit, lastSync } = useHub();
  const due = useMemo(() => dueToCreate(state), [state]);
  useEffect(() => {
    if (!lastSync || readOnly || viewAs || !due.length) return;
    if (role !== 'manager' && currentDispatch(state.config)?.analyst !== me) return;
    const events: NewEvent[] = due.slice(0, 10).map((o) => ({
      type: 'item.create',
      item: o.id,
      data: {
        source: 'Hub',
        title: `${o.routine.kind === 'expiry' ? 'Expires' : 'Routine'}: ${o.routine.title} (due ${fmtShortDate(o.due)})`,
        description: [o.routine.notes, `Created automatically from Routine work (${EVERY_LABEL[o.routine.every].toLowerCase()}).`].filter(Boolean).join('\n\n'),
        bucket: o.routine.bucket ?? 'Maintenance',
        owner: o.routine.owner,
        due_by: o.due,
        system: o.routine.system,
      },
    }));
    void commit(events);
  }, [due.map((o) => o.id).join(','), lastSync]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

const blank = (): Routine => ({ id: `r${Date.now().toString(36)}`, title: '', kind: 'task', every: 'month', first: addDays(todayISO(), 7), leadDays: 7, bucket: 'Maintenance' });

export function Routines() {
  const { state, role, readOnly, commit } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const [draft, setDraft] = useState<Routine | null>(null);
  const occ = useMemo(() => upcoming(state, new Date(), 120), [state]);
  const today = todayISO();
  const edit = role === 'manager' && !readOnly;
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : '—');
  const expiries = occ.filter((o) => o.routine.kind === 'expiry');
  const save = async () => {
    if (!draft || !draft.title.trim()) return;
    if (await commit([{ type: 'config.routine', data: { ...draft, title: draft.title.trim(), leadDays: Math.max(0, Math.round(draft.leadDays)) } }])) { toast('Routine saved.'); setDraft(null); }
  };
  const statusOf = (o: (typeof occ)[number]) => {
    if (o.item) return o.item.column === 'Done' || o.item.sourceClosed ? ['ok', 'Done'] : ['src', 'Ticket open'];
    if (o.opensOn <= today) return ['warn', 'Ticket being created'];
    return ['', `Ticket appears ${fmtShortDate(o.opensOn)}`];
  };
  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>Routine work</h1>
          <div className="sub">Patching, reviews and expiry dates. Each one becomes a ticket by itself, a few days before it’s due, so nothing quietly expires.</div>
        </div>
        {edit && <div className="topbar-actions"><button className="btn primary" onClick={() => setDraft(blank())}><Icon name="plus" /> Add routine or expiry</button></div>}
      </div>

      {expiries.some((o) => o.due <= addDays(today, 30) && !(o.item && (o.item.column === 'Done' || o.item.sourceClosed))) && (
        <div className="banner warn-banner"><Icon name="clock" size={16} /> {expiries.filter((o) => o.due <= addDays(today, 30)).length} expir{expiries.filter((o) => o.due <= addDays(today, 30)).length === 1 ? 'y' : 'ies'} in the next 30 days.</div>
      )}

      {draft && (
        <section className="panel routine-form" aria-label="Routine">
          <label className="field grow"><span>What</span><input className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="e.g. Experian certificate" autoFocus /></label>
          <label className="field"><span>Kind</span>
            <select className="input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Routine['kind'], every: e.target.value === 'expiry' ? 'year' : draft.every, leadDays: e.target.value === 'expiry' ? Math.max(draft.leadDays, 30) : draft.leadDays })}>
              <option value="task">Routine task</option><option value="expiry">Expiry (certificate, password, license)</option>
            </select>
          </label>
          <label className="field"><span>{draft.kind === 'expiry' ? 'Expires on' : 'First due'}</span><input className="input" type="date" value={draft.first} onChange={(e) => setDraft({ ...draft, first: e.target.value })} /></label>
          <label className="field"><span>Repeats</span>
            <select className="input" value={draft.every} onChange={(e) => setDraft({ ...draft, every: e.target.value as Every })}>
              {(Object.keys(EVERY_LABEL) as Every[]).map((k) => <option key={k} value={k}>{EVERY_LABEL[k]}</option>)}
            </select>
          </label>
          <label className="field"><span>Ticket appears (days before)</span><input className="input" type="number" min={0} max={120} value={draft.leadDays} onChange={(e) => setDraft({ ...draft, leadDays: Number(e.target.value) })} style={{ width: 110 }} /></label>
          <label className="field"><span>Owner</span>
            <select className="input" value={draft.owner ?? ''} onChange={(e) => setDraft({ ...draft, owner: e.target.value || undefined })}>
              <option value="">Dispatcher assigns</option>
              {assignable(cfg).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
            </select>
          </label>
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
          <label className="field grow"><span>Notes for whoever does it</span><input className="input" value={draft.notes ?? ''} onChange={(e) => setDraft({ ...draft, notes: e.target.value || undefined })} placeholder="Where the renewal portal is, who to tell" /></label>
          <div className="row" style={{ gap: 8, alignSelf: 'flex-end' }}>
            <button className="btn" onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn primary" disabled={!draft.title.trim()} onClick={() => void save()}>Save</button>
          </div>
        </section>
      )}

      <section className="panel" aria-labelledby="rt-h">
        <div className="panel-head"><h2 id="rt-h" className="grow">Coming up</h2><span className="small muted">Next 4 months</span></div>
        {occ.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Due</th><th>What</th><th>Owner</th><th>Status</th></tr></thead>
              <tbody>
                {occ.map((o) => {
                  const [tone, label] = statusOf(o);
                  const soon = o.due <= addDays(today, 7) && !(o.item && (o.item.column === 'Done' || o.item.sourceClosed));
                  return (
                    <tr key={o.id}>
                      <td className="nowrap"><strong className={soon ? 'danger-text' : ''}>{fmtShortDate(o.due)}</strong><div className="small muted">{new Date(o.due + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' })}</div></td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          {o.routine.kind === 'expiry' ? <span className="chip bad">Expiry</span> : <span className="chip src">Routine</span>}
                          {o.item ? <button className="linkish strong" onClick={() => openItem(o.item!.id)}>{o.routine.title}</button> : <strong>{o.routine.title}</strong>}
                        </div>
                        <div className="small muted">{EVERY_LABEL[o.routine.every]}{o.routine.system ? ` · ${cfg.systems.find((s) => s.id === o.routine.system)?.name ?? o.routine.system}` : ''}</div>
                      </td>
                      <td>{o.routine.owner ? <div className="row nowrap" style={{ gap: 6 }}><Avatar user={o.routine.owner} config={cfg} />{name(o.routine.owner)}</div> : <span className="muted">Dispatcher assigns</span>}</td>
                      <td><span className={`chip ${tone}`}>{label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="small muted" style={{ padding: 16 }}>{isAdmin(role) ? 'Nothing set up yet. Add patching, reviews and certificate expiries so they turn into tickets on time.' : 'Nothing scheduled.'}</div>
        )}
      </section>

      {(cfg.routines?.length ?? 0) > 0 && (
        <section className="panel" aria-labelledby="rl-h">
          <div className="panel-head"><h2 id="rl-h" className="grow">All routines</h2></div>
          <ul className="routine-list">
            {[...(cfg.routines ?? [])].sort((a, b) => a.title.localeCompare(b.title)).map((r) => (
              <li key={r.id}>
                <span className={`chip ${r.kind === 'expiry' ? 'bad' : 'src'}`}>{r.kind === 'expiry' ? 'Expiry' : 'Routine'}</span>
                <strong className="grow">{r.title}</strong>
                <span className="small muted">{EVERY_LABEL[r.every]} · from {fmtShortDate(r.first)} · ticket {r.leadDays} days before · {r.owner ? name(r.owner) : 'dispatcher assigns'}</span>
                {edit && <button className="btn sm" onClick={() => setDraft({ ...r })}>Edit</button>}
                {edit && <button className="btn sm ghost danger" onClick={() => { if (confirm(`Remove “${r.title}”? Tickets already created stay.`)) void commit([{ type: 'config.routine', data: { ...r, deleted: true } }]); }}>Remove</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
