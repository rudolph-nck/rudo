// The dispatcher's desk: the rest of the day.
//
// A short list that comes round every workday (never on weekends or the holidays in the settings) and ticks itself
// off where the hub can tell: a stand-up check-in was recorded, an aged ticket went to Ready, no update is owed.
// What the hub can't see (the run sheet, the core mailbox) is one tap, saved as a small tick on a `profile.set` event with the day and
// which thing: no words. Yesterday's gaps show as one quiet line and nothing carries over.
//
// This is not Routine work: a routine makes a ticket for every due date and repeats weekly at the shortest, so a
// daily list there would file five or more tickets a day for things that take a minute.
import type { DeskTickKey, HubConfig, HubState, WorkItem } from './types';
import { addDays, canGrade, findPerson, isWorkday, supportNow, todayISO } from './logic';
import { addBusinessDays, commStatus, standardOf } from './comms';
import { ageOf, priorityStandardOf } from './priority';
import { isOn } from './features';
import { handoffFor, handoffTurn } from './deskhandoff';

export type DayRowKey = 'standup' | 'runsheet' | 'mail' | 'aged' | 'updates' | 'handoff';
export interface MailSlot { key: 'mail1' | 'mail2' | 'mail3'; label: string; done: boolean; /** Not time for it yet. */ later: boolean }
export interface DayRow {
  key: DayRowKey;
  label: string;
  hint?: string;
  done: boolean;
  /** The hub ticked it by itself. */
  auto?: boolean;
  /** One tap ticks it (the hub can't tell, or hasn't seen it). */
  tick?: DeskTickKey;
  /** Ticked by hand: tapping again unticks. */
  manual?: boolean;
  slots?: MailSlot[];
  /** Aged ticket the row offers to move to Ready. */
  offer?: WorkItem;
}
export interface DayList {
  day: string;
  rows: DayRow[];
  done: number;
  total: number;
  /** The last workday, if things were left undone on it. */
  missed?: { day: string; what: string[] };
}

const MAIL: { key: MailSlot['key']; label: string; from: number }[] = [
  { key: 'mail1', label: 'Start of day', from: 0 },
  { key: 'mail2', label: 'Midday', from: 11 * 60 + 30 },
  { key: 'mail3', label: 'End of day', from: 15 * 60 + 30 },
];
const MISSED_WORDS: Record<DeskTickKey, string> = {
  standup: 'stand-up',
  runsheet: 'the Core run sheet',
  mail1: 'the core mailbox at the start of the day',
  mail2: 'the core mailbox at midday',
  mail3: 'the core mailbox at the end of the day',
  aged: 'an aged ticket to Ready',
};

/** Past its target when it was moved (or older than the standard itself). */
function agedAt(state: HubState, i: WorkItem, at: Date): boolean {
  const cfg = state.config;
  const ps = priorityStandardOf(cfg);
  const created = new Date(i.created);
  if (ps.startFrom && created < new Date(ps.startFrom + 'T00:00:00')) return true;
  return addBusinessDays(standardOf(cfg), created, ps[i.priority ?? 'P4'].resolveDays) <= at;
}

/** What the hub saw happen on each day, from the change log: stand-up check-ins and aged tickets moved to Ready. */
function seen(state: HubState, days: string[]): Record<string, { standup: number; aged: number }> {
  const out: Record<string, { standup: number; aged: number }> = {};
  for (const d of days) out[d] = { standup: 0, aged: 0 };
  const first = days.reduce((a, b) => (a < b ? a : b));
  const floor = new Date(first + 'T00:00:00').getTime();
  const a = state.audit;
  for (let k = a.length - 1; k >= 0; k--) {
    const x = a[k];
    const t = Date.parse(x.event.ts);
    if (t < floor) break;
    if (x.rejected) continue;
    const o = out[todayISO(new Date(t))];
    if (!o) continue;
    if (x.event.type === 'item.standup') o.standup++;
    else if (x.event.type === 'item.move' && x.event.data.column === 'Ready') {
      const it = state.items.get(x.event.item);
      if (it && agedAt(state, it, new Date(t))) o.aged++;
    }
  }
  return out;
}

/** The oldest aged ticket that could go to Ready for anyone to pick up. */
export function agedOffer(state: HubState, now = new Date()): WorkItem | undefined {
  const cfg = state.config;
  const driven = (i: WorkItem, c: WorkItem['column']) => i.source === 'SD' && (cfg.sourceDrivenColumns ?? []).includes(c);
  let best: { i: WorkItem; days: number } | undefined;
  for (const i of state.items.values()) {
    if (i.column !== 'To Do' || i.owner || i.ownerFromSource || !i.bucket || i.statusDriven || driven(i, 'To Do') || driven(i, 'Ready')) continue;
    const a = ageOf(state, i, now);
    if (!a || !(a.backlog || a.stage === 'past' || a.stage === 'double')) continue;
    if (!best || a.trueAgeDays > best.days) best = { i, days: a.trueAgeDays };
  }
  return best?.i;
}

/** Updates to requesters that are due today or late, and not sent. */
export function updatesOwedToday(state: HubState, now = new Date()): number {
  const eod = new Date(todayISO(now) + 'T23:59:59');
  let n = 0;
  for (const i of state.items.values()) {
    const s = commStatus(state, i, now);
    if (s && s.kind !== 'first' && s.due <= eod) n++;
  }
  return n;
}

const prevWorkday = (cfg: HubConfig, day: string) => {
  let d = addDays(day, -1);
  for (let n = 0; n < 14 && !isWorkday(cfg, d); n++) d = addDays(d, -1);
  return d;
};
const managerFirstName = (cfg: HubConfig) => cfg.people.find((p) => p.role === 'manager')?.name?.split(' ')[0];

/** True while this person has the desk: on support, or covering for whoever is. */
export const onDesk = (state: Pick<HubState, 'config' | 'away'>, me: string, now = new Date()) => {
  const s = supportNow(state, now);
  return !!me && (s.analyst === me || s.dispatcher === me);
};

/** Today's list for whoever has the desk. Nothing on a weekend or a holiday, or for anyone else. */
export function dayList(state: HubState, me: string, now = new Date()): DayList | undefined {
  const cfg = state.config;
  if (!isOn(cfg, 'desk') || !onDesk(state, me, now)) return undefined;
  const day = todayISO(now);
  if (!isWorkday(cfg, day)) return undefined;
  const prev = prevWorkday(cfg, day);
  const ticks = state.deskTicks ?? {};
  const mine = ticks[day] ?? {};
  const saw = seen(state, [day, prev]);
  const minute = now.getHours() * 60 + now.getMinutes();
  const boss = managerFirstName(cfg);
  const rows: DayRow[] = [];

  const su = saw[day].standup;
  rows.push({
    key: 'standup', label: boss ? `Stand-up with ${boss}` : 'Stand-up',
    done: su > 0 || !!mine.standup, auto: su > 0, manual: !su && !!mine.standup, tick: su ? undefined : 'standup',
    hint: su ? `${su} check-in${su === 1 ? '' : 's'} recorded` : undefined,
  });
  rows.push({ key: 'runsheet', label: 'Core run sheet', done: !!mine.runsheet, manual: !!mine.runsheet, tick: 'runsheet' });
  const slots = MAIL.map((m) => ({ key: m.key, label: m.label, done: !!mine[m.key], later: !mine[m.key] && minute < m.from }));
  rows.push({ key: 'mail', label: 'Core mailbox', done: slots.every((s) => s.done), slots, hint: 'The hub can’t see the mailbox. Tap when you’ve checked it.' });

  const moved = saw[day].aged;
  const offer = moved || mine.aged ? undefined : agedOffer(state, now);
  rows.push({
    key: 'aged', label: 'One aged ticket moved to Ready',
    done: moved > 0 || !!mine.aged, auto: moved > 0, manual: !moved && !!mine.aged, tick: moved ? undefined : 'aged',
    offer: offer && canGrade(cfg, me, now) ? offer : undefined,
    hint: moved ? undefined : offer ? undefined : mine.aged ? undefined : 'Nothing aged is waiting in To Do right now',
  });

  const owed = updatesOwedToday(state, now);
  rows.push({ key: 'updates', label: 'Updates sent', done: owed === 0, auto: true, hint: owed ? `${owed} still owed today` : 'Nothing owed today' });

  // On the last afternoon of the shift the handoff note joins the list. It is written at the top of the desk.
  const turn = handoffTurn(cfg, now);
  if (turn && now >= turn.opens && now < turn.end) {
    const handed = !!handoffFor(state, turn.shift.to);
    rows.push({ key: 'handoff', label: 'Handoff note', done: handed, auto: true, hint: handed ? undefined : 'Fills itself in. It’s at the top of the desk' });
  }

  // Yesterday (the last workday): what was left. Only once the list has been in use, so the first day isn't "missed".
  let missed: DayList['missed'];
  const used = Object.keys(ticks).some((d) => d <= prev);
  if (used) {
    const t = ticks[prev] ?? {};
    const what: string[] = [];
    if (!t.standup && !saw[prev].standup) what.push(MISSED_WORDS.standup);
    if (!t.runsheet) what.push(MISSED_WORDS.runsheet);
    const mail = (['mail1', 'mail2', 'mail3'] as const).filter((k) => !t[k]);
    if (mail.length === 3) what.push('the core mailbox');
    else mail.forEach((k) => what.push(MISSED_WORDS[k]));
    if (!t.aged && !saw[prev].aged) what.push(MISSED_WORDS.aged);
    if (what.length) missed = { day: prev, what };
  }
  return { day, rows, done: rows.filter((r) => r.done).length, total: rows.length, missed };
}

/** "Thursday" / "Friday, Nov 27" for the missed line. */
export function missedDayName(day: string, today: string): string {
  if (addDays(day, 1) === today) return 'Yesterday';
  return new Date(day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long' });
}
export const joinWords = (w: string[]) => (w.length <= 1 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`);
export const personName = (cfg: HubConfig, u?: string) => (u ? findPerson(cfg, u)?.name?.split(' ')[0] ?? u : undefined);
