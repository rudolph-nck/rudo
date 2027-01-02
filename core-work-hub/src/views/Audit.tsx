import type { AuditEntry } from '../model/types';
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { Avatar, download, Icon } from '../components/ui';
import { describeEvent } from '../components/describe';
import { findPerson, todayISO } from '../model/logic';
import { toCsv } from '../model/csv';
import { verifyChains, type ChainReport } from '../model/chain';

/** Decisions: priority changes, forced priorities, holds with a reason, team scores, commitments, rollout and standard changes, feedback handled. */
const DECISION_TYPES = new Set(['item.reprioritize', 'item.expedite', 'team.score', 'item.commit', 'config.features', 'config.priorityStandard', 'feedback.resolve', 'config.rotation']);
function isDecision(a: AuditEntry) {
  if (a.rejected) return false;
  if (DECISION_TYPES.has(a.event.type)) return true;
  const d = (a.event.data ?? {}) as { reason?: string; override?: string };
  return a.event.type === 'item.move' && (!!d.reason || !!d.override);
}

const PAGE = 50;
/** "Today 7:53 PM" or "Dec 30 7:53 PM" (with the year only when it isn't this one); the full stamp goes in the tooltip. */
function shortStamp(ts: string, now = new Date()) {
  const d = new Date(ts);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `Today ${time}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })} ${time}`;
}

export function Audit() {
  const { state, problems, me } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const [onlyRejected, setOnlyRejected] = useState(false);
  const [decisions, setDecisions] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const rows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return [...state.audit]
      .reverse()
      .filter((a) => (!who || a.file === who) && (!onlyRejected || a.rejected) && (!decisions || isDecision(a)))
      .filter((a) => {
        if (!ql) return true;
        const it = 'item' in a.event && a.event.item ? state.items.get(a.event.item) : undefined;
        return (it?.title ?? '').toLowerCase().includes(ql) || describeEvent(a.event, cfg).toLowerCase().includes(ql);
      });
  }, [state.audit, state.items, who, q, onlyRejected, decisions, cfg]);
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '';

  // How long an interruption took is for the manager and the person themselves: it is left out of anyone else's export.
  const seesMinutes = findPerson(cfg, me)?.role === 'manager';
  const shown = (a: (typeof state.audit)[number]): unknown => {
    const d = a.event.data as Record<string, unknown> | undefined;
    if (a.event.type !== 'interrupt.note' || !d || !('minutes' in d) || seesMinutes || a.file === me) return d;
    const { minutes: _m, ...rest } = d;
    return rest;
  };
  const exportCsv = () =>
    download(
      `core-hub-audit-${todayISO()}.csv`,
      toCsv([
        ['ts', 'file', 'user_field', 'type', 'item', 'title', 'description', 'before', 'data', 'rejected'],
        ...state.audit.map((a) => {
          const it = 'item' in a.event && a.event.item ? state.items.get(a.event.item) : undefined;
          return [a.event.ts, a.file, a.event.user, a.event.type, 'item' in a.event ? a.event.item : '', it?.title, describeEvent(a.event, cfg), JSON.stringify(a.event.before ?? {}), JSON.stringify(shown(a)), a.rejected];
        }),
      ]),
    );

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1 title="Every change: who, what, when, before and after. Read straight from the append-only change files.">Audit log</h1>
        </div>
        <div className="topbar-actions">
          <button className="btn" onClick={exportCsv}><Icon name="download" /> Export CSV</button>
        </div>
      </div>
      <TrailCheck name={name} />
      {problems.length > 0 && (
        <div className="banner error" role="alert">
          <div>{problems.slice(0, 5).map((p) => <div key={p}>{p}</div>)}</div>
        </div>
      )}
      {state.conflicts.length > 0 && (
        <section className="panel" aria-labelledby="cf">
          <div className="panel-head"><h2 id="cf">Sync conflicts ({state.conflicts.length})</h2><span className="small muted">Service Desk changed a field after the hub did; the source value was kept.</span></div>
          <table className="table">
            <thead><tr><th>When</th><th>Item</th><th>Field</th><th>Hub value</th><th>Source value (kept)</th></tr></thead>
            <tbody>
              {state.conflicts.map((c) => (
                <tr key={c.item + c.field + c.ts}>
                  <td>{new Date(c.ts).toLocaleString()}</td>
                  <td><button className="btn ghost sm" onClick={() => openItem(c.item)}>{state.items.get(c.item)?.title ?? c.item}</button></td>
                  <td>{c.field}</td>
                  <td>{c.field === 'owner' ? name(String(c.hubValue ?? '')) : String(c.hubValue ?? '—')} <span className="muted">({name(c.hubUser)})</span></td>
                  <td>{c.field === 'owner' ? name(String(c.sourceValue ?? '')) : String(c.sourceValue ?? '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <div className="filters">
        <select aria-label="Filter by person" value={who} onChange={(e) => { setWho(e.target.value); setLimit(PAGE); }}>
          <option value="">Everyone</option>
          {cfg.people.map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
        </select>
        <input className="input" style={{ maxWidth: 280, minHeight: 40 }} aria-label="Search" placeholder="Search title or change" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="toggle"><input type="checkbox" checked={decisions} onChange={(e) => setDecisions(e.target.checked)} />Decisions only</label>
        <label className="toggle"><input type="checkbox" checked={onlyRejected} onChange={(e) => setOnlyRejected(e.target.checked)} />Only ignored changes</label>
        <span className="muted small">{rows.length} changes</span>
      </div>
      <section className="panel table-wrap">
        <table className="table au-table">
          <thead><tr><th>When</th><th>Who</th><th>Item</th><th>Change</th></tr></thead>
          <tbody>
            {rows.slice(0, limit).map((a) => {
              const it = 'item' in a.event && a.event.item ? state.items.get(a.event.item) : undefined;
              return (
                <tr key={a.event.id + a.file}>
                  <td style={{ whiteSpace: 'nowrap' }} title={new Date(a.event.ts).toLocaleString()}>{shortStamp(a.event.ts)}</td>
                  <td><div className="row"><Avatar user={a.file} config={cfg} />{name(a.file)}</div></td>
                  <td className="au-item">{it ? <button className="linkish" title={it.title} onClick={() => openItem(it.id)}>{it.title}</button> : <span className="muted">—</span>}</td>
                  <td>
                    {describeEvent(a.event, cfg)}
                    {a.rejected && <span className="chip bad" style={{ marginLeft: 6 }}>Ignored: {a.rejected}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length > limit && (
          <div className="pg-more">
            <span className="small muted">Showing {limit} of {rows.length}</span>
            <button className="btn sm" onClick={() => setLimit((l) => l + PAGE * 2)}>Show more</button>
            <button className="btn sm ghost" onClick={() => setLimit(rows.length)}>Show all</button>
          </div>
        )}
      </section>
    </div>
  );
}

/** Checks the helper's hash chain over the raw change files: edits, removals, hand-written lines and rewrites show. */
function TrailCheck({ name }: { name: (u?: string) => string }) {
  const { store } = useHub();
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<ChainReport | null>(null);
  const [err, setErr] = useState('');
  if (!store.readRawChanges) return null;
  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      setR(await verifyChains(await store.readRawChanges!()));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const ok = r && r.problems.length === 0;
  return (
    <section className="panel" aria-labelledby="trail" data-testid="trail-check">
      <div className="panel-head">
        <h2 id="trail" className="grow" title="The helper stamps each change with its own clock and links it to the one before. This checks nothing was edited, removed or slipped in.">Audit trail check</h2>
        <button className="btn sm" onClick={run} disabled={busy}>{busy ? 'Checking…' : r ? 'Check again' : 'Check the audit trail'}</button>
      </div>
      {err && <div className="banner error">Couldn't read the change files: {err}</div>}
      {r && (
        <div className="trail-result">
          <div className={ok ? 'banner ok' : 'banner error'} role="status">
            {ok
              ? `Intact. ${r.stamped} stamped change${r.stamped === 1 ? '' : 's'} across ${r.files} file${r.files === 1 ? '' : 's'} check out${r.witnessed ? `, ${r.witnessed} cross-checked against other people's files` : ''}.`
              : `${r.problems.length} problem${r.problems.length === 1 ? '' : 's'} found. Someone may have changed a change file by hand.`}
            {r.legacy > 0 && <span className="muted"> {r.legacy} older change{r.legacy === 1 ? '' : 's'} from before the check started can't be verified.</span>}
          </div>
          {r.problems.length > 0 && (
            <table className="table">
              <thead><tr><th>Whose file</th><th>Line</th><th>What's wrong</th></tr></thead>
              <tbody>
                {r.problems.slice(0, 50).map((p) => (
                  <tr key={p.user + p.line + p.what}><td>{name(p.user)}</td><td>{p.line}</td><td>{p.what}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
