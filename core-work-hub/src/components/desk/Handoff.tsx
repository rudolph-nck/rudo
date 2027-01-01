// The handoff note at the end of a support shift, and the incoming dispatcher's "Got it".
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHub } from '../../store/hub';
import { useUi } from '../actions';
import { Modal, toast } from '../ui';
import { findPerson } from '../../model/logic';
import {
  HANDOFF_LINE_MAX, fillLists, gotItId, handoffCounts, handoffFill, handoffPostText, handoffSummary, handoffView, newSince, savedLists, toSaved,
  type NoteLists, type NoteRow, type SavedHandoff,
} from '../../model/deskhandoff';

/** Now, to the half minute (tests move it through window.__cwhClockSkew, as the player's clock does). */
const nowMs = () => Date.now() + (Number((globalThis as { __cwhClockSkew?: number }).__cwhClockSkew) || 0);
export function useDeskNow(): number {
  const [now, setNow] = useState(nowMs);
  useEffect(() => {
    const tick = () => setNow(nowMs());
    const t = setInterval(tick, 30_000);
    window.addEventListener('focus', tick);
    return () => { clearInterval(t); window.removeEventListener('focus', tick); };
  }, []);
  return now;
}

const fmtWhen = (d: Date, now: number) => {
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const same = d.toDateString() === new Date(now).toDateString();
  return same ? `today at ${time}` : `${d.toLocaleDateString(undefined, { weekday: 'long' })} at ${time}`;
};
const fmtHandoff = (d: Date) => `${d.toLocaleDateString(undefined, { weekday: 'long' })} ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;

const SECTIONS: { key: keyof NoteLists; title: string }[] = [
  { key: 'open', title: 'Open P1s and P2s' },
  { key: 'loose', title: 'Not filed or assigned' },
  { key: 'promised', title: 'Updates promised, next 3 business days' },
  { key: 'vendor', title: 'Waiting on a vendor' },
];

function Lists({ lists, onOpen, cap }: { lists: NoteLists; onOpen: (id: string) => void; cap?: number }) {
  return (
    <div className="dh-lists">
      {SECTIONS.map((s) => {
        const rows = lists[s.key];
        const shown = cap ? rows.slice(0, cap) : rows;
        return (
          <section key={s.key} className="dh-sec" data-testid={`dh-${s.key}`}>
            <h3>{s.title} <span className="dh-n">{rows.length || 'None'}</span></h3>
            {rows.length > 0 && (
              <ul>
                {shown.map((r) => <Row key={r.id} r={r} onOpen={onOpen} />)}
                {rows.length > shown.length && <li className="dh-more">and {rows.length - shown.length} more</li>}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
function Row({ r, onOpen }: { r: NoteRow; onOpen: (id: string) => void }) {
  return (
    <li className={r.closed ? 'dh-closed' : undefined}>
      {r.pri && <span className={`chip ${r.pri.toLowerCase()}`}>{r.pri}</span>}
      {r.item ? <button type="button" className="linkish dh-t" onClick={() => onOpen(r.id)}>{r.label}</button> : <span className="dh-t">{r.label}</span>}
      {r.detail && <small>{r.detail}</small>}
    </li>
  );
}

/** Shown on the desk: on the last afternoon of a shift for the outgoing dispatcher, and first thing for the incoming one. Renders nothing otherwise. */
export function DeskHandoff() {
  const { state, me, commit, readOnly } = useHub();
  const ui = useUi();
  const now = useDeskNow();
  const view = useMemo(() => handoffView(state, me, new Date(now)), [state, me, now]);
  const [open, setOpen] = useState<'out' | 'in' | undefined>();
  const [line, setLine] = useState<string | undefined>();
  const busy = useRef(false);
  // A second press on Got it lands where Read it appears: that press is not a wish to open the note.
  const quiet = useRef(0);
  const [, setBusyTick] = useState(0);
  if (!view) return null;

  const cfg = state.config;
  const first = (u?: string) => (u ? findPerson(cfg, u)?.name?.split(' ')[0] ?? u : undefined);
  const openItem = (id: string) => { setOpen(undefined); ui.openItem(id); };
  const run = async (f: () => Promise<boolean>) => {
    if (busy.current || readOnly) return false;
    busy.current = true; setBusyTick((n) => n + 1);
    try { return await f(); } finally { busy.current = false; setBusyTick((n) => n + 1); }
  };

  // ---- the incoming note
  const inn = view.in;
  const inSaved = inn?.saved;
  const gotIt = (s: SavedHandoff) => run(async () => {
    quiet.current = Date.now() + 700;
    const ok = await commit([{ type: 'feed.reply', data: { post: s.post.id, id: gotItId(me), text: 'Got it.' } }]);
    if (ok) toast('Got it. The note stays here to read for the rest of the shift.');
    return ok;
  });
  const others = (s: SavedHandoff) => s.got.filter((g) => g.user !== me);
  const inBody = (s: SavedHandoff, cap?: number) => {
    const fresh = newSince(state, s.note, new Date(now));
    return (
      <>
        {s.note.line && <p className="dh-line" data-testid="dh-line">“{s.note.line}”</p>}
        <Lists lists={savedLists(state, s.note)} onOpen={openItem} cap={cap} />
        {fresh.length > 0 && (
          <section className="dh-sec dh-since" data-testid="dh-since">
            <h3>New since the handoff <span className="dh-n">{fresh.length}</span></h3>
            <ul>{fresh.slice(0, 6).map((r) => <Row key={r.id} r={r} onOpen={openItem} />)}</ul>
          </section>
        )}
        {others(s).length > 0 && <p className="dh-sub">{others(s).map((g) => `${first(g.user)} pressed Got it ${fmtWhen(new Date(g.ts), now)}`).join('. ')}.</p>}
      </>
    );
  };

  // ---- the outgoing note
  const out = view.out;
  const fill = out ? handoffFill(state, new Date(now)) : undefined;
  const to = first(out?.to);
  const endText = fmtHandoff(view.turn.end);
  const typed = line ?? out?.saved?.note.line ?? '';
  const changed = !!(out?.saved && fill) && JSON.stringify({ ...toSaved(fill, out.day, out.to), line: undefined }) !== JSON.stringify({ ...out.saved.note, line: undefined });
  const handOver = () => run(async () => {
    if (!out || !fill) return false;
    const note = toSaved(fill, out.day, out.to, typed);
    const ok = await commit([
      ...(out.saved ? [{ type: 'feed.remove' as const, data: { post: out.saved.post.id } }] : []),
      { type: 'feed.post' as const, data: { id: `ho-${out.day}-${Date.now().toString(36)}`, text: handoffPostText(cfg, note), kind: 'headsup' as const, handoff: note } },
    ]);
    if (ok) { setOpen(undefined); setLine(undefined); toast(`Handed over.${to ? ` ${to} sees it first at the ${endText} handoff.` : ''}`); }
    return ok;
  });

  return (
    <div className="dh" data-testid="desk-handoff">
      {inn && inSaved && inn.first && (
        <section className="dh-card dh-first" aria-label="Handoff note" data-testid="dh-in-first">
          <header className="dh-head">
            <div>
              <h2>Handoff note from {first(inn.from)}</h2>
              <p className="dh-sub">Handed over {fmtWhen(new Date(inSaved.post.ts), now)}. Read it first, then press Got it.</p>
            </div>
            <button type="button" className="btn primary" disabled={readOnly || busy.current} onClick={() => void gotIt(inSaved)} data-testid="dh-gotit">Got it</button>
          </header>
          {inBody(inSaved, 4)}
        </section>
      )}
      {inn && inSaved && !inn.first && (
        <div className="dh-bar" data-testid="dh-in-bar">
          <p><strong>Handoff note from {first(inn.from)}</strong><span>{inn.mine ? `You pressed Got it ${fmtWhen(new Date(inn.mine.ts), now)}.` : `Handed over ${fmtWhen(new Date(inSaved.post.ts), now)}.`}</span></p>
          <button type="button" className="btn sm" onClick={() => { if (Date.now() > quiet.current) setOpen('in'); }} data-testid="dh-read">Read it</button>
        </div>
      )}
      {inn && !inSaved && (
        <div className="dh-bar" data-testid="dh-in-none">
          <p><strong>No handoff note yet</strong><span>{first(inn.from)} hasn’t handed one over. The hub can show where things stand now.</span></p>
          <button type="button" className="btn sm" onClick={() => setOpen('in')} data-testid="dh-stand">See where things stand</button>
        </div>
      )}
      {out && fill && (
        <div className={`dh-bar ${out.saved ? '' : 'dh-due'}`} data-testid="dh-out">
          {out.saved ? (
            <p><strong>Handed over{to ? ` to ${to}` : ''} {fmtWhen(new Date(out.saved.post.ts), now)}</strong><span>{out.saved.got.length ? `${out.saved.got.map((g) => first(g.user)).join(' and ')} pressed Got it.` : `${to ?? 'The next dispatcher'} sees it first at the ${endText} handoff.`}{changed ? ' Things have changed since.' : ''}</span></p>
          ) : (
            <p><strong>Your shift hands over {endText}</strong><span>The handoff note has filled itself in: {handoffSummary(handoffCounts(fill)).replace(/^N/, 'n')}. Add a line and hand it over.</span></p>
          )}
          <button type="button" className={`btn sm ${out.saved ? '' : 'primary'}`} onClick={() => setOpen('out')} data-testid="dh-open">{out.saved ? 'Read it' : 'Open the note'}</button>
        </div>
      )}

      <Modal open={open === 'in' && !!inn} onClose={() => setOpen(undefined)} title={inSaved ? `Handoff note from ${first(inn?.from)}` : 'Where things stand now'}>
        {open === 'in' && inn && (inSaved ? (
          <div className="dh-modal" data-testid="dh-in-modal">
            <p className="dh-sub">Handed over {fmtWhen(new Date(inSaved.post.ts), now)}.{inn.mine ? ` You pressed Got it ${fmtWhen(new Date(inn.mine.ts), now)}.` : ''}</p>
            {inBody(inSaved)}
          </div>
        ) : (
          <div className="dh-modal" data-testid="dh-in-modal">
            <p className="dh-sub">Nobody handed a note over, so this is the hub’s own list as of now.</p>
            <Lists lists={fillLists(state, handoffFill(state, new Date(now)))} onOpen={openItem} />
          </div>
        ))}
      </Modal>

      <Modal
        open={open === 'out' && !!out}
        onClose={() => setOpen(undefined)}
        title="Handoff note"
        footer={out && (!out.saved || changed || (line !== undefined && line.trim() !== (out.saved.note.line ?? ''))) ? (
          <button type="button" className="btn primary" disabled={readOnly || busy.current} onClick={() => void handOver()} data-testid="dh-handover">{out.saved ? 'Hand over again' : 'Hand over'}</button>
        ) : undefined}
      >
        {open === 'out' && out && fill && (
          <div className="dh-modal" data-testid="dh-out-modal">
            {/* Opens at the top of the note, not down at the box to type in. */}
            <p className="dh-sub dh-top" tabIndex={-1} data-autofocus="">
              {out.saved
                ? `Handed over ${fmtWhen(new Date(out.saved.post.ts), now)}. ${changed ? 'Things have changed since. This is how it stands now.' : 'Nothing has changed since.'}`
                : `It fills itself in. ${to ?? 'The next dispatcher'} sees it first at the ${endText} handoff.`}
            </p>
            <Lists lists={fillLists(state, fill)} onOpen={openItem} />
            <label className="field">
              <span>Anything to add</span>
              <input className="input" value={typed} maxLength={HANDOFF_LINE_MAX} onChange={(e) => setLine(e.target.value)} placeholder="One line the next dispatcher should know" data-testid="dh-add" />
            </label>
            <p className="dh-sub">Only ticket numbers, owners, dates and your line are saved to the shared folder. Titles are looked up on each computer.</p>
          </div>
        )}
      </Modal>
    </div>
  );
}
