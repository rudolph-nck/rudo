// Protecting people's time: focus blocks, a one-click interruption tally, thank-yous between teammates, and the
// manager's private watch list of anyone who looks overloaded.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { periodStart } from '../model/fun';
import { findPerson, supportNow, todayISO } from '../model/logic';
import { AWAY_LABEL, INTERRUPT_LABEL, type AwayKind, type HubState, type Interrupt, type InterruptKind } from '../model/types';
import { watchList } from '../model/watch';
import { Avatar, Icon, Modal, toast } from './ui';
import { useNow } from '../views/Notifications';

const hm = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Is this person heads-down right now? */
export function focusUntil(focus: Record<string, string> | undefined, user: string | undefined, now = new Date()) {
  const u = user && focus?.[user];
  return u && new Date(u) > now ? new Date(u) : undefined;
}

export function FocusChip({ user }: { user?: string }) {
  const { state } = useHub();
  const now = useNow(60_000);
  const until = focusUntil(state.focus, user, now);
  return until ? <span className="chip src focus-chip" title="Heads-down: route new work elsewhere if you can"><Icon name="target" size={12} /> Focus until {hm(until)}</span> : null;
}

/** My work header: start or end a focus block. */
export function FocusButton() {
  const { state, me, readOnly, commit, viewAs } = useHub();
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  if (readOnly || viewAs) return null;
  const until = focusUntil(state.focus, me, now);
  const set = async (d: Date | null) => {
    setOpen(false);
    if (await commit([{ type: 'focus.set', data: { until: d ? d.toISOString() : null } }])) toast(d ? `Focus until ${hm(d)}. The dispatcher and Nick can see you’re heads-down.` : 'Focus ended.');
  };
  const inH = (h: number) => new Date(now.getTime() + h * 36e5);
  const noon = new Date(now); noon.setHours(12, 0, 0, 0);
  const eod = new Date(now); eod.setHours(17, 0, 0, 0);
  if (until) return <button className="btn focus-on" onClick={() => void set(null)} title="End your focus block"><Icon name="target" size={16} /> Focus until {hm(until)} · End</button>;
  return (
    <div className="focus-wrap">
      <button className="btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu"><Icon name="target" size={16} /> Focus</button>
      {open && (
        <div className="menu focus-menu" role="menu">
          <div className="menu-label">Heads-down for</div>
          <button role="menuitem" onClick={() => void set(inH(1))}>1 hour</button>
          <button role="menuitem" onClick={() => void set(inH(2))}>2 hours</button>
          {noon > now && <button role="menuitem" onClick={() => void set(noon)}>Until noon</button>}
          {eod > now && <button role="menuitem" onClick={() => void set(eod)}>Until 5 pm</button>}
        </div>
      )}
    </div>
  );
}

/** Stepping away (lunch, a meeting). While the dispatcher is away, their backup is on support until they're back. */
export function AwayButton({ compact = false }: { compact?: boolean }) {
  const { state, me, readOnly, commit, viewAs } = useHub();
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  if (readOnly || viewAs) return null;
  const a = state.away?.[me];
  const until = a && new Date(a.until) > now ? new Date(a.until) : undefined;
  const sup = supportNow(state, now);
  const iAmDispatcher = sup.dispatcher === me;
  const backupName = findPerson(state.config, sup.backup)?.name ?? sup.backup;
  const set = async (d: Date | null, kind: AwayKind = 'away') => {
    setOpen(false);
    if (!(await commit([{ type: 'away.set', data: { until: d ? d.toISOString() : null, kind } }]))) return;
    if (!d) toast(iAmDispatcher ? 'Welcome back. You’re on support again.' : 'Welcome back.');
    else toast(`${AWAY_LABEL[kind]} until ${hm(d)}.${iAmDispatcher && backupName ? ` ${backupName} is on support until you’re back.` : ''}`);
  };
  const inM = (m: number) => new Date(now.getTime() + m * 60_000);
  if (until) return <button className="btn focus-on" onClick={() => void set(null)} title="Mark yourself back"><Icon name="clock" size={16} /> {AWAY_LABEL[a!.kind]} until {hm(until)} · I’m back</button>;
  return (
    <div className="focus-wrap">
      <button className={`btn ${compact ? 'sm' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" title={iAmDispatcher && backupName ? `While you’re away, ${backupName} (your backup) is on support` : 'Let the team know you’ve stepped away'}><Icon name="clock" size={16} /> Step away</button>
      {open && (
        <div className="menu focus-menu" role="menu">
          <div className="menu-label">{iAmDispatcher && backupName ? `${backupName} covers support while you’re away` : 'Stepping away'}</div>
          <button role="menuitem" onClick={() => void set(inM(30), 'lunch')}>Lunch · 30 min</button>
          <button role="menuitem" onClick={() => void set(inM(60), 'lunch')}>Lunch · 1 hour</button>
          <button role="menuitem" onClick={() => void set(inM(30), 'meeting')}>Meeting · 30 min</button>
          <button role="menuitem" onClick={() => void set(inM(60), 'meeting')}>Meeting · 1 hour</button>
          <button role="menuitem" onClick={() => void set(inM(15), 'away')}>Away · 15 min</button>
        </div>
      )}
    </div>
  );
}

/** One click per interruption, so the hidden load shows up in numbers. */
export function InterruptTally() {
  const { state, me, readOnly, commit, viewAs } = useHub();
  const [open, setOpen] = useState<string | null>(null); // id of the entry getting a remark
  const [who, setWho] = useState('');
  const [dept, setDept] = useState('');
  const [note, setNote] = useState('');
  const depts = useMemo(() => interruptDepts(state), [state]);
  if (viewAs) return null;
  const today = todayISO();
  const all = state.interrupts ?? [];
  const mine = all.filter((x) => x.user === me && todayISO(new Date(x.ts)) === today);
  const week = all.filter((x) => x.user === me && x.ts >= periodStart('week').toISOString()).length;
  const count = (k: InterruptKind) => mine.filter((x) => x.kind === k).length;
  const people = state.config.people.filter((p) => p.username !== me);
  const reset = () => { setOpen(null); setWho(''); setDept(''); setNote(''); };
  const log = async (k: InterruptKind) => {
    const id = `i-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    if (await commit([{ type: 'interrupt.log', data: { kind: k, id } }])) { reset(); setOpen(id); }
  };
  const edit = (x: Interrupt) => { setOpen(x.id!); setWho(x.who ?? ''); setDept(x.dept ?? ''); setNote(x.note ?? ''); };
  const save = async () => {
    if (!open) return;
    if (await commit([{ type: 'interrupt.note', data: { id: open, ...(who ? { who } : {}), ...(dept.trim() ? { dept: dept.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) } }])) reset();
  };
  // An interruption that needs follow-up becomes a to-do or new work in one click, instead of typing it again.
  const followUp = async (x: Interrupt, as: 'todo' | 'work', text?: string) => {
    const what = (text ?? x.note ?? '').trim() || INTERRUPT_LABEL[x.kind];
    const from = interruptFrom(state, x);
    const ok = as === 'todo'
      ? await commit([{ type: 'todo.add', data: { id: `td-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, text: from ? `${what} (${from})` : what } }])
      : await commit([{ type: 'item.create', item: crypto.randomUUID?.() ?? Math.random().toString(36).slice(2), data: { source: 'Hub', title: what.slice(0, 200), ...(from ? { requester: from } : {}) } }]);
    if (ok) toast(as === 'todo' ? 'Added to your to-do.' : 'Added to Intake as new work.');
  };
  const saveAnd = async (as: 'todo' | 'work') => {
    const x = mine.find((m) => m.id === open);
    const text = note.trim();
    await save();
    if (x) await followUp({ ...x, who: who || undefined, dept: dept.trim() || undefined, note: text || undefined }, as, text);
  };
  const recent = [...mine].filter((x) => x.id).sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 4);
  const current = mine.find((x) => x.id === open);
  return (
    <section className="panel mw-card" aria-labelledby="it-h">
      <div className="td-head"><h2 id="it-h">Interrupted?</h2><span className="small muted">{mine.length} today · {week} this week</span></div>
      <div className="it-grid">
        {(Object.keys(INTERRUPT_LABEL) as InterruptKind[]).map((k) => (
          <button key={k} className="it-btn" disabled={readOnly} onClick={() => void log(k)} aria-label={`Log a ${INTERRUPT_LABEL[k]}`}>
            <span>{INTERRUPT_LABEL[k]}</span><strong>{count(k)}</strong>
          </button>
        ))}
      </div>
      {open && current && (
        <div className="it-remark" role="group" aria-label="Who interrupted you">
          <div className="small strong">{INTERRUPT_LABEL[current.kind]} at {hm(new Date(current.ts))}. Who was it? <span className="muted">(optional)</span></div>
          <select className="input" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Who">
            <option value="">Someone not on the hub</option>
            {people.map((p) => <option key={p.username} value={p.username}>{p.name}{p.role === 'manager' ? ' (manager)' : p.role === 'viewer' ? ' (leadership)' : ''}</option>)}
          </select>
          {!who && (
            <>
              <input className="input" list="it-depts" value={dept} maxLength={60} onChange={(e) => setDept(e.target.value)} placeholder="Department or who, e.g. Lending" aria-label="Department or who" />
              <datalist id="it-depts">{depts.map((d) => <option key={d} value={d} />)}</datalist>
            </>
          )}
          <input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} placeholder="What about? A few words (no member details)" aria-label="Note" />
          <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
            <button className="btn sm ghost" onClick={reset}>Skip</button>
            {note.trim() && <button className="btn sm" onClick={() => void saveAnd('todo')} title="Save, and put it on your to-do list">+ To-do</button>}
            {note.trim() && <button className="btn sm" onClick={() => void saveAnd('work')} title="Save, and add it to Intake as new work">+ New work</button>}
            <button className="btn sm primary" onClick={() => void save()} disabled={!who && !dept.trim() && !note.trim()}>Save</button>
          </div>
        </div>
      )}
      {!open && recent.length > 0 && (
        <ul className="it-recent">
          {recent.map((x) => (
            <li key={x.id}>
              <span className="muted">{hm(new Date(x.ts))}</span> {INTERRUPT_LABEL[x.kind]}
              {interruptFrom(state, x) ? <> · <span className="strong">{interruptFrom(state, x)}</span></> : null}
              {x.note ? <span className="muted"> · {x.note}</span> : null}
              {!readOnly && <button className="linkish small" onClick={() => edit(x)}>{x.who || x.dept || x.note ? 'Edit' : 'Add who'}</button>}
              {!readOnly && x.note && <> <button className="linkish small" onClick={() => void followUp(x, 'todo')}>To-do</button> <button className="linkish small" onClick={() => void followUp(x, 'work')}>New work</button></>}
            </li>
          ))}
        </ul>
      )}
      <div className="small muted td-foot">One click each time, then say who if you like. Your manager sees the counts and remarks on the Team page, so it shows the load nobody sees and where to send people next time.</div>
    </section>
  );
}

/** "Nick Rudolph" or "Lending": who an interruption came from, if the person said. */
export function interruptFrom(state: { config: { people: { username: string; name: string }[] } }, x: Interrupt) {
  return x.who ? state.config.people.find((p) => p.username === x.who)?.name ?? x.who : x.dept ?? '';
}

/** Departments to suggest: the ones requesters belong to in Service Desk, plus ones people typed before. */
function interruptDepts(state: HubState) {
  const s = new Set<string>();
  for (const t of state.snapshot?.items ?? []) if (t.department) s.add(t.department);
  for (const x of state.interrupts ?? []) if (x.dept) s.add(x.dept);
  return [...s].sort((a, b) => a.localeCompare(b)).slice(0, 200);
}

/** Say thanks: anyone to anyone (not yourself). Shown on Team and in Panda HQ. */
export function KudosCard({ compact = false }: { compact?: boolean }) {
  const { state, me, readOnly, commit, viewAs } = useHub();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const people = state.config.people.filter((p) => p.username !== me && p.role !== 'viewer');
  const recent = [...(state.kudos ?? [])].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, compact ? 4 : 8);
  const name = (u: string) => findPerson(state.config, u)?.name ?? u;
  const send = async () => {
    if (!to || !text.trim()) return;
    if (await commit([{ type: 'kudos.add', data: { id: `k-${Date.now().toString(36)}`, to, text: text.trim() } }])) {
      toast(`Thanks sent to ${name(to)}.`);
      setText('');
      setOpen(false);
    }
  };
  return (
    <section className="panel kudos" aria-labelledby="kd-h">
      <div className="panel-head">
        <h2 id="kd-h" className="grow">Thank-yous</h2>
        {!readOnly && !viewAs && <button className="btn sm" onClick={() => { setTo(people[0]?.username ?? ''); setOpen(true); }}><Icon name="star" size={15} /> Say thanks</button>}
      </div>
      {recent.length ? (
        <ul className="kudos-list">
          {recent.map((k) => (
            <li key={k.id}>
              <Avatar user={k.to} config={state.config} />
              <div><strong>{name(k.from)}</strong> thanked <strong>{name(k.to)}</strong><div className="kudos-text">“{k.text}”</div><div className="small muted">{new Date(k.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</div></div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="small muted" style={{ padding: '0 16px 16px' }}>No thank-yous yet. Covered a P1? Picked up someone’s ticket? Say so.</div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Say thanks" footer={<><button className="btn" onClick={() => setOpen(false)}>Cancel</button><button className="btn primary" disabled={!to || !text.trim()} onClick={() => void send()}>Send thanks</button></>}>
        <label className="field"><span>To</span><select className="input" value={to} onChange={(e) => setTo(e.target.value)}>{people.map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}</select></label>
        <label className="field"><span>For</span><input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. covering my P1 while I was out" maxLength={500} autoFocus /></label>
        <p className="small muted" style={{ margin: 0 }}>Everyone on the team can see thank-yous.</p>
      </Modal>
    </section>
  );
}

/** Manager only: who looks overloaded, and why. */
export function WatchList() {
  const { state, role } = useHub();
  const now = useNow(5 * 60_000);
  const list = useMemo(() => (role === 'manager' ? watchList(state, now) : []), [state, now, role]);
  if (role !== 'manager') return null;
  const week = periodStart('week', now).toISOString();
  const intr = (u: string) => (state.interrupts ?? []).filter((x) => x.user === u && x.ts >= week).length;
  return (
    <section className="panel" aria-labelledby="wl-h">
      <div className="panel-head">
        <h2 id="wl-h" className="grow">Watch list</h2>
        <span className="small muted"><Icon name="eye" size={13} /> Only you see this</span>
      </div>
      {list.length ? (
        <ul className="watch-list">
          {list.map((w) => (
            <li key={w.user}>
              <Avatar user={w.user} config={state.config} />
              <div className="grow"><strong>{findPerson(state.config, w.user)?.name ?? w.user}</strong><ul>{w.flags.map((f) => <li key={f}>{f}</li>)}</ul></div>
              <span className="small muted">{intr(w.user)} interruptions this week</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="small muted" style={{ padding: '0 16px 16px' }}>Nobody shows signs of overload right now: no one over their WIP limit, behind on updates, carrying far more than the rest, or swamped with interruptions.</div>
      )}
    </section>
  );
}
