// The manager's view at the top of Overview (the "myView" switch, manager only).
// "Needs your call" plays one decision at a time with its facts and buttons; under it, one line each for what the
// dispatcher has, Service Desk changes to approve and communication today, then quiet counts. Beside it, "Your team
// right now". Rules and words live in model/myview; this file only shows them and commits the answer.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import '../calm/myview.css';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { useUi } from './actions';
import { useOnce } from './player/sheets';
import { useDeskPresence } from './desk/useDesk';
import { teamsChatLink } from './Teams';
import { Icon, openLink, toast } from './ui';
import { findPerson } from '../model/logic';
import {
  answerCall, answerProblem, callText, callsFor, changesToApprove, commsToday, dispatcherLine, nextBusinessMorning, ownWork, pruneLater, quietCounts, talkText, talkingFirst, teamRows,
  type Call, type Later, type TeamRow, type Verdict,
} from '../model/myview';

const first = (n?: string) => (n ?? '').split(' ')[0];
/** Now, to the half minute (tests move it through window.__cwhClockSkew, as the player's clock does). */
const nowMs = () => Date.now() + (Number((globalThis as { __cwhClockSkew?: number }).__cwhClockSkew) || 0);
function useNow(): Date {
  const [t, setT] = useState(nowMs);
  useEffect(() => {
    const tick = () => setT(nowMs());
    const id = setInterval(tick, 30_000);
    window.addEventListener('focus', tick);
    return () => { clearInterval(id); window.removeEventListener('focus', tick); };
  }, []);
  return useMemo(() => new Date(t), [t]);
}

/** "Talk first" is the manager's own reminder: it stays on this computer and adds nothing to the shared folder. */
const KEY = (me: string) => `cwh.myview.${me}`;
function loadLater(me: string): Later {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(me)) ?? '{}') as { later?: Later };
    return v && typeof v === 'object' && v.later && typeof v.later === 'object' ? v.later : {};
  } catch { return {}; }
}
function useLater(me: string): [Later, (next: Later) => void] {
  const [later, setLater] = useState<Later>(() => loadLater(me));
  const save = useCallback((next: Later) => {
    try { localStorage.setItem(KEY(me), JSON.stringify({ later: next })); } catch { /* this computer only */ }
    setLater(next);
  }, [me]);
  return [later, save];
}

const backDay = (iso: string, now: Date) => {
  const d = new Date(iso);
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 864e5);
  return days <= 1 ? 'tomorrow' : `on ${d.toLocaleDateString(undefined, { weekday: 'long' })}`;
};

/** `moved`: set when the manager's own press brought this card up, so the keyboard and a screen reader land on it. */
function CallCard({ call, more, onNext, onTalk, moved }: { call: Call; more: number; onNext: () => void; onTalk: (c: Call) => void; moved: MutableRefObject<boolean> }) {
  const { state, commit, readOnly } = useHub();
  const { openItem } = useUi();
  const { go } = useNav();
  const now = useNow();
  const [line, setLine] = useState('');
  const [missing, setMissing] = useState<string>();
  const { busy, run } = useOnce();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (moved.current) { moved.current = false; title.current?.focus({ preventScroll: true }); } }, [moved]);
  const t = callText(state, call, now);
  const who = first(findPerson(state.config, call.person)?.name) || 'them';
  const press = (v: Verdict) => run(async () => {
    const problem = answerProblem(state, call, v, line, now);
    if (problem) { setMissing(problem); document.getElementById('mv-line')?.focus(); return; }
    const a = answerCall(state, call, v, line, now);
    if (!a) return;
    moved.current = true;
    if (await commit(a.events)) {
      toast(a.said);
      if (a.review) go('review', a.review);
    } else moved.current = false;
  });
  const needed = t.line.neededFor;
  return (
    <div className={`mv-stage ${call.kind === 'push' && call.item.priority === 'P1' ? 'k-p1' : ''}`} data-testid="mv-card" data-kind={call.kind} data-key={call.key} data-item={call.item.id} data-person={call.person ?? ''}>
      <div className="mv-head">
        <span className="mv-eyebrow" data-testid="mv-eyebrow">{t.eyebrow}{call.talked ? ' · you wanted to talk first' : ''}</span>
        <span className="mv-more" data-testid="mv-more">{more > 0 ? `${more} more after this` : 'Last one'}</span>
        {more > 0 && <button type="button" className="mv-x" onClick={onNext} data-testid="mv-next">Show the next one</button>}
      </div>
      <h3 className="mv-title" tabIndex={-1} ref={title} data-testid="mv-title">{t.title}</h3>
      <p className="mv-from" data-testid="mv-from">{t.from}</p>
      {t.quote && <p className="mv-quote" data-testid="mv-quote">“{t.quote}”</p>}
      <dl className="mv-facts" data-testid="mv-facts">
        {t.facts.map(([k, v], n) => <div key={n}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {t.history && (
        <div className="mv-history" data-testid="mv-history">
          <p className="mv-label">What happened</p>
          <ul>{t.history.length ? t.history.map((h, k) => <li key={k}><span className="when">{h.when}</span><span>{h.what}</span></li>) : <li><span className="when" /><span>No nudges were sent before this reached you.</span></li>}</ul>
        </div>
      )}
      {t.foot && <p className="mv-foot">{t.foot}</p>}
      <label className="mv-field">
        <span className="mv-label">{t.line.label}</span>
        <input id="mv-line" className="mv-input" value={line} maxLength={300} onChange={(e) => { setLine(e.target.value); setMissing(undefined); }} aria-invalid={!!missing} aria-describedby={missing ? 'mv-missing' : undefined} data-testid="mv-line" />
      </label>
      {missing && <p className="mv-missing" id="mv-missing" role="alert" data-testid="mv-missing">{missing}.</p>}
      <div className="mv-acts">
        <button type="button" className="mv-btn quiet" disabled={busy} onClick={() => onTalk(call)} title={`Opens a Teams message to ${who}. This comes back the next business day.`} data-testid="mv-talk">Talk first</button>
        <button type="button" className="mv-btn quiet" onClick={() => openItem(call.item.id)} data-testid="mv-open">Open it</button>
        <span className="mv-grow" />
        <button type="button" className="mv-btn" disabled={busy || readOnly} onClick={() => void press('no')} data-testid="mv-no">{t.no}</button>
        {t.step && <button type="button" className="mv-btn" disabled={busy || readOnly} onClick={() => void press('step')} data-testid="mv-step">{t.step}</button>}
        <button type="button" className="mv-btn is-main" disabled={busy || readOnly} onClick={() => void press('yes')} data-testid="mv-yes">{t.yes}</button>
      </div>
      {needed.length > 0 && <p className="mv-hint">{needed.includes('yes') ? `“${t.yes}” needs the line above.` : `“${t.no}” needs the line above.`}</p>}
    </div>
  );
}

function TeamLine({ row }: { row: TeamRow }) {
  const { openItem } = useUi();
  const { go } = useNav();
  const name = first(row.name);
  return (
    <li className={`mv-person s-${row.status}`} data-user={row.user} data-status={row.status} data-testid="mv-person">
      <span className="mv-dot" aria-hidden="true" />
      <span className="mv-person-text">
        <span className="t">
          <button type="button" className="linkish mv-name" onClick={() => go('review', row.user)} title={`Review ${name}’s tickets`}>{name}</button>
          <span className="mv-state">{row.label}</span>
          {row.tooMuch && <span className="chip warn mv-toomuch" data-testid="mv-toomuch">Too much</span>}
        </span>
        {row.item && <button type="button" className="linkish m" onClick={() => openItem(row.item!.id)} title={row.item.title}>{row.item.title}</button>}
        {row.tooMuch && <span className="m mv-why" data-testid="mv-toomuch-why">{row.tooMuch.join(' · ')}</span>}
      </span>
    </li>
  );
}

/** The top of Overview for the manager while the switch is on. Renders nothing for anyone else. */
export function MyView() {
  const { state, me, role } = useHub();
  const { go } = useNav();
  const now = useNow();
  const presence = useDeskPresence();
  const [later, saveLater] = useLater(me);
  // "Show the next one": this sitting only. The card keeps its place in the order the next time the page opens.
  const [skipped, setSkipped] = useState<string[]>([]);
  const moved = useRef(false);
  const manager = role === 'manager';
  const all = useMemo(() => (manager ? callsFor(state, me, now, later) : []), [state, me, now, later, manager]);
  const calls = useMemo(() => [...all.filter((c) => !skipped.includes(c.key)), ...skipped.map((k) => all.find((c) => c.key === k)).filter((c): c is Call => !!c)], [all, skipped]);
  const team = useMemo(() => teamRows(state, presence, role, now), [state, presence, role, now]);
  const talking = useMemo(() => talkingFirst(state, me, now, later), [state, me, now, later]);
  if (!manager) return null;
  const card = calls[0];
  const disp = dispatcherLine(state, now);
  const changes = changesToApprove(state, me);
  const comms = commsToday(state, now);
  const quiet = quietCounts(state, me, role, now);
  const own = ownWork(state, me);

  const talk = (c: Call) => {
    moved.current = true;
    const p = findPerson(state.config, c.person);
    const until = nextBusinessMorning(state.config, now);
    saveLater({ ...pruneLater(later, callsFor(state, me, now, {}).map((x) => x.key)), [c.key]: until.toISOString() });
    setSkipped((s) => s.filter((k) => k !== c.key));
    if (p?.email) openLink(teamsChatLink([p.email], talkText(state, c)));
    toast(p?.email ? `A Teams message to ${first(p.name)} is open. This comes back ${backDay(until.toISOString(), now)}.` : `${first(p?.name) || 'They'} has no Teams address in the hub, so no message opened. This comes back ${backDay(until.toISOString(), now)}.`);
  };

  return (
    <section className="mv" aria-labelledby="mv-h" data-testid="myview">
      <div className="mv-main">
        <div className="mv-top">
          <h2 id="mv-h">Needs your call</h2>
          <span className="small muted" data-testid="mv-count" data-count={calls.length}>{calls.length ? `${calls.length === 1 ? 'One decision' : `${calls.length} decisions`}, one at a time, most urgent first` : 'Nothing is waiting on you.'}</span>
          <span className="mv-grow" />
          <button type="button" className="btn sm" onClick={() => go('mine')} title="Your own work, with your own limit" data-testid="mv-own"><Icon name="list" size={14} /> My own work · {own.doing} of {own.limit} in progress</button>
        </div>
        {card ? (
          <CallCard key={card.key} call={card} more={calls.length - 1} onNext={() => { moved.current = true; setSkipped((s) => [...s.filter((k) => k !== card.key), card.key]); }} onTalk={talk} moved={moved} />
        ) : (
          <div className="mv-stage mv-clear" data-testid="mv-clear">
            <h3 className="mv-title">No one is waiting on you</h3>
            <p className="mv-from">Every decision that is yours has an answer. Your team is moving.</p>
          </div>
        )}
        {talking.count > 0 && <p className="mv-talking small muted" data-testid="mv-talking">{talking.count === 1 ? 'One' : talking.count} to talk through first. {talking.count === 1 ? 'It comes' : 'They come'} back {backDay(talking.back!, now)}.</p>}
        <ul className="mv-lines" data-testid="mv-lines">
          <li data-testid="mv-dispatcher">
            <Icon name="triage" size={15} />
            <span>{disp.text}. <span className="muted">It reaches you only if they escalate it.</span></span>
          </li>
          {changes.length > 0 && (
            <li data-testid="mv-changes">
              <Icon name="check" size={15} />
              <span>{changes.length === 1 ? 'One Service Desk change waits' : `${changes.length} Service Desk changes wait`} for your approval. <span className="muted">The approval happens in Service Desk.</span></span>
              {changes[0].change.url && <a className="linkish" href={changes[0].change.url} target="_blank" rel="noreferrer" data-testid="mv-changes-sd">Open {changes.length === 1 ? 'it' : 'the oldest'} in Service Desk</a>}
              <button type="button" className="linkish" onClick={() => go('mine', 'approvals')} data-testid="mv-changes-link">See {changes.length === 1 ? 'it' : 'them'}</button>
            </li>
          )}
          <li data-testid="mv-comms">
            <Icon name="chat" size={15} />
            <span><strong>Communication today:</strong> {comms.text}</span>
          </li>
        </ul>
        {quiet.length > 0 && (
          <ul className="mv-quiet" aria-label="Also open" data-testid="mv-quiet">
            {quiet.map((d) => (
              <li key={d.key}><button type="button" className={`mv-count ${d.urgent ? 'urgent' : ''}`} onClick={() => go(d.view, d.param)} title={d.hint} data-key={d.key}><strong>{d.count}</strong> {d.label}</button></li>
            ))}
          </ul>
        )}
      </div>
      <aside className="panel mv-team" aria-labelledby="mv-team-h" data-testid="mv-team">
        <h2 id="mv-team-h">Your team right now</h2>
        <ul className="mv-people">{team.map((r) => <TeamLine key={r.user} row={r} />)}</ul>
        <p className="small muted mv-team-note">The “Too much” mark and its reason show only to you. Running clocks stay private.</p>
      </aside>
    </section>
  );
}
