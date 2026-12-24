"""The spending gate's own trial call after a halt where its vendor could not be reached, and what the gate says when it
turns a call away.

Offline only: temporary directories, fake dispatch functions, a fake clock. No private files, real keys, real ledgers, DNS or
upstream calls.
"""
import contextlib
import importlib.util
import io
import json
import random
import sys
import tempfile
import threading
import types
import unittest
from datetime import timedelta
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
ROOT = Path(__file__).resolve().parents[2]
import preview_budget_authority_anthropic_test as anthropic  # noqa: E402
import preview_budget_authority_nanogpt_test as nanogpt  # noqa: E402
import preview_budget_authority_openai_test as openai  # noqa: E402
import preview_budget_authority_perplexity_test as perplexity  # noqa: E402
from preview_budget_authority_fixture import (  # noqa: E402
    DEEPSEEK, HOST, KEY, MODEL, PEER, SCOPE, Gate, body, load_bridge, provider_response)

bridge = load_bridge()
SafetyError = bridge.helper.SafetyError
TRIAL = 'preview-trial:' + SCOPE + ':'
DAY = '2026-10-08'
API = 994


def no_network(*_args, **_kwargs):
    raise AssertionError('tests must never build the real HTTPS transport')


class Company:
    """A stand-in company: what it does with each call, and every request it received."""

    def __init__(self, module=bridge, says='down', reply=None):
        self.module, self.says, self.asked, self.reply = module, says, [], reply

    def __call__(self, sent, _key):
        value = json.loads(sent)
        self.asked.append(value)
        if self.says == 'down':
            raise self.module.helper.RequestNotSent('request_not_sent')
        if self.says == 'slow':
            raise TimeoutError('timed out')
        if self.says == 'busy':
            return 429, {'error': {'message': 'Model busy, retry later'}}
        if self.says == 'broken':
            return 500, {'error': {'message': 'inference failed'}}
        if self.says == 'refuses_key':
            return 401, {'error': {'message': 'bad key'}}
        if self.says == 'other_model':
            return 200, provider_response('0.00001', DEEPSEEK)
        return 200, self.reply(value) if self.reply else provider_response('0.00001', value['model'])


class TrialTest(unittest.TestCase):
    def setUp(self):
        self.gates = []
        self.out = io.StringIO()
        for guard in (patch.object(bridge.helper, 'HttpsTransport', no_network), contextlib.redirect_stdout(self.out)):
            guard.__enter__()
            self.addCleanup(guard.__exit__, None, None, None)

    def tearDown(self):
        for gate in self.gates:
            gate.close()

    def gate(self, **go_changes):
        gate = Gate(bridge, **go_changes)
        self.gates.append(gate)
        return gate.ready()

    def lines(self, event):
        return [json.loads(text) for text in self.out.getvalue().splitlines() if '"' + event + '"' in text]

    def never_reached(self, gate, count, says='down', prefix='u'):
        """`count` ordinary calls that the company answers as `says`, one after another, a second apart."""
        for number in range(count):
            later(gate, 1)
            with self.assertRaises(SafetyError):
                gate.call('%s-%d-%d' % (prefix, gate.clock().timestamp(), number), dispatch=Company(says=says))

    def never_reached_and_ask(self, gate, prefix='u'):
        """Four ordinary calls that never arrive, and the gate's own, which does not either: the gate halts."""
        self.never_reached(gate, 4, prefix=prefix)
        self.assertEqual(gate.own_call(Company()), 'not_reached')

    def shut(self, **go_changes):
        gate = self.gate(**go_changes)
        self.never_reached_and_ask(gate)
        self.assertEqual((gate.status()['state'], gate.status()['reason']), ('halted', 'provider_unreachable'))
        return gate


def later(gate, seconds):
    gate.clock.moment += timedelta(seconds=seconds)


def look(gate, company, module=bridge, key=KEY, **options):
    return module.run_trial(gate.private, gate.go_path, options.pop('slots', gate.slots), dispatch=company, key_loader=lambda _: key,
                            host=HOST, platform='linux', now=gate.clock, **options)


def edit(gate, **changes):
    path = gate.private / 'team-control.json'
    path.write_text(json.dumps({**gate.control(), **changes}))


class RhythmTests(TrialTest):
    def outage(self, gate, company, hours):
        """Looks every ten seconds, as serve does; the seconds since the halt at which the company was asked."""
        halted, asked = gate.clock(), []
        for _ in range(hours * 360):
            later(gate, 10)
            before = len(company.asked)
            look(gate, company)
            if len(company.asked) > before:
                asked.append(int((gate.clock() - halted).total_seconds()))
        return asked

    def test_the_gaps_are_two_four_and_eight_minutes_and_then_every_fifteen(self):
        gate, company = self.shut(), Company()
        self.assertEqual(self.outage(gate, company, 2), [120, 360, 840, 1740, 2640, 3540, 4440, 5340, 6240, 7140])
        status = gate.status()
        self.assertEqual((status['state'], status['trial']['asked'], status['trial']['last_result']), ('halted', 10, 'not_reached'))

    def test_the_watcher_reads_the_real_status_and_says_what_the_gate_does(self):
        spec = importlib.util.spec_from_file_location('gate_watch', ROOT / 'deploy/preview-gate/v2/gate_watch.py')
        watcher = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(watcher)
        folder = tempfile.TemporaryDirectory(prefix='gate-watch-real-')
        self.addCleanup(folder.cleanup)
        gate, sent = self.shut(), []

        def run(argv, **_kwargs):
            if argv[0] == watcher.SYSTEMCTL:
                sent.append(argv[-1][len('debateai-preview-notice@'):-len('.service')])
                return types.SimpleNamespace(returncode=0)
            return types.SimpleNamespace(returncode=0, stdout=json.dumps(gate.status()).encode())

        def minutes(count, company):
            for _ in range(count):
                watcher.watch(gate.private, Path(folder.name) / 'announced-halt.json', run, now=lambda: gate.clock().timestamp())
                for _ in range(6):
                    later(gate, 10)
                    look(gate, company)

        minutes(75, Company())
        self.assertEqual(sent, ['gate-halted-provider_unreachable_retrying', 'gate-reminder-1h_provider_unreachable_retrying'])
        minutes(20, Company(says='answers'))
        self.assertEqual((gate.status()['state'], len(sent)), ('active', 3))
        opened = gate.status()['self_reopens'][-1]['at']
        self.assertEqual(sent[2], 'gate-selfopened-' + opened[:10].replace('-', '_') + '_' + opened[11:16].replace(':', ''))

    def test_a_whole_day_of_outage_is_ninety_eight_trials_and_costs_nothing(self):
        moment, step, asked = 0, 0, 0
        while moment + bridge.trial_gap(step) <= 24 * 3600:
            moment, step, asked = moment + bridge.trial_gap(step), step + 1, asked + 1
        self.assertEqual(asked, 98)
        gate = self.shut()
        self.outage(gate, Company(), 1)
        self.assertEqual((gate.status()['today_spend_usd'], gate.status()['today_trials_usd']), ('0', '0'))

    def test_a_gate_that_shuts_again_within_the_hour_goes_on_from_the_gap_it_had_reached(self):
        gate, company = self.shut(), Company()
        for seconds in (120, 240, 480):
            later(gate, seconds)
            self.assertEqual(look(gate, company), 'not_reached')
        company.says = 'back'
        later(gate, 900)
        self.assertEqual(look(gate, company), 'answered')
        self.assertEqual(gate.status()['state'], 'active')
        self.never_reached_and_ask(gate, prefix='again')
        record = gate.control()['trial']
        self.assertEqual((record['step'], record['asked']), (4, 0))
        later(gate, 899)
        self.assertIsNone(look(gate, company))
        later(gate, 1)
        self.assertEqual(look(gate, company), 'answered')
        later(gate, bridge.TRIAL_FLAP_SECONDS)
        self.never_reached_and_ask(gate, prefix='much-later')
        self.assertEqual(gate.control()['trial']['step'], 0)  # An hour later it is a new outage.

    def test_a_clock_set_back_does_not_hold_the_next_trial_for_hours(self):
        gate = self.shut()
        gate.clock.moment -= timedelta(hours=3)
        self.assertEqual(look(gate, Company()), 'not_reached')


class ReopenTests(TrialTest):
    def test_the_company_comes_back_and_the_gate_opens_itself_with_a_fresh_count(self):
        gate, company = self.shut(), Company()
        halted_at = gate.status()['halted_at']
        with self.assertRaisesRegex(SafetyError, 'AUTHORITY_HALTED'):
            gate.call('meanwhile', dispatch=no_network)
        later(gate, 119)
        self.assertIsNone(look(gate, company))
        self.assertEqual(company.asked, [])
        later(gate, 1)
        self.assertEqual(look(gate, company), 'not_reached')
        self.assertEqual(gate.status()['state'], 'halted')
        company.says = 'back'
        later(gate, 240)
        self.assertEqual(look(gate, company), 'answered')
        status = gate.status()
        self.assertEqual((status['state'], status['reason'], status['unsent_streak'], status['trial']), ('active', None, 0, None))
        self.assertEqual(status['self_reopens'], [{'at': gate.clock().isoformat(), 'halted_at': halted_at, 'step': 2, 'asked': 2}])
        self.assertEqual(gate.control()['last_halt_reason'], 'provider_unreachable')
        self.assertEqual((status['today_web_reopens'], status['reopens']), (0, []))  # Not one of the page's three.
        [line] = self.lines('preview_provider_gate_reopened_itself')
        self.assertEqual((line['reason'], line['halted_at'], line['trials_asked']), ('provider_unreachable', halted_at, 2))
        self.assertIsNone(look(gate, company))
        self.never_reached(gate, 3, prefix='fresh')  # The count starts again.
        self.assertEqual((gate.status()['state'], gate.status()['unsent_streak']), ('active', 3))
        self.assertEqual(gate.call('after')['status'], 200)

    def test_what_the_trial_sends_is_the_fixed_probe_text_of_the_cheapest_enabled_model(self):
        gate, company = self.shut(enabled_models=[DEEPSEEK, MODEL]), Company(says='back')
        later(gate, 120)
        look(gate, company)
        [sent] = company.asked
        profile = bridge.helper.PROFILES['deepinfra']
        self.assertEqual(sent, profile.probe_body(profile.rows[MODEL]))
        self.assertEqual([message['content'] for message in sent['messages']], ['Reply exactly: OK'])
        self.assertLessEqual(sent['max_tokens'], bridge.TRIAL_OUTPUT_BOUND)

    def test_an_answer_that_is_no_normal_answer_leaves_the_gate_shut_and_counts_toward_nothing(self):
        for says, result in (('down', 'not_reached'), ('slow', 'charge_unknown'), ('busy', 'refused'), ('broken', 'charge_unknown')):
            with self.subTest(says=says):
                gate, company = self.shut(), Company(says=says)
                before = gate.status()
                for seconds in (120, 240, 480, 900, 900, 900, 900):
                    later(gate, seconds)
                    self.assertEqual(look(gate, company), result)
                status = gate.status()
                self.assertEqual((status['trial']['last_result'], status['trial']['asked'], status['today_trials']), (result, 7, 8))
                for name in ('state', 'reason', 'halted_at', 'halts', 'unsent_streak', 'today_posts', 'today_by_model', 'cooling',
                             'today_unbilled_releases', 'today_booked_max', 'today_booked_max_usd', 'today_refused_or_lost',
                             'undelivered_streak', 'today_uncertain', 'in_flight'):
                    self.assertEqual(status[name], before[name], name)
                company.says = 'back'
                later(gate, 900)
                self.assertEqual(look(gate, company), 'answered')

    def test_an_answer_that_would_shut_an_open_gate_becomes_the_halt_and_ends_the_trials(self):
        for says, reason in (('other_model', 'provider_error_or_model_identity'), ('refuses_key', 'uncertain_charge')):
            with self.subTest(says=says):
                gate, company = self.shut(), Company(says=says)
                later(gate, 120)
                self.assertEqual(look(gate, company), 'odd_answer')
                status = gate.status()
                self.assertEqual((status['state'], status['reason'], status['halted_at'], status['trial']),
                                 ('halted', reason, gate.clock().isoformat(), None))
                company.says = 'back'
                later(gate, 86400)
                self.assertIsNone(look(gate, company))
                self.assertEqual(len(company.asked), 1)


class MoneyTests(TrialTest):
    def test_the_trial_is_marked_and_only_the_money_counts(self):
        gate = self.gate()
        gate.call('op-1', charge='0.01')
        self.never_reached_and_ask(gate)
        before = gate.status()
        later(gate, 120)
        self.assertEqual(look(gate, Company(says='back')), 'answered')
        [(entry_id, entry)] = [item for item in gate.day(DAY)['entries'].items() if item[1].get('trial')]
        self.assertTrue(entry_id.startswith(TRIAL))
        self.assertEqual((entry['state'], entry['held_usd'], entry['peer_uid'], entry['trial_of']),
                         ('settled', '0.00001', 0, before['halted_at']))
        self.assertLess(Decimal(entry['reserved_usd']), Decimal('0.001'))
        status = gate.status()
        self.assertEqual((status['today_trials'], status['today_trials_usd']), (2, '0.00001'))
        self.assertEqual(Decimal(status['today_spend_usd']) - Decimal(before['today_spend_usd']), Decimal('0.00001'))
        for name in ('today_posts', 'today_by_model', 'today_closed_parts', 'undelivered_streak'):
            self.assertEqual(status[name], before[name], name)
        self.assertEqual([line['status'] for line in self.lines('preview_provider_trial_call')], ['not_sent', 'settled'])
        self.assertFalse([line for line in self.lines('preview_provider_paid_post') if 'trial' in line['operation_id']])

    def test_a_trial_is_never_moved_into_a_closed_part(self):
        self.assertFalse(bridge.closable('x', {'state': 'settled', 'trial': True}, {}))
        self.assertTrue(bridge.closable('x', {'state': 'settled'}, {}))

    def test_a_pot_without_room_sends_nothing(self):
        gate, company = self.shut(), Company(says='back')
        real = bridge.day_spend
        later(gate, 120)
        with patch.object(bridge, 'day_spend', lambda ledger: real(ledger) + Decimal('5.4999')):
            self.assertEqual(look(gate, company), 'no_room')
        self.assertEqual((company.asked, gate.status()['trial']['last_result'], gate.status()['trial']['asked']), ([], 'no_room', 0))
        later(gate, 239)
        self.assertIsNone(look(gate, company))
        later(gate, 1)
        self.assertEqual(look(gate, company), 'answered')

    def test_every_company_s_gate_can_send_its_trial_and_opens_on_its_answer(self):
        kinds = ((anthropic.bridge, {'provider': 'anthropic', 'enabled_models': [anthropic.HAIKU]}, anthropic.KEY,
                  lambda _sent: anthropic.message(input_tokens=20, output_tokens=5)),
                 (perplexity.bridge, {'provider': 'perplexity', 'enabled_models': [perplexity.SEARCH]}, perplexity.KEY,
                  lambda _sent: perplexity.answer()),
                 (nanogpt.bridge, {'provider': 'nanogpt', 'enabled_models': [nanogpt.LUNA]}, nanogpt.KEY,
                  lambda _sent: nanogpt.reply(20, 5)),
                 (openai.bridge, {'provider': 'openai', 'enabled_models': [openai.LUNA]}, openai.KEY,
                  lambda _sent: openai.reply(20, 5)))
        for module, go, key, reply in kinds:
            with self.subTest(provider=go['provider']):
                gate = Gate(module, **go).ready()
                self.gates.append(gate)
                with module.TeamStore(gate.private) as store:  # The halt itself, as five unsent calls leave it.
                    control, moment = store.control(), gate.clock()
                    control.update(unsent_streak=5, unsent_counted_at=moment.isoformat(),
                                   unreached={'streak': 5, 'at': moment.isoformat()})
                    module._halt(control, 'provider_unreachable', moment)
                    module.start_trials(control, moment)
                    store.save_control(control)
                later(gate, 120)
                company = Company(module, 'back', reply)
                self.assertEqual(look(gate, company, module, key), 'answered')
                self.assertEqual((gate.status()['state'], len(company.asked)), ('active', 1))


class HoldBackTests(TrialTest):
    def at_count(self, count, **go_changes):
        gate = self.gate(**{'max_concurrent_calls': 32, **go_changes})
        self.never_reached(gate, count)
        self.assertEqual(gate.status()['unsent_streak'], count)
        later(gate, 1)
        return gate

    def together(self, gate, count, company):
        """`count` callers that all read the gate's count at the same instant and send together, each on its own thread: what
        each got, and how many reached the company at once."""
        read, out, most, results = threading.Barrier(count), [0], [0], []
        lock, decided, all_decided = threading.Lock(), threading.Semaphore(0), threading.Event()

        def dispatch(sent, key):
            with lock:
                out[0] += 1
                most[0] = max(most[0], out[0])
            decided.release()
            all_decided.wait(20)  # Every caller is out or was refused before any of them fails.
            try:
                return company(sent, key)
            finally:
                with lock:
                    out[0] -= 1

        def caller(number):
            streak = gate.status()['unsent_streak']
            read.wait(20)
            try:
                gate.call('t-%d-%d' % (gate.clock().timestamp(), number), dispatch=dispatch)
                results.append((streak, 'answered', None))
            except SafetyError as error:
                results.append((streak, str(error), bridge.turned_away_of(error)))
                if str(error) != 'PROVIDER_NOT_REACHED':
                    decided.release()
        threads = [threading.Thread(target=caller, args=(number,)) for number in range(count)]
        for thread in threads:
            thread.start()
        for _ in range(count):
            self.assertTrue(decided.acquire(timeout=20))
        later(gate, 1)
        all_decided.set()
        for thread in threads:
            thread.join(20)
        return results, most[0]

    def test_callers_that_read_the_same_count_at_the_same_instant_never_shut_the_gate(self):
        for callers in (2, 5, 20):
            for count in range(5):
                with self.subTest(callers=callers, count=count):
                    gate = self.at_count(count)
                    results, most = self.together(gate, callers, Company())
                    self.assertEqual({streak for streak, _code, _why in results}, {count})
                    allowed = {3: 1, 4: 0}.get(count, callers)
                    self.assertEqual(most, allowed)
                    held = [(code, why) for _streak, code, why in results if code != 'PROVIDER_NOT_REACHED']
                    self.assertEqual(held, [('CONCURRENCY_LIMIT_REACHED', 'company_not_reached')] * (callers - allowed))
                    status = gate.status()
                    self.assertEqual((status['state'], status['unsent_streak'], status['halts']), ('active', min(count + 1, 4), []))

    def test_callers_that_keep_sending_through_a_whole_outage_never_shut_it(self):
        gate = self.gate(max_concurrent_calls=32)
        for _ in range(30):  # No call of the gate's own here: its server makes that one.
            self.together(gate, 5, Company())
            later(gate, 60)
        self.assertEqual((gate.status()['state'], gate.status()['unsent_streak'], gate.status()['halts']), ('active', 4, []))

    def test_a_healthy_gate_keeps_all_its_places_and_its_own_limit_stands(self):
        gate = self.at_count(0)
        self.assertEqual(self.together(gate, 32, Company(says='back'))[1], 32)
        gate = self.at_count(2, max_concurrent_calls=2)
        for _ in range(2):
            self.assertTrue(gate.slots.acquire(0))
        with self.assertRaises(SafetyError) as caught:
            gate.call('full', dispatch=no_network, slot_wait=0)
        self.assertEqual(bridge.turned_away_of(caught.exception), 'all_places_taken')

    def test_at_three_a_call_that_was_out_before_the_last_failure_does_not_hold_the_next_one(self):
        gate = self.gate()
        inner = []

        def long_call(sent, _key):
            later(gate, 1)
            self.never_reached(gate, 3)
            gate.call('next', dispatch=Company(says='slow') if inner else Company(says='back'))
            inner.append(gate.status()['unsent_streak'])
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        gate.call('long', dispatch=long_call)
        self.assertEqual(inner, [0])

    def test_no_call_of_a_caller_brings_the_count_to_five_even_when_the_clock_is_set_back(self):
        gate = self.gate(max_concurrent_calls=32)
        outs = []

        def nested(number):
            def dispatch(_sent, _key):
                if number < 12:
                    with self.assertRaisesRegex(SafetyError, 'PROVIDER_NOT_REACHED'):
                        gate.call('n-%d' % number, dispatch=nested(number + 1))
                else:
                    gate.clock.moment -= timedelta(hours=1)
                outs.append(number)
                raise bridge.helper.RequestNotSent('request_not_sent')
            return dispatch
        with self.assertRaises(SafetyError):
            gate.call('n-first', dispatch=nested(1))
        self.assertEqual((len(outs), gate.status()['state'], gate.status()['unsent_streak']), (12, 'active', 4))

    def test_the_gate_s_own_call_thirty_seconds_after_the_fourth_failure_settles_it(self):
        gate, company = self.at_count(4), Company(says='back')
        self.assertTrue(gate.status()['holding_back'])
        self.assertIsNone(gate.own_call(company, after=28))
        self.assertEqual(gate.own_call(company, after=1), 'answered')
        status = gate.status()
        self.assertEqual((status['state'], status['unsent_streak'], status['holding_back'], status['self_reopens'], status['today_posts']),
                         ('active', 0, False, [], 0))
        self.assertEqual(gate.call('after')['status'], 200)
        gate = self.at_count(4)
        self.assertEqual(gate.own_call(Company()), 'not_reached')
        status = gate.status()
        self.assertEqual((status['state'], status['reason'], status['unsent_streak'], len(status['halts'])),
                         ('halted', 'provider_unreachable', 5, 1))
        self.assertEqual((status['trial']['asked'], status['trial']['next_at']), (0, (gate.clock() + timedelta(seconds=120)).isoformat()))

    def test_a_busy_company_or_one_that_never_answers_was_reached_so_calls_go_again(self):
        for says, result in (('busy', 'refused'), ('slow', 'charge_unknown')):
            with self.subTest(says=says):
                gate = self.at_count(4)
                self.assertEqual(gate.own_call(Company(says=says)), result)
                self.assertEqual((gate.status()['state'], gate.status()['unsent_streak'], gate.status()['cooling'],
                                  gate.status()['holding_back']), ('active', 0, {}, False))
                self.assertEqual(gate.call('after')['status'], 200)

    def test_a_company_that_takes_every_call_and_never_answers_halts_nothing_until_the_day_s_money_ends_it(self):
        gate, company, answers = self.gate(daily_budget_usd='0.20', max_concurrent_calls=1), Company(says='slow'), []
        self.never_reached(gate, 4)
        self.assertEqual(gate.own_call(company), 'charge_unknown')
        while not answers or answers[-1] == 'PROVIDER_CHARGE_BOOKED_MAX':
            later(gate, 60)
            with self.assertRaises(SafetyError) as error:
                gate.call('slow-%d' % len(answers), dispatch=company)
            answers.append(str(error.exception))
        status = gate.status()
        self.assertGreater(len(answers), 5)
        self.assertEqual(answers[-1], 'TEAM_DAILY_BUDGET_REACHED')
        self.assertEqual((status['state'], status['unsent_streak'], status['today_refused_or_lost'], status['holding_back']),
                         ('active', 0, 0, False))
        self.assertEqual(status['today_booked_max'], len(answers) - 1)  # The halt watcher's notice follows this number.
        self.assertGreater(Decimal(status['today_booked_max_usd']), Decimal('0.15'))

    def test_the_journal_s_count_of_unbilled_answers_leaves_the_gate_s_own_call_out(self):
        gate = self.at_count(3)
        with self.assertRaises(SafetyError):
            gate.call('busy', dispatch=Company(says='busy'))
        self.never_reached(gate, 1)
        self.assertEqual(gate.own_call(Company(says='busy')), 'refused')
        self.assertEqual([line['unbilled_releases_today'] for line in self.lines('unbilled_releases_today')], [1, 1])
        self.assertEqual(gate.status()['today_unbilled_releases'], 1)

    def test_a_late_result_of_the_gate_s_own_call_says_nothing_of_a_newer_count(self):
        for says, result in (('back', 'answered'), ('down', 'not_reached')):
            with self.subTest(says=says):
                gate, own = self.gate(max_concurrent_calls=32), []

                def old_call(sent, _key):
                    self.never_reached(gate, 4)

                    def late(own_sent, own_key):
                        sent_out.set()
                        end.wait(10)
                        return Company(says=says)(own_sent, own_key)
                    thread = threading.Thread(target=lambda: own.append(gate.own_call(late)))
                    thread.start()
                    threads.append(thread)
                    self.assertTrue(sent_out.wait(10))
                    return 200, provider_response('0.00001', json.loads(sent)['model'])
                sent_out, end, threads = threading.Event(), threading.Event(), []
                gate.call('old', dispatch=old_call)  # Answered while the gate's own call is out: a new count begins.
                self.never_reached(gate, 4, prefix='newer')
                end.set()
                threads[0].join(10)
                self.assertEqual(own, [result])
                self.assertEqual((gate.status()['state'], gate.status()['unsent_streak']), ('active', 4))

    def test_a_day_without_room_for_the_gate_s_own_call_asks_less_and_less_often(self):
        gate, company = self.at_count(4), Company(says='back')
        # The day's money is used up, so the call has no room and nothing is sent.
        no_room = patch.object(gate.bridge, 'day_spend', lambda _ledger: Decimal('1000000'))
        no_room.start()
        self.addCleanup(no_room.stop)
        asked = []
        for second in range(1, 3000):
            before = gate.control().get('check')
            gate.own_call(company, after=1)
            if gate.control().get('check') != before:
                asked.append(second)
        self.assertEqual(company.asked, [])
        self.assertEqual(asked, [29, 89, 209, 449, 929, 1829, 2729])
        self.assertEqual((gate.status()['state'], gate.status()['unsent_streak']), ('active', 4))

    def test_a_stop_while_calls_are_held_back_ends_the_gate_s_own_call_too(self):
        gate, company = self.at_count(4), Company()
        bridge.stop_authority(gate.private, now=gate.clock)
        for _ in range(4):
            self.assertIsNone(gate.own_call(company, after=3600))
        self.assertEqual((company.asked, gate.status()['reason']), ([], 'operator_stop'))
        gate = self.at_count(4)

        def stopped_meanwhile(_sent, _key):
            bridge.stop_authority(gate.private, now=gate.clock)
            raise bridge.helper.RequestNotSent('request_not_sent')
        self.assertEqual(gate.own_call(stopped_meanwhile), 'not_reached')
        self.assertEqual((gate.status()['reason'], gate.status()['unsent_streak'], gate.status()['trial']), ('operator_stop', 4, None))
        self.assertIsNone(gate.own_call(company, after=3600))

    def test_an_answer_of_an_older_call_while_the_gate_s_own_is_out_makes_that_one_count_nothing(self):
        gate = self.gate()

        def old_call(sent, _key):
            later(gate, 1)
            self.never_reached(gate, 4)

            def own(_sent, _own_key):
                answered.set()
                done.wait(10)
                raise bridge.helper.RequestNotSent('request_not_sent')
            thread.append(threading.Thread(target=lambda: gate.own_call(own)))
            thread[0].start()
            self.assertTrue(answered.wait(10))
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        answered, done, thread = threading.Event(), threading.Event(), []
        gate.call('old', dispatch=old_call)
        self.assertEqual(gate.status()['unsent_streak'], 0)
        done.set()
        thread[0].join(10)
        self.assertEqual((gate.status()['state'], gate.status()['unsent_streak']), ('active', 0))

    def test_a_restart_keeps_the_count_and_the_time_of_the_next_call(self):
        gate = self.at_count(4)

        class Died(BaseException):
            pass

        def dies(*_args, **_options):
            raise Died()
        with patch.object(gate.bridge, 'settle_or_halt', dies), self.assertRaises(Died):
            gate.own_call(Company(says='back'))
        bridge.recover_interrupted(gate.private, now=gate.clock)
        self.assertEqual(gate.status()['unsent_streak'], 4)
        company = Company()
        self.assertIsNone(gate.own_call(company, after=59, slots=bridge.CallSlots(32)))
        self.assertEqual(gate.own_call(company, after=1, slots=bridge.CallSlots(32)), 'not_reached')
        self.assertEqual(gate.status()['state'], 'halted')


class ClearingTests(TrialTest):
    """The gate's own small call at a count of one to three."""

    def counting(self, count, **go_changes):
        gate = self.gate(**{'max_concurrent_calls': 32, **go_changes})
        self.never_reached(gate, count)
        self.assertEqual(gate.status()['unsent_streak'], count)
        return gate

    def said(self, gate):
        return bridge.StateAnswers(gate.private, gate.go_path, gate.slots, now=gate.clock, host=HOST, platform='linux')(
            {'scope_id': SCOPE, 'details': True}, PEER)['trials']

    def test_a_minute_after_the_last_failure_an_answer_clears_every_count_below_four(self):
        for count in (1, 2, 3):
            with self.subTest(count=count):
                gate, company = self.counting(count), Company(says='back')
                self.assertIsNone(gate.own_call(company, after=59))
                self.assertEqual(gate.own_call(company, after=1), 'answered')
                status = gate.status()
                self.assertEqual((status['state'], status['unsent_streak'], status['halts'], status['today_posts'], status['in_flight'], status['today_trials']),
                                 ('active', 0, [], 0, 0, 1))
                self.assertIsNone(gate.own_call(company, after=3600))  # Nothing is counted: nothing is asked.
                self.assertEqual(len(company.asked), 1)

    def test_a_whole_day_away_is_two_hundred_eighty_nine_calls_and_changes_neither_the_count_nor_its_time(self):
        gate, company, asked = self.counting(2), Company(), []
        failed = self.said(gate)['last_failed_at']
        for second in range(30, 86401, 30):
            before = len(company.asked)
            self.assertIn(gate.own_call(company, after=30), (None, 'not_reached'))
            if len(company.asked) > before:
                asked.append(second)
        self.assertEqual((asked[:6], len(asked)), ([60, 180, 420, 720, 1020, 1320], 289))
        status, said = gate.status(), self.said(gate)
        self.assertEqual((status['state'], status['unsent_streak'], status['halts'], status['today_posts']), ('active', 2, [], 0))
        self.assertEqual((said['last_failed_at'], said['last_result'], said['last_answered_at']), (failed, 'not_reached', None))
        self.assertEqual(gate.own_call(Company(says='back'), after=300), 'answered')
        self.assertEqual(gate.status()['unsent_streak'], 0)

    def test_a_busy_company_or_one_that_never_answers_leaves_the_count(self):
        for says, result in (('busy', 'refused'), ('slow', 'charge_unknown')):
            with self.subTest(says=says):
                gate = self.counting(3)
                self.assertEqual(gate.own_call(Company(says=says), after=60), result)
                status = gate.status()
                self.assertEqual((status['state'], status['unsent_streak'], status['cooling'], status['today_booked_max'], status['today_unbilled_releases']),
                                 ('active', 3, {}, 0, 0))
                self.assertEqual(self.said(gate)['last_result'], result)

    def test_an_answer_the_gate_cannot_take_halts_nothing_and_ends_these_calls_until_a_caller_s_call(self):
        dear = provider_response('0.50')
        unpriced = {name: value for name, value in provider_response('0.00001').items() if name != 'usage'}
        for says, reply in (('refuses_key', None), ('other_model', None), ('back', lambda _sent: dear), ('back', lambda _sent: unpriced)):
            with self.subTest(says=says, reply=reply):
                gate, company = self.counting(1), Company(says=says, reply=reply)
                gate.own_call(company, after=60)
                status = gate.status()
                self.assertEqual((status['state'], status['reason'], status['halts'], status['unsent_streak'], status['today_uncertain'], status['in_flight']),
                                 ('active', None, [], 1, 0, 0))
                self.assertGreater(Decimal(status['today_trials_usd']), 0)
                self.assertIsNone(gate.own_call(company, after=7200) if self.said(gate)['last_result'] == 'odd_answer' else None)
                self.assertEqual(len(company.asked), 1)
                self.assertIsNone(self.said(gate)['last_answered_at'])
                bridge.recover_interrupted(gate.private, now=gate.clock)  # A restart finds nothing left open either.
                self.assertEqual(gate.status()['state'], 'active')
                if says == 'refuses_key':
                    with self.assertRaises(SafetyError):
                        gate.call('next', dispatch=company)
                    self.assertEqual(gate.status()['state'], 'halted')  # The site's own call says it aloud.

    def test_an_odd_answer_that_uses_the_day_up_halts_nothing_and_the_next_call_finds_no_money(self):
        gate = self.counting(1, daily_budget_usd='0.20', max_concurrent_calls=1)
        gate.own_call(Company(says='back', reply=lambda _sent: provider_response('0.50')), after=60)
        self.assertEqual((gate.status()['state'], gate.status()['today_trials_usd']), ('active', '0.50'))
        with self.assertRaisesRegex(SafetyError, 'TEAM_DAILY_BUDGET_REACHED'):
            gate.call('next')

    def test_none_is_sent_while_a_call_of_a_caller_is_out(self):
        gate, company = self.counting(1), Company(says='back')

        def out(sent, _key):
            self.assertIsNone(gate.own_call(company, after=600))
            self.assertIsNone(gate.own_call(company, after=600))
            raise bridge.helper.RequestNotSent('request_not_sent')
        with self.assertRaises(SafetyError):
            gate.call('long', dispatch=out)
        self.assertEqual((company.asked, gate.status()['unsent_streak']), ([], 2))
        self.assertIsNone(gate.own_call(company, after=59))  # A new failure starts the wait again.
        self.assertEqual(gate.own_call(company, after=1), 'answered')

    def test_a_caller_s_call_does_not_wait_for_one_that_is_out_and_a_late_answer_clears_no_newer_count(self):
        for says in ('back', 'down', 'slow', 'refuses_key'):
            for start, ends, count in ((3, 'down', 4), (3, 'back', 0), (1, 'down', 2)):
                with self.subTest(own=says, caller=ends, start=start):
                    gate = self.counting(start)

                    def own(sent, key):
                        later(gate, 1)
                        try:
                            gate.call('beside', dispatch=Company(says=ends))
                        except SafetyError as error:
                            self.assertEqual(str(error), 'PROVIDER_NOT_REACHED')
                        return Company(says=says)(sent, key)
                    gate.own_call(own, after=60)
                    status = gate.status()
                    self.assertEqual((status['state'], status['halts'], status['unsent_streak']), ('active', [], count))

    def test_none_is_sent_after_a_stop_a_halt_a_changed_go_an_ended_window_or_by_a_stopping_server(self):
        def halted(reason):
            return lambda gate: bridge.halt(gate.private, reason, now=gate.clock)
        for name, change in {'stop': lambda gate: bridge.stop_authority(gate.private, now=gate.clock), 'money': halted('uncertain_charge'),
                             'key': halted('provider_key_refused'), 'unreachable, no record': halted('provider_unreachable'),
                             'go': lambda gate: gate.go_path.write_text(gate.go_path.read_text() + ' '), 'stopping': lambda gate: gate.slots.trip(),
                             'window': lambda gate: later(gate, 40 * 86400)}.items():
            with self.subTest(name=name):
                gate, company = self.counting(3), Company(says='back')
                change(gate)
                for _ in range(4):
                    self.assertIsNone(gate.own_call(company, after=600))
                self.assertEqual(company.asked, [])
                self.assertIsNone(self.said(gate)['next_at'])

    def test_a_stop_while_one_is_out_wins(self):
        gate = self.counting(2)

        def answered_after_a_stop(sent, _key):
            bridge.stop_authority(gate.private, now=gate.clock)
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        self.assertEqual(gate.own_call(answered_after_a_stop, after=60), 'answered')
        self.assertEqual((gate.status()['state'], gate.status()['reason']), ('halted', 'operator_stop'))

    def test_a_day_without_room_sends_none_and_a_clock_set_back_does_not_hold_one_for_hours(self):
        gate, company = self.counting(1), Company(says='back')
        with patch.object(bridge, 'day_spend', lambda _ledger: Decimal('5.50')):
            self.assertEqual(gate.own_call(company, after=60), 'no_room')
            self.assertIsNone(gate.own_call(company, after=119))
        self.assertEqual((company.asked, self.said(gate)['last_result']), ([], 'no_room'))
        later(gate, -7200)
        self.assertEqual(gate.own_call(company, after=0), 'answered')

    def test_what_the_gate_says_of_it_outlives_a_restart(self):
        gate = self.gate()
        gate.call('answered')
        answered = gate.clock().isoformat()
        self.assertEqual({name: self.said(gate)[name] for name in ('next_at', 'last_result', 'last_failed_at', 'last_answered_at', 'clears_from')},
                         {'next_at': None, 'last_result': None, 'last_failed_at': None, 'last_answered_at': answered, 'clears_from': 1})
        self.never_reached(gate, 1)
        failed = gate.clock()
        said = self.said(gate)
        self.assertEqual((said['last_failed_at'], said['next_at'], said['waiting']), (failed.isoformat(), (failed + timedelta(seconds=60)).isoformat(), False))
        gate.own_call(Company(), after=60)
        bridge.recover_interrupted(gate.private, now=gate.clock)
        gate.slots = bridge.CallSlots(gate.go['max_concurrent_calls'])
        said = self.said(gate)
        self.assertEqual((said['last_result'], said['last_at'], said['next_at'], said['last_failed_at'], said['last_answered_at']),
                         ('not_reached', gate.clock().isoformat(), (gate.clock() + timedelta(seconds=120)).isoformat(), failed.isoformat(), answered))

        def back(sent, key):
            self.assertEqual(self.said(gate)['last_result'], 'not_reached')  # While the next one is out, what the last one found.
            return Company(says='back')(sent, key)
        gate.own_call(back, after=120)
        said = self.said(gate)
        self.assertEqual((said['last_answered_at'], said['last_failed_at'], said['next_at'], said['last_result']), (gate.clock().isoformat(), None, None, None))

    def test_a_gate_that_opened_itself_counts_no_failure_any_more(self):
        gate = self.shut()
        later(gate, 120)
        self.assertEqual(look(gate, Company(says='back')), 'answered')
        said = self.said(gate)
        self.assertEqual((gate.status()['unsent_streak'], said['last_failed_at'], said['last_answered_at'], said['next_at']),
                         (0, None, gate.clock().isoformat(), None))

    def test_a_process_that_dies_with_one_out_counts_nothing_and_the_next_one_waits_its_turn(self):
        gate = self.counting(2)

        class Died(BaseException):
            pass

        def dies(*_args, **_options):
            raise Died()
        with patch.object(gate.bridge, 'settle_or_halt', dies), self.assertRaises(Died):
            gate.own_call(Company(says='back'), after=60)
        bridge.recover_interrupted(gate.private, now=gate.clock)
        status = gate.status()
        self.assertEqual((status['state'], status['unsent_streak'], status['today_refused_or_lost']), ('active', 2, 0))
        slots = bridge.CallSlots(32)
        self.assertIsNone(gate.own_call(Company(says='back'), after=119, slots=slots))
        self.assertEqual(gate.own_call(Company(says='back'), after=1, slots=slots), 'answered')

    def test_the_state_file_is_read_both_ways(self):
        """The program before these calls wrote a 'check' of three members and no time of an answer; it takes one with more for none."""
        gate = self.counting(2)
        gate.own_call(Company(), after=60)
        control = gate.control()
        edit(gate, check={name: control['check'][name] for name in ('counted_at', 'step', 'next_at')})
        self.assertEqual(self.said(gate)['last_result'], None)
        self.assertEqual(gate.own_call(Company(says='back'), after=0), 'answered')

    def test_in_any_order_with_callers_and_restarts_only_the_call_at_four_ever_halts(self):
        clearing = 0
        for seed, callers, steps in ((1, 2, 250), (2, 5, 120), (3, 20, 120), (4, 200, 40)):
            with self.subTest(callers=callers):
                chance, gate = random.Random(seed), self.gate(max_concurrent_calls=32)
                for step in range(steps):
                    says = chance.choice(('down', 'down', 'back', 'busy', 'slow'))
                    later(gate, chance.choice((1, 30, 60, 120, 300)))
                    before = gate.status()
                    if before['state'] == 'halted':
                        self.assertEqual((before['reason'], before['unsent_streak']), ('provider_unreachable', 5))
                        gate.activate()
                        continue
                    what = chance.choice(('own', 'own', 'callers', 'restart'))
                    if what == 'own':
                        odd = before['unsent_streak'] < 4 and chance.random() < 0.2
                        result = gate.own_call(Company(says='refuses_key' if odd else says), after=0)
                        after = gate.status()
                        if before['unsent_streak'] < 4:
                            self.assertEqual((after['state'], len(after['halts'])), ('active', len(before['halts'])))
                            self.assertEqual(after['unsent_streak'], 0 if result == 'answered' else before['unsent_streak'])
                            clearing += result is not None
                    elif what == 'callers':
                        for number in range(chance.randint(1, callers)):
                            with contextlib.suppress(SafetyError):
                                gate.call('s%d-%d' % (step, number), dispatch=Company(says=says if says != 'slow' else 'down'))
                        self.assertEqual(gate.status()['state'], 'active')
                    else:
                        bridge.recover_interrupted(gate.private, now=gate.clock)
                        self.assertEqual(gate.status()['unsent_streak'], before['unsent_streak'])
        self.assertGreater(clearing, 20)

    def test_callers_together_beside_the_gate_s_own_call_never_halt_it(self):
        together = HoldBackTests.together
        for count in (2, 5, 20, 200):
            for streak in (1, 2, 3):
                with self.subTest(callers=count, streak=streak):
                    gate = self.counting(streak, max_concurrent_calls=32)

                    def own(sent, key):
                        together(self, gate, min(count, 32), Company())
                        return Company()(sent, key)
                    self.assertEqual(gate.own_call(own, after=60), 'not_reached')
                    for _ in range(count // 32):
                        together(self, gate, 32, Company())
                    status = gate.status()
                    self.assertEqual((status['state'], status['halts']), ('active', []))
                    self.assertLessEqual(status['unsent_streak'], 4)


class NeverTests(TrialTest):
    def never(self, gate):
        company = Company(says='back')
        for _ in range(4):
            later(gate, 3600)
            self.assertIsNone(look(gate, company))
        self.assertEqual((company.asked, gate.status()['state']), ([], 'halted'))

    def test_every_other_reason_stays_shut(self):
        for reason in ('operator_stop', 'uncertain_charge', 'charge_overrun', 'provider_no_credit', 'provider_key_refused',
                       'provider_error_or_model_identity', 'refused_or_lost_calls_limit', 'ipc_or_delivery_failure',
                       'vendor_cost_unreported'):
            with self.subTest(reason=reason):
                gate = self.gate()
                self.never_reached(gate, 4)
                bridge.halt(gate.private, reason, now=gate.clock)
                self.never(gate)

    def test_the_owner_s_stop_after_the_halt_wins(self):
        gate = self.shut()
        later(gate, 30)
        bridge.stop_authority(gate.private, now=gate.clock)
        self.assertEqual(gate.status()['reason'], 'provider_unreachable')  # The first reason stands; the stop is in the history.
        self.assertIsNone(gate.status()['trial'])  # So nobody reads that this gate still tries by itself.
        self.never(gate)

    def test_status_shows_a_trial_only_while_the_gate_still_tries_by_itself(self):
        gate = self.shut()
        self.assertEqual(gate.status()['trial']['asked'], 0)
        bridge.halt(gate.private, 'uncertain_charge', now=gate.clock)
        self.assertIsNone(gate.status()['trial'])
        gate = self.shut()
        gate.clock.moment = bridge.datetime.fromisoformat(gate.status()['open_until_utc']) - timedelta(seconds=1)
        self.assertIsNotNone(gate.status()['trial'])
        later(gate, 1)
        self.assertIsNone(gate.status()['trial'])

    def test_a_stop_while_the_trial_is_out_wins(self):
        gate = self.shut()
        later(gate, 120)

        def answered_after_a_stop(sent, _key):
            bridge.stop_authority(gate.private, now=gate.clock)
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        look(gate, answered_after_a_stop)
        self.assertEqual((gate.status()['state'], gate.status()['self_reopens']), ('halted', []))
        self.never(gate)

    def test_a_halt_without_a_record_stays_shut(self):
        for name in ('trial', 'unreached'):
            with self.subTest(missing=name):
                gate = self.gate()
                self.never_reached(gate, 4)
                if name == 'unreached':  # Four failures counted by code that kept no such record.
                    control = gate.control()
                    del control['unreached']
                    (gate.private / 'team-control.json').write_text(json.dumps(control))
                self.assertEqual(gate.own_call(Company()), 'not_reached')
                if name == 'trial':
                    control = gate.control()
                    del control['trial']
                    (gate.private / 'team-control.json').write_text(json.dumps(control))
                self.assertIsNone(gate.status()['trial'])
                self.never(gate)

    def test_a_record_of_another_halt_is_not_this_one_s(self):
        gate = self.shut()
        old = gate.control()['trial']
        gate.activate()
        self.assertNotIn('trial', gate.control())
        later(gate, 60)
        bridge.halt(gate.private, 'provider_unreachable', now=gate.clock)  # As code that keeps no record would halt.
        edit(gate, trial=old)
        self.never(gate)

    def test_a_record_of_failures_that_names_an_older_count_starts_no_trials(self):
        gate = self.gate()
        self.never_reached(gate, 4)
        record = gate.control()['unreached']
        edit(gate, unreached={**record, 'at': (gate.clock() - timedelta(minutes=5)).isoformat()})
        self.assertEqual(gate.own_call(Company()), 'not_reached')
        self.assertEqual((gate.status()['reason'], gate.status()['trial']), ('provider_unreachable', None))
        self.never(gate)

    def test_a_late_answer_opens_no_newer_halt(self):
        gate = self.shut()
        later(gate, 120)

        def answered_for_an_older_halt(sent, _key):
            newer = (gate.clock() + timedelta(seconds=1)).isoformat()
            control = gate.control()
            edit(gate, halted_at=newer, trial={**control['trial'], 'halted_at': newer},
                 halts=control['halts'] + [{'reason': 'provider_unreachable', 'at': newer}])
            later(gate, 1)
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        self.assertEqual(look(gate, answered_for_an_older_halt), 'answered')
        status = gate.status()
        self.assertEqual((status['state'], status['self_reopens'], status['trial']['last_result']), ('halted', [], None))
        later(gate, 240)
        self.assertEqual(look(gate, Company(says='back')), 'answered')  # Its own next trial does.
        self.assertEqual(gate.status()['state'], 'active')

    def test_an_answered_error_among_the_five_waits_for_the_owner(self):
        gate = Gate(anthropic.bridge, provider='anthropic', enabled_models=[anthropic.HAIKU]).ready()
        self.gates.append(gate)
        module = anthropic.bridge
        for number in range(4):
            later(gate, 1)

            def answer(_sent, _key, number=number):
                if number == 2:
                    return 500, {'type': 'error', 'error': {'type': 'api_error', 'message': 'Internal server error'}}
                raise module.helper.RequestNotSent('request_not_sent')
            with self.assertRaises(module.helper.SafetyError):
                module.execute_request(gate.private, gate.go_path, anthropic.envelope(anthropic.request(), 'op-%d' % number),
                                       peer_uid=PEER, slots=gate.slots, dispatch=answer, key_loader=lambda _: anthropic.KEY,
                                       host=HOST, platform='linux', now=gate.clock, slot_wait=0.2)
        self.assertEqual(look(gate, Company(module), module, anthropic.KEY), None)
        self.assertEqual(gate.own_call(Company(module), key=anthropic.KEY), 'not_reached')
        self.assertEqual((gate.status()['reason'], gate.status()['trial']), ('provider_unreachable', None))
        self.never(gate)

    def test_a_day_whose_three_page_reopens_are_used_waits_for_the_owner(self):
        for used, offered in ((2, True), (3, False)):
            with self.subTest(used=used):
                gate = self.gate()
                edit(gate, web_reopens={'day': DAY, 'count': used})
                self.never_reached_and_ask(gate)
                self.assertEqual(gate.status()['trial'] is not None, offered)

    def test_a_changed_go_an_ended_window_and_a_stopping_server_send_nothing(self):
        gate, company = self.shut(), Company(says='back')
        later(gate, 120)
        text = gate.go_path.read_text()
        gate.go_path.write_text(text + ' ')
        self.assertIsNone(look(gate, company))
        gate.go_path.write_text(text)
        gate.slots.trip()
        self.assertIsNone(look(gate, company))
        gate.slots = bridge.CallSlots(gate.go['max_concurrent_calls'])
        later(gate, 8 * 86400)
        self.assertIsNone(look(gate, company))
        self.assertEqual(company.asked, [])

    def test_a_go_changed_while_the_trial_is_out_opens_nothing(self):
        gate = self.shut()
        later(gate, 120)

        def answered_after_a_change(sent, _key):
            gate.go_path.write_text(gate.go_path.read_text() + ' ')
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        self.assertEqual(look(gate, answered_after_a_change), 'answered')
        self.assertEqual((gate.status()['state'], gate.status()['self_reopens']), ('halted', []))


    def test_a_server_that_starts_to_stop_while_the_trial_is_out_opens_nothing(self):
        gate = self.shut()
        later(gate, 120)

        def answered_after_the_stop_began(sent, _key):
            gate.slots.trip()
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        self.assertEqual(look(gate, answered_after_the_stop_began), 'answered')
        self.assertEqual((gate.status()['state'], gate.status()['trial']['last_result']), ('halted', 'answered'))
        later(gate, 240)  # The next server opens it at its next trial.
        self.assertEqual(look(gate, Company(says='back'), slots=bridge.CallSlots(gate.go['max_concurrent_calls'])), 'answered')
        self.assertEqual(gate.status()['state'], 'active')


class OneTrialTests(TrialTest):
    def test_two_copies_that_look_at_once_send_one_trial(self):
        gate, company = self.shut(), Company(says='back')
        later(gate, 120)
        both, results, other_done = threading.Barrier(2), [], threading.Event()

        def slowly(sent, key):
            answer = company(sent, key)
            other_done.wait(5)  # The gate is still halted while the other copy asks for its trial.
            return answer
        real = bridge.reserve_trial

        def together(*args):
            both.wait(10)
            return real(*args)

        def copy():
            results.append(look(gate, slowly, slots=bridge.CallSlots(gate.go['max_concurrent_calls'])))
            other_done.set()
        with patch.object(bridge, 'reserve_trial', together):
            threads = [threading.Thread(target=copy) for _ in range(2)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(20)
        self.assertEqual((len(company.asked), sorted(results, key=str)), (1, [None, 'answered']))
        self.assertEqual((gate.status()['state'], gate.status()['today_trials']), ('active', 2))

    def test_no_second_trial_while_one_is_out(self):
        gate = self.shut()
        later(gate, 120)
        second = Company(says='back')

        def out(sent, _key):
            later(gate, 3600)
            self.assertIsNone(look(gate, second))
            self.assertEqual((gate.status()['trial_in_flight'], gate.status()['in_flight']), (True, 0))
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        self.assertEqual(look(gate, out), 'answered')
        self.assertEqual(second.asked, [])

    def test_a_process_that_dies_with_its_trial_out_counts_nothing_and_sends_the_next_one_only_when_due(self):
        gate, company = self.shut(), Company(says='back')
        before = gate.status()
        later(gate, 120)

        class Died(BaseException):
            pass

        def dies(*_args, **_kwargs):
            raise Died()
        with patch.object(bridge, 'settle_or_halt', dies), self.assertRaises(Died):
            look(gate, company)
        self.assertTrue(gate.status()['trial_in_flight'])
        self.assertEqual(bridge.recover_interrupted(gate.private, now=gate.clock)['interrupted'], 1)
        status = gate.status()
        for name in ('state', 'reason', 'halted_at', 'halts', 'today_refused_or_lost', 'today_booked_max', 'undelivered_streak',
                     'today_posts', 'unsent_streak'):
            self.assertEqual(status[name], before[name], name)
        [entry] = [entry for entry in gate.day(DAY)['entries'].values() if entry.get('trial')]
        self.assertEqual((entry['state'], entry['held_usd']), ('settled_reserved_max', entry['reserved_usd']))
        self.assertFalse(status['trial_in_flight'])
        self.assertIsNone(look(gate, company))  # Restarted ten times or once: the next one waits its gap.
        later(gate, 240)
        self.assertEqual(look(gate, company), 'answered')
        self.assertEqual(gate.status()['state'], 'active')

    def test_a_process_that_dies_after_the_answer_was_recorded_opens_at_the_next_trial(self):
        gate, company = self.shut(), Company(says='back')
        later(gate, 120)
        real_save, real_record = bridge.TeamStore.save_control, bridge.record_settlement

        class Died(BaseException):
            pass

        def dies(*_args, **_kwargs):
            raise Died()

        def recorded_then_dead(*args, **_options):
            with patch.object(bridge.TeamStore, 'save_control', dies):  # The ledger is written; the control file is not.
                return real_record(*args[:7], args[8] if len(args) > 8 else _options.get('open_again'))
        with patch.object(bridge, 'settle_or_halt', recorded_then_dead), self.assertRaises(Died):
            look(gate, company)
        self.assertIs(bridge.TeamStore.save_control, real_save)
        [entry] = [entry for entry in gate.day(DAY)['entries'].values() if entry.get('trial')]
        self.assertEqual(entry['state'], 'settled')
        bridge.recover_interrupted(gate.private, now=gate.clock)
        status = gate.status()
        self.assertEqual((status['state'], status['trial_in_flight'], status['undelivered_streak'], len(status['halts'])),
                         ('halted', False, 0, 1))
        later(gate, 240)
        self.assertEqual(look(gate, company), 'answered')
        self.assertEqual(gate.status()['state'], 'active')

    def test_the_server_looks_on_its_own_thread_one_at_a_time_and_never_while_stopping(self):
        clock, looked, hold = [0.0], [], threading.Event()
        slots = bridge.CallSlots(1)

        def slow_look():
            looked.append(threading.current_thread().name)
            hold.wait(10)
        trials = bridge.Trials(slow_look, slots, clock=lambda: clock[0])
        trials.poll()
        clock[0] = 100.0
        trials.poll()  # One is still out.
        self.assertEqual(looked, ['trial-call'])
        hold.set()
        trials.close()
        trials.poll()
        trials.close()
        clock[0] = 105.0
        trials.poll()  # Too soon after the last look.
        trials.close()
        self.assertEqual(len(looked), 2)
        clock[0] = 200.0
        slots.trip()
        trials.poll()
        self.assertEqual(len(looked), 2)

    def test_a_look_that_fails_is_a_journal_line_and_nothing_else(self):
        def broken():
            raise ValueError('synthetic')
        trials = bridge.Trials(broken, bridge.CallSlots(1))
        trials.poll()
        trials.close()
        self.assertEqual(self.lines('preview_provider_trial_look_failed')[0]['error_class'], 'ValueError')


class StateTests(TrialTest):
    def answer(self, gate, asks=True, turned_away=None):
        return bridge.StateAnswers(gate.private, gate.go_path, gate.slots, now=gate.clock, host=HOST, platform='linux',
                                   turned_away=turned_away)({'scope_id': SCOPE, **({'details': True} if asks else {})}, PEER)

    def test_only_a_request_that_asks_gets_the_new_members(self):
        gate = self.shut()
        plain, asked = self.answer(gate, asks=False), self.answer(gate, turned_away=bridge.TurnedAway(gate.clock))
        self.assertEqual(set(asked) - set(plain), {'trials', 'turned_away', 'limit_refusals', 'ended_share'})
        self.assertEqual({name: asked[name] for name in plain}, plain)
        due = (gate.clock() + timedelta(seconds=120)).isoformat()
        self.assertEqual(asked['trials'], {'holding_back': False, 'waiting': True, 'next_at': due, 'asked': 0, 'last_at': None, 'last_result': None,
                                           'today': 1, 'reopened': [], 'clears_from': 1, 'last_failed_at': gate.clock().isoformat(),
                                           'last_answered_at': None})
        self.assertNotIn('usd', json.dumps(asked))
        with self.assertRaisesRegex(SafetyError, 'STATE_REQUEST_INVALID'):
            bridge.StateAnswers(gate.private, gate.go_path, gate.slots, now=gate.clock, host=HOST, platform='linux')(
                {'scope_id': SCOPE, 'details': 1}, PEER)

    def test_a_halt_that_needs_the_owner_says_it_is_not_waiting_for_a_trial(self):
        gate = self.gate()
        bridge.stop_authority(gate.private, now=gate.clock)
        trials = self.answer(gate, turned_away=bridge.TurnedAway(gate.clock))['trials']
        self.assertEqual((trials['waiting'], trials['next_at']), (False, None))


class DayLimitTests(TrialTest):
    NOTHING = {'today': 0, 'since': None, 'last_at': None, 'why': None, 'without_running': None}

    def said(self, gate, turned_away):
        answer = bridge.StateAnswers(gate.private, gate.go_path, gate.slots, now=gate.clock, host=HOST, platform='linux',
                                     turned_away=turned_away)({'scope_id': SCOPE, 'details': True}, PEER)
        return answer['limit_refusals'], answer['ended_share']

    def test_since_is_the_first_refusal_after_which_no_call_was_taken(self):
        moment = [bridge.datetime.fromisoformat('2026-10-08T09:00:00+00:00')]
        away = bridge.TurnedAway(lambda: moment[0])

        def at(minute, why=None):
            moment[0] = bridge.datetime.fromisoformat('2026-10-08T09:%02d:00+00:00' % minute)
            away.note(why) if why else away.took()
            return away.view(DAY)[1]
        stamp = '2026-10-08T09:%02d:00+00:00'
        self.assertEqual(away.view(DAY)[1], self.NOTHING)
        for other in sorted(set(bridge.TURNED_AWAY) - set(bridge.DAY_LIMIT_TURNED_AWAY)):
            self.assertEqual(at(1, other), self.NOTHING)
        self.assertEqual(at(2, 'day_money_held'), {'today': 1, 'since': stamp % 2, 'last_at': stamp % 2, 'why': 'DAY_BUDGET', 'without_running': False})
        self.assertEqual(at(3, 'day_money_too_little'), {'today': 2, 'since': stamp % 2, 'last_at': stamp % 3, 'why': 'DAY_BUDGET', 'without_running': True})
        self.assertEqual(at(4), {'today': 2, 'since': None, 'last_at': stamp % 3, 'why': 'DAY_BUDGET', 'without_running': True})
        self.assertEqual(at(5, 'day_calls_used'), {'today': 3, 'since': stamp % 5, 'last_at': stamp % 5, 'why': 'DAY_CALLS', 'without_running': True})
        self.assertEqual(at(6, 'gate_shut')['since'], stamp % 5)
        self.assertEqual(away.view('2026-10-09')[1], self.NOTHING)

    def test_the_share_is_of_ended_calls_the_larger_of_money_and_calls(self):
        gate, away = self.gate(max_paid_posts_per_day=100, daily_budget_usd='0.10', max_concurrent_calls=1), bridge.TurnedAway()
        self.assertEqual(self.said(gate, away), (self.NOTHING, 0))
        during = []

        def dispatch(sent, _key):
            during.append(self.said(gate, away)[1])  # Its own hold and its own place in the count are not ended.
            return 200, provider_response('0.00001', json.loads(sent)['model'])
        gate.call('one', dispatch=dispatch)
        self.assertEqual((during, self.said(gate, away)[1]), ([0], 100))  # One of a hundred calls.
        gate.call('two', charge='0.0015')
        self.assertEqual(self.said(gate, away)[1], 200)
        gate.call('three', charge='0.0016')
        self.assertEqual(self.said(gate, away)[1], 311)  # 0.00311 of 0.10: more than three of a hundred.

    def test_the_share_never_passes_the_whole(self):
        ledger = {'day': DAY, 'entries': {'a': {'state': 'settled', 'held_usd': '3', 'reserved_usd': '3'}}}
        self.assertEqual(bridge.ended_share({'limits': {'daily_budget_usd': '1', 'max_paid_posts_per_day': 9}}, ledger), 10000)


class TurnedAwayTests(TrialTest):
    def why(self, gate, **options):
        with self.assertRaises(SafetyError) as caught:
            gate.call('w-%d' % gate.clock().timestamp(), dispatch=options.pop('dispatch', no_network), **options)
        return bridge.turned_away_of(caught.exception), json.loads(bridge.refusal_body(caught.exception))['error']

    def test_the_day_s_money_says_which_of_the_three(self):
        spent = lambda settled, pending: {'day': DAY, 'entries': {  # noqa: E731
            'a': {'state': 'settled', 'held_usd': settled, 'reserved_usd': settled},
            'b': {'state': 'pending', 'held_usd': pending, 'reserved_usd': pending}}}
        for settled, pending, reserved, expected in (('0.90', '0.09', '0.05', 'day_money_held'),
                                                     ('0.96', '0.01', '0.05', 'day_money_too_little'),
                                                     ('0.995', '0', '0.05', 'day_money_used')):
            self.assertEqual(bridge.pot_refusal_why(spent(settled, pending), Decimal(reserved), Decimal('1'), Decimal('0.01')), expected)

    def test_a_late_large_call_is_told_apart_from_a_used_up_day_through_the_gate_itself(self):
        gate = self.gate(daily_budget_usd='0.10', max_concurrent_calls=1)
        for number in range(8):
            later(gate, 1)
            gate.call('s-%d' % number, charge='0.0101')
        large = body(messages=[{'role': 'user', 'content': 'x' * 30000}])
        self.assertEqual(self.why(gate, value=large), ('day_money_too_little', 'TEAM_DAILY_BUDGET_REACHED'))
        self.assertEqual(gate.call('small', charge='0.0165')['status'], 200)
        self.assertEqual(self.why(gate), ('day_money_used', 'TEAM_DAILY_BUDGET_REACHED'))

    def test_each_other_refusal_has_its_own_word_and_keeps_its_old_code(self):
        gate = self.gate(max_paid_posts_per_day=1)
        gate.call('one')
        self.assertEqual(self.why(gate), ('day_calls_used', 'DAILY_CALL_LIMIT_REACHED'))
        bridge.stop_authority(gate.private, now=gate.clock)
        self.assertEqual(self.why(gate), ('gate_shut', 'AUTHORITY_HALTED'))
        gate = self.gate()
        self.assertEqual(self.why(gate, value=body(model=DEEPSEEK)), ('not_served', 'MODEL_NOT_ALLOWED'))
        for _ in range(4):
            self.assertTrue(gate.slots.acquire(0))
        self.assertEqual(self.why(gate, slot_wait=0), ('all_places_taken', 'CONCURRENCY_LIMIT_REACHED'))
        gate = self.gate()
        later(gate, 8 * 86400)
        self.assertEqual(self.why(gate), ('gate_not_open', 'PREVIEW_TEST_AUTHORITY_STOPPED'))

    def test_a_refusal_that_says_nothing_more_keeps_exactly_its_old_body(self):
        for code in ('PROVIDER_NOT_REACHED', 'PROVIDER_CHARGE_BOOKED_MAX', 'NEW_CHARGE_UNCERTAIN'):
            error = SafetyError(code)
            self.assertIsNone(bridge.turned_away_of(error))
            self.assertEqual(set(json.loads(bridge.refusal_body(error, bridge.turned_away_of(error)))), {'error'})

    def test_the_words_are_a_closed_list(self):
        self.assertEqual(bridge.TURNED_AWAY, ('all_places_taken', 'company_not_reached', 'day_calls_used', 'day_money_held', 'day_money_too_little',
                                              'day_money_used', 'gate_not_open', 'gate_shut', 'model_resting', 'not_served'))

    def test_the_count_is_per_day_in_memory(self):
        clock = types.SimpleNamespace(moment=bridge.datetime.fromisoformat('2026-10-08T09:00:00+00:00'))
        count = bridge.TurnedAway(lambda: clock.moment)
        count.note('gate_shut')
        count.note('gate_shut')
        self.assertEqual(count.view(DAY)[0], {'since': '2026-10-08T09:00:00+00:00', 'reasons': [
            {'why': 'gate_shut', 'count': 2, 'last_at': '2026-10-08T09:00:00+00:00'}]})
        clock.moment += timedelta(days=1)
        self.assertEqual(count.view('2026-10-09')[0], {'since': '2026-10-09T09:00:00+00:00', 'reasons': []})
        clock.moment += timedelta(days=1)
        count.note('not_served')
        self.assertEqual(count.view('2026-10-10')[0], {'since': '2026-10-10T09:00:00+00:00', 'reasons': [
            {'why': 'not_served', 'count': 1, 'last_at': '2026-10-10T09:00:00+00:00'}]})
        count.note('gate_shut')
        clock.moment += timedelta(days=1)
        count.note('gate_shut')
        self.assertEqual([one['count'] for one in count.view('2026-10-11')[0]['reasons']], [1])


if __name__ == '__main__':
    unittest.main()
