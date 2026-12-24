"""Real spending gates (packages/providers/ops/preview_budget_authority.py) for a test in another language: one JSON question a line, one
JSON answer a line. {"op":"call","gate":g,"at":ms,"reached":b,"model":m}: one call through the gate, answered by its vendor or never
reaching it; the answer is "ANSWERED" or the gate's refusal. {"op":"state","gate":g,"at":ms}: the gate's own /state answer, reused for a
second as its server does. {"op":"own","gate":g,"at":ms,"reached":b}: the gate's own next call, thirty seconds on; what came of it, or
null when none was due. {"op":"figures","gate":g}: its state, reason and count now. `at`: milliseconds since the start.

Offline only: temporary directories, made-up caps and keys, a fake dispatch function; nothing is sent.
"""
import json
import os
import sys
from datetime import timedelta
from pathlib import Path

sys.dont_write_bytecode = True
ANSWERS = os.fdopen(os.dup(1), 'w')
sys.stdout = sys.stderr  # The gates print a line for every call: only the answers go to the caller.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'unit'))
import preview_budget_authority_anthropic_test as anthropic  # noqa: E402
from preview_budget_authority_fixture import DEEPSEEK, HOST, KEY, MIMO, MODEL, PEER, QWEN, SCOPE, Gate, body, envelope, load_bridge, provider_response  # noqa: E402

deepinfra = load_bridge()


class Served:
    def __init__(self, bridge, key, envelope_of, reply, **go):
        self.bridge, self.key, self.envelope_of, self.reply = bridge, key, envelope_of, reply
        self.gate = Gate(bridge, max_concurrent_calls=8, **go).ready()
        self.start, self.calls = self.gate.clock(), 0
        self.state = bridge.StateAnswers(self.gate.private, self.gate.go_path, self.gate.slots, now=self.gate.clock, host=HOST, platform='linux',
                                         clock=lambda: self.gate.clock().timestamp())

    def at(self, ms):
        self.gate.clock.moment = self.start + timedelta(milliseconds=ms)

    def own(self, reached):
        def vendor(sent, _key):
            if not reached:
                raise self.bridge.helper.RequestNotSent('request_not_sent')
            return 200, self.reply(json.loads(sent)['model'])
        return self.gate.own_call(vendor, key=self.key)

    def call(self, reached, model):
        def unreached(_sent, _key):
            raise self.bridge.helper.RequestNotSent('request_not_sent')
        self.calls += 1
        try:
            self.bridge.execute_request(
                self.gate.private, self.gate.go_path, self.envelope_of(model, 'op-%d' % self.calls), peer_uid=PEER, slots=self.gate.slots,
                dispatch=(lambda _sent, _key: (200, self.reply(model))) if reached else unreached, key_loader=lambda _private: self.key,
                host=HOST, platform='linux', now=self.gate.clock, slot_wait=0.2)
            return 'ANSWERED'
        except self.bridge.helper.SafetyError as refusal:
            return str(refusal)


GATES = {'anthropic': Served(anthropic.bridge, anthropic.KEY, lambda model, op: anthropic.envelope(anthropic.request(model=model), op),
                             lambda model: anthropic.message(model=model), provider='anthropic', enabled_models=[anthropic.HAIKU]),
         'deepinfra': Served(deepinfra, KEY, lambda model, op: envelope(body(model=model), op),
                             lambda model: provider_response('0.00001', model), enabled_models=[MODEL, DEEPSEEK, MIMO, QWEN])}
try:
    for line in sys.stdin:
        asked = json.loads(line)
        served = GATES[asked['gate']]
        if 'at' in asked:
            served.at(asked['at'])
        if asked['op'] == 'call':
            answer = served.call(asked['reached'], asked['model'])
        elif asked['op'] == 'own':
            answer = served.own(asked['reached'])
        elif asked['op'] == 'state':
            answer = served.state({'scope_id': SCOPE}, PEER)
        else:
            status = served.gate.status()
            answer = {'state': status['state'], 'reason': status['reason'], 'count': status['unsent_streak']}
        print(json.dumps(answer, default=str), file=ANSWERS, flush=True)
finally:
    for served in GATES.values():
        served.gate.close()
