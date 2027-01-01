import { useEffect, useMemo, useRef, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useHub } from '../store/hub';
import { useUi, rankEvents } from '../components/actions';
import { useNav } from '../nav';
import { DuplicateNote, OutageBanner, SeenBefore } from '../components/Assist';
import { FocusChip } from '../components/Wellbeing';
import { GradeForm, effectiveGrade, seededDraft, withReasonCheck, type Draft } from '../components/GradeForm';
import { FirstRepliesOwed, FirstReplyBox, keepReply, useSendFirstReply } from '../components/Dispatch';
import { dispatchOn, firstReplyText } from '../model/dispatch';
import { nextUpdateDate, owesFirstReply } from '../model/dispatchComms';
import { suggestedRows, useGradeMany } from './BulkGrade';
import { SdStatusDialog, useProjectHandoff, useSd, useSdAssign, wrikeHome } from '../components/ServiceDesk';
import { IntakeSourceSwitch, INTAKE_SOURCE_LABEL, intakeSourceMatch, readIntakeSource, type IntakeSource } from '../components/IntakeSource';
import { Avatar, BucketDot, Icon, PriorityChip, SourceBadge, openLink, toast } from '../components/ui';
import { analysts, computeScore, doingFor, findPerson, fmtAge, fmtShortDate, isOverdue, personWipLimit, rankedList, suggestOwner, suggestPriority, suggestedRankIndex } from '../model/logic';
import { BUCKETS, BUCKET_LABEL, PRIORITIES, type Bucket, type Priority, type WorkItem } from '../model/types';

export function CapacityStrip() {
  const { state } = useHub();
  return (
    <div className="capacity" aria-label="Doing slots against WIP limits">
      {analysts(state.config).map((p) => {
        const n = doingFor(state, p.username).length;
        const lim = personWipLimit(state.config, p.username);
        const slots = Math.max(lim, n);
        return (
          <div className="cap" key={p.username} title={`${p.name}: ${n} in Doing, limit ${lim}`}>
            <Avatar user={p.username} config={state.config} />
            {p.name}
            <FocusChip user={p.username} />
            <span className="slots" aria-label={`${n} of ${lim}`}>
              {Array.from({ length: slots }, (_, i) => (
                <span key={i} className={`slot ${i < n ? (i >= lim ? 'over' : 'full') : ''}`} />
              ))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function RankRow({ item, disabled }: { item: WorkItem; disabled: boolean }) {
  const { state } = useHub();
  const { openItem } = useUi();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled });
  const overdue = isOverdue(item);
  return (
    <li ref={setNodeRef} className="r-item" style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}>
      {!disabled && (
        <button ref={setActivatorNodeRef} className="handle" aria-label={`Drag to re-rank ${item.title}`} {...attributes} {...listeners}>
          <Icon name="grip" />
        </button>
      )}
      <span className="num">{item.rank}</span>
      <div className="grow" style={{ minWidth: 0 }}>
        <button className="t" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => openItem(item.id)}>
          {item.title}
        </button>
        <div className="row small muted" style={{ gap: 6, marginTop: 2 }}>
          <PriorityChip p={item.priority} />
          <SourceBadge item={item} />
          {item.score !== undefined && <span>score {item.score}</span>}
          {item.next_update_due && <span className={overdue ? 'danger-text' : ''}>{overdue ? 'Overdue ' : 'Update '}{fmtShortDate(item.next_update_due)}</span>}
        </div>
      </div>
      <Avatar user={item.owner} config={state.config} />
    </li>
  );
}

export function Triage() {
  const { state, grader, readOnly, commit, me } = useHub();
  // Dispatcher basics (Settings → Features): the first reply on the card, an owner on everything, a reason for an override.
  const dsp = dispatchOn(state.config);
  const { openItem } = useUi();
  const { go } = useNav();
  const allQueue = useMemo(
    () => [...state.items.values()].filter((i) => i.column === 'Intake' && !i.stale).sort((a, b) => a.created.localeCompare(b.created)),
    [state.items],
  );
  // Service Desk / Wrike switch (remembered on this computer). Hub-made items count with Service Desk.
  const [srcFilter, setSrcFilterState] = useState<IntakeSource>(() => readIntakeSource());
  const setSrcFilter = (v: IntakeSource) => { setSrcFilterState(v); try { localStorage.setItem('cwh.intake.src', v); } catch { /* ignore */ } };
  const queue = useMemo(() => allQueue.filter((i) => intakeSourceMatch(srcFilter, i)), [allQueue, srcFilter]);
  const srcCount = (v: IntakeSource) => allQueue.filter((i) => intakeSourceMatch(v, i)).length;
  const [selId, setSelId] = useState<string | undefined>(queue[0]?.id);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [listBucket, setListBucket] = useState<Bucket>('Support');
  const [listCol, setListCol] = useState<'To Do' | 'Ready'>('To Do');
  const sel = selId ? state.items.get(selId) : undefined;
  // The same suggested grade and owner Grade in bulk shows, so a ticket can be sent as it arrives.
  const suggested = useMemo(() => new Map(suggestedRows(state).map((r) => [r.item.id, r.s])), [state]);
  const selSug = sel ? suggested.get(sel.id) : undefined;
  const draft = sel ? drafts[sel.id] ?? seededDraft(sel, selSug) : undefined;
  const untouched = !!sel && !!selSug && !drafts[sel.id];
  const setDraft = (d: Draft) => sel && setDrafts((x) => ({ ...x, [sel.id]: d }));
  // The priority the hub suggests for a draft: the suggestion's own while its numbers stand, otherwise what the score gives.
  const suggestFor = (d: Draft) => (selSug && d.impact === selSug.impact && d.urgency === selSug.urgency && d.effort === selSug.effort ? selSug.priority : suggestPriority(computeScore(d.impact, d.urgency, d.effort)));
  const canAct = grader && !readOnly;
  const selRef = useRef<HTMLLIElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const spacerRef = useRef<HTMLLIElement>(null);
  const mounted = useRef(false);
  const gradeMany = useGradeMany();
  const [busy, setBusy] = useState(false);
  const sdAssign = useSdAssign();
  const handoff = useProjectHandoff();
  const sd = useSd();
  const [closing, setClosing] = useState(false);
  // First replies as people changed them, by ticket. Untouched, the reply follows the owner and the priority.
  const [replies, setReplies] = useState<Record<string, string>>({});
  const sendReply = useSendFirstReply();
  const filing = useRef(false);
  const [filingNow, setFilingNow] = useState(false);

  // Keep a valid selection as items leave the queue.
  useEffect(() => {
    if (!sel || sel.column !== 'Intake') setSelId(queue[0]?.id);
  }, [queue, sel]);
  useEffect(() => {
    if (draft?.bucket) setListBucket(draft.bucket);
  }, [draft?.bucket]);
  // Bring the selected ticket to the top of the queue list when the selection changes. Not on arrival: the page opens at the top.
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    const li = selRef.current;
    const ul = listRef.current;
    if (!li || !ul) return;
    // Narrow screens: the page scrolls. (Never return scrollIntoView's result: newer browsers hand back a promise, and an effect must not.)
    if (getComputedStyle(ul).overflowY === 'visible') { li.scrollIntoView({ block: 'nearest' }); return; }
    // Room below the last tickets, so any of them can sit at the top of the list with its whole card showing.
    const spacer = spacerRef.current;
    if (spacer) {
      spacer.style.height = '0px';
      const need = li.offsetTop - 8 + ul.clientHeight - ul.scrollHeight;
      if (need > 0) spacer.style.height = `${need}px`;
    }
    ul.scrollTop = li.offsetTop - 8;
  }, [selId]);

  const list = rankedList(state, listBucket, listCol);
  const score = draft ? computeScore(draft.impact, draft.urgency, draft.effort) : undefined;
  const pri: Priority | undefined = draft ? (draft.priorityTouched ? draft.priority : suggestPriority(score) ?? draft.priority) : undefined;
  const sugOwner = draft ? suggestOwner(state, draft.system, sel?.id, { priority: pri, effort: draft.effort, bucket: draft.bucket })?.username ?? selSug?.owner : undefined;
  const grade = draft ? effectiveGrade(draft, sugOwner) : undefined;
  const insertAt = grade && grade.bucket === listBucket && listCol === 'To Do' ? suggestedRankIndex(list, grade.priority, score) : undefined;

  // The first reply for the selected ticket: only a Service Desk ticket whose requester hasn't heard from us yet.
  const wantsReply = dsp && !!sel && sel.source === 'SD' && !!sel.source_id && owesFirstReply(state, sel);
  const ownerMissing = dsp && !!sel && !!grade && !grade.owner && !sel.ownerFromSource;
  const nextIso = nextUpdateDate(state.config, grade?.priority ?? pri);
  const replyTemplate = wantsReply && sel ? firstReplyText(state, sel, { owner: grade?.owner ?? (sel.ownerFromSource ? sel.owner : sugOwner), next: nextIso, me }) : '';
  const replyText = sel ? replies[sel.id] ?? replyTemplate : '';

  const send = async (withReply = false) => {
    if (!sel || !canAct) return;
    if (dsp && filing.current) return; // a second press while the first is still filing does nothing
    if (!grade) return toast(dsp && draft?.reasonNeeded && !draft.reason?.trim() ? 'Add one line on why the priority differs. It is kept in the history.' : 'Pick a bucket and all three scores first.');
    if (ownerMissing) return toast('Pick an owner first. Nothing is filed without one.');
    if (withReply && !replyText.trim()) return toast('The reply is empty. Write it, or file without a reply.');
    if (dsp) { filing.current = true; setFilingNow(true); }
    try { await fileIt(sel, grade, withReply); } finally { filing.current = false; setFilingNow(false); }
  };
  const fileIt = async (sel: WorkItem, grade: NonNullable<ReturnType<typeof effectiveGrade>>, withReply: boolean) => {
    const target = rankedList(state, grade.bucket);
    const idx = suggestedRankIndex(target, grade.priority, score);
    const { pre, key } = rankEvents(target, sel, idx, grade.bucket);
    const i = queue.findIndex((q) => q.id === sel.id);
    const ok = await commit([{ type: 'item.grade', item: sel.id, data: grade }, ...pre, { type: 'item.move', item: sel.id, data: { column: 'To Do', rankKey: key } }]);
    if (ok) {
      setSelId(queue[i + 1]?.id ?? queue[i - 1]?.id);
      // Grading with an owner assigns the ticket in Service Desk too (as me), when it has no technician there yet.
      const sdr = grade.owner && !sel.ownerFromSource ? await sdAssign(sel, grade.owner) : 'skipped';
      const who = findPerson(state.config, grade.owner)?.name ?? grade.owner;
      // A project leaves Service Desk: closed there as moved to project; the sync makes it a Wrike project.
      const ho = await handoff(sel, grade.bucket);
      let tail = ho === 'done' ? ` Closed #${sel.source_id} in Service Desk as moved to project; the next sync makes it a Wrike project in ${wrikeHome(state)}.` : ho !== 'skipped' ? ` Service Desk didn’t take the move to project: ${ho}` : '';
      // Dispatcher basics: the reply the person just read goes on the ticket as them. The ticket is filed either way.
      if (wantsReply) {
        const kept = { text: replyText.trim(), next: nextIso };
        if (!withReply) {
          if (replies[sel.id] !== undefined) keepReply(sel.id, kept);
          tail += ' No reply was sent: it’s listed under First replies owed.';
        } else {
          const r = await sendReply(sel, kept);
          if (r === 'sent') tail += ` ${sel.requester?.split(/[\s,@]/)[0] || 'The requester'} has the ticket number, the owner and the next update (${fmtShortDate(nextIso)}).`;
          else if (r === 'not-connected') tail += ' The reply isn’t on the ticket: you’re not connected to Service Desk. It’s kept under First replies owed, ready to copy.';
          else if (r !== 'busy') tail += ` Filed, but the reply didn’t go. Service Desk said: ${r.error}. It’s kept under First replies owed to send again.`;
        }
        setReplies((x) => { const { [sel.id]: _gone, ...rest } = x; return rest; });
      }
      if (sdr === 'done') toast(`Sent to ${BUCKET_LABEL[grade.bucket]} To Do at #${idx + 1} and assigned to ${who} in Service Desk (#${sel.source_id}).${tail}`);
      else if (sdr !== 'skipped') toast(`Sent to ${BUCKET_LABEL[grade.bucket]} To Do at #${idx + 1}, but Service Desk didn’t take the assignment: ${sdr}${tail}`);
      else toast(`Sent to ${BUCKET_LABEL[grade.bucket]} To Do at #${idx + 1}.${tail}`);
    }
  };
  // Everything waiting (as filtered), graded and assigned as suggested in one go. A ticket changed here keeps the change.
  const waiting = queue.filter((i) => suggested.has(i.id));
  const gradeAll = async () => {
    if (!canAct || !waiting.length || busy) return;
    const rows = waiting.map((item) => {
      const s = suggested.get(item.id)!;
      const d = drafts[item.id];
      return { item, grade: (d && effectiveGrade(d, s.owner)) || s };
    });
    const owing = dsp ? rows.filter((r) => owesFirstReply(state, r.item)).length : 0;
    const toSd = rows.filter((r) => r.grade.owner && r.item.source === 'SD' && !r.item.ownerFromSource).length;
    const n = rows.length;
    if (!window.confirm(`Grade ${n === 1 ? 'this ticket' : `all ${n} waiting tickets`} into To Do with the suggested grade and owner?${toSd && sd.ready ? ` ${toSd} will get that owner as technician in Service Desk too.` : ''}${dsp ? ` Nothing is sent to requesters.${owing ? ` ${owing} will still owe a first reply, and ${owing === 1 ? 'it is' : 'they are'} listed here afterwards.` : ''}` : ''}`)) return;
    setBusy(true);
    if (await gradeMany(rows)) setDrafts({});
    setBusy(false);
  };
  const reply = async () => {
    if (!sel) return;
    const isEmail = sel.requester && /@/.test(sel.requester);
    if (sel.source_url) openLink(sel.source_url);
    else if (isEmail) window.location.href = `mailto:${sel.requester}?subject=${encodeURIComponent(sel.title)}`;
    else return toast('No link or email for the requester on this item.');
    await commit([{ type: 'item.reply', item: sel.id, data: { via: sel.source_url ? (sel.source === 'SD' ? 'Service Desk' : sel.source) : 'email' } }]);
  };
  const openSource = () => {
    if (sel?.source_url) openLink(sel.source_url);
    else toast('No link for this item.');
  };
  const close = async () => {
    if (!sel) return;
    // Tickets close in Service Desk; the card follows on the next sync.
    if (sel.source === 'SD') {
      if (sd.canWrite(sel)) return setClosing(true);
      openSource();
      return toast(`Close #${sel.source_id} in Service Desk; the card moves to Done on the next sync.`);
    }
    if (await commit([{ type: 'item.move', item: sel.id, data: { column: 'Done', reason: 'Closed from triage' } }])) toast('Moved to Done.');
  };


  // Standup shortcuts: J/K move, 1–4 priority, Enter sends.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      const i = queue.findIndex((q) => q.id === selId);
      if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        setSelId(queue[Math.min(queue.length - 1, i + 1)]?.id);
      } else if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        setSelId(queue[Math.max(0, i - 1)]?.id);
      } else if (['1', '2', '3', '4'].includes(e.key) && draft && canAct) {
        e.preventDefault();
        if (sel) setDraft(withReasonCheck(state.config, sel, { ...draft, priority: PRIORITIES[Number(e.key) - 1], priorityTouched: true }, suggestFor));
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        openSource();
      } else if (e.key === 'Enter' && t.tagName !== 'BUTTON' && t.tagName !== 'A') {
        // With a first reply on the card, filing is a deliberate press on a button: Enter alone sends nothing.
        if (wantsReply) return;
        e.preventDefault();
        void send();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onRankEnd = async (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const item = state.items.get(String(e.active.id));
    const to = list.findIndex((i) => i.id === e.over!.id);
    if (!item || to < 0) return;
    const { pre, key } = rankEvents(list, item, to, listBucket, listCol);
    await commit([...pre, { type: 'item.rank', item: item.id, data: { rankKey: key } }]);
  };

  return (
    <div className="page intake-page">
      {sel?.source === 'SD' && <SdStatusDialog item={sel} open={closing} onClose={() => setClosing(false)} initial="Closed" title={`Close #${sel.source_id} in Service Desk`} />}
      <div className="page-head">
        <h1 title="Grade what came in, then drag To Do into rank order. No ties.">Intake</h1>
        {queue.length > 3 && <button className="btn" onClick={() => go('bulkgrade')} title="Check and change every suggestion in one table first">Grade in bulk ({queue.length})</button>}
        <div className="topbar-actions small muted" aria-label="Keyboard shortcuts">
          <span><span className="kbd">J</span>/<span className="kbd">K</span> move</span>
          <span><span className="kbd">1</span>–<span className="kbd">4</span> priority</span>
          {!wantsReply && <span><span className="kbd">Enter</span> send</span>}
          <span><span className="kbd">O</span> open in SD</span>
        </div>
      </div>
      {!canAct && <div className="banner info">{readOnly ? 'Read-only view.' : 'Grading and ranking happen in standup on Nick’s screen. You can review the queue here.'}</div>}
      <OutageBanner />
      {dsp && canAct && <FirstRepliesOwed />}

      <div className="triage">
        <section className="panel" aria-labelledby="q-h">
          <div className="panel-head q-head">
            <h2 id="q-h" className="sr-only">Intake queue</h2>
            <IntakeSourceSwitch value={srcFilter} onChange={setSrcFilter} count={srcCount} />
            <span className="grow" />
            {canAct && waiting.length > 1 && (
              <button className="btn primary" data-testid="grade-all" disabled={busy} onClick={() => void gradeAll()} title="Grades and assigns every waiting ticket as suggested. You confirm first.">
                <Icon name="check" size={16} /> {busy ? 'Grading…' : `Grade all ${waiting.length} as suggested`}
              </button>
            )}
          </div>
          <ul ref={listRef} className="queue" role="listbox" aria-label="Intake items" aria-activedescendant={selId ? `q-${selId}` : undefined}>
            {queue.length === 0 && <li className="muted" style={{ padding: 24, textAlign: 'center' }}>{allQueue.length ? `Nothing from ${INTAKE_SOURCE_LABEL[srcFilter]} waiting. ${allQueue.length} in the other.` : 'Intake is empty. Nice.'}</li>}
            {queue.map((it) => {
              const isSel = it.id === selId;
              return (
                <li key={it.id} id={`q-${it.id}`} ref={isSel ? selRef : undefined} className={`q-item ${isSel ? 'sel' : ''}`} role="option" aria-selected={isSel}>
                  <button className="q-btn" onClick={() => setSelId(it.id)} aria-expanded={isSel}>
                    <BucketDot b={(drafts[it.id]?.bucket ?? it.bucket) as Bucket | undefined} />
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span style={{ fontWeight: 700, display: 'block' }}>{it.title}</span>
                      <span className="row small muted" style={{ gap: 6 }}>
                        <SourceBadge item={it} />
                        {it.source === 'Wrike' && it.source_space && <span className="chip" title="Wrike space it was created in">{it.source_space}</span>}
                        {it.source_status && <span className="chip src q-status" title="Status in the source system">{it.source_status}</span>}
                        {it.requester && <span>{it.requester}</span>}
                        <span>· {fmtAge(it.created)}</span>
                      </span>
                    </span>
                    <PriorityChip p={it.priority} />
                  </button>
                  {isSel && draft && (
                    <div className="q-body stack">
                      <div className="q-facts small">
                        <span><span className="muted">Status</span> <strong>{it.source_status || '—'}</strong></span>
                        {(it.source_owner || it.owner) && <span><span className="muted">{it.ownerFromSource || !it.owner ? 'Technician' : 'Owner'}</span> <strong>{findPerson(state.config, it.owner)?.name ?? it.source_owner}</strong></span>}
                        <span><span className="muted">Opened</span> <strong>{new Date(it.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</strong> ({fmtAge(it.created)})</span>
                        {it.due_by && <span><span className="muted">Due by</span> <strong>{fmtShortDate(it.due_by.slice(0, 10))}</strong></span>}
                        {it.department && <span><span className="muted">Department</span> <strong>{it.department}</strong></span>}
                        <button className="btn sm" onClick={() => openItem(it.id)}><Icon name="more" size={16} /> Open details</button>
                      </div>
                      <DuplicateNote item={it} />
                      <SeenBefore item={it} compact />
                      {it.description && <p className="small q-desc" title={it.description}>{it.description}</p>}
                      <GradeForm
                        item={it}
                        draft={draft}
                        onChange={setDraft}
                        disabled={!canAct}
                        compact
                        fallbackOwner={selSug?.owner}
                        suggestFor={dsp ? suggestFor : undefined}
                        note={untouched ? <span className="small muted grade-sug" title={`Suggested from: ${selSug?.why.join(' · ') || 'no strong signals, so defaults'}. Change anything before you send.`}>Suggested</span> : undefined}
                        action={
                          <div className="q-send">
                            {!wantsReply && (
                              <button className="btn primary" onClick={() => void send()} disabled={!canAct || !grade || ownerMissing}>
                                Send to To Do{grade ? ` · #${(grade.bucket === listBucket ? insertAt ?? list.length : suggestedRankIndex(rankedList(state, grade.bucket), grade.priority, score)) + 1} in ${BUCKET_LABEL[grade.bucket]}` : ''}
                              </button>
                            )}
                            <details className="q-more">
                              <summary className="btn" aria-label="More actions" title="More actions"><Icon name="more" size={16} /></summary>
                              <div className="menu">
                                {it.source_url && (
                                  <a className="btn ghost" href={it.source_url} target="_blank" rel="noreferrer">
                                    Open in {it.source === 'SD' ? 'Service Desk' : it.source} <Icon name="link" size={16} />
                                  </a>
                                )}
                                <button onClick={reply} disabled={readOnly}>Reply to requester</button>
                                <button className="danger-text" onClick={close} disabled={!canAct}>{it.source === 'SD' ? 'Close in Service Desk' : 'Close'}</button>
                              </div>
                            </details>
                          </div>
                        }
                      />
                      {ownerMissing && <p className="small dq-hint dq-need" role="status">Pick an owner. Nothing is filed without one.</p>}
                      {wantsReply && (
                        <>
                          <FirstReplyBox item={it} text={replyText} onChange={(t) => setReplies((x) => ({ ...x, [it.id]: t }))} next={nextIso} connected={sd.canWrite(it)} disabled={!canAct || filingNow} />
                          <div className="dq-acts">
                            <button className="btn primary" data-testid="file-reply" onClick={() => void send(true)} disabled={!canAct || !grade || ownerMissing || filingNow || !replyText.trim()} title={grade ? `Files it to ${BUCKET_LABEL[grade.bucket]} To Do at #${suggestedRankIndex(rankedList(state, grade.bucket), grade.priority, score) + 1}, then ${sd.canWrite(it) ? 'posts this reply on the ticket as you' : 'keeps this reply ready to copy'}` : undefined}>
                              <Icon name="check" size={16} /> {filingNow ? 'Filing…' : 'File it and get next'}
                            </button>
                            <button className="btn ghost" data-testid="file-plain" onClick={() => void send(false)} disabled={!canAct || !grade || ownerMissing || filingNow}>File without a reply</button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
            <li ref={spacerRef} className="q-spacer" role="presentation" aria-hidden />
          </ul>
        </section>

        <div className="stack triage-side">
        <CapacityStrip />
        <section className="panel" aria-labelledby="r-h">
          <div className="panel-head">
            <h2 id="r-h" className="grow">Ranked</h2>
            <div className="seg" role="group" aria-label="List">
              {(['To Do', 'Ready'] as const).map((c) => (
                <button key={c} aria-pressed={listCol === c} onClick={() => setListCol(c)}>
                  {c === 'Ready' ? 'Ready to pick up' : c}
                </button>
              ))}
            </div>
            <div className="seg" role="group" aria-label="Bucket">
              {BUCKETS.map((b) => (
                <button key={b} aria-pressed={listBucket === b} onClick={() => setListBucket(b)}>
                  <span className={`dot ${b}`} />
                  {BUCKET_LABEL[b]}
                </button>
              ))}
            </div>
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onRankEnd}>
            <SortableContext items={list.map((i) => i.id)} strategy={verticalListSortingStrategy}>
              <ol className="ranked" aria-label={`${BUCKET_LABEL[listBucket]} ${listCol} in rank order`}>
                {list.map((it, n) => (
                  <RankFragment key={it.id} showNew={insertAt === n} sel={sel} rank={n + 1}>
                    <RankRow item={it} disabled={!canAct} />
                  </RankFragment>
                ))}
                {insertAt === list.length && sel && <NewRow sel={sel} rank={list.length + 1} />}
                {list.length === 0 && insertAt === undefined && <li className="muted" style={{ padding: 24, textAlign: 'center' }}>Nothing in {BUCKET_LABEL[listBucket]} {listCol === 'Ready' ? 'Ready to pick up' : 'To Do'} yet.</li>}
              </ol>
            </SortableContext>
          </DndContext>
        </section>
        </div>
      </div>
    </div>
  );
}

function NewRow({ sel, rank }: { sel: WorkItem; rank: number }) {
  return (
    <li className="r-item new" aria-label={`Preview: ${sel.title} would land at rank ${rank}`}>
      <span className="handle" aria-hidden />
      <span className="num">{rank}</span>
      <span className="t grow">{sel.title}</span>
      <span className="chip src">New</span>
    </li>
  );
}
function RankFragment({ showNew, sel, rank, children }: { showNew: boolean; sel?: WorkItem; rank: number; children: React.ReactNode }) {
  return (
    <>
      {showNew && sel && <NewRow sel={sel} rank={rank} />}
      {children}
    </>
  );
}
