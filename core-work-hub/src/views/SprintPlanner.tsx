// Sprint planner: drag project work onto a person (or pick them from the card's "Plan for" list). Each person's lane
// shows their project hours this sprint (level, support days, time off) filling up as work lands, and turns red when
// it's over. "Suggest a plan" drafts the whole sprint from priority, rank and system ownership; nothing is saved
// until you keep it. Dropping work on someone also makes them the owner (and the Service Desk technician, when
// connected), so planning and assigning are one step.
import { useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { useSdAssign } from '../components/ServiceDesk';
import { Avatar, Icon, PriorityChip, SourceBadge, toast } from '../components/ui';
import { findPerson } from '../model/logic';
import { binItems } from '../model/pickup';
import { needsRollDecision, planHours, rollsOf, sprintAt, sprintTitle, suggestSprintPlan, workDone, type PlanPick, type SprintStats } from '../model/sprints';
import { TIME_BUCKETS, type NewEvent, type WorkItem } from '../model/types';

const h = (n: number) => `${Math.round(n * 10) / 10}h`;
// Short labels: the size sits beside "Plan for" on one row of a narrow card.
const SIZES = [
  { effort: 1, label: '½h' },
  { effort: 2, label: '2.5h' },
  { effort: 3, label: '6h' },
  { effort: 4, label: '20h' },
  { effort: 5, label: '40h' },
];
const NONE = '';
/** Cards shown in "Ready to plan" before "Show more": the page scrolls, the list doesn't. */
const POOL_STEP = 8;

export function SprintPlanner({ st, n, isPast, isFuture, actionSlot }: { st: SprintStats; n: number; isPast: boolean; isFuture: boolean; /** Where "Suggest a plan" goes (the page header); falls back to the panel head. */ actionSlot?: HTMLElement | null }) {
  const { state, role, readOnly, commit } = useHub();
  const { openItem } = useUi();
  const sdAssign = useSdAssign();
  const cfg = state.config;
  const editable = role === 'manager' && !readOnly && !isPast;
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : 'No owner yet');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'none' | 'carried'>('all');
  const [dragging, setDragging] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlanPick[] | null>(null);
  const [draftSkipped, setDraftSkipped] = useState(0);
  const [busy, setBusy] = useState(false);
  const [poolMax, setPoolMax] = useState(POOL_STEP);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  // The same order analysts see in their pick-up bin: expedited, priority, team score, board rank.
  const allCandidates = useMemo(() => binItems(state, n), [state, n]);
  const drafted = new Set(draft?.map((p) => p.item));
  const pool = allCandidates
    .filter((i) => !drafted.has(i.id))
    .filter((i) => filter === 'all' || (filter === 'none' ? !i.owner : filter === 'carried' ? !!i.sprint : false))
    .filter((i) => !q || `${i.title} ${i.source_id ?? ''} ${name(i.owner)}`.toLowerCase().includes(q.toLowerCase()));
  const people = st.people;
  const lanes = useMemo(() => {
    const m = new Map<string, WorkItem[]>(people.map((p) => [p.user, []]));
    m.set(NONE, []);
    for (const i of st.items) {
      const k = i.owner && m.has(i.owner) ? i.owner : i.owner ? i.owner : NONE;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(i);
    }
    return m;
  }, [st.items, people]);
  const draftHours = (u: string) => (draft ?? []).filter((p) => p.user === u).reduce((t, p) => t + p.hours, 0);
  const item = (id: string) => state.items.get(id);
  const activeItem = dragging ? item(dragging) : undefined;
  const done = workDone;

  /** Put work in this sprint for a person (null = take it out of the sprint; NONE = in the sprint, no owner). */
  const place = async (moves: { i: WorkItem; to: string | null }[]) => {
    setBusy(true);
    const events: NewEvent[] = [];
    const sdNotes: string[] = [];
    let sdDone = 0;
    for (const { i, to } of moves) {
      if (to === null) {
        if (i.sprint) events.push({ type: 'sprint.plan', item: i.id, data: { n: null } });
        continue;
      }
      if (i.sprint?.n !== n) events.push({ type: 'sprint.plan', item: i.id, data: { n } });
      const owner = to || undefined;
      if (owner === i.owner) continue;
      if (!owner) {
        if (i.ownerFromSource) sdNotes.push(`${i.title}: Service Desk has ${name(i.owner)} as technician`);
        else events.push({ type: 'item.update', item: i.id, data: { owner: null } });
        continue;
      }
      const sd = i.source === 'SD' ? await sdAssign(i, owner, { reassign: true }) : 'skipped';
      if (sd === 'done') sdDone++;
      if (i.ownerFromSource && sd !== 'done') {
        // Service Desk decides who owns this ticket: the hub can't move it without changing the technician there.
        sdNotes.push(i.source === 'Wrike' ? `${i.title}: Wrike assigns it to ${name(i.owner)}; change the assignee in Wrike` : `${i.title}: change the technician to ${name(owner)} in Service Desk${sd !== 'skipped' ? ` (${sd})` : ''}`);
        continue;
      }
      events.push({ type: 'item.update', item: i.id, data: { owner, ...(sd === 'done' ? { sentToSd: true } : {}) } });
    }
    const ok = !events.length || (await commit(events));
    setBusy(false);
    if (!ok) return false;
    if (sdNotes.length) toast(sdNotes.length === 1 ? sdNotes[0] + '.' : `${sdNotes.length} Service Desk tickets keep their technician until it’s changed there: ${sdNotes.slice(0, 2).join('; ')}…`);
    else if (sdDone) toast(`Planned. ${sdDone === 1 ? 'Assigned in Service Desk too.' : `${sdDone} assigned in Service Desk too.`}`);
    return true;
  };

  const onDragEnd = async (e: DragEndEvent) => {
    setDragging(null);
    const id = String(e.active.id);
    const over = e.over ? String(e.over.id) : null;
    if (!over) return;
    if (id.startsWith('draft:')) {
      // Moving a suggestion between people before keeping it.
      const itemId = id.slice(6);
      if (over === 'pool') setDraft((d) => d?.filter((p) => p.item !== itemId) ?? null);
      else if (over.startsWith('lane:')) setDraft((d) => d?.map((p) => (p.item === itemId ? { ...p, user: over.slice(5), why: 'moved by you' } : p)) ?? null);
      return;
    }
    const i = item(id);
    if (!i) return;
    if (over === 'pool') { if (i.sprint?.n === n) await place([{ i, to: null }]); return; }
    if (over.startsWith('lane:')) await place([{ i, to: over.slice(5) }]);
  };

  const suggest = () => {
    const r = suggestSprintPlan(state, n, new Date(), allCandidates);
    // Project work doesn't land on a manager unless it's already theirs: give it to whoever has the most room, or leave it out.
    const isManager = (u: string) => findPerson(cfg, u)?.role === 'manager';
    const room = new Map(people.map((p) => [p.user, p.available - p.planned]));
    for (const p of r.picks) room.set(p.user, (room.get(p.user) ?? 0) - p.hours);
    const picks: PlanPick[] = [];
    let left = 0;
    for (const p of r.picks) {
      if (!isManager(p.user) || item(p.item)?.owner === p.user) { picks.push(p); continue; }
      room.set(p.user, (room.get(p.user) ?? 0) + p.hours);
      const to = item(p.item)?.owner ? undefined : [...room.entries()].filter(([u, free]) => !isManager(u) && free >= p.hours - 0.01).sort((a, b) => b[1] - a[1])[0]?.[0];
      if (!to) { left++; continue; }
      room.set(to, room.get(to)! - p.hours);
      picks.push({ ...p, user: to, why: 'most room' });
    }
    setDraft(picks);
    setDraftSkipped(r.skipped.length + left);
    if (!picks.length) toast(r.skipped.length + left ? 'Nothing more fits: everyone’s project hours are spoken for.' : 'No open project work left to plan.');
  };
  const keepDraft = async () => {
    if (!draft) return;
    const moves = draft.map((p) => ({ i: item(p.item)!, to: p.user })).filter((m) => m.i);
    if (await place(moves)) {
      toast(`Planned ${moves.length} item${moves.length === 1 ? '' : 's'} into ${sprintTitle(state.config, n)}.`);
      setDraft(null);
    }
  };
  const setSize = async (i: WorkItem, effort: number) => {
    if (await commit([{ type: 'item.update', item: i.id, data: { effort } }])) setDraft((d) => d?.map((p) => (p.item === i.id ? { ...p, hours: planHours({ effort }) } : p)) ?? null);
  };

  const planFor = (i: WorkItem) => (
    <PlanFor
      item={i}
      inSprint={i.sprint?.n === n}
      people={people.map((p) => ({ user: p.user, name: name(p.user), room: p.available - p.planned - draftHours(p.user) }))}
      onPick={(to) => void place([{ i, to }])}
    />
  );

  const suggestBtn = editable && !draft ? <button className="btn sm primary" onClick={suggest} disabled={busy}><Icon name="star" size={16} /> Suggest a plan</button> : null;

  return (
    <section className="panel mw-panel planner" aria-labelledby="pl-h" data-testid="planner">
      <div className="mw-panel-head wrap">
        <h2 id="pl-h" title={editable ? 'Drag work onto a person, or use “Plan for” on the card. Putting work on someone makes them the owner.' : undefined}>{editable ? 'Plan the sprint' : 'Sprint plan'}</h2>
        <span className="muted small">
          {editable ? (isFuture ? 'Drag work onto a person.' : 'Drag work onto a person. Anything added now counts as added mid-sprint.') : `${st.items.length} item${st.items.length === 1 ? '' : 's'} · by person`}
        </span>
        {suggestBtn && !actionSlot && <span style={{ marginLeft: 'auto' }}>{suggestBtn}</span>}
      </div>
      {suggestBtn && actionSlot && createPortal(suggestBtn, actionSlot)}
      {draft && (
        <div className="banner info planner-draft" role="status" data-testid="plan-draft">
          <span className="grow" title="By priority and rank, to whoever owns it or the system’s owner, only where it fits.">
            <strong>Suggested: {draft.length} item{draft.length === 1 ? '' : 's'}, {h(draft.reduce((t, p) => t + p.hours, 0))}.</strong>
            {draftSkipped > 0 && ` ${draftSkipped} more didn’t fit.`} Nothing is saved yet: drag a suggestion to someone else, or ✕ to leave it out.
          </span>
          <button className="btn sm primary" onClick={() => void keepDraft()} disabled={busy || !draft.length}>Keep this plan</button>
          <button className="btn sm ghost" onClick={() => setDraft(null)}>Clear</button>
        </div>
      )}

      <DndContext sensors={sensors} onDragStart={(e) => setDragging(String(e.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={(e) => void onDragEnd(e)}>
        <div className={`planner-grid ${editable ? '' : 'view-only'}`}>
          {editable && (
            <Drop id="pool" className="planner-pool" label="Ready to plan" title="Drag a card back here to take it out of the sprint">
              <div className="planner-pool-head">
                <strong>Ready to plan</strong> <span className="muted small">{pool.length}</span>
              </div>
              <label className="mw-search">
                <Icon name="search" size={16} />
                <input className="input" placeholder="Search project work" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search project work" />
              </label>
              <div className="row wrap planner-filters" role="group" aria-label="Show">
                {([['all', 'All'], ['none', 'No owner'], ['carried', 'Carried over']] as const).map(([k, l]) => (
                  <button key={k} className={`btn sm ${filter === k ? 'primary' : 'ghost'}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
                ))}
              </div>
              <ul className="planner-cards">
                {pool.slice(0, poolMax).map((i) => (
                  <PlanCard key={i.id} id={i.id} item={i} editable onOpen={() => openItem(i.id)} sub={`${name(i.owner)}${i.sprint ? ` · was in ${sprintTitle(state.config, i.sprint.n)}` : ''}${i.skips?.length ? ` · passed over by ${i.skips.map((x) => `${name(x.user)} (${x.reason.toLowerCase()})`).join(', ')}` : ''}`} size={<SizePick item={i} onSize={setSize} />} move={planFor(i)} />
                ))}
                {!pool.length && <li className="muted small planner-empty">{allCandidates.length ? 'Nothing matches.' : 'No open project work left to plan.'}</li>}
              </ul>
              {pool.length > poolMax && <button className="btn sm ghost" onClick={() => setPoolMax((m) => m + 20)}>Show more ({pool.length - poolMax})</button>}
            </Drop>
          )}

          <div className="planner-lanes">
            {[...lanes.entries()]
              .filter(([u, list]) => u !== NONE || list.length > 0 || !!dragging)
              .map(([u, list]) => {
                const p = people.find((x) => x.user === u);
                const extra = draftHours(u);
                const hovering = activeItem && planHours(activeItem);
                return (
                  <Drop key={u || 'none'} id={`lane:${u}`} className={`planner-lane ${u === NONE ? 'no-owner' : ''}`} label={name(u)} disabled={!editable}>
                    {(isOver) => {
                      const planned = (p?.planned ?? list.reduce((t, i) => t + planHours(i), 0)) + extra + (isOver && hovering && activeItem!.owner !== u ? hovering : 0);
                      const over = !!p && planned > p.available + 0.05;
                      const pct = p?.available ? Math.min(100, (planned / p.available) * 100) : planned ? 100 : 0;
                      const topTime = p ? TIME_BUCKETS.map((b) => [b.label, p.logged[b.key] ?? 0] as const).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];
                      const empty = !list.length && !extra;
                      return (
                        <>
                          <div className="planner-lane-head" title={topTime.length ? `Time logged: ${topTime.map(([l, v]) => `${l} ${h(v)}`).join(' · ')}` : undefined}>
                            {u ? <Avatar user={u} config={cfg} /> : <span className="planner-none-dot"><Icon name="me" size={16} /></span>}
                            <div className="grow">
                              <strong>{name(u)}</strong>
                              {p && (p.supportDays > 0 || p.offDays > 0) && (
                                <div className="small muted">{[p.supportDays ? `${p.supportDays}d on support` : '', p.offDays ? `${p.offDays}d off` : ''].filter(Boolean).join(' · ')}</div>
                              )}
                            </div>
                          </div>
                          {p && (
                            <>
                              <div className={`sp-bar ${over ? 'over' : ''}`} role="meter" aria-valuemin={0} aria-valuemax={p.available} aria-valuenow={planned} aria-label={`${name(u)}: ${h(planned)} planned of ${h(p.available)}`}>
                                <span style={{ width: `${pct}%` }} />
                              </div>
                              <div className={`small ${over ? 'danger-text' : 'muted'}`} data-testid={`lane-load-${u}`}>
                                {h(planned)} of {h(p.available)}{over ? ` · over by ${h(planned - p.available)}` : p.available - planned >= 1 ? ` · ${h(p.available - planned)} free` : ' · full'}{p.done > 0 ? ` · ${h(p.done)} done` : ''}
                              </div>
                            </>
                          )}
                          <ul className="planner-cards">
                            {list.map((i) => (
                              <PlanCard key={i.id} id={i.id} item={i} editable={editable && !done(i)} onOpen={() => openItem(i.id)} done={done(i)}
                                sub={`${i.column}${st.added.includes(i) ? ' · added mid-sprint' : ''}${st.picked.includes(i) ? ' · picked up' : ''}`}
                                size={editable && !done(i) ? <SizePick item={i} onSize={setSize} /> : <span className="small muted">{h(planHours(i))}</span>}
                                move={editable && !done(i) ? planFor(i) : undefined} />
                            ))}
                            {(draft ?? []).filter((d) => d.user === u).map((d) => {
                              const i = item(d.item);
                              return i ? (
                                <PlanCard key={'d' + d.item} id={'draft:' + d.item} item={i} editable draft onOpen={() => openItem(i.id)} sub={`Suggested · ${d.why}`} size={<span className="small muted">{h(d.hours)}</span>}
                                  action={<button className="btn sm ghost" aria-label={`Leave out ${i.title}`} onClick={() => setDraft((x) => x?.filter((y) => y.item !== d.item) ?? null)}>✕</button>} />
                              ) : null;
                            })}
                            {empty && <li className="muted small planner-empty">{editable ? 'Drop work here' : 'Nothing planned'}</li>}
                          </ul>
                        </>
                      );
                    }}
                  </Drop>
                );
              })}
          </div>
        </div>
        <DragOverlay>{activeItem ? <div className="planner-card dragging"><PriorityChip p={activeItem.priority} /> <strong>{activeItem.title}</strong> <span className="small muted">{h(planHours(activeItem))}</span></div> : null}</DragOverlay>
      </DndContext>
      {st.unplannedDone.length > 0 && <div className="small muted" style={{ marginTop: 8 }}>Also finished, not planned into the sprint: {st.unplannedDone.map((i) => i.title).join(', ')}.</div>}
    </section>
  );
}

function Drop({ id, className, label, disabled, title, children }: { id: string; className: string; label: string; disabled?: boolean; title?: string; children: ReactNode | ((isOver: boolean) => ReactNode) }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled });
  return (
    <div ref={setNodeRef} className={`${className} ${isOver ? 'is-over' : ''}`} aria-label={label} title={title} role="group">
      {typeof children === 'function' ? children(isOver) : children}
    </div>
  );
}

function PlanCard({ id, item, editable, onOpen, sub, size, action, move, done, draft }: { id: string; item: WorkItem; editable: boolean; onOpen: () => void; sub: string; size: ReactNode; action?: ReactNode; /** The "Plan for / Move to" list: takes the place of the sub-line on hover or focus. */ move?: ReactNode; done?: boolean; draft?: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id, disabled: !editable });
  const { state, me, grader, readOnly } = useHub();
  const { openRollover, openSplit } = useUi();
  const rolls = done || draft ? 0 : rollsOf(state.config, item);
  const decide = !done && !draft && needsRollDecision(state.config, item);
  const mayAct = !readOnly && (grader || item.owner === me);
  const split = !done && !draft && mayAct && (item.effort ?? 0) >= 4 && !item.parent_id && item.source !== 'SD';
  const acts = editable || (decide && mayAct) || split;
  return (
    // The whole card drags (the grip is the hint); the size and "Plan for" lists don't start a drag.
    <li ref={setNodeRef} className={`planner-card ${editable ? 'can-drag' : ''} ${done ? 'done' : ''} ${draft ? 'draft' : ''} ${isDragging ? 'ghosted' : ''}`} data-item={item.id} {...(editable ? listeners : {})} {...(editable ? attributes : {})} aria-label={editable ? `${item.title}: drag onto a person` : undefined}>
      {editable && <span className="planner-grip" aria-hidden><Icon name="grip" size={16} /></span>}
      <div className="grow planner-card-main">
        <button className="linkish planner-title" onClick={onOpen} onPointerDown={(e) => e.stopPropagation()}>{item.title}</button>
        <div className="row planner-card-meta">
          <PriorityChip p={item.priority} />
          <SourceBadge item={item} />
          {done && <span className="chip ok">Done</span>}
          {rolls > 0 && <span className={`chip ${decide ? 'bad' : 'warn'}`} title="Sprints it was in that ended without it being finished">Rolled {rolls}×</span>}
          {item.rollDecision?.action === 'blocked' && item.rollDecision.n === sprintAt(state.config).n && <span className="chip warn" title={item.rollDecision.until ? `Chase on ${item.rollDecision.until}` : undefined}>Blocked: {item.rollDecision.blocker}</span>}
          {!acts && size}
          {!acts && <span className="small muted planner-sub" title={sub}>{sub}</span>}
        </div>
        {acts && (
          <div className="row planner-card-acts" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            {size}
            <span className={`planner-swap ${move ? 'has-move' : ''}`}><span className="small muted planner-sub" title={sub}>{sub}</span>{move}</span>
            {action}
            {decide && mayAct && <button className="btn sm danger" onClick={() => openRollover(item)} data-testid="roll-decide">Decide</button>}
            {split && <button className="btn sm ghost" onClick={() => openSplit(item)}>Split</button>}
          </div>
        )}
      </div>
    </li>
  );
}

function SizePick({ item, onSize }: { item: WorkItem; onSize: (i: WorkItem, effort: number) => void }) {
  return (
    <select className="input sm planner-size" value={item.effort ?? ''} onChange={(e) => onSize(item, Number(e.target.value))} aria-label={`Size of ${item.title}`} title={item.effort ? "Size: the hours it takes from someone's sprint" : "No size yet: planned as 6 hours until you pick one"}>
      {!item.effort && <option value="">6h?</option>}
      {SIZES.map((s) => <option key={s.effort} value={s.effort}>{s.label}</option>)}
    </select>
  );
}

function PlanFor({ item, inSprint, people, onPick }: { item: WorkItem; inSprint: boolean; people: { user: string; name: string; room: number }[]; onPick: (to: string | null) => void }) {
  const hours = planHours(item);
  const sorted = [...people].sort((a, b) => Number(b.user === item.owner) - Number(a.user === item.owner) || b.room - a.room);
  return (
    <select
      className="input sm planner-for"
      value=""
      aria-label={`Plan ${item.title} for`}
      onChange={(e) => { const v = e.target.value; if (v === '__out') onPick(null); else if (v === '__none') onPick(NONE); else if (v) onPick(v); }}
    >
      <option value="">{inSprint ? 'Move to…' : 'Plan for…'}</option>
      {sorted.map((p) => (
        <option key={p.user} value={p.user} disabled={inSprint && p.user === item.owner}>
          {p.name}{p.user === item.owner ? ' (owner)' : ''} · {p.room >= hours ? `${h(p.room)} free` : p.room > 0 ? `only ${h(p.room)} free` : 'full'}
        </option>
      ))}
      {!item.owner && !inSprint && <option value="__none">In the sprint, no owner yet</option>}
      {inSprint && <option value="__out">Take out of the sprint</option>}
    </select>
  );
}
