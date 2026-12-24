import { describe, expect, it } from "vitest";
import { AnswerSchema, PublicDebateSchema, type Answer } from "../../packages/contract/src/index.js";
import { toStoryView } from "../../apps/ui/lib/v3/storyView.js";
import * as storyFixtures from "../../apps/ui/lib/v3/storyFixture.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { answerUncheckedMap, labelOfAnswer, rowLabelOf } from "../../apps/ui/lib/v4/trust.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { createSeed, END_GAME_SCENES, endGameAnswerOf, uncheckedBody } from "../../tools/v4-mock-api/seed.js";

/*
 * An answer no AI could check (its end game's `unchecked`): its stored label and its paths' words are worked out before it is written, so the
 * pages themselves never say "Clear answer" nor "Sure" of it.
 */
const seed = createSeed(storyFixtures);
const recipe = endGameAnswerOf(seed, END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!);
const answer = (unchecked: boolean): Answer => AnswerSchema.parse({ ...recipe, verdict_state: "SUPPORTED", verdict_unavailable: null,
  end_game: { ...recipe.end_game!, ...(unchecked ? { unchecked: true } : {}) }, branches: { ...recipe.branches!, main_trust: "SURE" } });

describe("the words of an answer no AI could check", () => {
  it("its label is never the one of a clear answer; every other label, and a checked answer's, stay", () => {
    expect(labelOfAnswer(answer(true), "SUPPORTED")).toBe("CONTESTED");
    expect(labelOfAnswer(answer(false), "SUPPORTED")).toBe("SUPPORTED");
    for (const label of ["CONTESTED", "UNSUPPORTED", "SPLIT", null] as const) expect(labelOfAnswer(answer(true), label)).toBe(label);
    expect(rowLabelOf({ answer_unchecked: true }, "SUPPORTED")).toBe("CONTESTED");
    expect(rowLabelOf({}, "SUPPORTED")).toBe("SUPPORTED");
    expect(toStoryView(answer(true), null, "d", "en").label).toBe("CONTESTED");
    expect(toStoryView(answer(false), null, "d", "en").label).toBe("SUPPORTED");
  });

  it("its map has no word and no sentence for the answer, on one company or several, and keeps its paths' and points' own", () => {
    for (const oneCompany of [false, true]) {
      const build = (unchecked: boolean) => buildV4Map({ runId: recipe.run_ref, answer: answer(unchecked), story: null, ...(oneCompany ? { oneCompany: true } : {}) });
      const map = build(true);
      expect(map).toMatchObject({ mainTrust: null, confidence: null, answerUnchecked: true });
      expect(map.paths.map((path) => path.trust)).toEqual(build(false).paths.map((path) => path.trust));
      expect(map.points).toEqual(build(false).points);
      expect(build(false)).not.toHaveProperty("answerUnchecked");
    }
    // A map with no main word of its own is given none.
    expect("mainTrust" in answerUncheckedMap({ paths: [], points: [] } as never)).toBe(false);
  });

  it("a public page's map reads it from the page's own yes, also where the page may not serve the thing", () => {
    const page = PublicDebateSchema.parse(seedPublicDebates()[0]);
    expect(publicMapOf(page).map).not.toHaveProperty("answerUnchecked");
    expect(publicMapOf({ ...page, answer_unchecked: true }).map).toMatchObject({ answerUnchecked: true, mainTrust: null, confidence: null });
  });
});

describe("the stand-in API's `unchecked=ON`", () => {
  it("marks every thing no dig wrote again, on an answer, a public page and its row, in bodies the website accepts; OFF changes nothing", () => {
    const pages = seedPublicDebates();
    const pageOf = (ref: string) => pages.find((page) => page.public_ref === ref);
    expect(uncheckedBody("OFF", pages, pageOf)).toBe(pages);
    const holding = pages.filter((page) => page.end_game !== undefined);
    expect(holding.length).toBeGreaterThan(0);
    for (const page of holding) {
      const rewritten = page.main_answer_update !== undefined;
      const shown = PublicDebateSchema.parse(uncheckedBody("ON", page, pageOf));
      expect(shown.answer_unchecked === true).toBe(!rewritten);
      expect(shown.end_game!.unchecked === true).toBe(!rewritten);
      const row = uncheckedBody("ON", { public_ref: page.public_ref, published_at: page.published_at, verdict: "SUPPORTED" }, pageOf) as { verdict: string };
      expect(row.verdict).toBe(rewritten ? "SUPPORTED" : "CONTESTED");
    }
    expect(AnswerSchema.parse(uncheckedBody("ON", recipe, pageOf)).end_game!.unchecked).toBe(true);
    const dug = endGameAnswerOf(seed, END_GAME_SCENES.find((scene) => scene.key === "DUG")!);
    expect(AnswerSchema.parse(uncheckedBody("ON", dug, pageOf)).end_game!.unchecked).toBeUndefined();
  });
});
