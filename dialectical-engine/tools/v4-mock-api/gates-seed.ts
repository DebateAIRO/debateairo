/**
 * The Owner's "Gates" tab on the Team page (/admin/team?tab=gates): five example spending gates, one for each gate the
 * site can have. Practice data: the models, counts and server paths are made up, and no amount of money is anywhere (the gates'
 * answers carry none).
 *
 *   DeepInfra       on, with a few calls today.
 *   Anthropic       stopped because five calls never reached the vendor; the page may re-open it ("Re-open this gate").
 *   Perplexity      stopped because a call cost more than was set aside: money may be in doubt, so no button, only root's command.
 *   NanoGPT         stopped because the prepaid credit ran out; the page already re-opened it three times today, so no button.
 *   OpenAI          did not answer (a gate not installed yet, or its service down).
 *
 * A re-open is a change, so the mock refuses it (403), as it refuses every change on the Team page.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const at = (back: number) => new Date(Date.now() - back).toISOString();
const until = (ahead: number) => new Date(Date.now() + ahead).toISOString();
const today = () => new Date().toISOString().slice(0, 10);
const counts = (changes: Partial<Record<string, number>> = {}) => ({
  today_posts: 0, max_paid_posts_per_day: 400, today_booked_max: 0, today_unbilled_releases: 0, today_uncertain: 0, today_refused_or_lost: 0,
  today_undelivered: 0, undelivered_streak: 0, today_vendor_cost_unreported: 0, vendor_cost_unreported_streak: 0, unsent_streak: 0, in_flight: 0,
  ...changes
});
const command = (gate: string) => `/usr/bin/python3 -I /opt/example/preview_budget_authority.py activate --private /var/lib/example/provider-${gate}-authority --go /etc/example/provider-${gate}-go.json`;
const reopen = (changes: Record<string, unknown> = {}) => ({ offered: true, allowed_now: false, refusal: "REOPEN_NOT_HALTED", used_today: 0, day_limit: 3, ...changes });
const noEntry = { halt_entry: null };

/** The five rows, in the tab's order. */
export function gatesPage() {
  return {
    gates: [
      {
        gate: "deepinfra", reachable: true, state: "active", reason: null, halted_at: null, activated_at: at(6 * DAY), open_until_utc: until(25 * DAY),
        window_open: true, today: today(), enabled_models: ["example/model-one", "example/model-two"], counts: counts({ today_posts: 37, in_flight: 2, today_unbilled_releases: 1 }),
        halts: [{ reason: "provider_unreachable", at: at(9 * DAY), entry_id: null }], halts_total: 1, ...noEntry, reopen: reopen(),
        reopens: [{ at: at(9 * DAY - HOUR), reason: "provider_unreachable" }], server_command: command("deepinfra")
      },
      {
        gate: "anthropic", reachable: true, state: "halted", reason: "provider_unreachable", halted_at: at(40 * MINUTE), activated_at: at(3 * DAY),
        open_until_utc: until(28 * DAY), window_open: false, today: today(), enabled_models: ["example-small-model"],
        counts: counts({ today_posts: 12, unsent_streak: 5 }),
        halts: [{ reason: "provider_unreachable", at: at(40 * MINUTE), entry_id: null }], halts_total: 1, ...noEntry,
        reopen: reopen({ allowed_now: true, refusal: null }), reopens: [], server_command: command("anthropic")
      },
      {
        gate: "perplexity", reachable: true, state: "halted", reason: "charge_overrun", halted_at: at(2 * HOUR), activated_at: at(10 * DAY),
        open_until_utc: until(21 * DAY), window_open: false, today: today(), enabled_models: ["example-search"],
        counts: counts({ today_posts: 5, today_booked_max: 1 }),
        halts: [{ reason: "charge_overrun", at: at(2 * HOUR), entry_id: "example-entry-0001" }, { reason: "operator_stop", at: at(12 * DAY), entry_id: null }], halts_total: 2,
        halt_entry: { model: "example-search", entry_state: "settled", entry_reason: "charge_overrun", http_status: 200, invalid_reason: null, elapsed_seconds: 1.4, reserved_at: at(2 * HOUR + MINUTE) },
        reopen: reopen({ refusal: "REOPEN_REASON_NOT_ALLOWED" }), reopens: [], server_command: command("perplexity")
      },
      {
        gate: "nanogpt", reachable: true, state: "halted", reason: "provider_no_credit", halted_at: at(15 * MINUTE), activated_at: at(2 * DAY),
        open_until_utc: until(29 * DAY), window_open: false, today: today(), enabled_models: ["example-large-model"],
        counts: counts({ today_posts: 9 }),
        halts: [{ reason: "provider_no_credit", at: at(15 * MINUTE), entry_id: "example-entry-0004" }, { reason: "provider_no_credit", at: at(2 * HOUR), entry_id: "example-entry-0003" },
          { reason: "provider_no_credit", at: at(4 * HOUR), entry_id: "example-entry-0002" }, { reason: "provider_no_credit", at: at(6 * HOUR), entry_id: "example-entry-0001" }], halts_total: 4,
        halt_entry: { model: "example-large-model", entry_state: "released_unbilled", entry_reason: "provider_no_credit", http_status: 402, invalid_reason: null, elapsed_seconds: 0.3, reserved_at: at(15 * MINUTE) },
        reopen: reopen({ refusal: "REOPEN_DAY_LIMIT_REACHED", used_today: 3 }),
        reopens: [{ at: at(90 * MINUTE), reason: "provider_no_credit" }, { at: at(3 * HOUR), reason: "provider_no_credit" }, { at: at(5 * HOUR), reason: "provider_no_credit" }],
        server_command: command("nanogpt")
      },
      { gate: "openai", reachable: false }
    ]
  };
}
