// Remember the fix: one short line for the team on what fixed a ticket, written when it is finished, shown by
// "Seen this before" on similar tickets. It is the one piece of ticket text this puts in the shared folder, so it is
// one line, capped, with anything that looks like a card or account number masked. Pure (unit-tested).
import { maskNumbers } from './csv';
import { isOn } from './features';
import type { FixLine, HubConfig, NewEvent, WorkItem } from './types';

export const FIX_MAX = 200;

/** One line, numbers masked, at most 200 characters. Masked before it is cut, so a cut can't leave half a number. */
export const cleanFix = (text: unknown): string => (typeof text === 'string' ? maskNumbers(text.replace(/\s+/g, ' ').trim()).slice(0, FIX_MAX).trim() : '');

/**
 * What to save for a "What fixed it?" line: nothing when the line was skipped or the switch is off, otherwise one
 * comment marked as the fix. An older tab shows it as a plain comment on the ticket.
 */
export function fixEvents(cfg: HubConfig | undefined, item: string, line: string | undefined): NewEvent[] {
  if (!isOn(cfg, 'fixes')) return [];
  const text = cleanFix(line);
  return text ? [{ type: 'item.comment', item, data: { text, fix: true } }] : [];
}

/**
 * What Done saves. On a P1 or P2 the owner has already written one line for the person on support ("what fixed
 * it?"): that line is the fix and nothing else is asked. Otherwise it is the optional line from the sheet. Never
 * more than one event.
 */
export function doneFixEvents(cfg: HubConfig | undefined, item: string, d: { ownerLine?: string; line?: string }): NewEvent[] {
  return fixEvents(cfg, item, d.ownerLine !== undefined ? d.ownerLine : d.line);
}

const isManager = (cfg: HubConfig | undefined, user: string) => cfg?.people.find((p) => p.username.toLowerCase() === user.toLowerCase())?.role === 'manager';

/** Who may correct a saved fix: the person who wrote it, and the manager. */
export const canCorrectFix = (cfg: HubConfig | undefined, item: WorkItem, user: string) => !!item.fix && (item.fix.by === user || isManager(cfg, user));

/** A fix can be added afterwards to a finished ticket that has none, by its owner or the manager. */
export const canAddFix = (cfg: HubConfig | undefined, item: WorkItem, user: string) =>
  !item.fix && (item.column === 'Done' || !!item.sourceClosed) && (item.owner === user || isManager(cfg, user));

/**
 * Replay: a comment marked as the fix becomes the ticket's fix. A second one corrects it (the writer or the manager
 * only) and the earlier line is kept in fixLog. Returns the words for the ticket's comment history, or undefined
 * when it isn't a fix (empty, or from someone who may not change it): then it stays an ordinary comment.
 */
export function recordFix(w: WorkItem, raw: unknown, by: string, ts: string, manager: boolean, desk = false): string | undefined {
  const text = cleanFix(raw);
  if (!text) return undefined;
  const prev = w.fix;
  // The first fix is the owner's to write (or the manager's, or the person on support who closed it from the desk);
  // a ticket nobody owns takes it from whoever finished it.
  if (!prev && !manager && !desk && w.owner && w.owner !== by) return undefined;
  if (prev && prev.by !== by && !manager) return undefined;
  if (prev && prev.text === text) return `What fixed it: ${text}`;
  if (prev) w.fixLog = [...(w.fixLog ?? []), prev];
  w.fix = { text, by, ts };
  return `${prev ? 'What fixed it (corrected)' : 'What fixed it'}: ${text}`;
}

/** Earlier versions of the fix, oldest first (empty when it was never corrected). */
export const fixHistory = (item: WorkItem): FixLine[] => item.fixLog ?? [];

/** "About equal": a similar ticket with a saved fix is listed ahead of one without when their match is this close. */
export const FIX_CLOSE = 0.1;
export const fixWeight = (cfg: HubConfig | undefined, o: WorkItem) => (isOn(cfg, 'fixes') && o.fix ? FIX_CLOSE : 0);
/** The line Seen this before shows under a similar ticket: nothing with the switch off, or for a ticket with none. */
export const fixShown = (cfg: HubConfig | undefined, o: WorkItem): FixLine | undefined => (isOn(cfg, 'fixes') ? o.fix : undefined);
