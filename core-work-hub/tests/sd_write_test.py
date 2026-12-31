"""Launcher: connecting a person's Service Desk account and writing as them, against a fake Zoho + Service Desk.

Run: python3 tests/sd_write_test.py   (no network; Credential Manager is replaced by a temp folder)
"""
import http.server
import json
import re
import os
import socket
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(HERE, "..", "launcher", "hub_server.py")
fails = 0


def check(cond, msg):
    global fails
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        fails += 1


def free():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


seen = []


states = {}


class Fake(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def reply(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def form(self):
        n = int(self.headers.get("Content-Length") or 0)
        return {k: v[0] for k, v in urllib.parse.parse_qs(self.rfile.read(n).decode()).items()}

    def do_POST(self):
        f = self.form()
        seen.append((self.command, self.path, f, self.headers.get("Authorization")))
        if self.path == "/oauth/v2/token":
            if f.get("grant_type") == "authorization_code":
                return self.reply(200, {"access_token": "AT1", "refresh_token": "RT-wes", "expires_in": 3600} if f.get("code") == "good" else {"error": "invalid_code"})
            return self.reply(200, {"access_token": "AT2", "expires_in": 3600})
        if self.path.startswith("/oauth/v2/token/revoke"):
            return self.reply(200, {"status": "success"})
        if self.path == "/app/itdesk/api/v3/requests":
            body = json.loads(f.get("input_data") or "{}").get("request", {})
            if body.get("subject") == "Server trouble":  # not a clear "no": the ticket may exist
                return self.reply(500, {})
            if body.get("requester", {}).get("name") == "Bad Person":  # Service Desk's usual reply: a code and a field, no words
                return self.reply(400, {"response_status": {"status_code": 4000, "status": "failed", "messages": [{"status_code": 4001, "field": "requester", "type": "failed"}]}})
            if body.get("item", {}).get("name") == "No Such Item":
                return self.reply(400, {"response_status": {"status_code": 4000, "status": "failed", "messages": [{"status_code": 4001, "field": "item", "type": "failed"}]}})
            if body.get("technician", {}).get("name") == "Nobody Here":
                return self.reply(400, {"response_status": {"status_code": 4000, "status": "failed", "messages": [{"message": "Invalid technician"}]}})
            return self.reply(200, {"request": {"id": "160433000056599001", "display_id": "49001", "subject": body.get("subject")}})
        if self.path.startswith("/app/itdesk/api/v3/requests/999/"):
            return self.reply(403, {"response_status": {"status_code": 4000, "status": "failed", "messages": [{"message": "You are not allowed to perform this operation"}]}})
        if self.path.startswith("/app/itdesk/api/v3/requests/"):
            return self.reply(200, {"response_status": {"status_code": 2000, "status": "success"}})
        self.reply(404, {})

    def do_PUT(self):
        m = re.search(r"/requests/(\d+)(/close)?$", self.path)
        if m:
            f = self.form(); seen.append((self.command, self.path, f, self.headers.get("Authorization")))
            if m.group(1) == "160433000056590090":  # answers 200 but says it failed
                return self.reply(200, {"response_status": {"status_code": 4000, "status": "failed", "messages": [{"message": "Mandatory fields missing"}]}})
            body = json.loads(f.get("input_data") or "{}").get("request", {})
            if m.group(1) != "160433000056590089":  # 089: a Service Desk rule keeps it Open
                if m.group(2):
                    states[m.group(1)] = "Closed"
                elif body.get("status"):
                    states[m.group(1)] = body["status"]["name"]
            return self.reply(200, {"response_status": {"status_code": 2000, "status": "success"}})
        if self.path.endswith("/requests/160433000056590081/assign"):
            f = self.form(); seen.append((self.command, self.path, f, self.headers.get("Authorization")))
            return self.reply(400, {"response_status": {"status_code": 4000, "status": "failed", "messages": [{"message": "Site/Group/Technician validation failed."}]}})
        return self.do_POST()

    def do_GET(self):
        seen.append((self.command, self.path, {}, self.headers.get("Authorization")))
        if "/api/v3/requests?input_data=" in self.path:
            return self.reply(200, {"requests": [
                {"id": "5", "technician": {"id": "160433000000257018", "name": "Cathy E. Garcia", "email_id": "cg@corp.example"}},
                {"id": "6", "technician": {"id": "160433000037182996", "name": "Trey Clements"}},
                {"id": "7", "technician": {"id": "160433000037199020", "name": "Tabitha Gibbens"}},
                {"id": "8", "technician": None}], "list_info": {"has_more_rows": False}})
        if "/api/v3/request_templates?" in self.path:
            return self.reply(200, {"request_templates": [{"id": "1", "name": "Default Request"}, {"id": "2", "name": "New Work"}]})
        if "/api/v3/modes?" in self.path:
            return self.reply(200, {"modes": [{"id": "1", "name": "E-Mail"}, {"id": "2", "name": "Web Form"}], "list_info": {"has_more_rows": False}})
        if "/api/v3/service_categories?" in self.path:
            return self.reply(200, {"service_categories": [{"id": "1", "name": "IT Services"}, {"id": "2", "name": "Core Banking"}, {"id": "3", "name": "General Support Request"}], "list_info": {"has_more_rows": False}})
        if "/api/v3/statuses?" in self.path:
            return self.reply(200, {"statuses": [{"id": "1", "name": "Open"}, {"id": "2", "name": "Closed"}], "list_info": {"has_more_rows": False}})
        if "/api/v3/groups?" in self.path:
            return self.reply(200, {"groups": [{"id": "77", "name": "IT Core"}, {"id": "78", "name": "Service Desk Team"}], "list_info": {"has_more_rows": False}})
        if "/api/v3/categories?" in self.path:
            return self.reply(200, {"categories": [{"id": "3", "name": "Incident"}, {"id": "30", "name": "Core Systems"}], "list_info": {"has_more_rows": False}})
        if "/api/v3/categories/30/subcategories?" in self.path:
            return self.reply(200, {"subcategories": [{"id": "31", "name": "Symitar Quest"}, {"id": "32", "name": "Paveris"}], "list_info": {"has_more_rows": False}})
        if "/api/v3/request_types?" in self.path or "/api/v3/statuses?" in self.path:
            return self.reply(200, {"x": [{"id": "3", "name": "Incident"}]})
        if "/requests/160433000056590070/notes?" in self.path:
            return self.reply(200, {"notes": [
                {"id": "1", "description": "Called the member.<br>Card 4111 1111 1111 1111 <b>blocked</b> &amp; reissued", "show_to_requester": False, "created_by": {"name": "Trey Clements"}, "created_time": {"value": "1765900800000"}},
                {"id": "2", "show_to_requester": True, "created_by": {"name": "Wes"}, "created_time": {"value": "1765904400000"}}]})
        if "/requests/160433000056590070/notes/2" in self.path:
            return self.reply(200, {"note": {"description": "<p>Fixed, please test</p><script>alert(1)</script>"}})
        if "/requests/160433000056590070/conversations?" in self.path:
            return self.reply(200, {"conversations": [{"id": "9", "from": {"name": "Branch 2"}, "subject": "RE: login", "sent_time": {"value": "1765902600000"},
                                                       "content_url": "/api/v3/requests/160433000056590070/notifications/9"}]})
        if "/requests/160433000056590070/notifications/9" in self.path:
            return self.reply(200, {"notification": {"description": "Still can't log in"}})
        if "/requests/160433000056590070/history?" in self.path:
            return self.reply(500, {})
        if "/api/v3/requests/" in self.path:
            rid = self.path.rsplit("/", 1)[-1]
            st = {"status": {"name": "Open" if rid == "160433000056590089" else states[rid]}} if rid in states or rid == "160433000056590089" else {}
            return self.reply(200, {"request": {"id": "1", "group": {"id": "77", "name": "Core Team"}, "site": {"id": "88", "name": "Base Site"}, **st}})
        self.reply(404, {})


mock_port, cb_port = free(), free()
mock = http.server.ThreadingHTTPServer(("127.0.0.1", mock_port), Fake)
threading.Thread(target=mock.serve_forever, daemon=True).start()
M = f"http://127.0.0.1:{mock_port}"

folder = tempfile.mkdtemp(); creds = tempfile.mkdtemp()
open(os.path.join(folder, "index.html"), "w").write("<html></html>")
cfgp = os.path.join(folder, "hub-config.json")
json.dump({"people": []}, open(cfgp, "w"))
json.dump({"client_id": "CID", "client_secret": "CSECRET", "accounts": M, "base_url": M + "/app/itdesk", "redirect_uri": f"http://localhost:{cb_port}/callback"},
          open(os.path.join(creds, "CoreWorkHub-SDP-App.json"), "w"))

env = dict(os.environ, CWH_TEST_CRED_DIR=creds, CWH_TEST_SD="1", LOCALAPPDATA=tempfile.mkdtemp())
port = free()
proc = subprocess.Popen([sys.executable, SERVER, "--folder", folder, "--browser", "none", "--port", str(port), "--user", "wes"], env=env, stdout=subprocess.PIPE, text=True)
try:
    line = proc.stdout.readline()
    key = line.strip().split("#key=")[1]
    H = f"http://127.0.0.1:{port}"

    def api(method, path, body=None):
        req = urllib.request.Request(H + path, data=json.dumps(body).encode() if body is not None else (b"" if method == "POST" else None), method=method, headers={"X-Hub-Key": key})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    c, st = api("GET", "/api/sd/status")
    check(c == 200 and st["appInstalled"] and not st["connected"] and st["baseUrl"].endswith("/app/itdesk"), "status: app installed on this PC, not connected yet")
    c, r = api("POST", "/api/sd/note", {"rid": "123", "text": "hi"})
    check(c == 409 and "Connect" in r["error"], "writing before connecting asks you to connect")

    c, r = api("POST", "/api/sd/connect")
    q = urllib.parse.parse_qs(urllib.parse.urlparse(r["url"]).query)
    check(c == 200 and r["url"].startswith(M + "/oauth/v2/auth") and q["access_type"] == ["offline"] and "SDPOnDemand.requests.UPDATE" in q["scope"][0] and "DELETE" not in q["scope"][0], "connect: Zoho sign-in link with offline access and no delete permission")
    check("CSECRET" not in r["url"], "the client secret never goes to the page")
    state = q["state"][0]
    try:
        urllib.request.urlopen(f"http://localhost:{cb_port}/callback?code=good&state=wrong&accounts-server={urllib.parse.quote(M)}", timeout=10)
        bad = 200
    except urllib.error.HTTPError as e:
        bad = e.code
    check(bad == 400, "a callback with the wrong state is refused")
    # A code Zoho rejects: the tab and the hub say why, instead of a bare "couldn't finish".
    c, r = api("POST", "/api/sd/connect")
    state = urllib.parse.parse_qs(urllib.parse.urlparse(r["url"]).query)["state"][0]
    try:
        with urllib.request.urlopen(f"http://localhost:{cb_port}/callback?code=stale&state={state}&accounts-server={urllib.parse.quote(M)}", timeout=10) as r2:
            page = r2.read().decode()
    except urllib.error.HTTPError as e:
        page = e.read().decode()
    c, st = api("GET", "/api/sd/status")
    check("Not connected" in page and "invalid_code" in page and "Connect again" in page and "invalid_code" in (st.get("error") or ""),
          "a refused sign-in says why, on the tab and in the hub")
    c, r = api("POST", "/api/sd/connect")
    state = urllib.parse.parse_qs(urllib.parse.urlparse(r["url"]).query)["state"][0]
    with urllib.request.urlopen(f"http://localhost:{cb_port}/callback?code=good&state={state}&accounts-server={urllib.parse.quote(M)}", timeout=10) as r2:
        page = r2.read().decode()
    check("Connected" in page, "the sign-in tab says Connected")
    saved = json.load(open(os.path.join(creds, "CoreWorkHub-SDP-User.json")))
    check(saved["refresh_token"] == "RT-wes", "the person's sign-in is stored in their own credential, not the hub folder")
    check(not any("RT-wes" in open(os.path.join(dp, fn), errors="ignore").read() for dp, _, fs in os.walk(folder) for fn in fs), "nothing secret in the shared folder")
    c, st = api("GET", "/api/sd/status")
    check(st["connected"], "status: connected")

    seen.clear()
    c, r = api("POST", "/api/sd/note", {"rid": "160433000056590076", "text": "Still on it.\nNext update Thursday <b>", "toRequester": True})
    note = [s for s in seen if "/notes" in s[1]]
    check(c == 200 and note, "Log update posts a note to the ticket in Service Desk")
    nd = json.loads(note[0][2]["input_data"])["request_note"] if note else {}
    check(nd.get("show_to_requester") is True and "Still on it.<br>Next update Thursday &lt;b&gt;" == nd.get("description"), "requester-visible, line breaks kept, HTML escaped")
    check(note and note[0][3] == "Zoho-oauthtoken AT1", "sent with the person's own token (so Service Desk records them)")
    c, r = api("POST", "/api/sd/pickup", {"rid": "160433000056590076"})
    check(c == 200 and any(s[0] == "PUT" and s[1].endswith("/requests/160433000056590076/pickup") for s in seen), "Take it / Pick it up assigns them in Service Desk")
    c, r = api("POST", "/api/sd/assign", {"rid": "160433000056590077", "email": "trey@corp.example", "name": "Trey Smith"})
    put = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590077/assign")]
    body = json.loads(put[-1][2]["input_data"]) if put else {}
    check(c == 200 and body == {"request": {"technician": {"email_id": "trey@corp.example"}, "group": {"id": "77"}}}, "Assign sets the technician (by email), keeping the ticket's group")
    c, r = api("POST", "/api/sd/assign", {"rid": "160433000056590078", "name": "Trey Smith"})
    put = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590078/assign")]
    check(c == 200 and put and json.loads(put[-1][2]["input_data"])["request"]["technician"] == {"name": "Trey Smith"}, "Assign falls back to the Service Desk name")
    c, r = api("POST", "/api/sd/assign", {"rid": "160433000056590082", "name": "Cathy"})
    put = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590082/assign")]
    check(c == 200 and put and json.loads(put[-1][2]["input_data"])["request"]["technician"] == {"id": "160433000000257018"}, "a first name alone is turned into the technician ID from recent tickets")
    lists = [s for s in seen if s[0] == "GET" and "requests?input_data=" in s[1]]
    check(lists and "group.name" in urllib.parse.unquote(lists[0][1]), "the lookup asks for the ticket's group first")
    c, r = api("POST", "/api/sd/assign", {"rid": "160433000056590083", "name": "Trey Clements"})
    n_lists = len([s for s in seen if s[0] == "GET" and "requests?input_data=" in s[1]])
    check(n_lists == len(lists), "the technician list is remembered (no second lookup)")
    c, r = api("POST", "/api/sd/assign", {"rid": "160433000056590080", "id": "4000123", "email": "trey@corp.example", "group": "Core Team"})
    put = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590080/assign")]
    check(c == 200 and put and json.loads(put[-1][2]["input_data"]) == {"request": {"technician": {"id": "4000123"}, "group": {"id": "77"}}}, "Assign uses the assign action, technician ID and the ticket's own group")
    c, r = api("POST", "/api/sd/assign", {"rid": "160433000056590081", "id": "4000123"})
    put = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590081")]
    check(c == 200 and put and json.loads(put[-1][2]["input_data"]) == {"request": {"site": {"id": "88"}, "technician": {"id": "4000123"}, "group": {"id": "77"}}}, "if the assign action is refused, the general update with site + group is tried")
    c, r = api("POST", "/api/sd/assign", {"rid": "160433000056590079", "name": "<script>"})
    check(c == 400, "Assign refuses a bad technician name")
    c, r = api("POST", "/api/sd/categorize", {"rid": "160433000056590084", "category": "Core Systems", "subcategory": "Symitar Quest", "item": "", "status": "Closed"})
    put = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590084")]
    check(c == 200 and put and json.loads(put[-1][2]["input_data"]) == {"request": {"category": {"name": "Core Systems"}, "subcategory": {"name": "Symitar Quest"}}}, "Categorize sends only category + sub-category names (nothing else, e.g. no status)")
    c, r = api("POST", "/api/sd/categorize", {"rid": "160433000056590084", "subcategory": "Symitar Quest"})
    check(c == 400, "Categorize needs a category")
    c, r = api("POST", "/api/sd/categorize", {"rid": "160433000056590084", "category": "<b>x</b>"})
    check(c == 400, "Categorize refuses a bad name")
    c, r = api("POST", "/api/sd/status", {"rid": "160433000056590085", "status": "Open"})
    put = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590085")]
    check(c == 200 and put and json.loads(put[-1][2]["input_data"]) == {"request": {"status": {"name": "Open"}}}, "Status sends only the status name")
    c, r = api("POST", "/api/sd/status", {"rid": "160433000056590086", "status": "Closed - Moved to Project", "resolution": "Moved to the project backlog.\nPicked up next quarter."})
    put = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590086")]
    body = json.loads(put[-1][2]["input_data"]) if put else {}
    check(c == 200 and body.get("request", {}).get("status") == {"name": "Closed - Moved to Project"} and "<br>" in body["request"]["resolution"]["content"], "a closing status goes with its resolution in one update")
    c, r = api("POST", "/api/sd/status", {"rid": "160433000056590087", "status": "Closed", "resolution": "Fixed <now>"})
    close = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590087/close")]
    res = [s for s in seen if s[0] == "PUT" and s[1].endswith("/requests/160433000056590087")]
    check(c == 200 and close and res and "&lt;now&gt;" in json.loads(res[-1][2]["input_data"])["request"]["resolution"]["content"], "Closed uses Service Desk's close action, after saving the resolution (escaped)")
    c, r = api("POST", "/api/sd/status", {"rid": "160433000056590085", "status": "Resolved"})
    check(c == 200 and r.get("status") == "Resolved", "after a status change the helper reads the ticket back and reports what Service Desk shows")
    c, r = api("POST", "/api/sd/status", {"rid": "160433000056590089", "status": "Resolved"})
    check(c == 502 and "still" in r.get("error", "") and "Open" in r.get("error", ""), "if Service Desk keeps the old status, the hub says so instead of 'done'")
    c, r = api("POST", "/api/sd/status", {"rid": "160433000056590090", "status": "Resolved"})
    check(c == 502 and "Mandatory fields missing" in r.get("error", ""), "a 200 answer that says it failed counts as failed")
    c, h = api("GET", "/api/sd/history?rid=160433000056590070")
    texts = [i["text"] for i in h.get("items", [])] if c == 200 else []
    check(c == 200 and [i["kind"] for i in h["items"]] == ["note", "email", "note"], "history: notes and emails in time order")
    check(texts and texts[0] == "Called the member.\nCard 4111 1111 1111 1111 blocked & reissued" and texts[2] == "Fixed, please test" and h["items"][0]["by"] == "Trey Clements" and not h["items"][0]["public"], "history: HTML becomes plain text (scripts dropped), with who and private/public")
    check(h.get("missing") == ["changes"], "history: a part Service Desk won't give is listed as missing, the rest still shows")
    check(not any("4111" in open(os.path.join(folder, f)).read() for f in os.listdir(folder) if os.path.isfile(os.path.join(folder, f))), "history: nothing is written to the hub folder")
    c, _ = api("GET", "/api/sd/history?rid=abc")
    check(c == 400, "history: only real ticket IDs")
    c, r = api("POST", "/api/sd/status", {"rid": "160433000056590087", "status": "<b>x</b>"})
    check(c == 400, "Status refuses a bad name")
    c, r = api("POST", "/api/sd/status", {"rid": "160433000056590087", "status": "Closed", "resolution": "x" * 10001})
    check(c == 400, "Status refuses an over-long resolution")
    c, r = api("POST", "/api/sd/note", {"rid": "999", "text": "x"})
    check(c == 502 and "not allowed" in r["error"], "Service Desk's own refusal is shown: " + r.get("error", "")[:60])
    c, r = api("POST", "/api/sd/note", {"rid": "../../admin", "text": "x"})
    check(c == 400, "only real ticket IDs are accepted")
    seen.clear()
    c, r = api("POST", "/api/sd/create", {"subject": "Routine: Patch Tuesday (due Jan 12)", "description": "Steps:\n☐ Snapshot <VMs>", "group": "IT Core", "tech": {"id": "160433000037182996"}, "due": "2027-01-12"})
    made = [s for s in seen if s[0] == "POST" and s[1] == "/app/itdesk/api/v3/requests"]
    body = json.loads(made[-1][2]["input_data"])["request"] if made else {}
    check(c == 200 and r.get("rid") == "160433000056599001" and r.get("id") == "49001", "Create returns the new ticket's ID and number")
    check(body.get("group") == {"name": "IT Core"} and body.get("technician") == {"id": "160433000037182996"} and "due_by_time" in body and "&lt;VMs&gt;" in body.get("description", ""), "Create sends group, technician, due date and escaped text")
    check(set(body) == {"subject", "description", "group", "technician", "due_by_time", "mode", "request_type", "status", "service_category"}, "Create sends nothing else: " + ",".join(sorted(body)))
    check(body.get("mode") == {"name": "Web Form"} and body.get("request_type") == {"name": "Incident"} and body.get("status") == {"name": "Open"} and body.get("service_category") == {"name": "General Support Request"}, "Service Desk's required fields get the defaults (Incident, General Support Request, Web Form, Open)")
    seen.clear()
    c, r = api("POST", "/api/sd/create", {"subject": "Routine: access review", "description": "x", "tech": {"name": "Nobody Here"}})
    made = [json.loads(s[2]["input_data"])["request"] for s in seen if s[0] == "POST" and s[1] == "/app/itdesk/api/v3/requests"]
    check(c == 200 and len(made) == 2 and set(made[-1]) == {"subject", "description", "mode", "request_type", "status", "service_category"} and "without" in r.get("note", ""), "if Service Desk refuses the extras, it creates it without them and says so")
    c, r = api("POST", "/api/sd/create", {"subject": "Replace the core switch", "description": "Plan it", "group": "IT Core", "under": "new work"})
    made = [json.loads(s[2]["input_data"])["request"] for s in seen if s[0] == "POST" and s[1] == "/app/itdesk/api/v3/requests"]
    check(c == 200 and made[-1].get("template") == {"name": "New Work"} and made[-1].get("group") == {"name": "IT Core"} and r.get("under") == "template", "a new ticket is filed under \u201cNew Work\u201d (found as a request template) in the team's group")
    c, r = api("POST", "/api/sd/create", {"subject": "Something else", "description": "x", "group": "IT Core", "under": "Nowhere"})
    made = [json.loads(s[2]["input_data"])["request"] for s in seen if s[0] == "POST" and s[1] == "/app/itdesk/api/v3/requests"]
    check(c == 200 and "template" not in made[-1] and made[-1].get("group") == {"name": "IT Core"} and "Nowhere" in r.get("note", ""), "if the name isn't in Service Desk it still creates the ticket in the group and says so")
    c, r = api("POST", "/api/sd/create", {"subject": "Teller drawer won't open", "description": "Detail", "group": "IT Core", "under": "New Work",
                                          "requester": "jo.teller@corp.example", "category": "Core Systems", "subcategory": "Symitar Quest", "item": "Teller", "tech": {"id": "4000123"}})
    made = [json.loads(s[2]["input_data"])["request"] for s in seen if s[0] == "POST" and s[1] == "/app/itdesk/api/v3/requests"]
    check(c == 200 and made[-1].get("requester") == {"email_id": "jo.teller@corp.example"} and made[-1].get("category") == {"name": "Core Systems"}
          and made[-1].get("subcategory") == {"name": "Symitar Quest"} and made[-1].get("item") == {"name": "Teller"} and made[-1].get("technician") == {"id": "4000123"},
          "the incident form's fields go with the new ticket: requester, category, sub-category, item, technician")
    check(r.get("url", "").endswith("/app/itdesk/ui/requests/160433000056599001/details"), "the reply has the ticket's link to send the requester")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "group": "Core Team", "under": "New Work",
                                          "requester": "Jo Teller", "category": "core systems", "subcategory": "Pavris"})
    check(c != 200 and "isn't a Sub Category of Core Systems" in r.get("error", "") and "Paveris" in r.get("error", ""), "a Sub Category that isn't under the Category is caught before sending, with the closest names")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "requester": "Jo Teller", "category": "Core Sytems", "subcategory": "Paveris"})
    check(c != 200 and "no Category" in r.get("error", "") and "Core Systems" in r.get("error", ""), "an unknown Category says so and suggests the closest")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "requester": "Jo Teller", "category": "core systems", "subcategory": "paveris"})
    made = [json.loads(s[2]["input_data"])["request"] for s in seen if s[0] == "POST" and s[1] == "/app/itdesk/api/v3/requests"]
    check(c == 200 and made[-1].get("category") == {"name": "Core Systems"} and made[-1].get("subcategory") == {"name": "Paveris"}, "names are sent as Service Desk spells them (any capitals typed)")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "requester": "Bad Person", "category": "Core Systems", "subcategory": "Paveris"})
    check(c != 200 and "Requester: not a value Service Desk recognises" in r.get("error", "") and "\u201cBad Person\u201d" in r.get("error", ""), "a code-only refusal is put in words, naming the field and the value")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "requester": "Jo Teller", "category": "Core Systems", "subcategory": "Paveris", "item": "No Such Item"})
    check(c == 200 and "Item" in r.get("note", ""), "an Item Service Desk won't take doesn't stop the ticket; it says so")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "group": "Core Team", "requester": "Jo Teller", "category": "Core Systems", "subcategory": "Paveris"})
    check(c != 200 and "no Group \u201cCore Team\u201d" in r.get("error", "") and "IT Core" in r.get("error", ""), "a Group that isn't in Service Desk is caught before sending, with the closest names")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "group": "it core", "requester": "Jo Teller", "category": "Core Systems", "subcategory": "Paveris"})
    made = [json.loads(s[2]["input_data"])["request"] for s in seen if s[0] == "POST" and s[1] == "/app/itdesk/api/v3/requests"]
    check(c == 200 and made[-1].get("group") == {"name": "IT Core"}, "the group is sent as Service Desk spells it")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "group": "IT Core", "requester": "Jo Teller", "category": "Core Systems", "subcategory": "Paveris",
                                          "service_category": "core banking", "mode": "e-mail", "request_type": "Incident", "status": "Open"})
    made = [json.loads(s[2]["input_data"])["request"] for s in seen if s[0] == "POST" and s[1] == "/app/itdesk/api/v3/requests"]
    check(c == 200 and made[-1].get("service_category") == {"name": "Core Banking"} and made[-1].get("mode") == {"name": "E-Mail"}, "the form's service category and mode go as Service Desk spells them")
    c, r = api("POST", "/api/sd/create", {"subject": "Paveris file missing", "description": "x", "group": "IT Core", "requester": "Jo Teller", "category": "Core Systems", "subcategory": "Paveris", "service_category": "Banking Stuff"})
    check(c != 200 and "no Service category" in r.get("error", "") and "Core Banking" in r.get("error", ""), "a service category that isn't in Service Desk says so, with the closest names")
    c, r = api("GET", "/api/sd/options?category=core%20systems")
    check(c == 200 and r.get("groups") == ["IT Core", "Service Desk Team"] and "Core Systems" in r.get("categories", []) and r.get("subcategories") == ["Paveris", "Symitar Quest"] and r.get("serviceCategories") == ["Core Banking", "General Support Request", "IT Services"] and r.get("modes") == ["E-Mail", "Web Form"] and r.get("statuses") == ["Closed", "Open"], "the form gets Service Desk's groups, categories and the category's sub-categories")
    c, r = api("POST", "/api/sd/create", {"subject": "x y z", "description": "x", "requester": "Jo Teller", "category": "<b>"})
    check(c == 400, "a bad category name is refused")
    c, r = api("POST", "/api/sd/create", {"subject": "<script>", "description": "x"})
    check(c == 400, "Create refuses a bad subject")
    before = len([1 for x in seen if x[0] == "POST" and x[1] == "/app/itdesk/api/v3/requests"])
    c, r = api("POST", "/api/sd/create", {"subject": "Server trouble", "description": "x", "group": "IT Core", "requester": "Jo Teller", "category": "Core Systems", "subcategory": "Paveris", "technician": "Trey Clements", "item": "Printer"})
    after = len([1 for x in seen if x[0] == "POST" and x[1] == "/app/itdesk/api/v3/requests"])
    check(c != 200 and after - before == 1, "a server error on create is not sent again in other shapes (no duplicate tickets)")
    c, r = api("POST", "/api/sd/delete", {"rid": "123"})
    check(c == 404, "nothing outside the allowed actions (no delete, no pass-through)")
    json.dump({"people": [], "serviceDesk": {"writes": False}}, open(cfgp, "w"))
    c, r = api("POST", "/api/sd/note", {"rid": "123", "text": "x"})
    check(c == 409 and "turned off" in r["error"], "the team switch in hub-config.json turns writing off")
    open(cfgp, "w").write('{"people": [], "serviceD')  # half-saved file
    c, r = api("POST", "/api/sd/note", {"rid": "123", "text": "x"})
    check(c == 409 and "turned off" in r["error"], "an unreadable hub-config.json keeps the last setting (writes stay off)")
    c, r = api("PUT", "/api/file?name=hub-config.json", [])
    check(c == 400, "hub-config.json can't be replaced by something that isn't a settings object")
    req = urllib.request.Request(H + "/api/changes/append", data=(json.dumps({"type": "x", "note": "pasted\u2028from Word"}, ensure_ascii=False) + "\n").encode("utf-8"), method="POST", headers={"X-Hub-Key": key})
    with urllib.request.urlopen(req, timeout=5) as resp:
        code = resp.status
    saved = [l for l in open(os.path.join(folder, "changes", "wes.jsonl"), encoding="utf-8").read().split("\n") if l.strip()]
    check(code == 200 and "\u2028" in json.loads(saved[-1])["note"], "pasted text with a line-separator character saves as one change")
    json.dump({"people": []}, open(cfgp, "w"))
    c, r = api("POST", "/api/sd/disconnect")
    c, st = api("GET", "/api/sd/status")
    check(not st["connected"] and any("revoke" in s[1] for s in seen), "disconnect revokes the sign-in and forgets it")
    req = urllib.request.Request(H + "/api/sd/note", data=b"{}", method="POST", headers={"X-Hub-Key": "nope"})
    try:
        urllib.request.urlopen(req, timeout=5); code = 200
    except urllib.error.HTTPError as e:
        code = e.code
    check(code == 403, "other pages/programs can't use it without the window's key")
finally:
    proc.terminate()
    mock.shutdown()
sys.exit(1 if fails else 0)
