// My work as a list with the timer (the "listView" switch). This file only draws: the queue, the clock, the sheets
// and every action come from the player (src/views/Player.tsx), so both views follow the same rules.
import { useMemo, useState, type ReactNode } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { useNav } from '../nav';
import { Icon, PriorityChip } from '../components/ui';
import { Art } from '../components/player/Art';
import { PlayerAnswer, PlayerAsks, PlayerSteps } from '../components/InTicket';
import type { LiveClock } from '../components/player/clock';
import { nowMs as clockNow } from '../clock/useClock';
import { fmtClock } from '../model/clock';
import { businessMinutesBetween, fmtBusiness, standardOf } from '../model/comms';
import { findPerson, systemName } from '../model/logic';
import type { Nudge } from '../model/desk';
import type { MyItem } from '../model/mywork';
import { artFor, dayLine, fmtMinutes, kindWords, panelKind, requesterLine, type PlayerView } from '../model/player';
import { FIRST_SCREEN, fmtHm, listSections, rowMinutes, whereTodayWent, type BarMode } from '../model/listview';
import { owedTitle } from '../model/updates';
import type { WorkItem } from '../model/types';
import '../calm/listview.css';

const first = (n?: string) => (n ?? '').split(' ')[0];

export interface ListViewProps {
  view: PlayerView;
  clock: LiveClock;
  mode: BarMode;
  label: string;
  /** Minutes already logged today on the item that's on. */
  logged: number;
  /** A project: the part that is this person's now. */
  taskTitle?: string;
  /** The player's Done / Stuck / Pause sheet, when one is open. It shows in the clock bar. */
  sheet: ReactNode;
  sheetOpen: boolean;
  /** The player's one quiet line (away, still on this?, unlogged time, why it stopped). */
  lines: ReactNode;
  offer: ReactNode;
  /** The player's card for something owed (a nudge, a message for the team, a requester update), once a row opened it. */
  card: ReactNode;
  cardFor?: string;
  nudges: Nudge[];
  finished: number;
  pop?: { open: boolean; toggle: () => void };
  /** "Pop out when I start" (the "miniStay" switch). */
  popTick?: ReactNode;
  onStart: (x: MyItem) => void;
  onPause: () => void;
  onResume: () => void;
  onDone: () => void;
  onStuck: () => void;
  onStopOther: () => void;
  onNudge: (askId: string) => void;
  onRelay: (askId: string) => void;
  onUpdate: (itemId: string) => void;
  onTake: (i: WorkItem) => void;
}

export function ListView(p: ListViewProps) {
  const { state, me, commit, readOnly, role } = useHub();
  const ui = useUi();
  const { go } = useNav();
  const { view, clock, mode } = p;
  const [more, setMore] = useState(false);
  const cfg = state.config;
  const cur = view.current;
  const item = cur?.item;
  const day = clock.day;
  const { doing, next } = useMemo(() => listSections(view), [view]);
  const shownNext = more ? next : next.slice(0, FIRST_SCREEN);
  const onBar = mode === 'timing' || mode === 'paused' || mode === 'urgent' ? item : undefined;
  const other = mode === 'other' && clock.running ? state.items.get(clock.running) : undefined;

  // Unconfirmed time on this computer's clock today, by item (the running stretch included).
  const onClock = useMemo(() => {
    const ids = new Set([...Object.keys(clock.state.pending[day] ?? {}), ...(clock.running ? [clock.running] : [])]);
    return Object.fromEntries([...ids].map((id) => [id, clock.elapsed(id)]));
  }, [clock, day]);
  const split = useMemo(() => whereTodayWent(state, me, day, onClock, view.onSupport), [state, me, day, onClock, view.onSupport]);
  const widest = Math.max(1, ...split.rows.map((r) => r.minutes), split.interruptions.minutes);
  const std = standardOf(cfg);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const open = useMemo(() => { const t = clockNow(); return businessMinutesBetween(standardOf(cfg), new Date(t), new Date(t + 60_000)) > 0; }, [clock.now, cfg]);

  const owed = p.nudges.length + view.relays.length + (view.updates?.total ?? 0) + (view.onSupport && view.intake > 0 ? 1 : 0);
  const barKind = mode === 'timing' && item ? panelKind(item) : mode === 'urgent' ? 'p1' : mode === 'other' ? 'ticket' : 'calm';

  const row = (x: MyItem, section: 'doing' | 'next') => {
    const i = x.item;
    const isOn = onBar?.id === i.id && (mode === 'timing' || mode === 'paused');
    const mins = rowMinutes(state, me, i.id, day, onClock[i.id] ?? 0);
    const sys = systemName(cfg.systems, i.system) ?? i.system;
    const isNew = view.handed.some((h) => h.item.id === i.id);
    return (
      <li key={i.id} className={`lv-row k-${panelKind(i)}${isOn ? ' on' : ''}`} data-testid="lv-row" data-item={i.id} data-section={section} data-state={isOn ? mode : ''}>
        <Art kind={artFor(state, i)} size={38} />
        <span className="lv-text">
          <button type="button" className="lv-title" onClick={() => ui.openItem(i.id)} title="Open the ticket" data-testid="lv-open">{i.title}</button>
          <span className="lv-meta">{[isNew ? 'New for you' : '', kindWords(i).replace(/^Ticket /, ''), sys, requesterLine(i)].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="lv-side">
          <PriorityChip p={i.priority} />
          <span className="lv-time" data-testid="lv-time">{mins > 0 ? `${fmtHm(mins)} today` : ''}</span>
        </span>
        <span className="lv-act">
          {isNew && !readOnly && <button type="button" className="btn sm ghost" onClick={() => void commit([{ type: 'item.ack', item: i.id, data: {} }])} data-testid="lv-gotit">Got it</button>}
          {readOnly ? null : isOn && mode === 'timing' ? (
            <button type="button" className="btn sm primary" onClick={p.onPause} title="The clock is on this one. Press to pause" data-testid="lv-timing">Timing</button>
          ) : isOn ? (
            <button type="button" className="btn sm primary" onClick={p.onResume} data-testid="lv-resume">Resume</button>
          ) : (
            <button type="button" className="btn sm" onClick={() => p.onStart(x)} data-testid="lv-start">Start</button>
          )}
        </span>
      </li>
    );
  };

  return (
    <>
      {/* ------------------------------------------------ the clock bar: always on screen */}
      <section className={`lv-bar k-${barKind}${p.sheetOpen ? ' has-sheet' : ''}${mode === 'paused' ? ' paused' : ''}`} aria-label="The clock" data-testid="lv-bar" data-mode={mode} data-item={onBar?.id ?? other?.id ?? ''}>
        <div className="lv-bar-main">
          {onBar ? (
            <>
              <div className="lv-bar-what">
                <p className="pl-eyebrow" data-testid="pl-label">{p.label}</p>
                <h2 className="lv-bar-title" data-testid="pl-title">{onBar.title}</h2>
                <p className="pl-meta">{[kindWords(onBar), onBar.priority, requesterLine(onBar), dayLine(state, onBar, new Date(clock.now))].filter(Boolean).join(' · ')}</p>
                {p.taskTitle && mode !== 'urgent' && <p className="pl-meta" data-testid="pl-task">Your part now: <strong>{p.taskTitle}</strong></p>}
                <PlayerSteps item={onBar} />
              </div>
              {mode !== 'urgent' && <span className={`pl-clock${mode === 'paused' ? ' off' : ''}`} data-testid="pl-clock" role="timer" aria-label="Time on it today, not logged yet">{fmtClock(clock.elapsed(onBar.id))}</span>}
              {!p.sheetOpen && !readOnly && cur && (
                <div className="lv-bar-btns" data-testid="pl-controls">
                  {mode === 'urgent' ? (
                    <button type="button" className="pl-btn is-main" onClick={() => p.onStart(cur)} data-testid="pl-start">Start</button>
                  ) : mode === 'paused' ? (
                    <button type="button" className="pl-btn is-main" onClick={p.onResume} data-testid="pl-resume">Resume</button>
                  ) : (
                    <button type="button" className="pl-btn" onClick={p.onPause} data-testid="pl-pause-btn">Pause</button>
                  )}
                  {mode !== 'urgent' && view.started && (
                    <>
                      <button type="button" className="pl-btn" onClick={p.onStuck} data-testid="pl-stuck-btn">Stuck</button>
                      <button type="button" className={`pl-btn${mode === 'timing' ? ' is-main' : ''}`} onClick={p.onDone} data-testid="pl-done-btn"><Icon name="check" size={18} />Done</button>
                    </>
                  )}
                </div>
              )}
            </>
          ) : other ? (
            <>
              <div className="lv-bar-what">
                <p className="pl-eyebrow" data-testid="pl-label">The clock is on</p>
                <h2 className="lv-bar-title">{other.title}</h2>
                <p className="pl-meta">It isn’t in your list any more. Pause it here; its minutes are asked about once it has stopped.</p>
              </div>
              <span className="pl-clock" data-testid="pl-clock" role="timer">{fmtClock(clock.elapsed(other.id))}</span>
              {!readOnly && <div className="lv-bar-btns"><button type="button" className="pl-btn" onClick={p.onStopOther}>Pause</button></div>}
            </>
          ) : (
            <div className="lv-bar-what" data-testid="lv-idle">
              <h2 className="lv-bar-title">Nothing is being timed.</h2>
              <p className="pl-meta">
                {!item ? (view.empty === 'waiting' ? 'Everything of yours is waiting on someone else.' : 'Your list is clear.')
                  : readOnly ? 'This is a view-only window.'
                    : open ? 'Press Start on a row when you begin. Pause asks what came up, in one tap.'
                      : 'It’s outside business hours. Press Start on a row if you’re working.'}
              </p>
            </div>
          )}
        </div>
        {onBar && mode !== 'urgent' && !p.sheetOpen && (
          <p className="lv-bar-note">
            <span data-testid="pl-today">{p.logged > 0 ? `${fmtMinutes(p.logged)} logged on it today` : 'No time logged on it today'}</span>
            <span> · {mode === 'paused' ? 'Paused. Nothing is logged until you’ve seen the minutes.' : 'The clock is on this PC only. Nothing is logged until you’ve seen the minutes.'}</span>
            {p.pop && <button type="button" className="pl-x pl-popout" onClick={p.pop.toggle} aria-pressed={p.pop.open} data-testid="pl-popout" title="A small window that stays on top of your other apps, with the clock, Pause, Done and Stuck. It closes when this hub tab closes.">{p.pop.open ? 'Close the small window' : 'Pop out'}</button>}
            {p.popTick}
          </p>
        )}
        {p.lines}
        {onBar && <PlayerAnswer item={onBar} />}
        {p.offer}
        {p.sheet}
      </section>

      {p.card && <section className="pl-stage k-update lv-card-open" aria-label="Owed" data-testid="lv-card" data-for={p.cardFor ?? ''}>{p.card}</section>}

      <div className="lv-grid">
        <div className="lv-main">
          <div className="lv-asks"><PlayerAsks /></div>

          {owed > 0 && (
            <section className="lv-card" aria-labelledby="lv-owed-h" data-testid="lv-owed">
              <h2 id="lv-owed-h">Owed first <span className="n">{owed}</span>{view.updates && view.updates.total > 0 && <span className="note">Requester updates come before normal work, the same as in the player</span>}</h2>
              <ul className="lv-rows">
                {view.onSupport && view.intake > 0 && (
                  <li className="lv-row k-update">
                    <Art kind="ticket" size={38} />
                    <span className="lv-text"><span className="lv-title plain">{view.intake} new {view.intake === 1 ? 'ticket' : 'tickets'} to file</span><span className="lv-meta">New tickets come before your own work while you’re on support</span></span>
                    <span className="lv-side" />
                    <span className="lv-act"><button type="button" className="btn sm" onClick={() => go('triage')} data-testid="pl-go-intake">Go to Intake</button></span>
                  </li>
                )}
                {p.nudges.map((n) => (
                  <li key={n.ask.id} className={`lv-row k-update${p.cardFor === n.ask.id ? ' on' : ''}`} data-testid="lv-nudge-row">
                    <Art kind={artFor(state, n.item)} size={38} />
                    <span className="lv-text"><button type="button" className="lv-title" onClick={() => ui.openItem(n.item.id)}>{n.item.title}</button><span className="lv-meta">Dispatch is asking where this is. One tap answers it</span></span>
                    <span className="lv-side"><PriorityChip p={n.item.priority} /></span>
                    <span className="lv-act"><button type="button" className="btn sm primary" onClick={() => p.onNudge(n.ask.id)} data-testid="lv-answer">Answer</button></span>
                  </li>
                ))}
                {view.relays.map((r) => (
                  <li key={r.ask.id} className={`lv-row k-update${p.cardFor === r.ask.id ? ' on' : ''}`} data-testid="lv-relay-row">
                    <Art kind={artFor(state, r.item)} size={38} />
                    <span className="lv-text"><button type="button" className="lv-title" onClick={() => ui.openItem(r.item.id)}>{r.item.title}</button><span className="lv-meta">{first(findPerson(cfg, r.ask.from)?.name)} {r.relay.what === 'done' ? 'finished it' : 'is stuck'} · tell the requester</span></span>
                    <span className="lv-side"><PriorityChip p={r.item.priority} /></span>
                    <span className="lv-act"><button type="button" className="btn sm primary" onClick={() => p.onRelay(r.ask.id)} data-testid="lv-write-relay">Write it</button></span>
                  </li>
                ))}
                {(view.updates?.batch ?? []).map((u) => (
                  <li key={u.item.id} className={`lv-row k-update${p.cardFor === u.item.id ? ' on' : ''}`} data-testid="lv-update-row" data-item={u.item.id}>
                    <Art kind={artFor(state, u.item)} size={38} />
                    <span className="lv-text">
                      <button type="button" className="lv-title" onClick={() => ui.openItem(u.item.id)}>{owedTitle(u, new Date(clock.now))}</button>
                      <span className="lv-meta">#{u.item.source_id} · {u.item.title} · {u.status.lateMinutes > 0 ? `${fmtBusiness(std, u.status.lateMinutes)} late` : 'due today'}</span>
                    </span>
                    <span className="lv-side"><PriorityChip p={u.item.priority} /></span>
                    <span className="lv-act"><button type="button" className="btn sm primary" onClick={() => p.onUpdate(u.item.id)} data-testid="lv-write">Write it</button></span>
                  </li>
                ))}
              </ul>
              {view.updates && view.updates.total > 0 && (view.updates.workFirst || view.updates.batch.length === 0 || view.updates.rest > 0) && (
                <p className="lv-foot" data-testid="pl-updates-rest">
                  {view.updates.workFirst ? `Three sent in a row. ${view.updates.total} more after this piece of work.`
                    : view.updates.batch.length === 0 ? `${view.updates.total} put off for now.`
                      : `and ${view.updates.rest} more, after one piece of work`}
                </p>
              )}
            </section>
          )}

          <section className="lv-card" aria-label="Your list" data-testid="lv-list">
            <h2>In progress <span className="n">{view.limit ? `${view.limit - view.free} of ${view.limit}` : doing.length}</span></h2>
            {doing.length === 0 ? <p className="lv-foot">Nothing is in progress.</p> : <ul className="lv-rows" data-testid="lv-doing">{doing.map((x) => row(x, 'doing'))}</ul>}

            <h2>Up next <span className="n">{next.length > shownNext.length ? `${shownNext.length} of ${next.length}` : next.length}</span><span className="note">In rank order.{view.limit ? ' At your limit, Start asks what to pause.' : ''}</span></h2>
            {next.length === 0 ? (
              view.ready && !item ? (
                <ul className="lv-rows">
                  <li className={`lv-row k-${panelKind(view.ready)}`} data-testid="lv-ready">
                    <Art kind={artFor(state, view.ready)} size={38} />
                    <span className="lv-text"><button type="button" className="lv-title" onClick={() => ui.openItem(view.ready!.id)} data-testid="pl-ready">{view.ready.title}</button><span className="lv-meta">Top of Ready, and nobody has it yet</span></span>
                    <span className="lv-side"><PriorityChip p={view.ready.priority} /></span>
                    <span className="lv-act">{!readOnly && <button type="button" className="btn sm" onClick={() => p.onTake(view.ready!)} data-testid="pl-take">Take it</button>}</span>
                  </li>
                </ul>
              ) : <p className="lv-foot">{item ? 'Nothing is waiting behind what’s in progress.' : 'Nothing is waiting.'}</p>
            ) : <ol className="lv-rows" data-testid="lv-next">{shownNext.map((x) => row(x, 'next'))}</ol>}

            <p className="lv-foot" data-testid="lv-counts">
              {next.length > FIRST_SCREEN && <><button type="button" className="linkish" onClick={() => setMore(!more)} data-testid="lv-more">{more ? `Show the first ${FIRST_SCREEN}` : `and ${next.length - FIRST_SCREEN} more`}</button> · </>}
              Waiting {view.waiting.length}{view.held.length > 0 ? ` · After your support shift ${view.held.length}` : ''} · Finished today {p.finished}
            </p>
          </section>
        </div>

        {/* ------------------------------------------------ where today went */}
        <aside className="lv-card lv-day" aria-labelledby="lv-day-h" data-testid="lv-day">
          <h3 id="lv-day-h">Where today went</h3>
          <p className="lv-big" data-testid="lv-total">{fmtHm(split.total)}</p>
          <p className="lv-small">tracked today{split.total > 0 ? `: ${fmtHm(split.logged)} logged, ${fmtHm(split.onClock)} still on the clock` : ''}</p>
          <dl className="lv-bars">
            {split.rows.map((r) => (
              <div key={r.key} className="lv-barrow" data-testid={`lv-split-${r.key}`}>
                <dt>{r.label}</dt>
                <dd><i style={{ width: `${r.minutes > 0 ? Math.max(3, (r.minutes / widest) * 100) : 0}%` }} aria-hidden="true" /><b>{fmtHm(r.minutes)}</b></dd>
              </div>
            ))}
            <div className="lv-barrow lost" data-testid="lv-split-interruptions">
              <dt>Interruptions</dt>
              <dd><i style={{ width: `${split.interruptions.minutes > 0 ? Math.max(3, (split.interruptions.minutes / widest) * 100) : 0}%` }} aria-hidden="true" /><b>{fmtHm(split.interruptions.minutes)}</b></dd>
            </div>
          </dl>
          <p className="lv-small" data-testid="lv-intr-note">
            {split.interruptions.count === 0 ? 'No interruptions logged today.'
              : `${split.interruptions.count} ${split.interruptions.count === 1 ? 'interruption' : 'interruptions'} today, ${split.interruptions.timed} timed. One is timed from Pause until you come back; it isn’t part of the time tracked above.`}
          </p>
          <p className="lv-small lv-privacy" data-testid="lv-privacy">
            The running clock stays on this computer. Minutes you confirm at Done or Stuck are logged in the team’s shared folder, where the team’s pages show logged hours.
            {role === 'manager' ? ' How long interruptions took is saved there too: the hub’s pages show it to you, and to each person for their own.' : ' How long your interruptions took is saved there too: the hub’s pages show it only to you and your manager.'}
            {' '}Like every change, logged hours are in the audit log, which managers and leadership can open; interruption minutes are left out of it for anyone but your manager.
          </p>
        </aside>
      </div>
    </>
  );
}
