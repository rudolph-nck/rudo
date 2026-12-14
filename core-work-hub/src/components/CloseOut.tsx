// "Ready to close": tickets waiting on a requester who hasn't answered after the policy's follow-up attempts.
// Each person sees their own on My work; the manager sees the team's on the Overview, sets the policy, and can
// turn on auto-close (done from the manager's own hub while it's open and connected to Service Desk).
import { useEffect, useRef, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { Icon, Modal, toast } from './ui';
import { sdStatusOptions, useSd, useSdStatus } from './ServiceDesk';
import { closeOutList, closeOutOf, resolutionText, type CloseOutPolicy, type CloseOutRow } from '../model/closeout';
import { findPerson, fmtShortDate } from '../model/logic';
import { useNow } from '../views/Notifications';
import type { NewEvent } from '../model/types';

const days = (n: number) => new Date(Date.now() + n * 864e5).toISOString();

function useCloser() {
  const { state, commit } = useHub();
  const setStatus = useSdStatus();
  const pol = closeOutOf(state.config);
  return async (rows: CloseOutRow[], how: 'by hand' | 'automatically') => {
    let done = 0;
    const failed: string[] = [];
    const events: NewEvent[] = [];
    for (const r of rows) {
      const res = await setStatus(r.item, pol.closeStatus, resolutionText(state.config, r.attempts));
      if (res === 'done') {
        done++;
        events.push({ type: 'item.reply', item: r.item.id, data: { via: 'Service Desk', kind: 'internal', note: `Closed ${how} under the close-out policy: no reply after ${r.attempts} follow-up${r.attempts === 1 ? '' : 's'}` } });
      } else if (res !== 'skipped') failed.push(`#${r.item.source_id}: ${res}`);
    }
    if (events.length) await commit(events);
    return { done, failed };
  };
}

function Rows({ rows, showOwner }: { rows: CloseOutRow[]; showOwner?: boolean }) {
  const { state, readOnly, viewAs, commit } = useHub();
  const { openItem } = useUi();
  const sd = useSd();
  const close = useCloser();
  const [busy, setBusy] = useState<string>();
  const cfg = state.config;
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? 'nobody';
  const act = !readOnly && !viewAs;
  return (
    <ul className="plain-list closeout-list">
      {rows.map((r) => (
        <li key={r.item.id} className="row wrap" style={{ gap: 8 }}>
          <div className="grow" style={{ minWidth: 0 }}>
            <button className="linkish strong" style={{ textAlign: 'left' }} onClick={() => openItem(r.item.id)}>#{r.item.source_id} {r.item.title}</button>
            <div className="small muted">
              {r.item.requester ?? 'Requester'} · “{r.item.source_status}” · {r.attempts} follow-up{r.attempts === 1 ? '' : 's'}{r.lastAttempt ? `, last ${fmtShortDate(r.lastAttempt)}` : ''}
              {showOwner ? ` · ${name(r.item.owner)}` : ''}
              {!r.ready && (r.needed ? ` · ${r.needed} more attempt${r.needed === 1 ? '' : 's'} first` : r.eligibleAt ? ` · can close ${fmtShortDate(r.eligibleAt.toISOString())}` : '')}
            </div>
          </div>
          {act && r.ready && (
            <>
              {sd.canWrite(r.item) ? (
                <button className="btn sm primary" disabled={busy === r.item.id} onClick={async () => {
                  setBusy(r.item.id);
                  const { done, failed } = await close([r], 'by hand');
                  setBusy(undefined);
                  toast(done ? `#${r.item.source_id} closed in Service Desk.` : `Service Desk didn’t close it: ${failed[0] ?? 'not connected'}`);
                }}>{busy === r.item.id ? 'Closing…' : 'Close it'}</button>
              ) : r.item.source_url ? <a className="btn sm" href={r.item.source_url} target="_blank" rel="noreferrer">Close in Service Desk <Icon name="link" size={14} /></a> : null}
              <button className="btn sm ghost" title="Keep it open a few more days" onClick={() => commit([{ type: 'closeout.skip', item: r.item.id, data: { until: days(3) } }])}>Not yet</button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** My work: my tickets the policy says can be closed (and the ones getting close). */
export function MyCloseOuts() {
  const { state, me, viewAs } = useHub();
  const now = useNow(300_000);
  const who = viewAs ?? me;
  const rows = closeOutList(state, now).filter((r) => r.item.owner === who);
  const ready = rows.filter((r) => r.ready);
  const pol = closeOutOf(state.config);
  if (!ready.length) return null;
  return (
    <section className="panel mw-panel" aria-labelledby="co-mine-h">
      <div className="mw-panel-head">
        <h2 id="co-mine-h"><Icon name="check" size={18} /> Ready to close: no reply from the requester</h2>
        <span className="muted small">{pol.attempts}+ follow-ups and {pol.waitDays} business day{pol.waitDays === 1 ? '' : 's'} with no answer</span>
      </div>
      <Rows rows={ready} />
    </section>
  );
}

/** Overview (manager): the team's close-out list, close all, and the policy. */
export function TeamCloseOuts() {
  const { state, role, readOnly } = useHub();
  const now = useNow(300_000);
  const sd = useSd();
  const close = useCloser();
  const rows = closeOutList(state, now);
  const ready = rows.filter((r) => r.ready);
  const soon = rows.filter((r) => !r.ready && !r.needed);
  const pol = closeOutOf(state.config);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showSoon, setShowSoon] = useState(false);
  const manager = role === 'manager' && !readOnly;
  return (
    <section className="panel" aria-labelledby="co-team-h">
      <div className="viz-head">
        <div className="grow">
          <h2 id="co-team-h">Ready to close: unresponsive requesters</h2>
          <div className="small muted">
            Waiting on the requester, {pol.attempts}+ follow-ups logged, and {pol.waitDays} business day{pol.waitDays === 1 ? '' : 's'} since the last with no reply.
            Closes as “{pol.closeStatus}”. {pol.auto ? <strong>Auto-close is on.</strong> : 'Auto-close is off.'}
          </div>
        </div>
        {manager && ready.length > 1 && sd.ready && (
          <button className="btn primary sm" disabled={busy} onClick={async () => {
            if (!window.confirm(`Close ${ready.length} tickets in Service Desk as “${pol.closeStatus}”?`)) return;
            setBusy(true);
            const { done, failed } = await close(ready, 'by hand');
            setBusy(false);
            toast(`${done} closed in Service Desk.${failed.length ? ` ${failed.length} refused: ${failed.slice(0, 2).join('; ')}` : ''}`);
          }}>{busy ? 'Closing…' : `Close all ${ready.length}`}</button>
        )}
        {manager && <button className="btn sm" onClick={() => setEditing(true)}><Icon name="gear" size={14} /> Policy</button>}
      </div>
      {ready.length ? <Rows rows={ready} showOwner /> : <p className="muted small" style={{ margin: 0 }}>Nothing to close right now.</p>}
      {soon.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <button className="linkish small" onClick={() => setShowSoon(!showSoon)}>{showSoon ? 'Hide' : 'Show'} {soon.length} coming up (attempts done, waiting out the days)</button>
          {showSoon && <Rows rows={soon} showOwner />}
        </div>
      )}
      {editing && <PolicyDialog onClose={() => setEditing(false)} />}
    </section>
  );
}

function PolicyDialog({ onClose }: { onClose: () => void }) {
  const { state, commit } = useHub();
  const pol = closeOutOf(state.config);
  const [d, setD] = useState<CloseOutPolicy>(pol);
  const options = sdStatusOptions(state);
  const save = async () => {
    if (await commit([{ type: 'config.closeOut', data: d }])) { toast('Close-out policy saved.'); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title="Close-out policy" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save policy</button></>}>
      <div className="stack">
        <div className="grid2">
          <label className="field"><span>Follow-up attempts first</span><input className="input" type="number" min={1} max={10} value={d.attempts} onChange={(e) => setD({ ...d, attempts: Number(e.target.value) })} /></label>
          <label className="field"><span>Then wait (business days)</span><input className="input" type="number" min={0} max={30} value={d.waitDays} onChange={(e) => setD({ ...d, waitDays: Number(e.target.value) })} /></label>
        </div>
        <label className="field">
          <span>Close with status</span>
          <input className="input" list="co-statuses" value={d.closeStatus} onChange={(e) => setD({ ...d, closeStatus: e.target.value })} />
          <datalist id="co-statuses">{options.map((o) => <option key={o} value={o} />)}</datalist>
        </label>
        <label className="field"><span>Resolution sent to Service Desk ({'{attempts}'} = number of attempts)</span><textarea className="input" rows={3} value={d.resolution} onChange={(e) => setD({ ...d, resolution: e.target.value })} /></label>
        <label className="field"><span>Statuses that mean “waiting on the requester” (comma separated; * = any ending)</span><input className="input" value={d.waitingStatuses.join(', ')} onChange={(e) => setD({ ...d, waitingStatuses: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
        <label className="toggle"><input type="checkbox" checked={d.auto} onChange={(e) => setD({ ...d, auto: e.target.checked })} /> Close them automatically</label>
        <p className="small muted" style={{ margin: 0 }}>
          Auto-close runs from your hub while it’s open and connected to Service Desk, every 15 minutes, under your name. Each one is logged on the ticket.
          Attempts are the follow-ups logged in the hub (Log update → Requester follow-up) since the ticket went to waiting.
        </p>
      </div>
    </Modal>
  );
}

/** Mounted once. When the manager has auto-close on, closes ready tickets from this hub (at most once a day each). */
export function CloseOutAuto() {
  const { state, role, viewAs, readOnly } = useHub();
  const sd = useSd();
  const close = useCloser();
  const now = useNow(15 * 60_000);
  const running = useRef(false);
  const pol = closeOutOf(state.config);
  const on = pol.auto && role === 'manager' && !viewAs && !readOnly && sd.ready && !navigator.webdriver;
  useEffect(() => {
    if (!on || running.current) return;
    const KEY = 'cwh.closeout.tried';
    let tried: Record<string, number> = {};
    try { tried = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* ignore */ }
    const fresh = (id: string) => !tried[id] || Date.now() - tried[id] > 864e5;
    const ready = closeOutList(state, now).filter((r) => r.ready && fresh(r.item.id));
    if (!ready.length) return;
    running.current = true;
    ready.forEach((r) => (tried[r.item.id] = Date.now()));
    try { localStorage.setItem(KEY, JSON.stringify(tried)); } catch { /* ignore */ }
    void close(ready, 'automatically').then(({ done, failed }) => {
      running.current = false;
      if (done || failed.length) toast(`Close-out policy: ${done} ticket${done === 1 ? '' : 's'} closed in Service Desk.${failed.length ? ` ${failed.length} refused (${failed[0]}).` : ''}`);
    });
  }, [on, now]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
