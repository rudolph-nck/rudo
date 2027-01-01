// The rest of the dispatcher's day: a short list under the desk's player that ticks itself off where the hub can tell.
import { useMemo, useRef, useState } from 'react';
import { useHub } from '../../store/hub';
import { useUi } from '../actions';
import { Icon, toast } from '../ui';
import type { DeskTickKey } from '../../model/types';
import { dayList, joinWords, missedDayName, type DayRow } from '../../model/deskday';
import { useDeskNow } from './Handoff';

const Dot = ({ on }: { on: boolean }) => <span className={`dd-dot ${on ? 'on' : ''}`} aria-hidden="true">{on && <Icon name="check" size={12} />}</span>;

/** Under the desk's player, for whoever has the desk on a workday. Renders nothing otherwise. */
export function DeskDay() {
  const { state, me, commit, readOnly } = useHub();
  const ui = useUi();
  const now = useDeskNow();
  const list = useMemo(() => dayList(state, me, new Date(now)), [state, me, now]);
  const busy = useRef(false);
  const [offerOpen, setOfferOpen] = useState(false);
  if (!list) return null;

  const once = async (f: () => Promise<boolean>) => {
    if (busy.current || readOnly) return;
    busy.current = true;
    try { await f(); } finally { busy.current = false; }
  };
  const tick = (key: DeskTickKey, off = false) => once(() => commit([{ type: 'profile.set', data: { tick: { day: list.day, key, ...(off ? { off: true } : {}) } } }]));
  const move = (r: DayRow) => once(async () => {
    if (!r.offer) return false;
    const ok = await commit([{ type: 'item.move', item: r.offer.id, data: { column: 'Ready' } }]);
    if (ok) { setOfferOpen(false); toast('It’s in Ready. Anyone whose queue runs out can pick it up.'); }
    return ok;
  });

  return (
    <section className="dd" aria-label="Rest of the day" data-testid="desk-day">
      <h2>Rest of the day <span className="dd-n">{list.done} of {list.total}</span></h2>
      <ul className="dd-list">
        {list.rows.map((r) => (
          <li key={r.key} className={`dd-row ${r.done ? 'done' : ''}`} data-testid={`dd-${r.key}`} data-done={r.done ? 'yes' : 'no'}>
            <Dot on={r.done} />
            <div className="dd-text">
              <span className="dd-label">{r.label}</span>
              {r.key !== 'mail' && r.hint && !(r.offer && offerOpen) && <small>{r.hint}</small>}
              {r.offer && offerOpen && (
                <div className="dd-offer" data-testid="dd-offer">
                  <button type="button" className="linkish" onClick={() => ui.openItem(r.offer!.id)}>#{r.offer.source_id ?? r.offer.id} {r.offer.title}</button>
                  <small>The oldest aged ticket in To Do that nobody has.</small>
                  <div className="dd-acts">
                    <button type="button" className="btn sm primary" disabled={readOnly} onClick={() => void move(r)} data-testid="dd-move">Move it to Ready</button>
                    <button type="button" className="btn sm ghost" onClick={() => setOfferOpen(false)}>Not this one</button>
                  </div>
                </div>
              )}
              {r.slots && (
                <div className="dd-slots" role="group" aria-label="Core mailbox checks">
                  {r.slots.map((s) => (
                    <button
                      key={s.key} type="button" className={`dd-slot ${s.done ? 'on' : ''}`} aria-pressed={s.done} disabled={readOnly || s.later}
                      title={s.later ? 'Not time for this one yet' : s.done ? 'Checked. Tap to untick' : 'Tap when you’ve checked the mailbox'}
                      onClick={() => void tick(s.key, s.done)} data-testid={`dd-${s.key}`}
                    >
                      {s.done && <Icon name="check" size={12} />}{s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {r.done && !r.slots && (r.manual && r.tick
              ? <button type="button" className="dd-done" title="Ticked by hand. Tap to untick" disabled={readOnly} onClick={() => void tick(r.tick!, true)} data-testid={`dd-untick-${r.key}`}>Done</button>
              : <span className="dd-done" title={r.auto ? 'The hub ticked this by itself' : undefined}>Done</span>)}
            {!r.done && r.offer && !offerOpen && <button type="button" className="btn sm" onClick={() => setOfferOpen(true)} data-testid="dd-open-aged">Open</button>}
            {!r.done && r.tick && !r.offer && <button type="button" className="btn sm" disabled={readOnly} onClick={() => void tick(r.tick!)} data-testid={`dd-tick-${r.key}`}>Tick off</button>}
          </li>
        ))}
      </ul>
      {list.missed && (
        <p className="dd-missed" data-testid="dd-missed">
          {missedDayName(list.missed.day, list.day)}, missed: {joinWords(list.missed.what)}. Nothing carries over.
        </p>
      )}
    </section>
  );
}
