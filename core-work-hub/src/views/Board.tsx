import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  pointerWithin,
  type CollisionDetection,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DragOverEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { PlatformSwitch, platformCounts, usePlatformState } from '../components/Platform';
import { useHub } from '../store/hub';
import { setCardMode, useCardMode } from '../components/cardMode';
import { useUi } from '../components/actions';
import { CardBody, SortableCard } from '../components/Card';
import { Icon, toast } from '../components/ui';
import { analysts, daysBetween, needsAck, noOwner, priorityRank, readyToClose } from '../model/logic';
import { BUCKETS, BUCKET_LABEL, COLUMNS, COLUMN_LABEL, PRIORITIES, isRanked, type Bucket, type Column, type WorkItem } from '../model/types';
import { useNav } from '../nav';

type Lane = Bucket | 'all' | 'intake';

/** Prefer whatever is under the pointer (card or column); fall back to nearest corners for keyboard drags. */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (hits.length) {
    const card = hits.find((h) => !String(h.id).startsWith('cell|'));
    return card ? [card] : hits;
  }
  return closestCorners(args);
};
/** The board shows graded work only; Intake has its own page (a button above the board shows how many wait there). */
const BOARD_COLS = COLUMNS.filter((c) => c !== 'Intake');
const cellId = (lane: Lane, col: Column) => `cell|${lane}|${col}`;
const parseCell = (id: string) => {
  const [, lane, col] = id.split('|');
  return { lane: lane as Lane, col: col as Column };
};
const DONE_DAYS = 14;

export interface Filters {
  owner: string;
  priority: string;
  system: string;
  source: string;
}
const NO_FILTERS: Filters = { owner: '', priority: '', system: '', source: '' };

export function applyFilters(items: WorkItem[], f: Filters) {
  return items.filter(
    (i) =>
      (!f.owner || (f.owner === '__none' ? !i.owner : i.owner === f.owner)) &&
      (!f.priority || i.priority === f.priority) &&
      (!f.system || i.system === f.system) &&
      (!f.source || i.source === f.source),
  );
}

function sortCell(items: WorkItem[], col: Column, lane: Lane) {
  if (isRanked(col)) {
    return [...items].sort((a, b) => (lane === 'all' ? priorityRank(a.priority) - priorityRank(b.priority) || (a.rank ?? 0) - (b.rank ?? 0) : (a.rank ?? 0) - (b.rank ?? 0)));
  }
  if (col === 'Done') return [...items].sort((a, b) => (b.done ?? '').localeCompare(a.done ?? ''));
  return [...items].sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.created.localeCompare(b.created));
}

/** Ranked columns show this many cards until asked for more: the top of the list is what's next. */
const CELL_SHOW = 8;

function Cell({ lane, col, items, highlight, readOnly, hide, dragging, rail, onOpenRail }: { lane: Lane; col: Column; items: WorkItem[]; highlight?: 'ok' | 'blocked'; readOnly: boolean; hide?: boolean; dragging?: boolean; rail?: boolean; onOpenRail?: () => void }) {
  const { setNodeRef } = useDroppable({ id: cellId(lane, col), data: { lane, col } });
  const [all, setAll] = useState(false);
  const cap = col === 'Done' ? 12 : CELL_SHOW;
  const shown = rail ? [] : all ? items : items.slice(0, cap);
  return (
    <SortableContext id={cellId(lane, col)} items={shown.map((i) => i.id)} strategy={verticalListSortingStrategy}>
      <div ref={setNodeRef} className={`cell ${rail ? 'rail' : ''} ${highlight ? 'over' : ''} ${highlight === 'blocked' ? 'blocked' : ''} ${hide ? 'phone-hide' : ''}`} aria-label={`${col}${lane !== 'all' && lane !== 'intake' ? `, ${lane}` : ''}`} role="list">
        {rail && (
          <button className="rail-open" onClick={onOpenRail} title={`Show ${COLUMN_LABEL[col]} (${items.length})`} aria-label={`Show ${COLUMN_LABEL[col]}, ${items.length} cards`}>
            <span>{COLUMN_LABEL[col]}</span>
            <b>{items.length}</b>
          </button>
        )}
        {shown.map((i) => (
          <div role="listitem" key={i.id}>
            <SortableCard item={i} disabled={readOnly} />
          </div>
        ))}
        {!rail && items.length > shown.length && (
          <button className="cell-more" onClick={() => setAll(true)}>Show {items.length - shown.length} more</button>
        )}
        {!rail && all && items.length > cap && <button className="cell-more" onClick={() => setAll(false)}>Show fewer</button>}
        {!rail && items.length === 0 && dragging && <div className="empty">Drop here</div>}
      </div>
    </SortableContext>
  );
}

/** A toolbar button that opens a small panel under it (filters, view options). Closes on Escape or a click elsewhere. */
function Pop({ label, badge, children }: { label: string; badge?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [open]);
  return (
    <div className="pop" ref={ref} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button className={`btn pop-btn ${badge ? 'on' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
        {label}
        {badge ? <span className="pop-n">{badge}</span> : null}
      </button>
      {open && <div className="pop-panel" role="dialog" aria-label={label}>{children}</div>}
    </div>
  );
}

const QUIET_DAYS = 30;
/** Waiting to be started, untouched for a month, and not urgent. */
const isQuiet = (i: WorkItem) =>
  (i.column === 'To Do' || i.column === 'Ready' || i.column === 'On Hold' || i.column === 'Waiting') && !i.expedite && i.priority !== 'P1' && i.priority !== 'P2' && daysBetween(i.touched) >= QUIET_DAYS;

export function Board() {
  const cardMode = useCardMode();
  const { state: hubState, me, role, readOnly, grader } = useHub();
  const { state, platform } = usePlatformState(hubState);
  const { requestMove, openNew } = useUi();
  const { go } = useNav();
  const cfg = state.config;
  const [bucket, setBucket] = useState<Bucket | 'all'>(() => (localStorage.getItem('cwh.bucket') as Bucket) || 'all');
  // One row of columns by default; each card carries a Project / Maintenance / Support badge. Swimlanes are optional.
  const [lanes, setLanes] = useState(() => localStorage.getItem('cwh.lanes2') === '1');
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [active, setActive] = useState<WorkItem>();
  const [overCell, setOverCell] = useState<string>();
  // On a phone the board shows one column at a time; this picks which.
  const [phoneCol, setPhoneCol] = useState<Column>('Doing');
  // Done is a slim rail until opened: finished work shouldn't take a sixth of a laptop screen.
  const [doneOpen, setDoneOpen] = useState(() => localStorage.getItem('cwh.doneOpen') === '1');
  const setDone = (v: boolean) => { setDoneOpen(v); try { localStorage.setItem('cwh.doneOpen', v ? '1' : '0'); } catch { /* private mode */ } };

  const setB = (b: Bucket | 'all') => {
    setBucket(b);
    try { localStorage.setItem('cwh.bucket', b); } catch { /* private mode */ }
  };

  // Quiet work: not started, nothing has happened on it for 30 days, and not urgent. It stays out of the columns until
  // asked for, so the board shows what is actually moving. Catch-up is where it gets dealt with.
  const [showQuiet, setShowQuiet] = useState(() => localStorage.getItem('cwh.showQuiet') === '1');
  const setQuiet = (v: boolean) => { setShowQuiet(v); try { localStorage.setItem('cwh.showQuiet', v ? '1' : '0'); } catch { /* private mode */ } };
  const filtered = useMemo(() => {
    const all = [...state.items.values()].filter((i) => !i.stale && !i.backlog && (i.column !== 'Done' || daysBetween(i.done ?? i.touched) <= DONE_DAYS));
    return applyFilters(all, f);
  }, [state.items, f]);
  const quiet = useMemo(() => new Set(filtered.filter(isQuiet).map((i) => i.id)), [filtered]);
  const visible = useMemo(() => (showQuiet || quiet.size === 0 ? filtered : filtered.filter((i) => !quiet.has(i.id))), [filtered, quiet, showQuiet]);

  const swim = bucket === 'all' && lanes;
  const intakeCount = visible.filter((i) => i.column === 'Intake' && (bucket === 'all' || !i.bucket || i.bucket === bucket)).length;
  const laneList: Lane[] = bucket !== 'all' ? [bucket] : swim ? [...BUCKETS] : ['all'];
  /** Every rendered cell (Intake is not on the board). */
  const cells: [Lane, Column][] = swim
    ? BUCKETS.flatMap((b) => BOARD_COLS.map((c) => [b, c] as [Lane, Column]))
    : laneList.flatMap((l) => BOARD_COLS.map((c) => [l, c] as [Lane, Column]));
  const cellItems = (lane: Lane, col: Column) =>
    sortCell(
      visible.filter((i) => {
        if (i.column !== col) return false;
        if (lane === 'all' || lane === 'intake') return true;
        return i.bucket === lane;
      }),
      col,
      lane,
    );
  // In a single-bucket view, ungraded intake still shows in the Intake column.
  const cellItemsFor = (lane: Lane, col: Column) =>
    bucket !== 'all' && col === 'Intake' ? sortCell(visible.filter((i) => i.column === 'Intake' && (!i.bucket || i.bucket === lane)), col, lane) : cellItems(lane, col);

  const findCell = (id: string): string | undefined => {
    if (id.startsWith('cell|')) return id;
    for (const [lane, col] of cells) if (cellItemsFor(lane, col).some((i) => i.id === id)) return cellId(lane, col);
    return undefined;
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const onStart = (e: DragStartEvent) => setActive(state.items.get(String(e.active.id)));
  const onOver = (e: DragOverEvent) => setOverCell(e.over ? findCell(String(e.over.id)) : undefined);
  const onEnd = async (e: DragEndEvent) => {
    setActive(undefined);
    setOverCell(undefined);
    const item = state.items.get(String(e.active.id));
    if (!item || !e.over) return;
    const target = findCell(String(e.over.id));
    const source = findCell(item.id);
    if (!target) return;
    const { lane, col } = parseCell(target);
    if (lane !== 'all' && lane !== 'intake' && item.bucket && item.bucket !== lane) {
      toast(`To move it to ${BUCKET_LABEL[lane]}, re-grade the item.`);
      return;
    }
    let index: number | undefined;
    if (isRanked(col) && lane !== 'all' && lane !== 'intake') {
      const list = cellItemsFor(lane, col);
      const overIdx = list.findIndex((i) => i.id === String(e.over!.id));
      index = overIdx >= 0 ? overIdx : list.filter((i) => i.id !== item.id).length;
      if (f.owner || f.priority || f.system || f.source) {
        // Filtered list: map the visible position onto the full ranked list.
        const full = [...state.items.values()].filter((i) => i.column === col && i.bucket === lane).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
        const anchor = overIdx >= 0 ? list[overIdx] : undefined;
        const others = full.filter((i) => i.id !== item.id);
        const movingDown = source === target && list.findIndex((i) => i.id === item.id) < overIdx;
        index = anchor ? others.findIndex((i) => i.id === anchor.id) + (movingDown ? 1 : 0) : others.length;
      }
      if (source === target && item.column === col) {
        if (!grader) return toast(`Only Nick re-ranks ${COLUMN_LABEL[col]} (or the team in standup).`);
        if (item.rank === index + 1 || (overIdx >= 0 && list[overIdx].id === item.id)) return;
      }
    } else if (source === target) return;
    if (isRanked(col) && lane === 'all' && source === target) return toast(`Pick a bucket to re-rank its ${COLUMN_LABEL[col]} list.`);
    // Let the drag library finish its drop before any dialog (WIP, reason, Service Desk) takes focus.
    await new Promise((r) => setTimeout(r, 0));
    await requestMove(item, col, { index });
  };

  const ack = needsAck(state, me, role);
  const unowned = noOwner(state);
  const closeable = readyToClose(state, me, role);
  const doingTotal = [...state.items.values()].filter((i) => i.column === 'Doing' && (bucket === 'all' || i.bucket === bucket)).length;
  const bucketLimit = bucket !== 'all' ? cfg.bucketWip[bucket] : undefined;
  const ownerOpts = cfg.people.filter((p) => p.role !== 'viewer');
  const nFilters = [f.owner, f.priority, f.system, f.source, platform].filter(Boolean).length;
  const boardCls = `board ${doneOpen ? 'done-open' : ''} ${bucket === 'all' && !swim ? 'mixed' : ''}`;

  return (
    <div className={`page board-page ${swim ? 'swim' : ''}`}>
      <h1 className="sr-only">Board</h1>
      <div className="toolbar board-bar">
        <div className="seg" role="group" aria-label="Bucket">
          {(['all', ...BUCKETS] as const).map((b) => (
            <button key={b} aria-pressed={bucket === b} onClick={() => setB(b)}>
              {b !== 'all' && <span className={`dot ${b}`} />}
              {b === 'all' ? 'All' : BUCKET_LABEL[b]}
            </button>
          ))}
        </div>
        <Pop label="Filter" badge={nFilters}>
          <div className="filters" role="group" aria-label="Filters">
            <select aria-label="Filter by analyst" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })}>
              <option value="">All analysts</option>
              <option value="__none">No owner</option>
              {ownerOpts.map((p) => (
                <option key={p.username} value={p.username}>{p.name}</option>
              ))}
            </select>
            <select aria-label="Filter by priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
              <option value="">All priorities</option>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
            <select aria-label="Filter by system" value={f.system} onChange={(e) => setF({ ...f, system: e.target.value })}>
              <option value="">All systems</option>
              {cfg.systems.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select aria-label="Filter by source" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
              <option value="">All sources</option>
              <option value="SD">Service Desk</option>
              <option value="Wrike">Wrike</option>
              <option value="Hub">Hub</option>
            </select>
            <PlatformSwitch counts={platformCounts(hubState, (i) => i.column !== 'Done' && !i.sourceClosed)} />
          </div>
        </Pop>
        {nFilters > 0 && <button className="btn sm ghost" onClick={() => setF(NO_FILTERS)}>Clear filters</button>}
        <Pop label="View">
          <div className="pop-rows">
            <div className="seg card-mode" role="radiogroup" aria-label="Card detail">
              <button role="radio" aria-checked={cardMode === 'simple'} onClick={() => setCardMode('simple')} title="Title, priority, owner and the one thing that matters most">Simple</button>
              <button role="radio" aria-checked={cardMode === 'detailed'} onClick={() => setCardMode('detailed')} title="Every detail on the card">Detailed</button>
            </div>
            {bucket === 'all' && (
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={lanes}
                  onChange={(e) => {
                    setLanes(e.target.checked);
                    try { localStorage.setItem('cwh.lanes2', e.target.checked ? '1' : '0'); } catch { /* ignore */ }
                  }}
                />
                Swimlanes
              </label>
            )}
            <label className="toggle">
              <input type="checkbox" checked={showQuiet} onChange={(e) => setQuiet(e.target.checked)} />
              Show quiet work (untouched {QUIET_DAYS}+ days)
            </label>
            <label className="toggle">
              <input type="checkbox" checked={doneOpen} onChange={(e) => setDone(e.target.checked)} />
              Show Done (last {DONE_DAYS} days)
            </label>
          </div>
        </Pop>
        <div className="board-needs" role="group" aria-label="Needs you">
          {grader && intakeCount > 0 && <button className="chip need" onClick={() => go('triage')} title="New work waiting to be graded">{intakeCount} to grade</button>}
          {ack.length > 0 && <button className="chip need" onClick={() => go('list', 'ack')} title={role === 'analyst' ? 'Assigned to you, not yet acknowledged' : 'Assigned but not acknowledged by the owner'}>{ack.length} not acknowledged</button>}
          {unowned.length > 0 && <button className="chip need" onClick={() => go('list', 'noowner')} title="Graded work nobody owns">{unowned.length} no owner</button>}
          {closeable.length > 0 && <button className="chip need" onClick={() => go('list', 'close')} title="Resolved in Service Desk, or all tasks done">{closeable.length} ready to close</button>}
        </div>
        <span className="grow" />
        {quiet.size > 0 && (
          <button className="chip quiet-chip" data-testid="board-quiet" aria-pressed={showQuiet} onClick={() => setQuiet(!showQuiet)} title={`Not started, nothing has happened for ${QUIET_DAYS} days, and not P1 or P2. Work through them on Catch-up.`}>
            {showQuiet ? `Hide ${quiet.size} quiet` : `${quiet.size} quiet hidden`}
          </button>
        )}
        {!readOnly && (
          <button className="btn primary" onClick={() => openNew()}>
            <Icon name="plus" /> New work
          </button>
        )}
      </div>

      <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => { setActive(undefined); setOverCell(undefined); }}>
        <div className="board-colpick" role="group" aria-label="Column to show">
          {BOARD_COLS.map((c) => (
            <button key={c} aria-pressed={phoneCol === c} onClick={() => setPhoneCol(c)}>
              {COLUMN_LABEL[c]} <span className="n">{visible.filter((i) => i.column === c && (bucket === 'all' || i.bucket === bucket)).length}</span>
            </button>
          ))}
        </div>
        <div className={`board-scroll ${swim ? 'swim' : ''}`}>
          <div className={`${boardCls} heads`} role="presentation">
            {BOARD_COLS.map((c) => c === 'Done' && !doneOpen ? <div key={c} className={`col-head rail ${c !== phoneCol ? 'phone-hide' : ''}`} /> : (
              <div key={c} className={`col-head ${c !== phoneCol ? 'phone-hide' : ''}`}>
                {COLUMN_LABEL[c]}
                <span className="n">{visible.filter((i) => i.column === c && (bucket === 'all' || i.bucket === bucket)).length}</span>
                {c === 'Doing' && (
                  <span className={`wip chip ${bucketLimit !== undefined && doingTotal > bucketLimit ? 'bad' : 'src'}`} title="Work in progress">
                    WIP {doingTotal}
                    {bucketLimit !== undefined ? ` / ${bucketLimit}` : ` / ${analysts(cfg).reduce((s, p) => s + (p.wipLimit ?? cfg.defaultWipLimit), 0)}`}
                  </span>
                )}
                {c === 'Done' && <button className="wip linkish small" onClick={() => setDone(false)} title={`Closed in the last ${DONE_DAYS} days. Click to tuck this column away.`}>Hide</button>}
              </div>
            ))}
          </div>
          {swim ? (
            <div className={boardCls}>
              {BUCKETS.map((b, k) => (
                <Fragment key={b}>
                  <div className="lane-head" style={{ gridColumn: '1 / -1', gridRow: k * 2 + 1, marginTop: k ? 10 : 0 }}>
                    <span className={`dot ${b}`} />
                    {BUCKET_LABEL[b]}
                  </div>
                  {BOARD_COLS.map((c, n) => (
                    <div key={c} className={`lane-slot ${c !== phoneCol ? 'phone-hide' : ''}`} style={{ gridColumn: n + 1, gridRow: k * 2 + 2 }}>
                      <Cell lane={b} col={c} items={cellItemsFor(b, c)} readOnly={readOnly} dragging={!!active} rail={c === 'Done' && !doneOpen} onOpenRail={() => setDone(true)} highlight={overCell === cellId(b, c) ? 'ok' : undefined} />
                    </div>
                  ))}
                </Fragment>
              ))}
            </div>
          ) : (
            <div className={`${boardCls} flat`}>
              {cells.map(([lane, c]) => (
                <Cell key={c} lane={lane} col={c} items={cellItemsFor(lane, c)} readOnly={readOnly} hide={c !== phoneCol} dragging={!!active} rail={c === 'Done' && !doneOpen} onOpenRail={() => setDone(true)} highlight={overCell === cellId(lane, c) ? 'ok' : undefined} />
              ))}
            </div>
          )}
        </div>
        <DragOverlay>{active && <div className="card overlay"><CardBody item={active} /></div>}</DragOverlay>
      </DndContext>
    </div>
  );
}
