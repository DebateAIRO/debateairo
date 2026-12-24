"""The reviewed gate v2 systemd files and the DeepInfra address check.

Offline only: no DNS, no network, no systemd. A fake resolver stands in for getaddrinfo.
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import socket
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
V2 = ROOT / 'deploy/preview-gate/v2'
V3 = ROOT / 'deploy/preview-gate/v3'
# The gate's unit and the two watcher units are v3's: their same-named files replaced v2's, which are gone.
# The hardening checked here is theirs now; the v2 folder keeps the two timers, the drop-in and the scripts.
UNIT = V3 / 'systemd/debateai-preview-provider-budget.service'
DROPIN = V2 / 'systemd/debateai-preview-provider-budget.service.d/50-deepinfra-addresses.conf'
CHECK_UNIT = V3 / 'systemd/debateai-preview-gate-addresses.service'
TIMER = V2 / 'systemd/debateai-preview-gate-addresses.timer'
HALT_UNIT = V3 / 'systemd/debateai-preview-gate-halt-watch.service'
HALT_TIMER = V2 / 'systemd/debateai-preview-gate-halt-watch.timer'
LIFECYCLE = ROOT / 'deploy/preview-lifecycle/v1/systemd'
GATE = ROOT / 'packages/providers/ops/preview_budget_authority.py'
INSTALLED_DROPIN = '/etc/systemd/system/debateai-preview-provider-budget.service.d/50-deepinfra-addresses.conf'
OPERATOR = '/opt/debateai-v3-preview/operator/team-budget-v2/'
# Where the units above run the scripts from, and the gate's state folder they name.
UNIT_OPERATOR = '/opt/debateai-v3-preview/operator/deepinfra-budget-v3/'
UNIT_PRIVATE = '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3'
MEASURED = ['38.101.151.%d' % n for n in (13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 25, 29, 30)]


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


addresses = load(V2 / 'deepinfra_addresses.py', 'deepinfra_addresses')
gate_watch = load(V2 / 'gate_watch.py', 'gate_watch')


def directives(path):
    """(key, value) pairs of a unit file, comments and section headers dropped."""
    pairs = []
    for line in path.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith(('#', '[')):
            key, _, value = line.partition('=')
            pairs.append((key, value))
    return pairs


def values(path, key):
    return [value for name, value in directives(path) if name == key]


def fake_dns(*ips):
    def lookup(host, port, family, kind):
        assert (host, port, family, kind) == ('api.deepinfra.com', 443, socket.AF_INET, socket.SOCK_STREAM)
        return [(socket.AF_INET, kind, 6, '', (ip, port)) for ip in ips]
    return lookup


def broken_dns(*_args):
    raise socket.gaierror('temporary failure in name resolution')


class AddressCheckTests(unittest.TestCase):
    def run_main(self, argv, lookup):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = addresses.main(argv, lookup=lookup)
        return code, out.getvalue()

    def dropin_file(self, text):
        folder = Path(tempfile.mkdtemp(prefix='gate-addresses-'))
        self.addCleanup(shutil.rmtree, folder, True)
        path = folder / '50-deepinfra-addresses.conf'
        path.write_text(text)
        return path

    def test_same_addresses_pass_and_dns_subset_passes_with_stale_named(self):
        code, out = self.run_main(['check', '--dropin', str(DROPIN)], fake_dns(*MEASURED))
        self.assertEqual((code, json.loads(out)['status'], json.loads(out)['stale']), (0, 'ok', []))
        code, out = self.run_main(['check', '--dropin', str(DROPIN)], fake_dns(*MEASURED[:3]))
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)['stale'], MEASURED[3:])

    def test_a_new_address_refuses_with_a_clear_code_and_names_it(self):
        code, out = self.run_main(['check', '--dropin', str(DROPIN)], fake_dns(*MEASURED, '38.101.151.31'))
        result = json.loads(out)
        self.assertEqual((code, result['status'], result['error'], result['new']),
                         (2, 'refused', 'DEEPINFRA_ADDRESSES_CHANGED', ['38.101.151.31']))
        code, out = self.run_main(['check', '--dropin', str(DROPIN)], fake_dns('203.0.113.9'))
        self.assertEqual((code, json.loads(out)['error'], json.loads(out)['stale']), (2, 'DEEPINFRA_ADDRESSES_CHANGED', MEASURED))

    def test_dns_failure_and_missing_dropin_refuse(self):
        self.assertEqual(json.loads(self.run_main(['check', '--dropin', str(DROPIN)], broken_dns)[1])['error'],
                         'DNS_UNAVAILABLE')
        self.assertEqual(json.loads(self.run_main(['check', '--dropin', str(DROPIN)], fake_dns())[1])['error'],
                         'DNS_UNAVAILABLE')
        self.assertEqual(json.loads(self.run_main(['check', '--dropin', '/nonexistent/x.conf'], fake_dns(*MEASURED))[1])
                         ['error'], 'DROPIN_UNREADABLE')
        self.assertEqual(json.loads(self.run_main(['check'], fake_dns(*MEASURED))[1])['error'], 'DROPIN_REQUIRED')

    def test_dropin_may_only_add_global_ipv4_slash_32s(self):
        good = '[Service]\nIPAddressAllow=38.101.151.13/32\n'
        self.assertEqual({str(a) for a in addresses.parse_dropin(good)}, {'38.101.151.13'})
        for text in ('', '# only a comment\n', 'IPAddressAllow=38.101.151.13/32\n',
                     '[Service]\nIPAddressAllow=38.101.151.0/24\n', '[Service]\nIPAddressAllow=0.0.0.0/0\n',
                     '[Service]\nIPAddressAllow=any\n', '[Service]\nIPAddressAllow=10.0.0.1/32\n',
                     '[Service]\nIPAddressAllow=127.0.0.1/32\n', '[Service]\nIPAddressAllow=38.101.151.13\n',
                     '[Service]\nIPAddressAllow=38.101.151.13/32 38.101.151.14/32\n',
                     '[Service]\nIPAddressAllow=38.101.151.13/32\nIPAddressAllow=38.101.151.13/32\n',
                     '[Service]\nIPAddressAllow=38.101.151.13/32\nExecStart=/bin/sh\n',
                     '[Service]\nIPAddressAllow=38.101.151.13/32\n[Service]\n',
                     '[Unit]\nIPAddressAllow=38.101.151.13/32\n',
                     '[Service]\nIPAddressAllow=2001:db8::1/128\n', '[Service]\nIPAddressDeny=\n'):
            with self.subTest(text=text), self.assertRaises(addresses.Refusal):
                addresses.parse_dropin(text)
        code, out = self.run_main(['check', '--dropin', str(self.dropin_file('[Service]\nIPAddressAllow=any\n'))],
                                  fake_dns(*MEASURED))
        self.assertEqual((code, json.loads(out)['error']), (2, 'DROPIN_INVALID'))

    def test_render_refuses_a_non_public_address_from_dns(self):
        for ip in ('169.254.169.254', '10.1.2.3', '127.0.0.1'):
            with self.subTest(ip=ip):
                code, out = self.run_main(['render'], fake_dns(*MEASURED, ip))
                self.assertEqual((code, json.loads(out)['error']), (2, 'DROPIN_INVALID'))

    def test_render_is_deterministic_and_equals_the_reviewed_dropin_for_the_measured_answer(self):
        code, out = self.run_main(['render'], fake_dns(*reversed(MEASURED)))
        self.assertEqual(code, 0)
        self.assertEqual(out, DROPIN.read_text())
        self.assertEqual({str(a) for a in addresses.parse_dropin(out)}, set(MEASURED))


class Completed:
    def __init__(self, returncode=0, stdout=b''):
        self.returncode, self.stdout = returncode, stdout


class AddressWatchAndUpdateTests(unittest.TestCase):
    def folder(self):
        folder = Path(tempfile.mkdtemp(prefix='gate-watch-'))
        self.addCleanup(shutil.rmtree, folder, True)
        return folder

    def run_main(self, argv, lookup, run=None):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = addresses.main(argv, lookup=lookup, **({'run': run} if run else {}))
        return code, json.loads(out.getvalue().splitlines()[-1])

    def test_watch_announces_each_change_once_and_again_after_it_is_resolved(self):
        state = self.folder() / 'announced'
        argv = ['watch', '--dropin', str(DROPIN), '--state', str(state)]
        changed = fake_dns(*MEASURED, '38.101.151.31')
        code, line = self.run_main(argv, changed)
        self.assertEqual((code, line['error'], line['new'], line['announced']), (3, 'DEEPINFRA_ADDRESSES_CHANGED', ['38.101.151.31'], 'now'))
        self.assertEqual(oct(os.stat(state).st_mode & 0o777), '0o600')
        self.assertEqual(self.run_main(argv, changed)[0], 0)  # Same change: no second email.
        self.assertEqual(self.run_main(argv, changed)[1]['announced'], 'before')
        code, line = self.run_main(argv, fake_dns(*MEASURED, '38.101.151.32'))  # A different change.
        self.assertEqual((code, line['announced']), (3, 'now'))
        code, line = self.run_main(argv, fake_dns(*MEASURED))
        self.assertEqual((code, line['status']), (0, 'ok'))
        self.assertFalse(state.exists())  # In step again: the next change is announced.
        self.assertEqual(self.run_main(argv, changed)[0], 3)

    def test_watch_does_not_announce_a_temporary_dns_failure_but_does_a_broken_list(self):
        state = self.folder() / 'announced'
        self.assertEqual(self.run_main(['watch', '--dropin', str(DROPIN), '--state', str(state)], broken_dns),
                         (0, {'status': 'dns_unavailable', 'announced': False}))
        code, line = self.run_main(['watch', '--dropin', '/nonexistent/x.conf', '--state', str(state)], fake_dns(*MEASURED))
        self.assertEqual((code, line['error']), (3, 'DROPIN_UNREADABLE'))

    def test_update_writes_the_list_atomically_then_reloads_systemd(self):
        dropin = self.folder() / '50-deepinfra-addresses.conf'
        dropin.write_text(DROPIN.read_text())
        calls = []

        def run(argv, **kwargs):
            calls.append((argv, kwargs['env']))
            return Completed()
        old_umask = os.umask(0o077)
        try:
            code, line = self.run_main(['update', '--dropin', str(dropin)], fake_dns(*MEASURED[1:], '38.101.151.31'), run)
        finally:
            os.umask(old_umask)
        self.assertEqual((code, line['added'], line['stale'], line['allowed']), (0, ['38.101.151.31'], ['38.101.151.13'], 15))
        # Nothing listed is dropped: a DNS pool answering with changing subsets cannot flip the list.
        self.assertEqual(dropin.read_text(), addresses.render(addresses.resolve(fake_dns(*MEASURED, '38.101.151.31'))))
        self.assertEqual(oct(os.stat(dropin).st_mode & 0o777), '0o644')
        self.assertEqual(calls, [(['/usr/bin/systemctl', 'daemon-reload'], {})])
        self.assertEqual(sorted(p.name for p in dropin.parent.iterdir()), [dropin.name])

    def test_update_refuses_a_non_public_dns_answer_and_writes_nothing(self):
        dropin = self.folder() / '50-deepinfra-addresses.conf'
        dropin.write_text(DROPIN.read_text())
        code, line = self.run_main(['update', '--dropin', str(dropin)], fake_dns('10.0.0.1'),
                                   lambda *a, **k: self.fail('no reload'))
        self.assertEqual((code, line['error']), (2, 'DROPIN_INVALID'))
        self.assertEqual(dropin.read_text(), DROPIN.read_text())

    def test_update_reports_a_failed_reload(self):
        dropin = self.folder() / '50-deepinfra-addresses.conf'
        code, line = self.run_main(['update', '--dropin', str(dropin)], fake_dns(*MEASURED), lambda *a, **k: Completed(1))
        self.assertEqual((code, line['error']), (2, 'DAEMON_RELOAD_FAILED'))


class HaltWatchTests(unittest.TestCase):
    PRIVATE = '/var/lib/debateai-v3-preview/provider-team-authority-v2'

    def setUp(self):
        folder = Path(tempfile.mkdtemp(prefix='gate-halt-watch-'))
        self.addCleanup(shutil.rmtree, folder, True)
        self.state = folder / 'announced-halt.json'
        self.calls = []

    def runner(self, status, status_code=0, notice_code=0):
        def run(argv, **kwargs):
            self.calls.append(argv)
            self.assertEqual(kwargs['env'], {})
            if argv[0] == gate_watch.PYTHON:
                return Completed(status_code, (json.dumps(status) + '\n').encode())
            return Completed(notice_code)
        return run

    def watch(self, status, **kwargs):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.state)], run=self.runner(status, **kwargs))
        return code, json.loads(out.getvalue())

    def notices(self):
        return [argv for argv in self.calls if argv[0] == gate_watch.SYSTEMCTL]

    def test_asks_the_gate_for_read_only_status_and_does_nothing_while_active(self):
        self.assertEqual(self.watch({'state': 'active', 'reason': None, 'halted_at': None}), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.calls, [[gate_watch.PYTHON, '-I', str(V2 / 'preview_budget_authority.py'), 'status', '--private', self.PRIVATE]])
        self.assertFalse(self.state.exists())

    def test_one_notice_per_halt_queued_without_waiting(self):
        halted = {'state': 'halted', 'reason': 'provider_unreachable', 'halted_at': '2026-10-09T18:00:00+00:00',
                  'today_spend_usd': '1.23'}
        code, line = self.watch(halted)
        self.assertEqual((code, line['announced'], line['reason']), (0, 'now', 'provider_unreachable'))
        self.assertEqual(self.notices(), [[gate_watch.SYSTEMCTL, 'start', '--no-block',
                                           'debateai-preview-notice@gate-halted-provider_unreachable.service']])
        self.assertEqual(oct(os.stat(self.state).st_mode & 0o777), '0o600')
        self.assertEqual(self.watch(halted)[1]['announced'], 'before')
        self.watch({'state': 'active', 'reason': None, 'halted_at': halted['halted_at']})
        self.watch(halted)  # Still the same halt (re-activation then the same moment is impossible).
        self.assertEqual(len(self.notices()), 1)
        self.watch({**halted, 'halted_at': '2026-10-09T19:00:00+00:00', 'reason': 'uncertain_charge'})
        self.assertEqual(self.notices()[-1][-1], 'debateai-preview-notice@gate-halted-uncertain_charge.service')
        self.assertEqual(len(self.notices()), 2)
        self.assertNotIn('1.23', json.dumps(self.calls))

    def test_an_odd_reason_never_reaches_a_unit_name(self):
        self.watch({'state': 'halted', 'reason': 'x.service; rm -rf /', 'halted_at': 't'})
        self.assertEqual(self.notices()[-1][-1], 'debateai-preview-notice@gate-halted-unknown.service')

    def test_broken_status_or_notice_fails_the_watcher_so_the_alert_emails(self):
        self.assertEqual(self.watch({'status': 'refused', 'error': 'STATE_MISSING'}, status_code=2),
                         (1, {'status': 'refused', 'error': 'STATUS_UNAVAILABLE'}))
        code, line = self.watch({'state': 'halted', 'reason': 'operator_stop', 'halted_at': 't'}, notice_code=1)
        self.assertEqual((code, line['error']), (1, 'NOTICE_NOT_QUEUED'))
        self.assertTrue(self.state.exists())  # Recorded before queuing: never two emails for one halt.

    def test_the_unbilled_state_file_is_a_sibling_and_never_the_halt_marker_itself(self):
        self.assertEqual(gate_watch.unbilled_state_path(self.state), self.state.parent / 'announced-unbilled.json')
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.state.parent / 'announced-unbilled.json')],
                                   run=self.runner({'state': 'active'}))
        self.assertEqual((code, json.loads(out.getvalue())), (1, {'status': 'refused', 'error': 'STATE_PATH_INVALID'}))
        self.assertEqual(self.calls, [])

    def test_halt_watch_unit_is_root_without_network_and_never_sees_the_key(self):
        start = values(HALT_UNIT, 'ExecStart')[0].split()
        self.assertEqual(start[:3], ['/usr/bin/python3', '-I', UNIT_OPERATOR + 'gate_watch.py'])
        options = dict(zip(start[3::2], start[4::2]))
        self.assertEqual(options['--private'], UNIT_PRIVATE)
        self.assertTrue(options['--state'].startswith('/var/lib/debateai-preview-gate-watch/'))
        self.assertEqual(values(HALT_UNIT, 'StateDirectory'), ['debateai-preview-gate-watch'])
        self.assertIn('-' + UNIT_PRIVATE + '/api-key.txt', ' '.join(values(HALT_UNIT, 'InaccessiblePaths')).split())
        self.assertEqual((values(HALT_UNIT, 'RestrictAddressFamilies'), values(HALT_UNIT, 'IPAddressDeny'),
                          values(HALT_UNIT, 'IPAddressAllow')), (['AF_UNIX'], ['any'], []))
        self.assertEqual(values(HALT_UNIT, 'CapabilityBoundingSet'), [''])
        self.assertEqual(values(HALT_UNIT, 'ReadWritePaths'), [])
        self.assertEqual(values(HALT_UNIT, 'OnFailure'), ['debateai-preview-alert@%n.service'])

    def test_notice_template_runs_the_alert_with_the_notice_name_only(self):
        notice = LIFECYCLE / 'debateai-preview-notice@.service'
        self.assertEqual(values(notice, 'ExecStart'), [
            '/usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node '
            '/opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1/alert.mjs --notice %i'])
        self.assertEqual(values(notice, 'OnFailure'), [])


class UnbilledAlertTests(unittest.TestCase):
    """2026-10-12 ruling: a high daily count of unbilled refusals (busy or rejected) ALERTS, never
    halts. One email per gate per Bucharest day once status's today_unbilled_releases reaches the
    threshold (default 100, --unbilled-alert-at)."""
    PRIVATE = HaltWatchTests.PRIVATE
    DAY = '2026-10-12'

    def setUp(self):
        folder = Path(tempfile.mkdtemp(prefix='gate-unbilled-watch-'))
        self.addCleanup(shutil.rmtree, folder, True)
        self.state = folder / 'announced-halt.json'
        self.unbilled = folder / 'announced-unbilled.json'
        self.calls = []

    def runner(self, status, notice_code=0):
        def run(argv, **kwargs):
            self.calls.append(argv)
            self.assertEqual(kwargs['env'], {})
            if argv[0] == gate_watch.PYTHON:
                return Completed(0, (json.dumps(status) + '\n').encode())
            return Completed(notice_code)
        return run

    def status(self, count, today=DAY, **extra):
        return {'state': 'active', 'reason': None, 'halted_at': None, 'today': today,
                'today_unbilled_releases': count, 'today_spend_usd': '4.56', **extra}

    def watch(self, status, *flags, notice_code=0):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.state), *flags],
                                   run=self.runner(status, notice_code))
        return code, json.loads(out.getvalue())

    def notices(self):
        return [argv[-1] for argv in self.calls if argv[0] == gate_watch.SYSTEMCTL]

    def test_one_email_when_the_count_reaches_the_threshold_then_none_again_that_day(self):
        self.assertEqual(self.watch(self.status(99)), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])
        self.assertFalse(self.unbilled.exists())
        code, line = self.watch(self.status(100))
        self.assertEqual(code, 0)
        self.assertEqual((line['status'], line['unbilled'], line['unbilled_notice']),
                         ('ok', 'now', 'debateai-preview-notice@gate-unbilled-100_2026_10_12.service'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-unbilled-100_2026_10_12.service'])
        self.assertEqual(oct(os.stat(self.unbilled).st_mode & 0o777), '0o600')
        self.assertEqual(json.loads(self.unbilled.read_text()), {'today': self.DAY})
        self.assertFalse(self.state.exists())  # The halt marker is untouched: nothing halted.
        code, line = self.watch(self.status(150))
        self.assertEqual((code, line['unbilled']), (0, 'before'))
        self.assertEqual(len(self.notices()), 1)
        code, line = self.watch(self.status(100, today='2026-10-13'))
        self.assertEqual((code, line['unbilled']), (0, 'now'))
        self.assertEqual(self.notices()[-1], 'debateai-preview-notice@gate-unbilled-100_2026_10_13.service')
        self.assertEqual(len(self.notices()), 2)
        self.assertNotIn('4.56', json.dumps(self.calls))  # No amount ever reaches a unit name.

    def test_the_threshold_flag_is_bounded(self):
        code, line = self.watch(self.status(5), '--unbilled-alert-at', '5')
        self.assertEqual((code, line['unbilled']), (0, 'now'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-unbilled-5_2026_10_12.service'])
        self.assertEqual(gate_watch.parse_args(['--private', 'p', '--state', 's']).unbilled_alert_at, 100)
        for good in ('1', '100000'):
            self.assertEqual(gate_watch.parse_args(['--private', 'p', '--state', 's', '--unbilled-alert-at', good]).unbilled_alert_at, int(good))
        for bad in ('0', '-1', '100001', 'x', '1.5', ' 7', '१००'):
            with self.subTest(bad=bad), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                gate_watch.parse_args(['--private', 'p', '--state', 's', '--unbilled-alert-at', bad])

    def test_the_anthropic_gate_gets_its_own_kind_and_google_gets_none(self):
        code, line = self.watch(self.status(100), '--notice', 'anthropic-halted')
        self.assertEqual((code, line['unbilled']), (0, 'now'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@anthropic-unbilled-100_2026_10_12.service'])
        self.unbilled.unlink()
        self.calls.clear()
        self.assertEqual(self.watch(self.status(5000), '--notice', 'google-halted'), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])
        self.assertFalse(self.unbilled.exists())

    def test_a_halted_gate_still_gets_both_emails(self):
        halted = self.status(120, state='halted', reason='uncertain_charge', halted_at='2026-10-12T09:00:00+00:00')
        code, line = self.watch(halted)
        self.assertEqual((code, line['status'], line['announced'], line['unbilled']), (0, 'halted', 'now', 'now'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-halted-uncertain_charge.service',
                                          'debateai-preview-notice@gate-unbilled-120_2026_10_12.service'])
        self.assertTrue(self.state.exists() and self.unbilled.exists())

    def test_a_missing_or_bad_count_or_day_is_skipped_quietly(self):
        older = {'state': 'active', 'reason': None, 'halted_at': None, 'today': self.DAY}
        bad = [older, {**older, 'today_unbilled_releases': None}]
        for count in ('100', True, -1, 100.0, 1.5, None, [100], 10 ** 12):
            bad.append(self.status(count))
        for today in ('2026-13-01', '2026-02-31', '2026-10-12x', '2026-10-1', '2026_10_12', '२०२६-१०-१२', 20261012, None,
                      '2026-10-12\n', ' 2026-10-12', '../2026-10-12'):
            bad.append(self.status(500, today=today))
        bad.append({k: v for k, v in self.status(500).items() if k != 'today'})
        for status in bad:
            with self.subTest(status=status):
                self.assertEqual(self.watch(status), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])
        self.assertFalse(self.unbilled.exists())

    def test_a_failed_notice_fails_the_watcher_with_the_day_recorded_and_is_not_retried(self):
        code, line = self.watch(self.status(100), notice_code=1)
        self.assertEqual((code, line), (1, {'status': 'refused', 'error': 'NOTICE_NOT_QUEUED'}))
        self.assertEqual(json.loads(self.unbilled.read_text()), {'today': self.DAY})  # Recorded before queuing.
        self.assertEqual(self.watch(self.status(130))[0], 0)  # Same day: not retried.
        self.assertEqual(len(self.notices()), 1)

    def test_when_the_halt_notice_fails_the_unbilled_one_is_still_queued(self):
        halted = self.status(100, state='halted', reason='operator_stop', halted_at='t')
        code, line = self.watch(halted, notice_code=1)
        self.assertEqual((code, line['error']), (1, 'NOTICE_NOT_QUEUED'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-halted-operator_stop.service',
                                          'debateai-preview-notice@gate-unbilled-100_2026_10_12.service'])
        self.assertTrue(self.state.exists() and self.unbilled.exists())

    def test_an_unreadable_unbilled_marker_fails_the_watcher(self):
        target = self.unbilled.parent / 'elsewhere.json'
        target.write_text('{"today": "2026-10-12"}\n')
        self.unbilled.symlink_to(target)  # Never read through a link (O_NOFOLLOW).
        code, line = self.watch(self.status(100))
        self.assertEqual((code, line['error']), (1, 'STATE_UNREADABLE'))
        self.assertEqual(self.notices(), [])


class BookedAlertTests(unittest.TestCase):
    """Owner ruling 2026-10-12 ("Book max cost, keep going"): a call whose vendor connection failed or
    timed out after it was sent is booked at its full reservation (settled_reserved_max) and the gate
    stays active. The watcher emails at most once an hour for each gate, the first at once, and every
    call is in one of the emails. Never a halt notice."""
    PRIVATE = HaltWatchTests.PRIVATE
    DAY = '2026-10-12'

    def setUp(self):
        folder = Path(tempfile.mkdtemp(prefix='gate-booked-watch-'))
        self.addCleanup(shutil.rmtree, folder, True)
        self.state = folder / 'announced-halt.json'
        self.booked = folder / 'announced-booked.json'
        self.calls = []
        self.clock = 1_760_000_000

    def runner(self, status, notice_code=0):
        def run(argv, **kwargs):
            self.calls.append(argv)
            self.assertEqual(kwargs['env'], {})
            if argv[0] == gate_watch.PYTHON:
                return Completed(0, (json.dumps(status) + '\n').encode())
            return Completed(notice_code)
        return run

    def status(self, count, today=DAY, **extra):
        return {'state': 'active', 'reason': None, 'halted_at': None, 'today': today, 'today_unbilled_releases': 0,
                'today_booked_max': count, 'today_booked_max_usd': '0.1424', **extra}

    def watch(self, status, *flags, notice_code=0):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.state), *flags],
                                   run=self.runner(status, notice_code), now=lambda: self.clock)
        return code, json.loads(out.getvalue())

    def notices(self):
        return [argv[-1] for argv in self.calls if argv[0] == gate_watch.SYSTEMCTL]

    def test_an_email_with_the_days_count_never_a_halt_notice(self):
        self.assertEqual(self.watch(self.status(0)), (0, {'status': 'ok', 'state': 'active'}))
        self.assertFalse(self.booked.exists())
        code, line = self.watch(self.status(1))
        self.assertEqual((code, line['status'], line['state'], line['booked'], line['booked_notice']),
                         (0, 'ok', 'active', 'now', 'debateai-preview-notice@gate-booked-1_2026_10_12.service'))
        self.assertEqual(oct(os.stat(self.booked).st_mode & 0o777), '0o600')
        self.assertEqual(json.loads(self.booked.read_text()), {'today': self.DAY, 'count': 1, 'seen': 1, 'mailed_at': self.clock})
        self.assertFalse(self.state.exists())  # The halt marker is untouched: nothing halted.
        self.assertEqual(self.watch(self.status(1))[1]['booked'], 'before')
        self.clock += 3600
        self.watch(self.status(3))  # Two more: one email, with their number and the day's count.
        self.watch(self.status(3))
        self.clock += 3600
        self.watch(self.status(1, today='2026-10-13'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-booked-1_2026_10_12.service',
                                          'debateai-preview-notice@gate-booked-2of3_2026_10_12.service',
                                          'debateai-preview-notice@gate-booked-1_2026_10_13.service'])
        self.assertNotIn('0.1424', json.dumps(self.calls))  # No amount ever reaches a unit name.
        self.assertFalse(any('halted' in name for name in self.notices()))

    def hour_of_calls(self, first, last, **extra):
        """One such call every five minutes, the watcher run each minute: from `first` to `last`, the day's count."""
        for count in range(first, last + 1):
            for _ in range(5):
                self.watch(self.status(count, **extra))
                self.clock += 60

    def test_twelve_such_calls_in_an_hour_are_two_emails_an_hour_apart_and_none_is_left_out(self):
        self.hour_of_calls(1, 12)
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-booked-1_2026_10_12.service'])
        self.assertEqual(json.loads(self.booked.read_text())['seen'], 12)
        self.watch(self.status(12))  # The hour is over; no other call came.
        self.watch(self.status(12))
        self.assertEqual(self.notices()[1:], ['debateai-preview-notice@gate-booked-11of12_2026_10_12.service'])

    def test_twelve_calls_seen_at_once_are_one_email_and_after_a_quiet_hour_the_next_goes_at_once(self):
        self.watch(self.status(12))
        self.clock += 3 * 3600
        self.assertEqual(self.watch(self.status(12))[1]['booked'], 'before')
        self.assertEqual(self.watch(self.status(13))[1]['booked'], 'now')
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-booked-12_2026_10_12.service',
                                          'debateai-preview-notice@gate-booked-1of13_2026_10_12.service'])

    def test_never_two_within_an_hour(self):
        self.watch(self.status(1))
        self.clock += 3599
        self.assertEqual(self.watch(self.status(2))[1]['booked'], 'held')
        self.clock += 1
        self.assertEqual(self.watch(self.status(2))[1]['booked'], 'now')

    def test_another_gate_at_the_same_time_gets_its_own(self):
        self.watch(self.status(1))
        self.state = self.state.parent / 'other' / 'announced-halt.json'
        self.state.parent.mkdir()
        self.assertEqual(self.watch(self.status(1), '--notice', 'openai-halted')[1]['booked_notice'],
                         'debateai-preview-notice@openai-booked-1_2026_10_12.service')

    def test_a_stop_and_the_gate_open_again_are_emailed_at_once_in_between(self):
        self.watch(self.status(1))
        self.clock += 60
        at = lambda second: gate_watch.datetime.fromtimestamp(second, gate_watch.timezone.utc).isoformat()
        halted = self.clock
        stopped = {'state': 'halted', 'reason': 'provider_unreachable', 'halted_at': at(halted), 'trial': {'next_at': at(halted + 120)}}
        line = self.watch(self.status(2, **stopped))[1]
        self.assertEqual((line['announced'], line['booked']), ('now', 'held'))
        self.clock += 180
        line = self.watch(self.status(2, self_reopens=[{'at': at(self.clock)}]))[1]
        self.assertEqual((line['selfopened'], line['booked']), ('now', 'held'))
        self.assertEqual([name.split('@')[1].split('-')[1] for name in self.notices()], ['booked', 'halted', 'selfopened'])

    def test_calls_that_wait_when_the_day_ends_are_told_with_their_own_day_first(self):
        self.watch(self.status(1))
        self.clock += 60
        self.watch(self.status(4))
        self.clock += 60
        self.assertEqual(self.watch(self.status(0, today='2026-10-13'))[1]['booked'], 'held')
        self.assertEqual(self.watch(self.status(2, today='2026-10-13'))[1]['booked'], 'held')
        self.clock += 3480
        self.watch(self.status(2, today='2026-10-13'))
        self.assertEqual(self.watch(self.status(2, today='2026-10-13'))[1]['booked'], 'held')
        self.clock += 3600
        self.watch(self.status(2, today='2026-10-13'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-booked-1_2026_10_12.service',
                                          'debateai-preview-notice@gate-booked-3of4_2026_10_12.service',
                                          'debateai-preview-notice@gate-booked-2_2026_10_13.service'])

    def test_a_marker_without_a_time_or_with_one_that_cannot_be_right_holds_nothing_back(self):
        for marker in ({'today': self.DAY, 'count': 1}, {'today': self.DAY, 'count': 1, 'seen': 'x', 'mailed_at': self.clock + 60}):
            self.booked.write_text(json.dumps(marker))
            self.assertEqual(self.watch(self.status(2))[1]['booked_notice'], 'debateai-preview-notice@gate-booked-1of2_2026_10_12.service')

    def test_the_anthropic_gate_gets_its_own_kind_and_google_gets_none(self):
        self.assertEqual(self.watch(self.status(2), '--notice', 'anthropic-halted')[1]['booked_notice'],
                         'debateai-preview-notice@anthropic-booked-2_2026_10_12.service')
        self.booked.unlink()
        self.calls.clear()
        self.assertEqual(self.watch(self.status(4), '--notice', 'google-halted'), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])

    def test_a_missing_or_bad_count_or_day_is_skipped_quietly(self):
        bad = [{k: v for k, v in self.status(1).items() if k != 'today_booked_max'}]
        for count in ('1', True, -1, 1.0, None, [1], 10 ** 12):
            bad.append(self.status(count))
        for today in ('2026-02-31', '2026-10-12\n', None, '../2026-10-12'):
            bad.append(self.status(1, today=today))
        for status in bad:
            with self.subTest(status=status):
                self.assertEqual(self.watch(status), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])
        self.assertFalse(self.booked.exists())

    def test_a_failed_notice_fails_the_watcher_with_the_count_recorded_and_is_not_retried(self):
        code, line = self.watch(self.status(1), notice_code=1)
        self.assertEqual((code, line), (1, {'status': 'refused', 'error': 'NOTICE_NOT_QUEUED'}))
        self.assertEqual(json.loads(self.booked.read_text()), {'today': self.DAY, 'count': 1, 'seen': 1, 'mailed_at': self.clock})
        self.assertEqual(self.watch(self.status(1))[0], 0)
        self.assertEqual(len(self.notices()), 1)

    def test_a_halted_gate_with_bookings_gets_both_emails_and_the_marker_files_stay_apart(self):
        halted = self.status(1, state='halted', reason='charge_overrun', halted_at='2026-10-12T09:00:00+00:00')
        code, line = self.watch(halted)
        self.assertEqual((code, line['status'], line['announced'], line['booked']), (0, 'halted', 'now', 'now'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-halted-charge_overrun.service',
                                          'debateai-preview-notice@gate-booked-1_2026_10_12.service'])
        self.assertEqual(gate_watch.booked_state_path(self.state), self.booked)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.booked)], run=self.runner(halted))
        self.assertEqual((code, json.loads(out.getvalue())), (1, {'status': 'refused', 'error': 'STATE_PATH_INVALID'}))


class HaltReminderTests(unittest.TestCase):
    """While the gate stays halted with the same halted_at and reason: a reminder one hour after the first notice,
    then one every 24 hours. Each says how long the gate has been halted. The clock is the test's own."""
    PRIVATE = HaltWatchTests.PRIVATE
    HALTED_AT = '2026-12-02T19:40:14.123456+00:00'
    START = 1796240414  # 2026-12-02T19:40:14Z, the halt's own moment.

    def setUp(self):
        folder = Path(tempfile.mkdtemp(prefix='gate-reminder-watch-'))
        self.addCleanup(shutil.rmtree, folder, True)
        self.state = folder / 'announced-halt.json'
        self.calls = []

    def runner(self, status, notice_code=0):
        def run(argv, **kwargs):
            self.calls.append(argv)
            self.assertEqual(kwargs['env'], {})
            if argv[0] == gate_watch.PYTHON:
                return Completed(0, (json.dumps(status) + '\n').encode())
            return Completed(notice_code)
        return run

    def status(self, **extra):
        return {'state': 'halted', 'reason': 'vendor_cost_unreported', 'halted_at': self.HALTED_AT, **extra}

    def watch(self, status, at, *flags, notice_code=0):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.state), *flags],
                                   run=self.runner(status, notice_code), now=lambda: at + 0.75)
        return code, json.loads(out.getvalue())

    def notices(self):
        return [argv[-1] for argv in self.calls if argv[0] == gate_watch.SYSTEMCTL]

    def marker(self):
        return json.loads(self.state.read_text())

    def test_one_reminder_after_an_hour_then_one_a_day_each_saying_how_long(self):
        start = self.START + 30
        self.assertEqual(self.watch(self.status(), start)[1]['announced'], 'now')
        self.assertEqual(self.marker(), {'halted_at': self.HALTED_AT, 'reason': 'vendor_cost_unreported',
                                         'first_notice_at': start, 'last_notice_at': start})
        for minute in range(1, 60):  # Every minute of the first hour: nothing more.
            self.assertNotIn('reminder', self.watch(self.status(), start + 60 * minute)[1])
        code, line = self.watch(self.status(), start + 3600)
        self.assertEqual((code, line['announced'], line['reminder'], line['reminder_notice']),
                         (0, 'before', 'now', 'debateai-preview-notice@gate-reminder-1h_vendor_cost_unreported.service'))
        self.assertEqual(self.marker()['last_notice_at'], start + 3600)
        self.assertEqual(self.marker()['first_notice_at'], start)
        self.assertNotIn('reminder', self.watch(self.status(), start + 3600 + 23 * 3600 + 3599)[1])
        self.watch(self.status(), start + 3600 + 24 * 3600)  # 25 hours after the halt.
        self.watch(self.status(), start + 3600 + 48 * 3600)  # 49 hours: whole days from two days on.
        self.watch(self.status(), start + 3600 + 72 * 3600)
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-halted-vendor_cost_unreported.service',
                                          'debateai-preview-notice@gate-reminder-1h_vendor_cost_unreported.service',
                                          'debateai-preview-notice@gate-reminder-25h_vendor_cost_unreported.service',
                                          'debateai-preview-notice@gate-reminder-2d_vendor_cost_unreported.service',
                                          'debateai-preview-notice@gate-reminder-3d_vendor_cost_unreported.service'])

    def test_reminders_stop_once_re_opened_and_a_new_halt_starts_its_own_hour(self):
        self.watch(self.status(), self.START)
        self.watch({'state': 'active', 'reason': None, 'halted_at': self.HALTED_AT}, self.START + 7200)
        later = '2026-12-02T23:00:00+00:00'
        self.watch(self.status(reason='refused_or_lost_calls_limit', halted_at=later), self.START + 3 * 3600)
        self.watch(self.status(reason='refused_or_lost_calls_limit', halted_at=later), self.START + 4 * 3600 - 1)
        self.watch(self.status(reason='refused_or_lost_calls_limit', halted_at=later), self.START + 4 * 3600)
        # The halt at 23:00 was first seen at 22:40 (an odd clock): its span is then counted from that first notice.
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-halted-vendor_cost_unreported.service',
                                          'debateai-preview-notice@gate-halted-refused_or_lost_calls_limit.service',
                                          'debateai-preview-notice@gate-reminder-1h_refused_or_lost_calls_limit.service'])

    def test_a_marker_from_the_older_watcher_causes_no_burst(self):
        # Written by the watcher before reminders: only halted_at and reason, for a halt three days old.
        self.state.write_text(json.dumps({'halted_at': self.HALTED_AT, 'reason': 'vendor_cost_unreported'}) + '\n')
        now = self.START + 3 * 24 * 3600
        code, line = self.watch(self.status(), now)
        self.assertEqual((code, line), (0, {'status': 'halted', 'reason': 'vendor_cost_unreported', 'announced': 'before'}))
        self.assertEqual(self.notices(), [])
        self.assertEqual(self.marker(), {'halted_at': self.HALTED_AT, 'reason': 'vendor_cost_unreported',
                                         'first_notice_at': now, 'last_notice_at': now})
        self.assertNotIn('reminder', self.watch(self.status(), now + 3599)[1])
        self.watch(self.status(), now + 3600)  # An hour later, its span counted from the gate's own halted_at.
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-reminder-3d_vendor_cost_unreported.service'])

    def test_marker_times_that_cannot_be_right_are_taken_as_first_seen_now(self):
        now = self.START + 7200
        for first, last in (('1', 2), (None, now), (now - 10, now - 20), (now + 60, now + 60), (True, True), (1.5, 1.5)):
            with self.subTest(first=first, last=last):
                self.state.write_text(json.dumps({'halted_at': self.HALTED_AT, 'reason': 'vendor_cost_unreported',
                                                  'first_notice_at': first, 'last_notice_at': last}))
                self.assertNotIn('reminder', self.watch(self.status(), now)[1])
                self.assertEqual((self.marker()['first_notice_at'], self.marker()['last_notice_at']), (now, now))
        self.assertEqual(self.notices(), [])

    def test_a_failed_reminder_fails_the_run_and_is_not_retried_until_the_next_one_is_due(self):
        self.watch(self.status(), self.START)
        code, line = self.watch(self.status(), self.START + 3600, notice_code=1)
        self.assertEqual((code, line), (1, {'status': 'refused', 'error': 'NOTICE_NOT_QUEUED'}))
        self.assertEqual(self.marker()['last_notice_at'], self.START + 3600)  # Recorded before queuing.
        self.assertEqual(self.watch(self.status(), self.START + 3660)[0], 0)
        self.assertEqual(len(self.notices()), 2)

    def test_each_gate_gets_its_own_reminder_kind_and_google_none(self):
        for kind, reminder in (('anthropic-halted', 'anthropic-reminder'), ('perplexity-halted', 'perplexity-reminder'),
                               ('bedrock-halted', 'bedrock-reminder'), ('nanogpt-halted', 'nanogpt-reminder'),
                               ('openai-halted', 'openai-reminder')):
            with self.subTest(kind=kind):
                self.state.unlink(missing_ok=True)
                self.watch(self.status(), self.START, '--notice', kind)
                line = self.watch(self.status(), self.START + 3600, '--notice', kind)[1]
                self.assertEqual(line['reminder_notice'], 'debateai-preview-notice@%s-1h_vendor_cost_unreported.service' % reminder)
        self.state.unlink()
        self.calls.clear()
        self.watch(self.status(), self.START, '--notice', 'google-halted')
        self.assertEqual(self.watch(self.status(), self.START + 3600, '--notice', 'google-halted')[1],
                         {'status': 'halted', 'reason': 'vendor_cost_unreported', 'announced': 'before'})
        self.assertEqual(self.notices(), ['debateai-preview-notice@google-halted-vendor_cost_unreported.service'])

    def test_the_reminder_code_stays_a_notice_code(self):
        self.assertEqual(gate_watch.reminder_code(0, 'x'), '1h_x')
        self.assertEqual(gate_watch.reminder_code(47 * 3600 + 3599, 'x'), '47h_x')
        self.assertEqual(gate_watch.reminder_code(48 * 3600, 'x'), '2d_x')
        self.assertEqual(gate_watch.reminder_code(10 ** 12, 'x'), '9999d_x')
        self.assertEqual(gate_watch.reminder_code(3600, 'r' * 62), '1h_unknown')
        self.assertEqual(gate_watch.reminder_code(3600, 'r' * 61), '1h_' + 'r' * 61)
        # An odd reason or halted_at never reaches a unit name: 'unknown', and the span from the first notice.
        self.watch(self.status(reason='x.service; rm -rf /', halted_at='t'), self.START)
        self.watch(self.status(reason='x.service; rm -rf /', halted_at='t'), self.START + 3600)
        self.assertEqual(self.notices()[-1], 'debateai-preview-notice@gate-reminder-1h_unknown.service')
        for name in self.notices():
            self.assertRegex(name, r'^debateai-preview-notice@[a-z-]+-[a-z0-9_]{1,64}\.service$')


class UndeliveredAlertTests(unittest.TestCase):
    """An answer priced and recorded whose caller was gone does not halt the gate. The watcher emails once per rise of
    status's today_undelivered for the gate's Bucharest day."""
    PRIVATE = HaltWatchTests.PRIVATE
    DAY = '2026-12-05'

    def setUp(self):
        folder = Path(tempfile.mkdtemp(prefix='gate-undelivered-watch-'))
        self.addCleanup(shutil.rmtree, folder, True)
        self.state = folder / 'announced-halt.json'
        self.undelivered = folder / 'announced-undelivered.json'
        self.booked = folder / 'announced-booked.json'
        self.calls = []

    def runner(self, status, notice_code=0):
        def run(argv, **kwargs):
            self.calls.append(argv)
            if argv[0] == gate_watch.PYTHON:
                return Completed(0, (json.dumps(status) + '\n').encode())
            return Completed(notice_code)
        return run

    def status(self, count, today=DAY, **extra):
        return {'state': 'active', 'reason': None, 'halted_at': None, 'today': today, 'today_unbilled_releases': 0,
                'today_booked_max': 0, 'today_undelivered': count, 'undelivered_streak': count,
                'today_spend_usd': '0.4321', **extra}

    def watch(self, status, *flags, notice_code=0):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.state), *flags],
                                   run=self.runner(status, notice_code))
        return code, json.loads(out.getvalue())

    def notices(self):
        return [argv[-1] for argv in self.calls if argv[0] == gate_watch.SYSTEMCTL]

    def test_one_email_per_rise_of_the_day_count_never_a_halt_notice(self):
        self.assertEqual(self.watch(self.status(0)), (0, {'status': 'ok', 'state': 'active'}))
        self.assertFalse(self.undelivered.exists())
        code, line = self.watch(self.status(1))
        self.assertEqual((code, line['undelivered'], line['undelivered_notice']),
                         (0, 'now', 'debateai-preview-notice@gate-undelivered-1_2026_12_05.service'))
        self.assertEqual(oct(os.stat(self.undelivered).st_mode & 0o777), '0o600')
        self.assertEqual(json.loads(self.undelivered.read_text()), {'today': self.DAY, 'count': 1})
        self.assertFalse(self.state.exists() or self.booked.exists())
        self.assertEqual(self.watch(self.status(1))[1]['undelivered'], 'before')
        self.watch(self.status(3))
        self.watch(self.status(3))
        self.watch(self.status(1, today='2026-12-06'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-undelivered-1_2026_12_05.service',
                                          'debateai-preview-notice@gate-undelivered-3_2026_12_05.service',
                                          'debateai-preview-notice@gate-undelivered-1_2026_12_06.service'])
        self.assertNotIn('0.4321', json.dumps(self.calls))

    def test_each_gate_gets_its_own_kind_and_google_none(self):
        for kind in ('anthropic', 'perplexity', 'bedrock', 'nanogpt', 'openai'):
            with self.subTest(kind=kind):
                self.undelivered.unlink(missing_ok=True)
                self.assertEqual(self.watch(self.status(2), '--notice', kind + '-halted')[1]['undelivered_notice'],
                                 'debateai-preview-notice@%s-undelivered-2_2026_12_05.service' % kind)
        self.undelivered.unlink()
        self.calls.clear()
        self.assertEqual(self.watch(self.status(4), '--notice', 'google-halted'), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])

    def test_a_status_from_an_older_gate_or_a_bad_count_is_skipped_quietly(self):
        older = {k: v for k, v in self.status(1).items() if k not in ('today_undelivered', 'undelivered_streak')}
        bad = [older]
        for count in ('1', True, -1, 1.0, None, [1], 10 ** 12):
            bad.append(self.status(count))
        for today in ('2026-02-31', None, '../2026-12-05'):
            bad.append(self.status(1, today=today))
        for status in bad:
            with self.subTest(status=status):
                self.assertEqual(self.watch(status), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])
        self.assertFalse(self.undelivered.exists())

    def test_a_failure_in_one_check_never_skips_the_others(self):
        halted = self.status(1, state='halted', reason='ipc_or_delivery_failure', halted_at='2026-12-05T09:00:00+00:00',
                             today_booked_max=1)
        code, line = self.watch(halted, notice_code=1)
        self.assertEqual((code, line['error']), (1, 'NOTICE_NOT_QUEUED'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-halted-ipc_or_delivery_failure.service',
                                          'debateai-preview-notice@gate-booked-1_2026_12_05.service',
                                          'debateai-preview-notice@gate-undelivered-1_2026_12_05.service'])
        self.assertEqual(json.loads(self.undelivered.read_text()), {'today': self.DAY, 'count': 1})  # Recorded first.
        self.assertEqual(self.watch(halted)[0], 0)  # Not retried.
        self.assertEqual(len(self.notices()), 3)
        self.undelivered.unlink()
        self.undelivered.symlink_to(self.booked)  # Never read through a link: that check fails, the others still run.
        self.booked.write_text('{}')  # As if none was mailed in the last hour.
        code, line = self.watch(self.status(2, today_booked_max=2))
        self.assertEqual((code, line['error']), (1, 'STATE_UNREADABLE'))
        self.assertEqual(self.notices()[-1], 'debateai-preview-notice@gate-booked-2_2026_12_05.service')

    def test_its_marker_is_a_sibling_and_never_the_halt_marker_itself(self):
        self.assertEqual(gate_watch.undelivered_state_path(self.state), self.undelivered)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.undelivered)], run=self.runner(self.status(1)))
        self.assertEqual((code, json.loads(out.getvalue())), (1, {'status': 'refused', 'error': 'STATE_PATH_INVALID'}))
        self.assertEqual(self.calls, [])


class ReopenedAlertTests(unittest.TestCase):
    """A re-open from the website's Team page: the watcher emails once per rise of status's today_web_reopens for the
    gate's Bucharest day, exactly as for the undelivered alert, so a re-open the Owner did not make is seen at once."""
    PRIVATE = HaltWatchTests.PRIVATE
    DAY = '2026-12-06'

    def setUp(self):
        folder = Path(tempfile.mkdtemp(prefix='gate-reopened-watch-'))
        self.addCleanup(shutil.rmtree, folder, True)
        self.state = folder / 'announced-halt.json'
        self.reopened = folder / 'announced-reopened.json'
        self.undelivered = folder / 'announced-undelivered.json'
        self.calls = []

    def runner(self, status, notice_code=0):
        def run(argv, **kwargs):
            self.calls.append(argv)
            if argv[0] == gate_watch.PYTHON:
                return Completed(0, (json.dumps(status) + '\n').encode())
            return Completed(notice_code)
        return run

    def status(self, count, today=DAY, **extra):
        return {'state': 'active', 'reason': None, 'halted_at': None, 'today': today, 'today_unbilled_releases': 0,
                'today_booked_max': 0, 'today_undelivered': 0, 'today_web_reopens': count,
                'today_spend_usd': '0.4321', **extra}

    def watch(self, status, *flags, notice_code=0):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.state), *flags],
                                   run=self.runner(status, notice_code))
        return code, json.loads(out.getvalue())

    def notices(self):
        return [argv[-1] for argv in self.calls if argv[0] == gate_watch.SYSTEMCTL]

    def test_one_email_per_rise_of_the_day_count_never_a_halt_notice(self):
        self.assertEqual(self.watch(self.status(0)), (0, {'status': 'ok', 'state': 'active'}))
        self.assertFalse(self.reopened.exists())
        code, line = self.watch(self.status(1))
        self.assertEqual((code, line['reopened'], line['reopened_notice']),
                         (0, 'now', 'debateai-preview-notice@gate-reopened-1_2026_12_06.service'))
        self.assertEqual(oct(os.stat(self.reopened).st_mode & 0o777), '0o600')
        self.assertEqual(json.loads(self.reopened.read_text()), {'today': self.DAY, 'count': 1})
        self.assertFalse(self.state.exists() or self.undelivered.exists())
        self.assertEqual(self.watch(self.status(1))[1]['reopened'], 'before')
        self.watch(self.status(3))
        self.watch(self.status(3))
        self.watch(self.status(1, today='2026-12-07'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-reopened-1_2026_12_06.service',
                                          'debateai-preview-notice@gate-reopened-3_2026_12_06.service',
                                          'debateai-preview-notice@gate-reopened-1_2026_12_07.service'])
        self.assertNotIn('0.4321', json.dumps(self.calls))

    def test_each_gate_gets_its_own_kind_and_google_none(self):
        for kind in ('anthropic', 'perplexity', 'bedrock', 'nanogpt', 'openai'):
            with self.subTest(kind=kind):
                self.reopened.unlink(missing_ok=True)
                self.assertEqual(self.watch(self.status(2), '--notice', kind + '-halted')[1]['reopened_notice'],
                                 'debateai-preview-notice@%s-reopened-2_2026_12_06.service' % kind)
                self.assertEqual(gate_watch.queue_notice('2_2026_12_06', self.runner({}), kind + '-reopened'),
                                 'debateai-preview-notice@%s-reopened-2_2026_12_06.service' % kind)
        self.reopened.unlink()
        self.calls.clear()
        self.assertEqual(self.watch(self.status(2), '--notice', 'google-halted'), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])
        with self.assertRaises(gate_watch.WatchError):
            gate_watch.queue_notice('2_2026_12_06', self.runner({}), 'google-reopened')

    def test_a_status_from_an_older_gate_or_a_bad_count_is_skipped_quietly(self):
        older = {k: v for k, v in self.status(1).items() if k != 'today_web_reopens'}
        bad = [older]
        for count in ('1', True, -1, 1.0, None, [1], 10 ** 12):
            bad.append(self.status(count))
        for today in ('2026-02-31', None, '../2026-12-06'):
            bad.append(self.status(1, today=today))
        for status in bad:
            with self.subTest(status=status):
                self.assertEqual(self.watch(status), (0, {'status': 'ok', 'state': 'active'}))
        self.assertEqual(self.notices(), [])
        self.assertFalse(self.reopened.exists())

    def test_a_gate_halted_again_after_a_re_open_gets_both_emails_and_a_failure_is_not_retried(self):
        halted = self.status(1, state='halted', reason='provider_unreachable', halted_at='2026-12-06T09:00:00+00:00')
        code, line = self.watch(halted, notice_code=1)
        self.assertEqual((code, line['error']), (1, 'NOTICE_NOT_QUEUED'))
        self.assertEqual(self.notices(), ['debateai-preview-notice@gate-halted-provider_unreachable.service',
                                          'debateai-preview-notice@gate-reopened-1_2026_12_06.service'])
        self.assertEqual(json.loads(self.reopened.read_text()), {'today': self.DAY, 'count': 1})  # Recorded first.
        self.assertEqual(self.watch(halted)[0], 0)  # Not retried.
        self.assertEqual(len(self.notices()), 2)

    def test_its_marker_is_a_sibling_and_never_the_halt_marker_itself(self):
        self.assertEqual(gate_watch.reopened_state_path(self.state), self.reopened)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.reopened)], run=self.runner(self.status(1)))
        self.assertEqual((code, json.loads(out.getvalue())), (1, {'status': 'refused', 'error': 'STATE_PATH_INVALID'}))
        self.assertEqual(self.calls, [])


class SelfTryingWatchTests(unittest.TestCase):
    """A gate halted because its company could not be reached, and that tries by itself: its own halt email, at most one an
    hour; its own reminder; and one email when it opened by itself."""
    PRIVATE = '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3'
    START = 1796240414  # 2026-12-02T19:40:14Z
    NOTICE = 'debateai-preview-notice@%s.service'
    RETRYING = NOTICE % 'gate-halted-provider_unreachable_retrying'
    PLAIN = NOTICE % 'gate-halted-provider_unreachable'

    def setUp(self):
        folder = Path(tempfile.mkdtemp(prefix='gate-trying-watch-'))
        self.addCleanup(shutil.rmtree, folder, True)
        self.state = folder / 'announced-halt.json'
        self.unreachable = folder / 'announced-unreachable.json'
        self.calls = []

    @staticmethod
    def iso(at):
        return gate_watch.datetime.fromtimestamp(at, gate_watch.timezone.utc).isoformat()

    def halted(self, at, next_at=None, last_result='not_reached', **extra):
        trial = {'halted_at': self.iso(at), 'step': 1, 'asked': 1, 'next_at': self.iso(next_at or at + 120),
                 'last_at': None, 'last_result': last_result}
        return {'state': 'halted', 'reason': 'provider_unreachable', 'halted_at': self.iso(at), 'trial': trial,
                'halts': [{'at': self.iso(at), 'reason': 'provider_unreachable'}], 'self_reopens': [], **extra}

    def opened(self, *times, **extra):
        return {'state': 'active', 'reason': None, 'halted_at': None, 'trial': None,
                'self_reopens': [{'at': self.iso(at), 'halted_at': self.iso(at - 120), 'step': 1, 'asked': 1} for at in times], **extra}

    def watch(self, status, at, *flags, notice_code=0):
        def run(argv, **kwargs):
            self.calls.append(argv)
            return Completed(0, (json.dumps(status) + '\n').encode()) if argv[0] == gate_watch.PYTHON else Completed(notice_code)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.state), *flags], run=run, now=lambda: at + 0.5)
        return code, json.loads(out.getvalue())

    def notices(self):
        return [argv[-1] for argv in self.calls if argv[0] == gate_watch.SYSTEMCTL]

    def test_the_halt_email_says_the_gate_tries_by_itself_only_while_it_does(self):
        at = self.START
        self.assertEqual(self.watch(self.halted(at), at + 30)[1]['notice'], self.RETRYING)
        self.assertEqual(self.watch(self.halted(at), at + 90)[1], {'status': 'halted', 'reason': 'provider_unreachable', 'announced': 'before'})
        self.assertEqual(json.loads(self.state.read_text())['reason'], 'provider_unreachable')
        self.assertEqual(oct(os.stat(self.unreachable).st_mode & 0o777), '0o600')
        # An older gate, a gate that waits for a person, a trial long overdue or of another shape, another reason: the plain one.
        late = at + 120 + gate_watch.TRIAL_LATE_SECONDS + 1
        plain = [({k: v for k, v in self.halted(at).items() if k != 'trial'}, at + 30), (self.halted(at, trial=None), at + 30),
                 (self.halted(at), late), (self.halted(at, trial={'next_at': 'soon'}), at + 30), (self.halted(at, trial=[1]), at + 30)]
        for status, moment in plain:
            with self.subTest(trial=status.get('trial')):
                self.calls.clear()
                self.state.unlink(missing_ok=True)
                self.unreachable.unlink(missing_ok=True)
                self.assertEqual(self.watch(status, moment)[1]['notice'], self.PLAIN)
                self.assertFalse(self.unreachable.exists())
        self.state.unlink()
        self.assertEqual(self.watch(self.halted(at, reason='provider_key_refused'), at + 30)[1]['notice'],
                         self.NOTICE % 'gate-halted-provider_key_refused')
        self.state.unlink()
        self.assertEqual(self.watch(self.halted(at), late - 1)[1]['notice'], self.RETRYING)

    def test_a_company_that_comes_and_goes_all_day_mails_at_most_once_an_hour(self):
        # Halted for three minutes, open for five, from morning to evening.
        sent = []
        for minute in range(0, 10 * 60):
            now, cycle = self.START + 60 * minute, minute % 8
            begin = now - 60 * cycle
            status = self.halted(begin, now + 60) if cycle < 3 else self.opened(begin + 180)
            before = len(self.notices())
            self.watch(status, now)
            sent += [(now, name) for name in self.notices()[before:]]
        halts = [now for now, name in sent if name == self.RETRYING]
        self.assertGreaterEqual(len(halts), 8)
        self.assertTrue(all(later - earlier >= 3600 for earlier, later in zip(halts, halts[1:])))
        # One "opened by itself" for each halt email, never two in a row, and nothing else.
        self.assertEqual([name == self.RETRYING for _, name in sent], [n % 2 == 0 for n in range(len(sent))])
        self.assertTrue(all('gate-selfopened-' in name for _, name in sent[1::2]))

    def test_a_halt_held_back_is_announced_when_the_hour_is_over_and_the_gate_is_still_halted(self):
        at, second = self.START, self.START + 1200
        self.watch(self.halted(at), at)
        self.watch(self.opened(at + 300), at + 301)
        self.assertEqual(self.watch(self.halted(second), second)[1], {'status': 'halted', 'reason': 'provider_unreachable', 'announced': 'held'})
        self.assertEqual(self.watch(self.halted(second, at + 3650), at + 3599)[1]['announced'], 'held')
        self.assertEqual(self.watch(self.halted(second, at + 3650), at + 3600)[1]['notice'], self.RETRYING)
        # A halt inside the hour that needs a person is never held.
        self.assertEqual(self.watch(self.halted(at + 3700, trial=None), at + 3700)[1]['notice'], self.PLAIN)

    def test_a_marker_from_the_future_or_unreadable_never_holds_an_email(self):
        for marker in (json.dumps({'mailed_at': self.START + 5000, 'opened_told': False}), 'not json', '{"mailed_at": "1"}'):
            with self.subTest(marker=marker):
                self.state.unlink(missing_ok=True)
                self.unreachable.write_text(marker)
                self.assertEqual(self.watch(self.halted(self.START), self.START)[1]['notice'], self.RETRYING)

    def test_when_it_stops_trying_the_plain_email_follows_once_but_not_after_an_operators_stop(self):
        at = self.START
        self.watch(self.halted(at), at)
        by_hand = self.halted(at, trial=None, halts=[{'reason': 'provider_unreachable'}, {'reason': 'operator_stop'}])
        self.assertEqual(self.watch(by_hand, at + 60)[1]['announced'], 'before')
        self.assertEqual(self.watch(self.halted(at, trial=None), at + 120)[1]['notice'], self.PLAIN)
        self.assertEqual(self.watch(self.halted(at, trial=None), at + 180)[1]['announced'], 'before')
        self.assertEqual(self.notices(), [self.RETRYING, self.PLAIN])

    def test_the_reminder_says_it_still_tries_only_when_the_company_was_not_reached(self):
        at = self.START
        reminders = {'not_reached': 'gate-reminder-1h_provider_unreachable_retrying', 'no_room': 'gate-reminder-1h_provider_unreachable',
                     'refused': 'gate-reminder-1h_provider_unreachable', None: 'gate-reminder-1h_provider_unreachable'}
        for result, name in reminders.items():
            with self.subTest(result=result):
                self.state.unlink(missing_ok=True)
                self.unreachable.unlink(missing_ok=True)
                self.watch(self.halted(at), at)
                self.assertNotIn('reminder', self.watch(self.halted(at, at + 3700, result), at + 3599)[1])
                self.assertEqual(self.watch(self.halted(at, at + 3700, result), at + 3600)[1]['reminder_notice'], self.NOTICE % name)
                self.assertIs(json.loads(self.state.read_text())['retrying'], True)

    def test_one_email_when_it_opened_by_itself_with_the_minute_in_utc(self):
        at = self.START
        # Never without a halt email before it: also not for the older self re-opens a first run finds.
        self.assertEqual(self.watch(self.opened(at - 500), at), (0, {'status': 'ok', 'state': 'active'}))
        self.watch(self.halted(at), at)
        self.assertEqual(self.watch(self.opened(at - 500), at + 60)[1], {'status': 'ok', 'state': 'active'})  # A person opened it.
        code, line = self.watch(self.opened(at - 500, at + 840), at + 850, notice_code=1)
        self.assertEqual((code, line['error']), (1, 'NOTICE_NOT_QUEUED'))
        self.assertEqual(self.watch(self.opened(at - 500, at + 840), at + 900), (0, {'status': 'ok', 'state': 'active'}))  # Recorded first.
        self.assertEqual(self.notices(), [self.RETRYING, self.NOTICE % 'gate-selfopened-2026_12_02_1954'])

    def test_not_said_while_the_gate_is_halted_again_and_never_for_google(self):
        at = self.START
        self.watch(self.halted(at), at)
        again = self.halted(at + 300, self_reopens=self.opened(at + 240)['self_reopens'])
        self.assertNotIn('selfopened', self.watch(again, at + 310)[1])
        self.assertEqual(self.watch(self.opened(at + 240, at + 420), at + 430)[1]['selfopened_notice'], self.NOTICE % 'gate-selfopened-2026_12_02_1947')
        for kind in ('anthropic', 'perplexity', 'nanogpt', 'openai', 'google'):
            with self.subTest(kind=kind):
                self.state.unlink(missing_ok=True)
                self.unreachable.unlink(missing_ok=True)
                self.watch(self.halted(at), at, '--notice', kind + '-halted')
                line = self.watch(self.opened(at + 240), at + 250, '--notice', kind + '-halted')[1]
                self.assertEqual(line.get('selfopened_notice'),
                                 None if kind == 'google' else self.NOTICE % (kind + '-selfopened-2026_12_02_1944'))

    def test_its_marker_is_a_sibling_and_never_the_halt_marker_itself(self):
        self.assertEqual(gate_watch.unreachable_state_path(self.state), self.unreachable)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = gate_watch.main(['--private', self.PRIVATE, '--state', str(self.unreachable)], run=None)
        self.assertEqual((code, json.loads(out.getvalue())), (1, {'status': 'refused', 'error': 'STATE_PATH_INVALID'}))


class UnitFileTests(unittest.TestCase):
    def test_exec_lines_are_isolated_python_and_the_address_check_reads_the_drop_in(self):
        # The gate's own command line (its v3 paths and socket) is pinned by preview_gate_v3_unit_test.py.
        gate = load(GATE, 'gate_for_unit_test')  # Import only: no helper runs, no phase starts.
        # The v2 gate's socket name stays retired in the gate's code, so no unit can serve it again.
        self.assertIn('team-budget-v2.sock', gate.RETIRED_SOCKET_NAMES)
        execs = values(UNIT, 'ExecStartPre') + values(UNIT, 'ExecStart')
        self.assertEqual(len(execs), 3)
        for line in execs:
            self.assertTrue(line.startswith('/usr/bin/python3 -I '), line)
        start = values(UNIT, 'ExecStart')[0].split()
        self.assertEqual(start[2:4], [UNIT_OPERATOR + 'preview_budget_authority.py', 'serve'])
        self.assertNotIn('--helper', start)
        options = dict(zip(start[4::2], start[5::2]))
        self.assertEqual(set(options), {'--private', '--go', '--socket'})
        self.assertEqual(values(UNIT, 'ReadWritePaths'), [options['--private'] + ' /run/debateai-v3-preview'])
        check = values(UNIT, 'ExecStartPre')[0].split()
        self.assertEqual(check[2:], [UNIT_OPERATOR + 'deepinfra_addresses.py', 'check', '--dropin', INSTALLED_DROPIN])
        watch = values(CHECK_UNIT, 'ExecStart')[0].split()
        self.assertEqual(watch[2:], [UNIT_OPERATOR + 'deepinfra_addresses.py', 'watch', '--dropin', INSTALLED_DROPIN,
                                     '--state', '/var/lib/debateai-preview-gate-addresses/announced'])
        self.assertEqual(values(CHECK_UNIT, 'StateDirectory'), ['debateai-preview-gate-addresses'])
        self.assertEqual(values(CHECK_UNIT, 'DynamicUser'), ['yes'])
        self.assertEqual(values(CHECK_UNIT, 'OnFailure'), ['debateai-preview-notice@gate-addresses-mismatch.service'])

    def test_network_is_deny_all_but_localhost_with_deepinfra_only_from_the_checked_dropin(self):
        self.assertEqual(values(UNIT, 'IPAddressDeny'), ['any'])
        self.assertEqual(values(UNIT, 'IPAddressAllow'), ['127.0.0.53/32'])  # The resolver stub only.
        self.assertEqual(values(UNIT, 'RestrictAddressFamilies'), ['AF_UNIX AF_INET AF_INET6'])
        self.assertEqual({key for key, _ in directives(DROPIN)}, {'IPAddressAllow'})
        self.assertEqual(values(CHECK_UNIT, 'IPAddressDeny'), ['any'])
        self.assertEqual(values(CHECK_UNIT, 'IPAddressAllow'), ['127.0.0.53/32'])

    def test_measured_v1_hardening_is_kept(self):
        expected = {'User': 'root', 'Group': 'root', 'UMask': '0077', 'NoNewPrivileges': 'yes',
                    'CapabilityBoundingSet': '', 'AmbientCapabilities': '', 'LimitCORE': '0', 'PrivateTmp': 'yes',
                    'PrivateDevices': 'yes', 'ProtectSystem': 'strict', 'ProtectHome': 'yes',
                    'ProtectKernelTunables': 'yes', 'ProtectKernelModules': 'yes', 'ProtectKernelLogs': 'yes',
                    'ProtectControlGroups': 'yes', 'ProtectClock': 'yes', 'ProtectProc': 'invisible',
                    'ProcSubset': 'pid', 'RestrictNamespaces': 'yes', 'RestrictRealtime': 'yes',
                    'RestrictSUIDSGID': 'yes', 'LockPersonality': 'yes', 'RemoveIPC': 'yes', 'Type': 'simple'}
        self.assertEqual({key: values(UNIT, key) for key in expected}, {key: [v] for key, v in expected.items()})
        hidden = ' '.join(values(UNIT, 'InaccessiblePaths')).split()
        for path in ('/etc/debateai-v3-preview/api', '/etc/debateai-v3-preview/runner', '/etc/debateai-v3-preview/api.env',
                     '/root', '/var/lib/postgresql', '/etc/postfix', '/etc/debateai-v3-preview/auth-dev-v1',
                     '/var/lib/debateai-v3-preview/provider-test-authority', '/var/lib/debateai-v3-preview/api'):
            self.assertIn('-' + path, hidden)

    def test_restart_policy_and_stop_budget(self):
        gate = load(GATE, 'gate_for_stop_test')
        self.assertEqual([values(UNIT, k) for k in ('Restart', 'RestartMode', 'RestartSec', 'StartLimitBurst',
                                                    'StartLimitIntervalSec', 'OnFailure', 'KillSignal')],
                         [['on-failure'], ['direct'], ['30'], ['4'], ['900'], ['debateai-preview-alert@%n.service'],
                          ['SIGTERM']])
        stop = int(values(UNIT, 'TimeoutStopSec')[0])
        # A call in flight: request read, its whole deadline, two lock waits, then the drain reply.
        self.assertGreaterEqual(stop, gate.IPC_READ_TIMEOUT_SECONDS + gate.CALL_DEADLINE_SECONDS
                                + 2 * gate.LOCK_TIMEOUT_SECONDS + gate.DRAIN_REPLY_SECONDS + 10)

    def test_no_install_section_the_lifecycle_target_pulls_it_in(self):
        target = LIFECYCLE / 'debateai-preview.target'
        wanted = ' '.join(values(target, 'Wants')).split()
        for name in ('debateai-preview-provider-budget.service', 'debateai-preview-gate-halt-watch.timer',
                     'debateai-preview-gate-addresses.timer'):
            self.assertIn(name, wanted)
        for path in (UNIT, TIMER, HALT_TIMER, HALT_UNIT, CHECK_UNIT):  # Only the target starts them.
            self.assertNotIn('[Install]', path.read_text().splitlines(), path.name)
        self.assertEqual((values(TIMER, 'OnUnitActiveSec'), values(HALT_TIMER, 'OnUnitActiveSec')), (['1h'], ['1min']))

    def test_no_secret_or_machine_specific_path_in_the_folder(self):
        for path in sorted(V2.rglob('*')):
            if path.is_file():
                text = path.read_text()
                with self.subTest(path=path.name):
                    self.assertNotIn('/Users/', text)
                    self.assertNotIn('/home/', text)
                    self.assertIsNone(re.search(r'(?i)bearer\s+[a-z0-9]{8}', text))
                    if path.suffix != '.md':  # The README names the retired socket to explain it.
                        self.assertNotIn('provider-budget.sock', text)

    def test_files_have_no_world_writable_mode_in_git(self):
        for path in (UNIT, DROPIN, CHECK_UNIT, TIMER, HALT_UNIT, HALT_TIMER, V2 / 'deepinfra_addresses.py', V2 / 'gate_watch.py'):
            self.assertFalse(os.stat(path).st_mode & 0o022, path)


if __name__ == '__main__':
    unittest.main()
