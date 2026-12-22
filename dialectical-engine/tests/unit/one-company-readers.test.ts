// A debate run on the AIs of one company is never "Sure" (no AI from another company checked anything), at EVERY reader of the
// quality limit, so the page, the PDF, the public list and a dig's marks never disagree: the report's words (trust-words.ts), the
// public dig marks (public-dig-sources.ts), the public list's mix (web.ts publicTrustCounts), a rewritten path's words
// (path-rewrites.ts), the path words sealed at write and the main word (path-outcomes.ts oneCompanyTrustWord), and the label
// (verdictDerivationOfPaths). Each reader is fed the same points, several companies and one; then a sweep of the source finds every
// call of the rule and asks that it passes the fact. Made-up data only.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pathTrustWordOf, publicTrustCounts, type TrustRulePoint, type TrustWord, type WebSource } from "@debateai/contract";
import { rewriteTrustOf, verdictDerivationOfPaths, type DebatePoints } from "@debateai/serve";
import { oneCompanyTrustWord } from "../../apps/runner/src/path-outcomes.js";
import { publicDigCheckedOf, readPublicDigChecked } from "../../apps/runner/src/public-dig-sources.js";
import { trustWordsFrom, trustWordsOf, type PointTrustFacts } from "../../apps/runner/src/trust-words.js";

const STRONG: ReadonlySet<TrustWord | null> = new Set<TrustWord | null>(["SURE", "SURE_FOR_CASE"]);
/** A reasoned point a second AI agreed with (Sure for the case named) and a looked-up one checked on the web (Sure), fresh. */
const facts: readonly PointTrustFacts[] = [
  { nodeId: "n-reasoned", wayOfKnowing: "REASONING", locator: null, outcome: "agree", staleness: "FRESH" },
  { nodeId: "n-looked-up", wayOfKnowing: "LOOKED_UP", locator: "S1-1", outcome: "agree", staleness: "FRESH" }
];
const asRulePoint = (fact: PointTrustFacts, checked: boolean): TrustRulePoint => ({ review: { outcome: fact.outcome! },
  staleness_state: fact.staleness, way_of_knowing: fact.wayOfKnowing, looked_up_checked: checked });
const source: WebSource = { extract_id: "S1-1", quote: "What the harbour says.", title: "About the harbour", site: "harbour.example",
  link: "https://harbour.example/page", read_depth: "WHOLE", explanation: { text: "The harbour counts the boats.", language: "en" },
  published_on: "2026-09-30" };

describe("every reader of the quality limit, several companies and one", () => {
  it("the report's and the PDF's words: Sure and Sure for the case named for several companies; never for one", () => {
    const labels = new Set(["S1-1"]);
    expect([...trustWordsFrom(facts, labels, false, false).values()]).toEqual(["SURE_FOR_CASE", "SURE"]);
    expect([...trustWordsFrom(facts, labels, false, true).values()]).toEqual(["STILL_ARGUED", "STILL_ARGUED"]);
  });

  it("the report's words as the closing reads them (trustWordsOf): the run's own receipt decides", async () => {
    const reads = (oneCompany: boolean) => ({ facts: async () => facts, quoteLabels: async () => ["S1-1"], oneCompany: async () => oneCompany });
    expect([...(await trustWordsOf({} as never, "run-1", false, ["n-reasoned", "n-looked-up"], reads(false))).values()]).toEqual(["SURE_FOR_CASE", "SURE"]);
    expect([...(await trustWordsOf({} as never, "run-1", false, ["n-reasoned", "n-looked-up"], reads(true))).values()]).toEqual(["STILL_ARGUED", "STILL_ARGUED"]);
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
  });

  it("the public list's mix: counted Sure for several companies; Still argued for a debate the read marks one-company", () => {
    const nodes = facts.map((fact) => ({ ...asRulePoint(fact, fact.wayOfKnowing === "LOOKED_UP"), node_id: fact.nodeId }));
    const debate = { answer: { tree_included: true, nodes } };
    expect(publicTrustCounts(debate)).toEqual({ sure: 1, sure_for_case: 1, still_argued: 0, didnt_hold: 0, unchecked: 0 });
    expect(publicTrustCounts({ ...debate, one_company: true })).toEqual({ sure: 0, sure_for_case: 0, still_argued: 2, didnt_hold: 0, unchecked: 0 });
  });

  it("a rewritten path's words: its own points and the dig's, each by its own debate's receipt", () => {
    const pointsOf = (oneCompany: boolean): DebatePoints => ({ free: false, oneCompany,
      points: new Map(facts.map((fact) => [fact.nodeId, asRulePoint(fact, fact.wayOfKnowing === "LOOKED_UP")] as const)) });
    const own = { positionRef: "n-root", nodeRefs: ["n-reasoned", "n-looked-up"] };
    const words = (oneCompany: boolean) => rewriteTrustOf({ fate: "HELD_UP", digRunId: "dig-1", restsOn: [],
      sources: { own, parent: pointsOf(oneCompany), digOf: () => null } })!.map((entry) => entry.word);
    expect(words(false)).toEqual(["SURE_FOR_CASE", "SURE"]);
    expect(words(true)).toEqual(["STILL_ARGUED", "STILL_ARGUED"]);
    // A dig's own points are read by the dig's own receipt.
    const dig = rewriteTrustOf({ fate: "HELD_UP", digRunId: "dig-1", restsOn: ["d-1"],
      sources: { own: { positionRef: "n-root", nodeRefs: [] }, parent: pointsOf(false), digOf: () => ({ free: false, oneCompany: true,
        points: new Map([["d-1", asRulePoint(facts[0]!, false)]]) }) } })!;
    expect(dig).toEqual([{ node_id: "d-1", word: "STILL_ARGUED" }]);
  });

  it("the path words sealed at write, the main word and the label: never Sure, never Clear answer", () => {
    for (const word of ["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD", null] as const) {
      const sealed = oneCompanyTrustWord(pathTrustWordOf([word]), true);
      expect(STRONG.has(sealed), String(word)).toBe(false);
      expect(verdictDerivationOfPaths(sealed, true).label, String(word)).not.toBe("SUPPORTED");
      // The label's own cap holds even for a word that escaped every other one.
      expect(verdictDerivationOfPaths(word, true).label, String(word)).not.toBe("SUPPORTED");
    }
  });
});

/**
 * Every call of the rule in the runner, the serve package and the contract passes the run's one-company fact (`oneCompany`), and the
 * runner's one label call passes it too. Two callers outside this piece's files read a debate's points too and do not yet: the page's
 * own mix (apps/ui, the pages' piece) and a dig's brief (apps/api, the door's piece). They may pass it; a NEW caller anywhere else must.
 */
describe("the source: every call of the trust rule passes the fact", () => {
  const ROOT = new URL("../../", import.meta.url).pathname;
  const LATER: ReadonlySet<string> = new Set(["apps/ui/lib/v4/trust.ts", "apps/api/src/dig-brief-material.ts"]);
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

  it("trustOfPoint: every call in apps and packages passes oneCompany, but the two named for the pages and the door", () => {
    const missing: string[] = [];
    let seen = 0;
    for (const file of [...sourcesUnder("apps"), ...sourcesUnder("packages")]) {
      for (const call of callsOf(readFileSync(join(ROOT, file), "utf8"), "trustOfPoint")) {
        seen += 1;
        if (!call.includes("oneCompany") && !LATER.has(file)) missing.push(`${file}: ${call.slice(0, 80)}`);
      }
    }
    expect(missing).toEqual([]);
    expect(seen).toBeGreaterThanOrEqual(7);
  });

  it("the runner's label is derived with the fact", () => {
    const runner = readFileSync(join(ROOT, "apps/runner/src/index.ts"), "utf8");
    expect(callsOf(runner, "verdictDerivationOfPaths")).toEqual(["verdictDerivationOfPaths(pathsMainTrust, oneCompany)"]);
    expect(runner).toContain("oneCompanyTrustWord(mainAnswerTrustWordOf(pathsRunPaths.map((path) => pathOutcomes!.get(path.pathId)?.trust ?? null)), oneCompany);");
    expect(runner).toContain("{ free: pathsFree, fell: false, oneCompany }");
  });
});
