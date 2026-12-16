import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { daysBetween, findPerson, fmtShortDate, isOverdue, systemName, todayISO } from '../model/logic';
import { TIME_BUCKETS, type TimeBucket, type WorkItem } from '../model/types';
import { Avatar, BucketDot, Icon, Modal, PriorityChip, SourceBadge, toast } from './ui';
import { DirectiveNote } from './Directives';
import { GradeForm, draftFrom, effectiveGrade, type Draft } from './GradeForm';
import { describeEvent } from './describe';
import { CommSection } from './Comm';
import { SeenBefore } from './Assist';
import { ExpediteBanner, ExpediteDialog } from './Expedite';
import { CommitDialog, ReprioritizeDialog } from './PriorityActions';
import { ageOf, dayNo } from '../model/priority';
import { OwnershipCard } from './Ownership';
import { StatusFlow } from './StatusFlow';
import { PriorityAndScore } from './PriorityExplain';
import { AskSection, MentionText } from './Asks';
import { MentionTextarea } from './MentionInput';
import { HandoffDialog } from './Handoff';
import { WrikeLinkCard } from './WrikeLink';
import { needsRollDecision, rollsOf, sprintAt } from '../model/sprints';

/** Work that keeps rolling from sprint to sprint: how often, the decision on it, and a way to make one. */
function RollBanner({ item }: { item: WorkItem }) {
  const { state, me, grader, readOnly } = useHub();
  const { openRollover } = useUi();
  const rolls = rollsOf(state.config, item);
  if (!rolls) return null;
  const decide = needsRollDecision(state.config, item);
  const d = item.rollDecision?.n === sprintAt(state.config).n ? item.rollDecision : undefined;
  const label: Record<string, string> = { split: 'split into tasks', blocked: `blocked on ${d?.blocker ?? ''}${d?.until ? ` (chase ${d.until})` : ''}`, resize: 're-sized', backlog: 'back to the backlog', keep: `keep going: ${d?.note ?? ''}` };
  return (
    <section className={`panel roll-banner ${decide ? 'bad' : ''}`} data-testid="roll-banner">
      <div className="row">
        <span className="grow"><b>Rolled over {rolls} sprint{rolls === 1 ? '' : 's'}.</b> {d ? `Decided by ${findPerson(state.config, d.by)?.name ?? d.by}: ${label[d.action]}.` : decide ? 'Two roll-overs need a decision: split it, mark what blocks it, re-size it, send it back, or say why it keeps going.' : 'One more and it needs a decision.'}</span>
        {!readOnly && (grader || item.owner === me) && (decide || d) && <button className={`btn sm ${decide ? 'danger' : ''}`} onClick={() => openRollover(item)}>{d ? 'Change' : 'Decide'}</button>}
      </div>
    </section>
  );
}
import { useNav } from '../nav';
import { ROOM_DRAFT } from '../model/feed';
import { DEFAULT_CLOSE_STATUS, pendingSdStatus, SdHistoryPanel, SdStatusDialog, useProjectHandoff, useSd, wrikeHome } from './ServiceDesk';

export function ItemDrawer({ item, initialTab, onClose }: { item: WorkItem; initialTab?: 'grade'; onClose: () => void }) {
  const { state, me, grader, readOnly, commit, role } = useHub();
  const handoff = useProjectHandoff();
  const [forcing, setForcing] = useState(false);
  const [repri, setRepri] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [handing, setHanding] = useState(false);
  const sd = useSd();
  const pendingSd = pendingSdStatus(state, item);
  const { go } = useNav();
  // The number people type to point at this ticket in the Team room (#48199).
  const refNum = item.source !== 'Hub' ? (item.source_id ?? '').replace(/\D/g, '') || undefined : undefined;
  const { openItem, openSplit } = useUi();
  const cfg = state.config;
  const [draft, setDraft] = useState<Draft>(() => draftFrom(item));
  const [gradeOpen, setGradeOpen] = useState(initialTab === 'grade' || (!item.graded && grader && item.column === 'Intake'));
  const [comment, setComment] = useState('');
  const [hours, setHours] = useState('');
  const [hBucket, setHBucket] = useState<TimeBucket>(item.bucket === 'Project' ? 'projects' : item.bucket === 'Maintenance' ? 'maintenance' : 'owner_tickets');
  const mine = item.owner === me;
  const canEdit = !readOnly && (grader || mine);
  const kids = useMemo(() => [...state.items.values()].filter((i) => i.parent_id === item.id), [state.items, item.id]);
  const parent = item.parent_id ? state.items.get(item.parent_id) : undefined;
  const history = useMemo(() => state.audit.filter((a) => 'item' in a.event && a.event.item === item.id).reverse(), [state.audit, item.id]);
  const conflicts = state.conflicts.filter((c) => c.item === item.id);
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '—';

  const handoffNote = (r: string) =>
    r === 'done' ? ` Closed #${item.source_id} in Service Desk as moved to project; the next sync makes it a Wrike project in ${wrikeHome(state)}.` : r !== 'skipped' ? ` Service Desk didn’t take the move to project: ${r}` : '';
  const saveGrade = async () => {
    const g = effectiveGrade(draft);
    if (!g) return toast('Pick a bucket and all three scores first.');
    if (await commit([{ type: 'item.grade', item: item.id, data: g }])) {
      toast(`Grade saved.${handoffNote(await handoff(item, g.bucket))}`);
      setGradeOpen(false);
    }
  };

  return (
    <Modal
      open
      drawer
      onClose={onClose}
      title={
        <span className="stack" style={{ gap: 8 }}>
          <span className="row wrap" style={{ gap: 6 }}>
            <BucketDot b={item.bucket} />
            <span className="small muted" style={{ fontWeight: 700 }}>{item.bucket ?? 'Not graded'}</span>
            <PriorityChip p={item.priority} />
            <SourceBadge item={item} />
            {item.rank && <span className="chip src">Rank #{item.rank}</span>}
          </span>
          <span>{item.title}</span>
        </span>
      }
    >
      <ExpediteBanner item={item} />
      {item.source === 'SD' && <SdStatusDialog item={item} open={statusOpen} onClose={() => setStatusOpen(false)} />}
      {item.source === 'SD' && <SdStatusDialog item={item} open={closeOpen} onClose={() => setCloseOpen(false)} initial={DEFAULT_CLOSE_STATUS} title={`Close #${item.source_id ?? ''}`} />}
      {handing && <HandoffDialog item={item} onClose={() => setHanding(false)} />}
      {conflicts.map((c) => (
        <div key={c.ts + c.field} className="banner warn">
          Sync conflict on {c.field}: Service Desk changed it to “{c.field === 'owner' ? name(String(c.sourceValue ?? '')) || '—' : String(c.sourceValue ?? '—')}” after {name(c.hubUser)} set “{c.field === 'owner' ? name(String(c.hubValue ?? '')) || '—' : String(c.hubValue ?? '—')}”. The source value is kept.
        </div>
      ))}

      <DirectiveNote item={item} />
      {item.handoff && (item.handoff.to === item.owner || item.handoff.from === item.owner) && (
        <div className="banner info" data-testid="handoff-note">
          {item.handoff.to === item.owner
            ? <><strong>Handed to {name(item.handoff.to)} by {name(item.handoff.from)}</strong> on {new Date(item.handoff.ts).toLocaleDateString()}.</>
            : <><strong>Being handed to {name(item.handoff.to)}</strong>: Service Desk still shows {name(item.owner)}. It moves at the next sync once the technician is changed there.</>}
          <div>Where it stands: {item.handoff.where}</div>
          <div>Next step: <strong>{item.handoff.next}</strong></div>
        </div>
      )}
      <OwnershipCard item={item} onClose={onClose} />
      <RollBanner item={item} />
      <WrikeLinkCard item={item} />

      {canEdit && item.column !== 'Done' && <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setHanding(true)}>Hand off…</button>}
      {item.source_url && (
        <a className="btn primary" style={{ alignSelf: 'flex-start' }} href={item.source_url} target="_blank" rel="noreferrer">
          Open {item.source === 'SD' ? `#${item.source_id} in Service Desk` : item.source === 'Wrike' ? 'in Wrike' : 'link'} <Icon name="link" size={16} />
        </a>
      )}
      {item.statusDriven && (
        <div className="banner info">
          In {item.statusDriven} because Service Desk says “{item.source_status}”. Change the status{sd.canWrite(item) ? ' (Change status below)' : ' in Service Desk'} to move it.
        </div>
      )}
      {item.backlog && <div className="banner info">In the project backlog (closed in Service Desk as “{item.source_status}”). Reopen it from Work → Projects → Backlog when work starts.</div>}
      <StatusFlow item={item} />
      {item.hold && (
        <div className="banner warn">
          {item.column === 'On Hold' ? 'On hold' : 'Taken off Doing'} since {new Date(item.hold.since).toLocaleDateString()} by {name(item.hold.user)}
          {item.hold.reason ? `: ${item.hold.reason}` : ''}
        </div>
      )}

      <dl className="kv">
        <dt>
          <label htmlFor="nud">Next update due</label>
        </dt>
        <dd className="row">
          <input id="nud" className="input" type="date" max="9999-12-31" style={{ maxWidth: 190 }} disabled={!canEdit} value={item.next_update_due ?? ''} onChange={(e) => commit([{ type: 'item.update', item: item.id, data: { next_update_due: e.target.value || null } }])} />
          {isOverdue(item) && <span className="chip bad">Overdue</span>}
        </dd>
        <dt>System</dt>
        <dd>{systemName(cfg.systems, item.system) ?? '—'}</dd>
        <dt>Requester</dt>
        <dd>{item.requester ?? '—'}</dd>
        <dt>{item.source === 'SD' ? 'Service Desk status' : item.source === 'Wrike' ? 'Wrike status' : 'Status'}</dt>
        <dd className="row">
          {pendingSd ? (
            <span title={`Saved in Service Desk by ${findPerson(state.config, pendingSd.by)?.name ?? pendingSd.by}; the board catches up at the next sync`}>
              {pendingSd.status} <span className="small muted">(saved {new Date(pendingSd.ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}, was “{item.source_status}”; the board catches up at the next sync)</span>
            </span>
          ) : item.source_status}
          {item.source === 'SD' && sd.canWrite(item) && !readOnly && <button className="btn sm" onClick={() => setStatusOpen(true)}>Change status</button>}
          {item.source === 'SD' && sd.canWrite(item) && !readOnly && !item.sourceClosed && item.column !== 'Done' && <button className="btn sm primary" onClick={() => setCloseOpen(true)} data-testid="sd-close">Close ticket</button>}
        </dd>
        {item.source === 'Wrike' && item.source_space && (
          <>
            <dt>Wrike space</dt>
            <dd>{item.source_space}</dd>
          </>
        )}
        {(item.movedTo || item.movedFrom) && (
          <>
            <dt>{item.movedTo ? 'Now a Wrike project' : 'From Service Desk'}</dt>
            <dd className="row">
              {(() => {
                const other = state.items.get((item.movedTo ?? item.movedFrom)!);
                const label = item.movedTo ? `Wrike ${other?.source_id ?? item.movedTo.replace(/^Wrike:/, '')}` : `#${other?.source_id ?? item.movedFrom!.replace(/^SD:/, '')}`;
                return other?.source_url ? <a href={other.source_url} target="_blank" rel="noreferrer">{label}</a> : <span>{label}</span>;
              })()}
            </dd>
          </>
        )}
        <dt>Age</dt>
        <dd>
          {daysBetween(item.created)} days (opened {fmtShortDate(item.created)}){item.started ? ` · started ${fmtShortDate(item.started)}` : ''}
          {item.done ? ` · done ${fmtShortDate(item.done)}` : ''}
        </dd>
        {parent && (
          <>
            <dt>Part of</dt>
            <dd>
              <button className="btn sm ghost" onClick={() => openItem(parent.id)}>{parent.title}</button>
            </dd>
          </>
        )}
      </dl>
      <PriorityAndScore item={item} />
      {item.description && <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{item.description}</p>}

      {(() => {
        const a = ageOf(state, item);
        if (!a && !item.priorityLog?.length && !item.bumps) return null;
        return (
          <div className="small muted" style={{ display: 'grid', gap: 2 }}>
            {a && <span>Target: {a.target} business day{a.target === 1 ? '' : 's'} · day {dayNo(a)}{a.backlog ? ' (backlog: clock started on the standard’s start date)' : ''}{a.raised ? ` · aging raised it to ${a.effective}` : ''}{item.commitment ? ` · committed for ${item.commitment.date}` : ''}</span>}
            {item.bumps ? <span>Bumped {item.bumps}×: {item.bumpLog?.slice(-3).map((b) => b.why).join('; ')}</span> : null}
            {item.priorityLog?.map((l) => (
              <span key={l.ts}>{new Date(l.ts).toLocaleDateString()}: {l.from ?? '—'} → {l.to} by {findPerson(cfg, l.user)?.name ?? l.user}{l.reason ? `: ${l.reason}` : ''}{l.toldRequester ? ' · requester told' : ''}{l.managerAware ? ' · manager aware' : ''}</span>
            ))}
          </div>
        );
      })()}
      <div className="row wrap">
        {grader && !readOnly && item.column !== 'Done' && item.priority && (
          <>
            <button className="btn sm" onClick={() => setRepri(true)}>Change priority</button>
            <button className="btn sm" onClick={() => setCommitting(true)}>Commit date</button>
          </>
        )}
        {role === 'manager' && !readOnly && !item.expedite && item.column !== 'Done' && (
          <button className="btn sm" onClick={() => setForcing(true)}><Icon name="flag" size={14} /> Force priority</button>
        )}
      </div>
      {forcing && <ExpediteDialog item={item} onClose={() => setForcing(false)} />}
      {repri && <ReprioritizeDialog item={item} onClose={() => setRepri(false)} />}
      {committing && <CommitDialog item={item} onClose={() => setCommitting(false)} />}

      <CommSection item={item} />
      <SeenBefore item={item} />

      {grader && !readOnly && (
        <section className="stack">
          <div className="row">
            <h3 className="grow">Grade</h3>
            <button className="btn sm" aria-expanded={gradeOpen} onClick={() => setGradeOpen((o) => !o)}>
              {gradeOpen ? 'Hide' : item.graded ? 'Re-grade' : 'Grade now'}
            </button>
          </div>
          {gradeOpen && (
            <>
              <GradeForm item={item} draft={draft} onChange={setDraft} />
              <div className="row">
                <button className="btn primary" onClick={saveGrade}>
                  Save grade
                </button>
                {item.column === 'Intake' && (
                  <button
                    className="btn"
                    onClick={async () => {
                      const g = effectiveGrade(draft);
                      if (!g) return toast('Pick a bucket and all three scores first.');
                      if (!(await commit([{ type: 'item.grade', item: item.id, data: g }, { type: 'item.move', item: item.id, data: { column: 'To Do' } }]))) return;
                      toast(`Graded and sent to To Do.${handoffNote(await handoff(item, g.bucket))}`);
                      onClose();
                    }}
                  >
                    Save and send to To Do
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      <section className="stack">
        <div className="row">
          <h3 className="grow">Tasks ({kids.length})</h3>
          {!readOnly && !item.parent_id && (item.owner === me || grader) && (
            <button className="btn sm" onClick={() => openSplit(item)} data-testid="split-open">
              <Icon name="plus" size={16} /> Split into tasks
            </button>
          )}
        </div>
        {kids.length > 0 && (
          <ul className="ranked" style={{ padding: 0 }}>
            {kids.map((k) => (
              <li key={k.id} className="r-item" style={{ paddingLeft: 12 }}>
                <span className={`chip ${k.column === 'Done' || k.sourceClosed ? 'ok' : 'src'}`}>{k.sourceClosed ? 'Done' : k.column}</span>
                {k.wrikePending && <span className="chip warn" title="The next sync creates it in Wrike">Wrike: next sync</span>}
                {k.wrikeTask && <span className="chip src" title="Created in Wrike as a subtask">Wrike #{k.wrikeTask.replace('Wrike:', '')}</span>}
                <button className="t grow" style={{ background: 'none', border: 0, textAlign: 'left', cursor: 'pointer', minHeight: 44 }} onClick={() => openItem(k.id)}>
                  {k.title}
                </button>
                <Avatar user={k.owner} config={cfg} />
              </li>
            ))}
          </ul>
        )}
        {kids.length > 0 && <p className="muted small" style={{ margin: 0 }}>{kids.filter((k) => k.column === 'Done' || k.sourceClosed).length} of {kids.length} done.</p>}
        {kids.length === 0 && <p className="muted small" style={{ margin: 0 }}>Too big for one sprint? Split it into tasks that each fit, with one owner each.{item.source === 'Wrike' ? ' They become subtasks in Wrike.' : ''}</p>}
      </section>

      {!readOnly && (
        <section className="stack">
          <h3>Log time</h3>
          <div className="row wrap">
            <label className="field" style={{ width: 110 }}>
              <span>Hours</span>
              <input className="input" type="number" min={0.25} step={0.25} max={24} value={hours} onChange={(e) => setHours(e.target.value)} />
            </label>
            <label className="field grow">
              <span>Capacity bucket</span>
              <select className="input" value={hBucket} onChange={(e) => setHBucket(e.target.value as TimeBucket)}>
                {TIME_BUCKETS.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="btn"
              style={{ alignSelf: 'flex-end' }}
              disabled={!(Number(hours) > 0 && Number(hours) <= 24)}
              onClick={async () => {
                if (await commit([{ type: 'time.log', item: item.id, data: { bucket: hBucket, hours: Number(hours), date: todayISO() } }])) {
                  setHours('');
                  toast('Time logged.');
                }
              }}
            >
              Log
            </button>
          </div>
        </section>
      )}

      <AskSection item={item} />
      {refNum && !readOnly && (
        <div className="row">
          <button className="btn sm ghost" data-testid="discuss-in-room" onClick={() => { try { sessionStorage.setItem(ROOM_DRAFT, `#${refNum} `); } catch { /* ignore */ } onClose(); go('room'); }}>
            Discuss #{refNum} in the Team room
          </button>
        </div>
      )}

      <SdHistoryPanel item={item} />

      <section className="stack">
        <h3>Comments</h3>
        {item.comments.map((c) => (
          <div key={c.id} className="row" style={{ alignItems: 'flex-start' }}>
            <Avatar user={c.user} config={cfg} />
            <div className="grow">
              <div className="small muted">
                <strong style={{ color: 'var(--text)' }}>{name(c.user)}</strong> · {new Date(c.ts).toLocaleString()}
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}><MentionText text={c.text} /></div>
            </div>
          </div>
        ))}
        {!readOnly && (
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="field grow">
              <span>Add a comment <span className="muted">· type @ to mention someone (it shows on their My work)</span></span>
              <MentionTextarea value={comment} onChange={setComment} style={{ minHeight: 60 }} />
            </label>
            <button
              className="btn"
              disabled={!comment.trim()}
              onClick={async () => {
                if (await commit([{ type: 'item.comment', item: item.id, data: { text: comment.trim() } }])) setComment('');
              }}
            >
              Post
            </button>
          </div>
        )}
      </section>

      <section className="stack">
        <h3>History</h3>
        <div className="timeline">
          {history.map((a) => (
            <div className="ev" key={a.event.id}>
              <Avatar user={a.file} config={cfg} />
              <div className="what">
                <div>
                  <strong>{name(a.file)}</strong> {describeEvent(a.event, cfg)}
                  {a.rejected && <span className="chip bad" style={{ marginLeft: 6 }}>Ignored: {a.rejected}</span>}
                </div>
                <div className="small muted">{new Date(a.event.ts).toLocaleString()}</div>
              </div>
            </div>
          ))}
          {history.length === 0 && <p className="muted small">No changes yet. Synced from {item.source === 'SD' ? 'Service Desk' : item.source}.</p>}
        </div>
      </section>
    </Modal>
  );
}
