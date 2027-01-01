// The dispatcher's desk: what My work shows whoever is on support (or covering) while the "desk" switch is on.
// One thing plays at a time in the middle; what's coming is on the left; where everyone stands is on the right.
// The person's own work is one tap away.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useHub } from '../store/hub';
import { useUi } from '../components/actions';
import { FirstRepliesOwed } from '../components/Dispatch';
import { RelayCard } from '../components/player/sheets';
import { PriorityChip } from '../components/ui';
import { useNow } from './Notifications';
import { isOn } from '../model/features';
import { findPerson } from '../model/logic';
import { DESK_ORDER, deskFor, deskQueue, nudgedWaiting, pushActs, pushList, teamNow, type DeskEntry, type DeskKind } from '../model/desk';
import { DeskDay } from '../components/desk/Day';
import { DeskHandoff } from '../components/desk/Handoff';
import { AddOne, NewCard } from '../components/desk/Catch';
import { AnswerCard, HelpCard, PushCard, ReplyCard } from '../components/desk/Cards';
import { TeamNowList } from '../components/desk/TeamRow';
import { useDeskLocal, useDeskPresence } from '../components/desk/useDesk';

const first = (n?: string) => (n ?? '').split(' ')[0];
const GROUP: Record<DeskKind, string> = { p1: 'Urgent', relay: 'From owners, to pass on', new: 'Coming in', answer: 'Answers that came back', push: 'Keep it moving', help: 'Asking for help' };
const ROW_SUB: Record<DeskEntry['card'], string> = { new: 'to file', relay: 'a message to send', answer: 'answered', reply: 'the manager answered', push: 'needs a push', help: 'needs help' };

export function Desk({ rest, onMine }: { rest: ReactNode; onMine: () => void }) {
  const { state, me, readOnly } = useHub();
  const ui = useUi();
  const now = useNow(60_000);
  const cfg = state.config;
  const seat = deskFor(state, me, now);
  const [local, setLocal] = useDeskLocal(me);
  const records = useDeskPresence();
  const playerOn = isOn(cfg, 'player');
  const queue = useMemo(() => deskQueue(state, me, now, { seen: local.seen }), [state, me, now, local.seen]);
  const pushes = useMemo(() => pushList(state, now), [state, now]);
  const people = useMemo(() => teamNow(state, records, now, { player: playerOn }), [state, records, now, playerOn]);
  const waiting = useMemo(() => nudgedWaiting(state, now), [state, now]);
  const [picked, setPicked] = useState<string | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [restOpen, setRestOpen] = useState(false);

  // What plays: the one picked from the left, or the first in the desk's order that wasn't put off.
  const pickedEntry = picked ? queue.find((e) => e.key === picked) ?? pushes.filter((p) => `push:${p.item.id}` === picked).map((p): DeskEntry => ({ key: picked, kind: 'push', card: 'push', item: p.item, push: p }))[0] : undefined;
  const entry = pickedEntry ?? queue.find((e) => !later.includes(e.key));
  useEffect(() => { if (picked && !pickedEntry) setPicked(null); }, [picked, pickedEntry]);
  const kind = !entry ? 'calm' : entry.kind === 'p1' || entry.item.priority === 'P1' ? 'p1' : entry.card === 'new' ? 'ticket' : entry.card === 'help' ? 'project' : 'update';
  const dispatcherName = first(findPerson(cfg, seat.dispatcher)?.name);
  const quiet = pushes.filter((p) => !pushActs(p));

  const row = (e: DeskEntry) => (
    <li key={e.key} className={`pl-item k-${e.item.priority === 'P1' ? 'p1' : 'ticket'}`}>
      <button type="button" onClick={() => setPicked(e.key)} aria-current={entry?.key === e.key ? 'true' : undefined} data-testid="dk-row" data-key={e.key}>
        <span className="pl-row-text">
          <span className="t">{e.item.title}</span>
          <span className="m">{[e.item.source === 'SD' && e.item.source_id ? `#${e.item.source_id}` : '', e.card === 'answer' ? `${first(findPerson(cfg, e.reply?.ask.to)?.name)} answered` : e.card === 'push' && e.push ? ({ manager: 'time for the manager', call: 'call the owner', again: 'nudge again', nudge: 'nudge the owner', off: 'owner is off today', due: 'update due today' } as Record<string, string>)[e.push.step.step] ?? ROW_SUB.push : ROW_SUB[e.card]].filter(Boolean).join(' · ')}</span>
        </span>
        <PriorityChip p={e.item.priority} />
      </button>
    </li>
  );

  return (
    <div className={`page player-page desk-page${restOpen ? ' rest-open' : ''}`} data-testid="desk">
      <div className="pl-head">
        <h1>My work</h1>
        <span className="pl-quiet" data-testid="dk-seat">{seat.covering ? `You have the desk${dispatcherName ? ` while ${dispatcherName} is away` : ''}.` : 'You’re on support. This is the desk.'}</span>
        <button type="button" className="btn sm dk-mine" onClick={onMine} data-testid="dk-to-mine">My own work</button>
      </div>
      <DeskHandoff />
      <div className="pl-desk">
        {/* ------------------------------------------------ left: what's coming */}
        <aside className="pl-side" aria-label="On the desk">
          <div className="dk-side-head">
            <h2>On the desk <span className="n" data-testid="dk-count">{queue.length || ''}</span></h2>
            <button type="button" className="btn sm" disabled={readOnly} onClick={() => setAdding(true)} data-testid="dk-add-btn">Add one</button>
          </div>
          {DESK_ORDER.map((k) => {
            const rows = queue.filter((e) => e.kind === k);
            if (!rows.length) return null;
            return (
              <div key={k} className="dk-group" data-testid={`dk-group-${k}`}>
                <h2>{GROUP[k]} <span className="n">{k === 'new' ? `${rows.length} to file` : rows.length}</span></h2>
                <ul className="pl-list">{rows.map(row)}</ul>
              </div>
            );
          })}
          {queue.length === 0 && <p className="pl-quiet">Nothing is waiting on the desk.</p>}
          <p className="dk-note" data-testid="dk-note">The hub shows tickets only. It can’t see the core mailbox or Teams: forward emails to Service Desk, and add Teams messages, calls and walk-ups here with “Add one”.</p>
          <FirstRepliesOwed />
        </aside>

        {/* ------------------------------------------------ middle: one thing at a time, then the rest of the day */}
        <div className="dk-mid">
          <section className={`pl-stage k-${kind}`} aria-label="Now on the desk" data-testid="dk-stage" data-card={entry?.card ?? 'calm'} data-item={entry?.item.id ?? ''}>
            {entry?.card === 'new' && <NewCard key={entry.key} item={entry.item} onMine={onMine} />}
            {entry?.card === 'relay' && entry.relay && <RelayCard key={entry.key} relay={entry.relay} onLater={() => { setPicked(null); setLater((l) => [...l, entry.key]); }} />}
            {entry?.card === 'answer' && entry.reply && <AnswerCard key={entry.key} reply={entry.reply} />}
            {entry?.card === 'reply' && entry.ask && <ReplyCard key={entry.key} ask={entry.ask} item={entry.item} onSeen={() => setLocal({ seen: [...(local.seen ?? []), entry.ask!.id] })} />}
            {entry?.card === 'push' && entry.push && <PushCard key={entry.key} push={entry.push} />}
            {entry?.card === 'help' && entry.ask && <HelpCard key={entry.key} ask={entry.ask} item={entry.item} />}
            {entry && entry.card !== 'relay' && queue.length > 1 && (
              <button type="button" className="pl-btn quiet dk-later" onClick={() => { setPicked(null); setLater((l) => [...new Set([...l, entry.key])]); }} data-testid="dk-later">Not now, show the next one</button>
            )}
            {!entry && (
              <div className="pl-between" data-testid="dk-calm">
                <p className="pl-eyebrow">The desk is clear</p>
                <h2 className="pl-title">{queue.length ? 'The rest can wait a moment.' : 'Everything is handed over.'}</h2>
                <p className="pl-meta">{queue.length ? 'You put the rest off. It’s on the left when you’re ready.' : 'Nothing to file, nothing to pass on, and nobody needs a push right now.'}</p>
                <div className="pl-row">
                  {queue.length > 0 && <button type="button" className="pl-btn is-main" onClick={() => setLater([])}>Show them again</button>}
                  <button type="button" className={`pl-btn${queue.length ? '' : ' is-main'}`} onClick={onMine} data-testid="dk-calm-mine">Go to my own work</button>
                </div>
              </div>
            )}
          </section>
          <DeskDay />
        </div>

        {/* ------------------------------------------------ right: where everything stands */}
        <aside className="pl-side dk-right" aria-label="Where everything stands">
          <h2>Where everything stands</h2>
          <p className="pl-quiet">Live, no need to ask.</p>
          <TeamNowList rows={people} onOpen={ui.openItem} />

          <h2>Nudged and waiting <span className="n">{waiting.length}</span></h2>
          {waiting.length === 0 ? <p className="pl-quiet">Nobody is being waited on.</p> : (
            <ul className="pl-list" data-testid="dk-waiting">
              {waiting.map((p) => (
                <li key={p.item.id} className="pl-item">
                  <button type="button" onClick={() => setPicked(`push:${p.item.id}`)}>
                    <span className="pl-row-text"><span className="t">{p.item.title}</span><span className="m">{first(findPerson(cfg, p.item.owner)?.name)} · sees it between tasks</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {quiet.filter((p) => p.step.step !== 'nudged').length > 0 && (
            <details className="pl-fold" data-testid="dk-held">
              <summary>Held or with the manager <span className="n">{quiet.filter((p) => p.step.step !== 'nudged').length}</span></summary>
              <ul className="pl-list">
                {quiet.filter((p) => p.step.step !== 'nudged').map((p) => (
                  <li key={p.item.id} className="pl-item">
                    <button type="button" onClick={() => setPicked(`push:${p.item.id}`)}>
                      <span className="pl-row-text"><span className="t">{p.item.title}</span><span className="m">{p.step.step === 'hold' ? 'the owner gave a date' : 'with the manager'}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </aside>
      </div>

      <details className="pl-rest" open={restOpen} onToggle={(e) => setRestOpen((e.target as HTMLDetailsElement).open)} data-testid="dk-rest">
        <summary>The rest of My work</summary>
        {restOpen && <div className="pl-rest-body">{rest}</div>}
      </details>
      {adding && <AddOne onClose={() => setAdding(false)} />}
    </div>
  );
}
