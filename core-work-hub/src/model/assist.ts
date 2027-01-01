// Helpers that save the team time: similar past tickets, likely duplicates, outage spotting, a ready-made update
// for a department, the dispatcher's handoff note, and topics worth writing a runbook for. Pure (unit-tested).
import type { HubState, WorkItem } from './types';
import { findPerson, fmtShortDate, systemName } from './logic';
import { ageOf, isOpen } from './priority';
import { commStatus } from './comms';
import { closedAtOf, isClosedItem } from './trends';
import { businessMinutesBetween, standardOf, workdayMinutes } from './comms';
import { isOn } from './features';
import { fixWeight } from './fixes';
import { deskHandoffText } from './deskhandoff';

const STOP = new Set('a an and are as at be by for from has have i in is it its not of on or our please the this to we with you your can cant cannot need needs new re fw fwd hi hello help issue issues request'.split(' '));
export const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
function overlap(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / Math.min(a.size, b.size);
}

export interface Similar { item: WorkItem; score: number; days?: number; by?: string }
/** Closed tickets most like this one (same system or category, similar words), newest first among equals. */
export function similarClosed(state: HubState, item: WorkItem, limit = 3): Similar[] {
  const std = standardOf(state.config);
  const wd = workdayMinutes(std);
  const w = words(item.title);
  const out: Similar[] = [];
  for (const o of state.items.values()) {
    if (o.id === item.id || o.stale || !isClosedItem(o)) continue;
    const sameSys = !!item.system && o.system === item.system;
    const sameCat = !!item.subcategory && o.subcategory === item.subcategory;
    const ov = overlap(w, words(o.title));
    const score = ov + (sameSys ? 0.35 : 0) + (sameCat ? 0.25 : 0);
    if (ov < 0.34 && !(sameSys && ov > 0) && !(sameCat && ov > 0)) continue;
    const done = closedAtOf(o);
    out.push({ item: o, score, days: done ? Math.round((Math.max(0, businessMinutesBetween(std, new Date(o.created), done)) / wd) * 10) / 10 : undefined, by: o.owner ?? o.source_owner });
  }
  // Remember the fix: when the match is about equal, a ticket with a saved fix comes first (0 with the switch off).
  const rank = (s: Similar) => s.score + fixWeight(state.config, s.item);
  return out.sort((a, b) => rank(b) - rank(a) || (b.item.done ?? '').localeCompare(a.item.done ?? '')).slice(0, limit);
}

/** Open tickets that look like the same request: same requester and similar words, or the same title, within 7 days. */
export function duplicatesOf(state: HubState, item: WorkItem): WorkItem[] {
  const w = words(item.title);
  const t0 = new Date(item.created).getTime();
  return [...state.items.values()].filter((o) => {
    if (o.id === item.id || o.stale || isClosedItem(o)) return false;
    if (Math.abs(new Date(o.created).getTime() - t0) > 7 * 864e5) return false;
    const same = o.title.trim().toLowerCase() === item.title.trim().toLowerCase();
    return same || (!!item.requester && o.requester === item.requester && overlap(w, words(o.title)) >= 0.6);
  });
}

export interface Outage { key: string; label: string; items: WorkItem[]; since: Date }
/** Three or more new tickets about the same system (or category) within an hour: likely one outage, not three requests. */
export function outages(state: HubState, now = new Date(), windowMin = 60, min = 3): Outage[] {
  const from = now.getTime() - windowMin * 60000;
  const groups = new Map<string, WorkItem[]>();
  for (const i of state.items.values()) {
    if (i.stale || isClosedItem(i)) continue;
    const t = new Date(i.created).getTime();
    if (t < from || t > now.getTime()) continue;
    const key = i.system ? `sys:${i.system}` : i.subcategory ? `cat:${i.subcategory}` : '';
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups]
    .filter(([, v]) => v.length >= min)
    .map(([key, v]) => ({ key, label: key.startsWith('sys:') ? systemName(state.config.systems, key.slice(4)) ?? key.slice(4) : key.slice(4), items: v, since: new Date(Math.min(...v.map((x) => new Date(x.created).getTime()))) }))
    .sort((a, b) => b.items.length - a.items.length);
}

/** A ready-to-send status update for one department's open tickets. */
export function departmentUpdate(state: HubState, department: string, now = new Date()): string {
  const open = [...state.items.values()].filter((i) => !i.stale && i.department === department && isOpen(state.config, i)).sort((a, b) => a.created.localeCompare(b.created));
  const name = (u?: string) => (u ? findPerson(state.config, u)?.name ?? u : undefined);
  const status = (i: WorkItem) => {
    if (i.column === 'Waiting' || /waiting for requester/i.test(i.source_status)) return 'waiting on your team';
    if (i.column === 'Doing') return 'being worked on';
    if (i.column === 'On Hold') return 'on hold';
    return i.owner || i.source_owner ? 'in the queue' : 'being assigned';
  };
  const when = (i: WorkItem) => {
    if (i.commitment) return `, expected by ${fmtShortDate(i.commitment.date)}`;
    const a = ageOf(state, i, now);
    return a && !a.backlog && a.due > now ? `, target ${fmtShortDate(a.due.toISOString().slice(0, 10))}` : '';
  };
  const lines = open.map((i) => `- #${i.source_id ?? i.id}: ${i.title} (${status(i)}${name(i.owner) ? `, ${name(i.owner)}` : ''}${when(i)})`);
  return open.length
    ? `Hi ${department} team, here's where your IT Core requests stand as of ${now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}:\n${lines.join('\n')}\n\nReply to the ticket in Service Desk if anything has changed. Thank you!`
    : `Hi ${department} team, you have no open IT Core requests right now. Thank you!`;
}

/** The dispatcher's handoff note (the Working Guide asks for one at every handoff). */
export function handoffNote(state: HubState, from: string | undefined, to: string | undefined, now = new Date()): string {
  // The dispatcher's desk: the fuller note (P1s and P2s with owners, not filed or assigned, promised, on a vendor).
  if (isOn(state.config, 'desk')) return deskHandoffText(state, from, to, now);
  const name = (u?: string) => (u ? findPerson(state.config, u)?.name ?? u : 'the next dispatcher');
  const open = [...state.items.values()].filter((i) => !i.stale && isOpen(state.config, i));
  const p1 = open.filter((i) => i.priority === 'P1');
  const intake = open.filter((i) => i.column === 'Intake');
  const late = open.filter((i) => { const s = commStatus(state, i, now); return s && s.lateMinutes > 0; });
  const waiting = open.filter((i) => i.column === 'Waiting');
  const week = new Date(now.getTime() + 7 * 864e5).toISOString().slice(0, 10);
  const promised = open.filter((i) => i.commitment && i.commitment.date <= week);
  const list = (xs: WorkItem[]) => xs.slice(0, 8).map((i) => `  - #${i.source_id ?? i.id} ${i.title}${i.owner ? ` (${name(i.owner)})` : ''}`).join('\n');
  return [
    `Dispatch handoff: ${name(from)} → ${name(to)}, ${now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}`,
    `Open P1s: ${p1.length}${p1.length ? '\n' + list(p1) : ''}`,
    `Waiting to be graded in Intake: ${intake.length}`,
    `Requesters owed an update: ${late.length}${late.length ? '\n' + list(late) : ''}`,
    `Waiting on someone else: ${waiting.length}`,
    `Promised this week: ${promised.length}${promised.length ? '\n' + list(promised) : ''}`,
    'Anything else to know: ',
  ].join('\n');
}

export interface DocTopic { label: string; count: number; system?: string; owners: string[] }
/** Categories solved 3+ times in 30 days whose system has no runbook link yet: worth writing down. */
export function worthDocumenting(state: HubState, now = new Date(), min = 3): DocTopic[] {
  const from = now.getTime() - 30 * 864e5;
  const by = new Map<string, DocTopic>();
  for (const i of state.items.values()) {
    const c = closedAtOf(i);
    if (!c || c.getTime() < from || !i.subcategory) continue;
    const sys = state.config.systems.find((s) => s.id === i.system);
    if (sys?.runbook) continue;
    const t = by.get(i.subcategory) ?? { label: i.subcategory, count: 0, system: sys?.name, owners: [] };
    t.count++;
    const who = i.owner ?? i.source_owner;
    if (who && !t.owners.includes(who)) t.owners.push(who);
    by.set(i.subcategory, t);
  }
  return [...by.values()].filter((t) => t.count >= min).sort((a, b) => b.count - a.count).slice(0, 8);
}
