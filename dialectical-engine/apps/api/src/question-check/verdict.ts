import { QUESTION_CHECK_ALTERNATIVE_MAX_CHARS } from "@debateai/contract";
import { judgeCallValue } from "../publication-check/verdict.js";

/** A typed text the judge found details in (by the id the server gave it), with its rewrite when a usable one came with it. */
export type QuestionCheckFoundText = Readonly<{ id: string; rewrite?: string }>;

export type QuestionCheckAnswer =
  | { ok: true; subject: string; healthy: boolean; alternative?: string; found?: readonly QuestionCheckFoundText[] }
  /**
   * A refusal for details that could identify a person which names no typed text, both outside its form (sent again): `namedContext`, it
   * names only texts of the context (the details are in what the person did not write); `namesNothing`, it names no text the server gave.
   */
  | { ok: false; code: "QUESTION_CHECK_ANSWER_NOT_JSON" | "QUESTION_CHECK_ANSWER_SCHEMA"; namesNothing?: true; namedContext?: true };

/**
 * Where an answer may name the texts it found details in (a dig on a public debate, judged text by text): the subjects it may come with,
 * each typed text the server gave the judge, by its id, with the words a rewrite of it is compared with (the whole text, or the question's
 * first part), and the ids it gave the context's texts (named, never rewritten).
 */
export type QuestionCheckTypedRule = Readonly<{ subjectIds: readonly string[]; texts: ReadonlyMap<string, string>; contextIds: ReadonlySet<string>;
  contextHolds: ReadonlyMap<string, readonly string[]> }>;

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

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * "found" and "rewrites" read against the typed texts the server gave: null when either is not of its form (the answer is then outside
 * the form, and is sent again). Within the form, code keeps only what it can stand behind: an id the server did not give, or one named
 * twice, is dropped; a rewrite of a text not in "found", a second rewrite of one text, and a rewrite the page could not use
 * (usableAlternative, against that text) are dropped, never the finding they belong to.
 */
function foundTexts(found: unknown, rewrites: unknown, rule: QuestionCheckTypedRule):
  Readonly<{ typed: readonly QuestionCheckFoundText[]; context: boolean }> | null {
  if (found !== undefined && (!Array.isArray(found) || !found.every((id) => typeof id === "string"))) return null;
  if (rewrites !== undefined && (!Array.isArray(rewrites) || !rewrites.every((one) => isPlainObject(one) && Object.keys(one).length === 2
    && typeof one.id === "string" && typeof one.text === "string"))) return null;
  const named = [...new Set((found ?? []) as string[])];
  const context = named.some((id) => rule.contextIds.has(id));
  // A context text that holds a typed text's words stands for that typed text: naming it names them.
  const ids = [...new Set(named.flatMap((id) => (rule.contextIds.has(id) ? [...(rule.contextHolds.get(id) ?? [])] : [id])))]
    .filter((id) => rule.texts.has(id));
  const offered = new Map<string, string>();
  for (const one of (rewrites ?? []) as Array<{ id: string; text: string }>) {
    if (!ids.includes(one.id) || offered.has(one.id)) continue;
    offered.set(one.id, one.text);
  }
  return Object.freeze({ context, typed: Object.freeze(ids.map((id) => {
    const rewrite = offered.get(id);
    const usable = rewrite === undefined ? null : usableAlternative(rewrite, rule.texts.get(id)!);
    return Object.freeze({ id, ...(usable === null ? {} : { rewrite: usable }) });
  })) });
}

/**
 * `subject` is one of `subjectIds` or "NONE"; NONE is always healthy. With `alternative` (an ask whose text will be
 * public) a fourth member "alternative" is allowed, and only beside one of its subjects found not healthy: anywhere else, or not a
 * string, the answer is outside the form. A string that cannot be used (usableAlternative) is dropped, never the refusal. With `typed`
 * (a dig on a public debate, judged text by text) the members "found" and "rewrites" take its place, on the same terms (foundTexts).
 */
export function parseQuestionCheckAnswer(text: string, expectedCall: string, subjectIds: readonly string[],
  alternative?: QuestionCheckAlternativeRule, typed?: QuestionCheckTypedRule): QuestionCheckAnswer {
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
  const offered = typed === undefined && alternative !== undefined && Object.hasOwn(object, "alternative");
  const named = typed === undefined ? 0 : ["found", "rewrites"].filter((key) => Object.hasOwn(object, key)).length;
  if (Object.keys(object).length !== (offered ? 4 : 3) + named || !Object.hasOwn(object, "call") || !Object.hasOwn(object, "subject")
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
  if (typed !== undefined && named > 0) {
    if (object.healthy || !typed.subjectIds.includes(object.subject)) return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
    const found = foundTexts(object.found, object.rewrites, typed);
    if (found === null) return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA" };
    if (found.typed.length > 0) return { ok: true, subject: object.subject, healthy: false, found: found.typed };
    return found.context ? { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA", namedContext: true }
      : { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA", namesNothing: true };
  }
  // Judged text by text, details that could identify a person make the question not healthy only in a typed text: a refusal for them that
  // names no text contradicts its own form.
  if (typed !== undefined && !object.healthy && typed.subjectIds.includes(object.subject)) {
    return { ok: false, code: "QUESTION_CHECK_ANSWER_SCHEMA", namesNothing: true };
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
