// Rollout: which parts of the hub are switched on, so a new team learns it in stages instead of all at once.
import type { HubConfig } from './types';

export type FeatureKey = 'priorities' | 'standup' | 'wip' | 'teamscore' | 'pandahq' | 'pandaplus' | 'insights' | 'todos' | PieceKey;
/** New ways of working, each behind its own switch. Off = the hub exactly as it was before the piece existed. */
export type PieceKey = 'player' | 'updatesFirst' | 'twoPc' | 'dispatch' | 'desk' | 'alerts' | 'fixes' | 'inTicket' | 'myView' | 'listView' | 'miniStay';
export const PIECES: { key: PieceKey; label: string; what: string }[] = [
  { key: 'player', label: 'Now working on (the player)', what: 'My work plays one item at a time with Done, Stuck and Pause, the ticket beside it, a clock and a mini player' },
  { key: 'updatesFirst', label: 'Requester updates play first', what: 'Updates owed to requesters come up in the player before normal work, at most three in a row. Needs the player' },
  { key: 'dispatch', label: 'Dispatcher basics', what: 'Filing a ticket drafts the first reply (number, owner, next update), and the rules follow How IT Core Prioritizes Work' },
  { key: 'twoPc', label: 'Safe on two computers', what: 'A second computer signed in as the same person opens view-only until the first one closes' },
  { key: 'desk', label: 'Dispatcher’s desk', what: 'Whoever is on support gets one screen on My work: catch new work, see where everyone stands, nudge, escalate and hand over. Needs Dispatcher basics: with that off, this does nothing. Works with the player on or off' },
  { key: 'alerts', label: 'Alerts that reach people', what: 'One desktop-alert switch per person for mentions, requests for help, hand-offs, late updates, nudges and escalations' },
  { key: 'fixes', label: 'Remember the fix', what: 'Done asks “What fixed it?” in one line for the team, and Seen this before shows it on similar tickets. Without the player, the line is added on the finished ticket' },
  { key: 'inTicket', label: 'Everything inside the ticket', what: 'Steps, Get approval, Escalate and Ask to lower a priority, in the ticket beside the player' },
  { key: 'listView', label: 'List view with the timer', what: 'Each person chooses how My work looks: the player, or their whole list with the same clock, Done, Stuck and Pause. Also saves how long each interruption took. Needs the player' },
  { key: 'miniStay', label: 'Small player that stays', what: 'The small pop-out player stays open on every hub page, can open by itself when you press Start (each person chooses), and shows what a pause is for and how long it has been. Needs the player' },
  { key: 'myView', label: 'Manager’s view', what: 'Overview plays one decision at a time for the manager, with the team right now and communication today' },
];
export const FEATURES: { key: FeatureKey; label: string; what: string }[] = [
  { key: 'todos', label: 'To-dos and notes', what: 'Personal to-do list and scratch notes on My work' },
  { key: 'priorities', label: 'Priority targets', what: 'P1–P4 targets on cards (“Day 4 of 3”), aging, and the Priorities tab' },
  { key: 'standup', label: 'Daily stand-up', what: 'The Stand-up page and its count' },
  { key: 'wip', label: 'WIP limits', what: 'Warnings when someone starts more than their limit' },
  { key: 'teamscore', label: 'Team score (P-Score)', what: 'Rating projects and ranking them by score' },
  { key: 'pandahq', label: 'Panda HQ and points', what: 'The dumpster, goals, points and badges' },
  { key: 'pandaplus', label: 'Panda HQ guests and loot (test)', what: 'Kitteh and Doggo visit the dumpster, and closes drop in as named loot. Off = the original Panda HQ. Looks only: points don’t change' },
  { key: 'insights', label: 'Insights', what: 'Trends, Ask and Off-path on the Overview (managers)' },
];

/** Suggested stages. The last one is everything. */
export const PHASES: { id: string; label: string; when: string; on: FeatureKey[] }[] = [
  { id: 'p1', label: 'Stage 1: the basics', when: 'Weeks 1–2', on: ['todos', 'insights'] },
  { id: 'p2', label: 'Stage 2: priorities', when: 'Weeks 3–4', on: ['todos', 'insights', 'priorities', 'standup'] },
  { id: 'p3', label: 'Stage 3: focus', when: 'Month 2', on: ['todos', 'insights', 'priorities', 'standup', 'wip', 'teamscore'] },
  { id: 'all', label: 'Everything', when: 'Once it feels stable', on: ['todos', 'insights', 'priorities', 'standup', 'wip', 'teamscore', 'pandahq', 'pandaplus'] },
];

/** The extras a new team doesn't need on day one: off until the manager switches them on in Settings → Rollout. */
export const STARTS_OFF: FeatureKey[] = ['teamscore', 'insights', 'player', 'updatesFirst', 'twoPc', 'dispatch', 'desk', 'alerts', 'fixes', 'inTicket', 'myView', 'listView', 'miniStay'];
/** A switch the manager set wins. Otherwise the everyday parts are on and the extras start off. */
export const isOn = (cfg: HubConfig | undefined, key: FeatureKey) => cfg?.features?.[key] ?? !STARTS_OFF.includes(key);
export const phaseOf = (cfg: HubConfig | undefined) => PHASES.find((p) => FEATURES.every((f) => isOn(cfg, f.key) === p.on.includes(f.key)));
