"""One real spending gate server (packages/providers/ops/preview_budget_authority.py `serve`) for a test in another language, with a
stand-in company on this machine instead of the real one. Offline: made-up key, caps and GO, a temporary folder.

  served_gate_worker.py make <ops folder> <calls a day>           a new gate, open: prints {"root", "private", "go", "socket"}
  served_gate_worker.py serve <ops folder> <that JSON> <port> <s> <c>  the gate's own server until SIGTERM; its vendor is 127.0.0.1:<port>

The waits are short so a test takes seconds: a trial call after GAPS, one second for its answer, and at four failures in a row the
gate's own call <s> seconds later (a test of the callers alone makes that long); at one to three, <c> seconds. Everything else is the program's.
"""
import functools
import http.client
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'unit'))
import preview_budget_authority_fixture as fixture  # noqa: E402

GAPS = (0.4, 0.8, 1.2)
phase, ops = sys.argv[1], Path(sys.argv[2])
fixture.SOURCE, fixture.HELPER_SOURCE = ops / 'preview_budget_authority.py', ops / 'preview_budget_helper.py'
bridge = fixture.load_bridge()


class StandInTransport:
    vendor_headers = None

    def __init__(self, timeout, **_profile):
        self.timeout = timeout

    def __call__(self, sent, _key):
        connection = http.client.HTTPConnection('127.0.0.1', int(sys.argv[4]), timeout=self.timeout)
        try:
            try:
                connection.connect()
            except OSError:
                raise bridge.helper.RequestNotSent('request_not_sent') from None
            connection.request('POST', '/', sent if isinstance(sent, bytes) else sent.encode())
            reply = connection.getresponse()
            return reply.status, json.loads(reply.read())
        finally:
            connection.close()


if phase == 'make':
    gate = fixture.Gate(bridge, max_paid_posts_per_day=int(sys.argv[3]))
    gate.clock.set(datetime.now(timezone.utc).isoformat())
    gate.ready()
    run = gate.root / 'run'
    run.mkdir(mode=0o755)
    os.chmod(run, 0o755)
    print(json.dumps({'root': str(gate.root), 'private': str(gate.private), 'go': str(gate.go_path), 'socket': str(run / 'g.sock')}))
else:
    paths = json.loads(sys.argv[3])
    bridge.SOCKET_PATTERN = re.compile(re.escape(paths['socket']))
    bridge.SERVE_POLL_SECONDS, bridge.TRIAL_LOOK_SECONDS = 0.02, 0.05
    bridge.CHECK_GAPS_SECONDS, bridge.CLEAR_GAPS_SECONDS = (float(sys.argv[5]),), (float(sys.argv[6]),)
    bridge.TRIAL_GAPS_SECONDS, bridge.TRIAL_DEADLINE_SECONDS = GAPS, 1
    bridge.helper.HttpsTransport = StandInTransport
    bridge.helper.read_key = lambda _private: fixture.KEY
    bridge.linux_peer_uid = lambda _connection: fixture.PEER  # The peer check itself is Linux's (preview_budget_authority_v2_test.py).
    bridge.make_handler = functools.partial(bridge.make_handler, peer_uid_of=bridge.linux_peer_uid)
    bridge.socket.gethostname, sys.platform = (lambda: fixture.HOST), 'linux'  # What the gate checks its GO's host against.
    bridge.serve(paths['private'], paths['go'], paths['socket'], platform='linux', uid=0, host=fixture.HOST, owner_uid=os.getuid())
