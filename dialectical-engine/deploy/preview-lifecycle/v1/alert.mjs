// debateai-preview-alert@<unit>.service: one plain email to the owner when a preview unit
// has failed and systemd stopped restarting it.
//
// Plain words: the alert first asks systemd how the unit is doing (Result, NRestarts, state).
// If systemd gave up, the owner gets "Preview: <unit> gave up after N restarts", the time in UTC
// and in Bucharest, and the last 20 log lines with anything that looks like a secret blanked out.
// If systemd is still restarting it after a crash, no email: a crash that heals itself never
// emails (RestartMode=direct does not even start this unit for it); it shows in the journal and in
// NRestarts. An unreadable state still emails: an alert is never lost.
// At most one email per unit per 30 minutes. If mail itself fails, the reason goes to the
// journal and the alert exits quietly (an alert must never break anything else).
//
// Notices (debateai-preview-notice@<kind>-<code>.service, `--notice <kind>-<code>`): the same
// owner-only mail path for fixed spending-gate events, started by the gates' watchers:
// "gate-halted-<reason>" (the gate stopped taking paid calls) and "gate-addresses-mismatch"
// (DeepInfra's addresses no longer match the gate's allow-list), and the Google gate's twins
// "google-halted-<reason>" and "google-addresses-mismatch", and the Anthropic gate's
// "anthropic-halted-<reason>" and "anthropic-addresses-mismatch", and (plan 2026-10-30, task W1-1) the Perplexity
// web search gate's "perplexity-halted-<reason>" and "perplexity-addresses-mismatch", and the NanoGPT gate's "nanogpt-halted-<reason>", "nanogpt-addresses-mismatch",
// "nanogpt-unbilled-..." and "nanogpt-booked-...", and the OpenAI gate's "openai-halted-<reason>", "openai-addresses-mismatch",
// "openai-unbilled-..." and "openai-booked-...". Each carries the one command
// that fixes it. Fixed wording, no amounts; at most one per notice name per 30 minutes.
// Daily unbilled alert (2026-10-12 ruling: alert, never halt): "gate-unbilled-<count>_<YYYY>_<MM>_<DD>"
// (DeepInfra), "anthropic-unbilled-<count>_<YYYY>_<MM>_<DD>" and "perplexity-unbilled-<count>_<YYYY>_<MM>_<DD>", queued by the halt watcher at most
// once per gate per Bucharest day when status's today_unbilled_releases reaches its
// --unbilled-alert-at threshold. The email names the gate, the count and the day, says nothing was
// halted, asks the owner to check that vendor's billing page, and gives the gate's read-only
// `status` command. Google (parked) has none.
// Booked-at-maximum alert (owner ruling 2026-10-12, "Book max cost, keep going"):
// "gate-booked-<count>_<YYYY>_<MM>_<DD>" (DeepInfra), "anthropic-booked-<count>_<YYYY>_<MM>_<DD>" and "perplexity-booked-...", queued
// by the halt watcher when status's today_booked_max rose, at most once an hour for each gate; the code
// "<since>of<count>_<YYYY>_<MM>_<DD>" also says how many came since the notice before: a call was sent, then the vendor connection
// failed or timed out, or the vendor answered a server error or an answer without a bill count (owner ruling
// 2026-10-15; owner answer M3), and the gate booked the call's full reservation as its charge and kept working. The
// email names the gate, the day's count and the day, says nothing was halted, and gives the read-only
// `status` command. Google has none.
// Undelivered alert: "<gate>-undelivered-<count>_<YYYY>_<MM>_<DD>" (gate, anthropic, perplexity, nanogpt, openai),
// queued by the halt watcher whenever status's today_undelivered rises: an answer was priced and recorded, but the call
// that asked for it was gone. The gate stays on; five in a row with none handed over in between halt it. Google has none.
// Halt reminder: "<gate>-reminder-<span>_<reason>" (same gates), queued by the halt watcher one hour after the halt
// email and then once a day while the gate stays halted. <span> is how long it has been halted ("25h", "3d"); the email
// says it is a reminder and then carries that gate's halt email (reason code and re-open command). Google has none.
// Every halt email (and so every reminder) says why the gate halted in one plain sentence before the reason code, and,
// except the parked Google gate's, carries a line with the link to the Gates tab of the Team page (LAYOUT.siteOrigin),
// saying whether the page may re-open that halt with the Owner's passkey or the command below is the only way.
// Website re-open: "<gate>-reopened-<count>_<YYYY>_<MM>_<DD>" (same gates), queued by the halt watcher whenever status's
// today_web_reopens rises: the gate was re-opened from the Team page. It says how many times today out of three, and
// what to do if it was not the owner. Google has none.
// A gate that tries by itself: a halt or reminder with the reason provider_unreachable_retrying says that the gate opens by
// itself when the vendor answers and that nothing has to be done. "<gate>-selfopened-<YYYY>_<MM>_<DD>_<HHMM>" (same gates; the
// time in UTC) says that it did. All three queued by the halt watcher. Google has no reminder and no self-opened one.
// Release notices (side-by-side spec §4), queued by root's release-retire.mjs: "release-retire-<code>" (the
// backstop asked a draining release to retire), "release-forced-<code>" (its runner was still running 25 minutes
// later and was stopped) and "release-stranded-<code>" (its runner had stopped without retiring). <code> is the
// release label with each dash written as an underscore. Each names the release and one command; no amounts.
// Runner notices, sent by root's runner-after-restart.mjs once per unplanned boot: "runner-started-<HHMM>_<label>" (the
// current release's runner was started by itself) and "runner-refused-<check>_<label>" (it was not, or its start was
// not clean, naming the first check that failed and the one command). They carry that check's own journal lines.
// Health notices, sent by root's health-watch.mjs (every 5 minutes): "health-failed-<checks>" (the site does not work as
// it should), "health-recovered-<checks>" (it works again) and "health-update-waiting" (a newer database program waits
// for DBUPDATE). They carry the watch's own lines: unit names, counts, codes and versions, never a journal line of the API.
import { constants } from 'node:fs';
import { link, lstat, open, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exactKeys, protectedPath, strictJson, withPrivateBytes } from '../../preview-auth-dev/v1/custody.mjs';
import { LAYOUT, RELEASE_LABEL, atomicWrite, ensureDirectory, logLine, runBounded, sha256 } from './common.mjs';

export const ALERT_WINDOW_MS = 30 * 60 * 1000;
const UNIT = /^[A-Za-z0-9][A-Za-z0-9:_.@\\-]{0,200}\.(service|socket|timer|target|mount|path)$/;
const ADDRESS = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}$/;

const NOTICE = /^(gate-halted|gate-addresses|gate-unbilled|gate-booked|gate-undelivered|gate-reminder|gate-reopened|gate-selfopened|google-halted|google-addresses)-([a-z0-9_]{1,64})$/;
// An unbilled notice's code: the count (no leading zero) and the gate's Bucharest day.
const UNBILLED_CODE = /^([1-9][0-9]{0,8})_([0-9]{4})_([0-9]{2})_([0-9]{2})$/;
/** '<count>_<YYYY>_<MM>_<DD>' -> { count, day: 'YYYY-MM-DD' } for a real calendar day; anything else null. */
function unbilledCode(code) {
  const match = UNBILLED_CODE.exec(code);
  if (!match) return null;
  const [year, month, day] = match.slice(2).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { count: Number(match[1]), day: `${match[2]}-${match[3]}-${match[4]}` };
}
/** The fixed wording of one gate's daily unbilled alert; its "command" is the gate's read-only status. `more`, when a
 * gate has one, is a paragraph of its own after the common words, given the day. */
const unbilledNotice = (vendor, folder, privateDir, lookAt, more = null) => code => {
  const { count, day } = unbilledCode(code);
  const lead = `Today (${day}, Bucharest day) ${vendor} refused ${count} of the preview's model calls without billing them: the model was busy or the call was rejected. Nothing was halted: this is only a warning, and the gate keeps working. Please check ${vendor}'s billing page that none of these calls was billed. The gate's status lists them as today_unbilled_releases (the read-only command below). You get this email at most once a day per gate, when the count first reaches the halt watcher's alert threshold (--unbilled-alert-at).`;
  return {
    subject: `Preview: ${vendor} gate: ${count} unbilled refusal${count === 1 ? '' : 's'} today (${day})`,
    lead: more === null ? lead : `${lead} ${more(day)}`,
    commandIntro: 'To see the count (read-only, as root on the server):',
    command: `/usr/bin/python3 -I ${folder}/preview_budget_authority.py status --private ${privateDir}`,
    lookAt, journal: null
  };
};
/** A booked notice's code: the unbilled one's, or '<since>of<count>_<YYYY>_<MM>_<DD>' when some of the day's calls were in a notice before
 * -> { count, day, since: null or the calls since that notice }; anything else null. */
function bookedCode(code) {
  const match = /^(?:([1-9][0-9]{0,8})of)?([1-9][0-9]{0,8}_.*)$/.exec(code);
  const read = match === null ? null : unbilledCode(match[2]);
  if (read === null) return null;
  const since = match[1] === undefined ? null : Number(match[1]);
  return since !== null && since >= read.count ? null : { ...read, since };
}
/** The fixed wording of one gate's booked-at-maximum alert (its code: `bookedCode`).
 * Both gates also book a server error that carried no bill and an answer that carried no bill count it could price
 * (owner ruling 2026-10-15 for DeepInfra's server errors; owner answer M3, 2026-10-15, for the rest). */
const bookedNotice = (vendor, folder, privateDir, lookAt) => code => {
  const { count, day, since } = bookedCode(code);
  const calls = count === 1 ? '1 call booked at its maximum' : `${count} calls booked at their maximum`;
  return {
    subject: `Preview: ${vendor} gate: ${calls} today (${day})`,
    lead: `Today (${day}, Bucharest day) ${count === 1 ? 'one model call' : `${count} model calls`} through the ${vendor} gate ${count === 1 ? 'was' : 'were'} sent, but the connection to ${vendor} then failed or timed out before an answer came back (usually a model that was too slow: the gate waits up to 20 minutes), or ${vendor} answered with a server error (HTTP 500 to 599) that carried no bill, or with an answer that carried no bill count it could price, or ${vendor} refused the request (an HTTP 400-family answer) with no bill in it, or the gate's process stopped while the call was out (for example a crash or a server restart). The real charge is unknown, so the gate booked the most such a call can cost (its full reservation) as its charge, counted it in today's budget, and kept working. Nothing was halted: this is only a warning. But the third time in one Bucharest day that a request is refused this way or the gate's process stops with a call out, the gate halts (refused_or_lost_calls_limit); the same request refused again counts once. In the gate's records these calls have the state settled_reserved_max; status counts them as today_booked_max (the read-only command below). If you want, compare with ${vendor}'s billing page: the real charge is at most what was booked.${since === null ? '' : ` ${since} of them came after the last such email.`} You get at most one such email an hour for each gate; it counts every call since the one before.`,
    commandIntro: 'To see the count (read-only, as root on the server):',
    command: `/usr/bin/python3 -I ${folder}/preview_budget_authority.py status --private ${privateDir}`,
    lookAt, journal: null
  };
};
/** The fixed wording of one gate's undelivered-answer alert (same <count>_<YYYY>_<MM>_<DD> code as the booked one). */
const undeliveredNotice = (vendor, folder, privateDir, lookAt) => code => {
  const { count, day } = unbilledCode(code);
  const one = count === 1;
  return {
    subject: `Preview: ${vendor} gate: ${count} answer${one ? '' : 's'} not handed over today (${day})`,
    lead: `Today (${day}, Bucharest day) ${one ? 'one answer' : `${count} answers`} from ${vendor} ${one ? 'was' : 'were'} paid for and recorded by the gate, but could not be handed over: the call that asked for ${one ? 'it' : 'them'} was gone when the answer came back (for example the site's API or runner restarted while the call was out). The charge is in the gate's records and counted in today's budget, like any other answer. The gate is still on: this is only a warning. If five answers in a row cannot be handed over, with none handed over in between, the gate halts (ipc_or_delivery_failure). Status counts them as today_undelivered (the read-only command below). You get one email each time the count goes up.`,
    commandIntro: 'To see the count (read-only, as root on the server):',
    command: `/usr/bin/python3 -I ${folder}/preview_budget_authority.py status --private ${privateDir}`,
    lookAt, journal: null
  };
};
/** Why a gate halted: one plain sentence for each halt reason the gate writes. */
const HALT_WHY = Object.freeze({
  uncertain_charge: vendor => `One answer from ${vendor} came back in a form the gate could not put a price on, so its full set-aside amount was counted.`,
  charge_overrun: () => 'A call cost more than the gate had set aside for it, or today\'s spending went over the gate\'s daily limit.',
  provider_error_or_model_identity: vendor => `An answer from ${vendor} named another model than the one asked for, or it was priced but was not a normal answer.`,
  provider_key_refused: vendor => `${vendor} refused the gate's key.`,
  provider_no_credit: vendor => `${vendor} says the account's prepaid credit has run out.`,
  provider_unreachable: vendor => `Five calls in a row never reached ${vendor}, so nothing was charged for them.`,
  vendor_cost_unreported: vendor => `Five answers in a row came without ${vendor}'s own cost figure.`,
  refused_or_lost_calls_limit: vendor => `Three times in one Bucharest day, ${vendor} refused a request without a bill in it, or the gate's process stopped while a call was out.`,
  ipc_or_delivery_failure: () => 'Five answers in a row could not be handed over to the site, or the gate\'s own code failed after it had set money aside for a call.',
  settlement_failure: () => 'The gate could not write the outcome of a call into its own record.',
  settlement_state_invalid: () => 'The gate\'s own record of a call does not add up.',
  uncertain_entry_unrecorded: () => 'The gate\'s record holds a call whose charge is not known, and no earlier halt names it.',
  interrupted_probe: () => 'A test call made on the server stopped before it was finished, with its call still out.',
  interrupted_call_uncertain: () => 'A test call made on the server was cut off with its call still out, so its charge is not known.',
  interrupted_after_settlement: () => 'The gate\'s process, or a test call made on the server, was cut off with a call out after the call\'s charge was worked out.',
  open_window_expired: () => 'The gate\'s 31 days ended.',
  operator_stop: () => 'Someone stopped the gate by hand on the server.'
});
/** The plain sentence for a reason code, or a general one for a code this file does not know. */
const haltWhy = (code, vendor) => (Object.hasOwn(HALT_WHY, code) ? HALT_WHY[code](vendor) : 'The gate gave a reason this email has no plain sentence for.');
/** What a halt email says to do first, by the halt's reason. */
const haltFirst = (code, vendor, guide) => code === 'uncertain_charge'
  ? `Before re-opening, check ${vendor}'s usage page for the minute of the halt (${guide}, "Re-open after a halt").`
  : code === 'vendor_cost_unreported'
    ? `The gate priced each one from its token counts at list prices, so the real charge may differ. Before re-opening, check ${vendor}'s usage page and its current prices (${guide}, "Re-open after a halt").`
    : code === 'refused_or_lost_calls_limit'
      ? `Each such call was counted at its full set-aside amount (the same request refused again counts once toward the three). Before re-opening, look at what ${vendor} refuses and, if the gate's process stopped, why it stopped (${guide}, "Re-open after a halt").`
      : `Check the reason first (${guide}, "Re-open after a halt"; status shows today's spend and every halt).`;
// The halts the Team page's button may re-open with the Owner's passkey (the gate's own list: no money is in doubt for
// them). The button is there only when that gate's GO allows it and the day's three website re-opens are not used up.
const PAGE_REOPENS = new Set(['provider_unreachable', 'provider_no_credit', 'operator_stop', 'refused_or_lost_calls_limit']);
const GATES_PAGE = `${LAYOUT.siteOrigin}/admin/team?tab=gates`;
/** The halt email's line with the link to the Gates tab, saying whether the page may re-open this halt. */
const gatesPageLine = code => (PAGE_REOPENS.has(code)
  ? `The gate's record is on the Team page. For this halt the page may offer a button that re-opens the gate with your passkey, instead of the command below. Team page: ${GATES_PAGE}`
  : `The gate's record is on the Team page. For this halt the page has no re-open button: the gate is re-opened on the server, with the command below. Team page: ${GATES_PAGE}`);
// The code of a halt whose company could not be reached while the gate still tries by itself, as its watcher names it. The
// email shows the gate's own reason.
const RETRYING = 'provider_unreachable_retrying';
const RETRYING_REASON = 'provider_unreachable';
/** That halt email's words, and its reminder's (`shutFor`: how long the gate has been shut): nothing has to be done. */
const retryingLead = (vendor, what, shutFor) => (shutFor === null
  ? `${what} Five calls in a row never reached ${vendor}, the last one the gate's own trial call. Nothing was charged for them. The gate now tries again by itself, with one small call: 2, 6, 14 and 29 minutes after it stopped, then every 15 minutes. When ${vendor} answers, the gate opens by itself.`
  : `This is a reminder: the gate below has been shut for ${shutFor}. It still tries by itself every 15 minutes, and ${vendor} has not answered yet. ${what}`)
  + ' You do not have to do anything. To open it sooner, use the command below.';
/**
 * One gate's halt email: what stopped, why (one plain sentence), the reason code, what it means for debates, what to do
 * first, the link to the Gates tab (`page: false` for a gate the page does not list), and the one re-open command.
 * `own` holds a gate's own why and first sentences for some reasons. `_notes` is every notice's second value and unused here; `shutFor` is the reminder's span.
 */
const haltNotice = ({ subject, stopped, effect, vendor, guide, folder, privateDir, go, unit, own = {}, page = true }) => (code, _notes, shutFor = null) => ({
  subject: `${subject}: ${code === RETRYING ? RETRYING_REASON : code}`,
  lead: code === RETRYING ? retryingLead(vendor, `${stopped} Reason code: ${RETRYING_REASON}. ${effect}`, shutFor) : `${stopped} ${own[code]?.why ?? haltWhy(code, vendor)} Reason code: ${code}. ${effect} ${own[code]?.first ?? haltFirst(code, vendor, guide)} Then re-open it with the one command below.`,
  ...(page ? { page: gatesPageLine(code === RETRYING ? RETRYING_REASON : code) } : {}),
  command: `/usr/bin/python3 -I ${folder}/preview_budget_authority.py activate --private ${privateDir} --go ${go}`,
  lookAt: unit, journal: null
});
/** The fixed wording of one gate's notice that the Team page re-opened it (same <count>_<YYYY>_<MM>_<DD> code as the booked one). */
const reopenedNotice = (vendor, guide, folder, privateDir, lookAt) => code => {
  const { count, day } = unbilledCode(code);
  return {
    subject: `Preview: ${vendor} gate re-opened from the Team page (${count} of 3 today, ${day})`,
    lead: `The ${vendor} spending gate was re-opened from the Team page on the website, with the Owner's passkey, after a halt (${day}, Bucharest day). It has been re-opened there ${count === 1 ? 'once' : `${count} times`} today. The page allows 3 a day: after the third, it has no re-open button for this gate until the next day. If this was not you, stop the gate's service on the server (systemctl stop ${lookAt}; ${guide}, "Emergency off", level 2): the page cannot undo that. Status counts these as today_web_reopens (the read-only command below). You get one email each time the count goes up.`,
    page: `The gate's record, with its re-opens from the website, is on the Team page: ${GATES_PAGE}`,
    commandIntro: 'To see the gate (read-only, as root on the server):',
    command: `/usr/bin/python3 -I ${folder}/preview_budget_authority.py status --private ${privateDir}`,
    lookAt, journal: null
  };
};
// A self-opened notice's code: the minute in UTC.
const OPENED_CODE = /^([0-9]{4})_([0-9]{2})_([0-9]{2})_([0-9]{2})([0-9]{2})$/;
/** '<YYYY>_<MM>_<DD>_<HHMM>' -> that minute as a Date; anything else, or a minute no calendar has, null. */
function openedAt(code) {
  const match = OPENED_CODE.exec(code);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const at = new Date(Date.UTC(year, month - 1, day, hour, minute));
  return at.toISOString().slice(0, 16) === `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}` ? at : null;
}
/** The fixed wording of one gate's notice that its own trial call opened it again. */
const selfOpenedNotice = (vendor, folder, privateDir, lookAt) => code => {
  const time = `${bucharest(openedAt(code)).slice(0, 16)} (Bucharest)`;
  return {
    subject: `Preview: ${vendor} gate opened by itself at ${time}`,
    lead: `The gate of ${vendor} opened by itself at ${time}: ${vendor} answers again. You do not have to do anything.`,
    page: `The gate's record is on the Team page: ${GATES_PAGE}`,
    commandIntro: 'To see the gate (read-only, as root on the server):',
    command: `/usr/bin/python3 -I ${folder}/preview_budget_authority.py status --private ${privateDir}`,
    lookAt, journal: null
  };
};
// A reminder's code: how long the gate has been halted (whole hours, or whole days), then the halt's reason code.
const REMINDER_CODE = /^([1-9][0-9]{0,3})([hd])_([a-z0-9_]{1,62})$/;
/** '<n>h_<reason>' or '<n>d_<reason>' -> { span: '25 hours', reason }; anything else null. */
function reminderCode(code) {
  const match = REMINDER_CODE.exec(code);
  if (!match) return null;
  const unit = match[2] === 'h' ? 'hour' : 'day';
  return { span: `${match[1]} ${unit}${match[1] === '1' ? '' : 's'}`, reason: match[3] };
}
/** A reminder repeats the gate's halt email (its reason code and re-open command), saying first that it is a reminder; the
 * halt email of a gate that still tries by itself says it in its own words. */
const reminderNotice = halted => code => {
  const { span, reason } = reminderCode(code);
  const first = halted(reason, [], span);
  return {
    ...first,
    subject: first.subject.replace(/^Preview: /, 'Preview: reminder: ').replace(' stopped: ', ` still stopped after ${span}: `),
    lead: reason === RETRYING ? first.lead
      : `This is a reminder: the gate below has been halted for ${span} and has not been re-opened. You get a reminder one hour after the first email, then once a day while it stays halted. ${first.lead}`
  };
};
// The DeepInfra spending gate v3 (deploy/preview-gate/v3): its folder, state and GO.
const GATE_FOLDER = '/opt/debateai-v3-preview/operator/deepinfra-budget-v3';
const GATE_UNIT = 'debateai-preview-provider-budget.service';
const ADDRESS_UNIT = 'debateai-preview-gate-addresses.service';
// The Google spending gate (deploy/preview-gate/v3, README "Google"): its folder, unit, state and GO.
const GOOGLE_FOLDER = '/opt/debateai-v3-preview/operator/google-budget-v1';
const GOOGLE_UNIT = 'debateai-preview-google-budget.service';
const GOOGLE_ADDRESS_UNIT = 'debateai-preview-google-addresses.service';
/** The fixed wording and the one fixing command of each notice kind. */
const NOTICES = Object.freeze({
  'gate-halted': haltNotice({
    subject: 'Preview: spending gate stopped', stopped: 'The preview spending gate stopped taking paid model calls.',
    effect: 'Debates on the preview fail until it is re-opened.', vendor: 'DeepInfra', guide: 'deploy/preview-gate/v3/README.md',
    folder: GATE_FOLDER, privateDir: '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3', go: '/etc/debateai-v3-preview/provider-deepinfra-go-v3.json', unit: GATE_UNIT
  }),
  'gate-unbilled': unbilledNotice('DeepInfra', GATE_FOLDER, '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3', GATE_UNIT),
  'gate-booked': bookedNotice('DeepInfra', GATE_FOLDER, '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3', GATE_UNIT),
  'gate-undelivered': undeliveredNotice('DeepInfra', GATE_FOLDER, '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3', GATE_UNIT),
  'gate-selfopened': selfOpenedNotice('DeepInfra', GATE_FOLDER, '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3', GATE_UNIT),
  'gate-reopened': reopenedNotice('DeepInfra', 'deploy/preview-gate/v3/README.md', GATE_FOLDER, '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3', GATE_UNIT),
  'gate-addresses': code => ({
    subject: `Preview: spending gate address list needs an update (${code})`,
    lead: 'The hourly address check of the spending gate failed. Usually the addresses of api.deepinfra.com no longer match the gate\'s allow-list, and paid calls can fail until it is updated; the journal lines below say which case it is (DEEPINFRA_ADDRESSES_CHANGED, or another error such as an unreadable list). This email blanks addresses; to see the new ones, run the journalctl line under "What to look at" and check that they are DeepInfra\'s. Then run the one command below. It adds today\'s DNS answer to the list and restarts the gate.',
    command: `/usr/bin/python3 -I ${GATE_FOLDER}/deepinfra_addresses.py update --dropin /etc/systemd/system/debateai-preview-provider-budget.service.d/50-deepinfra-addresses.conf && systemctl restart debateai-preview-provider-budget`,
    lookAt: ADDRESS_UNIT, journal: ADDRESS_UNIT
  }),
  // Parked, and not on the Team page: no link.
  'google-halted': haltNotice({
    subject: 'Preview: Google spending gate stopped', stopped: 'The preview\'s Google spending gate stopped taking paid Gemini calls.',
    effect: 'Debates that use Gemini do not start until it is re-opened; other models are not affected.', vendor: 'Google', guide: 'deploy/preview-gate/v3/README-google.md',
    folder: GOOGLE_FOLDER, privateDir: '/var/lib/debateai-v3-preview/provider-google-authority-v1', go: '/etc/debateai-v3-preview/provider-google-go-v1.json', unit: GOOGLE_UNIT, page: false
  }),
  'google-addresses': code => ({
    subject: `Preview: Google gate address list needs an update (${code})`,
    lead: 'The hourly address check of the Google spending gate failed. Usually the addresses of generativelanguage.googleapis.com no longer match the gate\'s allow-list, and Gemini calls can fail until it is updated; the journal lines below say which case it is (GOOGLE_ADDRESSES_CHANGED, or another error such as an unreadable list). This email blanks addresses; to see the new ones, run the journalctl line under "What to look at" and check that they are Google\'s. If this email keeps coming, the addresses cannot be pinned: switch the gate to the local forwarder (README-google.md, "Egress"). Otherwise run the one command below. It adds today\'s DNS answer to the list and restarts the gate.',
    command: `/usr/bin/python3 -I ${GOOGLE_FOLDER}/google_addresses.py update --dropin /etc/systemd/system/debateai-preview-google-budget.service.d/50-google-addresses.conf && systemctl restart debateai-preview-google-budget`,
    lookAt: GOOGLE_ADDRESS_UNIT, journal: GOOGLE_ADDRESS_UNIT
  })
});
/** `<kind>-<code>` -> { kind, code, unit } for the notice kinds; anything else null (an unbilled, booked, undelivered or
 * re-opened kind needs a valid count and day, a reminder a valid span and reason, a self-opened one a valid minute). */
export function parseNotice(text) {
  const match = typeof text === 'string'
    ? (NOTICE.exec(text) ?? ANTHROPIC_NOTICE.exec(text) ?? PERPLEXITY_NOTICE.exec(text) ?? NANOGPT_NOTICE.exec(text) ?? OPENAI_NOTICE.exec(text) ?? RELEASE_NOTICE.exec(text) ?? RUNNER_NOTICE.exec(text) ?? HEALTH_NOTICE.exec(text)) : null;
  if (match && (match[1].endsWith('-unbilled') || match[1].endsWith('-undelivered') || match[1].endsWith('-reopened')) && unbilledCode(match[2]) === null) return null;
  if (match && match[1].endsWith('-booked') && bookedCode(match[2]) === null) return null;
  if (match && match[1].endsWith('-selfopened') && openedAt(match[2]) === null) return null;
  if (match && match[1].endsWith('-reminder') && reminderCode(match[2]) === null) return null;
  // A release notice's code must read back as a release label, so the runner unit it names is a real instance name.
  if (match && match[1].startsWith('release-') && !RELEASE_LABEL.test(releaseOf(match[2]))) return null;
  // A runner notice's code: a known check (or the boot's time), then an optional release label.
  if (match && match[1].startsWith('runner-') && runnerNoticeCode(match[1], match[2]) === null) return null;
  // A health notice's code: known check names in their fixed order, or the one word of the update notice.
  if (match && match[1].startsWith('health-') && (match[1] === 'health-update' ? match[2] !== 'waiting' : healthChecksOf(match[2]) === null)) return null;
  return match ? { kind: match[1], code: match[2], unit: `debateai-preview-notice@${text}.service` } : null;
}

// The Anthropic spending gate (deploy/preview-gate/v3/README-anthropic.md, PR B): its own two
// notices, kept apart from the DeepInfra and Google ones above so each gate's email names its own
// unit and its own re-open command.
const ANTHROPIC_NOTICE = /^(anthropic-halted|anthropic-addresses|anthropic-unbilled|anthropic-booked|anthropic-undelivered|anthropic-reminder|anthropic-reopened|anthropic-selfopened)-([a-z0-9_]{1,64})$/;
const ANTHROPIC_FOLDER = '/opt/debateai-v3-preview/operator/anthropic-budget-v1';
const ANTHROPIC_UNIT = 'debateai-preview-anthropic-budget.service';
const ANTHROPIC_ADDRESS_UNIT = 'debateai-preview-anthropic-addresses.service';
const ANTHROPIC_NOTICES = Object.freeze({
  'anthropic-halted': haltNotice({
    subject: 'Preview: Anthropic spending gate stopped', stopped: 'The preview\'s Anthropic spending gate stopped taking paid Claude calls.',
    effect: 'Debates that use Claude do not start until it is re-opened; other models are not affected.', vendor: 'Anthropic', guide: 'deploy/preview-gate/v3/README-anthropic.md',
    folder: ANTHROPIC_FOLDER, privateDir: '/var/lib/debateai-v3-preview/provider-anthropic-authority-v1', go: '/etc/debateai-v3-preview/provider-anthropic-go-v1.json', unit: ANTHROPIC_UNIT
  }),
  'anthropic-unbilled': unbilledNotice('Anthropic', ANTHROPIC_FOLDER, '/var/lib/debateai-v3-preview/provider-anthropic-authority-v1', ANTHROPIC_UNIT),
  'anthropic-booked': bookedNotice('Anthropic', ANTHROPIC_FOLDER, '/var/lib/debateai-v3-preview/provider-anthropic-authority-v1', ANTHROPIC_UNIT),
  'anthropic-undelivered': undeliveredNotice('Anthropic', ANTHROPIC_FOLDER, '/var/lib/debateai-v3-preview/provider-anthropic-authority-v1', ANTHROPIC_UNIT),
  'anthropic-selfopened': selfOpenedNotice('Anthropic', ANTHROPIC_FOLDER, '/var/lib/debateai-v3-preview/provider-anthropic-authority-v1', ANTHROPIC_UNIT),
  'anthropic-reopened': reopenedNotice('Anthropic', 'deploy/preview-gate/v3/README-anthropic.md', ANTHROPIC_FOLDER, '/var/lib/debateai-v3-preview/provider-anthropic-authority-v1', ANTHROPIC_UNIT),
  'anthropic-addresses': code => ({
    subject: `Preview: Anthropic gate addresses are outside its allowed range (${code})`,
    lead: 'The hourly address check of the Anthropic spending gate failed. Usually api.anthropic.com now answers with an address outside the published range the gate may reach (160.79.104.0/23), so Claude calls fail as not sent until this is fixed; the journal lines below say which case it is (ANTHROPIC_ADDRESSES_OUTSIDE_RANGE, or DNS trouble). This email blanks addresses. The range is written in the reviewed code, so there is no update command: run the check below to see the current answer, compare it with Anthropic\'s published list (platform.claude.com/docs/en/api/ip-addresses), and if the range really changed, the new range is a reviewed code change (README-anthropic.md, "Addresses").',
    command: `/usr/bin/python3 -I ${ANTHROPIC_FOLDER}/anthropic_addresses.py check`,
    lookAt: ANTHROPIC_ADDRESS_UNIT, journal: ANTHROPIC_ADDRESS_UNIT
  })
});

// The Perplexity web search gate (deploy/preview-gate/v3/README-perplexity.md; plan 2026-10-30, task W1-1): its own
// notices, kept apart like the Anthropic ones. Its addresses are pinned in a drop-in like DeepInfra's, so its address
// notice carries the update command.
const PERPLEXITY_NOTICE = /^(perplexity-halted|perplexity-addresses|perplexity-unbilled|perplexity-booked|perplexity-undelivered|perplexity-reminder|perplexity-reopened|perplexity-selfopened)-([a-z0-9_]{1,64})$/;
const PERPLEXITY_FOLDER = '/opt/debateai-v3-preview/operator/perplexity-budget-v1';
const PERPLEXITY_PRIVATE = '/var/lib/debateai-v3-preview/provider-perplexity-authority-v1';
const PERPLEXITY_UNIT = 'debateai-preview-perplexity-budget.service';
const PERPLEXITY_ADDRESS_UNIT = 'debateai-preview-perplexity-addresses.service';
const PERPLEXITY_NOTICES = Object.freeze({
  'perplexity-halted': haltNotice({
    subject: 'Preview: Perplexity web search gate stopped', stopped: 'The preview\'s Perplexity spending gate stopped taking paid web searches.',
    effect: 'Debates go on without web search (and say so on the page) until it is re-opened; the AI models are not affected.', vendor: 'Perplexity', guide: 'deploy/preview-gate/v3/README-perplexity.md',
    folder: PERPLEXITY_FOLDER, privateDir: PERPLEXITY_PRIVATE, go: '/etc/debateai-v3-preview/provider-perplexity-go-v1.json', unit: PERPLEXITY_UNIT
  }),
  'perplexity-unbilled': unbilledNotice('Perplexity', PERPLEXITY_FOLDER, PERPLEXITY_PRIVATE, PERPLEXITY_UNIT),
  'perplexity-booked': bookedNotice('Perplexity', PERPLEXITY_FOLDER, PERPLEXITY_PRIVATE, PERPLEXITY_UNIT),
  'perplexity-undelivered': undeliveredNotice('Perplexity', PERPLEXITY_FOLDER, PERPLEXITY_PRIVATE, PERPLEXITY_UNIT),
  'perplexity-selfopened': selfOpenedNotice('Perplexity', PERPLEXITY_FOLDER, PERPLEXITY_PRIVATE, PERPLEXITY_UNIT),
  'perplexity-reopened': reopenedNotice('Perplexity', 'deploy/preview-gate/v3/README-perplexity.md', PERPLEXITY_FOLDER, PERPLEXITY_PRIVATE, PERPLEXITY_UNIT),
  'perplexity-addresses': code => ({
    subject: `Preview: Perplexity gate address list needs an update (${code})`,
    lead: 'The hourly address check of the Perplexity spending gate failed. Usually the addresses of api.perplexity.ai no longer match the gate\'s allow-list, and web searches fail as not sent until it is updated (debates go on without web search); the journal lines below say which case it is (PERPLEXITY_ADDRESSES_CHANGED, or another error such as an unreadable list). This email blanks addresses; to see the new ones, run the journalctl line under "What to look at" and check that they are Perplexity\'s. Then run the one command below. It adds today\'s DNS answer to the list and restarts the gate.',
    command: `/usr/bin/python3 -I ${PERPLEXITY_FOLDER}/perplexity_addresses.py update --dropin /etc/systemd/system/debateai-preview-perplexity-budget.service.d/50-perplexity-addresses.conf && systemctl restart debateai-preview-perplexity-budget`,
    lookAt: PERPLEXITY_ADDRESS_UNIT, journal: PERPLEXITY_ADDRESS_UNIT
  })
});

// The NanoGPT gate, OpenAI's GPT-6 Luna (deploy/preview-gate/v3/README-nanogpt.md): its own notices,
// kept apart like the other gates'. NanoGPT is paid in advance, so its halt e-mail says in plain words what to do when
// the credit ran out (provider_no_credit) or NanoGPT refused the key (provider_key_refused). Its allow-list holds the
// addresses DNS gave, as Perplexity's does.
const NANOGPT_NOTICE = /^(nanogpt-halted|nanogpt-addresses|nanogpt-unbilled|nanogpt-booked|nanogpt-undelivered|nanogpt-reminder|nanogpt-reopened|nanogpt-selfopened)-([a-z0-9_]{1,64})$/;
const NANOGPT_FOLDER = '/opt/debateai-v3-preview/operator/nanogpt-budget-v1';
const NANOGPT_PRIVATE = '/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1';
const NANOGPT_UNIT = 'debateai-preview-nanogpt-budget.service';
const NANOGPT_ADDRESS_UNIT = 'debateai-preview-nanogpt-addresses.service';
const NANOGPT_NOTICES = Object.freeze({
  'nanogpt-halted': haltNotice({
    subject: 'Preview: NanoGPT spending gate stopped', stopped: 'The preview\'s NanoGPT spending gate stopped taking paid GPT-6 Luna calls.',
    effect: 'Debates that use Luna through NanoGPT do not start until it is re-opened; other models are not affected.', vendor: 'NanoGPT', guide: 'deploy/preview-gate/v3/README-nanogpt.md',
    folder: NANOGPT_FOLDER, privateDir: NANOGPT_PRIVATE, go: '/etc/debateai-v3-preview/provider-nanogpt-go-v1.json', unit: NANOGPT_UNIT,
    own: {
      provider_no_credit: {
        why: 'The NanoGPT account has run out of credit.',
        first: 'NanoGPT is paid in advance, so no Luna call through NanoGPT can pass until credit is added. NanoGPT charged nothing for the refused call. First add credit in the NanoGPT account (deploy/preview-gate/v3/README-nanogpt.md, "Add credit"). Re-opening before that only stops the gate again on the next call.'
      },
      provider_key_refused: {
        why: 'NanoGPT refused the key: it is wrong or was deleted.',
        first: 'Put a new key in first (deploy/preview-gate/v3/README-nanogpt.md, "A new key"): re-opening with the old key only halts the gate again on the next call.'
      }
    }
  }),
  'nanogpt-unbilled': unbilledNotice('NanoGPT', NANOGPT_FOLDER, NANOGPT_PRIVATE, NANOGPT_UNIT),
  'nanogpt-booked': bookedNotice('NanoGPT', NANOGPT_FOLDER, NANOGPT_PRIVATE, NANOGPT_UNIT),
  'nanogpt-undelivered': undeliveredNotice('NanoGPT', NANOGPT_FOLDER, NANOGPT_PRIVATE, NANOGPT_UNIT),
  'nanogpt-selfopened': selfOpenedNotice('NanoGPT', NANOGPT_FOLDER, NANOGPT_PRIVATE, NANOGPT_UNIT),
  'nanogpt-reopened': reopenedNotice('NanoGPT', 'deploy/preview-gate/v3/README-nanogpt.md', NANOGPT_FOLDER, NANOGPT_PRIVATE, NANOGPT_UNIT),
  'nanogpt-addresses': code => ({
    subject: `Preview: NanoGPT gate address list needs an update (${code})`,
    lead: 'The hourly address check of the NanoGPT spending gate failed. Usually the addresses of api.nano-gpt.com no longer match the gate\'s allow-list, and Luna calls through NanoGPT fail as not sent until it is updated; the journal lines below say which case it is (NANOGPT_ADDRESSES_CHANGED, or another error such as an unreadable list). This email blanks addresses; to see the new ones, run the journalctl line under "What to look at". Then run the one command below. It adds today\'s DNS answer to the list and restarts the gate.',
    command: `/usr/bin/python3 -I ${NANOGPT_FOLDER}/nanogpt_addresses.py update --dropin /etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf && systemctl restart debateai-preview-nanogpt-budget`,
    lookAt: NANOGPT_ADDRESS_UNIT, journal: NANOGPT_ADDRESS_UNIT
  })
});

// The OpenAI gate, GPT-6 Luna called at OpenAI itself (deploy/preview-gate/v3/README-openai.md): its own notices, kept
// apart like the other gates'. A refused key halts, and its e-mail says what to do first. OpenAI's "no credit left" and
// "spend limit reached" answers bill nothing and never halt (Luna rests and comes back by itself), so its daily unbilled
// e-mail says in plain words that the month's credit may be used up, and where to look. Its allow-list holds the
// addresses DNS gave, as NanoGPT's does.
const OPENAI_NOTICE = /^(openai-halted|openai-addresses|openai-unbilled|openai-booked|openai-undelivered|openai-reminder|openai-reopened|openai-selfopened)-([a-z0-9_]{1,64})$/;
const OPENAI_FOLDER = '/opt/debateai-v3-preview/operator/openai-budget-v1';
const OPENAI_PRIVATE = '/var/lib/debateai-v3-preview/provider-openai-authority-v1';
const OPENAI_UNIT = 'debateai-preview-openai-budget.service';
const OPENAI_ADDRESS_UNIT = 'debateai-preview-openai-addresses.service';
/** The OpenAI unbilled e-mail's own paragraph: the month's credit or a spend limit, where to look, and the record's codes. */
const openAiCreditParagraph = day => `With OpenAI this may mean that the month's credit is used up, or that a spend limit was reached: OpenAI then refuses every Luna call (HTTP 429) without billing it. The gate does not stop for that. Luna rests a few minutes at a time and comes back by itself as soon as OpenAI answers again, and the debates go on with the other AIs meanwhile, so there is nothing to re-open. To see which it is, sign in at platform.openai.com and look at Settings, Billing (the credit balance and the monthly budget), then at the site's own project there (Settings, the project, Limits: its monthly spend limit). Add credit or raise the limit there if the month needs more (deploy/preview-gate/v3/README-openai.md, "Monthly credit"). The gate's record keeps OpenAI's own error code for each refusal, as vendor_error.code of the day's entries in the state released_unbilled: insufficient_quota, or a code that ends in _spend_limit_exceeded or _usage_limit_exceeded, says no credit or a limit; rate_limit_exceeded says OpenAI was only busy. To count them by code (read-only, as root): cat ${OPENAI_PRIVATE}/team-ledger-${day}*.json | jq -r '.entries[] | select(.state == "released_unbilled") | "\\(.http_status) \\(.vendor_error.code)"' | sort | uniq -c`;
const OPENAI_NOTICES = Object.freeze({
  'openai-halted': haltNotice({
    subject: 'Preview: OpenAI spending gate stopped', stopped: 'The preview\'s OpenAI spending gate stopped taking paid GPT-6 Luna calls.',
    effect: 'While it is halted, debates go on with the other AIs in Luna\'s seats, as long as the settings version\'s answer-role rotation is on; with the rotation off, debates that seat Luna do not start until it is re-opened.', vendor: 'OpenAI', guide: 'deploy/preview-gate/v3/README-openai.md',
    folder: OPENAI_FOLDER, privateDir: OPENAI_PRIVATE, go: '/etc/debateai-v3-preview/provider-openai-go-v1.json', unit: OPENAI_UNIT,
    own: {
      provider_key_refused: {
        why: 'OpenAI refused the key (HTTP 401 or 403): it is wrong or was deleted, it lacks the permission to ask the model, or OpenAI refused the server\'s country or region.',
        first: 'If the record\'s error says "country, region, or territory not supported", it is the last case: a new key does not help, OpenAI does not serve calls from where the server is. Otherwise put a new key in first (deploy/preview-gate/v3/README-openai.md, "A new key"): re-opening with the old key only halts the gate again on the next call.'
      }
    }
  }),
  'openai-unbilled': unbilledNotice('OpenAI', OPENAI_FOLDER, OPENAI_PRIVATE, OPENAI_UNIT, openAiCreditParagraph),
  'openai-booked': bookedNotice('OpenAI', OPENAI_FOLDER, OPENAI_PRIVATE, OPENAI_UNIT),
  'openai-undelivered': undeliveredNotice('OpenAI', OPENAI_FOLDER, OPENAI_PRIVATE, OPENAI_UNIT),
  'openai-selfopened': selfOpenedNotice('OpenAI', OPENAI_FOLDER, OPENAI_PRIVATE, OPENAI_UNIT),
  'openai-reopened': reopenedNotice('OpenAI', 'deploy/preview-gate/v3/README-openai.md', OPENAI_FOLDER, OPENAI_PRIVATE, OPENAI_UNIT),
  'openai-addresses': code => ({
    subject: `Preview: OpenAI gate address list needs an update (${code})`,
    lead: 'The hourly address check of the OpenAI spending gate failed. Usually the addresses of api.openai.com no longer match the gate\'s allow-list, and Luna calls through OpenAI fail as not sent until it is updated; the journal lines below say which case it is (OPENAI_ADDRESSES_CHANGED, or another error such as an unreadable list). This email blanks addresses; to see the new ones, run the journalctl line under "What to look at". Then run the one command below. It adds today\'s DNS answer to the list and restarts the gate.',
    command: `/usr/bin/python3 -I ${OPENAI_FOLDER}/openai_addresses.py update --dropin /etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf && systemctl restart debateai-preview-openai-budget`,
    lookAt: OPENAI_ADDRESS_UNIT, journal: OPENAI_ADDRESS_UNIT
  })
});

// Each gate's reminder while it stays halted, built from that gate's own halt email. Google is parked: none.
const REMINDER_NOTICES = Object.freeze({
  'gate-reminder': reminderNotice(NOTICES['gate-halted']),
  'anthropic-reminder': reminderNotice(ANTHROPIC_NOTICES['anthropic-halted']),
  'perplexity-reminder': reminderNotice(PERPLEXITY_NOTICES['perplexity-halted']),
  'nanogpt-reminder': reminderNotice(NANOGPT_NOTICES['nanogpt-halted']),
  'openai-reminder': reminderNotice(OPENAI_NOTICES['openai-halted'])
});

// Root's retirement notices (side-by-side spec §4, deploy/preview-lifecycle/v1/release-retire.mjs). The code is the
// release label with `-` written as `_` (labels hold only a-z, 0-9 and dashes, so this reads back exactly).
const RELEASE_NOTICE = /^(release-retire|release-forced|release-stranded)-([a-z0-9_]{1,64})$/;
const releaseOf = code => code.replace(/_/g, '-');
const runnerUnitOf = label => `debateai-preview-runner@${label}`;
/** Forced and stranded share the one fixing command: start the release's runner again, it finishes the job itself. */
const restartRunner = (label, why) => ({
  lead: `${why} Its unfinished debates are still open. Start its runner again with the one command below: it closes its unfinished debates with a plain sentence and no quota use, and then stops by itself. Nothing else needs doing.`,
  command: `systemctl start ${runnerUnitOf(label)}`,
  lookAt: `${runnerUnitOf(label)}.service`, journal: null
});
const RELEASE_NOTICES = Object.freeze({
  'release-retire': code => {
    const label = releaseOf(code);
    return {
      subject: `Preview: release ${label} was asked to retire`,
      lead: `Release ${label} was still finishing debates 7.5 hours after the switch to the newer release, so it was asked to retire now. Its runner takes no new work, lets the model calls already sent finish (at most 20 minutes), closes what is left with a plain sentence and no quota use, and stops. Nothing needs doing: if its runner is still running 25 minutes from now, a check stops it and emails you again.`,
      commandIntro: 'To watch it (read-only, as root on the server):',
      command: `journalctl -u ${runnerUnitOf(label)} -n 50 --no-pager`,
      lookAt: `${runnerUnitOf(label)}.service`, journal: null
    };
  },
  'release-forced': code => {
    const label = releaseOf(code);
    return {
      subject: `Preview: release ${label}'s runner was stopped 25 minutes after the retire request`,
      ...restartRunner(label, `Release ${label}'s runner was still running 25 minutes after it was asked to retire, so it was stopped. A spending gate the stop halted was re-opened when possible; if not, or if a gate's state could not be read, you get a separate failure email for the retire check.`)
    };
  },
  'release-stranded': code => {
    const label = releaseOf(code);
    return {
      subject: `Preview: release ${label}'s runner stopped before it retired`,
      ...restartRunner(label, `Release ${label} was asked to retire, but 25 minutes later its runner was no longer running and had not reported that it retired (for example after a crash or a server restart). After a server restart the current release's runner is stopped too (no runner starts at boot): start it the same way, debateai-preview-runner@ followed by its label (the release guide, "After a reboot or a runner crash during a drain").`)
    };
  }
});

// The runner's start after an unplanned restart (runner-after-restart.mjs, which sends these itself through runAlert):
// "runner-started-<HHMM>_<label>" (it started the current release's runner; HHMM is the boot's time in UTC) and
// "runner-refused-<check>_<label>" (it did not, or the start was not clean). <label> is the release label with each dash
// written as an underscore; it is left out (with its underscore) when the code would be longer than 64 characters.
// <check> is one of RUNNER_AFTER_RESTART_CHECKS; each check name is one word, so the first underscore ends it.
const RUNNER_NOTICE = /^(runner-started|runner-refused)-([a-z0-9_]{1,64})$/;
const RUNNER_AFTER_RESTART_UNIT = 'debateai-preview-runner-after-restart.service';
/**
 * Why the runner was not started (or its start was not clean), one entry per check of runner-after-restart.mjs, in
 * the order it runs them. `reason` follows "because"; `site` says whether the site still answers (null: unknown);
 * `started` marks the checks made after the runner was started.
 */
export const RUNNER_AFTER_RESTART_CHECKS = Object.freeze({
  maintenance: { short: 'the maintenance flag is set', reason: 'the maintenance flag is set', site: null },
  postgres: { short: 'the database was not ready', reason: 'PostgreSQL did not accept connections within 3 minutes', site: false },
  boottarget: { short: 'the boot target names no release', reason: 'the boot target\'s drop-in (debateai-preview.target.d/60-current-release.conf) does not name exactly one release\'s API and website', site: null },
  frontpair: { short: 'the API or the website did not come up', reason: 'the current release\'s API or website was not running within 20 minutes', site: false },
  releasetable: { short: 'the release table', reason: 'the release table (release-check.mjs status) could not be read, or does not name exactly one CURRENT release, the one the boot started', site: true },
  staged: { short: 'an upload is under way', reason: 'a release is STAGED: an upload was under way when the server restarted', site: true },
  draining: { short: 'a release is draining', reason: 'a release is DRAINING (or release-check.mjs status names a stopped draining runner): a drain needs the release guide\'s SB14b and a person', site: true },
  database: { short: 'the database steps', reason: 'the database\'s list of steps could not be shown to be the one the current release expects (its API did not log a passed database check in this boot, or the list changed since)', site: true },
  runnerstate: { short: 'the runner\'s state', reason: 'the runner was not cleanly stopped and untouched when this check ran (it was failed or starting, its last run ended with a failure, or it already ran in this boot and was stopped, by a person: theirs)', site: true },
  hatchet: { short: 'Hatchet', reason: 'Hatchet is not as it must be: its unit or its container does not run, or the container\'s address is not in the gateway\'s allow list (no guide step repairs that)', site: true },
  witness: { short: 'the gateway witness did not say PASS', reason: 'Hatchet\'s gateway did not run after the boot, and the gateway witness did not say PASS, so the gateway was not started', site: true },
  gateway: { short: 'the gateway did not come up', reason: 'Hatchet\'s gateway does not run: it was stopped in this boot (by a person: left alone), or the gateway witness said PASS and the gateway was started, but it did not come up', site: true },
  gates: { short: 'a spending gate', reason: 'a spending gate the boot starts (or one the runner needs) is not running, is halted, or has its window closed', site: true },
  packages: { short: 'a package upgrade was running', reason: 'a package upgrade was running (the daily upgrade caught up at the boot)', site: true },
  hostname: { short: 'the server\'s name', reason: 'the server\'s name is not the one the spending gates\' GO files name, or a GO file could not be read', site: true },
  startline: { short: 'no start line', reason: 'it did not print PREVIEW_RUNNER_STARTED naming its release', site: true, started: true },
  dispatched: { short: 'it re-sent debates', reason: 'it re-sent debates at its start (startupDispatched was not 0)', site: true, started: true },
  refusal: { short: 'a refusal line', reason: 'its journal holds a refusal line (named in the lines below)', site: true, started: true },
  notrunning: { short: 'it did not keep running', reason: 'it was not running, with no restart, 20 seconds after its start', site: true, started: true },
  unexpected: { short: 'an unexpected error', reason: 'this check stopped on an unexpected error', site: null }
});
/**
 * Sentences the runner's start adds to its email (runAlert's `notes`), each fixed: an old unfinished restart record taken
 * as unplanned, and a gate with its own switch that the runner started without.
 */
export const RUNNER_NOTES = Object.freeze({
  'old-record': 'RESTART_GO\'s newest record was never finished by RESTART_UP and is more than an hour older than this boot, so this restart was taken as unplanned (its line is below).',
  'gate-off-nanogpt': 'The NanoGPT gate is not running, by its own switch (its boot drop-in is not in the boot target): the runner started without it, as RESTART_UP allows; restart the runner once that gate runs, when no debate runs, on the owner\'s yes (the NanoGPT gate guide\'s "Switch it on", step 4).',
  'gate-off-openai': 'The OpenAI gate is not running, by its own switch (its boot drop-in is not in the boot target): the runner started without it, as RESTART_UP allows; restart the runner once that gate runs, when no debate runs, on the owner\'s yes (the OpenAI gate guide\'s "Switch it on", step 4).'
});
const withNotes = (lead, notes) => [lead, ...notes.map(note => RUNNER_NOTES[note])].join(' ');

/** A runner notice's code -> { check | at, label }, or null. */
function runnerNoticeCode(kind, code) {
  const at = code.indexOf('_');
  const head = at < 0 ? code : code.slice(0, at), rest = at < 0 ? null : code.slice(at + 1);
  const label = rest === null ? null : releaseOf(rest);
  if (label !== null && !RELEASE_LABEL.test(label)) return null;
  if (kind === 'runner-started') return /^([01][0-9]|2[0-3])[0-5][0-9]$/.test(head) ? { at: `${head.slice(0, 2)}:${head.slice(2)}`, label } : null;
  return Object.hasOwn(RUNNER_AFTER_RESTART_CHECKS, head) ? { check: head, label } : null;
}
const runnerName = label => (label === null ? 'the current release' : `release ${label}`);
const runnerUnitText = label => runnerUnitOf(label ?? '<the CURRENT release\'s label in release-check.mjs status>');
const RUNNER_NOTICES = Object.freeze({
  'runner-started': (code, notes = []) => {
    const { at, label } = runnerNoticeCode('runner-started', code);
    return {
      subject: `Preview: the runner was started by itself after a restart at ${at} UTC`,
      lead: withNotes(`The server restarted at ${at} UTC without the planned restart steps (no RESTART_GO before it). Every check a person would run after such a restart passed, and the runner of ${runnerName(label)} was started by itself, once: it said it started on its release, re-sent nothing at its start, and still ran 20 seconds later. Debates run again. Nothing needs doing; the lines below are this check's own.`, notes),
      commandIntro: 'To look at it (read-only, as root on the server):',
      command: `systemctl status ${runnerUnitText(label)}`,
      lookAt: RUNNER_AFTER_RESTART_UNIT, journal: RUNNER_AFTER_RESTART_UNIT
    };
  },
  'runner-refused': (code, notes = []) => {
    const { check, label } = runnerNoticeCode('runner-refused', code);
    const why = RUNNER_AFTER_RESTART_CHECKS[check];
    const start = `systemctl start ${runnerUnitText(label)}`;
    const lookAt = { lookAt: RUNNER_AFTER_RESTART_UNIT, journal: RUNNER_AFTER_RESTART_UNIT };
    if (check === 'maintenance') return {
      subject: 'Preview: the runner was not started after a restart (the maintenance flag is set)',
      lead: withNotes('The server restarted while MT1\'s maintenance flag was set: the maintenance flag is set, so the runner was not started; the planned restart\'s own step (RESTART_UP) starts the runner. The flag also stays after a RESTART_UP that ended with BAD lines, and through an upload: if neither a planned restart nor an upload was under way, ask before anything else.', notes),
      commandIntro: 'To see the flag (read-only, as root on the server):', command: 'stat /etc/debateai-v3-preview/lifecycle/maintenance-pending', ...lookAt
    };
    if (check === 'draining') return {
      subject: `Preview: the runner was NOT started after a restart (${why.short})`,
      lead: withNotes(`The server restarted without the planned restart steps, and the runner of ${runnerName(label)} was NOT started by itself, because ${why.reason}. The site answers, but every new debate and dig waits. Nothing was started: the draining release's runner and then this one are started by the guide step below, never by this check and never by a start command alone.`, notes),
      commandIntro: 'The guide step (as root on the server):', command: 'the release guide (deploy/preview-release/v1/README.md), SB14b, "After a reboot or a runner crash during a drain"', ...lookAt
    };
    if (check === 'staged') return {
      subject: `Preview: the runner was NOT started after a restart (${why.short})`,
      lead: withNotes(`The server restarted without the planned restart steps, and the runner of ${runnerName(label)} was NOT started by itself, because ${why.reason}. The site answers, but every new debate and dig waits. Nothing was started: ask before anything else, with the upload's log.`, notes),
      commandIntro: 'What to do:', command: 'ask, with the upload\'s log; nothing was started', ...lookAt
    };
    if (why.started) return {
      subject: `Preview: the runner was started after a restart, but its start was not clean (${why.short})`,
      lead: withNotes(`The server restarted without the planned restart steps. Every check before the start passed, and the runner of ${runnerName(label)} was started by itself, once, but ${why.reason}. Read its journal before anything else (the command below): it may have stopped, or it may still run. This check does not start it again. A runner that stopped is started again by hand only once the cause is settled, with: ${start}`, notes),
      commandIntro: 'To read its journal (as root on the server):',
      command: `journalctl -u ${runnerUnitText(label)} -b -n 100 --no-pager`,
      lookAt: RUNNER_AFTER_RESTART_UNIT, journal: RUNNER_AFTER_RESTART_UNIT
    };
    const site = why.site === true ? ' The site answers, but every new debate and dig waits.' : why.site === false ? ' The site may not answer either.' : '';
    const intro = 'The one command, once that is settled (as root on the server):';
    return {
      subject: `Preview: the runner was NOT started after a restart (${why.short})`,
      lead: withNotes(`The server restarted without the planned restart steps, and the runner of ${runnerName(label)} was NOT started by itself, because ${why.reason}.${site} No debate will run until the runner is started by hand: settle what is named here first (the lifecycle guide, "The runner after an unplanned restart", says what to check), then run the one command below. This check does not try again.`, notes),
      commandIntro: intro, command: start,
      lookAt: RUNNER_AFTER_RESTART_UNIT, journal: RUNNER_AFTER_RESTART_UNIT
    };
  }
});

// The health watch (health-watch.mjs, every 5 minutes), which sends these itself through runAlert: "health-failed-<checks>"
// once checks failed on two runs in a row (a failure forced by hand at once), "health-recovered-<checks>" once every check
// passes again after such an email, and "health-update-waiting" once for each newer version of the database's program that
// the daily automatic upgrade leaves for DBUPDATE. <checks> are the check names below, in this order, each at most once,
// joined by "_".
const HEALTH_NOTICE = /^(health-failed|health-recovered|health-update)-([a-z0-9_]{1,64})$/;
const HEALTH_WATCH_UNIT = 'debateai-preview-health-watch.service';
const LIFECYCLE_GUIDE = 'the lifecycle guide (deploy/preview-lifecycle/v1/README.md)';
/** Each check of the health watch, in its fixed order: its name in a subject, and the sentence that says it failed. */
export const HEALTH_CHECKS = Object.freeze({
  database: { name: 'the database', failed: 'The database does not take a new connection that runs a line of its own language (a read-only test). That is what happens when an update replaces the database\'s program on disk while the old program keeps running: the pages still load, but sign-in and most of the site answer an error.' },
  program: { name: 'the database\'s program', failed: 'The database runs an older copy of its program than the one on disk (an update replaced its files and the database was not restarted), or reports another version than the installed one. New connections can start to fail at any moment.' },
  connections: { name: 'the database\'s connections', failed: 'More than three quarters of the database\'s connections are in use (the lines below give the count and the limit). When all are taken, sign-in and every page that needs the database fail.' },
  units: { name: 'the services', failed: 'A service of the site does not run, or has failed: the lines below name it. A service stopped by hand on purpose is mailed too, unless the planned-work mark is set (the lifecycle guide, "The health watch").' },
  apierrors: { name: 'the API', failed: 'The API answered an error (api.request.failed) to at least 3 requests in each of the last two 5-minute checks; a healthy day has none. The lines below count them and name their error codes.' },
  planned: { name: 'planned work marked for too long', failed: 'Planned work has been marked for more than 2 hours (the maintenance flag, the planned-work mark, or a detached step that still runs), so the watch checks the site again although it is marked. When the work is over, clear its mark; when it stopped half way, finish it first.' },
  forced: { name: 'a test', failed: 'The check named "a test" was failed on purpose, by hand (health-watch.mjs --force-failure), to try this email.' }
});
const HEALTH_ORDER = Object.keys(HEALTH_CHECKS);
/** A health notice's code -> its check names, when they are known names in HEALTH_CHECKS order, each once; else null. */
export function healthChecksOf(code) {
  const names = typeof code === 'string' ? code.split('_') : [];
  const at = names.map(name => HEALTH_ORDER.indexOf(name));
  return names.length > 0 && at.every((index, i) => index >= 0 && (i === 0 || index > at[i - 1])) ? names : null;
}
const healthNames = checks => checks.map(check => HEALTH_CHECKS[check].name).join(', ');
const testOnly = checks => checks.length === 1 && checks[0] === 'forced';
const DATABASE_INTRO = `What to do (as root on the server; ${LIFECYCLE_GUIDE}, "The database's program and its updates"):`;
const HEALTH_NOTICES = Object.freeze({
  'health-failed': code => {
    const checks = healthChecksOf(code);
    const database = checks.includes('database') || checks.includes('program');
    return {
      subject: `Preview: the site does not work as it should (${healthNames(checks)})`,
      lead: testOnly(checks)
        ? 'The health watch was run by hand with a failure forced on purpose, to try this email: nothing is broken. Within about five minutes the next check sends the email that it is over.'
        : ['The health watch found a problem on two checks in a row, five minutes apart: it did not heal by itself.', ...checks.map(check => HEALTH_CHECKS[check].failed),
          'You get one email when it is over. No other email comes while it stays like this, unless another check fails too.'].join(' '),
      commandIntro: database ? DATABASE_INTRO : `To look first (read-only, as root on the server; ${LIFECYCLE_GUIDE}, "The health watch", says what each check means):`,
      command: database ? 'DBUPDATE_LOOK, then DBUPDATE as a detached run, on your yes. When the database refuses new connections, first: systemctl restart debateai-preview-postgresql'
        : checks.includes('units') ? 'systemctl list-units --failed --no-pager'
          : checks.includes('connections') ? 'runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -XAt -c "SELECT usename, count(*) FROM pg_stat_activity WHERE backend_type = \'client backend\' GROUP BY 1 ORDER BY 2 DESC"'
            : checks.includes('apierrors') ? "journalctl -u 'debateai-preview-api@*' --since -15min -o cat --no-pager"
              : checks.includes('planned') ? "ls -l /etc/debateai-v3-preview/lifecycle/; systemctl list-units 'ms-step-*' --no-pager"
                : `journalctl -u ${HEALTH_WATCH_UNIT} -n 20 -o cat --no-pager`,
      lookAt: HEALTH_WATCH_UNIT, journal: HEALTH_WATCH_UNIT
    };
  },
  'health-recovered': code => {
    const checks = healthChecksOf(code);
    return {
      subject: `Preview: the site works again (${healthNames(checks)})`,
      lead: testOnly(checks)
        ? 'The failure forced by hand is over: every check of the health watch passes. The watch and its two emails work.'
        : 'Every check of the health watch passes again: the database takes new connections, runs the program on disk and has room for more, every service of the site runs and none has failed, the API answers without a burst of errors, and no planned work has been marked for too long. The earlier email named what had failed; this one says it is over. Nothing needs doing, unless its cause is still to be understood.',
      commandIntro: 'To read what the watch saw (read-only, as root on the server):',
      command: `journalctl -u ${HEALTH_WATCH_UNIT} --since -1day -o cat --no-pager`,
      lookAt: HEALTH_WATCH_UNIT, journal: HEALTH_WATCH_UNIT
    };
  },
  'health-update': () => ({
    subject: 'Preview: a newer version of the database\'s program waits (DBUPDATE)',
    lead: 'A newer version of the database\'s program is available; the lines below name each held package with its installed and its new version. The daily automatic upgrade leaves them alone, because installing them while the database runs makes every new connection fail until the database restarts. They may carry security fixes: install them at a quiet hour with DBUPDATE, which stops the site for a few minutes and brings it back in order. You get this email once for each new set of versions.',
    commandIntro: DATABASE_INTRO,
    command: 'DBUPDATE_LOOK, then DBUPDATE as a detached run, on your yes',
    lookAt: HEALTH_WATCH_UNIT, journal: HEALTH_WATCH_UNIT
  })
});

class AlertRefusal extends Error { constructor(code, fields) { super(code); this.code = code; if (fields) this.fields = fields; } }
const refuse = (code, fields) => { throw new AlertRefusal(code, fields); };
const octal = mode => `0${(mode & 0o777).toString(8).padStart(3, '0')}`;

/**
 * The alert's own owner list (README install step 2): {"version":1,"ownerSha256":["<hex>"]}, exactly
 * one lowercase hex SHA-256 fingerprint of the exact owner address bytes (alerts go to one primary
 * owner inbox). Nothing else is accepted: no other key, no duplicate key, no other version, no
 * second fingerprint.
 */
export const OWNER_LIST_VERSION = 1;
const DIGEST = /^[0-9a-f]{64}$/;
const OWNER_LIST_MAX_BYTES = 1024;
export function ownerDigestsFromList(value) {
  exactKeys(value, ['version', 'ownerSha256']);
  const list = value.ownerSha256;
  if (value.version !== OWNER_LIST_VERSION || !Array.isArray(list) || list.length !== 1
    || typeof list[0] !== 'string' || !DIGEST.test(list[0])) refuse('OWNER_ALERT_LIST_UNAVAILABLE');
  return new Set(list);
}

/**
 * The owner fingerprints the alert may mail. Server data, never source: only in the root-only file
 * LAYOUT.ownerAlertDigestsPath. Read through the custody reader (no-follow regular file, one link,
 * owner root:root, mode 0600 or 0400, at most 1 KiB, unchanged while read, its folder root-owned and
 * not group/other-writable, reached without any link). Anything else: no mail.
 */
export async function loadOwnerDigests({ layout = LAYOUT } = {}) {
  const path = layout.ownerAlertDigestsPath;
  try {
    return await withPrivateBytes(path, { root: dirname(path), uid: layout.ownerUid ?? 0, gid: layout.ownerGid ?? 0, mode: [0o600, 0o400], maxBytes: OWNER_LIST_MAX_BYTES },
      raw => ownerDigestsFromList(strictJson(raw)));
  } catch { return refuse('OWNER_ALERT_LIST_UNAVAILABLE'); }
}

/** Exactly one address on one line (an optional final newline), nothing else. */
export function parseRecipientAddress(raw) {
  let text;
  try { text = new TextDecoder('utf8', { fatal: true }).decode(raw); } catch { refuse('RECIPIENT_REFUSED'); }
  const address = text.endsWith('\n') ? text.slice(0, -1) : text;
  if (address.length > 254 || !ADDRESS.test(address)) refuse('RECIPIENT_REFUSED');
  return address;
}

// A secret-bearing key: password, DB_PASSWORD, PGPASSWORD, client_secret, access_token,
// NETOPIA_API_KEY, x-api-key, sessionId, ... (any [A-Za-z0-9_] around the core word). The
// separator also covers JSON ("key":"value", "key" : "value").
const SECRET_WORD = String.raw`(?:password|passwd|pwd|secret|token|api[_-]?key|authorization|cookie|session|dsn)`;
const SECRET_KEY = String.raw`[A-Za-z0-9_]*${SECRET_WORD}[A-Za-z0-9_]*`;
// A whole value: a double-quoted string with backslash escapes, a single-quoted string, or a bare
// word up to a space, quote, comma, semicolon, ampersand or closing brace. A quoted value cut
// before its closing quote runs to the end of the line, so no part of it is ever shown.
const QUOTED = String.raw`"(?:[^"\\]|\\[\s\S])*(?:"|\\?$)|'[^']*(?:'|$)`;
const VALUE = String.raw`${QUOTED}|(?!\[REDACTED\])[^\s"',;&}]+`;
/** The value blanked; a quoted value keeps its quotes. */
const blank = value => {
  const quote = value[0] === '"' || value[0] === "'" ? value[0] : '';
  return quote ? `${quote}[REDACTED]${value.length > 1 && value.endsWith(quote) ? quote : ''}` : '[REDACTED]';
};
// Credentials inside URLs: scheme://user:password@host, scheme://token@host, also with spaces or
// an @ in the password (up to the last @ before the first slash).
const URL_USERINFO = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^/]*@/gi;
const RULES = [
  [URL_USERINFO, '$1[REDACTED]@'],
  // Whole header-style values (they may contain spaces).
  [/(?<![A-Za-z0-9_-])(proxy-authorization|authorization|set-cookie|cookie)(\s*[=:]\s*)(?!")(.*)$/gi, '$1$2[REDACTED]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, '$1 [REDACTED]'],
  // key=value, key: value, "key": "value", key='value'.
  [new RegExp(String.raw`(?<![A-Za-z0-9_])(${SECRET_KEY})("?\s*[=:]\s*)(${VALUE})`, 'gi'), (_, key, separator, value) => `${key}${separator}${blank(value)}`],
  // Flags with a plain space: --password value, -password value, --db-password 'value'.
  [new RegExp(String.raw`(?<![A-Za-z0-9_-])(--?[A-Za-z0-9_-]*${SECRET_WORD}[A-Za-z0-9_-]*)(\s+)(${VALUE})`, 'gi'), (_, flag, space, value) => `${flag}${space}${blank(value)}`],
  // -p value (mysql style). Kept readable when the value is a number (psql/pg_isready -p is the
  // port), a path (mkdir -p) or the next flag.
  [new RegExp(String.raw`(?<![A-Za-z0-9_-])(-p)(\s+)(${VALUE})`, 'g'), (match, flag, space, value) => (/^(?:\d+|[/-][\s\S]*)$/.test(value) ? match : `${flag}${space}${blank(value)}`)],
  // SQL: ALTER/CREATE ROLE ... PASSWORD 'literal'.
  [new RegExp(String.raw`(?<![A-Za-z0-9_])(password)(\s+)(${QUOTED})`, 'gi'), (_, word, space, value) => `${word}${space}${blank(value)}`],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '[EMAIL]'],
  [/\b(?!127\.)(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP]'],
  // Long hex, also right after an underscore or dash (where \b does not see a boundary).
  [/(?<![A-Za-z0-9])[a-fA-F0-9]{32,}(?![A-Za-z0-9])/g, '[HEX]'],
  // Random-looking blobs (base64, base64url, tokens): 32+ characters that mix upper case, lower
  // case and digits, or end in base64 padding. Names, paths and codes do not.
  [/(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/_-]{32,}(={1,2}(?![A-Za-z0-9+/=_-])|(?![A-Za-z0-9+/=_-]))/g,
    match => (match.endsWith('=') || (/[A-Z]/.test(match) && /[a-z]/.test(match) && /[0-9]/.test(match)) ? '[TOKEN]' : match)]
];
/** Only this much of a line is ever examined; the email shows at most 300 characters of it anyway. */
const MAX_EXAMINED = 2048;
const stripControl = text => text.replace(/[\u0000-\u001f\u007f]/g, '');
/** %XX runs decoded (so URL-encoded JSON is seen); a malformed run decodes only its ASCII escapes. */
const percentDecode = text => text.replace(/(?:%[0-9A-Fa-f]{2})+/g, run => {
  try { return decodeURIComponent(run); } catch { return run.replace(/%([0-7][0-9A-Fa-f])/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))); }
});
/** Blank anything secret-looking, drop control bytes, keep each line short. */
export function redactLine(line) {
  let text = String(line);
  if (text.length > MAX_EXAMINED) {
    const cutsToken = !/\s/.test(text[MAX_EXAMINED]);
    text = text.slice(0, MAX_EXAMINED);
    // Never keep the start of a token cut at the limit: drop it back to the last whitespace.
    if (cutsToken) { let end = text.length; while (end > 0 && !/\s/.test(text[end - 1])) end--; text = text.slice(0, Math.max(0, end - 1)); }
  }
  // Userinfo first on the raw text: decoding could turn an encoded / or @ in a password into a delimiter.
  text = stripControl(percentDecode(stripControl(text).replace(URL_USERINFO, '$1[REDACTED]@')));
  for (const [pattern, replacement] of RULES) text = text.replace(pattern, replacement);
  return text.slice(0, 300);
}

const STATE_KEYS = { Result: 'result', NRestarts: 'nRestarts', ActiveState: 'activeState', SubState: 'subState' };
/** `systemctl show` for the four fields that tell "gave up" from "restarting"; argv only, no shell. null when unreadable. */
export async function readUnitState(unit, { layout = LAYOUT, run = runBounded } = {}) {
  const result = await run([layout.systemctl, 'show', unit, '--property=Result,NRestarts,ActiveState,SubState', '--no-pager'], { env: {}, timeoutMs: 5000, maxOutputBytes: 4096 });
  if (result.timedOut || result.overflow || result.error || result.code !== 0) return null;
  const state = {};
  for (const line of result.stdout.toString('utf8').split('\n').filter(Boolean)) {
    const at = line.indexOf('='), key = STATE_KEYS[line.slice(0, at)], value = line.slice(at + 1);
    if (!key || key in state) return null;
    if (key === 'nRestarts') { if (!/^\d{1,6}$/.test(value)) return null; state[key] = Number(value); }
    else if (/^[a-z][a-z-]{0,39}$/.test(value)) state[key] = value;
    else return null;
  }
  return Object.keys(state).length === 4 ? { result: state.result, nRestarts: state.nRestarts, activeState: state.activeState, subState: state.subState } : null;
}

const STILL_COMING_BACK = new Set(['activating', 'active', 'reloading']);
/**
 * gave-up: failed, or the start limit was hit -> always email.
 * restarting: systemd is bringing it back by itself -> no email.
 * unknown: state unreadable or unusual -> email (fail safe).
 */
export function classifyFailure(state) {
  if (!state) return { kind: 'unknown', send: true, restarts: null };
  const { result, nRestarts: restarts } = state;
  if (result === 'start-limit-hit' || state.activeState === 'failed') return { kind: 'gave-up', send: true, restarts, result };
  if (state.subState === 'auto-restart' || STILL_COMING_BACK.has(state.activeState)) {
    return { kind: 'restarting', send: false, restarts };
  }
  return { kind: 'unknown', send: true, restarts, result };
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
function wording(unit, failure) {
  if (failure.kind === 'notice') return { subject: failure.notice.subject, lead: failure.notice.lead };
  if (failure.kind === 'test') return {
    subject: 'Preview: test alert (nothing failed)',
    lead: `This is a test of the preview failure email, sent by hand with alert.mjs --test (unit name ${unit} is a placeholder). Nothing failed.`
  };
  if (failure.kind === 'gave-up') {
    const why = failure.result === 'start-limit-hit' ? 'start limit reached' : `result: ${failure.result}`;
    return failure.restarts > 0
      ? { subject: `Preview: ${unit} gave up after ${plural(failure.restarts, 'restart')}`, lead: `The private preview service ${unit} stopped, and systemd gave up after ${plural(failure.restarts, 'automatic restart')} (${why}).` }
      : { subject: `Preview: ${unit} failed and stayed down`, lead: `The private preview service ${unit} failed and was not restarted automatically (${why}).` };
  }
  return { subject: `Preview: ${unit} failed`, lead: `The private preview service ${unit} failed. Its current state could not be read, so check it on the server.` };
}

function bucharest(at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' })
    .formatToParts(at).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${parts.timeZoneName ?? ''}`.trim();
}

export function composeAlert({ unit, at, lines, from, to, failure = { kind: 'unknown', send: true, restarts: null } }) {
  if (!UNIT.test(unit) || !ADDRESS.test(to) || !ADDRESS.test(from)) refuse('MESSAGE_REFUSED');
  const { subject, lead } = wording(unit, failure);
  const head = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Date: ${at.toUTCString()}`, 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', 'Auto-Submitted: auto-generated'];
  const notice = failure.kind === 'notice' ? failure.notice : null;
  const look = notice ? notice.lookAt : unit;
  const body = [
    lead, '',
    // A gate's notice: the line with the link to the Gates tab of the Team page.
    ...(notice?.page ? [notice.page, ''] : []),
    ...(notice ? [notice.commandIntro ?? 'The one command (as root on the server):', `  ${notice.command}`, ''] : []),
    `Unit: ${unit}`, `Time (UTC): ${at.toISOString().slice(0, 19).replace('T', ' ')} UTC`, `Time (Bucharest): ${bucharest(at)}`, '',
    'What to look at on the server:', `  systemctl status ${look}`, `  journalctl -u ${look} -n 100`, '',
    ...(notice && lines.length === 0 ? [] : [`Last ${lines.length} journal lines (anything secret-looking replaced):`, ...lines.map(line => `  ${line}`), '']),
    notice ? 'You get at most one email per notice every 30 minutes.' : 'You get at most one email per unit every 30 minutes.'
  ];
  return Buffer.from(`${head.join('\r\n')}\r\n\r\n${body.join('\r\n')}\r\n`, 'utf8');
}

export function shouldSend(lastSentAt, now) { return lastSentAt === null || !(now - lastSentAt < ALERT_WINDOW_MS); }

const stateFolder = layout => join(layout.stateDir, 'alert-state');
const statePath = (layout, unit) => join(stateFolder(layout), `${unit.replace(/[^A-Za-z0-9._@-]/g, '_')}.json`);
async function readLastSent(layout, unit) {
  const path = statePath(layout, unit);
  if (!await lstat(path).then(() => true, () => false)) return null;
  try {
    return await withPrivateBytes(path, { root: stateFolder(layout), uid: layout.ownerUid ?? 0, mode: 0o600, maxBytes: 1024 }, raw => {
      const value = strictJson(raw);
      return value?.unit === unit && Number.isSafeInteger(value.lastSentAt) ? value.lastSentAt : null;
    });
  } catch { return null; }
}
async function recordSent(layout, unit, at) {
  const uid = layout.ownerUid ?? 0;
  await ensureDirectory(layout.stateDir, { mode: 0o700, uid });
  await ensureDirectory(stateFolder(layout), { mode: 0o700, uid });
  await atomicWrite(statePath(layout, unit), Buffer.from(JSON.stringify({ unit, lastSentAt: at })), { mode: 0o600, uid, gid: layout.ownerGid ?? 0 });
}

/**
 * sendmail -t: recipients come from the To: header, so no address appears in any process list.
 * -odi: deliver (or queue) before exiting, never in a forked background process: runBounded
 * kills the whole process group once sendmail exits, which would cut a background delivery.
 */
export async function submitMail(message, { layout = LAYOUT, run = runBounded } = {}) {
  const result = await run([layout.sendmail, '-t', '-i', '-odi', '-f', layout.mailFrom], { env: { PATH: '/usr/sbin:/usr/bin:/bin' }, stdin: message, timeoutMs: 15000, maxOutputBytes: 4096 });
  if (result.timedOut || result.overflow || result.error || result.code !== 0) {
    throw Object.assign(new Error('MAIL_FAILED'), { mail: { exitCode: Number.isInteger(result.code) ? result.code : null, signal: typeof result.signal === 'string' ? result.signal : null, timedOut: result.timedOut === true } });
  }
}

/** Checked before the custody read so a wrong mode (an editor that saves by rename) is named in the journal. */
async function checkRecipientMode(layout) {
  const stat = await lstat(layout.alertRecipientPath).catch(() => refuse('RECIPIENT_REFUSED'));
  if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== (layout.ownerUid ?? 0) || stat.gid !== (layout.ownerGid ?? 0) || (stat.mode & 0o777) !== 0o600) {
    refuse('RECIPIENT_FILE_MODE_REFUSED', { mode: octal(stat.mode) });
  }
}

/** The one address in the root-only alert-recipient file (README install step 2), read with full custody. */
async function readRecipientAddress(layout) {
  await checkRecipientMode(layout);
  return withPrivateBytes(layout.alertRecipientPath, { root: dirname(layout.alertRecipientPath), uid: layout.ownerUid ?? 0, gid: layout.ownerGid ?? 0, mode: 0o600, maxBytes: 512 }, parseRecipientAddress)
    .catch(() => refuse('RECIPIENT_REFUSED'));
}

export async function readJournalTail(unit, { layout = LAYOUT, run = runBounded } = {}) {
  const result = await run([layout.journalctl, '-u', unit, '-n', '20', '--no-pager', '-o', 'short-iso', '-q'], { env: {}, timeoutMs: 5000, maxOutputBytes: 65536 });
  if (result.timedOut || result.error || result.code !== 0) return ['(journal not readable)'];
  return result.stdout.toString('utf8').split('\n').filter(Boolean).slice(-20);
}

export const TEST_UNIT = 'debateai-preview-alert-test.service';
/** `--unit <unit>` (systemd), `--notice <kind>-<code>` (gate watchers), `--test` (README test send) or `--install-owner-list` (README step 2); anything else is null. */
export function parseAlertArgs(argv) {
  if (argv.length === 1 && argv[0] === '--test') return { unit: TEST_UNIT, test: true };
  if (argv.length === 1 && argv[0] === '--install-owner-list') return { installOwnerList: true };
  if (argv.length === 2 && argv[0] === '--notice') {
    const notice = parseNotice(argv[1]);
    return notice ? { unit: notice.unit, test: false, notice } : null;
  }
  if (argv.length === 2 && argv[0] === '--unit' && typeof argv[1] === 'string') return { unit: argv[1], test: false };
  return null;
}

/**
 * A notice of the Amazon Bedrock gate, which the tools no longer know (the gate is taken off the server). Until the owner
 * stops its units its halt watcher and address check may still start a notice; it is not mailed, and this names why.
 */
const REMOVED_GATE_NOTICE = /^bedrock-(halted|addresses|unbilled|booked|undelivered|reminder|reopened)-[a-z0-9_]{1,64}$/;

/**
 * The command line's outcome when there is nothing to run: null when the arguments name something to run. Root on Linux
 * with a notice of the removed Amazon gate gets NOTICE_OF_A_REMOVED_GATE; every other case prints ACTOR_REFUSED, as
 * before. Nothing is mailed and the unit does not fail either way.
 */
export function alertCommandRefusal(argv, actor) {
  const args = parseAlertArgs(argv);
  if (actor && args) return null;
  const removed = actor && argv.length === 2 && argv[0] === '--notice' && REMOVED_GATE_NOTICE.test(argv[1]);
  return { event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', unit: null, reason: removed ? 'NOTICE_OF_A_REMOVED_GATE' : 'ACTOR_REFUSED' };
}

export async function runAlert({ unit, layout = LAYOUT, deps = {}, test = false, notice = null, notes = [] }) {
  const log = deps.log ?? (event => logLine(process.stdout, event));
  const now = deps.now ?? Date.now;
  const done = event => { log(event); return event; };
  try {
    if (typeof unit !== 'string' || !UNIT.test(unit)) refuse('UNIT_REFUSED');
    if (notice !== null && (parseNotice(`${notice.kind}-${notice.code}`)?.unit !== unit)) refuse('NOTICE_REFUSED');
    // Notes are fixed sentences, and only a runner notice carries them.
    if (!Array.isArray(notes) || notes.some(note => !Object.hasOwn(RUNNER_NOTES, note)) || (notes.length > 0 && !notice?.kind?.startsWith('runner-'))) refuse('NOTICE_REFUSED');
    const failure = notice !== null ? { kind: 'notice', send: true, restarts: null, notice: (NOTICES[notice.kind] ?? ANTHROPIC_NOTICES[notice.kind] ?? PERPLEXITY_NOTICES[notice.kind] ?? NANOGPT_NOTICES[notice.kind] ?? OPENAI_NOTICES[notice.kind] ?? REMINDER_NOTICES[notice.kind] ?? RELEASE_NOTICES[notice.kind] ?? RUNNER_NOTICES[notice.kind] ?? HEALTH_NOTICES[notice.kind])(notice.code, notes) }
      : test ? { kind: 'test', send: true, restarts: null }
      : classifyFailure(await Promise.resolve().then(() => (deps.readUnitState ?? (name => readUnitState(name, { layout })))(unit)).catch(() => null));
    if (!failure.send) return done({ event: 'PREVIEW_LIFECYCLE_ALERT_SKIPPED', unit, state: failure.kind, restarts: failure.restarts });
    const at = now();
    const lastSentAt = await readLastSent(layout, unit);
    if (!shouldSend(lastSentAt, at)) return done({ event: 'PREVIEW_LIFECYCLE_ALERT_SUPPRESSED', unit, lastSentAt: new Date(lastSentAt).toISOString() });
    const owners = await loadOwnerDigests({ layout });
    const to = await readRecipientAddress(layout);
    if (!owners.has(sha256(to))) refuse('RECIPIENT_REFUSED');
    // A notice reads only its fixed source unit's journal (the address check), or none (a halt:
    // the gate's own lines carry per-call amounts, which a notice never mails).
    const journalUnit = failure.kind === 'notice' ? failure.notice.journal : unit;
    const lines = journalUnit === null ? [] : (await (deps.readJournal ?? (name => readJournalTail(name, { layout })))(journalUnit)).map(redactLine);
    const message = composeAlert({ unit, at: new Date(at), lines, from: layout.mailFrom, to, failure });
    try { await (deps.sendmail ?? (bytes => submitMail(bytes, { layout })))(message); } catch (error) {
      // Its own event: "the email did not go out" must stand out from every refusal before it.
      return done({ event: 'PREVIEW_LIFECYCLE_ALERT_MAIL_FAILED', unit, reason: 'MAIL_FAILED', exitCode: error?.mail?.exitCode ?? null, signal: error?.mail?.signal ?? null, timedOut: error?.mail?.timedOut ?? false });
    }
    await recordSent(layout, unit, at).catch(() => undefined);
    return done({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit });
  } catch (error) {
    return done({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', unit: typeof unit === 'string' && UNIT.test(unit) ? unit : null, reason: error instanceof AlertRefusal ? error.code : 'UNEXPECTED', ...(error instanceof AlertRefusal && error.fields ? error.fields : {}) });
  }
}

/**
 * Same folder as the target; written fully, synced, then hard-linked into place. link() never
 * replaces an existing name (EEXIST), so a list someone else created in the meantime is never
 * overwritten, and a reader sees no file or the whole file, never a partial one.
 */
async function createExclusive(path, bytes, { mode, uid, gid }, { linkFile = link, unlinkFile = unlink } = {}) {
  const folder = dirname(path);
  await protectedPath(path, { root: folder, uid }).catch(() => refuse('OWNER_ALERT_LIST_WRITE_REFUSED'));
  const temporary = join(folder, `.${basename(path)}.${randomBytes(8).toString('hex')}.tmp`);
  let handle, created = false, linking = false, linked = false;
  try {
    handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
    created = true;
    await handle.chown(uid, gid);
    await handle.chmod(mode);
    for (let offset = 0; offset < bytes.length;) offset += (await handle.write(bytes, offset)).bytesWritten;
    await handle.sync();
    await handle.close(); handle = undefined;
    linking = true;
    await linkFile(temporary, path);
    linking = false; linked = true;
    await unlinkFile(temporary); created = false;
    const directory = await open(folder, constants.O_RDONLY);
    try { await directory.sync(); } catch { /* Some platforms refuse fsync on a directory; link and unlink are already atomic. */ } finally { await directory.close(); }
  } catch (error) {
    if (error instanceof AlertRefusal) throw error;
    // Once linked, the list exists: say so, so the owner never reads "nothing was written".
    if (linked) refuse('OWNER_ALERT_LIST_INSTALLED_CLEANUP_FAILED');
    refuse(linking && error?.code === 'EEXIST' ? 'OWNER_ALERT_LIST_EXISTS' : 'OWNER_ALERT_LIST_WRITE_REFUSED');
  } finally {
    await handle?.close().catch(() => undefined);
    if (created) await unlinkFile(temporary).catch(() => undefined);
  }
}

/**
 * `alert.mjs --install-owner-list` (root, README install step 2): builds the owner list ON THE
 * SERVER from the address already typed into alert-recipient, so the address is typed once and
 * never appears in a command, and its fingerprint is never shown. Prints exactly one line: a fixed
 * code plus the file's mode, or a fixed failure reason. Never the address, never the fingerprint.
 * - list missing: create it root:root 0600 with this one fingerprint.
 * - list present, valid, already holding this fingerprint: nothing to do (ALREADY_INSTALLED).
 * - list present but different or broken: refuse; replacing an owner list is a deliberate
 *   `rm` by the owner first, never a side effect of this command.
 */
export async function installOwnerList({ layout = LAYOUT, deps = {} } = {}) {
  const log = deps.log ?? (event => logLine(process.stdout, event));
  const done = event => { log(event); return event; };
  try {
    const uid = layout.ownerUid ?? 0, gid = layout.ownerGid ?? 0, path = layout.ownerAlertDigestsPath;
    const fingerprint = sha256(await readRecipientAddress(layout));
    const existing = await lstat(path).catch(error => (error?.code === 'ENOENT' ? null : refuse('OWNER_ALERT_LIST_WRITE_REFUSED')));
    if (existing) {
      if (!(await loadOwnerDigests({ layout })).has(fingerprint)) refuse('OWNER_ALERT_LIST_EXISTS');
      return done({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_ALREADY_INSTALLED', mode: octal(existing.mode) });
    }
    const bytes = Buffer.from(`${JSON.stringify({ version: OWNER_LIST_VERSION, ownerSha256: [fingerprint] })}\n`, 'utf8');
    try { await createExclusive(path, bytes, { mode: 0o600, uid, gid }, { linkFile: deps.link, unlinkFile: deps.unlink }); } finally { bytes.fill(0); }
    // Read back exactly as the alert reads it: the list must pass custody and hold this fingerprint.
    const written = await loadOwnerDigests({ layout }).catch(() => refuse('OWNER_ALERT_LIST_INSTALLED_CLEANUP_FAILED'));
    if (!written.has(fingerprint)) refuse('OWNER_ALERT_LIST_INSTALLED_CLEANUP_FAILED');
    return done({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_INSTALLED', mode: octal((await lstat(path)).mode) });
  } catch (error) {
    return done({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED', reason: error instanceof AlertRefusal ? error.code : 'UNEXPECTED', ...(error instanceof AlertRefusal && error.fields ? error.fields : {}) });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseAlertArgs(process.argv.slice(2));
  const actor = process.platform === 'linux' && process.getuid?.() === 0;
  if (args?.installOwnerList) {
    // The owner runs this by hand: a failure exits non-zero so it cannot be missed.
    const event = actor ? await installOwnerList() : (logLine(process.stdout, { event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED', reason: 'ACTOR_REFUSED' }), { event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED' });
    if (event.event === 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED') process.exitCode = 1;
  } else if (!actor || !args) logLine(process.stdout, alertCommandRefusal(process.argv.slice(2), actor));
  else await runAlert(args);
  // Quiet by design: the alert unit itself never fails and never triggers another alert.
}
