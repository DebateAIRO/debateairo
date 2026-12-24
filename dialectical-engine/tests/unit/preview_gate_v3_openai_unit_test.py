"""The OpenAI gate's systemd files, its address check, its key shape and its install guide (deploy/preview-gate/v3).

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
UNIT = SYSTEMD / 'debateai-preview-openai-budget.service'
HALT_UNIT, HALT_TIMER = SYSTEMD / 'debateai-preview-openai-halt-watch.service', SYSTEMD / 'debateai-preview-openai-halt-watch.timer'
CHECK_UNIT, CHECK_TIMER = SYSTEMD / 'debateai-preview-openai-addresses.service', SYSTEMD / 'debateai-preview-openai-addresses.timer'
TARGET_DROPIN = SYSTEMD / 'debateai-preview.target.d/50-openai-gate.conf'
NANO_UNIT, NANO_HALT = SYSTEMD / 'debateai-preview-nanogpt-budget.service', SYSTEMD / 'debateai-preview-nanogpt-halt-watch.service'
NANO_CHECK = SYSTEMD / 'debateai-preview-nanogpt-addresses.service'
OLDER_UNITS = ('debateai-preview-provider-budget.service', 'debateai-preview-gate-halt-watch.service',
               'debateai-preview-anthropic-budget.service', 'debateai-preview-anthropic-halt-watch.service',
               'debateai-preview-perplexity-budget.service', 'debateai-preview-perplexity-halt-watch.service',
               'debateai-preview-nanogpt-budget.service', 'debateai-preview-nanogpt-halt-watch.service')
README = V3 / 'README-openai.md'
GATE = ROOT / 'packages/providers/ops/preview_budget_authority.py'
HELPER = ROOT / 'packages/providers/ops/preview_budget_helper.py'
ALERT = ROOT / 'deploy/preview-lifecycle/v1/alert.mjs'
COMMON = ROOT / 'deploy/preview-lifecycle/v1/common.mjs'
AFTER_RESTART = ROOT / 'deploy/preview-lifecycle/v1/runner-after-restart.mjs'
PARITY = ROOT / 'tests/unit/fixtures/preview-model-rows-openai.json'
OPERATOR = '/opt/debateai-v3-preview/operator/openai-budget-v1/'
PRIVATE = '/var/lib/debateai-v3-preview/provider-openai-authority-v1'
GO = '/etc/debateai-v3-preview/provider-openai-go-v1.json'
SOCKET = '/run/debateai-v3-preview/openai-budget-v1.sock'
DROPIN = '/etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf'
HOST = 'api.openai.com'
LUNA = 'gpt-6-luna'
OPENAI_HIDDEN = 'InaccessiblePaths=-%s -%s' % (PRIVATE, GO)
NANO_PRIVATE = '/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1'
NANO_GO = '/etc/debateai-v3-preview/provider-nanogpt-go-v1.json'
# The two addresses api.openai.com had on 2026-12-15, the same from three resolvers.
ADDRESSES = ('162.159.140.245', '172.66.0.243')


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


addresses = load(V3 / 'openai_addresses.py', 'openai_addresses')
gate = load(GATE, 'production_preview_budget_authority_for_openai_units')  # Import only: no helper runs.
gate_watch = load(V2 / 'gate_watch.py', 'gate_watch_openai_unit')
preview_key = load(V3 / 'preview_key.py', 'preview_key_openai_unit')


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
    def test_exec_lines_name_the_openai_gate_go_state_socket_and_its_address_check(self):
        self.assertEqual(values(UNIT, 'ExecStartPre'),
                         ['/usr/bin/python3 -I ' + OPERATOR + 'openai_addresses.py check --dropin ' + DROPIN])
        start = values(UNIT, 'ExecStart')
        self.assertEqual(len(start), 1)
        start = start[0].split()
        self.assertEqual(start[:4], ['/usr/bin/python3', '-I', OPERATOR + 'preview_budget_authority.py', 'serve'])
        self.assertEqual(dict(zip(start[4::2], start[5::2])), {'--private': PRIVATE, '--go': GO, '--socket': SOCKET})
        self.assertTrue(gate.socket_path_allowed(SOCKET))
        self.assertEqual(values(UNIT, 'ReadWritePaths'), [PRIVATE + ' /run/debateai-v3-preview'])
        self.assertEqual(values(UNIT, 'Documentation'), ['file://' + OPERATOR + 'README-openai.md'])
        self.assertEqual(gate.GATE_PATHS['openai'], (PRIVATE, GO))
        self.assertEqual(gate.KEY_REFUSED_HALT, 'provider_key_refused')

    def test_egress_is_ipv4_only_to_the_resolver_stub_and_the_checked_dropin(self):
        self.assertEqual(values(UNIT, 'IPAddressDeny'), ['any'])
        self.assertEqual(values(UNIT, 'IPAddressAllow'), ['127.0.0.53/32'])  # The /32s come from the drop-in only.
        self.assertEqual(values(UNIT, 'RestrictAddressFamilies'), ['AF_UNIX AF_INET'])
        self.assertEqual(addresses.HOST, HOST)
        self.assertIn(DROPIN, addresses.HEADER)

    def test_everything_else_is_the_reviewed_nanogpt_unit(self):
        changed = {'Description', 'Documentation', 'ExecStartPre', 'ExecStart', 'ReadWritePaths', 'InaccessiblePaths'}
        self.assertEqual(without(UNIT, changed), without(NANO_UNIT, changed))
        hidden, nano = hidden_of(UNIT), hidden_of(NANO_UNIT)
        self.assertEqual(hidden - nano, {'-' + NANO_PRIVATE, '-' + NANO_GO})
        self.assertEqual(nano - hidden, {'-' + PRIVATE, '-' + GO})

    def test_every_other_gate_unit_hides_this_gates_folder_and_go_on_one_added_line(self):
        for name in OLDER_UNITS:
            with self.subTest(unit=name):
                lines = (SYSTEMD / name).read_text().splitlines()
                self.assertEqual(lines.count(OPENAI_HIDDEN), 1)
        self.assertNotIn('-' + PRIVATE, hidden_of(UNIT))
        self.assertNotIn('-' + PRIVATE, hidden_of(HALT_UNIT))
        # Every gate unit and halt watcher in the folder, this one's included: the other gates' state is hidden.
        units = [path for path in sorted(SYSTEMD.glob('*.service')) if '--private' in ' '.join(values(path, 'ExecStart'))]
        self.assertEqual(len(units), 10)
        for unit in units:
            start = ' '.join(values(unit, 'ExecStart')).split()
            own = start[start.index('--private') + 1]
            with self.subTest(unit=unit.name):
                for name, (state, go) in gate.GATE_PATHS.items():
                    if state != own:
                        self.assertLessEqual({'-' + state, '-' + go}, hidden_of(unit), name)

    def test_watchers_follow_the_openai_gate_with_their_own_state_and_notices(self):
        start = values(HALT_UNIT, 'ExecStart')[0].split()
        self.assertEqual(start[:3], ['/usr/bin/python3', '-I', OPERATOR + 'gate_watch.py'])
        args = gate_watch.parse_args(start[3:])
        # A month without credit gives a trial call about every ten minutes: a lower daily threshold than the others' 100.
        self.assertEqual((str(args.private), args.notice, args.unbilled_alert_at), (PRIVATE, 'openai-halted', 20))
        self.assertEqual(values(HALT_UNIT, 'StateDirectory'), ['debateai-preview-openai-halt-watch'])
        self.assertTrue(str(args.state).startswith('/var/lib/debateai-preview-openai-halt-watch/'))
        self.assertIn('-' + PRIVATE + '/api-key.txt', hidden_of(HALT_UNIT))
        same = {'Description', 'ExecStart', 'StateDirectory', 'InaccessiblePaths'}
        self.assertEqual(without(HALT_UNIT, same), without(NANO_HALT, same))
        self.assertEqual(hidden_of(HALT_UNIT) - hidden_of(NANO_HALT), {'-' + NANO_PRIVATE, '-' + NANO_GO, '-' + PRIVATE + '/api-key.txt'})
        self.assertEqual(hidden_of(NANO_HALT) - hidden_of(HALT_UNIT), {'-' + PRIVATE, '-' + GO, '-' + NANO_PRIVATE + '/api-key.txt'})
        check = values(CHECK_UNIT, 'ExecStart')[0].split()
        self.assertEqual(check[:4], ['/usr/bin/python3', '-I', OPERATOR + 'openai_addresses.py', 'watch'])
        options = dict(zip(check[4::2], check[5::2]))
        self.assertEqual(options['--dropin'], DROPIN)
        self.assertTrue(options['--state'].startswith('/var/lib/debateai-preview-openai-addresses/'))
        self.assertEqual(values(CHECK_UNIT, 'StateDirectory'), ['debateai-preview-openai-addresses'])
        self.assertEqual(values(CHECK_UNIT, 'OnFailure'), ['debateai-preview-notice@openai-addresses-mismatch.service'])
        same = {'Description', 'ExecStart', 'StateDirectory', 'OnFailure'}
        self.assertEqual(without(CHECK_UNIT, same), without(NANO_CHECK, same))
        for timer, v2 in ((HALT_TIMER, V2 / 'systemd/debateai-preview-gate-halt-watch.timer'),
                          (CHECK_TIMER, V2 / 'systemd/debateai-preview-gate-addresses.timer')):
            with self.subTest(timer=timer.name):
                self.assertEqual(without(timer, {'Description'}), without(v2, {'Description'}))

    def test_the_halt_watcher_knows_every_openai_notice(self):
        self.assertIn('openai-halted', gate_watch.NOTICE_KINDS)
        kinds = (gate_watch.UNBILLED_KINDS, gate_watch.BOOKED_KINDS, gate_watch.UNDELIVERED_KINDS, gate_watch.REOPENED_KINDS,
                 gate_watch.REMINDER_KINDS)
        self.assertEqual([table['openai-halted'] for table in kinds],
                         ['openai-unbilled', 'openai-booked', 'openai-undelivered', 'openai-reopened', 'openai-reminder'])
        calls = []

        def run(argv, **_kwargs):
            calls.append(argv)
            return Completed(0)
        for kind, code in (('openai-halted', 'provider_key_refused'), ('openai-unbilled', '20_2026_12_15'),
                           ('openai-booked', '3_2026_12_15'), ('openai-undelivered', '3_2026_12_15'),
                           ('openai-reminder', '2d_uncertain_charge'), ('openai-reopened', '1_2026_12_15')):
            with self.subTest(kind=kind):
                self.assertEqual(gate_watch.queue_notice(code, run, kind), 'debateai-preview-notice@%s-%s.service' % (kind, code))
        with self.assertRaises(gate_watch.WatchError):
            gate_watch.queue_notice('x', run, 'openai-addresses')
        # The NanoGPT gate keeps its own notices beside them.
        self.assertEqual(gate_watch.UNBILLED_KINDS['nanogpt-halted'], 'nanogpt-unbilled')

    def test_the_alert_mails_each_openai_notice_with_this_gates_own_command(self):
        text = ALERT.read_text()
        self.assertIn('openai-halted|openai-addresses|openai-unbilled|openai-booked|openai-undelivered|openai-reminder|openai-reopened|openai-selfopened)', text)
        self.assertIn("OPENAI_PRIVATE = '%s'" % PRIVATE, text)
        self.assertIn("OPENAI_FOLDER = '%s'" % OPERATOR.rstrip('/'), text)
        self.assertIn("OPENAI_UNIT = '%s'" % UNIT.name, text)
        # A refused key has its own halt text; no credit is never a halt here, so it has none.
        self.assertIn("      %s: {\n        why: 'OpenAI refused the key" % gate.KEY_REFUSED_HALT, text)
        block = text[text.index('const OPENAI_NOTICES'):text.index("'openai-reminder'")]
        self.assertNotIn(gate.NO_CREDIT_HALT, block)
        self.assertIn('"A new key"', block)
        self.assertIn("privateDir: OPENAI_PRIVATE, go: '%s', unit: OPENAI_UNIT" % GO, text)
        self.assertIn('openai_addresses.py update --dropin %s && systemctl restart debateai-preview-openai-budget' % DROPIN, text)
        # The unbilled e-mail says the month's credit may be used up, and where to look.
        credit = text[text.index('const openAiCreditParagraph'):text.index('const OPENAI_NOTICES')]
        for needed in ("the month's credit is used up", 'platform.openai.com', 'Settings, Billing', '"Monthly credit"',
                       'vendor_error.code', 'insufficient_quota'):
            self.assertIn(needed, credit)
        self.assertIn("'openai-unbilled': unbilledNotice('OpenAI', OPENAI_FOLDER, OPENAI_PRIVATE, OPENAI_UNIT, openAiCreditParagraph)", text)

    def test_the_release_tools_list_this_gate_with_its_own_switch(self):
        self.assertIn("name: 'openai', folder: '%s', privateDir: '%s', go: '%s'" % (OPERATOR.rstrip('/'), PRIVATE, GO), COMMON.read_text())
        self.assertIn("name: 'openai', unit: '%s', folder: '%s', privateDir: '%s', go: '%s', needed: 'target', ownSwitch: true"
                      % (UNIT.name, OPERATOR.rstrip('/'), PRIVATE, GO), AFTER_RESTART.read_text())

    def test_the_target_dropin_wants_exactly_the_three_new_units(self):
        wanted = ' '.join(values(TARGET_DROPIN, 'Wants')).split()
        self.assertEqual(sorted(wanted), sorted([UNIT.name, HALT_TIMER.name, CHECK_TIMER.name]))
        for name in wanted:
            self.assertTrue((SYSTEMD / name).is_file(), name)
        for path in (UNIT, HALT_UNIT, CHECK_UNIT, HALT_TIMER, CHECK_TIMER, TARGET_DROPIN):
            self.assertNotIn('[Install]', path.read_text().splitlines())

    def test_the_key_command_and_the_gate_take_the_same_key_shape(self):
        self.assertEqual(preview_key.FOLDERS['openai'], PRIVATE)
        # The gate's profile is read from its source: the core loads the helper only with its custody checks.
        source = HELPER.read_text()
        pattern = re.search(r"class OpenAiProfile\(BedrockProfile\):.*?\n    key_pattern = r'([^']+)'", source, re.S).group(1)
        self.assertEqual(preview_key.SHAPES['openai'].pattern, pattern)
        deepinfra = re.search(r"class DeepInfraProfile:.*?\n    key_pattern = r'([^']+)'", source, re.S).group(1)
        self.assertEqual(preview_key.SHAPES['deepinfra'].pattern, deepinfra)
        for prefix in ('sk-proj-', 'sk-svcacct-', 'sk-admin-'):
            self.assertIn(prefix, deepinfra)
        code = 'Synthetic' + 'Test' + 'Value' + '0123456789' + '_abc-def'  # A made-up test value, not a key.
        for key in ('sk-' + 'proj-' + code, 'sk-' + 'svcacct-' + code):
            self.assertTrue(preview_key.SHAPES['openai'].fullmatch(key))
            self.assertIsNone(preview_key.SHAPES['deepinfra'].fullmatch(key))
        for key in ('sk-' + 'admin-' + code, 'sk-' + code, 'sk-' + 'proj-' + 'a' * 505):
            self.assertIsNone(preview_key.SHAPES['openai'].fullmatch(key))


class ReadmeTests(unittest.TestCase):
    def setUp(self):
        self.readme = README.read_text()
        self.flat = ' '.join(self.readme.split())

    def test_readme_names_the_paths_the_model_and_the_key_command(self):
        for name in (OPERATOR, PRIVATE, GO, SOCKET, DROPIN, 'preview-provider-budget-go-v3', '"openai"', LUNA, HOST,
                     'max_completion_tokens', 'reasoning_effort', '`store: false`', '`service_tier: "default"`',
                     'TEAM_TOTAL_BUDGET_EXCEEDED', 'CONCURRENCY_EXCEEDS_BUDGET', 'preview_key.py install openai',
                     'preview_key.py install openai --replace', 'openai_budget_socket', 'preview:gpt-6-luna-openai',
                     'getent ahostsv4 ' + HOST, 'openai_addresses.py render', 'openai_addresses.py update',
                     'OPENAI_ADDRESSES_CHANGED', 'MODEL_COOLING', 'PROVIDER_REFUSED_UNBILLED', 'sk-proj-', 'sk-svcacct-',
                     'sk-admin-', 'provider_key_refused', 'unsupported_country_region_territory', 'insufficient_quota',
                     'project_spend_limit_exceeded', UNIT.name, HALT_TIMER.name, CHECK_TIMER.name, TARGET_DROPIN.name,
                     'Run it twice', 'What only the server can prove', '## New code for every gate', '**Monthly credit.**',
                     '**A new key (when OpenAI refuses the key, or it may have leaked).**', '**Emergency off.**',
                     '**Re-open after a halt (or after the 31 days).**', '--unbilled-alert-at 20',
                     'GATE_POT_UNANSWERED:openai', 'provider_estimated_cost_usd'):
            self.assertIn(name, self.readme)
        # The release guide's two sections this gate's upload follows.
        for name in ('"The OpenAI gate: the upload that brings it"', '"Taking the NanoGPT gate out of use"'):
            self.assertIn(name, self.flat)
        self.assertIn('README-openai.md', (V3 / 'README.md').read_text())
        self.assertNotIn('provider_no_credit', self.readme)

    def test_the_sections_keep_the_nanogpt_guides_order(self):
        def headings(text):
            return [line for line in text.splitlines() if line.startswith('## ')]
        self.assertEqual(headings(self.readme), headings((V3 / 'README-nanogpt.md').read_text()))

    def test_the_account_steps_say_how_to_make_the_key_and_keep_the_text(self):
        step = ' '.join(self.readme[self.readme.index('**0. In the OpenAI account'):self.readme.index('**1. Gate folder.**')].split())
        for text in ('A project of its own for the site', '**Restricted**', 'only the permission to make model requests',
                     'sharing of inputs and outputs** with OpenAI **Disabled', '"Enabled per call"', 'Disabled',
                     'Never use "Claim free tokens"', 'which would train its models on it', 'monthly spend limit',
                     'second guard', 'Settings, Billing'):
            self.assertIn(text, step)
        for text in ('up to 30 days to check for abuse', 'A debate never waits for Luna.', "answer-role rotation is on",
                     'It takes Luna over from NanoGPT.', 'OpenAI states no cost, so the gate\'s own sum is the charge.',
                     'No credit and spend limits never halt.', 'two IPv4 addresses, the same from three resolvers'):
            self.assertIn(text, self.flat)

    def test_the_readme_carries_no_price_and_no_pot(self):
        """The owner's figures live on the server, and OpenAI's prices in the reviewed row and its parity file."""
        self.assertIsNone(re.search(r'\$[0-9]*[1-9]', self.readme))
        self.assertIsNone(re.search(r'per million', self.readme))
        parity = json.loads(PARITY.read_text())
        figures = {value for step in parity['settlement_steps'] for key, value in step.items() if key.endswith('_usd_per_m')}
        figures |= {parity['rows'][0]['input_usd_per_m'], parity['rows'][0]['output_usd_per_m'],
                    parity['reservation']['upper_input_usd_per_m'], parity['reservation']['upper_output_usd_per_m']}
        text = self.readme.replace('Decimal("0.01")', '')  # The pot-range block rounds to whole cents: not a price.
        for figure in figures:
            self.assertIsNone(re.search(r'(?<![0-9.])%s(?![0-9])' % re.escape(figure), text), figure)

    def test_the_go_takes_the_owners_figures_from_the_server(self):
        go = re.search(r"jq -n [^\n]*provider:\"openai\"[^\n]*", self.readme).group(0)
        for field in ('daily_budget_usd:$d', 'max_paid_posts_per_day:$c', 'max_concurrent_calls:$n',
                      'max_final_writer_calls:1', 'enabled_models:["%s"]' % LUNA):
            self.assertIn(field, go)
        self.assertEqual(re.search(r'scope_id:"([^"]+)"', go).group(1), 'preview-deepinfra-v3-20261010')
        self.assertIn("DAILY_BUDGET=<the owner's figure>; DAILY_CALLS=<the owner's figure>; CALLS_AT_ONCE=<the owner's figure>",
                      self.readme)
        self.assertIsNone(re.search(r'max_concurrent_calls:[0-9]', self.readme))

    def test_the_older_units_are_reinstalled_and_checked_live_before_the_key(self):
        step, key = self.readme.index('**3a. Re-install the eight older gate units'), self.readme.index('**4. The OpenAI key.')
        self.assertLess(step, key)
        block = self.readme[step:key]
        for needed in (*OLDER_UNITS, 'systemctl daemon-reload', 'systemctl show -p InaccessiblePaths',
                       'provider-openai-authority-v1', 'provider-openai-go-v1.json', '> ' + OPENAI_HIDDEN):
            self.assertIn(needed, block)
        self.assertLess(block.index('diff "/etc/systemd/system/$U" "$D/$U"'),
                        block.index('install -o root -g root -m 0644 $S/debateai-preview-provider-budget.service'))
        key_step = self.readme[key:self.readme.index('**5. The GO')]
        self.assertLess(key_step.index('systemctl show -p InaccessiblePaths debateai-preview-$U.service'),
                        key_step.index('preview_key.py install openai'))
        checks = re.findall(r'^for U in ([a-z -]+); do systemctl show -p InaccessiblePaths', self.readme, re.M)
        self.assertEqual(len(checks), 2)
        for names in checks:
            self.assertEqual(['debateai-preview-%s.service' % name for name in names.split()], list(OLDER_UNITS))

    def test_the_probe_runs_in_the_generic_fence_and_must_pass_before_luna_is_seated(self):
        line = next(text for text in self.readme.splitlines() if text.startswith('systemd-run') and ' probe ' in text)
        self.assertIn('--unit=' + gate.probe_unit_name('openai').removesuffix('.service') + ' ', line)
        for needed in ('IPAddressDeny=any', 'NoNewPrivileges=yes', '-p CapabilityBoundingSet= ', '--model ' + LUNA,
                       "-p IPAddressAllow=127.0.0.53/32 $(sed -n 's#^IPAddressAllow=#-p IPAddressAllow=#p' " + DROPIN + ')',
                       "'RestrictAddressFamilies=AF_UNIX AF_INET'", 'ProtectSystem=strict', 'ReadWritePaths=$P '):
            self.assertIn(needed, line)
        hidden = re.search(r"InaccessiblePaths=([^']*)'", line).group(1).split()
        others = [path for name, pair in gate.GATE_PATHS.items() if name != 'openai' for path in pair]
        for path in [*others, *gate.RETIRED_GATE_PATHS]:
            self.assertIn('-' + path, hidden)
        self.assertFalse(any('-' + path in hidden for path in gate.GATE_PATHS['openai']))
        self.assertNotIn(gate.CAPS_PATH, line)
        probe, switch_on = self.readme.index('**8. Probe'), self.readme.index('## Switch it on')
        self.assertLess(self.readme.index('**4. The OpenAI key.'), probe)
        self.assertLess(probe, switch_on)
        self.assertIn('It must pass before the new settings version seats Luna through OpenAI.',
                      ' '.join(self.readme[probe:switch_on].split()))

    def test_every_other_gates_probe_line_hides_the_openai_gate(self):
        for name in ('README.md', 'README-anthropic.md', 'README-perplexity.md', 'README-nanogpt.md'):
            with self.subTest(readme=name):
                line = next(text for text in (V3 / name).read_text().splitlines()
                            if text.startswith('systemd-run') and ' probe ' in text)
                hidden = re.search(r"InaccessiblePaths=([^']*)'", line).group(1).split()
                self.assertLessEqual({'-' + PRIVATE, '-' + GO}, set(hidden))

    def test_the_gate_runs_and_is_probed_before_the_settings_check(self):
        install = self.readme[self.readme.index('## Install'):self.readme.index('## Switch it on')]
        self.assertIn('before SB2, so before the practice, before the settings check of the new version (SV3) and before the switch',
                      ' '.join(install.split()))
        steps = [install.index(head) for head in ('**0. In the OpenAI account', '**1. Gate folder.**', '**2. Addresses.**',
                                                  '**3. Private state folder.**', '**3a. Re-install', '**4. The OpenAI key.',
                                                  '**5. The GO', '**6. init, then activate.**', '**7. Install the units',
                                                  '**8. Probe')]
        self.assertEqual(steps, sorted(steps))
        boot = install.index('50-openai-gate.conf /etc/systemd/system/debateai-preview.target.d/')
        self.assertLess(install.index('systemctl start debateai-preview-openai-budget\n'), boot)
        self.assertLess(boot, install.index('systemctl show -p Wants debateai-preview.target | grep -c debateai-preview-openai-budget'))
        switch_on = self.readme[self.readme.index('## Switch it on'):self.readme.index('## Daily operations')]
        heads = [switch_on.index(head) for head in ('**1. The notice, when it is owed.**',
                                                    '**2. The gate running, start at boot, and the two watchers.**',
                                                    '**3. The credit, the key and the probe', '**4. The runner.**',
                                                    "**5. The app's two settings", '**6. The line-up, in the upload')]
        self.assertEqual(heads, sorted(heads))
        self.assertIn('GATE_CAPACITY_UNREAD', switch_on)
        self.assertIn('So this gate is installed, `active` and probed before SV3.', ' '.join(switch_on.split()))

    def test_the_pot_range_block_prints_what_activate_accepts(self):
        # Step 5's first block, run on made-up caps and GO files; the gate's own test seams stand in for root's custody.
        block = re.search(r"<<'PY'\n(.*?)\nPY\n", self.readme, re.S).group(1)
        self.assertIn('gate.load_helper()', block.splitlines())
        check = ('\nworst = gate.in_flight_worst_case(gate.profile_of("openai"), ["gpt-6-luna"], int(sys.argv[2]), 1)'
                 '\nassert worst <= smallest < worst + Decimal("0.01"), (worst, smallest)\nprint("CHECKED")\n')
        names = ('deepinfra', 'anthropic', 'perplexity', 'google', 'bedrock', 'nanogpt', 'openai')
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            for name in ('preview_budget_authority.py', 'preview_budget_helper.py'):
                shutil.copy(GATE.parent / name, base / name)
            (base / 'caps.json').write_text(json.dumps({'schema': 'preview-provider-budget-caps-v1', 'max_go_budget_usd': '33.00',
                                                         'team_total_budget_usd': '44.00'}))
            seams = ("import os; gate.load_helper(skip_custody_for_tests=True); gate.CAPS_PATH = %r; gate.CAPS_OWNER_UID = os.getuid(); "
                     "gate.GATE_PATHS = {n: ('-', %r + '/' + n + '.json') for n in %r}" % (str(base / 'caps.json'), folder, names))

            def run(pot, calls='4'):
                for name in ('deepinfra', 'anthropic', 'perplexity', 'nanogpt'):
                    (base / ('%s.json' % name)).write_text(json.dumps({'schema': 'preview-provider-budget-go-v3', 'provider': name,
                                                                       'daily_budget_usd': pot}))
                done = subprocess.run([sys.executable, '-I', '-', str(base), calls], input=block.replace('gate.load_helper()', seams) + check,
                                      capture_output=True, text=True, check=False)
                self.assertEqual(done.returncode, 0, done.stderr)
                return done.stdout.splitlines()
            lines = run('8.00')
            self.assertEqual(lines[:7], ['anthropic: pot 8.00', 'bedrock: pot 0', 'deepinfra: pot 8.00', 'google: pot 0',
                                         'nanogpt: pot 8.00', 'perplexity: pot 8.00',
                                         'caps file: team total 44.00, one GO at most 33.00'])
            self.assertRegex(lines[7], r'^the OpenAI pot activate accepts: from [0-9]+\.[0-9]{2} to 12\.00$')
            self.assertEqual(lines[8], 'CHECKED')
            self.assertEqual(run('8.00', calls='10')[8], 'CHECKED')
            self.assertRegex(run('11.00')[7], r"^NO ROOM: the OpenAI pot must be at least [0-9]+\.[0-9]{2}, and only 0\.00 is left: lower another gate's pot first$")


class AddressCheckTests(unittest.TestCase):
    def run_main(self, argv, resolver, run=None):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = addresses.main(argv, lookup=resolver, **({} if run is None else {'run': run}))
        lines = out.getvalue().splitlines()
        return code, (json.loads(lines[0]) if len(lines) == 1 and lines[0].startswith('{') else out.getvalue())

    def folder(self):
        folder = Path(tempfile.mkdtemp(prefix='openai-addresses-'))
        self.addCleanup(shutil.rmtree, folder, True)
        return folder

    def test_render_check_and_a_new_address(self):
        folder = self.folder()
        dropin = folder / '50-openai-addresses.conf'
        resolver = FakeResolver([answer(ADDRESSES[1]), answer(ADDRESSES[0]), answer(ADDRESSES[1])])
        code, text = self.run_main(['render'], resolver)
        self.assertEqual(code, 0)
        self.assertEqual(text, addresses.HEADER + '[Service]\nIPAddressAllow=%s/32\nIPAddressAllow=%s/32\n' % ADDRESSES)
        self.assertEqual(resolver.calls, [(HOST, 443, socket.AF_INET, socket.SOCK_STREAM)])
        dropin.write_text(text)
        self.assertEqual(self.run_main(['check', '--dropin', str(dropin)], resolver),
                         (0, {'status': 'ok', 'host': HOST, 'allowed': 2, 'resolved': 2, 'new': [], 'stale': []}))
        code, line = self.run_main(['check', '--dropin', str(dropin)], FakeResolver([answer(ADDRESSES[0]), answer('172.66.0.244')]))
        self.assertEqual((code, line['error'], line['new'], line['stale']),
                         (2, 'OPENAI_ADDRESSES_CHANGED', ['172.66.0.244'], [ADDRESSES[1]]))

    def test_render_refuses_a_non_public_address_and_dns_failure_refuses(self):
        for result in ([answer('10.0.0.1')], [answer('127.0.0.1')], [answer('192.168.1.1')], [answer('169.254.1.1')]):
            with self.subTest(result=result):
                self.assertEqual(self.run_main(['render'], FakeResolver(result)), (2, {'status': 'refused', 'error': 'DROPIN_INVALID'}))
        self.assertEqual(self.run_main(['render'], FakeResolver(socket.gaierror(-2, 'x'))),
                         (2, {'status': 'refused', 'error': 'DNS_UNAVAILABLE'}))

    def test_watch_announces_a_change_once(self):
        folder = self.folder()
        dropin, state = folder / 'd.conf', folder / 'announced'
        dropin.write_text(addresses.render({addresses.ipaddress.IPv4Address(address) for address in ADDRESSES}))
        moved = FakeResolver([answer('162.159.140.246')])
        code, line = self.run_main(['watch', '--dropin', str(dropin), '--state', str(state)], moved)
        self.assertEqual((code, line['error'], line['announced']), (3, 'OPENAI_ADDRESSES_CHANGED', 'now'))
        self.assertEqual(self.run_main(['watch', '--dropin', str(dropin), '--state', str(state)], moved)[0], 0)
        self.assertEqual(self.run_main(['watch', '--dropin', str(dropin), '--state', str(state)],
                                       FakeResolver(socket.gaierror(-2, 'x'))), (0, {'status': 'dns_unavailable', 'announced': False}))
        self.assertEqual(self.run_main(['watch', '--dropin', str(dropin), '--state', str(state)],
                                       FakeResolver([answer(ADDRESSES[0])]))[0], 0)
        self.assertFalse(state.exists())

    def test_update_adds_todays_answer_reloads_and_names_the_openai_restart(self):
        folder = self.folder()
        dropin = folder / 'd.conf'
        dropin.write_text(addresses.render({addresses.ipaddress.IPv4Address(ADDRESSES[0])}))
        calls = []
        code, line = self.run_main(['update', '--dropin', str(dropin)], FakeResolver([answer(ADDRESSES[1])]),
                                   run=lambda argv, **_k: calls.append(argv) or Completed(0))
        self.assertEqual((code, line['added'], line['stale'], line['next']),
                         (0, [ADDRESSES[1]], [ADDRESSES[0]], 'systemctl restart debateai-preview-openai-budget'))
        self.assertEqual(calls, [['/usr/bin/systemctl', 'daemon-reload']])
        self.assertEqual(oct(dropin.stat().st_mode & 0o777), '0o644')
        self.assertIn('IPAddressAllow=%s/32\nIPAddressAllow=%s/32\n' % ADDRESSES, dropin.read_text())

    def test_the_script_is_perplexitys_with_openais_names_and_sends_no_key(self):
        script = (V3 / 'openai_addresses.py').read_text()
        for absent in ('api-key', 'Authorization', 'urllib', 'http.client', 'HTTPSConnection', 'create_connection', 'PROFILES'):
            self.assertNotIn(absent, script)
        perplexity = (V3 / 'perplexity_addresses.py').read_text()
        code = lambda text: text[text.index("systemd's IPAddressAllow="):]  # noqa: E731 - everything after the docstring's head
        renamed = (code(perplexity).replace('api.perplexity.ai', HOST).replace('PERPLEXITY_ADDRESSES_CHANGED', 'OPENAI_ADDRESSES_CHANGED')
                   .replace('perplexity_addresses.py', 'openai_addresses.py').replace('README-perplexity.md', 'README-openai.md')
                   .replace('perplexity', 'openai').replace('Perplexity', 'OpenAI'))
        self.assertEqual(code(script), renamed)


if __name__ == '__main__':
    unittest.main()
