"""The once-a-minute counts read a gate's own answers and change nothing in it.

The site asks each gate /state and /remaining once a minute, all day (apps/api/src/right-now-writer.ts). Four calls in a row that never
reach their company make a gate hold every call back, and its own call after them can stop it, so those reads must add nothing to any counter. Here the REAL gate program
answers a whole day of them, 1,440 minutes of both, on a gate that was used, on one one failure away from its stop, and on a stopped one:
every file the gate keeps has the same bytes, the same time and the same mode after it, and nothing was sent.

Offline only: temporary directories, a fake dispatch function. No private files, real keys, real ledgers or upstream calls.
"""
import json
import sys
import unittest
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from preview_budget_authority_fixture import HOST, PEER, SCOPE, Gate, load_bridge  # noqa: E402

bridge = load_bridge()
SafetyError = bridge.helper.SafetyError


class CountsReadTheGateAndChangeNothing(unittest.TestCase):
    def gate(self):
        gate = Gate(bridge).ready()
        self.addCleanup(gate.close)
        return gate

    def one_minute(self, gate):
        """What one pass of the counts asks a gate, as the gate's server answers it."""
        state = bridge.state_answer(bridge.state_snapshot(gate.private, gate.go_path, slots=gate.slots, now=gate.clock, host=HOST,
                                                          platform='linux'), {'scope_id': SCOPE}, PEER)
        remaining = bridge.remaining_report(gate.private, gate.go_path, {'scope_id': SCOPE}, slots=gate.slots, now=gate.clock, uid=PEER)
        return json.dumps(state, default=str, sort_keys=True), json.dumps(remaining, default=str, sort_keys=True)

    def a_day(self, gate, minutes=1440):
        """Asks once a minute for `minutes`, from the present moment on; any attempt to send a call fails the test."""
        def never(*_args, **_kwargs):
            raise AssertionError('a read sent something')
        start = gate.clock()
        before, answers = gate.snapshot(), []
        with patch.object(bridge, 'execute_request', never):
            for minute in range(minutes):
                gate.clock.set((start + timedelta(minutes=minute)).isoformat())
                answers.append(self.one_minute(gate))
        self.assertEqual(gate.snapshot(), before)
        gate.clock.set(start.isoformat())
        return answers

    def test_a_day_of_reads_adds_nothing_to_a_used_gate(self):
        gate = self.gate()
        gate.call('op-1')
        figures = gate.status()
        self.assertEqual(figures['today_posts'], 1)
        answers = self.a_day(gate)
        self.assertEqual(len(answers), 1440)
        self.assertEqual(gate.status(), figures)
        # The comparison sees a real call: one more changes what the gate keeps.
        before = gate.snapshot()
        gate.call('op-2')
        self.assertNotEqual(gate.snapshot(), before)
        self.assertEqual(gate.status()['today_posts'], 2)

    def never_reached(self, gate, name):
        def dispatch(_sent, _key):
            raise bridge.helper.RequestNotSent('request_not_sent')
        with self.assertRaises(SafetyError):
            gate.call(name, dispatch=dispatch)

    def test_a_day_of_reads_never_brings_a_gate_to_its_stop(self):
        gate = self.gate()
        for number in range(bridge.UNSENT_HALT_STREAK - 1):
            self.never_reached(gate, 'op-%d' % number)
        # One failure short of the stop, a day of reads leaves the gate open and the count where it was.
        self.assertEqual((gate.status()['state'], gate.status()['unsent_streak']), ('active', bridge.UNSENT_HALT_STREAK - 1))
        self.a_day(gate)
        self.assertEqual((gate.status()['state'], gate.status()['unsent_streak']), ('active', bridge.UNSENT_HALT_STREAK - 1))
        # And the gate's own next call, which does not reach the company either, is the one that stops it: the count was real.
        def dispatch(_sent, _key):
            raise bridge.helper.RequestNotSent('request_not_sent')
        self.assertEqual(gate.own_call(dispatch), 'not_reached')
        self.assertEqual((gate.status()['state'], gate.status()['reason']), ('halted', 'provider_unreachable'))
        self.a_day(gate)
        self.assertEqual((gate.status()['state'], gate.status()['reason']), ('halted', 'provider_unreachable'))


if __name__ == '__main__':
    unittest.main()
