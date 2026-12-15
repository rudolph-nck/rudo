// The owner's side of a ticket review: what the manager decided on each ticket, with a button to act on it there.
import { useState } from 'react';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { Icon, toast } from './ui';
import { SdStatusDialog, useSd, DEFAULT_CLOSE_STATUS } from './ServiceDesk';
import { myDirectives } from '../model/review';
import { findPerson, fmtShortDate } from '../model/logic';
import { DIRECTIVE_LABEL, type Directive, type DirectiveAction, type WorkItem } from '../model/types';

const ORDER: DirectiveAction[] = ['close', 'other-team', 'hold', 'reassign', 'keep', 'note'];
const GROUP: Record<DirectiveAction, string> = {
  close: 'Ready to close',
  'other-team': 'Send to another team',
  hold: 'Put on hold',
  reassign: 'Handed to you',
  keep: 'Keep working',
  note: 'Notes',
};

/** "Close it", "Send to Dev team in Service Desk", "Handed to you by Nick (was Cathy's)". */
export function directiveText(cfg: Parameters<typeof findPerson>[0], i: WorkItem, d: Directive): string {
  const name = (u?: string) => (u ? findPerson(cfg, u)?.name ?? u : '');
  if (d.action === 'other-team') return `Send to ${d.team || 'another team'} in Service Desk`;
  if (d.action === 'reassign') return d.reviewOf && d.reviewOf !== i.owner ? `Handed to you from ${name(d.reviewOf)}` : `Reassign${d.to ? ` to ${name(d.to)}` : ''}`;
  return DIRECTIVE_LABEL[d.action];
}

/** The buttons for one decision: do it here where the hub can, then mark it done. */
function Act({ item, d }: { item: WorkItem; d: Directive }) {
  const { commit, readOnly, viewAs } = useHub();
  const sd = useSd();
  const [closing, setClosing] = useState(false);
  if (readOnly || viewAs) return null;
  const done = (note?: string) => commit([{ type: 'item.direct.done', item: item.id, data: note ? { note } : {} }]);
  const sdLink = item.source_url ? <a className="btn sm" href={item.source_url} target="_blank" rel="noreferrer">Open in Service Desk <Icon name="link" size={14} /></a> : null;
  if (d.action === 'close')
    return (
      <>
        {sd.canWrite(item) ? <button className="btn sm primary" onClick={() => setClosing(true)}>Close it</button> : sdLink}
        <button className="btn sm ghost" onClick={() => done()}>{sd.canWrite(item) ? 'Closed it already' : 'Done'}</button>
        <SdStatusDialog item={item} open={closing} onClose={() => setClosing(false)} initial={DEFAULT_CLOSE_STATUS} title={`Close #${item.source_id ?? ''}`} onDone={async () => { await done('Closed in Service Desk from the hub'); }} />
      </>
    );
  if (d.action === 'other-team')
    return <>{sdLink}<button className="btn sm primary" onClick={async () => { if (await done()) toast('Marked as sent to the other team.'); }}>Sent it</button></>;
  if (d.action === 'hold')
    return (
      <button className="btn sm primary" onClick={() => commit([
        ...(item.column !== 'On Hold' ? [{ type: 'item.move' as const, item: item.id, data: { column: 'On Hold' as const, reason: d.note ? `From review: ${d.note}` : 'Put on hold in a ticket review' } }] : []),
        { type: 'item.direct.done', item: item.id, data: {} },
      ])}>{item.column === 'On Hold' ? 'Done' : 'Put it on hold'}</button>
    );
  return <button className="btn sm primary" onClick={() => done()}>Got it</button>;
}

/** My work: decisions from a ticket review on tickets I own now, grouped by what to do. */
export function MyDirectives() {
  const { state, me, viewAs } = useHub();
  const { openItem } = useUi();
  const who = viewAs ?? me;
  const list = who ? myDirectives(state, who) : [];
  if (!list.length) return null;
  const cfg = state.config;
  const from = [...new Set(list.map((i) => findPerson(cfg, i.directive.by)?.name ?? i.directive.by))].join(' and ');
  return (
    <section className="panel mw-panel" aria-labelledby="dir-mine-h" data-testid="my-directives">
      <div className="mw-panel-head">
        <h2 id="dir-mine-h"><Icon name="check" size={18} /> From your ticket review with {from}</h2>
        <span className="small muted">{list.length} to do</span>
      </div>
      {ORDER.map((a) => {
        const rows = list.filter((i) => i.directive.action === a);
        if (!rows.length) return null;
        return (
          <div key={a} className="dir-group">
            <div className="label">{GROUP[a]} · {rows.length}</div>
            <ul className="plain-list">
              {rows.map((i) => (
                <li key={i.id} className="row wrap dir-row" style={{ gap: 8 }}>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <button className="linkish strong" style={{ textAlign: 'left' }} onClick={() => openItem(i.id)}>{i.source_id ? `#${i.source_id} ` : ''}{i.title}</button>
                    <div className="small">
                      <strong>{directiveText(cfg, i, i.directive)}</strong>
                      {i.directive.note ? <> · {i.directive.note}</> : null}
                    </div>
                    <div className="small muted">{findPerson(cfg, i.directive.by)?.name ?? i.directive.by}, {fmtShortDate(i.directive.ts)}</div>
                  </div>
                  <div className="row" style={{ gap: 6 }}><Act item={i} d={i.directive} /></div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

/** On the ticket itself: the review decision, for whoever opens it. */
export function DirectiveNote({ item }: { item: WorkItem }) {
  const { state } = useHub();
  const d = item.directive;
  if (!d) return null;
  const cfg = state.config;
  const by = findPerson(cfg, d.by)?.name ?? d.by;
  return (
    <div className={`dir-note ${d.done ? 'done' : ''}`} role="note">
      <div className="row wrap" style={{ gap: 8 }}>
        <div className="grow">
          <div className="small muted">Ticket review · {by}, {fmtShortDate(d.ts)}{d.done ? ` · done ${fmtShortDate(d.done.ts)}` : ''}</div>
          <div><strong>{directiveText(cfg, item, d)}</strong>{d.note ? <> · {d.note}</> : null}</div>
        </div>
        {!d.done && <div className="row" style={{ gap: 6 }}><Act item={item} d={d} /></div>}
      </div>
    </div>
  );
}
