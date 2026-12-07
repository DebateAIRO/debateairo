#!/usr/bin/env python3
"""Measures, on this machine, how long calls wait for a spending gate's own bookkeeping when many arrive at once.

Every call takes the gate's one lock twice (to reserve, to settle), and each time the gate writes its state to disk.
A call that waits for the lock longer than the gate's LOCK_TIMEOUT_SECONDS fails, and a settlement that fails stops the
gate until it is restarted. So before a GO asks for many calls at once, this check runs that many through the gate's
own code and prints the longest wait.

It is a rehearsal, not the gate: it works in a new folder of its own under --folder, with a GO, a pot and server
figures it makes up there. It reads no key, opens no connection (each "vendor answer" is made here, after --answer-ms),
never opens a gate's real state, and removes its folder when it ends. The gate's files are the ones in --gate-folder,
loaded as the gate loads them (root-owned, as installed), so run it as root.

    python3 -I gate_load_check.py --gate-folder /opt/debateai-v3-preview/operator/deepinfra-budget-v3 --calls-at-once 100

Exit 0 and LOAD_CHECK_OK when the longest wait is under a quarter of the gate's lock limit; exit 1 and LOAD_CHECK_SLOW
otherwise: ask for fewer calls at once on this machine.
"""
import argparse
import hashlib
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.dont_write_bytecode = True
SCOPE = 'load-check'
PEER = 4242  # A made-up caller: the rehearsal calls the gate's code directly, not its socket.
# Made-up server figures for the rehearsal's own folder: the real ones are never read.
CAPS = {'schema': 'preview-provider-budget-caps-v1', 'max_go_budget_usd': '999.00', 'team_total_budget_usd': '999.00'}
POT = '999.00'
WAIT_SHARE = 4  # The longest wait must stay under the gate's lock limit divided by this.


def load_gate(folder, skip_custody_for_tests=False):
    """The gate program in `folder`, with its helper loaded as the gate loads it (its custody checked unless a test says no)."""
    sys.path.insert(0, str(folder))
    try:
        import preview_budget_authority as gate
    finally:
        sys.path.remove(str(folder))
    gate.load_helper(skip_custody_for_tests=skip_custody_for_tests)
    return gate


def file_sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def request_for(gate, model, operation_id):
    """One small request for `model` as the app sends it: the body (the gate's own probe body for that model), its hash
    and the amount the gate will reserve for it at this moment's prices."""
    profile = gate.profile_of('deepinfra')
    row = profile.rows[model]
    raw = json.dumps(profile.probe_body(row))
    prices = profile.reservation_prices(row, gate.helper.utc_now(), len(raw.encode()))
    return {'scope_id': SCOPE, 'operationId': operation_id, 'requestBody': raw,
            'requestSha256': hashlib.sha256(raw.encode()).hexdigest(),
            'reservedUsd': str(gate.reservation_for(len(raw.encode()), row, prices))}


def rehearse(gate, folder, calls_at_once, earlier_calls, answer_seconds, host=None, platform=None, out=print):
    """Runs `earlier_calls` one after another, each answered at once (a day already under way), then `calls_at_once`
    at the same moment, each answered after `answer_seconds`. Returns the figures it printed."""
    host, platform = host or socket.gethostname(), platform or sys.platform
    root = Path(tempfile.mkdtemp(prefix='gate-load-check-', dir=folder))
    try:
        private, caps, go_path = root / 'private', root / 'caps.json', root / 'go.json'
        private.mkdir(mode=0o700)
        caps.write_text(json.dumps(CAPS))
        gate.CAPS_PATH, gate.CAPS_OWNER_UID = str(caps), os.getuid()
        model = sorted(gate.profile_of('deepinfra').rows)[0]
        go_path.write_text(json.dumps({
            'schema': gate.GO_SCHEMA, 'allow_paid_calls': True, 'bridge_sha256': gate.BRIDGE_SHA256,
            'helper_sha256': gate.HELPER_SHA256, 'provider': 'deepinfra', 'enabled_models': [model], 'scope_id': SCOPE,
            'target_host': host, 'allowed_peer_uids': [PEER], 'daily_budget_usd': POT,
            'max_paid_posts_per_day': gate.MAX_PAID_POSTS_PER_DAY, 'max_concurrent_calls': calls_at_once, 'open_days': 1}))
        gate.init_state(private, go_path)
        gate.activate(private, go_path, host=host, platform=platform, gate_go_paths={}, owner_uid=os.getuid())
        slots = gate.CallSlots(calls_at_once)

        def answer(sent, _key, wait=0.0):
            time.sleep(wait)
            return 200, {'model': json.loads(sent)['model'], 'choices': [{'message': {'content': '{}'}}],
                         'usage': {'prompt_tokens': 0, 'completion_tokens': 0, 'estimated_cost': '0.000001'}}

        def call(operation_id, wait=0.0):
            """One call through the gate's own code; returns the time the gate itself took (the answer's wait left out)."""
            started = time.monotonic()
            gate.execute_request(private, go_path, request_for(gate, model, operation_id), peer_uid=PEER, slots=slots,
                                 dispatch=lambda sent, key: answer(sent, key, wait),
                                 key_loader=lambda _private: 'load-check-no-key', host=host, platform=platform)
            return time.monotonic() - started - wait
        quiet, sys.stdout = sys.stdout, open(os.devnull, 'w')  # The gate prints one journal line per call.
        try:
            alone = [call('earlier-%d' % number) for number in range(earlier_calls)]
            waits, failures, together = [], [], threading.Barrier(calls_at_once)

            def one(number):
                together.wait()
                try:
                    waits.append(call('at-once-%d' % number, answer_seconds))
                except BaseException as error:  # noqa: BLE001 - counted and reported
                    failures.append(type(error).__name__ + ': ' + str(error))
            threads = [threading.Thread(target=one, args=(number,)) for number in range(calls_at_once)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
        finally:
            sys.stdout.close()
            sys.stdout = quiet
        status = gate.status(private)
        limit = gate.LOCK_TIMEOUT_SECONDS
        figures = {'calls_at_once': calls_at_once, 'earlier_calls': earlier_calls,
                   'one_call_alone_ms': round(1000 * sum(alone[-50:]) / max(1, len(alone[-50:])), 1),
                   'longest_wait_seconds': round(max(waits, default=0.0), 2), 'failed': len(failures),
                   'gate_lock_limit_seconds': limit, 'gate_state': status['state'], 'closed_parts': status['today_closed_parts']}
        out(json.dumps(figures, sort_keys=True))
        for failure in sorted(set(failures))[:5]:
            out('FAILED: ' + failure)
        figures['ok'] = (not failures and status['state'] == 'active' and len(waits) == calls_at_once
                         and figures['longest_wait_seconds'] * WAIT_SHARE < limit)
        out(('LOAD_CHECK_OK: %d calls at once waited at most %.2f s for the gate (it gives up at %d s)'
             if figures['ok'] else 'LOAD_CHECK_SLOW: %d calls at once waited up to %.2f s for the gate (it gives up at %d s): '
             'ask for fewer calls at once') % (calls_at_once, figures['longest_wait_seconds'], limit))
        return figures
    finally:
        shutil.rmtree(root, ignore_errors=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--gate-folder', required=True, help='the folder that holds preview_budget_authority.py and its helper')
    parser.add_argument('--calls-at-once', type=int, required=True)
    parser.add_argument('--earlier-calls', type=int, default=600, help='calls made one by one first (default 600)')
    parser.add_argument('--answer-ms', type=int, default=200, help='how long each made-up vendor answer of the calls at once takes (default 200)')
    parser.add_argument('--folder', default='/var/tmp', help='where the rehearsal makes its own folder: a real disk, not memory')
    args = parser.parse_args(argv)
    gate = load_gate(Path(args.gate_folder).resolve())
    if not 1 <= args.calls_at_once <= gate.MAX_CONCURRENT_CALLS or not 0 <= args.earlier_calls <= 20000:
        parser.error('--calls-at-once is 1 to %d, --earlier-calls 0 to 20000' % gate.MAX_CONCURRENT_CALLS)
    figures = rehearse(gate, args.folder, args.calls_at_once, args.earlier_calls, args.answer_ms / 1000,
                       platform='linux')
    return 0 if figures['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
