// Protecting people's time: focus blocks, a one-click interruption tally, thank-yous between teammates, and the
// manager's private watch list of anyone who looks overloaded.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { periodStart } from '../model/fun';
import { findPerson, todayISO } from '../model/logic';
import { INTERRUPT_LABEL, type InterruptKind } from '../model/types';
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

/** One click per interruption, so the hidden load shows up in numbers. */
export function InterruptTally() {
  const { state, me, readOnly, commit, viewAs } = useHub();
  if (viewAs) return null;
  const today = todayISO();
  const mine = (state.interrupts ?? []).filter((x) => x.user === me && todayISO(new Date(x.ts)) === today);
  const week = (state.interrupts ?? []).filter((x) => x.user === me && x.ts >= periodStart('week').toISOString()).length;
  const count = (k: InterruptKind) => mine.filter((x) => x.kind === k).length;
  return (
    <section className="panel mw-card" aria-labelledby="it-h">
      <div className="td-head"><h2 id="it-h">Interrupted?</h2><span className="small muted">{mine.length} today · {week} this week</span></div>
      <div className="it-grid">
        {(Object.keys(INTERRUPT_LABEL) as InterruptKind[]).map((k) => (
          <button key={k} className="it-btn" disabled={readOnly} onClick={() => void commit([{ type: 'interrupt.log', data: { kind: k } }])} aria-label={`Log a ${INTERRUPT_LABEL[k]}`}>
            <span>{INTERRUPT_LABEL[k]}</span><strong>{count(k)}</strong>
          </button>
        ))}
      </div>
      <div className="small muted td-foot">One click each time. It shows the load nobody sees, and where to send people next time.</div>
    </section>
  );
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
