# A tiny fake Wrike API (v4) for testing WrikeSync.ps1 without a real account. Run: python3 fake_wrike.py <port> <state.json>
# It serves the calls the sync makes and records POSTs in the state file so a test can check them.
import json, sys, urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT, STATE = int(sys.argv[1]), sys.argv[2]
W = 'https://www.wrike.com/open.htm?id='
db = {
    'contacts': [
        {'id': 'NICK', 'firstName': 'Nick', 'lastName': 'Manager', 'type': 'Person', 'profiles': [{'email': 'nick@example.com'}], 'me': True},
        {'id': 'WES', 'firstName': 'Wes', 'lastName': 'Analyst', 'type': 'Person', 'profiles': [{'email': 'wes@example.com'}]},
    ],
    'spaces': [{'id': 'SP1', 'title': 'IT Core'}],
    'folders': [{'id': 'FOLDER', 'title': 'Projects'}],
    'projects': [{'id': 'PROJ1', 'title': 'Branch Wi-Fi refresh', 'permalink': W + '900', 'createdDate': '2026-11-01T10:00:00Z', 'updatedDate': '2026-12-01T10:00:00Z', 'project': {'status': 'Green', 'ownerIds': ['WES']}}],
    'tasks': [
        {'id': 'T1', 'title': 'Survey branch 1', 'status': 'Active', 'permalink': W + '901', 'parentIds': ['PROJ1'], 'superTaskIds': [], 'responsibleIds': ['WES'], 'authorIds': ['NICK'], 'createdDate': '2026-11-02T10:00:00Z', 'updatedDate': '2026-12-01T10:00:00Z'},
        {'id': 'T2', 'title': 'Order access points', 'status': 'Active', 'permalink': W + '902', 'parentIds': ['FOLDER'], 'superTaskIds': [], 'responsibleIds': ['WES'], 'authorIds': ['NICK'], 'createdDate': '2026-11-03T10:00:00Z', 'updatedDate': '2026-12-01T10:00:00Z'},
        {'id': 'T3', 'title': 'Get quotes', 'status': 'Active', 'permalink': W + '903', 'parentIds': ['FOLDER'], 'superTaskIds': ['T2'], 'responsibleIds': ['WES'], 'authorIds': ['NICK'], 'createdDate': '2026-11-04T10:00:00Z', 'updatedDate': '2026-12-01T10:00:00Z'},
    ],
    'posts': [], 'n': 950,
}

def save():
    json.dump(db, open(STATE, 'w'), indent=1)

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, data):
        b = json.dumps({'data': data}).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        u = urllib.parse.urlparse(self.path); q = urllib.parse.parse_qs(u.query); p = u.path.replace('/api/v4', '')
        if p == '/contacts': return self.send([c for c in db['contacts'] if c.get('me')] if q.get('me') else db['contacts'])
        if p == '/spaces': return self.send(db['spaces'])
        if p.startswith('/spaces/') and p.endswith('/folders'): return self.send(db['folders'] + db['projects'])
        if p.startswith('/spaces/') and p.endswith('/tasks'): return self.send([])
        if p == '/folders/FOLDER/tasks': return self.send(db['tasks'])
        if p == '/folders/FOLDER/folders': return self.send([{'id': x['id'], 'project': x['project']} for x in db['projects']])
        if p.startswith('/folders/'):
            ids = p.split('/')[2].split(',')
            return self.send([x for x in db['projects'] if x['id'] in ids])
        self.send([])
    def do_POST(self):
        u = urllib.parse.urlparse(self.path); p = u.path.replace('/api/v4', '')
        body = urllib.parse.parse_qs(self.rfile.read(int(self.headers.get('Content-Length', 0))).decode())
        f = {k: v[0] for k, v in body.items()}
        db['n'] += 1; nid = 'N%d' % db['n']
        db['posts'].append({'path': p, 'body': f})
        if p.endswith('/tasks'):
            t = {'id': nid, 'title': f.get('title'), 'status': 'Active', 'permalink': W + str(db['n']), 'parentIds': [p.split('/')[2]], 'superTaskIds': json.loads(f.get('superTasks', '[]')), 'responsibleIds': json.loads(f.get('responsibles', '[]')), 'authorIds': ['NICK'], 'createdDate': '2026-12-16T10:00:00Z', 'updatedDate': '2026-12-16T10:00:00Z'}
            db['tasks'].append(t); save(); return self.send([t])
        save(); self.send([{'id': nid, 'permalink': W + str(db['n'])}])

save()
HTTPServer(('127.0.0.1', PORT), H).serve_forever()
