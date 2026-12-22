// A point is "Sure" only when an AI of another company checked it, at EVERY reader of the quality limit, so the page, the PDF, the
// public list and a dig's marks never disagree: the report's words (trust-words.ts), the public dig marks (public-dig-sources.ts), the
// public list's mix (web.ts publicTrustCounts), a rewritten path's words (path-rewrites.ts). The path words sealed at write and the
// main word are never "Sure" in a one-company debate, whoever checked (path-outcome.ts oneCompanyTrustWord), nor the label
// (verdictDerivationOfPaths). Each reader is fed the same points, checked by another company and by the writer's own; then a sweep of
// the source finds every call of the rule and asks that it passes the fact. Made-up data only.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { oneCompanyTrustWord, pathTrustWordOf, publicTrustCounts, type TrustRulePoint, type TrustWord, type WebSource } from "@debateai/contract";
import { rewriteTrustOf, verdictDerivationOfPaths, type DebatePoints } from "@debateai/serve";
import { publicDigCheckedOf, readPublicDigChecked } from "../../apps/runner/src/public-dig-sources.js";
import { trustRulePointOf, trustWordsFrom, trustWordsOf, type PointTrustFacts, type PointTrustWords } from "../../apps/runner/src/trust-words.js";

const STRONG: ReadonlySet<TrustWord | null> = new Set<TrustWord | null>(["SURE", "SURE_FOR_CASE"]);
/** A reasoned point a second AI agreed with (Sure for the case named) and a looked-up one checked on the web (Sure), fresh. */
const factsBy = (writerMaker: string | null, checkerMaker: string | null): readonly PointTrustFacts[] => [
  { nodeId: "n-reasoned", wayOfKnowing: "REASONING", locator: null, outcome: "agree", staleness: "FRESH", writerMaker, checkerMaker },
  { nodeId: "n-looked-up", wayOfKnowing: "LOOKED_UP", locator: "S1-1", outcome: "agree", staleness: "FRESH", writerMaker, checkerMaker }
];
/** The points' companies not read, as a reader that knows the receipt alone; checked by another company; checked by the writer's own. */
const facts = factsBy(null, null);
const byAnother = factsBy("DeepSeek", "Anthropic");
const bySame = factsBy("DeepSeek", "DeepSeek");
const asRulePoint = (fact: PointTrustFacts, checked: boolean): TrustRulePoint => trustRulePointOf(fact, checked);
const wordsAndGrey = (read: PointTrustWords) => [[...read.words.values()], [...read.sameCompanyAgreed]];
const BOTH_GREY = [[], ["n-reasoned", "n-looked-up"]];
const BOTH_SURE = [["SURE_FOR_CASE", "SURE"], []];
const source: WebSource = { extract_id: "S1-1", quote: "What the harbour says.", title: "About the harbour", site: "harbour.example",
  link: "https://harbour.example/page", read_depth: "WHOLE", explanation: { text: "The harbour counts the boats.", language: "en" },
  published_on: "2026-09-30" };

describe("every reader of the quality limit, several companies and one", () => {
  it("the report's and the PDF's words: Sure and Sure for the case named from another company; the grey mark from the same one", () => {
    const labels = new Set(["S1-1"]);
    expect(wordsAndGrey(trustWordsFrom(facts, labels, false, false))).toEqual(BOTH_SURE);
    expect(wordsAndGrey(trustWordsFrom(facts, labels, false, true))).toEqual(BOTH_GREY);
    for (const oneCompany of [false, true]) {
      expect(wordsAndGrey(trustWordsFrom(byAnother, labels, false, oneCompany))).toEqual(BOTH_SURE);
      expect(wordsAndGrey(trustWordsFrom(bySame, labels, false, oneCompany))).toEqual(BOTH_GREY);
    }
    // One point of each kind in the same debate, and one nobody checked: each says who checked it, the last nothing.
    const mixed = [byAnother[0]!, bySame[1]!, { ...bySame[0]!, nodeId: "n-unchecked", outcome: null, checkerMaker: null }];
    expect(wordsAndGrey(trustWordsFrom(mixed, labels, false, true))).toEqual([["SURE_FOR_CASE"], ["n-looked-up"]]);
    // A dispute or a check that could not tell is still argued, never grey, whoever checked.
    for (const outcome of ["dispute", "cannot-assess"]) {
      expect(wordsAndGrey(trustWordsFrom([{ ...bySame[0]!, outcome }], labels, false, true))).toEqual([["STILL_ARGUED"], []]);
    }
  });

  it("the report's words as the closing reads them (trustWordsOf): the run's own receipt decides", async () => {
    const reads = (oneCompany: boolean) => ({ facts: async () => facts, quoteLabels: async () => ["S1-1"], oneCompany: async () => oneCompany });
    expect(wordsAndGrey(await trustWordsOf({} as never, "run-1", false, ["n-reasoned", "n-looked-up"], reads(false)))).toEqual(BOTH_SURE);
    expect(wordsAndGrey(await trustWordsOf({} as never, "run-1", false, ["n-reasoned", "n-looked-up"], reads(true)))).toEqual(BOTH_GREY);
  });

  it("a public dig's checked marks as the page's copy reads them (readPublicDigChecked): the dig's own receipt decides", async () => {
    const paths = [{ positionRef: "b1", points: [{ id: "n-reasoned" }, { id: "n-looked-up" }] }];
    const reads = (oneCompany: boolean) => ({ facts: async () => facts, served: async () => new Map([["S1-1", source]]), oneCompany: async () => oneCompany });
    expect([...await readPublicDigChecked({} as never, "dig-1", false, paths, reads(false))]).toEqual([["b1", [{ place: 2, extract_id: "S1-1" }]]]);
    expect([...await readPublicDigChecked({} as never, "dig-1", false, paths, reads(true))]).toEqual([]);
  });

  it("a public dig's checked marks: the looked-up point is marked for several companies; nothing for one", () => {
    const paths = [{ positionRef: "b1", points: [{ id: "n-reasoned" }, { id: "n-looked-up" }] }];
    const served = new Map([["S1-1", source]]);
    expect([...publicDigCheckedOf(paths, facts, served, false, false)]).toEqual([["b1", [{ place: 2, extract_id: "S1-1" }]]]);
    expect([...publicDigCheckedOf(paths, facts, served, false, true)]).toEqual([]);
    // Who checked it decides, in a one-company dig too.
    expect([...publicDigCheckedOf(paths, byAnother, served, false, true)]).toEqual([["b1", [{ place: 2, extract_id: "S1-1" }]]]);
    expect([...publicDigCheckedOf(paths, bySame, served, false, false)]).toEqual([]);
  });

  it("the public list's mix: counted Sure from another company; apart, in a count of their own, from the same one", () => {
    const debateOf = (from: readonly PointTrustFacts[]) => ({ answer: { tree_included: true,
      nodes: from.map((fact) => ({ ...asRulePoint(fact, fact.wayOfKnowing === "LOOKED_UP"), node_id: fact.nodeId })) } });
    const SURE_ONES = { sure: 1, sure_for_case: 1, still_argued: 0, didnt_hold: 0, unchecked: 0 };
    const GREY_ONES = { sure: 0, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0, same_company_agreed: 2 };
    expect(publicTrustCounts(debateOf(facts))).toEqual(SURE_ONES);
    expect(publicTrustCounts({ ...debateOf(facts), one_company: true })).toEqual(GREY_ONES);
    // The list reads no receipt and the page does: the two agree, because the points name their companies.
    for (const [from, counts] of [[byAnother, SURE_ONES], [bySame, GREY_ONES]] as const) {
      expect(publicTrustCounts(debateOf(from))).toEqual(counts);
      expect(publicTrustCounts({ ...debateOf(from), one_company: true })).toEqual(counts);
    }
  });

  it("a rewritten path's words: its own points and the dig's, each by its own debate's receipt", () => {
    const pointsOf = (oneCompany: boolean, from = facts): DebatePoints => ({ free: false, oneCompany,
      points: new Map(from.map((fact) => [fact.nodeId, asRulePoint(fact, fact.wayOfKnowing === "LOOKED_UP")] as const)) });
    const own = { positionRef: "n-root", nodeRefs: ["n-reasoned", "n-looked-up"] };
    const wordsIn = (parent: DebatePoints) => rewriteTrustOf({ fate: "HELD_UP", digRunId: "dig-1", restsOn: [], sources: { own, parent, digOf: () => null } });
    const SURE_WORDS = [{ node_id: "n-reasoned", word: "SURE_FOR_CASE" }, { node_id: "n-looked-up", word: "SURE" }];
    const GREY_WORDS = ["n-reasoned", "n-looked-up"].map((node_id) => ({ node_id, word: null, mark: "SAME_COMPANY_AGREED" }));
    expect(wordsIn(pointsOf(false))).toEqual(SURE_WORDS);
    expect(wordsIn(pointsOf(true))).toEqual(GREY_WORDS);
    expect(wordsIn(pointsOf(true, byAnother))).toEqual(SURE_WORDS);
    // A dig's own points are read by the dig's own receipt.
    const digOf = (point: TrustRulePoint, oneCompany: boolean | undefined) => rewriteTrustOf({ fate: "HELD_UP", digRunId: "dig-1", restsOn: ["d-1"],
      sources: { own: { positionRef: "n-root", nodeRefs: [] }, parent: pointsOf(false), digOf: () => ({ free: false,
        ...(oneCompany === undefined ? {} : { oneCompany }), points: new Map([["d-1", point]]) }) } });
    expect(digOf(asRulePoint(facts[0]!, false), true)).toEqual([{ node_id: "d-1", word: null, mark: "SAME_COMPANY_AGREED" }]);
    // A one-company dig inside a debate of several companies: the serve read passes no fact for it, and the companies still tell.
    expect(digOf(asRulePoint(bySame[0]!, false), undefined)).toEqual([{ node_id: "d-1", word: null, mark: "SAME_COMPANY_AGREED" }]);
    expect(digOf(asRulePoint(bySame[1]!, true), undefined)).toEqual([{ node_id: "d-1", word: null, mark: "SAME_COMPANY_AGREED" }]);
    expect(digOf(asRulePoint(byAnother[0]!, false), undefined)).toEqual([{ node_id: "d-1", word: "SURE_FOR_CASE" }]);
  });

  it("the path words sealed at write, the main word and the label: never Sure, never Clear answer", () => {
    for (const word of ["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD", null] as const) {
      const sealed = oneCompanyTrustWord(pathTrustWordOf([word]), true);
      expect(STRONG.has(sealed), String(word)).toBe(false);
      // Withheld, never turned into "Still argued" over points all agreed with.
      expect(sealed, String(word)).toBe(STRONG.has(word) ? null : word);
      expect(verdictDerivationOfPaths(sealed, true).label, String(word)).not.toBe("SUPPORTED");
      // The label's own cap holds even for a word that escaped every other one.
      expect(verdictDerivationOfPaths(word, true).label, String(word)).not.toBe("SUPPORTED");
    }
  });
});

/**
 * Every call of the rule passes the run's one-company fact (`oneCompany`), and the runner's one label call passes it too. The runner's
 * calls take their point from `trustRulePointOf`, so both companies always go with it; the other callers pass whole served points.
 */
describe("the source: every call of the trust rule passes the fact", () => {
  const ROOT = new URL("../../", import.meta.url).pathname;
  const sourcesUnder = (dir: string): string[] => readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === "generated" || name.startsWith(".")) return [];
    if (statSync(join(ROOT, path)).isDirectory()) return sourcesUnder(path);
    return /\.(ts|tsx)$/u.test(name) && !/\.test\.(ts|tsx)$/u.test(name) ? [path] : [];
  });
  /** The text of each call `name(` in `text`, up to its closing parenthesis. */
  const callsOf = (text: string, name: string): string[] => {
    const calls: string[] = [];
    for (let at = text.indexOf(`${name}(`); at >= 0; at = text.indexOf(`${name}(`, at + 1)) {
      if (/function\s+$/u.test(text.slice(Math.max(0, at - 9), at))) continue;
      let depth = 0;
      for (let end = at + name.length; end < text.length; end += 1) {
        if (text[end] === "(") depth += 1;
        if (text[end] === ")" && (depth -= 1) === 0) { calls.push(text.slice(at, end + 1)); break; }
      }
    }
    return calls;
  };

  it("trustOfPoint: every call in apps and packages passes oneCompany, and the runner's calls both companies", () => {
    const missing: string[] = [];
    let seen = 0;
    for (const file of [...sourcesUnder("apps"), ...sourcesUnder("packages")]) {
      for (const call of callsOf(readFileSync(join(ROOT, file), "utf8"), "trustOfPoint")) {
        seen += 1;
        if (!call.includes("oneCompany") || (file.startsWith("apps/runner/") && !call.includes("trustRulePointOf("))) missing.push(`${file}: ${call.slice(0, 80)}`);
      }
    }
    expect(missing).toEqual([]);
    expect(seen).toBeGreaterThanOrEqual(7);
  });

  it("the runner's label is derived with the fact", () => {
    const runner = readFileSync(join(ROOT, "apps/runner/src/index.ts"), "utf8");
    expect(callsOf(runner, "verdictDerivationOfPaths")).toEqual(["verdictDerivationOfPaths(pathsMainTrust, oneCompany)"]);
    // The main word: withheld by the one-company rule, asked with whether its points were checked; every other debate's as before.
    expect(runner).toContain("const oneCompanyChecked: ReadonlySet<string> | null = !oneCompany || pathOutcomes === null || pathsRunPaths === null ? null");
    expect(runner).toContain("oneCompanyChecked !== null ? oneCompanyMainTrustWordOf(pathsRunPaths.map((path) => pathOutcomes!.get(path.pathId) ?? null),");
    expect(runner).toContain(": mainAnswerTrustWordOf(pathsRunPaths.map((path) => pathOutcomes!.get(path.pathId)?.trust ?? null));");
    expect(runner).toContain("{ free: pathsFree, fell: false, oneCompany }");
  });
});
