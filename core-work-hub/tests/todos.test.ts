// To-dos and scratch notes: who can add, tick, change and remove; privacy (no audit entries for personal ones).
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/model/config';
import { replay, type SourcedEvent } from '../src/model/replay';
import type { HubEvent } from '../src/model/types';

let k = 0;
const ev = (file: string, e: Omit<HubEvent, 'id' | 'ts' | 'user'>): SourcedEvent => ({ file, event: { ...e, id: `e${++k}`, ts: new Date(Date.UTC(2026, 11, 7, 9, k)).toISOString(), user: file } as HubEvent });
const cfg = defaultConfig();

describe('to-dos', () => {
  const s = replay(cfg, undefined, [
    ev('wes', { type: 'todo.add', data: { id: 'w1', text: '  Call Jack Henry about the cert  ', due: '2026-12-08' } }),
    ev('wes', { type: 'todo.add', data: { id: 'w2', text: 'Tidy runbook' } }),
    ev('wes', { type: 'todo.done', data: { id: 'w2', done: true } }),
    ev('nick', { type: 'todo.add', data: { id: 'n1', text: 'Renew Experian certificate', for: 'wes', due: '2026-12-10', notes: 'Before Friday' } }),
    ev('wes', { type: 'todo.add', data: { id: 'x1', text: 'Sneaky', for: 'cathy' } }),
    ev('cathy', { type: 'todo.done', data: { id: 'w1', done: true } }),
    ev('wes', { type: 'todo.delete', data: { id: 'n1' } }),
    ev('wes', { type: 'todo.update', data: { id: 'n1', text: 'Changed by Wes' } }),
    ev('wes', { type: 'todo.done', data: { id: 'n1', done: true } }),
    ev('nick', { type: 'todo.update', data: { id: 'n1', due: null } }),
    ev('wes', { type: 'note.set', data: { text: 'Vendor line: 555-0100' } }),
    ev('cathy', { type: 'note.set', data: { text: 'mine' } }),
    ev('stranger', { type: 'todo.add', data: { id: 's1', text: 'not on the hub' } }),
  ]);
  const t = (id: string) => s.todos!.get(id);

  it('keeps each person’s own list', () => {
    expect(t('w1')).toMatchObject({ owner: 'wes', by: 'wes', text: 'Call Jack Henry about the cert', due: '2026-12-08' });
    expect(t('w2')?.doneAt).toBeTruthy();
    expect(t('s1')).toBeUndefined();
  });
  it('lets a manager give someone a to-do, which only the manager can change or remove', () => {
    expect(t('n1')).toMatchObject({ owner: 'wes', by: 'nick', text: 'Renew Experian certificate', notes: 'Before Friday', due: undefined, doneBy: 'wes' });
  });
  it('stops analysts giving others to-dos, or ticking someone else’s', () => {
    expect(t('x1')).toBeUndefined();
    expect(t('w1')?.doneAt).toBeUndefined();
  });
  it('keeps scratch notes per person', () => {
    expect(s.notes).toMatchObject({ wes: { text: 'Vendor line: 555-0100' }, cathy: { text: 'mine' } });
  });
  it('keeps personal to-dos and notes out of the audit log; logs the ones a manager gave', () => {
    const todoAudit = s.audit.filter((a) => a.event.type.startsWith('todo.') || a.event.type === 'note.set');
    expect(todoAudit.every((a) => ['n1', 'x1'].includes((a.event.data as { id: string }).id))).toBe(true);
    expect(todoAudit.filter((a) => !a.rejected).map((a) => a.event.type)).toEqual(['todo.add', 'todo.done', 'todo.update']);
    expect(todoAudit.filter((a) => a.rejected).map((a) => a.rejected)).toEqual([
      'Only a manager can give someone a to-do',
      'Only the person who added a to-do can change or remove it',
      'Only the person who added a to-do can change or remove it',
    ]);
  });
});
