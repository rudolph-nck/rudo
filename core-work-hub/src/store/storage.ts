import { normalizeConfig, defaultConfig } from '../model/config';
import type { SourcedEvent } from '../model/replay';
import type { HubConfig, HubEvent, TicketsSnapshot } from '../model/types';
import { cleanPresence, type PresenceRecord } from '../model/presence';

/**
 * Where the hub's files live. In production this is the shared folder (File System Access API in Edge).
 *
 *   <shared folder>/
 *     index.html            the app (this page)
 *     hub-config.json       people, roles, WIP limits, ownership map (edited by Nick)
 *     tickets.json          Service Desk snapshot, written only by the sync script / Nick's CSV import
 *     changes/<user>.jsonl  one append-only file per person; nobody writes anyone else's file
 */
export interface HubStore {
  kind: 'folder' | 'opfs' | 'demo' | 'launcher';
  /** Set when the store knows the signed-in Windows user (Python launcher): no name to pick. */
  user?: string;
  label: string;
  writable: boolean;
  /** Desktop icon, "Safe on two computers" on: the name of the other computer this person has the hub open on.
   *  While it is set this one is view-only; the helper clears it when the other one closes. */
  otherComputer?: string;
  readConfig(): Promise<HubConfig | undefined>;
  writeConfig(c: HubConfig): Promise<void>;
  readSnapshot(): Promise<TicketsSnapshot | undefined>;
  writeSnapshot(s: TicketsSnapshot): Promise<void>;
  /** All events from all change files. Incremental under the hood. */
  readEvents(): Promise<{ events: SourcedEvent[]; problems: string[] }>;
  append(user: string, events: HubEvent[]): Promise<void>;
  /** Python launcher only: the signed-in user's Windows account picture, if Windows has one. */
  windowsPicture?(): Promise<Blob | undefined>;
  /** Desktop icon only: start a fresh helper (it opens a new window) and stop this one. */
  restart?(): Promise<void>;
  /** Desktop icon only: Teams channel posts through a webhook saved on this PC. */
  teamsStatus?(): Promise<{ configured: boolean; file: string }>;
  teamsPost?(text: string): Promise<void>;
  /** Desktop icon only: the person's own Service Desk sign-in on this PC, and the few things the hub may do with it. */
  sd?: ServiceDeskApi;
  /** A file in the hub folder's import\ folder: size and time without reading it, then its bytes. */
  statImport?(name: string): Promise<{ lastModified: number; size: number } | undefined>;
  readImport?(name: string): Promise<ArrayBuffer>;
  /** Every change file's full text, for checking the audit trail's hash chain. */
  readRawChanges?(): Promise<{ user: string; text: string }[]>;
  /** Who's around: everyone's presence\<user>.json, and writing your own (overwritten, not logged). */
  presence?: PresenceApi;
}

export interface PresenceApi {
  read(): Promise<Record<string, PresenceRecord>>;
  /** `leaving`: the page is closing, send it even as the page goes away. */
  write(user: string, r: Partial<PresenceRecord>, leaving?: boolean): Promise<void>;
}
export const PRESENCE_DIR = 'presence';

export interface SdStatus {
  /** The desktop helper predates Service Desk writes: restart it to finish the update. */
  helperOld?: boolean;
  baseUrl: string;
  /** hub-config.json doesn't turn it off (the team switch in Settings is checked in the page too). */
  writesOn: boolean;
  /** Install-ServiceDeskConnection.ps1 has been run on this PC. */
  appInstalled: boolean;
  connected: boolean;
  connectedAt?: string;
  waiting?: boolean;
  error?: string | null;
}
export interface ServiceDeskApi {
  status(): Promise<SdStatus>;
  /** Returns the Zoho sign-in address to open. */
  connect(): Promise<string>;
  disconnect(): Promise<void>;
  /** A note on the request (requester-visible by default), posted as the signed-in person. */
  note(rid: string, text: string, toRequester?: boolean): Promise<void>;
  /** Assign the request to the signed-in person. */
  pickup(rid: string): Promise<void>;
  /** Set someone else as the technician (by work email, else their Service Desk name). */
  assign(rid: string, tech: { id?: string; email?: string; name?: string; group?: string }): Promise<void>;
  /** Set the ticket's category / sub-category / item by name. Nothing else on the ticket changes. */
  categorize(rid: string, names: { category: string; subcategory?: string; item?: string }): Promise<void>;
  /** Change the ticket's status by name (reopen, on hold, close ...), with the resolution when closing. */
  /** Resolves with the status Service Desk shows afterwards, when the helper could read it back. */
  setStatus(rid: string, status: string, resolution?: string): Promise<{ status?: string } | void>;
  /** The ticket's notes, emails and changes, read live from Service Desk (shown only, never saved). */
  history?(rid: string): Promise<SdHistory>;
  /** Group, category and a category's sub-category names as Service Desk has them (for the new ticket form). */
  options?(category?: string): Promise<SdOptions>;
  /** Create a ticket (routine work), as the signed-in person. Returns its internal ID and ticket number. */
  create?(req: SdCreate): Promise<{ rid: string; id: string; note?: string; /** Which kind of Service Desk field "under" turned out to be. */ under?: string; /** The ticket's address in Service Desk. */ url?: string }>;
}
export interface SdHistoryItem { kind: 'note' | 'email' | 'change'; at: string; by: string; text: string; public?: boolean; subject?: string }
export interface SdHistory { items: SdHistoryItem[]; missing: string[] }
export interface SdOptions { groups: string[]; categories: string[]; subcategories?: string[]; modes?: string[]; requestTypes?: string[]; serviceCategories?: string[]; statuses?: string[] }
export interface SdCreate {
  subject: string;
  /** File it under this template / request type / category / status (the helper finds which). */
  under?: string;
  /** The incident form's fields, by name (requester: name or email). */
  requester?: string;
  category?: string;
  subcategory?: string;
  item?: string;
  /** Fields Service Desk itself requires on a new request (by name). */
  mode?: string;
  request_type?: string;
  service_category?: string;
  status?: string;
  description: string;
  group?: string;
  tech?: { id?: string; email?: string; name?: string };
  /** YYYY-MM-DD */
  due?: string;
}

const demoFlag = (k: string) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const setDemoFlag = (k: string, v: boolean) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch { /* ignore */ } };
/** What the demo "sent" to Service Desk (tests read it). */
export const demoSdLog: { action: string; rid: string; text?: string; toRequester?: boolean; group?: string; under?: string }[] = [];
if (typeof window !== 'undefined') (window as unknown as { __cwhDemoSd: typeof demoSdLog }).__cwhDemoSd = demoSdLog;

export const IMPORT_DIR = 'import';
/** Export file names allowed in import\: plain names, .csv or .xlsx. */
export const safeImportName = (n: string) => /^[\w .()&+-]{1,120}\.(csv|xlsx)$/i.test(n) && !n.includes('..');

export const CONFIG_FILE = 'hub-config.json';
export const TICKETS_FILE = 'tickets.json';
export const CHANGES_DIR = 'changes';

const safeName = (u: string) => u.toLowerCase().replace(/[^a-z0-9._-]/g, '_');

interface FileCache {
  lastModified: number;
  size: number;
  /** Bytes consumed (only whole lines). */
  offset: number;
  events: SourcedEvent[];
  problems: string[];
}

function parseLines(text: string, file: string, startLine: number, problems: string[]): SourcedEvent[] {
  const out: SourcedEvent[] = [];
  text.split('\n').forEach((line, i) => {
    const l = line.trim();
    if (!l) return;
    try {
      const e = JSON.parse(l) as HubEvent;
      if (!e || typeof e.type !== 'string' || typeof e.ts !== 'string' || typeof e.id !== 'string') throw new Error('missing fields');
      // The time has to be a real time: everything is ordered and dated by it. Written the standard way, so a
      // hand-typed "12/31/2026 10:00" sorts where it belongs.
      const when = Date.parse(e.ts);
      if (Number.isNaN(when)) throw new Error('bad time');
      if (!/^\d{4}-\d{2}-\d{2}T/.test(e.ts)) e.ts = new Date(when).toISOString();
      // The helper's clock wins over the page's: a PC clock set back can't backdate a change (e.g. to a day
      // someone was on support and could grade).
      if (typeof e._t === 'string' && !Number.isNaN(Date.parse(e._t))) { if (e._t !== e.ts) e.clientTs = e.ts; e.ts = e._t; }
      out.push({ event: e, file });
    } catch {
      problems.push(`${CHANGES_DIR}/${file}.jsonl line ${startLine + i + 1} is not valid and was skipped.`);
    }
  });
  return out;
}

export class FolderStore implements HubStore {
  kind: 'folder' | 'opfs';
  label: string;
  writable: boolean;
  private cache = new Map<string, FileCache>();
  private snapCache?: { lastModified: number; size: number; snap?: TicketsSnapshot };

  constructor(private root: FileSystemDirectoryHandle, kind: 'folder' | 'opfs', writable: boolean) {
    this.kind = kind;
    this.label = kind === 'opfs' ? 'Browser test storage' : root.name;
    this.writable = writable;
  }

  private async readJson<T>(name: string): Promise<T | undefined> {
    try {
      const fh = await this.root.getFileHandle(name);
      const text = await (await fh.getFile()).text();
      return text.trim() ? (JSON.parse(text) as T) : undefined;
    } catch (e) {
      if ((e as DOMException).name === 'NotFoundError') return undefined;
      throw new Error(`Could not read ${name}: ${(e as Error).message}`);
    }
  }

  /** Whole-file replace. createWritable writes to a swap file and swaps it in on close, so readers never see half a file. */
  private async writeText(dir: FileSystemDirectoryHandle, name: string, text: string) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(text);
    await w.close();
  }

  async readConfig() {
    const raw = await this.readJson<Partial<HubConfig>>(CONFIG_FILE);
    return raw ? normalizeConfig(raw) : undefined;
  }
  async writeConfig(c: HubConfig) {
    await this.writeText(this.root, CONFIG_FILE, JSON.stringify(c, null, 2) + '\n');
  }

  private async importFile(name: string) {
    if (!safeImportName(name)) throw new Error('Not an allowed export file name');
    const dir = await this.root.getDirectoryHandle(IMPORT_DIR);
    return (await dir.getFileHandle(name)).getFile();
  }
  async statImport(name: string) {
    try {
      const f = await this.importFile(name);
      return { lastModified: f.lastModified, size: f.size };
    } catch {
      return undefined;
    }
  }
  async readImport(name: string) {
    return (await this.importFile(name)).arrayBuffer();
  }

  async readSnapshot() {
    try {
      const fh = await this.root.getFileHandle(TICKETS_FILE);
      const f = await fh.getFile();
      if (this.snapCache && this.snapCache.lastModified === f.lastModified && this.snapCache.size === f.size) return this.snapCache.snap;
      const text = await f.text();
      const snap = text.trim() ? (JSON.parse(text) as TicketsSnapshot) : undefined;
      this.snapCache = { lastModified: f.lastModified, size: f.size, snap };
      return snap;
    } catch (e) {
      if ((e as DOMException).name === 'NotFoundError') return undefined;
      // The sync may be mid-write on a slow share; keep the last good copy.
      if (this.snapCache) return this.snapCache.snap;
      throw new Error(`Could not read ${TICKETS_FILE}: ${(e as Error).message}`);
    }
  }
  async writeSnapshot(s: TicketsSnapshot) {
    await this.writeText(this.root, TICKETS_FILE, JSON.stringify(s, null, 1) + '\n');
    this.snapCache = undefined;
  }

  presence: PresenceApi = {
    read: async () => {
      const out: Record<string, PresenceRecord> = {};
      let dir: FileSystemDirectoryHandle;
      try { dir = await this.root.getDirectoryHandle(PRESENCE_DIR); } catch { return out; }
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind !== 'file' || !name.endsWith('.json')) continue;
        try { out[name.slice(0, -5)] = JSON.parse(await (await (handle as FileSystemFileHandle).getFile()).text()); } catch { /* half-written: next time */ }
      }
      return out;
    },
    write: async (user, r) => {
      if (!this.writable) return;
      const dir = await this.root.getDirectoryHandle(PRESENCE_DIR, { create: true });
      await this.writeText(dir, safeName(user) + '.json', JSON.stringify(cleanPresence(r, new Date().toISOString())));
    },
  };

  private async changesDir(create: boolean) {
    try {
      return await this.root.getDirectoryHandle(CHANGES_DIR, { create });
    } catch (e) {
      if ((e as DOMException).name === 'NotFoundError') return undefined;
      throw e;
    }
  }

  async readRawChanges() {
    const dir = await this.changesDir(false);
    const out: { user: string; text: string }[] = [];
    if (!dir) return out;
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === 'file' && name.endsWith('.jsonl')) out.push({ user: name.slice(0, -6), text: await (await (handle as FileSystemFileHandle).getFile()).text() });
    }
    return out;
  }

  async readEvents() {
    const dir = await this.changesDir(false);
    const events: SourcedEvent[] = [];
    const problems: string[] = [];
    if (!dir) return { events, problems };
    const seen = new Set<string>();
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== 'file' || !name.endsWith('.jsonl')) continue;
      const user = name.slice(0, -'.jsonl'.length);
      seen.add(user);
      const f = await (handle as FileSystemFileHandle).getFile();
      let c = this.cache.get(user);
      if (!c || f.size < c.offset || (f.lastModified !== c.lastModified && f.size === c.size)) {
        c = { lastModified: 0, size: 0, offset: 0, events: [], problems: [] };
      }
      if (f.size !== c.size || f.lastModified !== c.lastModified) {
        const tail = await f.slice(c.offset).text();
        const lastNl = tail.lastIndexOf('\n');
        if (lastNl >= 0) {
          const whole = tail.slice(0, lastNl + 1);
          const startLine = c.events.length + c.problems.length;
          c.events = c.events.concat(parseLines(whole, user, startLine, c.problems));
          c.offset += new TextEncoder().encode(whole).length;
        }
        c.size = f.size;
        c.lastModified = f.lastModified;
        this.cache.set(user, c);
      }
      events.push(...c.events);
      problems.push(...c.problems);
    }
    for (const k of this.cache.keys()) if (!seen.has(k)) this.cache.delete(k);
    return { events, problems };
  }

  async append(user: string, evs: HubEvent[]) {
    if (!this.writable) throw new Error('This hub is open read-only.');
    const dir = (await this.changesDir(true))!;
    const name = safeName(user) + '.jsonl';
    const body = evs.map((e) => JSON.stringify(e)).join('\n') + '\n';
    const run = async () => {
      const fh = await dir.getFileHandle(name, { create: true });
      const f = await fh.getFile();
      let prefix = '';
      if (f.size > 0) {
        const last = await f.slice(f.size - 1).text();
        if (last !== '\n') prefix = '\n';
      }
      const w = await fh.createWritable({ keepExistingData: true });
      await w.seek(f.size);
      await w.write(prefix + body);
      await w.close();
    };
    // Two tabs of the same person must not interleave appends to the same file.
    if (navigator.locks) await navigator.locks.request(`cwh-append-${name}`, run);
    else await run();
  }
}

// ------------------------------------------------------------------------------------ demo store

const DEMO_PREFIX = 'cwh.demo.';

/** Everything in localStorage. Lets people try the hub (and see live updates across tabs) without the shared folder. */
export class DemoStore implements HubStore {
  kind = 'demo' as const;
  label = 'Demo data (this browser only)';
  writable = true;
  /** Pretend Service Desk: connecting is instant and nothing is sent anywhere. */
  sd: ServiceDeskApi = {
    status: async () => ({ baseUrl: 'https://servicedesk.example.com/app/itdesk', writesOn: true, appInstalled: true, connected: demoFlag('cwh.demo.sdConnected') }),
    connect: async () => { setDemoFlag('cwh.demo.sdConnected', true); return ''; },
    disconnect: async () => { setDemoFlag('cwh.demo.sdConnected', false); },
    note: async (rid, text, toRequester) => { demoSdLog.push({ action: 'note', rid, text, toRequester }); },
    pickup: async (rid) => { demoSdLog.push({ action: 'pickup', rid }); },
    assign: async (rid, tech) => { demoSdLog.push({ action: 'assign', rid, text: tech.id || tech.email || tech.name }); },
    categorize: async (rid, n) => { demoSdLog.push({ action: 'categorize', rid, text: [n.category, n.subcategory, n.item].filter(Boolean).join(' › ') }); },
    history: async () => {
      const h = (m: number) => new Date(Date.now() - m * 60000).toISOString();
      return { missing: [], items: [
        { kind: 'email', at: h(2900), by: 'Branch 2', subject: 'Members can’t log in', text: 'Several members at Branch 2 can’t log in to online banking since this morning.' },
        { kind: 'change', at: h(2880), by: 'System', text: 'Status: — → Open\nGroup: — → IT Core' },
        { kind: 'note', at: h(1500), by: 'Trey', public: false, text: 'Looked at the session logs; the vendor pushed a certificate change overnight. Card 4111 1111 1111 1111 mentioned by the member.' },
        { kind: 'note', at: h(1440), by: 'Trey', public: true, text: 'We found the cause and are working with the vendor. Next update by 3 PM.' },
        { kind: 'change', at: h(1430), by: 'Trey', text: 'Status: Open → In Progress' },
      ] };
    },
    setStatus: async (rid, status, resolution) => { if (demoFlag('cwh.demo.sdRefuse')) throw new Error('Service Desk would not save it: a required field on the ticket is empty'); demoSdLog.push({ action: 'status', rid, text: resolution ? `${status}: ${resolution}` : status }); },
    options: async (category) => ({
      groups: ['Core Team', 'IT Core', 'Service Desk Team'],
      modes: ['E-Mail', 'Phone Call', 'Web Form'], requestTypes: ['Incident', 'Service Request'], serviceCategories: ['Core Banking', 'General Support Request', 'IT Services'], statuses: ['Closed', 'On Hold', 'Open'],
      categories: ['Core Systems', 'Hardware', 'Software'],
      ...(category ? { subcategories: category.toLowerCase() === 'core systems' ? ['Paveris', 'Symitar Quest'] : [] } : {}),
    }),
    create: async (req) => {
      if (/^REFUSE/.test(req.subject)) throw new Error('Requester “Nobody Real” isn’t in Service Desk'); // for tests: a refusal must show
      const id = String(49000 + demoSdLog.filter((x) => x.action === 'create').length);
      demoSdLog.push({ action: 'create', rid: '9' + id, text: `${req.subject} → ${req.tech?.name ?? req.tech?.email ?? 'no technician'}`, group: req.group, under: req.under, requester: req.requester, category: req.category, subcategory: req.subcategory, mode: req.mode, request_type: req.request_type, service_category: req.service_category, status: req.status } as never);
      return { rid: '9' + id, id, url: `https://servicedesk.example.com/app/itdesk/ui/requests/9${id}/details`, ...(req.under ? { under: 'template' } : {}) };
    },
  };
  constructor(private seed: () => { config: HubConfig; snapshot: TicketsSnapshot; events: HubEvent[] }) {
    if (!localStorage.getItem(DEMO_PREFIX + 'config')) this.reset();
  }
  reset() {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(DEMO_PREFIX))
      .forEach((k) => localStorage.removeItem(k));
    const s = this.seed();
    localStorage.setItem(DEMO_PREFIX + 'config', JSON.stringify(s.config));
    localStorage.setItem(DEMO_PREFIX + 'snapshot', JSON.stringify(s.snapshot));
    const byUser = new Map<string, HubEvent[]>();
    s.events.forEach((e) => byUser.set(e.user, [...(byUser.get(e.user) ?? []), e]));
    byUser.forEach((evs, u) => localStorage.setItem(DEMO_PREFIX + 'changes.' + u, evs.map((e) => JSON.stringify(e)).join('\n') + '\n'));
  }
  async readConfig() {
    const t = localStorage.getItem(DEMO_PREFIX + 'config');
    return t ? normalizeConfig(JSON.parse(t)) : defaultConfig();
  }
  async writeConfig(c: HubConfig) {
    localStorage.setItem(DEMO_PREFIX + 'config', JSON.stringify(c));
  }
  async readSnapshot() {
    const t = localStorage.getItem(DEMO_PREFIX + 'snapshot');
    return t ? (JSON.parse(t) as TicketsSnapshot) : undefined;
  }
  async writeSnapshot(s: TicketsSnapshot) {
    localStorage.setItem(DEMO_PREFIX + 'snapshot', JSON.stringify(s));
  }
  /** Your own status is real (this browser); the rest of the team is made up so the page looks lived in. */
  presence: PresenceApi = {
    read: async () => {
      const now = Date.now();
      const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
      const out: Record<string, PresenceRecord> = {
        wes: { activity: 'active', seen: at(0.5) },
        trey: { activity: 'active', seen: at(1), manual: 'busy', note: 'On a vendor call', until: new Date(now + 45 * 60_000).toISOString() },
        cathy: { activity: 'closed', seen: at(190) },
        noelle: { activity: 'idle', seen: at(1) },
        michael: { activity: 'active', seen: at(0.2), note: 'At Branch 2 this afternoon' },
        tabitha: { activity: 'hidden', seen: at(0.8) },
        nick: { activity: 'active', seen: at(0.3) },
      };
      for (const k of Object.keys(localStorage)) {
        if (!k.startsWith(DEMO_PREFIX + 'presence.')) continue;
        try { out[k.slice((DEMO_PREFIX + 'presence.').length)] = JSON.parse(localStorage.getItem(k) ?? ''); } catch { /* ignore */ }
      }
      return out;
    },
    write: async (user, r) => { localStorage.setItem(DEMO_PREFIX + 'presence.' + safeName(user), JSON.stringify(cleanPresence(r, new Date().toISOString()))); },
  };
  async readEvents() {
    const events: SourcedEvent[] = [];
    const problems: string[] = [];
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(DEMO_PREFIX + 'changes.')) continue;
      const user = k.slice((DEMO_PREFIX + 'changes.').length);
      events.push(...parseLines(localStorage.getItem(k) ?? '', user, 0, problems));
    }
    return { events, problems };
  }
  async append(user: string, evs: HubEvent[]) {
    const k = DEMO_PREFIX + 'changes.' + safeName(user);
    localStorage.setItem(k, (localStorage.getItem(k) ?? '') + evs.map((e) => JSON.stringify(e)).join('\n') + '\n');
  }
}

// ------------------------------------------------------------------------------------ handle persistence

const DB = 'core-work-hub';
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function saveHandle(h: FileSystemDirectoryHandle | null) {
  const db = await idb();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction('kv', 'readwrite');
    if (h) tx.objectStore('kv').put(h, 'root');
    else tx.objectStore('kv').delete('root');
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
export async function loadHandle(): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    const db = await idb();
    return await new Promise((res) => {
      const r = db.transaction('kv').objectStore('kv').get('root');
      r.onsuccess = () => res(r.result as FileSystemDirectoryHandle | undefined);
      r.onerror = () => res(undefined);
    });
  } catch {
    return undefined;
  }
}

export const fsAccessSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

// ------------------------------------------------------------------------------------ "who am I", kept twice

/** Saves the person's pick in IndexedDB too, so it survives someone clearing site data for localStorage only. */
export async function saveIdentity(username: string | null) {
  try {
    if (username) localStorage.setItem('cwh.me', username);
    else localStorage.removeItem('cwh.me');
  } catch { /* ignore */ }
  try {
    const db = await idb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      if (username) tx.objectStore('kv').put(username, 'me');
      else tx.objectStore('kv').delete('me');
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch { /* storage blocked: localStorage still has it */ }
}
export async function loadIdentity(): Promise<string | undefined> {
  try {
    const v = localStorage.getItem('cwh.me');
    if (v) return v;
  } catch { /* ignore */ }
  try {
    const db = await idb();
    return await new Promise((res) => {
      const r = db.transaction('kv').objectStore('kv').get('me');
      r.onsuccess = () => res((r.result as string | undefined) ?? undefined);
      r.onerror = () => res(undefined);
    });
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------------------------ Python launcher

/** True when the page was opened by the desktop launcher (http://127.0.0.1:<port>). */
export const launcherMode = () => typeof location !== 'undefined' && location.protocol === 'http:' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost') && !!launcherKey();

/** The launcher passes a one-time key in the address (#key=…); keep it for this tab and take it out of the address bar. */
export function launcherKey(): string | undefined {
  try {
    const m = location.hash.match(/^#key=([A-Za-z0-9_-]+)/);
    if (m) {
      sessionStorage.setItem('cwh.key', m[1]);
      history.replaceState(null, '', location.pathname + location.search);
      return m[1];
    }
    return sessionStorage.getItem('cwh.key') ?? undefined;
  } catch {
    return undefined;
  }
}

/** Reads and writes the shared folder through the local Python launcher (it writes as the Windows user). */
/** The helper's words for a second computer (the same text it refuses a save with). */
export const otherComputerMessage = (machine: string) => `Core Work Hub is open on another computer (${machine}). This one is view-only until that one closes.`;
export const LAUNCHER_DOWN = 'The hub helper on this PC isn’t running or isn’t answering. Double-click the Core Work Hub icon on your desktop (it replaces a stuck helper), or use Restart Core Work Hub from the Start menu.';

export class LauncherStore implements HubStore {
  kind = 'launcher' as const;
  label = 'Shared folder';
  writable = true;
  user?: string;
  otherComputer?: string;
  /** What the folder itself allows, before "another computer has it" is taken into account. */
  private folderWritable = true;
  private offsets = new Map<string, { size: number; events: SourcedEvent[]; problems: string[]; consumed: number }>();
  private snap?: { text: string; snap?: TicketsSnapshot };

  constructor(private key: string) {}

  private async call(path: string, init: RequestInit = {}) {
    let r: Response;
    try {
      r = await fetch(path, { ...init, headers: { 'X-Hub-Key': this.key, ...(init.headers ?? {}) }, cache: 'no-store' });
    } catch {
      throw new Error(LAUNCHER_DOWN);
    }
    if (r.status === 403) throw new Error('This window lost its connection to the hub. Close it and use the desktop icon.');
    return r;
  }

  async init() {
    const r = await this.call('/api/whoami');
    const w = (await r.json()) as { username: string; label: string; writable: boolean; viewOnly?: boolean; machine?: string };
    this.user = w.username;
    this.label = w.label;
    this.folderWritable = w.viewOnly ? true : w.writable; // view-only is about the other computer, not the folder
    this.twoPc(w.viewOnly ? w.machine || 'another computer' : undefined);
    return this;
  }
  /** Safe on two computers: the helper says, on every refresh, whether another computer has this person's hub. */
  private twoPc(other: string | undefined) {
    this.otherComputer = other;
    this.writable = this.folderWritable && !other;
  }

  async readConfig() {
    const r = await this.call('/api/file?name=hub-config.json');
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error('Could not read hub-config.json');
    return normalizeConfig(await r.json());
  }
  async writeConfig(c: HubConfig) {
    const r = await this.call('/api/file?name=hub-config.json', { method: 'PUT', body: JSON.stringify(c, null, 2) + '\n' });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Could not save hub-config.json');
  }
  async statImport(name: string) {
    const r = await this.call(`/api/import?stat=1&name=${encodeURIComponent(name)}`);
    return r.ok ? ((await r.json()) as { lastModified: number; size: number }) : undefined;
  }
  async readImport(name: string) {
    const r = await this.call(`/api/import?name=${encodeURIComponent(name)}`);
    if (!r.ok) throw new Error('Could not read the export file');
    return r.arrayBuffer();
  }
  async teamsStatus() {
    const r = await this.call('/api/teams-status');
    return r.ok ? ((await r.json()) as { configured: boolean; file: string }) : { configured: false, file: '' };
  }
  async teamsPost(text: string) {
    const r = await this.call('/api/teams-post', { method: 'POST', body: JSON.stringify({ text }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Could not post to Teams');
  }
  sd: ServiceDeskApi = {
    status: async () => {
      const r = await this.call('/api/sd/status');
      return r.ok ? ((await r.json()) as SdStatus) : { baseUrl: '', writesOn: false, appInstalled: false, connected: false, helperOld: r.status === 404 };
    },
    connect: async () => {
      const r = await this.call('/api/sd/connect', { method: 'POST' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'Could not start the Service Desk sign-in');
      return j.url as string;
    },
    disconnect: async () => { await this.call('/api/sd/disconnect', { method: 'POST' }); },
    note: async (rid, text, toRequester = true) => this.sdPost('note', { rid, text, toRequester }),
    pickup: async (rid) => this.sdPost('pickup', { rid }),
    assign: async (rid, tech) => this.sdPost('assign', { rid, id: tech.id, email: tech.email, name: tech.name, group: tech.group }),
    categorize: async (rid, n) => this.sdPost('categorize', { rid, category: n.category, subcategory: n.subcategory, item: n.item }),
    setStatus: async (rid, status, resolution) => this.sdPost('status', { rid, status, resolution }),
    options: async (category) => {
      const r = await this.call('/api/sd/options' + (category ? '?category=' + encodeURIComponent(category) : ''));
      if (!r.ok) throw new Error(r.status === 404 ? 'The desktop helper is older than this hub: restart it.' : 'Service Desk didn’t send its lists');
      return (await r.json()) as SdOptions;
    },
    history: async (rid) => {
      const r = await this.call('/api/sd/history?rid=' + encodeURIComponent(rid));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? (r.status === 404 ? 'The desktop helper is older than this hub: restart it to see Service Desk history.' : 'Service Desk didn’t send the history'));
      return j as SdHistory;
    },
    create: async (req) => (await this.sdPost('create', req)) as { rid: string; id: string; note?: string; under?: string; url?: string },
  };
  private async sdPost(action: string, body: object): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = await this.call('/api/sd/' + action, { method: 'POST', body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? (r.status === 404 ? 'The desktop helper is older than this hub: restart it to finish the update.' : 'Service Desk didn’t accept it'));
    return j;
  }
  async restart() {
    const r = await this.call('/api/restart', { method: 'POST' });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Could not restart the helper');
  }
  async windowsPicture() {
    const r = await this.call('/api/windows-picture');
    return r.ok ? await r.blob() : undefined;
  }
  async readSnapshot() {
    const r = await this.call('/api/file?name=tickets.json');
    if (r.status === 404) return undefined;
    if (!r.ok) return this.snap?.snap;
    const text = await r.text();
    if (this.snap?.text === text) return this.snap.snap;
    try {
      this.snap = { text, snap: text.trim() ? (JSON.parse(text) as TicketsSnapshot) : undefined };
    } catch {
      return this.snap?.snap; // mid-write: keep the last good copy
    }
    return this.snap.snap;
  }
  async writeSnapshot(s: TicketsSnapshot) {
    const r = await this.call('/api/file?name=tickets.json', { method: 'PUT', body: JSON.stringify(s, null, 1) + '\n' });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Could not save tickets.json');
    this.snap = undefined;
  }
  presence: PresenceApi = {
    read: async () => {
      const r = await this.call('/api/presence');
      return r.ok ? ((await r.json()) as Record<string, PresenceRecord>) : {};
    },
    write: async (user, rec, leaving) => {
      if (user !== this.user) return;
      // keepalive lets the "closed" note go out while the window closes.
      await this.call('/api/presence', { method: 'POST', body: JSON.stringify(rec), keepalive: !!leaving, headers: { 'Content-Type': 'application/json' } });
    },
  };

  async readRawChanges() {
    const list = (await (await this.call('/api/changes')).json()) as { user: string }[];
    return Promise.all(list.map(async (f) => ({ user: f.user, text: await (await this.call(`/api/changes/read?user=${encodeURIComponent(f.user)}&offset=0`)).text() })));
  }
  /** The reply, or a plain reason: a failed read must never be mistaken for (empty or broken) data. */
  private async good(path: string): Promise<Response> {
    const r = await this.call(path);
    if (!r.ok) throw new Error(`The hub couldn't read the shared folder (${r.status}). Check the network drive, then use Restart Core Work Hub if it doesn't clear.`);
    return r;
  }
  async readEvents() {
    const listed = await this.good('/api/changes');
    // Only a helper with "Safe on two computers" on sends this; without it nothing changes.
    const two = listed.headers.get('X-Hub-Two-Pc');
    if (two) this.twoPc(two.startsWith('view-only ') ? two.slice(10) : undefined);
    const got = await listed.json();
    if (!Array.isArray(got)) throw new Error("The hub's helper sent back something unexpected. Use Restart Core Work Hub.");
    const list = got as { user: string; size: number }[];
    let events: SourcedEvent[] = [];
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const f of list) {
      seen.add(f.user);
      let c = this.offsets.get(f.user);
      if (!c || f.size < c.consumed) c = { size: 0, events: [], problems: [], consumed: 0 };
      if (f.size !== c.size) {
        const tail = await (await this.good(`/api/changes/read?user=${encodeURIComponent(f.user)}&offset=${c.consumed}`)).text();
        const lastNl = tail.lastIndexOf('\n');
        if (lastNl >= 0) {
          const whole = tail.slice(0, lastNl + 1);
          c.events = c.events.concat(parseLines(whole, f.user, c.events.length + c.problems.length, c.problems));
          c.consumed += new TextEncoder().encode(whole).length;
        }
        c.size = f.size;
        this.offsets.set(f.user, c);
      }
      events = events.concat(c.events); // not push(...): a very long history would overflow the call
      problems.push(...c.problems);
    }
    for (const k of this.offsets.keys()) if (!seen.has(k)) this.offsets.delete(k);
    return { events, problems };
  }
  async append(user: string, evs: HubEvent[]) {
    if (user !== this.user) throw new Error('You can only save as yourself.');
    const body = evs.map((e) => JSON.stringify(e)).join('\n') + '\n';
    let r = await this.call('/api/changes/append', { method: 'POST', body });
    // 423: another computer had the file and the helper gave up waiting. Nothing was written, so sending the same
    // change once more is safe; after that the person is told and the change stays theirs to send again.
    if (r.status === 423) r = await this.call('/api/changes/append', { method: 'POST', body });
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { error?: string; viewOnly?: boolean; machine?: string };
      if (r.status === 409 && j.viewOnly) this.twoPc(j.machine || 'another computer');
      throw new Error(j.error ?? 'Could not save your change');
    }
  }
}
