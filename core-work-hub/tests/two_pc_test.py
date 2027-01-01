"""Launcher: the same person with the hub open on two computers ("Safe on two computers", features.twoPc).

Two helper PROCESSES for one user on one folder stand in for two PCs. What this checks:
  * switch off or missing: the helper answers exactly as before and writes no new file
  * one writer at a time: 500 saves from each helper at once, every line there once, whole, and the audit chain holds
  * one helper dies while it holds the file, another is killed half-way: no torn line, the survivor keeps saving
  * the other computer keeps the file too long: the save waits, then says so, and nothing is written
  * the second computer is view-only with a clear message, and takes over when the first stops, dies or closes its page
  * presence accepts the optional "item" and "state" fields and nothing else new

Run: python3 tests/two_pc_test.py   (standard library only; no network)
What it cannot show is in deploy/ADMIN-GUIDE.md ("Safe on two computers"): a real Windows file share.
"""
import hashlib
import json
import os
import re
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(HERE, "..", "launcher", "hub_server.py")
sys.path.insert(0, os.path.join(HERE, "..", "launcher"))
fails = 0
procs = []


def check(cond, msg):
    global fails
    print(("ok   " if cond else "FAIL ") + msg, flush=True)
    if not cond:
        fails += 1


def free():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def new_hub(features):
    d = tempfile.mkdtemp(prefix="cwh-2pc-")
    with open(os.path.join(d, "index.html"), "w") as f:
        f.write("<!doctype html><title>hub</title>")
    cfg = {"people": []}
    if features is not None:
        cfg["features"] = features
    with open(os.path.join(d, "hub-config.json"), "w") as f:
        json.dump(cfg, f)
    return d


class Helper:
    """One helper process: one PC."""

    def __init__(self, folder, user, machine, **env):
        self.port = free()
        e = dict(os.environ, LOCALAPPDATA=tempfile.mkdtemp(prefix="cwh-2pc-state-"), CWH_MACHINE=machine, **env)
        self.p = subprocess.Popen([sys.executable, SERVER, "--folder", folder, "--browser", "none", "--port", str(self.port), "--user", user],
                                  env=e, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        procs.append(self.p)
        line = self.p.stdout.readline()
        m = re.search(r"#key=(\S+)", line)
        if not m:
            raise RuntimeError("helper did not start: " + line)
        self.key = m.group(1)

    def call(self, path, body=None, timeout=30):
        """(status, parsed JSON or text, headers). status 0 = the helper is gone."""
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=body, method="POST" if body is not None else "GET", headers={"X-Hub-Key": self.key})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw, code, hdr = r.read(), r.status, r.headers
        except urllib.error.HTTPError as e:
            raw, code, hdr = e.read(), e.code, e.headers
        except Exception:  # noqa: BLE001
            return 0, None, {}
        try:
            return code, json.loads(raw.decode("utf-8")), hdr
        except ValueError:
            return code, raw.decode("utf-8", "replace"), hdr

    def save(self, *events):
        return self.call("/api/changes/append", ("\n".join(json.dumps(e, ensure_ascii=False) for e in events) + "\n").encode("utf-8"))

    def stop(self):
        self.call("/api/stop", b"")
        try:
            self.p.wait(timeout=8)
        except subprocess.TimeoutExpired:
            self.p.kill()

    def kill(self):
        self.p.send_signal(signal.SIGKILL)
        self.p.wait()


def ev(i, who, text="moved a card"):
    return {"id": f"{who}-{i}", "type": "item.move", "ts": "2027-01-02T10:00:00.000Z", "user": "wes", "item": "SD:INC-1", "data": {"note": text}}


TAIL = re.compile(r',"_h":"([0-9a-f]{64})"\}$')


def sha(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def audit(folder):
    """The page's audit check (src/model/chain.ts verifyChains), line for line. Returns (stamped, problems, witnessed)."""
    d = os.path.join(folder, "changes")
    problems, hashes, vouches, stamped, witnessed = [], {}, [], 0, 0
    for fn in sorted(os.listdir(d)):
        if not fn.endswith(".jsonl"):
            continue
        user, seen, prev, chained, last_t = fn[:-6], set(), None, False, ""
        hashes[user] = seen
        with open(os.path.join(d, fn), encoding="utf-8", newline="") as f:
            lines = f.read().split("\n")
        for n, line in enumerate(lines):
            line = line.strip()
            if not line:
                continue
            m = TAIL.search(line)
            if not m:
                h = sha(line)
                seen.add(h[:16])
                if chained:
                    problems.append((user, n + 1, "no stamp after stamped lines"))
                prev = h
                continue
            chained = True
            stamped += 1
            body = line[:m.start()] + "}"
            seen.add(m.group(1)[:16])
            if sha(body) != m.group(1):
                problems.append((user, n + 1, "changed after it was saved")); prev = m.group(1); continue
            try:
                o = json.loads(body)
            except ValueError:
                problems.append((user, n + 1, "not valid JSON")); prev = m.group(1); continue
            if o.get("_p") != (prev or "start"):
                problems.append((user, n + 1, "a line before it was removed, changed or moved"))
            if o.get("_t") and last_t and o["_t"] < last_t:
                problems.append((user, n + 1, "its time is earlier than the line before it"))
            last_t = o.get("_t") or last_t
            for u, wh in (o.get("_w") or {}).items():
                vouches.append((user, n + 1, u, wh))
            prev = m.group(1)
    for frm, n, u, wh in vouches:
        if u not in hashes:
            continue
        if wh in hashes[u]:
            witnessed += 1
        else:
            problems.append((u, 0, f"{frm} line {n} vouches for a line that is gone"))
    return stamped, problems, witnessed


def lines_of(folder, user="wes"):
    p = os.path.join(folder, "changes", user + ".jsonl")
    if not os.path.exists(p):
        return b"", []
    with open(p, "rb") as f:
        raw = f.read()
    return raw, [x for x in raw.decode("utf-8").split("\n") if x.strip()]


def whole(folder, user="wes"):
    """Every line is one complete stamped event and the file ends with a line break. Returns the ids in order."""
    raw, rows = lines_of(folder, user)
    ids, bad = [], 0
    for r in rows:
        try:
            o = json.loads(r)
            if not TAIL.search(r) or not isinstance(o.get("id"), str):
                bad += 1
            ids.append(o.get("id"))
        except ValueError:
            bad += 1
    return ids, bad, raw.endswith(b"\n") or not raw


def hammer(helper, who, n, acked, unsure, stop_on_gone=True):
    for i in range(n):
        # A long note with non-ASCII text now and then, and a two-line save every tenth time.
        e = ev(i, who, "ünïcødé — “quoted” " * 40 if i % 7 == 0 else "moved a card")
        batch = [e, ev(f"{i}b", who)] if i % 10 == 0 else [e]
        code, body, _ = helper.save(*batch)
        for tries in range(20):  # what the page does: the change is kept and sent again
            if code != 423:
                break
            code, body, _ = helper.save(*batch)
        if code == 200:
            acked.extend(x["id"] for x in batch)
        elif code == 0:
            unsure.extend(x["id"] for x in batch)  # the helper died mid-save: the line may or may not be there
            if stop_on_gone:
                return
        else:
            acked.append(f"REFUSED {code} {body}")


class Remote:
    """A helper as seen from a driver process (its own process, so two drivers really run at the same time)."""

    def __init__(self, port, key):
        self.port, self.key = port, key

    call, save = Helper.call, Helper.save


def drive(pairs, n):
    """One driver PROCESS per helper, all started together. pairs: (helper, who). Returns {who: (acked, unsure)}."""
    gate = tempfile.mktemp(prefix="cwh-2pc-go-")
    ps = {w: subprocess.Popen([sys.executable, os.path.abspath(__file__), "--drive", str(h.port), h.key, w, str(n), gate], stdout=subprocess.PIPE, text=True) for h, w in pairs}
    time.sleep(0.5)
    open(gate, "w").close()  # go
    return ps


def driven(ps):
    out = {}
    for w, p in ps.items():
        o = json.loads(p.communicate()[0])
        out[w] = (o["acked"], o["unsure"])
    return out


def wait_for(fn, seconds, every=0.25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(every)
    return fn()


# ------------------------------------------------------------------ 1. switch off / missing: as before
def t_switch_off():
    for label, feats in (("missing", None), ("off", {"twoPc": False}), ("not exactly true", {"twoPc": "yes"})):
        hub = new_hub(feats)
        a, b = Helper(hub, "wes", "PC-ONE"), Helper(hub, "wes", "PC-TWO")
        wa, wb = a.call("/api/whoami")[1], b.call("/api/whoami")[1]
        check(sorted(wa) == ["folder", "label", "username", "writable"] and wa["writable"] and wb["writable"], f"switch {label}: whoami answers as before on both computers")
        code, body, hdr = a.call("/api/changes")
        check(code == 200 and body == [] and "X-Hub-Two-Pc" not in hdr, f"switch {label}: the change list carries nothing new")
        check(a.save(ev(1, "a"))[0] == 200 and b.save(ev(1, "b"))[0] == 200, f"switch {label}: both computers save, as before")
        time.sleep(0.2)
        check(sorted(os.listdir(os.path.join(hub, "changes"))) == ["wes.jsonl"], f"switch {label}: no new file in the shared folder")
        a.stop(); b.stop()


# ------------------------------------------------------------------ 2. 500 saves each at once
def t_hammer():
    hub = new_hub({"twoPc": True})
    env = {"CWH_TEST_TWOPC_LOCK_ONLY": "1"}  # both computers may write here: this part is about the file itself
    a, b, t = Helper(hub, "wes", "PC-ONE", **env), Helper(hub, "wes", "PC-TWO", **env), Helper(hub, "trey", "PC-NINE", **env)
    t0 = time.time()
    res = driven(drive(((a, "a"), (b, "b"), (t, "t")), 500))
    got = {w: r[0] for w, r in res.items()}
    unsure = [x for r in res.values() for x in r[1]]
    ids, bad, ends = whole(hub)
    want = got["a"] + got["b"]
    check(len(want) == 1100 and not unsure and not any(str(x).startswith("REFUSED") for x in want), f"two computers, 500 saves each at once (1,100 lines with the two-line saves): every save was accepted ({time.time() - t0:.1f}s)")
    check(sorted(ids) == sorted(want), f"every line is in the file exactly once ({len(ids)} lines)")
    check(bad == 0 and ends, "every line is whole and readable")
    ai = [x for x in ids if x.startswith("a-")]
    check(ai == got["a"] and [x for x in ids if x.startswith("b-")] == got["b"], "each computer's saves are in the order it made them")
    mixed = sum(1 for i in range(1, len(ids)) if ids[i][0] != ids[i - 1][0])
    check(mixed > 20, f"the two computers really were writing at the same time ({mixed} hand-overs between them)")
    stamped, problems, witnessed = audit(hub)
    check(not problems and stamped == 1100 + len(got["t"]), f"the audit check passes: {stamped} stamped lines, 0 problems" + (f" (first: {problems[0]})" if problems else ""))
    check(witnessed > 1000, f"the other person's file still vouches for this one, and the other way round ({witnessed} checks)")
    check(sorted(os.listdir(os.path.join(hub, "changes"))) == ["trey.jsonl", "wes.jsonl"], "the one-writer rule leaves no extra file behind")
    for h in (a, b, t):
        h.stop()


def t_control():
    """Not pass/fail: the same two-computer run on the old way of saving (switch off), to show the run is a real one."""
    hub = new_hub({"twoPc": False})
    a, b = Helper(hub, "wes", "PC-ONE"), Helper(hub, "wes", "PC-TWO")
    driven(drive(((a, "a"), (b, "b")), 500))
    ids, bad, _ = whole(hub)
    _, problems, _ = audit(hub)
    print(f"note for comparison, switch OFF, same run: {len(ids)} lines, {bad} unreadable, {len(problems)} audit problems (this is the damage the switch prevents)", flush=True)
    a.stop(); b.stop()


# ------------------------------------------------------------------ 3. one dies half-way
def t_killed():
    hub = new_hub({"twoPc": True})
    env = {"CWH_TEST_TWOPC_LOCK_ONLY": "1"}
    a = Helper(hub, "wes", "PC-ONE", CWH_TEST_DIE_HOLDING="250", **env)  # dies while it holds the file, at its 250th save
    b = Helper(hub, "wes", "PC-TWO", **env)
    res = driven(drive(((a, "a"), (b, "b")), 500))
    (ga, ua), (gb, ub) = res["a"], res["b"]
    a.p.wait(timeout=5)
    ids, bad, ends = whole(hub)
    check(a.p.returncode == 9 and len(ua) >= 1, f"one computer died while it held the file, half-way ({len(ga)} lines saved before)")
    check(len(gb) == 550 and not ub and not any(str(x).startswith("REFUSED") for x in gb), "the other computer kept saving: all 500 of its saves went through")
    check(bad == 0 and ends, "no torn line")
    check(set(ga + gb) <= set(ids) and len(ids) == len(set(ids)) and set(ids) <= set(ga + gb + ua), "everything that was confirmed is there once; nothing else is")
    stamped, problems, _ = audit(hub)
    check(not problems, f"the audit check passes after the crash ({stamped} lines)" + (f" (first: {problems[0]})" if problems else ""))

    # The same again with the process killed from outside at an arbitrary moment (power off, Task Manager).
    c = Helper(hub, "wes", "PC-THREE", **env)
    ps = drive(((c, "c"), (b, "d")), 500)
    wait_for(lambda: sum(1 for x in whole(hub)[0] if x.startswith("c-")) >= 150, 30, 0.005)
    c.kill()
    res = driven(ps)
    (gc, uc), (gb2, ub2) = res["c"], res["d"]
    ids, bad, ends = whole(hub)
    check(len(gb2) == 550 and not ub2, f"killed from outside after {len(gc)} lines: the survivor's 500 saves all went through")
    check(0 < len(gc) < 550 and len(uc) >= 1, "it was stopped part-way through its saves")
    check(bad == 0 and ends and set(gc + gb2) <= set(ids) and len(ids) == len(set(ids)), "no torn line, nothing confirmed is missing, nothing is there twice")
    stamped, problems, _ = audit(hub)
    check(not problems, f"the audit check passes ({stamped} lines)" + (f" (first: {problems[0]})" if problems else ""))
    b.stop()


# ------------------------------------------------------------------ 4. the other computer keeps the file
def t_busy():
    try:
        import fcntl
    except ImportError:
        print("skip the busy-file check: it holds the file the Linux way"); return
    hub = new_hub({"twoPc": True})
    a = Helper(hub, "wes", "PC-ONE", CWH_TEST_TWOPC_LOCK_ONLY="1", CWH_TEST_TWOPC="1,1,4,0.5,1")
    check(a.save(ev(0, "a"))[0] == 200, "a first save goes through")
    before = lines_of(hub)[0]
    fd = os.open(os.path.join(hub, "changes", "wes.jsonl"), os.O_RDWR)
    fcntl.flock(fd, fcntl.LOCK_EX)  # "the other computer" has the file and does not let go
    t0 = time.time()
    code, body, _ = a.save(ev(1, "a"))
    took = time.time() - t0
    check(code == 423 and body.get("error") == "Another computer is saving. Try again." and body.get("busy") is True, "while the other computer holds the file the save is refused with: Another computer is saving. Try again.")
    check(0.9 <= took < 4, f"it waited first ({took:.1f}s with the test's 1s limit; 8s in real use)")
    check(lines_of(hub)[0] == before, "nothing was written, so nothing is half there")
    # The other computer lets go while this one is waiting: the save goes through without an error.
    threading.Timer(0.4, lambda: os.close(fd)).start()
    code, body, _ = a.save(ev(1, "a"))
    check(code == 200 and whole(hub)[0] == ["a-0", "a-1"], "once the other computer lets go, the same save goes through (the change was not dropped)")
    check(not audit(hub)[1], "the audit check passes")
    a.stop()


# ------------------------------------------------------------------ 5. second computer is view-only, then takes over
def t_view_only():
    hub = new_hub({"twoPc": True})
    fast = {"CWH_TEST_TWOPC": "1,1,4,0.5,1"}  # lock wait 1s, marker refreshed every 1s, abandoned after 4s, tick 0.5s, page closed 1s
    marker = os.path.join(hub, "changes", "wes.session")
    a = Helper(hub, "wes", "PC-ONE", **fast)
    wa = a.call("/api/whoami")[1]
    check(wa["writable"] is True and wa.get("twoPc") is True and "viewOnly" not in wa, "first computer: opens for writing")
    check(os.path.exists(marker) and json.load(open(marker))["machine"] == "PC-ONE", "it says so in changes/wes.session")
    check(sorted(json.load(open(marker))) == ["id", "machine", "n", "pid", "seen", "state"], "the marker holds the computer's name, a heartbeat and nothing about the work")
    b = Helper(hub, "wes", "PC-TWO", **fast)
    wb = b.call("/api/whoami")[1]
    msg = "Core Work Hub is open on another computer (PC-ONE). This one is view-only until that one closes."
    check(wb["writable"] is False and wb.get("viewOnly") is True and wb.get("machine") == "PC-ONE" and wb.get("message") == msg, "second computer, same person: view-only, with a message that names the first computer")
    check(b.call("/api/changes")[2].get("X-Hub-Two-Pc") == "view-only PC-ONE" and a.call("/api/changes")[2].get("X-Hub-Two-Pc") == "ok", "the page is told on every refresh which computer may write")
    check(a.save(ev(0, "a"))[0] == 200, "the first computer saves")
    code, body, _ = b.save(ev(0, "b"))
    check(code == 409 and body.get("error") == msg and body.get("viewOnly") is True, "the second computer's save is refused with the same clear message")
    check(whole(hub)[0] == ["a-0"], "and nothing of it reached the file")
    check(b.call("/api/changes/read?user=wes&offset=0")[0] == 200 and b.call("/api/presence")[0] == 200, "the second computer can still read everything")
    trey = Helper(hub, "trey", "PC-TWO", **fast)
    check(trey.call("/api/whoami")[1]["writable"] is True and trey.save(ev(0, "t"))[0] == 200, "someone else on that second computer is not affected")
    time.sleep(5)  # longer than "abandoned after 4s": the first computer's heartbeat keeps the second one out
    check(b.call("/api/whoami")[1].get("viewOnly") is True and a.call("/api/whoami")[1]["writable"] is True, "it stays that way while the first computer is open")

    # (i) the first computer closes the hub properly
    a.stop()
    check(json.load(open(marker))["state"] == "closed", "first computer closes: it says so in the marker")
    got = wait_for(lambda: b.call("/api/whoami")[1].get("writable") is True, 6)
    check(got, "the second computer takes over by itself")
    check(b.save(ev(1, "b"))[0] == 200 and whole(hub)[0] == ["a-0", "b-1"], "and saves; the file carries on from the first computer's last line")

    # (ii) the computer that has it dies without a word
    c = Helper(hub, "wes", "PC-THREE", **fast)
    check(c.call("/api/whoami")[1].get("machine") == "PC-TWO", "a third computer is view-only and names the one that has it now")
    b.kill()
    t0 = time.time()
    early = c.call("/api/whoami")[1].get("viewOnly") is True
    got = wait_for(lambda: c.call("/api/whoami")[1].get("writable") is True, 15)
    check(early and got and time.time() - t0 >= 3, f"that one is killed: the third takes over once its heartbeat has stopped for a while ({time.time() - t0:.1f}s; 90s in real use)")
    check(c.save(ev(2, "c"))[0] == 200, "and saves")

    # (iii) the page is closed but the helper is still running (it stays up to 30 minutes)
    d = Helper(hub, "wes", "PC-FOUR", **fast)
    check(d.call("/api/whoami")[1].get("machine") == "PC-THREE", "a fourth computer waits view-only")
    # A reload says "closed" and the fresh page says "active" a moment later: that is not leaving.
    c.call("/api/presence", json.dumps({"activity": "closed"}).encode())
    time.sleep(0.3)
    c.call("/api/whoami"); c.call("/api/presence", json.dumps({"activity": "active"}).encode())
    time.sleep(3)
    check(d.call("/api/whoami")[1].get("viewOnly") is True and c.save(ev(21, "c"))[0] == 200, "reloading the page on the computer that has it does not hand it over")
    c.call("/api/presence", json.dumps({"activity": "closed"}).encode())
    c.call("/api/changes")  # a refresh that was already on its way as the window closed
    got = wait_for(lambda: d.call("/api/whoami")[1].get("writable") is True, 8)
    check(got, "the hub window on the third is closed (its helper still runs): the fourth takes over")
    check(d.save(ev(3, "d"))[0] == 200, "and saves")
    wc = c.call("/api/whoami")[1]
    check(wc.get("viewOnly") is True and wc.get("machine") == "PC-FOUR" and c.save(ev(9, "c"))[0] == 409, "the third, opened again, is now the view-only one")

    # (iv) the switch is turned off while both are open: back to how it was
    cfg = json.load(open(os.path.join(hub, "hub-config.json")))
    cfg["features"]["twoPc"] = False
    json.dump(cfg, open(os.path.join(hub, "hub-config.json"), "w"))
    got = wait_for(lambda: "twoPc" not in c.call("/api/whoami")[1], 8)
    check(got and c.call("/api/whoami")[1]["writable"] is True and c.save(ev(4, "c"))[0] == 200, "switch turned off in Settings: within seconds both computers behave as before")
    ids, bad, ends = whole(hub)
    check(ids == ["a-0", "b-1", "c-2", "c-21", "d-3", "c-4"] and bad == 0 and ends, "five computers later the file has every accepted change, in order")
    stamped, problems, _ = audit(hub)
    check(not problems, f"the audit check passes ({stamped} lines)" + (f" (first: {problems[0]})" if problems else ""))
    for h in (c, d, trey):
        h.stop()


# ------------------------------------------------------------------ 6. same PC: a restarted helper is not "another computer"
def t_same_pc():
    hub = new_hub({"twoPc": True})
    a = Helper(hub, "wes", "PC-ONE")
    check(a.call("/api/whoami")[1]["writable"] is True, "helper opens for writing")
    a.kill()  # the helper crashes; the marker still says PC-ONE has it
    b = Helper(hub, "wes", "PC-ONE")
    check(b.call("/api/whoami")[1]["writable"] is True and b.save(ev(0, "b"))[0] == 200, "a new helper on the same computer takes over at once (no wait after a crash or Restart Core Work Hub)")
    b.stop()


# ------------------------------------------------------------------ 7. clocks a little apart
def t_clocks():
    import datetime
    import hub_server as hs
    d = tempfile.mkdtemp(prefix="cwh-2pc-clock-")
    p = os.path.join(d, "wes.jsonl")
    ahead = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=40)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    first = hs.stamp_lines([json.dumps(ev(0, "a"))], None, {}, ahead)  # written by a PC whose clock is 40s ahead
    with open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(first[0] + "\n")
    hs.append_as_one_writer(p, [json.dumps(ev(1, "b"))], d, "wes")
    rows = [json.loads(x) for x in open(p, encoding="utf-8").read().split("\n") if x.strip()]
    check(rows[1]["_t"] == ahead and rows[1]["_p"] == rows[0]["_h"], "the other PC's clock is 40s ahead: the next line is not stamped earlier than the one before it")
    far = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=2)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    with open(p, "a", encoding="utf-8", newline="\n") as f:
        f.write(hs.stamp_lines([json.dumps(ev(2, "a"))], rows[1]["_h"], {}, far)[0] + "\n")
    hs.append_as_one_writer(p, [json.dumps(ev(3, "b"))], d, "wes")
    rows = [json.loads(x) for x in open(p, encoding="utf-8").read().split("\n") if x.strip()]
    check(rows[3]["_t"] < far, "a clock hours out is not papered over: the audit check still reports it")
    # A last line longer than the 64 KB the helper reads first
    big = ev(4, "a", "x" * 200_000)
    hs.append_as_one_writer(p, [json.dumps(big)], d, "wes")
    hs.append_as_one_writer(p, [json.dumps(ev(5, "b"))], d, "wes")
    rows = [json.loads(x) for x in open(p, encoding="utf-8").read().split("\n") if x.strip()]
    check(rows[5]["_p"] == rows[4]["_h"], "a very long last line is still read whole before the next one is chained to it")
    # A fragment left by something else (not this helper): never rewritten, the next line starts on its own line
    with open(p, "ab") as f:
        f.write(b'{"id":"torn","type":"item.mo')
    hs.append_as_one_writer(p, [json.dumps(ev(6, "b"))], d, "wes")
    raw = open(p, "rb").read()
    check(b'{"id":"torn","type":"item.mo\n{' in raw and raw.endswith(b"\n") and json.loads(raw.decode().split("\n")[-2])["id"] == "b-6", "a damaged last line from elsewhere is left as it is and the next save starts on a new line")


# ------------------------------------------------------------------ 8. presence: item and state
def t_presence():
    hub = new_hub(None)
    a = Helper(hub, "wes", "PC-ONE")
    post = lambda o: a.call("/api/presence", json.dumps(o).encode())  # noqa: E731
    mine = lambda: a.call("/api/presence")[1].get("wes")  # noqa: E731
    post({"activity": "active"})
    check(sorted(mine()) == ["activity", "seen"], "presence without the new fields is written exactly as before")
    post({"activity": "active", "item": "SD:INC-1042", "state": "paused"})
    check(mine().get("item") == "SD:INC-1042" and mine().get("state") == "paused", "presence accepts the item a person has on and On it / Paused / Stuck")
    for st in ("on", "paused", "stuck"):
        post({"activity": "active", "item": "Wrike:902", "state": st})
        check(mine().get("state") == st, f"state '{st}' is kept")
    post({"activity": "active", "item": "SD:INC-1", "state": "stuck", "minutes": 42, "reason": "phone call", "why": "x", "title": "Printer", "since": "2027-01-02T10:00:00Z"})
    check(sorted(mine()) == ["activity", "item", "seen", "state"], "minutes, reasons, titles and start times are dropped: only the fixed fields are ever written")
    post({"activity": "active", "item": "Fix the printer on floor 2", "state": "lunch"})
    check(sorted(mine()) == ["activity", "seen"], "an item that is not an id (free text) and an unknown state are dropped")
    post({"activity": "active", "item": "x" * 81, "state": ["on"]})
    check(sorted(mine()) == ["activity", "seen"], "over-long or wrongly typed values are dropped")
    post({"activity": "active", "item": "SD:INC-1", "state": "on"})
    post({"activity": "idle"})
    check(sorted(mine()) == ["activity", "seen"], "the file is overwritten each time: no history of what someone had on")
    log = open(SERVER, encoding="utf-8").read()
    check("presence write failed" in log and not re.search(r"log\(f?\"[^\"]*\{rec", log), "the helper's log never gets presence values")
    a.stop()


if __name__ == "__main__":
    if sys.argv[1:2] == ["--drive"]:
        port, key, who, n, gate = sys.argv[2:7]
        while not os.path.exists(gate):
            time.sleep(0.002)
        acked, unsure = [], []
        hammer(Remote(int(port), key), who, int(n), acked, unsure)
        print(json.dumps({"acked": acked, "unsure": unsure}))
        sys.exit(0)
    try:
        for t in (t_switch_off, t_presence, t_clocks, t_busy, t_same_pc, t_view_only, t_hammer, t_control, t_killed):
            t()
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()
    print("\n" + ("ALL OK" if not fails else f"{fails} FAILED"))
    sys.exit(1 if fails else 0)
