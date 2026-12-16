// The analyst's side of sprint planning: a running pick-up bin of project work in priority order. Take any of the
// first five that fit your hours; reaching further down asks for a one-tap reason (Nick sees items people keep
// passing over). Your hours are your own: project time this sprint minus what support and walk-ups usually take.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { useSdAssign } from '../components/ServiceDesk';
import { PriorityChip, SourceBadge, toast } from '../components/ui';
import { findPerson } from '../model/logic';
import { myBin, PICK_WINDOW, SKIP_REASONS, type BinRow } from '../model/pickup';
import { planHours, sprintStats, workDone } from '../model/sprints';
import type { WorkItem } from '../model/types';

const h = (n: number) => `${Math.round(n * 10) / 10}h`;

export function PickupBin({ n, label }: { n: number; label: string }) {
  const { state, me, commit, readOnly } = useHub();
  const { openItem, openRollover } = useUi();
  const sdAssign = useSdAssign();
  const [asking, setAsking] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const { rows, room } = useMemo(() => myBin(state, me, n), [state, me, n]);
  const mine = useMemo(() => sprintStats(state, n).items.filter((i) => i.owner === me), [state, me, n]);
  const name = (u?: string) => (u ? findPerson(state.config, u)?.name ?? u : '');
  const visible = rows.filter((r) => showAll || r.status !== 'owned').slice(0, showAll ? 80 : 30);
  const windowIds = rows.filter((r) => r.status === 'pick').map((r) => r.item.id);

  const [sizing, setSizing] = useState<{ id: string; reason?: string } | null>(null);
  const take = async (r: BinRow, reason?: string, effort?: number) => {
    if (!r.item.effort && !effort) { setAsking(null); setSizing({ id: r.item.id, reason }); return; }
    setBusy(true);
    const skipped = reason ? rows.filter((x) => x.status === 'pick' && x.position < r.position).map((x) => x.item.id) : undefined;
    const ok = await commit([{ type: 'sprint.pick', item: r.item.id, data: { n, ...(reason ? { reason, skipped } : {}), ...(effort ? { effort } : {}) } }]);
    let sd = 'skipped';
    if (ok && r.item.source === 'SD' && !r.item.ownerFromSource && !r.item.sourceClosed) sd = await sdAssign(r.item, me);
    setBusy(false);
    setAsking(null);
    setSizing(null);
    if (ok) toast(`“${r.item.title}” is in your ${label}.${sd === 'done' ? ' Assigned to you in Service Desk too.' : ''}`);
  };
  const handBack = async (i: WorkItem) => {
    if (await commit([{ type: 'sprint.pick', item: i.id, data: { n: null } }])) toast(`Handed “${i.title}” back to the bin. You still own it; ask Nick to reassign it if someone else should.`);
  };

  const committed = state.sprintCommits?.[String(n)]?.[me];
  const confirmPlan = async () => {
    if (await commit([{ type: 'sprint.commit', data: { n } }])) toast(`Plan confirmed: ${mine.length} item${mine.length === 1 ? '' : 's'}, ${h(mine.reduce((t, i) => t + planHours(i), 0))}.`);
  };

  const pct = room.available ? Math.min(100, ((room.planned + room.held) / room.available) * 100) : 100;
  const heldPct = room.available ? Math.min(100, (room.held / room.available) * 100) : 0;
  return (
    <section className="panel mw-panel pickup" aria-labelledby="pu-h" data-testid="pickup-bin">
      <div className="mw-panel-head wrap">
        <h2 id="pu-h">Pick up project work</h2>
        <span className="muted small">In priority order. Take any of the first {PICK_WINDOW} that fit; reaching further down asks why.</span>
      </div>
      <div className="pickup-room" data-testid="my-room">
        <div className="sp-bar pickup-bar" role="meter" aria-valuemin={0} aria-valuemax={room.available} aria-valuenow={room.planned + room.held} aria-label="Your project hours this sprint">
          {heldPct > 0 && <span className="held" style={{ width: `${heldPct}%` }} />}
          {pct - heldPct > 0 && <span style={{ width: `${pct - heldPct}%` }} />}
        </div>
        <div className="small">
          <strong>{h(Math.max(0, room.room))} free</strong> of your {h(room.available)} project hours in {label}
          <span className="muted"> · {h(room.planned)} planned{room.held ? ` · ${h(room.held)} held back for the support and walk-ups you usually get` : ''}</span>
        </div>
      </div>

      {mine.length > 0 && (
        <div className="pickup-mine">
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <h3 className="grow">Your {label}</h3>
            {committed ? <span className="chip ok" data-testid="plan-committed">Plan confirmed {new Date(committed).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
              : !readOnly && <button className="btn sm primary" data-testid="plan-commit" onClick={() => void confirmPlan()}>Confirm my plan</button>}
          </div>
          {!committed && <p className="small muted">Confirming tells Nick this is what you will work on this sprint. Anything that won't fit, hand back now rather than carry it.</p>}
          <ul className="planner-cards">
            {mine.map((i) => (
              <li key={i.id} className="planner-card">
                <div className="grow planner-card-main">
                  <div className="row planner-card-meta"><PriorityChip p={i.priority} /><SourceBadge item={i} /><span className="small muted">{h(planHours(i))} · {i.backlog ? 'from the backlog' : i.column}</span></div>
                  <button className="linkish planner-title" onClick={() => openItem(i.id)}>{i.title}</button>
                </div>
                {!readOnly && !workDone(i) && <button className="btn sm ghost" onClick={() => void handBack(i)}>Hand back</button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ol className="pickup-list">
        {visible.map((r) => (
          <li key={r.item.id} className={`pickup-row s-${r.status}`} data-status={r.status}>
            <span className="pickup-pos" aria-label={`Number ${r.position} in the bin`}>{r.position}</span>
            <div className="grow planner-card-main">
              <div className="row planner-card-meta">
                <PriorityChip p={r.item.priority} />
                <SourceBadge item={r.item} />
                {r.item.expedite && <span className="chip bad">Expedited</span>}
                {(r.status === 'carried' || r.status === 'decide') && <span className="chip warn">Carried over</span>}
                <span className="small muted">{r.item.effort ? h(r.hours) : 'no size yet: you size it'}{r.item.system ? ` · ${state.config.systems.find((s) => s.id === r.item.system)?.name ?? ''}` : ''}</span>
              </div>
              <button className="linkish planner-title" onClick={() => openItem(r.item.id)}>{r.item.title}</button>
              {sizing?.id === r.item.id && (
                <div className="pickup-why" role="group" aria-label="How big is it?">
                  <span className="small">No size yet. About how long will it take you?</span>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {[[1, '½ hour'], [2, '2.5 hours'], [3, '6 hours'], [4, '20 hours']].map(([e, l]) => (
                      <button key={e} className="btn sm" disabled={busy || planHours({ effort: e as number }) > room.room + 0.01} onClick={() => void take(r, sizing.reason, e as number)}>{l}</button>
                    ))}
                    <button className="btn sm ghost" onClick={() => setSizing(null)}>Cancel</button>
                  </div>
                  <span className="small muted">Bigger than 20 hours? Ask Nick to split it into tasks.</span>
                </div>
              )}
              {asking === r.item.id && (
                <div className="pickup-why" role="group" aria-label="Why this one instead of the ones above?">
                  <span className="small">Passing over {windowIds.filter((id) => rows.find((x) => x.item.id === id)!.position < r.position).length} higher-priority item(s). Why?</span>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {SKIP_REASONS.map((why) => <button key={why} className="btn sm" disabled={busy} onClick={() => void take(r, why)}>{why}</button>)}
                    <button className="btn sm ghost" onClick={() => setAsking(null)}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
            <div className="pickup-act">
              {readOnly ? null
                : r.status === 'pick' ? <button className="btn sm primary" disabled={busy} onClick={() => void take(r)}>Take it</button>
                : r.status === 'carried' ? <button className="btn sm primary" disabled={busy} onClick={() => void take(r)}>Keep it</button>
                : r.status === 'decide' ? <button className="btn sm danger" onClick={() => openRollover(r.item)} data-testid="bin-decide">Rolled twice: decide</button>
                : r.status === 'reach' ? <button className="btn sm" disabled={busy} onClick={() => setAsking(r.item.id)}>Take it…</button>
                : <span className="small muted">{r.status === 'owned' ? `${name(r.item.owner)}’s` : r.status === 'split' ? 'Split into tasks first' : `Needs ${h(r.hours)}, you have ${h(Math.max(0, room.room))}`}</span>}
            </div>
          </li>
        ))}
        {!visible.length && <li className="muted small planner-empty">Nothing in the bin right now.</li>}
      </ol>
      <button className="linkish small" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Hide work other people own' : 'Show work other people own too'}</button>
    </section>
  );
}
