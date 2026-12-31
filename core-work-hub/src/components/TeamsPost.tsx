// Posting to the team's Teams channel through the desktop helper (the webhook address stays on the manager's PC).
// Also runs the optional automatic posts: weekly wins on Monday mornings, the stand-up agenda each workday.
import { useEffect, useState } from 'react';
import { useHub } from '../store/hub';
import { standup, standupText } from '../model/priority';
import { isOn } from '../model/features';
import { todayISO } from '../model/logic';
import { Icon, toast } from './ui';

let cached: Promise<boolean> | undefined;
export function useTeamsReady() {
  const { store } = useHub();
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!store.teamsStatus) return;
    cached ??= store.teamsStatus().then((s) => s.configured).catch(() => false);
    void cached.then(setOk);
  }, [store]);
  return ok;
}

export function PostToTeams({ text, label = 'Post to Teams' }: { text: () => string; label?: string }) {
  const { store, readOnly } = useHub();
  const ready = useTeamsReady();
  const [busy, setBusy] = useState(false);
  if (!ready || !store.teamsPost || readOnly) return null;
  return (
    <button className="btn sm" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await store.teamsPost!(text()); toast('Posted to the Teams channel.'); } catch (e) { toast((e as Error).message); }
      setBusy(false);
    }}><Icon name="chat" size={15} /> {busy ? 'Posting…' : label}</button>
  );
}

const pref = (k: string) => { try { return localStorage.getItem('cwh.autopost.' + k) === '1'; } catch { return false; } };
const setPref = (k: string, v: boolean) => { try { localStorage.setItem('cwh.autopost.' + k, v ? '1' : '0'); } catch { /* ignore */ } };
const once = (k: string) => { try { if (localStorage.getItem(k)) return false; localStorage.setItem(k, '1'); return true; } catch { return false; } };

/** Settings → Teams channel posts (manager, on the PC with the webhook). */
export function TeamsSettings() {
  const { store, role } = useHub();
  const ready = useTeamsReady();
  const [file, setFile] = useState('');
  const [weekly, setWeekly] = useState(() => pref('weekly'));
  const [daily, setDaily] = useState(() => pref('standup'));
  useEffect(() => { void store.teamsStatus?.().then((s) => setFile(s.file)).catch(() => {}); }, [store]);
  if (role !== 'manager' || store.kind !== 'launcher') return null;
  return (
    <section className="panel" aria-labelledby="tm-h">
      <div className="panel-head"><h2 id="tm-h" className="grow">Teams channel posts</h2><span className={`chip ${ready ? 'ok' : 'src'}`}>{ready ? 'Connected on this PC' : 'Not set up'}</span></div>
      <div style={{ padding: 16 }} className="stack">
        {ready ? (
          <>
            <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={weekly} onChange={(e) => { setWeekly(e.target.checked); setPref('weekly', e.target.checked); }} /> Post the weekly wins every Monday morning</label>
            <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={daily} onChange={(e) => { setDaily(e.target.checked); setPref('standup', e.target.checked); }} /> Post the stand-up agenda each workday morning</label>
            <p className="small muted" style={{ margin: 0 }}>Posts go out from this PC while the hub is open here. Post to Teams buttons also appear next to Copy on the Overview and the Stand-up.</p>
          </>
        ) : (
          <ol className="small" style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <li>In the team’s Teams channel: <strong>⋯ → Workflows</strong> (or Connectors) → <strong>Post to a channel when a webhook request is received</strong>. Copy the webhook address it gives you.</li>
            <li>On this PC, save that address as the only line of <code>{file || '%LOCALAPPDATA%\\CoreWorkHub\\teams-webhook.txt'}</code>. Keep it private: anyone with it can post to the channel.</li>
            <li>Restart the connection (your picture → Restart the connection). This section then shows Connected.</li>
          </ol>
        )}
      </div>
    </section>
  );
}

/** Runs the automatic posts on the manager's PC. */
export function TeamsAutoPoster({ weeklyText }: { weeklyText: () => string }) {
  const { store, role, state, lastSync } = useHub();
  const ready = useTeamsReady();
  useEffect(() => {
    if (!ready || role !== 'manager' || !lastSync || !store.teamsPost) return;
    const now = new Date();
    const day = now.getDay();
    if (day === 0 || day === 6 || now.getHours() < 8) return;
    const today = todayISO(now);
    // Marked as posted up front (so two refreshes can't post twice), and unmarked if Teams didn't take it, so a
    // failed post is tried again at the next refresh and mentioned once.
    const send = (key: string, what: string, text: string) => {
      if (!once(key)) return;
      void store.teamsPost!(text).catch((e: Error) => {
        try { localStorage.removeItem(key); } catch { /* ignore */ }
        if (!sessionStorage.getItem(key + '.told')) { try { sessionStorage.setItem(key + '.told', '1'); } catch { /* ignore */ } toast(`The ${what} didn’t post to Teams (${e.message}). The hub will try again.`); }
      });
    };
    if (pref('weekly') && day === 1) send('cwh.posted.weekly.' + today, 'weekly summary', weeklyText());
    if (pref('standup') && isOn(state.config, 'standup')) send('cwh.posted.standup.' + today, 'stand-up', standupText(state, standup(state, now), now));
  }, [ready, role, lastSync]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
