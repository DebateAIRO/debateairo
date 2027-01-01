import { readFileSync, readdirSync, writeFileSync } from "node:fs";

/**
 * Builds packages/kernel/src/reply-language-letters.ts: for each language whose own abbreviation may be read as another
 * language's small word (`OWN_ABBREVIATIONS`), which letters and runs of two or three letters speak for it and which against it.
 *
 * It learns from the website's own texts in all 25 Latin-script languages and from debate-style sentences written for this
 * (debate-sentences.json), never from anyone's debate. Short runs of words of the language and of the others are shown one after
 * the other, and the weights move until the two are told apart; the runs that matter little are then left out and the rest are
 * weighed once more. The draw is seeded, so the same texts always give the same table.
 *
 *   pnpm exec tsx tools/reply-language-letters/build.ts
 *
 * BUILDING IT AGAIN IS A CHANGE OF THE RULE, not routine. A translator's edit does not need it, and one sentence more in one
 * language moves most of that language's weights, so verdicts change. Build only on purpose, then measure again which good
 * replies are refused and which wrong-language ones pass, set the limits of `ENOUGH_EVIDENCE` anew, and keep
 * tests/unit/reply-language-letters.test.ts (it holds the table's fingerprint) and
 * tests/unit/reply-language-own-abbreviations.test.ts green.
 */
const ROOT = new URL("../../", import.meta.url);
const LANGUAGES = ["cs", "da", "de", "en", "es", "et", "fi", "fr", "ga", "hr", "hu", "id", "it", "lt", "lv", "mt", "nl", "pl", "pt", "ro",
  "sk", "sl", "sv", "tr", "vi"] as const;
/** The languages with a table, each with the languages most easily taken for it, which are shown more often. */
const TABLES: Readonly<Record<string, readonly string[]>> = {
  de: ["nl", "da", "hu", "sl"], et: ["fi", "es", "hu"], hu: ["tr", "fi"], lt: ["lv", "it", "id", "es"], lv: ["lt", "es", "tr", "hr"],
  pl: ["cs", "sk", "es", "it"], ro: ["it", "es", "pt"]
};
const RUNS_KEPT = 2500;
const EXAMPLES = 1_200_000;

const strings = (value: unknown): string[] => typeof value === "string" ? [value]
  : typeof value === "object" && value !== null ? Object.values(value).flatMap(strings) : [];

function siteTexts(language: string): string[] {
  const messages = new URL(`apps/ui/messages/${language}/`, ROOT);
  const texts = readdirSync(messages).filter((name) => name.endsWith(".json") && name !== "staff.json").sort()
    .flatMap((name) => strings(JSON.parse(readFileSync(new URL(name, messages), "utf8"))));
  if (language !== "en") {
    const legal = new URL(`apps/ui/lib/legal/${language}/`, ROOT);
    for (const name of readdirSync(legal).filter((file) => file.endsWith(".ts")).sort()) {
      for (const match of readFileSync(new URL(name, legal), "utf8").matchAll(/text: "((?:[^"\\]|\\.)*)"/gu)) texts.push(JSON.parse(`"${match[1]}"`) as string);
    }
  }
  return [...new Set(texts.map((text) => text.replace(/\{[^}]*\}|<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim()).filter((text) => text.length > 20))];
}

/** A text's words in small letters; a word all in capitals is an abbreviation and teaches no spelling. */
const wordsOf = (text: string): string[] => (text.normalize("NFC").match(/(?<![\p{L}\p{M}\p{N}])\p{L}[\p{L}\p{M}]*(?![\p{L}\p{M}\p{N}])/gu) ?? [])
  .filter((word) => word.length === 1 ? word !== "I" : !/^\p{Lu}+$/u.test(word)).map((word) => word.toLocaleLowerCase("en-US"));

/** The letter runs of a word, one to three letters long, "_" standing for the word's edge. */
function runsOf(word: string): string[] {
  const letters = [...`_${word}_`];
  const runs: string[] = [];
  for (let length = 1; length <= 3; length += 1) {
    for (let at = 0; at + length <= letters.length; at += 1) runs.push(letters.slice(at, at + length).join(""));
  }
  return runs.filter((run) => run !== "_");
}

let seed = 5;
/** A seeded draw below `limit` (mulberry32). */
function draw(limit: number): number {
  seed = (seed + 0x6D2B79F5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
}

const SENTENCES = JSON.parse(readFileSync(new URL("debate-sentences.json", import.meta.url), "utf8")) as Record<string, string[]>;
const site = Object.fromEntries(LANGUAGES.map((language) => [language, siteTexts(language).flatMap(wordsOf)]));
const different = Object.fromEntries(LANGUAGES.map((language) => [language, [...new Set(site[language])]]));
const sentences = Object.fromEntries(Object.entries(SENTENCES).map(([language, texts]) => [language, texts.flatMap(wordsOf)]));

function learn(language: string, near: readonly string[], kept: ReadonlySet<string> | null): Map<string, number> {
  const others = LANGUAGES.filter((other) => other !== language);
  const weights = new Map<string, number>();
  const seen = new Map<string, number>();
  for (let example = 0; example < EXAMPLES; example += 1) {
    const own = draw(100) < 40;
    const from = own ? language : draw(100) < 10 && language !== "en" ? "en" : draw(100) < 35 ? near[draw(near.length)]! : others[draw(others.length)]!;
    const kind = draw(100);
    const source = kind < 20 && sentences[from] !== undefined ? sentences[from]! : kind < 55 ? different[from]! : site[from]!;
    const length = 1 + draw(3);
    const at = draw(source.length - length);
    const runs = new Map<string, number>();
    for (const word of source.slice(at, at + length)) {
      for (const run of runsOf(word)) if (kept === null || kept.has(run)) runs.set(run, (runs.get(run) ?? 0) + 1);
    }
    let sum = 0;
    for (const [run, times] of runs) sum += (weights.get(run) ?? 0) * times;
    const error = (own ? 1 : 0) - 1 / (1 + Math.exp(-sum));
    if (Math.abs(error) < 0.02) continue;
    for (const [run, times] of runs) {
      const step = error * times;
      const history = (seen.get(run) ?? 1) + step * step;
      seen.set(run, history);
      weights.set(run, ((weights.get(run) ?? 0) + 0.3 * step / Math.sqrt(history)) * (1 - 2e-5));
    }
  }
  return weights;
}

function mostTelling(language: string, weights: ReadonlyMap<string, number>): ReadonlySet<string> {
  const share = new Map<string, number>();
  for (const other of LANGUAGES) {
    const words = site[other]!;
    for (const word of words) for (const run of runsOf(word)) share.set(run, (share.get(run) ?? 0) + (other === language ? 8 : 1) / words.length);
  }
  return new Set([...weights].map(([run, weight]) => [run, Math.abs(weight) * (share.get(run) ?? 0) ** 0.7] as const)
    .sort((left, right) => right[1] - left[1]).slice(0, RUNS_KEPT).map(([run]) => run));
}

const lines: string[] = [];
for (const [language, near] of Object.entries(TABLES)) {
  const weights = learn(language, near, mostTelling(language, learn(language, near, null)));
  const byWeight = new Map<number, string[]>();
  for (const [run, weight] of weights) {
    const tenths = Math.round(weight * 10);
    if (tenths !== 0) byWeight.set(tenths, [...(byWeight.get(tenths) ?? []), run]);
  }
  lines.push(`  ${language}: [`, ...[...byWeight].sort(([left], [right]) => left - right)
    .map(([tenths, runs]) => `    [${tenths}, ${JSON.stringify(runs.sort().join(" "))}],`), "  ],");
}

writeFileSync(new URL("packages/kernel/src/reply-language-letters.ts", ROOT), `/**
 * THE LETTER TABLES of the reply-language check (./reply-language.ts): for each language whose own abbreviation may be read as
 * another language's small word, which letters and runs of two or three letters its words are written with, against the other
 * Latin-script interface languages. Each line is a weight, in tenths, and the runs that have it; "_" is the edge of a word. A
 * weight above zero speaks for the language, one below against it.
 *
 * Generated by tools/reply-language-letters/build.ts from the website's own translations; never edited by hand.
 */
export const REPLY_LETTER_PATTERNS: Readonly<Record<string, readonly (readonly [number, string])[]>> = Object.freeze({
${lines.join("\n").replace(/,$/u, "")}
});

const WEIGHTS = new Map<string, ReadonlyMap<string, number>>();

function weightsOf(tag: string): ReadonlyMap<string, number> | undefined {
  if (!Object.hasOwn(REPLY_LETTER_PATTERNS, tag)) return undefined;
  let weights = WEIGHTS.get(tag);
  if (weights === undefined) {
    weights = new Map(REPLY_LETTER_PATTERNS[tag]!.flatMap(([tenths, runs]) => runs.split(" ").map((run) => [run, tenths / 10] as const)));
    WEIGHTS.set(tag, weights);
  }
  return weights;
}

/** How far a word in small letters is spelled as \`tag\`'s language spells: above zero for it, below against it, 0 without a table. */
export function letterPatternScore(tag: string, word: string): number {
  const weights = weightsOf(tag);
  if (weights === undefined) return 0;
  const letters = [..."_", ...word, "_"];
  let score = 0;
  for (let at = 0; at < letters.length; at += 1) {
    let run = "";
    for (let length = 0; length < 3 && at + length < letters.length; length += 1) {
      run += letters[at + length]!;
      score += weights.get(run) ?? 0;
    }
  }
  return score;
}
`);
