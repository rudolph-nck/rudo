import { newTicketUnder, SdConnectDialog, teamGroup, techIdFor, useSd } from '../components/ServiceDesk';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNav } from '../nav';
import { useHub } from '../store/hub';
import { canEditSettings } from '../sections';
import { Avatar, download, Icon, ListInput, toast } from '../components/ui';
import { addDays, analysts, fmtShortDate, assignable, findPerson, personForSourceName, personWipLimit, ownerList, DEFAULT_CAPACITY_BY_LEVEL } from '../model/logic';
import { isStatus } from '../model/replay';
import { priorityStandardOf } from '../model/priority';
import { DEFAULT_IMPORT_FILE } from '../store/autoimport';
import { importTicketRows, importTicketsCsv, mergeSnapshot, type CsvImportResult } from '../model/csv';
import { readXlsx } from '../model/xlsx';
import { BUCKETS, BUCKET_LABEL, LEVEL_LABEL, TIME_BUCKETS, PRIORITIES, type Level, type TimeBucket, type Bucket, type NewEvent, type Priority, type PriorityStandard, type PriorityTarget, type Source, type SystemOwnership } from '../model/types';
import { DemoStore } from '../store/storage';
import { FeedbackInbox } from '../components/Feedback';
import { TeamsSettings } from '../components/TeamsPost';
import { FEATURES, PHASES, PIECES, isOn, phaseOf, type FeatureKey } from '../model/features';
import { matchPastedSprints, sprintAt, sprintByNumber, sprintEpoch } from '../model/sprints';
import { fmtSprintDates } from './Sprint';

/** CAB approvals list only changes raised by the team; this adds the odd person from outside it (e.g. Matt). */
function CabAlsoFrom() {
  const { state, commit } = useHub();
  const saved = (state.config.cab?.alsoFrom ?? []).join(', ');
  const [text, setText] = useState(saved);
  const list = text.split(',').map((x) => x.trim()).filter(Boolean);
  return (
    <div className="row" style={{ alignItems: 'flex-end', gap: 8, marginBottom: 12 }}>
      <label className="field grow" style={{ margin: 0 }}>
        <span>CAB approvals: also show changes raised by <span className="muted">(changes from the team always show; separate names with commas)</span></span>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Matt" />
      </label>
      <button className="btn" disabled={list.join(', ') === saved} onClick={async () => { if (await commit([{ type: 'config.cab', data: { alsoFrom: list } }])) toast('Saved.'); }}>Save</button>
    </div>
  );
}

/** Team switch for saving to Service Desk from the hub (each person still connects their own account). */
function SdWrites() {
  const { state, commit } = useHub();
  const sd = useSd();
  const on = state.config.serviceDesk?.writes !== false;
  const [open, setOpen] = useState(false);
  return (
    <div className="stack" style={{ gap: 6, marginBottom: 12 }}>
      <label className="row" style={{ gap: 8 }}>
        <input type="checkbox" checked={on} onChange={async (e) => { if (await commit([{ type: 'config.serviceDesk', data: { writes: e.target.checked } }])) toast(e.target.checked ? 'People can save to Service Desk from the hub.' : 'Saving to Service Desk is off for everyone. The hub is read-only again.'); }} />
        <span><strong>Let people save to Service Desk from the hub</strong> <span className="muted">(posting updates and picking up tickets, under their own name)</span></span>
      </label>
      <div className="small muted">
        Your connection: {!sd.api ? 'open the hub from the desktop icon to see it.' : !sd.status?.appInstalled ? 'not set up on this PC yet.' : sd.status.connected ? 'connected.' : 'not connected.'}{' '}
        {sd.api && <button className="linkish small" onClick={() => setOpen(true)}>Manage</button>}
      </div>
      {open && <SdConnectDialog open onClose={() => setOpen(false)} />}
      <NewTicketPlace />
    </div>
  );
}

/** Where tickets made from the hub (New work → New Service Desk ticket) go: group, and the "New Work" template etc. */
function NewTicketPlace() {
  const { state, commit } = useHub();
  const auto = teamGroup({ ...state, config: { ...state.config, serviceDesk: { ...state.config.serviceDesk, group: undefined } } });
  const [group, setGroup] = useState(state.config.serviceDesk?.group ?? '');
  const [under, setUnder] = useState(newTicketUnder(state));
  const dirty = group.trim() !== (state.config.serviceDesk?.group ?? '') || under.trim() !== newTicketUnder(state);
  return (
    <div className="stack" style={{ gap: 6, marginTop: 8 }} data-testid="sd-new-place">
      <strong className="small">New tickets made from the hub</strong>
      <div className="grid2">
        <label className="field"><span>Group</span><input className="input" value={group} maxLength={100} placeholder={auto ? `${auto} (most of the team’s tickets)` : 'e.g. IT Core'} onChange={(e) => setGroup(e.target.value)} aria-label="Group for new tickets" /></label>
        <label className="field"><span>File under <span className="muted">(template, request type, category or status)</span></span><input className="input" value={under} maxLength={100} placeholder="New Work" onChange={(e) => setUnder(e.target.value)} aria-label="File new tickets under" /></label>
      </div>
      <div className="row"><button className="btn sm" disabled={!dirty} onClick={async () => { if (await commit([{ type: 'config.serviceDesk', data: { group: group.trim() || null, newUnder: under.trim() || null } }])) toast('New tickets will go there.'); }}>Save</button>
        <span className="small muted">Spelled as in Service Desk. The helper finds whether it’s a template, request type, category or status.</span></div>
    </div>
  );
}

function DataImport() {
  const { state, me, role, readOnly, writeSnapshot, store, commit, importStatus: ai } = useHub();
  const [source, setSource] = useState<Source>('SD');
  const [tpl, setTpl] = useState(() => localStorage.getItem('cwh.urlTpl.SD') ?? state.config.ticketUrls.SD ?? '');
  const [res, setRes] = useState<CsvImportResult>();
  const snap = state.snapshot;
  const manager = role === 'manager' && !readOnly;
  return (
    <Fold k="data" id="data-h" title="Ticket data">
      <div className="modal-body">
        <dl className="kv">
          <dt>Folder</dt><dd>{store.label}</dd>
          <dt>tickets.json</dt>
          <dd>{snap ? `${snap.items.length} items · ${snap.mode === 'api' ? 'live from the Service Desk API' : snap.mode} · written ${new Date(snap.generatedAt).toLocaleString()} by ${snap.generatedBy}` : 'Not found yet. Import a CSV or run the sync script.'}</dd>
          {snap?.mode === 'api' && (
            <>
              <dt>Change approvals</dt>
              <dd data-testid="changes-status">
                {snap.changesError ? <span className="danger-text">{snap.changesError} (usually the connection needs the SDPOnDemand.changes.READ scope: run Connect-ZohoServiceDesk.ps1 again).</span>
                  : snap.changes ? `${snap.changes.length} open change${snap.changes.length === 1 ? '' : 's'} read${snap.changesAt ? ` ${new Date(snap.changesAt).toLocaleString()}` : ''}. Approvers see the ones raised by the team on My work.`
                  : 'Not read yet. The sync script reads them once the connection has the changes.READ scope.'}
              </dd>
            </>
          )}
          <dt>Auto-import</dt>
          <dd data-testid="autoimport-status">
            {state.config.autoImport?.enabled === false ? (
              'Off (autoImport.enabled is false in hub-config.json).'
            ) : !ai ? (
              <>Waiting for <code>import\{state.config.autoImport?.file || DEFAULT_IMPORT_FILE}</code> in the hub folder. When a scheduled export drops it there, any open hub imports it within about 20 seconds of each change.</>
            ) : (
              <>
                <code>import\{ai.file}</code>
                {ai.lastModified ? ` · exported ${new Date(ai.lastModified).toLocaleString()}` : ''}
                {ai.error ? <span className="danger-text"> · {ai.error}</span> : ai.waiting ? ' · new file, importing shortly…' : ai.importedAt ? ` · imported ${new Date(ai.importedAt).toLocaleString()}${ai.count ? ` (${ai.count} tickets, ${ai.open} open)` : ''}` : ''}
                {ai.lastModified && Date.now() - ai.lastModified > 3 * 3600_000 && <span className="danger-text"> · over 3 hours old: check the scheduled export.</span>}
              </>
            )}
          </dd>
        </dl>
        {manager && <CabAlsoFrom />}
        {manager && <SdWrites />}
        {manager ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              {snap?.mode === 'api'
                ? 'Tickets come from the Service Desk sync on your PC, so you don’t need to import anything. Keep this as a backup: if the sync stops, export from Service Desk as CSV and import it here. Wrike exports are imported here too.'
                : 'Phase 0: export open Core requests (plus requests closed in the last 90 days) from Service Desk as CSV and import them here.'}
              Only metadata is kept: ID, subject, requester, status, priority, technician, group, dates. Descriptions are dropped and card or account numbers in subjects are masked.
            </p>
            <div className="grid2">
              <label className="field">
                <span>Source</span>
                <select className="input" value={source} onChange={(e) => { const s = e.target.value as Source; setSource(s); setTpl(localStorage.getItem('cwh.urlTpl.' + s) ?? (s === 'Wrike' ? 'https://www.wrike.com/open.htm?id={id}' : tpl)); }}>
                  <option value="SD">Service Desk Plus export</option>
                  <option value="Wrike">Wrike export</option>
                </select>
              </label>
              <label className="field">
                <span>Link pattern ({'{id}'} = INC-79744, {'{num}'} = 79744)</span>
                <input className="input" value={tpl} onChange={(e) => setTpl(e.target.value)} />
              </label>
            </div>
            <label className="field">
              <span>Export file (CSV, or Excel .xlsx as Wrike exports it)</span>
              <input
                className="input"
                type="file"
                accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const opts = { urlTemplate: tpl, isClosed: (st: string) => isStatus(state.config.closedStatuses, st) };
                  try {
                    if (/\.xlsx$/i.test(f.name)) {
                      const sheet = await readXlsx(await f.arrayBuffer());
                      setRes(importTicketRows(sheet.rows, source, { ...opts, links: sheet.links }));
                    } else setRes(importTicketsCsv(await f.text(), source, opts));
                  } catch (err) {
                    toast(`Couldn’t read that file: ${(err as Error).message}`);
                  }
                }}
              />
            </label>
            {res && (
              <div className="stack">
                <div className={`banner ${res.tickets.length ? 'info' : 'error'}`}>
                  {res.tickets.length} {source === 'Wrike' ? 'Wrike items' : 'tickets'} ready ({res.tickets.filter((t) => !isStatus(state.config.closedStatuses, t.source_status)).length} open{source === 'Wrike' ? '' : ', the rest closed (kept for rankings and goals)'})
                  {res.skippedOldClosed ? `; ${res.skippedOldClosed} ${source === 'Wrike' ? 'cancelled or completed' : 'older closed'} left out` : ''}
                  {res.skippedHeadings ? `; ${res.skippedHeadings} group headings skipped` : ''}. Columns matched: {Object.entries(res.columns).map(([k, v]) => `${v} → ${k}`).join(', ') || 'none'}.
                </div>
                <TechnicianMap
                  key={source + res.tickets.length}
                  source={source}
                  tickets={res.tickets}
                  onSave={async (pairs) => {
                    // Service Desk names go in sdName; other systems' spellings are kept as extra aliases.
                    const ev: NewEvent[] = pairs.map(([username, n]): NewEvent => {
                      const p = findPerson(state.config, username);
                      return source === 'SD'
                        ? { type: 'config.person', data: { username, sdName: n } }
                        : { type: 'config.person', data: { username, aliases: [...new Set([...(p?.aliases ?? []), n])] } };
                    });
                    if (await commit(ev)) toast('Names saved.');
                  }}
                />
                {res.warnings.length > 0 && <div className="banner warn"><div>{res.warnings.slice(0, 6).map((w) => <div key={w}>{w}</div>)}{res.warnings.length > 6 && <div>…and {res.warnings.length - 6} more</div>}</div></div>}
                <div className="row">
                  <button
                    className="btn primary"
                    disabled={!res.tickets.length}
                    onClick={async () => {
                      try { localStorage.setItem('cwh.urlTpl.' + source, tpl); } catch { /* ignore */ }
                      try {
                        await writeSnapshot(mergeSnapshot(state.snapshot, res.tickets, source, me, 'csv'));
                      } catch (e) {
                        return toast(`Not saved: ${(e as Error).message}. tickets.json is unchanged.`);
                      }
                      toast(`tickets.json updated with ${res.tickets.length} ${source} items.`);
                      setRes(undefined);
                    }}
                  >
                    <Icon name="upload" /> Replace {source} items in tickets.json
                  </button>
                  <span className="small muted">Items missing from this export stay on the board only if the hub created them.</span>
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Nick imports ticket data. The sync script refreshes it every 15 minutes once Phase 1 is live.</p>
        )}
        {store instanceof DemoStore && (
          <div className="row">
            <button className="btn danger" onClick={() => { if (confirm('Reset all demo data in this browser?')) { store.reset(); location.reload(); } }}>Reset demo data</button>
          </div>
        )}
      </div>
    </Fold>
  );
}

/** Service Desk technician -> hub person. Prefilled by name matching; Nick confirms or corrects. */
function TechnicianMap({ tickets, onSave, source }: { tickets: { source_owner?: string; source_status: string }[]; onSave: (pairs: [string, string][]) => void; source: string }) {
  const { state } = useHub();
  const cfg = state.config;
  const counts = new Map<string, number>();
  // Wrike can list several assignees in one cell: count each person.
  const split = (s?: string) => (s ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  tickets.forEach((t) => !isStatus(cfg.closedStatuses, t.source_status) && split(t.source_owner).forEach((n) => counts.set(n, (counts.get(n) ?? 0) + 1)));
  tickets.forEach((t) => split(t.source_owner).forEach((n) => !counts.has(n) && counts.set(n, 0)));
  const names = [...counts.keys()].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
  const [map, setMap] = useState<Record<string, string>>(() => Object.fromEntries(names.map((n) => [n, personForSourceName(cfg, n)?.username ?? ''])));
  if (!names.length) return null;
  const people = assignable(cfg);
  return (
    <div className="panel" style={{ boxShadow: 'none' }}>
      <div className="panel-head">
        <h3 className="grow">{source === 'SD' ? 'Service Desk technicians' : `${source} assignees`}</h3>
        <span className="small muted">{source === 'SD' ? 'Service Desk' : source} assigns the work. Match each name to a hub person, or leave “Not on the hub”.</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Name in {source === 'SD' ? 'Service Desk' : source}</th><th className="num">Open items</th><th>Hub person</th></tr></thead>
          <tbody>
            {names.map((n) => (
              <tr key={n}>
                <td>{n}</td>
                <td className="num">{counts.get(n) || ''}</td>
                <td>
                  <select className="input" aria-label={`Hub person for ${n}`} value={map[n] ?? ''} onChange={(e) => setMap({ ...map, [n]: e.target.value })}>
                    <option value="">Not on the hub</option>
                    {people.map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ padding: 12 }}>
        <button
          className="btn"
          onClick={() => {
            const pairs = Object.entries(map).filter(([, u]) => u).map(([n, u]) => [u, n] as [string, string]);
            const dup = pairs.map(([u]) => u).find((u, i, a) => a.indexOf(u) !== i);
            if (dup) return toast(`${findPerson(cfg, dup)?.name} is matched to two technicians; pick one.`);
            onSave(pairs.filter(([u, n]) => findPerson(cfg, u)?.sdName !== n && !(findPerson(cfg, u)?.aliases ?? []).includes(n)));
          }}
        >
          Save names
        </button>
      </div>
    </div>
  );
}

function WipSettings() {
  const { state, commit } = useHub();
  const cfg = state.config;
  const edit = useCanEditSettings();
  return (
    <Fold k="wip" id="wip-h" title="WIP limits" hint="Start at 1–2 items in Doing">
      <table className="table">
        <thead><tr><th>Analyst</th><th>Level</th><th>Doing limit</th>{BUCKETS.map((b) => <th key={b}>{BUCKET_LABEL[b]} limit</th>)}</tr></thead>
        <tbody>
          {analysts(cfg).map((p) => (
            <tr key={p.username}>
              <td><div className="row"><Avatar user={p.username} config={cfg} />{p.name}</div></td>
              <td>
                <select className="input" style={{ width: 'auto' }} aria-label={`${p.name} level`} disabled={!edit} value={p.level ?? ''} onChange={(e) => void commit([{ type: 'config.person', data: { username: p.username, level: (e.target.value || null) as Level | null } }])}>
                  <option value="">—</option>
                  {(['senior', 'mid', 'junior'] as Level[]).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
                </select>
              </td>
              <td>
                <input className="input" style={{ width: 90 }} type="number" min={1} max={9} aria-label={`${p.name} Doing limit`} disabled={!edit} defaultValue={personWipLimit(cfg, p.username)}
                  onBlur={(e) => { const v = Number(e.target.value); if (v >= 1 && v !== personWipLimit(cfg, p.username)) void commit([{ type: 'config.person', data: { username: p.username, wipLimit: v } }]); }} />
              </td>
              {BUCKETS.map((b) => (
                <td key={b}>
                  <input className="input" style={{ width: 90 }} type="number" min={0} max={9} placeholder="—" aria-label={`${p.name} ${b} limit`} disabled={!edit} defaultValue={p.bucketWip?.[b] ?? ''}
                    onBlur={(e) => {
                      const v = e.target.value === '' ? undefined : Number(e.target.value);
                      if (v === p.bucketWip?.[b]) return;
                      const next = { ...(p.bucketWip ?? {}) } as Partial<Record<Bucket, number>>;
                      if (v === undefined) delete next[b]; else next[b] = v;
                      void commit([{ type: 'config.person', data: { username: p.username, bucketWip: next } }]);
                    }} />
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <td><strong>Whole team</strong></td>
            <td />
            <td className="muted small">per bucket →</td>
            {BUCKETS.map((b) => (
              <td key={b}>
                <input className="input" style={{ width: 90 }} type="number" min={0} max={30} placeholder="—" aria-label={`Team ${b} limit`} disabled={!edit} defaultValue={cfg.bucketWip[b] ?? ''}
                  onBlur={(e) => {
                    const v = e.target.value === '' ? null : Number(e.target.value);
                    if ((v ?? undefined) === cfg.bucketWip[b]) return;
                    void commit([{ type: 'config.bucketWip', data: { [b]: v } as Partial<Record<Bucket, number>> }]);
                  }} />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </Fold>
  );
}

function CapacitySettings() {
  const { state, commit } = useHub();
  const cfg = state.config;
  const edit = useCanEditSettings();
  const rows: (Level | 'support')[] = ['senior', 'mid', 'junior', 'support'];
  const by = { ...DEFAULT_CAPACITY_BY_LEVEL, ...(cfg.capacityByLevel ?? {}) } as Record<Level | 'support', Record<TimeBucket, number>>;
  return (
    <Fold k="capacity" id="cap-h" title="Weekly time split by level" tip="Hours per week the Team page measures each person against. Support week applies automatically during someone's shift.">
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Level</th>{TIME_BUCKETS.map((b) => <th key={b.key}>{b.label}</th>)}<th>Total</th></tr></thead>
          <tbody>
            {rows.map((l) => {
              const h = by[l];
              const total = TIME_BUCKETS.reduce((t, b) => t + (h[b.key] ?? 0), 0);
              return (
                <tr key={l}>
                  <td><strong>{l === 'support' ? 'On support week' : LEVEL_LABEL[l]}</strong>{l !== 'support' && <div className="small muted">{analysts(cfg).filter((p) => p.level === l).map((p) => p.name).join(', ') || 'nobody yet'}</div>}</td>
                  {TIME_BUCKETS.map((b) => (
                    <td key={b.key}>
                      <input className="input" style={{ width: 70 }} type="number" min={0} max={40} aria-label={`${l} ${b.label} hours`} disabled={!edit} defaultValue={h[b.key] ?? 0}
                        onBlur={(e) => { const v = Number(e.target.value); if (v !== h[b.key]) void commit([{ type: 'config.capacity', data: { level: l, hours: { ...h, [b.key]: v } } }]); }} />
                      <div className="small muted">{total ? Math.round(((h[b.key] ?? 0) / total) * 100) : 0}%</div>
                    </td>
                  ))}
                  <td>{total} h</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Fold>
  );
}

function SystemsSettings() {
  const { state, commit } = useHub();
  const cfg = state.config;
  const edit = useCanEditSettings();
  const people = assignable(cfg);
  const [draft, setDraft] = useState<SystemOwnership | null>(null);
  const PersonSel = ({ v, on, label }: { v?: string; on: (x?: string) => void; label: string }) => (
    <select className="input" aria-label={label} value={v ?? ''} onChange={(e) => on(e.target.value || undefined)}>
      <option value="">—</option>
      {people.map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
    </select>
  );
  // A slot that can hold several people in order: one picker per person, plus "add".
  const OwnersSel = ({ v, on, label }: { v?: string | string[]; on: (x?: string | string[]) => void; label: string }) => {
    const list = ownerList(v);
    const set = (next: string[]) => on(next.length > 1 ? next : next[0]);
    return (
      <div className="stack" style={{ gap: 4 }}>
        {(list.length ? list : ['']).map((u, i) => (
          <PersonSel key={i} label={`${label} ${i + 1}`} v={u || undefined} on={(x) => set(x ? Object.assign([...list], { [i]: x }) : list.filter((_, j) => j !== i))} />
        ))}
        {list.length > 0 && list.length < 4 && <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set([...list, people.find((p) => !list.includes(p.username) && p.username !== draft?.primary)?.username ?? list[0]])}>+ add</button>}
      </div>
    );
  };
  const names = (v?: string | string[]) => ownerList(v).map((u) => findPerson(cfg, u)?.name ?? u).join(' / ') || '—';
  const critClass = (c?: string) => (c === 'Critical' ? 'p1' : c === 'High' ? 'p2' : c === 'Medium' ? 'p3' : 'p4');
  return (
    <Fold k="systems" id="sys-h" title="Ownership map" tip="Grading suggests owners from this map, alternating primary and secondary.">
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>System</th><th>SD sub-categories</th><th>Primary</th><th>Secondary</th><th>Third backup</th><th>Criticality</th><th><span className="sr-only">Edit</span></th></tr></thead>
          <tbody>
            {cfg.systems.map((s) =>
              draft?.id === s.id ? (
                <tr key={s.id}>
                  <td><input className="input" aria-label="System name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /><input className="input" style={{ marginTop: 6 }} aria-label="Runbook link" placeholder="Runbook link (optional)" value={draft.runbook ?? ''} onChange={(e) => setDraft({ ...draft, runbook: e.target.value.trim() || undefined })} /></td>
                  <td><ListInput aria-label="Service Desk sub-categories, comma separated" placeholder="Symitar Quest, SymXchange" value={draft.aliases ?? []} onChange={(l) => setDraft({ ...draft, aliases: l })} /></td>
                  <td><PersonSel label="Primary" v={draft.primary} on={(x) => setDraft({ ...draft, primary: x })} /></td>
                  <td><OwnersSel label="Secondary" v={draft.secondary} on={(x) => setDraft({ ...draft, secondary: x })} /></td>
                  <td><OwnersSel label="Third backup" v={draft.third} on={(x) => setDraft({ ...draft, third: x })} /></td>
                  <td><select className="input" aria-label="Criticality" value={draft.criticality ?? ''} onChange={(e) => setDraft({ ...draft, criticality: (e.target.value || undefined) as SystemOwnership['criticality'] })}><option value="">—</option><option>Critical</option><option>High</option><option>Medium</option><option>Low</option></select></td>
                  <td className="row">
                    <button className="btn sm primary" onClick={async () => { if (await commit([{ type: 'config.system', data: draft }])) setDraft(null); }}>Save</button>
                    <button className="btn sm" onClick={() => setDraft(null)}>Cancel</button>
                  </td>
                </tr>
              ) : (
                <tr key={s.id}>
                  <td><strong>{s.name}</strong>{s.runbook && <div><a className="small" href={s.runbook} target="_blank" rel="noreferrer">Runbook</a></div>}</td>
                  <td className="small muted">{s.aliases?.join(', ') || '—'}</td>
                  <td>{findPerson(cfg, s.primary)?.name ?? '—'}</td>
                  <td>{names(s.secondary)}</td>
                  <td>{names(s.third)}</td>
                  <td>{s.criticality ? <span className={`chip ${critClass(s.criticality)}`}>{s.criticality}</span> : '—'}</td>
                  <td>{edit && <div className="row"><button className="btn sm" onClick={() => setDraft({ ...s })}>Edit</button><button className="btn sm ghost danger" onClick={() => confirm(`Remove ${s.name} from the map?`) && commit([{ type: 'config.system', data: { ...s, deleted: true } }])}>Remove</button></div>}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {edit && !draft && (
        <div style={{ padding: 14 }}>
          <button className="btn" onClick={() => setDraft({ id: 'sys-' + Date.now().toString(36), name: 'New system' })}><Icon name="plus" /> Add system</button>
        </div>
      )}
      {draft && !cfg.systems.some((s) => s.id === draft.id) && (
        <div className="row wrap" style={{ padding: 14 }}>
          <label className="field grow"><span>Name</span><input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="field"><span>Primary</span><PersonSel label="Primary" v={draft.primary} on={(x) => setDraft({ ...draft, primary: x })} /></label>
          <label className="field"><span>Secondary</span><OwnersSel label="Secondary" v={draft.secondary} on={(x) => setDraft({ ...draft, secondary: x })} /></label>
          <button className="btn primary" style={{ alignSelf: 'flex-end' }} onClick={async () => { if (draft.name.trim() && (await commit([{ type: 'config.system', data: draft }]))) setDraft(null); }}>Add</button>
          <button className="btn" style={{ alignSelf: 'flex-end' }} onClick={() => setDraft(null)}>Cancel</button>
        </div>
      )}
    </Fold>
  );
}

/** Managers, and anyone given "settings": true in hub-config.json, can change settings (not people or roles). */
function useCanEditSettings() {
  const { role, state, me, readOnly } = useHub();
  return canEditSettings(role, state.config, me) && !readOnly;
}

function PeopleSettings() {
  const { state, store, role, readOnly } = useHub();
  const cfg = state.config;
  return (
    <Fold k="people" id="ppl-h" title="People and roles" tip="Edit hub-config.json in the shared folder to change people, usernames or roles.">
      <table className="table">
        <thead><tr><th>Name</th><th>Windows username</th><th>Change file</th><th>Role</th><th>Service Desk name</th><th title="Used to assign them in Service Desk. Learned by the sync from tickets they already have.">Service Desk ID</th></tr></thead>
        <tbody>
          {cfg.people.map((p) => (
            <tr key={p.username}>
              <td><div className="row"><Avatar user={p.username} config={cfg} />{p.name}</div></td>
              <td><code>{p.username}</code></td>
              <td><code>changes/{p.username}.jsonl</code></td>
              <td>{p.role === 'manager' ? 'Manager' : p.role === 'analyst' ? 'Analyst' : 'Viewer (read-only)'}</td>
              <td>{p.sdName ?? <span className="muted">same as name</span>}</td>
              <td>{p.role === 'viewer' ? '' : techIdFor(state, p.username) ?? <span className="muted" title="The sync hasn't seen a Service Desk ticket assigned to them yet, or their Service Desk name doesn't match">not seen yet</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {role === 'manager' && !readOnly && (
        <div className="row" style={{ padding: 14 }}>
          <button className="btn" onClick={() => download('hub-config.json', JSON.stringify(cfg, null, 2) + '\n', 'application/json')}>
            <Icon name="download" /> Download current config
          </button>
          <button className="btn" onClick={async () => { if (confirm('Write the current settings (including changes made here) into hub-config.json?')) { try { await store.writeConfig(cfg); toast('hub-config.json saved.'); } catch (e) { toast(`Not saved: ${(e as Error).message}. hub-config.json is unchanged.`); } } }}>
            Save settings into hub-config.json
          </button>
        </div>
      )}
    </Fold>
  );
}

function PriorityStandardSettings() {
  const { state, commit } = useHub();
  const ps = priorityStandardOf(state.config);
  const edit = useCanEditSettings();
  const [draft, setDraft] = useState<PriorityStandard | null>(null);
  const d = draft ?? ps;
  const setP = (p: Priority, k: keyof PriorityTarget, v: string) => setDraft({ ...d, [p]: { ...d[p], [k]: String(k).endsWith('Unit') ? v : Number(v) } });
  const save = async () => {
    if (!draft) return;
    if (await commit([{ type: 'config.priorityStandard', data: draft }])) {
      toast('Priority standard saved.');
      setDraft(null);
    }
  };
  const unit = (p: Priority, k: 'respondUnit' | 'updateUnit') => (
    <select className="input" aria-label={`${p} ${k === 'respondUnit' ? 'response' : 'update'} unit`} value={d[p][k]} disabled={!edit} onChange={(e) => setP(p, k, e.target.value)} style={{ width: 'auto' }}>
      <option value="h">business hours</option>
      <option value="d">business days</option>
    </select>
  );
  const num = (p: Priority, k: 'respond' | 'update' | 'resolveDays', step = 1) => (
    <input className="input" type="number" min={step} step={step} aria-label={`${p} ${k}`} value={d[p][k]} disabled={!edit} onChange={(e) => setP(p, k, e.target.value)} style={{ width: 70 }} />
  );
  return (
    <Fold k="priority" id="ps-h" title="Priority standard" tip="Response, update and resolution targets per priority (business time). Drives Notifications and Stand-up.">
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Priority</th><th>First response</th><th>Updates every</th><th>Target to resolve</th></tr></thead>
          <tbody>
            {PRIORITIES.map((p) => (
              <tr key={p}>
                <td><span className={`chip ${p.toLowerCase()}`}>{p}</span></td>
                <td><div className="row" style={{ gap: 6 }}>{num(p, 'respond', 0.5)}{unit(p, 'respondUnit')}</div></td>
                <td><div className="row" style={{ gap: 6 }}>{num(p, 'update', 0.5)}{unit(p, 'updateUnit')}</div></td>
                <td><div className="row" style={{ gap: 6 }}>{num(p, 'resolveDays')} business day{d[p].resolveDays === 1 ? '' : 's'}{p === 'P1' && d[p].resolveDays === 1 ? <span className="small muted"> (same day)</span> : null}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row wrap" style={{ gap: 14, padding: 14 }}>
        <label className="field"><span>Start date (older tickets are the backlog)</span><input className="input" type="date" max="9999-12-31" value={d.startFrom ?? ''} disabled={!edit} onChange={(e) => setDraft({ ...d, startFrom: e.target.value || undefined })} /></label>
        <label className="field"><span>At risk after (% of target)</span><input className="input" type="number" min={10} max={95} step={5} value={Math.round(d.atRiskPct * 100)} disabled={!edit} onChange={(e) => setDraft({ ...d, atRiskPct: Number(e.target.value) / 100 })} style={{ width: 90 }} /></label>
        <label className="field"><span>Flag after being bumped</span><input className="input" type="number" min={1} value={d.bumpFlag} disabled={!edit} onChange={(e) => setDraft({ ...d, bumpFlag: Number(e.target.value) })} style={{ width: 90 }} /></label>
        <label className="field"><span>Backlog: clear per week</span><input className="input" type="number" min={1} value={d.backlogWeeklyGoal} disabled={!edit} onChange={(e) => setDraft({ ...d, backlogWeeklyGoal: Number(e.target.value) })} style={{ width: 90 }} /></label>
        <label className="field"><span>Backlog items on the daily list</span><input className="input" type="number" min={0} value={d.backlogDaily} disabled={!edit} onChange={(e) => setDraft({ ...d, backlogDaily: Number(e.target.value) })} style={{ width: 90 }} /></label>
        <label className="field"><span>Department waiting after (business days)</span><input className="input" type="number" min={1} value={d.deptIdleDays} disabled={!edit} onChange={(e) => setDraft({ ...d, deptIdleDays: Number(e.target.value) })} style={{ width: 90 }} /></label>
        {edit && draft && (
          <div className="row" style={{ gap: 8, alignSelf: 'flex-end' }}>
            <button className="btn" onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn primary" onClick={() => void save()}>Save</button>
          </div>
        )}
      </div>
    </Fold>
  );
}

/** Rollout: switch parts of the hub on in stages so a new team isn't handed everything at once. */
function RolloutSettings() {
  const { state, commit } = useHub();
  const cfg = state.config;
  const edit = useCanEditSettings();
  const current = phaseOf(cfg);
  const apply = async (on: FeatureKey[], label: string) => {
    const features = Object.fromEntries(FEATURES.map((f) => [f.key, on.includes(f.key)])) as Record<FeatureKey, boolean>;
    if (await commit([{ type: 'config.features', data: features }])) toast(`${label}: switched on for everyone.`);
  };
  return (
    <Fold k="rollout" id="ro-h" title="Rollout: what's switched on" hint={current ? `Now: ${current.label}` : 'Custom mix'} tip="Turn the hub on in stages so the team learns one thing at a time. Anything switched off disappears from everyone's screens; nothing is lost and it comes back when you switch it on.">
      <div style={{ padding: 16 }} className="stack">
        <div className="ro-phases">
          {PHASES.map((p) => (
            <button key={p.id} className={`ro-phase ${current?.id === p.id ? 'on' : ''}`} aria-pressed={current?.id === p.id} disabled={!edit} onClick={() => void apply(p.on, p.label)} title={`${p.when}. Switches on: ${FEATURES.filter((f) => p.on.includes(f.key)).map((f) => f.label).join(', ') || 'Tickets, My work, Board'}`}>
              <strong>{p.label}</strong>
              <span className="small muted">{p.when}</span>
            </button>
          ))}
        </div>
        <div className="ro-list">
          {FEATURES.map((f) => (
            <label key={f.key} className="ro-item">
              <input type="checkbox" checked={isOn(cfg, f.key)} disabled={!edit} onChange={(e) => void commit([{ type: 'config.features', data: { [f.key]: e.target.checked } }])} />
              <span><strong>{f.label}</strong><br /><span className="small muted">{f.what}</span></span>
            </label>
          ))}
        </div>
        <p className="small muted" style={{ margin: 0 }}>Always on: tickets, the dispatcher, My work, the Board, Intake and Team.</p>
        <h3 id="feat-h" style={{ margin: '8px 0 0', fontSize: 14 }}>Features</h3>
        <p className="small muted" style={{ margin: 0 }}>New ways of working. Each has its own switch; off puts that screen back exactly as it was.</p>
        <div className="ro-list" data-testid="piece-switches">
          {PIECES.map((f) => (
            <label key={f.key} className="ro-item">
              <input type="checkbox" data-testid={`piece-${f.key}`} checked={isOn(cfg, f.key)} disabled={!edit} onChange={(e) => void commit([{ type: 'config.features', data: { [f.key]: e.target.checked } }])} />
              <span><strong>{f.label}</strong><br /><span className="small muted">{f.what}</span></span>
            </label>
          ))}
        </div>
      </div>
    </Fold>
  );
}

/** Sprint names: a theme list fills them in; rename any sprint, paste the names you've already used, or move sprint 1. */
function SprintSettings() {
  const { state, commit } = useHub();
  const cfg = state.config;
  const canEdit = useCanEditSettings();
  const cur = sprintAt(cfg).n;
  const [from, setFrom] = useState(cur - 3);
  const rows = Array.from({ length: 12 }, (_, k) => sprintByNumber(cfg, from + k));
  const [edits, setEdits] = useState<Record<string, { name: string; theme: string }>>({});
  const [paste, setPaste] = useState('');
  const [epoch, setEpoch] = useState(sprintEpoch(cfg));
  const val = (n: number, k: 'name' | 'theme') => edits[n]?.[k] ?? (k === 'name' ? sprintByNumber(cfg, n).name : sprintByNumber(cfg, n).theme);
  const dirty = Object.keys(edits).length > 0;
  const save = async () => {
    const names: Record<string, { name?: string; theme?: string }> = {};
    for (const [n, v] of Object.entries(edits)) names[n] = { name: v.name, theme: v.theme };
    if (await commit([{ type: 'config.sprints', data: { names } }])) { setEdits({}); toast('Sprint names saved.'); }
  };
  // Wrike folder names ("Sprint 21 Bonus Round (10-21 - 11-3)") or "51 Cortado (Coffee)", one per line.
  const pasted = useMemo(() => (paste.trim() ? matchPastedSprints(cfg, paste) : []), [cfg, paste]);
  const usable = pasted.filter((r) => r.n !== undefined && !r.why);
  const dated = usable.filter((r) => r.dates);
  const shift = dated.length && dated.every((r) => r.shift === dated[dated.length - 1].shift) ? dated[dated.length - 1].shift ?? 0 : dated.length ? dated[dated.length - 1].shift ?? 0 : 0;
  const savePaste = async () => {
    const names: Record<string, { name?: string; theme?: string; no?: string }> = {};
    for (const r of usable) {
      const m = !r.dates ? r.line.match(/\(([^)]+)\)\s*$/) : null;
      names[String(r.n)] = { name: r.name, ...(r.dates ? { no: r.no } : {}), ...(m ? { theme: m[1].trim() } : {}) };
    }
    const yearly = dated.length > 0 || undefined;
    if (await commit([{ type: 'config.sprints', data: { names, ...(yearly ? { yearly: true } : {}) } }])) { setPaste(''); toast(`${usable.length} sprint name${usable.length === 1 ? '' : 's'} saved${yearly ? '; numbering by year, like Wrike' : ''}.`); }
  };
  return (
    <Fold k="sprints" id="spr-h" title="Sprints" testid="sprint-settings" tip="One sprint per on-call shift. Names come from a theme list until you rename them.">
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <button className="btn sm" onClick={() => setFrom(from - 12)}>← Earlier</button>
        <button className="btn sm" onClick={() => setFrom(cur - 3)}>Now</button>
        <button className="btn sm" onClick={() => setFrom(from + 12)}>Later →</button>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>#</th><th>Dates</th><th>Name</th><th>Theme</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.n} className={r.n === cur ? 'current' : ''}>
                <td title={`Hub number ${r.n}`}>{r.no}{r.n === cur && <span className="chip src" style={{ marginLeft: 6 }}>now</span>}</td>
                <td className="small">{fmtSprintDates(r)}</td>
                <td><input className="input" aria-label={`Name of sprint ${r.n}`} disabled={!canEdit} value={val(r.n, 'name')} onChange={(e) => setEdits({ ...edits, [r.n]: { name: e.target.value, theme: val(r.n, 'theme') } })} /></td>
                <td><input className="input" aria-label={`Theme of sprint ${r.n}`} disabled={!canEdit} value={val(r.n, 'theme')} onChange={(e) => setEdits({ ...edits, [r.n]: { name: val(r.n, 'name'), theme: e.target.value } })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="btn primary" disabled={!dirty} onClick={save}>Save names</button>
            {dirty && <button className="btn ghost" onClick={() => setEdits({})}>Undo</button>}
          </div>
          <label className="field" style={{ marginTop: 12 }}>
            <span>Paste your sprint folder names from Wrike, one per line, oldest first: <span className="muted">“Sprint 26 Invulnerability (12-15 - 12-28)”. Matched by their dates; the numbers and names then show as in Wrike.</span></span>
            <textarea className="input" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Sprint 25 Expansion Pack (12-01 - 12-14)\nSprint 26 Invulnerability (12-15 - 12-28)'} data-testid="sprint-paste" />
          </label>
          {pasted.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 260, overflow: 'auto' }}>
              <table className="table" data-testid="sprint-paste-preview">
                <thead><tr><th>From Wrike</th><th>Hub sprint</th><th></th></tr></thead>
                <tbody>
                  {pasted.map((r, k) => {
                    const s = r.n !== undefined ? sprintByNumber(cfg, r.n) : undefined;
                    return (
                      <tr key={k}>
                        <td className="small">Sprint {r.no} {r.name}{r.dates ? <span className="muted"> ({r.dates})</span> : null}</td>
                        <td className="small">{s ? `${fmtShortDate(s.from)} – ${fmtShortDate(s.to)}` : '–'}</td>
                        <td className="small">{r.why ? <span className="danger-text">{r.why}</span> : r.offset ? <span className="warn-text">{r.offset} day{r.offset === 1 ? '' : 's'} apart</span> : s && r.dates ? <span className="chip ok">Lines up</span> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {shift !== 0 && dated.length > 0 && (
            <div className="banner warn row wrap" style={{ gap: 8, marginTop: 8 }}>
              <span className="grow">The hub’s sprints start {Math.abs(shift)} day{Math.abs(shift) === 1 ? '' : 's'} {shift > 0 ? 'earlier' : 'later'} than Wrike’s. Line them up first so dates and numbers match (planned work stays in the same sprint).</span>
              <button className="btn sm" onClick={async () => { const e = addDays(sprintEpoch(cfg), shift); if (await commit([{ type: 'config.sprints', data: { epoch: e } }])) { setEpoch(e); toast('Sprints now line up with Wrike.'); } }}>Line up with Wrike</button>
            </div>
          )}
          {paste.trim() && <button className="btn primary" style={{ marginTop: 8 }} disabled={!usable.length} onClick={savePaste} data-testid="sprint-paste-save">Save {usable.length} name{usable.length === 1 ? '' : 's'}</button>}
          <label className="row" style={{ gap: 8, marginTop: 12 }}>
            <input type="checkbox" checked={!!cfg.sprints?.yearly} onChange={async (e) => { if (await commit([{ type: 'config.sprints', data: { yearly: e.target.checked } }])) toast(e.target.checked ? 'Sprints are numbered by year (01 each January), like Wrike.' : 'Sprints are numbered straight through.'); }} />
            <span>Number sprints by year, like Wrike <span className="muted small">(Sprint 01 is the first sprint ending in January)</span></span>
          </label>
          <div className="row" style={{ alignItems: 'flex-end', gap: 8, marginTop: 12 }}>
            <label className="field" style={{ margin: 0 }}>
              <span>Sprint 1 started <span className="muted">(moves every number; keep it on a shift start)</span></span>
              <input className="input" type="date" max="9999-12-31" value={epoch} onChange={(e) => setEpoch(e.target.value)} />
            </label>
            <button className="btn" disabled={epoch === sprintEpoch(cfg)} onClick={async () => { if (await commit([{ type: 'config.sprints', data: { epoch } }])) toast(`Sprint numbers now count from ${epoch}.`); }}>Save</button>
          </div>
        </>
      )}
    </Fold>
  );
}

const OPEN_KEY = 'cwh.settings.open';
const SECTION_KEYS = ['rollout', 'feedback', 'teams', 'data', 'priority', 'wip', 'capacity', 'systems', 'sprints', 'people', 'about'];
// A link can name a section by its key or by its heading id (#/settings/ps-h), and that section opens.
const SECTION_OF_ID: Record<string, string> = { 'ro-h': 'rollout', 'fb-h': 'feedback', 'tm-h': 'teams', 'data-h': 'data', 'ps-h': 'priority', 'wip-h': 'wip', 'cap-h': 'capacity', 'sys-h': 'systems', 'spr-h': 'sprints', 'ppl-h': 'people', 'about-build': 'about' };
const readOpen = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(OPEN_KEY) || 'null'); if (Array.isArray(v)) return v.filter((k) => SECTION_KEYS.includes(k)); } catch { /* first visit */ }
  return ['rollout'];
};
const FoldCtx = createContext<{ open: string[]; set: (k: string, on: boolean) => void }>({ open: SECTION_KEYS, set: () => {} });

/** One settings section: a heading you click to open. Closed sections aren't rendered, so the page stays short. */
function Fold({ k, id, title, hint, tip, testid, ext, children }: { k: string; id: string; title: string; hint?: ReactNode; tip?: string; testid?: string; ext?: boolean; children: ReactNode }) {
  const { open, set } = useContext(FoldCtx);
  const isOpen = open.includes(k);
  return (
    <details className={`panel set-fold${ext ? ' ext' : ''}`} data-sec={k} data-testid={testid} open={isOpen} onToggle={(e) => { if (e.currentTarget.open !== isOpen) set(k, e.currentTarget.open); }}>
      <summary className="panel-head" title={tip}>
        <h2 id={id} className="grow">{title}</h2>
        {hint && <span className="small muted">{hint}</span>}
      </summary>
      {isOpen && children}
    </details>
  );
}

export function Settings() {
  const canEdit = useCanEditSettings();
  const { state, role, store } = useHub();
  const newFeedback = (state.feedback ?? []).filter((f) => !f.resolved).length;
  const { param } = useNav();
  const target = param ? SECTION_OF_ID[param] ?? (SECTION_KEYS.includes(param) ? param : undefined) : undefined;
  const [open, setOpen] = useState<string[]>(() => { const o = readOpen(); return target && !o.includes(target) ? [...o, target] : o; });
  const save = (next: string[]) => { setOpen(next); try { localStorage.setItem(OPEN_KEY, JSON.stringify(next)); } catch { /* this visit only */ } };
  const set = (k: string, on: boolean) => save(on ? [...open.filter((x) => x !== k), k] : open.filter((x) => x !== k));
  useEffect(() => {
    if (!target) return;
    setOpen((o) => (o.includes(target) ? o : [...o, target]));
    requestAnimationFrame(() => document.querySelector(`details.set-fold[data-sec="${target}"]`)?.scrollIntoView({ block: 'start' }));
  }, [target]);
  const allOpen = open.length === SECTION_KEYS.length;
  return (
    <div className="page set-page">
      <div className="page-head">
        <div className="grow">
          <h1 title={canEdit ? 'Changes here are logged in the audit trail like any other change.' : 'Only Nick can change settings.'}>Settings</h1>
        </div>
        {!canEdit && <span className="small muted">Only Nick can change settings.</span>}
        <button className="btn sm" onClick={() => save(allOpen ? [] : SECTION_KEYS)}>{allOpen ? 'Close all' : 'Open all'}</button>
      </div>
      <FoldCtx.Provider value={{ open, set }}>
        <RolloutSettings />
        {(role === 'manager' || role === 'viewer') && <Fold k="feedback" id="set-fb" title="Team feedback" hint={newFeedback > 0 ? `${newFeedback} new` : undefined} ext><FeedbackInbox /></Fold>}
        {role === 'manager' && store.kind === 'launcher' && <Fold k="teams" id="set-tm" title="Teams channel posts" ext><TeamsSettings /></Fold>}
        <DataImport />
        <PriorityStandardSettings />
        <WipSettings />
        <CapacitySettings />
        <SystemsSettings />
        <SprintSettings />
        <PeopleSettings />
        <AboutBuild />
      </FoldCtx.Provider>
    </div>
  );
}

/** Which build is running, so "which version are you on?" has a one-line answer. */
function AboutBuild() {
  const b = typeof __BUILD__ === 'undefined' ? null : __BUILD__;
  return (
    <Fold k="about" id="about-build" title="About this version" testid="build-info">
      {b ? (
        <p className="small">
          Build <strong className="mono">{b.id}</strong> · version {b.version} · built {new Date(b.built).toLocaleString()}.{' '}
          <span className="muted">Older versions are kept in the hub folder under <span className="mono">versions\</span>; “Switch Core Work Hub version.bat” goes back to one in a step.</span>
        </p>
      ) : (
        <p className="small muted">Development build.</p>
      )}
    </Fold>
  );
}
