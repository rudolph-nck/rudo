// "Waiting on your approval": Service Desk changes (CAB) where this person still has to approve.
// Read-only. The button opens the change in Service Desk, where the approval is done.
import { useHub } from '../store/hub';
import { Icon } from './ui';
import { approvalsFor, isPendingApproval } from '../model/approvals';
import { isAdmin } from '../sections';

const ago = (iso?: string) => {
  if (!iso) return '';
  const h = (Date.now() - new Date(iso).getTime()) / 36e5;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.round(h)} h`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
};
const at = (iso?: string) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

export function ApprovalsPanel() {
  const { state, me, role } = useHub();
  const list = approvalsFor(state, me);
  const err = state.snapshot?.changesError;
  if (!list.length) {
    // Only the manager needs to know the change list couldn't be read (usually the changes.READ scope).
    if (err && isAdmin(role) && state.snapshot?.mode === 'api')
      return (
        <div className="appr-warn small" role="status">
          <Icon name="flag" size={16} /> Change approvals couldn’t be read on the last sync, so CAB approvals may be missing here. {err}
        </div>
      );
    return null;
  }
  return (
    <section className="panel mw-panel mw-approvals" aria-labelledby="mw-appr-h">
      <div className="mw-panel-head">
        <h2 id="mw-appr-h"><Icon name="check" size={18} /> Waiting on your approval</h2>
        <span className="muted small">{list.length} change{list.length === 1 ? '' : 's'} · approve in Service Desk</span>
      </div>
      <ul className="appr-list">
        {list.map(({ change: c, approval, since, others }) => {
          const late = since && Date.now() - new Date(since).getTime() > 2 * 864e5;
          const soon = c.start && new Date(c.start).getTime() - Date.now() < 2 * 864e5 && new Date(c.start).getTime() > Date.now();
          const waitingOthers = others.filter((o) => isPendingApproval(o.status)).length;
          return (
            <li key={c.id}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="small muted">
                  <strong className="appr-id">{c.id}</strong>
                  {c.stage && <> · {c.stage}</>}
                  {c.type && <> · {c.type}</>}
                  {c.risk && <> · {c.risk} risk</>}
                </div>
                <div className="appr-title">{c.title || '(no title)'}</div>
                <div className="small muted">
                  {c.requester && <>Raised by {c.requester}</>}
                  {c.start && <>{c.requester ? ' · ' : ''}<span className={soon ? 'appr-soon' : undefined}>Scheduled {at(c.start)}</span></>}
                  {approval.level && <> · {approval.level}</>}
                  {others.length > 0 && <> · {others.length <= 3 ? others.map((o) => `${o.name}: ${o.status}`).join(', ') : waitingOthers ? `${waitingOthers} others still to approve` : 'the others have answered'}</>}
                </div>
              </div>
              <div className="appr-side">
                {since && <span className={'chip ' + (late ? 'warn' : 'src')} title={`Waiting since ${at(since)}`}>Waiting {ago(since)}</span>}
                <a className="btn primary sm" href={c.url} target="_blank" rel="noopener noreferrer" aria-label={`Open change ${c.id} in Service Desk`}>
                  <Icon name="link" size={14} /> Open in Service Desk
                </a>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="muted small appr-foot">
        Updated with the Service Desk sync{state.snapshot?.changesAt ? ` (last read ${at(state.snapshot.changesAt)})` : ''}. Once you approve, it drops off here after the next sync.
      </p>
    </section>
  );
}
