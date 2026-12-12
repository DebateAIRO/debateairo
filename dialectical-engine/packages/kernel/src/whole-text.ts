/**
 * TEXT THAT STAYS WHOLE. A JavaScript string counts UTF-16 code units, and a character outside the basic plane (an emoji, many CJK
 * characters) is two of them, a "high" half and a "low" half. Two things go wrong when text is handled by length:
 * - a cut by length can split such a character, and the prompt then carries half of it (`\ud83d` with no second half), which some
 *   vendors refuse as an invalid request (`cutOnWholeCharacters` never splits one, as the shown-quote cut in @debateai/contract
 *   never does);
 * - PostgreSQL refuses the null character in `text` and `jsonb`, and a lone half in `jsonb`, so an AI's text holding one would make a
 *   plain-column write fail and the run with it (`wellFormedText`, `wellFormedDeep` remove the one and repair the other first).
 */

const isHighHalf = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;

/**
 * `text` cut to at most `maxUnits` code units, never inside a two-part character: when the cut would keep only the first half of one,
 * that half goes too. Text already within the limit comes back as it is. The limit is in code units, as the `.slice` it replaces
 * counted, so every limit that held before still holds.
 */
export function cutOnWholeCharacters(text: string, maxUnits: number): string {
  if (!Number.isSafeInteger(maxUnits) || maxUnits < 0) throw new RangeError("TEXT_CUT_LIMIT_INVALID");
  if (text.length <= maxUnits) return text;
  const end = maxUnits > 0 && isHighHalf(text.charCodeAt(maxUnits - 1)) ? maxUnits - 1 : maxUnits;
  return text.slice(0, end);
}

/**
 * A lone half. Read with the `u` flag, a whole two-part character is one character above U+FFFF, so only a half that stands alone
 * falls in this range.
 */
const LONE_HALF = /[\uD800-\uDFFF]/gu;

/** `text` with every null character removed and every lone half replaced by U+FFFD: what a PostgreSQL text or jsonb column accepts. */
export function wellFormedText(text: string): string {
  return text.replace(/\u0000/gu, "").replace(LONE_HALF, "\uFFFD");
}

/**
 * `value` with every string in it made well formed (`wellFormedText`), object keys included, in a new value; numbers, booleans, null
 * and undefined as they are. For what is written to a jsonb column with `JSON.stringify`. A value with nothing to change comes back
 * equal (not always the same object).
 */
export function wellFormedDeep<T>(value: T): T {
  if (typeof value === "string") return wellFormedText(value) as T;
  if (Array.isArray(value)) return value.map((item: unknown) => wellFormedDeep(item)) as T;
  if (value !== null && typeof value === "object") {
    const plain = Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null;
    if (!plain) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [wellFormedText(key), wellFormedDeep(item)])) as T;
  }
  return value;
}
