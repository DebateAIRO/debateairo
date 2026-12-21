import { DEBATE_RESULT_LIMITS, type DebateResult } from "@debateai/contract";

/**
 * Intent first, part 3a (plan decision 7): THE AMOUNTS CHECK, code only, no AI. An amount is a run of decimal digits in any script
 * (`\p{Nd}`), each digit read as its value, so Arabic-Indic, Devanagari or full-width digits equal the ASCII ones; every other character
 * ends a run (a separator such as `.`, `,`, `-`, `/` or a space too: `26-28 °C` is 26 and 28, `1,5` is 1 and 5). The unit is ignored and a
 * number written as words is not checked. Runs are compared WHOLE: 500 is not found inside 1500, nor 1500 in 500.
 *
 * A line of the result's parts is listed when at least one of its runs is in none of the sources (the question line and the person's
 * answers, every path's settled, line and summary, the root statements, the points, the page extracts given to the build:
 * `ResultMaterial.amountSources`). The page shows the listed lines as amounts that come from the AI that wrote the result.
 */

const DIGIT_RUNS = /\p{Nd}+/gu;
const DIGIT = /^\p{Nd}$/u;
const isDigit = (codePoint: number): boolean => codePoint >= 0 && DIGIT.test(String.fromCodePoint(codePoint));
const digitValues = new Map<number, number>();

/**
 * A decimal digit's value. Unicode keeps every set of decimal digits as ten code points in a row, 0 to 9 (a stability rule of
 * General_Category Nd), and sets can sit side by side (the mathematical digits): the value is the place in its row of digits, counted in
 * tens from the row's first code point.
 */
function digitValue(codePoint: number): number {
  const known = digitValues.get(codePoint);
  if (known !== undefined) return known;
  let first = codePoint;
  while (isDigit(first - 1)) first -= 1;
  const value = (codePoint - first) % 10;
  digitValues.set(codePoint, value);
  return value;
}

/** Each run of digits of `text`, in order (repeats kept), written in ASCII digits. */
export function amountRunsOf(text: string): string[] {
  return [...text.matchAll(DIGIT_RUNS)].map((match) => {
    if (/^[0-9]+$/u.test(match[0])) return match[0];
    return [...match[0]].map((digit) => String(digitValue(digit.codePointAt(0)!))).join("");
  });
}

/**
 * The lines of the result's parts, in order and each once, with at least one run found as a whole run in no source; at most every line
 * of every part. Headings are not checked. Runs are compared as written, leading zeros included: `05` is not `5`, so a line saying
 * `05:30` is listed against a source that says only `5:30`.
 */
export function unarguedAmountLines(result: Pick<DebateResult, "parts">, sources: readonly string[]): string[] {
  const argued = new Set(sources.flatMap(amountRunsOf));
  const listed: string[] = [];
  const seen = new Set<string>();
  for (const part of result.parts) {
    for (const line of part.lines) {
      if (seen.has(line)) continue;
      seen.add(line);
      if (amountRunsOf(line).some((run) => !argued.has(run))) listed.push(line);
    }
  }
  return listed.slice(0, DEBATE_RESULT_LIMITS.partsMax * DEBATE_RESULT_LIMITS.linesPerPartMax);
}
