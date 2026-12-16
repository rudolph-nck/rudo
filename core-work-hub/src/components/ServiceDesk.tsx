// The person's own Service Desk connection: connect once, then updates and pick-ups made in the hub are saved
// in Service Desk under their name. The sign-in lives in their Windows Credential Manager (see hub_server.py).
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useHub } from '../store/hub';
import { Icon, Modal, toast } from './ui';
import type { SdHistory, SdStatus } from '../store/storage';
import { maskNumbers } from '../model/csv';
import type { HubState, WorkItem } from '../model/types';
import { personForSourceName } from '../model/logic';

/** A status saved from the hub that the last sync hasn't brought in yet (the sync is the source of truth). */
export function pendingSdStatus(state: HubState, item: WorkItem): { status: string; ts: string; by: string } | undefined {
  const p = item.sdStatusSet;
  if (!p || item.source !== 'SD') return undefined;
  if ((state.snapshot?.generatedAt ?? '') >= p.ts) return undefined;
  return (item.source_status ?? '').trim().toLowerCase() === p.status.toLowerCase() ? undefined : p;
}

/** Service Desk's internal ID for a ticket (the API needs it, not the INC number). */
export function sdRid(item: WorkItem): string | undefined {
  if (item.source !== 'SD') return undefined;
  if (item.source_rid && /^\d+$/.test(item.source_rid)) return item.source_rid;
  if (item.sdTicket?.rid && item.id === `SD:${item.sdTicket.id}`) return item.sdTicket.rid; // made from the hub, before the sync
  return item.source_url?.match(/\/requests\/(\d{6,})(?:[/?#]|$)/)?.[1];
}

// One shared status for the whole page.
let current: SdStatus | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useSd() {
  const { store, state, viewAs, readOnly } = useHub();
  const status = useSyncExternalStore(subscribe, () => current);
  const refresh = useCallback(async () => {
    if (!store.sd) return;
    try { current = await store.sd.status(); } catch { current = undefined; }
    emit();
  }, [store]);
  useEffect(() => {
    if (!store.sd) return;
    if (!current) void refresh();
    const f = () => void refresh();
    window.addEventListener('focus', f);
    return () => window.removeEventListener('focus', f);
  }, [store, refresh]);
  const teamOn = state.config.serviceDesk?.writes !== false;
  const ready = !!store.sd && !!status?.connected && status.writesOn && teamOn && !viewAs && !readOnly;
  return {
    status,
    refresh,
    available: !!store.sd && !!status?.appInstalled && teamOn && !viewAs,
    ready,
    /** Can the hub save this ticket's change in Service Desk as me? */
    canWrite: (item: WorkItem) => ready && !!sdRid(item),
    api: store.sd,
  };
}

/** After taking / picking up a Service Desk ticket in the hub: assign it in Service Desk too. Quiet if not connected. */
export function useSdPickup() {
  const sd = useSd();
  return useCallback(async (item: WorkItem) => {
    if (!sd.canWrite(item) || !sd.api) return false;
    try {
      await sd.api.pickup(sdRid(item)!);
      toast(`Assigned to you in Service Desk too (#${item.source_id}).`);
      return true;
    } catch (e) {
      toast(`Picked up in the hub, but Service Desk said: ${(e as Error).message}`);
      return false;
    }
  }, [sd]);
}

/** Service Desk's technician ID for a person, learned from tickets they already have (newest wins). */
export function techIdFor(state: HubState, username: string): string | undefined {
  const pinned = state.config.people.find((p) => p.username === username)?.sdId?.trim();
  if (pinned && /^\d+$/.test(pinned)) return pinned;
  let best: { id: string; at: string } | undefined;
  for (const t of state.snapshot?.items ?? []) {
    if (t.source !== 'SD' || !t.source_owner_id || !/^\d+$/.test(t.source_owner_id)) continue;
    if (personForSourceName(state.config, t.source_owner)?.username !== username) continue;
    const at = t.last_modified ?? t.created ?? '';
    if (!best || at > best.at) best = { id: t.source_owner_id, at };
  }
  return best?.id;
}

/**
 * Make Service Desk match a hub assignment: yourself → pick up; someone else → set them as technician (as you).
 * Only for Service Desk tickets with no technician yet. Returns 'done', 'skipped' (not connected / not an SD ticket),
 * or Service Desk's error text. Callers decide what to tell the person.
 */
export function useSdAssign() {
  const sd = useSd();
  const { me, state } = useHub();
  // reassign: also for tickets Service Desk already has a technician on (moving work back onto its platform owner).
  return useCallback(async (item: WorkItem, username: string, opts?: { reassign?: boolean }): Promise<'done' | 'skipped' | string> => {
    if (!sd.canWrite(item) || !sd.api || (item.ownerFromSource && !opts?.reassign)) return 'skipped';
    const rid = sdRid(item)!;
    let how = '';
    try {
      if (username === me && !item.ownerFromSource) await sd.api.pickup(rid);
      else {
        const p = state.config.people.find((x) => x.username === username);
        if (!p) return `“${username}” isn’t anyone on the team in the hub settings`;
        const id = techIdFor(state, username);
        how = id ? `matched by Service Desk ID ${id}` : p.email ? `matched by email ${p.email}; no Service Desk ID yet` : `matched by the name “${p.sdName || p.name}”; no Service Desk ID yet`;
        const group = state.snapshot?.items.find((t) => t.source === 'SD' && t.source_id === item.source_id)?.group;
        await sd.api.assign(rid, { id, email: p.email, name: p.sdName || p.name, group });
      }
      return 'done';
    } catch (e) {
      const msg = (e as Error).message || 'Service Desk said no';
      // Service Desk's wording for "that technician can't take tickets in this group/site".
      if (/Site\/Group\/Technician/i.test(msg)) {
        const who = state.config.people.find((x) => x.username === username)?.name ?? username;
        return how && !how.includes('Service Desk ID')
          ? `Service Desk didn’t recognise ${who} as a technician (${how}). Put their Service Desk ID in hub-config.json ("sdId"), then try again.`
          : `${who} isn’t allowed on this ticket’s group or site in Service Desk (${how || msg}). Add them to the group in Service Desk, or assign it there by hand.`;
      }
      return msg;
    }
  }, [sd, me, state.config.people]);
}

/** Where project work goes in Wrike, for messages ("IT Core → Projects"). */
export const wrikeHome = (state: HubState) => `${state.config.wrike?.space || 'IT Core'} → ${state.config.wrike?.folder || 'Projects'}`;

/**
 * A Service Desk ticket graded as a project leaves Service Desk: close it there as "moved to project", and the sync
 * makes a Wrike project from it in the team's Projects folder. 'skipped' when it isn't an open SD ticket graded
 * Project, the handoff is off, or Service Desk writing is off.
 */
export function useProjectHandoff() {
  const sd = useSd();
  const { state } = useHub();
  return useCallback(async (item: WorkItem, bucket: string | undefined): Promise<'done' | 'skipped' | string> => {
    if (bucket !== 'Project' || item.source !== 'SD' || item.sourceClosed || state.config.wrike?.handoff === false) return 'skipped';
    if (!sd.canWrite(item) || !sd.api) return 'skipped';
    try {
      const status = state.config.serviceDesk?.projectStatus ?? DEFAULT_PROJECT_STATUS;
      await sd.api.setStatus(sdRid(item)!, status, `Moved to a project in Wrike (${wrikeHome(state)}). The work continues there.`);
      return 'done';
    } catch (e) {
      return (e as Error).message || 'Service Desk said no';
    }
  }, [sd, state]);
}

/** Set a ticket's Service Desk category path. 'skipped' when it isn't a Service Desk ticket or writing is off. */
export function useSdCategorize() {
  const sd = useSd();
  return useCallback(async (item: WorkItem, path: { category: string; subcategory?: string; item?: string }): Promise<'done' | 'skipped' | string> => {
    if (!sd.canWrite(item) || !sd.api) return 'skipped';
    try {
      await sd.api.categorize(sdRid(item)!, path);
      return 'done';
    } catch (e) {
      return (e as Error).message || 'Service Desk said no';
    }
  }, [sd]);
}

export function SdConnectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const sd = useSd();
  const { role } = useHub();
  const [busy, setBusy] = useState(false);
  const st = sd.status;
  // While the Zoho sign-in tab is open, check every couple of seconds.
  useEffect(() => {
    if (!open || !busy) return;
    const t = setInterval(async () => {
      await sd.refresh();
      if (current?.connected) { setBusy(false); toast('Service Desk connected. Updates you post from the hub now show under your name.'); }
      else if (current?.error) setBusy(false); // the sign-in failed: show why and let them try again
    }, 2000);
    const stop = setTimeout(() => setBusy(false), 10 * 60 * 1000);
    return () => { clearInterval(t); clearTimeout(stop); };
  }, [open, busy, sd]);
  const connect = async () => {
    if (!sd.api) return;
    try {
      const url = await sd.api.connect();
      if (url) { window.open(url, '_blank', 'noopener'); setBusy(true); } else { await sd.refresh(); toast('Service Desk connected.'); }
    } catch (e) { toast((e as Error).message); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Service Desk connection" footer={<button className="btn" onClick={onClose}>Close</button>}>
      {!sd.api ? (
        <p style={{ margin: 0 }}>Open the hub from the desktop icon to connect Service Desk.</p>
      ) : st?.helperOld ? (
        <div className="stack">
          <p style={{ margin: 0 }}><strong>One more step: restart the hub.</strong> The hub was updated, but the helper running on this PC is still the old one.</p>
          <p className="small muted" style={{ margin: 0 }}>Double-click <strong>Restart Core Work Hub.bat</strong> in the hub folder (I:\Core\Hub), then come back here and click Connect.</p>
        </div>
      ) : !st?.appInstalled ? (
        <div className="stack">
          <p style={{ margin: 0 }}>Service Desk isn’t set up on this PC yet.</p>
          <p className="small muted" style={{ margin: 0 }}>{role === 'manager' ? 'Run Setup\\Install-ServiceDeskConnection.ps1 on this PC, signed in as this person. If you already did, it didn’t finish: run it again from a PowerShell window so you can see any message.' : 'Ask your manager to set it up on this PC. It takes a minute.'}</p>
        </div>
      ) : st.connected ? (
        <div className="stack">
          <div className="sd-state ok"><Icon name="check" size={18} /> <span><strong>Connected</strong>{st.connectedAt ? ` since ${new Date(st.connectedAt).toLocaleDateString()}` : ''}. Updates you post and tickets you take are saved in Service Desk under <strong>your</strong> name.</span></div>
          {!sd.ready && <p className="small" style={{ margin: 0, color: 'var(--warn)' }}>Saving to Service Desk is turned off for the team right now.</p>}
          <p className="small muted" style={{ margin: 0 }}>What the hub can do as you: post a note on a ticket, and assign a ticket to you. It can’t delete anything, and it can’t do more than your own Service Desk role allows. Your sign-in stays on this PC only.</p>
          <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={async () => { await sd.api!.disconnect(); await sd.refresh(); toast('Disconnected. The hub can’t change Service Desk as you any more.'); }}>Disconnect</button>
        </div>
      ) : (
        <div className="stack">
          <p style={{ margin: 0 }}>Connect once, and the updates you post and the tickets you take in the hub are saved straight to Service Desk <strong>under your name</strong>. No more doing it twice.</p>
          <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Click Connect. A Zoho sign-in tab opens.</li>
            <li>Sign in with your work account if asked, and click <strong>Accept</strong>.</li>
            <li>Come back here. It says Connected.</li>
          </ol>
          <p className="small muted" style={{ margin: 0 }}>Your sign-in is kept in Windows Credential Manager on this PC only. Never in the shared folder, never visible to anyone else. You can disconnect any time.</p>
          <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={connect}>{busy ? 'Waiting for you to accept in the Zoho tab…' : 'Connect Service Desk'}</button>
          {st.error && <p className="small danger-text" style={{ margin: 0 }}>{st.error}</p>}
        </div>
      )}
    </Modal>
  );
}

/** One-time prompt on My work when this PC is set up but the person hasn't connected. */
export function SdConnectNudge() {
  const sd = useSd();
  const { me } = useHub();
  const key = `cwh.sdNudge.${me}`;
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  const [open, setOpen] = useState(false);
  if (!sd.available || sd.status?.connected || hidden) return <SdConnectDialog open={open} onClose={() => setOpen(false)} />;
  return (
    <div className="sd-nudge" role="region" aria-label="Connect Service Desk">
      <Icon name="link" size={18} />
      <span className="grow"><strong>Stop doing things twice.</strong> Connect your Service Desk account and the updates you post and tickets you take here are saved in Service Desk under your name.</span>
      <button className="btn sm primary" onClick={() => setOpen(true)}>Connect</button>
      <button className="btn sm ghost" onClick={() => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } setHidden(true); }}>Not now</button>
      <SdConnectDialog open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

export const DEFAULT_REOPEN_STATUS = 'Open';
export const DEFAULT_PROJECT_STATUS = 'Closed - Moved to Project';
export const DEFAULT_CLOSE_STATUS = 'Closed';

/** Status names to offer: the team's list, then what synced tickets use (most used first), then the basics. */
export function sdStatusOptions(state: HubState): string[] {
  const sd = state.config.serviceDesk;
  const seen = new Map<string, number>();
  for (const t of state.snapshot?.items ?? []) if (t.source === 'SD' && t.source_status?.trim()) seen.set(t.source_status.trim(), (seen.get(t.source_status.trim()) ?? 0) + 1);
  const out: string[] = [];
  const add = (s?: string) => { const v = s?.trim(); if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v); };
  (sd?.statuses ?? []).forEach(add);
  [...seen.entries()].sort((a, b) => b[1] - a[1]).forEach(([s]) => add(s));
  [sd?.reopenStatus ?? DEFAULT_REOPEN_STATUS, 'Closed', sd?.projectStatus ?? DEFAULT_PROJECT_STATUS].forEach(add);
  return out;
}

/** Does this status close the ticket (so Service Desk will want a resolution)? */
export const closesTicket = (state: HubState, status: string) => {
  const s = status.trim().toLowerCase();
  const m = (list: string[] = []) => list.some((x) => { const k = x.trim().toLowerCase(); return k.endsWith('*') ? s.startsWith(k.slice(0, -1)) : k === s; });
  return m(state.config.closedStatuses) || m(state.config.projectStatuses) || m(state.config.resolvedStatuses);
};

/** Change a ticket's status in Service Desk, as me. 'skipped' when it isn't a Service Desk ticket or writing is off. */
export function useSdStatus() {
  const sd = useSd();
  const { commit } = useHub();
  return useCallback(async (item: WorkItem, status: string, resolution?: string): Promise<'done' | 'skipped' | string> => {
    if (!sd.canWrite(item) || !sd.api) return 'skipped';
    try {
      const r = await sd.api.setStatus(sdRid(item)!, status, resolution?.trim() || undefined);
      // The helper reads the ticket back: only call it done when Service Desk really shows the new status.
      const now = (r && typeof r === 'object' && typeof r.status === 'string' ? r.status : '').trim();
      if (now && now.toLowerCase() !== status.trim().toLowerCase()) return `it’s still “${now}” in Service Desk. Open the ticket there to see what it needs.`;
      // Shown on the card until the next sync brings the same status in.
      await commit([{ type: 'item.sdstatus', item: item.id, data: { status: now || status } }]);
      return 'done';
    } catch (e) {
      return (e as Error).message || 'Service Desk said no';
    }
  }, [sd, commit]);
}

/** Pick a status (and the resolution when closing) and save it in Service Desk. The card follows on the next sync. */
export function SdStatusDialog({ item, open, onClose, initial, title, onDone }: { item: WorkItem; open: boolean; onClose: () => void; initial?: string; title?: string; onDone?: (status: string) => void | Promise<void> }) {
  const { state } = useHub();
  const sd = useSd();
  const setStatus = useSdStatus();
  const options = sdStatusOptions(state);
  const [status, setSt] = useState(initial ?? '');
  const [resolution, setResolution] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setSt(initial ?? ''); setResolution(''); } }, [open, initial]);
  const closing = !!status && closesTicket(state, status);
  const save = async () => {
    if (!status) return;
    setBusy(true);
    const r = await setStatus(item, status, closing ? resolution : undefined);
    setBusy(false);
    if (r === 'done') {
      toast(`#${item.source_id} is now “${status}” in Service Desk. The card follows on the next sync.`);
      await onDone?.(status);
      onClose();
    } else if (r === 'skipped') toast(sd.ready ? 'This ticket has no Service Desk ID the hub can use.' : 'Connect your Service Desk account first (Settings → Service Desk).');
    else toast(`Service Desk didn’t change it: ${r}`);
  };
  return (
    <Modal open={open} onClose={onClose} title={title ?? `Change status · #${item.source_id ?? ''}`}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!status || busy || !sd.canWrite(item)} onClick={save}>{busy ? 'Saving…' : 'Save in Service Desk'}</button></>}>
      <div className="stack">
        {!sd.canWrite(item) && <div className="banner warn">{sd.ready ? 'This ticket has no Service Desk ID the hub can use.' : 'Connect your Service Desk account first (Settings → Service Desk) to change statuses from the hub.'}</div>}
        <p className="small muted" style={{ margin: 0 }}>Now: “{item.source_status || '—'}”. Saved in Service Desk under your name.</p>
        <label className="field">
          <span>New status</span>
          <select className="input" value={status} onChange={(e) => setSt(e.target.value)} aria-label="New status">
            <option value="">Choose…</option>
            {options.filter((o) => o.toLowerCase() !== (item.source_status ?? '').trim().toLowerCase()).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        {closing && (
          <label className="field">
            <span>Resolution (Service Desk usually needs one to close)</span>
            <textarea className="input" rows={4} maxLength={10000} value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="What was done, or why it's closed" />
          </label>
        )}
      </div>
    </Modal>
  );
}

const KIND_TXT = { note: 'Note', email: 'Email', change: 'Change' } as const;

/**
 * The ticket's notes, emails and changes, read live from Service Desk under your own sign-in when you ask for them.
 * Shown here only: never saved in the hub folder (the hub keeps ticket metadata only). Card-like numbers are masked.
 */
export function SdHistoryPanel({ item }: { item: WorkItem }) {
  const sd = useSd();
  const { viewAs } = useHub();
  const rid = sdRid(item);
  const [h, setH] = useState<SdHistory | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<'all' | 'note' | 'email' | 'change'>('all');
  useEffect(() => { setH(null); setErr(''); }, [rid]);
  if (item.source !== 'SD') return null;
  const canRead = !!sd.api?.history && !!sd.status?.connected && !viewAs && !!rid;
  const load = async () => {
    if (!sd.api?.history || !rid) return;
    setBusy(true); setErr('');
    try { setH(await sd.api.history(rid)); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const items = (h?.items ?? []).filter((i) => show === 'all' || i.kind === show).slice().reverse();
  return (
    <section className="stack" data-testid="sd-history">
      <div className="row">
        <h3 className="grow">Service Desk notes and history</h3>
        {canRead && <button className="btn sm" onClick={load} disabled={busy}>{busy ? 'Loading…' : h ? 'Refresh' : 'Show'}</button>}
        {item.source_url && <a className="btn sm ghost" href={item.source_url} target="_blank" rel="noreferrer">Open in Service Desk <Icon name="link" size={14} /></a>}
      </div>
      {!canRead && <p className="small muted" style={{ margin: 0 }}>{!rid ? 'This ticket has no Service Desk ID the hub can use.' : 'Connect your Service Desk account (Settings → Service Desk) to see the notes, emails and changes here.'}</p>}
      {canRead && !h && !err && <p className="small muted" style={{ margin: 0 }}>Read live from Service Desk when you press Show. Not saved in the hub.</p>}
      {err && <div className="banner warn">{err}</div>}
      {h && (
        <>
          <div className="row" role="radiogroup" aria-label="Show" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(['all', 'note', 'email', 'change'] as const).map((k) => (
              <button key={k} role="radio" aria-checked={show === k} className={`chip-btn ${show === k ? 'on' : ''}`} onClick={() => setShow(k)}>
                {k === 'all' ? 'Everything' : KIND_TXT[k] + 's'} ({k === 'all' ? h.items.length : h.items.filter((i) => i.kind === k).length})
              </button>
            ))}
          </div>
          {h.missing.length > 0 && <p className="small muted" style={{ margin: 0 }}>Service Desk didn’t send the {h.missing.join(' or ')} for this ticket.</p>}
          {!items.length && <p className="small muted" style={{ margin: 0 }}>Nothing here yet.</p>}
          <ol className="sd-hist">
            {items.map((i, k) => (
              <li key={k} className={`sd-hist-${i.kind}`}>
                <div className="small muted">
                  <strong>{KIND_TXT[i.kind]}</strong>
                  {i.kind === 'note' && <span className={`kind-chip ${i.public ? '' : 'private'}`}>{i.public ? 'Requester sees it' : 'Private'}</span>}
                  {' · '}{i.by || 'Service Desk'}{i.at ? ' · ' + new Date(i.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}
                </div>
                {i.subject && <div><strong>{maskNumbers(i.subject)}</strong></div>}
                <div className="sd-hist-text">{maskNumbers(i.text)}</div>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** The group most of the team's Service Desk tickets sit in (for tickets the hub creates), unless set in Settings. */
export function teamGroup(state: HubState): string | undefined {
  if (state.config.serviceDesk?.group) return state.config.serviceDesk.group;
  const n = new Map<string, number>();
  for (const t of state.snapshot?.items ?? []) if (t.source === 'SD' && t.group) n.set(t.group, (n.get(t.group) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}
/** Where new tickets from the hub are filed in Service Desk (a template, request type, category or status name). */
export const newTicketUnder = (state: HubState) => state.config.serviceDesk?.newUnder ?? 'New Work';
