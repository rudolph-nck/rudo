import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useHub } from '../store/hub';
import { dispatchOn } from '../model/dispatch';
import { nextUpdateDate } from '../model/dispatchComms';
import { addDays, checkWip, countedDoingFor, personWipLimit, rankKeyAt, rankedList, todayISO, findPerson } from '../model/logic';
import { BUCKETS, BUCKET_LABEL, COLUMN_LABEL, isRanked, type Bucket, type Column, type NewEvent, type Source, type WorkItem } from '../model/types';
import { Icon, Modal, toast } from './ui';
import { ItemDrawer } from './ItemDrawer';
import { DEFAULT_CLOSE_STATUS, DEFAULT_REOPEN_STATUS, SdConnectDialog, SdStatusDialog, sdStatusOptions, useSd, useSdPickup } from './ServiceDesk';
import { statusColumn } from '../model/replay';
import { NewSdTicketDialog } from './NewTicket';
import { RolloverDialog, SplitDialog } from './Split';
import { HoldApprovalNote } from './Dispatch';

interface UiCtx {
  openItem: (id: string, tab?: 'grade') => void;
  /** `seed`: a title to start the form with (the player's “Make it a ticket”). */
  openNew: (parent?: WorkItem, seed?: { title?: string }) => void;
  /** Split into tasks (Wrike items: created in Wrike as subtasks by the sync). */
  openSplit: (item: WorkItem) => void;
  /** Decide what happens to work that keeps rolling over. */
  openRollover: (item: WorkItem) => void;
  /** Move with every rule applied: grading gate, ownership, WIP limit (+ override), rank placement, next-update default. */
  requestMove: (item: WorkItem, to: Column, opts?: MoveOpts) => Promise<boolean>;
  /** Claim a Ready (or To Do) card and start it: owner = me, then Doing, with the WIP check. */
  pickUp: (item: WorkItem) => Promise<boolean>;
}
export interface MoveOpts {
  /** Position in the destination's ranked list (To Do / Ready). */
  index?: number;
  extra?: NewEvent[];
  /** Already asked: reason for taking it off someone's plate. */
  reason?: string;
  release?: boolean;
  /** Closing checklist answers (asked before moving a hub item to Done). */
  checks?: { told?: boolean; docs?: 'done' | 'na' | 'todo' };
}
const Ctx = createContext<UiCtx | null>(null);
export const useUi = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useUi outside provider');
  return c;
};

/** Events that place `item` at `index` of a bucket's ranked list (normalizing keys when the gap runs out). */
export function rankEvents(list: WorkItem[], item: WorkItem, index: number, bucket: Bucket, column: Column = 'To Do'): { pre: NewEvent[]; key: number } {
  const others = list.filter((i) => i.id !== item.id);
  const k = rankKeyAt(others, index);
  if (k !== undefined) return { pre: [], key: k };
  return { pre: [{ type: 'rank.normalize', data: { bucket, column, order: others.map((i) => i.id) } }], key: index + 0.5 };
}

/** Leaving Doing for one of these means the work is being taken off someone's plate: ask why. */
const OFF_PLATE: Column[] = ['On Hold', 'Ready', 'To Do'];
/** One-click reasons for putting work on hold (they fill the reason box; it can still be edited). */
const HOLD_REASONS = ['Waiting on vendor', 'Waiting on requester', 'Reprioritized', 'Blocked by another team'];

interface PendingHold {
  item: WorkItem;
  to: Column;
  opts: MoveOpts;
  resolve: (ok: boolean) => void;
}

interface PendingOverride {
  item: WorkItem;
  messages: string[];
  events: NewEvent[];
  resolve: (ok: boolean) => void;
  /** The person's Now is full: one of these comes out to make room (with a reason). */
  owner?: string;
  full?: WorkItem[];
}

export function UiProvider({ children }: { children: ReactNode }) {
  const { state, me, grader, readOnly, commit, store } = useHub();
  const sdPickup = useSdPickup();
  const sd = useSd();
  const [itemId, setItemId] = useState<string>();
  const [itemTab, setItemTab] = useState<'grade' | undefined>();
  const [newOpen, setNewOpen] = useState<{ parent?: WorkItem; title?: string } | null>(null);
  const [override, setOverride] = useState<PendingOverride | null>(null);
  const [blocked, setBlocked] = useState<{ item: WorkItem; messages: string[] } | null>(null);
  const [reason, setReason] = useState('');
  const [swapOut, setSwapOut] = useState<string>('');
  const [hold, setHold] = useState<PendingHold | null>(null);
  const [sdOwned, setSdOwned] = useState<{ item: WorkItem; to: Column } | null>(null);
  // Connected: the hub changes the ticket's status in Service Desk itself (preset to what the person asked for).
  const [sdSet, setSdSet] = useState<{ item: WorkItem; to: Column; initial: string } | null>(null);
  const [sdConnect, setSdConnect] = useState(false);
  const [holdTo, setHoldTo] = useState<Column>('On Hold');
  const [holdReason, setHoldReason] = useState('');
  const [holdRelease, setHoldRelease] = useState(false);
  const [holdTop, setHoldTop] = useState(true);
  const [closing, setClosing] = useState<{ item: WorkItem; opts: MoveOpts; resolve: (ok: boolean) => void } | null>(null);
  const [told, setTold] = useState(false);
  const [docs, setDocs] = useState<'done' | 'na' | 'todo'>('na');

  const openItem = useCallback((id: string, tab?: 'grade') => {
    setItemId(id);
    setItemTab(tab);
  }, []);

  const requestMove = useCallback(
    async (item: WorkItem, to: Column, opts: MoveOpts = {}): Promise<boolean> => {
      if (readOnly) {
        toast(store.kind === 'folder' ? 'View only in Edge: open the hub from your desktop icon to make changes.' : 'Read-only: you can view the board but not change it.');
        return false;
      }
      if (to === item.column && (!isRanked(to) || opts.index === undefined)) return false;
      if (to !== 'Intake' && (!item.bucket || (item.column === 'Intake' && !item.graded && !item.parent_id))) {
        if (grader) {
          openItem(item.id, 'grade');
          toast('Grade it first: pick a bucket and scores.');
        } else toast('Ungraded work stays in Intake until it is graded in standup.');
        return false;
      }
      // Service Desk status drives Waiting and Done for synced tickets: change the status there instead.
      const synced = item.source === 'SD' && !!state.snapshot?.items.some((t) => t.source === 'SD' && t.source_id === item.source_id);
      if (synced && (state.config.sourceDrivenColumns.includes(to) || item.statusDriven)) {
        if (sd.canWrite(item)) {
          const initial =
            to === 'Done'
              ? DEFAULT_CLOSE_STATUS
              : to === 'Waiting'
                ? sdStatusOptions(state).find((o) => statusColumn(state.config, o) === 'Waiting') ?? ''
                : state.config.serviceDesk?.reopenStatus ?? DEFAULT_REOPEN_STATUS;
          setSdSet({ item, to, initial });
        } else setSdOwned({ item, to });
        return false;
      }
      if (!grader && item.ownerFromSource && item.owner !== me) {
        toast(`Assigned to ${item.owner ? findPerson(state.config, item.owner)?.name : item.source_owner} in Service Desk. Reassign it there first.`);
        return false;
      }
      if (!grader && item.owner && item.owner !== me) {
        toast(`Only ${findPerson(state.config, item.owner)?.name ?? item.owner} or Nick can move this card.`);
        return false;
      }
      // Closing checklist: before a hub item is marked Done, confirm the requester knows and docs are handled.
      if (to === 'Done' && !synced && opts.checks === undefined && item.requester) {
        return new Promise<boolean>((resolve) => {
          setTold(false);
          setDocs('na');
          setClosing({ item, opts, resolve });
        });
      }
      // Reprioritizing: Doing -> On Hold / Ready / To Do needs a reason (logged on the card and in the audit trail).
      if (item.column === 'Doing' && OFF_PLATE.includes(to) && opts.reason === undefined) {
        return new Promise<boolean>((resolve) => {
          setHoldTo(to);
          setHoldReason('');
          setHoldRelease(to !== 'On Hold' && !item.ownerFromSource);
          setHoldTop(opts.index === undefined);
          setHold({ item, to, opts, resolve });
        });
      }
      const bucket = item.bucket!;
      const events: NewEvent[] = [...(opts.extra ?? [])];
      let owner = item.owner;
      if (!owner && !grader && !isRanked(to) && to !== 'Intake') {
        events.push({ type: 'item.update', item: item.id, data: { owner: me } });
        owner = me;
      }
      if (opts.release) owner = undefined;
      if (isRanked(to) && item.column === to && opts.index !== undefined) {
        if (!grader) {
          toast('Only Nick re-ranks (or the team in standup).');
          return false;
        }
        const { pre, key } = rankEvents(rankedList(state, bucket, to), item, opts.index, bucket, to);
        return commit([...events, ...pre, { type: 'item.rank', item: item.id, data: { rankKey: key } }]);
      }
      let rankKey: number | undefined;
      if (isRanked(to) && grader && opts.index !== undefined) {
        const r = rankEvents(rankedList(state, bucket, to), item, opts.index, bucket, to);
        events.push(...r.pre);
        rankKey = r.key;
      }
      if ((to === 'Doing' || to === 'Waiting') && !item.next_update_due)
        events.push({ type: 'item.update', item: item.id, data: { next_update_due: dispatchOn(state.config) ? nextUpdateDate(state.config, item.priority) : addDays(todayISO(), state.config.defaultUpdateDays) } });
      const mv = (ov?: string): NewEvent => ({
        type: 'item.move',
        item: item.id,
        data: {
          column: to,
          ...(rankKey !== undefined ? { rankKey } : {}),
          ...(ov ? { override: ov } : {}),
          ...(opts.reason ? { reason: opts.reason } : {}),
          ...(opts.release ? { release: true } : {}),
          ...(opts.checks ? { checks: opts.checks } : {}),
        },
      });
      const wip = checkWip(state, item, owner, to);
      if (!wip.ok) {
        // A full Now: something comes out to make room, with a reason (the manager pushing work in, or the person
        // swapping their own). Other limits (team bucket, support shift) are a manager override as before.
        const full = owner ? countedDoingFor(state, owner).filter((i) => i.id !== item.id) : [];
        const personFull = !!owner && full.length + 1 > personWipLimit(state.config, owner);
        const onlyPerson = personFull && wip.messages.length === 1;
        if (!grader && !(onlyPerson && owner === me)) {
          setBlocked({ item, messages: wip.messages });
          return false;
        }
        return new Promise<boolean>((resolve) => {
          setReason('');
          setSwapOut('');
          setOverride({ item, messages: wip.messages, events, resolve, ...(personFull ? { owner, full } : {}) });
        });
      }
      return commit([...events, mv()]);
    },
    [commit, grader, me, openItem, readOnly, state, sd],
  );

  const pickUp = useCallback(
    async (item: WorkItem) => {
      if ((item.owner && item.owner !== me) || (item.ownerFromSource && item.owner !== me)) {
        toast(`${item.owner ? findPerson(state.config, item.owner)?.name ?? item.owner : item.source_owner} already owns this${item.ownerFromSource ? ' in Service Desk' : ''}.`);
        return false;
      }
      const extra: NewEvent[] = item.owner ? [] : [{ type: 'item.update', item: item.id, data: { owner: me } }];
      const ok = await requestMove({ ...item, owner: me }, 'Doing', { extra });
      if (ok) {
        const inSd = item.source === 'SD' && !item.ownerFromSource && (await sdPickup(item));
        if (!inSd) toast(item.source === 'SD' && !item.ownerFromSource ? `Picked up. Set yourself as technician on #${item.source_id} in Service Desk too.` : 'Picked up. It’s in your Doing now.');
      }
      return ok;
    },
    [me, requestMove, sdPickup, state.config],
  );

  const confirmHold = async () => {
    if (!hold || !holdReason.trim()) return;
    const { item, opts, resolve } = hold;
    setHold(null);
    const index = isRanked(holdTo) ? (holdTop && grader ? 0 : holdTo === hold.to ? opts.index : undefined) : undefined;
    const ok = await requestMove(item, holdTo, { ...opts, index, reason: holdReason.trim(), release: holdRelease && !!item.owner });
    resolve(ok);
    if (ok) toast(holdTo === 'On Hold' ? 'On hold. Reason saved on the card.' : `Back in ${COLUMN_LABEL[holdTo]}${holdRelease ? ' for anyone to pick up' : ''}.`);
  };

  const confirmOverride = async () => {
    if (!override || !reason.trim()) return;
    const { item, events, resolve, full } = override;
    const out = full?.find((i) => i.id === swapOut);
    if (full?.length && !out) return;
    const why = reason.trim();
    const ok = out
      ? await commit([
          ...events,
          // Back to the top of their Up next, keeping the owner; the reason stays on the card.
          { type: 'item.move', item: out.id, data: { column: 'To Do', rankKey: -1e9, reason: `Swapped out for “${item.title}”: ${why}` } },
          { type: 'item.move', item: item.id, data: { column: 'Doing', swapOut: out.id, reason: why } },
        ])
      : await commit([...events, { type: 'item.move', item: item.id, data: { column: 'Doing', override: why } }]);
    setOverride(null);
    resolve(ok);
    if (ok) toast(out ? `Swapped. “${out.title}” is back at the top of Up next, with your reason.` : 'Moved. Override logged with your reason.');
  };

  const item = itemId ? state.items.get(itemId) : undefined;
  const [splitId, setSplitId] = useState<string | undefined>();
  const [rollId, setRollId] = useState<string | undefined>();

  return (
    <Ctx.Provider value={{ openItem, openNew: (parent, seed) => setNewOpen({ parent, title: seed?.title }), openSplit: (i) => setSplitId(i.id), openRollover: (i) => setRollId(i.id), requestMove, pickUp }}>
      {children}
      {splitId && state.items.get(splitId) && <SplitDialog item={state.items.get(splitId)!} onClose={() => setSplitId(undefined)} />}
      {rollId && state.items.get(rollId) && <RolloverDialog item={state.items.get(rollId)!} onClose={() => setRollId(undefined)} onSplit={() => setSplitId(rollId)} />}
      {item && <ItemDrawer key={item.id} item={item} initialTab={itemTab} onClose={() => setItemId(undefined)} />}
      {newOpen && <NewWorkDialog parent={newOpen.parent} initialTitle={newOpen.title} onClose={() => setNewOpen(null)} />}
      <Modal
        open={!!override}
        onClose={() => {
          override?.resolve(false);
          setOverride(null);
        }}
        title={override?.full?.length ? `${findPerson(state.config, override.owner)?.name ?? override.owner}’s Now is full` : 'WIP limit exceeded'}
        footer={
          <>
            <button className="btn" onClick={() => { override?.resolve(false); setOverride(null); }}>
              Cancel
            </button>
            <button className="btn primary" disabled={!reason.trim() || (!!override?.full?.length && !swapOut)} onClick={confirmOverride}>
              {override?.full?.length ? 'Swap it in' : 'Override and move'}
            </button>
          </>
        }
      >
        {override?.full?.length ? (
          <>
            <p style={{ margin: 0 }}>
              <strong>{override.item.title}</strong> needs a spot. Pick what comes out of Now: it goes back to the top of Up next, still theirs, with your reason on it.
            </p>
            <fieldset className="field swap-list" data-testid="swap-list">
              <legend>Take out</legend>
              {override.full.map((i) => (
                <label key={i.id} className="swap-opt">
                  <input type="radio" name="swap-out" value={i.id} checked={swapOut === i.id} onChange={() => setSwapOut(i.id)} />
                  <span>{i.priority && <span className={`chip ${i.priority.toLowerCase()}`}>{i.priority}</span>} {i.title}{i.source_id ? <span className="muted small"> · #{i.source_id}</span> : null}</span>
                </label>
              ))}
            </fieldset>
            {override.messages.length > 1 && <div className="banner warn" role="alert"><div>{override.messages.slice(1).map((m) => <div key={m}>{m}</div>)}</div></div>}
            <label className="field">
              <span>Why (required, saved on both cards)</span>
              <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Core upgrade cutover is Friday; the report can wait a few days" autoFocus />
            </label>
          </>
        ) : (<>
        <div className="banner warn" role="alert">
          <div>
            {override?.messages.map((m) => (
              <div key={m}>{m}</div>
            ))}
          </div>
        </div>
        <p style={{ margin: 0 }}>
          Moving <strong>{override?.item.title}</strong> to Doing breaks the limit. Overriding is logged in the audit trail with your reason.
        </p>
        <label className="field">
          <span>Reason for the override (required)</span>
          <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. P1 outage, Trey pausing the cert renewal" autoFocus />
        </label>
        </>)}
      </Modal>
      <Modal
        open={!!hold}
        onClose={() => {
          hold?.resolve(false);
          setHold(null);
        }}
        title={hold?.to === 'On Hold' ? 'Put on hold' : 'Take it off the plate'}
        footer={
          <>
            <button className="btn" onClick={() => { hold?.resolve(false); setHold(null); }}>
              Cancel
            </button>
            <button className="btn primary" disabled={!holdReason.trim()} onClick={confirmHold}>
              {hold?.to === 'On Hold' ? 'Put on hold' : `Move to ${COLUMN_LABEL[holdTo]}`}
            </button>
          </>
        }
      >
        {hold?.to === 'On Hold' ? (
          <>
            <p style={{ margin: 0 }}><strong>{hold.item.title}</strong></p>
            <div className="hold-why" role="group" aria-label="Common reasons">
              {HOLD_REASONS.map((r) => (
                <button key={r} type="button" className={`chip-btn ${holdReason === r ? 'on' : ''}`} aria-pressed={holdReason === r} onClick={() => setHoldReason(r)}>{r}</button>
              ))}
            </div>
          </>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              <strong>{hold?.item.title}</strong> is leaving Doing
              {hold?.item.owner ? ` (${findPerson(state.config, hold.item.owner)?.name ?? hold.item.owner})` : ''}. Where should it go?
            </p>
            <div className="seg" role="radiogroup" aria-label="Destination" style={{ alignSelf: 'flex-start' }}>
              {OFF_PLATE.map((c) => (
                <button
                  key={c}
                  role="radio"
                  aria-checked={holdTo === c}
                  onClick={() => {
                    setHoldTo(c);
                    setHoldRelease(c !== 'On Hold' && !hold?.item.ownerFromSource);
                  }}
                >
                  {COLUMN_LABEL[c]}
                </button>
              ))}
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              {holdTo === 'On Hold'
                ? 'Paused on purpose. Doesn’t count against anyone’s WIP limit; the reason shows on the card.'
                : holdTo === 'Ready'
                  ? 'Ranked and ready for whoever has capacity to pick up next.'
                  : 'Back into the bucket’s ranked To Do list for re-planning.'}
            </p>
          </>
        )}
        {holdTo === 'On Hold' && <HoldApprovalNote item={hold?.item} />}
        <label className="field">
          <span>{hold?.to === 'On Hold' ? 'Why? (required, shows on the card)' : 'Why is it coming off the plate? (required)'}</span>
          <textarea className="input" value={holdReason} onChange={(e) => setHoldReason(e.target.value)} placeholder="e.g. Reprioritized for the core upgrade; resume after Dec 5" autoFocus />
        </label>
        {hold?.to !== 'On Hold' && hold?.item.ownerFromSource && (
          <p className="small" style={{ margin: 0, color: 'var(--warn)', fontWeight: 600 }}>
            Assigned in Service Desk. To free it for someone else, change the technician on{' '}
            {hold.item.source_url ? <a href={hold.item.source_url} target="_blank" rel="noreferrer">#{hold.item.source_id}</a> : `#${hold.item.source_id}`} in Service Desk.
          </p>
        )}
        {hold?.to !== 'On Hold' && hold?.item.owner && !hold.item.ownerFromSource && (
          <label className="toggle" style={{ alignSelf: 'flex-start' }}>
            <input type="checkbox" checked={holdRelease} onChange={(e) => setHoldRelease(e.target.checked)} />
            Release {findPerson(state.config, hold.item.owner)?.name ?? hold.item.owner} so anyone can pick it up
          </label>
        )}
        {isRanked(holdTo) && grader && (
          <label className="toggle" style={{ alignSelf: 'flex-start' }}>
            <input type="checkbox" checked={holdTop} onChange={(e) => setHoldTop(e.target.checked)} />
            Put it at the top of {COLUMN_LABEL[holdTo]}
          </label>
        )}
      </Modal>
      <Modal
        open={!!closing}
        onClose={() => { closing?.resolve(false); setClosing(null); }}
        title="Before you close it"
        footer={
          <>
            <button className="btn" onClick={() => { closing?.resolve(false); setClosing(null); }}>Cancel</button>
            <button className="btn primary" onClick={async () => {
              const c = closing!;
              setClosing(null);
              const extra: NewEvent[] = docs === 'todo' ? [{ type: 'todo.add', data: { id: `td-${Date.now().toString(36)}`, text: `Document: ${c.item.title}` } }] : [];
              c.resolve(await requestMove(c.item, 'Done', { ...c.opts, checks: { told, docs }, extra: [...(c.opts.extra ?? []), ...extra] }));
            }}>Mark done</button>
          </>
        }
      >
        <p style={{ margin: 0 }}><strong>{closing?.item.title}</strong></p>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} />
          The requester knows it’s done{closing?.item.requester ? ` (${closing.item.requester})` : ''}
        </label>
        <div className="field">
          <span>Documentation</span>
          <div className="seg" role="radiogroup" aria-label="Documentation">
            <button role="radio" aria-checked={docs === 'done'} onClick={() => setDocs('done')}>Updated</button>
            <button role="radio" aria-checked={docs === 'na'} onClick={() => setDocs('na')}>Not needed</button>
            <button role="radio" aria-checked={docs === 'todo'} onClick={() => setDocs('todo')}>Still to do</button>
          </div>
          {docs === 'todo' && <span className="small muted">A “Document: …” item goes on your to-do list.</span>}
        </div>
      </Modal>
      <Modal
        open={!!sdOwned}
        onClose={() => setSdOwned(null)}
        title="Service Desk controls this one"
        footer={
          <>
            <button className="btn" onClick={() => setSdOwned(null)}>Cancel</button>
            {sd.available && !sd.status?.connected && !readOnly && (
              <button className="btn" data-testid="sd-owned-connect" onClick={() => { setSdOwned(null); setSdConnect(true); }}>Connect Service Desk</button>
            )}
            {sdOwned?.item.source_url && (
              <a className="btn primary" href={sdOwned.item.source_url} target="_blank" rel="noreferrer" onClick={() => setSdOwned(null)}>
                Open #{sdOwned.item.source_id} in Service Desk <Icon name="link" size={16} />
              </a>
            )}
          </>
        }
      >
        {sdOwned?.item.statusDriven ? (
          <p style={{ margin: 0 }}>
            <strong>{sdOwned.item.title}</strong> is in {COLUMN_LABEL[sdOwned.item.statusDriven]} because its Service Desk status is “{sdOwned.item.source_status}”.
            Change the status in Service Desk and the card follows on the next sync (within 15 minutes).
          </p>
        ) : (
          <p style={{ margin: 0 }}>
            For tickets, <strong>{sdOwned?.to}</strong> follows the Service Desk status.{' '}
            {sdOwned?.to === 'Done' ? 'Resolve or close the ticket in Service Desk' : 'Set the ticket to a waiting status in Service Desk'} and the card moves on the next sync (within 15 minutes).
          </p>
        )}
      </Modal>
      {sdSet && (
        <SdStatusDialog
          item={state.items.get(sdSet.item.id) ?? sdSet.item}
          open
          onClose={() => setSdSet(null)}
          initial={sdSet.initial}
          title={`${sdSet.to === 'Done' ? 'Close' : sdSet.to === 'Waiting' ? 'Waiting on someone ·' : 'Change status ·'} #${sdSet.item.source_id ?? ''}`}
        />
      )}
      {sdConnect && <SdConnectDialog open onClose={() => setSdConnect(false)} />}
      <Modal
        open={!!blocked}
        onClose={() => setBlocked(null)}
        title="Over the WIP limit"
        footer={<button className="btn primary" onClick={() => setBlocked(null)}>OK</button>}
      >
        <div className="banner warn" role="alert">
          <div>
            {blocked?.messages.map((m) => (
              <div key={m}>{m}</div>
            ))}
          </div>
        </div>
        <p style={{ margin: 0 }}>Finish something in Now first, or put one back in Up next. Nick can swap work in for you.</p>
      </Modal>
    </Ctx.Provider>
  );
}

function NewWorkDialog({ parent, onClose, initialTitle }: { parent?: WorkItem; onClose: () => void; initialTitle?: string }) {
  const { commit, grader, me } = useHub();
  const sd = useSd();
  const canCreate = !parent && sd.ready && !!sd.api?.create;
  const [title, setTitle] = useState(initialTitle ?? '');
  const [description, setDescription] = useState('');
  const [requester, setRequester] = useState('');
  // A ticket is the default when this person can create one; they can still pick Hub only or Wrike.
  const [picked, setSource] = useState<Source | 'SDnew' | undefined>();
  const source: Source | 'SDnew' = picked === 'SDnew' && !canCreate ? 'Hub' : picked ?? (canCreate ? 'SDnew' : 'Hub');
  const [connectOpen, setConnectOpen] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [bucket, setBucket] = useState<Bucket | ''>(parent?.bucket ?? '');
  const valid = title.trim().length > 2 && (source === 'Hub' || sourceId.trim());
  const submit = async () => {
    if (!valid) return;
    // A ticket entered by hand gets the same ID the sync uses, so it never shows up twice.
    const id = source !== 'Hub' && sourceId.trim() ? `${source}:${sourceId.trim().replace(/^#/, '')}` : (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2));
    const ok = await commit([
      {
        type: 'item.create',
        item: id,
        data: {
          source: source as Source,
          title: title.trim(),
          description: description.trim() || undefined,
          requester: requester.trim() || undefined,
          source_id: source !== 'Hub' ? sourceId.trim() : undefined,
          source_url: sourceUrl.trim() || undefined,
          bucket: bucket || undefined,
          parent_id: parent?.id,
          // A split task inherits the parent's grade context and goes straight to To Do when Nick creates it.
          owner: parent ? parent.owner ?? (grader ? undefined : me) : undefined,
        },
      },
      ...(parent && grader && parent.bucket
        ? ([
            { type: 'item.grade', item: id, data: { bucket: parent.bucket, priority: parent.priority ?? 'P3', impact: parent.impact ?? 3, urgency: parent.urgency ?? 3, effort: 1, system: parent.system, owner: parent.owner } },
            { type: 'item.move', item: id, data: { column: 'To Do' } },
          ] as NewEvent[])
        : []),
    ]);
    if (ok) {
      toast(parent ? 'Task added.' : 'Submitted to Intake for grading.');
      onClose();
    }
  };
  // A brand-new Service Desk ticket has its own form (the incident form's fields, grading, a link for the requester).
  if (source === 'SDnew') return <NewSdTicketDialog initialTitle={title} onClose={onClose} onBack={() => setSource('Hub')} />;
  return (
    <Modal
      open
      onClose={onClose}
      title={parent ? `Split into a task: ${parent.title}` : 'New work'}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!valid} onClick={submit} data-testid="new-submit">
            {parent ? 'Add task' : 'Submit to Intake'}
          </button>
        </>
      }
    >
      {!parent && (
        // First question. Service Desk tickets already come in by the sync, so there's no "existing ticket" choice.
        <div className="seg nw-where" role="radiogroup" aria-label="Where it lives">
          {canCreate && <button type="button" role="radio" aria-checked={false} onClick={() => setSource('SDnew')}>Service Desk ticket</button>}
          <button type="button" role="radio" aria-checked={source === 'Hub'} onClick={() => setSource('Hub')} title="Projects and calendar maintenance">Hub only</button>
          <button type="button" role="radio" aria-checked={source === 'Wrike'} onClick={() => setSource('Wrike')} title="A Wrike task, entered by hand">Wrike task</button>
        </div>
      )}
      {!parent && !canCreate && sd.available && !sd.status?.connected && (
        <p className="small muted" style={{ margin: 0 }}>
          Requests belong in Service Desk. <button type="button" className="linkish" onClick={() => setConnectOpen(true)}>Connect</button> to create the ticket from here.
        </p>
      )}
      {connectOpen && <SdConnectDialog open onClose={() => setConnectOpen(false)} />}
      <label className="field">
        <span>Title</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder={parent ? 'A task that fits in a day' : 'What needs doing?'} />
      </label>
      {!parent && (
        <>
          {grader && <div className="grid2">
            <label className="field">
              <span>Suggested bucket (optional)</span>
              <select className="input" value={bucket} onChange={(e) => setBucket(e.target.value as Bucket | '')}>
                <option value="">Let grading decide</option>
                {BUCKETS.map((b) => (
                  <option key={b} value={b}>
                    {BUCKET_LABEL[b]}
                  </option>
                ))}
              </select>
            </label>
          </div>}
          {source === 'Wrike' && (
            <div className="grid2">
              <label className="field">
                <span>Wrike task ID</span>
                <input className="input" value={sourceId} onChange={(e) => setSourceId(e.target.value)} />
              </label>
              <label className="field">
                <span>Link (optional)</span>
                <input className="input" type="url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://" />
              </label>
            </div>
          )}
          <label className="field">
            <span>Requester (optional)</span>
            <input className="input" value={requester} onChange={(e) => setRequester(e.target.value)} />
          </label>
        </>
      )}
      <label className="field">
        <span>Notes (optional, no member data)</span>
        <textarea className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
    </Modal>
  );
}
