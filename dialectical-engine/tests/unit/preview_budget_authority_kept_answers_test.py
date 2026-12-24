"""The spending gate keeps an answer it could not hand over, for at most one hour, for a later send of the same bytes.

Offline only: temporary directories, fake dispatch functions, local socket pairs, a fake steady clock. No private files,
real keys, real ledgers, DNS or upstream calls.
"""
import contextlib
import hashlib
import io
import json
import socket
import sys
import threading
import types
import unittest
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from preview_budget_authority_fixture import (  # noqa: E402
    HOST, KEY, MODEL, PEER, SCOPE, SOURCE, Gate, body, envelope, load_bridge, provider_response)

bridge = load_bridge()
SafetyError = bridge.helper.SafetyError
ENTRY = 'preview-test:' + SCOPE + ':'
# A reply text no log line, status field or file may ever show.
ANSWER_TEXT = 'kept-answer-text-only-the-debate-may-read'


def no_network(*_args, **_kwargs):
    raise AssertionError('tests must never build the real HTTPS transport')


class SteadyClock:
    def __init__(self):
        self.value = 1000.0

    def __call__(self):
        return self.value


class Vendor:
    """A fake vendor that counts its calls and answers with ANSWER_TEXT."""

    def __init__(self):
        self.calls = 0

    def __call__(self, sent, _key):
        self.calls += 1
        return 200, provider_response('0.01', json.loads(sent)['model'], content=ANSWER_TEXT)


def debate_request(operation_id, value=None, keep=True):
    request = envelope(value if value is not None else body(), operation_id)
    if keep:
        request['keepUntaken'] = True
    return request


class KeptTest(unittest.TestCase):
    def setUp(self):
        self.gates = []
        guard = patch.object(bridge.helper, 'HttpsTransport', no_network)
        guard.start()
        self.addCleanup(guard.stop)
        self.out = io.StringIO()
        redirect = contextlib.redirect_stdout(self.out)
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)

    def tearDown(self):
        for gate in self.gates:
            gate.close()

    def gate(self, keep=True, **go_changes):
        if keep is not None:
            go_changes['keep_untaken_answers'] = keep
        gate = Gate(bridge, **go_changes)
        self.gates.append(gate)
        gate.ready()
        gate.kept = bridge.KeptAnswers(clock=SteadyClock())
        gate.deliveries = bridge.Deliveries(gate.private, gate.clock)
        return gate

    def lines(self, event):
        return [json.loads(text) for text in self.out.getvalue().splitlines() if '"' + event + '"' in text]

    def ipc(self, gate, request, vendor, vanish=False, hang_up_first=False):
        """One POST /complete through the real IPC handler, wired as serve wires it (one KeptAnswers, one Deliveries).
        vanish: the caller hangs up while the vendor is asked; hang_up_first: the caller hangs up right after sending its
        request (so even an answer that needs no vendor cannot be handed over). Returns (status line, reply) or
        (b'', None) when the caller hung up."""
        server_side, client_side = socket.socketpair()
        data = json.dumps(request).encode()
        client_side.sendall(b'POST /complete HTTP/1.0\r\nContent-Type: application/json\r\nContent-Length: '
                            + str(len(data)).encode() + b'\r\n\r\n' + data)
        if hang_up_first:
            client_side.close()

        def sending(sent, key):
            if vanish:
                client_side.close()
            return vendor(sent, key)

        def execute(data, peer_uid, cancelled, on_reserved, on_taken=None, on_keepable=None):
            return bridge.execute_request(gate.private, gate.go_path, data, peer_uid=peer_uid, slots=gate.slots,
                                          dispatch=sending, key_loader=lambda _: KEY, host=HOST, platform='linux',
                                          now=gate.clock, cancelled=cancelled, on_reserved=on_reserved, kept=gate.kept,
                                          on_taken=on_taken, on_keepable=on_keepable)
        handler = bridge.make_handler(gate.private, [PEER], execute, gate.slots, peer_uid_of=lambda _connection: PEER,
                                      now=gate.clock, deliveries=gate.deliveries, kept=gate.kept)
        thread = threading.Thread(target=handler, args=(server_side, '', types.SimpleNamespace()))
        thread.start()
        thread.join(10)
        server_side.close()
        if vanish or hang_up_first:
            return b'', None
        raw = b''
        while True:
            chunk = client_side.recv(65536)
            if not chunk:
                break
            raw += chunk
        client_side.close()
        head, _, reply = raw.partition(b'\r\n\r\n')
        return head.split(b'\r\n')[0], json.loads(reply)

    def lose_one(self, gate, operation_id='op-1', value=None):
        """A debate's call whose answer the gate could not hand over: kept."""
        vendor = Vendor()
        self.assertEqual(self.ipc(gate, debate_request(operation_id, value), vendor, vanish=True), (b'', None))
        self.assertEqual(vendor.calls, 1)
        return vendor


class KeepingTests(KeptTest):
    def test_an_answer_the_caller_did_not_take_is_kept_counted_and_its_charge_stays_once(self):
        gate = self.gate()
        self.lose_one(gate)
        self.assertEqual(len(gate.kept), 1)
        status = gate.status()
        self.assertEqual((status['state'], status['today_undelivered'], status['undelivered_streak'], status['today_kept']),
                         ('active', 1, 1, 1))
        self.assertEqual((status['today_posts'], status['today_spend_usd']), (1, '0.01'))
        self.assertEqual(gate.day('2026-10-08')['entries'][ENTRY + 'op-1']['state'], 'settled')
        kept_line, = self.lines('preview_provider_kept_answer_kept')
        self.assertEqual(set(kept_line), {'event', 'entry_id', 'bytes'})
        self.assertEqual(kept_line['entry_id'], ENTRY + 'op-1')
        undelivered, = self.lines('preview_provider_answer_undelivered')
        self.assertIs(undelivered['kept'], True)

    def test_the_same_bytes_get_the_kept_answer_once_with_no_vendor_no_hold_and_no_new_charge(self):
        gate = self.gate()
        first = self.lose_one(gate)
        before = gate.day('2026-10-08')
        vendor = Vendor()
        line, reply = self.ipc(gate, debate_request('op-2'), vendor)
        self.assertEqual(line, b'HTTP/1.0 200 OK')
        self.assertEqual(vendor.calls, 0)
        self.assertIs(reply['kept'], True)
        self.assertEqual((reply['status'], json.loads(reply['body'])['choices'][0]['message']['content']), (200, ANSWER_TEXT))
        # The vendor's own usage figures travel with the body, so the app charges the real figure once.
        self.assertEqual(json.loads(reply['body'])['usage']['estimated_cost'], '0.01')
        self.assertEqual(gate.day('2026-10-08'), before)  # No entry, no hold, nothing settled.
        status = gate.status()
        self.assertEqual((status['today_posts'], status['today_spend_usd'], status['in_flight']), (1, '0.01', 0))
        self.assertEqual((status['today_kept_taken'], status['undelivered_streak'], status['today_undelivered']), (1, 0, 1))
        self.assertEqual(len(gate.kept), 0)
        taken, = self.lines('preview_provider_kept_answer_taken')
        self.assertEqual((taken['entry_id'], taken['operation_id']), (ENTRY + 'op-1', 'op-2'))
        # Handed out once: the next send of the same bytes is an ordinary paid call.
        again = Vendor()
        line, reply = self.ipc(gate, debate_request('op-3'), again)
        self.assertEqual((line, again.calls, 'kept' in reply), (b'HTTP/1.0 200 OK', 1, False))
        self.assertEqual(gate.status()['today_posts'], 2)
        self.assertEqual(first.calls, 1)

    def test_a_take_needs_the_mark_of_no_one_but_the_same_bytes(self):
        # The take is by scope, exact bytes and model only; a send without the mark still gets it.
        gate = self.gate()
        self.lose_one(gate)
        vendor = Vendor()
        _line, reply = self.ipc(gate, debate_request('op-2', keep=False), vendor)
        self.assertEqual((vendor.calls, reply['kept']), (0, True))

    def test_one_byte_different_or_another_model_gets_nothing_and_the_answer_stays_kept(self):
        gate = self.gate()
        self.lose_one(gate)
        cases = {'one more byte': body(messages=[{'role': 'user', 'content': 'Offline synthetic test.'}]),
                 'another answer limit': body(max_tokens=8193)}
        for number, (name, value) in enumerate(cases.items()):
            with self.subTest(name):
                vendor = Vendor()
                _line, reply = self.ipc(gate, debate_request('other-%d' % number, value), vendor)
                self.assertEqual((vendor.calls, 'kept' in reply), (1, False))
        self.assertEqual(len(gate.kept), 1)

    def test_the_hash_alone_takes_nothing_the_gate_hashes_the_body_it_receives(self):
        gate = self.gate()
        self.lose_one(gate)
        request = debate_request('op-2', body(messages=[{'role': 'user', 'content': 'another body'}]))
        request['requestSha256'] = hashlib.sha256(json.dumps(body()).encode()).hexdigest()
        line, reply = self.ipc(gate, request, Vendor())
        self.assertEqual((line, reply), (b'HTTP/1.0 409 Conflict', {'error': 'PREVIEW_TEST_AUTHORITY_STOPPED'}))
        self.assertEqual(len(gate.kept), 1)

    def test_a_call_without_the_debate_mark_is_never_kept(self):
        gate = self.gate()
        vendor = Vendor()
        self.ipc(gate, debate_request('op-1', keep=False), vendor, vanish=True)
        status = gate.status()
        self.assertEqual((len(gate.kept), status['today_kept'], status['today_undelivered']), (0, 0, 1))

    def test_a_go_without_the_switch_keeps_nothing_and_takes_nothing(self):
        for keep in (None, False):
            with self.subTest(keep=keep):
                gate = self.gate(keep=keep)
                self.lose_one(gate)
                self.assertEqual((len(gate.kept), gate.status()['today_kept']), (0, 0))
                vendor = Vendor()
                self.ipc(gate, debate_request('op-2'), vendor)
                self.assertEqual(vendor.calls, 1)

    def test_the_switch_and_the_mark_take_only_true(self):
        for value in (1, 'true', None, []):
            with self.subTest(switch=value):
                gate = Gate(bridge, keep_untaken_answers=value)
                self.gates.append(gate)
                with self.assertRaisesRegex(SafetyError, '^ROOT_GO_INVALID$'):
                    gate.init()
        gate = self.gate()
        for value in (False, 1, 'true', None):
            with self.subTest(mark=value):
                request = debate_request('op-mark')
                request['keepUntaken'] = value
                with self.assertRaisesRegex(SafetyError, '^REQUEST_SCOPE_INVALID$'):
                    bridge.validate_request(request, bridge.read_go(gate.go_path))
        bridge.validate_request(debate_request('op-mark'), bridge.read_go(gate.go_path))  # true itself is taken
        self.assertIn('keep_untaken_answers', bridge.GO_OPTIONAL)

    def test_a_halted_gate_hands_out_nothing_and_the_answer_waits_inside_its_hour(self):
        gate = self.gate()
        self.lose_one(gate)
        bridge.halt(gate.private, 'operator_stop', now=gate.clock)
        line, reply = self.ipc(gate, debate_request('op-2'), Vendor())
        self.assertEqual((line, reply), (b'HTTP/1.0 409 Conflict', {'error': 'AUTHORITY_HALTED', 'turned_away': 'gate_shut'}))
        self.assertEqual(len(gate.kept), 1)
        gate.activate()
        vendor = Vendor()
        _line, reply = self.ipc(gate, debate_request('op-3'), vendor)
        self.assertEqual((vendor.calls, reply['kept']), (0, True))

    def test_a_kept_answer_is_handed_out_while_new_calls_are_held_back(self):
        gate = self.gate()
        self.lose_one(gate)

        def unreached(_sent, _key):
            raise bridge.helper.RequestNotSent('request_not_sent')
        for number in range(4):
            with self.assertRaises(SafetyError):
                gate.call('down-%d' % number, value=body(max_tokens=100 + number), dispatch=unreached)
        vendor = Vendor()
        _line, reply = self.ipc(gate, debate_request('op-2'), vendor)
        self.assertEqual((reply['kept'], vendor.calls), (True, 0))
        line, reply = self.ipc(gate, debate_request('op-3'), vendor)
        self.assertEqual((line, reply, vendor.calls),
                         (b'HTTP/1.0 409 Conflict', {'error': 'CONCURRENCY_LIMIT_REACHED', 'turned_away': 'company_not_reached'}, 0))

    def test_a_take_whose_own_hand_over_fails_goes_back_with_its_first_time(self):
        gate = self.gate()
        self.lose_one(gate)
        first, = gate.kept._items
        gate.kept.clock.value += 600
        self.assertEqual(self.ipc(gate, debate_request('op-2'), Vendor(), hang_up_first=True), (b'', None))
        back, = gate.kept._items
        self.assertEqual((back.entry_id, back.kept_at), (first.entry_id, first.kept_at))
        status = gate.status()
        # Counted once as lost (when it was first kept), taken once, never counted lost again.
        self.assertEqual((status['today_undelivered'], status['today_kept'], status['today_kept_taken']), (1, 1, 1))
        self.assertEqual(len(self.lines('preview_provider_kept_answer_put_back')), 1)
        vendor = Vendor()
        _line, reply = self.ipc(gate, debate_request('op-3'), vendor)
        self.assertEqual((vendor.calls, reply['kept']), (0, True))

    def test_nothing_of_a_kept_answer_reaches_a_file_a_log_line_or_status(self):
        gate = self.gate()
        self.lose_one(gate)
        self.ipc(gate, debate_request('op-2'), Vendor())
        self.lose_one(gate, 'op-3', body(max_tokens=8000))
        gate.kept.clock.value += bridge.KEPT_ANSWER_SECONDS
        bridge.sweep_kept(gate.private, gate.kept, now=gate.clock)
        self.assertNotIn(ANSWER_TEXT, self.out.getvalue())
        self.assertNotIn(ANSWER_TEXT, json.dumps(gate.status()))
        for path in gate.private.iterdir():
            self.assertNotIn(ANSWER_TEXT.encode(), path.read_bytes(), path.name)
        self.assertEqual(sorted(path.name for path in gate.private.iterdir()),
                         ['team-control.json', 'team-ledger-2026-10-08.json', 'team.lock'])


class StoreTests(KeptTest):
    """KeptAnswers on its own: one hour by the steady clock, the bounds, at most once."""

    def store(self, **bounds):
        return bridge.KeptAnswers(clock=SteadyClock(), **bounds)

    def test_one_hour_by_the_steady_clock_from_the_first_keep_and_the_sweep_removes_it(self):
        kept = self.store()
        key = (SCOPE, 'a' * 64, MODEL)
        kept.keep(key, 'e-1', {'status': 200, 'body': '{}'}, 10, '2026-10-08T09:00:00+00:00')
        kept.clock.value += bridge.KEPT_ANSWER_SECONDS - 1
        self.assertTrue(kept.holds(key))
        self.assertEqual(kept.sweep(), [])
        kept.clock.value += 1
        self.assertFalse(kept.holds(key))
        self.assertIsNone(kept.take(key))
        expired, = kept.sweep()
        self.assertEqual((expired.entry_id, len(kept), kept.bytes), ('e-1', 0, 0))
        self.assertEqual(bridge.KEPT_ANSWER_SECONDS, 3600)

    def test_a_put_back_never_extends_the_hour(self):
        kept = self.store()
        key = (SCOPE, 'a' * 64, MODEL)
        kept.keep(key, 'e-1', {}, 10, 't')
        kept.clock.value += 3000
        item = kept.take(key)
        self.assertEqual(kept.put_back(item), (True, []))
        kept.clock.value += 600
        self.assertIsNone(kept.take(key))
        self.assertEqual(kept.put_back(item), (False, []))

    def test_the_oldest_goes_past_either_bound_and_an_answer_larger_than_the_bound_is_not_kept(self):
        kept = self.store(max_answers=3, max_bytes=100)
        for number in range(3):
            kept.keep((SCOPE, str(number) * 64, MODEL), 'e-%d' % number, {}, 30, 't')
            kept.clock.value += 1
        self.assertEqual((len(kept), kept.bytes), (3, 90))
        added, dropped = kept.keep((SCOPE, '3' * 64, MODEL), 'e-3', {}, 30, 't')
        self.assertEqual((added, [item.entry_id for item in dropped]), (True, ['e-0']))
        added, dropped = kept.keep((SCOPE, '4' * 64, MODEL), 'e-4', {}, 50, 't')
        self.assertEqual((added, [item.entry_id for item in dropped]), (True, ['e-1', 'e-2']))
        self.assertEqual((len(kept), kept.bytes), (2, 80))
        added, dropped = kept.keep((SCOPE, '5' * 64, MODEL), 'e-5', {}, 101, 't')
        self.assertEqual((added, [item.entry_id for item in dropped], len(kept)), (False, ['e-5'], 2))
        self.assertEqual((bridge.KEPT_ANSWERS_MAX, bridge.KEPT_ANSWER_BYTES_MAX), (64, 64 * 1024 * 1024))

    def test_the_bound_never_refuses_a_call_and_counts_what_it_dropped(self):
        gate = self.gate()
        gate.kept = bridge.KeptAnswers(clock=SteadyClock(), max_answers=1)
        self.lose_one(gate, 'op-1')
        self.lose_one(gate, 'op-2', body(max_tokens=8000))
        status = gate.status()
        self.assertEqual((status['state'], status['today_kept'], status['today_kept_dropped'], len(gate.kept)),
                         ('active', 2, 1, 1))
        dropped, = self.lines('preview_provider_kept_answer_dropped')
        self.assertEqual((dropped['entry_id'], dropped['reason']), (ENTRY + 'op-1', 'bound'))

    def test_two_copies_asking_together_get_one_answer_between_them(self):
        gate = self.gate()
        self.lose_one(gate)
        go = bridge.read_go(gate.go_path)
        go_sha = hashlib.sha256(gate.go_path.read_bytes()).hexdigest()
        key = (SCOPE, debate_request('x')['requestSha256'], MODEL)
        results, start = [], threading.Barrier(8)

        def ask(number):
            start.wait()
            results.append(bridge.take_kept(gate.private, go, go_sha, gate.kept, key, HOST, gate.clock, 'c-%d' % number))
        threads = [threading.Thread(target=ask, args=(number,)) for number in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(10)
        self.assertEqual(sum(1 for result in results if result is not None), 1)
        self.assertEqual(gate.status()['today_kept_taken'], 1)

    def test_the_sweep_counts_what_expired_and_never_raises(self):
        gate = self.gate()
        self.lose_one(gate)
        gate.kept.clock.value += bridge.KEPT_ANSWER_SECONDS
        self.assertEqual(bridge.sweep_kept(gate.private, gate.kept, now=gate.clock), 1)
        self.assertEqual(gate.status()['today_kept_expired'], 1)
        expired, = self.lines('preview_provider_kept_answer_expired')
        self.assertEqual(set(expired), {'event', 'entry_id', 'bytes'})
        with patch.object(gate.kept, 'sweep', side_effect=RuntimeError('synthetic')):
            self.assertEqual(bridge.sweep_kept(gate.private, gate.kept, now=gate.clock), 0)

    def test_serve_keeps_in_memory_only_sweeps_at_each_poll_and_a_restart_keeps_none(self):
        source = SOURCE.read_text()
        self.assertIn('        kept = KeptAnswers()\n', source)
        self.assertIn('        def on_poll():\n            sweep_kept(private, kept)\n', source)
        self.assertIn('on_poll=on_poll)', source)
        self.assertIn('kept=kept,\n', source)
        self.assertEqual(bridge.SERVE_POLL_SECONDS, 0.5)
        calls = []
        server = types.SimpleNamespace(on_poll=lambda: calls.append(1))
        bridge.UnixThreadingServer.service_actions(server)
        self.assertEqual(calls, [1])


class RemainingTests(KeptTest):
    def test_only_a_request_that_asks_learns_whether_answers_are_kept(self):
        for keep, expected in ((True, True), (False, False), (None, False)):
            with self.subTest(keep=keep):
                gate = self.gate(keep=keep)
                plain = bridge.remaining_report(gate.private, gate.go_path, {'scope_id': SCOPE}, now=gate.clock)
                self.assertNotIn('keeps_untaken_answers', plain)
                asked = bridge.remaining_report(gate.private, gate.go_path, {'scope_id': SCOPE, 'keeps_untaken': True},
                                                now=gate.clock)
                self.assertEqual({key: value for key, value in asked.items() if key != 'keeps_untaken_answers'}, plain)
                self.assertIs(asked['keeps_untaken_answers'], expected)
                both = bridge.remaining_report(gate.private, gate.go_path,
                                               {'scope_id': SCOPE, 'keeps_untaken': True, 'daily_pot': True}, now=gate.clock)
                self.assertEqual(set(both) - set(plain), {'keeps_untaken_answers', 'daily_pot_usd'})

    def test_the_ask_takes_only_true(self):
        gate = self.gate()
        for value in (False, 1, 'true', None):
            with self.subTest(value=value), self.assertRaisesRegex(SafetyError, '^REMAINING_REQUEST_INVALID$'):
                bridge.remaining_report(gate.private, gate.go_path, {'scope_id': SCOPE, 'keeps_untaken': value},
                                        now=gate.clock)

    def test_a_go_on_disk_that_is_not_the_activated_one_keeps_none(self):
        gate = self.gate()
        gate.write_go(keep_untaken_answers=True, daily_budget_usd='5.49')
        asked = bridge.remaining_report(gate.private, gate.go_path, {'scope_id': SCOPE, 'keeps_untaken': True},
                                        now=gate.clock)
        self.assertIs(asked['keeps_untaken_answers'], False)


if __name__ == '__main__':
    unittest.main()
