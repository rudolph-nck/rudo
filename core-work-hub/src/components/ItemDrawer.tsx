import { isOn } from '../model/features';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { daysBetween, findPerson, fmtShortDate, isOverdue, systemName, todayISO } from '../model/logic';
import { TIME_BUCKETS, type TimeBucket, type WorkItem } from '../model/types';
import { Avatar, BucketDot, Icon, Modal, PriorityChip, SourceBadge, openLink, toast } from './ui';
import { DirectiveNote } from './Directives';
import { GradeForm, draftFrom, effectiveGrade, type Draft } from './GradeForm';
import { describeEvent } from './describe';
import { CommNext, CommSection, LogUpdateDialog, useHasComm } from './Comm';
import { SeenBefore } from './Assist';
import { FixNote } from './Fixes';
import { TicketNeeds, TicketRequests, TicketSteps } from './InTicket';
import { ExpediteBanner, ExpediteDialog } from './Expedite';
import { CommitDialog, ReprioritizeDialog } from './PriorityActions';
import { ageOf, dayNo } from '../model/priority';
import { OwnershipCard } from './Ownership';
import { StatusFlow, primaryStep } from './StatusFlow';
import { PriorityAndScore } from './PriorityExplain';
import { AskSection, MentionText } from './Asks';
import { asksOn, isOpenAsk } from '../model/asks';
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


// Sections of the ticket that are looked at now and then stay folded. One you opened yourself stays open on the next
// ticket too (remembered on this PC); one with something waiting for you opens by itself.
const FOLDS_KEY = 'cwh.drawer.folds';
const foldsOpen = (): string[] => { try { const v = JSON.parse(localStorage.getItem(FOLDS_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
function Fold({ id, title, hint, attention, children }: { id: string; title: string; hint?: ReactNode; attention?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(() => !!attention || foldsOpen().includes(id));
  useEffect(() => { if (attention) setOpen(true); }, [attention]);
  return (
    <details
      className="dw-fold"
      data-fold={id}
      open={open}
      onToggle={(e) => {
        const o = e.currentTarget.open;
        if (o === open) return;
        setOpen(o);
        try { localStorage.setItem(FOLDS_KEY, JSON.stringify(o ? [...new Set([...foldsOpen(), id])] : foldsOpen().filter((x) => x !== id))); } catch { /* not remembered: fine */ }
      }}
    >
      <summary><span className="dw-fold-t">{title}</span>{hint && <span className="dw-fold-hint">{hint}</span>}</summary>
      <div className="dw-fold-body">{children}</div>
    </details>
  );
}

/** The same ticket content without the pop-over: a plain panel that sits in the page (the player's right-hand part). */
function InlineShell({ title, footer, children }: { title: ReactNode; footer?: ReactNode; onClose?: () => void; children: ReactNode }) {
  return (
    <section className="dw-inline" aria-label="The ticket" data-testid="ticket-inline">
      <div className="dw-inline-head"><h2>{title}</h2></div>
      <div className="dw-inline-body modal-body">{children}</div>
      {footer && <div className="dw-inline-foot">{footer}</div>}
    </section>
  );
}

/**
 * The ticket panel. By default a pop-over dialog. With `inline` the same content renders in place (no dialog, nothing
 * to close), and the step button (Start / Mark done) is left to whatever hosts it.
 */
export function ItemDrawer({ item, initialTab, onClose, inline }: { item: WorkItem; initialTab?: 'grade'; onClose: () => void; inline?: boolean }) {
  const { state, me, grader, readOnly, commit, role } = useHub();
  const handoff = useProjectHandoff();
  const [forcing, setForcing] = useState(false);
  const [repri, setRepri] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [handing, setHanding] = useState(false);
  const [logging, setLogging] = useState(false);
  const [allComments, setAllComments] = useState(false);
  const sd = useSd();
  const pendingSd = pendingSdStatus(state, item);
  // Just closed from the hub; the sync hasn't brought it back yet.
  const closedThere = !!pendingSd && /clos|resolv|cancel/i.test(pendingSd.status);
  const hasComm = useHasComm(item);
  const { go } = useNav();
  // The number people type to point at this ticket in the Team room (#48199).
  const refNum = item.source !== 'Hub' ? (item.source_id ?? '').replace(/\D/g, '') || undefined : undefined;
  const { openItem, openSplit, requestMove } = useUi();
  const cfg = state.config;
  const [draft, setDraft] = useState<Draft>(() => draftFrom(item));
  const [gradeOpen, setGradeOpen] = useState(initialTab === 'grade' || (!item.graded && grader && item.column === 'Intake'));
  const [comment, setComment] = useState('');
  const [hours, setHours] = useState('');
  const [hBucket, setHBucket] = useState<TimeBucket>(item.bucket === 'Project' ? 'projects' : item.bucket === 'Maintenance' ? 'maintenance' : 'owner_tickets');
  const mine = item.owner === me;
  const canEdit = !readOnly && (grader || mine);
  const kids = useMemo(() => [...state.items.values()].filter((i) => i.parent_id === item.id), [state.items, item.id]);
  const kidsDone = kids.filter((k) => k.column === 'Done' || k.sourceClosed).length;
  const parent = item.parent_id ? state.items.get(item.parent_id) : undefined;
  const history = useMemo(() => state.audit.filter((a) => 'item' in a.event && a.event.item === item.id).reverse(), [state.audit, item.id]);
  const conflicts = state.conflicts.filter((c) => c.item === item.id);
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '—';
  const asks = asksOn(state, item.id).filter(isOpenAsk);
  const step = primaryStep(item, grader, readOnly);
  const sdWrite = item.source === 'SD' && sd.canWrite(item) && !readOnly;
  // The Wrike card leads only where "is this a project?" is still a live question; otherwise it's a detail.
  const wrikeOnTop = !!item.movedTo || item.bucket === 'Project' || !item.graded;
  const age = ageOf(state, item);
  const srcLabel = item.source === 'SD' ? `Open #${item.source_id} in Service Desk` : item.source === 'Wrike' ? 'Open in Wrike' : 'Open link';

  const handoffNote = (r: string) =>
    r === 'done' ? ` Closed #${item.source_id} in Service Desk as moved to project; the next sync makes it a Wrike project in ${wrikeHome(state)}.` : r !== 'skipped' ? ` Service Desk didn’t take the move to project: ${r}` : '';
  const saveGrade = async () => {
    const g = effectiveGrade(draft);
    if (!g) return toast(isOn(state.config, 'dispatch') ? 'Pick a bucket and all three scores first, and say why if the priority changes.' : 'Pick a bucket and all three scores first.');
    if (await commit([{ type: 'item.grade', item: item.id, data: g }])) {
      toast(`Grade saved.${handoffNote(await handoff(item, g.bucket))}`);
      setGradeOpen(false);
    }
  };
  const postComment = async () => {
    if (!comment.trim()) return;
    if (await commit([{ type: 'item.comment', item: item.id, data: { text: comment.trim() } }])) setComment('');
  };
  const hoursOk = Number(hours) > 0 && Number(hours) <= 24;
  const logTime = async () => {
    if (!hoursOk) return;
    if (await commit([{ type: 'time.log', item: item.id, data: { bucket: hBucket, hours: Number(hours), date: todayISO() } }])) {
      setHours('');
      toast('Time logged.');
    }
  };

  const statusNow = pendingSd ? (
    <span title={`Saved in Service Desk by ${findPerson(state.config, pendingSd.by)?.name ?? pendingSd.by}; the board catches up at the next sync`}>
      {pendingSd.status} <span className="small muted">(saved {new Date(pendingSd.ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}, was “{item.source_status}”)</span>
    </span>
  ) : item.source_status;

  const grade = grader && !readOnly && (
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
                  if (!g) return toast(isOn(state.config, 'dispatch') ? 'Pick a bucket and all three scores first, and say why if the priority changes.' : 'Pick a bucket and all three scores first.');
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
  );
  const shown = [...item.comments].reverse();

  const Shell = inline ? InlineShell : DrawerShell;
  return (
    <Shell
      onClose={onClose}
      title={
        <span className="stack" style={{ gap: 6 }}>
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
      footer={
        <>
          {item.source_url && (
            <a className="btn" href={item.source_url} target="_blank" rel="noreferrer" onClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey) { e.preventDefault(); openLink(item.source_url!); } }}>
              {srcLabel} <Icon name="link" size={16} />
            </a>
          )}
          <span className="grow" />
          {hasComm && !readOnly && <button className={`btn${step ? '' : ' primary'}`} onClick={() => setLogging(true)}>Log update</button>}
          {step && !inline && <button className="btn primary" onClick={() => requestMove(item, step.to)}>{step.label}</button>}
        </>
      }
    >
      {pendingSd && (
        <div className="banner info" role="status" data-testid="sd-pending">
          <span><strong>{closedThere ? 'Closed' : `Set to “${pendingSd.status}”`} in Service Desk</strong>, updates here within 15 minutes.</span>
        </div>
      )}
      <ExpediteBanner item={item} />
      <TicketRequests item={item} />
      {item.source === 'SD' && <SdStatusDialog item={item} open={statusOpen} onClose={() => setStatusOpen(false)} />}
      {item.source === 'SD' && <SdStatusDialog item={item} open={closeOpen} onClose={() => setCloseOpen(false)} initial={DEFAULT_CLOSE_STATUS} title={`Close #${item.source_id ?? ''}`} />}
      {handing && <HandoffDialog item={item} onClose={() => setHanding(false)} />}
      {logging && <LogUpdateDialog item={item} onClose={() => setLogging(false)} />}
      {forcing && <ExpediteDialog item={item} onClose={() => setForcing(false)} />}
      {repri && <ReprioritizeDialog item={item} onClose={() => setRepri(false)} />}
      {committing && <CommitDialog item={item} onClose={() => setCommitting(false)} />}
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

      <StatusFlow item={item} omitPrimary />
      {item.statusDriven && (
        <div className="banner info">
          In {item.statusDriven} because Service Desk says “{item.source_status}”. Change the status{sd.canWrite(item) ? ' (Change status below)' : ' in Service Desk'} to move it.
        </div>
      )}
      {item.backlog && <div className="banner info">In the project backlog (closed in Service Desk as “{item.source_status}”). Reopen it from Work → Projects → Backlog when work starts.</div>}
      {item.hold && (
        <div className="banner warn">
          {item.column === 'On Hold' ? 'On hold' : 'Taken off Doing'} since {new Date(item.hold.since).toLocaleDateString()} by {name(item.hold.user)}
          {item.hold.reason ? `: ${item.hold.reason}` : ''}
        </div>
      )}

      <TicketSteps item={item} />
      <div className="dw-now">
        {sdWrite && (
          <div className="dw-now-row">
            <span className="dw-k">Service Desk status</span>
            <span className="grow">{statusNow}</span>
            <button className="btn sm" onClick={() => setStatusOpen(true)}>Change status</button>
            {!item.sourceClosed && item.column !== 'Done' && !closedThere && <button className="btn sm" onClick={() => setCloseOpen(true)} data-testid="sd-close">Close ticket</button>}
          </div>
        )}
        <div className="dw-now-row">
          <label htmlFor="nud" className="dw-k">Next update due</label>
          <input id="nud" className="input" type="date" max="9999-12-31" disabled={!canEdit} value={item.next_update_due ?? ''} onChange={(e) => commit([{ type: 'item.update', item: item.id, data: { next_update_due: e.target.value || null } }])} />
          {isOverdue(item) && <span className="chip bad">Overdue</span>}
          <CommNext item={item} />
        </div>
      </div>

      <OwnershipCard item={item} onClose={onClose} onHandoff={canEdit && item.column !== 'Done' ? () => setHanding(true) : undefined} />
      <RollBanner item={item} />
      {wrikeOnTop && <WrikeLinkCard item={item} />}

      {item.description && <p className="dw-desc">{item.description}</p>}
      {!item.graded && grade}

      <section className="stack dw-comments">
        <div className="row">
          <h3 className="grow">Comments{item.comments.length ? ` (${item.comments.length})` : ''}</h3>
          {refNum && !readOnly && (
            <button className="btn sm ghost" data-testid="discuss-in-room" onClick={() => { try { sessionStorage.setItem(ROOM_DRAFT, `#${refNum} `); } catch { /* ignore */ } onClose(); go('room'); }}>
              Discuss #{refNum} in the Team room
            </button>
          )}
        </div>
        {!readOnly && (
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <div className="grow">
              <MentionTextarea value={comment} onChange={setComment} rows={2} ariaLabel="Add a comment" placeholder="Add a comment. Type @ to mention someone." onSubmit={() => void postComment()} />
            </div>
            <button className="btn" disabled={!comment.trim()} onClick={() => void postComment()} title="Post (Ctrl+Enter)">
              Post
            </button>
          </div>
        )}
        {(allComments ? shown : shown.slice(0, 3)).map((c) => (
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
        {!allComments && shown.length > 3 && <button className="linkish small" style={{ alignSelf: 'flex-start' }} onClick={() => setAllComments(true)}>Show {shown.length - 3} older</button>}
      </section>

      <FixNote item={item} />
      <SeenBefore item={item} />

      <div className="dw-folds">
        <Fold id="details" title="Details" hint={[systemName(cfg.systems, item.system), item.requester, `${daysBetween(item.created)} days old`].filter(Boolean).join(' · ')}>
          <dl className="kv">
            <dt>System</dt>
            <dd>{systemName(cfg.systems, item.system) ?? '—'}</dd>
            <dt>Requester</dt>
            <dd>{item.requester ?? '—'}</dd>
            {!sdWrite && (
              <>
                <dt>{item.source === 'SD' ? 'Service Desk status' : item.source === 'Wrike' ? 'Wrike status' : 'Status'}</dt>
                <dd className="row">{statusNow}</dd>
              </>
            )}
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
          {!wrikeOnTop && <WrikeLinkCard item={item} />}
        </Fold>

        <Fold id="priority" title="Priority and score" attention={!!item.graded && gradeOpen} hint={[item.priority, item.score !== undefined ? `score ${item.score}` : '', age ? `day ${dayNo(age)} of ${age.target}` : ''].filter(Boolean).join(' · ') || 'Not graded'}>
          <PriorityAndScore item={item} />
          {(age || !!item.priorityLog?.length || !!item.bumps) && (
            <div className="small muted" style={{ display: 'grid', gap: 2 }}>
              {age && <span>Target: {age.target} business day{age.target === 1 ? '' : 's'} · day {dayNo(age)}{age.backlog ? ' (backlog: clock started on the standard’s start date)' : ''}{age.raised ? ` · aging raised it to ${age.effective}` : ''}{item.commitment ? ` · committed for ${item.commitment.date}` : ''}</span>}
              {item.bumps ? <span>Bumped {item.bumps}×: {item.bumpLog?.slice(-3).map((b) => b.why).join('; ')}</span> : null}
              {item.priorityLog?.map((l) => (
                <span key={l.ts}>{new Date(l.ts).toLocaleDateString()}: {l.from ?? '—'} → {l.to} by {findPerson(cfg, l.user)?.name ?? l.user}{l.reason ? `: ${l.reason}` : ''}{l.toldRequester ? ' · requester told' : ''}{l.managerAware ? ' · manager aware' : ''}</span>
              ))}
            </div>
          )}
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
          {item.graded && grade}
        </Fold>

        {hasComm && (
          <Fold id="comm" title="Communication standard">
            <CommSection item={item} />
          </Fold>
        )}

        <Fold id="tasks" title={`Tasks (${kids.length})`} attention={kidsDone < kids.length} hint={kids.length ? `${kidsDone} of ${kids.length} done` : undefined}>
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
          {kids.length > 0 && <p className="muted small" style={{ margin: 0 }}>{kidsDone} of {kids.length} done.</p>}
          {item.source === 'SD' ? (
            // A Service Desk ticket isn't split here: a ticket that needs tasks is a project, and those live in Wrike.
            kids.length === 0 && <p className="muted small" style={{ margin: 0 }} data-testid="split-sd">Needs splitting into tasks? Then it’s a project: use “Open it as a Wrike project” (under {wrikeOnTop ? 'the owner, above' : 'Details'}) and split it there.</p>
          ) : (
            <div className="row wrap">
              {kids.length === 0 && <span className="muted small grow">Too big for one sprint? Split it into tasks that each fit, with one owner each.{item.source === 'Wrike' ? ' They become subtasks in Wrike.' : ''}</span>}
              {!readOnly && !item.parent_id && (item.owner === me || grader) && (
                <button className="btn sm" onClick={() => openSplit(item)} data-testid="split-open">
                  <Icon name="plus" size={16} /> Split into tasks
                </button>
              )}
            </div>
          )}
        </Fold>

        {!readOnly && (
          <Fold id="time" title="Log time">
            <div className="row wrap" onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); void logTime(); } }}>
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
              <button className="btn" style={{ alignSelf: 'flex-end' }} disabled={!hoursOk} onClick={() => void logTime()}>
                Log
              </button>
            </div>
          </Fold>
        )}

        <Fold id="help" title="Help from the team" attention={asks.some((a) => a.to === me || a.from === me)} hint={asks.length ? `${asks.length} open` : undefined}>
          <AskSection item={item} />
        </Fold>

        {item.source === 'SD' && (
          <Fold id="sdhist" title="Service Desk notes and history">
            <SdHistoryPanel item={item} />
          </Fold>
        )}

        <Fold id="history" title="History" hint={history.length ? `${history.length} change${history.length === 1 ? '' : 's'}` : undefined}>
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
        </Fold>
      </div>
      <TicketNeeds item={item} onHandoff={canEdit && item.column !== 'Done' ? () => setHanding(true) : undefined} />
    </Shell>
  );
}

function DrawerShell({ title, footer, onClose, children }: { title: ReactNode; footer?: ReactNode; onClose: () => void; children: ReactNode }) {
  return <Modal open drawer onClose={onClose} title={title} footer={footer}>{children}</Modal>;
}
