/**
 * How sure the writers and checkers of a one-company debate may sound (apps/runner/src/writer-trust.ts): the main answer's calls read each
 * point's word, the story's calls each path's and the main answer's, and a word is the most a text may say. In such a debate those calls
 * are told "Still argued" for every point somebody checked and for every path and answer that rests on one, whoever checked it, and never
 * "Sure"; a path that fell keeps "Didn't hold"; what nobody checked has no word. The expected limit is written here on its own, as the rule
 * "every agreement in a one-company debate is still argued", and compared over every mix of three points. The report's calls read no trust
 * word at all: their material is the same bytes with a word, with a grey mark or with neither. Every value is made up.
 */
import { describe, expect, it } from "vitest";
import {
  oneCompanyMainTrustWordOf, oneCompanyTrustWord, pathTrustWordOf, trustOfPoint, type PathId, type PathOutcome, type TrustWord
} from "@debateai/contract";
import { storyPathsMaterial } from "@debateai/story";
import { buildInvestigationDossier, type DossierInput } from "../../apps/runner/src/investigation-dossier.js";
import type { PathRewritePoint } from "../../apps/runner/src/path-rewrite-material.js";
import { pathsDossierInput } from "../../apps/runner/src/paths-main-answer.js";
import { storyPathsInputOf } from "../../apps/runner/src/story-snapshot.js";
import { writerPointsOf, writerTrustOf } from "../../apps/runner/src/writer-trust.js";
import { storedPathsOf } from "../support/paths-run-harness.js";
import { investigationInput } from "../support/investigation-close-world.js";

const RUN = "33333333-3333-4333-8333-333333333333";
const QUESTION = Object.freeze({ line: "Should the town build a second pier?", place: null, time: null, purpose: null, readingLevel: null, language: null });

/** Who checked a point and what they said; the web-checked one is "Sure" when another company agreed. */
const CHECKS = {
  nobody: null, "same agrees": ["house-a", "agree"], "other agrees": ["house-b", "agree"], "other agrees, page checked": ["house-b", "agree"],
  "same disputes": ["house-a", "dispute"], "other cannot tell": ["house-b", "cannot-assess"]
} as const;
type Check = keyof typeof CHECKS;
const KINDS = Object.keys(CHECKS) as Check[];

const wordOf = (check: Check): TrustWord | null => {
  const by = CHECKS[check];
  return trustOfPoint({ review: by === null ? null : { outcome: by[1], reviewer_lineage: { maker: by[0] } }, maker_lineage: { maker: "house-a" },
    staleness_state: "FRESH", way_of_knowing: "LOOKED_UP", looked_up_checked: check === "other agrees, page checked" },
  { free: false, fell: false, oneCompany: true }).trust;
};
/** The limit as the rule says it, on its own: nobody checked it, no word; somebody did, still argued. */
const limitOf = (check: Check): TrustWord | null => check === "nobody" ? null : "STILL_ARGUED";

const pointOf = (id: string, check: Check): PathRewritePoint =>
  Object.freeze({ id, text: `The point ${id}.`, onId: null, side: "for", trust: wordOf(check), disputed: check === "same disputes" });
/** A path's points and its sealed outcome, its word withheld as code withholds it. */
function pathOf(no: number, checks: readonly Check[], over: { fate?: "HELD_UP" | "FELL"; restsOn?: readonly number[]; failed?: true } = {}) {
  const points = checks.map((check, at) => pointOf(`${String(no)}A-${String(at)}`, check));
  const rests = (over.restsOn ?? []).map((at) => points[at]!.id);
  const evidence = rests.length === 0 ? points : points.filter((point) => rests.includes(point.id));
  const outcome = over.failed === true
    ? { state: "FAILED", text: null, what_changed: [], view: null, trust: null, rests_on: [] }
    : { state: "READY", text: { line: `Path ${String(no)}.`, summary: "What the arguing left.", fate: over.fate ?? "HELD_UP" }, what_changed: ["It changed."],
      view: null, rests_on: rests,
      trust: over.fate === "FELL" ? "DIDNT_HOLD" : oneCompanyTrustWord(pathTrustWordOf(evidence.map((point) => point.trust as TrustWord | null)), true) };
  const limit = over.failed === true ? null : over.fate === "FELL" ? "DIDNT_HOLD" as const
    : pathTrustWordOf((over.restsOn ?? checks.map((_check, at) => at)).map((at) => limitOf(checks[at]!)));
  return { pathId: `b${String(no)}` as PathId, points, outcome: Object.freeze(outcome) as PathOutcome, limit, checks };
}
type Path = ReturnType<typeof pathOf>;
/** The ids the run's reviews name (an agreement or a dispute), as `readReviewedNodeIds` gives them, in lower case. */
const checkedOf = (paths: readonly Path[]): ReadonlySet<string> => new Set(paths.flatMap((path) => path.points.filter((_point, at) =>
  path.checks[at] !== "nobody" && path.checks[at] !== "other cannot tell").map((point) => point.id.toLowerCase())));
const toldOf = (paths: readonly Path[], unread = false) => writerTrustOf({ outcomes: new Map(paths.map((path) => [path.pathId, path.outcome] as const)),
  pointsOf: (pathId) => unread ? undefined : paths.find((path) => path.pathId === pathId)?.points, checked: checkedOf(paths) });

/**
 * The main answer's limit as the rule says it, on its own: a standing path that rests on a checked point, still argued; else, when a path
 * fell, still argued while another stands in a debate somebody checked, and "Didn't hold" otherwise; else no word.
 */
const mainLimitOf = (paths: readonly Path[]): TrustWord | null => {
  const standing = paths.filter((path) => path.outcome.state !== "FAILED" && path.limit !== "DIDNT_HOLD");
  if (standing.some((path) => path.limit === "STILL_ARGUED")) return "STILL_ARGUED";
  if (!paths.some((path) => path.limit === "DIDNT_HOLD")) return null;
  return standing.length > 0 && checkedOf(paths).size > 0 ? "STILL_ARGUED" : "DIDNT_HOLD";
};

const TRIPLES = KINDS.flatMap((a) => KINDS.flatMap((b) => KINDS.map((c) => [a, b, c] as const)));

describe("the limit a one-company debate's writers and checkers are told", () => {
  it("is the rule's own, over every mix of three points, whatever the path rests on, beside a path that fell, held or failed", () => {
    let withheld = 0;
    for (const checks of TRIPLES) {
      for (const restsOn of [undefined, [0], [1, 2]]) {
        for (const beside of [pathOf(2, ["other agrees"], { fate: "FELL" }), pathOf(2, ["nobody"]), pathOf(2, ["same agrees"], { failed: true })]) {
          const path = pathOf(1, checks, restsOn === undefined ? {} : { restsOn });
          const told = toldOf([path, beside]);
          const label = JSON.stringify([checks, restsOn, beside.outcome.state]);
          expect([...told.outcomes.values()].map((outcome) => outcome.trust), label).toEqual([path.limit, beside.limit]);
          expect(told.mainTrust, label).toBe(mainLimitOf([path, beside]));
          expect(["SURE", "SURE_FOR_CASE"], label).not.toContain(told.mainTrust);
          // Nothing else of an outcome changes, and the stored one is never written on.
          expect({ ...told.outcomes.get(path.pathId)!, trust: null }).toEqual({ ...path.outcome, trust: null });
          if (path.outcome.trust === null && path.limit !== null) withheld += 1;
        }
      }
    }
    expect(withheld).toBeGreaterThan(300);
  });

  it("never calls the whole answer fallen while a path stands in a checked debate, and leaves no withheld word without a limit", () => {
    const fell = pathOf(1, ["same agrees"], { fate: "FELL" });
    expect(toldOf([fell, pathOf(2, ["nobody"])]).mainTrust).toBe("STILL_ARGUED");
    expect(toldOf([fell, pathOf(2, ["nobody"], { failed: true })]).mainTrust).toBe("DIDNT_HOLD");
    expect(toldOf([fell, pathOf(2, ["other agrees"], { fate: "FELL" })]).mainTrust).toBe("DIDNT_HOLD");
    expect(toldOf([pathOf(1, ["nobody"], { fate: "FELL" }), pathOf(2, ["nobody"])]).mainTrust).toBe("DIDNT_HOLD");
    // Every mix of two paths of two points, each path standing, fallen or failed, against the page's own word for the answer.
    const SHAPES = [{}, { fate: "FELL" }, { failed: true }] as const;
    const pairs = (no: number) => KINDS.flatMap((a) => KINDS.flatMap((b) => SHAPES.map((shape) => pathOf(no, [a, b], shape))));
    const seen = { cases: 0, fallenPageSilent: 0 };
    for (const one of pairs(1)) for (const two of pairs(2)) {
      const paths = [one, two];
      const told = toldOf(paths).mainTrust;
      const page = oneCompanyMainTrustWordOf(paths.map((path) => path.outcome), checkedOf(paths).size > 0);
      const label = JSON.stringify(paths.map((path) => [path.checks, path.outcome.state, path.limit]));
      expect(told, label).toBe(mainLimitOf(paths));
      expect(told === "SURE" || told === "SURE_FOR_CASE", label).toBe(false);
      expect(told === "DIDNT_HOLD", label).toBe(page === "DIDNT_HOLD");
      if (page !== null) expect(told, label).toBe(page);
      seen.cases += 1;
      if (page === null && paths.some((path) => path.limit === "DIDNT_HOLD")) { seen.fallenPageSilent += 1; expect(told, label).toBe("STILL_ARGUED"); }
    }
    expect(seen.cases).toBe(11_664);
    expect(seen.fallenPageSilent).toBeGreaterThan(500);
  });

  it("is on every checked point too, and an unchecked point keeps no word", () => {
    for (const checks of TRIPLES) {
      const path = pathOf(1, checks);
      const points = writerPointsOf(path.points, checkedOf([path]));
      expect(points.map((point) => point.trust)).toEqual(checks.map(limitOf));
      expect(points.map((point) => ({ ...point, trust: null }))).toEqual(path.points.map((point) => ({ ...point, trust: null })));
    }
  });

  it("with nothing checked, is what the debate holds: the very same outcomes and points", () => {
    const paths = [pathOf(1, ["nobody", "nobody"]), pathOf(2, ["nobody"], { fate: "FELL" }), pathOf(3, ["nobody"], { failed: true })];
    const told = toldOf(paths);
    for (const path of paths) {
      expect(told.outcomes.get(path.pathId)).toBe(path.outcome);
      writerPointsOf(path.points, checkedOf(paths)).forEach((point, at) => { expect(point).toBe(path.points[at]); });
    }
    expect(told.mainTrust).toBe("DIDNT_HOLD");
  });

  it("when a path's points cannot be read, goes by any check in the run", () => {
    expect(toldOf([pathOf(1, ["same agrees"])], true).mainTrust).toBe("STILL_ARGUED");
    expect(toldOf([pathOf(1, ["nobody"])], true).mainTrust).toBeNull();
    // Points it names are enough: no need of the list.
    expect(toldOf([pathOf(1, ["nobody", "same agrees"], { restsOn: [0] })], true).mainTrust).toBeNull();
  });
});

describe("the material the calls read", () => {
  const paths = [pathOf(1, ["other agrees, page checked", "same agrees"]), pathOf(2, ["same agrees"], { fate: "FELL" }), pathOf(3, ["nobody"])];

  it("the story: the paths and the main answer never without a limit where a point was checked, and never sure", () => {
    const told = toldOf(paths);
    const input = storyPathsInputOf({ set: storedPathsOf(RUN, 3), outcomes: told.outcomes, mainAnswer: ["Build it."], mainTrust: told.mainTrust, gap: null });
    const material = storyPathsMaterial({ ...input, points: [{ ref: "P1", text: "A point.", disputed: false }], questionLine: QUESTION.line, length: null,
      readingLevel: null, language: null });
    const field = (name: string) => JSON.parse(material.fields.find((entry) => entry.name === name)!.content) as unknown;
    expect((field("paths") as { trust: unknown }[]).map((path) => path.trust)).toEqual(["STILL_ARGUED", "DIDNT_HOLD", null]);
    expect((field("main_answer") as { trust: unknown }).trust).toBe("STILL_ARGUED");
    expect(JSON.stringify(material.fields)).not.toMatch(/SURE/u);
  });

  it("the main answer: every checked point still argued, never sure", () => {
    const input = pathsDossierInput({ runId: RUN, question: QUESTION, answerWords: 300, paths: paths.map((path) => ({ pathId: path.pathId, rootNodeId: null,
      title: "T", question: "Q?", ownWords: [], outcome: path.outcome, points: writerPointsOf(path.points, checkedOf(paths)), sources: [] })) });
    const built = buildInvestigationDossier(input);
    if (built.kind !== "BUILT") throw new Error("the dossier did not fit");
    const text = JSON.stringify([built.material.answerWriter, built.material.answerCheckerOf({ segments: [] })]);
    expect(text.match(/STILL_ARGUED/gu)).toHaveLength(6);
    expect(text).not.toMatch(/SURE/u);
  });

  it("the report: no word and no mark of any point or path is in it, so nothing withheld is missing there", () => {
    const plain: DossierInput = investigationInput();
    const bare: DossierInput = { ...plain, first: { ...plain.first, paths: plain.first.paths.map((path) => ({ ...path, points: path.points.map((point) => ({ ...point, trust: null })) })) } };
    const ids = bare.first.paths.flatMap((path) => path.points.map((point) => point.id.toLowerCase()));
    expect(ids.length).toBeGreaterThan(1);
    const read = (input: DossierInput) => {
      const built = buildInvestigationDossier(input);
      if (built.kind !== "BUILT") throw new Error("the dossier did not fit");
      const answer = { segments: [{ text: "Build it.", rests_on: [] }] };
      return JSON.stringify([built.material.answerWriter, built.material.answerCheckerOf(answer), built.material.storyWriterOf(answer)]);
    };
    const withWords: DossierInput = { ...bare, trustWords: new Map([[ids[0]!, "SURE" as const]]), sameCompanyAgreed: new Set([ids[1]!]),
      first: { ...bare.first, paths: bare.first.paths.map((path) => ({ ...path, stored: { pathId: "b1" as PathId, trust: "SURE" as const, ownWords: [], view: null } })) } };
    expect(read(withWords)).toBe(read(bare));
  });
});
