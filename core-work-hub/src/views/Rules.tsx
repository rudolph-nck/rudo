// Behind the curtain (managers only): every rule the hub applies to Service Desk data, with live counts and
// a ticket inspector, so the hub's numbers can be checked against Service Desk or an older dashboard.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { Icon, PriorityChip } from '../components/ui';
import { explainItem, isUnassigned, reconcileUnassigned, statusTable, unmatchedCategories, unmatchedTechnicians } from '../model/rules';
import { isOpen } from '../model/priority';
import { FEATURES, isOn } from '../model/features';
import type { WorkItem } from '../model/types';

const ago = (iso?: string) => {
  if (!iso) return 'never';
  const h = (Date.now() - new Date(iso).getTime()) / 36e5;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
};

function ItemList({ items, max = 50 }: { items: WorkItem[]; max?: number }) {
  const { openItem } = useUi();
  if (!items.length) return <div className="small muted">None.</div>;
  return (
    <ul className="rules-items">
      {items.slice(0, max).map((i) => (
        <li key={i.id}>
          <button className="linkish" onClick={() => openItem(i.id)}>#{i.source_id ?? i.id}</button>
          <span className="grow ellip">{i.title}</span>
          <span className="small muted">{i.source_status}</span>
          {i.owner && <span className="small muted">hub: {i.owner}</span>}
        </li>
      ))}
      {items.length > max && <li className="small muted">…and {items.length - max} more</li>}
    </ul>
  );
}

function Rule({ title, plain, children, open = false }: { title: string; plain: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="panel rules-rule" open={open}>
      <summary>
        <strong>{title}</strong>
        <div className="small muted">{plain}</div>
      </summary>
      <div className="rules-body">{children}</div>
    </details>
  );
}

export function Rules() {
  const { state } = useHub();
  const cfg = state.config;
  const rec = useMemo(() => reconcileUnassigned(state), [state]);
  const statuses = useMemo(() => statusTable(state), [state]);
  const techs = useMemo(() => unmatchedTechnicians(state), [state]);
  const cats = useMemo(() => unmatchedCategories(state), [state]);
  const counts = useMemo(() => {
    const all = [...state.items.values()];
    const sd = all.filter((i) => i.source === 'SD');
    return {
      sd: sd.length,
      sdOpen: sd.filter((i) => isOpen(cfg, i)).length,
      wrike: all.filter((i) => i.source === 'Wrike').length,
      hub: all.filter((i) => i.source === 'Hub').length,
      intake: all.filter((i) => isOpen(cfg, i) && i.column === 'Intake').length,
      ungraded: all.filter((i) => isOpen(cfg, i) && !i.graded).length,
      nonSdUnassigned: all.filter((i) => i.source !== 'SD' && isUnassigned(cfg, i)).length,
    };
  }, [state, cfg]);
  const [q, setQ] = useState('');
  const found = useMemo(() => {
    const k = q.trim().replace(/^#/, '').toLowerCase();
    if (!k) return undefined;
    return [...state.items.values()].find((i) => i.source_id?.toLowerCase() === k || i.id.toLowerCase() === k);
  }, [q, state]);
  const snap = state.snapshot;

  return (
    <div className="page rules">
      <div className="page-head">
        <div className="grow">
          <h1>Behind the curtain</h1>
          <div className="sub">The rules the hub runs on, with live counts. Only managers see this page.</div>
        </div>
      </div>

      <section className="panel rules-inspect">
        <label className="small" htmlFor="rules-q"><strong>Inspect a ticket</strong>: why is it where it is?</label>
        <div className="row" style={{ gap: 8, marginTop: 6 }}>
          <input id="rules-q" className="input" style={{ maxWidth: 220 }} placeholder="Ticket number, e.g. 48213" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && !found && <span className="small muted">No ticket with that number in the hub. It may be outside the export (another group, or closed more than 90 days ago).</span>}
        </div>
        {found && (
          <div className="rules-why">
            <div className="row" style={{ gap: 8, margin: '10px 0 6px' }}>
              <PriorityChip p={found.priority} />
              <strong className="ellip">#{found.source_id} {found.title}</strong>
            </div>
            <table className="rules-table">
              <tbody>
                {explainItem(state, found).map((w) => (
                  <tr key={w.label} className={w.flag ? 'flag' : ''}>
                    <th scope="row">{w.label}</th>
                    <td><strong>{w.value}</strong></td>
                    <td className="muted">{w.flag && <Icon name="bell" size={12} />} {w.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Rule open title={`Unassigned in Service Desk: ${rec.open.length}`} plain="Counted the way Service Desk counts it: an open Service Desk ticket with no technician is unassigned, even when someone owns it in the hub. The dashboard’s No owner tile is different: graded work nobody owns anywhere; tickets owned here but with no technician in Service Desk show in that tile’s note.">
        <table className="rules-table">
          <tbody>
            <tr><th scope="row">No technician in the Service Desk export (any status)</th><td><strong>{rec.noTech.length}</strong></td></tr>
            <tr><th scope="row">…of those, open in the hub (on the dashboard)</th><td><strong>{rec.open.length}</strong></td></tr>
            <tr className={rec.hubOwnerOnly.length ? 'flag' : ''}><th scope="row">…owned in the hub only: set the technician in Service Desk</th><td><strong>{rec.hubOwnerOnly.length}</strong></td></tr>
            <tr><th scope="row">…no owner anywhere</th><td><strong>{rec.nobody.length}</strong></td></tr>
            {rec.excluded.map((g) => <tr key={g.why}><th scope="row">Not counted: {g.why}</th><td><strong>{g.items.length}</strong></td></tr>)}
            {counts.nonSdUnassigned > 0 && <tr><th scope="row">Separately: Wrike and hub items with no owner (not in the dashboard number)</th><td><strong>{counts.nonSdUnassigned}</strong></td></tr>}
          </tbody>
        </table>
        <h3>No technician, by Service Desk status</h3>
        <table className="rules-table">
          <thead><tr><th>Status</th><th>Tickets</th><th>Counted open</th><th>Hub treats it as</th></tr></thead>
          <tbody>{rec.byStatus.map((s) => <tr key={s.status}><td>{s.status}</td><td>{s.count}</td><td>{s.open}</td><td className="muted">{s.treatment}</td></tr>)}</tbody>
        </table>
        <p className="small muted">
          If Service Desk shows a different number, the usual causes are: its view includes groups the export leaves out, it counts a status the hub treats as closed,
          or the export is older than what you're looking at (last export {ago(snap?.generatedAt)}).
        </p>
        <details><summary className="small">Owned in the hub only ({rec.hubOwnerOnly.length})</summary><ItemList items={rec.hubOwnerOnly} /></details>
        <details><summary className="small">No owner anywhere ({rec.nobody.length})</summary><ItemList items={rec.nobody} /></details>
        {rec.excluded.map((g) => <details key={g.why}><summary className="small">{g.why} ({g.items.length})</summary><ItemList items={g.items} /></details>)}
      </Rule>

      <Rule title="Open or closed" plain="A ticket is open until Service Desk gives it a closed status or someone moves it to Done. Closed tickets go to Done automatically.">
        <p className="small">Closed statuses: {cfg.closedStatuses.join(', ')}. Resolved statuses (still open): {cfg.resolvedStatuses.join(', ') || 'none'}. A * matches anything after it.</p>
        <table className="rules-table">
          <thead><tr><th>Service Desk status</th><th>Tickets</th><th>Hub treats it as</th></tr></thead>
          <tbody>{statuses.map((s) => <tr key={s.status}><td>{s.status}</td><td>{s.count}</td><td className="muted">{s.label}</td></tr>)}</tbody>
        </table>
      </Rule>

      <Rule title={`Who owns it${techs.length ? `: ${techs.length} unmatched name${techs.length === 1 ? '' : 's'}` : ''}`} plain="When Service Desk has a technician, that person owns the card. The hub only assigns tickets that have no technician, and reminds you to set the same person in Service Desk. Names are matched to Settings → People by Service Desk name, alternate names, then same last name and first three letters.">
        {techs.length ? (
          <>
            <p className="small">These technicians on open tickets don't match anyone. Add them as alternate names in Settings → People, or ignore them if they're outside the team.</p>
            <table className="rules-table"><tbody>{techs.map((t) => <tr key={t.name}><td>{t.name}</td><td>{t.count} open</td></tr>)}</tbody></table>
          </>
        ) : <p className="small muted">Every technician on an open ticket matches someone.</p>}
      </Rule>

      <Rule title={`Which system${cats.length ? `: ${cats.length} unmatched sub-categor${cats.length === 1 ? 'y' : 'ies'}` : ''}`} plain="Until a ticket is graded, its system comes from the Service Desk sub-category (or category), matched to a system's name or aliases in Settings. Grading sets it for good.">
        {cats.length ? (
          <>
            <p className="small">These sub-categories on open tickets don't match a system. Add them as aliases in Settings → Systems.</p>
            <table className="rules-table"><tbody>{cats.map((c) => <tr key={c.name}><td>{c.name}</td><td>{c.count} open</td></tr>)}</tbody></table>
          </>
        ) : <p className="small muted">Every sub-category on an open ticket matches a system.</p>}
      </Rule>

      <Rule title={`Intake: ${counts.intake} waiting`} plain="New tickets land in Intake until someone grades them (bucket, impact, urgency, effort). Grading gives them a priority and a place in the ranked list.">
        <p className="small">{counts.ungraded} open item{counts.ungraded === 1 ? '' : 's'} not graded yet. Until graded, priority comes from Service Desk: anything containing P1–P4 maps directly; Critical/Urgent → P1, High → P2, Medium/Normal → P3, Low → P4.</p>
      </Rule>

      <Rule title="Columns from Service Desk" plain="Some Service Desk statuses move the card on their own, and it can't be dragged until the status changes.">
        <table className="rules-table">
          <tbody>{Object.entries(cfg.statusColumns ?? {}).map(([k, v]) => <tr key={k}><td>{k}</td><td className="muted">{v ? `→ ${v}` : 'stays where the team put it'}</td></tr>)}</tbody>
        </table>
      </Rule>

      <Rule title={`Data: last export ${ago(snap?.generatedAt)}`} plain="Everything above is computed from the latest Service Desk export plus every change the team made in the hub, replayed in order.">
        <table className="rules-table">
          <tbody>
            <tr><th scope="row">Export taken</th><td>{snap?.generatedAt ? new Date(snap.generatedAt).toLocaleString() : 'none'}</td></tr>
            <tr><th scope="row">How</th><td>{snap?.mode === 'api' ? 'Sync script (Service Desk API)' : snap?.mode === 'csv' ? `CSV import${snap.importedFrom ? ` (${snap.importedFrom.file})` : ''}` : snap?.mode ?? '—'}</td></tr>
            <tr><th scope="row">Service Desk tickets</th><td>{counts.sd} ({counts.sdOpen} open)</td></tr>
            <tr><th scope="row">Wrike / hub items</th><td>{counts.wrike} / {counts.hub}</td></tr>
          </tbody>
        </table>
      </Rule>

      <Rule title="Rollout switches" plain="Which parts of the hub the team can see right now (Settings → Rollout).">
        <table className="rules-table">
          <tbody>{FEATURES.map((f) => <tr key={f.key}><td>{f.label}</td><td>{isOn(cfg, f.key) ? <span className="chip ok">On</span> : <span className="chip src">Off</span>}</td><td className="muted">{f.what}</td></tr>)}</tbody>
        </table>
      </Rule>
    </div>
  );
}
