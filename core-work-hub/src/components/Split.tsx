// Split work into tasks, and decide what happens to work that keeps rolling from sprint to sprint.
// Tasks of a Wrike item become Wrike subtasks on the next sync (assigned to their owner), so the split is visible to
// everyone outside the team. A Service Desk ticket that needs splitting is a project: it moves to Wrike first.
import { useState } from 'react';
import { useHub } from '../store/hub';
import { Modal, toast } from './ui';
import { wrikeHome } from './ServiceDesk';
import { planHours, rollsOf, sprintAt, sprintTitle } from '../model/sprints';
import { findPerson } from '../model/logic';
import type { RollAction, WorkItem } from '../model/types';

const SIZES: [number, string][] = [[1, '½ hour'], [2, '2.5 hours'], [3, '6 hours'], [4, '20 hours']];
const newId = () => crypto.randomUUID?.() ?? `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function SplitDialog({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const { state, commit, me, grader } = useHub();
  const cfg = state.config;
  const people = cfg.people.filter((p) => p.role === 'analyst' || p.works);
  const [rows, setRows] = useState<{ id: string; title: string; effort: number; owner: string }[]>(() => [0, 1, 2].map(() => ({ id: newId(), title: '', effort: 3, owner: item.owner ?? (grader ? '' : me) })));
  const [busy, setBusy] = useState(false);
  const filled = rows.filter((r) => r.title.trim().length >= 3);
  const total = filled.reduce((t, r) => t + planHours({ effort: r.effort }), 0);
  const set = (k: number, patch: Partial<(typeof rows)[number]>) => setRows((rs) => rs.map((r, i) => (i === k ? { ...r, ...patch } : r)));
  const sd = item.source === 'SD';
  const wrike = item.source === 'Wrike';
  const save = async () => {
    if (!filled.length) return;
    setBusy(true);
    const ok = await commit([{ type: 'item.split', item: item.id, data: { tasks: filled.map((r) => ({ id: r.id, title: r.title.trim(), effort: r.effort, ...(r.owner ? { owner: r.owner } : {}) })) } }]);
    setBusy(false);
    if (ok) {
      toast(wrike ? `Split into ${filled.length} tasks. The next sync adds them in Wrike as subtasks${filled.some((r) => r.owner) ? ', assigned to their owners' : ''}.` : `Split into ${filled.length} tasks.`);
      onClose();
    }
  };
  return (
    <Modal open onClose={onClose} title={`Split into tasks · ${item.title}`}
      footer={sd ? <button className="btn" onClick={onClose}>Close</button> : <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!filled.length || busy} onClick={save} data-testid="split-save">{busy ? 'Saving…' : `Split into ${filled.length || ''} task${filled.length === 1 ? '' : 's'}`}</button></>}>
      {sd ? (
        <div className="stack" data-testid="split-sd">
          <p>A Service Desk ticket that needs splitting is a project. Open it as a Wrike project (the Wrike panel on this ticket), then split the Wrike project: its tasks are created in {wrikeHome(state)} so everyone can follow them there.</p>
          <p className="small muted">Service Desk stays for support work; project work and its tasks live in Wrike.</p>
        </div>
      ) : (
        <div className="stack split-dialog">
          <p className="small muted">
            Each task should fit in a sprint (20 hours at most), with one owner.
            {wrike ? ` They become subtasks of this item in Wrike on the next sync${cfg.wrike ? '' : ' (once Wrike is connected)'}, so progress shows there too.` : ' They stay in the hub (this is hub work).'}
            {item.sprint ? ` The tasks take this item's place in ${sprintTitle(cfg, item.sprint.n)}.` : ''}
          </p>
          {rows.map((r, k) => (
            <div key={r.id} className="split-row">
              <input className="input grow" placeholder={`Task ${k + 1}`} value={r.title} onChange={(e) => set(k, { title: e.target.value })} aria-label={`Task ${k + 1} name`} />
              <select className="input" value={r.effort} onChange={(e) => set(k, { effort: Number(e.target.value) })} aria-label={`Task ${k + 1} size`}>
                {SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <select className="input" value={r.owner} onChange={(e) => set(k, { owner: e.target.value })} aria-label={`Task ${k + 1} owner`}>
                <option value="">No owner yet</option>
                {people.map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
              </select>
            </div>
          ))}
          <div className="row">
            <button className="btn sm ghost" onClick={() => setRows((rs) => [...rs, { id: newId(), title: '', effort: 3, owner: item.owner ?? '' }])} disabled={rows.length >= 15}>Add a task</button>
            <span className="grow" />
            <span className="small muted">{filled.length} task{filled.length === 1 ? '' : 's'} · {total}h{item.effort ? ` (was sized ${planHours(item)}h)` : ''}</span>
          </div>
        </div>
      )}
    </Modal>
  );
}

const ROLL_LABEL: Record<RollAction, [string, string]> = {
  split: ['Split it', 'Too big to finish in a sprint. Break it into tasks that each fit.'],
  blocked: ['It’s blocked', 'Waiting on someone or something. Name it and when to chase it.'],
  resize: ['Re-size it', 'It’s bigger than we thought. Give it an honest size.'],
  backlog: ['Back to the backlog', 'Not this sprint. It leaves the sprint and waits its turn.'],
  keep: ['Keep going', 'It will finish this sprint. Say why this time is different.'],
};

export function RolloverDialog({ item, onClose, onSplit }: { item: WorkItem; onClose: () => void; onSplit: () => void }) {
  const { state, commit } = useHub();
  const [action, setAction] = useState<RollAction | ''>('');
  const [note, setNote] = useState('');
  const [blocker, setBlocker] = useState('');
  const [until, setUntil] = useState('');
  const [effort, setEffort] = useState(Math.min(5, (item.effort ?? 3) + 1));
  const rolls = rollsOf(state.config, item);
  const n = sprintAt(state.config).n;
  const valid = action && (action !== 'keep' || note.trim()) && (action !== 'blocked' || blocker.trim());
  const save = async () => {
    if (!action || !valid) return;
    const ok = await commit([{ type: 'item.rollover', item: item.id, data: { action, ...(note.trim() ? { note: note.trim() } : {}), ...(action === 'blocked' ? { blocker: blocker.trim(), ...(until ? { until } : {}) } : {}), ...(action === 'resize' ? { effort } : {}) } }]);
    if (!ok) return;
    onClose();
    if (action === 'split') onSplit();
    else toast(action === 'backlog' ? 'Back in the backlog.' : 'Decision recorded.');
  };
  return (
    <Modal open onClose={onClose} title={`Rolled over ${rolls} sprint${rolls === 1 ? '' : 's'} · ${item.title}`}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!valid} onClick={save} data-testid="roll-save">Save decision</button></>}>
      <div className="stack" data-testid="rollover-dialog">
        <p className="small muted">Work that rolls twice needs a decision before {sprintTitle(state.config, n)} carries on. {findPerson(state.config, item.owner ?? '')?.name ?? 'Nobody'} owns it; it was planned at {planHours(item)}h.</p>
        <div className="roll-options" role="radiogroup" aria-label="What happens to it">
          {(Object.keys(ROLL_LABEL) as RollAction[]).map((a) => (
            <button key={a} role="radio" aria-checked={action === a} className={`roll-option ${action === a ? 'on' : ''}`} onClick={() => setAction(a)}>
              <b>{ROLL_LABEL[a][0]}</b>
              <span className="small muted">{ROLL_LABEL[a][1]}</span>
            </button>
          ))}
        </div>
        {action === 'blocked' && (
          <div className="row wrap">
            <label className="field grow"><span>Waiting on</span><input className="input" value={blocker} onChange={(e) => setBlocker(e.target.value)} placeholder="e.g. Vendor quote from Fiserv" /></label>
            <label className="field"><span>Chase it on</span><input className="input" type="date" max="9999-12-31" value={until} onChange={(e) => setUntil(e.target.value)} /></label>
          </div>
        )}
        {action === 'resize' && (
          <label className="field"><span>New size</span>
            <select className="input" value={effort} onChange={(e) => setEffort(Number(e.target.value))}>
              {[[1, '½ hour'], [2, '2.5 hours'], [3, '6 hours'], [4, '20 hours'], [5, '40 hours (then split it)']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        )}
        {action && <label className="field"><span>{action === 'keep' ? 'Why it will finish this time' : 'Note (optional)'}</span><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></label>}
      </div>
    </Modal>
  );
}
