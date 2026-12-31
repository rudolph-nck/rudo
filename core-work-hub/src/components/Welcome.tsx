// First run: a 3-screen "what changes for you" per role, then a short getting-started checklist on My work that
// ticks itself off from what the person actually does in the hub.
import { useEffect, useState } from 'react';
import { useHub } from '../store/hub';
import { useNav, type View } from '../nav';
import { isAdmin } from '../sections';
import { isOn } from '../model/features';
import { currentDispatch, findPerson } from '../model/logic';
import { LESSONS } from '../training/lessons';
import { startTour } from '../training/Tour';
import { Icon } from './ui';

const flag = (k: string) => { try { return !!localStorage.getItem(k); } catch { return true; } };
const setFlag = (k: string) => { try { localStorage.setItem(k, '1'); } catch { /* ignore */ } };
/** Pages someone has opened on this PC (for the checklist). */
export const markSeen = (v: View) => setFlag('cwh.seen.' + v);
const seen = (v: View) => flag('cwh.seen.' + v);

interface Screen { title: string; lead: string; points: [string, string][] }

function screensFor(admin: boolean, supportName?: string): Screen[] {
  if (admin)
    return [
      {
        title: 'Your view of the team',
        lead: 'You start on the Overview: how work is moving, what needs a decision, and who is overloaded.',
        points: [
          ['chart', 'Overview tabs hold the dashboard, trends, the stand-up and the ticket list.'],
          ['team', 'Team is where you see each person’s load and give someone a to-do.'],
          ['eye', 'Use View as… (your picture, top right) to see exactly what someone else sees.'],
        ],
      },
      {
        title: 'Roll it out in stages',
        lead: 'The team doesn’t need everything on day one. Settings → Rollout switches parts on when they’re ready.',
        points: [
          ['check', 'Stage 1 is just tickets, the dispatcher and My work.'],
          ['flag', 'Priorities and the stand-up come next, then WIP limits and the P-Score.'],
          ['panda', 'Panda HQ and points last, once things feel stable.'],
        ],
      },
      {
        title: 'Listen as you go',
        lead: 'Anyone can send you “this is annoying” from their profile menu. You’ll find it all in Settings → Team feedback.',
        points: [
          ['bell', 'The bell counts only what has actually escalated to you.'],
          ['star', 'Copy the weekly wins from the Overview and post them to the team.'],
          ['learn', 'Lessons and guided tours live in Help and training.'],
        ],
      },
    ];
  return [
    {
      title: 'What changes for you',
      lead: 'Every request becomes a ticket, and one person on dispatch handles what comes in, so the rest of the team can focus.',
      points: [
        ['inbox', `Support this week is ${supportName ?? 'whoever is on dispatch'}. Point Teams pings and walk-ups to them.`],
        ['me', 'Your day starts on My work: everything you own, most urgent first.'],
        ['board', 'The Board shows the whole team’s work, ranked, so “what’s next” is never a guess.'],
      ],
    },
    {
      title: 'Your day, in three steps',
      lead: 'That’s it. The hub keeps track of the rest.',
      points: [
        ['bell', 'Answer requesters who are waiting on you (top of My work).'],
        ['check', 'Acknowledge new work. Replying in Service Desk counts too.'],
        ['board', 'When you have room, pick up the top card from Ready to pick up.'],
      ],
    },
    {
      title: 'What you no longer have to do',
      lead: 'Things the hub takes off your plate:',
      points: [
        ['flag', 'Decide on your own what’s most important: the list is ranked for you.'],
        ['chat', 'Answer every ping yourself: new requests go to the dispatcher.'],
        ['list', 'Keep a side spreadsheet or sticky notes: use My to-do and Scratch notes.'],
      ],
    },
  ];
}

export function Welcome() {
  const { me, role, state, lastSync, viewAs, commit, readOnly } = useHub();
  const { go } = useNav();
  const key = 'cwh.welcome.' + me;
  const force = new URLSearchParams(location.search).has('welcome');
  const [open, setOpen] = useState(() => force || (!flag(key) && !navigator.webdriver));
  const [step, setStep] = useState(0);
  useEffect(() => { if (viewAs) setOpen(false); }, [viewAs]);
  if (!open || !lastSync || viewAs) return null;
  const admin = isAdmin(role);
  const support = findPerson(state.config, currentDispatch(state.config)?.analyst)?.name;
  const screens = screensFor(admin, support);
  const s = screens[step];
  const close = () => { setFlag(key); setOpen(false); };
  const last = step === screens.length - 1;
  return (
    <div className="welcome" role="dialog" aria-modal="true" aria-labelledby="wel-h">
      <div className="welcome-card">
        <div className="welcome-steps" aria-hidden>{screens.map((_, k) => <i key={k} className={k === step ? 'on' : k < step ? 'past' : ''} />)}</div>
        <h2 id="wel-h">{s.title}</h2>
        <p className="welcome-lead">{s.lead}</p>
        <ul className="welcome-points">
          {s.points.map(([icon, text]) => <li key={text}><span className="wi"><Icon name={icon} size={18} /></span><span>{text}</span></li>)}
        </ul>
        <div className="welcome-foot">
          <button className="btn ghost" onClick={close}>Skip</button>
          <span className="grow" />
          {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
          {!last && <button className="btn primary" onClick={() => setStep(step + 1)}>Next</button>}
          {last && !readOnly && (
            <button className="btn" onClick={() => { close(); go('mine'); startTour(LESSONS[0], () => void commit([{ type: 'training.done', data: { lesson: LESSONS[0].id } }])); }}>Take the 2-minute tour</button>
          )}
          {last && <button className="btn primary" onClick={() => { close(); go(admin ? 'overview' : 'mine'); }}>Get started</button>}
        </div>
      </div>
    </div>
  );
}

/** "Getting started" checklist on My work: ticks itself off; hides when done or dismissed. */
export function GettingStarted() {
  const { me, role, state, viewAs } = useHub();
  const { go } = useNav();
  const key = 'cwh.started.' + me;
  const [hidden, setHidden] = useState(() => flag(key));
  // Once the person is under way (3 steps done) it folds to its one-line header; click to see the rest.
  const [open, setOpen] = useState<boolean>();
  if (hidden || viewAs) return null;
  const mine = state.audit.filter((a) => a.file === me && !a.rejected).map((a) => a.event);
  const did = (t: string, f: (d: Record<string, unknown>) => boolean = () => true) => mine.some((e) => e.type === t && f(('data' in e ? e.data : {}) as Record<string, unknown>));
  const todos = [...(state.todos?.values() ?? [])];
  const admin = isAdmin(role);
  const steps: [string, boolean, View?][] = admin
    ? [
        ['Pick a rollout stage for the team', !!state.config.features, 'settings'],
        ['Run a stand-up from the agenda', seen('standup') || !isOn(state.config, 'standup'), 'standup'],
        ['Check who is on support next', seen('rotation'), 'rotation'],
        ['Give someone a to-do', todos.some((t) => t.by === me && t.owner !== me), 'team'],
        ['Read the team’s feedback', seen('settings'), 'settings'],
      ]
    : [
        ['Open My work (you’re here)', true],
        ['Acknowledge a new assignment (or reply in Service Desk)', did('item.ack') || ![...state.items.values()].some((i) => i.owner === me && !i.acked && i.column !== 'Done' && i.column !== 'Intake')],
        ['Pick up a card from Ready to pick up', did('item.move', (d) => d.column === 'Doing'), 'board'],
        ['Log an update for a requester', did('item.reply')],
        ['Add something to My to-do', todos.some((t) => t.by === me) || !isOn(state.config, 'todos')],
        ['Look around Help and training', seen('training') || Object.keys(state.training?.[me] ?? {}).length > 0, 'training'],
      ];
  const done = steps.filter((s) => s[1]).length;
  if (done === steps.length) return null;
  const shown = open ?? done < 3;
  return (
    <section className={`panel mw-card gs-card ${shown ? '' : 'gs-folded'}`} aria-labelledby="gs-h">
      <button type="button" className="td-head gs-toggle" aria-expanded={shown} aria-controls="gs-list" onClick={() => setOpen(!shown)}>
        <h2 id="gs-h">Getting started</h2>
        <span className="small muted">{done} of {steps.length} <span className="gs-chev" aria-hidden><Icon name="chevron" size={14} /></span></span>
      </button>
      <div className="gs-bar" aria-hidden><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      {shown && <><ul className="gs-list" id="gs-list">
        {steps.map(([label, ok, view]) => (
          <li key={label} className={ok ? 'ok' : ''}>
            <span className="gs-dot" aria-hidden>{ok && <Icon name="check" size={12} />}</span>
            {view && !ok ? <button className="linkish" onClick={() => go(view)}>{label}</button> : <span>{label}</span>}
            <span className="sr-only">{ok ? ' (done)' : ''}</span>
          </li>
        ))}
      </ul>
      <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { setFlag(key); setHidden(true); }}>Hide this</button></>}
    </section>
  );
}
