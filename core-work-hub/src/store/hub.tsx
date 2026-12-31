import { autoImport, DEFAULT_IMPORT_FILE, type ImportStatus } from './autoimport';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { replay, type SourcedEvent } from '../model/replay';
import type { HubConfig, HubEvent, HubState, NewEvent, Role, TicketsSnapshot } from '../model/types';
import { canGrade, findPerson } from '../model/logic';
import type { HubStore } from './storage';
import { toast } from '../components/ui';

export const POLL_MS = 20_000;

interface HubCtx {
  store: HubStore;
  state: HubState;
  me: string;
  role: Role | undefined;
  /** Manager, or analyst when analystsCanGrade. */
  grader: boolean;
  readOnly: boolean;
  lastSync?: Date;
  syncing: boolean;
  error?: string;
  problems: string[];
  /** Write events to my change file and apply them right away. */
  commit: (events: NewEvent[], opts?: { background?: boolean }) => Promise<boolean>;
  refresh: () => Promise<void>;
  writeSnapshot: (s: TicketsSnapshot) => Promise<void>;
  /** Auto-import of import\<export>.csv: last seen/imported, or an error. */
  importStatus?: ImportStatus;
  signOut: () => void;
  /** Who is really signed in (differs from `me` while a manager previews someone's view). */
  realMe: string;
  /** Previewing the hub as this person: their menu, pages and work. Nothing is saved. */
  viewAs?: string;
  setViewAs: (username?: string) => void;
}

const Ctx = createContext<HubCtx | null>(null);
export const useHub = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useHub outside provider');
  return c;
};

const NOT_SAVED = 'Could not save your change';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

/** Field name in an event -> field name on the work item, for the audit trail's "before". */
const FIELD_MAP: Record<string, string> = { rankKey: 'rank' };

export function HubProvider({ store, config, me, onSignOut, children }: { store: HubStore; config: HubConfig; me: string; onSignOut: () => void; children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<TicketsSnapshot | undefined>();
  const [events, setEvents] = useState<SourcedEvent[]>([]);
  const [pending, setPending] = useState<SourcedEvent[]>([]);
  const [lastSync, setLastSync] = useState<Date>();
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);
  const [importStatus, setImportStatus] = useState<ImportStatus>();
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setSyncing(true);
    try {
      let [snap, ev] = await Promise.all([store.readSnapshot(), store.readEvents()]);
      try {
        const ai = await autoImport(store, config, snap, me);
        if (ai.snap) snap = ai.snap;
        setImportStatus(ai.status);
      } catch (e) {
        setImportStatus({ file: config.autoImport?.file || DEFAULT_IMPORT_FILE, error: (e as Error).message });
      }
      // Nothing new since the last look (every 20 seconds, usually): keep the same objects, so the whole board
      // isn't worked out again for no reason.
      setSnapshot((prev) => (prev && snap && prev.generatedAt === snap.generatedAt && prev.items?.length === snap.items?.length && prev.changesAt === snap.changesAt ? prev : snap));
      setEvents((prev) => (prev.length === ev.events.length && prev.every((x, i) => x.event.id === ev.events[i].event.id) ? prev : ev.events));
      setProblems(ev.problems);
      // Drop optimistic events once they show up in the files.
      setPending((p) => {
        const ids = new Set(ev.events.map((x) => x.event.id));
        return p.filter((x) => !ids.has(x.event.id));
      });
      setLastSync(new Date());
      // A change that didn't save stays on screen until one does: a routine refresh mustn't hide it.
      setError((prev) => (prev?.startsWith(NOT_SAVED) ? prev : undefined));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busy.current = false;
      setSyncing(false);
    }
  }, [store, config, me]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), POLL_MS);
    const onVis = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVis);
    // Demo store: other tabs write localStorage; pick that up immediately.
    const onStorage = (e: StorageEvent) => e.key?.startsWith('cwh.demo.') && void refresh();
    window.addEventListener('storage', onStorage);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('storage', onStorage);
    };
  }, [refresh]);

  const state = useMemo(() => {
    const ids = new Set(events.map((e) => e.event.id));
    // Belt and braces: if the data still can't be worked out, open with less (no changes, then no tickets)
    // so people can at least get in, rather than an error page nobody can get past.
    try {
      return replay(config, snapshot, [...events, ...pending.filter((p) => !ids.has(p.event.id))]);
    } catch (e1) {
      console.error('replay failed', e1);
      try { return replay(config, snapshot, []); } catch { return replay(config, undefined, []); }
    }
  }, [config, snapshot, events, pending]);

  // Changes of yours that the hub's rules turned down (someone took the card first, it already exists…) used to
  // look like they had worked. Say so, once each.
  const mineSent = useRef(new Map<string, number>());
  const saving = useRef(new Set<string>());
  useEffect(() => {
    const sent = mineSent.current;
    if (!sent.size) return;
    const a = state.audit;
    for (let i = a.length - 1, n = 0; i >= 0 && n < 400 && sent.size; i--, n++) {
      const x = a[i];
      if (x.file !== me || !sent.has(x.event.id)) continue;
      if (x.rejected) {
        sent.delete(x.event.id);
        toast(`Not applied: ${x.rejected}.`);
      }
    }
    const old = Date.now() - 3 * 60 * 1000;
    for (const [id, at] of sent) if (at < old) sent.delete(id);
  }, [state, me]);

  const stateRef = useRef(state);
  stateRef.current = state;

  const realRole = findPerson(config, me)?.role;
  const canPreview = realRole === 'manager' || realRole === 'viewer';
  const [viewAs, setViewAsState] = useState<string | undefined>(() => {
    try { return sessionStorage.getItem('cwh.viewAs.' + me) ?? undefined; } catch { return undefined; }
  });
  const previewing = canPreview && viewAs && viewAs !== me && findPerson(config, viewAs) ? viewAs : undefined;
  const setViewAs = useCallback((u?: string) => {
    try { if (u && u !== me) sessionStorage.setItem('cwh.viewAs.' + me, u); else sessionStorage.removeItem('cwh.viewAs.' + me); } catch { /* ignore */ }
    setViewAsState(u && u !== me ? u : undefined);
  }, [me]);
  const who = previewing ?? me;
  const role = findPerson(config, who)?.role;
  const readOnly = role === 'viewer' || !store.writable;

  const commit = useCallback(
    async (news: NewEvent[], opts?: { background?: boolean }) => {
      if (readOnly || !news.length) return false;
      if (previewing) {
        toast(`Preview: nothing was saved. You're viewing as ${findPerson(config, previewing)?.name ?? previewing}.`);
        return false;
      }
      // A double-click sends the same thing twice before the first has saved (two cards, two posts, time logged
      // twice). The same change while its twin is still saving is dropped; fresh ids don't make it different.
      const sig = JSON.stringify(news.map((n) => (n.type === 'item.create' ? { ...n, item: undefined } : n)), (k, v) => (k === 'id' ? undefined : v));
      if (saving.current.has(sig)) return false;
      saving.current.add(sig);
      try {
      const base = Date.now();
      const full: HubEvent[] = news.map((n, i) => {
        const e = { ...n, id: uid(), ts: new Date(base + i).toISOString(), user: me } as HubEvent;
        if ('item' in e && e.item && e.type !== 'item.create' && 'data' in e) {
          const it = stateRef.current.items.get(e.item) as unknown as Record<string, unknown> | undefined;
          if (it) {
            const before: Record<string, unknown> = {};
            for (const k of Object.keys(e.data as object)) before[k] = it[FIELD_MAP[k] ?? k] ?? null;
            if (Object.keys(before).length) e.before = before;
          }
        }
        return e;
      });
      const sourced = full.map((event) => ({ event, file: me }));
      setPending((p) => [...p, ...sourced]);
      try {
        await store.append(me, full);
        setError(undefined);
        // Saved. Did the hub's rules accept it? If the main change was turned down, say so and report "not done",
        // so the screen doesn't claim success. (Later refusals, e.g. someone else got there first, are caught above.)
        await new Promise((r) => setTimeout(r, 0)); // let the screen take the change in first
        if (opts?.background) return true; // automatic housekeeping: two PCs doing the same thing is normal, not news
        // Only when nothing in it was accepted: a batch where one step was already done (the card exists, the
        // rest applied) is still a success.
        const mine = new Map<string, string | undefined>();
        const a = stateRef.current.audit;
        for (let i = a.length - 1, n = 0; i >= 0 && n < 400 && mine.size < full.length; i--, n++) if (a[i].file === me && full.some((e) => e.id === a[i].event.id)) mine.set(a[i].event.id, a[i].rejected);
        if (mine.size === full.length && [...mine.values()].every(Boolean)) {
          toast(`Not applied: ${mine.get(full[0].id)}.`);
          return false;
        }
        for (const e of full) if (!mine.get(e.id)) mineSent.current.set(e.id, Date.now());
        return true;
      } catch (err) {
        setPending((p) => p.filter((x) => !full.includes(x.event)));
        const why = `${NOT_SAVED}: ${(err as Error).message}`;
        setError(why);
        toast(why); // shows above an open dialog; the banner behind it does not
        return false;
      }
      } finally {
        saving.current.delete(sig);
      }
    },
    [me, readOnly, store, previewing, config],
  );

  const writeSnapshot = useCallback(
    async (s: TicketsSnapshot) => {
      await store.writeSnapshot(s);
      await refresh();
    },
    [store, refresh],
  );

  const value: HubCtx = {
    store,
    state,
    me: who,
    role,
    grader: canGrade(state.config, who),
    readOnly,
    lastSync,
    syncing,
    error,
    problems,
    commit,
    refresh,
    writeSnapshot,
    importStatus,
    signOut: onSignOut,
    realMe: me,
    viewAs: previewing,
    setViewAs,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
