"""A tiny stand-in for Service Desk's request list, for tests/sync/sd-sync.ps1. The mode file picks the behaviour:
normal (130 open tickets over two pages), empty (none), short (says 130, sends 100 and stops)."""
import http.server, json, sys, urllib.parse

PORT, MODE_FILE = int(sys.argv[1]), sys.argv[2]


def row(i):
    return {"id": str(1000 + i), "display_id": str(i), "subject": f"Ticket {i}", "status": {"name": "Open"},
            "requester": {"name": "Jo Teller"}, "group": {"name": "IT Core"}, "created_time": {"value": "1796000000000"}}


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        mode = open(MODE_FILE).read().strip()
        u = urllib.parse.urlparse(self.path)
        li = json.loads(urllib.parse.parse_qs(u.query).get("input_data", ["{}"])[0]).get("list_info", {})
        if "/notes" in u.path:
            out = {"notes": []}
        elif "in_progress" not in json.dumps(li.get("search_criteria", {})) or mode == "empty":
            out = {"response_status": [{"status_code": 2000, "status": "success"}], "requests": [], "list_info": {"has_more_rows": False, "total_count": 0}}
        else:
            start = li.get("start_index", 1)
            rows = [row(i) for i in range(start, min(start + 100, 131))]
            more = start + 100 <= 130 and mode != "short"
            out = {"response_status": [{"status_code": 2000, "status": "success"}], "requests": rows, "list_info": {"has_more_rows": more, "total_count": 130}}
        b = json.dumps(out).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)


http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
