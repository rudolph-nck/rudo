// My work as a player: one item on, what's next on the left, the ticket on the right. Behind the "player" switch;
// with it off this file isn't used. The order is the hub's own (focusPlan); this only decides how it's shown.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { ItemDrawer } from '../components/ItemDrawer';
import { Icon, PriorityChip } from '../components/ui';
import { useNow } from './Notifications';
import { useNav } from '../nav';
import { findPerson, todayISO } from '../model/logic';
import { isEscalated, type MyItem } from '../model/mywork';
import {
  artFor, canAutoStart, closedInSd, dayLine, doneKind, fmtDay, fmtMinutes, kindWords, lookAgainDue, minutesToday, offerTicket, panelKind, pauseLabel, playerView,
  relayedDone, requesterLine, tallyKind, waitPhrase, TICKET_AFTER_MINUTES, type PauseReason, type PlayerCard,
} from '../model/player';
import { isOn } from '../model/features';
import { UpdateCard } from '../components/player/UpdateCard';
import { MiniPlayer, useMini } from '../components/player/Mini';
import { useMiniAuto, useSharedMini } from '../components/player/miniShared';
import { pendingSheet } from '../model/ministay';
import { Art } from '../components/player/Art';
import { usePlayerClock } from '../components/player/clock';
import { usePlayerPrefs } from '../components/player/prefs';
import { DoneSheet, PauseSheet, RelayCard, StuckSheet, UrgentSheet, timeEvent } from '../components/player/sheets';
import { dayKey, fmtClock, fmtSpan, roundMinutes as clockRound } from '../model/clock';
import { deskOn, nudgesFor } from '../model/desk';
import { NudgeForm } from '../components/desk/Nudge';
import { useTyping } from '../components/desk/useDesk';
import { PlayerAnswer, PlayerAsks, PlayerSteps, StepsLeft } from '../components/InTicket';
import { nowMs as clockNow } from '../clock/useClock';
import { barMode, interruptionTime, type WorkView } from '../model/listview';
import { ListView } from './ListView';

const first = (n?: string) => (n ?? '').split(' ')[0];
const PAUSE_ICON = <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.500" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1.500" fill="currentColor" /></svg>;
const PLAY_ICON = <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5.500v13a1 1 0 0 0 1.500.860l10.500-6.500a1 1 0 0 0 0-1.720L9.500 4.640A1 1 0 0 0 8 5.500z" fill="currentColor" /></svg>;
const STUCK_ICON = <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.200" strokeLinecap="round"><circle cx="12" cy="12" r="8.500" /><path d="M12 7.500V12l3 2" /></svg>;

function Row({ x, onClick, sub, testid }: { x: MyItem; onClick?: () => void; sub?: ReactNode; testid?: string }) {
  const { state } = useHub();
  const i = x.item;
  const body = (
    <>
      <Art kind={artFor(state, i)} size={38} />
      <span className="pl-row-text">
        <span className="t">{i.title}</span>
        <span className="m">{sub ?? [kindWords(i), i.requester].filter(Boolean).join(' · ')}</span>
      </span>
      <PriorityChip p={i.priority} />
    </>
  );
  return <li className={`pl-item k-${panelKind(i)}`}>{onClick ? <button type="button" onClick={onClick} data-testid={testid}>{body}</button> : <div>{body}</div>}</li>;
}

export function Player({ rest, head, choice, headless }: {
  rest: ReactNode;
  /** The dispatcher's desk: the way back to it, while on support. */
  head?: ReactNode;
  /** Player or List (the "listView" switch): this person's choice, and how to change it. Absent with the switch off. */
  choice?: { view: WorkView; set: (v: WorkView) => void };
  /** The "miniStay" switch: My work is not on screen, and this player only draws the small window that stayed open. */
  headless?: boolean;
}) {
  const { state, me, commit, readOnly } = useHub();
  const ui = useUi();
  const { go } = useNav();
  const now = useNow(60_000);
  const clock = usePlayerClock();
  const [prefs, setPrefs] = usePlayerPrefs(me);
  const updatesOn = isOn(state.config, 'updatesFirst');
  // The list view: the same queue, clock, sheets and actions as below, shown as rows (src/views/ListView.tsx).
  const list = choice?.view === 'list';
  /** The same switch saves how long each tallied interruption took, in both views. */
  const timesOn = isOn(state.config, 'listView');
  const [listUpd, setListUpd] = useState<string | null>(null); // the owed update opened from the list
  const view = useMemo(() => playerView(state, me, now, prefs, { updates: updatesOn }), [state, me, now, prefs, updatesOn]);
  const [sheet, setSheet] = useState<'done' | 'stuck' | 'pause' | 'urgent' | null>(null);
  const [ask, setAsk] = useState<MyItem | null>(null); // "Play this one now?"
  const [offer, setOffer] = useState<{ why: PauseReason; minutes: number } | null>(null);
  const [more, setMore] = useState(false);
  const [restOpen, setRestOpen] = useState(false);
  const after = useRef<string | null>(null);
  const [pickedRelay, setPickedRelay] = useState<string | null>(null);
  // The mini player (a small always-on-top window), where the browser offers it.
  // With the "miniStay" switch the small window belongs to the whole hub and stays open on other pages; otherwise
  // it is this page's own and closes with it.
  const ownMini = useMini();
  const shared = useSharedMini();
  const mini = shared?.mini ?? ownMini;
  const attach = shared?.attach;
  useEffect(() => (attach && !headless ? attach() : undefined), [attach, headless]);
  const [autoPop, setAutoPop] = useMiniAuto(me);
  /** "Pop out when I start": must be called straight from the click (the browser only opens it on a press). Never an error. */
  const popOnStart = () => { if (shared && autoPop && !mini.win) void mini.open(true); };
  const [miniSheet, setMiniSheet] = useState<'done' | 'stuck' | 'urgent' | null>(null); // a sheet shown in the small window
  const [miniPause, setMiniPause] = useState(false); // "What came up?" shown in the small window
  const cfg = state.config;
  const today = todayISO(now);
  const cur = view.current;
  const item = cur?.item;
  // Running or paused is the clock's to say. Opening the hub never starts it: what's in progress shows paused.
  const paused = !!item && view.started && clock.running !== item.id;
  const pausedFor = paused && clock.state.interrupted?.item === item?.id ? (clock.state.interrupted.kind as PauseReason) : undefined;
  const meName = first(findPerson(cfg, me)?.name) || me;

  // Close a sheet when the item it was about is no longer the one that's on.
  useEffect(() => { setSheet(null); setAsk(null); }, [item?.id]);

  /** Back from an interruption that was tallied: save how long it took (the "listView" switch). Nothing is asked. */
  const saveInterruption = (forItem: string, why: PauseReason | undefined, ms: number) => {
    if (!timesOn || !prefs.intr) return;
    const ev = interruptionTime(state.interrupts ?? [], me, prefs.intr, forItem, why, ms);
    if (prefs.intr.item === forItem) setPrefs({ intr: undefined });
    if (ev) void commit([ev]);
  };
  const start = async (x: MyItem) => {
    const i = x.item;
    const ok = i.column === 'Doing' ? true : i.owner !== me ? await ui.pickUp(i) : await ui.requestMove(i, 'Doing');
    if (!ok) return false;
    // Starting something while paused for an interruption ends the interruption.
    const was = clock.state.interrupted;
    if (was && !clock.running) saveInterruption(was.item, was.kind as PauseReason, clockNow() - was.at);
    setPrefs((p) => ({ pin: i.id, passed: (p.passed ?? []).filter((id) => id !== i.id), tookOver: isEscalated(x) ? [...new Set([...(p.tookOver ?? []), i.id])] : p.tookOver }));
    clock.start(i.id);
    return true;
  };
  /** A deliberate switch: what was on stays in progress, and a P1 that already took over doesn't grab the player back. */
  const playNow = async (x: MyItem) => {
    popOnStart();
    setAsk(null);
    setSheet(null);
    const urgent = [cur, ...view.also, ...view.upNext].filter((y): y is MyItem => !!y && isEscalated(y)).map((y) => y.item.id);
    if (await start(x)) setPrefs((p) => ({ tookOver: [...new Set([...(p.tookOver ?? []), ...urgent])] }));
  };

  /** Done or Stuck went through: the next one comes up (and starts, when nothing needs asking). */
  const getNext = (fromId: string) => {
    setSheet(null);
    after.current = fromId;
    // Finished or parked while still paused for an interruption: the interruption ends here, so a later Start
    // can't save hours against it.
    const was = clock.state.interrupted;
    if (prefs.intr?.item === fromId) {
      if (was?.item === fromId) saveInterruption(fromId, was.kind as PauseReason, clockNow() - was.at);
      else setPrefs({ intr: undefined });
    }
    // A piece of real work is finished or parked: owed updates may play again (at most three in a row).
    setPrefs((p) => ({ pin: undefined, passed: [...new Set([...(p.passed ?? []), fromId])], updRun: 0 }));
  };
  /** An owed update went out (or was already told): the next one comes up, or real work after three in a row. */
  const updateSent = (id: string) => {
    // In the list nothing starts by itself after a message: the clock stays where the person put it.
    if (!list) after.current = `upd:${id}`;
    setPrefs((p) => ({ updRun: (p.updRun ?? 0) + 1, updLater: (p.updLater ?? []).filter((x) => x !== id) }));
  };
  useEffect(() => {
    const from = after.current;
    if (!from) return;
    if (prefs.pin === from) return; // the change hasn't landed yet
    if (from.startsWith('upd:') && (view.updates?.batch ?? []).some((u) => `upd:${u.item.id}` === from)) return; // nor has this one
    after.current = null;
    // Get next starts the clock on what comes up: the other item in progress, or the next one when nothing needs asking.
    if (view.card === 'item' && cur && cur.item.id !== from && (view.started || canAutoStart(state, cur, me))) void start(cur);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, prefs.pin]);

  /** Real use of the player counts as a touch. Answering "Still on this?" doesn't: Trim needs the time of the touch before it. */
  const used = (e: { target: EventTarget }) => { if (!(e.target as Element).closest?.('[data-testid=pl-stale]')) clock.touch(); };
  const pause = (why?: PauseReason) => {
    if (!item) return;
    if (why === 'urgent') { setSheet('urgent'); return; }
    setSheet(null);
    const k = tallyKind(why);
    const id = `i-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (k) void commit([{ type: 'interrupt.log', data: { kind: k, id } }]);
    if (timesOn) setPrefs({ intr: k ? { id, item: item.id } : undefined });
    clock.pause(why);
  };
  // From the small window, Done and Stuck bring the hub forward with the sheet open. If the browser won't bring it
  // forward, the same sheet shows in the small window instead (in one place only, so it can't be sent twice).
  const inMini = !!mini.win && !!miniSheet && sheet === miniSheet;
  const fromMini = (s: 'done' | 'stuck' | 'urgent') => {
    setAsk(null);
    setMiniPause(false);
    setSheet(s);
    if (headless && shared) {
      // Another hub page is showing: go to My work, which opens the sheet. Until it does (and if it can't, as on
      // the dispatcher's desk), the sheet is here in the small window.
      setMiniSheet(s);
      shared.pending.current = { sheet: s, at: Date.now() };
      go('mine');
      void mini.focusHub();
      return;
    }
    void mini.focusHub().then((ok) => setMiniSheet(ok ? null : s));
  };
  // My work opened because Done or Stuck was pressed in the small window on another page: open that sheet here.
  const wanted = useRef(!headless && shared ? pendingSheet(shared.pending.current, Date.now()) : undefined);
  useEffect(() => {
    const s = wanted.current;
    wanted.current = undefined;
    if (shared && !headless) shared.pending.current = null;
    if (s && cur && (view.started || s === 'urgent')) fromMini(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (!sheet) setMiniSheet(null); }, [sheet]);
  useEffect(() => { if (mini.win) mini.resize(inMini || miniPause); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [inMini, miniPause, mini.win]);
  useEffect(() => { if (!mini.win) { setMiniPause(false); setMiniSheet(null); } }, [mini.win]);
  /** Back from an interruption: `minutes` is how long it took, from the clock. Past 15 (and not a break) it offers to make it a ticket. */
  const onResume = (why: PauseReason | undefined, minutes: number) => {
    if (why && offerTicket(why, minutes)) setOffer({ why, minutes });
  };
  const resume = () => {
    popOnStart();
    if (!item) return;
    setPrefs({ pin: item.id });
    if (clock.state.interrupted?.item === item.id) {
      const r = clock.resume(item.id);
      if (r) { onResume(r.kind as PauseReason, Math.round(r.ms / 60000)); saveInterruption(item.id, r.kind as PauseReason, r.ms); }
    } else clock.start(item.id);
  };
  // A P1 or a forced priority takes over: the clock on the other item pauses.
  const takingOver = view.card === 'takeover' ? item?.id : undefined;
  useEffect(() => {
    if (takingOver && clock.running && clock.running !== takingOver) clock.pause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takingOver, clock.running]);

  // One quiet line at a time, in the player. Never a pop-up.
  const title = (id: string) => state.items.get(id)?.title ?? 'an item that’s no longer here';
  const gap = clock.state.gap;
  const stale = !gap ? clock.stale : undefined;
  const openIds = useMemo(() => new Set([cur, ...view.also, ...view.upNext, ...view.waiting, ...view.held].filter((x): x is MyItem => !!x).map((x) => x.item.id)), [cur, view]);
  // Unconfirmed time: from earlier days first, then today's on anything that left my list another way (closed in Service Desk directly, handed off).
  const leftover = useMemo(() => {
    const early = clock.earlier.find((e) => e.minutes > 0);
    if (early) return early;
    const today = Object.entries(clock.state.pending[clock.day] ?? {}).map(([id, ms]) => ({ day: clock.day, item: id, minutes: clockRound(ms) })).find((e) => e.minutes > 0 && !openIds.has(e.item) && clock.running !== e.item);
    return today;
  }, [clock.earlier, clock.state.pending, clock.day, clock.running, openIds]);
  const dayWord = (d: string) => (d === clock.day ? 'Today' : d === dayKey(new Date(`${clock.day}T12:00:00`).getTime() - 864e5) ? 'Yesterday' : new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }));
  const lock = useRef(false);
  const settleLeftover = async (log: boolean) => {
    if (!leftover || lock.current) return;
    lock.current = true;
    try {
      const it = state.items.get(leftover.item);
      if (log && !(await commit(timeEvent(it, view.onSupport, leftover.minutes, leftover.day)))) return;
      clock.confirm(leftover.item, leftover.day);
    } finally { lock.current = false; }
  };
  const stoppedWhy = paused && clock.state.stopped?.item === item?.id ? clock.state.stopped.why : undefined;

  const finished = useMemo(
    () => [...state.items.values()].filter((i) => i.owner === me && ((i.column === 'Done' && !!i.done && todayISO(new Date(i.done)) === today) || (i.column !== 'Done' && (closedInSd(state, i) || relayedDone(state, me, i.id))))),
    [state, me, today],
  );
  const interruptions = (state.interrupts ?? []).filter((x) => x.user === me && todayISO(new Date(x.ts)) === today).length;
  // A message picked from the list on the left shows even while an item is on.
  const relay0 = view.relays.find((r) => r.ask.id === pickedRelay) ?? (!list && view.card === 'relay' ? view.relays.find((r) => !(prefs.relayLater ?? []).includes(r.ask.id)) : undefined);
  // The dispatcher's desk: a nudge ("where is this?") plays between tasks. It never takes the place of an item that
  // is on, an open sheet, a message being written or a box someone is typing in; only a P1's nudge shows while an
  // item is on, and then only when nothing is open. Once it is showing it stays until it's answered or put off.
  const nudges = useMemo(() => (deskOn(cfg) ? nudgesFor(state, me) : []), [cfg, state, me]);
  const typing = useTyping();
  const [nudgeOn, setNudgeOn] = useState<string | null>(null);
  const [nudgeLater, setNudgeLater] = useState<string[]>([]);
  const quietCard = !relay0 && (view.card === 'empty' || view.card === 'handed' || view.card === 'intake' || (view.card === 'item' && !prefs.pin && !clock.running));
  const nudgeNext = nudges.find((n) => !nudgeLater.includes(n.ask.id) && (quietCard || (n.item.priority === 'P1' && !relay0 && view.card !== 'update')));
  useEffect(() => {
    if (nudgeOn && !nudges.some((n) => n.ask.id === nudgeOn)) { setNudgeOn(null); return; }
    // The list shows a nudge as a row; it opens when the person presses it.
    if (!list && !nudgeOn && nudgeNext && !typing && !sheet && !ask && !offer) setNudgeOn(nudgeNext.ask.id);
  }, [nudgeOn, nudges, nudgeNext, typing, sheet, ask, offer, list]);
  // Choosing something to play puts the nudge aside; it stays in the list on the left.
  useEffect(() => { if (ask) setNudgeOn(null); }, [ask]);
  useEffect(() => { if (prefs.pin && !list) setNudgeOn(null); }, [prefs.pin, list]);
  const nudge = nudges.find((n) => n.ask.id === nudgeOn);
  const relay = nudge ? undefined : relay0;
  const card: PlayerCard | 'nudge' = nudge ? 'nudge' : relay ? 'relay' : view.card;
  const handed = card === 'handed' ? view.handed[0] : undefined;
  const upd = card === 'update' ? view.updates?.now : undefined;
  const shown = nudge?.item ?? relay?.item ?? upd?.item ?? handed?.item ?? (card === 'intake' ? undefined : item);
  const kind = nudge ? (nudge.item.priority === 'P1' ? 'p1' : 'update') : relay || upd ? 'update' : card === 'intake' ? 'calm' : handed ? panelKind(handed.item) : item ? panelKind(item) : 'calm';
  const logged = item ? minutesToday(state, me, item.id, today) : 0;
  const dk = item && view.started ? doneKind(state, item, me) : undefined;
  const label = card === 'takeover' ? 'This can’t wait' : paused ? `Paused${pausedFor ? ` · ${pauseLabel(pausedFor)}` : ''}` : view.started ? 'Now working on' : 'Here’s your next one';
  const nextThree = more ? view.upNext : view.upNext.slice(0, 3);

  const sheetNode = !cur ? null
    : sheet === 'done' ? <StepsLeft item={cur.item}><DoneSheet x={cur} onSupport={view.onSupport} clock={clock} onClose={() => setSheet(null)} onNext={getNext} /></StepsLeft>
      : sheet === 'stuck' ? <StuckSheet x={cur} onSupport={view.onSupport} clock={clock} onClose={() => setSheet(null)} onNext={getNext} />
        : sheet === 'urgent' ? <UrgentSheet options={view.upNext} onPlay={(x) => void playNow(x)} onNew={() => { setSheet(null); ui.openNew(); }} onClose={() => setSheet(null)} />
          : null;

  const lines = gap ? (
                <div className="pl-line" role="status" data-testid="pl-gap">
                  <span>Away {fmtSpan(gap.to - gap.from)}{gap.item !== item?.id ? ` (on ${title(gap.item)})` : ''}. Count it?</span>
                  <button type="button" className="pl-btn" onClick={() => clock.answerGap(true)} data-testid="pl-gap-yes">Count it</button>
                  <button type="button" className="pl-btn quiet" onClick={() => clock.answerGap(false)} data-testid="pl-gap-no">Don’t</button>
                </div>
              ) : stale ? (
                <div className="pl-line" role="status" data-testid="pl-stale">
                  <span>Still on this? {fmtSpan(stale.ms).replace(' minutes', 'm')}</span>
                  <button type="button" className="pl-btn" onClick={() => clock.keep()} data-testid="pl-keep">Keep</button>
                  <button type="button" className="pl-btn quiet" onClick={() => clock.trim()} data-testid="pl-trim">Trim</button>
                </div>
              ) : leftover ? (
                <div className="pl-line" role="status" data-testid="pl-earlier">
                  <span>{dayWord(leftover.day)}: {leftover.minutes} minutes on {title(leftover.item)}. Log it?</span>
                  <button type="button" className="pl-btn" onClick={() => void settleLeftover(true)} data-testid="pl-earlier-log">Log it</button>
                  <button type="button" className="pl-btn quiet" onClick={() => void settleLeftover(false)} data-testid="pl-earlier-drop">Drop</button>
                </div>
              ) : stoppedWhy ? (
                <p className="pl-line quiet" role="status" data-testid="pl-stopped">{stoppedWhy === 'away' ? 'Paused because you set Away.' : stoppedWhy === 'eod' ? 'Paused at the end of business hours.' : 'Paused while the hub was closed or the computer slept.'}</p>
              ) : null;

  // The small window says what the pause is for and how long it has been (the "miniStay" switch).
  const since = shared && paused && pausedFor && clock.state.interrupted ? { label: pauseLabel(pausedFor) ?? 'Paused', at: clock.state.interrupted.at } : undefined;
  const autoTick = shared && mini.supported ? (
    <label className="pl-auto" title="On this computer, pressing Start or Resume also opens the small window. If the browser won’t open it, nothing else changes.">
      <input type="checkbox" checked={autoPop} onChange={(e) => setAutoPop(e.target.checked)} data-testid="pl-auto-pop" />Pop out when I start
    </label>
  ) : null;

  if (headless) {
    if (!mini.win) return null;
    const onNow = (card === 'item' || card === 'takeover') && item && view.started ? { id: item.id, title: item.title, label: since ? 'Paused' : label, paused } : undefined;
    return (
      <div hidden onPointerDown={used} onKeyDown={used} data-testid="mini-keeper">
        <MiniPlayer
          win={mini.win}
          kind={onNow && item ? (card === 'takeover' ? 'p1' : panelKind(item)) : 'calm'}
          on={onNow}
          since={since}
          idle={item ? `Next: ${item.title}. Start it in the hub.` : 'Your list is clear.'}
          clock={clock.state}
          line={lines}
          sheet={inMini ? sheetNode : undefined}
          pausing={miniPause && !paused ? <PauseSheet onPick={(why) => { setMiniPause(false); if (why === 'urgent') fromMini('urgent'); else pause(why); }} onClose={() => setMiniPause(false)} /> : undefined}
          readOnly={readOnly}
          onPause={() => setMiniPause(true)}
          onResume={resume}
          onDone={() => fromMini('done')}
          onStuck={() => fromMini('stuck')}
          onHub={() => { go('mine'); void mini.focusHub(); }}
        />
      </div>
    );
  }

  const headNode = (
    <div className="pl-head">
      <h1>My work</h1>
      <span className="pl-quiet">{view.onSupport ? 'You’re on support. ' : ''}{view.limit ? `${view.limit - view.free} of ${view.limit} in progress` : ''}</span>
      {head}
      {choice && (
        <div className="seg lv-choice" role="group" aria-label="How My work is shown" data-testid="lv-choice">
          <button type="button" aria-pressed={!list} onClick={() => choice.set('player')} data-testid="lv-choose-player">Player</button>
          <button type="button" aria-pressed={list} onClick={() => choice.set('list')} data-testid="lv-choose-list">List</button>
        </div>
      )}
    </div>
  );
  const restNode = (
    <details className="pl-rest" open={restOpen} onToggle={(e) => setRestOpen((e.target as HTMLDetailsElement).open)} data-testid="pl-rest">
      <summary>The rest of My work</summary>
      {restOpen && <div className="pl-rest-body">{rest}</div>}
    </details>
  );

  if (list) {
    const mode = barMode({
      running: clock.running, current: item?.id, started: view.started, takeover: view.takeover, pin: prefs.pin,
      interrupted: clock.state.interrupted?.item, stopped: clock.state.stopped?.item, elapsed: item ? clock.elapsed(item.id) : 0,
    });
    const listLabel = mode === 'urgent' || (mode === 'timing' && card === 'takeover') ? 'This can’t wait' : mode === 'paused' ? `Paused${pausedFor ? ` · ${pauseLabel(pausedFor)}` : ''}` : 'Now working on';
    const openUpd = view.updates?.batch.find((u) => u.item.id === listUpd);
    const on = (mode === 'timing' || mode === 'paused') && item ? { id: item.id, title: item.title, label: listLabel, paused: mode === 'paused' } : undefined;
    return (
      <div className={`page player-page list-page${restOpen ? ' rest-open' : ''}`} data-testid="listview" onPointerDown={used} onKeyDown={used}>
        {headNode}
        <ListView
          view={view} clock={clock} mode={mode} label={listLabel} logged={logged} taskTitle={dk?.kind === 'task' ? dk.task.title : undefined}
          sheet={!inMini ? (sheet === 'pause' ? <PauseSheet onPick={pause} onClose={() => setSheet(null)} /> : sheetNode) : sheet ? <p className="pl-line quiet" role="status" data-testid="pl-in-mini">It’s open in the small window.</p> : null}
          sheetOpen={!!sheet}
          lines={lines}
          offer={offer && (
            <div className="pl-offer" role="status" data-testid="pl-offer">
              <span>That {pauseLabel(offer.why)?.toLowerCase()} took {fmtMinutes(offer.minutes)}. Over {TICKET_AFTER_MINUTES} minutes? Make it a ticket.</span>
              <button type="button" className="pl-btn" onClick={() => { const why = pauseLabel(offer.why); const m = offer.minutes; setOffer(null); ui.openNew(undefined, { title: `${why}, ${m} minutes: ` }); }} data-testid="pl-make-ticket">Make it a ticket</button>
              <button type="button" className="pl-btn quiet" onClick={() => setOffer(null)}>No need</button>
            </div>
          )}
          card={nudge ? <NudgeForm key={nudge.ask.id} nudge={nudge} stage onLater={() => setNudgeOn(null)} />
            : relay ? <RelayCard key={relay.ask.id} relay={relay} onLater={() => setPickedRelay(null)} />
              : openUpd && view.updates ? <UpdateCard key={openUpd.item.id} u={openUpd} plan={view.updates} onSent={() => { updateSent(openUpd.item.id); setListUpd(null); }} onLater={() => setListUpd(null)} />
                : null}
          cardFor={nudge?.ask.id ?? relay?.ask.id ?? openUpd?.item.id}
          nudges={nudges} finished={finished.length}
          pop={mini.supported && on ? { open: !!mini.win, toggle: () => (mini.win ? mini.close() : void mini.open()) } : undefined}
          popTick={on ? autoTick : null}
          onStart={(x) => void playNow(x)}
          onPause={() => setSheet('pause')}
          onResume={resume}
          onDone={() => setSheet('done')}
          onStuck={() => setSheet('stuck')}
          onStopOther={() => clock.pause()}
          onNudge={(id) => { setSheet(null); setPickedRelay(null); setListUpd(null); setNudgeOn(id); }}
          onRelay={(id) => { setSheet(null); setNudgeOn(null); setListUpd(null); setPickedRelay(id); }}
          onUpdate={(id) => { setSheet(null); setNudgeOn(null); setPickedRelay(null); setListUpd(id); }}
          onTake={async (r) => { if (await ui.pickUp(r)) setPrefs({ pin: r.id }); }}
        />
        {restNode}
        {mini.win && (
          <MiniPlayer
            win={mini.win}
            kind={on && item ? panelKind(item) : 'calm'}
            on={on && since ? { ...on, label: 'Paused' } : on}
            since={since}
            idle={item ? `Next: ${item.title}. Start it in the hub.` : 'Your list is clear.'}
            clock={clock.state}
            line={lines}
            sheet={inMini ? sheetNode : undefined}
            pausing={miniPause && mode === 'timing' ? <PauseSheet onPick={(why) => { setMiniPause(false); if (why === 'urgent') fromMini('urgent'); else pause(why); }} onClose={() => setMiniPause(false)} /> : undefined}
            readOnly={readOnly}
            onPause={() => setMiniPause(true)}
            onResume={resume}
            onDone={() => fromMini('done')}
            onStuck={() => fromMini('stuck')}
            onHub={() => void mini.focusHub()}
          />
        )}
      </div>
    );
  }

  return (
    <div className={`page player-page${restOpen ? ' rest-open' : ''}`} data-testid="player" onPointerDown={used} onKeyDown={used}>
      {headNode}
      <div className="pl-desk">
        {/* ------------------------------------------------ left: what's next */}
        <aside className="pl-side" aria-label="Up next">
          <PlayerAsks />
          {nudges.length > 0 && (
            <>
              <h2>Dispatch is asking</h2>
              <ul className="pl-list" data-testid="pl-nudges">
                {nudges.map((n) => (
                  <li key={n.ask.id} className="pl-item k-update">
                    <button type="button" onClick={() => { setSheet(null); setAsk(null); setNudgeOn(n.ask.id); }} aria-current={nudge?.ask.id === n.ask.id ? 'true' : undefined} data-testid="pl-nudge-row">
                      <span className="pl-row-text"><span className="t">{n.item.title}</span><span className="m">Where is this? One tap answers it</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {view.relays.length > 0 && (
            <>
              <h2>To send for the team</h2>
              <ul className="pl-list" data-testid="pl-relays">
                {view.relays.map((r) => (
                  <li key={r.ask.id} className="pl-item k-update">
                    <button type="button" onClick={() => setPickedRelay(r.ask.id)} aria-current={relay?.ask.id === r.ask.id ? 'true' : undefined}>
                      <span className="pl-row-text"><span className="t">{r.item.title}</span><span className="m">{first(findPerson(cfg, r.ask.from)?.name)} {r.relay.what === 'done' ? 'finished it' : 'is stuck'} · tell the requester</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {view.onSupport && view.intake > 0 && (
            <button type="button" className="pl-intake-link" onClick={() => go('triage')} data-testid="pl-intake-link">New tickets to file <span className="n">{view.intake}</span></button>
          )}
          {view.updates && view.updates.total > 0 && (
            <>
              <h2>Updates owed <span className="n">{view.updates.total}</span></h2>
              {view.updates.batch.length > 0 && (
                <ul className="pl-list" data-testid="pl-updates">
                  {view.updates.batch.map((u) => (
                    <li key={u.item.id} className="pl-item k-update">
                      <div aria-current={upd?.item.id === u.item.id ? 'true' : undefined}>
                        <span className="pl-row-text"><span className="t">{u.item.department || u.item.requester || 'Requester'} · #{u.item.source_id}</span><span className="m">{u.item.title}</span></span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="pl-quiet" data-testid="pl-updates-rest">
                {view.updates.workFirst ? `Three sent in a row. ${view.updates.total} more after this piece of work.`
                  : view.updates.batch.length === 0 ? `${view.updates.total} put off for now.`
                    : view.updates.rest > 0 ? `and ${view.updates.rest} more, after one piece of work` : 'Then back to your work.'}
              </p>
            </>
          )}
          <h2>Up next</h2>
          {view.upNext.length === 0 ? <p className="pl-quiet">{cur ? 'Nothing is waiting behind this one.' : 'Nothing is waiting.'}</p> : (
            <ol className="pl-list" data-testid="pl-upnext">
              {nextThree.map((x) => <Row key={x.item.id} x={x} onClick={readOnly ? undefined : () => (cur && view.started ? setAsk(x) : void playNow(x))} testid="pl-next-row" />)}
            </ol>
          )}
          {view.upNext.length > 3 && <button type="button" className="linkish small" onClick={() => setMore(!more)}>{more ? 'Show the next three' : `and ${view.upNext.length - 3} more`}</button>}
          {view.also.length > 0 && (
            <>
              <h2>Also in progress</h2>
              <ul className="pl-list" data-testid="pl-also">
                {view.also.map((x) => <Row key={x.item.id} x={x} onClick={readOnly ? undefined : () => void playNow(x)} testid="pl-also-row" />)}
              </ul>
            </>
          )}
          {view.waiting.length > 0 && (
            <details className="pl-fold" data-testid="pl-waiting">
              <summary>Waiting on others <span className="n">{view.waiting.length}</span></summary>
              <ul className="pl-list">
                {view.waiting.map((x) => (
                  <Row key={x.item.id} x={x} onClick={() => ui.openItem(x.item.id)} sub={x.item.wait ? `${waitPhrase(x.item.wait.on, state)}${x.item.wait.until ? ` · look again ${lookAgainDue(x.item, today) ? 'today' : fmtDay(x.item.wait.until)}` : ''}` : x.item.source_status ?? 'Waiting'} />
                ))}
              </ul>
            </details>
          )}
          {view.held.length > 0 && (
            <details className="pl-fold">
              <summary>After your support shift <span className="n">{view.held.length}</span></summary>
              <p className="pl-quiet">Projects without a hard deadline wait while you’re on support.</p>
              <ul className="pl-list">{view.held.map((x) => <Row key={x.item.id} x={x} onClick={() => ui.openItem(x.item.id)} />)}</ul>
            </details>
          )}
          <details className="pl-fold" data-testid="pl-finished">
            <summary>Finished today <span className="n">{finished.length}</span></summary>
            {finished.length === 0 ? <p className="pl-quiet">Nothing yet.</p> : (
              <ul className="pl-done-list">{finished.map((i) => <li key={i.id}><button type="button" className="linkish" onClick={() => ui.openItem(i.id)}>{i.title}</button></li>)}</ul>
            )}
          </details>
          <p className="pl-tally" data-testid="pl-tally">{finished.length} finished today · {interruptions} {interruptions === 1 ? 'interruption' : 'interruptions'}</p>
        </aside>

        {/* ------------------------------------------------ middle: the player */}
        <section className={`pl-stage k-${card === 'takeover' ? 'p1' : kind}`} aria-label="Now" data-testid="pl-stage" data-card={card} data-item={shown?.id ?? ''}>
          {nudge && <NudgeForm key={nudge.ask.id} nudge={nudge} stage onLater={() => { setNudgeLater((l) => [...l, nudge.ask.id]); setNudgeOn(null); }} />}
          {relay && <RelayCard key={relay.ask.id} relay={relay} onLater={() => { setPickedRelay(null); setPrefs((p) => ({ relayLater: [...new Set([...(p.relayLater ?? []), relay.ask.id])] })); }} />}

          {upd && view.updates && (
            <UpdateCard key={upd.item.id} u={upd} plan={view.updates} onSent={() => updateSent(upd.item.id)} onLater={() => setPrefs((p) => ({ updLater: [...new Set([...(p.updLater ?? []), upd.item.id])] }))} />
          )}

          {card === 'intake' && (
            <div className="pl-between" data-testid="pl-intake">
              <p className="pl-eyebrow">First, on support</p>
              <h2 className="pl-title">{view.intake} new {view.intake === 1 ? 'ticket' : 'tickets'} to file</h2>
              <p className="pl-meta">New tickets come before your own work while you’re on support.</p>
              <div className="pl-row">
                <button type="button" className="pl-btn is-main" onClick={() => go('triage')} data-testid="pl-go-intake">Go to Intake</button>
                <button type="button" className="pl-btn quiet" onClick={() => setPrefs({ intakeSeen: view.intake })} data-testid="pl-intake-later">Not now</button>
              </div>
            </div>
          )}

          {handed && (
            <div className="pl-between" data-testid="pl-handed">
              <p className="pl-eyebrow">New for you</p>
              <div className="pl-now">
                <Art kind={artFor(state, handed.item)} />
                <div>
                  <h2 className="pl-title">{handed.item.title}</h2>
                  <p className="pl-meta">{[kindWords(handed.item), handed.item.priority, requesterLine(handed.item)].filter(Boolean).join(' · ')}</p>
                  <p className="pl-meta">It’s in your list in its place. Nothing jumps the line.</p>
                </div>
              </div>
              <div className="pl-row">
                <button type="button" className="pl-btn is-main" disabled={readOnly} onClick={() => void commit([{ type: 'item.ack', item: handed.item.id, data: {} }])} data-testid="pl-gotit">Got it</button>
                <button type="button" className="pl-btn quiet" onClick={() => ui.openItem(handed.item.id)}>Open the ticket</button>
              </div>
            </div>
          )}

          {(card === 'item' || card === 'takeover') && cur && item && (
            <>
              <p className="pl-eyebrow" data-testid="pl-label">{label}</p>
              <div className="pl-now">
                <Art kind={artFor(state, item)} />
                <div style={{ minWidth: 0 }}>
                  <h2 className="pl-title" data-testid="pl-title">{item.title}</h2>
                  <p className="pl-meta">{[kindWords(item), item.priority, requesterLine(item), dayLine(state, item, now)].filter(Boolean).join(' · ')}</p>
                  {dk?.kind === 'task' && <p className="pl-meta" data-testid="pl-task">Your part now: <strong>{dk.task.title}</strong></p>}
                  {card === 'takeover' && view.also.length > 0 && <p className="pl-meta">{view.also[0].item.title} stays in progress and waits.</p>}
                  <p className="pl-meta" data-testid="pl-today">{logged > 0 ? `${fmtMinutes(logged)} logged on it today` : 'No time logged on it today'}</p>
                  <PlayerSteps item={item} />
                </div>
              </div>

              <div className="pl-clock-row">
                <span className={`pl-clock${paused || !view.started ? ' off' : ''}`} data-testid="pl-clock" role="timer" aria-label="Time on it today, not logged yet">{fmtClock(clock.elapsed(item.id))}</span>
                {mini.supported && view.started && (
                  <button type="button" className="pl-x pl-popout" onClick={() => (mini.win ? mini.close() : void mini.open())} aria-pressed={!!mini.win} data-testid="pl-popout"
                    title="A small window that stays on top of your other apps, with the clock, Pause, Done and Stuck. It closes when this hub tab closes.">
                    {mini.win ? 'Close the small window' : 'Pop out'}
                  </button>
                )}
                {view.started && autoTick}
                <span className="pl-quiet">{!view.started ? 'The clock starts when you do.' : paused ? 'Paused. Nothing is logged until you’ve seen the minutes.' : 'On this PC only. Nothing is logged until you’ve seen the minutes.'}</span>
              </div>

              {lines}
              <PlayerAnswer item={item} />

              {offer && (
                <div className="pl-offer" role="status" data-testid="pl-offer">
                  <span>That {pauseLabel(offer.why)?.toLowerCase()} took {fmtMinutes(offer.minutes)}. Over {TICKET_AFTER_MINUTES} minutes? Make it a ticket.</span>
                  <button type="button" className="pl-btn" onClick={() => { const why = pauseLabel(offer.why); const m = offer.minutes; setOffer(null); ui.openNew(undefined, { title: `${why}, ${m} minutes: ` }); }} data-testid="pl-make-ticket">Make it a ticket</button>
                  <button type="button" className="pl-btn quiet" onClick={() => setOffer(null)}>No need</button>
                </div>
              )}

              {ask && (
                <div className="pl-sheet" role="alertdialog" aria-label="Play this one now?" data-testid="pl-ask">
                  <div className="pl-sheet-head"><h3>Play this one now?</h3></div>
                  <p className="pl-sub"><strong>{ask.item.title}</strong> comes up, and {item.title} stays in progress.</p>
                  <div className="pl-row end">
                    <button type="button" className="pl-btn quiet" onClick={() => setAsk(null)}>Keep my order</button>
                    <button type="button" className="pl-btn is-main" onClick={() => void playNow(ask)} data-testid="pl-play-now">Play it now</button>
                  </div>
                </div>
              )}

              {!ask && !inMini && sheetNode}
              {!ask && inMini && <p className="pl-line quiet" role="status" data-testid="pl-in-mini">It’s open in the small window.</p>}
              {!ask && sheet === 'pause' && <PauseSheet onPick={pause} onClose={() => setSheet(null)} />}

              {!ask && !sheet && !readOnly && (
                <div className="pl-controls" data-testid="pl-controls">
                  {!view.started ? (
                    <button type="button" className="pl-ctl is-main" onClick={() => { popOnStart(); void start(cur); }} data-testid="pl-start">{PLAY_ICON}<span>Start</span></button>
                  ) : paused ? (
                    <>
                      <button type="button" className="pl-ctl is-main" onClick={resume} data-testid="pl-resume">{PLAY_ICON}<span>Resume</span></button>
                      <button type="button" className="pl-ctl" onClick={() => setSheet('done')} data-testid="pl-done-btn"><Icon name="check" size={22} /><span>Done</span></button>
                      <button type="button" className="pl-ctl" onClick={() => setSheet('stuck')} data-testid="pl-stuck-btn">{STUCK_ICON}<span>Stuck</span></button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="pl-ctl" onClick={() => setSheet('pause')} data-testid="pl-pause-btn">{PAUSE_ICON}<span>Pause</span></button>
                      <button type="button" className="pl-ctl is-main" onClick={() => setSheet('done')} data-testid="pl-done-btn"><Icon name="check" size={24} /><span>Done</span></button>
                      <button type="button" className="pl-ctl" onClick={() => setSheet('stuck')} data-testid="pl-stuck-btn">{STUCK_ICON}<span>Stuck</span></button>
                    </>
                  )}
                </div>
              )}
              <button type="button" className="pl-btn quiet pl-open-ticket" onClick={() => ui.openItem(item.id)} data-testid="pl-open-ticket">Open the ticket</button>
            </>
          )}

          {card === 'empty' && (
            <div className="pl-between" data-testid="pl-empty">
              <p className="pl-eyebrow">{view.empty === 'waiting' ? 'Nothing to play' : 'That’s everything'}</p>
              <h2 className="pl-title">{view.empty === 'waiting' ? 'Everything of yours is waiting on someone else.' : `Your list is clear, ${meName}.`}</h2>
              {view.ready ? (
                <>
                  <p className="pl-meta">Top of Ready, and nobody has it yet:</p>
                  <div className="pl-now small">
                    <Art kind={artFor(state, view.ready)} size={56} />
                    <div>
                      <p className="pl-ready-title" data-testid="pl-ready">{view.ready.title}</p>
                      <p className="pl-meta">{[kindWords(view.ready), view.ready.priority, requesterLine(view.ready)].filter(Boolean).join(' · ')}</p>
                    </div>
                  </div>
                  <div className="pl-row">
                    <button type="button" className="pl-btn is-main" disabled={readOnly} onClick={async () => { const r = view.ready!; if (await ui.pickUp(r)) setPrefs({ pin: r.id }); }} data-testid="pl-take">Take it</button>
                    <button type="button" className="pl-btn quiet" onClick={() => ui.openItem(view.ready!.id)}>Look first</button>
                  </div>
                </>
              ) : <p className="pl-meta">Nothing is waiting in Ready either.</p>}
              {lines}
            </div>
          )}
        </section>

        {/* ------------------------------------------------ right: the ticket */}
        <div className="pl-ticket">
          {shown ? <ItemDrawer key={shown.id} item={shown} inline onClose={() => {}} /> : <p className="pl-quiet pl-ticket-empty">The ticket shows here when something is on.</p>}
        </div>
      </div>

      {restNode}

      {mini.win && (
        <MiniPlayer
          win={mini.win}
          kind={card === 'takeover' ? 'p1' : kind}
          on={(card === 'item' || card === 'takeover') && item && view.started ? { id: item.id, title: item.title, label: since ? 'Paused' : label, paused } : undefined}
          since={since}
          idle={card === 'nudge' ? 'Dispatch is asking where a ticket is. It’s up in the hub.' : card === 'update' || card === 'relay' ? 'A requester is waiting on a message. It’s up in the hub.'
            : card === 'intake' ? 'New tickets to file come first. They’re in the hub.'
              : card === 'handed' ? 'Something new was handed to you. It’s in the hub.'
                : item ? `Next: ${item.title}. Start it in the hub.` : 'Your list is clear.'}
          clock={clock.state}
          line={lines}
          sheet={inMini ? sheetNode : undefined}
          pausing={miniPause && !paused ? <PauseSheet onPick={(why) => { setMiniPause(false); if (why === 'urgent') fromMini('urgent'); else pause(why); }} onClose={() => setMiniPause(false)} /> : undefined}
          readOnly={readOnly}
          onPause={() => setMiniPause(true)}
          onResume={resume}
          onDone={() => fromMini('done')}
          onStuck={() => fromMini('stuck')}
          onHub={() => void mini.focusHub()}
        />
      )}
    </div>
  );
}
