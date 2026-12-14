// "Who owns this?" at the top of a ticket: the owner (and whether they've acknowledged it), the Service Desk
// technician and whether it matches, who knows the system, and who's helping. The owner actions live here too.
import { useSdAssign, useSdPickup } from './ServiceDesk';
import { useHub } from '../store/hub';
import { useUi } from './actions';
import { Avatar, Icon, srcName, toast } from './ui';
import { TeamsButton } from './Teams';
import { assignable, findPerson, personForSourceName } from '../model/logic';
import { asksOn, isOpenAsk } from '../model/asks';
import { ASK_LABEL, type WorkItem } from '../model/types';

const list = (v?: string | string[]) => (Array.isArray(v) ? v : (v ?? '').split('/')).map((x) => x.trim()).filter(Boolean);

export function OwnershipCard({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const { state, me, grader, readOnly, commit } = useHub();
  const { pickUp } = useUi();
  const sdPickup = useSdPickup();
  const sdAssign = useSdAssign();
  const cfg = state.config;
  const name = (u?: string) => findPerson(cfg, u)?.name ?? u ?? '';
  const mine = item.owner === me;
  const done = item.column === 'Done';
  const sd = item.source === 'SD';
  const tech = item.source_owner?.trim() || undefined;
  const techPerson = tech ? personForSourceName(cfg, tech) : undefined;
  const techMatches = !!item.owner && techPerson?.username === item.owner;
  const sys = cfg.systems.find((s) => s.id === item.system);
  const backups = sys ? [...list(sys.secondary), ...list(sys.third)].map((u) => findPerson(cfg, u)?.name ?? u) : [];
  const helping = asksOn(state, item.id).filter(isOpenAsk);

  const tone = done ? 'done' : !item.owner ? 'none' : mine ? 'mine' : 'other';
  const headline = !item.owner
    ? tech && !techPerson ? `${tech} has it in ${srcName(item)} (not on the hub)` : 'Nobody owns this yet'
    : mine ? 'You own this' : `${name(item.owner)} owns this`;

  return (
    <section className={`own-card own-${tone}`} aria-label="Ownership">
      <div className="own-main">
        <Avatar user={item.owner} config={cfg} size="lg" external={item.owner ? undefined : tech} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="own-label">Owner</div>
          <div className="own-head">
            {headline}
            {item.owner && !done && (item.acked ? <span className="chip ok">Acknowledged</span> : <span className="chip warn">Not acknowledged yet</span>)}
          </div>
          {item.ownerPending && <div className="small muted">Reassigned in Service Desk from the hub. The next sync confirms it.</div>}
          {!item.owner && !done && <div className="small muted">{item.column === 'Ready' ? 'It’s ready: whoever picks it up owns it.' : item.column === 'Intake' ? 'It gets an owner when it’s graded.' : 'Ask the manager or dispatcher to assign it, or take it.'}</div>}
        </div>
        <div className="own-actions">
          {mine && !item.acked && !readOnly && (
            <button className="btn sm primary" onClick={() => commit([{ type: 'item.ack', item: item.id, data: {} }])}><Icon name="check" size={16} /> Acknowledge</button>
          )}
          {item.column === 'Ready' && !readOnly && (!item.owner || mine) && (
            <button className="btn sm primary" onClick={async () => { if (await pickUp(item)) onClose(); }}>Pick it up</button>
          )}
          {!item.owner && !item.ownerFromSource && !readOnly && item.column !== 'Ready' && !done && (
            <button className="btn sm" onClick={async () => { if (await commit([{ type: 'item.update', item: item.id, data: { owner: me } }]) && item.source === 'SD') await sdPickup(item); }}>Take it</button>
          )}
          {grader && !readOnly && !item.ownerFromSource && (
            <select className="input own-select" aria-label="Owner" value={item.owner ?? ''} onChange={async (e) => {
              const owner = e.target.value || null;
              // Choosing someone on an unassigned Service Desk ticket also sets them as technician there.
              if (await commit([{ type: 'item.update', item: item.id, data: { owner } }]) && owner && sd && !tech) {
                const r = await sdAssign(item, owner);
                if (r === 'done') toast(`Assigned in Service Desk too (#${item.source_id}).`);
                else if (r !== 'skipped') toast(`Assigned in the hub, but Service Desk said: ${r}`);
              }
            }}>
              <option value="">No owner</option>
              {assignable(cfg).map((p) => <option key={p.username} value={p.username}>{p.name}</option>)}
            </select>
          )}
          {item.ownerFromSource && item.source_url && !readOnly && (
            <a className="btn sm" href={item.source_url} target="_blank" rel="noreferrer">Reassign in {srcName(item)} <Icon name="link" size={14} /></a>
          )}
          {item.owner && !mine && (
            <TeamsButton config={cfg} to={[item.owner]} label={`Message ${name(item.owner)}`} message={`About ${sd ? `ticket #${item.source_id}` : 'work item'} "${item.title}": `} />
          )}
        </div>
      </div>

      <dl className="own-facts">
        {sd && (
          <>
            <dt>Service Desk technician</dt>
            <dd>
              {tech ? (
                <>
                  {techPerson?.name ?? tech}
                  {item.owner && (techMatches ? <span className="own-ok"> · matches</span> : <span className="own-warn"> · differs from the hub owner{item.source_url ? <> (<a href={item.source_url} target="_blank" rel="noreferrer">fix in Service Desk</a>)</> : null}</span>)}
                  {(item.source_owners?.length ?? 0) > 1 && <span className="muted"> · also {item.source_owners!.slice(1).join(', ')}</span>}
                </>
              ) : (
                <span className="own-warn">
                  None set{item.owner ? `: set it to ${name(item.owner)} in Service Desk so it isn’t counted as unassigned` : ' (counts as unassigned)'}
                  {item.source_url && <> (<a href={item.source_url} target="_blank" rel="noreferrer">open #{item.source_id}</a>)</>}
                </span>
              )}
            </dd>
          </>
        )}
        {sys && (
          <>
            <dt>Knows {sys.name}</dt>
            <dd>{sys.primary ? findPerson(cfg, sys.primary)?.name ?? sys.primary : '—'}{backups.length ? <span className="muted"> · backup {backups.join(', ')}</span> : null}</dd>
          </>
        )}
        {helping.length > 0 && (
          <>
            <dt>Helping</dt>
            <dd>{helping.map((a) => `${name(a.to)} (${ASK_LABEL[a.kind].toLowerCase()}${a.status === 'on-it' ? ', on it' : ', asked'})`).join(' · ')}</dd>
          </>
        )}
      </dl>
    </section>
  );
}
