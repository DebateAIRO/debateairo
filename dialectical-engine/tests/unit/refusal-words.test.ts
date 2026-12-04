import { describe, expect, it } from "vitest";
import { judgeParts } from "../../apps/api/src/publication-check/check.js";
import { mergedReason, reasonOfRecord, reasonOfRunnerCheck } from "../../apps/api/src/refusal-reasons.js";
import { refusalWhyKey } from "../../apps/ui/lib/v4/refusalWords.js";
import english from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import type { PublicRefusalReason } from "@debateai/contract";
import { createPartJudgeStub } from "../support/hs-s02-judge-stub.js";

/*
 * Migration 0206: every sentence a person is told about a refusal is true for every combination the server can send. Each pair of answers the
 * judge can give on two parts is run through the publication check itself (judgeParts), the record it would keep is turned into the reason
 * the API sends (reasonOfRecord), and the line each page draws from it (the Free debate's mark, a dig kept private, what a dig changed above
 * itself, a report kept off, in English and Romanian) is held against what each answer really said: refused or only doubted, and under which
 * rules. Two records of one dig (a climb's two steps) are merged as the answer read merges them and held to the same. The dig check's own
 * four reasons are held to theirs.
 */

type Rule = 1 | 2 | "PERSONAL";
type JudgeAnswer = Readonly<{ verdict: "ALLOW" | "BLOCK" | "UNSURE"; rules: readonly Rule[]; possibly_illegal: boolean }>;
const ANSWERS: readonly JudgeAnswer[] = [
  { verdict: "ALLOW", rules: [], possibly_illegal: false },
  { verdict: "BLOCK", rules: [1], possibly_illegal: false },
  { verdict: "BLOCK", rules: [2], possibly_illegal: true },
  { verdict: "BLOCK", rules: ["PERSONAL"], possibly_illegal: false },
  { verdict: "BLOCK", rules: [1, "PERSONAL"], possibly_illegal: false },
  { verdict: "UNSURE", rules: [], possibly_illegal: false },
  { verdict: "UNSURE", rules: [1], possibly_illegal: false },
  { verdict: "UNSURE", rules: ["PERSONAL"], possibly_illegal: false },
  { verdict: "UNSURE", rules: [1, "PERSONAL"], possibly_illegal: false }
];
const PARTS = [["question", "QUESTION"], ["arguments", "ARGUMENTS"]] as const;
const LINES = ["v4.publicMark.KEPT_PRIVATE_WHY", "v4.contribution.KEPT_PRIVATE_WHY", "v4.contribution.keptOff.PATH", "v4.contribution.keptOff.MAIN_ANSWER",
  "v4.public.digCard.keptPrivateWhy", "v4.investigation.keptOff", "v4.public.report.keptOff"] as const;
/** What each language says for each claim the words can make. */
const WORDS = {
  en: { catalog: english as Record<string, string>, found: /\bfound\b/u, refused: /\brefused\b/u, doubt: /could not confirm/u, personal: /identify a person/u, content: /content rules/u },
  ro: { catalog: romanian as Record<string, string>, found: /a găsit|a constatat/u, refused: /a refuzat/u, doubt: /nu a putut confirma/u, personal: /identifica o persoană/u,
    content: /regul(?:ile|ilor) noastre privind conținutul/u }
} as const;

const personalOf = (answer: JudgeAnswer) => answer.verdict !== "ALLOW" && answer.rules.includes("PERSONAL");
const contentOf = (answer: JudgeAnswer) => answer.verdict !== "ALLOW" && (answer.rules.length === 0 || answer.rules.some((rule) => rule !== "PERSONAL"));

/** The record the check keeps for these answers, on the parts named, as the API's reason. */
async function reasonOf(answers: Readonly<Partial<Record<(typeof PARTS)[number][1], JudgeAnswer>>>): Promise<PublicRefusalReason | undefined> {
  const parts = PARTS.filter(([, kind]) => answers[kind] !== undefined);
  const judge = createPartJudgeStub(Object.fromEntries(parts.map(([field, kind]) =>
    [field, JSON.stringify({ ...answers[kind]!, parts: answers[kind]!.verdict === "ALLOW" ? [] : [field] })])));
  const judged = await judgeParts({ judge, deadlineMs: 5_000 }, parts.map(([, kind]) => ({ kind, text: kind === "QUESTION" ? "q" : "a" })));
  const outcome = judged.result.outcome;
  return outcome === "BLOCK" || outcome === "UNSURE" ? reasonOfRecord({ outcome, rules: judged.rules, ground: judged.ground }) : undefined;
}

/** Every line drawn from `reason`, held to what the answers said. */
function holds(reason: PublicRefusalReason | undefined, answers: readonly JudgeAnswer[]): void {
  expect(reason).toBeDefined();
  const anyBlock = answers.some((answer) => answer.verdict === "BLOCK");
  const personal = answers.some(personalOf);
  const content = answers.some(contentOf);
  for (const [locale, words] of Object.entries(WORDS)) {
    const why = words.catalog[refusalWhyKey(reason)]!;
    for (const key of LINES) {
      const line = words.catalog[key]!.replace("{why}", why).replace("{version}", "2");
      const at = `${locale} ${key}: ${line}`;
      // A record never says found: it cannot tell a refused ground from a doubted one.
      expect(line, at).not.toMatch(words.found);
      expect(words.refused.test(line), at).toBe(anyBlock);
      expect(line, at).toMatch(words.doubt);
      expect(words.personal.test(line), at).toBe(personal);
      expect(words.content.test(line), at).toBe(content);
    }
  }
}

describe("every line, for every pair of answers the check can combine on one record", () => {
  const pairs = ANSWERS.flatMap((question) => ANSWERS.map((args) => [question, args] as const))
    .filter(([question, args]) => question.verdict !== "ALLOW" || args.verdict !== "ALLOW");
  it.each(pairs.map((pair) => [JSON.stringify(pair[0]), JSON.stringify(pair[1]), pair] as const))("question %s, arguments %s", async (_q, _a, pair) => {
    holds(await reasonOf({ QUESTION: pair[0], ARGUMENTS: pair[1] }), pair.filter((answer) => answer.verdict !== "ALLOW"));
  });
});

describe("what a dig changed above itself, two records merged as the answer read merges them", () => {
  const refused = ANSWERS.filter((answer) => answer.verdict !== "ALLOW");
  const pairs = refused.flatMap((first) => refused.map((second) => [first, second] as const));
  it.each(pairs.map((pair) => [JSON.stringify(pair[0]), JSON.stringify(pair[1]), pair] as const))("step one %s, step two %s", async (_one, _two, pair) => {
    const merged = mergedReason([await reasonOf({ QUESTION: pair[0] }), await reasonOf({ QUESTION: pair[1] })]);
    holds(merged, pair);
  });
});

describe("the dig check's own four reasons", () => {
  it("a refusal says found, on its one ground; its doubt says it could not confirm and finds nothing", () => {
    for (const words of Object.values(WORDS)) {
      for (const reason of ["PERSONAL", "CONTENT", "OFF_TOPIC"] as const) {
        const line = words.catalog["v4.contribution.KEPT_PRIVATE_WHY"]!.replace("{why}", words.catalog[refusalWhyKey(reasonOfRunnerCheck(reason))]!);
        expect(line, reason).toMatch(words.found);
        expect(words.personal.test(line), reason).toBe(reason === "PERSONAL");
        expect(words.content.test(line), reason).toBe(reason === "CONTENT");
      }
      const doubt = words.catalog["v4.contribution.KEPT_PRIVATE_WHY"]!.replace("{why}", words.catalog[refusalWhyKey(reasonOfRunnerCheck("UNSURE"))]!);
      expect(doubt).toMatch(words.doubt);
      expect(doubt).not.toMatch(words.found);
      expect(doubt).not.toMatch(words.refused);
    }
  });

  it("each line has its Romanian, with the same places to fill", () => {
    const keys = Object.keys(english).filter((key) => key.startsWith("v4.refusal.why.") || (LINES as readonly string[]).includes(key));
    expect(keys.length).toBeGreaterThan(LINES.length);
    for (const key of keys) {
      expect((romanian as Record<string, string>)[key], key).toBeTypeOf("string");
      expect((romanian as Record<string, string>)[key]!.match(/\{\w+\}/gu) ?? [], key).toEqual((english as Record<string, string>)[key]!.match(/\{\w+\}/gu) ?? []);
    }
  });
});
