"""The spending gate's record of a day, kept in parts.

Once the day's open file holds CLOSE_AFTER_ENTRIES finished calls, they move into a closed part that is never written
again, and the open file carries their sums. So a call costs the gate the same work at the day's first call and at its
hundred-thousandth, and the pot, the count, the duplicate check, recovery and every figure in status read exactly as
when the day was one file.

Offline only: temporary directories, fake dispatch functions. No private files, real keys, real ledgers or upstream calls.
"""
import contextlib
import fcntl
import importlib.util
import io
import json
import os
import sys
import tempfile
import threading
import unittest
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from preview_budget_authority_fixture import (  # noqa: E402
    HOST, MODEL, OPS, PEER, RESERVED, SCOPE, Gate, body, envelope, file_sha, load_bridge)

bridge = load_bridge()
SafetyError = bridge.helper.SafetyError
DAY = '2026-10-08'
ENTRY = 'preview-test:' + SCOPE + ':'
RATE_LIMITED = {'error': {'message': 'Rate limit exceeded', 'type': 'rate_limit'}}
REFUSED = {'error': {'message': 'Invalid value for reasoning_effort', 'type': 'invalid_request_error', 'code': 'bad_effort'}}
# What status says of the day's calls: the same whether the entries lie in the open file or in closed parts.
DAY_FIGURES = ('today_spend_usd', 'remaining_today_usd', 'today_posts', 'today_unbilled_releases', 'today_booked_max',
               'today_booked_max_usd', 'today_vendor_cost_unreported', 'today_uncertain', 'today_by_model', 'in_flight',
               'state')


def no_network(*_args, **_kwargs):
    raise AssertionError('tests must never build the real HTTPS transport')


def connection_lost(_sent, _key):
    raise ConnectionResetError('synthetic')


class DayPartsTest(unittest.TestCase):
    def setUp(self):
        self.gates = []
        guard = patch.object(bridge.helper, 'HttpsTransport', no_network)
        guard.start()
        self.addCleanup(guard.stop)
        redirect = contextlib.redirect_stdout(io.StringIO())
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)
        self.forget()

    def tearDown(self):
        for gate in self.gates:
            gate.close()

    def gate(self, **go_changes):
        gate = Gate(bridge, **go_changes)
        self.gates.append(gate)
        return gate

    def refused(self, code):
        return self.assertRaisesRegex(SafetyError, '^' + code + '$')

    @staticmethod
    def forget():
        """What a new process knows of the closed parts: nothing."""
        bridge.CLOSED_IDS._days.clear()

    def close_after(self, count):
        guard = patch.object(bridge, 'CLOSE_AFTER_ENTRIES', count)
        guard.start()
        self.addCleanup(guard.stop)

    @staticmethod
    def parts(gate, day=DAY):
        return sorted(path.name for path in gate.private.iterdir() if path.name.startswith('team-ledger-' + day + '.part-'))

    @staticmethod
    def part(gate, number, day=DAY):
        return json.loads((gate.private / ('team-ledger-%s.part-%05d.json' % (day, number))).read_text())

    @staticmethod
    def figures(gate):
        status = gate.status()
        return {name: status[name] for name in DAY_FIGURES}

    @staticmethod
    def remaining(gate):
        return bridge.remaining_report(gate.private, gate.go_path, {'scope_id': SCOPE}, slots=gate.slots, now=gate.clock)


class ClosingTests(DayPartsTest):
    def test_a_day_with_few_calls_stays_one_file_exactly_as_before(self):
        self.assertEqual(bridge.CLOSE_AFTER_ENTRIES, 256)
        gate = self.gate().ready()
        for number in range(1, 6):
            gate.call('op-%d' % number)
        self.assertEqual(self.parts(gate), [])
        ledger = gate.day(DAY)
        self.assertEqual((ledger['schema'], sorted(ledger)), ('preview-provider-budget-day-v3', ['day', 'entries', 'schema', 'zone']))
        self.assertEqual((len(ledger['entries']), gate.status()['today_closed_parts']), (5, 0))

    def test_finished_calls_move_into_a_part_and_every_figure_of_the_day_stays_the_same(self):
        self.close_after(4)
        gate = self.gate(enabled_models=[MODEL]).ready()
        gate.call('paid-1', charge='0.01')
        gate.call('paid-2', charge='0.0020005')
        with self.refused('PROVIDER_REFUSED_UNBILLED'):
            gate.call('busy-1', dispatch=lambda _s, _k: (429, dict(RATE_LIMITED)))
        with self.refused('PROVIDER_CHARGE_BOOKED_MAX'):
            gate.call('lost-1', dispatch=connection_lost)
        before, calls_left = self.figures(gate), self.remaining(gate)
        self.assertEqual(self.parts(gate), [])
        gate.call('paid-3', charge='0.003')  # This reservation finds four finished calls and closes them.
        self.assertEqual(self.parts(gate), ['team-ledger-2026-10-08.part-00001.json'])
        part, ledger = self.part(gate, 1), gate.day(DAY)
        self.assertEqual((part['schema'], part['day'], part['part'], part['previous_sha256']),
                         ('preview-provider-budget-day-part-v1', DAY, 1, None))
        self.assertEqual(sorted(part['entries']), sorted(ENTRY + name for name in ('paid-1', 'paid-2', 'busy-1', 'lost-1')))
        self.assertEqual((ledger['schema'], sorted(ledger['entries'])), ('preview-provider-budget-day-v4', [ENTRY + 'paid-3']))
        self.assertEqual(ledger['closed'], {
            'parts': 1, 'entries': 4, 'held_usd': format(Decimal('0.0120005') + RESERVED, 'f'), 'unbilled_releases': 1,
            'booked_max': 1, 'booked_max_usd': format(RESERVED, 'f'), 'vendor_cost_unreported': 0,
            'by_model': {MODEL: {'spend_usd': format(Decimal('0.0120005') + RESERVED, 'f'), 'posts': 3}},
            'last_sha256': file_sha(gate.private / 'team-ledger-2026-10-08.part-00001.json')})
        after = self.figures(gate)
        self.assertEqual(Decimal(after['today_spend_usd']), Decimal(before['today_spend_usd']) + Decimal('0.003'))
        self.assertEqual((after['today_posts'], after['today_unbilled_releases'], after['today_booked_max'],
                          after['today_booked_max_usd'], after['today_by_model'][MODEL]['posts']),
                         (before['today_posts'] + 1, 1, 1, before['today_booked_max_usd'], 4))
        self.assertEqual(gate.status()['today_closed_parts'], 1)
        report = self.remaining(gate)
        self.assertEqual(report['remaining_calls'], calls_left['remaining_calls'] - 1)
        self.assertEqual(Decimal(report['remaining_usd']), Decimal(calls_left['remaining_usd']) - Decimal('0.003'))

    def test_the_open_file_stays_small_however_many_calls_the_day_has(self):
        self.close_after(8)
        gate = self.gate().ready()
        for number in range(1, 61):
            gate.call('op-%d' % number, charge='0.001')
            self.assertLessEqual(len(gate.day(DAY)['entries']), 8)
        status = gate.status()
        self.assertEqual((status['today_posts'], status['today_spend_usd'], status['today_closed_parts']), (60, '0.060', 7))
        # Each part names the one before it by the hash of its exact bytes, and the open file the newest.
        newest = None
        for number in range(1, 8):
            self.assertEqual(self.part(gate, number)['previous_sha256'], newest)
            newest = file_sha(gate.private / ('team-ledger-2026-10-08.part-%05d.json' % number))
        self.assertEqual(gate.day(DAY)['closed']['last_sha256'], newest)
        for path in gate.private.iterdir():
            self.assertEqual(oct(path.stat().st_mode & 0o777), oct(0o600), path.name)

    def test_a_call_still_on_its_way_is_never_closed_and_settles_in_the_open_file(self):
        self.close_after(1)
        gate = self.gate(max_concurrent_calls=4).ready()
        gate.call('first')

        def while_on_its_way(sent, _key):
            # 'slow' is reserved and not yet answered: two more calls come and go, each closing what is finished.
            gate.call('quick-1')
            gate.call('quick-2')
            self.assertEqual(gate.day(DAY)['entries'][ENTRY + 'slow']['state'], 'pending')
            return 200, {'model': json.loads(sent)['model'], 'choices': [{'message': {'content': '{}'}}],
                         'usage': {'prompt_tokens': 0, 'completion_tokens': 0, 'estimated_cost': '0.005'}}
        gate.call('slow', dispatch=while_on_its_way)
        closed = [name for number in range(1, len(self.parts(gate)) + 1) for name in self.part(gate, number)['entries']]
        self.assertEqual(sorted(closed), [ENTRY + 'first', ENTRY + 'quick-1'])
        self.assertEqual({name: entry['state'] for name, entry in gate.day(DAY)['entries'].items()},
                         {ENTRY + 'quick-2': 'settled', ENTRY + 'slow': 'settled'})
        self.assertEqual((gate.status()['today_posts'], gate.status()['today_spend_usd']), (4, '0.035'))

    def test_an_uncertain_call_and_a_refused_request_stay_in_the_open_file(self):
        self.close_after(1)
        gate = self.gate().ready()

        def broken(_sent, _key):
            raise ValueError('synthetic')
        with self.refused('NEW_CHARGE_UNCERTAIN'):
            gate.call('doubt', dispatch=broken)
        self.assertEqual((gate.status()['state'], gate.status()['reason']), ('halted', 'uncertain_charge'))
        gate.activate()
        request = body(messages=[{'role': 'user', 'content': 'Offline synth refused'}])
        for name in ('refused-1', 'refused-2'):
            with self.refused('PROVIDER_CHARGE_BOOKED_MAX'):
                gate.call(name, dispatch=lambda _s, _k: (400, dict(REFUSED)), value=request)
        for number in range(1, 4):
            gate.call('op-%d' % number)
        ledger = gate.day(DAY)
        self.assertEqual(sorted(ledger['entries']), sorted(ENTRY + name for name in ('doubt', 'refused-1', 'refused-2', 'op-3')))
        status = gate.status()
        # The same request refused twice counted once, read from the open file after two parts were closed.
        self.assertEqual((status['today_uncertain'], status['today_refused_or_lost'], status['today_booked_max'],
                          status['today_closed_parts'], status['state']), (1, 1, 2, 2, 'active'))
        self.assertEqual(bridge.recover_interrupted(gate.private, now=gate.clock), {'interrupted': 0, 'unrecorded_uncertain': 0})


class LimitTests(DayPartsTest):
    def test_the_days_call_count_and_its_pot_count_the_closed_calls(self):
        self.close_after(2)
        gate = self.gate(max_paid_posts_per_day=5).ready()
        for number in range(1, 6):
            gate.call('op-%d' % number)
        self.assertEqual((gate.status()['today_closed_parts'], self.remaining(gate)['remaining_calls']), (2, 0))
        with self.refused('DAILY_CALL_LIMIT_REACHED'):
            gate.call('op-6')
        pot = self.gate(daily_budget_usd='0.06', max_concurrent_calls=1).ready()
        for number in range(1, 4):
            pot.call('op-%d' % number, charge='0.015')
        self.assertEqual((pot.status()['today_closed_parts'], pot.status()['today_spend_usd']), (1, '0.045'))
        with self.refused('TEAM_DAILY_BUDGET_REACHED'):
            pot.call('op-4')
        self.assertEqual(pot.control()['in_flight'], {})

    def test_a_calls_id_is_refused_again_wherever_its_entry_lies_also_by_a_new_process(self):
        self.close_after(2)
        gate = self.gate().ready()
        for number in range(1, 6):
            gate.call('op-%d' % number)
        self.assertNotIn(ENTRY + 'op-1', gate.day(DAY)['entries'])
        with self.refused('DUPLICATE_OPERATION'):
            gate.call('op-1')
        self.forget()
        with self.refused('DUPLICATE_OPERATION'):
            gate.call('op-3')
        with self.refused('DUPLICATE_OPERATION'):
            gate.call('op-5')  # Still in the open file.
        self.assertEqual((gate.status()['today_posts'], gate.control()['in_flight']), (5, {}))

    def test_a_new_process_reads_a_long_days_parts_before_it_takes_the_lock(self):
        self.close_after(2)
        gate = self.gate().ready()
        for number in range(1, 8):
            gate.call('op-%d' % number)
        self.assertEqual(len(self.parts(gate)), 3)
        self.forget()
        real, lock_free = bridge.read_part, []

        def watched(dir_fd, day, number):
            fd = os.open(gate.private / 'team.lock', os.O_RDWR)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)  # Refused while any reader or writer holds the lock.
                lock_free.append(number)
            except BlockingIOError:
                lock_free.append(None)
            finally:
                os.close(fd)
            return real(dir_fd, day, number)
        with patch.object(bridge, 'read_part', watched):
            gate.call('op-8')
            gate.call('op-9')  # Closes part 4: no part is read again, and none under the lock.
        self.assertEqual(lock_free, [1, 2, 3])

    def test_calls_that_arrive_together_in_a_new_process_read_each_part_once(self):
        self.close_after(2)
        gate = self.gate().ready()
        for number in range(1, 8):
            gate.call('op-%d' % number)
        self.forget()
        real, read, together = bridge.read_part, [], threading.Barrier(8)

        def counted(dir_fd, day, number):
            read.append(number)
            return real(dir_fd, day, number)

        def arrive():
            together.wait()
            bridge.read_closed_ids_ahead(gate.private, gate.clock)
        with patch.object(bridge, 'read_part', counted):
            threads = [threading.Thread(target=arrive) for _ in range(8)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
        self.assertEqual(sorted(read), [1, 2, 3])
        self.assertTrue(bridge.CLOSED_IDS.known(gate.private, DAY))
        # A gate folder that cannot be read is left to the reservation: reading ahead never raises.
        bridge.read_closed_ids_ahead(gate.root / 'no-such-folder', gate.clock)

    def test_a_settlement_after_midnight_lands_on_its_own_days_open_file(self):
        self.close_after(1)
        gate = self.gate(max_concurrent_calls=2).ready()
        gate.call('early-1')
        gate.call('early-2')

        def over_midnight(sent, _key):
            gate.clock.set('2026-10-08T21:00:01+00:00')  # 9 October has begun in Bucharest.
            gate.call('next-day')
            return 200, {'model': json.loads(sent)['model'], 'choices': [{'message': {'content': '{}'}}],
                         'usage': {'prompt_tokens': 0, 'completion_tokens': 0, 'estimated_cost': '0.007'}}
        gate.call('late', dispatch=over_midnight)
        first = gate.day(DAY)
        self.assertEqual((first['closed']['parts'], first['entries'][ENTRY + 'late']['state'], first['entries'][ENTRY + 'late']['held_usd']),
                         (2, 'settled', '0.007'))
        self.assertEqual(sorted(gate.day('2026-10-09')['entries']), [ENTRY + 'next-day'])
        gate.clock.set('2026-10-08T20:59:59+00:00')
        self.assertEqual((gate.status()['today_posts'], gate.status()['today_spend_usd']), (3, '0.027'))


class FailureTests(DayPartsTest):
    def test_dying_between_the_part_and_the_open_file_loses_nothing(self):
        self.close_after(2)
        gate = self.gate().ready()
        gate.call('op-1')
        gate.call('op-2')
        before, real, saves = self.figures(gate), bridge.TeamStore.save_ledger, []

        def failing(store, ledger, data=None):
            saves.append(ledger.get('schema'))
            raise OSError('synthetic: the disk refused the write')
        with patch.object(bridge.TeamStore, 'save_ledger', failing):
            with self.assertRaises(OSError):
                gate.call('op-3')
        # The part was written and the open file was not: the open file still holds every entry and names no part.
        self.assertEqual((saves, self.parts(gate)), (['preview-provider-budget-day-v4'], ['team-ledger-2026-10-08.part-00001.json']))
        self.assertEqual((self.figures(gate), gate.control()['in_flight'], gate.day(DAY)['schema']),
                         (before, {}, 'preview-provider-budget-day-v3'))
        self.assertIs(bridge.TeamStore.save_ledger, real)
        gate.call('extra')  # A third finished call joins the two, so the part written again differs from the lost one.
        gate.call('op-3')
        self.assertEqual(sorted(self.part(gate, 1)['entries']), sorted(ENTRY + name for name in ('op-1', 'op-2')))
        gate.call('op-4')
        self.assertEqual((gate.status()['today_posts'], gate.status()['today_closed_parts'], gate.control()['in_flight']), (5, 2, {}))
        self.forget()
        with self.refused('DUPLICATE_OPERATION'):
            gate.call('op-1')

    def test_a_part_that_is_missing_or_changed_refuses_every_call_before_anything_is_reserved(self):
        self.close_after(2)
        for spoil in ('remove', 'change', 'swap'):
            with self.subTest(spoil=spoil):
                gate = self.gate().ready()
                for number in range(1, 6):
                    gate.call('op-%d' % number)
                first = gate.private / 'team-ledger-2026-10-08.part-00001.json'
                second = gate.private / 'team-ledger-2026-10-08.part-00002.json'
                if spoil == 'remove':
                    first.unlink()
                elif spoil == 'change':
                    part = json.loads(first.read_text())
                    part['entries'][ENTRY + 'op-1']['held_usd'] = '0'
                    first.write_text(json.dumps(part))
                else:
                    part = json.loads(second.read_text())
                    part['entries'][ENTRY + 'op-1'] = part['entries'].pop(ENTRY + 'op-3')
                    second.write_text(json.dumps(part))
                os.chmod(first, 0o600) if first.exists() else None
                self.forget()
                before = gate.snapshot()
                with self.refused('LEDGER_PART_INVALID'):
                    gate.call('op-6')
                self.assertEqual(gate.snapshot(), before)
                # Reading the day still works: its figures are in the open file.
                self.assertEqual((gate.status()['today_posts'], gate.status()['state']), (5, 'active'))

    def test_an_open_file_whose_closed_member_is_wrong_is_refused(self):
        self.close_after(1)
        gate = self.gate().ready()
        gate.call('op-1')
        gate.call('op-2')
        path = gate.private / 'team-ledger-2026-10-08.json'
        good = json.loads(path.read_text())
        self.assertEqual(good['schema'], 'preview-provider-budget-day-v4')

        def spoiled(**changes):
            closed = dict(good['closed'])
            closed.update(changes)
            return {**good, 'closed': {name: value for name, value in closed.items() if value is not ...}}
        cases = [{**good, 'schema': 'preview-provider-budget-day-v3'},
                 {name: value for name, value in good.items() if name != 'closed'},
                 {**good, 'closed': None}, {**good, 'closed': []},
                 spoiled(parts=0), spoiled(parts=True), spoiled(entries=0), spoiled(held_usd='-1'), spoiled(held_usd=1),
                 spoiled(unbilled_releases=2), spoiled(booked_max=-1), spoiled(booked_max_usd='NaN'),
                 spoiled(vendor_cost_unreported='0'), spoiled(by_model=[]),
                 spoiled(by_model={MODEL: {'spend_usd': '0.01'}}), spoiled(by_model={MODEL: {'spend_usd': '0.01', 'posts': -1}}),
                 spoiled(last_sha256='0' * 63), spoiled(last_sha256=None), spoiled(extra=1), spoiled(parts=...)]
        for number, ledger in enumerate(cases):
            with self.subTest(case=number):
                path.write_text(json.dumps(ledger))
                with self.refused('LEDGER_INVALID'):
                    gate.status()
                with self.refused('LEDGER_INVALID'):
                    gate.call('op-3')
        path.write_text(json.dumps(good))
        self.assertEqual(gate.call('op-3')['status'], 200)

    def test_the_state_page_still_shows_a_halts_entry_that_was_closed_just_before_the_halt(self):
        # An answer was recorded, another call's reservation closed it into a part, and only then did handing it over
        # fail for the fifth time in a row: the halt names an entry that is no longer in the open file.
        self.close_after(1)
        gate = self.gate().ready()
        for number in range(1, 5):
            gate.call('op-%d' % number, charge='0.004')
        self.assertNotIn(ENTRY + 'op-3', gate.day(DAY)['entries'])

        def halt_entry(name):
            gate.activate()
            gate.clock.set(bridge.iso(gate.clock() + bridge.timedelta(seconds=1)))  # Each halt at its own moment.
            bridge.halt(gate.private, 'ipc_or_delivery_failure', now=gate.clock, entry_id=ENTRY + name)
            view = bridge.state_snapshot(gate.private, gate.go_path, gate.slots, gate.clock, HOST, 'linux')[2]
            return view['halt_entry']
        bridge.halt(gate.private, 'operator_stop', now=gate.clock)
        self.assertEqual(self.parts(gate), ['team-ledger-2026-10-08.part-%05d.json' % number for number in (1, 2, 3)])
        for name in ('op-4', 'op-3', 'op-2'):  # The open file, then the two newest parts.
            with self.subTest(entry=name):
                self.assertEqual({key: halt_entry(name)[key] for key in ('model', 'entry_state')},
                                 {'model': MODEL, 'entry_state': 'settled'})
        self.assertIsNone(halt_entry('op-1'))  # Older than the parts /state reads: shown without its facts, as before.
        self.assertIsNone(halt_entry('no-such-call'))
        (gate.private / 'team-ledger-2026-10-08.part-00003.json').unlink()
        self.assertIsNone(halt_entry('op-3'))  # A part that cannot be read never breaks the page.
        self.assertEqual(bridge.HALT_ENTRY_PARTS_READ, 2)

    def test_a_call_lost_by_a_dead_process_is_booked_on_a_day_that_has_parts(self):
        self.close_after(2)
        gate = self.gate().ready()
        for number in range(1, 4):
            gate.call('op-%d' % number)
        go = bridge.read_go(gate.go_path)
        request = envelope(body(), 'lost')
        _, reserved, row, prices = bridge.validate_request(request, go)
        bridge.reserve_call(gate.private, go, file_sha(gate.go_path), request, reserved, row, HOST, PEER, gate.clock, False, prices)
        self.assertEqual(bridge.recover_interrupted(gate.private, now=gate.clock), {'interrupted': 1, 'unrecorded_uncertain': 0})
        entry = gate.day(DAY)['entries'][ENTRY + 'lost']
        self.assertEqual((entry['state'], entry['reason'], Decimal(entry['held_usd'])),
                         ('settled_reserved_max', 'interrupted_before_reconciliation', RESERVED))
        status = gate.status()
        self.assertEqual((status['today_posts'], status['today_booked_max'], status['today_refused_or_lost'], status['in_flight']),
                         (4, 1, 1, 0))


class ManyAtOnceTests(DayPartsTest):
    def test_many_calls_at_once_close_parts_between_them_and_none_is_lost_or_counted_twice(self):
        self.close_after(5)
        gate = self.gate(max_concurrent_calls=24, max_paid_posts_per_day=1000).ready()
        together, failures = threading.Barrier(24), []

        def caller(number):
            together.wait()
            for turn in range(6):
                try:
                    gate.call('caller-%d-turn-%d' % (number, turn), charge='0.001', slot_wait=30)
                except BaseException as error:  # noqa: BLE001 - reported below
                    failures.append(repr(error))
        threads = [threading.Thread(target=caller, args=(number,)) for number in range(24)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(failures, [])
        status, ledger = gate.status(), gate.day(DAY)
        self.assertEqual((status['today_posts'], status['today_spend_usd'], status['in_flight'], status['state']),
                         (144, '0.144', 0, 'active'))
        names = list(ledger['entries'])
        for number in range(1, ledger['closed']['parts'] + 1):
            names += list(self.part(gate, number)['entries'])
        self.assertEqual((len(names), len(set(names)), ledger['closed']['entries'] + len(ledger['entries'])), (144, 144, 144))
        self.assertEqual(self.parts(gate), ['team-ledger-2026-10-08.part-%05d.json' % number
                                            for number in range(1, ledger['closed']['parts'] + 1)])
        self.forget()
        with self.refused('DUPLICATE_OPERATION'):
            gate.call('caller-0-turn-0')


class LoadCheckTests(DayPartsTest):
    """deploy/preview-gate/v3/gate_load_check.py: the rehearsal the owner runs on the server before a GO asks for many
    calls at once. It runs the gate's own code in a folder of its own, with made-up figures, no key and no connection."""

    def load(self):
        path = OPS.parents[2] / 'deploy/preview-gate/v3/gate_load_check.py'
        spec = importlib.util.spec_from_file_location('gate_load_check', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module, module.load_gate(OPS, skip_custody_for_tests=True)

    def test_it_runs_the_gates_own_code_in_its_own_folder_and_leaves_nothing_behind(self):
        check, gate = self.load()
        self.assertIsNot(gate, bridge)
        folder, lines = tempfile.mkdtemp(prefix='load-check-test-'), []
        self.addCleanup(os.rmdir, folder)
        figures = check.rehearse(gate, folder, 12, 20, 0.0, platform='linux', out=lines.append)
        self.assertEqual(os.listdir(folder), [])
        self.assertEqual({name: figures[name] for name in ('calls_at_once', 'earlier_calls', 'failed', 'gate_state', 'ok')},
                         {'calls_at_once': 12, 'earlier_calls': 20, 'failed': 0, 'gate_state': 'active', 'ok': True})
        self.assertEqual(json.loads(lines[0])['gate_lock_limit_seconds'], gate.LOCK_TIMEOUT_SECONDS)
        self.assertRegex(lines[-1], r'^LOAD_CHECK_OK: 12 calls at once waited at most [0-9.]+ s for the gate \(it gives up at 10 s\)$')
        # The figures it used are its own: the server's caps file is never read, and its folder was a temporary one.
        self.assertNotEqual(gate.CAPS_PATH, '/etc/debateai-v3-preview/provider-budget-caps-v1.json')
        self.assertFalse(os.path.exists(gate.CAPS_PATH))

    def test_a_wait_near_the_gates_lock_limit_is_reported_as_slow(self):
        check, gate = self.load()
        folder, lines = tempfile.mkdtemp(prefix='load-check-test-'), []
        self.addCleanup(os.rmdir, folder)
        with patch.object(gate, 'LOCK_TIMEOUT_SECONDS', 0):
            figures = check.rehearse(gate, folder, 2, 0, 0.0, platform='linux', out=lines.append)
        self.assertFalse(figures['ok'])
        self.assertTrue(lines[-1].startswith('LOAD_CHECK_SLOW: 2 calls at once waited up to '), lines[-1])

    def test_the_command_refuses_a_figure_the_gate_would_refuse(self):
        check, gate = self.load()
        with patch.object(check, 'load_gate', lambda _folder: gate), contextlib.redirect_stderr(io.StringIO()):
            for argv in (['--gate-folder', str(OPS), '--calls-at-once', '0'],
                         ['--gate-folder', str(OPS), '--calls-at-once', str(gate.MAX_CONCURRENT_CALLS + 1)],
                         ['--gate-folder', str(OPS), '--calls-at-once', '4', '--earlier-calls', '20001']):
                with self.subTest(argv=argv), self.assertRaises(SystemExit):
                    check.main(argv)


class ShapeTests(DayPartsTest):
    def test_part_names_and_the_closed_member(self):
        self.assertEqual(bridge.part_name(DAY, 1), 'team-ledger-2026-10-08.part-00001.json')
        self.assertEqual(bridge.part_name(DAY, 12345), 'team-ledger-2026-10-08.part-12345.json')
        with self.refused('LEDGER_DAY_INVALID'):
            bridge.part_name('../2026-10-08', 1)
        self.assertEqual(dict(bridge.closed_of({'entries': {}})), {
            'parts': 0, 'entries': 0, 'held_usd': '0', 'unbilled_releases': 0, 'booked_max': 0, 'booked_max_usd': '0',
            'vendor_cost_unreported': 0, 'by_model': {}, 'last_sha256': None})
        self.assertTrue(bridge.closed_valid(None))
        self.assertEqual(bridge.CLOSABLE_STATES, ('settled', 'released_unbilled', 'settled_reserved_max'))
        for state, closable in (('settled', True), ('released_unbilled', True), ('settled_reserved_max', True),
                                ('pending', False), ('uncertain', False)):
            self.assertIs(bridge.closable('id', {'state': state}, {}), closable, state)
        self.assertFalse(bridge.closable('id', {'state': 'settled'}, {'id': DAY}))
        self.assertFalse(bridge.closable('id', {'state': 'settled_reserved_max', 'reason': 'vendor_refused_request'}, {}))

    def test_one_process_keeps_the_closed_ids_of_three_days_per_gate(self):
        ids = bridge.ClosedIds()
        for day in ('2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08'):
            ids.keep('/gate-a', day, 0, None, set())
        ids.keep('/gate-b', '2026-10-05', 0, None, set())
        self.assertEqual([ids.known('/gate-a', day) for day in ('2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08')],
                         [False, True, True, True])
        self.assertTrue(ids.known('/gate-b', '2026-10-05'))


if __name__ == '__main__':
    unittest.main()
