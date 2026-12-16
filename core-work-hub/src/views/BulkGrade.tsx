// Grade in bulk: every ticket waiting in Intake with a suggested grade. Review, adjust any row, then grade the
// selected ones at once; they land in their bucket's To Do list in priority order.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { useUi } from '../components/actions';
import { useProjectHandoff, useSdAssign } from '../components/ServiceDesk';
import { IntakeSourceSwitch, intakeSourceMatch, readIntakeSource, type IntakeSource } from '../components/IntakeSource';
import { Icon, PriorityChip, SourceBadge, toast } from '../components/ui';
import { bulkCandidates } from '../model/bulkgrade';
import { assignable, computeScore, fmtAge, rankedList, suggestPriority, suggestedRankIndex } from '../model/logic';
import { BUCKETS, type Bucket, type Grade, type NewEvent, type Priority, type WorkItem } from '../model/types';

type Row = Grade & { priorityTouched?: boolean };
const NUMS = [1, 2, 3, 4, 5];
const PRI: Priority[] = ['P1', 'P2', 'P3', 'P4'];

export function BulkGrade() {
  const { state, grader, readOnly, commit } = useHub();
  const { go } = useNav();
  const { openItem } = useUi();
  const sdAssign = useSdAssign();
  const handoff = useProjectHandoff();
  const cfg = state.config;
  const cands = useMemo(() => bulkCandidates(state), [state]);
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

  const gradeAll = async () => {
    if (!selected.length) return;
    setBusy(true);
    // Rank: start from each bucket's To Do list as it is, and place each new item where its priority and score put it.
    const lists = new Map<Bucket, WorkItem[]>();
    for (const b of BUCKETS) lists.set(b, [...rankedList(state, b, 'To Do')]);
    const events: NewEvent[] = [];
    const ordered = [...selected].sort((a, b) => PRI.indexOf(rowOf(a.item.id, a.s).priority) - PRI.indexOf(rowOf(b.item.id, b.s).priority));
    for (const { item, s } of ordered) {
      const r = rowOf(item.id, s);
      const g: Grade = { bucket: r.bucket, priority: r.priority, impact: r.impact, urgency: r.urgency, effort: r.effort, system: r.system, owner: r.owner };
      const score = computeScore(g.impact, g.urgency, g.effort) ?? 0;
      const list = lists.get(g.bucket)!;
      list.splice(suggestedRankIndex(list, g.priority, score), 0, { ...item, priority: g.priority, score, bucket: g.bucket });
      events.push({ type: 'item.grade', item: item.id, data: g }, { type: 'item.move', item: item.id, data: { column: 'To Do' } });
    }
    for (const [bucket, list] of lists) if (list.some((i) => selected.some((x) => x.item.id === i.id))) events.push({ type: 'rank.normalize', data: { bucket, column: 'To Do', order: list.map((i) => i.id) } });
    const ok = await commit(events);
    if (ok) {
      // Owners set here are assigned in Service Desk too (as me), one ticket at a time.
      let done = 0;
      let moved = 0;
      const failed: string[] = [];
      for (const { item, s } of ordered) {
        const { owner, bucket } = rowOf(item.id, s);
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
      toast(`Graded ${ordered.length} ticket${ordered.length === 1 ? '' : 's'} into To Do, in priority order.${sdNote}${failed.length ? ` Service Desk refused ${failed.length}: ${failed.slice(0, 2).join('; ')}${failed.length > 2 ? '…' : ''}` : ''}`);
      setEdits({});
      setOff(new Set());
    }
    setBusy(false);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <button className="btn ghost sm" onClick={() => go('triage')}>← Intake</button>
          <h1>Grade in bulk</h1>
          <div className="sub">A suggested grade for every ticket waiting in Intake, from its Service Desk priority, the system and how critical it is, who owns it, how long it has waited, and its wording. Check each row, change anything, untick what you want to grade one by one, then grade the rest at once.</div>
        </div>
      </div>
      {!canAct && <div className="banner info">{readOnly ? 'Read-only view.' : 'Only the manager (or whoever is on support) grades. You can look at the suggestions.'}</div>}

      <section className="panel bulk-bar" aria-label="Summary">
        <div className="row wrap" style={{ gap: 8 }}>
          <IntakeSourceSwitch value={srcF} onChange={setSrcF} count={(v) => cands.filter(({ item }) => intakeSourceMatch(v, item)).length} />
          <strong>{selected.length} of {shown.length} selected</strong>
          {counts.map(([p, n]) => n > 0 && <span key={p} className="row" style={{ gap: 4 }}><PriorityChip p={p} /><span className="small">{n}</span></span>)}
        </div>
        <div className="row wrap" style={{ gap: 8, marginLeft: 'auto' }}>
          <select className="input" style={{ width: 160, minHeight: 38 }} value={bucketF} onChange={(e) => setBucketF(e.target.value as Bucket | '')} aria-label="Bucket">
            <option value="">All buckets</option>
            {BUCKETS.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
          <input className="input" style={{ width: 200, minHeight: 38 }} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          <button className="btn sm ghost" onClick={() => setOff(new Set())}>Select all</button>
          <button className="btn sm ghost" onClick={() => setOff(new Set(shown.map((c) => c.item.id)))}>Select none</button>
          <button className="btn primary" disabled={!canAct || !selected.length || busy} onClick={() => void gradeAll()}>
            <Icon name="check" size={16} /> {busy ? 'Grading…' : `Grade ${selected.length} into To Do`}
          </button>
        </div>
      </section>

      {cands.length === 0 ? (
        <div className="panel mw-empty muted">Intake is empty. Nothing waiting to be graded.</div>
      ) : (
        <div className="panel table-wrap">
          <table className="table bulk-table">
            <thead>
              <tr><th><span className="sr-only">Include</span></th><th>Ticket</th><th>Bucket</th><th title="Impact (1–5)">Impact</th><th title="Urgency (1–5)">Urgency</th><th title="Effort (1–5)">Effort</th><th>Priority</th><th>Owner</th></tr>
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
                    <td><input type="checkbox" checked={inc} aria-label={`Include ${item.title}`} onChange={() => { const n = new Set(off); if (inc) n.add(item.id); else n.delete(item.id); setOff(n); }} /></td>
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
                        {assignable(cfg).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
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
