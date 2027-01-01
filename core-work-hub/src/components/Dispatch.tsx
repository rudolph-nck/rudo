// Dispatcher basics, the parts people see: the first reply on the Intake card, the list of tickets that still owe
// one, and the line shown when a project with a hard deadline is put on hold.
// Nothing here sends by itself: a reply goes to the requester only when someone has read it and pressed the button.
import { useEffect, useRef, useState } from 'react';
import { useHub } from '../store/hub';
import { sdRid, useSd } from './ServiceDesk';
import { Icon, openLink, toast } from './ui';
import { firstReplyText, holdNeedsApproval } from '../model/dispatch';
import { firstRepliesOwed, nextUpdateDate } from '../model/dispatchComms';
import { findPerson, fmtShortDate, todayISO } from '../model/logic';
import type { HubState, WorkItem } from '../model/types';

// ---------------------------------------------------------------- replies kept on this computer

/** A first reply that was written but isn't on the ticket yet. Stays on this computer, never in the shared folder. */
export interface KeptReply {
  text: string;
  /** The next-update date the reply promises (YYYY-MM-DD). */
  next: string;
  /** Why it didn't go, in Service Desk's words. */
  error?: string;
  /** The note is on the ticket; only the hub's record is left to save. Never post it twice. */
  posted?: boolean;
}
const KEY = 'cwh.dispatch.reply.';
export const keptReply = (id: string): KeptReply | undefined => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY + id) ?? 'null') as KeptReply | null;
    return v && typeof v.text === 'string' && typeof v.next === 'string' ? v : undefined;
  } catch { return undefined; }
};
const CHANGED = 'cwh-dispatch-replies';
export const keepReply = (id: string, r: KeptReply | null) => {
  try {
    if (r) localStorage.setItem(KEY + id, JSON.stringify(r));
    else localStorage.removeItem(KEY + id);
  } catch { /* storage blocked: the list still offers the template */ }
  window.dispatchEvent(new Event(CHANGED));
};
/** Re-render when a kept reply changes. */
function useKeptReplies() {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    window.addEventListener(CHANGED, f);
    return () => window.removeEventListener(CHANGED, f);
  }, []);
}

/** The reply to offer for a filed ticket: the one kept from filing, or the template. */
export function replyFor(state: HubState, item: WorkItem, me: string): KeptReply {
  const kept = keptReply(item.id);
  if (kept) return kept;
  const next = nextUpdateDate(state.config, item.priority);
  return { text: firstReplyText(state, item, { owner: item.owner, next, me }), next };
}

// ---------------------------------------------------------------- sending

export type ReplyResult = 'sent' | 'not-connected' | { error: string };

/**
 * Posts a first reply on the ticket as the signed-in person (the same way Log update does), then records it in the
 * hub, which stops the first-response clock. If the post fails the reply is kept to send again; if the post worked
 * and only the hub's record failed, the next try saves the record without posting again.
 */
export function useSendFirstReply() {
  const sd = useSd();
  const { commit } = useHub();
  const busy = useRef(new Set<string>());
  return async (item: WorkItem, r: KeptReply): Promise<ReplyResult | 'busy'> => {
    if (busy.current.has(item.id)) return 'busy';
    const text = r.text.trim();
    if (!text) return { error: 'The reply is empty' };
    if (!sd.canWrite(item) || !sd.api) {
      keepReply(item.id, { text, next: r.next });
      return 'not-connected';
    }
    busy.current.add(item.id);
    try {
      if (!r.posted) {
        try {
          await sd.api.note(sdRid(item)!, text, true);
        } catch (e) {
          const error = (e as Error).message || 'Service Desk said no';
          keepReply(item.id, { text, next: r.next, error });
          return { error };
        }
      }
      const ok = await commit([{ type: 'item.reply', item: item.id, data: { via: 'hub', kind: 'first', nextUpdate: r.next } }]);
      if (!ok) {
        const error = 'It is on the ticket, but the hub could not save that';
        keepReply(item.id, { text, next: r.next, posted: true, error });
        return { error };
      }
      keepReply(item.id, null);
      return 'sent';
    } finally {
      busy.current.delete(item.id);
    }
  };
}

// ---------------------------------------------------------------- the Intake card

/** “<who> hears”: the first reply, shown before the ticket is filed. Read it, change it, then file. */
export function FirstReplyBox({ item, text, onChange, next, connected, disabled }: { item: WorkItem; text: string; onChange: (t: string) => void; next: string; connected: boolean; disabled?: boolean }) {
  const who = item.requester?.split(/[\s,@]/)[0] || 'The requester';
  const today = todayISO();
  return (
    <div className="dq-reply" data-testid="first-reply">
      <label className="field">
        <span className="dq-reply-head">
          <strong>{who} hears</strong>
          <span className="small muted">Next update {next <= today ? 'today' : fmtShortDate(next)}{connected ? ` · goes on #${item.source_id} as you` : ''}</span>
        </span>
        <textarea className="input" rows={2} value={text} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-label={`First reply to ${who}`} />
      </label>
      {!connected && <p className="small muted dq-hint">You’re not connected to Service Desk, so the hub can’t post it. File it and the reply waits under First replies owed, ready to copy onto the ticket.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- who still owes a first reply

/** Filed tickets whose requester hasn't had a first reply. One calm list: send it, or copy it and open the ticket. */
export function FirstRepliesOwed() {
  const { state, me, readOnly } = useHub();
  useKeptReplies();
  const sd = useSd();
  const send = useSendFirstReply();
  const [open, setOpen] = useState<string>();
  const [all, setAll] = useState(false);
  const [sending, setSending] = useState<string>();
  const owed = firstRepliesOwed(state);
  if (!owed.length) return null;
  // Anything that failed to send comes first.
  const rows = [...owed].sort((a, b) => Number(!!keptReply(b.id)) - Number(!!keptReply(a.id)));
  // One row by default so the Intake card below stays on a laptop screen; anything that failed always shows.
  const shown = all ? rows : rows.filter((i, k) => k === 0 || !!keptReply(i.id)?.error);
  const name = (u?: string) => findPerson(state.config, u)?.name ?? u ?? 'No owner';
  const doSend = async (item: WorkItem, r: KeptReply) => {
    setSending(item.id);
    const res = await send(item, r);
    setSending(undefined);
    if (res === 'sent') toast(`Sent on #${item.source_id} as you. The first-reply clock has stopped.`);
    else if (res === 'not-connected') toast('Not connected to Service Desk. Copy the reply and open the ticket instead.');
    else if (res !== 'busy') { setOpen(item.id); toast(`The reply didn’t go. Service Desk said: ${res.error}. It’s kept here to send again.`); }
  };
  const copy = async (item: WorkItem, r: KeptReply) => {
    try { await navigator.clipboard?.writeText(r.text.trim()); } catch { /* clipboard blocked: the reply is still on screen */ }
    keepReply(item.id, { text: r.text, next: r.next });
    if (item.source_url) openLink(item.source_url);
    toast('Reply copied. Paste it on the ticket; it leaves this list at the next sync.');
  };
  return (
    <section className="panel dq-owed" aria-labelledby="dq-owed-h" data-testid="replies-owed">
      <div className="dq-owed-head">
        <h2 id="dq-owed-h">First replies owed</h2>
        <span className="chip">{owed.length}</span>
        <span className="small muted grow">Filed, and the requester hasn’t heard from us yet. Nothing is sent until you press Send.</span>
        {rows.length > shown.length || all ? <button className="btn sm ghost" onClick={() => setAll(!all)} aria-expanded={all}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button> : null}
      </div>
      <ul className="dq-owed-list">
        {shown.map((item) => {
          const r = replyFor(state, item, me);
          const can = sd.canWrite(item);
          const isOpen = open === item.id;
          return (
            <li key={item.id} className={r.error ? 'failed' : ''}>
              <div className="dq-owed-row">
                <span className="grow dq-owed-t">
                  <strong>#{item.source_id}</strong> {item.title}
                  <span className="small muted"> · {name(item.owner)}{item.requester ? ` · for ${item.requester}` : ''}</span>
                </span>
                <button className="btn sm ghost" onClick={() => setOpen(isOpen ? undefined : item.id)} aria-expanded={isOpen}>{isOpen ? 'Hide' : 'Read it'}</button>
                {can ? (
                  <button className="btn sm primary" disabled={readOnly || sending === item.id || !r.text.trim()} onClick={() => void doSend(item, r)}>
                    <Icon name="check" size={14} /> {sending === item.id ? 'Sending…' : r.posted ? 'Save it in the hub' : r.error ? 'Send again' : 'Send reply'}
                  </button>
                ) : (
                  <button className="btn sm" disabled={!item.source_url} onClick={() => void copy(item, r)} title={`Copies the reply and opens #${item.source_id} in Service Desk to paste it`}>
                    <Icon name="link" size={14} /> Copy and open the ticket
                  </button>
                )}
              </div>
              {r.error && <p className="small dq-owed-err">The reply didn’t go: {r.error}. Your words are kept.</p>}
              {isOpen && (
                <textarea className="input" rows={2} value={r.text} aria-label={`First reply on #${item.source_id}`} onChange={(e) => keepReply(item.id, { ...r, text: e.target.value })} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- a hard-deadline project going on hold

/** One line for the hold form: a project with a hard deadline only goes on hold with the manager's say-so. */
export function HoldApprovalNote({ item }: { item?: WorkItem }) {
  const { state } = useHub();
  if (!item || !holdNeedsApproval(state.config, item)) return null;
  const boss = state.config.people.find((p) => p.role === 'manager')?.name ?? 'your manager';
  return (
    <p className="small dq-hold" role="note" data-testid="hold-approval">
      This project has a hard deadline ({fmtShortDate(item.due_by!.slice(0, 10))}). Putting it on hold needs {boss}’s approval: give the reason below, and check with {boss} before you do.
    </p>
  );
}
