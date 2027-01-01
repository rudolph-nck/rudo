// Ask a teammate: help, a second look, or pair on it. Lives on the ticket; shows up on the other person's My work.
import { Fragment, useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { Avatar, Icon, toast } from './ui';
import { MentionTextarea } from './MentionInput';
import { isDeskAsk } from '../model/desk';
import { isOn } from '../model/features';
import { asksForMe, asksOn, isOpenAsk, mentionsIn, mentionsOf, myAsks, suggestHelpers } from '../model/asks';
import { findPerson } from '../model/logic';
import { ASK_LABEL, ASK_STATUS_LABEL, type Ask, type AskKind, type AskStatus, type WorkItem } from '../model/types';

const newId = () => `ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const when = (iso: string) => {
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  return m < 60 ? `${Math.max(1, Math.round(m))} min ago` : m < 60 * 24 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const statusTone: Record<AskStatus, string> = { open: 'warn', 'on-it': 'src', done: 'ok', declined: 'bad', withdrawn: 'src' };

/** Comment text with @mentions of teammates highlighted. */
export function MentionText({ text }: { text: string }) {
  const { state } = useHub();
  const parts = text.split(/(@[A-Za-z][\w.-]*)/g);
  return (
    <>
      {parts.map((p, k) =>
        p.startsWith('@') && mentionsIn(state.config, p).length ? <span key={k} className="mention">{p}</span> : <Fragment key={k}>{p}</Fragment>,
      )}
    </>
  );
}

/** The helper's buttons: On it / Done / Can't right now. */
export function AnswerAsk({ ask, compact }: { ask: Ask; compact?: boolean }) {
  const { commit } = useHub();
  const [why, setWhy] = useState<string | null>(null);
  const send = async (status: AskStatus, note?: string) => {
    if (await commit([{ type: 'ask.update', item: ask.item, data: { id: ask.id, status, ...(note ? { note } : {}) } }]))
      toast(status === 'done' ? 'Marked done. Thanks for helping!' : status === 'on-it' ? 'They’ll see you’re on it.' : 'They’ll see you can’t right now.');
  };
  if (why !== null)
    return (
      <div className="row ask-why" style={{ gap: 6 }}>
        <input className="input" autoFocus placeholder="Optional: why, or who else to try" value={why} onChange={(e) => setWhy(e.target.value)} aria-label="Reason" />
        <button className="btn sm" onClick={() => void send('declined', why.trim())}>Send</button>
        <button className="btn sm ghost" onClick={() => setWhy(null)}>Cancel</button>
      </div>
    );
  return (
    <div className="row ask-actions" style={{ gap: 6 }}>
      {ask.status === 'open' && <button className="btn sm primary" onClick={() => void send('on-it')}>On it</button>}
      <button className="btn sm" onClick={() => void send('done')}><Icon name="check" size={14} /> Done</button>
      {!compact || ask.status === 'open' ? <button className="btn sm ghost" onClick={() => setWhy('')}>Can’t right now</button> : null}
    </div>
  );
}

/** On the ticket: who's been asked, their answers, and the form to ask someone. */
export function AskSection({ item }: { item: WorkItem }) {
  const { state, me, readOnly, commit } = useHub();
  const cfg = state.config;
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '';
  const asks = asksOn(state, item.id).filter((a) => !(isOn(cfg, 'inTicket') && a.escalation && a.escalation.need && a.escalation.need !== 'push')); // asked with Get approval or Escalate: shown and answered at the top of the ticket
  const helpers = useMemo(() => suggestHelpers(state, item, me), [state, item, me]);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [kind, setKind] = useState<AskKind>('help');
  const [note, setNote] = useState('');
  const who = to || helpers[0]?.username || '';
  const send = async () => {
    if (!who) return;
    if (await commit([{ type: 'ask.add', item: item.id, data: { id: newId(), to: who, kind, ...(note.trim() ? { note: note.trim() } : {}) } }])) {
      toast(`Asked ${name(who)}. It’s on their My work page.`);
      setOpen(false);
      setNote('');
      setTo('');
    }
  };
  return (
    <section className="stack ask-section">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>Help from the team</h3>
        {!readOnly && !open && (
          <button className="btn sm" onClick={() => setOpen(true)}><Icon name="team" size={14} /> Ask a teammate</button>
        )}
      </div>
      {asks.length === 0 && !open && <p className="muted small" style={{ margin: 0 }}>Stuck, or want a second pair of eyes? Ask a teammate. It shows up on their My work page.</p>}
      {asks.map((a) => (
        <div key={a.id} className={`ask-row ${isOpenAsk(a) ? '' : 'closed'}`}>
          <Avatar user={a.from} config={cfg} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="small">
              <strong>{name(a.from)}</strong> asked <strong>{name(a.to)}</strong> for {a.kind === 'help' ? 'help' : a.kind === 'review' ? 'a second look' : 'to pair on it'} · <span className="muted">{when(a.ts)}</span>{' '}
              <span className={`chip ${statusTone[a.status]}`}>{ASK_STATUS_LABEL[a.status]}</span>
            </div>
            {a.note && <div className="ask-note">“{a.note}”</div>}
            {a.reply && <div className="ask-note reply"><strong>{name(a.status === 'withdrawn' ? a.from : a.to)}:</strong> {a.reply}</div>}
            {!readOnly && a.to === me && isOpenAsk(a) && <AnswerAsk ask={a} />}
            {!readOnly && a.from === me && isOpenAsk(a) && (
              <button className="linkish small" onClick={() => void commit([{ type: 'ask.update', item: a.item, data: { id: a.id, status: 'withdrawn', note: 'Sorted it, thanks' } }])}>Withdraw (sorted it)</button>
            )}
          </div>
        </div>
      ))}
      {open && (
        <div className="ask-form">
          <div className="seg" role="radiogroup" aria-label="What do you need?">
            {(Object.keys(ASK_LABEL) as AskKind[]).map((k) => (
              <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>{ASK_LABEL[k]}</button>
            ))}
          </div>
          <label className="field">
            <span>Who</span>
            <select className="input" value={who} onChange={(e) => setTo(e.target.value)} aria-label="Who to ask">
              {helpers.map((h) => (
                <option key={h.username} value={h.username}>{name(h.username)}{h.why ? ` (${h.why})` : ''}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>What do you need? (optional)</span>
            <MentionTextarea style={{ minHeight: 54 }} value={note} onChange={setNote} placeholder={kind === 'review' ? 'e.g. Can you check my fix before I close it?' : kind === 'pair' ? 'e.g. 20 minutes this afternoon?' : 'e.g. Never seen this error in Symitar, any ideas?'} />
          </label>
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={!who} onClick={() => void send()}>Ask {name(who).split(' ')[0]}</button>
          </div>
          <p className="small muted" style={{ margin: 0 }}>Ownership doesn’t change: the ticket stays with its owner, they just help.</p>
        </div>
      )}
    </section>
  );
}

const seenKey = (me: string) => `cwh.mentionsSeen.${me}`;

/** My work: teammates asking me, comments that mention me, and what I've asked. */
export function AsksPanel() {
  const { state, me, readOnly } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '';
  const incoming = asksForMe(state, me).filter((a) => !isDeskAsk(cfg, a)); // the desk's nudges and escalations have their own place on My work
  const mentions = mentionsOf(state, me);
  const mine = myAsks(state, me);
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem(seenKey(me)) ?? ''; } catch { return ''; } });
  const unseen = mentions.filter((m) => m.ts > seen);
  const markSeen = () => {
    const ts = new Date().toISOString();
    try { localStorage.setItem(seenKey(me), ts); } catch { /* per-PC convenience only */ }
    setSeen(ts);
  };
  const title = (id: string) => state.items.get(id)?.title ?? id;
  if (!incoming.length && !unseen.length && !mine.length) return null;
  return (
    <section className="panel mw-panel mw-asks" aria-labelledby="mw-asks-h">
      <div className="mw-panel-head">
        <h2 id="mw-asks-h"><Icon name="team" size={18} /> Your team</h2>
        <span className="muted small">
          {[incoming.length && `${incoming.length} asking for you`, unseen.length && `${unseen.length} mention${unseen.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ') || 'Your requests'}
        </span>
      </div>
      {incoming.length > 0 && (
        <ul className="ask-list">
          {incoming.map((a) => (
            <li key={a.id}>
              <Avatar user={a.from} config={cfg} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="small"><strong>{name(a.from)}</strong> needs {a.kind === 'help' ? 'help' : a.kind === 'review' ? 'a second look' : 'you to pair on it'} · <span className="muted">{when(a.ts)}</span>{a.status === 'on-it' && <span className="chip src" style={{ marginLeft: 6 }}>You’re on it</span>}</div>
                <button className="mw-title" onClick={() => openItem(a.item)}>{title(a.item)}</button>
                {a.note && <div className="ask-note">“{a.note}”</div>}
                {!readOnly && <AnswerAsk ask={a} compact />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {unseen.length > 0 && (
        <>
          <div className="row ask-sub"><strong className="small">Mentioned you</strong>{!readOnly && <button className="linkish small" onClick={markSeen}>Mark read</button>}</div>
          <ul className="ask-list">
            {unseen.slice(0, 5).map((m) => (
              <li key={m.id}>
                <Avatar user={m.by} config={cfg} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="small"><strong>{name(m.by)}</strong> on <button className="linkish" onClick={() => openItem(m.item.id)}>{m.item.title}</button> · <span className="muted">{when(m.ts)}</span></div>
                  <div className="ask-note"><MentionText text={m.text.length > 220 ? m.text.slice(0, 220) + '…' : m.text} /></div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {mine.length > 0 && (
        <>
          <div className="row ask-sub"><strong className="small">You asked</strong></div>
          <ul className="ask-list mine">
            {mine.map((a) => (
              <li key={a.id}>
                <Avatar user={a.to} config={cfg} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="small">
                    <strong>{name(a.to)}</strong> · {ASK_LABEL[a.kind].toLowerCase()} on <button className="linkish" onClick={() => openItem(a.item)}>{title(a.item)}</button>{' '}
                    <span className={`chip ${statusTone[a.status]}`}>{ASK_STATUS_LABEL[a.status]}</span>
                  </div>
                  {a.reply && <div className="ask-note reply">{a.reply}</div>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
