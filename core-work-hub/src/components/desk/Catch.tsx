// Catch it: new work plays on the desk with the same card and rules as Intake under Dispatcher basics (the grade
// form, the owner rule and the first reply are the same components and helpers; only the frame is the desk's).
// Nothing goes to a requester unless the person has read the words and pressed the button.
import { useMemo, useState } from 'react';
import { useHub } from '../../store/hub';
import { isOn } from '../../model/features';
import { rankEvents, useUi } from '../actions';
import { GradeForm, draftPriority, effectiveGrade, seededDraft, type Draft } from '../GradeForm';
import { FirstReplyBox, keepReply, useSendFirstReply } from '../Dispatch';
import { DEFAULT_CLOSE_STATUS, useProjectHandoff, useSd, useSdAssign, useSdStatus } from '../ServiceDesk';
import { NewSdTicketDialog } from '../NewTicket';
import { CopyOpen, useOnce } from '../player/sheets';
import { Modal, PriorityChip, toast } from '../ui';
import { SeenBefore } from '../Assist';
import { FixLine } from '../Fixes';
import { doneFixEvents } from '../../model/fixes';
import { firstReplyText } from '../../model/dispatch';
import { nextUpdateDate, owesFirstReply } from '../../model/dispatchComms';
import { computeScore, findPerson, fmtAge, fmtShortDate, rankedList, suggestOwner, suggestPriority, suggestedRankIndex } from '../../model/logic';
import { suggestedRows } from '../../views/BulkGrade';
import { doneMessage } from '../../model/player';
import { maskNumbers } from '../../model/csv';
import { BUCKET_LABEL, type InterruptKind, type WorkItem } from '../../model/types';

const first = (n?: string) => (n ?? '').split(' ')[0];

/** One new ticket on the desk: priority, owner, reason and first reply, then File it and get next. */
export function NewCard({ item, onMine }: { item: WorkItem; onMine?: (pin: string) => void }) {
  const { state, me, commit, grader, readOnly } = useHub();
  const sd = useSd();
  const sdAssign = useSdAssign();
  const handoff = useProjectHandoff();
  const sendReply = useSendFirstReply();
  const setSdStatus = useSdStatus();
  const { openItem } = useUi();
  const cfg = state.config;
  const canAct = grader && !readOnly;
  const sug = useMemo(() => suggestedRows(state).find((r) => r.item.id === item.id)?.s, [state, item.id]);
  const [mine, setDraft] = useState<Draft>();
  const draft = mine ?? seededDraft(item, sug);
  const [change, setChange] = useState(false);
  const [reply, setReply] = useState<string>();
  const [fixing, setFixing] = useState(false);
  const [fixText, setFixText] = useState(() => doneMessage(state, item, me));
  const [fixLine, setFixLine] = useState('');
  const [problem, setProblem] = useState('');
  const { busy, run } = useOnce();

  const suggestFor = (d: Draft) => (sug && d.impact === sug.impact && d.urgency === sug.urgency && d.effort === sug.effort ? sug.priority : suggestPriority(computeScore(d.impact, d.urgency, d.effort)));
  const score = computeScore(draft.impact, draft.urgency, draft.effort);
  const pri = draftPriority(draft);
  const ownerSug = suggestOwner(state, draft.system, item.id, { priority: pri, effort: draft.effort, bucket: draft.bucket });
  const sugOwner = ownerSug?.username ?? sug?.owner;
  const grade = effectiveGrade(draft, sugOwner);
  const owner = grade?.owner ?? (item.ownerFromSource ? item.owner : draft.ownerTouched ? draft.owner : sugOwner);
  const ownerMissing = !!grade && !grade.owner && !item.ownerFromSource;
  const wantsReply = item.source === 'SD' && !!item.source_id && owesFirstReply(state, item);
  const nextIso = nextUpdateDate(cfg, grade?.priority ?? pri);
  const replyText = reply ?? (wantsReply ? firstReplyText(state, item, { owner, next: nextIso, me }) : '');
  const ownerName = findPerson(cfg, owner)?.name ?? owner;
  const why = draft.ownerTouched && draft.owner ? 'You picked them' : item.ownerFromSource ? 'Assigned in Service Desk' : ownerSug?.reason.split(' · ')[0] ?? (sugOwner ? 'Suggested by workload' : '');
  const changed = draft.reasonNeeded && draft.suggested !== pri;

  /** The same steps Intake takes: grade, rank, To Do, the owner in Service Desk, then the reply the person just read. */
  const file = (withReply: boolean, then?: () => void) => run(async () => {
    setProblem('');
    if (!canAct) return;
    if (!grade) { setChange(true); setProblem(changed && !draft.reason?.trim() ? 'Add one line on why the priority differs. It is kept in the history.' : 'Pick a bucket and all three scores first.'); return; }
    if (ownerMissing) { setChange(true); setProblem('Pick an owner first. Nothing is filed without one.'); return; }
    if (withReply && wantsReply && !replyText.trim()) { setProblem('The reply is empty. Write it, or file without a reply.'); return; }
    const target = rankedList(state, grade.bucket);
    const idx = suggestedRankIndex(target, grade.priority, score);
    const { pre, key } = rankEvents(target, item, idx, grade.bucket);
    const ok = await commit([{ type: 'item.grade', item: item.id, data: grade }, ...pre, { type: 'item.move', item: item.id, data: { column: 'To Do', rankKey: key } }]);
    if (!ok) { setProblem('The hub couldn’t save that. Try again.'); return; }
    const sdr = grade.owner && !item.ownerFromSource ? await sdAssign(item, grade.owner) : 'skipped';
    const ho = await handoff(item, grade.bucket);
    let tail = ho === 'done' ? ` Closed #${item.source_id} in Service Desk as moved to project.` : ho !== 'skipped' ? ` Service Desk didn’t take the move to project: ${ho}` : '';
    if (sdr !== 'done' && sdr !== 'skipped') tail += ` Service Desk didn’t take the assignment: ${sdr}`;
    if (wantsReply) {
      const kept = { text: replyText.trim(), next: nextIso };
      if (!withReply) {
        if (reply !== undefined) keepReply(item.id, kept);
        tail += ' No reply was sent: it’s listed under First replies owed.';
      } else {
        const r = await sendReply(item, kept);
        if (r === 'sent') tail += ` ${first(item.requester) || 'The requester'} has the ticket number, the owner and the next update (${fmtShortDate(nextIso)}).`;
        else if (r === 'not-connected') tail += ' The reply isn’t on the ticket: you’re not connected to Service Desk. It’s kept under First replies owed, ready to copy.';
        else if (r !== 'busy') tail += ` Filed, but the reply didn’t go. Service Desk said: ${r.error}. It’s kept under First replies owed to send again.`;
      }
    }
    toast(`Filed for ${grade.owner === me ? 'you' : ownerName ?? 'the owner'}: ${BUCKET_LABEL[grade.bucket]} To Do at #${idx + 1}.${tail}`);
    then?.();
  });

  /** A known fix, or anything under 15 minutes: the closing note shows first, then it closes the way tickets always close. */
  const fix = () => run(async () => {
    setProblem('');
    if (item.source !== 'SD') {
      if (await commit([{ type: 'item.move', item: item.id, data: { column: 'Done', reason: 'Fixed by the dispatcher' } }, ...doneFixEvents(state.config, item.id, { line: fixLine })])) toast('Closed by you. Nobody else was interrupted.');
      else setProblem('The hub couldn’t save that. Try again.');
      return;
    }
    if (!fixText.trim()) { setProblem('The closing note is empty.'); return; }
    const r = await setSdStatus(item, DEFAULT_CLOSE_STATUS, fixText);
    if (r === 'done') {
      // The team's own line on what fixed it (Remember the fix): saved only once the close went through.
      const fx = doneFixEvents(state.config, item.id, { line: fixLine });
      if (fx.length) await commit(fx);
      toast(`Closed #${item.source_id} with your note. Nobody else was interrupted.`);
      return;
    }
    setProblem(r === 'skipped' ? 'You’re not connected to Service Desk on this PC, so the ticket is still open. Copy the note and close it on the ticket.' : `Service Desk didn’t close it: ${r}. The ticket is still here.`);
  });

  return (
    <div className="dk-card" data-testid="dk-new" data-item={item.id}>
      <p className="pl-eyebrow">{pri === 'P1' ? 'Urgent, just came in' : 'Just came in'}</p>
      <h2 className="pl-title" data-testid="dk-title">{item.title}</h2>
      <p className="pl-meta">{[item.source === 'SD' && item.source_id ? `Ticket #${item.source_id}` : item.source === 'Wrike' ? 'Wrike' : 'Hub item', item.requester && `from ${item.requester}`, item.department, (fmtAge(item.created) === 'today' ? 'came in today' : `came in ${fmtAge(item.created)} ago`)].filter(Boolean).join(' · ')}</p>
      {item.description && <p className="dk-quote" title={item.description}>{item.description}</p>}

      <div className="dk-paper">
        {!fixing && (
          <>
            <dl className="dk-rows">
              <div>
                <dt>Priority</dt>
                <dd data-testid="dk-pri"><PriorityChip p={pri} /> <span className="small muted">{changed ? `You changed this. It was ${draft.suggested}` : score !== undefined ? `Impact ${draft.impact} × urgency ${draft.urgency} ÷ effort ${draft.effort}` : 'Not scored yet'}</span></dd>
              </div>
              <div>
                <dt>Goes to</dt>
                <dd data-testid="dk-owner"><strong>{ownerName ?? 'Nobody yet'}</strong> <span className="small muted">{owner ? why : 'Pick an owner'}</span></dd>
              </div>
            </dl>
            {change && (
              <GradeForm item={item} draft={draft} onChange={setDraft} disabled={!canAct} compact fallbackOwner={sug?.owner} suggestFor={suggestFor} />
            )}
            {isOn(state.config, 'fixes') && <SeenBefore item={item} compact />}
            {wantsReply && <FirstReplyBox item={item} text={replyText} onChange={setReply} next={nextIso} connected={sd.canWrite(item)} disabled={!canAct || busy} />}
          </>
        )}
        {fixing && (
          <div className="dk-fix" data-testid="dk-fix">
            <label className="field">
              <span><strong>The closing note</strong> <span className="small muted">{item.source === 'SD' ? `goes on #${item.source_id} as you, then the ticket closes` : 'this one isn’t in Service Desk, so nothing is sent'}</span></span>
              {item.source === 'SD' && <textarea className="input" rows={3} value={fixText} onChange={(e) => setFixText(e.target.value)} aria-label="Closing note" data-testid="dk-fix-note" />}
            </label>
            <FixLine value={fixLine} onChange={setFixLine} />
          </div>
        )}
        {problem && <p className="dk-problem" role="alert" data-testid="dk-reason">{problem}</p>}
        {problem && fixing && <CopyOpen text={fixText} item={item} />}
      </div>

      {!canAct && <p className="pl-meta">{readOnly ? 'Read-only view.' : 'Filing is for whoever is on support.'}</p>}
      {!fixing ? (
        <div className="pl-row end dk-acts">
          <button type="button" className="pl-btn quiet" onClick={() => openItem(item.id)}>Open the ticket</button>
          <button type="button" className="pl-btn" disabled={!canAct || busy} onClick={() => setFixing(true)} data-testid="dk-fixed">I fixed it myself</button>
          <button type="button" className="pl-btn" aria-expanded={change} onClick={() => setChange(!change)} data-testid="dk-change">{change ? 'Done changing' : 'Change owner'}</button>
          {wantsReply && <button type="button" className="pl-btn quiet" disabled={!canAct || busy || !grade || ownerMissing} onClick={() => void file(false)} data-testid="dk-file-plain">File without a reply</button>}
          <button type="button" className="pl-btn is-main" disabled={!canAct || busy || (wantsReply && !replyText.trim())} onClick={() => void file(true)} data-testid="dk-file">{busy ? 'Filing…' : 'File it and get next'}</button>
        </div>
      ) : (
        <div className="pl-row end dk-acts">
          <button type="button" className="pl-btn quiet" onClick={() => { setFixing(false); setProblem(''); }}>Back</button>
          {onMine && <button type="button" className="pl-btn" disabled={!canAct || busy} title="Needs a few minutes? It’s filed for you and comes up in your own work." onClick={() => { const d = { ...draft, owner: me, ownerTouched: true }; setDraft(d); setFixing(false); toast('It’s set to go to you. Press File it and it comes up in your own work.'); }} data-testid="dk-take">It needs a few minutes: give it to me</button>}
          <button type="button" className="pl-btn is-main" disabled={!canAct || busy} onClick={() => void fix()} data-testid="dk-fix-send">{busy ? 'Waiting for Service Desk…' : 'Close it and get next'}</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Add one

const VIA: { key: string; label: string; kind: InterruptKind }[] = [
  { key: 'teams', label: 'Teams message', kind: 'teams' },
  { key: 'email', label: 'Email', kind: 'email' },
  { key: 'phone', label: 'Phone call', kind: 'phone' },
  { key: 'walkup', label: 'Walk-up', kind: 'walkup' },
  { key: 'vendor', label: 'Vendor request', kind: 'email' },
];

/**
 * Add one: something that didn't come through Service Desk. Paste it, say where it came from and who asked, and the
 * existing new-ticket form opens filled in. The pasted words stay on this screen: the hub saves nothing from here.
 */
export function AddOne({ onClose }: { onClose: () => void }) {
  const { commit } = useHub();
  const sd = useSd();
  const { openNew } = useUi();
  const [text, setText] = useState('');
  const [via, setVia] = useState('teams');
  const [who, setWho] = useState('');
  const [form, setForm] = useState(false);
  const { busy, run } = useOnce();
  const v = VIA.find((x) => x.key === via)!;
  const canCreate = sd.ready && !!sd.api?.create;
  const subject = maskNumbers(text.trim().split(/\r?\n/)[0] ?? '').replace(/\s+/g, ' ').slice(0, 90);

  const handled = () => run(async () => {
    const id = `i-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (await commit([{ type: 'interrupt.log', data: { kind: v.kind, id } }])) { toast('Counted as an interruption. No ticket was made.'); onClose(); }
  });
  const open = () => {
    if (canCreate) { setForm(true); return; }
    // Without Service Desk on this PC the hub's own form opens with the subject only, so only the subject line (masked, and only once the form is saved) is kept by the hub.
    openNew(undefined, { title: subject });
    toast('You’re not connected to Service Desk here, so the hub’s own form opened with the subject only.');
    onClose();
  };

  if (form) return <NewSdTicketDialog initialTitle={subject} seed={{ requester: who.trim(), description: `${text.trim()}\n\nCame in by: ${v.label.toLowerCase()}${who.trim() ? `, from ${who.trim()}` : ''}` }} onClose={onClose} onBack={() => setForm(false)} />;
  return (
    <Modal
      open
      onClose={onClose}
      title="What came in?"
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy} onClick={() => void handled()} title="Under 15 minutes and finished: it only adds to the interruption count" data-testid="dk-handled">Handled, no ticket</button>
          <button className="btn primary" disabled={!text.trim() || !who.trim()} onClick={open} data-testid="dk-add-open">Open the ticket form</button>
        </>
      }
    >
      <div className="stack dk-add" data-testid="dk-add">
        <label className="field"><span>Paste it or type a line</span>
          <textarea className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={20000} autoFocus data-testid="dk-add-text" />
        </label>
        <div className="field"><span id="dk-via">Where from</span>
          <div className="seg dk-via" role="radiogroup" aria-labelledby="dk-via">
            {VIA.map((x) => <button key={x.key} type="button" role="radio" aria-checked={via === x.key} onClick={() => setVia(x.key)}>{x.label}</button>)}
          </div>
        </div>
        <label className="field"><span>Who asked</span>
          <input className="input" value={who} onChange={(e) => setWho(e.target.value)} placeholder="Name, as in Service Desk" maxLength={100} data-testid="dk-add-who" />
        </label>
        <p className="small muted">The ticket form opens filled in, and nothing is made until you save it there. If it took under 15 minutes and it’s finished, “Handled, no ticket” only adds to the interruption count.</p>
      </div>
    </Modal>
  );
}
