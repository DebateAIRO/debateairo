"""The prompt-cache members the gates take: DeepInfra's prompt_cache_key, and OpenAI's explicit cache mode (with or without
one breakpoint on the system message) on the Amazon Bedrock and NanoGPT gates.

Offline only: temporary directories and fake dispatch functions. No real key, no DNS, no upstream call. The bodies are the
shared parity file tests/unit/fixtures/prompt-cache-bodies.json, which the app's guarded fetch is held to as well
(tests/unit/prompt-cache.test.ts). The keys below are made-up values in each vendor's key shape, built from pieces so a
secret scanner does not read them as keys.
"""
import contextlib
import hashlib
import io
import json
import sys
import unittest
from decimal import Decimal
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from preview_budget_authority_fixture import HOST, MODEL, PEER, SCOPE, Gate, load_bridge  # noqa: E402

bridge = load_bridge()
SafetyError = bridge.helper.SafetyError
FIXTURE = json.loads((Path(__file__).resolve().parent / 'fixtures/prompt-cache-bodies.json').read_text())
PROFILES = bridge.helper.PROFILES
KEYS = {'deepinfra': 'synthetic' + '-key-' + '01234' + '56789',
        'bedrock': 'AB' + 'SK' + 'U3ludGhldGljVGVzdFZhbHVl' + 'MDEyMzQ1Njc4OWFiY2RlZg==',
        'nanogpt': 'sk-' + 'nano-' + '0123abcd-4567-89ef-0123-' + '456789abcdef'}
DAY = '2026-10-08'


def envelope(raw, reserved, operation_id='op-1'):
    return {'scope_id': SCOPE, 'operationId': operation_id, 'requestBody': raw,
            'requestSha256': hashlib.sha256(raw.encode()).hexdigest(), 'reservedUsd': reserved}


def models_of(provider):
    return sorted(PROFILES[provider].rows)


def gate(provider):
    go = {'provider': provider, 'enabled_models': models_of(provider), 'max_concurrent_calls': 4, 'daily_budget_usd': '5.50'}
    return Gate(bridge, **go).ready()


def answer(model):
    """A short answer with plain usage counts every profile here settles."""
    return {'id': 'synthetic', 'model': model, 'choices': [{'message': {'role': 'assistant', 'content': 'OK'}, 'finish_reason': 'stop'}],
            'usage': {'prompt_tokens': 100, 'completion_tokens': 5, 'total_tokens': 105}}


class PromptCacheTest(unittest.TestCase):
    def setUp(self):
        self.out = io.StringIO()
        redirect = contextlib.redirect_stdout(self.out)
        redirect.__enter__()
        self.addCleanup(redirect.__exit__, None, None, None)

    def gate(self, provider):
        g = gate(provider)
        self.addCleanup(g.close)
        return g


class ParityBodiesTests(PromptCacheTest):
    def test_every_sent_body_is_taken_at_exactly_the_apps_reservation(self):
        self.assertGreaterEqual(len(FIXTURE['sent']), 9)
        self.assertEqual({case['provider'] for case in FIXTURE['sent']}, {'deepinfra', 'bedrock', 'nanogpt'})
        gos = {provider: bridge.read_go(self.gate(provider).go_path) for provider in ('deepinfra', 'bedrock', 'nanogpt')}
        for case in FIXTURE['sent']:
            with self.subTest(sent=case['name']):
                value, raw, profile = json.loads(case['body']), case['body'], PROFILES[case['provider']]
                self.assertTrue(profile.body_valid(value, profile.rows[value['model']]))
                outgoing, reserved, row, _ = bridge.validate_request(envelope(raw, case['reservedUsd']), gos[case['provider']])
                # The gate forwards the members as they came: its own canonical bytes of the same body, never longer.
                self.assertEqual((json.loads(outgoing), row.model), (value, value['model']))
                self.assertEqual(reserved, Decimal(case['reservedUsd']))
                self.assertLessEqual(len(outgoing), len(raw.encode()))

    def test_every_near_miss_is_refused_before_anything_is_reserved(self):
        self.assertGreaterEqual(len(FIXTURE['refused']), 40)
        gos = {provider: bridge.read_go(self.gate(provider).go_path) for provider in ('deepinfra', 'bedrock', 'nanogpt')}
        for case in FIXTURE['refused']:
            with self.subTest(refused=case['name']):
                value, profile = json.loads(case['body']), PROFILES[case['provider']]
                self.assertFalse(profile.body_valid(value, profile.rows[value['model']]))
                raw = case['body']
                with self.assertRaisesRegex(SafetyError, '^REQUEST_PARAMETERS_INVALID$'):
                    bridge.validate_request(envelope(raw, '0.000000001'), gos[case['provider']])

    def test_todays_bodies_without_a_member_are_still_taken(self):
        # An app that sends no cache member (one released before, or one whose setting names no gate) keeps working.
        for case in FIXTURE['sent']:
            with self.subTest(plain=case['name']):
                value = json.loads(case['body'])
                value.pop('prompt_cache_key', None)
                value.pop('prompt_cache_options', None)
                first = value['messages'][0]
                if isinstance(first['content'], list):
                    first['content'] = ''.join(part['text'] for part in first['content'])
                profile = PROFILES[case['provider']]
                self.assertTrue(profile.body_valid(value, profile.rows[value['model']]))

    def test_the_split_parts_join_to_one_system_text_ending_in_the_per_call_markers(self):
        marked = [json.loads(case['body']) for case in FIXTURE['sent'] if isinstance(json.loads(case['body'])['messages'][0]['content'], list)]
        self.assertGreaterEqual(len(marked), 3)
        for value in marked:
            first, second = value['messages'][0]['content']
            self.assertTrue(second['text'].startswith('--- PER-CALL MARKERS (engine) ---\n'))
            self.assertTrue(first['text'].endswith('\n\n'))
            self.assertNotIn('--- PER-CALL MARKERS', first['text'])

    def test_the_other_gates_take_no_cache_member(self):
        anthropic, perplexity = PROFILES['anthropic'], PROFILES['perplexity']
        haiku = anthropic.rows['claude-haiku-5-5']
        plain = {'model': haiku.model, 'max_tokens': 1024, 'output_config': {'effort': 'high'},
                 'messages': [{'role': 'user', 'content': 'Offline synthetic test'}]}
        self.assertTrue(anthropic.body_valid(plain, haiku))
        key = json.loads(FIXTURE['sent'][0]['body'])['prompt_cache_key']
        for extra in ({'prompt_cache_key': key}, {'prompt_cache_options': {'mode': 'explicit'}}):
            with self.subTest(extra=extra):
                self.assertFalse(anthropic.body_valid({**plain, **extra}, haiku))
        row = next(iter(perplexity.rows.values()))
        self.assertFalse(perplexity.body_valid({'query': 'x', 'prompt_cache_key': key}, row))


class SentMembersTests(PromptCacheTest):
    def run_one(self, provider, case_name):
        case = next(case for case in FIXTURE['sent'] if case['name'] == case_name)
        value = json.loads(case['body'])
        g = self.gate(provider)
        sent = {}

        def dispatch(payload, key):
            sent.update(payload=payload, key=key)
            return 200, answer(value['model'])
        result = g.bridge.execute_request(g.private, g.go_path, envelope(case['body'], case['reservedUsd']), peer_uid=PEER,
                                          slots=g.slots, dispatch=dispatch, key_loader=lambda _private: KEYS[provider], host=HOST,
                                          platform='linux', now=g.clock, slot_wait=0.2)
        self.assertEqual(result['status'], 200)
        self.assertEqual(sent['payload'], PROFILES[provider].request_bytes(value))
        entry = g.day(DAY)['entries']['preview-test:' + SCOPE + ':op-1']
        self.assertEqual(entry['state'], 'settled')
        return json.loads(sent['payload'])

    def test_deepinfra_sends_the_key_as_it_came_and_settles_as_before(self):
        payload = self.run_one('deepinfra', 'GLM: the cache key after the messages')
        self.assertEqual(payload['model'], MODEL)
        self.assertRegex(payload['prompt_cache_key'], r'\A[0-9a-f]{32}\Z')

    def test_nanogpt_sends_explicit_mode_and_the_marked_parts_as_they_came(self):
        payload = self.run_one('nanogpt', 'NanoGPT Luna: explicit mode, the system message in two parts, the first marked')
        self.assertEqual(payload['prompt_cache_options'], {'mode': 'explicit'})
        self.assertEqual(payload['messages'][0]['content'][0]['prompt_cache_breakpoint'], {'mode': 'explicit'})

    def test_bedrock_sends_explicit_mode_with_no_breakpoint_as_it_came(self):
        payload = self.run_one('bedrock', 'Bedrock Luna: explicit mode, no breakpoint')
        self.assertEqual(payload['prompt_cache_options'], {'mode': 'explicit'})
        self.assertTrue(all(isinstance(message['content'], str) for message in payload['messages']))


if __name__ == '__main__':
    unittest.main()
