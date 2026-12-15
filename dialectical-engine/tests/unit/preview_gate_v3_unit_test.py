"""The reviewed gate v3 systemd files and the enabled-model start check.

Offline only: no DNS, no network, no systemd. A fake opener stands in for urllib. The three v2 unit
files these replaced are gone from the repository; the lines v3 kept from them are pinned below as
they were reviewed. The v2 folder's timers, drop-in and scripts keep their own test,
preview_gate_v2_unit_test.py.
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
V2 = ROOT / 'deploy/preview-gate/v2'
V3 = ROOT / 'deploy/preview-gate/v3'
UNIT = V3 / 'systemd/debateai-preview-provider-budget.service'
HALT_UNIT = V3 / 'systemd/debateai-preview-gate-halt-watch.service'
CHECK_UNIT = V3 / 'systemd/debateai-preview-gate-addresses.service'
ALERT = ROOT / 'deploy/preview-lifecycle/v1/alert.mjs'
GATE = ROOT / 'packages/providers/ops/preview_budget_authority.py'
OPERATOR = '/opt/debateai-v3-preview/operator/deepinfra-budget-v3/'
PRIVATE = '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3'
GO = '/etc/debateai-v3-preview/provider-deepinfra-go-v3.json'
SOCKET = '/run/debateai-v3-preview/deepinfra-budget-v3.sock'
V2_PRIVATE = '/var/lib/debateai-v3-preview/provider-team-authority-v2'
DROPIN = '/etc/systemd/system/debateai-preview-provider-budget.service.d/50-deepinfra-addresses.conf'
GLM, DEEPSEEK, MIMO = 'zai-org/GLM-5.3-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1017', 'XiaomiMiMo/MiMo-V2.6-Pro'
QWEN = 'Qwen/Qwen3.8-Flash'

# The reviewed v2 units' lines, in order, as they were when v3 replaced them (the measured v1 hardening
# included). v3 changes only the gate's paths, socket, start checks and the extra hidden paths; every
# other line must stay exactly these.
REVIEWED_V2_GATE_LINES = (
    ('Wants', 'network-online.target'),
    ('After', 'network-online.target nss-lookup.target'),
    ('StartLimitIntervalSec', '900'),
    ('StartLimitBurst', '4'),
    ('OnFailure', 'debateai-preview-alert@%n.service'),
    ('Type', 'simple'),
    ('User', 'root'),
    ('Group', 'root'),
    ('Restart', 'on-failure'),
    ('RestartMode', 'direct'),
    ('RestartSec', '30'),
    ('KillSignal', 'SIGTERM'),
    ('TimeoutStopSec', '1300'),
    ('UMask', '0077'),
    ('NoNewPrivileges', 'yes'),
    ('CapabilityBoundingSet', ''),
    ('AmbientCapabilities', ''),
    ('LimitCORE', '0'),
    ('PrivateTmp', 'yes'),
    ('PrivateDevices', 'yes'),
    ('ProtectSystem', 'strict'),
    ('ProtectHome', 'yes'),
    ('ProtectKernelTunables', 'yes'),
    ('ProtectKernelModules', 'yes'),
    ('ProtectKernelLogs', 'yes'),
    ('ProtectControlGroups', 'yes'),
    ('ProtectClock', 'yes'),
    ('ProtectProc', 'invisible'),
    ('ProcSubset', 'pid'),
    ('RestrictNamespaces', 'yes'),
    ('RestrictRealtime', 'yes'),
    ('RestrictSUIDSGID', 'yes'),
    ('LockPersonality', 'yes'),
    ('RemoveIPC', 'yes'),
    ('RestrictAddressFamilies', 'AF_UNIX AF_INET AF_INET6'),
    ('IPAddressDeny', 'any'),
    ('IPAddressAllow', '127.0.0.53/32'),
)
REVIEWED_V2_GATE_HIDDEN = (
    '-/etc/debateai-v3-preview/api',
    '-/etc/debateai-v3-preview/runner',
    '-/etc/debateai-v3-preview/api.env',
    '-/root',
    '-/var/lib/postgresql',
    '-/etc/postfix',
    '-/etc/debateai-v3-preview/auth-dev-v1',
    '-/var/lib/debateai-v3-preview/provider-test-authority',
    '-/var/lib/debateai-v3-preview/api',
    '-/etc/debateai-v3-preview/lifecycle',
)
REVIEWED_V2_HALT_LINES = (
    ('Description', 'DebateAI preview: email the owner once when the spending gate halts'),
    ('OnFailure', 'debateai-preview-alert@%n.service'),
    ('Type', 'oneshot'),
    ('User', 'root'),
    ('Group', 'root'),
    ('StateDirectory', 'debateai-preview-gate-watch'),
    ('StateDirectoryMode', '0700'),
    ('TimeoutStartSec', '20'),
    ('UMask', '0077'),
    ('NoNewPrivileges', 'yes'),
    ('CapabilityBoundingSet', ''),
    ('AmbientCapabilities', ''),
    ('LimitCORE', '0'),
    ('PrivateTmp', 'yes'),
    ('PrivateDevices', 'yes'),
    ('ProtectSystem', 'strict'),
    ('ProtectHome', 'yes'),
    ('ProtectKernelTunables', 'yes'),
    ('ProtectKernelModules', 'yes'),
    ('ProtectKernelLogs', 'yes'),
    ('ProtectControlGroups', 'yes'),
    ('ProtectClock', 'yes'),
    ('ProtectProc', 'invisible'),
    ('ProcSubset', 'pid'),
    ('RestrictNamespaces', 'yes'),
    ('RestrictRealtime', 'yes'),
    ('RestrictSUIDSGID', 'yes'),
    ('LockPersonality', 'yes'),
    ('RemoveIPC', 'yes'),
    ('RestrictAddressFamilies', 'AF_UNIX'),
    ('IPAddressDeny', 'any'),
)
REVIEWED_V2_CHECK_LINES = (
    ('Description', "DebateAI preview: check the spending gate's DeepInfra allow-list against DNS"),
    ('OnFailure', 'debateai-preview-notice@gate-addresses-mismatch.service'),
    ('Type', 'oneshot'),
    ('DynamicUser', 'yes'),
    ('StateDirectory', 'debateai-preview-gate-addresses'),
    ('StateDirectoryMode', '0700'),
    ('TimeoutStartSec', '60'),
    ('UMask', '0077'),
    ('NoNewPrivileges', 'yes'),
    ('CapabilityBoundingSet', ''),
    ('AmbientCapabilities', ''),
    ('PrivateTmp', 'yes'),
    ('PrivateDevices', 'yes'),
    ('ProtectSystem', 'strict'),
    ('ProtectHome', 'yes'),
    ('ProtectKernelTunables', 'yes'),
    ('ProtectKernelModules', 'yes'),
    ('ProtectKernelLogs', 'yes'),
    ('ProtectControlGroups', 'yes'),
    ('ProtectClock', 'yes'),
    ('ProtectProc', 'invisible'),
    ('ProcSubset', 'pid'),
    ('RestrictNamespaces', 'yes'),
    ('RestrictRealtime', 'yes'),
    ('RestrictSUIDSGID', 'yes'),
    ('LockPersonality', 'yes'),
    ('RestrictAddressFamilies', 'AF_UNIX AF_INET AF_INET6'),
    ('IPAddressDeny', 'any'),
    ('IPAddressAllow', '127.0.0.53/32'),
)


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


models = load(V3 / 'deepinfra_models.py', 'deepinfra_models')


def directives(path):
    pairs = []
    for line in path.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith(('#', '[')):
            key, _, value = line.partition('=')
            pairs.append((key, value))
    return pairs


def values(path, key):
    return [value for name, value in directives(path) if name == key]


class Reply:
    def __init__(self, status, raw):
        self.status, self.raw = status, raw

    def read(self, size):
        return self.raw[:size]

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class FakeOpener:
    """Records each URL; answers from a {model: (status, bytes) | exception} table."""

    def __init__(self, answers):
        self.answers, self.urls = answers, []

    def open(self, url, timeout):
        self.urls.append((url, timeout))
        answer = self.answers[url.rsplit('/models/', 1)[1]]
        if isinstance(answer, BaseException):
            raise answer
        return Reply(*answer)


class ModelCheckTests(unittest.TestCase):
    def go(self, **fields):
        folder = Path(tempfile.mkdtemp(prefix='gate-models-'))
        self.addCleanup(shutil.rmtree, folder, True)
        path = folder / 'go.json'
        path.write_text(json.dumps({'schema': 'preview-provider-budget-go-v3', 'provider': 'deepinfra',
                                    'enabled_models': [GLM], **fields}))
        return path

    def run_main(self, path, opener):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = models.main(['check', '--go', str(path)], opener=opener)
        lines = out.getvalue().splitlines()
        self.assertEqual(len(lines), 1)
        return code, json.loads(lines[0])

    def test_one_keyless_get_per_enabled_model(self):
        opener = FakeOpener({GLM: (200, b'{"model_name": "x"}'), DEEPSEEK: (200, b'{}'), MIMO: (200, b'{}')})
        code, line = self.run_main(self.go(enabled_models=[GLM, DEEPSEEK, MIMO]), opener)
        self.assertEqual((code, line), (0, {'status': 'ok', 'host': 'api.deepinfra.com', 'models': [GLM, DEEPSEEK, MIMO]}))
        self.assertEqual(opener.urls, [('https://api.deepinfra.com/models/' + m, 20) for m in (GLM, DEEPSEEK, MIMO)])

    def test_the_qwen_id_is_one_path_under_models(self):
        opener = FakeOpener({QWEN: (200, b'{"model_name": "Qwen/Qwen3.8-Flash"}')})
        code, line = self.run_main(self.go(enabled_models=[GLM, QWEN]), FakeOpener({GLM: (200, b'{}'), QWEN: (200, b'{}')}))
        self.assertEqual((code, line), (0, {'status': 'ok', 'host': 'api.deepinfra.com', 'models': [GLM, QWEN]}))
        code, line = self.run_main(self.go(enabled_models=[QWEN]), opener)
        self.assertEqual(opener.urls, [('https://api.deepinfra.com/models/Qwen/Qwen3.8-Flash', 20)])
        self.assertTrue(models.MODEL_ID.fullmatch(QWEN))

    def test_a_model_deepinfra_no_longer_lists_refuses_and_is_named(self):
        for answer in ((404, b'{}'), urllib.error.HTTPError('u', 404, 'Not Found', {}, None), (200, b'not json'),
                       (200, b'[]'), (204, b''), (200, b'{' + b' ' * (2 * 1024 * 1024) + b'}')):
            with self.subTest(answer=answer if not isinstance(answer, tuple) else answer[0]):
                opener = FakeOpener({GLM: (200, b'{}'), DEEPSEEK: answer})
                code, line = self.run_main(self.go(enabled_models=[GLM, DEEPSEEK]), opener)
                self.assertEqual((code, line), (2, {'status': 'refused', 'error': 'MODEL_NOT_LISTED', 'missing': [DEEPSEEK]}))

    def test_network_failure_refuses_with_its_own_code(self):
        for failure in (urllib.error.URLError('down'), TimeoutError('slow'), ConnectionRefusedError()):
            with self.subTest(failure=type(failure).__name__):
                code, line = self.run_main(self.go(), FakeOpener({GLM: failure}))
                self.assertEqual((code, line), (2, {'status': 'refused', 'error': 'MODEL_CHECK_UNAVAILABLE', 'model': GLM}))

    def test_only_a_deepinfra_go_with_safe_unique_ids_is_checked(self):
        opener = FakeOpener({})
        for fields, error in (({'provider': 'anthropic'}, 'GO_PROVIDER_NOT_DEEPINFRA'), ({'provider': None}, 'GO_PROVIDER_NOT_DEEPINFRA'),
                              ({'enabled_models': []}, 'GO_MODELS_INVALID'), ({'enabled_models': GLM}, 'GO_MODELS_INVALID'),
                              ({'enabled_models': [GLM, GLM]}, 'GO_MODELS_INVALID'),
                              ({'enabled_models': ['zai-org/../admin']}, 'GO_MODELS_INVALID'),
                              ({'enabled_models': ['a/b/c']}, 'GO_MODELS_INVALID'),
                              ({'enabled_models': ['a b']}, 'GO_MODELS_INVALID'),
                              ({'enabled_models': ['x?key=1']}, 'GO_MODELS_INVALID'),
                              ({'enabled_models': ['x#y']}, 'GO_MODELS_INVALID'),
                              ({'enabled_models': [7]}, 'GO_MODELS_INVALID'),
                              ({'enabled_models': ['m%d' % n for n in range(17)]}, 'GO_MODELS_INVALID')):
            with self.subTest(fields=fields):
                self.assertEqual(self.run_main(self.go(**fields), opener), (2, {'status': 'refused', 'error': error}))
        self.assertEqual(opener.urls, [])
        for broken in ('{', '[]', ''):
            path = self.go()
            path.write_text(broken)
            self.assertEqual(self.run_main(path, opener)[1]['error'], 'GO_UNREADABLE')
        self.assertEqual(self.run_main(Path('/nonexistent/go.json'), opener)[1]['error'], 'GO_UNREADABLE')

    def test_the_real_opener_uses_no_proxy_and_follows_no_redirect(self):
        with patch.dict(os.environ, {'https_proxy': 'http://proxy.invalid:3128', 'HTTPS_PROXY': 'http://proxy.invalid:3128'}):
            opener = models.build_opener()
            default = urllib.request.build_opener()
        proxies = [h for h in opener.handlers if isinstance(h, urllib.request.ProxyHandler)]
        redirects = [h for h in opener.handlers if isinstance(h, urllib.request.HTTPRedirectHandler)]
        self.assertEqual(proxies, [])  # The empty handler has no proxy to open through, so none is installed.
        self.assertTrue([h for h in default.handlers if isinstance(h, urllib.request.ProxyHandler)])  # The control.
        self.assertEqual([type(h) for h in redirects], [models.NoRedirect])
        self.assertIsNone(redirects[0].redirect_request(None, None, 302, 'Found', {}, 'https://elsewhere.invalid/'))

    def test_it_never_sends_a_key_or_writes_anything(self):
        text = (V3 / 'deepinfra_models.py').read_text()
        for absent in ('api-key', 'Authorization', 'Bearer', "'w'", "'wb'", "'a'", '.write(', 'unlink', 'rename'):
            self.assertNotIn(absent, text)
        self.assertIn("open(go_path, 'rb')", text)


class UnitFileTests(unittest.TestCase):
    def test_exec_lines_name_the_v3_gate_go_state_and_fresh_socket(self):
        gate = load(GATE, 'gate_for_v3_unit_test')  # Import only: no helper runs, no phase starts.
        execs = values(UNIT, 'ExecStartPre') + values(UNIT, 'ExecStart')
        self.assertEqual(len(execs), 3)
        for line in execs:
            self.assertTrue(line.startswith('/usr/bin/python3 -I ' + OPERATOR), line)
        self.assertEqual(values(UNIT, 'ExecStartPre')[0].split()[2:], [OPERATOR + 'deepinfra_addresses.py', 'check', '--dropin', DROPIN])
        self.assertEqual(values(UNIT, 'ExecStartPre')[1].split()[2:], [OPERATOR + 'deepinfra_models.py', 'check', '--go', GO])
        start = values(UNIT, 'ExecStart')[0].split()
        self.assertEqual(start[2:4], [OPERATOR + 'preview_budget_authority.py', 'serve'])
        self.assertEqual(dict(zip(start[4::2], start[5::2])), {'--private': PRIVATE, '--go': GO, '--socket': SOCKET})
        self.assertTrue(gate.socket_path_allowed(SOCKET))
        self.assertFalse(gate.socket_path_allowed('/run/debateai-v3-preview/team-budget-v2.sock'))
        self.assertEqual(values(UNIT, 'ReadWritePaths'), [PRIVATE + ' /run/debateai-v3-preview'])
        self.assertNotIn('GLM', ' '.join(execs))  # No model is fixed in the unit any more.

    def test_everything_else_is_the_reviewed_v2_unit(self):
        changed = {'Description', 'Documentation', 'ExecStartPre', 'ExecStart', 'ReadWritePaths', 'InaccessiblePaths'}
        self.assertEqual([pair for pair in directives(UNIT) if pair[0] not in changed], list(REVIEWED_V2_GATE_LINES))
        hidden, v2_hidden = ' '.join(values(UNIT, 'InaccessiblePaths')).split(), list(REVIEWED_V2_GATE_HIDDEN)
        # v2's state, and (PR B) the other provider gates' state and GOs, Perplexity's since plan task W1-1 (2026-10-30).
        self.assertEqual(set(hidden) - set(v2_hidden), {'-' + V2_PRIVATE, '-/etc/debateai-v3-preview/provider-team-go-v2.json',
                                                        '-/var/lib/debateai-v3-preview/provider-anthropic-authority-v1',
                                                        '-/etc/debateai-v3-preview/provider-anthropic-go-v1.json',
                                                        '-/var/lib/debateai-v3-preview/provider-perplexity-authority-v1',
                                                        '-/etc/debateai-v3-preview/provider-perplexity-go-v1.json',
                                                        '-/var/lib/debateai-v3-preview/provider-bedrock-authority-v1',
                                                        '-/etc/debateai-v3-preview/provider-bedrock-go-v1.json',
                                                        '-/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1',
                                                        '-/etc/debateai-v3-preview/provider-nanogpt-go-v1.json',
                                                        '-/var/lib/debateai-v3-preview/provider-openai-authority-v1',
                                                        '-/etc/debateai-v3-preview/provider-openai-go-v1.json',
                                                        '-/var/lib/debateai-v3-preview/provider-google-authority-v1',
                                                        '-/etc/debateai-v3-preview/provider-google-go-v1.json'})
        self.assertLessEqual(set(v2_hidden), set(hidden))
        self.assertEqual((values(UNIT, 'IPAddressDeny'), values(UNIT, 'IPAddressAllow')), (['any'], ['127.0.0.53/32']))

    def test_watchers_follow_the_v3_gate(self):
        start = values(HALT_UNIT, 'ExecStart')[0].split()
        self.assertEqual(start[:3], ['/usr/bin/python3', '-I', OPERATOR + 'gate_watch.py'])
        self.assertEqual(dict(zip(start[3::2], start[4::2]))['--private'], PRIVATE)
        # 2026-10-12: one email per Bucharest day at 100 unbilled refusals (an alert, never a halt);
        # the flag is in the unit so the owner sees and changes the threshold in one place.
        self.assertEqual(dict(zip(start[3::2], start[4::2]))['--unbilled-alert-at'], '100')
        gate_watch = load(V2 / 'gate_watch.py', 'gate_watch_v3_unit')
        args = gate_watch.parse_args(start[3:])
        self.assertEqual((args.notice, args.unbilled_alert_at), ('gate-halted', 100))
        self.assertEqual(gate_watch.unbilled_state_path(args.state).parent, Path(args.state).parent)
        # Its undelivered-answer marker sits beside the halt marker, in the unit's own StateDirectory; its own
        # undelivered and reminder notices, which the alert knows.
        self.assertEqual(str(gate_watch.undelivered_state_path(args.state)),
                         '/var/lib/debateai-preview-gate-watch/announced-undelivered.json')
        self.assertEqual((gate_watch.UNDELIVERED_KINDS['gate-halted'], gate_watch.REMINDER_KINDS['gate-halted']),
                         ('gate-undelivered', 'gate-reminder'))
        # Its own notice when the website re-opens it, with its own marker in the same StateDirectory.
        self.assertEqual(str(gate_watch.reopened_state_path(args.state)),
                         '/var/lib/debateai-preview-gate-watch/announced-reopened.json')
        self.assertEqual(gate_watch.REOPENED_KINDS['gate-halted'], 'gate-reopened')
        self.assertIn('gate-booked|gate-undelivered|gate-reminder|gate-reopened|', ALERT.read_text())
        hidden = ' '.join(values(HALT_UNIT, 'InaccessiblePaths')).split()
        self.assertIn('-' + PRIVATE + '/api-key.txt', hidden)
        self.assertIn('-' + V2_PRIVATE, hidden)
        self.assertEqual(values(CHECK_UNIT, 'ExecStart')[0].split()[2:4], [OPERATOR + 'deepinfra_addresses.py', 'watch'])
        for v3, v2 in ((HALT_UNIT, REVIEWED_V2_HALT_LINES), (CHECK_UNIT, REVIEWED_V2_CHECK_LINES)):
            with self.subTest(unit=v3.name):
                same = {'ExecStart', 'InaccessiblePaths'}
                self.assertEqual([p for p in directives(v3) if p[0] not in same], list(v2))
        # The two scripts the watchers run are v2's, unchanged; the operator copies them into the v3 folder.
        self.assertTrue((V2 / 'gate_watch.py').is_file() and (V2 / 'deepinfra_addresses.py').is_file())
        self.assertFalse((V3 / 'gate_watch.py').exists() or (V3 / 'deepinfra_addresses.py').exists())

    def test_the_halt_email_names_the_v3_reopen_command(self):
        text = ALERT.read_text()
        self.assertIn("const GATE_FOLDER = '%s';" % OPERATOR.rstrip('/'), text)
        self.assertIn('preview_budget_authority.py activate --private ${privateDir} --go ${go}', text)
        self.assertIn("folder: GATE_FOLDER, privateDir: '%s', go: '%s', unit: GATE_UNIT" % (PRIVATE, GO), text)
        self.assertNotIn('team-budget-v2', text)

    def test_readme_says_how_to_install_more_calls_at_once_and_the_days_record_in_parts(self):
        readme = (V3 / 'README.md').read_text()
        start = readme.index("## More calls at once, and the day's record in parts: installing this change")
        section = readme[start:readme.index('## Daily operations', start)]
        for text in ('team-ledger-<day>.part-00001.json', 'today_closed_parts', 'LEDGER_PART_INVALID',
                     '| `max_concurrent_calls` | 1 to 10 | 1 to 100 |', '| `max_paid_posts_per_day` | 1 to 5000 | 1 to 200000 |',
                     'gate_load_check.py" --gate-folder "$G" --calls-at-once "$N"', 'LOAD_CHECK_OK', 'LOAD_CHECK_SLOW',
                     # The GO is edited by named members only, checked before it is installed.
                     ".bridge_sha256=$b | .helper_sha256=$h | .max_concurrent_calls=$n | .max_paid_posts_per_day=$c | .daily_budget_usd=$d",
                     'ONLY_NAMED_FIELDS_CHANGED', 'GO_NOT_REPLACED: stop here',
                     # The way back, and what the older gate does with a day in parts.
                     'LEDGER_INVALID', 'ROOT_GO_INVALID', 'Restart the runner only after every gate is `active` again'):
            self.assertIn(text, section)
        self.assertEqual(section.count("del(.bridge_sha256,.helper_sha256,.max_concurrent_calls,.max_paid_posts_per_day,.daily_budget_usd)"), 2)
        # No pot and no day's call figure of any gate is written here: they are the owner's, on the server.
        self.assertNotRegex(section, r'daily_budget_usd[^|\n]*[0-9]+\.[0-9]{2}')
        self.assertTrue((V3 / 'gate_load_check.py').is_file())
        # The limits the section names are the gate's own.
        gate = (V3.parents[2] / 'packages/providers/ops/preview_budget_authority.py').read_text()
        for line in ('MAX_CONCURRENT_CALLS = 100\n', 'MAX_PAID_POSTS_PER_DAY = 200000\n', 'MAX_IPC_CONNECTIONS = 240\n',
                     'CLOSE_AFTER_ENTRIES = 256 '):
            self.assertIn(line, gate)

    def test_readme_names_the_same_paths_and_the_proposed_go(self):
        readme = (V3 / 'README.md').read_text()
        for name in (OPERATOR, PRIVATE, GO, SOCKET, 'preview-provider-budget-go-v3', 'max_concurrent_calls', GLM, DEEPSEEK, MIMO, QWEN, ' probe ', 'preview:qwen-3-8-flash',
                     'TEAM_TOTAL_BUDGET_EXCEEDED', 'unbilled_release_ceiling', 'PROBE_FENCE_REQUIRED',
                     # 2026-10-12: busy models cool off one by one; a halted gate says so before reserving.
                     'MODEL_COOLING', 'AUTHORITY_HALTED', 'today_unbilled_releases',
                     # The two round-2 documentation findings: the midnight overlap, and a predecessor
                     # hash that is written down only.
                     '**Midnight overlap.**', '10 x $0.1421 = $1.42', 'It never checks it against v2',
                     # 10 at once with all four switched on (MiMo's worst case): the smallest pot that passes.
                     '$0.14211072 (MiMo) | $1.4211072 | $1.43', '(256 KiB)', '32,768', 'about 236 KiB',
                     # Length guidance LG-B (2026-10-15): the GO's final-writer member, the named-field
                     # GO edit (never the install literal), and one final writer's slot.
                     'max_final_writer_calls', 'ONLY_NAMED_FIELDS_CHANGED', '$1.78778112'):
            self.assertIn(name, readme)
        for old in ('"3.50"', '"4.00"', '128 KiB', '163,840', '$0.2276', '$0.0857',  # Superseded figures.
                    'At most 20 a day', '(the gate halts at 20)'):  # The daily unbilled ceiling is gone (2026-10-12).
            self.assertNotIn(old, readme)
        go_line = [line for line in readme.splitlines() if line.startswith('jq -n') and 'go-v3' in line]
        self.assertEqual(len(go_line), 1)
        self.assertIn('daily_budget_usd:$d,max_paid_posts_per_day:$c,max_concurrent_calls:10,', go_line[0])
        self.assertIn('max_concurrent_calls:10,max_final_writer_calls:1,', go_line[0])  # LG-B: a first install names the slot too.
        # LG-B: the live GO is edited by named fields only, and only DeepInfra's GO (fix round 1 of Task 11). Final review
        # (2026-10-16, Important 1): in two phases, the hashes and M1's budget first, the final-writer slot right before
        # the proof (the R17 app reads exactly seven /remaining members); an app-only way back removes the slot again.
        self.assertIn('.bridge_sha256=$b | .helper_sha256=$h | .daily_budget_usd=$d', readme)
        self.assertIn('del(.bridge_sha256,.helper_sha256,.daily_budget_usd)', readme)
        self.assertIn("jq '.max_final_writer_calls=1' \"$GO\"", readme)
        self.assertIn("del(.max_final_writer_calls)", readme)
        self.assertIn('SLOTS_REMOVED', readme)
        self.assertIn("""jq -e '.provider=="deepinfra"' "$GO" """, readme)
        # LG-B: the way back is one two-gate block, never one gate alone.
        self.assertIn('BOTH_GATES_BACK', readme)
        self.assertIn('enabled_models:["%s"]' % GLM, go_line[0])  # GLM only at first.

    def test_the_caps_file_is_on_the_server_only_and_no_unit_or_probe_hides_it(self):
        gate = load(GATE, 'gate_for_v3_caps_test')  # Import only: no helper runs, no phase starts.
        readme = (V3 / 'README.md').read_text()
        self.assertTrue(gate.CAPS_PATH.startswith('/etc/debateai-v3-preview/'))
        # Its folder is one the gates already read, and nothing hides it from a gate (the units that serve) or a probe.
        units = sorted((V3 / 'systemd').glob('*-budget.service'))
        self.assertEqual(len(units), 5)
        for unit in units:
            for hidden in (' '.join(values(unit, 'InaccessiblePaths')) or '').split():
                with self.subTest(unit=unit.name, hidden=hidden):
                    self.assertFalse(gate.CAPS_PATH.startswith(hidden.lstrip('-')), hidden)
        for name in ('README.md', 'README-anthropic.md', 'README-perplexity.md', 'README-nanogpt.md', 'README-openai.md'):
            for line in (V3 / name).read_text().splitlines():
                if line.startswith('systemd-run') and ' probe ' in line:
                    self.assertNotIn(gate.CAPS_PATH, line)
        for text in (gate.CAPS_PATH, gate.CAPS_SCHEMA, 'max_go_budget_usd', 'team_total_budget_usd', 'ROOT_CAPS_REQUIRED',
                     'ROOT_CAPS_INVALID', '600 root:root'):
            self.assertIn(text, readme)
        # Made-up amounts only, and every GO block takes the owner's figures from the operator, never from this repository.
        self.assertIn('"max_go_budget_usd":"33.00","team_total_budget_usd":"44.00"', readme)
        for name in ('README.md', 'README-anthropic.md', 'README-perplexity.md'):
            text = (V3 / name).read_text()
            self.assertIsNone(re.search(r'daily_budget_usd[:=]"|max_paid_posts_per_day:[0-9]', text), name)
            self.assertIn('daily_budget_usd:$d,max_paid_posts_per_day:$c,', text)

    def test_readme_one_session_order_ends_with_all_four_on_before_the_first_debate(self):
        readme = (V3 / 'README.md').read_text()
        session = readme[readme.index('## One deploy session'):readme.index('## Daily operations')]
        order = ['Install v3 with GLM only', 'Probe DeepSeek, then MiMo, then Qwen', 'Switch all four on',
                 'The Anthropic gate', 'The new register version, only now', 'The API and the runner, in ONE restart',
                 "The website's list, last", "Only then the owner's first debate, with all five AIs"]
        positions = [session.index(step) for step in order]
        self.assertEqual(positions, sorted(positions))
        self.assertIn('enabled_models:["%s","%s","%s","%s","%s"]' % (GLM, 'deepseek-ai/DeepSeek-V4.1-Flash', DEEPSEEK, MIMO, QWEN), readme)

    def test_the_readme_probe_runs_inside_the_fence_the_probe_checks(self):
        gate = load(GATE, 'gate_for_v3_probe_fence_test')  # Import only: no helper runs, no phase starts.
        lines = [line for line in (V3 / 'README.md').read_text().splitlines()
                 if line.startswith('systemd-run') and ' probe ' in line]
        self.assertEqual(len(lines), 1)
        line = lines[0]
        self.assertIn('--unit=' + gate.probe_unit_name('deepinfra').removesuffix('.service') + ' ', line)
        for setting in ('IPAddressDeny=any', 'NoNewPrivileges=yes', 'CapabilityBoundingSet= ', 'ProtectSystem=strict',
                        'ReadWritePaths=$P '):
            self.assertIn(setting, line)
        hidden = re.search(r"-p 'InaccessiblePaths=([^']*)'", line).group(1).split()
        others = [path for name, pair in gate.GATE_PATHS.items() if name != 'deepinfra' for path in pair]
        for path in [*others, *gate.RETIRED_GATE_PATHS]:
            self.assertIn('-' + path, hidden)
        for path in gate.GATE_PATHS['deepinfra']:
            self.assertNotIn('-' + path, hidden)  # Its own folder and GO stay readable.
        # The gate table names the same paths as the units.
        self.assertEqual(gate.GATE_PATHS['deepinfra'], (PRIVATE, GO))
        unit_hidden = ' '.join(values(UNIT, 'InaccessiblePaths')).split()
        for path in [*others, *gate.RETIRED_GATE_PATHS]:
            self.assertIn('-' + path, unit_hidden)

    def test_no_secret_or_machine_specific_path_in_the_folder(self):
        for path in sorted(V3.rglob('*')):
            if path.is_file():
                text = path.read_text()
                with self.subTest(path=path.name):
                    self.assertNotIn('/Users/', text)
                    self.assertNotIn('/home/', text)
                    self.assertIsNone(re.search(r'(?i)bearer\s+[a-z0-9]{8}', text))
                    self.assertFalse(os.stat(path).st_mode & 0o022, path)
                    self.assertNotIn('[Install]', text.splitlines())


if __name__ == '__main__':
    unittest.main()
