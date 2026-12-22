/**
 * Preview practice, mode "debate": the story in the report under the engine row (spec
 * docs/superpowers/specs/2026-10-15-engine-redesign-design.md §7.2 items 7, 8, 11, §14; plan INTERFACE §15.4, R1d rows).
 *
 * Plain words: after the debate, before the throwaway database goes, the practice reads what the story did:
 *  - the engine the run was admitted with (its own receipt's `engine` member: 2; not recorded without one);
 *  - one row per story round: the storyteller's model, whether the checker found the draft misleading (a real problem:
 *    it starts round 2) or had only wording notes (served without a reservation, no second round), and whether the
 *    round revised its own draft (its request carried the earlier draft as the model's own turn);
 *  - one row per backup storyteller (engine 2: the first storyteller could not write round 1 at all): the first
 *    storyteller's model, the signal, the backup's model and the story's outcome;
 *  - the stored stories by outcome (READY, READY_WITH_RESERVATION, FAILED), summed over runs by the owners.
 * Counts and codes only: never a reply's text, never the checker's objection.
 */
import type { Pool } from "pg";
import { parseCostEnvelopeBasis } from "@debateai/budget";
import { decryptContentForRun, readCallPrompt } from "@debateai/db";
import {
  decodeModelJson, isPatchPath, mergePatchReply, structureRepairOriginalKey, type PromptPacket
} from "@debateai/providers";
import type { StoryBackupRecord } from "@debateai/story";
import { practiceIsRevisionPrompt, practiceModelOfRef, replyContentOf } from "./practice-lanes.js";

/** VERDICT_UNREAD (fix round 1): the checker answered through the patch follow-up and its earlier try could not be read. */
export type PracticeStoryRoundOutcome = "SATISFIED" | "WORDING_NOTE_ONLY" | "MISLEADING" | "NOT_SATISFIED" | "NO_DRAFT" | "NO_VERDICT"
  | "VERDICT_UNREAD";
export type PracticeStoryRoundRow = Readonly<{
  model: string; round: number; misleading: boolean | null; wordingNoteOnly: boolean; revisedOwnDraft: boolean;
  outcome: PracticeStoryRoundOutcome;
}>;
export type PracticeStoryBackupRow = Readonly<{ firstModel: string; signal: StoryBackupRecord["signal"]; backupModel: string | null; outcome: string }>;
export type PracticeStoryReadyRate = Readonly<{ ready: number; readyWithReservation: number; failed: number }>;
export type PracticeStoryEngineBlock = Readonly<{
  /** 2: the receipt's `engine` member; null: the receipt has none (graded the older way), the report says "not recorded". */
  engine: 2 | null;
  storyRounds: readonly PracticeStoryRoundRow[];
  storyBackups: readonly PracticeStoryBackupRow[];
  storyReadyRate: PracticeStoryReadyRate;
}>;
/** The checker's accepted verdict as the report reads it; `misleading` null: a v3 checker (it has no such member). */
export type PracticeCheckerVerdict = Readonly<{ satisfied: boolean; misleading: boolean | null }>;
/** A checker verdict accepted through the patch follow-up whose earlier refused try could not be read (fix round 1). */
export type PracticeCheckerVerdictUnread = "UNREAD";
/** What one round did, read from the ledger (pure input of `practiceStoryRoundRows`). */
export type PracticeStoryRoundFacts = Readonly<{
  round: number; model: string; drafted: boolean; revisedOwnDraft: boolean; verdict: PracticeCheckerVerdict | PracticeCheckerVerdictUnread | null;
}>;
/** One story ledger row as the round grouping reads it, in ledger order (pure input of `practiceStoryRoundFactsOf`). */
export type PracticeStoryLedgerRow = Readonly<{
  callSiteKey: string; model: string;
  /** The try's reply was accepted (OK, PARSED, with an artifact). */
  accepted: boolean;
  /** A storyteller try's sent request revised its own draft; null: no recorded prompt, or not read (not the round's first sent try). */
  revisionPrompt: boolean | null;
  /**
   * An accepted checker reply's verdict (a PATCH try's: merged onto the call's earlier refused try, "UNREAD" when that try
   * could not be read); null otherwise.
   */
  verdict: PracticeCheckerVerdict | PracticeCheckerVerdictUnread | null;
}>;

const STORY_ROUND_SITE = /^STORY:(STORYTELLER|CHECKER):([1-9][0-9]*)$/u;


/**
 * The story's rounds from its ledger rows (pre-flight PF-D8.2). A reply Haiku's structure repair rescued stands under
 * `REPAIR:STRUCTURE:<key>` while the round's own try stays FAILED (LG-A contract deviation 7;
 * packages/ledger/src/index.ts structureRepairAnsweredSql): it is read as that round's draft or verdict. The round's model
 * and whether it revised its own draft come only from the round's plain-key rows; a repair row alone builds no round.
 * Every other key is ignored.
 */
export function practiceStoryRoundFactsOf(rows: readonly PracticeStoryLedgerRow[]): readonly PracticeStoryRoundFacts[] {
  const tellers = new Map<number, { model: string; drafted: boolean; revisedOwnDraft: boolean | null }>();
  const checkers = new Map<number, PracticeCheckerVerdict | PracticeCheckerVerdictUnread | null>();
  for (const row of rows) {
    const original = structureRepairOriginalKey(row.callSiteKey);
    const repair = original !== row.callSiteKey;
    const site = STORY_ROUND_SITE.exec(original);
    if (site === null) continue;
    const round = Number(site[2]);
    if (site[1] === "STORYTELLER") {
      const known = tellers.get(round);
      if (known === undefined && repair) continue;
      const teller = known ?? { model: row.model, drafted: false, revisedOwnDraft: null };
      tellers.set(round, teller);
      if (!repair && teller.revisedOwnDraft === null && row.revisionPrompt !== null) teller.revisedOwnDraft = row.revisionPrompt;
      if (row.accepted) teller.drafted = true;
      continue;
    }
    if (!checkers.has(round)) {
      if (repair) continue;
      checkers.set(round, null);
    }
    if (row.accepted && row.verdict !== null) checkers.set(round, row.verdict);
  }
  const rounds = [...new Set([...tellers.keys(), ...checkers.keys()])];
  return Object.freeze(rounds.map((round) => Object.freeze({
    round, model: tellers.get(round)?.model ?? "none", drafted: tellers.get(round)?.drafted ?? false,
    revisedOwnDraft: tellers.get(round)?.revisedOwnDraft ?? false, verdict: checkers.get(round) ?? null
  })));
}

/** An accepted checker reply's `satisfied` and `misleading`; null when it has no boolean `satisfied`. */
export function practiceCheckerVerdictOf(content: string): PracticeCheckerVerdict | null {
  const decoded = decodeModelJson(content);
  if (!decoded.ok || typeof decoded.value !== "object" || decoded.value === null || Array.isArray(decoded.value)) return null;
  const value = decoded.value as Record<string, unknown>;
  if (typeof value.satisfied !== "boolean") return null;
  return Object.freeze({ satisfied: value.satisfied, misleading: typeof value.misleading === "boolean" ? value.misleading : null });
}

/** One story ledger row as the patch's base is chosen from it (the columns `collectPracticeStoryEngine` reads). */
export type PracticePatchBaseRow = Readonly<{
  call_site_key: string; actor_ref: string; reply_form: string | null; raw_artifact_ref: string | null; parse_status: string | null;
}>;

/**
 * The base a PATCH try (at `index`) was merged onto: the same call's (call-site key and AI) latest earlier refused
 * non-PATCH try with an artifact. None (the verdict is then UNREAD) when there is no such try, or when Haiku's structure
 * repair of that key (`REPAIR:STRUCTURE:<key>`) sits between it and the patch: the salvage's follow-up B was then built
 * on the repair's shaped tree, not on that raw reply (Task 22 re-review (a)). Pure.
 */
export function practicePatchBaseOf<Row extends PracticePatchBaseRow>(rows: readonly Row[], index: number): Row | null {
  const patch = rows[index];
  if (patch === undefined) return null;
  const before = rows.slice(0, index);
  const at = before.findLastIndex((row) => row.call_site_key === patch.call_site_key && row.actor_ref === patch.actor_ref
    && row.reply_form !== "PATCH" && row.raw_artifact_ref !== null && row.parse_status !== null && row.parse_status !== "PARSED");
  if (at === -1) return null;
  const repairKey = `REPAIR:STRUCTURE:${patch.call_site_key}`;
  return before.slice(at + 1).some((row) => row.call_site_key === repairKey) ? null : before[at]!;
}

/**
 * Fix round 1: a checker verdict accepted through the PATCH follow-up. Its stored reply is the patch alone (dotted keys,
 * e.g. {"criteria.no_overstatement": true}); the merged verdict is never stored. It is rebuilt as the gateway merged it
 * (`mergePatchReply`, packages/providers/src/patch-follow-up.ts): each dotted key set at its path in the call's earlier
 * refused try, then read with `practiceCheckerVerdictOf`. "UNREAD" when the earlier try is missing or not one object,
 * the patch is not one object or does not fit it, or the merge holds no verdict. Defense in depth (Task 22 re-review (b)):
 * "UNREAD" too when any patch key fails the gateway's own path rule (`isPatchPath`: no `__proto__`, `constructor` or
 * `prototype` segment, whitelisted segments only), so such a key never reaches `mergePatchReply` in the practice process.
 */
export function practicePatchedCheckerVerdictOf(earlier: string | null, patch: string): PracticeCheckerVerdict | PracticeCheckerVerdictUnread {
  if (earlier === null) return "UNREAD";
  const base = decodeModelJson(earlier);
  const asked = decodeModelJson(patch);
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  if (!base.ok || !asked.ok || !isObject(base.value) || !isObject(asked.value)) return "UNREAD";
  if (!Object.keys(asked.value).every((key) => isPatchPath(key))) return "UNREAD";
  try {
    const merged = mergePatchReply(
      Object.freeze({ base: base.value, locator: Object.freeze({ code: "SCHEMA_FAILED", paths: Object.keys(asked.value) }) }), patch, undefined);
    return merged.ok ? practiceCheckerVerdictOf(merged.content) ?? "UNREAD" : "UNREAD";
  } catch {
    // A dotted key whose parent is not in the earlier try: the merge cannot place it.
    return "UNREAD";
  }
}

/**
 * One row per round, in round order. A round without an accepted draft is NO_DRAFT; one without a verdict NO_VERDICT; one
 * whose patched verdict could not be read VERDICT_UNREAD.
 */
export function practiceStoryRoundRows(facts: readonly PracticeStoryRoundFacts[]): readonly PracticeStoryRoundRow[] {
  return Object.freeze([...facts].sort((left, right) => left.round - right.round).map((fact) => {
    const read = fact.drafted ? fact.verdict : null;
    const verdict = read === "UNREAD" ? null : read;
    const outcome: PracticeStoryRoundOutcome = !fact.drafted ? "NO_DRAFT" : read === "UNREAD" ? "VERDICT_UNREAD" : verdict === null ? "NO_VERDICT"
      : verdict.satisfied ? "SATISFIED" : verdict.misleading === true ? "MISLEADING"
        : verdict.misleading === false ? "WORDING_NOTE_ONLY" : "NOT_SATISFIED";
    return Object.freeze({
      model: fact.model, round: fact.round, misleading: verdict === null ? null : verdict.misleading,
      wordingNoteOnly: outcome === "WORDING_NOTE_ONLY", revisedOwnDraft: fact.revisedOwnDraft, outcome
    });
  }));
}

/** The stored story's backup record as one row (none without one); the first storyteller's ref read as its model. */
export function practiceStoryBackupRows(input: Readonly<{ backup: StoryBackupRecord | null; backupModel: string | null; outcome: string | null }>):
  readonly PracticeStoryBackupRow[] {
  if (input.backup === null) return Object.freeze([]);
  return Object.freeze([Object.freeze({ firstModel: practiceModelOfRef(input.backup.firstModel), signal: input.backup.signal,
    backupModel: input.backupModel, outcome: input.outcome ?? "MISSING" })]);
}

/** The stored stories by outcome. */
export function practiceStoryReadyRate(outcomes: readonly string[]): PracticeStoryReadyRate {
  return Object.freeze({
    ready: outcomes.filter((outcome) => outcome === "READY").length,
    readyWithReservation: outcomes.filter((outcome) => outcome === "READY_WITH_RESERVATION").length,
    failed: outcomes.filter((outcome) => outcome === "FAILED").length
  });
}

/** report.md lines: the engine, then counts and codes only. */
export function practiceStoryEngineLines(block: PracticeStoryEngineBlock): readonly string[] {
  const yes = (value: boolean): string => (value ? "yes" : "no");
  const lines = [block.engine === 2 ? "Engine: 2 (the engine row; the story is told with story v4)." : "Engine: not recorded.", ""];
  if (block.storyRounds.length > 0) {
    lines.push("Story rounds (codes only; a wording note is served without a reservation and starts no second round):", "",
      "| model | round | outcome | misleading | wording note only | revised its own draft |", "|---|---|---|---|---|---|");
    for (const row of block.storyRounds) {
      lines.push(`| ${row.model} | ${String(row.round)} | ${row.outcome} | ${row.misleading === null ? "-" : yes(row.misleading)} | `
        + `${yes(row.wordingNoteOnly)} | ${yes(row.revisedOwnDraft)} |`);
    }
    lines.push("");
  }
  if (block.storyBackups.length > 0) {
    lines.push("Story backups (the first storyteller could not write round 1; a storyteller of another maker told the story):", "");
    for (const row of block.storyBackups) lines.push(`- ${row.firstModel} (${row.signal}) -> ${row.backupModel ?? "unknown"}: ${row.outcome}`);
    lines.push("");
  }
  const rate = block.storyReadyRate;
  lines.push(`Story outcomes: READY ${String(rate.ready)}, READY_WITH_RESERVATION ${String(rate.readyWithReservation)}, `
    + `FAILED ${String(rate.failed)}.`, "");
  return Object.freeze(lines);
}

/**
 * Debate mode: read before the throwaway database goes. `story` is the stored story the practice already read
 * (StoryRepository.readForAnswer, which decrypts its sealed content, the backup record included); null without one.
 * The backup's model is the first storyteller call whose ref is not the first storyteller's (its rounds come after the
 * first loop's: STORY:STORYTELLER:3 with two rounds); a `REPAIR:STRUCTURE:` row (Haiku's) is never read as the backup.
 * The rows Haiku's structure repair answered (`REPAIR:STRUCTURE:STORY:<role>:<n>`) are read with their round
 * (pre-flight PF-D8.2). A checker try accepted through the patch follow-up (recorded form PATCH) is read merged onto the
 * latest earlier refused try of the same call (its call-site key and AI; each try has its own attempt id) (fix round 1),
 * UNREAD when a structure repair of that key ran in between (`practicePatchBaseOf`).
 * Null when the run's row is absent: the block is left out, as the practice's other run readers read a missing run
 * (`readPracticeFrozenLength`, `readPracticeShapeFacts`), never thrown (fix round 1).
 */
export async function collectPracticeStoryEngine(pool: Pool, runId: string,
  story: Readonly<{ outcome: string; backup?: StoryBackupRecord }> | null): Promise<PracticeStoryEngineBlock | null> {
  const run = (await pool.query<{ envelope_basis: unknown }>("SELECT envelope_basis FROM core.run WHERE run_id=$1", [runId])).rows[0];
  if (run === undefined) return null;
  const engine = parseCostEnvelopeBasis(run.envelope_basis).engine === undefined ? null : 2;
  const entries = (await pool.query<{ call_site_key: string; actor_ref: string; outcome: string; attempt_id: string | null;
    raw_artifact_ref: string | null; parse_status: string | null; reply_form: string | null; raw_text: string | null;
    content_ciphertext: unknown }>(
    `SELECT e.call_site_key, e.actor_ref, e.outcome, e.attempt_id::text AS attempt_id, e.raw_artifact_ref::text AS raw_artifact_ref,
            a.parse_status, a.reply_form, a.raw_text, a.content_ciphertext
       FROM ledger.ledger_entry e LEFT JOIN ledger.raw_artifact a ON a.raw_artifact_id = e.raw_artifact_ref
      WHERE e.run_id=$1 AND e.action_kind='MODEL_CALL'
        AND (e.call_site_key LIKE 'STORY:%' OR e.call_site_key LIKE 'REPAIR:STRUCTURE:STORY:%')
      ORDER BY e.sequence`, [runId])).rows;
  const ledgerRows: PracticeStoryLedgerRow[] = [];
  const promptRead = new Set<number>();
  const contentOf = async (entry: (typeof entries)[number]): Promise<string> => replyContentOf((await decryptContentForRun<{
    rawText: string; parseErrorDetail: string | null }>(pool, runId, "ledger.raw_artifact", entry.raw_artifact_ref!,
    (entry.content_ciphertext ?? null) as never, { rawText: entry.raw_text ?? "", parseErrorDetail: null })).rawText);
  for (const [index, entry] of entries.entries()) {
    const original = structureRepairOriginalKey(entry.call_site_key);
    const repair = original !== entry.call_site_key;
    const site = STORY_ROUND_SITE.exec(original);
    if (site === null) continue;
    const round = Number(site[2]);
    const accepted = entry.outcome === "OK" && entry.parse_status === "PARSED" && entry.raw_artifact_ref !== null;
    let revisionPrompt: boolean | null = null;
    // The round's first SENT plain-key try (a try refused before it was sent has no recorded prompt) says what the round asked.
    if (site[1] === "STORYTELLER" && !repair && !promptRead.has(round) && entry.attempt_id !== null) {
      const prompt = await readCallPrompt(pool, entry.attempt_id);
      if (prompt !== null) {
        promptRead.add(round);
        const messages = JSON.parse(prompt.promptText) as unknown;
        revisionPrompt = Array.isArray(messages) && practiceIsRevisionPrompt(messages as PromptPacket["messages"]);
      }
    }
    let verdict: PracticeCheckerVerdict | PracticeCheckerVerdictUnread | null = null;
    if (site[1] === "CHECKER" && accepted && entry.reply_form === "PATCH") {
      // The patch alone was stored: merge it onto the same call's latest earlier refused (non-patch) try, unless a
      // structure repair of that key ran in between (`practicePatchBaseOf`).
      const earlier = practicePatchBaseOf(entries, index);
      let earlierContent: string | null = null;
      try {
        earlierContent = earlier === null ? null : await contentOf(earlier);
      } catch {
        earlierContent = null;
      }
      verdict = practicePatchedCheckerVerdictOf(earlierContent, await contentOf(entry));
    } else if (site[1] === "CHECKER" && accepted) {
      verdict = practiceCheckerVerdictOf(await contentOf(entry));
    }
    ledgerRows.push(Object.freeze({ callSiteKey: entry.call_site_key, model: practiceModelOfRef(entry.actor_ref), accepted, revisionPrompt, verdict }));
  }
  const storyRounds = practiceStoryRoundRows(practiceStoryRoundFactsOf(ledgerRows));
  const backup = story?.backup ?? null;
  const backupRef = backup === null ? undefined
    : entries.find((entry) => entry.call_site_key.startsWith("STORY:STORYTELLER:") && entry.actor_ref !== backup.firstModel)?.actor_ref;
  const outcomes = (await pool.query<{ outcome: string }>("SELECT outcome FROM serve.answer_story WHERE run_id=$1", [runId])).rows
    .map((row) => row.outcome);
  return Object.freeze({
    engine, storyRounds,
    storyBackups: practiceStoryBackupRows({ backup, backupModel: backupRef === undefined ? null : practiceModelOfRef(backupRef), outcome: story?.outcome ?? null }),
    storyReadyRate: practiceStoryReadyRate(outcomes)
  });
}
