#!/usr/bin/env python3
"""Emails the owner when the spending gate halts, and reminds while it stays halted (run every minute by a timer).

It asks the gate itself for `status` (read-only: a shared lock, nothing written; the key file is
hidden from this unit). If the gate is halted and this halt (its halted_at and reason) has not
been announced yet, it records the halt first and then queues one notice,
debateai-preview-notice@<kind>-<reason>.service, without waiting for it
(`systemctl start --no-block`). So the halt itself is never blocked or slowed by mail, and each
notice is queued at most once: a failed notice is not retried. A halt that is re-opened within
the same minute may go unannounced; status still lists every halt.

Reminder while halted: the halt marker (the --state file) also keeps first_notice_at and
last_notice_at, whole Unix seconds. While the gate stays halted with the same halted_at and
reason, a reminder is queued one hour after the first notice, then every 24 hours:
debateai-preview-notice@<gate>-reminder-<span>_<reason>.service, where <span> is how long the gate
has been halted (from its halted_at): whole hours below two days (1h, 25h), whole days after
(2d, 3d). As with the first notice, the new last_notice_at is written before the reminder is
queued. A marker without those two times (written before reminders existed) is taken as first
announced at this run, so a halt announced long ago gets its first reminder an hour later, never
a burst. The parked Google gate has no reminder.

Daily unbilled alert (2026-10-12 ruling: alert, never halt): in the same run, whether or not the
gate is halted, it reads status's today_unbilled_releases (calls the vendor refused without billing
them: busy or rejected). When that count reaches --unbilled-alert-at (default 100, 1..100000) it
queues one notice per gate per Bucharest day (status's own `today`),
debateai-preview-notice@<gate>-unbilled-<count>_<YYYY>_<MM>_<DD>.service. The day is recorded
first, in announced-unbilled.json next to the --state file (same folder, 0600, atomic), so a
failed notice is not retried that day. Nothing is halted and the gate is never touched. A status
without the count (an older gate) or with a bad count or day is skipped quietly. The Google gate
(google-halted) has no unbilled notice.

Booked-at-maximum alert (owner ruling 2026-10-12, "Book max cost, keep going"): when the vendor
connection fails or times out after a call was sent, the gate books that call's full reservation as
its charge (ledger state settled_reserved_max) and keeps working; it never halts for it. In the same
run the watcher reads status's today_booked_max (that day's count of such calls). Such notices go out at most once
an hour for each gate, because a company that takes calls and answers none of them can bring one every few minutes: the
first goes at once, and the calls of the hour after it wait and share one, sent when the hour is over also when no more came.
debateai-preview-notice@<gate>-booked-<count>_<YYYY>_<MM>_<DD>.service has the day's count; when some of those were in an
earlier notice of that day, the code is <since>of<count>_<YYYY>_<MM>_<DD>, <since> being the calls since that notice. Calls
that still wait when the Bucharest day ends are told first, with their own day. announced-booked.json next to the --state
file (same folder, 0600, atomic) holds the day, the count told, the count seen and the time of the last notice, and is
recorded first, so a failed notice is not retried. No other notice waits for this one. A status without the count (an
older gate) or with a bad count or day is skipped quietly. The Google gate has no booked notice.

Undelivered alert: an answer the gate priced and recorded, but whose caller was gone when it came
back (for example the API or the runner restarted while the call was out), does not halt the gate.
status's today_undelivered counts them for the gate's Bucharest day. Whenever that count is
above the one last announced for the day, one notice at once,
debateai-preview-notice@<gate>-undelivered-<count>_<YYYY>_<MM>_<DD>.service, recorded first in
announced-undelivered.json next to the --state file. A status without the count (an older gate)
is skipped quietly. The Google gate has none.

Website re-open alert: the Owner can re-open some halts from the Team page of the website (with a
passkey touch, at most three times a Bucharest day per gate). status's today_web_reopens counts
them for the gate's Bucharest day. Exactly as for the undelivered alert: whenever that count is
above the one last announced for the day, one notice,
debateai-preview-notice@<gate>-reopened-<count>_<YYYY>_<MM>_<DD>.service, recorded first in
announced-reopened.json next to the --state file. So a re-open the Owner did not make is seen at
once. A status without the count (an older gate) is skipped quietly. The Google gate has none.

A gate that tries by itself (halted because its company could not be reached, status's `trial`): its halt notice has the
code provider_unreachable_retrying, so the email says that the gate opens by itself and nothing has to be done. Such
notices go out at most once an hour for each gate, because a company that comes and goes can halt and open its gate many
times a day: a halt inside that hour waits, and is announced when the hour is over if the gate is still halted. The time of
the last one is in announced-unreachable.json next to the --state file. A gate counts as trying only while its next trial
is not long overdue; when an announced one stops trying (its window ended, its GO changed, its service is down), the plain
notice follows once, because now a person has to open it. An operator's stop sends none: that person knows. The reminder
says that the gate still tries only when its last trial did not reach the company; otherwise it is the plain one.
Opened by itself: once the gate is on again by its own trial after such a notice, one notice,
debateai-preview-notice@<gate>-selfopened-<YYYY>_<MM>_<DD>_<HHMM>.service, with the time in UTC. A gate opened by a person
sends none, nor does the Google gate.
One JSON line on stdout; exit 0, or 1 when status or the notice could not be run (the unit then
fails, and its OnFailure= alert emails that the watcher itself is broken).
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
from datetime import date, datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
GATE = Path(__file__).resolve().parent / 'preview_budget_authority.py'
PYTHON = '/usr/bin/python3'
SYSTEMCTL = '/usr/bin/systemctl'
REASON = re.compile(r'[a-z0-9_]{1,64}')
STATE_BYTES = 4096
# The notice kind names which gate halted, so the email carries that gate's own re-open command:
# gate-halted (DeepInfra, the default) or google-halted (the Google gate, v3 README "Google").
NOTICE_KINDS = ('gate-halted', 'google-halted')


UNBILLED_STATE_NAME = 'announced-unbilled.json'
UNBILLED_ALERT_DEFAULT = 100
UNBILLED_ALERT_MAX = 100000
UNBILLED_COUNT_MAX = 999999999
# The gate's `today` (its Bucharest day): ASCII digits only, then checked as a real date.
DAY = re.compile(r'([0-9]{4})-([0-9]{2})-([0-9]{2})')


class WatchError(Exception):
    """A fixed public code."""


# PR B: the Anthropic gate's halt watcher passes --notice anthropic-halted, so its email carries
# the Anthropic gate's own re-open command (README-anthropic.md).
NOTICE_KINDS = NOTICE_KINDS + ('anthropic-halted',)
# Plan 2026-10-30, task W1-1: the Perplexity (web search) gate's halt watcher passes --notice perplexity-halted
# (README-perplexity.md), with its own unbilled and booked notices.
NOTICE_KINDS = NOTICE_KINDS + ('perplexity-halted',)
# The Amazon Bedrock gate's halt watcher passes --notice bedrock-halted (README-bedrock.md), with its own unbilled and
# booked notices.
NOTICE_KINDS = NOTICE_KINDS + ('bedrock-halted',)
# The NanoGPT gate's halt watcher passes --notice nanogpt-halted (README-nanogpt.md), with its own unbilled and booked
# notices.
NOTICE_KINDS = NOTICE_KINDS + ('nanogpt-halted',)
# The OpenAI gate's halt watcher passes --notice openai-halted (README-openai.md), with its own unbilled and booked
# notices.
NOTICE_KINDS = NOTICE_KINDS + ('openai-halted',)
# Each gate's own daily unbilled notice, by its halt kind. Google is parked: none.
UNBILLED_KINDS = {'gate-halted': 'gate-unbilled', 'anthropic-halted': 'anthropic-unbilled',
                  'perplexity-halted': 'perplexity-unbilled', 'bedrock-halted': 'bedrock-unbilled',
                  'nanogpt-halted': 'nanogpt-unbilled', 'openai-halted': 'openai-unbilled'}
# Each gate's own booked-at-maximum notice (owner ruling 2026-10-12), by its halt kind. Google: none.
BOOKED_KINDS = {'gate-halted': 'gate-booked', 'anthropic-halted': 'anthropic-booked',
                'perplexity-halted': 'perplexity-booked', 'bedrock-halted': 'bedrock-booked',
                'nanogpt-halted': 'nanogpt-booked', 'openai-halted': 'openai-booked'}
BOOKED_STATE_NAME = 'announced-booked.json'
BOOKED_NOTICE_SECONDS = 3600
# Each gate's own undelivered-answer notice, by its halt kind. Google: none.
UNDELIVERED_KINDS = {'gate-halted': 'gate-undelivered', 'anthropic-halted': 'anthropic-undelivered',
                     'perplexity-halted': 'perplexity-undelivered', 'bedrock-halted': 'bedrock-undelivered',
                     'nanogpt-halted': 'nanogpt-undelivered', 'openai-halted': 'openai-undelivered'}
UNDELIVERED_STATE_NAME = 'announced-undelivered.json'
# Each gate's own notice that the website re-opened it, by its halt kind. Google: none (it is not on the Team page).
REOPENED_KINDS = {'gate-halted': 'gate-reopened', 'anthropic-halted': 'anthropic-reopened',
                  'perplexity-halted': 'perplexity-reopened', 'bedrock-halted': 'bedrock-reopened',
                  'nanogpt-halted': 'nanogpt-reopened', 'openai-halted': 'openai-reopened'}
REOPENED_STATE_NAME = 'announced-reopened.json'
# Each gate's own reminder while it stays halted, by its halt kind. Google: none.
REMINDER_KINDS = {'gate-halted': 'gate-reminder', 'anthropic-halted': 'anthropic-reminder',
                  'perplexity-halted': 'perplexity-reminder', 'bedrock-halted': 'bedrock-reminder',
                  'nanogpt-halted': 'nanogpt-reminder', 'openai-halted': 'openai-reminder'}
# Each gate's own notice that it opened by itself, by its halt kind. Google: none.
OPENED_KINDS = {'gate-halted': 'gate-selfopened', 'anthropic-halted': 'anthropic-selfopened',
                'perplexity-halted': 'perplexity-selfopened', 'bedrock-halted': 'bedrock-selfopened',
                'nanogpt-halted': 'nanogpt-selfopened', 'openai-halted': 'openai-selfopened'}
UNREACHABLE_STATE_NAME = 'announced-unreachable.json'
UNREACHABLE = 'provider_unreachable'
# The notice code of that halt while the gate tries by itself. The marker keeps the gate's own reason.
RETRYING = UNREACHABLE + '_retrying'
RETRYING_NOTICE_SECONDS = 3600
# A trial this late is not coming: the gate moves its next trial's time before it sends one, and looks every few seconds.
TRIAL_LATE_SECONDS = 300
FIRST_REMINDER_SECONDS = 3600
LATER_REMINDER_SECONDS = 24 * 3600
# A notice code is at most 64 characters (alert.mjs takes no more); a reminder's span is at most 6 ('9999d_').
CODE_MAX = 64
SPAN_DAYS_MAX = 9999


def read_status(private, run=subprocess.run):
    try:
        # Short: status holds the gate's shared lock, which must never outlast the gate's 10 s wait.
        result = run([PYTHON, '-I', str(GATE), 'status', '--private', str(private)], env={}, stdin=subprocess.DEVNULL,
                     capture_output=True, timeout=8)
        lines = result.stdout.decode('utf-8', 'replace').splitlines()
        value = json.loads(lines[-1]) if lines else None
    except (OSError, ValueError, subprocess.SubprocessError):
        raise WatchError('STATUS_UNAVAILABLE') from None
    if result.returncode != 0 or not isinstance(value, dict) or not isinstance(value.get('state'), str):
        raise WatchError('STATUS_UNAVAILABLE')
    return value


def read_announced(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except FileNotFoundError:
        return None
    except OSError:
        raise WatchError('STATE_UNREADABLE') from None
    with os.fdopen(fd, 'rb') as stream:
        raw = stream.read(STATE_BYTES + 1)
    try:
        value = json.loads(raw) if len(raw) <= STATE_BYTES else None
    except ValueError:
        value = None
    return value if isinstance(value, dict) else None


def write_announced(path, value):
    path = Path(path)
    temporary = path.with_name('.%s.%d.tmp' % (path.name, os.getpid()))
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(json.dumps(value, sort_keys=True).encode() + b'\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.rename(temporary, path)
        folder = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(folder)
        finally:
            os.close(folder)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


def queue_notice(code, run=subprocess.run, kind='gate-halted'):
    if kind not in NOTICE_KINDS and not any(kind in table.values() for table in (UNBILLED_KINDS, BOOKED_KINDS,
                                                                                    UNDELIVERED_KINDS, REMINDER_KINDS,
                                                                                    REOPENED_KINDS, OPENED_KINDS)):
        raise WatchError('NOTICE_KIND_INVALID')
    unit = 'debateai-preview-notice@%s-%s.service' % (kind, code)
    try:
        result = run([SYSTEMCTL, 'start', '--no-block', unit], env={}, stdin=subprocess.DEVNULL, capture_output=True,
                     timeout=30)
    except (OSError, subprocess.SubprocessError):
        raise WatchError('NOTICE_NOT_QUEUED') from None
    if result.returncode != 0:
        raise WatchError('NOTICE_NOT_QUEUED')
    return unit


def unbilled_state_path(state_path):
    """The daily unbilled marker: announced-unbilled.json in the --state file's own folder."""
    return Path(state_path).with_name(UNBILLED_STATE_NAME)


def booked_state_path(state_path):
    """The booked-at-maximum marker: announced-booked.json in the --state file's own folder."""
    return Path(state_path).with_name(BOOKED_STATE_NAME)


def undelivered_state_path(state_path):
    """The undelivered-answer marker: announced-undelivered.json in the --state file's own folder."""
    return Path(state_path).with_name(UNDELIVERED_STATE_NAME)


def reopened_state_path(state_path):
    """The website re-open marker: announced-reopened.json in the --state file's own folder."""
    return Path(state_path).with_name(REOPENED_STATE_NAME)


def unreachable_state_path(state_path):
    """The marker of the last halt announced as trying by itself: announced-unreachable.json in the --state file's own folder."""
    return Path(state_path).with_name(UNREACHABLE_STATE_NAME)


def unbilled_today(status, field='today_unbilled_releases'):
    """(count, day) from status, or None when either is missing or not exactly as the gate writes it."""
    count, today = status.get(field), status.get('today')
    if type(count) is not int or not 0 <= count <= UNBILLED_COUNT_MAX:
        return None
    match = DAY.fullmatch(today) if isinstance(today, str) else None
    if match is None:
        return None
    try:
        date(*(int(part) for part in match.groups()))
    except ValueError:
        return None
    return count, today


def watch_unbilled(status, state_path, run, kind, alert_at):
    unbilled_kind = UNBILLED_KINDS.get(kind)
    found = unbilled_today(status) if unbilled_kind else None
    if found is None or found[0] < alert_at:
        return {}
    count, today = found
    path, marker = unbilled_state_path(state_path), {'today': today}
    if read_announced(path) == marker:
        return {'unbilled': 'before', 'today': today}
    write_announced(path, marker)  # Recorded first: at most one notice per gate per day.
    code = '%d_%s' % (count, today.replace('-', '_'))
    return {'unbilled': 'now', 'today': today, 'unbilled_notice': queue_notice(code, run, unbilled_kind)}


def watch_rising(status, path, run, notice_kind, field, name):
    """One notice whenever today's count in `field` is above the count last announced for that day.
    Recorded first: a failed notice is not retried for that count."""
    found = unbilled_today(status, field) if notice_kind else None
    if found is None or found[0] < 1:
        return {}
    count, today = found
    announced = read_announced(path)
    if (isinstance(announced, dict) and announced.get('today') == today and type(announced.get('count')) is int
            and announced['count'] >= count):
        return {name: 'before', 'today': today}
    write_announced(path, {'today': today, 'count': count})
    code = '%d_%s' % (count, today.replace('-', '_'))
    return {name: 'now', 'today': today, name + '_notice': queue_notice(code, run, notice_kind)}


def watch_booked(status, state_path, run, kind, now):
    """Calls booked at their full reservation today (today_booked_max): at most one notice an hour, and no call left out of all of them."""
    notice_kind = BOOKED_KINDS.get(kind)
    found = unbilled_today(status, 'today_booked_max') if notice_kind else None
    if found is None:
        return {}
    count, today = found
    path = booked_state_path(state_path)
    marker = read_announced(path) or {}
    earlier = unbilled_today(marker, 'count')
    told, day = earlier or (0, today)
    seen = marker.get('seen') if type(marker.get('seen')) is int and told <= marker['seen'] <= UNBILLED_COUNT_MAX else told
    if day != today and seen == told:  # Everything of the earlier day was told.
        told, day, seen = 0, today, 0
    if day == today:
        seen = max(seen, count)
    if seen == told:
        return {'booked': 'before', 'today': today} if count else {}
    last = marker_time(marker.get('mailed_at'), now)
    if last is not None and now - last < BOOKED_NOTICE_SECONDS:
        held = {'today': day, 'count': told, 'seen': seen, 'mailed_at': last}
        if held != marker:
            write_announced(path, held)
        return {'booked': 'held', 'today': today}
    write_announced(path, {'today': day, 'count': seen, 'seen': seen, 'mailed_at': now})  # Recorded first.
    number = '%dof%d' % (seen - told, seen) if told else '%d' % seen
    code = '%s_%s' % (number, day.replace('-', '_'))
    return {'booked': 'now', 'today': today, 'booked_notice': queue_notice(code, run, notice_kind)}


def watch_undelivered(status, state_path, run, kind):
    """Answers priced and recorded today whose caller was gone (today_undelivered)."""
    return watch_rising(status, undelivered_state_path(state_path), run, UNDELIVERED_KINDS.get(kind),
                        'today_undelivered', 'undelivered')


def watch_reopened(status, state_path, run, kind):
    """Re-opens from the website's Team page today (today_web_reopens)."""
    return watch_rising(status, reopened_state_path(state_path), run, REOPENED_KINDS.get(kind), 'today_web_reopens',
                        'reopened')


def marker_time(value, now):
    """A marker's whole Unix second, or None when it is missing, not a whole number, or later than now."""
    return value if type(value) is int and 0 <= value <= now else None


def unix_second(text):
    """A moment the gate wrote, as a whole Unix second, or None when it does not read as one with a time zone."""
    try:
        moment = datetime.fromisoformat(text)
        return int(moment.timestamp()) if moment.tzinfo is not None else None
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def retrying(status, now):
    """The halt's trial record while the gate still tries by itself, else None (also for a gate that knows no trials)."""
    trial = status.get('trial')
    if status.get('reason') != UNREACHABLE or not isinstance(trial, dict):
        return None
    next_at = unix_second(trial.get('next_at'))
    return trial if next_at is not None and now - next_at <= TRIAL_LATE_SECONDS else None


def stopped_by_hand(status):
    """Whether the newest event of the gate's history is an operator's stop."""
    halts = status.get('halts')
    return isinstance(halts, list) and bool(halts) and isinstance(halts[-1], dict) and halts[-1].get('reason') == 'operator_stop'


def halted_seconds(halted_at, first, now):
    """How long the gate has been halted: from its own halted_at when that reads as a past moment with a
    time zone, else from the first notice."""
    since = unix_second(halted_at)
    if since is None or not 0 <= since <= now:
        since = first
    return now - since


def reminder_code(seconds, reason):
    """'<span>_<reason>': whole hours below two days (at least 1h), whole days after. A reason too long to fit
    in one notice code is written as 'unknown', as an unreadable reason is."""
    hours = max(1, seconds // 3600)
    span = '%dh' % hours if hours < 48 else '%dd' % min(hours // 24, SPAN_DAYS_MAX)
    code = '%s_%s' % (span, reason)
    return code if len(code) <= CODE_MAX else '%s_unknown' % span


def watch_halt(status, state_path, run, kind, now):
    if status['state'] != 'halted':
        return {'status': 'ok', 'state': status['state']}
    reason = status.get('reason')
    code = reason if isinstance(reason, str) and REASON.fullmatch(reason) else 'unknown'
    halted_at = status.get('halted_at') if isinstance(status.get('halted_at'), str) else None
    halt = {'halted_at': halted_at, 'reason': code}
    announced = read_announced(state_path)
    trial = retrying(status, now)
    told = isinstance(announced, dict) and announced.get('reason') == code and announced.get('halted_at') == halted_at
    if not told and trial is not None:
        path = unreachable_state_path(state_path)
        last = marker_time((read_announced(path) or {}).get('mailed_at'), now)
        if last is not None and now - last < RETRYING_NOTICE_SECONDS:
            return {'status': 'halted', 'reason': code, 'announced': 'held'}
        # Recorded first, both: at most one such notice an hour, and one for this halt.
        write_announced(path, {'mailed_at': now, 'opened_told': False})
        write_announced(state_path, {**halt, 'first_notice_at': now, 'last_notice_at': now, 'retrying': True})
        return {'status': 'halted', 'reason': code, 'announced': 'now', 'notice': queue_notice(RETRYING, run, kind)}
    if not told or announced.get('retrying') is True and trial is None and not stopped_by_hand(status):
        write_announced(state_path, {**halt, 'first_notice_at': now, 'last_notice_at': now})  # Recorded first.
        return {'status': 'halted', 'reason': code, 'announced': 'now', 'notice': queue_notice(code, run, kind)}
    if announced.get('retrying') is True:
        halt['retrying'] = True
    line = {'status': 'halted', 'reason': code, 'announced': 'before'}
    first, last = marker_time(announced.get('first_notice_at'), now), marker_time(announced.get('last_notice_at'), now)
    if first is None or last is None or last < first:
        # A marker written before reminders existed (or with times that cannot be right): this run counts as the
        # first notice, so the first reminder comes an hour from now, never several at once.
        write_announced(state_path, {**halt, 'first_notice_at': now, 'last_notice_at': now})
        return line
    reminder_kind = REMINDER_KINDS.get(kind)
    due = last + (FIRST_REMINDER_SECONDS if last == first else LATER_REMINDER_SECONDS)
    if reminder_kind is None or now < due:
        return line
    write_announced(state_path, {**halt, 'first_notice_at': first, 'last_notice_at': now})  # Recorded first.
    if trial is not None and trial.get('last_result') == 'not_reached':
        code = RETRYING
    code = reminder_code(halted_seconds(halted_at, first, now), code)
    line.update(reminder='now', reminder_notice=queue_notice(code, run, reminder_kind))
    return line


def watch_opened(status, state_path, run, kind):
    """The gate is on again by its own trial, after a halt announced as trying by itself: one notice."""
    opened_kind, reopens = OPENED_KINDS.get(kind), status.get('self_reopens')
    if opened_kind is None or status['state'] != 'active' or not isinstance(reopens, list) or not reopens:
        return {}
    path = unreachable_state_path(state_path)
    marker = read_announced(path) or {}
    mailed, newest = marker.get('mailed_at'), reopens[-1]
    opened = unix_second(newest.get('at')) if isinstance(newest, dict) else None
    if marker.get('opened_told') is not False or type(mailed) is not int or opened is None or opened < mailed:
        return {}
    write_announced(path, {'mailed_at': mailed, 'opened_told': True})  # Recorded first.
    code = datetime.fromtimestamp(opened, timezone.utc).strftime('%Y_%m_%d_%H%M')
    return {'selfopened': 'now', 'selfopened_notice': queue_notice(code, run, opened_kind)}


def watch(private, state_path, run=subprocess.run, kind='gate-halted', alert_at=UNBILLED_ALERT_DEFAULT, now=time.time):
    """The six checks run on one status; a failure in one never skips the others. Any failure fails the run.
    `now` gives the time in Unix seconds (tests pass their own clock)."""
    status = read_status(private, run)
    moment = int(now())
    line, errors = {}, []
    for check in (lambda: watch_halt(status, state_path, run, kind, moment),
                  lambda: watch_unbilled(status, state_path, run, kind, alert_at),
                  lambda: watch_booked(status, state_path, run, kind, moment),
                  lambda: watch_undelivered(status, state_path, run, kind),
                  lambda: watch_reopened(status, state_path, run, kind),
                  lambda: watch_opened(status, state_path, run, kind)):
        try:
            line.update(check())
        except WatchError as error:
            errors.append(str(error))
        except OSError:
            errors.append('STATE_UNWRITABLE')
    if errors:
        raise WatchError(errors[0])
    return line


def alert_threshold(text):
    if not re.fullmatch(r'[1-9][0-9]{0,5}', text) or int(text) > UNBILLED_ALERT_MAX:
        raise argparse.ArgumentTypeError('a whole number from 1 to %d' % UNBILLED_ALERT_MAX)
    return int(text)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--private', type=Path, required=True)
    parser.add_argument('--state', type=Path, required=True)
    parser.add_argument('--notice', choices=NOTICE_KINDS, default='gate-halted')
    parser.add_argument('--unbilled-alert-at', type=alert_threshold, default=UNBILLED_ALERT_DEFAULT,
                        help='daily unbilled-refusal count that emails once a day (default %(default)s)')
    return parser.parse_args(argv)


def main(argv=None, run=subprocess.run, now=time.time):
    args = parse_args(argv)
    try:
        if args.state.name in (UNBILLED_STATE_NAME, BOOKED_STATE_NAME, UNDELIVERED_STATE_NAME, REOPENED_STATE_NAME,
                               UNREACHABLE_STATE_NAME):
            raise WatchError('STATE_PATH_INVALID')  # The halt marker and the other five markers are six files.
        print(json.dumps(watch(args.private, args.state, run, args.notice, args.unbilled_alert_at, now)))
        return 0
    except (WatchError, OSError) as error:
        print(json.dumps({'status': 'refused', 'error': str(error) if isinstance(error, WatchError) else 'STATE_UNWRITABLE'}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
