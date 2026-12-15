// Duplicate work: pairs of open work that look like the same job, across Service Desk (including the project
// backlog) and Wrike. Keep one, and the other is hidden so the work counts once; or say they're different.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { PriorityChip, SourceBadge, toast } from '../components/ui';
import { SdStatusDialog, useSd } from '../components/ServiceDesk';
import { findPerson, fmtShortDate } from '../model/logic';
import { duplicateScan, markedDuplicates } from '../model/dupes';
import type { WorkItem } from '../model/types';

export function Dupes() {
  const { state, commit, grader, readOnly } = useHub();
  const { openItem } = useUi();
  const sd = useSd();
  const pairs = useMemo(() => duplicateScan(state), [state]);
  const marked = useMemo(() => markedDuplicates(state), [state]);
  const [closing, setClosing] = useState<WorkItem | null>(null);
  const canAct = grader && !readOnly;
  const name = (u?: string) => (u ? findPerson(state.config, u)?.name ?? u : 'nobody yet');
  const where = (i: WorkItem) => (i.backlog ? 'Project backlog' : i.column);

  const keep = async (keepIt: WorkItem, dup: WorkItem) => {
    if (await commit([{ type: 'item.dup', item: dup.id, data: { of: keepIt.id } }]))
      toast(`Kept “${keepIt.title}”. The other is hidden so the work counts once.${dup.source === 'SD' && !dup.sourceClosed ? ` Close #${dup.source_id} in Service Desk too (below).` : ''}`);
  };
  const different = async (a: WorkItem, b: WorkItem) => {
    if (await commit([{ type: 'item.dup', item: a.id, data: { notDupOf: b.id } }])) toast('Marked as different work. That pair won’t come back.');
  };

  const card = (i: WorkItem) => (
    <div className="dup-card">
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <SourceBadge item={i} />
        <PriorityChip p={i.priority} />
        {i.source_space && <span className="chip src">{i.source_space}</span>}
        <span className="chip src">{where(i)}</span>
      </div>
      <button className="linkish dup-title" onClick={() => openItem(i.id)}>{i.title}</button>
      <div className="small muted">{name(i.owner)} · opened {fmtShortDate(i.created.slice(0, 10))}{i.requester ? ` · ${i.requester}` : ''}</div>
    </div>
  );

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>Duplicate work</h1>
          <div className="sub">Open work that looks like the same job, across Service Desk tickets, the project backlog and Wrike. Keep one and the other is hidden everywhere, so sprints, workloads and numbers count the work once.</div>
        </div>
      </div>

      <section className="panel mw-panel" aria-labelledby="dup-h" data-testid="dup-pairs">
        <div className="mw-panel-head"><h2 id="dup-h">Possible duplicates</h2><span className="muted small">{pairs.length ? `${pairs.length} pair${pairs.length === 1 ? '' : 's'}, most alike first` : 'none found'}</span></div>
        {pairs.length === 0 && <div className="mw-empty muted">Nothing looks duplicated right now.</div>}
        <ul className="dup-list">
          {pairs.map((p) => (
            <li key={p.a.id + p.b.id}>
              <div className="dup-why small">{p.why}</div>
              <div className="dup-pair">
                {card(p.a)}
                {card(p.b)}
              </div>
              {canAct && (
                <div className="row dup-act">
                  <button className="btn sm" onClick={() => keep(p.a, p.b)}>Same work: keep the first</button>
                  <button className="btn sm" onClick={() => keep(p.b, p.a)}>Same work: keep the second</button>
                  <button className="btn sm ghost" onClick={() => different(p.a, p.b)}>Different work</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      {marked.length > 0 && (
        <section className="panel mw-panel" aria-labelledby="dup-m-h">
          <div className="mw-panel-head"><h2 id="dup-m-h">Marked as the same work</h2><span className="muted small">hidden everywhere else</span></div>
          <ul className="sp-items">
            {marked.map((i) => {
              const kept = state.items.get(i.duplicateOf!);
              return (
                <li key={i.id}>
                  <SourceBadge item={i} />
                  <span><button className="linkish sp-title" onClick={() => openItem(i.id)}>{i.title}</button> <span className="small muted">same as “{kept?.title ?? i.duplicateOf}”</span></span>
                  <span className="row" style={{ gap: 4 }}>
                    {canAct && i.source === 'SD' && !i.sourceClosed && sd.canWrite(i) && <button className="btn sm" onClick={() => setClosing(i)}>Close #{i.source_id} in Service Desk</button>}
                    {i.source === 'SD' && i.sourceClosed && <span className="chip ok">Closed in Service Desk</span>}
                  </span>
                  {canAct && <button className="btn sm ghost" onClick={async () => { if (await commit([{ type: 'item.dup', item: i.id, data: { of: null } }])) toast('Back in the lists.'); }}>Undo</button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {closing && <SdStatusDialog item={closing} open onClose={() => setClosing(null)} initial="Closed" title={`Close #${closing.source_id} as a duplicate`} />}
    </div>
  );
}
