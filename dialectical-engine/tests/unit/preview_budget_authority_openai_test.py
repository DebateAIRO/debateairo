"""The v3 spending gate's OpenAI profile: one reviewed row, OpenAI's GPT-6 Luna called at OpenAI itself.

Offline only: temporary directories and fake dispatch functions. No real key, no DNS, no upstream call. The keys below are
made-up values in OpenAI's key shapes, built from pieces so a secret scanner does not read them as keys. The replies and
refusals are written from OpenAI's API reference and its error-code page; none was recorded from OpenAI.
"""
import contextlib
import hashlib
import io
import json
import re
import sys
import unittest
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from preview_budget_authority_fixture import HOST, PEER, SCOPE, Gate, load_bridge  # noqa: E402

bridge = load_bridge()
SafetyError = bridge.helper.SafetyError
OPENAI = bridge.helper.PROFILES['openai']
PARITY = json.loads((Path(__file__).resolve().parent / 'fixtures/preview-model-rows-openai.json').read_text())
LUNA = 'gpt-6-luna'
ROW = OPENAI.rows[LUNA]
CODE = 'Synthetic' + 'Test' + 'Value' + '0123456789' + '_abc-def'  # A made-up test value, not a key.
KEY = 'sk-' + 'proj-' + CODE
SERVICE_KEY = 'sk-' + 'svcacct-' + CODE
DAY = '2026-10-08'
LOWER, UPPER = PARITY['settlement_steps']


def request(**changes):
    """A valid request as the app's adapter sends it (a None value removes the member)."""
    value = {'model': LUNA, 'max_completion_tokens': 8192, 'reasoning_effort': 'high',
             'messages': [{'role': 'user', 'content': 'Offline synthetic test'}], 'store': False,
             'service_tier': 'default'}
    for name, member in changes.items():
        if member is None:
            value.pop(name, None)
        else:
            value[name] = member
    return value


def hold(raw_bytes, bound=32768, upper=False):
    """Written out independently of the gate, from the parity file."""
    price_in, price_out = ((PARITY['reservation']['upper_input_usd_per_m'], PARITY['reservation']['upper_output_usd_per_m'])
                           if upper else (PARITY['rows'][0]['input_usd_per_m'], PARITY['rows'][0]['output_usd_per_m']))
    return (Decimal(raw_bytes + 2048) * Decimal(price_in) + Decimal(bound) * Decimal(price_out)) / Decimal(1000000)


def envelope(value, operation_id='op-1', reserved=None):
    raw = json.dumps(value)
    reserved = hold(len(raw.encode())) if reserved is None else reserved
    return {'scope_id': SCOPE, 'operationId': operation_id, 'requestBody': raw,
            'requestSha256': hashlib.sha256(raw.encode()).hexdigest(), 'reservedUsd': str(reserved)}


def usage(prompt, completion, write=0, read=0, reasoning=0, **more):
    """Every usage member OpenAI's reference lists, in its two details objects too."""
    return {'prompt_tokens': prompt, 'completion_tokens': completion, 'total_tokens': prompt + completion,
            'prompt_tokens_details': {'cached_tokens': read, 'cache_write_tokens': write, 'audio_tokens': 0,
                                      'image_tokens': 0, 'text_tokens': prompt},
            'completion_tokens_details': {'reasoning_tokens': reasoning, 'audio_tokens': 0, 'text_tokens': completion - reasoning,
                                          'accepted_prediction_tokens': 0, 'rejected_prediction_tokens': 0}, **more}


def reply(prompt=1000, completion=50, **changes):
    """A Chat Completions answer as OpenAI's reference shows it (a None value removes the member)."""
    value = {'id': 'chatcmpl-synthetic', 'object': 'chat.completion', 'created': 1797000000, 'model': LUNA,
             'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': 'OK', 'refusal': None, 'annotations': []},
                          'logprobs': None, 'finish_reason': 'stop'}],
             'usage': usage(prompt, completion), 'service_tier': 'default', 'system_fingerprint': None}
    for name, member in changes.items():
        if member is None:
            value.pop(name, None)
        else:
            value[name] = member
    return value


def error(code, kind, message='Synthetic refusal text'):
    return {'error': {'message': message, 'type': kind, 'param': None, 'code': code}}


# OpenAI's refusals, as its error-code page describes them.
REFUSED_KEY = error('invalid_api_key', 'invalid_request_error', 'Incorrect API key provided.')
REFUSED_COUNTRY = error('unsupported_country_region_territory', 'request_forbidden', 'Country, region, or territory not supported')
RATE_LIMITED = error('rate_limit_exceeded', 'tokens', 'Rate limit reached for gpt-6-luna on tokens per min (TPM).')
SLOW_DOWN = error('slow_down', 'server_error', 'Please reduce your request rate.')
NO_CREDIT = {name: error(name, name if name == 'insufficient_quota' else 'insufficient_quota',
                         'You exceeded your current quota, please check your plan and billing details.')
             for name in ('insufficient_quota', 'credit_balance_exhausted', 'organization_spend_limit_exceeded',
                          'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded', 'organization_usage_limit_exceeded')}
BAD_REQUEST = error('unsupported_parameter', 'invalid_request_error', "Unsupported parameter: 'temperature'.")
NOT_FOUND = error('model_not_found', 'invalid_request_error', 'The model does not exist or you do not have access to it.')


def gate(**go_changes):
    go = {'provider': 'openai', 'enabled_models': [LUNA], 'max_concurrent_calls': 4, 'daily_budget_usd': '5.50'}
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
    with contextlib.redirect_stdout(io.StringIO()):
        return g.bridge.execute_request(g.private, g.go_path, envelope(value or request(), operation_id), **options), sent


def entry_of(g, operation_id='op-1', day=DAY):
    return g.day(day)['entries']['preview-test:' + SCOPE + ':' + operation_id]


def wire(answer):
    """As the gate's transport parses a reply: floats as Decimals."""
    return json.loads(json.dumps(answer), parse_float=Decimal)


class ParityTests(unittest.TestCase):
    def test_the_profile_is_reviewed_and_equals_the_parity_file(self):
        self.assertIs(bridge.profile_of('openai'), OPENAI)
        self.assertEqual(PARITY['provider'], 'openai')
        self.assertEqual((OPENAI.host, OPENAI.path_for(ROW)), ('api.openai.com', '/v1/chat/completions'))
        self.assertEqual(list(OPENAI.rows), [LUNA])
        row = PARITY['rows'][0]
        self.assertEqual((ROW.model, ROW.maker, str(ROW.input_usd_per_m), str(ROW.output_usd_per_m), ROW.output_bound,
                          list(ROW.efforts), ROW.json_object, ROW.sampling),
                         (row['model'], row['maker'], row['input_usd_per_m'], row['output_usd_per_m'], row['output_bound'],
                          row['efforts'], row['json_object'], None))
        self.assertEqual((ROW.input_usd_per_m * 1000, ROW.output_usd_per_m * 1000),
                         (row['input_nano_usd_per_token'], row['output_nano_usd_per_token']))
        self.assertEqual([(step.prompt_tokens_up_to, str(step.input_usd_per_m), str(step.cache_write_usd_per_m),
                           str(step.cache_read_usd_per_m), str(step.output_usd_per_m)) for step in OPENAI.settlement_steps],
                         [(step['prompt_tokens_up_to'], step['input_usd_per_m'], step['cache_write_usd_per_m'],
                           step['cache_read_usd_per_m'], step['output_usd_per_m']) for step in PARITY['settlement_steps']])
        reservation = PARITY['reservation']
        self.assertEqual((OPENAI.max_request_bytes, str(OPENAI.per_call_cap_usd), OPENAI.RESERVATION_OVERHEAD_BYTES,
                          OPENAI.settlement_steps[0].prompt_tokens_up_to),
                         (reservation['worst_case_request_bytes'], reservation['per_call_cap_usd'], reservation['overhead_bytes'],
                          reservation['step_tokens']))
        self.assertEqual(tuple(str(price) for price in OPENAI.ceiling_prices(ROW)),
                         (reservation['upper_input_usd_per_m'], reservation['upper_output_usd_per_m']))
        final = PARITY['final_writer']
        self.assertEqual((OPENAI.final_writer_max_request_bytes, str(OPENAI.final_writer_per_call_cap_usd),
                          ROW.final_writer_output_bound),
                         (final['request_bytes'], final['per_call_cap_usd'], final['rows'][0]['output_bound']))

    def test_the_prices_are_nanogpts_for_the_same_model(self):
        nanogpt = bridge.helper.PROFILES['nanogpt']
        self.assertEqual(OPENAI.settlement_steps, nanogpt.settlement_steps)
        self.assertEqual(OPENAI.UPPER_HOLD_PRICES, nanogpt.UPPER_HOLD_PRICES)
        other = nanogpt.rows['openai/gpt-6-luna']
        self.assertEqual(ROW._replace(model=other.model), other)

    def test_the_hold_price_is_never_below_what_an_input_token_can_cost(self):
        for step, held in zip(OPENAI.settlement_steps, (ROW.input_usd_per_m, OPENAI.UPPER_HOLD_PRICES[0])):
            self.assertGreaterEqual(held, max(step.input_usd_per_m, step.cache_write_usd_per_m, step.cache_read_usd_per_m))
        self.assertEqual(ROW.output_usd_per_m, OPENAI.settlement_steps[0].output_usd_per_m)
        self.assertEqual(OPENAI.UPPER_HOLD_PRICES[1], OPENAI.settlement_steps[1].output_usd_per_m)

    def test_the_worst_cases_are_the_parity_files_and_stay_under_the_caps(self):
        row, final = PARITY['rows'][0], PARITY['final_writer']['rows'][0]
        self.assertEqual(hold(262144), Decimal(row['worst_case_reservation_usd']))
        self.assertEqual(bridge.worst_case_reservation(OPENAI, ROW), Decimal(row['ceiling_reservation_usd']))
        self.assertEqual(bridge.worst_case_reservation(OPENAI, ROW, 'FINAL_WRITER'), Decimal(final['worst_case_reservation_usd']))
        self.assertLessEqual(bridge.worst_case_reservation(OPENAI, ROW), OPENAI.per_call_cap_usd)
        self.assertLessEqual(bridge.worst_case_reservation(OPENAI, ROW, 'FINAL_WRITER'), OPENAI.final_writer_per_call_cap_usd)

    def test_bytes_plus_overhead_up_to_the_step_reserve_at_the_row_and_one_more_at_the_upper_step(self):
        step = PARITY['reservation']['step_tokens']
        self.assertEqual(OPENAI.reservation_prices(ROW, None, step - 2048), (ROW.input_usd_per_m, ROW.output_usd_per_m))
        self.assertEqual(OPENAI.reservation_prices(ROW, None, step - 2047), OPENAI.UPPER_HOLD_PRICES)
        self.assertEqual(OPENAI.reservation_prices(ROW, None), OPENAI.UPPER_HOLD_PRICES)  # An unknown size.

    def test_the_gate_paths_name_this_gates_own_folder_and_go(self):
        self.assertEqual(bridge.GATE_PATHS['openai'], ('/var/lib/debateai-v3-preview/provider-openai-authority-v1',
                                                       '/etc/debateai-v3-preview/provider-openai-go-v1.json'))
        self.assertEqual(len({path for pair in bridge.GATE_PATHS.values() for path in pair}), 2 * len(bridge.GATE_PATHS))


class RequestTests(unittest.TestCase):
    def test_only_the_exact_body_is_accepted(self):
        self.assertTrue(OPENAI.body_valid(request(), ROW))
        for effort in ROW.efforts:
            self.assertTrue(OPENAI.body_valid(request(reasoning_effort=effort), ROW))
        self.assertEqual(list(ROW.efforts), ['high', 'medium', 'low', 'none'])
        refused = {
            # Each member missing.
            'no model': request(model=None), 'no max_completion_tokens': request(max_completion_tokens=None),
            'no reasoning_effort': request(reasoning_effort=None), 'no messages': request(messages=None),
            'no store': request(store=None), 'no service_tier': request(service_tier=None),
            # store: only the boolean false.
            'store true': request(store=True), 'store 0': request(store=0), 'store "false"': request(store='false'),
            'store null': {**request(), 'store': None},
            # service_tier: only "default".
            'tier auto': request(service_tier='auto'), 'tier priority': request(service_tier='priority'),
            'tier flex': request(service_tier='flex'), 'tier scale': request(service_tier='scale'),
            'tier Default': request(service_tier='Default'), 'tier null': {**request(), 'service_tier': None},
            'tier list': request(service_tier=['default']),
            # Every other wrong value or member.
            'effort xhigh': request(reasoning_effort='xhigh'), 'effort max': request(reasoning_effort='max'),
            'effort minimal': request(reasoning_effort='minimal'), 'effort null': {**request(), 'reasoning_effort': None},
            'max_tokens instead': request(max_completion_tokens=None, max_tokens=8192), 'max_tokens too': request(max_tokens=8192),
            'limit 0': request(max_completion_tokens=0), 'limit above the bound': request(max_completion_tokens=32769),
            'limit bool': request(max_completion_tokens=True), 'limit float': request(max_completion_tokens=8192.0),
            'NanoGPT id': request(model='openai/gpt-6-luna'), 'Amazon id': request(model='us.openai.gpt-6-luna'),
            'dated id': request(model='gpt-6-luna-2026-11-01'), 'stream': request(stream=True), 'temperature': request(temperature=1),
            'top_p': request(top_p=1), 'n': request(n=1), 'tools': request(tools=[]), 'user': request(user='x'),
            'metadata': request(metadata={}), 'json mode': request(response_format={'type': 'json_object'}),
            'cache key': request(prompt_cache_key='0' * 32), 'implicit cache': request(prompt_cache_options={'mode': 'implicit'}),
            'no messages in the list': request(messages=[]), 'tool role': request(messages=[{'role': 'tool', 'content': 'x'}]),
            'parts without explicit mode': request(messages=[{'role': 'user', 'content': [{'type': 'text', 'text': 'x'}]}]),
        }
        for label, value in refused.items():
            with self.subTest(label):
                self.assertFalse(OPENAI.body_valid(value, ROW))
        self.assertFalse(OPENAI.body_valid([], ROW))

    def test_the_explicit_cache_mode_and_the_marked_system_parts_are_taken_as_on_the_other_luna_gates(self):
        parts = [{'type': 'text', 'text': 'Frame', 'prompt_cache_breakpoint': {'mode': 'explicit'}},
                 {'type': 'text', 'text': 'Step'}]
        marked = request(prompt_cache_options={'mode': 'explicit'},
                         messages=[{'role': 'system', 'content': parts}, {'role': 'user', 'content': 'Question'}])
        self.assertTrue(OPENAI.body_valid(request(prompt_cache_options={'mode': 'explicit'}), ROW))
        self.assertTrue(OPENAI.body_valid(marked, ROW))
        self.assertFalse(OPENAI.body_valid({**marked, 'store': True}, ROW))
        self.assertFalse(OPENAI.body_valid(request(messages=marked['messages']), ROW))  # Parts need the explicit mode.

    def test_the_other_gates_still_refuse_the_two_openai_members(self):
        bedrock, nanogpt = bridge.helper.PROFILES['bedrock'], bridge.helper.PROFILES['nanogpt']
        bedrock_body = {k: v for k, v in request(model='us.openai.gpt-6-luna').items() if k not in ('store', 'service_tier')}
        nanogpt_body = {**bedrock_body, 'model': 'openai/gpt-6-luna'}
        self.assertTrue(bedrock.body_valid(bedrock_body, bedrock.rows['us.openai.gpt-6-luna']))
        self.assertTrue(nanogpt.body_valid(nanogpt_body, nanogpt.rows['openai/gpt-6-luna']))
        for extra in ({'store': False}, {'service_tier': 'default'}, {'store': False, 'service_tier': 'default'}):
            self.assertFalse(bedrock.body_valid({**bedrock_body, **extra}, bedrock.rows['us.openai.gpt-6-luna']))
            self.assertFalse(nanogpt.body_valid({**nanogpt_body, **extra}, nanogpt.rows['openai/gpt-6-luna']))

    def test_a_call_goes_out_unchanged_with_both_members_and_the_bearer_key_and_is_settled_at_list_prices(self):
        g = gate()
        self.addCleanup(g.close)
        result, sent = run(g, answer=reply(prompt=1000, completion=50))
        # The gate sends its own canonical bytes of the accepted body: the same members, nothing added or dropped.
        self.assertEqual(json.loads(sent['payload']), request())
        self.assertIs(json.loads(sent['payload'])['store'], False)
        self.assertEqual(json.loads(sent['payload'])['service_tier'], 'default')
        self.assertEqual(sent['payload'], OPENAI.request_bytes(request()))
        self.assertEqual(OPENAI.auth_headers(sent['key']), {'Authorization': 'Bearer ' + KEY})
        self.assertEqual(result['status'], 200)
        entry = entry_of(g)
        expected = (Decimal(1000) * Decimal(LOWER['input_usd_per_m']) + Decimal(50) * Decimal(LOWER['output_usd_per_m'])) / Decimal(1000000)
        self.assertEqual((entry['state'], Decimal(entry['held_usd'])), ('settled', expected))
        self.assertEqual(g.status()['state'], 'active')

    def test_a_body_without_either_member_is_refused_before_anything_is_reserved_or_sent(self):
        for label, value in (('no store', request(store=None)), ('store true', request(store=True)),
                             ('no tier', request(service_tier=None)), ('tier auto', request(service_tier='auto'))):
            with self.subTest(label):
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError) as refused:
                    run(g, value, dispatch=lambda *_: self.fail('sent'))
                self.assertEqual(str(refused.exception), 'REQUEST_PARAMETERS_INVALID')
                self.assertIsNone(g.day(DAY))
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
    def test_only_a_project_or_service_account_key_is_sent(self):
        for key in (KEY, SERVICE_KEY, 'sk-' + 'proj-' + 'a' * 20, 'sk-' + 'proj-' + 'A_b-' * 126):
            with self.subTest(key=key[:12]):
                self.assertTrue(re.fullmatch(OPENAI.key_pattern, key))
                g = gate()
                self.addCleanup(g.close)
                result, sent = run(g, key_loader=lambda _private, key=key: key)
                self.assertEqual((result['status'], sent['key']), (200, key))
        self.assertEqual(len('sk-' + 'proj-' + 'A_b-' * 126), 512)
        refused = {
            'an admin key': 'sk-' + 'admin-' + CODE,
            'the older plain key': 'sk-' + CODE,
            'a project key one character short': 'sk-' + 'proj-' + 'a' * 19,
            'a key longer than the gate reads': 'sk-' + 'proj-' + 'a' * 505,
            'a dot in the code': 'sk-' + 'proj-' + CODE + '.x',
            'a space in the code': 'sk-' + 'proj-' + CODE + ' x',
            'upper-case kind': 'sk-' + 'PROJ-' + CODE,
            'an underscore after sk': 'sk_' + 'proj-' + CODE,
            'a NanoGPT key': 'sk-' + 'nano-' + '0123abcd-4567-89ef-0123-' + '456789abcdef',
            'an Anthropic key': 'sk-ant-' + 'api03-synthetic0123456789',
            'an Amazon Bedrock key': 'AB' + 'SK' + 'U3ludGhldGljVGVzdFZhbHVl',
            'a Perplexity key': 'pp' + 'lx-' + 'Synthetic0123456789abcdef',
            'a DeepInfra-like key': 'synthetic' + '-key-' + '0123456789',
        }
        for label, key in refused.items():
            with self.subTest(key=label):
                self.assertIsNone(re.fullmatch(OPENAI.key_pattern, key))
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError):
                    run(g, key_loader=lambda _private, key=key: key, dispatch=lambda *_: self.fail('sent'))
                self.assertEqual(g.status()['state'], 'active')
                self.assertIsNone(g.day(DAY))

    def test_no_other_gate_takes_an_openai_key(self):
        for key in (KEY, SERVICE_KEY, 'sk-' + 'admin-' + CODE):
            for other in ('deepinfra', 'anthropic', 'perplexity', 'bedrock', 'nanogpt'):
                pattern = getattr(bridge.helper.PROFILES[other], 'key_pattern', None)
                self.assertFalse(pattern is not None and re.fullmatch(pattern, key), (other, key[:10]))

    def test_every_openai_key_shape_in_a_reply_is_blanked(self):
        shapes = [KEY, SERVICE_KEY, 'sk-' + 'admin-' + CODE, 'sk-' + CODE]
        message = 'keys ' + ' and '.join(shapes)
        text = bridge.helper.redact({'error': {'message': message}}, 'unrelated-key-value', OPENAI.redaction_patterns)
        self.assertEqual(text, {'error': {'message': 'keys ' + ' and '.join(['[REDACTED]'] * len(shapes))}})
        for shape in shapes:
            self.assertNotIn(CODE, json.dumps(bridge.helper.redact({'note': shape}, 'unrelated-key-value', OPENAI.redaction_patterns)))
        # A short sk- word is not a key and stays.
        self.assertEqual(bridge.helper.redact('sk-short', 'unrelated-key-value', OPENAI.redaction_patterns), 'sk-short')
        # What an unbilled release keeps of OpenAI's message never carries the key either.
        summary = bridge.helper.vendor_error_summary(error('invalid_api_key', 'invalid_request_error', 'Incorrect API key provided: ' + KEY))
        self.assertNotIn(CODE, json.dumps(summary))


class AccountingTests(unittest.TestCase):
    def charge(self, answer):
        return OPENAI.account(answer, ROW, None)

    def test_each_kind_of_token_is_charged_at_its_own_price_of_the_lower_step(self):
        accounting = self.charge(reply(usage=usage(5000, 300, write=3000, read=1500, reasoning=200)))
        expected = (Decimal(500) * Decimal(LOWER['input_usd_per_m']) + Decimal(3000) * Decimal(LOWER['cache_write_usd_per_m'])
                    + Decimal(1500) * Decimal(LOWER['cache_read_usd_per_m']) + Decimal(300) * Decimal(LOWER['output_usd_per_m'])) / Decimal(1000000)
        self.assertTrue(accounting['usage_valid'], accounting.get('invalid_reason'))
        self.assertEqual(Decimal(accounting['guard_charge_usd']), expected)
        self.assertEqual((accounting['price_step'], accounting['cache_write_tokens'], accounting['cache_read_tokens'],
                          accounting['reasoning_tokens'], accounting['billed_output_tokens']), ('up_to_272k', 3000, 1500, 200, 300))
        self.assertEqual((accounting['provider_estimated_cost_usd'], accounting['cost_basis']),
                         (None, 'OpenAI list prices at the prompt-size step; OpenAI reports no cost'))
        self.assertNotIn('vendor_cost_unreported', accounting)

    def test_a_prompt_above_the_step_is_charged_at_the_upper_step_and_exactly_at_it_at_the_lower(self):
        at = self.charge(reply(usage=usage(272000, 10, write=2000, read=1000)))
        above = self.charge(reply(usage=usage(272001, 10, write=2000, read=1000)))
        self.assertEqual((at['price_step'], above['price_step']), ('up_to_272k', 'over_272k'))

        def priced(step, prompt):
            return (Decimal(prompt - 3000) * Decimal(step['input_usd_per_m']) + Decimal(2000) * Decimal(step['cache_write_usd_per_m'])
                    + Decimal(1000) * Decimal(step['cache_read_usd_per_m']) + Decimal(10) * Decimal(step['output_usd_per_m'])) / Decimal(1000000)
        self.assertEqual(Decimal(at['guard_charge_usd']), priced(LOWER, 272000))
        self.assertEqual(Decimal(above['guard_charge_usd']), priced(UPPER, 272001))

    def test_a_full_cache_write_never_costs_more_than_the_hold(self):
        for raw_bytes, upper in ((6000, False), (262144, False), (1048576, True)):
            tokens = raw_bytes + 2048
            bound = 128000 if upper else 32768
            accounting = self.charge(reply(usage=usage(tokens, bound, write=tokens)))
            self.assertTrue(accounting['usage_valid'])
            self.assertLessEqual(Decimal(accounting['guard_charge_usd']), hold(raw_bytes, bound=bound, upper=upper))

    def test_details_may_be_absent_or_null_and_the_reply_tier_default_or_absent(self):
        plain = self.charge(reply(usage={'prompt_tokens': 100, 'completion_tokens': 20, 'total_tokens': 120}))
        self.assertTrue(plain['usage_valid'])
        nulls = self.charge(reply(usage={'prompt_tokens': 100, 'completion_tokens': 20, 'total_tokens': 120,
                                         'prompt_tokens_details': None, 'completion_tokens_details': {'reasoning_tokens': None}}))
        self.assertEqual(nulls['guard_charge_usd'], plain['guard_charge_usd'])
        no_tier = self.charge(reply(usage={'prompt_tokens': 100, 'completion_tokens': 20}, service_tier=None))
        self.assertEqual((no_tier['usage_valid'], no_tier['guard_charge_usd']), (True, plain['guard_charge_usd']))

    def test_a_usage_the_profile_does_not_understand_is_uncertain_and_names_its_check(self):
        cases = {
            'usage_missing': reply(usage=None),
            'usage_unknown_field': reply(usage=usage(100, 20, speed='fast')),
            'usage_unknown_field_cost': reply(usage=usage(100, 20, cost=0.0001)),
            'usage_unknown_field_null_cost': reply(usage=usage(100, 20, cost=None)),
            'usage_unknown_field_top_cost': reply(cost=0.0001),
            'usage_unknown_field_estimated_cost': reply(estimated_cost='0.0001'),
            'usage_unknown_field_nested_cost': reply(billing={'cost': {'usd': 1}}),
            'token_counts': reply(usage={**usage(100, 20), 'prompt_tokens': '100'}),
            'prompt_tokens_details': reply(usage={**usage(100, 20), 'prompt_tokens_details': {'cached_tokens': 0, 'new_kind_tokens': 1}}),
            'prompt_tokens_details_audio': reply(usage={**usage(100, 20), 'prompt_tokens_details': {'audio_tokens': 3}}),
            'prompt_tokens_details_image': reply(usage={**usage(100, 20), 'prompt_tokens_details': {'image_tokens': 4}}),
            'completion_tokens_details': reply(usage={**usage(100, 20), 'completion_tokens_details': {'reasoning_tokens': 0, 'audio_tokens': 5}}),
            'completion_tokens_details_prediction': reply(usage={**usage(100, 20), 'completion_tokens_details': {'accepted_prediction_tokens': 1}}),
            'completion_tokens_details_rejected': reply(usage={**usage(100, 20), 'completion_tokens_details': {'rejected_prediction_tokens': 2}}),
            'cache_counts': reply(usage=usage(100, 20, write=80, read=30)),
            'token_total': reply(usage={**usage(100, 20), 'total_tokens': 999}),
            'service_tier': reply(service_tier='priority'),
            'service_tier_flex': reply(service_tier='flex'),
            'service_tier_auto': reply(service_tier='auto'),
        }
        for name, answer in cases.items():
            with self.subTest(name=name):
                accounting = self.charge(answer)
                self.assertFalse(accounting['usage_valid'])
                self.assertIsNone(accounting['guard_charge_usd'])
                self.assertEqual(accounting['invalid_reason'],
                                 re.sub(r'_(cost|null_cost|top_cost|estimated_cost|nested_cost|audio|image|prediction|rejected|flex|auto)$', '', name))
                self.assertIn('reply', accounting['reply_shape'])

    def test_a_cost_member_or_another_tier_halts_and_a_reply_without_usage_is_booked_at_its_hold(self):
        for label, answer in (('a cost in usage', reply(usage=usage(100, 20, cost=0.0001))),
                              ('a cost beside usage', reply(cost=0.0001)),
                              ('a cost and no usage', reply(usage=None, cost=0.0001)),
                              ('the priority tier', reply(service_tier='priority')),
                              ('an unknown member', reply(usage=usage(100, 20, speed='fast')))):
            with self.subTest(label):
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError):
                    run(g, answer=wire(answer))
                status = g.status()
                self.assertEqual((status['state'], status['reason']), ('halted', 'uncertain_charge'))
                entry = entry_of(g)
                self.assertEqual((entry['state'], Decimal(entry['held_usd'])), ('uncertain', Decimal(entry['reserved_usd'])))
        g = gate()
        self.addCleanup(g.close)
        with self.assertRaises(SafetyError) as booked:
            run(g, answer=reply(usage=None))
        self.assertEqual(str(booked.exception), 'PROVIDER_CHARGE_BOOKED_MAX')
        self.assertEqual((g.status()['state'], entry_of(g)['state']), ('active', bridge.BOOKED_MAX))

    def test_answers_without_a_cost_of_their_own_are_ordinary_and_never_pile_up_to_a_halt(self):
        g = gate()
        self.addCleanup(g.close)
        for number in range(bridge.VENDOR_COST_UNREPORTED_HALT_STREAK + 2):
            result, _sent = run(g, operation_id='op-%d' % number,
                                answer=wire(reply(usage=usage(4000, 120, write=1000, read=2000, reasoning=80))))
            self.assertEqual(result['status'], 200)
        status = g.status()
        self.assertEqual((status['state'], status['vendor_cost_unreported_streak'], status['today_vendor_cost_unreported']),
                         ('active', 0, 0))

    def test_the_id_with_a_builds_date_after_it_is_the_same_model_at_the_same_price(self):
        dated = reply(model=LUNA + '-2026-12-01')
        self.assertEqual(OPENAI.reply_model(dated), LUNA)
        self.assertEqual(OPENAI.account(dated, ROW, None), OPENAI.account(reply(), ROW, None))
        g = gate()
        self.addCleanup(g.close)
        self.assertEqual(run(g, answer=dated)[0]['status'], 200)
        self.assertEqual((entry_of(g)['state'], g.status()['state']), ('settled', 'active'))
        for other in ('gpt-6-terra-2026-12-01', LUNA + '-2026-12-01-x', LUNA + '-20261201', LUNA + '-mini', None, 7):
            with self.subTest(name=other):
                self.assertEqual(OPENAI.reply_model({'model': other}), other)

    def test_another_model_name_in_the_reply_halts(self):
        for named in ('openai/gpt-6-luna', 'us.openai.gpt-6-luna', 'gpt-6-terra-2026-11-01', 'gpt-6-luna-mini'):
            with self.subTest(named=named):
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError):
                    run(g, answer=reply(model=named))
                self.assertEqual(g.status()['state'], 'halted')


class RefusalTests(unittest.TestCase):
    def test_a_refused_key_or_country_halts_under_its_own_name(self):
        for status, answer in ((401, REFUSED_KEY), (403, REFUSED_KEY), (403, REFUSED_COUNTRY)):
            with self.subTest(status=status, code=answer['error']['code']):
                self.assertTrue(OPENAI.key_refused(status, answer))
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError):
                    run(g, status=status, answer=answer)
                now = g.status()
                self.assertEqual((now['state'], now['reason']), ('halted', 'provider_key_refused'))
                # Nothing is released: the call's whole hold stays counted until root has looked.
                self.assertEqual((entry_of(g)['state'], entry_of(g)['http_status']), ('uncertain', status))
        self.assertFalse(OPENAI.key_refused(403, {**REFUSED_COUNTRY, 'usage': {'prompt_tokens': 1}}))
        self.assertFalse(OPENAI.key_refused(401, {}))
        self.assertFalse(hasattr(OPENAI, 'no_credit'))

    def test_every_429_and_503_and_529_bills_nothing_and_never_halts(self):
        cases = [(429, RATE_LIMITED), (503, SLOW_DOWN), (529, error('overloaded', 'server_error'))]
        cases += [(429, answer) for answer in NO_CREDIT.values()]
        cases += [(429, {'error': {'message': 'You exceeded your current quota.', 'type': 'insufficient_quota', 'code': None}})]
        for status, answer in cases:
            label = answer['error']['code'] or answer['error']['type']
            with self.subTest(status=status, code=label):
                self.assertTrue(OPENAI.unbilled_refusal(status, answer))
                self.assertTrue(OPENAI.busy_refusal(status, answer))
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError) as refused:
                    run(g, status=status, answer=answer)
                self.assertEqual(str(refused.exception), 'PROVIDER_REFUSED_UNBILLED')
                entry = entry_of(g)
                self.assertEqual((g.status()['state'], entry['state'], Decimal(entry['held_usd']), entry['http_status']),
                                 ('active', 'released_unbilled', Decimal(0), status))
                # OpenAI's error type and code stay on the record, so the owner can tell no credit from a busy model.
                self.assertEqual((entry['vendor_error']['type'], entry['vendor_error']['code']),
                                 (answer['error']['type'], answer['error']['code']))

    def test_a_refusal_that_names_a_bill_or_carries_no_error_is_not_unbilled(self):
        credit = NO_CREDIT['insufficient_quota']
        self.assertFalse(OPENAI.unbilled_refusal(429, {**credit, 'usage': {'prompt_tokens': 1}}))
        self.assertFalse(OPENAI.unbilled_refusal(429, {'error': {**credit['error'], 'cost': 0.1}}))
        self.assertFalse(OPENAI.unbilled_refusal(429, {'error': {**credit['error'], 'prompt_tokens': 1}}))
        self.assertFalse(OPENAI.unbilled_refusal(429, {}))
        for status in (400, 401, 402, 403, 404, 500, 502):
            self.assertFalse(OPENAI.unbilled_refusal(status, credit))
        g = gate()
        self.addCleanup(g.close)
        with self.assertRaises(SafetyError):
            run(g, status=429, answer={**credit, 'usage': {'prompt_tokens': 1}})
        self.assertEqual(g.status()['state'], 'halted')

    def test_months_without_credit_never_halt_the_gate_and_an_answer_ends_the_rest(self):
        # Two days of OpenAI saying the credit is gone, a call each time the cool-off has let one through (its window
        # grows to COOL_OFF_MAX_SECONDS and stays there): every refusal is released at $0 and the gate stays active. No
        # count halts it: not the unsent streak (a busy refusal never grows it), not the day's call limit (a release does
        # not count toward it), not the refused-or-lost count (a release is not a booking). Then the credit is back and
        # the next answer settles and ends the model's cool-off.
        g = gate(max_paid_posts_per_day=3, open_days=31)
        self.addCleanup(g.close)
        start, released, cooled = g.clock.moment, 0, 0
        credit = NO_CREDIT['insufficient_quota']
        for number in range(2 * 24 * 6):
            try:
                run(g, status=429, answer=credit, operation_id='op-%d' % number)
            except SafetyError as refused:
                code = str(refused)
                self.assertIn(code, ('PROVIDER_REFUSED_UNBILLED', 'MODEL_COOLING'))
                released += code == 'PROVIDER_REFUSED_UNBILLED'
                cooled += code == 'MODEL_COOLING'
            g.clock.moment += timedelta(seconds=bridge.COOL_OFF_MAX_SECONDS + 1)
        self.assertEqual((released, cooled), (2 * 24 * 6, 0))
        status = g.status()
        self.assertEqual((status['state'], status['halts'], status['unsent_streak'], status['today_refused_or_lost']),
                         ('active', [], 0, 0))
        self.assertGreater(status['today_unbilled_releases'], 0)
        self.assertGreaterEqual(status['cooling'][LUNA]['refusals'], released - 1)
        self.assertEqual(status['cooling'][LUNA]['window_seconds'], bridge.COOL_OFF_MAX_SECONDS)
        result, _sent = run(g, operation_id='back')
        self.assertEqual(result['status'], 200)
        status = g.status()
        self.assertEqual((status['state'], status['today_posts'], status['cooling']), ('active', 1, {}))
        self.assertGreater(g.clock.moment - start, timedelta(days=2))

    def test_a_refused_request_is_booked_at_its_hold_and_the_third_in_a_day_halts(self):
        g = gate()
        self.addCleanup(g.close)
        for number, (status, answer) in enumerate(((400, BAD_REQUEST), (404, NOT_FOUND), (400, BAD_REQUEST)), 1):
            with self.subTest(number=number):
                with self.assertRaises(SafetyError) as booked:
                    run(g, request(messages=[{'role': 'user', 'content': 'Offline synthetic test %d' % number}]),
                        status=status, answer=answer, operation_id='op-%d' % number)
                self.assertEqual(str(booked.exception), 'PROVIDER_CHARGE_BOOKED_MAX')
                entry = entry_of(g, 'op-%d' % number)
                self.assertEqual((entry['state'], entry['reason'], entry['http_status'], entry['held_usd']),
                                 (bridge.BOOKED_MAX, 'vendor_refused_request', status, entry['reserved_usd']))
                self.assertEqual(entry['vendor_error']['type'], 'invalid_request_error')
                now = g.status()
                self.assertEqual((now['state'], now['today_refused_or_lost']), ('active' if number < 3 else 'halted', number))
        self.assertEqual(g.status()['reason'], 'refused_or_lost_calls_limit')

    def test_a_server_error_without_a_bill_is_booked_at_its_hold(self):
        for status in (500, 502):
            with self.subTest(status=status):
                g = gate()
                self.addCleanup(g.close)
                with self.assertRaises(SafetyError) as booked:
                    run(g, status=status, answer=error(None, 'server_error', 'The server had an error.'))
                self.assertEqual(str(booked.exception), 'PROVIDER_CHARGE_BOOKED_MAX')
                self.assertEqual((g.status()['state'], entry_of(g)['state']), ('active', bridge.BOOKED_MAX))


class ProbeTests(unittest.TestCase):
    def test_the_probe_asks_as_the_app_does_with_both_members_and_a_question_long_enough_to_be_cached(self):
        body = OPENAI.probe_body(ROW)
        self.assertTrue(OPENAI.body_valid(body, ROW))
        self.assertEqual((body['model'], body['max_completion_tokens'], body['reasoning_effort'], body['store'], body['service_tier']),
                         (LUNA, 1024, ROW.efforts[0], False, 'default'))
        content = body['messages'][0]['content']
        self.assertTrue(content.endswith('Reply exactly: OK'))
        # OpenAI's cache keeps a prompt of 1,024 tokens or more; a token is never longer than a few characters of plain English.
        self.assertGreater(len(content.split()), 1024)
        self.assertLess(len(json.dumps(body)), 16 * 1024)
        self.assertEqual(OPENAI.reply_text(reply()), 'OK')
        self.assertEqual(OPENAI.reply_text(NO_CREDIT['insufficient_quota']),
                         'You exceeded your current quota, please check your plan and billing details.')

    def test_the_probe_summary_shows_the_cache_counts(self):
        answer = reply(usage=usage(2100, 5, write=2048))
        changes = {'accounting': OPENAI.account(answer, ROW, None), 'reply_model': LUNA, 'http_status': 200, 'state': 'settled'}
        summary = bridge.probe_summary({'response': answer, 'row': ROW, 'changes': changes, 'halt_reason': None,
                                        'authority': 'active'}, OPENAI)
        self.assertEqual((summary['provider'], summary['usage']['cache_write_tokens'], summary['usage']['usage_valid']),
                         ('openai', 2048, True))
        self.assertIsNone(summary['provider_estimated_cost_usd'])
        self.assertTrue(summary['model_echoed_exactly'])


if __name__ == '__main__':
    unittest.main()
