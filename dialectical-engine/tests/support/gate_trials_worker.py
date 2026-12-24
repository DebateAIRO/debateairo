"""Many real spending gates (packages/providers/ops/preview_budget_authority.py) at once, on the REAL clock and with a real thread for every
call, for a test in TypeScript (gate-trials.ts): how a gate counts calls that a company refuses within a millisecond. One JSON question a
line; each answer is one JSON line with the question's `id`, in the order they end. {"op":"open"}: a new gate, its number.
{"op":"call","gate":g,"model":m,"after":ms,"reached":b}: one call, whose company answers or refuses `after` milliseconds after it was
reached for: "ANSWERED", or the gate's refusal. {"op":"state","gate":g}: the gate's own /state answer, reused for a second as its server
does. {"op":"figures","gate":g}: its state, reason and count now. {"op":"close","gate":g}.

Offline only: temporary directories, made-up caps and keys, a fake dispatch function; nothing is sent.
"""
import itertools
import json
import os
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
ANSWERS = os.fdopen(os.dup(1), 'w')
sys.stdout = open(os.devnull, 'w')  # The gates print a line for every call: only the answers go to the caller.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'unit'))
from preview_budget_authority_fixture import DEEPSEEK, HOST, KEY, MIMO, MODEL, PEER, QWEN, SCOPE, Gate, body, envelope, load_bridge, provider_response  # noqa: E402

bridge = load_bridge()
said = threading.Lock()
numbers = itertools.count(1)
gates = {}


def now():
    return datetime.now(timezone.utc)


def opened():
    gate = Gate(bridge, max_concurrent_calls=10, enabled_models=[MODEL, DEEPSEEK, MIMO, QWEN])
    gate.clock = now
    gate.ready()
    state = bridge.StateAnswers(gate.private, gate.go_path, gate.slots, now=now, host=HOST, platform='linux', clock=time.time)
    number = next(numbers)
    gates[number] = (gate, state)
    return number


def called(gate, asked):
    model = asked['model']

    def dispatch(_sent, _key):
        if asked['after']:
            time.sleep(asked['after'] / 1000)
        if not asked['reached']:
            raise bridge.helper.RequestNotSent('request_not_sent')
        return 200, provider_response('0.01', model)
    try:
        bridge.execute_request(gate.private, gate.go_path, envelope(body(model=model), 'op-%d' % next(numbers)), peer_uid=PEER, slots=gate.slots,
                               dispatch=dispatch, key_loader=lambda _private: KEY, host=HOST, platform='linux', now=now, slot_wait=5)
        return 'ANSWERED'
    except bridge.helper.SafetyError as refusal:
        return str(refusal)


def answer(asked):
    try:
        if asked['op'] == 'open':
            told = opened()
        else:
            gate, state = gates[asked['gate']]
            if asked['op'] == 'call':
                told = called(gate, asked)
            elif asked['op'] == 'state':
                told = state({'scope_id': SCOPE}, PEER)
            elif asked['op'] == 'figures':
                status = gate.status()
                told = {'state': status['state'], 'reason': status['reason'], 'count': status['unsent_streak']}
            else:
                del gates[asked['gate']]
                gate.close()
                told = None
        line = {'id': asked['id'], 'told': told}
    except Exception as failure:  # The caller hears of it: a silent thread would leave it waiting.
        line = {'id': asked['id'], 'failed': repr(failure)}
    with said:
        print(json.dumps(line, default=str), file=ANSWERS, flush=True)


running = []
try:
    for line in sys.stdin:
        one = threading.Thread(target=answer, args=(json.loads(line),))
        one.start()
        running.append(one)
finally:
    for one in running:
        one.join()
    for gate, _state in gates.values():
        gate.close()
