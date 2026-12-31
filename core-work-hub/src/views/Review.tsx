// Ticket review: go through one person's open tickets with them (a 1:1, or before they're unexpectedly out) and
// decide each one. Reassigning happens right here (in Service Desk too); everything else becomes a to-do on the
// owner's My work and a note on the ticket, so what was agreed doesn't live only in someone's memory.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { useUi } from '../components/actions';
import { Avatar, Icon, PriorityChip, SourceBadge, toast } from '../components/ui';
import { DEFAULT_CLOSE_STATUS, SdStatusDialog, useSd, useSdAssign } from '../components/ServiceDesk';
import { directiveText } from '../components/Directives';
import { analysts, findPerson, fmtAge, fmtShortDate, suggestOwner } from '../model/logic';
import { awayNote, reviewRows, reviewSummary, type ReviewRow } from '../model/review';
import { DIRECTIVE_LABEL, type DirectiveAction, type NewEvent } from '../model/types';

const ACTIONS: DirectiveAction[] = ['keep', 'close', 'reassign', 'other-team', 'hold', 'note'];
interface Draft { action?: DirectiveAction; note: string; to: string; team: string }

export function Review() {
  const { state, me, readOnly, role } = useHub();
  const { param, go } = useNav();
  const cfg = state.config;
  const people = analysts(cfg).filter((p) => p.username !== me || p.works);
  const who = param && findPerson(cfg, param) ? findPerson(cfg, param)!.username : undefined;
  const rows = useMemo(() => (who ? reviewRows(state, who) : []), [state, who]);
  const canEdit = role === 'manager' && !readOnly;
  const decided = rows.filter((r) => r.item.directive && !r.item.directive.done).length;
  const away = who ? awayNote(cfg, who) : undefined;
  // Tickets with an outcome picked but not saved yet, so "Done" never drops a choice silently.
  const [pending, setPending] = useState<Set<string>>(new Set());
  useEffect(() => setPending(new Set()), [who]);
  const markPending = useCallback((id: string, on: boolean) => setPending((p) => {
    if (p.has(id) === on) return p;
    const n = new Set(p);
    if (on) n.add(id); else n.delete(id);
    return n;
  }), []);
  const finish = () => {
    const unsaved = rows.filter((r) => pending.has(r.item.id));
    if (unsaved.length) {
      document.querySelector(`[data-item="${CSS.escape(unsaved[0].item.id)}"]`)?.scrollIntoView({ block: 'center' });
      return toast(`${unsaved.length} ticket${unsaved.length === 1 ? ' has' : 's have'} a choice that isn’t saved yet. Save or set ${unsaved.length === 1 ? 'it' : 'them'} back to “${DIRECTIVE_LABEL.keep}”.`);
    }
    const open = rows.filter((r) => !r.moved).length;
    toast(`Review with ${findPerson(cfg, who)?.name ?? who} done: ${decided} decided, ${Math.max(0, open - decided)} unchanged.`);
    go('review');
  };

  const copy = async () => {
    const text = who ? reviewSummary(state, who) : '';
    if (!text) return toast('Nothing decided yet.');
    try { await navigator.clipboard.writeText(text); toast('Summary copied: paste it into Teams or an email.'); }
    catch { toast('Couldn’t copy. Select the decisions and copy them by hand.'); }
  };

  return (
    <div className="page" data-testid="review">
      <div className="page-head">
        <div className="grow">
          <h1 title="Go through someone’s open tickets with them and decide each one. Reassigning happens right away, in Service Desk too. Everything else lands on their My work as a to-do, and on the ticket, until it’s done.">Ticket review</h1>
        </div>
      </div>

      <div className="panel"><div className="review-bar">
        <label className="row" style={{ gap: 8 }}>
          <span className="label" style={{ margin: 0 }}>Whose tickets</span>
          <select className="input" value={who ?? ''} onChange={(e) => go('review', e.target.value || undefined)} aria-label="Whose tickets">
            <option value="">Choose a person…</option>
            {people.map((p) => <option key={p.username} value={p.username}>{p.name}{awayNote(cfg, p.username) ? ` · ${awayNote(cfg, p.username)}` : ''}</option>)}
          </select>
        </label>
        {who && (
          <>
            <span className="row" style={{ gap: 6 }}><Avatar user={who} config={cfg} /> <strong>{findPerson(cfg, who)?.name}</strong></span>
            {away ? <span className="chip warn">{away}</span> : <button className="btn sm ghost" onClick={() => go('timeoff')}>Add time off</button>}
            <span className="small muted review-count">{rows.filter((r) => !r.moved).length} open · {decided} decided</span>
            <button className="btn sm" onClick={copy}><Icon name="chat" size={14} /> Copy summary</button>
          </>
        )}
      </div></div>

      {!who && <div className="panel muted">Pick someone to see all of their open tickets.</div>}
      {who && !rows.length && <div className="panel muted">{findPerson(cfg, who)?.name} has no open tickets.</div>}
      {who && rows.length > 0 && (
        <ol className="plain-list review-list">
          {rows.map((r) => <ReviewItem key={r.item.id} row={r} who={who} canEdit={canEdit} onPending={markPending} />)}
        </ol>
      )}
      {who && rows.length > 0 && canEdit && (
        <div className="row review-done">
          <span className="small muted grow">Tickets you leave on “{DIRECTIVE_LABEL.keep}” stay exactly as they are: nothing is recorded or sent for them.</span>
          <button className="btn primary" onClick={finish}>Done, rest unchanged</button>
        </div>
      )}
    </div>
  );
}

function ReviewItem({ row, who, canEdit, onPending }: { row: ReviewRow; who: string; canEdit: boolean; onPending: (id: string, on: boolean) => void }) {
  const { state, commit } = useHub();
  const { openItem } = useUi();
  const sd = useSd();
  const sdAssign = useSdAssign();
  const cfg = state.config;
  const i = row.item;
  const d = i.directive && !i.directive.done ? i.directive : undefined;
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : '');
  const recommended = useMemo(() => {
    const s = suggestOwner(state, i.system, i.id);
    return s && s.username !== who ? s : undefined;
  }, [state, i.system, i.id, who]);
  const fresh = (): Draft => ({ action: d?.action, note: d?.note ?? '', to: d?.to ?? recommended?.username ?? '', team: d?.team ?? '' });
  const [draft, setDraft] = useState<Draft>(fresh);
  const [editing, setEditing] = useState(!d);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  useEffect(() => { if (!editing) setDraft(fresh()); }, [d?.ts]); // eslint-disable-line react-hooks/exhaustive-deps
  // Untouched, a ticket reads "Keep working it" and nothing is recorded; the note and Save appear once a choice is made.
  const [touched, setTouched] = useState(false);
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const action: DirectiveAction = draft.action ?? 'keep';
  const open = !!d || touched;
  const unsaved = canEdit && editing && !row.moved && touched;
  useEffect(() => { onPending(i.id, unsaved); return () => onPending(i.id, false); }, [i.id, unsaved, onPending]);
  const reset = () => { setTouched(false); setDraft(fresh()); };
  const direct = (extra: Partial<Draft> = {}): NewEvent => {
    const x = { ...draft, action, ...extra };
    return { type: 'item.direct', item: i.id, data: { action: x.action!, ...(x.note.trim() ? { note: x.note.trim() } : {}), ...(x.action === 'reassign' ? { to: x.to } : {}), ...(x.action === 'other-team' ? { team: x.team } : {}) } };
  };

  const save = async () => {
    if (action === 'reassign') return reassign();
    setBusy(true);
    if (await commit([direct()])) { setEditing(false); setTouched(false); toast(`Saved: ${name(who)} sees it on My work.`); }
    setBusy(false);
  };

  // Reassigning is done now: Service Desk first (if it's a Service Desk ticket), then the card, then the note travels with it.
  const reassign = async () => {
    const to = draft.to;
    if (!to) return toast('Choose who to reassign it to.');
    setBusy(true);
    // The decision goes first, so it records whose ticket it was before the owner changes.
    const events: NewEvent[] = [direct({ action: 'reassign', to })];
    if (i.source === 'SD' && sd.ready) {
      const r = await sdAssign(i, to, { reassign: true });
      if (r !== 'done' && r !== 'skipped') { setBusy(false); return toast(`Service Desk didn’t take it: ${r}`); }
      if (r === 'skipped' && i.ownerFromSource) { setBusy(false); return toast('Connect Service Desk first: this ticket has a technician there.'); }
      events.push({ type: 'item.update', item: i.id, data: { owner: to, ...(r === 'done' ? { sentToSd: true } : {}) } });
    } else if (i.ownerFromSource) {
      setBusy(false);
      return toast('Connect Service Desk first (your picture → Service Desk connection): this ticket has a technician there.');
    } else events.push({ type: 'item.update', item: i.id, data: { owner: to } });
    if (await commit(events)) { setEditing(false); setTouched(false); toast(`Reassigned to ${name(to)}${i.source === 'SD' && sd.ready ? ' in Service Desk and the hub' : ''}.`); }
    setBusy(false);
  };

  const last = i.sd_last_note;
  return (
    <li className={`panel review-item ${d ? 'decided' : ''} ${row.moved ? 'moved' : ''}`} data-item={i.id}>
      <div className="row wrap" style={{ gap: 8, alignItems: 'flex-start' }}>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            <SourceBadge item={i} />
            {i.priority && <PriorityChip p={i.priority} />}
            <span className="small muted">{i.column}{i.source_status ? ` · “${i.source_status}”` : ''} · {fmtAge(i.created)}{last ? ` · last update ${fmtShortDate(last)}` : ''}{i.requester ? ` · ${i.requester}` : ''}</span>
          </div>
          <button className="linkish strong tk-title" onClick={() => openItem(i.id)}>{i.title}</button>
        </div>
        {d && !editing && (
          <div className="review-decision">
            <span className="chip ok">{row.moved ? `Reassigned to ${name(i.owner)}` : directiveText(cfg, i, d).replace(/^Handed to you from .*/, 'Reassigned')}</span>
            {d.note && <div className="small">{d.note}</div>}
            {canEdit && <button className="btn sm ghost" onClick={() => setEditing(true)}>Change</button>}
          </div>
        )}
        {canEdit && editing && !row.moved && (
          <select className="input review-pick" value={action} aria-label={`Decision for ${i.title}`} onChange={(e) => { setTouched(true); set({ action: e.target.value as DirectiveAction }); }}>
            {ACTIONS.map((a) => <option key={a} value={a}>{DIRECTIVE_LABEL[a]}</option>)}
          </select>
        )}
      </div>

      {canEdit && editing && !row.moved && open && (
        <div className="review-edit stack">
          {action === 'reassign' && (
            <label className="row wrap" style={{ gap: 8 }}>
              <span className="small">To</span>
              <select className="input" value={draft.to} onChange={(e) => set({ to: e.target.value })} aria-label={`Reassign ${i.title} to`}>
                <option value="">Choose…</option>
                {analysts(cfg).filter((p) => p.username !== who).map((p) => (
                  <option key={p.username} value={p.username}>{p.name}{p.username === recommended?.username ? ' (recommended)' : ''}{awayNote(cfg, p.username) ? ` · ${awayNote(cfg, p.username)}` : ''}</option>
                ))}
              </select>
              {recommended && draft.to === recommended.username && <span className="small muted">{recommended.reason}</span>}
            </label>
          )}
          {action === 'other-team' && (
            <input className="input" placeholder="Which team? (e.g. Dev team, Facilities)" value={draft.team} onChange={(e) => set({ team: e.target.value })} aria-label={`Team for ${i.title}`} />
          )}
          <textarea className="input" rows={2} placeholder={action === 'close' ? 'What to put in the resolution, or anything to check first' : action === 'reassign' ? 'Hand-off note for the new owner' : 'Notes for them'} value={draft.note} onChange={(e) => set({ note: e.target.value })} aria-label={`Note for ${i.title}`} />
          <div className="row wrap" style={{ gap: 8 }}>
            {action === 'reassign' ? (
              <button className="btn primary" disabled={busy || !draft.to} onClick={reassign}>{busy ? 'Reassigning…' : `Reassign to ${name(draft.to) || '…'} now`}</button>
            ) : (
              <button className="btn primary" disabled={busy} onClick={save}>{action === 'close' ? `Leave it for ${name(who)} to close` : 'Save'}</button>
            )}
            {action === 'close' && sd.canWrite(i) && <button className="btn" onClick={() => setClosing(true)}>Close it now</button>}
            {!d && <button className="btn ghost" onClick={reset}>Leave unchanged</button>}
            {d && <button className="btn ghost" onClick={() => { reset(); setEditing(false); }}>Cancel</button>}
            {d && <button className="btn ghost" onClick={async () => { if (await commit([{ type: 'item.direct', item: i.id, data: { action: null } }])) { setTouched(false); setDraft({ note: '', to: recommended?.username ?? '', team: '' }); toast('Decision cleared.'); } }}>Clear decision</button>}
          </div>
          <SdStatusDialog item={i} open={closing} onClose={() => setClosing(false)} initial={DEFAULT_CLOSE_STATUS} title={`Close #${i.source_id ?? ''}`}
            onDone={async () => { await commit([direct({ action: 'close' }), { type: 'item.direct.done', item: i.id, data: { note: 'Closed in the review' } }]); setEditing(false); setTouched(false); }} />
        </div>
      )}
    </li>
  );
}

