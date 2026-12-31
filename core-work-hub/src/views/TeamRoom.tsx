// Team room: a feed for the team (posts, wins, heads-ups, questions, and the thank-yous already sent in the hub)
// beside everyone's status, like Teams. Posts are part of the hub's record (the audit log keeps them); real
// conversations happen in Teams, one click away on each person.
import { useEffect, useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { usePresence, PresenceDot } from '../store/presence';
import { Avatar, toast } from '../components/ui';
import { MentionTextarea } from '../components/MentionInput';
import { teamsChatLink } from '../components/Teams';
import { findPerson, supportNow } from '../model/logic';
import { FEED_EMOJI, FEED_MAX } from '../model/replay';
import { findTicket, ROOM_DRAFT, KIND_LABEL, markFeedSeen, refsMine, timeline, type Entry } from '../model/feed';
import { MANUAL_OPTIONS, SHOWN_LABEL, SHOWN_ORDER, type ManualStatus } from '../model/presence';
import type { FeedKind, FeedPost } from '../model/types';
import { useNow } from './Notifications';

const newId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const when = (iso: string, now: Date) => {
  const ms = now.getTime() - new Date(iso).getTime();
  if (ms < 60_000) return 'just now';
  if (ms < 3600_000) return `${Math.round(ms / 60_000)} min ago`;
  const d = new Date(iso);
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

/** @mentions in bold, ticket numbers (#48199, INC-48199) as links to the ticket, the rest as plain text (never HTML). */
function Rich({ text }: { text: string }) {
  const { state } = useHub();
  const { openItem } = useUi();
  const parts = text.split(/(@[A-Za-z][\w.-]*|(?:#|\bINC-?)\d{3,12}\b)/gi);
  return (
    <p className="feed-text">
      {parts.map((p, k) => {
        if (!p) return null;
        if (p.startsWith('@') && findPerson(state.config, p.slice(1).replace(/[.-]+$/, ''))) return <strong key={k} className="mention">{p}</strong>;
        const num = /^(?:#|INC-?)(\d{3,12})$/i.exec(p)?.[1];
        const it = num ? findTicket(state, num) : undefined;
        if (it) {
          const who = findPerson(state.config, it.owner)?.name;
          return <button key={k} type="button" className="ticket-ref" onClick={() => openItem(it.id)} title={`${it.title}${who ? ` · ${who}` : ''} · ${it.column}`} data-testid="ticket-ref">{p}<span className="ticket-ref-title"> {it.title.length > 40 ? it.title.slice(0, 40) + '…' : it.title}</span></button>;
        }
        return p;
      })}
    </p>
  );
}


export function TeamRoom() {
  const { state, me, realMe, commit, readOnly, viewAs } = useHub();
  const { openItem } = useUi();
  const now = useNow(60_000);
  const all = useMemo(() => timeline(state), [state]);
  const [shown, setShown] = useState(30);
  const [kind, setKind] = useState<FeedKind>('post');
  const [text, setText] = useState(() => { try { const d = sessionStorage.getItem(ROOM_DRAFT) ?? ''; sessionStorage.removeItem(ROOM_DRAFT); return d; } catch { return ''; } });
  const [filter, setFilter] = useState<'all' | FeedKind | 'mine'>('all');
  const cfg = state.config;
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '';
  const canPost = !readOnly && !viewAs;

  // Reading the room marks it read (and again as new posts arrive while you're here).
  const newest = all[0]?.ts;
  useEffect(() => { if (!viewAs) markFeedSeen(realMe); }, [realMe, newest, viewAs]);

  const post = async () => {
    const t = text.trim();
    if (!t) return;
    if (t.length > FEED_MAX) return toast(`Keep it under ${FEED_MAX} characters.`);
    if (await commit([{ type: 'feed.post', data: { id: newId(), text: t, kind } }])) { setText(''); setKind('post'); }
  };

  const list = all.filter((e) => filter === 'all' || (filter === 'mine' ? (e.kind === 'post' ? e.post.by === me || e.post.mentions.includes(me) || refsMine(state, e.post, me) : e.to === me || e.from === me) : e.kind === 'post' && e.post.kind === filter));

  return (
    <div className="page room" data-testid="team-room">
      <div className="page-head">
        <div className="grow">
          <h1 title="Wins, heads-ups and questions for the team, and who’s around. Posts are kept with the hub’s records (like the audit log), so keep it work-appropriate. For a conversation, use Chat in Teams.">Team room</h1>
        </div>
      </div>
      <div className="room-grid">
        <section className="room-feed" aria-label="Team feed">
          {canPost && (
            <div className="panel room-compose">
              <div className="room-kinds" role="radiogroup" aria-label="Kind of post">
                {(Object.keys(KIND_LABEL) as FeedKind[]).map((k) => (
                  <button key={k} role="radio" aria-checked={kind === k} className={`chip-btn ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>
                ))}
              </div>
              <MentionTextarea value={text} onChange={setText} onSubmit={() => void post()} rows={3} ariaLabel="Write a post" placeholder={kind === 'win' ? 'What went well? @mention who helped' : kind === 'headsup' ? 'What should the team know? (outage, change, vendor visit…)' : kind === 'question' ? 'Ask the team…' : 'Share something with the team. @mention people'} />
              <div className="row" style={{ gap: 8 }}>
                <span className="small muted grow">Ctrl+Enter to post. Card and account numbers are masked. Don’t post member information.</span>
                <span className={`small ${text.length > FEED_MAX ? 'danger-text' : 'muted'}`}>{text.length > FEED_MAX - 200 ? `${text.length}/${FEED_MAX}` : ''}</span>
                <button className="btn primary" disabled={!text.trim()} onClick={() => void post()} data-testid="feed-post">Post</button>
              </div>
            </div>
          )}
          <div className="room-filters" role="radiogroup" aria-label="Show">
            {([['all', 'Everything'], ['mine', 'Me and my mentions'], ['win', 'Wins'], ['headsup', 'Heads-ups'], ['question', 'Questions']] as const).map(([k, l]) => (
              <button key={k} role="radio" aria-checked={filter === k} className={`chip-btn ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>
          {list.length === 0 && (
            <div className="panel room-empty" data-testid="feed-empty">
              {filter === 'all' ? (
                <>
                  <strong>No posts yet</strong>
                  <span className="muted">{canPost ? 'Share a win, a heads-up or a question in the box above. Thank-yous sent from a ticket show up here too.' : 'Wins, heads-ups, questions and thank-yous from the team show up here.'}</span>
                </>
              ) : (
                <>
                  <strong>{filter === 'mine' ? 'Nothing from you or mentioning you yet' : `No ${filter === 'win' ? 'wins' : filter === 'headsup' ? 'heads-ups' : 'questions'} yet`}</strong>
                  <button className="btn sm" onClick={() => setFilter('all')}>Show everything</button>
                </>
              )}
            </div>
          )}
          <ul className="feed-list">
            {list.slice(0, shown).map((e) => <li key={e.kind === 'post' ? e.post.id : 'k' + e.id}>{e.kind === 'post' ? <PostCard p={e.post} now={now} canPost={canPost} /> : <KudosCard e={e} now={now} name={name} onItem={openItem} />}</li>)}
          </ul>
          {list.length > shown && <button className="btn ghost" onClick={() => setShown((n) => n + 30)}>Show older</button>}
        </section>
        <Roster />
      </div>
    </div>
  );
}

function KudosCard({ e, now, name, onItem }: { e: Extract<Entry, { kind: 'kudos' }>; now: Date; name: (u?: string) => string; onItem: (id: string) => void }) {
  const { state } = useHub();
  const it = e.item ? state.items.get(e.item) : undefined;
  return (
    <article className="panel feed-card kudos">
      <div className="feed-head">
        <Avatar user={e.from} config={state.config} />
        <div className="grow"><strong>{name(e.from)}</strong> <span className="muted">thanked</span> <strong>{name(e.to)}</strong><div className="small muted">{when(e.ts, now)}</div></div>
        <span className="chip ok">Thanks</span>
      </div>
      <Rich text={e.text} />
      {it && <button className="linkish small" onClick={() => onItem(it.id)}>On: {it.title}</button>}
    </article>
  );
}

function PostCard({ p, now, canPost }: { p: FeedPost; now: Date; canPost: boolean }) {
  const { state, me, role, commit } = useHub();
  const { openItem } = useUi();
  const pres = usePresence().people;
  const [reply, setReply] = useState('');
  const [replying, setReplying] = useState(false);
  const [picking, setPicking] = useState(false);
  const cfg = state.config;
  const name = (u: string) => findPerson(cfg, u)?.name ?? u;
  if (p.removed) return <article className="panel feed-card removed small muted">Post taken down by {name(p.removed.by)} · {when(p.removed.ts, now)}</article>;
  const it = p.item ? state.items.get(p.item) : undefined;
  const react = (emoji: string) => { setPicking(false); void commit([{ type: 'feed.react', data: { post: p.id, emoji, on: !(p.reactions[emoji] ?? []).includes(me) } }]); };
  const send = async () => {
    const t = reply.trim();
    if (!t) return;
    if (await commit([{ type: 'feed.reply', data: { post: p.id, id: newId(), text: t } }])) { setReply(''); setReplying(false); }
  };
  const remove = async () => {
    if (!confirm('Take this post down? It disappears from the team room; the audit log keeps a record.')) return;
    await commit([{ type: 'feed.remove', data: { post: p.id } }]);
  };
  return (
    <article className={`panel feed-card kind-${p.kind} ${p.mentions.includes(me) || refsMine(state, p, me) ? 'tagged' : ''}`} data-testid="feed-card">
      <div className="feed-head">
        <span className="pres-wrap"><Avatar user={p.by} config={cfg} /><PresenceDot p={pres[p.by]} /></span>
        <div className="grow"><strong>{name(p.by)}</strong><div className="small muted">{when(p.ts, now)}</div></div>
        {p.kind !== 'post' && <span className={`chip kind-chip ${p.kind}`}>{KIND_LABEL[p.kind]}</span>}
        {canPost && (p.by === me || role === 'manager') && <button className="btn sm ghost" onClick={() => void remove()} aria-label="Take this post down" title="Take this post down">✕</button>}
      </div>
      <Rich text={p.text} />
      {it && <button className="linkish small" onClick={() => openItem(it.id)}>On: {it.title}</button>}
      <div className="feed-actions">
        {Object.entries(p.reactions).map(([emo, who]) => (
          <button key={emo} className={`react ${who.includes(me) ? 'on' : ''}`} disabled={!canPost} onClick={() => react(emo)} title={who.map(name).join(', ')} aria-label={`${emo} ${who.length}: ${who.map(name).join(', ')}`}>{emo} {who.length}</button>
        ))}
        {canPost && (
          <span className="react-pick">
            <button className="react add" onClick={() => setPicking((x) => !x)} aria-label="Add a reaction" aria-expanded={picking}>☺+</button>
            {picking && <span className="react-menu" role="menu">{FEED_EMOJI.map((e) => <button key={e} role="menuitem" onClick={() => react(e)} aria-label={`React ${e}`}>{e}</button>)}</span>}
          </span>
        )}
        {canPost && <button className="linkish small" onClick={() => setReplying((x) => !x)}>Reply</button>}
      </div>
      {p.replies.length > 0 && (
        <ul className="feed-replies">
          {p.replies.map((r) => (
            <li key={r.id}>
              <Avatar user={r.by} config={cfg} />
              <div className="grow"><span className="small"><strong>{name(r.by)}</strong> <span className="muted">{when(r.ts, now)}</span></span><Rich text={r.text} /></div>
            </li>
          ))}
        </ul>
      )}
      {replying && (
        <div className="feed-reply-box">
          <MentionTextarea value={reply} onChange={setReply} onSubmit={() => void send()} rows={2} ariaLabel="Write a reply" placeholder="Reply… (Ctrl+Enter)" />
          <button className="btn sm primary" disabled={!reply.trim()} onClick={() => void send()}>Reply</button>
        </div>
      )}
    </article>
  );
}

const UNTIL: { label: string; ms?: number; endOfDay?: boolean }[] = [
  { label: 'Don’t clear' },
  { label: '30 minutes', ms: 30 * 60_000 },
  { label: '1 hour', ms: 3600_000 },
  { label: '4 hours', ms: 4 * 3600_000 },
  { label: 'Today', endOfDay: true },
];

/** Your status: automatic, or set by hand with an optional message that clears itself. */
export function MyStatus({ compact }: { compact?: boolean }) {
  const { mine, setMine, people, supported } = usePresence();
  const { realMe, viewAs } = useHub();
  const [note, setNote] = useState(mine.note ?? '');
  const [clear, setClear] = useState(0);
  // On the Team room the editor stays shut behind the current status; the profile menu shows the choices straight away.
  const [open, setOpen] = useState(false);
  useEffect(() => setNote(mine.note ?? ''), [mine.note]);
  if (!supported || viewAs) return null;
  const untilIso = () => {
    const u = UNTIL[clear];
    if (u.ms) return new Date(Date.now() + u.ms).toISOString();
    if (u.endOfDay) { const d = new Date(); d.setHours(23, 59, 0, 0); return d.toISOString(); }
    return undefined;
  };
  const pick = (m?: ManualStatus) => void setMine({ manual: m, note: mine.note, until: m || mine.note ? untilIso() ?? mine.until : undefined });
  return (
    <div className={`my-status ${compact ? 'compact' : open ? '' : 'shut'}`} data-testid="my-status">
      {compact ? (
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          <PresenceDot p={people[realMe]} size={12} />
          <strong className="small">{people[realMe]?.label ?? 'Available'}</strong>
          <span className="small muted grow">{mine.manual ? 'set by you' : 'automatic'}</span>
        </div>
      ) : (
        <button className="status-chip" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="status-edit" title="Change your status">
          <PresenceDot p={people[realMe]} size={12} />
          <strong className="small">{people[realMe]?.label ?? 'Available'}</strong>
          <span className="small muted grow">{mine.note ? mine.note : mine.manual ? 'set by you' : 'automatic'}</span>
          <span className="small muted">{open ? 'Done' : 'Change'}</span>
        </button>
      )}
      {(compact || open) && <div className="status-opts" role="radiogroup" aria-label="Your status">
        <button role="radio" aria-checked={!mine.manual} className={`chip-btn ${!mine.manual ? 'on' : ''}`} onClick={() => pick(undefined)}>Automatic</button>
        {MANUAL_OPTIONS.map((m) => (
          <button key={m} role="radio" aria-checked={mine.manual === m} className={`chip-btn ${mine.manual === m ? 'on' : ''}`} onClick={() => pick(m)}><span className={`pres-dot pres-${m}`} aria-hidden="true" /> {SHOWN_LABEL[m]}</button>
        ))}
      </div>}
      {!compact && open && (
        <div className="status-note">
          <input className="input" value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder="Status message, e.g. At Branch 2 until noon" aria-label="Status message" />
          <select className="input" value={clear} onChange={(e) => setClear(Number(e.target.value))} aria-label="Clear after">
            {UNTIL.map((u, k) => <option key={k} value={k}>{k ? `Clear after ${u.label.toLowerCase()}` : u.label}</option>)}
          </select>
          <button className="btn sm" onClick={() => { void setMine({ manual: mine.manual, note: note.trim() || undefined, until: untilIso() }); toast(note.trim() ? 'Status message set.' : 'Status message cleared.'); }} data-testid="status-save">Set</button>
        </div>
      )}
    </div>
  );
}

function Roster() {
  const { state, realMe } = useHub();
  const { people } = usePresence();
  const now = useNow(60_000);
  const cfg = state.config;
  const sup = supportNow(state, now);
  const team = cfg.people.filter((p) => p.role !== 'viewer');
  const sorted = [...team].sort((a, b) => SHOWN_ORDER.indexOf(people[a.username]?.shown ?? 'offline') - SHOWN_ORDER.indexOf(people[b.username]?.shown ?? 'offline') || a.name.localeCompare(b.name));
  const online = team.filter((p) => { const s = people[p.username]?.shown; return s && s !== 'offline' && s !== 'out'; }).length;
  const others = team.filter((p) => p.username !== realMe && p.email).map((p) => p.email!);
  return (
    <aside className="panel room-roster" aria-label="Who’s around" data-testid="roster">
      <h2>Who’s around <span className="muted small">{online} of {team.length} online</span></h2>
      <MyStatus />
      <ul className="roster-list">
        {sorted.map((p) => {
          const pr = people[p.username];
          return (
            <li key={p.username} data-testid={`roster-${p.username}`}>
              <span className="pres-wrap"><Avatar user={p.username} config={cfg} /><PresenceDot p={pr} /></span>
              <div className="grow">
                <div><strong>{p.name}</strong>{p.username === realMe && <span className="muted small"> (you)</span>}{sup.analyst === p.username && <span className="chip warn small-chip">On support</span>}</div>
                <div className="small muted" title={pr?.why}>{pr?.label}{pr?.note ? ` · ${pr.note}` : ''}</div>
              </div>
              {p.username !== realMe && p.email && <a className="btn sm ghost" href={teamsChatLink([p.email], '')} target="_blank" rel="noreferrer" title={`Chat with ${p.name} in Teams`} aria-label={`Chat with ${p.name} in Teams`}>Chat</a>}
            </li>
          );
        })}
      </ul>
      {others.length > 1 && <a className="btn sm" href={teamsChatLink(others, '')} target="_blank" rel="noreferrer">Group chat in Teams</a>}
      {!team.some((p) => p.email) && <p className="small muted">Add each person’s work email in Settings → People to get Chat in Teams buttons.</p>}
    </aside>
  );
}
