/**
 * THE REFUSAL RECORD, MADE (@debateai/kernel refusal-record.ts holds its shape). When a step's own check refuses a reply, the
 * gateway writes the reply and the refusal's whole detail sealed with the run, as before, and beside them, in the clear, what
 * the reply broke: each issue's machine code and its place in the reply, with every name in that place checked against the
 * names the step's own answer form states. A name the form does not state (a key the AI invented) is written `?`; a value of the
 * reply is never read at all, only the issue's code and its path. So nothing the AI wrote can reach the record.
 *
 * Two refusal forms are read, the same two the short follow-up reads (patch-follow-up.ts `schemaFailurePaths`):
 *  - a JSON array of issues, each with a `path` array (the schema library's issues, and the runner's and the story's own content
 *    checks, whose code is the issue's `message`);
 *  - the judge family's `code@path,code@path` list, `$` for the whole reply.
 * Any other refusal (a reply no JSON could be read from, whose detail is the parser's own message and may quote the reply) gives
 * no entry of its own, and the record is then the refusal's status alone (`PARSE_FAILED` or `SCHEMA_FAILED`), with no path.
 */
import {
  REFUSAL_RECORD_LIMITS, STRUCTURE_REPAIR_CALL_SITE_PREFIX, fittedRefusalPath, isRefusalCode, type RefusalIssue
} from "@debateai/kernel";
import type { PromptPacket } from "./index.js";
import { answerFormNames, framedAnswerForm, readPromptFrame } from "./prompt-frame.js";

/** A step's own content code, as its checks write it in an issue's `message`. */
const STEP_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
/** The judge family's refusal list, read as patch-follow-up.ts reads it. */
const CODE_AT_PATH_LIST = /^[A-Za-z_]+@[A-Za-z0-9_.$]{1,200}(?:,[A-Za-z_]+@[A-Za-z0-9_.$]{1,200})*$/u;
/** A list position written as text (the judge family's list): at most six digits. */
const POSITION_TEXT = /^(?:0|[1-9][0-9]{0,5})$/u;
const MAX_POSITION = 999_999;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The names a call's reply may be placed by: the names its answer form states. A structure-repair call's own form names no field
 * of the reply it copies, so its names are those of the form it was handed (its `answer_form` material, the original step's
 * sealed form, written by the engine). Empty when the packet states no form: every name is then `?`.
 */
export function refusalNamesOf(packet: PromptPacket, callSiteKey: string): ReadonlySet<string> {
  try {
    const form = callSiteKey.startsWith(STRUCTURE_REPAIR_CALL_SITE_PREFIX)
      ? readPromptFrame(packet).fields.find((field) => field.name === "answer_form")?.content ?? ""
      : framedAnswerForm(packet);
    return new Set(answerFormNames(form));
  } catch {
    return new Set();
  }
}

/** One segment of an issue's path: a list position, a name the form states, or `?` for anything else. */
function segmentOf(segment: unknown, names: ReadonlySet<string>): string {
  if (typeof segment === "number") return Number.isSafeInteger(segment) && segment >= 0 && segment <= MAX_POSITION ? String(segment) : "?";
  if (typeof segment !== "string") return "?";
  if (POSITION_TEXT.test(segment)) return segment;
  return names.has(segment) ? segment : "?";
}

/** One issue's entry, or null when its code does not fit the record (the entry is left out). */
function entryOf(code: unknown, path: readonly unknown[], names: ReadonlySet<string>): RefusalIssue | null {
  if (!isRefusalCode(code)) return null;
  return Object.freeze({ code, path: fittedRefusalPath(path.map((segment) => segmentOf(segment, names))) });
}

/** The entries of a refusal's detail in either form it is read in; empty for any other text. */
function entriesOf(parseError: string, names: ReadonlySet<string>): RefusalIssue[] {
  let issues: unknown;
  try {
    issues = JSON.parse(parseError);
  } catch {
    const text = parseError.trim();
    if (!CODE_AT_PATH_LIST.test(text)) return [];
    return text.split(",").flatMap((item) => {
      const at = item.indexOf("@");
      const path = item.slice(at + 1);
      const entry = entryOf(item.slice(0, at), path === "$" ? [] : path.split("."), names);
      return entry === null ? [] : [entry];
    });
  }
  if (!Array.isArray(issues)) return [];
  return issues.flatMap((issue) => {
    if (!isPlainObject(issue) || !Array.isArray(issue.path)) return [];
    // A step's own code rides in the issue's message; the schema library's own message is prose, so its code is taken instead.
    const code = typeof issue.message === "string" && STEP_CODE.test(issue.message) ? issue.message : issue.code;
    const entry = entryOf(code, issue.path, names);
    return entry === null ? [] : [entry];
  });
}

/**
 * The record of one refused reply: at most eight entries, each given once, in the refusal's order; the refusal's status alone
 * when its detail names no entry that fits. Null for a reply that was not refused by its check. It never throws.
 */
export function refusalIssuesOfRefusal(input: Readonly<{
  parseStatus: string; parseError: string | null; names: ReadonlySet<string>;
}>): readonly RefusalIssue[] | null {
  if (input.parseStatus !== "PARSE_FAILED" && input.parseStatus !== "SCHEMA_FAILED") return null;
  let entries: RefusalIssue[] = [];
  try {
    entries = typeof input.parseError === "string" ? entriesOf(input.parseError, input.names) : [];
  } catch {
    entries = [];
  }
  const kept: RefusalIssue[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = `${entry.code}@${entry.path ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(entry);
    if (kept.length === REFUSAL_RECORD_LIMITS.entries) break;
  }
  return Object.freeze(kept.length > 0 ? kept : [Object.freeze({ code: input.parseStatus, path: null })]);
}
