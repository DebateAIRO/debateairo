"""One spending gate, run by its own code, driven line by line by returning-companies-gate.test.ts.

Offline only: a temporary directory and fake answers. Each input line is one JSON order with the time it happens at (`at`,
milliseconds since the start); its answer is the output line that begins with '> ' (the others are the gate's own journal). Nothing here decides anything: reserving, counting, halting
and the `/state` answer (with the gate's own one-second reuse of a read) are the gate's.
  new     {"streak": n}               a fresh gate, open, with n calls in a row that never reached the vendor behind it
  state   {}                          the gate's /state answer
  begin   {"id": s, "model": m}       a call, up to the moment it is on its way to the vendor
  finish  {"id": s, "answer": a}      that call's end: "unreached", "busy", "server_error" or "ok"
  truth   {}                          what the gate's `status` says now: state, reason, unsent_streak, today_booked_max, today_unbilled_releases,
                                      today_booked_max_usd, remaining_today_usd
"""
import json
import sys
import threading
from datetime import datetime, timedelta
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from preview_budget_authority_fixture import (DEEPSEEK, HOST, MIMO, MODEL, PEER, QWEN, SCOPE, Gate, body, load_bridge,  # noqa: E402
                                              provider_response)

bridge = load_bridge()
START = datetime.fromisoformat('2026-10-08T00:00:00+00:00')


class Call:
    """One call held between its reservation and its answer."""

    def __init__(self, gate, name, model):
        self.on_its_way, self.answered, self.answer, self.code = threading.Event(), threading.Event(), None, None
        self.thread = threading.Thread(target=self.run, args=(gate, name, model), daemon=True)
        self.thread.start()
        self.on_its_way.wait(20)

    def run(self, gate, name, model):
        def dispatch(_sent, _key):
            self.on_its_way.set()
            self.answered.wait(60)
            if self.answer == 'unreached':
                raise bridge.helper.RequestNotSent('PROVIDER_NOT_REACHED')
            if self.answer == 'busy':
                return 429, {'error': {'message': 'made-up: busy'}}
            if self.answer == 'server_error':
                return 500, {'error': {'message': 'made-up: server error'}}
            return 200, provider_response(model=model)
        try:
            gate.call(name, dispatch=dispatch, value=body(model=model))
            self.code = 'OK'
        except bridge.helper.SafetyError as error:
            self.code = str(error)
        finally:
            self.on_its_way.set()

    def finish(self, answer):
        self.answer = answer
        self.answered.set()
        self.thread.join(20)
        return self.code


def main():
    gate = answers = None
    seconds, calls = [0.0], {}
    for line in sys.stdin:
        order = json.loads(line)
        seconds[0] = order['at'] / 1000
        if order['op'] == 'new':
            if gate is not None:
                gate.close()
            gate, calls = Gate(bridge, enabled_models=[MODEL, DEEPSEEK, MIMO, QWEN], max_concurrent_calls=8, max_paid_posts_per_day=5000,
                               daily_budget_usd='33.00'), {}
            gate.clock.moment = START + timedelta(seconds=seconds[0])
            gate.ready()
            answers = bridge.StateAnswers(gate.private, gate.go_path, gate.slots, clock=lambda: seconds[0], now=gate.clock, host=HOST,
                                          platform='linux')
            for number in range(order['streak']):
                Call(gate, 'before-%d' % number, MODEL).finish('unreached')
            result = gate.status()['unsent_streak']
        gate.clock.moment = START + timedelta(seconds=seconds[0])
        if order['op'] == 'state':
            result = answers({'scope_id': SCOPE}, PEER)
        elif order['op'] == 'begin':
            calls[order['id']] = Call(gate, order['id'], order['model'])
            result = calls[order['id']].code
        elif order['op'] == 'finish':
            result = calls.pop(order['id']).finish(order['answer'])
        elif order['op'] == 'truth':
            status = gate.status()
            result = [status['state'], status['reason'], status['unsent_streak'], status['today_booked_max'], status['today_unbilled_releases'],
                      status['today_booked_max_usd'], status['remaining_today_usd']]
        print('> ' + json.dumps(result), flush=True)
    if gate is not None:
        gate.close()


if __name__ == '__main__':
    main()
