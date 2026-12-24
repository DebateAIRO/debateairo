"""The NanoGPT gate's systemd files, its address check, its key shape and its install guide (deploy/preview-gate/v3).

Offline only: no DNS, no network, no systemd. A fake resolver stands in for getaddrinfo and a fake runner for systemctl.
"""
import contextlib
import importlib.util
import io
import json
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
V3 = ROOT / 'deploy/preview-gate/v3'
V2 = ROOT / 'deploy/preview-gate/v2'
SYSTEMD = V3 / 'systemd'
UNIT = SYSTEMD / 'debateai-preview-nanogpt-budget.service'
HALT_UNIT, HALT_TIMER = SYSTEMD / 'debateai-preview-nanogpt-halt-watch.service', SYSTEMD / 'debateai-preview-nanogpt-halt-watch.timer'
CHECK_UNIT, CHECK_TIMER = SYSTEMD / 'debateai-preview-nanogpt-addresses.service', SYSTEMD / 'debateai-preview-nanogpt-addresses.timer'
TARGET_DROPIN = SYSTEMD / 'debateai-preview.target.d/50-nanogpt-gate.conf'
PERPLEXITY_UNIT, PERPLEXITY_HALT = SYSTEMD / 'debateai-preview-perplexity-budget.service', SYSTEMD / 'debateai-preview-perplexity-halt-watch.service'
PERPLEXITY_CHECK = SYSTEMD / 'debateai-preview-perplexity-addresses.service'
OLDER_UNITS = ('debateai-preview-provider-budget.service', 'debateai-preview-gate-halt-watch.service',
               'debateai-preview-anthropic-budget.service', 'debateai-preview-anthropic-halt-watch.service',
               'debateai-preview-perplexity-budget.service', 'debateai-preview-perplexity-halt-watch.service')
README = V3 / 'README-nanogpt.md'
GATE = ROOT / 'packages/providers/ops/preview_budget_authority.py'
HELPER = ROOT / 'packages/providers/ops/preview_budget_helper.py'
ALERT = ROOT / 'deploy/preview-lifecycle/v1/alert.mjs'
COMMON = ROOT / 'deploy/preview-lifecycle/v1/common.mjs'
PARITY = ROOT / 'tests/unit/fixtures/preview-model-rows-nanogpt.json'
OPERATOR = '/opt/debateai-v3-preview/operator/nanogpt-budget-v1/'
PRIVATE = '/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1'
GO = '/etc/debateai-v3-preview/provider-nanogpt-go-v1.json'
SOCKET = '/run/debateai-v3-preview/nanogpt-budget-v1.sock'
DROPIN = '/etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf'
HOST = 'api.nano-gpt.com'
LUNA = 'openai/gpt-6-luna'
NANO_HIDDEN = 'InaccessiblePaths=-%s -%s' % (PRIVATE, GO)


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


addresses = load(V3 / 'nanogpt_addresses.py', 'nanogpt_addresses')
gate = load(GATE, 'production_preview_budget_authority_for_nanogpt_units')  # Import only: no helper runs.
gate_watch = load(V2 / 'gate_watch.py', 'gate_watch_nanogpt_unit')
preview_key = load(V3 / 'preview_key.py', 'preview_key_nanogpt_unit')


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


def without(path, changed):
    return [pair for pair in directives(path) if pair[0] not in changed]


def hidden_of(path):
    return set(' '.join(values(path, 'InaccessiblePaths')).split())


def answer(address):
    return (socket.AF_INET, socket.SOCK_STREAM, 6, '', (address, 443))


class FakeResolver:
    def __init__(self, result):
        self.result, self.calls = result, []

    def __call__(self, host, port, family, kind):
        self.calls.append((host, port, family, kind))
        if isinstance(self.result, BaseException):
            raise self.result
        return self.result


class Completed:
    def __init__(self, code):
        self.returncode = code


class GateUnitTests(unittest.TestCase):
    def test_exec_lines_name_the_nanogpt_gate_go_state_socket_and_its_address_check(self):
        self.assertEqual(values(UNIT, 'ExecStartPre'),
                         ['/usr/bin/python3 -I ' + OPERATOR + 'nanogpt_addresses.py check --dropin ' + DROPIN])
        start = values(UNIT, 'ExecStart')
        self.assertEqual(len(start), 1)
        start = start[0].split()
        self.assertEqual(start[:4], ['/usr/bin/python3', '-I', OPERATOR + 'preview_budget_authority.py', 'serve'])
        self.assertEqual(dict(zip(start[4::2], start[5::2])), {'--private': PRIVATE, '--go': GO, '--socket': SOCKET})
        self.assertTrue(gate.socket_path_allowed(SOCKET))
        self.assertEqual(values(UNIT, 'ReadWritePaths'), [PRIVATE + ' /run/debateai-v3-preview'])
        self.assertEqual(values(UNIT, 'Documentation'), ['file://' + OPERATOR + 'README-nanogpt.md'])
        self.assertEqual(gate.GATE_PATHS['nanogpt'], (PRIVATE, GO))
        self.assertEqual(gate.NO_CREDIT_HALT, 'provider_no_credit')

    def test_egress_is_ipv4_only_to_the_resolver_stub_and_the_checked_dropin(self):
        self.assertEqual(values(UNIT, 'IPAddressDeny'), ['any'])
        self.assertEqual(values(UNIT, 'IPAddressAllow'), ['127.0.0.53/32'])  # The /32s come from the drop-in only.
        self.assertEqual(values(UNIT, 'RestrictAddressFamilies'), ['AF_UNIX AF_INET'])
        self.assertEqual(addresses.HOST, HOST)
        self.assertIn(DROPIN, addresses.HEADER)

    def test_everything_else_is_the_reviewed_perplexity_unit(self):
        # The NanoGPT unit was reviewed as a copy of the Amazon Bedrock gate's, itself a copy of the Perplexity gate's; the
        # Amazon gate's unit is removed, so the NanoGPT unit is held to the Perplexity unit directly.
        changed = {'Description', 'Documentation', 'ExecStartPre', 'ExecStart', 'ReadWritePaths', 'InaccessiblePaths'}
        self.assertEqual(without(UNIT, changed), without(PERPLEXITY_UNIT, changed))
        hidden, perplexity = hidden_of(UNIT), hidden_of(PERPLEXITY_UNIT)
        self.assertEqual(hidden - perplexity, {'-' + path for path in gate.GATE_PATHS['perplexity']})
        self.assertEqual(perplexity - hidden, {'-' + PRIVATE, '-' + GO})

    def test_every_older_gate_unit_hides_this_gates_folder_and_go_on_one_added_line(self):
        for name in OLDER_UNITS:
            with self.subTest(unit=name):
                lines = (SYSTEMD / name).read_text().splitlines()
                self.assertEqual(lines.count(NANO_HIDDEN), 1)
        self.assertNotIn('-' + PRIVATE, hidden_of(UNIT))
        self.assertNotIn('-' + PRIVATE, hidden_of(HALT_UNIT))

    def test_watchers_follow_the_nanogpt_gate_with_their_own_state_and_notices(self):
        start = values(HALT_UNIT, 'ExecStart')[0].split()
        self.assertEqual(start[:3], ['/usr/bin/python3', '-I', OPERATOR + 'gate_watch.py'])
        args = gate_watch.parse_args(start[3:])
        self.assertEqual((str(args.private), args.notice, args.unbilled_alert_at), (PRIVATE, 'nanogpt-halted', 100))
        self.assertEqual(values(HALT_UNIT, 'StateDirectory'), ['debateai-preview-nanogpt-halt-watch'])
        self.assertTrue(str(args.state).startswith('/var/lib/debateai-preview-nanogpt-halt-watch/'))
        self.assertIn('-' + PRIVATE + '/api-key.txt', hidden_of(HALT_UNIT))
        same = {'Description', 'ExecStart', 'StateDirectory', 'InaccessiblePaths'}
        self.assertEqual(without(HALT_UNIT, same), without(PERPLEXITY_HALT, same))
        perplexity_private, perplexity_go = gate.GATE_PATHS['perplexity']
        self.assertEqual(hidden_of(HALT_UNIT) - hidden_of(PERPLEXITY_HALT),
                         {'-' + perplexity_private, '-' + perplexity_go, '-' + PRIVATE + '/api-key.txt'})
        self.assertEqual(hidden_of(PERPLEXITY_HALT) - hidden_of(HALT_UNIT),
                         {'-' + PRIVATE, '-' + GO, '-' + perplexity_private + '/api-key.txt'})
        check = values(CHECK_UNIT, 'ExecStart')[0].split()
        self.assertEqual(check[:4], ['/usr/bin/python3', '-I', OPERATOR + 'nanogpt_addresses.py', 'watch'])
        options = dict(zip(check[4::2], check[5::2]))
        self.assertEqual(options['--dropin'], DROPIN)
        self.assertTrue(options['--state'].startswith('/var/lib/debateai-preview-nanogpt-addresses/'))
        self.assertEqual(values(CHECK_UNIT, 'StateDirectory'), ['debateai-preview-nanogpt-addresses'])
        self.assertEqual(values(CHECK_UNIT, 'OnFailure'), ['debateai-preview-notice@nanogpt-addresses-mismatch.service'])
        same = {'Description', 'ExecStart', 'StateDirectory', 'OnFailure'}
        self.assertEqual(without(CHECK_UNIT, same), without(PERPLEXITY_CHECK, same))
        for timer, v2 in ((HALT_TIMER, V2 / 'systemd/debateai-preview-gate-halt-watch.timer'),
                          (CHECK_TIMER, V2 / 'systemd/debateai-preview-gate-addresses.timer')):
            with self.subTest(timer=timer.name):
                self.assertEqual(without(timer, {'Description'}), without(v2, {'Description'}))

    def test_the_halt_watcher_knows_the_three_nanogpt_notices(self):
        self.assertIn('nanogpt-halted', gate_watch.NOTICE_KINDS)
        self.assertEqual((gate_watch.UNBILLED_KINDS['nanogpt-halted'], gate_watch.BOOKED_KINDS['nanogpt-halted']),
                         ('nanogpt-unbilled', 'nanogpt-booked'))
        calls = []

        def run(argv, **_kwargs):
            calls.append(argv)
            return Completed(0)
        self.assertEqual(gate_watch.queue_notice('provider_no_credit', run, 'nanogpt-halted'),
                         'debateai-preview-notice@nanogpt-halted-provider_no_credit.service')
        self.assertEqual(gate_watch.queue_notice('3_2026_11_28', run, 'nanogpt-unbilled'),
                         'debateai-preview-notice@nanogpt-unbilled-3_2026_11_28.service')
        self.assertEqual(gate_watch.queue_notice('3_2026_11_28', run, 'nanogpt-booked'),
                         'debateai-preview-notice@nanogpt-booked-3_2026_11_28.service')
        with self.assertRaises(gate_watch.WatchError):
            gate_watch.queue_notice('x', run, 'nanogpt-addresses')
        # Its own undelivered-answer and halt-reminder notices.
        self.assertEqual((gate_watch.UNDELIVERED_KINDS['nanogpt-halted'], gate_watch.REMINDER_KINDS['nanogpt-halted']),
                         ('nanogpt-undelivered', 'nanogpt-reminder'))
        self.assertEqual(gate_watch.queue_notice('3_2026_11_28', run, 'nanogpt-undelivered'),
                         'debateai-preview-notice@nanogpt-undelivered-3_2026_11_28.service')
        self.assertEqual(gate_watch.queue_notice('2d_uncertain_charge', run, 'nanogpt-reminder'),
                         'debateai-preview-notice@nanogpt-reminder-2d_uncertain_charge.service')
        # Its own notice when the website re-opens it, with its own marker beside the halt marker.
        self.assertEqual(gate_watch.REOPENED_KINDS['nanogpt-halted'], 'nanogpt-reopened')
        self.assertEqual(gate_watch.queue_notice('1_2026_12_06', run, 'nanogpt-reopened'),
                         'debateai-preview-notice@nanogpt-reopened-1_2026_12_06.service')
        state = gate_watch.parse_args(values(HALT_UNIT, 'ExecStart')[0].split()[3:]).state
        self.assertEqual(gate_watch.reopened_state_path(state), Path(state).with_name('announced-reopened.json'))

    def test_the_alert_mails_each_nanogpt_notice_with_this_gates_own_command(self):
        text = ALERT.read_text()
        self.assertIn('nanogpt-halted|nanogpt-addresses|nanogpt-unbilled|nanogpt-booked|nanogpt-undelivered|nanogpt-reminder|nanogpt-reopened|nanogpt-selfopened)', text)
        self.assertIn("NANOGPT_PRIVATE = '%s'" % PRIVATE, text)
        self.assertIn("NANOGPT_FOLDER = '%s'" % OPERATOR.rstrip('/'), text)
        # No credit and a refused key each have their own halt name, and the e-mail says what to do first.
        self.assertIn("      %s: {\n        why: 'The NanoGPT account has run out of credit." % gate.NO_CREDIT_HALT, text)
        self.assertIn("      %s: {\n        why: 'NanoGPT refused the key" % gate.KEY_REFUSED_HALT, text)
        self.assertIn('"Add credit"', text)
        self.assertIn('"A new key"', text)
        self.assertIn('preview_budget_authority.py activate --private ${privateDir} --go ${go}', text)
        self.assertIn("privateDir: NANOGPT_PRIVATE, go: '%s', unit: NANOGPT_UNIT" % GO, text)
        self.assertIn('nanogpt_addresses.py update --dropin %s && systemctl restart debateai-preview-nanogpt-budget' % DROPIN, text)

    def test_the_release_tools_list_this_gate_with_the_gate_tables_own_paths(self):
        text = COMMON.read_text()
        self.assertIn("name: 'nanogpt', folder: '%s', privateDir: '%s', go: '%s'" % (OPERATOR.rstrip('/'), PRIVATE, GO), text)

    def test_the_target_dropin_wants_exactly_the_three_new_units(self):
        wanted = ' '.join(values(TARGET_DROPIN, 'Wants')).split()
        self.assertEqual(sorted(wanted), sorted([UNIT.name, HALT_TIMER.name, CHECK_TIMER.name]))
        for name in wanted:
            self.assertTrue((SYSTEMD / name).is_file(), name)
        for path in (UNIT, HALT_UNIT, CHECK_UNIT, HALT_TIMER, CHECK_TIMER, TARGET_DROPIN):
            self.assertNotIn('[Install]', path.read_text().splitlines())

    def test_the_key_command_and_the_gate_take_the_same_key_shape(self):
        self.assertEqual(preview_key.FOLDERS['nanogpt'], PRIVATE)
        # The gate's profile is read from its source: the core loads the helper only with its custody checks.
        source = HELPER.read_text()
        pattern = re.search(r"class NanoGptProfile\(BedrockProfile\):.*?\n    key_pattern = r'([^']+)'", source, re.S).group(1)
        self.assertEqual(preview_key.SHAPES['nanogpt'].pattern, pattern)
        deepinfra = re.search(r"class DeepInfraProfile:.*?\n    key_pattern = r'([^']+)'", source, re.S).group(1)
        self.assertEqual(preview_key.SHAPES['deepinfra'].pattern, deepinfra)
        self.assertIn('sk-nano-', deepinfra)


class ReadmeTests(unittest.TestCase):
    def setUp(self):
        self.readme = README.read_text()
        self.flat = ' '.join(self.readme.split())

    def test_readme_names_the_paths_the_model_and_the_key_command(self):
        for name in (OPERATOR, PRIVATE, GO, SOCKET, DROPIN, 'preview-provider-budget-go-v3', '"nanogpt"', LUNA, HOST,
                     'max_completion_tokens', 'reasoning_effort', 'TEAM_TOTAL_BUDGET_EXCEEDED', 'CONCURRENCY_EXCEEDS_BUDGET',
                     'preview_key.py install nanogpt', 'preview_key.py install nanogpt --replace', 'nanogpt_budget_socket',
                     'getent ahostsv4 ' + HOST, 'nanogpt_addresses.py render', 'nanogpt_addresses.py update',
                     'NANOGPT_ADDRESSES_CHANGED', 'MODEL_COOLING', 'PROVIDER_REFUSED_UNBILLED', 'sk-nano-', 'sk-nano-mgmt-',
                     'provider_key_refused', 'provider_no_credit', 'cost_above_list_price', UNIT.name, HALT_TIMER.name,
                     CHECK_TIMER.name, TARGET_DROPIN.name, 'Run it twice', 'What only the server can prove',
                     '## New code for every gate', '**Add credit.**', 'provider_estimated_cost_usd'):
            self.assertIn(name, self.readme)
        self.assertIn('README-nanogpt.md', (V3 / 'README.md').read_text())

    def test_the_sections_keep_their_reviewed_order(self):
        # Written in the Amazon Bedrock gate's guide's order; that guide is removed, so the order is pinned here.
        def headings(text):
            return [line for line in text.splitlines() if line.startswith('## ')]
        self.assertEqual(headings(self.readme), ['## In plain words', '## The model', '## Decisions you should know about', '## Names',
                                                 '## New code for every gate', '## Install (operator, as root: `sudo -i`, in this order)',
                                                 '## Switch it on', '## Daily operations', '## Addresses', '## What only the server can prove'])

    def test_the_readme_says_what_is_different_here_in_plain_words(self):
        for text in ('NanoGPT is paid in advance.', '"ZDR only"', 'badge', 'best effort', 'NanoGPT LLC, a company in the United States',
                     'which it does not name', '"EU only"', 'API key masking', 'one IPv4 address and no IPv6 address',
                     'The gate checks its own sum against NanoGPT\'s.'):
            self.assertIn(text, self.flat)

    def test_the_readme_carries_no_price_and_no_pot(self):
        """The owner's figures live on the server, and NanoGPT's prices in the reviewed row and its parity file."""
        self.assertIsNone(re.search(r'\$[0-9]*[1-9]', self.readme))
        self.assertIsNone(re.search(r'per million', self.readme))
        parity = json.loads(PARITY.read_text())
        figures = {value for step in parity['settlement_steps'] for key, value in step.items() if key.endswith('_usd_per_m')}
        figures |= {parity['rows'][0]['input_usd_per_m'], parity['rows'][0]['output_usd_per_m'],
                    parity['reservation']['upper_input_usd_per_m'], parity['reservation']['upper_output_usd_per_m']}
        # The pot-range block rounds to whole cents (Decimal("0.01")): that is not a price.
        text = self.readme.replace('Decimal("0.01")', '')
        for figure in figures:
            self.assertIsNone(re.search(r'(?<![0-9.])%s(?![0-9])' % re.escape(figure), text), figure)

    def test_the_go_takes_the_owners_figures_from_the_server(self):
        go = re.search(r"jq -n [^\n]*provider:\"nanogpt\"[^\n]*", self.readme).group(0)
        for field in ('daily_budget_usd:$d', 'max_paid_posts_per_day:$c', 'max_concurrent_calls:$n',
                      'max_final_writer_calls:1', 'enabled_models:["%s"]' % LUNA):
            self.assertIn(field, go)
        self.assertEqual(re.search(r'scope_id:"([^"]+)"', go).group(1), 'preview-deepinfra-v3-20261010')
        self.assertIn("DAILY_BUDGET=<the owner's figure>; DAILY_CALLS=<the owner's figure>; CALLS_AT_ONCE=<the owner's figure>",
                      self.readme)
        self.assertIsNone(re.search(r'max_concurrent_calls:[0-9]', self.readme))

    def test_the_older_units_are_reinstalled_and_checked_live_before_the_key(self):
        step, key = self.readme.index('**3a. Re-install the six older gate units'), self.readme.index('**4. The NanoGPT key.')
        self.assertLess(step, key)
        block = self.readme[step:key]
        for needed in (*OLDER_UNITS, 'systemctl daemon-reload', 'systemctl show -p InaccessiblePaths',
                       'provider-nanogpt-authority-v1', 'provider-nanogpt-go-v1.json', '> ' + NANO_HIDDEN):
            self.assertIn(needed, block)
        self.assertLess(block.index('diff "/etc/systemd/system/$U" "$D/$U"'),
                        block.index('install -o root -g root -m 0644 $S/debateai-preview-provider-budget.service'))
        key_step = self.readme[key:self.readme.index('**5. The GO')]
        self.assertLess(key_step.index('systemctl show -p InaccessiblePaths debateai-preview-$U.service'),
                        key_step.index('preview_key.py install nanogpt'))

    def test_the_probe_runs_in_the_generic_fence_and_must_pass_before_the_gate_is_switched_on(self):
        line = next(text for text in self.readme.splitlines() if text.startswith('systemd-run') and ' probe ' in text)
        self.assertIn('--unit=' + gate.probe_unit_name('nanogpt').removesuffix('.service') + ' ', line)
        for needed in ('IPAddressDeny=any', 'NoNewPrivileges=yes', '-p CapabilityBoundingSet= ', '--model ' + LUNA,
                       "-p IPAddressAllow=127.0.0.53/32 $(sed -n 's#^IPAddressAllow=#-p IPAddressAllow=#p' " + DROPIN + ')',
                       "'RestrictAddressFamilies=AF_UNIX AF_INET'", 'ProtectSystem=strict', 'ReadWritePaths=$P '):
            self.assertIn(needed, line)
        hidden = re.search(r"InaccessiblePaths=([^']*)'", line).group(1).split()
        others = [path for name, pair in gate.GATE_PATHS.items() if name != 'nanogpt' for path in pair]
        for path in [*others, *gate.RETIRED_GATE_PATHS]:
            self.assertIn('-' + path, hidden)
        self.assertFalse(any('-' + path in hidden for path in gate.GATE_PATHS['nanogpt']))
        probe, switch_on = self.readme.index('**8. Probe'), self.readme.index('## Switch it on')
        self.assertLess(probe, switch_on)
        self.assertIn('It must pass before Luna through NanoGPT is switched on.', ' '.join(self.readme[probe:switch_on].split()))

    def test_every_other_gates_probe_line_hides_the_nanogpt_gate(self):
        for name in ('README.md', 'README-anthropic.md', 'README-perplexity.md'):
            with self.subTest(readme=name):
                line = next(text for text in (V3 / name).read_text().splitlines()
                            if text.startswith('systemd-run') and ' probe ' in text)
                hidden = re.search(r"InaccessiblePaths=([^']*)'", line).group(1).split()
                self.assertLessEqual({'-' + PRIVATE, '-' + GO}, set(hidden))

    def test_switch_on_starts_the_gate_and_its_watchers_before_the_key(self):
        switch_on = self.readme[self.readme.index('## Switch it on'):self.readme.index('## Daily operations')]
        steps = [switch_on.index(head) for head in ('**1. The notice, when it is owed.**', '**2. The gate running, start at boot, and the two watchers.**',
                                                    '**3. The credit, the key and the probe', '**4. The runner.**', '**6. The line-up, by a settings activation**')]
        self.assertEqual(steps, sorted(steps))
        install = switch_on.index('50-nanogpt-gate.conf /etc/systemd/system/debateai-preview.target.d/')
        self.assertLess(switch_on.index('systemctl start debateai-preview-nanogpt-budget; systemctl is-active debateai-preview-nanogpt-budget'), install)
        self.assertLess(install, switch_on.index('systemctl show -p Wants debateai-preview.target | grep -c debateai-preview-nanogpt-budget'))
        self.assertLess(switch_on.index('systemctl start debateai-preview-nanogpt-halt-watch.timer'), steps[2])
        line = '. /root/preview-archive/rNN-names.sh; grep -c probeModelIds "$CAPI/dialectical-engine/apps/api/src/provider-discovery.ts"'
        self.assertIn('\n```sh\n' + line + '\n```\n', switch_on)
        self.assertLess(switch_on.index(line), switch_on.index('Then install step 4 (the key)'))
        self.assertIn('GATE_CAPACITY_UNREAD', switch_on)

    def test_the_pot_range_block_prints_what_activate_accepts(self):
        # Step 5's first block, run on made-up caps and GO files; the gate's own test seams stand in for root's custody.
        block = re.search(r"<<'PY'\n(.*?)\nPY\n", self.readme, re.S).group(1)
        self.assertIn('gate.load_helper()', block.splitlines())
        check = ('\nworst = gate.in_flight_worst_case(gate.profile_of("nanogpt"), ["openai/gpt-6-luna"], int(sys.argv[2]), 1)'
                 '\nassert worst <= smallest < worst + Decimal("0.01"), (worst, smallest)\nprint("CHECKED")\n')
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            for name in ('preview_budget_authority.py', 'preview_budget_helper.py'):
                shutil.copy(GATE.parent / name, base / name)
            (base / 'caps.json').write_text(json.dumps({'schema': 'preview-provider-budget-caps-v1', 'max_go_budget_usd': '33.00',
                                                         'team_total_budget_usd': '44.00'}))
            seams = ("import os; gate.load_helper(skip_custody_for_tests=True); gate.CAPS_PATH = %r; gate.CAPS_OWNER_UID = os.getuid(); "
                     "gate.GATE_PATHS = {n: ('-', %r + '/' + n + '.json') for n in ('deepinfra', 'anthropic', 'perplexity', 'google', 'bedrock', 'nanogpt')}"
                     % (str(base / 'caps.json'), folder))

            def run(pot, calls='4'):
                for name in ('deepinfra', 'anthropic', 'perplexity', 'bedrock'):
                    (base / ('%s.json' % name)).write_text(json.dumps({'schema': 'preview-provider-budget-go-v3', 'provider': name,
                                                                       'daily_budget_usd': pot}))
                done = subprocess.run([sys.executable, '-I', '-', str(base), calls], input=block.replace('gate.load_helper()', seams) + check,
                                      capture_output=True, text=True, check=False)
                self.assertEqual(done.returncode, 0, done.stderr)
                return done.stdout.splitlines()
            lines = run('8.00')
            self.assertEqual(lines[:6], ['anthropic: pot 8.00', 'bedrock: pot 8.00', 'deepinfra: pot 8.00', 'google: pot 0',
                                         'perplexity: pot 8.00', 'caps file: team total 44.00, one GO at most 33.00'])
            self.assertRegex(lines[6], r'^the NanoGPT pot activate accepts: from [0-9]+\.[0-9]{2} to 12\.00$')
            self.assertEqual(lines[7], 'CHECKED')
            self.assertEqual(run('8.00', calls='10')[7], 'CHECKED')
            self.assertRegex(run('11.00')[6], r"^NO ROOM: the NanoGPT pot must be at least [0-9]+\.[0-9]{2}, and only 0\.00 is left: lower another gate's pot first$")


class AddressCheckTests(unittest.TestCase):
    def run_main(self, argv, resolver, run=None):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = addresses.main(argv, lookup=resolver, **({} if run is None else {'run': run}))
        lines = out.getvalue().splitlines()
        return code, (json.loads(lines[0]) if len(lines) == 1 and lines[0].startswith('{') else out.getvalue())

    def folder(self):
        folder = Path(tempfile.mkdtemp(prefix='nanogpt-addresses-'))
        self.addCleanup(shutil.rmtree, folder, True)
        return folder

    def test_render_check_and_a_new_address(self):
        folder = self.folder()
        dropin = folder / '50-nanogpt-addresses.conf'
        # The one address api.nano-gpt.com had when the gate was written, given twice.
        resolver = FakeResolver([answer('168.220.91.153'), answer('168.220.91.153')])
        code, text = self.run_main(['render'], resolver)
        self.assertEqual(code, 0)
        self.assertEqual(text, addresses.HEADER + '[Service]\nIPAddressAllow=168.220.91.153/32\n')
        self.assertEqual(resolver.calls, [(HOST, 443, socket.AF_INET, socket.SOCK_STREAM)])
        dropin.write_text(text)
        self.assertEqual(self.run_main(['check', '--dropin', str(dropin)], resolver),
                         (0, {'status': 'ok', 'host': HOST, 'allowed': 1, 'resolved': 1, 'new': [], 'stale': []}))
        code, line = self.run_main(['check', '--dropin', str(dropin)], FakeResolver([answer('168.220.91.154')]))
        self.assertEqual((code, line['error'], line['new'], line['stale']),
                         (2, 'NANOGPT_ADDRESSES_CHANGED', ['168.220.91.154'], ['168.220.91.153']))

    def test_render_refuses_a_non_public_address_and_dns_failure_refuses(self):
        for result in ([answer('10.0.0.1')], [answer('127.0.0.1')], [answer('192.168.1.1')]):
            with self.subTest(result=result):
                self.assertEqual(self.run_main(['render'], FakeResolver(result)), (2, {'status': 'refused', 'error': 'DROPIN_INVALID'}))
        self.assertEqual(self.run_main(['render'], FakeResolver(socket.gaierror(-2, 'x'))),
                         (2, {'status': 'refused', 'error': 'DNS_UNAVAILABLE'}))

    def test_watch_announces_a_change_once(self):
        folder = self.folder()
        dropin, state = folder / 'd.conf', folder / 'announced'
        dropin.write_text(addresses.render({addresses.ipaddress.IPv4Address('168.220.91.153')}))
        moved = FakeResolver([answer('168.220.91.200')])
        code, line = self.run_main(['watch', '--dropin', str(dropin), '--state', str(state)], moved)
        self.assertEqual((code, line['error'], line['announced']), (3, 'NANOGPT_ADDRESSES_CHANGED', 'now'))
        self.assertEqual(self.run_main(['watch', '--dropin', str(dropin), '--state', str(state)], moved)[0], 0)
        self.assertEqual(self.run_main(['watch', '--dropin', str(dropin), '--state', str(state)],
                                       FakeResolver(socket.gaierror(-2, 'x'))), (0, {'status': 'dns_unavailable', 'announced': False}))
        self.assertEqual(self.run_main(['watch', '--dropin', str(dropin), '--state', str(state)],
                                       FakeResolver([answer('168.220.91.153')]))[0], 0)
        self.assertFalse(state.exists())

    def test_update_adds_todays_answer_reloads_and_names_the_nanogpt_restart(self):
        folder = self.folder()
        dropin = folder / 'd.conf'
        dropin.write_text(addresses.render({addresses.ipaddress.IPv4Address('168.220.91.153')}))
        calls = []
        code, line = self.run_main(['update', '--dropin', str(dropin)], FakeResolver([answer('168.220.91.200')]),
                                   run=lambda argv, **_k: calls.append(argv) or Completed(0))
        self.assertEqual((code, line['added'], line['stale'], line['next']),
                         (0, ['168.220.91.200'], ['168.220.91.153'], 'systemctl restart debateai-preview-nanogpt-budget'))
        self.assertEqual(calls, [['/usr/bin/systemctl', 'daemon-reload']])
        self.assertEqual(oct(dropin.stat().st_mode & 0o777), '0o644')
        self.assertIn('IPAddressAllow=168.220.91.153/32\nIPAddressAllow=168.220.91.200/32\n', dropin.read_text())

    def test_the_script_is_perplexitys_with_nanogpts_names_and_sends_no_key(self):
        script = (V3 / 'nanogpt_addresses.py').read_text()
        for absent in ('api-key', 'Authorization', 'urllib', 'http.client', 'HTTPSConnection', 'create_connection', 'PROFILES'):
            self.assertNotIn(absent, script)
        perplexity = (V3 / 'perplexity_addresses.py').read_text()
        code = lambda text: text[text.index("systemd's IPAddressAllow="):]  # noqa: E731 - everything after the docstring's head
        renamed = (code(perplexity).replace('api.perplexity.ai', HOST).replace('PERPLEXITY_ADDRESSES_CHANGED', 'NANOGPT_ADDRESSES_CHANGED')
                   .replace('perplexity_addresses.py', 'nanogpt_addresses.py').replace('README-perplexity.md', 'README-nanogpt.md')
                   .replace('perplexity', 'nanogpt').replace('Perplexity', 'NanoGPT'))
        self.assertEqual(code(script), renamed)


if __name__ == '__main__':
    unittest.main()
