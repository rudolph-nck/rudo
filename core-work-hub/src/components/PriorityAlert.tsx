// Priority takeover pop-ups. When a new priority outranks what someone is working on, they get a pop-up (and a
// desktop notification) they must acknowledge. For P1 / P2 the person on support, or whoever covers for them while
// they're away, gets one too: they own the requester communication, so the requester hears from one person.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { useNow } from '../views/Notifications';
import { Avatar, Icon, PriorityChip, SourceBadge, openLink, toast } from './ui';
import { TeamsButton } from './Teams';
import { findPerson, supportNow } from '../model/logic';
import { pausedMessage, pausedToTell, pendingAlerts, requesterMessage, takeoverMessage, takeoverReport, type PendingAlert } from '../model/takeover';
import type { NewEvent, WorkItem } from '../model/types';
import { isOn } from '../model/features';
import { useAlertSwitch } from './Alerts';

const PRI_RANK: Record<string, number> = { P1: 1, P2: 2, P3: 3, P4: 4 };
const NOTIFIED_KEY = 'cwh.alertsNotified';
const readNotified = (): string[] => { try { return JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? '[]'); } catch { return []; } };
const saveNotified = (ids: string[]) => { try { localStorage.setItem(NOTIFIED_KEY, JSON.stringify(ids.slice(-200))); } catch { /* ignore */ } };
const copy = (text: string, done: string) => navigator.clipboard?.writeText(text).then(() => toast(done), () => toast('Couldn’t copy.'));

/** Mounted once: shows the oldest alert waiting for me until I acknowledge it. */
export function PriorityAlerts() {
  const { state, me, viewAs, readOnly } = useHub();
  const now = useNow(30_000);
  // Automated browser tests skip the blocking pop-up unless they ask for it (?alerts), like the welcome screens.
  const enabled = !navigator.webdriver || new URLSearchParams(location.search).has('alerts');
  const pending = useMemo(() => (!enabled || viewAs || readOnly || !me ? [] : pendingAlerts(state, me, now)), [enabled, state, me, viewAs, readOnly, now]);

  // Desktop notification, once per alert, if the person allowed them. Stays until clicked.
  useEffect(() => {
    if (isOn(state.config, 'alerts')) return; // Alerts that reach people raises these (components/Alerts.tsx)
    if (!pending.length || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const seen = readNotified();
    const fresh = pending.filter((p) => !seen.includes(p.alert.id));
    for (const p of fresh) {
      const n = new Notification(`${p.alert.priority} takes priority: ${p.item.source_id ? '#' + p.item.source_id : p.item.title}`, {
        body: `${p.item.title}${p.as.includes('support') ? '\nYou’re on support: you own the requester updates.' : '\nThis comes before your current work.'}\nOpen the hub to acknowledge it.`,
        tag: 'cwh-alert-' + p.alert.id,
        requireInteraction: true,
      });
      n.onclick = () => { window.focus(); n.close(); };
    }
    if (fresh.length) saveNotified([...seen, ...fresh.map((p) => p.alert.id)]);
  }, [pending, state.config]);

  // The tab title shows there's something to acknowledge.
  useEffect(() => {
    if (!pending.length) return;
    const base = document.title.replace(/^\(!\) /, '');
    document.title = '(!) ' + base;
    return () => { document.title = document.title.replace(/^\(!\) /, ''); };
  }, [pending.length]);

  if (!pending.length) return null;
  return <AlertDialog key={pending[0].alert.id + pending[0].as.join()} p={pending[0]} count={pending.length} />;
}

function AlertDialog({ p, count }: { p: PendingAlert; count: number }) {
  const { state, me, commit } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const ref = useRef<HTMLDialogElement>(null);
  const ackBtn = useRef<HTMLButtonElement>(null);
  const { alert: a, item } = p;
  const owner = p.as.includes('owner');
  const support = p.as.includes('support');
  const sup = supportNow(state);
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '';
  // My Doing work it outranks: offered for pausing (ticked by default).
  const mine = [...state.items.values()].filter((i) => i.owner === me && i.column === 'Doing' && i.id !== item.id && !i.stale && PRI_RANK[i.priority ?? 'P4'] > PRI_RANK[a.priority]);
  const [pause, setPause] = useState<Set<string>>(() => new Set(mine.filter((i) => a.displaced.includes(i.id)).map((i) => i.id)));
  const [busy, setBusy] = useState(false);
  const [perm, setPerm] = useState(() => (typeof Notification !== 'undefined' ? Notification.permission : 'denied'));
  const one = useAlertSwitch();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // Not the ticket link (Enter there opens Service Desk): the one thing this dialog asks for.
    ackBtn.current?.focus();
  }, []);

  const ack = async () => {
    setBusy(true);
    const ref = item.source_id ? `#${item.source_id}` : item.title;
    const events: NewEvent[] = [];
    if (owner) {
      events.push({ type: 'priority.ack', data: { alert: a.id, as: 'owner', paused: [...pause] } });
      if (!item.acked && item.owner === me) events.push({ type: 'item.ack', item: item.id, data: {} });
      for (const id of pause) events.push({ type: 'item.move', item: id, data: { column: 'On Hold', reason: `Paused for ${ref} (${a.priority})` } });
    }
    if (support) events.push({ type: 'priority.ack', data: { alert: a.id, as: 'support' } });
    const ok = await commit(events);
    setBusy(false);
    if (ok) toast(owner && pause.size ? `Acknowledged. ${pause.size} item${pause.size === 1 ? '' : 's'} paused; the hub reminds you to tell ${pause.size === 1 ? 'that requester' : 'those requesters'}.` : 'Acknowledged.');
  };

  return (
    <dialog ref={ref} className="modal prio-alert" aria-labelledby="prio-alert-h" onCancel={(e) => e.preventDefault()}>
      <div className="modal-head">
        <h2 id="prio-alert-h" className="grow">
          <span className="prio-alert-badge"><Icon name="bell" size={16} /> {a.priority} takes priority</span>
          {count > 1 && <span className="small muted" style={{ marginLeft: 8 }}>1 of {count}</span>}
        </h2>
      </div>
      <div className="modal-body">
        <div className="prio-alert-item">
          <div className="row wrap" style={{ gap: 8 }}><PriorityChip p={a.priority} /><SourceBadge item={item} /></div>
          <div className="strong" style={{ fontSize: 17 }}>{item.title}</div>
          <div className="small muted">
            {item.requester ? `Requester: ${item.requester} · ` : ''}Set by {name(a.by)} at {new Date(a.ts).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
          </div>
          <div className="row" style={{ gap: 8 }}><Avatar user={a.owner} config={cfg} /><span>Works it: <strong>{a.owner === me ? 'you' : name(a.owner)}</strong></span></div>
        </div>

        {owner && (
          <section className="stack" aria-label="Your work">
            <p style={{ margin: 0 }}>
              <strong>This comes before your current work.</strong>
              {a.comms ? ` ${sup.analyst === me ? 'You’re on support, so you also own the requester updates.' : `${name(sup.analyst)} is on support and handles requester updates: send them what you find.`}` : ''}
            </p>
            {mine.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <span className="label">Pause what it bumps (moves to On Hold)</span>
                {mine.map((i) => (
                  <label key={i.id} className="row" style={{ gap: 8 }}>
                    <input type="checkbox" checked={pause.has(i.id)} onChange={(e) => { const n = new Set(pause); if (e.target.checked) n.add(i.id); else n.delete(i.id); setPause(n); }} />
                    <PriorityChip p={i.priority} /> <span className="grow">{i.source_id ? `#${i.source_id} ` : ''}{i.title}</span>
                  </label>
                ))}
                <span className="small muted">{name(cfg.people.find((x) => x.role === 'manager')?.username)} sees what you paused and will sort it out with you. The hub reminds you to tell those requesters it’s paused.</span>
              </div>
            )}
          </section>
        )}

        {support && (
          <section className="stack prio-alert-support" aria-label="Communication">
            <p style={{ margin: 0 }}>
              <strong>You’re on support{sup.covering && sup.dispatcher !== me ? ` (covering for ${name(sup.dispatcher)})` : ''}: you own communication on this {a.priority}.</strong>{' '}
              Reach out to {item.requester ?? 'the requester'} now to let them know it’s a priority, then keep the updates going and work with {a.owner === me ? 'the team' : name(a.owner)} on it.
            </p>
            <div className="row wrap" style={{ gap: 8 }}>
              {item.source_url && <button className="btn sm" onClick={() => openLink(item.source_url!)}><Icon name="link" size={14} /> Open the ticket</button>}
              <button className="btn sm" onClick={() => copy(requesterMessage(state, a), 'Note for the requester copied.')}>Copy note for the requester</button>
              {a.owner !== me && <TeamsButton config={cfg} to={[a.owner]} message={takeoverMessage(state, a, me)} label={`Teams message to ${name(a.owner).split(' ')[0]}`} />}
              {a.owner !== me && <button className="btn sm" onClick={() => copy(takeoverMessage(state, a, me), 'Teams message copied (with the ticket link).')}>Copy Teams message</button>}
            </div>
          </section>
        )}

        {perm === 'default' && (
          <div className="banner info row wrap" style={{ gap: 8 }}>
            <span className="grow">Get these as desktop notifications too, even when the hub is in the background.</span>
            <button className="btn sm" onClick={async () => { if (isOn(cfg, 'alerts')) { await one.set(true); setPerm(Notification.permission); } else setPerm(await Notification.requestPermission()); }}>Turn on desktop alerts</button>
          </div>
        )}
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={() => openItem(item.id)}>Open the card</button>
        <button ref={ackBtn} className="btn primary" disabled={busy} onClick={ack}><Icon name="check" size={16} /> {busy ? 'Saving…' : owner && pause.size ? `I see it: pause ${pause.size} and acknowledge` : 'I see it: acknowledge'}</button>
      </div>
    </dialog>
  );
}

/** My work: paused tickets whose requester still needs to hear that they're paused. */
export function PausedToTell() {
  const { state, me, readOnly, viewAs, commit } = useHub();
  const rows = pausedToTell(state, viewAs ?? me);
  if (!rows.length) return null;
  const told = (i: WorkItem) => commit([{ type: 'item.reply', item: i.id, data: { via: i.source === 'SD' ? 'Service Desk' : i.source, kind: 'update', note: 'Told the requester it’s paused for a higher priority' } }]);
  return (
    <section className="panel" aria-labelledby="ptt-h">
      <h2 id="ptt-h" style={{ marginTop: 0 }}>Tell these requesters their ticket is paused</h2>
      <ul className="plain-list">
        {rows.map(({ alert: a, item: i }) => {
          const by = state.items.get(a.item);
          return (
            <li key={a.id + i.id} className="row wrap" style={{ gap: 8 }}>
              <span className="grow"><strong>{i.source_id ? `#${i.source_id} ` : ''}{i.title}</strong><span className="small muted"> · paused for {by?.source_id ? `#${by.source_id}` : by?.title} ({a.priority}){i.requester ? ` · ${i.requester}` : ''}</span></span>
              {!readOnly && !viewAs && (
                <>
                  <button className="btn sm" onClick={() => { copy(pausedMessage(i), 'Note copied.'); if (i.source_url) openLink(i.source_url); }}>Copy note{i.source_url ? ' & open' : ''}</button>
                  <button className="btn sm primary" onClick={() => told(i)}>Done, I told them</button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Overview (manager): takeovers from the last two weeks, who hasn't acknowledged, and paused work to sort out. */
export function TakeoverPanel() {
  const { state, readOnly, role, commit } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const rows = takeoverReport(state).filter((r) => r.waiting || r.needsFollowUp);
  if (!rows.length) return null;
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '';
  const sup = supportNow(state).analyst;
  return (
    <section className="panel" aria-labelledby="tko-h">
      <div className="viz-head">
        <h2 id="tko-h" className="grow">Priority takeovers</h2>
        <span className="small muted">New priorities that bumped someone’s work: who still has to acknowledge, and paused work to sort out with them.</span>
      </div>
      <ul className="plain-list">
        {rows.map(({ alert: a, item, paused, needsFollowUp }) => (
          <li key={a.id} className="stack" style={{ gap: 4, padding: '8px 0', borderTop: '1px solid var(--border)' }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <PriorityChip p={a.priority} />
              <button className="linkish strong" onClick={() => openItem(a.item)}>{item?.source_id ? `#${item.source_id} ` : ''}{item?.title}</button>
              <span className="small muted">→ {name(a.owner)} · {new Date(a.ts).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>
            </div>
            <div className="row wrap small" style={{ gap: 8 }}>
              {a.closed ? <span className="chip ok">Closed</span> : (
                <>
                  <span className={`chip ${a.ownerAck ? 'ok' : 'warn'}`}>{a.ownerAck ? `${name(a.owner)} acknowledged` : `Waiting on ${name(a.owner)}`}</span>
                  {a.comms && <span className={`chip ${a.supportAck ? 'ok' : 'warn'}`}>{a.supportAck ? `Comms: ${name(a.supportAck.by)}` : `Comms: waiting on ${name(sup) || 'support'}`}</span>}
                </>
              )}
              {paused.length > 0 && <span>Paused: {paused.map((x) => (
                <button key={x.id} className="linkish" style={{ marginRight: 6 }} onClick={() => openItem(x.id)}>{x.source_id ? `#${x.source_id}` : x.title}</button>
              ))}</span>}
            </div>
            {needsFollowUp && role === 'manager' && !readOnly && (
              <div className="row wrap" style={{ gap: 8 }}>
                <span className="small">Talk with {name(a.owner)}: keep the paused work, hand it to someone else, or put it back in Ready.</span>
                <button className="btn sm" onClick={() => {
                  const note = window.prompt(`What did you decide about ${name(a.owner)}'s paused work? (optional)`);
                  if (note === null) return;
                  void commit([{ type: 'priority.followup', data: { alert: a.id, note } }]);
                }}>Sorted out</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
