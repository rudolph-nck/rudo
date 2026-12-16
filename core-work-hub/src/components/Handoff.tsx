// Hand off: pass a piece of work to a teammate with where it stands and the next step, so they can pick it up cold
// (going on leave, swapping for a better-placed owner, end of a support week). Also moves it in Service Desk when
// the person is connected.
import { useState } from 'react';
import { useHub } from '../store/hub';
import { offOn } from '../model/sprints';
import { todayISO } from '../model/logic';
import type { WorkItem } from '../model/types';
import { useSdAssign } from './ServiceDesk';
import { Modal, toast } from './ui';

export function HandoffDialog({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const { state, me, commit } = useHub();
  const assignInSd = useSdAssign();
  const people = state.config.people.filter((p) => p.role !== 'viewer' && p.username !== item.owner);
  const today = todayISO();
  const [to, setTo] = useState(people.find((p) => !offOn(state.config, p.username, today))?.username ?? '');
  const [where, setWhere] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = !!to && where.trim().length > 2 && next.trim().length > 2;
  const save = async () => {
    if (!ok) return;
    setBusy(true);
    const sd = item.source === 'SD' ? await assignInSd(item, to, { reassign: true }) : 'skipped';
    const done = await commit([{ type: 'item.handoff', item: item.id, data: { to, where: where.trim(), next: next.trim(), ...(sd === 'done' ? { sentToSd: true } : {}) } }]);
    setBusy(false);
    if (!done) return;
    const name = state.config.people.find((p) => p.username === to)?.name ?? to;
    toast(sd === 'done' ? `Handed to ${name}, here and in Service Desk.` : sd === 'skipped' ? `Handed to ${name}.${item.source === 'SD' ? ' Change the technician in Service Desk too.' : ''}` : `Handed to ${name} in the hub. Service Desk: ${sd}`);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Hand it off"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok || busy} onClick={() => void save()}>{busy ? 'Handing off…' : 'Hand it off'}</button></>}
    >
      <p style={{ margin: 0 }}><strong>{item.title}</strong></p>
      <label className="field"><span>To</span>
        <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
          {people.map((p) => <option key={p.username} value={p.username}>{p.name}{offOn(state.config, p.username, today) ? ' (off today)' : ''}{p.username === me ? ' (you)' : ''}</option>)}
        </select>
      </label>
      <label className="field"><span>Where it stands</span>
        <textarea className="input" rows={3} maxLength={500} value={where} onChange={(e) => setWhere(e.target.value)} placeholder="What's done, what's been tried, who's been told" />
      </label>
      <label className="field"><span>Next step</span>
        <input className="input" maxLength={300} value={next} onChange={(e) => setNext(e.target.value)} placeholder="The one thing to do next" />
      </label>
      <div className="small muted">Saved on the item for everyone to see. The new owner gets it as a new assignment.</div>
    </Modal>
  );
}
