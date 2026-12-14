// "Waiting on your approval": Service Desk changes (CAB) where this person still has to approve.
// Read-only. The button opens the change in Service Desk, where the approval is done.
import { useHub } from '../store/hub';
import { Icon } from './ui';
import { approvalsFor, changeLink, isPendingApproval, otherTeamApprovals, raisedByTeam } from '../model/approvals';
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
  const otherTeams = otherTeamApprovals(state, me);
  const otherNote = otherTeams ? ` ${otherTeams} more raised outside the team (or with no name in Service Desk) ${otherTeams === 1 ? 'is' : 'are'} left off.` : '';
  const err = state.snapshot?.changesError;
  if (!list.length) {
    // Managers always see where things stand, so an empty list is never a mystery.
    if (!isAdmin(role)) return null;
    const snap = state.snapshot;
    const changes = snap?.changes;
    const pendingNames = [...new Set((changes ?? []).filter((c) => raisedByTeam(state.config, c)).flatMap((c) => c.approvers.filter((a) => isPendingApproval(a.status)).map((a) => a.name)))];
    const msg = !snap || snap.mode !== 'api'
      ? 'Change approvals come from the Service Desk sync. They aren’t in the ticket data yet.'
      : err
        ? `The last sync couldn’t read changes: ${err} Usually the connection needs the SDPOnDemand.changes.READ scope (run Connect-ZohoServiceDesk.ps1 again).`
        : !changes
          ? 'The sync hasn’t read any changes yet. Update Sync-ServiceDesk.ps1 (the paste-in updater) and add the SDPOnDemand.changes.READ scope; the next sync then fills this in.'
          : `Nothing from the team waiting on you.${otherNote} ${changes.length} open change${changes.length === 1 ? '' : 's'} read${snap.changesAt ? ` ${at(snap.changesAt)}` : ''}${pendingNames.length ? `; waiting on: ${pendingNames.slice(0, 6).join(', ')}${pendingNames.length > 6 ? '…' : ''}. If one of those is you, the hub doesn’t match how Service Desk spells your name: add that spelling as your sdName (or your email) in hub-config.json.` : '.'}`;
    return (
      <div className={(err || !changes ? 'appr-warn' : 'appr-empty') + ' small'} role="status" data-testid="approvals-status">
        <Icon name={err || !changes ? 'flag' : 'check'} size={16} /> <span><strong>CAB approvals:</strong> {msg}</span>
      </div>
    );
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
                  <span className="appr-by">Raised by {c.requester || 'someone Service Desk didn’t name'}</span>
                  {c.start && <> · <span className={soon ? 'appr-soon' : undefined}>Scheduled {at(c.start)}</span></>}
                  {approval.level && <> · {approval.level}</>}
                  {others.length > 0 && <> · {others.length <= 3 ? others.map((o) => `${o.name}: ${o.status}`).join(', ') : waitingOthers ? `${waitingOthers} others still to approve` : 'the others have answered'}</>}
                </div>
              </div>
              <div className="appr-side">
                {since && <span className={'chip ' + (late ? 'warn' : 'src')} title={`Waiting since ${at(since)}`}>Waiting {ago(since)}</span>}
                <a className="btn primary sm" href={changeLink(state.config, c)} target="_blank" rel="noopener noreferrer" aria-label={`Open change ${c.id} in Service Desk`}>
                  <Icon name="link" size={14} /> Open in Service Desk
                </a>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="muted small appr-foot">
        Updated with the Service Desk sync{state.snapshot?.changesAt ? ` (last read ${at(state.snapshot.changesAt)})` : ''}. Once you approve, it drops off here after the next sync. Only changes raised by the team are listed.{otherNote}
      </p>
    </section>
  );
}
