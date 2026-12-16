// Service Desk ticket → Wrike project. Support lives in Service Desk; when a ticket turns out to be a project, the
// work moves to Wrike and the two stay linked (the ticket closes as "moved to project", the Wrike item carries its
// grade, owner and requester). Either let the sync create the Wrike project, or link one that already exists.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { useProjectHandoff, wrikeHome } from './ServiceDesk';
import { Icon, toast } from './ui';
import type { WorkItem } from '../model/types';

export function WrikeLinkCard({ item }: { item: WorkItem }) {
  const { state, grader, readOnly, commit } = useHub();
  const { openItem } = useUi();
  const handoff = useProjectHandoff();
  const [linking, setLinking] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const linked = item.movedTo ? state.items.get(item.movedTo) : undefined;
  const can = grader && !readOnly;
  const wrike = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return [...state.items.values()]
      .filter((i) => i.source === 'Wrike' && !i.stale && !i.parent_id && !i.movedFrom && words.every((w) => `${i.source_id ?? ''} ${i.title}`.toLowerCase().includes(w)))
      .sort((a, b) => Number(a.column === 'Done') - Number(b.column === 'Done') || b.created.localeCompare(a.created))
      .slice(0, 8);
  }, [state, q]);
  if (item.source !== 'SD' || (!linked && !can) || (!linked && item.sourceClosed && !item.backlog)) return null;

  const makeProject = async () => {
    setBusy(true);
    if (item.bucket !== 'Project' && !(await commit([{ type: 'item.update', item: item.id, data: { bucket: 'Project' } }]))) return setBusy(false);
    const r = await handoff(item, 'Project');
    setBusy(false);
    toast(r === 'done'
      ? `Closed in Service Desk as moved to a project. The next sync creates it in ${wrikeHome(state)} and links the two.`
      : r === 'skipped'
        ? `Graded as a project. To move it to Wrike, set its Service Desk status to “${state.config.serviceDesk?.projectStatus ?? 'Closed - Moved to Project'}” (or connect Service Desk and try again); the next sync creates the Wrike project and links them.`
        : `Service Desk said: ${r}`);
  };
  const link = async (to: string | null) => {
    if (await commit([{ type: 'item.link', item: item.id, data: { to } }])) {
      setLinking(false);
      toast(to ? 'Linked. The Wrike item is now the live one; this ticket counts as moved to a project.' : 'Wrike link removed.');
    }
  };
  const closeInSd = async () => {
    setBusy(true);
    const r = await handoff({ ...item, bucket: 'Project' }, 'Project');
    setBusy(false);
    toast(r === 'done' ? 'Closed in Service Desk as moved to a project.' : r === 'skipped' ? 'Connect Service Desk to close it from here, or close it there as moved to a project.' : `Service Desk said: ${r}`);
  };

  return (
    <section className="panel wrike-link" data-testid="wrike-link" aria-label="Wrike">
      {linked ? (
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <Icon name="link" size={16} />
          <span className="grow">Moved to Wrike: <button className="linkish" onClick={() => openItem(linked.id)}>{linked.title}</button>{linked.source_url && <> · <a href={linked.source_url} target="_blank" rel="noreferrer">open in Wrike</a></>}</span>
          {can && !item.sourceClosed && <button className="btn sm" disabled={busy} onClick={() => void closeInSd()}>Close the ticket as moved</button>}
          {can && <button className="btn sm ghost" onClick={() => void link(null)}>Unlink</button>}
          {!item.sourceClosed && <div className="small muted" style={{ flexBasis: '100%' }}>Still open in Service Desk. Close it there as moved to a project so it isn’t worked twice.</div>}
        </div>
      ) : (
        <>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <Icon name="folder" size={16} />
            <span className="grow small">Is this really a project? Move it to Wrike and keep the two linked.</span>
            <button className="btn sm" disabled={busy} onClick={() => void makeProject()}>Open it as a Wrike project</button>
            <button className="btn sm ghost" onClick={() => setLinking((v) => !v)}>Link an existing Wrike item</button>
          </div>
          {linking && (
            <div className="wrike-pick">
              <input className="input" autoFocus placeholder="Search Wrike items by title or ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search Wrike items" />
              <ul>
                {wrike.map((w) => (
                  <li key={w.id}><button className="linkish" onClick={() => void link(w.id)}>{w.title}</button> <span className="small muted">Wrike {w.source_id}{w.column === 'Done' ? ' · done' : ''}</span></li>
                ))}
                {!wrike.length && <li className="small muted">No Wrike items match.</li>}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
