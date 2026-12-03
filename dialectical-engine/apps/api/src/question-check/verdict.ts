import { QUESTION_CHECK_ALTERNATIVE_MAX_CHARS } from "@debateai/contract";
import { judgeCallValue } from "../publication-check/verdict.js";

export type QuestionCheckAnswer =
  | { ok: true; subject: string; healthy: boolean; alternative?: string }
  | { ok: false; code: "QUESTION_CHECK_ANSWER_NOT_JSON" | "QUESTION_CHECK_ANSWER_SCHEMA" };

/**
 * Where an answer may carry "alternative" (an ask whose text will be public): the subjects it may come with, and the judged text's
 * first part, which it rewrites. Absent: the answer has exactly its three members, as it always had.
 */
export type QuestionCheckAlternativeRule = Readonly<{ subjectIds: readonly string[]; firstPart: string }>;

/** A text's first part: everything before its first empty line, trimmed. */
export function questionCheckFirstPart(text: string): string {
  const trimmed = text.trim();
  const at = trimmed.search(/\n[^\S\n]*\n/u);
  return (at === -1 ? trimmed : trimmed.slice(0, at)).trim();
}

const sameWords = (a: string, b: string): boolean =>
  a.replace(/\s+/gu, " ").trim().toLocaleLowerCase() === b.replace(/\s+/gu, " ").trim().toLocaleLowerCase();

/**
 * An offered wording the page can use as it is: one line, not empty, within the bound, no control character, and not the first part
 * itself. Anything else is dropped and the refusal goes out without one.
 */
function usableAlternative(value: string, firstPart: string): string | null {
  const text = value.trim();
  if (text.length === 0 || text.length > QUESTION_CHECK_ALTERNATIVE_MAX_CHARS) return null;
  if (/[\p{Cc}\u2028\u2029]/u.test(text)) return null;
  return sameWords(text, firstPart) ? null : text;
}

/** Copy of publication-check/verdict.ts:34-58: JSON.parse alone hides repeated keys. */
function repeatsAKey(json: string): boolean {
  const open: Set<string>[] = [];
  for (let at = 0; at < json.length; at++) {
    const ch = json[at];
    if (ch === "{") open.push(new Set());
    else if (ch === "}") open.pop();
    else if (ch === '"') {
      let end = at + 1;
      while (json[end] !== '"') end += json[end] === "\\" ? 2 : 1;
      const literal = json.slice(at, end + 1);
      at = end;
      let next = end + 1;
      while (next < json.length && " \t\n\r".includes(json[next]!)) next++;
      if (json[next] !== ":") continue;
      const key = JSON.parse(literal) as string;
      const keys = open[open.length - 1]!;
      if (keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

/**
 * `subject` is one of `subjectIds` or "NONE"; NONE is always healthy (V, 2026-10-28). With `alternative` (an ask whose text will be
 * public) a fourth member "alternative" is allowed, and only beside one of its subjects found not healthy: anywhere else, or not a
 * string, the answer is outside the form. A string that cannot be used (usableAlternative) is dropped, never the refusal.
 */
export function parseQuestionCheckAnswer(text: string, expectedCall: string, subjectIds: readonly string[],
  alternative?: QuestionCheckAlternativeRule): QuestionCheckAnswer {
  let source = text.trim();
  if (source.startsWith("```")) {
    const match = /^```(?:json)?\r?\n([^]*?)\r?\n```$/u.exec(source);
    if (!match || match[1]!.includes("```")) return { ok: false, code: "QUESTION_CHECK_ANSWER_NOT_JSON" };
    source = match[1]!;
  }
  let value: unknown;
  try { value = JSON.parse(source); }
  catch { return { ok: false, code: "QUESTION_CHECK_ANSWER_NOT_JSON" }; }
  if (repeatsAKey(source) || value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
  }
  const object = value as Record<string, unknown>;
  const offered = alternative !== undefined && Object.hasOwn(object, "alternative");
  if (Object.keys(object).length !== (offered ? 4 : 3) || !Object.hasOwn(object, "call") || !Object.hasOwn(object, "subject")
    || !Object.hasOwn(object, "healthy")) {
    return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
  }
  try {
    if (judgeCallValue(expectedCall) !== expectedCall) return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
  } catch {
    return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
  }
  if (typeof object.call !== "string" || !/^[0-9a-f]{32}$/u.test(object.call) || object.call !== expectedCall) {
    return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
  }
  if (typeof object.healthy !== "boolean" || typeof object.subject !== "string"
    || !(object.subject === "NONE" ? object.healthy : subjectIds.includes(object.subject))) {
    return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
  }
  if (offered) {
    if (typeof object.alternative !== "string" || object.healthy || !alternative.subjectIds.includes(object.subject)) {
      return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
    }
    const usable = usableAlternative(object.alternative, alternative.firstPart);
    return usable === null ? { ok: true, subject: object.subject, healthy: false }
      : { ok: true, subject: object.subject, healthy: false, alternative: usable };
  }
  return { ok: true, subject: object.subject, healthy: object.healthy };
}
