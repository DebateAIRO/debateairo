"""The v3 spending gate's NanoGPT profile: one reviewed row, OpenAI's GPT-6 Luna.

Offline only: temporary directories and fake dispatch functions. No real key, no DNS, no upstream call. The key below is
a made-up value in NanoGPT's key shape, built from pieces so a secret scanner does not read it as one. The five answered
replies and the two refusals are real NanoGPT replies (their long texts cut short; every member name and number kept).
"""
import contextlib
import hashlib
import io
import json
import re
import sys
import unittest
from decimal import Decimal
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from preview_budget_authority_fixture import HOST, PEER, SCOPE, Gate, load_bridge  # noqa: E402

bridge = load_bridge()
SafetyError = bridge.helper.SafetyError
NANOGPT = bridge.helper.PROFILES['nanogpt']
PARITY = json.loads((Path(__file__).resolve().parent / 'fixtures/preview-model-rows-nanogpt.json').read_text())
LUNA = 'openai/gpt-6-luna'
ROW = NANOGPT.rows[LUNA]
KEY = 'sk-' + 'nano-' + '0123abcd-4567-89ef-0123-' + '456789abcdef'  # A made-up test value.
DAY = '2026-10-08'
LOWER, UPPER = PARITY['settlement_steps']


def request(**changes):
    """A valid request as the app's adapter sends it."""
    value = {'model': LUNA, 'max_completion_tokens': 8192, 'reasoning_effort': 'high',
             'messages': [{'role': 'user', 'content': 'Offline synthetic test'}]}
    value.update(changes)
    return value


def hold(raw_bytes, bound=32768, upper=False):
    """Written out independently of the gate, from the parity file."""
    price_in, price_out = ((PARITY['reservation']['upper_input_usd_per_m'], PARITY['reservation']['upper_output_usd_per_m'])
                           if upper else (PARITY['rows'][0]['input_usd_per_m'], PARITY['rows'][0]['output_usd_per_m']))
    return (Decimal(raw_bytes + 2048) * Decimal(price_in) + Decimal(bound) * Decimal(price_out)) / Decimal(1000000)


def envelope(value, operation_id='op-1', reserved=None, **extra):
    raw = json.dumps(value)
    reserved = hold(len(raw.encode())) if reserved is None else reserved
    return {'scope_id': SCOPE, 'operationId': operation_id, 'requestBody': raw,
            'requestSha256': hashlib.sha256(raw.encode()).hexdigest(), 'reservedUsd': str(reserved), **extra}


def pricing_note(cost, prompt, completion, write=0, read=0, cache_cost=0, outcome=None):
    """NanoGPT's own pricing note, as the real replies carry it."""
    note = {'amount': cost, 'currency': 'USD', 'cost': cost, 'inputTokens': prompt, 'outputTokens': completion,
            'cacheCreationInputTokens': write, 'cacheReadInputTokens': read, 'cacheCost': cache_cost,
            'requestId': 'req_synthetic', 'costUsd': cost, 'usdCost': cost, 'paymentSource': 'USD', 'billedToTeam': False,
            'billedTeamId': None, 'billedTeamName': None, 'usageSource': 'provider', 'cacheUsageReported': True}
    if outcome is not None:
        note['promptCacheOutcome'] = outcome
    return note


def real_usage(prompt, completion, cost, write=0, read=0, reasoning=0):
    """The usage members every real reply carried, in their order."""
    return {'prompt_tokens': prompt, 'completion_tokens': completion, 'total_tokens': prompt + completion,
            'reasoning_tokens': reasoning,
            'completion_tokens_details': {'reasoning_tokens': reasoning, 'audio_tokens': 0, 'accepted_prediction_tokens': 0,
                                          'rejected_prediction_tokens': 0},
            'cache_creation_input_tokens': write, 'cache_read_input_tokens': read,
            'prompt_tokens_details': {'cache_write_tokens': write, 'cached_tokens': read, 'audio_tokens': 0},
            'citation_tokens': 0, 'num_search_queries': 0, 'input_tokens': prompt - write - read, 'cost': cost,
            'currency': 'USD'}


def real_reply(prompt, completion, cost, write=0, read=0, reasoning=0, content='OK', finish='stop', cache=None):
    message = {'role': 'assistant', 'content': content, 'refusal': None}
    value = {'id': 'chatcmpl-synthetic', 'object': 'chat.completion', 'created': 1795889421, 'model': LUNA,
             'choices': [{'index': 0, 'message': message, 'logprobs': None, 'finish_reason': finish}],
             'usage': real_usage(prompt, completion, cost, write, read, reasoning), 'service_tier': 'default',
             'system_fingerprint': 'fp_synthetic',
             'x_nanogpt_pricing': pricing_note(cost, prompt, completion, write, read,
                                               outcome=cache if cache is None else dict(cache))}
    if cache is not None:
        value['x_nanogpt_cache'] = dict(cache)
    return value


def cache_outcome(status, read, write):
    return {'requested': False, 'enabledForDispatch': False, 'supported': True, 'status': status, 'readTokens': read,
            'writeTokens': write}


# The five answered replies of 2026-11-28 (the reply text shortened; every count and cost as NanoGPT sent it). With them,
# what they cost at the list prices, worked out by hand: plain input, cache writes, cache reads, output.
REAL = {
    'thinking high': (real_reply(49, 87, 4.84e-05, reasoning=67, content='$18.00, $36.00, $43.50'),
                      '49 x 0.10 + 87 x 0.50', Decimal('0.0000484')),
    'thinking none, with a system message': (real_reply(24, 11, 7.9e-06, content='A clear daytime sky is blue.'),
                                             '24 x 0.10 + 11 x 0.50', Decimal('0.0000079')),
    'a long question written to the cache': (real_reply(5210, 5, 0.0006536749999999999, write=5207,
                                                        cache=cache_outcome('write_only', 0, 5207)),
                                             '3 x 0.10 + 5207 x 0.125 + 5 x 0.50', Decimal('0.000653675')),
    'the same question read from the cache': (real_reply(5210, 5, 5.487e-05, read=5207, cache=cache_outcome('hit', 5207, 0)),
                                              '3 x 0.10 + 5207 x 0.01 + 5 x 0.50', Decimal('0.00005487')),
    'an answer limit too small to finish': (real_reply(18, 16, 9.8e-06, finish='length'), '18 x 0.10 + 16 x 0.50',
                                            Decimal('0.0000098')),
}
# The two real refusals of the same day: a model that does not exist, and a thinking word that does not exist.
REFUSED_MODEL = {'error': {'message': 'Model openai/gpt-6-luna-no-such-model is not supported on /v1/chat/completions.',
                           'type': 'invalid_request_error', 'param': 'model', 'code': 'model_not_supported',
                           'details': {'endpoint': '/v1/chat/completions', 'requestedModel': 'openai/gpt-6-luna-no-such-model'}}}
REFUSED_EFFORT = {'error': {'message': 'Invalid value for reasoning_effort on model "openai/gpt-6-luna": "no-such-level"',
                            'type': 'invalid_request_error', 'param': 'reasoning_effort', 'code': 'invalid_reasoning_effort',
                            'request_id': 'req_synthetic'}}
# NanoGPT's refused key, as it answered a wrong key; its documented rate limit; and its two documented no-credit shapes.
REFUSED_KEY = {'error': {'message': 'Invalid session', 'type': 'invalid_api_key', 'code': 'invalid_api_key', 'status': 401}}
RATE_LIMITED = {'error': {'message': 'Rate limit exceeded', 'type': 'rate_limit_error', 'code': 'rate_limit_exceeded'}}
NO_CREDIT_OLD = {'error': 'Insufficient balance', 'requiredBalance': 0.0123, 'status': 402}
NO_CREDIT_NEW = {'error': {'message': 'Insufficient balance', 'type': 'insufficient_quota', 'code': 'insufficient_balance',
                           'requiredBalance': 0.0123, 'status': 402}}


def reply(prompt=1000, completion=50, **changes):
    """An answer in the real replies' shape, its cost NanoGPT's sum at the list prices."""
    cost = float((Decimal(prompt) * Decimal(LOWER['input_usd_per_m']) + Decimal(completion) * Decimal(LOWER['output_usd_per_m']))
                 / Decimal(1000000))
    value = real_reply(prompt, completion, cost)
    value.update(changes)
    return value


def with_usage(answer=None, **members):
    """A reply whose usage has these members changed (a None value removes the member)."""
    value = json.loads(json.dumps(answer or reply()))
    for name, member in members.items():
        if member is None:
            value['usage'].pop(name, None)
        else:
            value['usage'][name] = member
    return value


def untagged(answer, note=False):
    """A real reply without NanoGPT's price tag, as one came on 2 December: usage.cost and usage.currency removed, every
    count kept. Without `note` its pricing note goes too, so it reports no cost anywhere."""
    value = with_usage(answer, cost=None, currency=None)
    if not note:
        value.pop('x_nanogpt_pricing', None)
    return value


def wire(answer):
    """As the gate's transport parses a reply: floats as Decimals."""
    return json.loads(json.dumps(answer), parse_float=Decimal)


def gate(**go_changes):
    go = {'provider': 'nanogpt', 'enabled_models': [LUNA], 'max_concurrent_calls': 4, 'daily_budget_usd': '5.50'}
    go.update(go_changes)
    return Gate(bridge, **go).ready()


def run(g, value=None, operation_id='op-1', status=200, answer=None, **kwargs):
    sent = {}

    def dispatch(payload, key):
        sent.update(payload=payload, key=key)
        return status, reply() if answer is None else answer
    options = {'peer_uid': PEER, 'slots': g.slots, 'dispatch': dispatch, 'key_loader': lambda _private: KEY, 'host': HOST,
               'platform': 'linux', 'now': g.clock, 'slot_wait': 0.2}
    options.update(kwargs)
    return g.bridge.execute_request(g.private, g.go_path, envelope(value or request(), operation_id), **options), sent


def entry_of(g, operation_id='op-1'):
    return g.day(DAY)['entries']['preview-test:' + SCOPE + ':' + operation_id]


class ParityTests(unittest.TestCase):
    def test_the_profile_is_reviewed_and_equals_the_parity_file(self):
        self.assertIs(bridge.profile_of('nanogpt'), NANOGPT)
        self.assertEqual(PARITY['provider'], 'nanogpt')
        self.assertEqual((NANOGPT.host, NANOGPT.path_for(ROW)), ('api.nano-gpt.com', '/api/v1/chat/completions'))
        self.assertEqual(list(NANOGPT.rows), [LUNA])
        row = PARITY['rows'][0]
        self.assertEqual((ROW.model, ROW.maker, str(ROW.input_usd_per_m), str(ROW.output_usd_per_m), ROW.output_bound,
                          list(ROW.efforts), ROW.json_object, ROW.sampling),
                         (row['model'], row['maker'], row['input_usd_per_m'], row['output_usd_per_m'], row['output_bound'],
                          row['efforts'], row['json_object'], None))
        self.assertEqual((ROW.input_usd_per_m * 1000, ROW.output_usd_per_m * 1000),
                         (row['input_nano_usd_per_token'], row['output_nano_usd_per_token']))
        self.assertEqual([(step.prompt_tokens_up_to, str(step.input_usd_per_m), str(step.cache_write_usd_per_m),
                           str(step.cache_read_usd_per_m), str(step.output_usd_per_m)) for step in NANOGPT.settlement_steps],
                         [(step['prompt_tokens_up_to'], step['input_usd_per_m'], step['cache_write_usd_per_m'],
                           step['cache_read_usd_per_m'], step['output_usd_per_m']) for step in PARITY['settlement_steps']])
        reservation = PARITY['reservation']
        self.assertEqual((NANOGPT.max_request_bytes, str(NANOGPT.per_call_cap_usd), NANOGPT.RESERVATION_OVERHEAD_BYTES,
                          NANOGPT.settlement_steps[0].prompt_tokens_up_to),
                         (reservation['worst_case_request_bytes'], reservation['per_call_cap_usd'], reservation['overhead_bytes'],
                          reservation['step_tokens']))
        self.assertEqual(tuple(str(price) for price in NANOGPT.ceiling_prices(ROW)),
                         (reservation['upper_input_usd_per_m'], reservation['upper_output_usd_per_m']))
        final = PARITY['final_writer']
        self.assertEqual((NANOGPT.final_writer_max_request_bytes, str(NANOGPT.final_writer_per_call_cap_usd),
                          ROW.final_writer_output_bound),
                         (final['request_bytes'], final['per_call_cap_usd'], final['rows'][0]['output_bound']))

    def test_the_hold_price_is_never_below_what_an_input_token_can_cost(self):
        for step, held in zip(NANOGPT.settlement_steps, (ROW.input_usd_per_m, NANOGPT.UPPER_HOLD_PRICES[0])):
            self.assertGreaterEqual(held, max(step.input_usd_per_m, step.cache_write_usd_per_m, step.cache_read_usd_per_m))
        self.assertEqual(ROW.output_usd_per_m, NANOGPT.settlement_steps[0].output_usd_per_m)
        self.assertEqual(NANOGPT.UPPER_HOLD_PRICES[1], NANOGPT.settlement_steps[1].output_usd_per_m)

    def test_the_worst_cases_are_the_parity_files_and_stay_under_the_caps(self):
        row, final = PARITY['rows'][0], PARITY['final_writer']['rows'][0]
        self.assertEqual(hold(262144), Decimal(row['worst_case_reservation_usd']))
        self.assertEqual(bridge.worst_case_reservation(NANOGPT, ROW), Decimal(row['ceiling_reservation_usd']))
        self.assertEqual(bridge.worst_case_reservation(NANOGPT, ROW, 'FINAL_WRITER'), Decimal(final['worst_case_reservation_usd']))
        self.assertLessEqual(bridge.worst_case_reservation(NANOGPT, ROW), NANOGPT.per_call_cap_usd)
        self.assertLessEqual(bridge.worst_case_reservation(NANOGPT, ROW, 'FINAL_WRITER'), NANOGPT.final_writer_per_call_cap_usd)

    def test_bytes_plus_overhead_up_to_the_step_reserve_at_the_row_and_one_more_at_the_upper_step(self):
        step = PARITY['reservation']['step_tokens']
        self.assertEqual(NANOGPT.reservation_prices(ROW, None, step - 2048), (ROW.input_usd_per_m, ROW.output_usd_per_m))
        self.assertEqual(NANOGPT.reservation_prices(ROW, None, step - 2047), NANOGPT.UPPER_HOLD_PRICES)
        self.assertEqual(NANOGPT.reservation_prices(ROW, None), NANOGPT.UPPER_HOLD_PRICES)  # An unknown size.


class RequestTests(unittest.TestCase):
    def test_only_the_exact_body_is_accepted(self):
        self.assertTrue(NANOGPT.body_valid(request(), ROW))
        for effort in ROW.efforts:
            self.assertTrue(NANOGPT.body_valid(request(reasoning_effort=effort), ROW))
        refused = [request(reasoning_effort='xhigh'), request(reasoning_effort='max'), request(reasoning_effort=None),
                   request(reasoning_effort='no-such-level'),
                   {k: v for k, v in request().items() if k != 'reasoning_effort'},
                   {k: v for k, v in request().items() if k != 'max_completion_tokens'},
                   {**{k: v for k, v in request().items() if k != 'max_completion_tokens'}, 'max_tokens': 8192},
                   request(max_tokens=8192), request(max_completion_tokens=0), request(max_completion_tokens=32769),
                   request(max_completion_tokens=True), request(max_completion_tokens=8192.0),
                   request(model='openai/gpt-6-luna-no-such-model'), request(model='us.openai.gpt-6-luna'),
                   request(model='gpt-6-luna'), request(store=False), request(stream=True), request(temperature=1),
                   request(service_tier='priority'), request(response_format={'type': 'json_object'}),
                   request(prompt_cache_options={'mode': 'explicit'}), request(tools=[]), request(messages=[]),
                   request(messages=[{'role': 'tool', 'content': 'x'}]),
                   request(messages=[{'role': 'user', 'content': [{'type': 'text', 'text': 'x'}]}])]
        for value in refused:
            with self.subTest(value=value):
                self.assertFalse(NANOGPT.body_valid(value, ROW))

    def test_a_call_goes_out_unchanged_with_the_bearer_key_and_is_settled_at_list_prices(self):
        g = gate()
        self.addCleanup(g.close)
        result, sent = run(g, answer=reply(prompt=1000, completion=50))
        # The gate sends its own canonical bytes of the accepted body: the same members, nothing added.
        self.assertEqual(json.loads(sent['payload']), request())
        self.assertEqual(sent['payload'], NANOGPT.request_bytes(request()))
        self.assertEqual(NANOGPT.auth_headers(sent['key']), {'Authorization': 'Bearer ' + KEY})
        self.assertEqual(result['status'], 200)
        entry = entry_of(g)
        expected = (Decimal(1000) * Decimal(LOWER['input_usd_per_m']) + Decimal(50) * Decimal(LOWER['output_usd_per_m'])) / Decimal(1000000)
        self.assertEqual((entry['state'], Decimal(entry['held_usd'])), ('settled', expected))
        self.assertEqual(g.status()['state'], 'active')

    def test_a_reservation_at_another_price_is_refused_before_anything_is_sent(self):
        g = gate()
        self.addCleanup(g.close)
        raw = json.dumps(request())
        wrong = envelope(request(), reserved=hold(len(raw.encode()), upper=True))
        with self.assertRaises(SafetyError) as refused:
            g.bridge.execute_request(g.private, g.go_path, wrong, peer_uid=PEER, slots=g.slots,
                                     dispatch=lambda *_: self.fail('sent'), key_loader=lambda _private: KEY, host=HOST,
                                     platform='linux', now=g.clock, slot_wait=0.2)
        self.assertEqual(str(refused.exception), 'RESERVATION_MISMATCH')


class KeyTests(unittest.TestCase):
    def test_only_an_api_key_of_nanogpts_shape_is_sent(self):
        self.assertTrue(re.fullmatch(NANOGPT.key_pattern, KEY))
        refused = {
            'a management token': 'sk-' + 'nano-mgmt-' + '0123abcd-4567-89ef-0123-456789abcdef',
            'a bare UUID (the older key form)': '0123abcd-4567-89ef-' + '0123-456789abcdef',
            'upper-case hex': 'sk-' + 'nano-' + '0123ABCD-4567-89EF-0123-456789ABCDEF',
            'a short UUID': 'sk-' + 'nano-' + '0123abcd-4567-89ef-0123-456789abcde',
            'a long UUID': 'sk-' + 'nano-' + '0123abcd-4567-89ef-0123-456789abcdef0',
            'an Amazon Bedrock key': 'AB' + 'SK' + 'U3ludGhldGljVGVzdFZhbHVl',
            'an Anthropic key': 'sk-ant-' + 'api03-synthetic0123456789',
            'a Perplexity key': 'pp' + 'lx-' + 'Synthetic0123456789abcdef',
            'a DeepInfra-like key': 'synthetic' + '-key-' + '0123456789',
        }
        for label, key in refused.items():
            with self.subTest(key=label):
                self.assertIsNone(re.fullmatch(NANOGPT.key_pattern, key))
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError):
                    run(g, key_loader=lambda _private, key=key: key, dispatch=lambda *_: self.fail('sent'))
                self.assertEqual(g.status()['state'], 'active')

    def test_no_other_gate_takes_a_nanogpt_key(self):
        for other in ('deepinfra', 'anthropic', 'perplexity', 'bedrock'):
            pattern = getattr(bridge.helper.PROFILES[other], 'key_pattern', None)
            self.assertFalse(pattern is not None and re.fullmatch(pattern, KEY), other)
        mgmt = 'sk-' + 'nano-mgmt-' + '0123abcd-4567-89ef-0123-456789abcdef'
        self.assertIsNone(re.fullmatch(bridge.helper.PROFILES['deepinfra'].key_pattern, mgmt))

    def test_a_nanogpt_credential_in_a_reply_is_blanked(self):
        mgmt = 'sk-' + 'nano-mgmt-' + 'fedc' * 8
        text = bridge.helper.redact({'error': {'message': 'key %s or %s' % (KEY, mgmt)}}, 'unrelated-key-value', NANOGPT.redaction_patterns)
        self.assertEqual(text, {'error': {'message': 'key [REDACTED] or [REDACTED]'}})


class AccountingTests(unittest.TestCase):
    def charge(self, answer):
        return NANOGPT.account(answer, ROW, None)

    def test_each_real_reply_is_charged_what_nanogpt_reported(self):
        for name, (answer, _sum, expected) in REAL.items():
            with self.subTest(reply=name):
                accounting = self.charge(answer)
                self.assertTrue(accounting['usage_valid'], accounting.get('invalid_reason'))
                self.assertEqual(Decimal(accounting['guard_charge_usd']), expected)
                self.assertEqual(Decimal(accounting['configured_price_cost_usd']), expected)
                # NanoGPT's own figure is kept as it wrote it, read through its text (one is a float a hair below).
                self.assertEqual(Decimal(accounting['provider_estimated_cost_usd']), Decimal(repr(answer['usage']['cost'])))
                self.assertLessEqual(abs(Decimal(accounting['provider_estimated_cost_usd']) - expected), Decimal('0.000000001'))
                self.assertEqual(accounting['price_step'], 'up_to_272k')

    def test_the_real_replies_count_reasoning_inside_the_answer_and_the_cache_on_its_own(self):
        high = self.charge(REAL['thinking high'][0])
        self.assertEqual((high['completion_tokens'], high['reasoning_tokens'], high['billed_output_tokens']), (87, 67, 87))
        written = self.charge(REAL['a long question written to the cache'][0])
        self.assertEqual((written['cache_write_tokens'], written['cache_read_tokens'], written['cached_tokens']), (5207, 0, 0))
        read = self.charge(REAL['the same question read from the cache'][0])
        self.assertEqual((read['cache_write_tokens'], read['cache_read_tokens'], read['cached_tokens']), (0, 5207, 5207))

    def test_each_real_reply_settles_through_the_gate_at_nanogpts_cost(self):
        for index, (name, (answer, _sum, expected)) in enumerate(REAL.items()):
            with self.subTest(reply=name):
                g = gate()
                self.addCleanup(g.close)
                run(g, answer=json.loads(json.dumps(answer), parse_float=Decimal), operation_id='op-%d' % index)
                entry = entry_of(g, 'op-%d' % index)
                self.assertEqual((entry['state'], Decimal(entry['held_usd'])), ('settled', expected))
                self.assertEqual(g.status()['state'], 'active')

    def test_a_prompt_above_the_step_is_charged_at_the_upper_step_and_exactly_at_it_at_the_lower(self):
        def priced(prompt, completion=10):
            cost = (Decimal(prompt) * Decimal((LOWER if prompt <= 272000 else UPPER)['input_usd_per_m'])
                    + Decimal(completion) * Decimal((LOWER if prompt <= 272000 else UPPER)['output_usd_per_m'])) / Decimal(1000000)
            return self.charge(real_reply(prompt, completion, float(cost)))
        at, above = priced(272000), priced(272001)
        self.assertEqual((at['price_step'], above['price_step']), ('up_to_272k', 'over_272k'))
        self.assertEqual(Decimal(above['guard_charge_usd']),
                         (Decimal(272001) * Decimal(UPPER['input_usd_per_m']) + Decimal(10) * Decimal(UPPER['output_usd_per_m'])) / Decimal(1000000))

    def test_a_full_cache_write_never_costs_more_than_the_hold(self):
        for raw_bytes, upper in ((6000, False), (262144, False), (1048576, True)):
            tokens = raw_bytes + 2048
            bound = 128000 if upper else 32768
            step = UPPER if upper else LOWER
            cost = (Decimal(tokens) * Decimal(step['cache_write_usd_per_m']) + Decimal(bound) * Decimal(step['output_usd_per_m'])) / Decimal(1000000)
            accounting = self.charge(real_reply(tokens, bound, float(cost), write=tokens))
            self.assertTrue(accounting['usage_valid'], accounting.get('invalid_reason'))
            self.assertLessEqual(Decimal(accounting['guard_charge_usd']), hold(raw_bytes, bound=bound, upper=upper))

    def test_a_missing_member_counts_as_0(self):
        # An earlier reply of the same day had no cache_write_tokens in prompt_tokens_details.
        older = reply()
        del older['usage']['prompt_tokens_details']['cache_write_tokens']
        self.assertTrue(self.charge(older)['usage_valid'])

        bare = with_usage(reply(), reasoning_tokens=None, completion_tokens_details=None, cache_creation_input_tokens=None,
                          cache_read_input_tokens=None, prompt_tokens_details=None, citation_tokens=None,
                          num_search_queries=None, input_tokens=None, total_tokens=None)
        self.assertEqual(set(bare['usage']), {'prompt_tokens', 'completion_tokens', 'cost', 'currency'})
        self.assertEqual(self.charge(bare)['guard_charge_usd'], self.charge(reply())['guard_charge_usd'])

    def test_a_count_reported_twice_is_taken_from_the_copy_that_is_there(self):
        written = REAL['a long question written to the cache']
        expected = written[2]
        # Only the top-level copy carries the real cache write (the details leave it out, or hold null): still charged right.
        for details in ({'cached_tokens': 0, 'audio_tokens': 0}, {'cache_write_tokens': None, 'cached_tokens': 0}, None):
            with self.subTest(details=details):
                top_only = with_usage(written[0])
                top_only['usage']['prompt_tokens_details'] = details
                accounting = self.charge(top_only)
                self.assertTrue(accounting['usage_valid'], accounting.get('invalid_reason'))
                self.assertEqual((Decimal(accounting['guard_charge_usd']), accounting['cache_write_tokens']), (expected, 5207))
        # Only the details carry it: the same.
        inner_only = with_usage(written[0], cache_creation_input_tokens=None)
        self.assertEqual(Decimal(self.charge(inner_only)['guard_charge_usd']), expected)
        inner_null = with_usage(written[0])
        inner_null['usage']['cache_creation_input_tokens'] = None
        self.assertEqual(Decimal(self.charge(inner_null)['guard_charge_usd']), expected)
        # The re-read and reasoning counts follow the same rule.
        read = with_usage(REAL['the same question read from the cache'][0], prompt_tokens_details={'cache_write_tokens': 0})
        self.assertEqual((Decimal(self.charge(read)['guard_charge_usd']), self.charge(read)['cache_read_tokens']),
                         (REAL['the same question read from the cache'][2], 5207))
        thinking = with_usage(REAL['thinking high'][0], completion_tokens_details={'audio_tokens': 0})
        self.assertEqual(self.charge(thinking)['reasoning_tokens'], 67)
        thinking_top = with_usage(REAL['thinking high'][0], reasoning_tokens=None)
        self.assertEqual(self.charge(thinking_top)['reasoning_tokens'], 67)

    def test_a_lower_reported_cost_is_charged_at_the_list_prices_and_a_higher_one_halts(self):
        def costing(amount):
            value = with_usage(reply(), cost=float(amount))
            value['x_nanogpt_pricing'].update(amount=float(amount), cost=float(amount), costUsd=float(amount), usdCost=float(amount))
            return self.charge(value)
        listed = Decimal(self.charge(reply())['guard_charge_usd'])
        lower = costing(listed / 2)
        self.assertEqual(Decimal(lower['guard_charge_usd']), listed)
        self.assertEqual(Decimal(lower['provider_estimated_cost_usd']), listed / 2)
        # Up to one nano-USD above is float noise; more says the gate's prices are out of date.
        hair = costing(listed + Decimal('0.000000001'))
        self.assertTrue(hair['usage_valid'])
        dearer = costing(listed + Decimal('0.000000002'))
        self.assertEqual((dearer['usage_valid'], dearer['invalid_reason'], dearer['guard_charge_usd']),
                         (False, 'cost_above_list_price', None))
        # NanoGPT's pricing note is read too: a dearer figure there halts the same way.
        note = reply()
        note['x_nanogpt_pricing']['cost'] = float(listed * 2)
        self.assertEqual(self.charge(note)['invalid_reason'], 'cost_above_list_price')

    def test_a_usage_the_profile_does_not_understand_is_uncertain_and_names_its_check(self):
        base = REAL['a long question written to the cache'][0]
        dearer_note = json.loads(json.dumps(base))
        dearer_note['x_nanogpt_pricing']['cost'] = {'usd': 1}
        cases = {
            'not_an_object': [],
            'usage_missing': reply(usage=None),
            'usage_unknown_field': with_usage(base, speed='fast'),
            'token_counts': with_usage(base, prompt_tokens='5210'),
            'token_counts_float': with_usage(base, completion_tokens=5.0),
            'token_counts_top': with_usage(base, cache_read_input_tokens=-1),
            'token_counts_bool': with_usage(base, input_tokens=True),
            'prompt_tokens_details': with_usage(base, prompt_tokens_details={'cached_tokens': 0, 'new_kind_tokens': 1}),
            'prompt_tokens_details_audio': with_usage(base, prompt_tokens_details={'cache_write_tokens': 5207, 'cached_tokens': 0, 'audio_tokens': 3}),
            'prompt_tokens_details_image': with_usage(base, prompt_tokens_details={'cache_write_tokens': 5207, 'image_tokens': 0}),
            'completion_tokens_details': with_usage(base, completion_tokens_details={'reasoning_tokens': 0, 'audio_tokens': 5}),
            'completion_tokens_details_prediction': with_usage(base, completion_tokens_details={'accepted_prediction_tokens': 1}),
            'search_counts': with_usage(base, citation_tokens=12),
            'search_counts_queries': with_usage(base, num_search_queries=1),
            'currency': with_usage(base, currency='EUR'),
            'currency_missing': with_usage(base, currency=None),
            'cache_write_counts': with_usage(base, cache_creation_input_tokens=5206),
            'cache_write_counts_both': with_usage(base, prompt_tokens_details={'cache_write_tokens': 5000, 'cached_tokens': 0}),
            'cache_read_counts': with_usage(base, cache_read_input_tokens=7),
            'cache_counts': with_usage(base, prompt_tokens=5000, input_tokens=None, total_tokens=None),
            'input_tokens': with_usage(base, input_tokens=5210),
            'token_total': with_usage(base, total_tokens=5215 + 7),
            'reasoning_counts': with_usage(base, reasoning_tokens=2),
            'reasoning_counts_inner': with_usage(base, completion_tokens_details={'reasoning_tokens': 1}),
            'reasoning_counts_above': with_usage(REAL['thinking high'][0], reasoning_tokens=88,
                                                 completion_tokens_details={'reasoning_tokens': 88}),
            'service_tier': {**base, 'service_tier': 'priority'},
            'cost_missing': with_usage(base, cost=None),
            'cost_unreadable': with_usage(base, cost='0.0006'),
            'cost_unreadable_negative': with_usage(base, cost=-1),
            'cost_unreadable_note': dearer_note,
        }
        for name, answer in cases.items():
            with self.subTest(name=name):
                accounting = self.charge(answer)
                self.assertFalse(accounting['usage_valid'])
                self.assertIsNone(accounting['guard_charge_usd'])
                self.assertEqual(accounting['invalid_reason'], re.sub(r'_(float|top|bool|audio|image|prediction|queries|missing|both|inner|above|negative|note)$', '', name)
                                 if name not in ('usage_missing', 'cost_missing') else name)
                if name != 'not_an_object':
                    self.assertIn('reply', accounting['reply_shape'])

    def test_an_uncertain_reply_halts_and_its_entry_names_the_check(self):
        g = gate()
        self.addCleanup(g.close)
        with self.assertRaises(SafetyError):
            run(g, answer=with_usage(REAL['thinking high'][0], citation_tokens=3))
        status = g.status()
        self.assertEqual((status['state'], status['reason']), ('halted', 'uncertain_charge'))
        entry = entry_of(g)
        self.assertEqual((entry['state'], entry['accounting']['invalid_reason']), ('uncertain', 'search_counts'))
        self.assertEqual(Decimal(entry['held_usd']), Decimal(entry['reserved_usd']))

    def test_stale_prices_halt_the_gate(self):
        g = gate()
        self.addCleanup(g.close)
        with self.assertRaises(SafetyError):
            run(g, answer=with_usage(reply(), cost=1.0))
        self.assertEqual(g.status()['state'], 'halted')
        self.assertEqual(entry_of(g)['accounting']['invalid_reason'], 'cost_above_list_price')

    def test_a_reply_without_usage_is_booked_at_its_hold(self):
        g = gate()
        self.addCleanup(g.close)
        with self.assertRaises(SafetyError) as booked:
            run(g, answer={k: v for k, v in reply().items() if k not in ('usage', 'x_nanogpt_pricing')})
        self.assertEqual(str(booked.exception), 'PROVIDER_CHARGE_BOOKED_MAX')
        self.assertEqual((g.status()['state'], entry_of(g)['state']), ('active', bridge.BOOKED_MAX))

    def test_another_model_name_in_the_reply_halts(self):
        for named in ('us.openai.gpt-6-luna', 'gpt-6-luna', 'openai/gpt-6-luna-mini'):
            with self.subTest(named=named):
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError):
                    run(g, answer=reply(model=named))
                self.assertEqual(g.status()['state'], 'halted')


class UntaggedReplyTests(unittest.TestCase):
    """A NanoGPT answer with every count understood and no price tag (neither usage.cost nor usage.currency) is priced
    from its counts at the list prices, delivered and marked vendor_cost_unreported; five in a row with no answer that
    carried its own cost in between halt the gate. A cost it reports elsewhere is checked as usage.cost is."""

    def journal(self, out, operation_id):
        return [line for line in map(json.loads, filter(None, out.getvalue().splitlines()))
                if line.get('event') == 'preview_provider_paid_post' and line.get('operation_id') == operation_id]

    def test_an_untagged_real_reply_is_priced_from_its_counts_and_marked(self):
        for name, (answer, _sum, expected) in REAL.items():
            for label, value in (('removed', untagged(answer)), ('null', untagged(answer))):
                if label == 'null':
                    value['usage'].update(cost=None, currency=None)
                with self.subTest(reply=name, members=label):
                    accounting = NANOGPT.account(value, ROW, None)
                    self.assertTrue(accounting['usage_valid'], accounting.get('invalid_reason'))
                    self.assertEqual((Decimal(accounting['guard_charge_usd']), Decimal(accounting['configured_price_cost_usd'])),
                                     (expected, expected))
                    self.assertEqual((accounting['provider_estimated_cost_usd'], accounting['vendor_cost_unreported']), (None, True))
                    self.assertIn('the reply carried no cost of its own', accounting['cost_basis'])
        # The 2 December reply's shape: the 18 members of its usage outline (the counts and their two details objects),
        # the service tier, the cache note, and no cost or currency.
        shape = untagged(REAL['a long question written to the cache'][0])
        members = list(bridge.helper.key_values(shape['usage']))
        self.assertEqual((len(members), set(shape) >= {'service_tier', 'x_nanogpt_cache'}), (18, True))
        self.assertFalse({'cost', 'currency'} & {key for key, _inner in members})
        self.assertTrue(NANOGPT.account(shape, ROW, None)['vendor_cost_unreported'])

    def test_an_untagged_reply_settles_is_delivered_and_the_gate_stays_active(self):
        g = gate()
        self.addCleanup(g.close)
        with contextlib.redirect_stdout(io.StringIO()):
            result, _sent = run(g, answer=wire(untagged(REAL['thinking high'][0])))
        self.assertEqual(result['status'], 200)
        self.assertEqual(json.loads(result['body'])['choices'][0]['message']['content'], '$18.00, $36.00, $43.50')
        entry = entry_of(g)
        self.assertEqual((entry['state'], Decimal(entry['held_usd'])), ('settled', Decimal('0.0000484')))
        self.assertEqual((entry['accounting']['vendor_cost_unreported'], entry['accounting']['provider_estimated_cost_usd']),
                         (True, None))
        status = g.status()
        self.assertEqual((status['state'], status['halts'], status['vendor_cost_unreported_streak'],
                          status['today_vendor_cost_unreported']), ('active', [], 1, 1))

    def test_five_in_a_row_halt_and_a_reply_with_its_own_cost_in_between_resets_the_streak(self):
        g = gate()
        self.addCleanup(g.close)
        out = io.StringIO()
        plain = wire(untagged(REAL['thinking high'][0]))
        with contextlib.redirect_stdout(out):
            for number in range(4):
                run(g, answer=plain, operation_id='a-%d' % number)
            self.assertEqual((g.status()['state'], g.status()['vendor_cost_unreported_streak']), ('active', 4))
            run(g, answer=wire(reply()), operation_id='tagged')
            self.assertEqual(g.status()['vendor_cost_unreported_streak'], 0)
            for number in range(4):
                run(g, answer=plain, operation_id='b-%d' % number)
            self.assertEqual((g.status()['state'], g.status()['vendor_cost_unreported_streak']), ('active', 4))
            # The fifth in a row is priced, recorded and delivered like the others; the gate halts after it.
            result, _sent = run(g, answer=plain, operation_id='b-4')
        self.assertEqual(result['status'], 200)
        status = g.status()
        self.assertEqual((status['state'], status['reason'], status['vendor_cost_unreported_streak'],
                          status['today_vendor_cost_unreported']), ('halted', 'vendor_cost_unreported', 5, 9))
        self.assertEqual(status['halts'], [{'reason': 'vendor_cost_unreported', 'at': '2026-10-08T09:00:00+00:00',
                                            'entry_id': 'preview-test:' + SCOPE + ':b-4'}])
        [line] = self.journal(out, 'b-4')
        self.assertEqual((line['halt_reason'], line['authority'], line['status']), ('vendor_cost_unreported', 'halted', 'settled'))
        self.assertIsNone(self.journal(out, 'b-3')[0]['halt_reason'])
        with self.assertRaises(SafetyError) as refused:
            run(g, answer=plain, operation_id='c-0')
        self.assertEqual(str(refused.exception), 'AUTHORITY_HALTED')
        g.activate()
        self.assertEqual((g.status()['state'], g.status()['vendor_cost_unreported_streak']), ('active', 0))
        self.assertEqual(bridge.VENDOR_COST_UNREPORTED_HALT_STREAK, 5)

    def test_a_cost_without_currency_a_currency_without_cost_and_a_dearer_or_unreadable_cost_elsewhere_still_halt(self):
        base = REAL['thinking high'][0]
        listed = REAL['thinking high'][2]
        dearer, unreadable = untagged(base, note=True), untagged(base, note=True)
        dearer['x_nanogpt_pricing']['cost'] = float(listed * 2)
        unreadable['x_nanogpt_pricing']['cost'] = {'usd': 1}
        cost_null = with_usage(base)
        cost_null['usage']['cost'] = None
        currency_null = with_usage(base)
        currency_null['usage']['currency'] = None
        cases = {'currency': (with_usage(base, currency=None), 'currency'),
                 'currency_null': (currency_null, 'currency'),
                 'currency_not_usd_without_cost': (with_usage(base, cost=None, currency='EUR'), 'currency'),
                 'cost_missing': (with_usage(base, cost=None), 'cost_missing'),
                 'cost_null': (cost_null, 'cost_missing'),
                 'cost_above_list_price': (dearer, 'cost_above_list_price'),
                 'cost_unreadable': (unreadable, 'cost_unreadable'),
                 'search_counts': (untagged(with_usage(base, citation_tokens=3)), 'search_counts'),
                 'usage_unknown_field': (untagged(with_usage(base, speed='fast')), 'usage_unknown_field'),
                 'service_tier': ({**untagged(base), 'service_tier': 'priority'}, 'service_tier')}
        for name, (answer, check) in cases.items():
            with self.subTest(name):
                accounting = NANOGPT.account(answer, ROW, None)
                self.assertEqual((accounting['usage_valid'], accounting['invalid_reason'], accounting['guard_charge_usd']),
                                 (False, check, None))
                self.assertNotIn('vendor_cost_unreported', accounting)
                g = gate()
                self.addCleanup(g.close)
                with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SafetyError):
                    run(g, answer=wire(answer))
                status = g.status()
                self.assertEqual((status['state'], status['reason'], status['vendor_cost_unreported_streak']),
                                 ('halted', 'uncertain_charge', 0))
                self.assertEqual((entry_of(g)['state'], entry_of(g)['accounting']['invalid_reason']), ('uncertain', check))
                self.assertEqual(len(status['halts']), 1)

    def test_an_untagged_reply_whose_cost_elsewhere_passes_is_an_ordinary_settled_reply(self):
        answer = untagged(REAL['a long question written to the cache'][0], note=True)
        accounting = NANOGPT.account(answer, ROW, None)
        self.assertEqual((accounting['usage_valid'], Decimal(accounting['guard_charge_usd']), accounting['provider_estimated_cost_usd']),
                         (True, Decimal('0.000653675'), '0.0006536749999999999'))
        self.assertNotIn('vendor_cost_unreported', accounting)
        g = gate()
        self.addCleanup(g.close)
        with contextlib.redirect_stdout(io.StringIO()):
            run(g, answer=wire(untagged(REAL['thinking high'][0])), operation_id='op-0')
            self.assertEqual(g.status()['vendor_cost_unreported_streak'], 1)
            run(g, answer=wire(answer))
        status = g.status()
        self.assertEqual((status['state'], status['vendor_cost_unreported_streak'], status['today_vendor_cost_unreported']),
                         ('active', 0, 1))
        self.assertNotIn('vendor_cost_unreported', entry_of(g)['accounting'])


class RefusalTests(unittest.TestCase):
    def test_nanogpts_real_refusals_are_booked_at_their_hold_and_the_third_in_a_day_halts(self):
        # Both real refusals name no bill; the model id one names the unknown model only inside its details, never as the
        # reply's own model. Each is booked at its whole hold; the gate carries on until the day's third.
        g = gate()
        self.addCleanup(g.close)
        for number, (status, answer) in enumerate(((400, REFUSED_MODEL), (400, REFUSED_EFFORT), (404, REFUSED_MODEL)), 1):
            with self.subTest(number=number):
                with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SafetyError) as booked:
                    # A request of its own each time: the same request refused again would count once.
                    run(g, request(messages=[{'role': 'user', 'content': 'Offline synthetic test %d' % number}]),
                        status=status, answer=wire(answer), operation_id='op-%d' % number)
                self.assertEqual(str(booked.exception), 'PROVIDER_CHARGE_BOOKED_MAX')
                entry = entry_of(g, 'op-%d' % number)
                self.assertEqual((entry['state'], entry['reason'], entry['http_status'], entry['held_usd']),
                                 (bridge.BOOKED_MAX, 'vendor_refused_request', status, entry['reserved_usd']))
                self.assertEqual(entry['vendor_error']['type'], 'invalid_request_error')
                now = g.status()
                self.assertEqual((now['state'], now['today_refused_or_lost']), ('active' if number < 3 else 'halted', number))
        self.assertEqual(g.status()['reason'], 'refused_or_lost_calls_limit')

    def test_a_refusal_naming_usage_a_cost_or_another_model_still_halts_and_one_naming_this_model_is_booked(self):
        cases = {'usage': (400, {**REFUSED_EFFORT, 'usage': {'prompt_tokens': 10}}),
                 'cost': (400, {'error': {**REFUSED_EFFORT['error'], 'cost': 0.0001}}),
                 'pricing_note_cost': (400, {**REFUSED_EFFORT, 'x_nanogpt_pricing': {'cost': 0}}),
                 'another_model': (404, {**REFUSED_MODEL, 'model': 'openai/gpt-6-luna-mini'})}
        for name, (status, answer) in cases.items():
            with self.subTest(name):
                g = gate()
                self.addCleanup(g.close)
                with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SafetyError) as refused:
                    run(g, status=status, answer=wire(answer))
                self.assertEqual(str(refused.exception), 'NEW_CHARGE_UNCERTAIN')
                now = g.status()
                self.assertEqual((now['state'], now['reason'], now['today_refused_or_lost']), ('halted', 'uncertain_charge', 0))
                self.assertEqual(entry_of(g)['state'], 'uncertain')
        g = gate()
        self.addCleanup(g.close)
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SafetyError) as booked:
            run(g, status=400, answer=wire({**REFUSED_EFFORT, 'model': LUNA}))
        self.assertEqual((str(booked.exception), g.status()['state']), ('PROVIDER_CHARGE_BOOKED_MAX', 'active'))

    def test_busy_answers_bill_nothing_and_never_halt(self):
        for status in (429, 503, 529):
            with self.subTest(status=status):
                self.assertTrue(NANOGPT.unbilled_refusal(status, RATE_LIMITED))
                self.assertTrue(NANOGPT.busy_refusal(status, RATE_LIMITED))
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError) as refused:
                    run(g, status=status, answer=RATE_LIMITED)
                self.assertEqual(str(refused.exception), 'PROVIDER_REFUSED_UNBILLED')
                self.assertEqual((g.status()['state'], entry_of(g)['state'], Decimal(entry_of(g)['held_usd'])),
                                 ('active', 'released_unbilled', Decimal(0)))

    def test_a_refusal_that_names_a_bill_or_another_status_is_not_unbilled(self):
        self.assertFalse(NANOGPT.unbilled_refusal(429, {**RATE_LIMITED, 'usage': {'prompt_tokens': 1}}))
        self.assertFalse(NANOGPT.unbilled_refusal(429, {'error': {'message': 'x', 'cost': 0.1}}))
        self.assertFalse(NANOGPT.unbilled_refusal(429, {}))
        for status in (400, 401, 402, 403, 404, 500):
            self.assertFalse(NANOGPT.unbilled_refusal(status, RATE_LIMITED))

    def test_a_refused_key_or_no_credit_halts_under_its_own_name(self):
        cases = ((401, REFUSED_KEY, 'provider_key_refused'), (403, REFUSED_KEY, 'provider_key_refused'),
                 (402, NO_CREDIT_OLD, 'provider_no_credit'), (402, NO_CREDIT_NEW, 'provider_no_credit'))
        for status, answer, reason in cases:
            with self.subTest(status=status, reason=reason):
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError):
                    run(g, status=status, answer=json.loads(json.dumps(answer), parse_float=Decimal))
                status_now = g.status()
                self.assertEqual((status_now['state'], status_now['reason']), ('halted', reason))
                # Nothing is released: the call's whole hold stays counted until root has looked.
                self.assertEqual((entry_of(g)['state'], entry_of(g)['http_status']), ('uncertain', status))
        self.assertEqual(bridge.NO_CREDIT_HALT, 'provider_no_credit')

    def test_only_a_plain_402_is_no_credit(self):
        for answer in (NO_CREDIT_OLD, NO_CREDIT_NEW):
            self.assertTrue(NANOGPT.no_credit(402, answer))
            # The balance a call needed is not a bill.
            self.assertFalse(bridge.helper.names_any_key(answer, bridge.helper.BILLED_KEYS))
        for status in (400, 401, 403, 429, 500, 200):
            self.assertFalse(NANOGPT.no_credit(status, NO_CREDIT_OLD))
        self.assertFalse(NANOGPT.no_credit(402, {**NO_CREDIT_OLD, 'usage': {'prompt_tokens': 1}}))
        self.assertFalse(NANOGPT.no_credit(402, {'error': {'message': 'x', 'cost': 0.01}}))
        self.assertFalse(NANOGPT.no_credit(402, {'requiredBalance': 0.01}))
        self.assertFalse(NANOGPT.no_credit(402, {}))
        self.assertTrue(NANOGPT.key_refused(401, REFUSED_KEY))
        self.assertFalse(NANOGPT.key_refused(402, NO_CREDIT_NEW))
        # The other gates' profiles have no such hook: their halts keep their names.
        for other in ('deepinfra', 'anthropic', 'perplexity', 'bedrock'):
            self.assertFalse(hasattr(bridge.helper.PROFILES[other], 'no_credit'), other)

    def test_a_server_error_without_a_bill_is_booked_at_its_hold(self):
        g = gate()
        self.addCleanup(g.close)
        with self.assertRaises(SafetyError) as booked:
            run(g, status=500, answer={'error': {'message': 'Upstream error', 'type': 'server_error'}})
        self.assertEqual(str(booked.exception), 'PROVIDER_CHARGE_BOOKED_MAX')
        self.assertEqual((g.status()['state'], entry_of(g)['state']), ('active', bridge.BOOKED_MAX))


class ProbeTests(unittest.TestCase):
    def test_the_probe_asks_as_the_app_does_with_a_question_long_enough_to_be_cached(self):
        body = NANOGPT.probe_body(ROW)
        self.assertTrue(NANOGPT.body_valid(body, ROW))
        self.assertEqual((body['model'], body['max_completion_tokens'], body['reasoning_effort']), (LUNA, 1024, ROW.efforts[0]))
        content = body['messages'][0]['content']
        self.assertTrue(content.endswith('Reply exactly: OK'))
        # OpenAI's cache keeps a prompt of 1,024 tokens or more; a token is never longer than a few characters of plain English.
        self.assertGreater(len(content.split()), 1024)
        self.assertLess(len(json.dumps(body)), 16 * 1024)
        self.assertEqual(NANOGPT.reply_text(REAL['thinking high'][0]), '$18.00, $36.00, $43.50')

    def test_the_probe_summary_shows_the_cache_and_nanogpts_own_figure(self):
        answer = REAL['a long question written to the cache'][0]
        changes = {'accounting': self.accounting(answer), 'reply_model': LUNA, 'http_status': 200, 'state': 'settled'}
        summary = bridge.probe_summary({'response': answer, 'row': ROW, 'changes': changes, 'halt_reason': None,
                                        'authority': 'active'}, NANOGPT)
        self.assertEqual((summary['usage']['cache_write_tokens'], summary['usage']['cached_tokens'], summary['usage']['usage_valid']),
                         (5207, 0, True))
        self.assertEqual(Decimal(summary['guard_charge_usd']), Decimal('0.000653675'))
        self.assertEqual(summary['provider_estimated_cost_usd'], '0.0006536749999999999')
        self.assertTrue(summary['model_echoed_exactly'])

    @staticmethod
    def accounting(answer):
        return NANOGPT.account(answer, ROW, None)


if __name__ == '__main__':
    unittest.main()
