// To-dos and scratch notes. Everyone has their own list and notes (private to them in the hub); a manager can also
// give someone a to-do, which shows on that person's list marked "From <manager>".
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHub } from '../store/hub';
import { addDays, findPerson, fmtShortDate, todayISO } from '../model/logic';
import { isAssigned, type HubState, type Todo } from '../model/types';
import { Avatar, Icon, toast } from './ui';

const newId = () => `td-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function dueLabel(due: string, today = todayISO()) {
  if (due < today) return { text: `Overdue · ${fmtShortDate(due)}`, tone: 'bad' };
  if (due === today) return { text: 'Today', tone: 'warn' };
  if (due === addDays(today, 1)) return { text: 'Tomorrow', tone: '' };
  return { text: fmtShortDate(due), tone: '' };
}

const openFirst = (a: Todo, b: Todo) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.created.localeCompare(b.created);
export const todosFor = (state: HubState, owner: string) => [...(state.todos?.values() ?? [])].filter((t) => t.owner === owner);

function TodoRow({ t, me, readOnly }: { t: Todo; me: string; readOnly: boolean }) {
  const { state, commit } = useHub();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(t.text);
  const [due, setDue] = useState(t.due ?? '');
  const canEdit = !readOnly && t.by === me;
  const done = !!t.doneAt;
  const dl = t.due && !done ? dueLabel(t.due) : undefined;
  const from = isAssigned(t) ? findPerson(state.config, t.by)?.name ?? t.by : undefined;
  const save = async () => {
    const tx = text.trim();
    if (!tx) return setEditing(false);
    const data: { id: string; text?: string; due?: string | null } = { id: t.id };
    if (tx !== t.text) data.text = tx;
    if ((due || undefined) !== t.due) data.due = due || null;
    if (Object.keys(data).length > 1) await commit([{ type: 'todo.update', data }]);
    setEditing(false);
  };
  return (
    <li className={`td-row ${done ? 'done' : ''} ${isAssigned(t) ? 'assigned' : ''}`}>
      <button
        className="td-check"
        role="checkbox"
        aria-checked={done}
        aria-label={`${done ? 'Reopen' : 'Done'}: ${t.text}`}
        disabled={readOnly}
        onClick={() => void commit([{ type: 'todo.done', data: { id: t.id, done: !done } }])}
      >
        {done && <Icon name="check" size={14} />}
      </button>
      <div className="td-main">
        {editing ? (
          <form className="td-edit" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} aria-label="To-do" autoFocus onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} maxLength={500} />
            <input className="input td-date" type="date" max="9999-12-31" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
            <button className="btn sm primary">Save</button>
            <button type="button" className="btn sm ghost" onClick={() => setEditing(false)}>Cancel</button>
          </form>
        ) : canEdit ? (
          <button className="td-text" onClick={() => { setText(t.text); setDue(t.due ?? ''); setEditing(true); }} title="Click to edit">{t.text}</button>
        ) : (
          <span className="td-text">{t.text}</span>
        )}
        {(from || dl || t.notes) && !editing && (
          <div className="td-meta">
            {from && <span className="chip src">From {from}</span>}
            {dl && <span className={`chip ${dl.tone}`}>{dl.text}</span>}
            {t.notes && <span className="small muted">{t.notes}</span>}
          </div>
        )}
      </div>
      {canEdit && !editing && (
        <button className="btn icon ghost td-del" aria-label={`Remove: ${t.text}`} title="Remove" onClick={() => void commit([{ type: 'todo.delete', data: { id: t.id } }])}>
          <Icon name="x" size={15} />
        </button>
      )}
    </li>
  );
}

/** My to-do list (in My work). While a manager previews someone, only what the manager gave them is shown. */
export function MyTodos() {
  const { state, me, readOnly, commit, viewAs } = useHub();
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const [showDate, setShowDate] = useState(false);
  const all = useMemo(() => todosFor(state, me), [state, me]);
  const visible = viewAs ? all.filter(isAssigned) : all;
  const open = visible.filter((t) => !t.doneAt).sort(openFirst);
  const done = visible.filter((t) => t.doneAt).sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
  const today = todayISO();
  const urgent = open.filter((t) => t.due && t.due <= today).length;
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const tx = text.trim();
    if (!tx) return;
    if (await commit([{ type: 'todo.add', data: { id: newId(), text: tx, ...(due ? { due } : {}) } }])) {
      setText('');
      setDue('');
      setShowDate(false);
    }
  };
  const mineDone = done.filter((t) => t.by === me);
  return (
    <section className="panel mw-card td-card" aria-labelledby="td-h">
      <div className="td-head">
        <h2 id="td-h">My to-do</h2>
        <span className="small muted">{open.length ? `${open.length} open${urgent ? ` · ${urgent} due` : ''}` : 'All clear'}</span>
      </div>
      {viewAs ? (
        <div className="small muted td-private"><Icon name="eye" size={14} /> Their own to-dos and notes are private. Only to-dos a manager gave them show here.</div>
      ) : (
        <form className="td-add" onSubmit={add}>
          <input className="input" placeholder="Add a to-do…" value={text} onChange={(e) => setText(e.target.value)} aria-label="New to-do" maxLength={500} disabled={readOnly} />
          {showDate ? (
            <input className="input td-date" type="date" max="9999-12-31" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date (optional)" />
          ) : (
            <button type="button" className="btn icon ghost" onClick={() => setShowDate(true)} aria-label="Add a due date" title="Add a due date" disabled={readOnly}><Icon name="calendar" size={16} /></button>
          )}
          <button className="btn sm primary" disabled={readOnly || !text.trim()}>Add</button>
        </form>
      )}
      {open.length ? (
        <ul className="td-list">{open.map((t) => <TodoRow key={t.id} t={t} me={viewAs ? '' : me} readOnly={readOnly || !!viewAs} />)}</ul>
      ) : (
        <div className="small muted td-empty">{viewAs ? 'No to-dos from a manager.' : 'Nothing on your list. Add something to cross off.'}</div>
      )}
      {done.length > 0 && (
        <details className="td-done">
          <summary className="small">Done ({done.length})</summary>
          <ul className="td-list">{done.slice(0, 30).map((t) => <TodoRow key={t.id} t={t} me={viewAs ? '' : me} readOnly={readOnly || !!viewAs} />)}</ul>
          {!viewAs && !readOnly && mineDone.length > 0 && (
            <button className="btn sm ghost" onClick={async () => { if (await commit(mineDone.map((t) => ({ type: 'todo.delete' as const, data: { id: t.id } })))) toast(`Cleared ${mineDone.length} done.`); }}>Clear done</button>
          )}
        </details>
      )}
      {!viewAs && <div className="small muted td-foot">Only you see your own to-dos.</div>}
    </section>
  );
}

/** Scratch notes: one free-text pad per person, saved as you type. */
export function ScratchNotes() {
  const { state, me, readOnly, commit, viewAs } = useHub();
  const saved = state.notes?.[me]?.text ?? '';
  const [draft, setDraft] = useState(saved);
  const [status, setStatus] = useState<'saved' | 'saving' | 'dirty'>('saved');
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(draft);
  latest.current = draft;
  // Someone else's PC (or this person on another PC) changed the notes: take them unless we're mid-edit.
  useEffect(() => { if (status === 'saved') setDraft(saved); }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const flush = async () => {
    window.clearTimeout(timer.current);
    if (latest.current === saved) return setStatus('saved');
    setStatus('saving');
    const ok = await commit([{ type: 'note.set', data: { text: latest.current } }]);
    setStatus(ok ? 'saved' : 'dirty');
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (viewAs) return null;
  return (
    <section className="panel mw-card td-card" aria-labelledby="sn-h">
      <div className="td-head">
        <h2 id="sn-h">Scratch notes</h2>
        <span className="small muted" aria-live="polite">{status === 'saving' ? 'Saving…' : status === 'dirty' ? 'Not saved yet' : saved ? 'Saved' : ''}</span>
      </div>
      <textarea
        className="input sn-pad"
        value={draft}
        placeholder="Jot anything down: phone numbers, steps, reminders. Saved as you type."
        aria-label="Scratch notes"
        disabled={readOnly}
        maxLength={20000}
        onChange={(e) => {
          setDraft(e.target.value);
          setStatus('dirty');
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => void flush(), 2500);
        }}
        onBlur={() => void flush()}
      />
      <div className="small muted td-foot">Only you see your notes.</div>
    </section>
  );
}

/** Manager: give someone a to-do, and follow the ones you've given (Team page). */
export function AssignTodos() {
  const { state, me, readOnly, commit, role } = useHub();
  const cfg = state.config;
  const people = cfg.people.filter((p) => p.username !== me && p.role !== 'viewer');
  const [who, setWho] = useState(people[0]?.username ?? '');
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const [notes, setNotes] = useState('');
  const [filter, setFilter] = useState('');
  const [showDone, setShowDone] = useState(false);
  if (role !== 'manager' || cfg.features?.todos === false) return null;
  const given = [...(state.todos?.values() ?? [])].filter((t) => t.by === me && t.owner !== me && (!filter || t.owner === filter));
  const open = given.filter((t) => !t.doneAt).sort(openFirst);
  const done = given.filter((t) => t.doneAt).sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
  const name = (u: string) => findPerson(cfg, u)?.name ?? u;
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const tx = text.trim();
    if (!tx || !who) return;
    if (await commit([{ type: 'todo.add', data: { id: newId(), text: tx, for: who, ...(due ? { due } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}) } }])) {
      toast(`Added to ${name(who)}’s to-do list.`);
      setText('');
      setDue('');
      setNotes('');
    }
  };
  const row = (t: Todo) => {
    const dl = t.due && !t.doneAt ? dueLabel(t.due) : undefined;
    return (
      <tr key={t.id} className={t.doneAt ? 'td-given-done' : ''}>
        <td><div className="row nowrap" style={{ gap: 6 }}><Avatar user={t.owner} config={cfg} />{name(t.owner)}</div></td>
        <td>{t.text}{t.notes && <div className="small muted">{t.notes}</div>}</td>
        <td className="nowrap">{t.doneAt ? <span className="chip ok">Done {fmtShortDate(t.doneAt.slice(0, 10))}</span> : dl ? <span className={`chip ${dl.tone}`}>{dl.text}</span> : <span className="muted">No date</span>}</td>
        <td className="nowrap">
          {!readOnly && <button className="btn sm ghost" onClick={() => void commit([{ type: 'todo.done', data: { id: t.id, done: !t.doneAt } }])}>{t.doneAt ? 'Reopen' : 'Mark done'}</button>}
          {!readOnly && <button className="btn icon ghost" aria-label={`Remove: ${t.text}`} title="Remove" onClick={() => void commit([{ type: 'todo.delete', data: { id: t.id } }])}><Icon name="x" size={15} /></button>}
        </td>
      </tr>
    );
  };
  return (
    <section className="panel" aria-labelledby="give-h">
      <div className="panel-head">
        <h2 id="give-h" className="grow">To-dos for the team</h2>
        <span className="small muted">Shows on their My work, marked “From you”. Their own to-dos stay private.</span>
      </div>
      {!readOnly && (
        <form className="give-form" onSubmit={add}>
          <label className="field"><span>For</span>
            <select className="input" value={who} onChange={(e) => setWho(e.target.value)}>
              {people.map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
            </select>
          </label>
          <label className="field grow"><span>To-do</span><input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Renew the Experian certificate" maxLength={500} /></label>
          <label className="field"><span>Due (optional)</span><input className="input" type="date" max="9999-12-31" value={due} onChange={(e) => setDue(e.target.value)} /></label>
          <label className="field grow"><span>Note (optional)</span><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
          <button className="btn primary" disabled={!text.trim() || !who}>Add to-do</button>
        </form>
      )}
      <div className="give-list-head">
        <select className="input" style={{ width: 200, minHeight: 36 }} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Show to-dos for">
          <option value="">Everyone</option>
          {people.map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
        </select>
        <span className="small muted">{open.length} open · {done.length} done</span>
        {done.length > 0 && <button className="btn sm ghost" onClick={() => setShowDone((s) => !s)}>{showDone ? 'Hide done' : 'Show done'}</button>}
      </div>
      {open.length + (showDone ? done.length : 0) ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Person</th><th>To-do</th><th>Due</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{open.map(row)}{showDone && done.map(row)}</tbody>
          </table>
        </div>
      ) : (
        <div className="small muted" style={{ padding: '0 16px 16px' }}>No open to-dos you’ve given{filter ? ` ${name(filter)}` : ''}.</div>
      )}
    </section>
  );
}
