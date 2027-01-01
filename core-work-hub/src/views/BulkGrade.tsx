// Grade in bulk: every ticket waiting in Intake with a suggested grade. Review, adjust any row, then grade the
// selected ones at once; they land in their bucket's To Do list in priority order.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { useUi } from '../components/actions';
import { useProjectHandoff, useSdAssign } from '../components/ServiceDesk';
import { IntakeSourceSwitch, intakeSourceMatch, readIntakeSource, type IntakeSource } from '../components/IntakeSource';
import { Icon, PriorityChip, SourceBadge, toast } from '../components/ui';
import { bulkCandidates, type Suggestion } from '../model/bulkgrade';
import { planAssignments, unassignedQueue } from '../model/assign';
import { assignable, computeScore, fmtAge, rankedList, suggestPriority, suggestedRankIndex } from '../model/logic';
import { FirstRepliesOwed } from '../components/Dispatch';
import { dispatchOn } from '../model/dispatch';
import { owesFirstReply } from '../model/dispatchComms';
import { BUCKETS, type Bucket, type Grade, type HubState, type NewEvent, type Priority, type WorkItem } from '../model/types';

type Row = Grade & { priorityTouched?: boolean };
const NUMS = [1, 2, 3, 4, 5];
const PRI: Priority[] = ['P1', 'P2', 'P3', 'P4'];

/** Every ticket waiting in Intake with its suggested grade. A ticket nobody owns gets the owner the Assign page recommends. */
export function suggestedRows(state: HubState): { item: WorkItem; s: Suggestion }[] {
  const cands = bulkCandidates(state);
  if (cands.every(({ item, s }) => s.owner || item.ownerFromSource)) return cands;
  const plan = planAssignments(state, unassignedQueue(state));
  return cands.map((c) => (c.s.owner || c.item.ownerFromSource ? c : { item: c.item, s: { ...c.s, owner: plan.get(c.item.id)?.username } }));
}

/** Grade many tickets at once into To Do, in priority order. Owners are assigned in Service Desk too. Returns true when saved. */
export function useGradeMany() {
  const { state, commit } = useHub();
  const sdAssign = useSdAssign();
  const handoff = useProjectHandoff();
  return async (all: { item: WorkItem; grade: Grade }[]): Promise<boolean> => {
    // Dispatcher basics: nothing is filed without an owner. Those stay in Intake, and the message says so.
    const dsp = dispatchOn(state.config);
    const rows = dsp ? all.filter((r) => r.grade.owner || r.item.ownerFromSource) : all;
    const noOwner = all.length - rows.length;
    if (!rows.length) {
      if (noOwner) toast(`${noOwner === 1 ? 'That ticket has' : `Those ${noOwner} tickets have`} no owner yet. Pick one first: nothing is filed without an owner.`);
      return false;
    }
    // Grading in bulk sends nothing to requesters. These still owe a first reply afterwards.
    const owing = dsp ? rows.filter((r) => owesFirstReply(state, r.item)).length : 0;
    // Rank: start from each bucket's To Do list as it is, and place each new item where its priority and score put it.
    const lists = new Map<Bucket, WorkItem[]>();
    for (const b of BUCKETS) lists.set(b, [...rankedList(state, b, 'To Do')]);
    const events: NewEvent[] = [];
    const ordered = [...rows].sort((a, b) => PRI.indexOf(a.grade.priority) - PRI.indexOf(b.grade.priority));
    for (const { item, grade: r } of ordered) {
      const g: Grade = { bucket: r.bucket, priority: r.priority, impact: r.impact, urgency: r.urgency, effort: r.effort, system: r.system, owner: r.owner };
      const score = computeScore(g.impact, g.urgency, g.effort) ?? 0;
      const list = lists.get(g.bucket)!;
      list.splice(suggestedRankIndex(list, g.priority, score), 0, { ...item, priority: g.priority, score, bucket: g.bucket });
      events.push({ type: 'item.grade', item: item.id, data: g }, { type: 'item.move', item: item.id, data: { column: 'To Do' } });
    }
    for (const [bucket, list] of lists) if (list.some((i) => rows.some((x) => x.item.id === i.id))) events.push({ type: 'rank.normalize', data: { bucket, column: 'To Do', order: list.map((i) => i.id) } });
    const ok = await commit(events);
    if (!ok) return false;
    // Owners set here are assigned in Service Desk too (as me), one ticket at a time.
    let done = 0;
    let moved = 0;
    const failed: string[] = [];
    for (const { item, grade } of ordered) {
      const { owner, bucket } = grade;
      if (owner && !item.ownerFromSource) {
        const r = await sdAssign(item, owner);
        if (r === 'done') done++;
        else if (r !== 'skipped') failed.push(`#${item.source_id ?? item.id}: ${r}`);
      }
      // Projects leave Service Desk (closed as moved to project); the sync makes them Wrike projects.
      const h = await handoff(item, bucket);
      if (h === 'done') moved++;
      else if (h !== 'skipped') failed.push(`#${item.source_id ?? item.id}: ${h}`);
    }
    const sdNote = (done ? ` ${done} assigned in Service Desk.` : '') + (moved ? ` ${moved} closed in Service Desk as moved to project; the next sync makes them Wrike projects.` : '');
    toast(`Graded ${ordered.length} ticket${ordered.length === 1 ? '' : 's'} into To Do, in priority order.${sdNote}${failed.length ? ` Service Desk refused ${failed.length}: ${failed.slice(0, 2).join('; ')}${failed.length > 2 ? '…' : ''}` : ''}${dsp ? `${noOwner ? ` ${noOwner} left in Intake: no owner yet.` : ''} Nothing was sent to requesters.${owing ? ` ${owing} still owe${owing === 1 ? 's' : ''} a first reply: see First replies owed.` : ''}` : ''}`);
    return true;
  };
}

export function BulkGrade() {
  const { state, grader, readOnly } = useHub();
  const { go } = useNav();
  const { openItem } = useUi();
  const gradeMany = useGradeMany();
  const cfg = state.config;
  const cands = useMemo(() => suggestedRows(state), [state]);
  const [edits, setEdits] = useState<Record<string, Row>>({});
  const [off, setOff] = useState<Set<string>>(new Set());
  const [bucketF, setBucketF] = useState<Bucket | ''>('');
  const [q, setQ] = useState('');
  const [srcF, setSrcFState] = useState<IntakeSource>(() => readIntakeSource());
  const setSrcF = (v: IntakeSource) => { setSrcFState(v); try { localStorage.setItem('cwh.intake.src', v); } catch { /* ignore */ } };
  const [busy, setBusy] = useState(false);
  const canAct = grader && !readOnly;
  const rowOf = (id: string, s: Grade): Row => edits[id] ?? { ...s };
  const set = (id: string, base: Row, patch: Partial<Row>) => {
    const next = { ...base, ...patch };
    if (!next.priorityTouched && (patch.impact || patch.urgency || patch.effort)) next.priority = suggestPriority(computeScore(next.impact, next.urgency, next.effort)) ?? next.priority;
    setEdits({ ...edits, [id]: next });
  };
  const shown = cands.filter(({ item, s }) => intakeSourceMatch(srcF, item) && (!bucketF || (edits[item.id]?.bucket ?? s.bucket) === bucketF) && (!q || `${item.source_id ?? ''} ${item.title}`.toLowerCase().includes(q.toLowerCase())));
  const selected = shown.filter(({ item }) => !off.has(item.id));
  const counts = PRI.map((p) => [p, selected.filter(({ item, s }) => rowOf(item.id, s).priority === p).length] as const);
  const toggle = (id: string) => { const n = new Set(off); if (n.has(id)) n.delete(id); else n.add(id); setOff(n); };

  const gradeAll = async () => {
    if (!selected.length) return;
    // Dispatcher basics: a priority changed from the suggested one needs its reason, and this table has no room to ask.
    // Those rows stay for Intake, where the card asks why.
    const changed = dispatchOn(cfg) ? selected.filter(({ item, s }) => rowOf(item.id, s).priority !== s.priority) : [];
    const go = selected.filter((x) => !changed.includes(x));
    if (changed.length) toast(`${changed.length === 1 ? 'One ticket has' : `${changed.length} tickets have`} a different priority than suggested. File ${changed.length === 1 ? 'it' : 'them'} from Intake, where the hub asks why.`);
    if (!go.length) return;
    setBusy(true);
    if (await gradeMany(go.map(({ item, s }) => ({ item, grade: rowOf(item.id, s) })))) {
      setEdits(Object.fromEntries(changed.filter(({ item }) => edits[item.id]).map(({ item }) => [item.id, edits[item.id]])));
      setOff(new Set());
    }
    setBusy(false);
  };

  return (
    <div className="page">
      <div className="page-head bulk-head">
        <button className="btn ghost sm" onClick={() => go('triage')}>← Intake</button>
        <h1 title="A suggested grade and owner for every ticket waiting in Intake. Change any row, untick what you want to grade one by one, then grade the rest at once.">Grade in bulk</h1>
      </div>
      {!canAct && <div className="banner info">{readOnly ? 'Read-only view.' : 'Only the manager (or whoever is on support) grades. You can look at the suggestions.'}</div>}
      {canAct && dispatchOn(cfg) && <FirstRepliesOwed />}

      <section className="panel bulk-bar bulk-bar-1" aria-label="Summary">
        <IntakeSourceSwitch value={srcF} onChange={setSrcF} count={(v) => cands.filter(({ item }) => intakeSourceMatch(v, item)).length} />
        <strong className="bulk-count">{selected.length} of {shown.length} selected</strong>
        {counts.map(([p, n]) => n > 0 && <span key={p} className="row" style={{ gap: 4 }}><PriorityChip p={p} /><span className="small">{n}</span></span>)}
        <span className="grow" />
        <select className="input bulk-filter" value={bucketF} onChange={(e) => setBucketF(e.target.value as Bucket | '')} aria-label="Bucket">
          <option value="">All buckets</option>
          {BUCKETS.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <input className="input bulk-filter" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <button className="btn primary" disabled={!canAct || !selected.length || busy} onClick={() => void gradeAll()} title="Grades the ticked tickets into To Do with the owner shown. Service Desk tickets get that owner as technician too.">
          <Icon name="check" size={16} /> {busy ? 'Grading…' : `Grade ${selected.length} into To Do`}
        </button>
      </section>

      {cands.length === 0 ? (
        <div className="panel mw-empty muted">Intake is empty. Nothing waiting to be graded.</div>
      ) : (
        <div className="panel table-wrap">
          <table className="table bulk-table">
            <thead>
              <tr><th className="bulk-inc"><label title={selected.length === shown.length ? 'Untick all' : 'Tick all'}><input type="checkbox" checked={shown.length > 0 && selected.length === shown.length} aria-label="Include all" onChange={() => setOff(selected.length === shown.length ? new Set(shown.map((c) => c.item.id)) : new Set())} /></label></th><th>Ticket</th><th>Bucket</th><th title="Impact (1–5)">Impact</th><th title="Urgency (1–5)">Urgency</th><th title="Effort (1–5)">Effort</th><th>Priority</th><th>Owner</th></tr>
            </thead>
            <tbody>
              {shown.map(({ item, s }) => {
                const r = rowOf(item.id, s);
                const inc = !off.has(item.id);
                const num = (k: 'impact' | 'urgency' | 'effort') => (
                  <select className="input bulk-num" value={r[k]} disabled={!canAct} aria-label={`${k} for ${item.title}`} onChange={(e) => set(item.id, r, { [k]: Number(e.target.value) })}>
                    {NUMS.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                );
                return (
                  <tr key={item.id} className={inc ? '' : 'bulk-off'}>
                    <td className="bulk-inc"><label><input type="checkbox" checked={inc} aria-label={`Include ${item.title}`} onChange={() => toggle(item.id)} /></label></td>
                    <td className="bulk-ticket">
                      <div className="row" style={{ gap: 6 }}><SourceBadge item={item} /><span className="small muted">{fmtAge(item.created)} · {item.source_status}</span></div>
                      <button className="linkish strong tk-title" onClick={() => openItem(item.id)}>{item.title}</button>
                      <div className="small muted bulk-why">{s.why.join(' · ') || 'No strong signals: defaults'}</div>
                    </td>
                    <td>
                      <select className="input" value={r.bucket} disabled={!canAct} aria-label={`Bucket for ${item.title}`} onChange={(e) => set(item.id, r, { bucket: e.target.value as Bucket })}>
                        {BUCKETS.map((b) => <option key={b} value={b}>{b}</option>)}
                      </select>
                    </td>
                    <td>{num('impact')}</td>
                    <td>{num('urgency')}</td>
                    <td>{num('effort')}</td>
                    <td>
                      <select className={`input bulk-pri ${r.priority.toLowerCase()}`} value={r.priority} disabled={!canAct} aria-label={`Priority for ${item.title}`} onChange={(e) => set(item.id, r, { priority: e.target.value as Priority, priorityTouched: true })}>
                        {PRI.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                      {s.sdPriority && s.sdPriority !== r.priority && <div className="small muted">SD: {s.sdPriority}</div>}
                    </td>
                    <td>
                      <select className="input" value={r.owner ?? ''} disabled={!canAct || !!item.ownerFromSource} aria-label={`Owner for ${item.title}`} onChange={(e) => set(item.id, r, { owner: e.target.value || undefined })} title={item.ownerFromSource ? 'Assigned in Service Desk' : undefined}>
                        <option value="">No owner</option>
                        {assignable(cfg).map((p) => <option key={p.username} value={p.username}>{p.name}{p.username === s.owner && !item.owner ? ' (suggested)' : ''}</option>)}
                      </select>
                      {r.system && <div className="small muted">{cfg.systems.find((x) => x.id === r.system)?.name}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
