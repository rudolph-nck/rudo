import { BrandMark } from './components/logo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MiniStayProvider } from './components/player/MiniStay';
import { splash } from './components/Splash';
import { Standup } from './views/Standup';
import { Training } from './views/Training';
import { PandaHQ } from './views/PandaHQ';
import { PandaHQPlus } from './views/PandaHQPlus';
import { isOn } from './model/features';
import { TourHost } from './training/Tour';
import { lessonsFor, setDispatchWording } from './training/lessons';
import { ProfileDialog, toAvatarPhoto } from './components/Profile';
import { FeedbackDialog } from './components/Feedback';
import { OutagePill } from './components/Assist';
import { CommandPalette, showPalette } from './components/Palette';
import { WeeklyAutoPost } from './components/Wins';
import { markSeen, Welcome } from './components/Welcome';
import { canRestart, restartHelper, RestartButton, RestartOverlay } from './components/Reconnect';
import { SdConnectDialog } from './components/ServiceDesk';
import { AppearanceDialog, bootAppearance, ModeToggle, QuickThemes, useAppearanceSync } from './components/Appearance';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HubProvider, useHub } from './store/hub';
import { DemoStore, FolderStore, fsAccessSupported, LauncherStore, launcherKey, launcherMode, loadHandle, loadIdentity, otherComputerMessage, saveHandle, saveIdentity, type HubStore } from './store/storage';
import { defaultConfig } from './model/config';
import { currentDispatch, findPerson, nextDispatch, fmtShiftEnd, fmtShiftStart, offOn, initials, supportNow } from './model/logic';
import type { HubConfig } from './model/types';
import { demoSeed } from './demo';
import { NavCtx, parseHash, useNav, type View } from './nav';
import { UiProvider } from './components/actions';
import { Avatar, avatarColor, Icon, Toaster, useCopyLinks } from './components/ui';
import { Board } from './views/Board';
import { Assign } from './views/Assign';
import { Interruptions } from './views/Interruptions';
import { Backlog } from './views/Backlog';
import { Review } from './views/Review';
import { Sprint } from './views/Sprint';
import { Capacity } from './views/Capacity';
import { Dupes } from './views/Dupes';
import { PriorityAlerts } from './components/PriorityAlert';
import { Alerts, AlertsSwitch } from './components/Alerts';
import { CloseOutAuto } from './components/CloseOut';
import { MyStats } from './views/MyStats';
import { Triage } from './views/Triage';
import { Team } from './views/Team';
import { Overview } from './views/Overview';
import { Rotation } from './views/Rotation';
import { TimeOff } from './views/TimeOff';
import { Priorities } from './views/Priorities';
import { TeamScore } from './views/TeamScore';
import { Notifications, useDesktopAlerts, useNow } from './views/Notifications';
import { noticesFor } from './model/comms';
import { decisionsFor, decisionTotal } from './model/decisions';
import { Audit } from './views/Audit';
import { Rules } from './views/Rules';
import { asksForMe } from './model/asks';
import { approvalsFor } from './model/approvals';
import { Celebrations } from './components/Celebrate';
import { Settings } from './views/Settings';
import { NeedsList } from './views/Lists';
import { Projects } from './views/Projects';
import { Tickets } from './views/Tickets';
import { Trends } from './views/Trends';
import { Explore } from './views/Explore';
import { OffPath } from './views/OffPath';
import { Routines, RoutineRunner } from './views/Routines';
import { Report } from './views/Report';
import { Leadership } from './views/Leadership';
import { Sweep } from './views/Sweep';
import { Allocation } from './views/Allocation';
import { TeamRoom, MyStatus } from './views/TeamRoom';
import { PresenceProvider, PresenceDot, usePresence } from './store/presence';
import { feedSeen, unread } from './model/feed';
import { BulkGrade } from './views/BulkGrade';
import { MyWork } from './views/MyWork';
import { canOpen, homeFor, sectionOf, sectionsFor, tabOf, type Section } from './sections';
import { myWork } from './model/mywork';
import { AWAY_LABEL, LEVEL_LABEL } from './model/types';

// ------------------------------------------------------------------ theme (per person: see components/Appearance)
bootAppearance();

// ------------------------------------------------------------------ shell
const getCollapsed = () => {
  try {
    const v = localStorage.getItem('cwh.navCollapsed');
    if (v !== null) return v === '1';
  } catch { /* ignore */ }
  // Laptops (1280 and 1366 wide) start with the slim menu: the work needs the 180px more than the labels do.
  return window.innerWidth < 1400;
};

function Sidebar({ collapsed, onToggle, sectionId }: { collapsed: boolean; onToggle: () => void; sectionId?: string }) {
  const { state, me, role, store, readOnly } = useHub();
  const { view, go } = useNav();
  const cfg = state.config;
  setDispatchWording(cfg); // lessons word three rules by the Dispatcher basics switch
  const now = useNow();
  const intake = [...state.items.values()].filter((i) => i.column === 'Intake' && !i.stale).length;
  const disp = currentDispatch(cfg);
  const next = nextDispatch(cfg);
  const sup = supportNow(state, now);
  // The manager's badge is the whole "Needs you" list on the Overview (decisions waiting on them).
  const needsMe = useMemo(() => (role === 'manager' ? decisionTotal(decisionsFor(state, me, role, now)) : 0), [state, now, role, me]);
  // The intake count is the dispatcher's job; everyone else doesn't need the number staring at them.
  const showIntake = disp?.analyst === me || sup.analyst === me;
  const myFocus = useMemo(() => myWork(state, me, now).focus.length, [state, me, now]);
  const askedOfMe = useMemo(() => asksForMe(state, me).filter((a) => a.status === 'open').length, [state, me]);
  const toApprove = useMemo(() => approvalsFor(state, me).length, [state, me]);
  const sections = sectionsFor(role, cfg, me);
  const current = sectionOf(role, view, sectionId, cfg, me);
  // Team room: new posts and replies for you since you last looked (re-read when you open the room).
  const [seenTick, setSeenTick] = useState(0);
  useEffect(() => { const f = () => setSeenTick((t) => t + 1); window.addEventListener('cwh-feed-seen', f); return () => window.removeEventListener('cwh-feed-seen', f); }, []);
  const roomNew = useMemo(() => (view === 'room' ? { n: 0, mentions: 0 } : unread(state, me, feedSeen(me))), [state, me, view, seenTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts: Record<string, [number, string] | undefined> = {
    today: needsMe ? [needsMe, `${needsMe} decision${needsMe === 1 ? '' : 's'} waiting on you`] : undefined,
    mine: myFocus + askedOfMe + toApprove ? [myFocus + askedOfMe + toApprove, [myFocus && `${myFocus} need focus`, askedOfMe && `${askedOfMe} teammate${askedOfMe === 1 ? '' : 's'} asking for help`, toApprove && `${toApprove} change${toApprove === 1 ? '' : 's'} to approve`].filter(Boolean).join(' · ')] : undefined,
    board: intake && showIntake ? [intake, `${intake} in intake`] : undefined,
    room: roomNew.n ? [Math.min(99, roomNew.n), `${roomNew.n} new in the team room${roomNew.mentions ? `, ${roomNew.mentions} for you` : ''}`] : undefined,
  };
  const button = (sec: Section) => {
    const c = counts[sec.id];
    return (
      <button
        key={sec.id}
        data-section={sec.id}
        aria-current={current?.id === sec.id ? 'page' : undefined}
        onClick={() => go(sec.tabs[0].view)}
        title={collapsed ? sec.label + (c ? ` (${c[1]})` : '') : undefined}
        aria-label={collapsed ? sec.label : undefined}
      >
        <Icon name={sec.icon} />
        <span className="lbl">{sec.label}</span>
        {c ? <span className="count" aria-label={c[1]}>{c[0]}</span> : null}
      </button>
    );
  };
  const main = sections.filter((x) => !x.admin);
  const admin = sections.filter((x) => x.admin);
  return (
    <aside className="sidebar" aria-label="Main">
      <div className="brand">
        <BrandMark />
        <span className="lbl grow">Core Work Hub</span>
        <button className="btn icon ghost nav-toggle" onClick={onToggle} aria-expanded={!collapsed} aria-label={collapsed ? 'Expand menu' : 'Collapse menu'} title={collapsed ? 'Expand menu' : 'Collapse menu'}>
          <Icon name="sidebar" size={18} />
        </button>
      </div>
      <nav className="nav" aria-label="Views">
        {main.map(button)}
        {admin.length > 0 && (
          <>
            <div className="nav-sep" />
            <div className="nav-group lbl">Admin</div>
            {admin.map(button)}
          </>
        )}
      </nav>

      <section className="dispatch-card" aria-label="Dispatcher" onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) go('rotation'); }} title={collapsed && disp ? `On support: ${findPerson(cfg, disp.analyst)?.name ?? disp.analyst}` : 'Support rotation'}>
        <div className="section-title">On support</div>
        {disp ? (
          <>
            <div className="who">
              <Avatar user={disp.analyst} config={cfg} />
              <span className="lbl">{findPerson(cfg, disp.analyst)?.name ?? disp.analyst}</span>
            </div>
            {sup.covering && sup.analyst ? (
              <div className="small dc-cover" style={{ marginBottom: 4 }}>
                {sup.away ? `${AWAY_LABEL[sup.away.kind]} until ${new Date(sup.away.until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : 'Off today'} · <span className="strong">{findPerson(cfg, sup.analyst)?.name ?? sup.analyst} covering</span>
              </div>
            ) : offOn(cfg, disp.analyst) ? <div className="chip bad dc-off" style={{ marginBottom: 4 }}>Off today: set a cover</div> : null}
            {sup.backup && <div className="small muted dc-until">Backup: {findPerson(cfg, sup.backup)?.name ?? sup.backup}</div>}
            <div className="small muted dc-until">Until {fmtShiftEnd(cfg, disp)}{disp.escalation ? ` · escalation ${findPerson(cfg, disp.escalation)?.name ?? disp.escalation}` : ''}</div>
          </>
        ) : (
          <div className="small muted dc-until" style={{ marginTop: 6 }}>No one scheduled. Set up the rotation.</div>
        )}
        {next && <div className="small muted dc-next" style={{ marginTop: 6 }}>Next: {findPerson(cfg, next.analyst)?.name} from {fmtShiftStart(cfg, next)}</div>}
        <button className="btn sm ghost dc-link" style={{ marginTop: 6, paddingLeft: 0 }} onClick={() => go('rotation')}>Schedule →</button>
      </section>

      <div className="sidebar-foot">
        {store.kind === 'demo' && <span className="chip warn" style={{ alignSelf: 'flex-start' }}>Demo<span className="lbl">&nbsp;data</span></span>}
        {readOnly && <span className="chip src" style={{ alignSelf: 'flex-start' }} title={store.kind === 'folder' ? 'Opened in Edge without the desktop icon: you can look but not change anything. Use the desktop icon to make changes.' : undefined}>Read-only</span>}
      </div>
    </aside>
  );
}

function ProfileMenu() {
  const { state, me, realMe, viewAs, setViewAs, store, signOut } = useHub();
  const { go } = useNav();
  const cfg = state.config;
  const real = findPerson(cfg, realMe);
  const shown = findPerson(cfg, me);
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<'main' | 'viewas'>('main');
  const [profileOpen, setProfileOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [sdOpen, setSdOpen] = useState(false);
  const presence = usePresence();
  const lessonsLeft = viewAs ? 0 : lessonsFor(real?.role, false).filter((l) => !state.training?.[realMe]?.[l.id]).length;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) { setPage('main'); return; }
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  const realRole = real?.role;
  const roleLabel = (p?: typeof real) => (p?.role === 'manager' ? 'Manager' : p?.role === 'viewer' ? 'Viewer' : p?.level ? LEVEL_LABEL[p.level] : 'Analyst');
  const preview = (u?: string) => {
    setOpen(false);
    setViewAs(u);
    const r = findPerson(cfg, u ?? realMe)?.role;
    location.hash = '/' + homeFor(r);
  };
  return (
    <div className="profile-wrap" ref={ref}>
      <button className={`me-btn ${viewAs ? 'previewing' : ''}`} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`${shown?.name ?? me}: profile menu`} title={viewAs ? `Viewing as ${shown?.name}` : shown?.name ?? me}>
        <span className="pres-wrap"><Avatar user={me} config={cfg} />{!viewAs && <PresenceDot p={presence.people[realMe]} />}</span>
        <span className="me-name">{shown?.name ?? me}</span>
      </button>
      {open && page === 'main' && (
        <div className="profile-menu" role="menu">
          <div className="pm-head">
            <Avatar user={realMe} config={cfg} size="lg" />
            <div>
              <strong>{real?.name ?? realMe}</strong>
              <div className="small muted">{roleLabel(real)} · {realMe}</div>
            </div>
          </div>
          {!viewAs && presence.supported && <div className="pm-status"><MyStatus compact /><button className="linkish small" onClick={() => { setOpen(false); go('room'); }}>Status message and who’s around →</button></div>}
          {viewAs && (
            <button role="menuitem" className="pm-item pm-preview" onClick={() => preview(undefined)}><Icon name="x" size={16} />Stop viewing as {shown?.name}</button>
          )}
          <div className="pm-theme">
            <span className="small muted">Mode</span>
            <ModeToggle />
          </div>
          <div className="pm-theme col">
            <span className="small muted">Colour theme</span>
            <QuickThemes />
          </div>
          <button role="menuitem" className="pm-item" onClick={() => { setOpen(false); setAppearanceOpen(true); }}><Icon name="palette" size={16} />Appearance and custom themes…</button>
          <button role="menuitem" className="pm-item" disabled={!!viewAs} onClick={() => { setOpen(false); setProfileOpen(true); }}><Icon name="me" size={16} />Change my picture</button>
          <AlertsSwitch />
          {(realRole === 'manager' || realRole === 'viewer') && (
            <button role="menuitem" className="pm-item" onClick={() => setPage('viewas')}><Icon name="eye" size={16} />View as…<span className="grow" /><span className="muted">›</span></button>
          )}
          {store.sd && !viewAs && <button role="menuitem" className="pm-item" onClick={() => { setOpen(false); setSdOpen(true); }}><Icon name="link" size={16} />Service Desk connection…</button>}
          {canRestart(store) && !viewAs && <button role="menuitem" className="pm-item" onClick={() => { setOpen(false); void restartHelper(store); }}><Icon name="refresh" size={16} />Restart the connection</button>}
          {!viewAs && <button role="menuitem" className="pm-item" onClick={() => { setOpen(false); setFeedbackOpen(true); }}><Icon name="chat" size={16} />Something annoying? Tell {real?.role === 'manager' ? 'yourself' : cfg.people.find((p) => p.role === 'manager')?.name ?? 'the manager'}</button>}
          <button role="menuitem" className="pm-item" onClick={() => { setOpen(false); go('training'); }}><Icon name="help" size={16} />Help and training{lessonsLeft ? <span className="pm-count" aria-label={`${lessonsLeft} lessons to go`}>{lessonsLeft}</span> : null}</button>
          {store.kind !== 'launcher' && !viewAs && <button role="menuitem" className="pm-item" onClick={() => { setOpen(false); signOut(); }}><Icon name="logout" size={16} />Not you?</button>}
        </div>
      )}
      {open && page === 'viewas' && (
        <div className="profile-menu" role="menu" aria-label="View as">
          <button className="pm-item" onClick={() => setPage('main')}><span className="muted">‹</span>View as…</button>
          <div className="small muted" style={{ padding: '0 8px 6px' }}>See the hub exactly as they do: their menu, first page and work. Nothing you do is saved.</div>
          {cfg.people.filter((p) => p.username !== realMe).map((p) => (
            <button key={p.username} role="menuitemradio" aria-checked={viewAs === p.username} className="pm-item" onClick={() => preview(p.username)}>
              <Avatar user={p.username} config={cfg} />
              <span className="grow">{p.name}</span>
              <span className="small muted">{roleLabel(p)}</span>
            </button>
          ))}
        </div>
      )}
      <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
      <AppearanceDialog open={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
      {sdOpen && <SdConnectDialog open onClose={() => setSdOpen(false)} />}
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
    </div>
  );
}

function PreviewBar() {
  const { state, me, role, viewAs, setViewAs, realMe } = useHub();
  if (!viewAs) return null;
  const p = findPerson(state.config, me);
  const exit = () => {
    setViewAs(undefined);
    location.hash = '/' + homeFor(findPerson(state.config, realMe)?.role);
  };
  return (
    <div className="preview-bar" role="status">
      <Icon name="eye" size={18} />
      <span>Viewing as <strong>{p?.name ?? me}</strong> · {role === 'manager' ? 'Manager' : role === 'viewer' ? 'Viewer' : 'Team'} view. Try anything: nothing is saved.</span>
      <button className="btn sm" onClick={exit}>Exit preview</button>
    </div>
  );
}

function TopBar({ sectionId }: { sectionId?: string }) {
  const { state, me, role, lastSync, syncing, refresh, error } = useHub();
  const { view, go } = useNav();
  const now = useNow();
  // Count only what this person can act on: their own tickets, support's queue, and (for the manager) what has
  // actually escalated to them. The Notifications page still lists everything.
  const notices = noticesFor(state, me, now).filter((n) => n.role !== 'manager' || n.status.level === 'manager');
  const escalated = notices.some((n) => n.status.lateMinutes > 0);
  const asOf = state.snapshot?.generatedAt ? new Date(state.snapshot.generatedAt) : undefined;
  const staleHours = asOf ? (Date.now() - asOf.getTime()) / 36e5 : 0;
  const section = sectionOf(role, view, sectionId, state.config, me);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 5000);
    return () => clearInterval(t);
  }, []);
  const ago = lastSync ? Math.round((Date.now() - lastSync.getTime()) / 1000) : undefined;
  return (
    <header className="topbar">
      {section && section.tabs.length > 1 ? (
        <nav className="section-tabs" aria-label={`${section.label} pages`}>
          {section.tabs.map((t) => (
            <button key={t.view} aria-current={tabOf(section, view) === t || (view === 'list' && t.view === 'board') || (view === 'bulkgrade' && t.view === 'triage') ? 'page' : undefined} onClick={() => go(t.view)}>
              {t.label}
            </button>
          ))}
        </nav>
      ) : (
        <div className="topbar-title">{view === 'notifications' ? 'Notifications' : view === 'training' ? 'Help and training' : section?.label}</div>
      )}
      <SubTabs sectionId={sectionId} />
      <div className="topbar-right">
        {asOf && (
          <span className={`chip data-asof ${staleHours > 3 ? 'warn' : 'src'}`} title={`Service Desk and Wrike data as of ${asOf.toLocaleString()}${staleHours > 3 ? '. Over 3 hours old: check the sync PC.' : ''}`}>
            Data {asOf.toDateString() === new Date().toDateString() ? asOf.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : asOf.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
          </span>
        )}
        <OutagePill />
        {/* Quiet when healthy: the text shows only while syncing, on a problem, or when the last sync is getting old. */}
        <span className="small muted sync-text" aria-live="polite">{error ? <span className="danger-text">Sync problem</span> : syncing ? 'Syncing…' : ago !== undefined && ago > 90 ? `Synced ${Math.round(ago / 60)} min ago` : ''}</span>
        <button className="btn icon ghost" onClick={() => showPalette()} aria-label="Search (Ctrl+K)" title="Search pages and tickets (Ctrl+K)"><Icon name="search" size={18} /></button>
        <button className="btn icon ghost" onClick={() => void refresh()} aria-label="Refresh now" title={`Refresh now${ago !== undefined ? ` (synced ${ago < 60 ? 'just now' : Math.round(ago / 60) + ' min ago'})` : ''}`}><Icon name="refresh" size={18} /></button>
        <button className={`btn icon ghost bell ${view === 'notifications' ? 'on' : ''}`} onClick={() => go('notifications')} aria-label={`Notifications${notices.length ? `, ${notices.length}` : ''}`} title="Notifications">
          <Icon name="bell" size={20} />
          {notices.length > 0 && <span className={`count ${escalated ? 'alert' : ''}`} aria-hidden="true">{notices.length > 9 ? '9+' : notices.length}</span>}
        </button>
        <ProfileMenu />
      </div>
    </header>
  );
}

/** On a phone, tables show as one card per row; label each cell with its column header so the card reads on its own. */
function useTableLabels() {
  useEffect(() => {
    const label = () => {
      document.querySelectorAll<HTMLTableElement>('main table').forEach((t) => {
        const heads = [...t.querySelectorAll('thead tr:last-child th')].map((h) => (h.textContent ?? '').replace(/[↕↑↓▲▼⇅⬍]/g, '').trim());
        if (!heads.length) return;
        t.querySelectorAll('tbody tr').forEach((r) => {
          let col = 0;
          for (const c of r.children as HTMLCollectionOf<HTMLTableCellElement>) {
            const h = heads[col] ?? '';
            if (c.getAttribute('data-label') !== h) c.setAttribute('data-label', h);
            col += c.colSpan || 1;
          }
        });
      });
    };
    let queued = 0;
    const obs = new MutationObserver(() => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; label(); }); });
    obs.observe(document.body, { childList: true, subtree: true });
    label();
    return () => { obs.disconnect(); cancelAnimationFrame(queued); };
  }, []);
}

/** Pages that share a top-bar tab (Board / By priority, Intake / Assign / Duplicates, ...) switch here. */
function SubTabs({ sectionId }: { sectionId?: string }) {
  const { view, go } = useNav();
  const { role, state, me } = useHub();
  const tab = tabOf(sectionOf(role, view, sectionId, state.config, me), view);
  if (!tab?.sub) return null;
  return (
    <nav className="sub-tabs" aria-label={`${tab.label} views`}>
      {tab.sub.map((x) => (
        <button key={x.view} aria-current={x.view === view ? 'page' : undefined} onClick={() => go(x.view)}>{x.label}</button>
      ))}
    </nav>
  );
}

function Shell() {
  const { error, role, state, me, lastSync, store, readOnly, commit, viewAs } = useHub();
  useAppearanceSync();
  const meP = findPerson(state.config, me);
  useEffect(() => {
    if (meP) splash.user(meP.name, initials(meP, me), avatarColor(me, state.config), meP.avatar);
    if (lastSync || error) splash.ready(); // on a failed first read too: the welcome screen must not cover the error
  }, [meP, me, state.config, lastSync, error]);
  // First time on the desktop icon with no avatar chosen: use the Windows account picture (they can change it).
  useEffect(() => {
    if (viewAs || !lastSync || readOnly || !store.windowsPicture || !meP || meP.avatar !== undefined) return;
    const key = 'cwh.winpicTried.' + me;
    try { if (localStorage.getItem(key)) return; } catch { return; }
    let cancelled = false;
    const done = () => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } };
    void (async () => {
      try {
        const blob = await store.windowsPicture!();
        if (cancelled) return;
        if (!blob) return done(); // Windows has no picture: don't ask again
        // Only mark it done once saved, so a reload mid-way tries again next time.
        if (await commit([{ type: 'profile.set', data: { photo: await toAvatarPhoto(blob) } }])) done();
      } catch { /* try again next time */ }
    })();
    return () => { cancelled = true; };
  }, [viewAs, lastSync, readOnly, store, meP, me, commit]);
  useDesktopAlerts();
  useCopyLinks();
  useTableLabels();
  const [route, setRoute] = useState(() => (location.hash.length > 2 ? parseHash(location.hash) : { view: homeFor(role), param: undefined }));
  const [collapsed, setCollapsed] = useState(getCollapsed);
  const toggle = () => setCollapsed((c) => { try { localStorage.setItem('cwh.navCollapsed', c ? '0' : '1'); } catch { /* ignore */ } return !c; });
  const allowed = canOpen(role, route.view, state.config, me);
  // Remember which section you're in, so a page shared by two sections (All tickets) doesn't jump the menu.
  const [sectionId, setSectionId] = useState<string | undefined>(() => sectionOf(role, route.view, undefined, state.config, me)?.id);
  useEffect(() => {
    setSectionId((prev) => sectionOf(role, route.view, prev, state.config, me)?.id);
  }, [role, route.view, state.config]);
  useEffect(() => {
    if (!allowed) location.replace('#/' + homeFor(role));
  }, [allowed, role]);
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = useCallback((v: View, p?: string) => {
    location.hash = `/${v}${p ? '/' + encodeURIComponent(p) : ''}`;
  }, []);
  useEffect(() => {
    markSeen(route.view);
    document.title = `${{ overview: 'Overview', rotation: 'Rotation', timeoff: 'Time off', priorities: 'Priorities', teamscore: 'Team score', notifications: 'Notifications', standup: 'Stand-up', training: 'Training', pandahq: 'Panda HQ', projects: 'Projects', tickets: 'All tickets', trends: 'Trends', explore: 'Ask', offpath: 'Off-path work', routines: 'Routine work', report: 'Monthly report', bulkgrade: 'Grade in bulk', assign: 'Assign', mystats: 'My stats', interrupts: 'Interruptions', backlog: 'Project backlog', review: 'Ticket review', sprint: 'Sprint', dupes: 'Duplicate work', capacity: 'Capacity', leader: 'Leadership', sweep: 'Catch-up', alloc: 'Allocation', room: 'Team room', board: 'Board', mine: 'My work', triage: 'Triage', team: 'Team', metrics: 'Metrics', audit: 'Audit log', rules: 'Behind the curtain', settings: 'Settings', list: 'Needs you' }[route.view]} · Core Work Hub`;
    (document.querySelector('main') as HTMLElement | null)?.focus({ preventScroll: true });
  }, [route.view]);
  return (
    <NavCtx.Provider value={{ ...route, go }}>
      <PresenceProvider>
      <UiProvider>
      <MiniStayProvider>
        <div className={`app ${collapsed ? 'collapsed' : ''}`}>
          <ErrorBoundary fallback={<nav className="sidebar" aria-label="Menu"><a className="btn" href="#/overview" style={{ margin: 12 }}>Overview</a></nav>}><Sidebar collapsed={collapsed} onToggle={toggle} sectionId={sectionId} /></ErrorBoundary>
          <main className="main" tabIndex={-1} style={{ outline: 'none' }}>
            <ErrorBoundary fallback={null}><TopBar sectionId={sectionId} /></ErrorBoundary>
            {error && <div className="banner error row wrap" role="alert" style={{ margin: '16px 28px 0', gap: 12 }}><span className="grow">{error}</span><RestartButton store={store} /></div>}
            {store.otherComputer && <div className="banner info" role="status" data-testid="other-computer" style={{ margin: '16px 28px 0' }}>{otherComputerMessage(store.otherComputer)}</div>}
            {allowed && <ErrorBoundary key={route.view}>
              {route.view === 'board' && <Board />}
              {route.view === 'mine' && <MyWork />}
              {route.view === 'triage' && <Triage />}
              {route.view === 'team' && <Team />}
              {route.view === 'overview' && <Overview />}
              {route.view === 'rotation' && <Rotation />}
              {route.view === 'timeoff' && <TimeOff />}
              {route.view === 'priorities' && <Priorities />}
              {route.view === 'standup' && <Standup />}
              {route.view === 'training' && <Training />}
              {route.view === 'pandahq' && (isOn(state.config, 'pandaplus') ? <PandaHQPlus /> : <PandaHQ />)}
              {route.view === 'teamscore' && <TeamScore />}
              {route.view === 'notifications' && <Notifications />}
              {route.view === 'audit' && <Audit />}
              {route.view === 'rules' && <Rules />}
              {route.view === 'settings' && <Settings />}
              {route.view === 'list' && <NeedsList />}
              {route.view === 'projects' && <Projects />}
              {route.view === 'tickets' && <Tickets />}
              {route.view === 'trends' && <Trends />}
              {route.view === 'explore' && <Explore />}
              {route.view === 'offpath' && <OffPath />}
              {route.view === 'routines' && <Routines />}
              {route.view === 'report' && <Report />}
              {route.view === 'leader' && <Leadership />}
              {route.view === 'sweep' && <Sweep />}
              {route.view === 'alloc' && <Allocation />}
              {route.view === 'room' && <TeamRoom />}
              {route.view === 'bulkgrade' && <BulkGrade />}
              {route.view === 'assign' && <Assign />}
              {route.view === 'mystats' && <MyStats />}
              {route.view === 'interrupts' && <Interruptions />}
              {route.view === 'backlog' && <Backlog />}
              {route.view === 'review' && <Review />}
              {route.view === 'sprint' && <Sprint />}
              {route.view === 'dupes' && <Dupes />}
              {route.view === 'capacity' && <Capacity />}
            </ErrorBoundary>}
          </main>
        </div>
        <PreviewBar />
        <RestartOverlay />
        <Toaster />
        <ErrorBoundary fallback={null}><Celebrations /></ErrorBoundary>
        <ErrorBoundary fallback={null}><TourHost /></ErrorBoundary>
        <ErrorBoundary fallback={null}><Welcome /></ErrorBoundary>
        <ErrorBoundary fallback={null}><PriorityAlerts /></ErrorBoundary>
        <ErrorBoundary fallback={null}><Alerts /></ErrorBoundary>
        <ErrorBoundary fallback={null}><CloseOutAuto /></ErrorBoundary>
        <ErrorBoundary fallback={null}><RoutineRunner /></ErrorBoundary>
        <ErrorBoundary fallback={null}><CommandPalette /></ErrorBoundary>
        <ErrorBoundary fallback={null}><WeeklyAutoPost /></ErrorBoundary>
      </MiniStayProvider>
      </UiProvider>
      </PresenceProvider>
    </NavCtx.Provider>
  );
}

// ------------------------------------------------------------------ gates: folder -> config -> identity

type Gate =
  | { k: 'loading' }
  | { k: 'helper'; err: string }
  | { k: 'connect'; unsupported: boolean; err?: string }
  | { k: 'reconnect'; handle: FileSystemDirectoryHandle }
  | { k: 'noconfig'; store: HubStore }
  | { k: 'ready'; store: HubStore; config: HubConfig };

const params = new URLSearchParams(location.search);

/** The Edge fallback (no desktop icon) is view-only: identity there is a name picked from a list,
 *  so it can't be trusted to write. Changes go through the desktop icon, which writes as the Windows user. */
async function openFolder(handle: FileSystemDirectoryHandle): Promise<HubStore> {
  if ((await handle.queryPermission({ mode: 'read' })) !== 'granted' && (await handle.requestPermission({ mode: 'read' })) !== 'granted')
    throw new Error('Folder access was not granted.');
  return new FolderStore(handle, 'folder', false);
}

export function App() {
  const [gate, setGate] = useState<Gate>({ k: 'loading' });
  const [me, setMe] = useState<string | undefined>(() => params.get('as') ?? (() => { try { return localStorage.getItem('cwh.me') ?? undefined; } catch { return undefined; } })());
  // The pick is saved twice (localStorage + IndexedDB) so it's a one-time choice on each PC.
  useEffect(() => {
    if (!me) void loadIdentity().then((u) => u && setMe((cur) => cur ?? u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const withStore = async (store: HubStore) => {
    const config = await store.readConfig();
    setGate(config ? { k: 'ready', store, config } : { k: 'noconfig', store });
  };

  useEffect(() => {
    (async () => {
      try {
        // Desktop icon: the Python launcher serves the page and writes the folder as the Windows user.
        if (launcherMode()) {
          const ls = await new LauncherStore(launcherKey()!).init();
          setMe(ls.user);
          return withStore(ls);
        }
        if (params.has('demo') || localStorage.getItem('cwh.mode') === 'demo') return withStore(new DemoStore(demoSeed));
        if (params.get('store') === 'opfs') {
          const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('hub', { create: true });
          return withStore(new FolderStore(root, 'opfs', true));
        }
        if (!fsAccessSupported()) return setGate({ k: 'connect', unsupported: true });
        const h = await loadHandle();
        if (!h) return setGate({ k: 'connect', unsupported: false });
        if ((await h.queryPermission({ mode: 'read' })) === 'granted') return withStore(new FolderStore(h, 'folder', false));
        setGate({ k: 'reconnect', handle: h });
      } catch (e) {
        if (launcherMode()) return setGate({ k: 'helper', err: (e as Error).message });
        setGate({ k: 'connect', unsupported: !fsAccessSupported(), err: (e as Error).message });
      }
    })();
  }, []);

  const pick = async () => {
    try {
      const h = await window.showDirectoryPicker({ id: 'core-work-hub', mode: 'read' });
      await saveHandle(h);
      await withStore(await openFolder(h));
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') setGate({ k: 'connect', unsupported: false, err: (e as Error).message });
    }
  };
  const demo = () => {
    try { localStorage.setItem('cwh.mode', 'demo'); } catch { /* ignore */ }
    void withStore(new DemoStore(demoSeed));
  };
  const showsHub = gate.k === 'ready' && !!(me && findPerson(gate.config, me));
  useEffect(() => {
    if (gate.k !== 'loading' && !showsHub) splash.ready();
  }, [gate.k, showsHub]);

  const leaveDemo = () => {
    localStorage.removeItem('cwh.mode');
    location.search = '';
  };

  if (gate.k === 'loading') return <div className="gate"><span className="muted">Loading…</span></div>;

  if (gate.k === 'helper')
    return (
      <div className="gate">
        <div className="gate-card">
          <div className="brand"><BrandMark />Core Work Hub</div>
          <h1>Start the hub from your desktop icon</h1>
          <p style={{ margin: 0 }}>{gate.err}</p>
        </div>
      </div>
    );

  if (gate.k === 'connect' || gate.k === 'reconnect')
    return (
      <div className="gate">
        <div className="gate-card">
          <div className="brand"><BrandMark />Core Work Hub</div>
          {gate.k === 'reconnect' ? (
            <>
              <h1>Reconnect to the shared folder</h1>
              <p className="muted" style={{ margin: 0 }}>Edge needs your OK once per session to read <strong>{gate.handle.name}</strong>. Choose “Allow on every visit” to skip this next time.</p>
              <button className="btn primary" onClick={async () => { try { await withStore(await openFolder(gate.handle)); } catch (e) { setGate({ k: 'connect', unsupported: false, err: (e as Error).message }); } }}>
                <Icon name="folder" /> Reconnect to {gate.handle.name}
              </button>
              <button className="btn ghost" onClick={pick}>Choose a different folder</button>
            </>
          ) : gate.unsupported ? (
            <>
              <h1>Open this page in Microsoft Edge</h1>
              <p className="muted" style={{ margin: 0 }}>The hub uses Edge’s built-in folder access to read and write the shared folder. This browser doesn’t have it.</p>
              <button className="btn" onClick={demo}>Look around with demo data</button>
            </>
          ) : (
            <>
              <h1>Connect the shared folder</h1>
              <p className="muted" style={{ margin: 0 }}>
                Pick the Core Work Hub folder on the shared drive (the folder that holds this page and <code>hub-config.json</code>). Edge asks once and remembers it. In Edge the hub is view only; to make changes, open it from the <strong>Core Work Hub</strong> desktop icon.
              </p>
              {gate.err && <div className="banner error" role="alert">{gate.err}</div>}
              <button className="btn primary" onClick={pick}><Icon name="folder" /> Choose the shared folder</button>
              <button className="btn" onClick={demo}>Try it with demo data instead</button>
            </>
          )}
        </div>
      </div>
    );

  if (gate.k === 'noconfig')
    return (
      <div className="gate">
        <div className="gate-card">
          <h1>No hub-config.json in “{gate.store.label}”</h1>
          <p className="muted" style={{ margin: 0 }}>
            This folder hasn’t been set up. If it’s the right folder, create a starter config (people, roles, WIP limits and a sample ownership map) and edit the usernames afterwards.
          </p>
          <button className="btn primary" disabled={!gate.store.writable} onClick={async () => { await gate.store.writeConfig(defaultConfig()); await withStore(gate.store); }}>
            Create starter hub-config.json
          </button>
          <button className="btn" onClick={pick}>Choose a different folder</button>
        </div>
      </div>
    );

  const config = gate.config;
  const person = me ? findPerson(config, me) : undefined;
  if (!person && gate.store.kind === 'launcher')
    return (
      <div className="gate">
        <div className="gate-card">
          <div className="brand"><BrandMark />Core Work Hub</div>
          <h1>You’re not on the hub yet</h1>
          <p style={{ margin: 0 }}>
            You’re signed in to Windows as <code>{gate.store.user}</code>, but that username isn’t in <code>hub-config.json</code>. Ask Nick to add it (people → username), then open the hub again.
          </p>
        </div>
      </div>
    );
  if (!person)
    return (
      <div className="gate">
        <div className="gate-card">
          <div className="brand"><BrandMark />Core Work Hub</div>
          <h1>Who are you?</h1>
          <p className="muted" style={{ margin: 0 }}>Your changes are saved to your own file, <code>changes/&lt;your username&gt;.jsonl</code>, and signed with your name in the audit log.</p>
          <div className="people">
            {config.people.map((p) => (
              <button key={p.username} onClick={() => { void saveIdentity(p.username); setMe(p.username); }}>
                <Avatar user={p.username} config={config} />
                <span className="grow">{p.name}<br /><span className="small muted" style={{ fontWeight: 500 }}>{p.role === 'manager' ? 'Manager' : p.role === 'viewer' ? 'Viewer' : 'Analyst'} · {p.username}</span></span>
              </button>
            ))}
          </div>
          {gate.store.kind === 'demo' && <button className="btn ghost" onClick={leaveDemo}>Leave demo and connect the real folder</button>}
        </div>
      </div>
    );

  return (
    <HubProvider
      key={gate.store.label + person.username}
      store={gate.store}
      config={config}
      me={person.username}
      onSignOut={() => {
        if (!confirm(`You're signed in as ${person.name}. Change who you are on this PC? Only do this if this isn't your computer.`)) return;
        void saveIdentity(null);
        setMe(undefined);
      }}
    >
      <Shell />
    </HubProvider>
  );
}
