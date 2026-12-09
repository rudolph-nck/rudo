// "This is annoying": anyone can send the manager a note about friction; the manager reads and answers it in Settings.
import { useState } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { findPerson } from '../model/logic';
import { Avatar, Icon, Modal, toast } from './ui';

export function FeedbackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { commit, state } = useHub();
  const { view } = useNav();
  const [text, setText] = useState('');
  const manager = state.config.people.find((p) => p.role === 'manager')?.name ?? 'the manager';
  const send = async () => {
    if (!text.trim()) return;
    if (await commit([{ type: 'feedback.add', data: { id: `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, text: text.trim(), page: view } }])) {
      toast(`Sent to ${manager}. Thank you.`);
      setText('');
      onClose();
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Something annoying or confusing?" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!text.trim()} onClick={() => void send()}>Send to {manager}</button></>}>
      <p className="small muted" style={{ margin: 0 }}>Tell {manager} what slows you down, what’s confusing, or what you wish the hub did. Small things count. {manager} sees your name and which page you were on.</p>
      <textarea className="input" style={{ minHeight: 120 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. I have to click Acknowledge for tickets I already answered" aria-label="Your feedback" maxLength={2000} autoFocus />
    </Modal>
  );
}

/** Manager's inbox (Settings → Team feedback). */
export function FeedbackInbox() {
  const { state, role, readOnly, commit } = useHub();
  const [showDone, setShowDone] = useState(false);
  const [reply, setReply] = useState<Record<string, string>>({});
  if (role !== 'manager' && role !== 'viewer') return null;
  const all = [...(state.feedback ?? [])].sort((a, b) => b.ts.localeCompare(a.ts));
  const open = all.filter((f) => !f.resolved);
  const list = showDone ? all : open;
  const name = (u: string) => findPerson(state.config, u)?.name ?? u;
  return (
    <section className="panel" aria-labelledby="fb-h">
      <div className="panel-head">
        <h2 id="fb-h" className="grow">Team feedback {open.length > 0 && <span className="chip warn">{open.length} new</span>}</h2>
        <button className="btn sm ghost" onClick={() => setShowDone((s) => !s)}>{showDone ? 'Hide handled' : 'Show handled'}</button>
      </div>
      {list.length ? (
        <ul className="fb-list">
          {list.map((f) => (
            <li key={f.id} className={f.resolved ? 'done' : ''}>
              <Avatar user={f.user} config={state.config} />
              <div className="grow">
                <div className="small muted">{name(f.user)} · {new Date(f.ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{f.page ? ` · on ${f.page}` : ''}</div>
                <div className="fb-text">{f.text}</div>
                {f.resolved?.reply && <div className="small fb-reply"><Icon name="check" size={13} /> {f.resolved.reply}</div>}
                {!f.resolved && role === 'manager' && !readOnly && (
                  <div className="row" style={{ gap: 6, marginTop: 6 }}>
                    <input className="input" style={{ minHeight: 34, maxWidth: 420 }} placeholder="What you did about it (optional)" value={reply[f.id] ?? ''} onChange={(e) => setReply({ ...reply, [f.id]: e.target.value })} aria-label="Reply" />
                    <button className="btn sm" onClick={() => void commit([{ type: 'feedback.resolve', data: { id: f.id, resolved: true, reply: reply[f.id]?.trim() || undefined } }])}>Mark handled</button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="small muted" style={{ padding: 16 }}>{showDone ? 'No feedback yet.' : 'Nothing new. The team can send feedback from their profile menu.'}</div>
      )}
    </section>
  );
}

/** What I've sent and whether it was handled (shown to the sender in the dialog's place on My work if useful). */
export function useMyFeedback() {
  const { state, me } = useHub();
  return (state.feedback ?? []).filter((f) => f.user === me);
}
