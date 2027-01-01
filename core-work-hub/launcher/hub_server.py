"""
Core Work Hub launcher (Python 3.8+, standard library only).

Started by "Core Work Hub.bat" from the desktop icon. It serves the hub page from the shared folder at
http://127.0.0.1:<port>/ and does the reading and writing in that folder for the browser, so there is no Edge
folder permission, no Edge policy to change, and no name to pick: changes are written as the logged-in Windows
user.

Safety:
  * Listens on 127.0.0.1 only: other PCs can't reach it.
  * Every API call must carry the one-time key the launcher gave the browser it opened (X-Hub-Key), and requests
    from other web pages (another Origin) are refused, so other sites or local apps can't drive it.
  * It writes only: changes/<your Windows username>.jsonl (append-only), and, for the manager's screens,
    hub-config.json and tickets.json. Nothing else in the folder can be touched.
  * It stops by itself after 30 minutes with no browser activity. The icon starts it again.
  * With "Safe on two computers" on (features.twoPc in hub-config.json): one writer at a time per change file, and a
    second computer signed in as the same person is view-only. It also writes changes/<your username>.session.

Usage (the .bat does this):  pythonw hub_server.py [--folder <shared folder>] [--browser edge|default]
"""

import argparse
import datetime
import getpass
import hashlib
import html as htmllib
import http.server
import json
import os
import re
import secrets
import socket
import socketserver
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser

IDLE_EXIT_SECONDS = 30 * 60
STATE_DIR = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "CoreWorkHub")
STATE_FILE = os.path.join(STATE_DIR, "launcher.json")
WHOLE_FILES = {"hub-config.json", "tickets.json"}
SAFE_NAME = re.compile(r"^[a-z0-9._-]+$")
# Export files dropped in <hub>\import\ for auto-import (read-only for the page).
TRAINING_NAME = re.compile(r"^[a-z0-9-]{1,40}\.(mp4|webm)$")
IMPORT_NAME = re.compile(r"^[\w .()&+-]{1,120}\.(csv|xlsx)$", re.IGNORECASE)


def windows_username():
    """DOMAIN\\user -> user, lowercase: the same rule the hub uses for change files."""
    name = os.environ.get("USERNAME") or getpass.getuser()
    return re.sub(r"[^a-z0-9._-]", "_", name.split("\\")[-1].lower())


_log_seen = {}  # message -> [last written, repeats skipped since]


def log(msg):
    # The same line again within a minute (e.g. every save while the I: drive is offline) is counted, not written.
    now = time.time()
    seen = _log_seen.get(msg)
    if seen and now - seen[0] < 60:
        seen[1] += 1
        return
    _log_seen[msg] = [now, 0]
    if seen and seen[1]:
        msg += f" (and {seen[1]} more like it in the minute before)"
    if len(_log_seen) > 500:
        _log_seen.clear()
    try:
        os.makedirs(STATE_DIR, exist_ok=True)
        lp = os.path.join(STATE_DIR, "launcher.log")
        if os.path.exists(lp) and os.path.getsize(lp) > 2 * 1024 * 1024:  # keep one old file, not an ever-growing log
            os.replace(lp, lp + ".1")
        with open(lp, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")
    except OSError:
        pass


HASH_TAIL = re.compile(r',"_h":"([0-9a-f]{64})"\}\s*$')


def line_hash(line):
    """The chain hash a change-file line ends with, or (older, unstamped lines) the SHA-256 of the line itself."""
    m = HASH_TAIL.search(line)
    return m.group(1) if m else hashlib.sha256(line.strip().encode("utf-8")).hexdigest()


def last_line(path, whole=False):
    """The last non-empty line of a file (reads only the tail). whole: only a line that is finished (ends with a
    line break), so a file caught in the middle of someone's save gives the line before, not half a line."""
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            back = min(size, 65536)
            f.seek(size - back)
            tail = f.read().decode("utf-8", "replace")
    except FileNotFoundError:
        return ""
    rows = tail.split("\n")
    if whole and not tail.endswith("\n"):
        rows = rows[:-1]
    lines = [x for x in rows if x.strip()]
    return lines[-1] if lines else ""


def stamp_lines(lines, prev, witness, not_before=None):
    """Tamper-evident change lines. Each event gets the helper's clock (_t, so a PC clock set back can't backdate
    anything), the previous line's hash (_p), the latest hash of every other change file (_w: other files vouch for
    this one and the other way round), and its own hash (_h) over the exact bytes before it. Whatever the page sent
    in those fields is dropped first."""
    out = []
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    if not_before and not_before > now:  # two computers, one file: never earlier than the line before (see append_as_one_writer)
        now = not_before
    for ln in lines:
        obj = json.loads(ln)
        if not isinstance(obj, dict):
            raise ValueError("each line must be a JSON object")
        for k in ("_t", "_p", "_h", "_w"):
            obj.pop(k, None)
        obj["_t"] = now
        obj["_p"] = prev or "start"
        if witness:
            obj["_w"] = witness
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
        h = hashlib.sha256(body.encode("utf-8")).hexdigest()
        out.append(body[:-1] + ',"_h":"' + h + '"}')
        prev = h
    return out


def witness_of(changes_dir, me, whole=False):
    """First 16 hex of the latest hash of every other person's change file."""
    w = {}
    try:
        names = sorted(os.listdir(changes_dir))
    except FileNotFoundError:
        return w
    for fn in names:
        if not fn.endswith(".jsonl") or fn[:-6] == me or not SAFE_NAME.match(fn[:-6]):
            continue
        ll = last_line(os.path.join(changes_dir, fn), whole)
        if ll:
            w[fn[:-6]] = line_hash(ll)[:16]
    return w


def replace_file(tmp, dest, tries=15):
    """Swap tmp in for dest. On a network share Windows refuses the swap while anyone has dest open (the hub
    reading it, Notepad, Explorer's preview, antivirus), so retry for a few seconds, then write dest in place."""
    for i in range(tries):
        try:
            os.replace(tmp, dest)
            return
        except PermissionError:
            time.sleep(0.2 * (i + 1) if i < 5 else 0.5)
    with open(tmp, "rb") as src:
        data = src.read()
    with open(dest, "r+b" if os.path.exists(dest) else "wb") as f:
        f.write(data)
        f.truncate()
        f.flush()
        os.fsync(f.fileno())
    try:
        os.remove(tmp)
    except OSError:
        pass


# ---------------------------------------------------------------- safe on two computers (features.twoPc)
# The same person with the hub open on two PCs means two helpers adding to one change file. Two things keep that
# safe, both only when the team's "Safe on two computers" switch is on:
#   1. One writer at a time. The change file is opened so that no one else can open it for writing until this helper
#      has read its real last line, added the new lines and closed it. The file server enforces that, and lets go by
#      itself if the PC holding it dies. Nothing is created, renamed or deleted for it: under the folder lockdown
#      (Set-HubPermissions.ps1) people can add files to changes\ but can never delete one, so a lock FILE that is
#      made and removed would work exactly once.
#   2. One computer at a time. changes\<user>.session says which PC has the hub open for writing (overwritten in
#      place, never deleted). A second PC is view-only until the first closes or stops refreshing it.
LOCK_WAIT_SECONDS = 8.0       # how long a save waits for the other computer before saying so
SESSION_REFRESH_SECONDS = 20  # the PC that holds the session rewrites its marker this often
SESSION_STALE_SECONDS = 90    # a marker that hasn't changed for this long (by this PC's own clock) is abandoned
SESSION_OLD_SECONDS = 600     # ...or whose time is this far behind this PC's clock (domain PCs agree within 5 minutes)
SESSION_TICK_SECONDS = 5
PAGE_QUIET_SECONDS = 120      # no request from the page for this long: the tab is closed or asleep, let go
PAGE_CLOSED_SECONDS = 25      # the page said it was closing and nothing came after (longer than a second tab's 20s refresh)
PAGE_STRAGGLER_SECONDS = 3    # requests already on their way when the page closed don't count as "came after"
CLOCK_SLACK_SECONDS = 300     # two PCs' clocks may differ by this much without the audit trail's times going backwards
if os.environ.get("CWH_TEST_TWOPC"):  # tests: "lock wait,refresh,stale,tick,page closed" in seconds
    (LOCK_WAIT_SECONDS, SESSION_REFRESH_SECONDS, SESSION_STALE_SECONDS, SESSION_TICK_SECONDS,
     PAGE_CLOSED_SECONDS) = (float(x) for x in os.environ["CWH_TEST_TWOPC"].split(","))
BUSY_MESSAGE = "Another computer is saving. Try again."


class FileBusy(Exception):
    """Someone else has the change file open for writing right now."""


def machine_name():
    name = os.environ.get("CWH_MACHINE") or os.environ.get("COMPUTERNAME") or socket.gethostname() or "another computer"
    return re.sub(r"[^A-Za-z0-9._-]", "_", name)[:40] or "another-computer"


def view_only_message(machine):
    return f"Core Work Hub is open on another computer ({machine}). This one is view-only until that one closes."


def open_for_one_writer(path):
    """Open (or create) a file for reading and writing so that nobody else can open it for writing until it is
    closed. Readers are not blocked. Raises FileBusy when another writer has it. Returns a file descriptor."""
    if os.name == "nt":
        import ctypes
        import msvcrt
        from ctypes import wintypes

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        create = k32.CreateFileW
        create.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
        create.restype = wintypes.HANDLE
        # GENERIC_READ | GENERIC_WRITE, share: FILE_SHARE_READ only (no second writer), OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL.
        # The share mode is checked by the file server when the file is opened, and dropped when the handle closes
        # or the process ends.
        h = create(path, 0x80000000 | 0x40000000, 0x00000001, None, 4, 0x00000080, None)
        if h is None or h == ctypes.c_void_p(-1).value:
            err = ctypes.get_last_error()
            if err in (32, 33):  # ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION
                raise FileBusy()
            raise ctypes.WinError(err)
        try:
            return msvcrt.open_osfhandle(h, 0)  # a binary descriptor; what it may do was set by CreateFileW above
        except Exception:
            close = k32.CloseHandle
            close.argtypes = [wintypes.HANDLE]
            close(h)
            raise
    import fcntl

    fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o666)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        os.close(fd)
        raise FileBusy() from None
    return fd


def wait_for_one_writer(path, wait=None):
    """open_for_one_writer, retried with a growing pause for a few seconds. FileBusy if it never came free."""
    deadline = time.monotonic() + (LOCK_WAIT_SECONDS if wait is None else wait)
    pause = 0.004
    while True:
        try:
            return open_for_one_writer(path)
        except FileBusy:
            if time.monotonic() >= deadline:
                raise
            time.sleep(pause * (0.5 + secrets.randbelow(1000) / 1000.0))
            pause = min(pause * 1.7, 0.4)


def _tail_of(fd, size, back=65536):
    os.lseek(fd, max(0, size - back), os.SEEK_SET)
    want = min(size, back)
    parts = []
    while want > 0:
        b = os.read(fd, want)
        if not b:
            break
        parts.append(b)
        want -= len(b)
    return b"".join(parts)


def append_as_one_writer(path, incoming, changes_dir, user):
    """Add stamped lines to the change file while holding it as its only writer: the chain continues from what is
    really on disk, and the whole addition goes out in one write. FileBusy if another computer kept hold of it."""
    witness = witness_of(changes_dir, user, whole=True)  # read first: the file is held for as short a time as possible
    fd = wait_for_one_writer(path)
    try:
        if os.environ.get("CWH_TEST_DIE_HOLDING") and _count_held() == int(os.environ["CWH_TEST_DIE_HOLDING"]):
            os._exit(9)  # tests: this PC dies while it holds the file
        size = os.lseek(fd, 0, os.SEEK_END)
        back = 65536
        tail = _tail_of(fd, size, back) if size else b""
        while back < size and b"\n" not in tail.rstrip():  # a very long last line: read back until all of it is here
            back *= 8
            tail = _tail_of(fd, size, back)
        prefix = "\n" if tail and not tail.endswith(b"\n") else ""
        rows = [x for x in tail.decode("utf-8", "replace").split("\n") if x.strip()]
        ll = rows[-1] if rows else ""
        # Two PCs' clocks differ by a little. A line may not be stamped earlier than the line before it (the audit
        # check reads that as tampering), so within the slack the later of the two times is used. A bigger gap is
        # left alone and shows up in the check, as it always did.
        floor = None
        try:
            t = json.loads(ll).get("_t") if ll else None
            if isinstance(t, str) and re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$", t):
                last = datetime.datetime.strptime(t, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=datetime.timezone.utc)
                ahead = (last - datetime.datetime.now(datetime.timezone.utc)).total_seconds()
                if 0 < ahead <= CLOCK_SLACK_SECONDS:
                    floor = t
        except (ValueError, AttributeError):
            pass  # an older or damaged last line: nothing to go by
        lines = "\n".join(stamp_lines(incoming, line_hash(ll) if ll else None, witness, floor)) + "\n"
        data = (prefix + lines).encode("utf-8")
        os.lseek(fd, 0, os.SEEK_END)
        view = memoryview(data)
        while view:
            view = view[os.write(fd, view):]
        os.fsync(fd)
    finally:
        os.close(fd)  # closing is what lets the next writer in


_held = [0]


def _count_held():
    _held[0] += 1
    return _held[0]


class Session:
    """Which of this person's computers has the hub open for writing: changes/<user>.session, rewritten in place."""

    def __init__(self, hub):
        self.hub = hub
        self.id = secrets.token_hex(8)
        self.machine = machine_name()
        self.mu = threading.Lock()
        self.holding = False
        self.other = None      # the other computer's name while this one is view-only
        self.wrote = 0.0       # monotonic time of this helper's last marker write
        self.checked = 0.0
        self.n = 0
        self.watch = None      # (the other PC's marker as last read, when this PC first saw exactly that)
        self.closed_mark = None
        self.local = None      # (pid in a marker from this same PC, when looked up, is it a running helper?)
        self.ticker = None
        self.said = set()

    def path(self):
        return os.path.join(self.hub.path("changes"), self.hub.user + ".session")

    @staticmethod
    def _name(m):
        return re.sub(r"[^A-Za-z0-9._-]", "_", str(m.get("machine") or ""))[:40] or "another-computer"

    def say(self, code):
        if code not in self.said:
            self.said.add(code)
            log(f"session: {code}")

    def _read(self):
        """(marker or None when there is none, its text). Raises OSError/ValueError when it can't be read just now."""
        try:
            with open(self.path(), encoding="utf-8") as f:
                raw = f.read(2048)
        except FileNotFoundError:
            return None, ""
        if not raw.strip():
            raise ValueError("empty")  # caught mid-rewrite
        m = json.loads(raw)
        if not isinstance(m, dict) or not isinstance(m.get("id"), str):
            raise ValueError("not a marker")
        return m, raw

    def _write(self, state):
        self.n += 1
        rec = {"id": self.id, "machine": self.machine, "pid": os.getpid(), "state": state, "n": self.n,
               "seen": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
        os.makedirs(self.hub.path("changes"), exist_ok=True)
        # Overwritten in place, like the presence file: the folder lockdown lets people write their own file, not delete it.
        with open(self.path(), "w", encoding="utf-8") as f:
            json.dump(rec, f)
        self.wrote = time.monotonic()

    def _abandoned(self, m, raw, now):
        if m.get("machine") == self.machine:
            # Left by an earlier helper on this same PC (Restart Core Work Hub, a crash, a power cut)? Then there is
            # nobody to wait for. Asked of Windows at most every 30 seconds.
            pid = m.get("pid")
            if not self.local or self.local[0] != pid or now - self.local[1] > 30:
                try:
                    self.local = (pid, now, isinstance(pid, int) and pid in helper_pids(self.hub.test_user or self.hub.user))
                except Exception:  # noqa: BLE001
                    self.local = (pid, now, True)
            if not self.local[2]:
                return True
        try:
            seen = datetime.datetime.strptime(str(m.get("seen")), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)
            if (datetime.datetime.now(datetime.timezone.utc) - seen).total_seconds() > SESSION_OLD_SECONDS:
                return True
        except ValueError:
            pass
        # Otherwise go by what this PC sees, not by the other PC's clock: has the marker changed lately?
        if not self.watch or self.watch[0] != raw:
            self.watch = (raw, now)
            return False
        return now - self.watch[1] > SESSION_STALE_SECONDS

    def _claim(self):
        try:
            self._write("open")
        except OSError:
            # Can't write the marker (permissions, share trouble): don't lock the person out over it. The one-writer
            # rule still protects the change file.
            self.say("marker not writable, carrying on without it")
            self.holding, self.other = True, None
            return
        # Two PCs may have claimed in the same moment: the one whose marker is there a moment later has it.
        time.sleep(0.2 + secrets.randbelow(200) / 1000.0)
        try:
            m, _ = self._read()
        except (OSError, ValueError):
            m = {"id": self.id}
        if m and m.get("id") != self.id and m.get("state") == "open":
            self.holding, self.other = False, self._name(m)
            return
        self.holding, self.other, self.watch = True, None, None

    def check(self, fresh=False):
        """(view-only?, the other computer's name). Claims the session when nobody else has it."""
        with self.mu:
            now = time.monotonic()
            if not fresh and now - self.checked < 2:
                return (self.other is not None, self.other)
            self.checked = now
            self._ensure_ticker()
            try:
                m, raw = self._read()
            except (OSError, ValueError):
                return (self.other is not None, self.other)  # unreadable just now: no change
            if m and m.get("id") == self.id and m.get("state") == "open":
                was = self.holding
                self.holding, self.other, self.watch = True, None, None
                if not was or now - self.wrote >= SESSION_REFRESH_SECONDS:
                    try:
                        self._write("open")
                    except OSError:
                        pass
            elif m is None or m.get("state") != "open" or m.get("id") == self.id or self._abandoned(m, raw, now):
                took = m is not None and m.get("id") != self.id
                self._claim()
                if took and self.holding:
                    log("session: took over")
            else:
                if self.holding or self.other is None:
                    log("session: view-only")
                self.holding, self.other = False, self._name(m)
            return (self.other is not None, self.other)

    def release(self):
        """This PC is done (page closed, helper stopping, switch turned off): let the other one in at once."""
        with self.mu:
            self.other = None
            self.checked = 0.0  # the next request looks at the marker again
            if not self.holding:
                return
            self.holding = False
            try:
                m, _ = self._read()
                if m and m.get("id") == self.id:
                    self._write("closed")
            except (OSError, ValueError):
                pass

    def page_said(self, activity):
        """From the page's presence note: "closed" as the window goes away, anything else while it is open."""
        self.closed_mark = self.hub.last_seen if activity == "closed" else None

    def _ensure_ticker(self):
        if self.ticker:
            return
        self.ticker = threading.Thread(target=self._tick, daemon=True)
        self.ticker.start()

    def _tick(self):
        while True:
            time.sleep(SESSION_TICK_SECONDS)
            try:
                hub = self.hub
                quiet = time.time() - hub.last_seen
                shut = self.closed_mark
                gone = quiet > PAGE_QUIET_SECONDS or (shut is not None and hub.last_seen - shut <= PAGE_STRAGGLER_SECONDS and time.time() - shut >= PAGE_CLOSED_SECONDS)
                if gone or not hub.two_pc():
                    self.release()
                else:
                    self.check(fresh=True)
            except Exception as e:  # noqa: BLE001
                self.say(f"tick failed ({type(e).__name__})")


# ---------------------------------------------------------------- Windows account picture
def _sid():
    """The signed-in user's SID, e.g. S-1-5-21-..., via whoami (Windows only)."""
    try:
        out = subprocess.run(["whoami", "/user", "/fo", "csv", "/nh"], capture_output=True, text=True, timeout=5,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
        m = re.search(r"S-1-[0-9-]+", out)
        return m.group(0) if m else None
    except Exception:  # noqa: BLE001
        return None


def _jpegs_in(blob):
    """JPEGs embedded in an .accountpicture-ms file: each runs from one SOI marker to the last EOI before the next."""
    starts = [m.start() for m in re.finditer(rb"\xff\xd8\xff", blob)]
    out = []
    for i, a in enumerate(starts):
        b = starts[i + 1] if i + 1 < len(starts) else len(blob)
        end = blob.rfind(b"\xff\xd9", a, b)
        if end > a:
            out.append(blob[a:end + 2])
    return out


def windows_picture():
    """(bytes, content type) of the user's Windows account picture, or None.

    Windows keeps it in C:\\Users\\Public\\AccountPictures\\<SID>\\{id}-Image<size>.jpg, and the source in
    %APPDATA%\\Microsoft\\Windows\\AccountPictures\\*.accountpicture-ms. Only these fixed places are read."""
    dirs = []
    if os.environ.get("CWH_PICTURE_DIR"):  # tests
        dirs.append(os.environ["CWH_PICTURE_DIR"])
    elif os.name == "nt":
        sid = _sid()
        public = os.environ.get("PUBLIC", r"C:\Users\Public")
        if sid:
            dirs.append(os.path.join(public, "AccountPictures", sid))
        if os.environ.get("APPDATA"):
            dirs.append(os.path.join(os.environ["APPDATA"], "Microsoft", "Windows", "AccountPictures"))
    best = None  # (score, bytes, type): prefer the size closest to 192 px
    for d in dirs:
        try:
            names = os.listdir(d)
        except OSError:
            continue
        for fn in names:
            p = os.path.join(d, fn)
            low = fn.lower()
            try:
                if low.endswith((".jpg", ".jpeg", ".png")) and os.path.getsize(p) < 5_000_000:
                    m = re.search(r"image(\d+)", low)
                    size = int(m.group(1)) if m else 448
                    with open(p, "rb") as f:
                        data = f.read()
                    cand = (abs(size - 192), data, "image/png" if low.endswith(".png") else "image/jpeg")
                elif low.endswith(".accountpicture-ms") and os.path.getsize(p) < 10_000_000:
                    with open(p, "rb") as f:
                        jp = _jpegs_in(f.read())
                    if not jp:
                        continue
                    cand = (100, max(jp, key=len), "image/jpeg")  # the larger of the two (usually 448 px)
                else:
                    continue
            except OSError:
                continue
            if best is None or cand[0] < best[0]:
                best = cand
    return (best[1], best[2]) if best else None


PRESENCE_ACTIVITY = {"active", "idle", "hidden", "closed"}
PRESENCE_MANUAL = {"available", "busy", "dnd", "brb", "out"}
PRESENCE_STATE = {"on", "paused", "stuck"}  # the item a person has on: On it / Paused / Stuck. No minutes, no reasons.
PRESENCE_ITEM = re.compile(r"^[A-Za-z0-9][A-Za-z0-9:._#-]{0,79}$")  # an item id as used in the change files


def clean_presence(raw):
    """Keep only the presence fields the page may set; stamp the time here."""
    raw = raw if isinstance(raw, dict) else {}
    out = {"activity": raw.get("activity") if raw.get("activity") in PRESENCE_ACTIVITY else "active",
           "seen": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")}
    if raw.get("manual") in PRESENCE_MANUAL:
        out["manual"] = raw["manual"]
    note = raw.get("note")
    if isinstance(note, str) and note.strip():
        out["note"] = note.strip()[:80]
    until = raw.get("until")
    if isinstance(until, str) and len(until) <= 40 and re.match(r"^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$", until) and ("manual" in out or "note" in out):
        out["until"] = until
    item = raw.get("item")
    if isinstance(item, str) and PRESENCE_ITEM.match(item):
        out["item"] = item
    if raw.get("state") in PRESENCE_STATE:
        out["state"] = raw["state"]
    return out


class Hub:
    def __init__(self, folder, user):
        self.folder = os.path.abspath(folder)
        self.user = user
        self.key = secrets.token_urlsafe(24)
        self.last_seen = time.time()
        self.stop = None
        self.lock = threading.Lock()
        # How this helper was started, so /api/restart can start a fresh copy the same way.
        self.browser = "edge"
        self.test_user = None
        self.sd = ServiceDesk(self)
        self.session = Session(self)
        self._two_pc = (0.0, False)

    def path(self, name):
        return os.path.join(self.folder, name)

    def two_pc(self):
        """The team's "Safe on two computers" switch: features.twoPc is true in hub-config.json. Re-read every few
        seconds. Off, missing or never readable: off, and the helper works exactly as it did before the switch."""
        at, on = self._two_pc
        if time.monotonic() - at < 5 and at:
            return on
        try:
            with open(self.path("hub-config.json"), encoding="utf-8-sig") as f:
                cfg = json.load(f)
            feats = cfg.get("features") if isinstance(cfg, dict) else None
            on = isinstance(feats, dict) and feats.get("twoPc") is True
        except Exception:  # noqa: BLE001 - mid-save or the share dropped: keep what was last read
            pass
        self._two_pc = (time.monotonic(), on)
        return on

    def view_only(self, fresh=False):
        """(True, the other computer's name) when this person has the hub open for writing on another PC."""
        if not self.two_pc() or os.environ.get("CWH_TEST_TWOPC_LOCK_ONLY"):
            return (False, None)
        return self.session.check(fresh)


def make_handler(hub, port):
    origin_ok = {f"http://127.0.0.1:{port}", f"http://localhost:{port}"}

    class Handler(http.server.BaseHTTPRequestHandler):
        server_version = "CoreWorkHub/1.0"
        timeout = 60  # a local connection that sends nothing is dropped instead of holding a thread forever

        def log_message(self, fmt, *args):  # keep quiet; errors go to launcher.log
            pass

        # ---------------------------------------------------------------- helpers
        def send_file_range(self, path, ctype):
            # Video players ask for byte ranges (seeking). Read only the part asked for, a few MB at a time, not
            # the whole file from the share on every request.
            chunk = 4 * 1024 * 1024
            try:
                size = os.path.getsize(path)
                m = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range") or "")
                if not m or (not m.group(1) and not m.group(2)):
                    start, end, code = 0, size - 1, 200
                elif m.group(1):
                    start, code = int(m.group(1)), 206
                    end = min(int(m.group(2)) if m.group(2) else size - 1, size - 1, start + chunk - 1)
                else:
                    start, end, code = max(0, size - int(m.group(2))), size - 1, 206
                if code == 206 and (start >= size or start > end):
                    return self.send(416, b"", ctype, {"Content-Range": f"bytes */{size}"})
                with open(path, "rb") as f:
                    f.seek(start)
                    data = f.read(max(0, end - start + 1))
            except OSError:
                return self.send(404, "")
            extra = {"Accept-Ranges": "bytes"}
            if code == 206:
                extra["Content-Range"] = f"bytes {start}-{end}/{size}"
            return self.send(code, data, ctype, extra)

        def send(self, code, body=b"", ctype="application/json; charset=utf-8", extra=None):
            if isinstance(body, str):
                body = body.encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def json(self, code, obj):
            self.send(code, json.dumps(obj))

        def authorized(self):
            origin = self.headers.get("Origin")
            if origin and origin not in origin_ok:
                return False
            return secrets.compare_digest(self.headers.get("X-Hub-Key", ""), hub.key)

        def body(self, limit=20 * 1024 * 1024):
            n = int(self.headers.get("Content-Length") or 0)
            if n < 0 or n > limit:
                raise ValueError("request too large")
            return self.rfile.read(n)

        # ---------------------------------------------------------------- routes
        def do_GET(self):
            url = urllib.parse.urlparse(self.path)
            q = urllib.parse.parse_qs(url.query)
            if url.path in ("/", "/index.html"):
                hub.last_seen = time.time()
                # The page itself, straight from the shared folder (so an index.html update reaches everyone).
                try:
                    with open(hub.path("index.html"), "rb") as f:
                        return self.send(200, f.read(), "text/html; charset=utf-8", {"Content-Security-Policy": "frame-ancestors 'none'"})
                except OSError as e:
                    return self.send(500, f"Cannot read index.html in {hub.folder}: {e}", "text/plain; charset=utf-8")
            if url.path == "/favicon.ico":
                return self.send(204)
            if url.path.startswith("/training/"):
                # Lesson videos shipped next to the hub: <hub>\training\<lesson>.mp4 (read-only, no key needed).
                name = urllib.parse.unquote(url.path[len("/training/"):])
                if not TRAINING_NAME.match(name):
                    return self.send(404, "")
                hub.last_seen = time.time()
                return self.send_file_range(os.path.join(hub.path("training"), name), "video/mp4" if name.endswith(".mp4") else "video/webm")
            if not url.path.startswith("/api/"):
                return self.send(404, "{}")
            if not self.authorized():
                return self.json(403, {"error": "This hub session belongs to another window. Use the desktop icon."})
            hub.last_seen = time.time()  # only the hub's own window keeps the helper running
            try:
                if url.path == "/api/whoami":
                    writable = os.access(hub.folder, os.W_OK)
                    who = {"username": hub.user, "folder": hub.folder, "label": os.path.basename(hub.folder.rstrip("\\/")) or hub.folder, "writable": writable}
                    if hub.two_pc():
                        vo, other = hub.view_only()
                        who["twoPc"] = True
                        if vo:  # an older page only knows "writable": it shows Read-only, which is right
                            who.update(writable=False, viewOnly=True, machine=other, message=view_only_message(other))
                    return self.json(200, who)
                if url.path == "/api/ping":
                    return self.json(200, {"ok": True})
                if url.path == "/api/sd/status":
                    return self.json(200, hub.sd.status())
                if url.path == "/api/sd/history":
                    rid = (q.get("rid") or [""])[0]
                    if not SD_RID.match(rid):
                        return self.json(400, {"error": "not a ticket ID"})
                    try:
                        h = hub.sd.history(rid)
                    except PermissionError as e:
                        return self.json(409, {"error": str(e)})
                    except Exception as e:  # noqa: BLE001
                        return self.json(502, {"error": str(e)})
                    log(f"service desk: read history of {rid} ({len(h['items'])} entries)")
                    return self.json(200, h)
                if url.path == "/api/sd/options":
                    # Names for the new ticket form's lists (groups, categories, a category's sub-categories). Read-only.
                    cat = (q.get("category") or [""])[0]
                    if cat and not (len(cat) <= 100 and SD_NAME.match(cat)):
                        return self.json(400, {"error": "not a category name"})
                    try:
                        return self.json(200, hub.sd.options(cat))
                    except PermissionError as e:
                        return self.json(409, {"error": str(e)})
                    except Exception as e:  # noqa: BLE001
                        return self.json(502, {"error": str(e)})
                if url.path == "/api/teams-status":
                    return self.json(200, {"configured": bool(teams_webhook()), "file": TEAMS_FILE})
                if url.path == "/api/import":
                    name = (q.get("name") or [""])[0]
                    if not IMPORT_NAME.match(name) or ".." in name:
                        return self.json(400, {"error": "not allowed"})
                    p = os.path.join(hub.path("import"), name)
                    try:
                        st = os.stat(p)
                    except FileNotFoundError:
                        return self.json(404, {"error": "not found"})
                    if q.get("stat"):
                        return self.json(200, {"lastModified": int(st.st_mtime * 1000), "size": st.st_size})
                    with open(p, "rb") as f:
                        return self.send(200, f.read(), "application/octet-stream")
                if url.path == "/api/windows-picture":
                    pic = windows_picture()
                    if not pic:
                        return self.json(404, {"error": "No Windows account picture found on this PC."})
                    return self.send(200, pic[0], pic[1])
                if url.path == "/api/file":
                    name = (q.get("name") or [""])[0]
                    if name not in WHOLE_FILES:
                        return self.json(400, {"error": "not allowed"})
                    try:
                        with open(hub.path(name), "rb") as f:
                            return self.send(200, f.read())
                    except FileNotFoundError:
                        return self.json(404, {"error": "not found"})
                if url.path == "/api/presence":
                    # Everyone's presence\<user>.json (who's online / away / busy). Small files, read whole.
                    d = hub.path("presence")
                    out = {}
                    if os.path.isdir(d):
                        for fn in os.listdir(d):
                            if not fn.endswith(".json") or not SAFE_NAME.match(fn[:-5]):
                                continue
                            try:
                                fp = os.path.join(d, fn)
                                if os.path.getsize(fp) > 4096:
                                    continue
                                with open(fp, encoding="utf-8") as f:
                                    out[fn[:-5]] = json.load(f)
                            except (OSError, ValueError):
                                continue  # half-written or locked: next poll
                    return self.json(200, out)
                if url.path == "/api/changes":
                    # List of change files with sizes, so the page reads only what's new.
                    d = hub.path("changes")
                    out = []
                    if os.path.isdir(d):
                        for fn in sorted(os.listdir(d)):
                            if fn.endswith(".jsonl") and SAFE_NAME.match(fn[:-6]):
                                st = os.stat(os.path.join(d, fn))
                                out.append({"user": fn[:-6], "size": st.st_size, "mtime": int(st.st_mtime * 1000)})
                    if hub.two_pc():
                        # The page asks for this list every few seconds: tell it here whether this PC may write.
                        vo, other = hub.view_only()
                        return self.send(200, json.dumps(out), extra={"X-Hub-Two-Pc": ("view-only " + other) if vo else "ok"})
                    return self.json(200, out)
                if url.path == "/api/changes/read":
                    user = (q.get("user") or [""])[0]
                    offset = int((q.get("offset") or ["0"])[0])
                    if not SAFE_NAME.match(user):
                        return self.json(400, {"error": "bad name"})
                    p = os.path.join(hub.path("changes"), user + ".jsonl")
                    with open(p, "rb") as f:
                        f.seek(max(0, offset))
                        return self.send(200, f.read(), "text/plain; charset=utf-8")
            except Exception as e:  # noqa: BLE001 - report, don't crash the server
                log(f"GET {url.path} failed: {e!r}")
                return self.json(500, {"error": str(e)})
            return self.json(404, {"error": "unknown"})

        def do_PUT(self):
            url = urllib.parse.urlparse(self.path)
            q = urllib.parse.parse_qs(url.query)
            if not self.authorized():
                return self.json(403, {"error": "forbidden"})
            hub.last_seen = time.time()
            name = (q.get("name") or [""])[0]
            if url.path != "/api/file" or name not in WHOLE_FILES:
                return self.json(400, {"error": "not allowed"})
            try:
                data = self.body()
                if not isinstance(json.loads(data.decode("utf-8")), dict):  # valid JSON, and a whole settings/tickets file
                    return self.json(400, {"error": f"{name} has to be a JSON object; nothing was saved."})
                tmp = hub.path(f"{name}.tmp-{secrets.token_hex(4)}")
                try:
                    with open(tmp, "wb") as f:
                        f.write(data)
                    replace_file(tmp, hub.path(name))  # swap in whole, so readers never see half a file
                finally:
                    if os.path.exists(tmp):  # the share dropped mid-save: don't leave the temp file behind
                        try:
                            os.remove(tmp)
                        except OSError:
                            pass
                return self.json(200, {"ok": True})
            except Exception as e:  # noqa: BLE001
                log(f"PUT {name} failed: {e!r}")
                return self.json(500, {"error": str(e)})

        def do_POST(self):
            url = urllib.parse.urlparse(self.path)
            if not self.authorized():
                return self.json(403, {"error": "forbidden"})
            hub.last_seen = time.time()
            if url.path == "/api/stop":
                # A newer launch (another hub folder, or Stop / Restart Core Work Hub) replaces this one.
                log("asked to stop")
                self.json(200, {"ok": True})
                if hub.stop:
                    threading.Thread(target=hub.stop, daemon=True).start()
                return None
            if url.path == "/api/restart":
                # "Restart the connection" in the page: start a fresh helper (it opens a new window), then stop.
                try:
                    spawn_restart(hub)
                except Exception as e:  # noqa: BLE001
                    log(f"restart failed: {e!r}")
                    return self.json(500, {"error": f"Could not start a new helper: {e}"})
                log("restarting at the page's request")
                return self.json(200, {"ok": True})
            if url.path == "/api/teams-post":
                # Post to the team's Teams channel through the webhook saved on THIS PC (never in the shared folder).
                hook = teams_webhook()
                if not hook:
                    return self.json(404, {"error": f"No Teams webhook on this PC. Save its address in {TEAMS_FILE}."})
                try:
                    text = json.loads(self.body(64 * 1024).decode("utf-8")).get("text", "")
                    if not isinstance(text, str) or not text.strip():
                        return self.json(400, {"error": "Nothing to post"})
                    post_teams(hook, text[:20000])
                    log("posted to Teams")
                    return self.json(200, {"ok": True})
                except Exception as e:  # noqa: BLE001
                    # Only the kind of error: some errors quote the address, and the address is the secret.
                    why = f"HTTP {e.code}" if isinstance(e, urllib.error.HTTPError) else type(e).__name__
                    log(f"Teams post failed: {why}")
                    return self.json(502, {"error": f"Teams didn't accept the post ({why}). Check the webhook address saved on this PC."})
            if url.path.startswith("/api/sd/"):
                return self.sd_route(url.path[len("/api/sd/"):])
            if url.path == "/api/presence":
                # Only the signed-in person's own file; only known fields; the time comes from this PC's clock.
                try:
                    rec = clean_presence(json.loads(self.body(4096).decode("utf-8")))
                    hub.session.page_said(rec["activity"])  # only a note in memory; used when "Safe on two computers" is on
                    d = hub.path("presence")
                    os.makedirs(d, exist_ok=True)
                    # Overwritten in place (no rename): the folder lockdown lets people write their own file, not delete it.
                    with open(os.path.join(d, hub.user + ".json"), "w", encoding="utf-8") as f:
                        json.dump(rec, f)
                    return self.json(200, {"ok": True})
                except Exception as e:  # noqa: BLE001
                    log(f"presence write failed: {e!r}")
                    return self.json(500, {"error": str(e)})
            if url.path != "/api/changes/append":
                return self.json(404, {"error": "unknown"})
            try:
                raw = self.body(2 * 1024 * 1024).decode("utf-8")
                # Every line must be a JSON event; the file is always the logged-in user's own.
                incoming = [ln for ln in raw.split("\n") if ln.strip()]  # not splitlines(): it also cuts at U+2028/U+0085 inside pasted text
                for ln in incoming:
                    json.loads(ln)
                d = hub.path("changes")
                os.makedirs(d, exist_ok=True)
                p = os.path.join(d, hub.user + ".jsonl")
                if hub.two_pc():
                    vo, other = hub.view_only(fresh=True)
                    if vo:
                        return self.json(409, {"error": view_only_message(other), "viewOnly": True, "machine": other})
                    try:
                        with hub.lock:
                            append_as_one_writer(p, incoming, d, hub.user)
                    except FileBusy:
                        log("append: the other computer kept the file; nothing written")
                        return self.json(423, {"error": BUSY_MESSAGE, "busy": True})
                    return self.json(200, {"ok": True, "file": f"changes/{hub.user}.jsonl"})
                with hub.lock:
                    prefix = ""
                    if os.path.exists(p) and os.path.getsize(p) > 0:
                        with open(p, "rb") as f:
                            f.seek(-1, os.SEEK_END)
                            if f.read(1) != b"\n":
                                prefix = "\n"
                    ll = last_line(p)
                    lines = "\n".join(stamp_lines(incoming, line_hash(ll) if ll else None, witness_of(d, hub.user))) + "\n"
                    with open(p, "a", encoding="utf-8", newline="\n") as f:
                        f.write(prefix + lines)
                        f.flush()
                        os.fsync(f.fileno())
                return self.json(200, {"ok": True, "file": f"changes/{hub.user}.jsonl"})
            except Exception as e:  # noqa: BLE001
                log(f"append failed: {e!r}")
                return self.json(500, {"error": str(e)})

        def sd_route(self, action):
            # Service Desk, as the person signed in on this PC. Only these actions; nothing else is passed through.
            try:
                if action == "connect":
                    return self.json(200, {"url": hub.sd.start_connect()})
                if action == "disconnect":
                    hub.sd.disconnect()
                    return self.json(200, {"ok": True})
                req = json.loads(self.body(64 * 1024).decode("utf-8") or "{}")
                if action == "create":
                    # A new ticket for routine work: subject, description, and optionally group, technician and due
                    # date. Names and IDs are checked like assign; nothing else is sent.
                    subject = str(req.get("subject") or "").strip()
                    desc = req.get("description") or ""
                    if not (0 < len(subject) <= 250 and SD_NAME.match(subject)) or not isinstance(desc, str) or len(desc) > 20000:
                        return self.json(400, {"error": "The ticket's subject or description isn't one the hub can send."})
                    group = str(req.get("group") or "").strip()
                    if not (0 < len(group) <= 100 and SD_NAME.match(group)):
                        group = ""
                    t = req.get("tech") if isinstance(req.get("tech"), dict) else {}
                    tid, email, name = (str(t.get(k) or "").strip() for k in ("id", "email", "name"))
                    tid = tid if SD_RID.match(tid) else ""
                    email = email if SD_EMAIL.match(email) else ""
                    name = name if (0 < len(name) <= 100 and SD_NAME.match(name)) else ""
                    due = str(req.get("due") or "")
                    due = due if re.match(r"^\d{4}-\d{2}-\d{2}$", due) else ""
                    under = str(req.get("under") or "").strip()
                    under = under if (0 < len(under) <= 100 and SD_NAME.match(under)) else ""
                    # The incident form's fields: requester (name or email), category, sub-category, item. Names only.
                    form = {}
                    for k in ("requester", "category", "subcategory", "item", "mode", "request_type", "service_category", "status"):
                        v = str(req.get(k) or "").strip()
                        if not v:
                            continue
                        if not (len(v) <= 100 and (SD_NAME.match(v) or (k == "requester" and SD_EMAIL.match(v)))):
                            return self.json(400, {"error": f"That {k} isn't one the hub can send."})
                        form[k] = v
                    res = hub.sd.create(subject, desc, group, tid, email, name, due, under, form)
                    log(f"service desk: created request {res.get('id')}" + (f" ({res['note']})" if res.get("note") else ""))
                    return self.json(200, res)
                rid = str(req.get("rid") or "")
                if not SD_RID.match(rid):
                    return self.json(400, {"error": "This ticket has no Service Desk ID the hub can use."})
                if action == "note":
                    text = req.get("text")
                    if not isinstance(text, str) or not text.strip() or len(text) > 10000:
                        return self.json(400, {"error": "The update is empty or too long."})
                    hub.sd.add_note(rid, text.strip(), req.get("toRequester", True) is not False)
                    log(f"service desk: note added to {rid}")
                    return self.json(200, {"ok": True})
                if action == "pickup":
                    hub.sd.pickup(rid)
                    log(f"service desk: picked up {rid}")
                    return self.json(200, {"ok": True})
                if action == "assign":
                    tid = str(req.get("id") or "").strip()
                    email = str(req.get("email") or "").strip()
                    name = str(req.get("name") or "").strip()
                    if tid and not SD_RID.match(tid):
                        tid = ""
                    if email and not SD_EMAIL.match(email):
                        email = ""
                    if not tid and not email and not (0 < len(name) <= 100 and SD_NAME.match(name)):
                        return self.json(400, {"error": "No Service Desk technician to assign to."})
                    group = str(req.get("group") or "").strip()
                    if not (0 < len(group) <= 100 and SD_NAME.match(group)):
                        group = ""
                    hub.sd.assign(rid, email, name, tid, group)
                    log(f"service desk: assigned {rid}")
                    return self.json(200, {"ok": True})
                if action == "categorize":
                    # Category / sub-category / item names only (from the hub's ownership map); nothing else changes.
                    names = {}
                    for k in ("category", "subcategory", "item"):
                        v = str(req.get(k) or "").strip()
                        if v and not (len(v) <= 100 and SD_NAME.match(v)):
                            return self.json(400, {"error": f"That {k} name isn't one the hub can send."})
                        if v:
                            names[k] = v
                    if not names.get("category"):
                        return self.json(400, {"error": "No Service Desk category to set."})
                    hub.sd.categorize(rid, names)
                    log(f"service desk: categorized {rid}")
                    return self.json(200, {"ok": True})
                if action == "status":
                    # Change the status (reopen, on hold, resolve, close ...). A status name and, optionally, the
                    # resolution text Service Desk asks for when closing. Nothing else on the ticket changes.
                    status = str(req.get("status") or "").strip()
                    if not (0 < len(status) <= 60 and SD_NAME.match(status)):
                        return self.json(400, {"error": "That status name isn't one the hub can send."})
                    resolution = req.get("resolution")
                    if resolution is not None and (not isinstance(resolution, str) or len(resolution) > 10000):
                        return self.json(400, {"error": "The resolution is too long."})
                    now = hub.sd.set_status(rid, status, (resolution or "").strip())
                    log(f"service desk: status of {rid} set to {status!r} (reads back {now or 'unread'!r})")
                    return self.json(200, {"ok": True, "status": now or status})
                return self.json(404, {"error": "unknown"})
            except PermissionError as e:
                return self.json(409, {"error": str(e)})
            except Exception as e:  # noqa: BLE001
                log(f"service desk {action} failed: {e!r}")
                return self.json(502, {"error": str(e)})

        def do_HEAD(self):
            return self.do_GET()

    return Handler


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def free_port(preferred=47615):
    for p in [preferred] + list(range(preferred + 1, preferred + 40)):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    raise RuntimeError("no free local port")


def open_browser(url, which):
    if which == "edge" and sys.platform == "win32":
        try:
            subprocess.Popen(["cmd", "/c", "start", "", "msedge", url], creationflags=0x08000000)
            return
        except OSError:
            pass
    if which != "none":
        webbrowser.open(url)


# ---------------------------------------------------------------- Teams channel posts

TEAMS_FILE = os.path.join(STATE_DIR, "teams-webhook.txt")


def teams_webhook():
    """The channel's webhook address, from a file on this PC only (it is a secret: anyone with it can post)."""
    try:
        with open(TEAMS_FILE, encoding="utf-8") as f:
            url = f.read().strip().splitlines()[0].strip()
        if re.search(r"[\s\x00-\x1f]", url):
            return None  # a bad paste (a space or line break inside it)
        return url if url.startswith("https://") or os.environ.get("CWH_TEST_TEAMS") else None
    except (OSError, IndexError):
        return None


def post_teams(hook, text):
    import urllib.request

    if "logic.azure.com" in hook or "powerplatform" in hook or "powerautomate" in hook:
        # Teams "Workflows" webhooks take an Adaptive Card.
        body = {"type": "message", "attachments": [{"contentType": "application/vnd.microsoft.card.adaptive", "content": {
            "$schema": "http://adaptivecards.io/schemas/adaptive-card.json", "type": "AdaptiveCard", "version": "1.4",
            "body": [{"type": "TextBlock", "text": line or " ", "wrap": True} for line in text.splitlines()]}}]}
    else:
        # Classic incoming webhook.
        body = {"text": text.replace("\n", "\n\n")}
    req = urllib.request.Request(hook, data=json.dumps(body).encode("utf-8"), method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        if r.status >= 300:
            raise RuntimeError(f"HTTP {r.status}")


# ---------------------------------------------------------------- Service Desk: write as the signed-in person
#
# Each analyst connects their own Service Desk account once (Zoho OAuth, authorization code). Their refresh
# token is kept in THEIR Windows Credential Manager on THEIR PC; it never goes in the shared folder or the page.
# Every change is sent from their PC with their token, so Service Desk records it under their name and applies
# their own Service Desk permissions. Only a short, fixed list of actions is allowed (no general proxy).
#
# The Zoho app's client ID/secret are put on each PC once by Install-ServiceDeskConnection.ps1
# (Credential Manager "CoreWorkHub-SDP-App"). The Service Desk address and the team on/off switch are in
# Install-ServiceDeskConnection.ps1 also stores the Service Desk address. The team on/off switch is in hub
# settings (the page checks it); "serviceDesk": { "writes": false } in hub-config.json also turns it off here.

SD_APP_CRED = "CoreWorkHub-SDP-App"
SD_USER_CRED = "CoreWorkHub-SDP-User"
SD_SCOPES = "SDPOnDemand.requests.READ,SDPOnDemand.requests.UPDATE,SDPOnDemand.requests.CREATE"
SD_CALLBACK_PORT = 47600
SD_EMAIL = re.compile(r"^[^@\s<>\"]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$")
SD_NAME = re.compile(r"^[^\x00-\x1f<>\"{}]+$")
SD_RID = re.compile(r"^\d{1,25}$")
# Zoho's sign-in servers, one per data centre. The client secret is only ever sent to one of these.
ZOHO_ACCOUNTS = {"https://accounts.zoho." + t for t in ("com", "eu", "in", "com.au", "jp", "sa", "uk", "com.cn")} | {"https://accounts.zohocloud.ca"}


def _cred_test_path(target):
    d = os.environ.get("CWH_TEST_CRED_DIR")
    return os.path.join(d, target + ".json") if d else None


def cred_read(target):
    """A generic credential's secret (str) from Windows Credential Manager, or None."""
    tp = _cred_test_path(target)
    if tp is not None:
        try:
            with open(tp, encoding="utf-8") as f:
                return f.read()
        except OSError:
            return None
    if os.name != "nt":
        return None
    import ctypes
    import ctypes.wintypes as wt

    class CREDENTIAL(ctypes.Structure):
        _fields_ = [("Flags", wt.DWORD), ("Type", wt.DWORD), ("TargetName", wt.LPWSTR), ("Comment", wt.LPWSTR),
                    ("LastWritten", wt.FILETIME), ("CredentialBlobSize", wt.DWORD), ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
                    ("Persist", wt.DWORD), ("AttributeCount", wt.DWORD), ("Attributes", ctypes.c_void_p),
                    ("TargetAlias", wt.LPWSTR), ("UserName", wt.LPWSTR)]

    adv = ctypes.WinDLL("advapi32", use_last_error=True)
    pcred = ctypes.POINTER(CREDENTIAL)()
    if not adv.CredReadW(target, 1, 0, ctypes.byref(pcred)):
        return None
    try:
        c = pcred.contents
        blob = ctypes.string_at(c.CredentialBlob, c.CredentialBlobSize)
    finally:
        adv.CredFree(pcred)
    # PowerShell writes UTF-16 (Encoding.Unicode); this file writes the same.
    try:
        return blob.decode("utf-16-le")
    except UnicodeDecodeError:
        return blob.decode("utf-8", "replace")


def cred_write(target, user, secret):
    tp = _cred_test_path(target)
    if tp is not None:
        with open(tp, "w", encoding="utf-8") as f:
            f.write(secret)
        return
    if os.name != "nt":
        raise RuntimeError("Credential Manager is only on Windows")
    import ctypes
    import ctypes.wintypes as wt

    class CREDENTIAL(ctypes.Structure):
        _fields_ = [("Flags", wt.DWORD), ("Type", wt.DWORD), ("TargetName", wt.LPWSTR), ("Comment", wt.LPWSTR),
                    ("LastWritten", wt.FILETIME), ("CredentialBlobSize", wt.DWORD), ("CredentialBlob", ctypes.POINTER(ctypes.c_ubyte)),
                    ("Persist", wt.DWORD), ("AttributeCount", wt.DWORD), ("Attributes", ctypes.c_void_p),
                    ("TargetAlias", wt.LPWSTR), ("UserName", wt.LPWSTR)]

    data = secret.encode("utf-16-le")
    buf = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    c = CREDENTIAL()
    c.Type = 1  # generic
    c.Persist = 2  # local machine: this Windows user on this PC, survives sign-out
    c.TargetName = target
    c.UserName = user
    c.CredentialBlobSize = len(data)
    c.CredentialBlob = ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte))
    adv = ctypes.WinDLL("advapi32", use_last_error=True)
    if not adv.CredWriteW(ctypes.byref(c), 0):
        raise OSError(ctypes.get_last_error(), "CredWrite failed")


def cred_delete(target):
    tp = _cred_test_path(target)
    if tp is not None:
        try:
            os.remove(tp)
        except OSError:
            pass
        return
    if os.name == "nt":
        import ctypes
        ctypes.WinDLL("advapi32").CredDeleteW(target, 1, 0)


def _json_or_none(s):
    try:
        v = json.loads(s) if s else None
        return v if isinstance(v, dict) else None
    except ValueError:
        return None


# Outbound HTTPS for Service Desk. Python goes direct first. On a work network that only lets traffic out through
# the Windows proxy (PAC file, signed-in proxy) or re-signs HTTPS, that can fail where Edge and PowerShell work, so
# we then send the very same request through Windows PowerShell, which uses the PC's own proxy and certificates.
# The request (including any secret) goes over stdin, never on a command line.
_PS_HTTP = r"""
$ErrorActionPreference = 'Stop'
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $r = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $req = [Net.HttpWebRequest]::Create([string]$r.url)
  $req.Method = [string]$r.method
  $req.Timeout = 30000
  $px = [Net.WebRequest]::GetSystemWebProxy(); $px.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials; $req.Proxy = $px
  foreach ($h in $r.headers.PSObject.Properties) {
    if ($h.Name -eq 'Content-Type') { $req.ContentType = [string]$h.Value }
    elseif ($h.Name -eq 'Accept') { $req.Accept = [string]$h.Value }
    else { $req.Headers[$h.Name] = [string]$h.Value }
  }
  $body = [Convert]::FromBase64String([string]$r.body)
  if ($req.Method -ne 'GET') { $req.ContentLength = $body.Length; $st = $req.GetRequestStream(); $st.Write($body, 0, $body.Length); $st.Close() }
  try { $resp = $req.GetResponse() } catch {
    $ex = $_.Exception
    while ($ex -and -not ($ex -is [Net.WebException])) { $ex = $ex.InnerException }
    if ($ex -and $ex.Response) { $resp = $ex.Response } else { throw }
  }
  $ms = New-Object IO.MemoryStream; $resp.GetResponseStream().CopyTo($ms)
  [Console]::Out.Write((@{ status = [int]$resp.StatusCode; body = [Convert]::ToBase64String($ms.ToArray()) } | ConvertTo-Json -Compress))
} catch {
  $m = $_.Exception; while ($m.InnerException) { $m = $m.InnerException }
  [Console]::Out.Write((@{ error = [string]$m.Message } | ConvertTo-Json -Compress))
}
"""


class SdRefused(RuntimeError):
    """Service Desk answered and said no (a 4xx or a "failed" reply): nothing was changed, so another shape may be tried."""


class NetError(Exception):
    """Couldn't reach the server at all (as opposed to the server answering with an error)."""


class NetUnsure(NetError):
    """The request was sent but no answer came back: it may or may not have been carried out."""


def _ps_exe():
    if os.environ.get("CWH_TEST_PS"):
        return os.environ["CWH_TEST_PS"]
    root = os.environ.get("SystemRoot", r"C:\Windows")
    exe = os.path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    return exe if os.path.exists(exe) else None


def _http_ps(method, url, headers, body):
    import base64
    exe = _ps_exe()
    if not exe:
        raise NetError("PowerShell isn't available")
    enc = base64.b64encode(_PS_HTTP.encode("utf-16-le")).decode("ascii")
    req = json.dumps({"method": method, "url": url, "headers": headers, "body": base64.b64encode(body or b"").decode("ascii")})
    flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
    try:
        p = subprocess.run([exe, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc],
                           input=req.encode("utf-8"), capture_output=True, timeout=60, creationflags=flags)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise NetError(f"PowerShell: {e}") from None
    out = p.stdout.decode("utf-8", "replace").strip()
    try:
        res = json.loads(out[out.find("{"):]) if "{" in out else {}
    except ValueError:
        res = {}
    if "status" in res:
        return int(res["status"]), base64.b64decode(res.get("body") or "").decode("utf-8", "replace")
    raise NetError(f"PowerShell: {res.get('error') or (p.stderr.decode('utf-8', 'replace').strip()[:300]) or 'no answer'}")


_net = {"via_ps": bool(os.environ.get("CWH_TEST_FORCE_PS"))}


def sd_http(method, url, headers=None, body=b""):
    """(status, text) for one HTTPS request; raises NetError if the server couldn't be reached by either route."""
    import urllib.error
    import urllib.request
    headers = dict(headers or {})
    first_err = None
    if not _net["via_ps"]:
        req = urllib.request.Request(url, data=body if method != "GET" else None, method=method, headers=headers)
        try:
            if os.environ.get("CWH_TEST_DIRECT_FAIL"):
                raise urllib.error.URLError("test: direct route blocked")
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001  (URLError, SSL errors, timeouts)
            if method != "GET" and not isinstance(e, urllib.error.URLError):
                # Not a connection problem (those arrive as URLError): the request went out and the answer was
                # lost. Sending it again through Windows could add the note or create the ticket twice.
                log(f"service desk: no answer to a {method} ({type(e).__name__}); not sent again")
                raise NetUnsure("Service Desk took too long to answer, so the hub can't tell if this went through. "
                                "Check the ticket in Service Desk before trying again.") from None
            first_err = e
            log(f"service desk: direct connection to {urllib.parse.urlparse(url).netloc} failed ({e}); trying through Windows")
    try:
        res = _http_ps(method, url, headers, body)
        if first_err is not None:
            _net["via_ps"] = True  # it works this way here: skip the slow direct try from now on
            log("service desk: connected through Windows (proxy/certificates); using that from now on")
        return res
    except NetError as e:
        raise NetError(f"{first_err}; {e}" if first_err else str(e)) from None


def net_hint(err):
    t = str(err)
    if "CERTIFICATE_VERIFY_FAILED" in t or "trust relationship" in t:
        return "This PC's network checks secure traffic and the hub's helper doesn't trust it."
    if "getaddrinfo" in t or "Name or service not known" in t or "could not be resolved" in t:
        return "This PC couldn't look up the Zoho address (DNS or proxy)."
    if "timed out" in t or "timeout" in t.lower():
        return "The connection to Zoho timed out (firewall or proxy)."
    if "407" in t or "Proxy Authentication" in t:
        return "The proxy wants a sign-in the helper can't give."
    return "The hub's helper couldn't reach Zoho from this PC."


class ServiceDesk:
    """Per-person Service Desk connection for one helper (one Windows user)."""

    def __init__(self, hub):
        self.hub = hub
        self.lock = threading.Lock()
        self.access = None  # (token, expires_at)
        self.pending = None  # {"state":..., "started":...}
        self.callback_server = None
        self.cb_last = 0.0
        self.tech_cache = {}  # group -> (time, [technicians seen on recent tickets])
        self.under_cache = {}  # "new work" -> (which field, the field to send)
        self.cat_cache = {}  # "" -> Service Desk's categories; category id -> its sub-categories
        self.last_error = None
        self.team_seen = None  # the last serviceDesk block read from hub-config.json
        self.refreshed = 0.0  # when the sign-in was last renewed

    # -- settings
    def team(self):
        try:
            with open(self.hub.path("hub-config.json"), encoding="utf-8-sig") as f:
                cfg = json.load(f)
            sd = cfg.get("serviceDesk") or {}
            self.team_seen = sd if isinstance(sd, dict) else {}
            return self.team_seen
        except Exception:  # noqa: BLE001
            # hub-config.json unreadable right now (share dropped, mid-save): keep the last settings we read, so
            # the team's "writes off" switch isn't forgotten. Never read at all: treat writing as off.
            return self.team_seen if self.team_seen is not None else {"writes": False}

    def app(self):
        return _json_or_none(cred_read(SD_APP_CRED))

    def user(self):
        return _json_or_none(cred_read(SD_USER_CRED))

    def base_url(self):
        # From this PC's install (Install-ServiceDeskConnection.ps1), never from the page, so a sign-in is only ever
        # sent to your own Service Desk.
        app = self.app() or {}
        base = (app.get("base_url") or "").rstrip("/")  # only this PC's install: the sign-in token never goes to an address from the shared folder
        scheme = "https?" if os.environ.get("CWH_TEST_SD") else "https"
        return base if re.match(rf"^{scheme}://[^/\s]+(/[^\s]*)?$", base) else ""

    def status(self):
        team, app, user = self.team(), self.app(), self.user()
        return {
            "baseUrl": self.base_url(),
            "writesOn": team.get("writes") is not False,
            "appInstalled": bool(app and app.get("client_id") and app.get("client_secret")),
            "connected": bool(user and user.get("refresh_token")),
            "connectedAt": (user or {}).get("connected_at"),
            "waiting": bool(self.pending),
            "error": self.last_error,
        }

    # -- connecting
    def redirect_uri(self, app):
        return app.get("redirect_uri") or f"http://localhost:{SD_CALLBACK_PORT}/callback"

    def start_connect(self):
        app = self.app()
        if not app:
            raise PermissionError("Service Desk isn't set up on this PC yet. Ask your manager to run Install-ServiceDeskConnection.ps1 here.")
        accounts = (app.get("accounts") or "https://accounts.zoho.com").rstrip("/")
        state = secrets.token_urlsafe(24)
        self.pending = {"state": state, "started": time.time()}
        self.cb_last = time.time()
        self.last_error = None
        self._ensure_callback(app)
        q = urllib.parse.urlencode({
            "scope": SD_SCOPES, "client_id": app["client_id"], "response_type": "code", "access_type": "offline",
            "prompt": "consent", "redirect_uri": self.redirect_uri(app), "state": state,
        })
        return f"{accounts}/oauth/v2/auth?{q}"

    def _ensure_callback(self, app):
        if self.callback_server:
            return
        sd = self
        port = int(urllib.parse.urlparse(self.redirect_uri(app)).port or SD_CALLBACK_PORT)

        class CB(http.server.BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def do_GET(self):
                url = urllib.parse.urlparse(self.path)
                if url.path != "/callback":
                    self.send_response(404); self.end_headers(); return
                q = {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}
                ok, msg, done = sd.finish_connect(q)
                body = ("<!doctype html><meta charset=utf-8><title>Core Work Hub</title>"
                        "<body style=\"font:16px system-ui;margin:48px;max-width:560px\">"
                        f"<h2>{'Connected' if ok else 'Not connected'}</h2><p>{_esc(msg)}</p>"
                        "<p>You can close this tab and go back to the hub.</p></body>").encode("utf-8")
                self.send_response(200 if ok else 400)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)
                # Keep listening after a failed attempt, so "Connect" again works straight away (re-opening the port
                # right after it closed can fail). A stray or forged callback never cancels the real sign-in.
                if done and ok:
                    threading.Thread(target=sd._stop_callback, daemon=True).start()

        srv = None
        for _ in range(20):  # a previous sign-in's listener may still be closing
            try:
                srv = Server(("127.0.0.1", port), CB)
                break
            except OSError as e:
                err = e
                time.sleep(0.15)
        if srv is None:
            e = err
            raise RuntimeError(f"Port {port} on this PC is busy, so the sign-in can't finish. Close other hub windows and try again. ({e})")
        self.callback_server = srv
        threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.5}, daemon=True).start()

        def expire():  # stop listening 10 minutes after the last Connect click
            while self.callback_server is srv:
                time.sleep(5)
                p = self.pending
                if self.callback_server is srv and (not p or time.time() - p["started"] > 600) and time.time() - self.cb_last > 600:
                    self.pending = None
                    self._stop_callback()

        threading.Thread(target=expire, daemon=True).start()

    def _stop_callback(self):
        srv, self.callback_server = self.callback_server, None
        if srv:
            try:
                srv.shutdown(); srv.server_close()
            except Exception:  # noqa: BLE001
                pass

    def finish_connect(self, q):
        p = self.pending
        if not p or not secrets.compare_digest(q.get("state", ""), p["state"]):
            return False, "This sign-in link is old or wasn't started from your hub. Start again from the hub.", False
        self.pending = None
        if q.get("error"):
            self.last_error = f"Zoho said: {q['error']}"
            return False, "Zoho didn't give access" + (" (you chose Deny)." if q["error"] == "access_denied" else f": {q['error']}."), True
        app = self.app() or {}
        accounts = (q.get("accounts-server") or app.get("accounts") or "https://accounts.zoho.com").rstrip("/")
        if accounts not in ZOHO_ACCOUNTS and not os.environ.get("CWH_TEST_SD"):
            return False, "Unexpected Zoho accounts server.", True
        try:
            tok = self._post_form(f"{accounts}/oauth/v2/token", {
                "grant_type": "authorization_code", "client_id": app.get("client_id", ""), "client_secret": app.get("client_secret", ""),
                "redirect_uri": self.redirect_uri(app), "code": q.get("code", ""),
            })
        except Exception as e:  # noqa: BLE001
            hint = net_hint(e) if isinstance(e, NetError) else "Zoho's answer didn't make sense."
            self.last_error = f"{hint} Details: {e}"
            log(f"service desk: sign-in failed: {e}")
            return False, f"Couldn't finish the sign-in with Zoho. {hint} Details: {e}", True
        if not tok.get("refresh_token"):
            err = tok.get("error") or "unknown"
            why = {
                "invalid_client": "Zoho doesn't recognise the Client ID/Secret on this PC (or it's another data centre). Run Install-ServiceDeskConnection.ps1 again with the Server-based app's details.",
                "invalid_code": "The sign-in code expired or was already used. Click Connect again and Accept within a minute.",
                "invalid_redirect_uri": "The redirect address doesn't match the app in the Zoho API Console.",
            }.get(err, "Click Connect again and choose Accept.")
            self.last_error = f"Zoho said: {err}. {why}"
            log(f"service desk: sign-in refused by Zoho: {err}")
            return False, f"Zoho said: {err}. {why}", True
        cred_write(SD_USER_CRED, self.hub.user, json.dumps({
            "refresh_token": tok["refresh_token"], "accounts": accounts, "connected_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }))
        with self.lock:
            self.access = (tok["access_token"], time.time() + int(tok.get("expires_in", 3600)) - 120) if tok.get("access_token") else None
        log("service desk: connected")
        return True, "Your Service Desk account is connected to the hub on this PC. Changes you make in the hub are saved in Service Desk under your name.", True

    def disconnect(self):
        user = self.user()
        app = self.app() or {}
        if user and user.get("refresh_token"):
            try:
                self._post_form(f"{user.get('accounts', 'https://accounts.zoho.com')}/oauth/v2/token/revoke", {"token": user["refresh_token"]})
            except Exception:  # noqa: BLE001
                pass
        cred_delete(SD_USER_CRED)
        with self.lock:
            self.access = None
        log("service desk: disconnected")
        return bool(app)

    # -- calling Service Desk
    def _post_form(self, url, fields):
        # Zoho answers errors (bad code, wrong client) as JSON, sometimes with a 4xx: read them either way.
        status, text = sd_http("POST", url, {"Content-Type": "application/x-www-form-urlencoded"},
                               urllib.parse.urlencode(fields).encode("utf-8"))
        try:
            v = json.loads(text or "{}")
        except ValueError:
            v = None
        if not isinstance(v, dict):
            raise RuntimeError(f"Zoho answered {status} with something that isn't JSON")
        return v

    def token(self, force=False, rejected=None):
        with self.lock:
            if self.access and not force and time.time() < self.access[1]:
                return self.access[0]
            # Several requests can hit a 401 together: renew once, not once each (Zoho limits renewals), and
            # don't renew again for a token that was itself just renewed.
            if self.access and force and (self.access[0] != rejected or time.time() - self.refreshed < 30):
                return self.access[0]
            user, app = self.user(), self.app()
            if not user or not app:
                raise PermissionError("Connect your Service Desk account first.")
            tok = self._post_form(f"{user.get('accounts', 'https://accounts.zoho.com')}/oauth/v2/token", {
                "grant_type": "refresh_token", "refresh_token": user.get("refresh_token", ""),
                "client_id": app.get("client_id", ""), "client_secret": app.get("client_secret", ""),
            })
            if not tok.get("access_token"):
                if tok.get("error") in ("invalid_code", "invalid_token", "invalid_client"):
                    raise PermissionError("Your Service Desk connection has expired or was removed. Connect again.")
                raise RuntimeError(f"Zoho refused to renew the sign-in ({tok.get('error') or 'unknown'}).")
            self.access = (tok["access_token"], time.time() + int(tok.get("expires_in", 3600)) - 120)
            self.refreshed = time.time()
            return self.access[0]

    def call(self, method, path, input_data=None, write=True):
        team = self.team()
        base = self.base_url()
        if not base:
            raise PermissionError("The Service Desk address isn't set up on this PC. Run Install-ServiceDeskConnection.ps1 again.")
        if write and team.get("writes") is False:
            raise PermissionError("Saving to Service Desk from the hub is turned off for the team.")
        url = f"{base}/api/v3/{path}"
        data = urllib.parse.urlencode({"input_data": json.dumps(input_data)}).encode("utf-8") if input_data is not None else b""
        rejected = None
        for attempt in (0, 1):
            tok = self.token(force=attempt == 1, rejected=rejected)
            headers = {
                "Accept": "application/vnd.manageengine.sdp.v3+json",
                "Authorization": f"Zoho-oauthtoken {tok}",
                "Content-Type": "application/x-www-form-urlencoded",
            }
            try:
                status, text = sd_http(method, url, headers, data)
            except NetUnsure as e:
                raise RuntimeError(str(e)) from None
            except NetError as e:
                raise RuntimeError(f"Couldn't reach Service Desk from this PC. Details: {e}") from None
            if status == 401 and attempt == 0:
                rejected = tok
                continue
            if status >= 500:
                raise RuntimeError(sd_error_text(status, text))
            if status >= 400:
                raise SdRefused(sd_error_text(status, text))
            try:
                res = json.loads(text)
            except ValueError:
                raise RuntimeError("Service Desk sent back a web page instead of API data (check the Service Desk address).")
            # Service Desk can answer 200 and still say it failed.
            st = res.get("response_status") if isinstance(res, dict) else None
            st = st[0] if isinstance(st, list) and st else st
            if isinstance(st, dict) and str(st.get("status", "")).lower() == "failed":
                raise SdRefused(sd_error_text(status, text))
            return res
        raise RuntimeError("Service Desk didn't accept the sign-in.")

    # -- the allowed actions
    def add_note(self, rid, text, to_requester=True):
        html = "<br>".join(_esc(line) for line in text.splitlines()) or _esc(text)
        return self.call("POST", f"requests/{rid}/notes", {"request_note": {
            "description": html, "show_to_requester": bool(to_requester), "notify_technician": False,
            "mark_first_response": False, "add_to_linked_requests": False,
        }})

    def pickup(self, rid):
        return self.call("PUT", f"requests/{rid}/pickup")

    def assign(self, rid, email="", name="", tid="", group=""):
        # Set the technician. Best is Service Desk's own technician ID (the sync learns it from tickets the person
        # already has; hub-config.json can also give it as "sdId"); then email; then their Service Desk name.
        # Service Desk checks the technician against the request's group and site, so we read the request first and
        # send its own (unchanged) group, and site where the general update needs it. Two routes, in order:
        #   1. PUT requests/{id}/assign  - Service Desk's "assign" action (group + technician)
        #   2. PUT requests/{id}         - general update (site + group + technician)
        cur = {}
        try:
            cur = (self.call("GET", f"requests/{rid}") or {}).get("request") or {}
        except RuntimeError as e:
            log(f"service desk: assign {rid}: couldn't read the request first ({e})")
        if not tid:
            # No ID from the hub: look the person up among the technicians on recent tickets (Service Desk rejects a
            # bare first name like "Cathy" when it knows her as "Cathy E. Garcia").
            gname = (cur.get("group") or {}).get("name") if isinstance(cur.get("group"), dict) else None
            try:
                tid = match_tech(self.technicians(gname or group), name, email) or ""
                log(f"service desk: assign {rid}: " + (f"found technician ID {tid} for {name or email!r}" if tid else f"no technician on recent tickets matches {name or email!r}"))
            except RuntimeError as e:
                log(f"service desk: assign {rid}: couldn't look up technicians ({e})")
        tech = {"id": tid} if tid else {"email_id": email} if email else {"name": name}
        ref = lambda o: {"id": str(o["id"])} if isinstance(o, dict) and o.get("id") else ({"name": o["name"]} if isinstance(o, dict) and o.get("name") else None)  # noqa: E731
        g = ref(cur.get("group")) or ({"name": group} if group else None)
        site = ref(cur.get("site"))
        short = {"technician": tech, **({"group": g} if g else {})}
        full = {**({"site": site} if site else {}), **short}
        errors = []
        for path, body in ((f"requests/{rid}/assign", {"request": short}), (f"requests/{rid}", {"request": full})):
            try:
                res = self.call("PUT", path, body)
                if errors:
                    log(f"service desk: assign {rid} worked with {path} after: {errors[0]}")
                return res
            except RuntimeError as e:
                errors.append(f"{path} {json.dumps(body)} -> {e}")
                log(f"service desk: assign {rid} sent {path} {json.dumps(body)} -> {e}")  # IDs and names only, no secrets
        raise RuntimeError(str(errors[-1].split(" -> ", 1)[-1]))


    def categorize(self, rid, names):
        # Set category, sub-category and item by name (Service Desk checks they exist and belong together).
        body = {k: {"name": v} for k, v in names.items() if k in ("category", "subcategory", "item") and v}
        try:
            return self.call("PUT", f"requests/{rid}", {"request": body})
        except RuntimeError as e:
            log(f"service desk: categorize {rid} sent {json.dumps(body)} -> {e}")
            raise

    def history(self, rid):
        # The ticket's notes, email conversation and change history, read live under the person's own sign-in.
        # Shown in their hub window only: never written to the shared folder or the log (ticket metadata only there).
        out, missing = [], []
        li = urllib.parse.quote(json.dumps({"list_info": {"row_count": 100, "start_index": 1}}))

        def get(path):
            return self.call("GET", path, write=False) or {}

        try:
            notes = get(f"requests/{rid}/notes?input_data={li}").get("notes") or []
            for n in notes[:100]:
                text = n.get("description")
                if text is None and n.get("id") and len(out) < 40:
                    try:
                        one = get(f"requests/{rid}/notes/{n['id']}")
                        text = (one.get("note") or one.get("request_note") or {}).get("description")
                    except Exception:  # noqa: BLE001
                        text = ""
                out.append({"kind": "note", "at": _sd_time(n.get("created_time")), "by": _sd_name(n.get("created_by")),
                            "public": bool(n.get("show_to_requester")), "text": _plain(text)})
        except Exception as e:  # noqa: BLE001
            missing.append("notes"); log(f"service desk: history {rid}: notes not read ({type(e).__name__})")
        try:
            convs = get(f"requests/{rid}/conversations?input_data={li}").get("conversations") or []
            for c in convs[:60]:
                text = c.get("description")
                url = str(c.get("content_url") or "")
                if text is None and url and len(out) < 120:
                    m = re.search(r"/api/v3/(requests/\d+/(?:notifications|conversations)/\d+)$", url)
                    if m:
                        try:
                            body = get(m.group(1))
                            text = next((v.get("description") for v in body.values() if isinstance(v, dict) and "description" in v), "")
                        except Exception:  # noqa: BLE001
                            text = ""
                out.append({"kind": "email", "at": _sd_time(c.get("sent_time") or c.get("created_time")), "by": _sd_name(c.get("from") or c.get("sender")),
                            "subject": _plain(c.get("subject"))[:200], "text": _plain(text)})
        except Exception as e:  # noqa: BLE001
            missing.append("emails"); log(f"service desk: history {rid}: conversations not read ({type(e).__name__})")
        try:
            hist = get(f"requests/{rid}/history?input_data={li}").get("history") or []
            for h in hist[:200]:
                changes = []
                for d in (h.get("diff") or h.get("changes") or []):
                    if isinstance(d, dict):
                        f = _plain(d.get("display_name") or d.get("field") or d.get("name"))[:60]
                        a, b = _sd_val(d.get("previous_value", d.get("previous"))), _sd_val(d.get("current_value", d.get("current")))
                        if f:
                            changes.append(f"{f}: {a or '—'} → {b or '—'}")
                text = "\n".join(changes) or _plain(h.get("description") or h.get("operation_name") or h.get("operation"))
                out.append({"kind": "change", "at": _sd_time(h.get("time") or h.get("created_time")), "by": _sd_name(h.get("by") or h.get("performed_by")),
                            "text": text})
        except Exception as e:  # noqa: BLE001
            missing.append("changes"); log(f"service desk: history {rid}: history not read ({type(e).__name__})")
        out = [o for o in out if o.get("text") or o.get("subject")]
        out.sort(key=lambda o: o.get("at") or "")
        return {"items": out[-250:], "missing": missing}

    def status_now(self, rid):
        # The ticket's status as Service Desk shows it now ('' if it can't be read).
        try:
            cur = (self.call("GET", f"requests/{rid}") or {}).get("request") or {}
            return str((cur.get("status") or {}).get("name") or "").strip()
        except Exception as e:  # noqa: BLE001
            log(f"service desk: couldn't read back {rid}: {e}")
            return ""

    def set_status(self, rid, status, resolution=""):
        # Save, then read the ticket back: "done" only when Service Desk really shows the new status.
        self._set_status(rid, status, resolution)
        now = self.status_now(rid)
        if now and now.lower() != status.lower():
            log(f"service desk: status of {rid} asked {status!r}, Service Desk shows {now!r}")
            raise RuntimeError(f"Service Desk accepted the update but the ticket is still \u201c{now}\u201d. It may need a field filled in first, or a Service Desk rule changed it back. Open the ticket in Service Desk to see why.")
        return now

    def _set_status(self, rid, status, resolution=""):
        # Status by name (Service Desk checks it exists). Closing usually needs a resolution, so it goes in the same
        # update. Plain "Closed" first tries Service Desk's own close action (which also records closure comments),
        # then falls back to the general update.
        body = {"status": {"name": status}}
        if resolution:
            body["resolution"] = {"content": "<br>".join(_esc(line) for line in resolution.splitlines()) or _esc(resolution)}
        if status.lower() == "closed":
            try:
                if resolution:
                    self.call("PUT", f"requests/{rid}", {"request": {"resolution": body["resolution"]}})
                return self.call("PUT", f"requests/{rid}/close", {"request": {"closure_info": {
                    "requester_ack_resolution": False, "closure_comments": resolution or "Closed from the Core Work Hub."}}})
            except RuntimeError as e:
                log(f"service desk: close {rid} via close action -> {e}; trying the status update")
        try:
            return self.call("PUT", f"requests/{rid}", {"request": body})
        except RuntimeError as e:
            log(f"service desk: status {rid} sent {json.dumps({'status': status, 'resolution': bool(resolution)})} -> {e}")
            raise

    def find_under(self, name):
        # Which Service Desk field a name like "New Work" is: a request template, request type, category or status.
        # Looked up once per helper run, read-only. Returns ("template", {"template": {"name": ...}}) or ("", {}).
        key = name.lower()
        hit = self.under_cache.get(key)
        if hit is not None and time.time() - hit[0] < 900:
            return hit[1]
        found, failed = ("", {}), False
        for path, field, label in (("request_templates", "template", "template"), ("request_types", "request_type", "request type"),
                                   ("categories", "category", "category"), ("statuses", "status", "status")):
            rows, complete = self._list(path if path != "categories" else "", path)
            failed = failed or not complete
            match = next((n for _, n in rows if n.strip().lower() == key), None)
            if match:
                found = (label, {field: {"name": match}})
                break
        if found[0] or not failed:  # "not there" is only remembered when every list was actually read
            self.under_cache[key] = (time.time(), found)
        return found

    def _names(self, path):
        """([(id, name)], complete) from a Service Desk list (read-only, up to 1000). complete is False when a
        page couldn't be read or the list is longer than that; ([], False) when nothing could be read."""
        out = []
        for page in range(10):
            li = urllib.parse.quote(json.dumps({"list_info": {"row_count": 100, "start_index": 1 + page * 100}}))
            try:
                res = self.call("GET", f"{path}?input_data={li}", write=False) or {}
            except Exception as e:  # noqa: BLE001
                log(f"service desk: couldn't list {path.split('/')[0]} ({type(e).__name__})")
                return out, False
            rows = next((v for v in res.values() if isinstance(v, list)), [])
            out += [(str(r.get("id") or ""), str(r.get("name") or "")) for r in rows if isinstance(r, dict) and r.get("name")]
            if not ((res.get("list_info") or {}).get("has_more_rows")):
                return out, True
        return out, False

    def _list(self, key, path, fresh=False):
        """A Service Desk list, kept for 15 minutes so a group or category added there shows up without a restart.
        A list that couldn't be read in full is used once but not kept."""
        hit = self.cat_cache.get(key)
        if hit and not fresh and time.time() - hit[0] < 900:
            return hit[1], True
        names, complete = self._names(path)
        if complete:
            self.cat_cache[key] = (time.time(), names)
        elif hit and not names:
            return hit[1], True  # can't reach it right now: the last full list is better than nothing
        return names, complete

    def _cached(self, key, path):
        return self._list(key, path)[0]

    def _find(self, key, path, value):
        """(the entry (id, name) matching `value`, the names we know, whether that list is complete). A miss is
        checked against a fresh list before it counts, so something just added in Service Desk isn't refused."""
        want = value.strip().lower()
        for fresh in (False, True):
            names, complete = self._list(key, path, fresh=fresh)
            hit = next(((i, n) for i, n in names if n.strip().lower() == want), None)
            if hit or fresh or not names:
                return hit, names, complete
            if not complete:
                return None, names, False
        return None, names, complete

    def options(self, category=""):
        """Group, category and (for a category) sub-category names as Service Desk has them, for the form's lists."""
        cats = self._cached("", "categories")
        names = lambda path: sorted({n for _, n in self._cached(path, path)}, key=str.lower)  # noqa: E731
        out = {"groups": names("groups"), "categories": sorted({n for _, n in cats}, key=str.lower),
               "modes": names("modes"), "requestTypes": names("request_types"), "serviceCategories": names("service_categories"), "statuses": names("statuses")}
        if category:
            cid = next((i for i, n in cats if n.strip().lower() == category.strip().lower()), "")
            out["subcategories"] = sorted({n for _, n in self._cached(cid, f"categories/{cid}/subcategories")}, key=str.lower) if cid else []
        return out

    def check_name(self, field, path, value, required=True):
        """A name for `field` as Service Desk spells it. Unknown: an error with the closest names if the person
        chose it, else nothing (a default that isn't there is left out). Lists unreadable or cut short: the value
        as given, so Service Desk decides."""
        if not value:
            return ""
        hit, names, complete = self._find(path, path, value)
        if hit:
            return hit[1]
        if not names or not complete:
            return value if required else ""
        if not required:
            return ""
        label = SD_FIELD_LABEL.get(field, field.replace("_", " ").title())
        raise RuntimeError(f"Service Desk has no {label} \u201c{value}\u201d. Closest: {_closest(value, [n for _, n in names])}.")

    def check_group(self, group):
        """The group as Service Desk spells it, or a clear reason it isn't there (with the closest names).
        If Service Desk's group list can't be read in full, the name goes as typed."""
        hit, groups, complete = self._find("groups", "groups", group)
        if hit:
            return hit[1]
        if not groups or not complete:
            return group
        raise RuntimeError(f"Service Desk has no Group \u201c{group}\u201d. Closest: {_closest(group, [n for _, n in groups])}.")

    def check_category(self, category, subcategory):
        """Before creating: the Category and Sub Category as Service Desk spells them, or a clear reason they
        aren't there (with the closest names). If Service Desk's lists can't be read, the names go as typed."""
        fixed = {}
        if not category:
            return fixed
        hit, cats, complete = self._find("", "categories", category)
        if not hit:
            if not cats or not complete:
                return fixed
            raise RuntimeError(f"Service Desk has no Category \u201c{category}\u201d. Closest: {_closest(category, [n for _, n in cats])}.")
        fixed["category"] = hit[1]
        if subcategory and hit[0]:
            sh, subs, complete = self._find(hit[0], f"categories/{hit[0]}/subcategories", subcategory)
            if sh:
                fixed["subcategory"] = sh[1]
            elif subs and complete:
                raise RuntimeError(f"\u201c{subcategory}\u201d isn't a Sub Category of {hit[1]} in Service Desk. Closest: {_closest(subcategory, [n for _, n in subs])}.")
        return fixed

    def ticket_url(self, rid):
        # Where people open the ticket (the same address works for the requester in the self-service portal).
        base = self.base_url()
        if not base:
            return ""
        return f"{base}/ui/requests/{rid}/details" if "/app/" in base else f"{base}/WorkOrder.do?woMode=viewWO&woID={rid}"

    def create(self, subject, description, group="", tid="", email="", name="", due="", under="", form=None):
        # New request as the signed-in technician (needs the CREATE scope). Extras (group, technician, due date) can
        # be refused by a template's rules, so if the full version fails we create it with subject and description
        # only and say so; the hub's normal assign step can set the technician afterwards.
        html = "<br>".join(_esc(line) for line in description.splitlines()) or _esc(description)
        base = {"subject": subject, "description": html}
        # Required by the form (requester, category, sub-category; item if given): always sent, never dropped.
        form = form or {}
        if form.get("requester"):
            r = form["requester"]
            base["requester"] = {"email_id": r} if SD_EMAIL.match(r) else {"name": r}
        form = {**form, **self.check_category(form.get("category", ""), form.get("subcategory", ""))}
        for k in ("category", "subcategory", "item"):
            if form.get(k):
                base[k] = {"name": form[k]}
        # Fields Service Desk itself requires on a new request (mode, request type, service category, status):
        # as Service Desk spells them, with the usual defaults when the form left one empty.
        for k, path, default in (("mode", "modes", "Web Form"), ("request_type", "request_types", "Incident"),
                                 ("service_category", "service_categories", "General Support Request"), ("status", "statuses", "Open")):
            v = self.check_name(k, path, form.get(k) or default, required=bool(form.get(k)))
            if v:
                base[k] = {"name": v}
        extras = {}
        if group:
            # Service Desk requires the group too, so it is never dropped from the tries below.
            group = self.check_group(group)
            base["group"] = {"name": group}
        if tid or email or name:
            extras["technician"] = {"id": tid} if tid else {"email_id": email} if email else {"name": name}
        if due:
            try:
                ms = int(datetime.datetime.strptime(due + " 17:00", "%Y-%m-%d %H:%M").timestamp() * 1000)
                extras["due_by_time"] = {"value": str(ms)}
            except ValueError:
                pass
        placed, place = "", {}
        if under:
            placed, place = self.find_under(under)
        lost = f" (couldn't find \u201c{under}\u201d in Service Desk, so it isn't filed under it)" if under and not placed else ""
        full = {**base, **place, **extras}

        def filed(body):
            return bool(place) and all(body.get(k) == v for k, v in place.items())

        def note_for(body):
            # Say exactly what this version leaves out, from the difference with what was asked for.
            gone = [w for k, w in (("technician", "the technician"), ("due_by_time", "the due date")) if k in full and k not in body]
            if "item" in full and "item" not in body:
                gone.append(f"the Item \u201c{form['item']}\u201d")
            parts = []
            if gone:
                parts.append("created without " + " or ".join(gone))
            if place and not filed(body):
                parts.append(f"not filed under \u201c{under}\u201d")
            if parts:
                return " and ".join(parts) + "; Service Desk refused " + ("them" if len(gone) + (1 if place and not filed(body) else 0) > 1 else "it")
            return lost.strip(" ()")

        tries = [full, {**base, **place}, {**base, **extras}, base]
        if base.get("item"):  # the Item is optional on the form: one that doesn't fit shouldn't stop the ticket
            tries.append({k: v for k, v in base.items() if k != "item"})
        seen_bodies = []
        tries = [t for t in tries if not (t in seen_bodies or seen_bodies.append(t))]
        last, errs = None, []
        for body in tries:
            try:
                r = (self.call("POST", "requests", {"request": body}) or {}).get("request") or {}
            except SdRefused as e:
                # A clear "no": nothing was created, so a simpler version is safe to try. Anything else (no
                # answer, a server error) stops here: trying again could create the ticket twice.
                last = e
                if str(e) not in errs:
                    errs.append(str(e))
                log(f"service desk: create sent {sorted(body)} -> {e}")  # field names only
                continue
            rid = str(r.get("id") or "")
            if not SD_RID.match(rid):
                raise RuntimeError("Service Desk accepted the ticket but didn't say its number. Look for it in Service Desk before creating it again.")
            note = note_for(body)
            return {"rid": rid, "id": str(r.get("display_id") or rid), "url": self.ticket_url(rid), **({"note": note} if note else {}), **({"under": placed} if filed(body) else {})}
        # Every distinct refusal (the full try and the bare one can differ), naming the value to fix where we can.
        text = " | ".join(errs) if errs else str(last)
        for k, label in (("requester", "Requester"), ("category", "Category"), ("subcategory", "Sub Category"), ("item", "Item")):
            if form.get(k) and re.search(rf"\b{label}\b", text):
                text += f" Check the {label} \u201c{form[k]}\u201d: it has to match Service Desk exactly" + (" (and belong to the Category)" if k in ("subcategory", "item") else "") + "."
        raise RuntimeError(text)

    def technicians(self, group=""):
        """Technicians seen on recent tickets (the group's first, when we know it): [{id, name, email_id}].
        Uses only the read-requests permission the connection already has. Kept for 30 minutes."""
        key = (group or "").lower()
        hit = self.tech_cache.get(key)
        if hit and time.time() - hit[0] < 1800:
            return hit[1]
        found = {}
        crits = ([{"field": "group.name", "condition": "is", "value": group}] if group else []) + [None]
        for crit in crits:
            for page in range(3):
                li = {"row_count": 100, "start_index": 1 + page * 100, "sort_field": "last_updated_time", "sort_order": "desc", "get_total_count": False}
                if crit:
                    li["search_criteria"] = crit
                try:
                    res = self.call("GET", "requests?input_data=" + urllib.parse.quote(json.dumps({"list_info": li})))
                except RuntimeError:
                    if crit:
                        break  # this Service Desk doesn't take the group filter: try without it
                    raise
                rows = (res or {}).get("requests") or []
                for r in rows:
                    t = r.get("technician") if isinstance(r, dict) else None
                    if isinstance(t, dict) and t.get("id"):
                        found.setdefault(str(t["id"]), {"id": str(t["id"]), "name": t.get("name") or "", "email_id": t.get("email_id") or ""})
                if not ((res or {}).get("list_info") or {}).get("has_more_rows"):
                    break
            if found:
                break
        techs = list(found.values())
        self.tech_cache[key] = (time.time(), techs)
        return techs


def _closest(name, names, n=4):
    """A few names that look like `name` (for a "did you mean" hint)."""
    import difflib
    key = (name or "").lower()
    pick = difflib.get_close_matches(key, [x.lower() for x in names], n=n, cutoff=0.3)
    found = [next(x for x in names if x.lower() == p) for p in pick] or [x for x in names if key[:3] and x.lower().startswith(key[:3])][:n]
    return ", ".join(found) if found else "none close; check the spelling in Service Desk"


def _norm_name(s):
    return " ".join(re.sub(r"[^a-z0-9 ]", " ", (s or "").lower()).split())


def match_tech(techs, name="", email=""):
    """The technician ID for a hub person: email, then full name, then first + last name (ignoring middle
    initials: "Cathy Garcia" = "Cathy E. Garcia"), then a first name only one technician has."""
    e = (email or "").strip().lower()
    if e:
        for t in techs:
            if (t.get("email_id") or "").lower() == e:
                return t["id"]
    n = _norm_name(name)
    if not n:
        return None
    for t in techs:
        if _norm_name(t.get("name")) == n:
            return t["id"]
    parts = n.split()
    if len(parts) > 1:
        hits = [t for t in techs if (lambda q: q and q[0] == parts[0] and q[-1] == parts[-1])(_norm_name(t.get("name")).split())]
    else:
        hits = [t for t in techs if _norm_name(t.get("name")).split()[:1] == parts]
    return hits[0]["id"] if len(hits) == 1 else None


def _plain(v, cap=4000):
    # Service Desk text is HTML: keep the words and line breaks only.
    if not isinstance(v, str):
        return ""
    s = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", "", v)
    s = re.sub(r"(?i)<br\s*/?>|</(p|div|li|tr|h\d)>", "\n", s)
    s = htmllib.unescape(re.sub(r"<[^>]+>", "", s))
    s = re.sub(r"[ \t\xa0]+", " ", s)
    s = re.sub(r"\n\s*\n+", "\n\n", s).strip()
    return s[:cap]


def _sd_time(v):
    # Service Desk times are {"value": "<ms>", "display_value": ...}.
    try:
        ms = int((v or {}).get("value") if isinstance(v, dict) else v)
        return datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    except (TypeError, ValueError):
        return ""


def _sd_name(v):
    if isinstance(v, dict):
        return _plain(v.get("name") or v.get("email_id") or "")[:80]
    return _plain(v)[:80]


def _sd_val(v):
    if isinstance(v, dict):
        v = v.get("name") or v.get("display_value") or v.get("value")
    if isinstance(v, list):
        v = ", ".join(_sd_val(x) for x in v)
    return _plain(v if isinstance(v, str) else ("" if v is None else str(v)))[:120]


def _esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


# Service Desk's field names as the incident form labels them.
SD_FIELD_LABEL = {"requester": "Requester", "category": "Category", "subcategory": "Sub Category", "item": "Item",
                  "subject": "Subject", "description": "Description", "group": "Group", "technician": "Technician",
                  "template": "Template", "request_type": "Request type", "status": "Status", "impact": "Impact",
                  "priority": "Priority", "urgency": "Urgency", "level": "Level", "mode": "Mode", "site": "Site",
                  "due_by_time": "Due by", "service_category": "Service category"}

# Service Desk's per-field codes (v3 API) in plain words.
SD_CODE_TEXT = {"4001": "not a value Service Desk recognises", "4002": "you're not allowed to set it",
                "4003": "not allowed here", "4005": "not a valid value", "4007": "not found in Service Desk",
                "4008": "matches more than one (use the exact name or the email)", "4009": "can't be set on a new ticket",
                "4012": "required by Service Desk but missing", "4014": "too long", "4016": "not allowed for this template"}


def sd_error_text(code, body):
    """Service Desk's own message, briefly: e.g. 'You don't have permission' or 'Invalid input'."""
    msg = ""
    try:
        j = json.loads(body)
        st = j.get("response_status") or {}
        st = st[0] if isinstance(st, list) and st else st
        msgs = st.get("messages") or []
        parts = []
        for m in msgs:
            if not isinstance(m, dict):
                continue
            text = m.get("message") or ""
            if not text or text.lower() == "failed":  # Service Desk often sends only a code: say what it means
                text = SD_CODE_TEXT.get(str(m.get("status_code")), "") or (f"refused (code {m['status_code']})" if m.get("status_code") else m.get("type") or "")
            fields = m.get("fields") or ([m["field"]] if m.get("field") else [])
            fields = [SD_FIELD_LABEL.get(str(f), "custom field " + str(f).split(".")[-1] if str(f).startswith("udf_fields") else str(f)) for f in fields if f]
            if fields:  # which field Service Desk didn't like, e.g. "Sub Category: Invalid value"
                text = f"{', '.join(fields)}: {text}" if text else ", ".join(fields)
            if text:
                parts.append(text)
        msg = "; ".join(parts) or st.get("status") or ""
        # Service Desk's codes and field names as sent (no values), for the message and the helper log.
        codes = [str(st.get("status_code") or "")] + [" ".join(x for x in [str(m.get("status_code") or ""), *[str(f) for f in (m.get("fields") or ([m["field"]] if m.get("field") else []))]] if x)
                                                       for m in msgs if isinstance(m, dict)]
        codes = "; ".join(c for c in codes if c)
        if codes:
            msg = f"{msg} [Service Desk codes: {codes}]" if msg else f"[Service Desk codes: {codes}]"
        log(f"service desk: {code} response_status keys={sorted(st) if isinstance(st, dict) else type(st).__name__} codes={codes or 'none'}")
    except Exception:  # noqa: BLE001
        log(f"service desk: {code} reply wasn't JSON ({len(body or '')} bytes)")
    if code in (401, 403):
        return f"Service Desk said no ({code}){': ' + msg if msg else ''}. Your Service Desk role may not allow this, or the connection needs the update permission: connect again."
    return f"Service Desk error {code}{': ' + msg if msg else ''}."


# ---------------------------------------------------------------- stopping a helper that's stuck

NO_WINDOW = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW: no console flashes from pythonw


def _run(cmd, timeout=15):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, creationflags=NO_WINDOW)
        return r.stdout or ""
    except Exception:  # noqa: BLE001
        return ""


def _for_user(cmd, user):
    """A helper started for another hub user (--user, tests and shared PCs) isn't ours to stop."""
    m = re.search(r"--user[= ]+(\S+)", cmd)
    return not m or user is None or m.group(1).strip('"') == user


def helper_pids(user=None):
    """This user's Core Work Hub helpers (python running hub_server.py), not counting this process."""
    me = os.getpid()
    pids = set()
    if os.name == "nt":
        out = _run(["powershell", "-NoProfile", "-NonInteractive", "-Command",
                    "Get-CimInstance Win32_Process -Filter \"Name like 'python%' or Name like 'py%'\" | "
                    "ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)\" }"])
        parent = {}
        found = set()
        for line in out.splitlines():
            parts = line.split("|", 2)
            if len(parts) < 3 or not parts[0].strip().isdigit():
                continue
            pid = int(parts[0])
            parent[pid] = int(parts[1]) if parts[1].strip().isdigit() else 0
            if "hub_server.py" in parts[2] and _for_user(parts[2], user):
                found.add(pid)
        # Never this process's own launcher chain (py.exe starts python.exe, which runs us).
        p = me
        while p in parent and parent[p] not in (0, p):
            p = parent[p]
            found.discard(p)
        # Only this Windows user's processes (a shared PC can have other people's helpers).
        who = f"{os.environ.get('USERDOMAIN', '')}\\{os.environ.get('USERNAME', '')}".strip("\\")
        mine = _run(["tasklist", "/FI", f"USERNAME eq {who}", "/FO", "CSV", "/NH"])
        own = set()
        for line in mine.splitlines():
            parts = [x.strip('"') for x in line.split('","')]
            if len(parts) > 1 and parts[1].isdigit():
                own.add(int(parts[1]))
        pids = found & own if own else found
    else:
        uid = os.getuid()
        for d in os.listdir("/proc"):
            if not d.isdigit():
                continue
            try:
                if os.stat(f"/proc/{d}").st_uid != uid:
                    continue
                with open(f"/proc/{d}/cmdline", "rb") as f:
                    argv = [a.decode("utf-8", "replace") for a in f.read().split(b"\0") if a]
                cmd = " ".join(argv)
                # The python process itself, not a wrapper that happens to mention it (timeout, sh -c ...).
                if argv and os.path.basename(argv[0]).startswith("python") and "hub_server.py" in cmd and _for_user(cmd, user):
                    pids.add(int(d))
            except OSError:
                continue
        p = os.getppid()
        while p > 1:
            pids.discard(p)
            try:
                with open(f"/proc/{p}/stat", encoding="utf-8") as f:
                    p = int(f.read().split(")")[-1].split()[1])
            except (OSError, ValueError, IndexError):
                break
    pids.discard(me)
    return pids


def alive(pid):
    if os.name == "nt":
        return str(pid) in _run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"])
    try:
        os.kill(pid, 0)
        # A stopped-but-unreaped child still answers; treat a zombie as gone.
        with open(f"/proc/{pid}/stat", encoding="utf-8") as f:
            return f.read().split(")")[-1].split()[0] != "Z"
    except OSError:
        return False


def kill(pid):
    if os.name == "nt":
        _run(["taskkill", "/F", "/T", "/PID", str(pid)])
    else:
        import signal

        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass


def read_state():
    try:
        with open(STATE_FILE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return None


def stop_helpers(user, wait=4.0):
    """Stop this user's helper: ask it nicely, then end any that are stuck. Returns how many were running."""
    import urllib.request

    st = read_state()
    pids = helper_pids(user)
    if st and st.get("user") == user:
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{st['port']}/api/stop", data=b"", method="POST", headers={"X-Hub-Key": st["key"]})
            urllib.request.urlopen(req, timeout=2).close()
        except Exception:  # noqa: BLE001
            pass
        if st.get("pid") and st["pid"] != os.getpid():
            pids.add(int(st["pid"]))
    pids = {p for p in pids if alive(p)}
    deadline = time.time() + wait
    while time.time() < deadline and any(alive(p) for p in pids):
        time.sleep(0.2)
    stuck = [p for p in pids if alive(p)]
    for p in stuck:
        kill(p)
        log(f"ended a stuck helper (pid {p})")
    try:
        os.remove(STATE_FILE)
    except OSError:
        pass
    if pids:
        log(f"stopped {len(pids)} helper(s)")
    return len(pids)


def spawn_restart(hub):
    """Start a fresh helper that replaces this one (used by the page's Restart button)."""
    args = [sys.executable, os.path.abspath(__file__), "--folder", hub.folder, "--restart", "--browser", hub.browser]
    if hub.test_user:
        args += ["--user", hub.test_user]
    kw = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "close_fds": True}
    if os.name == "nt":
        kw["creationflags"] = 0x00000008 | 0x00000200 | NO_WINDOW  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    else:
        kw["start_new_session"] = True
    subprocess.Popen(args, **kw)  # noqa: S603 - our own script, fixed arguments


def already_running(user, folder):
    """If this user's launcher is already up for this hub folder, reuse it (one per person per PC).
    One left running for a different folder (e.g. the hub was moved) is told to stop."""
    try:
        with open(STATE_FILE, encoding="utf-8") as f:
            st = json.load(f)
        if st.get("user") != user:
            return None
        import urllib.request

        same = os.path.normcase(os.path.abspath(st.get("folder", ""))) == os.path.normcase(os.path.abspath(folder))
        if not same:
            try:
                req = urllib.request.Request(f"http://127.0.0.1:{st['port']}/api/stop", data=b"", method="POST", headers={"X-Hub-Key": st["key"]})
                urllib.request.urlopen(req, timeout=2).close()
                log(f"stopped the helper for {st.get('folder')} (now {folder})")
            except Exception:  # noqa: BLE001
                pass
            return None

        req = urllib.request.Request(f"http://127.0.0.1:{st['port']}/api/ping", headers={"X-Hub-Key": st["key"]})
        with urllib.request.urlopen(req, timeout=3) as r:
            if r.status == 200:
                return st
    except Exception:  # noqa: BLE001
        pass
    # It didn't answer: a helper that's hung (or left over) would otherwise sit there forever. End it first.
    try:
        st = read_state()
        if st and st.get("user") == user:
            log("the running helper didn't answer: replacing it")
            stop_helpers(user, wait=1.0)
    except Exception:  # noqa: BLE001
        pass
    return None


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser(description="Core Work Hub launcher")
    ap.add_argument("--folder", default=os.environ.get("CWH_FOLDER") or os.path.dirname(here), help="shared hub folder (default: the folder above this script)")
    ap.add_argument("--browser", default=os.environ.get("CWH_BROWSER", "edge"), choices=["edge", "default", "none"])
    ap.add_argument("--port", type=int, default=int(os.environ.get("CWH_PORT", "0") or 0))
    ap.add_argument("--user", default=os.environ.get("CWH_USER"), help=argparse.SUPPRESS)  # tests only
    ap.add_argument("--stop", action="store_true", help="stop the hub helper on this PC (ends it if it's stuck)")
    ap.add_argument("--restart", action="store_true", help="stop the hub helper on this PC, then start it again")
    args = ap.parse_args()

    user = args.user or windows_username()
    if args.stop:
        n = stop_helpers(user)
        msg = f"Stopped Core Work Hub ({n} helper{'s' if n != 1 else ''})." if n else "Core Work Hub wasn't running."
        print(msg, flush=True)
        return
    if args.restart:
        stop_helpers(user)
        log("restart: starting a fresh helper")
    if not os.path.isfile(os.path.join(args.folder, "index.html")):
        log(f"index.html not found in {args.folder}")
        print(f"index.html not found in {args.folder}", file=sys.stderr)
        sys.exit(2)

    st = already_running(user, args.folder) if not args.port and not args.restart else None
    if st:
        open_browser(f"http://127.0.0.1:{st['port']}/#key={st['key']}", args.browser)
        return

    hub = Hub(args.folder, user)
    hub.browser = args.browser
    hub.test_user = args.user
    port = args.port or free_port()
    httpd = Server(("127.0.0.1", port), make_handler(hub, port))
    hub.stop = httpd.shutdown
    try:
        os.makedirs(STATE_DIR, exist_ok=True)
        with open(STATE_FILE, "w", encoding="utf-8") as f:
            json.dump({"port": port, "key": hub.key, "user": user, "folder": hub.folder, "pid": os.getpid()}, f)
    except OSError:
        pass
    log(f"started for {user} on 127.0.0.1:{port}, folder {hub.folder}")

    def idle_watch():
        while True:
            time.sleep(30)
            if time.time() - hub.last_seen > IDLE_EXIT_SECONDS:
                log("idle: stopping")
                httpd.shutdown()
                return

    threading.Thread(target=idle_watch, daemon=True).start()
    url = f"http://127.0.0.1:{port}/#key={hub.key}"
    print(f"CWH_READY {url}", flush=True)
    open_browser(url, args.browser)
    try:
        httpd.serve_forever(poll_interval=0.5)
    finally:
        httpd.server_close()
        try:
            hub.session.release()  # a second computer waiting view-only can take over at once
        except Exception:  # noqa: BLE001
            pass
        try:
            with open(STATE_FILE, encoding="utf-8") as f:
                if json.load(f).get("pid") == os.getpid():
                    os.remove(STATE_FILE)
        except Exception:  # noqa: BLE001
            pass


if __name__ == "__main__":
    main()
