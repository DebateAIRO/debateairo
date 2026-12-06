import type { GateCounts, GateName, GateReopenRefusal } from "@debateai/contract";
import { t, tPlural, type MessageCatalog } from "../../lib/i18n/translate.js";

/*
 * The words of the Owner's "Gates" tab: each halt reason the gate can write, with what it means and what to check first;
 * each refusal of a re-open; and today's counts as sentences. The words themselves live in the staff catalogue.
 */
const K = "staff.gates";

/** Every halt reason the gate writes (packages/providers/ops/preview_budget_authority.py), each with its own two sentences. */
export const GATE_HALT_REASONS: readonly string[] = Object.freeze([
  "provider_unreachable", "provider_no_credit", "operator_stop", "refused_or_lost_calls_limit",
  "uncertain_charge", "charge_overrun", "provider_error_or_model_identity", "provider_key_refused", "vendor_cost_unreported",
  "ipc_or_delivery_failure", "settlement_failure", "settlement_state_invalid", "uncertain_entry_unrecorded",
  "interrupted_probe", "interrupted_call_uncertain", "interrupted_after_settlement", "open_window_expired"
]);
const KNOWN = new Set(GATE_HALT_REASONS);

/** What the halt means, in a plain sentence; a reason this page does not know says so and names the gate's code. */
export function haltWhy(catalog: MessageCatalog, reason: string): string {
  return KNOWN.has(reason) ? t(catalog, `${K}.halt.${reason}.why`) : t(catalog, `${K}.halt.other.why`, { reason });
}
/** What to look at before the gate is opened again. */
export function haltCheck(catalog: MessageCatalog, reason: string): string {
  return KNOWN.has(reason) ? t(catalog, `${K}.halt.${reason}.check`) : t(catalog, `${K}.halt.other.check`);
}

/** Why a re-open from the page is refused, in a plain sentence; null (the gate gave no code) is the general one. */
export function refusalLine(catalog: MessageCatalog, refusal: GateReopenRefusal | null, dayLimit: number): string {
  return refusal === null ? t(catalog, `${K}.refusal.other`) : t(catalog, `${K}.refusal.${refusal}`, { limit: dayLimit });
}

/** A gate's name as the page shows it. */
export const gateName = (catalog: MessageCatalog, gate: GateName): string => t(catalog, `${K}.name.${gate}`);

/**
 * Today's counts in words, in this order. The calls are always said; any other count only when it is above 0. The count of
 * the day's limit (max_paid_posts_per_day) is said inside the calls' sentence and never on its own.
 */
const COUNT_LINES: readonly (Exclude<keyof GateCounts, "today_posts" | "max_paid_posts_per_day">)[] = Object.freeze([
  "in_flight", "today_booked_max", "today_refused_or_lost", "today_unbilled_releases", "today_uncertain", "today_undelivered",
  "undelivered_streak", "today_vendor_cost_unreported", "vendor_cost_unreported_streak", "unsent_streak"
]);
export function countLines(catalog: MessageCatalog, locale: string, counts: GateCounts): readonly (readonly [string, string])[] {
  const lines: (readonly [string, string])[] = [["today_posts", tPlural(catalog, `${K}.count.today_posts`, counts.today_posts, locale, { max: counts.max_paid_posts_per_day })]];
  for (const name of COUNT_LINES) {
    if (counts[name] > 0) lines.push([name, tPlural(catalog, `${K}.count.${name}`, counts[name], locale)]);
  }
  return lines;
}
