// "Where it is": the ticket's stage as a simple path (To Do → Ready → Doing → Done, with Waiting / On Hold
// as a pause off Doing), what that stage means, and the next steps as plain buttons. Anything else: "Move to…".
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { Icon } from './ui';
import { COLUMNS, COLUMN_LABEL, type Column, type WorkItem } from '../model/types';

export const STAGE_MEANING: Record<Column, string> = {
  Intake: 'New. Waiting to be graded (priority, bucket, owner).',
  'To Do': 'Graded and in the queue. Not started yet.',
  Ready: 'Next up. Anyone can pick it up.',
  Doing: 'Being worked on now.',
  Waiting: 'Paused: waiting on the requester, a vendor or another team.',
  'On Hold': 'Parked on purpose: blocked or put aside for now.',
  Done: 'Finished.',
};
const PATH: Column[] = ['To Do', 'Ready', 'Doing', 'Done'];

interface Step { to: Column; label: string; primary?: boolean }
export function nextSteps(item: WorkItem, grader: boolean): Step[] {
  switch (item.column) {
    case 'Intake': return grader ? [{ to: 'To Do', label: 'Send to To Do', primary: true }] : [];
    case 'To Do': return [{ to: 'Doing', label: 'Start work', primary: true }, ...(grader ? [{ to: 'Ready' as Column, label: 'Mark ready to pick up' }] : [])];
    case 'Ready': return [{ to: 'Doing', label: 'Start work', primary: true }];
    case 'Doing': return [{ to: 'Done', label: 'Mark done', primary: true }, { to: 'Waiting', label: 'Waiting on someone' }, { to: 'On Hold', label: 'Put on hold' }];
    case 'Waiting':
    case 'On Hold': return [{ to: 'Doing', label: 'Back to work', primary: true }, { to: 'Done', label: 'Mark done' }];
    case 'Done': return [{ to: 'Doing', label: 'Reopen' }];
  }
}

export function StatusFlow({ item }: { item: WorkItem }) {
  const { readOnly, grader } = useHub();
  const { requestMove } = useUi();
  const col = item.column;
  const paused = col === 'Waiting' || col === 'On Hold';
  const at = paused ? PATH.indexOf('Doing') : PATH.indexOf(col);
  const steps = readOnly || item.statusDriven ? [] : nextSteps(item, grader);
  const others = COLUMNS.filter((c) => c !== col);
  return (
    <section className="flow" aria-label="Where it is">
      <div className="flow-head">
        <span className="own-label">Where it is</span>
        <span className="flow-now"><strong>{COLUMN_LABEL[col]}</strong> · {STAGE_MEANING[col]}</span>
      </div>
      <ol className="flow-path" aria-label="Stages">
        {col === 'Intake' && <li className="flow-step now" aria-current="step"><span className="dot" />Intake</li>}
        {PATH.map((c, k) => {
          const state = col === 'Intake' ? 'todo' : k < at ? 'past' : k === at ? (paused ? 'paused' : 'now') : 'todo';
          return (
            <li key={c} className={`flow-step ${state}`} aria-current={state === 'now' || state === 'paused' ? 'step' : undefined}>
              <span className="dot">{state === 'past' && <Icon name="check" size={12} />}</span>
              {c === 'Ready' ? 'Ready' : c}
              {state === 'paused' && <span className="flow-pause">{col}</span>}
            </li>
          );
        })}
      </ol>
      {!readOnly && !item.statusDriven && (
        <div className="flow-actions">
          {steps.map((s) => (
            <button key={s.to + s.label} className={`btn sm${s.primary ? ' primary' : ''}`} onClick={() => requestMove(item, s.to)}>{s.label}</button>
          ))}
          <select className="input flow-more" aria-label="Move to" value="" onChange={(e) => { const to = e.target.value as Column; if (to) void requestMove(item, to); }}>
            <option value="">Move to…</option>
            {others.map((c) => <option key={c} value={c}>{COLUMN_LABEL[c]}</option>)}
          </select>
        </div>
      )}
    </section>
  );
}
