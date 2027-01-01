// Dispatcher helpers: "seen this before" (similar closed tickets + the system's runbook), likely duplicates, and
// possible outages (several tickets about one system within an hour).
import { useMemo } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { useUi } from './actions';
import { duplicatesOf, outages, similarClosed } from '../model/assist';
import { currentDispatch, findPerson, supportNow } from '../model/logic';
import type { WorkItem } from '../model/types';
import { Icon } from './ui';
import { useNow } from '../views/Notifications';
import { FixUnder } from './Fixes';

export function SeenBefore({ item, compact = false }: { item: WorkItem; compact?: boolean }) {
  const { state } = useHub();
  const { openItem } = useUi();
  const sim = useMemo(() => similarClosed(state, item, compact ? 2 : 3), [state, item, compact]);
  const sys = state.config.systems.find((s) => s.id === item.system);
  if (!sim.length && !sys?.runbook) return null;
  const name = (u?: string) => (u ? findPerson(state.config, u)?.name ?? u : 'someone');
  return (
    <section className={`seen-before ${compact ? 'compact' : ''}`} aria-label="Seen this before">
      <div className="sb-head"><Icon name="search" size={15} /> <strong>Seen this before</strong>{sys?.runbook && <a className="sb-runbook" href={sys.runbook} target="_blank" rel="noreferrer"><Icon name="link" size={14} /> {sys.name} runbook</a>}</div>
      {sim.length > 0 && (
        <ul>
          {sim.map((s) => (
            <li key={s.item.id}>
              <button className="linkish" onClick={() => openItem(s.item.id)}>{s.item.title}</button>
              <span className="small muted"> · solved by {name(s.by)}{s.days !== undefined ? ` in ${s.days < 1 ? 'under a day' : `${s.days} business day${s.days === 1 ? '' : 's'}`}` : ''}{s.item.done ? `, ${new Date(s.item.done).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}</span>
              <FixUnder item={s.item} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function DuplicateNote({ item }: { item: WorkItem }) {
  const { state } = useHub();
  const { openItem } = useUi();
  const d = useMemo(() => duplicatesOf(state, item), [state, item]);
  if (!d.length) return null;
  return (
    <div className="dup-note" role="note">
      <Icon name="link" size={14} /> Possible duplicate of {d.slice(0, 2).map((o, k) => <span key={o.id}>{k ? ', ' : ''}<button className="linkish" onClick={() => openItem(o.id)}>#{o.source_id ?? o.id} {o.title}</button></span>)}
    </div>
  );
}

export function useOutages() {
  const { state } = useHub();
  const now = useNow(60_000);
  return useMemo(() => outages(state, now), [state, now]);
}

/** Banner on Intake, and a pill in the top bar for the dispatcher and the manager. */
export function OutageBanner() {
  const o = useOutages();
  const { openItem } = useUi();
  if (!o.length) return null;
  return (
    <div className="outage-banner" role="alert">
      {o.map((x) => (
        <div key={x.key}>
          <Icon name="bell" size={16} /> <strong>Possible outage: {x.label}</strong> · {x.items.length} tickets since {x.since.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}. Consider one P1 and linking the rest.{' '}
          {x.items.slice(0, 4).map((i, k) => <span key={i.id}>{k ? ', ' : ''}<button className="linkish" onClick={() => openItem(i.id)}>#{i.source_id ?? i.id}</button></span>)}
        </div>
      ))}
    </div>
  );
}

export function OutagePill() {
  const { state, me, role } = useHub();
  const { go } = useNav();
  const o = useOutages();
  if (!o.length || (role !== 'manager' && currentDispatch(state.config)?.analyst !== me && supportNow(state).analyst !== me)) return null;
  return (
    <button className="outage-pill" onClick={() => go('triage')} title={o.map((x) => `${x.label}: ${x.items.length} tickets in the last hour`).join('\n')}>
      <Icon name="bell" size={14} /> Possible outage: {o[0].label}{o.length > 1 ? ` +${o.length - 1}` : ''}
    </button>
  );
}
