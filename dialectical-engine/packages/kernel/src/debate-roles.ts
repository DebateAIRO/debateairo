import { readWithBackupCheckerKey } from "./backup-checker-key.js";

/**
 * Model-scorecard design (docs/superpowers/specs/2026-09-26-model-scorecard-and-picker-design.md):
 * the shared vocabulary. The kernel is the one minting home for a value vocabulary several
 * packages share (ADR-0024 §Decision 3): the scorecard package, the contract, the providers'
 * call records, the runner's seats and migration 0090's CHECK all import these.
 *
 * The seven DEBATE jobs are named DEBATE_ROLES, not MODEL_ROLES: @debateai/providers already
 * exports MODEL_ROLES, the six gateway roles on ProviderCallRequest.role — a different list,
 * which stays as it is.
 */
export const DEBATE_ROLES = [
  "POSITION",
  "SUPPORT_ATTACK",
  "CROSS_EXCHANGE",
  "JUDGE",
  "REVIEWER",
  "ANSWER_WRITER",
  "ANSWER_CHECKER"
] as const;
export type DebateRole = typeof DEBATE_ROLES[number];

export function isDebateRole(value: unknown): value is DebateRole {
  return typeof value === "string" && (DEBATE_ROLES as readonly string[]).includes(value);
}

/**
 * Owner ruling R7: a target that cannot set a thinking level declares none, and a candidate on
 * it carries this level — "the vendor's default", never a guessed level name.
 */
export const THINKING_LEVEL_DEFAULT_ONLY = "DEFAULT_ONLY" as const;

/**
 * Owner ruling R2: the asker's model strength. Its own axis — not the expansion bound, not the
 * composition budget tier, not the risk tier. Ordered cheapest first, so one step down is one
 * index lower.
 */
export const MODEL_STRENGTHS = ["ECONOMY", "BALANCED", "BEST"] as const;
export type ModelStrength = typeof MODEL_STRENGTHS[number];

/**
 * Task P4's seat-aware keys end in this suffix; the role never depends on it. Exported so the kernel's other key readers
 * (length-guidance.ts) strip the same suffix; serve's `seatBaseCallSiteKey` builds and reads the marker itself.
 */
export const SEAT_SUFFIX = /:seat:(?:main|runnerUp)$/u;
/**
 * Engine redesign R2 (spec 2026-10-15 §4.9): a comparing judge (`VERDICT:judge:<1-5>`) and a point investigation
 * (`VERDICT:investigate:<1-8>`; the kernel's engine.ts mints both; V4 start step, Task 54e: up to one investigation per stored
 * path on a paid path debate). Exact keys, so any other `VERDICT:` text stays no role. Read on the key without its seat suffix;
 * the one definition length-guidance.ts also reads.
 */
export const COMPARING_JUDGE_KEY = /^VERDICT:judge:[1-5]$/u;
export const POINT_INVESTIGATION_KEY = /^VERDICT:investigate:[1-8]$/u;

/**
 * The role of a call, read from its call_site_key (the only source for LEGACY rows written before
 * migration 0090 gave the role its own column). The key builders live in apps/runner/src/index.ts,
 * packages/serve/src/synthesis.ts and packages/kernel/src/engine.ts (the comparing judges' and the
 * point investigations' keys); tests/unit/debate-roles.test.ts lists every shape they build.
 * Anything else — the STOPPING row, lifecycle values, the dormant evaluator lane — is not a debate
 * call and reads as null. The two exact VERDICT patterns are tested first (anchored at `VERDICT:`,
 * they can never match a PANEL key); then PANEL, before the JUDGE prefixes, because a panel key
 * embeds its author's key.
 */
export function debateRoleFromCallSiteKey(key: string): DebateRole | null {
  // A backup checker's key reads as its first checker's: the answer checker's backup is an answer checker; nothing else has one.
  return readWithBackupCheckerKey(key, debateRoleOfKey, (role) => role === "ANSWER_CHECKER");
}

function debateRoleOfKey(key: string): DebateRole | null {
  const base = key.replace(SEAT_SUFFIX, "");
  // A comparing judge is a JUDGE; an investigation stands in for the review its point lacked, so it is a REVIEWER.
  // No new role: migration 0090's role CHECK is untouched.
  if (COMPARING_JUDGE_KEY.test(base)) return "JUDGE";
  if (POINT_INVESTIGATION_KEY.test(base)) return "REVIEWER";
  if (base.startsWith("PANEL:")) return "JUDGE";
  if (base === "JUDGE" || base.startsWith("JUDGE:root:")) return "POSITION";
  if (base.startsWith("JUDGE:defender:") || base.startsWith("JUDGE:critic:")) return "SUPPORT_ATTACK";
  if (base.startsWith("JUDGE:cross-root:")) return "CROSS_EXCHANGE";
  if (base.startsWith("JUDGE:review:")) return "REVIEWER";
  if (base.startsWith("COMPOSER:SYNTHESIZER:")) return "ANSWER_WRITER";
  if (base.startsWith("POST_COMPOSE_R9:EVALUATOR:")) return "ANSWER_CHECKER";
  // The end game's attackers (packages/story END_GAME_ATTACK_PREFIX) check the answer: the checker's size, thinking level and final-seat rules.
  if (base.startsWith("ENDGAME:ATTACK:")) return "ANSWER_CHECKER";
  // One thing the debate left open, argued by two plain calls (packages/story leftover.ts): each the size of a point for or against.
  if (base.startsWith("LEFTOVER:ATTACK:") || base.startsWith("LEFTOVER:REPLY:")) return "SUPPORT_ATTACK";
  return null;
}
