/**
 * READING A MODEL'S JSON ANSWER (story format robustness, 2026-10-12).
 *
 * Plain words: a model asked for one JSON object sometimes wraps it in a code fence, writes its thinking
 * before it, closes a quotation with a straight double quote inside a text, or leaves off the last brace.
 * `decodeModelJson` reads such an answer in a fixed order and names the one repair it needed (the LG-A syntax pass,
 * tried last, may name several), so callers can count them. It never repairs anything else, it never repairs an answer that was cut off at its token
 * ceiling, and what it returns is only a decoded value: the caller still runs its full schema and content
 * checks on it, and the stored artifact stays the vendor's own bytes.
 *
 * The fence reader and the object scanner are shared with the judge's parsing strategies
 * (`packages/judgement/src/s04.ts` parseStructuredArtifact), which keep their own order and names; since all-steps
 * format robustness (2026-10-12) its last two strategies are this file's two late repairs (`modelJsonLateRepair`).
 */
import type { ContentClassification } from "./index.js";

/** How a reply ended, as the gateway observed it (`choices[0].finish_reason`; Anthropic's stop reason, normalised). */
export interface ModelReplyFacts {
  readonly finishReason: string | null;
}

/**
 * The repairs, in the order they are tried after strict JSON:
 *  · CODE_FENCE — the body of one code fence;
 *  · OUTERMOST_OBJECT — the one top-level object when prose stands before or after it;
 *  · INNER_QUOTE — a straight double quote inside a string value that cannot be that string's end, read as escaped;
 *  · STRAY_QUOTE — one straight double quote standing after the last complete value, with only closing brackets after
 *    it (MiMo-V2.6-Pro, 2026-10-12: `…}]}"}`), dropped;
 *  · CLOSING_BRACKETS — the brackets still open at the very end appended, only for a reply that finished normally;
 *  · TRAILING_OBJECT — (R15 practice debate, 2026-10-13) for a reply that finished normally and opens with prose (its
 *    reasoning written out), the ONE complete object that ends it, bare or inside the reply's one code fence, read
 *    strictly or with INNER_QUOTE or STRAY_QUOTE; made only when the caller asks for it and its check accepts the value
 *    (`ModelJsonDecodeOptions.trailingObjectAccepted`: the step's full schema), never otherwise.
 *
 * LG-A (spec 2026-10-15, L31): the syntax pass, tried after the six repairs above, each kind made at most once per reply:
 *  · TRAILING_COMMA — a comma left before a closing bracket or brace;
 *  · RAW_LINE_BREAK — a raw line break inside a string value;
 *  · MODEL_TOKEN_DROPPED — a leaked model control token written into the answer;
 *  · KEY_COLON_MOVED — a colon written inside a key;
 *  · BRACKET_INSERTED — one missing bracket, where only one place fits;
 *  · QUOTE_DELIMITERS_STRAIGHTENED — (practice debate 2026-10-16, GLM-5.3-Flash on a cross-exchange judge leg) a text
 *    VALUE written between typographic double quotes (“…”, „…“, „…”) instead of straight ones, its two delimiters read
 *    as straight quotes (`typographicValueEnd`);
 *  · CLOSING_QUOTE_STRAIGHTENED — (Task 91j E1, paid test 9 Nov: a DeepSeek judge in Romanian) a straight-quoted text
 *    VALUE closed by the typographic ” (U+201D) at a line end beside the `,` `}` or `]` after it, where its straight
 *    reading cannot end; that ” read as the straight closing quote (`closesAtLineEnd`).
 */
const MODEL_JSON_REPAIRS = Object.freeze(["CODE_FENCE", "OUTERMOST_OBJECT", "INNER_QUOTE", "STRAY_QUOTE", "CLOSING_BRACKETS", "TRAILING_OBJECT",
  // LG-A (spec 2026-10-15, L31): made by the syntax pass, tried after the repairs above.
  "TRAILING_COMMA", "RAW_LINE_BREAK", "MODEL_TOKEN_DROPPED", "KEY_COLON_MOVED", "BRACKET_INSERTED",
  // Practice debate 2026-10-16: made by the syntax pass too, appended so no earlier name moves.
  "QUOTE_DELIMITERS_STRAIGHTENED",
  // Task 91j E1 (paid test, 9 Nov): made by the syntax pass too, appended so no earlier name moves.
  "CLOSING_QUOTE_STRAIGHTENED"] as const);
/** A repair the tolerant decode can make (no schema known). */
export type ModelJsonDecodeRepair = typeof MODEL_JSON_REPAIRS[number];
/**
 * The seven repairs only the syntax pass makes (the decode list's last seven). `modelJsonSyntaxRepair` may name CODE_FENCE
 * and CLOSING_BRACKETS beside them, so its result is typed `ModelJsonDecodeRepair`.
 */
export type ModelJsonSyntaxRepair = Extract<ModelJsonDecodeRepair,
  "TRAILING_COMMA" | "RAW_LINE_BREAK" | "MODEL_TOKEN_DROPPED" | "KEY_COLON_MOVED" | "BRACKET_INSERTED"
  | "QUOTE_DELIMITERS_STRAIGHTENED" | "CLOSING_QUOTE_STRAIGHTENED">;
/**
 * The judge's SHAPE repairs (`packages/judgement/src/s04.ts`), each made only after a decoded object failed its step's
 * schema, and each accepted only when the repaired object then passes that full schema:
 *  · NESTED_FIELDS (judge nested fields, 2026-10-12, `nestedFieldsPlan`): a flattened member nested again;
 *  · RENAMED_MEMBER (MiMo salvage, 2026-10-12): the one missing object member found under one key the schema never
 *    asked for, whose value passes that member's own schema exactly ("critique" for "critic");
 *  · UNASKED_KEYS (MiMo salvage, 2026-10-12): root keys the schema never asked for dropped, every asked member present
 *    and valid ("way_of_kooking" beside "way_of_knowing");
 *  · EMPTY_LIST (MiMo salvage, 2026-10-12): a missing root list the schema pins to exactly 0 entries (a review of a node
 *    with no edges: `edge_bearings` can only be []) filled with the one value it admits.
 * `decodeModelJson` never makes them: it does not know any schema.
 */
const MODEL_JSON_SHAPE_REPAIRS = Object.freeze(["NESTED_FIELDS", "RENAMED_MEMBER", "UNASKED_KEYS", "EMPTY_LIST"] as const);
/**
 * LG-A (spec 2026-10-15, L31; INTERFACE §2.1): the schema-guided fixer's repairs (`fixReplyStructure`, ./reply-fixer.ts),
 * every step, in this fixed order (a root key the schema never asked for keeps the name UNASKED_KEYS):
 *  · INNER_UNASKED_KEYS: an unknown key below the root is dropped, unless an ancestor's schema declares it (then it is moved
 *    to the nearest free slot, MEMBER_UNNESTED, never dropped) or the schema declares its name somewhere and its value is
 *    anything but a plain text (not under an enum name), an empty object, an empty list or null (a number, true/false, an
 *    enum value or a non-empty object or list may be a misplaced score, verdict or block of words, so it is kept and the
 *    reply is refused; the same holds for a root key);
 *  · MEMBER_UNNESTED: a member written one level too deep (`long.reviewer_note`) moved to the nearest ancestor whose schema
 *    declares it and whose slot is absent or null; with no free slot the key stays where it is, so the fixer returns null
 *    and the structure-repair call keeps the words;
 *  · MEMBER_WRAPPED: a bare value wrapped in its missing parent (`long` written as the sections list);
 *  · TEXT_FORM_CONVERTED: a string where `{text,…}` is asked, or `{text}` where a string is asked;
 *  · PARAGRAPHS_JOINED: a list of strings or paragraphs where one paragraph is asked, joined with a blank line, references merged;
 *  · ONLY_VALUE_FILLED: a missing value the schema admits in only one form (`served_number_refs: []` on a guide that pins it).
 */
export const MODEL_JSON_STRUCTURE_REPAIRS = Object.freeze(["INNER_UNASKED_KEYS", "MEMBER_UNNESTED", "MEMBER_WRAPPED",
  "TEXT_FORM_CONVERTED", "PARAGRAPHS_JOINED", "ONLY_VALUE_FILLED"] as const);
export type ModelJsonStructureRepair = typeof MODEL_JSON_STRUCTURE_REPAIRS[number];
/**
 * The map's SALVAGE repairs (`packages/map/src/salvage.ts`, ruling MAP-SALVAGE 2026-10-14), each made by the map's own
 * reader before any follow-up call, on a decoded reply, and accepted only when the salvaged reply then passes the step's
 * full schema and content check:
 *  · MAP_TEXT_TRIMMED: a too long INTERNAL text (an angle's label or focus, a point's why_it_matters, a framing
 *    challenge) cut at its last word boundary within the limit; a text that can reach a reader is never cut;
 *  · MAP_LEANS_DEFAULTED: a point's missing or unknown `leans` read as "context";
 *  · MAP_IDS_DROPPED: a choose answer's key point ids that are unknown, repeated, or on both of its sides dropped;
 *  · MAP_IDS_NORMALISED (LG-A): a point id lower-cased and reduced to [a-z0-9-] (accents and marks dropped), cut to
 *    24 characters, every reference renamed the same way.
 * `decodeModelJson` never makes them: it does not know any schema.
 */
export const MAP_REPLY_SALVAGE_REPAIRS = Object.freeze(["MAP_TEXT_TRIMMED", "MAP_LEANS_DEFAULTED", "MAP_IDS_DROPPED", "MAP_IDS_NORMALISED"] as const);
export type MapReplySalvageRepair = typeof MAP_REPLY_SALVAGE_REPAIRS[number];
/**
 * Refused-repair salvage: the repairs `salvageStructureReply` (./structure-repair.ts) makes in code, with no call, on a
 * STRUCTURE reply, before the structure-repair call. The first four only ever drop a value of a reply read as a tree,
 * never move, change or fill one; the last moves one bracket the reply wrote. Its result is accepted only when the word
 * check and the step's own check then accept it:
 *  · KEYLESS_VALUE_DROPPED: a text written in an object with no key name of its own (judge steps only);
 *  · DUPLICATE_KEY_DROPPED: a key written again in one object with the SAME value;
 *  · ECHO_DROPPED: a value under a name the form states at one other place, equal to the value kept there;
 *  · UNASKED_VALUE_DROPPED: a text, null, `{}` or `[]` under a name not stated at its place, as the step's fixer drops it;
 *  · LIST_CLOSER_MOVED: a list closed one key too late (`["…","edge_bearings":[0.85]]`), its `]` moved to right before
 *    that key, only under the rule `listCloserMoved` states; a mended object the step refuses is not handed on.
 */
export const STRUCTURE_SALVAGE_REPAIRS = Object.freeze(["KEYLESS_VALUE_DROPPED", "DUPLICATE_KEY_DROPPED", "ECHO_DROPPED", "UNASKED_VALUE_DROPPED",
  "LIST_CLOSER_MOVED"] as const);
export type StructureSalvageRepair = typeof STRUCTURE_SALVAGE_REPAIRS[number];
/**
 * The repairs an end game's own reader makes (packages/story/src/end-game-reply.ts) on a decoded reply, before anybody is asked again, so that
 * a small member written another way than asked never costs a paid reply:
 *  · LINE_MARK_READ, ENTRY_MARK_READ: the line's or the entry's mark written another way ("line 3", "[L3]", 3);
 *  · LINE_COPY_MATCHED, ENTRY_COPY_MATCHED: its words copied, whole or in part, in place of its mark;
 *  · LINE_NOT_FOUND, ENTRY_NOT_FOUND: no one line or entry is meant: the finding is kept, on the answer as a whole;
 *  · LINE_AND_ENTRY_SWAPPED: a line's mark where the entry is asked, or the other way round;
 *  · MARK_IN_TEXT_TOLD: a mark in a text, told to a person in the words it stands for;
 *  · FINDING_PART_MISSING: a finding without its reason or its change; FINDING_TEXT_CUT: one of its texts over the limit, cut for the writer;
 *  · FINDING_LEFT_OUT: a gap that says nothing, beside others that do; NOTHING_FOUND_EXPLAINED: nothing found, and words on it, or that written
 *    where a finding goes;
 *  · SUPPORT_MARK_READ, SUPPORT_NOT_FOUND: what a line or a choice rests on, read from another spelling, or left out as unknown;
 *  · LINE_STATE_READ: a line's state in another spelling; LINE_DISPUTE_KEPT: a line called settled that gives the other option and
 *    why the two differ, read as still open; LINE_NOTE_DROPPED: such a note on a line nobody argued; LINE_BREAK_JOINED: a title, a heading or
 *    another option on one line; ENTRY_USED_READ: a yes or no written as a text; ENTRY_LEFT_OUT: an entry nobody can tell, set aside without a
 *    reason, or with no word on whether it was used; EMPTY_MEMBER_READ: a null where an empty list or text is meant;
 *  · DIG_PART_LEFT_OUT: what a dig left open, not in its form.
 */
export const END_GAME_REPLY_REPAIRS = Object.freeze(["LINE_MARK_READ", "LINE_COPY_MATCHED", "LINE_NOT_FOUND", "ENTRY_MARK_READ", "ENTRY_COPY_MATCHED",
  "ENTRY_NOT_FOUND", "LINE_AND_ENTRY_SWAPPED", "MARK_IN_TEXT_TOLD", "FINDING_PART_MISSING", "FINDING_TEXT_CUT", "FINDING_LEFT_OUT",
  "NOTHING_FOUND_EXPLAINED", "SUPPORT_MARK_READ", "SUPPORT_NOT_FOUND", "LINE_STATE_READ", "LINE_DISPUTE_KEPT", "LINE_NOTE_DROPPED", "LINE_BREAK_JOINED",
  "ENTRY_USED_READ", "ENTRY_LEFT_OUT", "EMPTY_MEMBER_READ", "DIG_PART_LEFT_OUT"] as const);
export type EndGameReplyRepair = typeof END_GAME_REPLY_REPAIRS[number];
/**
 * The repair codes a classification can name (`ContentClassification.jsonRepair`): the decode repairs (`ModelJsonDecodeRepair`),
 * the judge's shape repairs (`MODEL_JSON_SHAPE_REPAIRS`), the fixer's structure repairs (`ModelJsonStructureRepair`), the
 * map's salvage repairs (`MAP_REPLY_SALVAGE_REPAIRS`), A1's drops (`STRUCTURE_SALVAGE_REPAIRS`) and an end game's (`END_GAME_REPLY_REPAIRS`).
 */
export type ModelJsonRepair = ModelJsonDecodeRepair | typeof MODEL_JSON_SHAPE_REPAIRS[number] | ModelJsonStructureRepair
  | MapReplySalvageRepair | StructureSalvageRepair | EndGameReplyRepair;

/**
 * `repair` is the first repair the decode made (null for strict JSON). `repairs` (LG-A) is present only when the decode
 * made two or more (the syntax pass may); read the whole list with `decodedRepairsOf`.
 */
export type ModelJsonDecoded =
  | { readonly ok: true; readonly value: unknown; readonly repair: ModelJsonDecodeRepair | null;
      readonly repairs?: readonly ModelJsonDecodeRepair[] }
  | { readonly ok: false; readonly error: string };

/** Every repair a decode made, in order. */
export function decodedRepairsOf(decoded: Extract<ModelJsonDecoded, { ok: true }>): readonly ModelJsonDecodeRepair[] {
  return decoded.repairs ?? (decoded.repair === null ? Object.freeze([]) : Object.freeze([decoded.repair]));
}

/**
 * LG-A (INTERFACE §2.2, contract deviation 3): a PARSED classification naming its repairs. Each kind once, first
 * occurrence kept. None: no repair key (today's bytes). One: `jsonRepair` alone (today's bytes). Two or more: `jsonRepair`
 * (the step's own headline repair `named`, else the first) and the whole list as `jsonRepairs`.
 *
 * Callers pass `repairs` in the fixed order of their lists (the decode, shape, structure and map lists), and `named`, when
 * given, must be a member of `repairs`: it is the headline, and the list is not re-sorted.
 */
export function parsedWithRepairs(repairs: readonly ModelJsonRepair[], named: ModelJsonRepair | null = null): ContentClassification {
  const list = repairs.filter((repair, index) => repairs.indexOf(repair) === index);
  if (list.length === 0) return { parseStatus: "PARSED", parseError: null };
  const headline = named ?? list[0]!;
  return list.length === 1
    ? { parseStatus: "PARSED", parseError: null, jsonRepair: headline }
    : { parseStatus: "PARSED", parseError: null, jsonRepair: headline, jsonRepairs: Object.freeze(list) };
}

/** Every repair a classification names (none for a refusal). */
export function contentRepairsOf(classification: ContentClassification): readonly ModelJsonRepair[] {
  if (classification.parseStatus !== "PARSED") return Object.freeze([]);
  return classification.jsonRepairs ?? (classification.jsonRepair === undefined ? Object.freeze([]) : Object.freeze([classification.jsonRepair]));
}

/**
 * What a caller lets the decode do beyond its fixed repairs.
 *
 * `trailingObjectAccepted` (R15 practice debate, 2026-10-13): MiMo-V2.6-Pro, asked for the story check, wrote its whole
 * check out as prose and only then the verdict, in a ```json fence at the very end, with a straight quote closing a „…"
 * quotation inside the objection. No earlier repair reads that (the prose holds quotes of its own). (That verdict also
 * left out its criteria, so it is still refused, by the schema; a whole one is now read.) With this check given, the
 * decode's last resort is TRAILING_OBJECT, and its value is returned only
 * when the check accepts it, so a trailing object that fails the step's schema stays the PARSE_FAILED it was. Without
 * the check the repair is never made: every caller that does not ask reads every reply exactly as before.
 */
export interface ModelJsonDecodeOptions {
  readonly trailingObjectAccepted?: (value: unknown) => boolean;
}

/** The finish reasons that mean the model ended its answer itself (OpenAI-compatible "stop"; Anthropic's two). */
const NORMAL_FINISH_REASONS: ReadonlySet<string> = new Set(["stop", "end_turn", "stop_sequence"]);
/** The normalised truncation (`PROVIDER_FINISH_REASON_LENGTH`): never repaired. */
const TRUNCATED_FINISH_REASON = "length";

/** True only when the reply is known to have ended normally; an unknown ending is not normal. */
function modelReplyFinishedNormally(reply: ModelReplyFacts | undefined): boolean {
  return reply !== undefined && reply.finishReason !== null && NORMAL_FINISH_REASONS.has(reply.finishReason);
}

const FENCE = "```";

/**
 * CI-1b (CodeQL js/polynomial-redos, PR #8): the judge's ONE_FENCE strategy used to be
 * `/^\s*```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/i`. Its adjacent `\s*`, `\n?`
 * and lazy body can split one run of blanks in quadratically many ways, and
 * `content` is model text — "```" and 100 000 newlines took about 4.6 s. This
 * returns the same capture in one linear pass, clause for clause:
 * - `^\s*` and `\s*$`: `trim()` strips exactly the `\s` set;
 * - the two fences: the trimmed text starts and ends with "```" and is at least
 *   six characters long, so no backtick belongs to both fences;
 * - `(?:json)?`: greedy, so a case-insensitive "json" right after the opening
 *   fence is always taken — the closing fence can never begin inside it;
 * - `\s*\n?`: greedy, so every blank after the tag goes (`trimStart()`);
 * - the lazy body and `\n?`: the body stops before one newline that sits
 *   against the closing fence, when the tag's blanks did not already take it.
 */
export function modelJsonFenceBody(content: string): string | null {
  const text = content.trim();
  if (text.length < 2 * FENCE.length || !text.startsWith(FENCE) || !text.endsWith(FENCE)) return null;
  const tagEnd = /^json$/i.test(text.slice(FENCE.length, FENCE.length + 4))
    ? FENCE.length + 4
    : FENCE.length;
  const body = text.slice(tagEnd, text.length - FENCE.length).trimStart();
  return body.endsWith("\n") ? body.slice(0, -1) : body;
}

/**
 * The balanced `{…}` spans of `text`, each from a brace found outside any span to its matching close,
 * reading strings as strings (an escaped quote stays inside its string, a brace inside a string is not
 * counted). Prose between spans is never read as JSON. A span that never closes ends the scan. Linear.
 */
export function* modelJsonObjectSpans(text: string): Generator<string> {
  let from = 0;
  for (;;) {
    const start = text.indexOf("{", from);
    if (start < 0) return;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let index = start; index < text.length; index += 1) {
      const character = text[index]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === "\"") inString = false;
        continue;
      }
      if (character === "\"") inString = true;
      else if (character === "{") depth += 1;
      else if (character === "}") {
        depth -= 1;
        if (depth === 0) { end = index; break; }
      }
    }
    if (end < 0) return;
    yield text.slice(start, end + 1);
    from = end + 1;
  }
}

const isPlainObject = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parsed(text: string): { readonly value: unknown } | null {
  try { return { value: JSON.parse(text) }; } catch { return null; }
}

/**
 * CI-1b (model text is untrusted): whether `text` is certain not to be strict JSON, found in one pass that throws
 * nothing. A reply that opens with prose can hold 100 000 object spans, none of which decodes; `JSON.parse` answers each
 * with a thrown SyntaxError, and building 100 000 of them is most of that reply's reading time (0.35 s of 0.5 s on the
 * Mac, over the 2 s bound on a busy CI runner, 17 Nov). True ONLY for a text `JSON.parse` refuses, by one of three
 * necessary conditions of the JSON grammar; false says nothing, and the caller still parses:
 *  · outside a string, a character JSON never has there (only brackets, `:`, `,`, the four blanks, and the characters
 *    of numbers and of `true`, `false`, `null` can stand there);
 *  · a closing bracket that does not close the bracket open before it, or a bracket still open at the end;
 *  · a string still open at the end.
 * A string is read as JSON reads it: from a straight quote to the next one not behind a backslash.
 */
const JSON_BARE_CHARACTERS = new Set("{}[]:, \t\n\r0123456789-+.eEtrufalsn");
function cannotBeStrictJson(text: string): boolean {
  const open: string[] = [];
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === "\"") inString = false;
      continue;
    }
    if (character === "\"") inString = true;
    else if (character === "{") open.push("}");
    else if (character === "[") open.push("]");
    else if (character === "}" || character === "]") {
      if (open.pop() !== character) return true;
    } else if (!JSON_BARE_CHARACTERS.has(character)) return true;
  }
  return inString || open.length > 0;
}

/**
 * (iii) The one object the reply holds. A reply that itself opens with an object keeps that object (only the
 * prose after it is dropped): a member object further on is never taken in its place. A reply that opens with
 * prose gives the LAST complete top-level object that decodes as an object.
 */
function outermostObject(content: string): { readonly value: unknown } | null {
  const text = content.trim();
  if (text.startsWith("{")) {
    const first = modelJsonObjectSpans(text).next();
    if (first.done === true) return null;
    const own = parsed(first.value);
    return own !== null && isPlainObject(own.value) ? own : null;
  }
  let last: { readonly value: unknown } | null = null;
  for (const span of modelJsonObjectSpans(text)) {
    if (cannotBeStrictJson(span)) continue;
    const candidate = parsed(span);
    if (candidate !== null && isPlainObject(candidate.value)) last = candidate;
  }
  return last;
}

const isBlank = (character: string | undefined): boolean =>
  character === " " || character === "\t" || character === "\n" || character === "\r";

function nextSignificant(text: string, from: number): number {
  let index = from;
  while (index < text.length && isBlank(text[index])) index += 1;
  return index;
}

/**
 * (iv) Inside a string VALUE, a straight double quote is the string's end only where JSON can go on after a
 * value: the end of the text, `}` or `]`, or a `,` followed by the next member's opening quote (an array may
 * also go on with any other value). Any other straight quote there is the model's own quotation mark, written
 * unescaped, and is escaped. Keys are read strictly. Returns null when nothing needed escaping.
 */
function escapeInnerQuotes(text: string): string | null {
  type Container = { kind: "object" | "array"; expectKey: boolean };
  const stack: Container[] = [];
  // The result is the text itself with a backslash before each escaped quote, so it is copied in whole runs, from
  // `copied` to the next escaped quote (CI-1b: one character at a time made a long reply's reading mostly memory work).
  let out = "";
  let copied = 0;
  let index = 0;
  while (index < text.length) {
    const character = text[index]!;
    if (character !== "\"") {
      const top = stack.at(-1);
      if (character === "{") stack.push({ kind: "object", expectKey: true });
      else if (character === "[") stack.push({ kind: "array", expectKey: false });
      else if (character === "}" || character === "]") stack.pop();
      else if (character === ":" && top?.kind === "object") top.expectKey = false;
      else if (character === "," && top?.kind === "object") top.expectKey = true;
      index += 1;
      continue;
    }
    const top = stack.at(-1);
    const isKey = top?.kind === "object" && top.expectKey;
    index += 1;
    let escaped = false;
    for (; index < text.length; index += 1) {
      const inner = text[index]!;
      if (escaped) { escaped = false; continue; }
      if (inner === "\\") { escaped = true; continue; }
      if (inner !== "\"") continue;
      if (isKey || closesValue(text, index + 1, top?.kind ?? null)) break;
      out += `${text.slice(copied, index)}\\`;
      copied = index;
    }
    if (index < text.length) index += 1;
  }
  return copied > 0 ? `${out}${text.slice(copied)}` : null;
}

/** Whether JSON can go on after a value that a quote just before `from` would end, inside `container`. */
function closesValue(text: string, from: number, container: "object" | "array" | null): boolean {
  const next = nextSignificant(text, from);
  if (next >= text.length) return true;
  const character = text[next]!;
  if (character === "}" || character === "]") return true;
  if (character !== ",") return false;
  const at = nextSignificant(text, next + 1);
  const after = text[at];
  if (after === "\"") return true;
  return container === "array" && after !== undefined
    && (after === "{" || after === "[" || after === "-" || (after >= "0" && after <= "9") || /^(?:true|false|null)\b/u.test(text.slice(at, at + 6)));
}

/**
 * (v) The brackets still open at the very end, closed in order. Null when nothing is open, when the text
 * ends inside a string, or when a closer does not match its opener: those are not this repair.
 */
function closeOpenBrackets(text: string): string | null {
  const open: string[] = [];
  let inString = false;
  let escaped = false;
  for (const character of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === "\"") inString = false;
      continue;
    }
    if (character === "\"") inString = true;
    else if (character === "{") open.push("}");
    else if (character === "[") open.push("]");
    else if (character === "}" || character === "]") {
      if (open.pop() !== character) return null;
    }
  }
  if (inString || open.length === 0) return null;
  return `${text.trimEnd()}${open.reverse().join("")}`;
}

/**
 * (v) MiMo salvage (2026-10-12, debate 2 seq 437): a reply that is one complete object except for ONE straight double
 * quote standing right after a closed object or list, with nothing but closing brackets (and blanks) after it to the
 * very end — `…"description":"…instead."}]}"}`. Outside a string, a quote right after a value can only start a key,
 * and a key needs a comma before it and a colon after it: here there is neither, so it can be nothing but a stray
 * character. The text without it is returned; the caller accepts it only if it then decodes in full as one object.
 * Null when the end does not have exactly that form. Linear, from the end (model text is untrusted, CI-1b).
 */
function dropStrayClosingQuote(text: string): string | null {
  let index = text.length - 1;
  let closers = 0;
  while (index >= 0 && (isBlank(text[index]) || text[index] === "}" || text[index] === "]")) {
    if (!isBlank(text[index])) closers += 1;
    index -= 1;
  }
  if (closers === 0 || index < 0 || text[index] !== "\"") return null;
  const quote = index;
  index -= 1;
  while (index >= 0 && isBlank(text[index])) index -= 1;
  if (index < 0 || (text[index] !== "}" && text[index] !== "]")) return null;
  return `${text.slice(0, quote)}${text.slice(quote + 1)}`;
}

/**
 * The three late repairs, (iv), (v) then (vi), on one candidate text: the body of one code fence when there is one,
 * else the whole reply, trimmed. (vi) is tried only when the reply finished normally. Null when none decodes. Shared by
 * `decodeModelJson` and the judge's parsing strategies (`packages/judgement/src/s04.ts`, all-steps format
 * robustness, 2026-10-12), so every structured step gets exactly the same late repairs.
 */
export function modelJsonLateRepair(content: string, reply?: ModelReplyFacts):
  { readonly value: unknown; readonly repair: "INNER_QUOTE" | "STRAY_QUOTE" | "CLOSING_BRACKETS" } | null {
  if (reply?.finishReason === TRUNCATED_FINISH_REASON) return null;
  const base = (modelJsonFenceBody(content) ?? content).trim();
  const quoted = escapeInnerQuotes(base);
  if (quoted !== null) {
    const repaired = parsed(quoted);
    if (repaired !== null) return Object.freeze({ value: repaired.value, repair: "INNER_QUOTE" as const });
  }
  const unstrayed = dropStrayClosingQuote(base);
  if (unstrayed !== null) {
    const repaired = parsed(unstrayed);
    if (repaired !== null && isPlainObject(repaired.value)) return Object.freeze({ value: repaired.value, repair: "STRAY_QUOTE" as const });
  }
  if (modelReplyFinishedNormally(reply)) {
    const closed = closeOpenBrackets(base);
    if (closed !== null) {
      const repaired = parsed(closed);
      if (repaired !== null) return Object.freeze({ value: repaired.value, repair: "CLOSING_BRACKETS" as const });
    }
  }
  return null;
}

/**
 * (vii) The text of the one object that ENDS a reply opening with prose, or null when the reply does not have exactly
 * that form. Two forms, read from the trimmed reply:
 *  · fenced: the reply ends with "```" and holds exactly two fence markers; the object is the fence's body (after an
 *    optional "json" tag), which must start with "{" and end with "}";
 *  · bare: the reply holds no fence marker and ends with "}"; the object runs from the reply's first "{" to its end.
 * Either way the prose before the object must be non-empty and hold no brace at all, so a reply with an earlier object
 * (a draft it later disowned, or several candidates) is never read this way, and a reply whose object is followed by
 * more prose does not end with the object. Linear: indexOf and slices only (model text is untrusted, CI-1b).
 */
function trailingObjectText(content: string): string | null {
  const text = content.trim();
  let prose: string;
  let body: string;
  if (text.endsWith(FENCE)) {
    const open = text.indexOf(FENCE);
    const close = text.length - FENCE.length;
    if (open + FENCE.length > close || text.indexOf(FENCE, open + FENCE.length) !== close) return null;
    prose = text.slice(0, open);
    const tagged = text.slice(open + FENCE.length, close);
    body = (/^json/i.test(tagged) ? tagged.slice(4) : tagged).trim();
  } else {
    if (text.includes(FENCE)) return null;
    const start = text.indexOf("{");
    if (start < 0) return null;
    prose = text.slice(0, start);
    body = text.slice(start);
  }
  if (prose.trim() === "" || prose.includes("{") || prose.includes("}")) return null;
  return body.startsWith("{") && body.endsWith("}") ? body : null;
}

/**
 * (vii) TRAILING_OBJECT: the object `trailingObjectText` finds, decoded in full as one object strictly, else with (iv)
 * the straight quotes inside its texts escaped, else with (v) one stray quote before its closing brackets dropped.
 * Never (vi): the object must be complete. Null when it does not decode.
 */
function trailingObject(content: string): { readonly value: unknown } | null {
  const body = trailingObjectText(content);
  if (body === null) return null;
  for (const candidate of [body, escapeInnerQuotes(body), dropStrayClosingQuote(body)]) {
    if (candidate === null) continue;
    const decoded = parsed(candidate);
    if (decoded !== null && isPlainObject(decoded.value)) return decoded;
  }
  return null;
}

/** LG-A: the syntax pass's own bounds (a policy number is never a bare exported constant). */
const SYNTAX_REPAIR_LIMITS = Object.freeze({
  /** The longest leaked model token `<|…|>` read as one (the 2026-10-14 `<|code_suffix|>` is 15 characters). */
  modelTokenMaxChars: 64,
  /** The most places one missing bracket is tried at; a container with more commas is not "only one place fits". */
  bracketPlacesMax: 64
});
const MODEL_TOKEN_BODY = /^[A-Za-z0-9_]+$/u;
/**
 * The end of the leaked model token `<|name|>` that starts at `index`, or null. The closing `|>` is looked for only
 * inside the token window (`modelTokenMaxChars`), so each `<|` costs at most that many characters (CI-1b: model text is
 * untrusted; an unbounded search made many unclosed `<|` quadratic).
 */
function modelTokenEnd(text: string, index: number): number | null {
  if (text[index] !== "<" || text[index + 1] !== "|") return null;
  const window = text.slice(index + 2, index + SYNTAX_REPAIR_LIMITS.modelTokenMaxChars);
  const close = window.indexOf("|>");
  return close > 0 && MODEL_TOKEN_BODY.test(window.slice(0, close)) ? index + 2 + close + 2 : null;
}

/** The next character that is neither a blank nor a leaked model token (so `1,<|im_end|>}` still ends in `,}`). */
function nextSignificantPastTokens(text: string, from: number): string | undefined {
  let index = nextSignificant(text, from);
  for (let end = modelTokenEnd(text, index); end !== null; end = modelTokenEnd(text, index)) index = nextSignificant(text, end);
  return text[index];
}

/** True when everything from `from` to the text's end is closers (`}` / `]`) and blanks; leaked tokens are NOT skipped. */
function onlyClosersToEnd(text: string, from: number): boolean {
  for (let index = nextSignificant(text, from); index < text.length; index = nextSignificant(text, index + 1)) {
    if (text[index] !== "}" && text[index] !== "]") return false;
  }
  return true;
}

/**
 * QUOTE_DELIMITERS_STRAIGHTENED (practice debate 2026-10-16): the typographic double quotes that may OPEN a text value,
 * each with the closing quotes that may end it: “ (U+201C) closes with ” (U+201D); „ (U+201E) closes with “ (U+201C,
 * the German „…“) or ” (U+201D).
 */
const TYPOGRAPHIC_VALUE_CLOSERS: ReadonlyMap<string, string> = new Map([["\u201C", "\u201D"], ["\u201E", "\u201C\u201D"]]);

/**
 * The index of the quote that closes the typographic text value opened at `open`: the first of its opener's closing
 * quotes (`TYPOGRAPHIC_VALUE_CLOSERS`) that is followed, blanks skipped, by `,`, `}` or `]`. Linear from `open`.
 *
 * Fix round 1 (review 2026-10-16, "never change what the AI said"): that closing quote may belong to a LATER value, so
 * the text would swallow keys, list items, numbers, objects or straight texts. Null (no repair) when, BEFORE the closing
 * quote:
 *  · a straight `"` is followed, blanks skipped, by `,` `:` `}` or `]` (it can end a JSON string: a straight-closed
 *    value, or a later key or text);
 *  · a `”` or `“` is followed, blanks skipped, by `:` (it ends a key);
 *  · for a “ opener only, another “ stands (an unbalanced nested quotation whose own closing quote we could take); a „
 *    opener may hold „ (the Romanian „…„…"…” nests so);
 * and when no closing quote comes before the end of the text.
 */
function typographicValueEnd(text: string, open: number): number | null {
  const opener = text[open]!;
  const closers = TYPOGRAPHIC_VALUE_CLOSERS.get(opener) ?? "";
  for (let index = open + 1; index < text.length; index += 1) {
    const character = text[index]!;
    if (opener === "\u201C" && character === "\u201C") return null;
    const straight = character === "\"";
    if (!straight && character !== "\u201C" && character !== "\u201D") continue;
    const next = text[nextSignificant(text, index + 1)];
    if (next === ":") return null;
    if (next === "," || next === "}" || next === "]") {
      if (straight) return null;
      if (closers.includes(character)) return index;
    }
  }
  return null;
}

/** CLOSING_QUOTE_STRAIGHTENED (Task 91j E1): the typographic closing quote ” (U+201D). */
const TYPOGRAPHIC_CLOSING_QUOTE = "”";
const isLineEnd = (character: string | undefined): boolean => character === "\n" || character === "\r";

/**
 * Task 91j E1: whether a ” just before `from` stands where a text value's closing quote does, at a line end beside what
 * follows a value: spaces or tabs, a line end, then `,` `}` or `]` (`…”\n}`); or `,` `}` or `]`, then spaces or tabs and a
 * line end or the text's end (`…”,\n`). Linear in the blanks it skips.
 */
function closesAtLineEnd(text: string, from: number): boolean {
  let at = from;
  while (text[at] === " " || text[at] === "\t") at += 1;
  if (isLineEnd(text[at])) {
    const next = text[nextSignificant(text, at)];
    return next === "," || next === "}" || next === "]";
  }
  if (text[at] !== "," && text[at] !== "}" && text[at] !== "]") return false;
  at += 1;
  while (text[at] === " " || text[at] === "\t") at += 1;
  return at >= text.length || isLineEnd(text[at]);
}

/**
 * Fix round 1: the position of the LAST straight quote (not escaped by a backslash) that INNER_QUOTE could take as the
 * end of a list item (`closesValue` inside a list), or -1. A straight list item whose quote stands before it can also be
 * read as one longer text that ends there. One pass.
 */
function lastListItemEnd(text: string): number {
  let last = -1;
  let backslashes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (character === "\"" && backslashes % 2 === 0 && closesValue(text, index + 1, "array")) last = index;
    backslashes = character === "\\" ? backslashes + 1 : 0;
  }
  return last;
}

/**
 * One string the scan read, ended at its first unescaped quote. `inObject` / `inArray`: whether INNER_QUOTE would end a
 * string VALUE at that quote, in the reply itself, inside an object / inside a list (`innerQuoteEnd`). `scanKey`: the
 * scan read it as a key (a key is read strictly, to its first quote, by INNER_QUOTE as by the pass). `scanInArray`: the
 * scan read it inside a list.
 */
type StringEnd = Readonly<{ inObject: boolean; inArray: boolean; scanKey: boolean; scanInArray: boolean }>;

/**
 * Whether INNER_QUOTE would end a string VALUE at the quote just before `from`, in the reply itself: `closesValue`, its
 * own context-aware rule, inside an object and inside a list. ONE exception (the common end-of-reply trailing comma): a
 * quote followed (blanks skipped, leaked tokens not skipped) by `,` and then only closers to the text's end ends the
 * value in both.
 */
function innerQuoteEnd(text: string, from: number): Pick<StringEnd, "inObject" | "inArray"> {
  const at = nextSignificant(text, from);
  const closer = nextSignificant(text, at + 1);
  if (text[at] === "," && (text[closer] === "}" || text[closer] === "]") && onlyClosersToEnd(text, closer + 1)) {
    return { inObject: true, inArray: true };
  }
  return { inObject: closesValue(text, from, "object"), inArray: closesValue(text, from, "array") };
}

/**
 * LG-A, one linear pass over a JSON-like text (strings read as JSON reads them; an escaped quote stays inside):
 *  · RAW_LINE_BREAK — a raw line break, carriage return or tab inside a string, escaped;
 *  · MODEL_TOKEN_DROPPED — a leaked `<|name|>` model token OUTSIDE strings, dropped (inside a text it is the text);
 *  · TRAILING_COMMA — a comma right before `}` or `]` (blanks and leaked model tokens between), dropped;
 *  · KEY_COLON_MOVED — a key written `"name:"` with no colon after it, read as `"name":`;
 *  · QUOTE_DELIMITERS_STRAIGHTENED — outside every straight-quoted string, a typographic opening quote “ or „ at a VALUE's
 *    place (right after an object's `:`, or right after a list's `[` or item-separating `,`, blanks only between) opens a
 *    text that ends at its closing quote (`typographicValueEnd`); both become straight quotes, every straight quote and
 *    backslash inside is escaped and a raw line break, carriage return or tab inside is escaped as RAW_LINE_BREAK
 *    escapes it (and named so). No other character changes. With no such closing quote the opening quote is left as it
 *    is (and nothing decodes). A key's place is never repaired, and a typographic quote inside a straight-quoted string
 *    is that string's own.
 *  · CLOSING_QUOTE_STRAIGHTENED (Task 91j E1) — inside a straight-quoted VALUE, the first ” at a line end beside `,` `}`
 *    or `]` (`closesAtLineEnd`) closes it, read as a straight quote, only when the text cannot end at its first unescaped
 *    straight quote (none is left, or `innerQuoteEnd` refuses it there). A key is never read so.
 * An unterminated string is left as it is (that is CLOSING_BRACKETS's or nobody's case). A string ends at its first
 * unescaped quote; `ends` holds, for each string in order, whether INNER_QUOTE would end it there (`innerQuoteEnd`).
 */
function syntaxClean(text: string): Readonly<{ text: string; made: ReadonlySet<ModelJsonDecodeRepair>; ends: readonly StringEnd[] }> {
  const made = new Set<ModelJsonDecodeRepair>();
  const ends: StringEnd[] = [];
  type Container = { kind: "object" | "array"; expectKey: boolean };
  const stack: Container[] = [];
  /**
   * The cleaned text. Whatever the pass leaves as it is stays in the text and is copied in whole runs: `kept` is where
   * the run not yet copied starts, and `write` copies it up to `to`, writes `changed` in place of the text from `to` to
   * `next`, and starts the next run there (CI-1b: one character at a time made a long reply's reading mostly memory work).
   */
  let out = "";
  let kept = 0;
  const write = (to: number, changed: string, next: number): void => {
    out += kept < to ? `${text.slice(kept, to)}${changed}` : changed;
    kept = next;
  };
  let index = 0;
  /** A value may start here: after an object's `:`, a list's `[` or a list's item-separating `,`, blanks only since. */
  let valueSlot = false;
  /**
   * Once one opening quote at a value's place is left as it is, it stands outside every text and nothing can decode, so
   * no later one is searched (linear, CI-1b).
   */
  let typographicRefused = false;
  /** The opening quotes this pass straightened, by index. */
  const straightened = new Set<number>();
  /**
   * Fix round 1: a straight list item followed by `,` and a typographic opening quote (`["a", “b”]`): `closesValue` does
   * not end it there. Its end counts as a list item's (`ends[end].inArray`) only when that opener was straightened and no
   * later straight quote could end it as one longer text (`lastListItemEnd`); otherwise the reading is ambiguous and the
   * pass refuses it.
   */
  const beforeTypographicItem: { end: number; quote: number; opener: number }[] = [];
  while (index < text.length) {
    const character = text[index]!;
    const top = stack.at(-1);
    if (valueSlot && !typographicRefused && TYPOGRAPHIC_VALUE_CLOSERS.has(character)) {
      const close = typographicValueEnd(text, index);
      if (close === null) {
        typographicRefused = true;
      } else {
        straightened.add(index);
        let body = "";
        for (let cursor = index + 1; cursor < close; cursor += 1) {
          const inner = text[cursor]!;
          if (inner === "\"" || inner === "\\") body += `\\${inner}`;
          else if (inner === "\n" || inner === "\r" || inner === "\t") {
            body += inner === "\n" ? "\\n" : inner === "\r" ? "\\r" : "\\t";
            made.add("RAW_LINE_BREAK");
          } else body += inner;
        }
        write(index, `"${body}"`, close + 1);
        made.add("QUOTE_DELIMITERS_STRAIGHTENED");
        // Its end is the rule's own (a closing quote followed by `,` `}` or `]`), so it passes the word check.
        ends.push({ inObject: true, inArray: true, scanKey: false, scanInArray: top?.kind === "array" });
        valueSlot = false;
        index = close + 1;
        continue;
      }
    }
    if (!isBlank(character)) {
      valueSlot = (character === ":" && top?.kind === "object") || character === "["
        || (character === "," && top?.kind === "array");
    }
    if (character === "\"") {
      const isKey = top?.kind === "object" && top.expectKey;
      // The string's body with its raw breaks escaped: `escapedBody` up to the last raw break, then the text itself from
      // `plain`. With no raw break it is the text's own slice, and the string is left in the run to copy.
      let escapedBody = "";
      let plain = index + 1;
      let escaped = false;
      let rawBreak = false;
      /** CLOSING_QUOTE_STRAIGHTENED: the first ” that may close this text value, the body before it and its raw breaks. */
      let closing: Readonly<{ at: number; body: string; rawBreak: boolean }> | null = null;
      let cursor = index + 1;
      for (; cursor < text.length; cursor += 1) {
        const inner = text[cursor]!;
        if (escaped) { escaped = false; continue; }
        if (inner === "\\") { escaped = true; continue; }
        if (inner === "\"") break;
        if (inner === "\n" || inner === "\r" || inner === "\t") {
          escapedBody += `${text.slice(plain, cursor)}${inner === "\n" ? "\\n" : inner === "\r" ? "\\r" : "\\t"}`;
          plain = cursor + 1;
          rawBreak = true;
          continue;
        }
        if (closing === null && !isKey && inner === TYPOGRAPHIC_CLOSING_QUOTE && closesAtLineEnd(text, cursor + 1)) {
          closing = { at: cursor, body: `${escapedBody}${text.slice(plain, cursor)}`, rawBreak };
        }
      }
      // Task 91j E1: the text cannot end where it would (no straight quote left, or one that cannot end a value here), so
      // the ” at its line end closes it, made straight. No other character changes.
      if (closing !== null && (cursor >= text.length
        || !(top?.kind === "array" ? innerQuoteEnd(text, cursor + 1).inArray : innerQuoteEnd(text, cursor + 1).inObject))) {
        if (closing.rawBreak) made.add("RAW_LINE_BREAK");
        made.add("CLOSING_QUOTE_STRAIGHTENED");
        write(index, `"${closing.body}"`, closing.at + 1);
        // Its end is the rule's own (a closing quote at a line end, beside `,` `}` or `]`), so it passes the word check.
        ends.push({ inObject: true, inArray: true, scanKey: false, scanInArray: top?.kind === "array" });
        index = closing.at + 1;
        continue;
      }
      if (rawBreak) made.add("RAW_LINE_BREAK");
      const body = rawBreak ? `${escapedBody}${text.slice(plain, cursor)}` : null;
      if (cursor >= text.length) {
        if (body !== null) write(index, `"${body}`, cursor);
        index = cursor;
        continue;
      }
      // The body ends with ":" exactly when the text does there (an escaped raw break ends in a letter).
      const movesColon = isKey && text[cursor - 1] === ":" && (body ?? text.slice(index + 1, cursor)).length > 1
        && text[nextSignificant(text, cursor + 1)] !== ":";
      ends.push({ ...innerQuoteEnd(text, cursor + 1), scanKey: isKey, scanInArray: top?.kind === "array" });
      const comma = nextSignificant(text, cursor + 1);
      const opener = nextSignificant(text, comma + 1);
      if (!isKey && text[comma] === "," && TYPOGRAPHIC_VALUE_CLOSERS.has(text[opener] ?? "")) {
        beforeTypographicItem.push({ end: ends.length - 1, quote: cursor, opener });
      }
      if (movesColon) {
        write(index, `"${(body ?? text.slice(index + 1, cursor)).slice(0, -1)}":`, cursor + 1);
        made.add("KEY_COLON_MOVED");
        top!.expectKey = false;
      } else if (body !== null) {
        write(index, `"${body}"`, cursor + 1);
      }
      index = cursor + 1;
      continue;
    }
    const tokenEnd = modelTokenEnd(text, index);
    if (tokenEnd !== null) {
      made.add("MODEL_TOKEN_DROPPED");
      write(index, "", tokenEnd);
      index = tokenEnd;
      continue;
    }
    if (character === ",") {
      const next = nextSignificantPastTokens(text, index + 1);
      if (next === "}" || next === "]") { made.add("TRAILING_COMMA"); write(index, "", index + 1); index += 1; continue; }
      if (top?.kind === "object") top.expectKey = true;
    } else if (character === "{") stack.push({ kind: "object", expectKey: true });
    else if (character === "[") stack.push({ kind: "array", expectKey: false });
    else if (character === "}" || character === "]") stack.pop();
    else if (character === ":" && top?.kind === "object") top.expectKey = false;
    index += 1;
  }
  out = kept === 0 ? text : `${out}${text.slice(kept)}`;
  if (beforeTypographicItem.some((item) => straightened.has(item.opener))) {
    const lastEnd = lastListItemEnd(text);
    for (const item of beforeTypographicItem) {
      if (straightened.has(item.opener) && lastEnd < item.quote) ends[item.end] = { ...ends[item.end]!, inArray: true };
    }
  }
  return Object.freeze({ text: out, made, ends });
}

/**
 * LG-A, BRACKET_INSERTED: one `}` or `]` left out INSIDE the text (MiMo, 2026-10-14: a 16,094-character story whose
 * JSON broke at character 15,642). The scan stops at the first place JSON cannot go on: a value where an object's key
 * belongs, a `:` inside a list, or a closer that does not match. The missing closer is the open container's own. It is
 * tried right before each of that container's commas and right before the stop; the text is accepted only when exactly
 * ONE of those places makes the whole text strict JSON, and that text is returned. Null otherwise, and when the only
 * fault is at the very end (CLOSING_BRACKETS's case). Linear scan plus at most `bracketPlacesMax` strict parses (model
 * text is untrusted, CI-1b).
 */
function insertOneBracket(text: string): string | null {
  type Frame = { close: "}" | "]"; commas: number[]; expectKey: boolean };
  const stack: Frame[] = [];
  let inString = false;
  let escaped = false;
  let stop: Readonly<{ at: number; frame: Frame }> | null = null;
  for (let index = 0; index < text.length && stop === null; index += 1) {
    const character = text[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === "\"") inString = false;
      continue;
    }
    if (isBlank(character)) continue;
    const top = stack.at(-1);
    if (top !== undefined && top.close === "}" && top.expectKey && character !== "\"" && character !== "}") {
      stop = { at: index, frame: top };
    } else if (character === "\"") {
      inString = true;
      if (top !== undefined && top.close === "}" && top.expectKey) top.expectKey = false;
    } else if (character === "{") {
      stack.push({ close: "}", commas: [], expectKey: true });
    } else if (character === "[") {
      stack.push({ close: "]", commas: [], expectKey: false });
    } else if (character === ",") {
      if (top !== undefined) { top.commas.push(index); if (top.close === "}") top.expectKey = true; }
    } else if (character === ":") {
      if (top !== undefined && top.close === "]") stop = { at: index, frame: top };
    } else if (character === "}" || character === "]") {
      if (top === undefined) return null;
      if (top.close !== character) stop = { at: index, frame: top };
      else stack.pop();
    }
  }
  if (stop === null) return null;
  const places = [...stop.frame.commas, stop.at];
  if (places.length > SYNTAX_REPAIR_LIMITS.bracketPlacesMax) return null;
  let found: string | null = null;
  for (const place of places) {
    const candidate = `${text.slice(0, place)}${stop.frame.close}${text.slice(place)}`;
    if (parsed(candidate) === null) continue;
    if (found !== null) return null;
    found = candidate;
  }
  return found;
}

/**
 * NEVER A CHANGED WORD (Task 3 re-review, round 5; Task 3b): every string the pass returns must end where INNER_QUOTE
 * would end it (`ends`), so the pass's texts are INNER_QUOTE's texts, every repair acts outside them (or escapes a line
 * break inside one) and no word of the AI's can change. A key always passes (INNER_QUOTE reads keys strictly); a value
 * passes by its context, object or list. WHICH context:
 *  · the SCAN's (`scanKeepsEveryWord`) whenever the pass made any repair of its own besides BRACKET_INSERTED
 *    (TRAILING_COMMA, MODEL_TOKEN_DROPPED, KEY_COLON_MOVED, RAW_LINE_BREAK): a key passes only where the scan read a key;
 *  · the RETURNED reading's (`readingKeepsEveryWord`) only when BRACKET_INSERTED is the pass's ONLY repair: then
 *    INNER_QUOTE already failed on the very same text, and the one inserted bracket can turn what the scan read as a
 *    list item into a key (the brief's `["a","b","short":{…}` → `["a","b"],"short":{…}`). With another repair beside
 *    it, that turn could make a list VALUE INNER_QUOTE reads (`["a","K":["ok"]` → `r = ["a", 'K":["ok']`) a key.
 */
function scanKeepsEveryWord(ends: readonly StringEnd[]): boolean {
  return ends.every((end) => end.scanKey || (end.scanInArray ? end.inArray : end.inObject));
}

/** The returned reading's context (see `scanKeepsEveryWord`): `reading` is strict JSON whose strings are the scan's, in order. */
function readingKeepsEveryWord(reading: string, ends: readonly StringEnd[]): boolean {
  type Container = { kind: "object" | "array"; expectKey: boolean };
  const stack: Container[] = [];
  let ordinal = 0;
  for (let index = 0; index < reading.length; index += 1) {
    const character = reading[index]!;
    const top = stack.at(-1);
    if (character === "\"") {
      const end = ends[ordinal];
      ordinal += 1;
      if (end === undefined) return false;
      const isKey = top?.kind === "object" && top.expectKey;
      if (!isKey && !(top?.kind === "array" ? end.inArray : end.inObject)) return false;
      for (index += 1; index < reading.length && reading[index] !== "\""; index += 1) if (reading[index] === "\\") index += 1;
    } else if (character === "{") stack.push({ kind: "object", expectKey: true });
    else if (character === "[") stack.push({ kind: "array", expectKey: false });
    else if (character === "}" || character === "]") stack.pop();
    else if (character === ":" && top?.kind === "object") top.expectKey = false;
    else if (character === "," && top?.kind === "object") top.expectKey = true;
  }
  return true;
}

/**
 * LG-A (spec 2026-10-15, L31): THE SYNTAX PASS on one object's text, which opens with `{`: `syntaxClean`, then strict JSON
 * on the cleaned text; only for a reply that finished normally, then (vi) CLOSING_BRACKETS on the cleaned text, then
 * BRACKET_INSERTED (never when `bracketRepairs` is false: the object read after prose must decode whole). Null when
 * nothing decodes to one object, and (never a changed word) when the reading has a string that INNER_QUOTE would not end
 * where the pass ends it (`scanKeepsEveryWord`, or `readingKeepsEveryWord` when BRACKET_INSERTED is the only repair).
 */
function syntaxRepairObject(base: string, reply: ModelReplyFacts | undefined, bracketRepairs: boolean):
  Readonly<{ value: unknown; made: ReadonlySet<ModelJsonDecodeRepair> }> | null {
  const cleaned = syntaxClean(base);
  const reading = (): Readonly<{ text: string; more: readonly ModelJsonDecodeRepair[] }> | null => {
    if (cleaned.made.size > 0 && parsed(cleaned.text) !== null) return { text: cleaned.text, more: [] };
    if (!bracketRepairs || !modelReplyFinishedNormally(reply)) return null;
    const closed = cleaned.made.size > 0 ? closeOpenBrackets(cleaned.text) : null;
    if (closed !== null && parsed(closed) !== null) return { text: closed, more: ["CLOSING_BRACKETS"] };
    const inserted = insertOneBracket(cleaned.text);
    return inserted === null ? null : { text: inserted, more: ["BRACKET_INSERTED"] };
  };
  const found = reading();
  if (found === null) return null;
  const bracketOnly = cleaned.made.size === 0 && found.more.includes("BRACKET_INSERTED");
  if (!(bracketOnly ? readingKeepsEveryWord(found.text, cleaned.ends) : scanKeepsEveryWord(cleaned.ends))) return null;
  const value = parsed(found.text);
  if (value === null || !isPlainObject(value.value)) return null;
  return Object.freeze({ value: value.value, made: new Set<ModelJsonDecodeRepair>([...cleaned.made, ...found.more]) });
}

/**
 * Fix round 3 (review 2026-10-16): the ONE object of a reply that opens with prose, or null. The reply must have exactly
 * the shape "prose with no brace, one object, optional prose with no brace": the object runs from the reply's first `{`
 * to its last `}`, with no `}` before it and no `{` after it. The brace-span scanner (`modelJsonObjectSpans`) is never
 * used here: it reads only straight quotes, so an odd straight quote inside a typographic text („da" or an inch mark 5")
 * would cut the object in the wrong place. A brace in the prose before the object can only be read as the object's
 * own start, and that text must then decode whole as one object. Linear: indexOf and slices only (CI-1b).
 */
function objectAfterProse(text: string): string | null {
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first <= 0 || last < first) return null;
  if (text.slice(0, first).includes("}") || text.slice(last + 1).includes("{")) return null;
  return text.slice(first, last + 1);
}

/**
 * LG-A (spec 2026-10-15, L31): THE SYNTAX PASS, the tolerant decode's last step and the judge's (s04.ts), on the body of
 * one code fence (named CODE_FENCE too), else the whole reply, trimmed (`syntaxRepairObject`). A reply cut off at its
 * token ceiling is never repaired. A reply that opens with `{` is read whole, as before. Fix rounds 2-3 (practice debate
 * 2026-10-16, GLM's reply opened with an echoed fence line): a reply that opens with anything else is read only when it
 * has one object after prose (`objectAfterProse`); that object must decode WHOLE, with no bracket repair (CLOSING_BRACKETS
 * and BRACKET_INSERTED treat the text's end as the reply's end), and OUTERMOST_OBJECT is named too. Every other rule of
 * the pass applies to it as to a whole reply. Null when nothing decodes to one object: that reply goes on to the
 * structure-repair call, which keeps every word. The repairs are named once each, in MODEL_JSON_REPAIRS order.
 */
export function modelJsonSyntaxRepair(content: string, reply?: ModelReplyFacts):
  Readonly<{ value: unknown; repairs: readonly ModelJsonDecodeRepair[] }> | null {
  if (reply?.finishReason === TRUNCATED_FINISH_REASON) return null;
  const fenced = modelJsonFenceBody(content);
  const base = (fenced ?? content).trim();
  const opensWithObject = base.startsWith("{");
  const object = opensWithObject ? base : objectAfterProse(base);
  if (object === null) return null;
  const found = syntaxRepairObject(object, reply, opensWithObject);
  if (found === null) return null;
  const made = new Set<ModelJsonDecodeRepair>([...found.made, ...(fenced === null ? [] : ["CODE_FENCE" as const]),
    ...(opensWithObject ? [] : ["OUTERMOST_OBJECT" as const])]);
  return Object.freeze({ value: found.value, repairs: Object.freeze(MODEL_JSON_REPAIRS.filter((kind) => made.has(kind))) });
}

/**
 * THE TOLERANT DECODE. In order: (i) strict JSON; (ii) the body of one code fence; (iii) the outermost object
 * when prose stands around it; (iv) the straight quotes inside string values that cannot end them, escaped;
 * (v) one stray straight quote before the final closing brackets, dropped; (vi) only when the reply finished
 * normally, the brackets still open at the very end, closed. (iv) to (vi) read the fence's body when there is one
 * (`modelJsonLateRepair`). (vii) Last, only when the caller hands `options.trailingObjectAccepted` and the reply
 * finished normally, the one object that ends a reply opening with prose (`trailingObject`), returned only when that
 * check accepts it. Being last, it never changes how a reply any earlier step decodes is read. (viii) LG-A: the syntax
 * pass (`modelJsonSyntaxRepair`), last. One repair at most before (viii), which may name several (`repairs`); the
 * first that decodes wins. A reply cut off at its token ceiling (`length`) is decoded strictly or not at all. A
 * failure carries the strict parser's own error, as before this decode existed.
 */
export function decodeModelJson(content: string, reply?: ModelReplyFacts, options?: ModelJsonDecodeOptions): ModelJsonDecoded {
  let strictError: string;
  try {
    return Object.freeze({ ok: true, value: JSON.parse(content), repair: null });
  } catch (error) {
    strictError = error instanceof Error ? error.message : String(error);
  }
  const failed: ModelJsonDecoded = Object.freeze({ ok: false, error: strictError });
  if (reply?.finishReason === TRUNCATED_FINISH_REASON) return failed;
  const accept = (value: unknown, repair: typeof MODEL_JSON_REPAIRS[number]): ModelJsonDecoded => Object.freeze({ ok: true, value, repair });
  const fenced = modelJsonFenceBody(content);
  if (fenced !== null) {
    const body = parsed(fenced);
    if (body !== null) return accept(body.value, "CODE_FENCE");
  }
  const outermost = outermostObject(content);
  if (outermost !== null) return accept(outermost.value, "OUTERMOST_OBJECT");
  const late = modelJsonLateRepair(content, reply);
  if (late !== null) return accept(late.value, late.repair);
  const accepts = options?.trailingObjectAccepted;
  if (accepts !== undefined && modelReplyFinishedNormally(reply)) {
    const trailing = trailingObject(content);
    if (trailing !== null && accepts(trailing.value)) return accept(trailing.value, "TRAILING_OBJECT");
  }
  // LG-A: the syntax pass, last, so no reply an earlier repair reads is read differently.
  const syntax = modelJsonSyntaxRepair(content, reply);
  if (syntax === null) return failed;
  return Object.freeze({ ok: true, value: syntax.value, repair: syntax.repairs[0]!,
    ...(syntax.repairs.length > 1 ? { repairs: syntax.repairs } : {}) });
}

/**
 * Story format robustness (2026-10-12), shared by every structured step since all-steps format robustness
 * (2026-10-12): the classifier a call hands the gateway, remembering how the reply it accepted ended and which
 * repair the tolerant decode needed (`jsonRepair` on its classification). The caller then reads the accepted
 * content exactly as the classifier read it (the last repair depends on how the reply ended). A gateway that never
 * classifies leaves nothing remembered: the content is then read with the ending unknown, so the last repair is
 * never made for it.
 */
export function rememberingAcceptedReply(classify: (content: string, reply: ModelReplyFacts | undefined) => ContentClassification) {
  type Accepted = Readonly<{ reply: ModelReplyFacts | undefined; repair: ModelJsonRepair | null; repairs: readonly ModelJsonRepair[] }>;
  let accepted: (Accepted & Readonly<{ content: string }>) | null = null;
  return Object.freeze({
    classifyContent: (content: string, reply?: ModelReplyFacts): ContentClassification => {
      const classified = classify(content, reply);
      if (classified.parseStatus === "PARSED") {
        accepted = Object.freeze({ content, reply, repair: classified.jsonRepair ?? null, repairs: contentRepairsOf(classified) });
      }
      return classified;
    },
    acceptedAs: (content: string): Accepted =>
      accepted !== null && accepted.content === content
        ? Object.freeze({ reply: accepted.reply, repair: accepted.repair, repairs: accepted.repairs })
        : Object.freeze({ reply: undefined, repair: null, repairs: Object.freeze([]) })
  });
}
