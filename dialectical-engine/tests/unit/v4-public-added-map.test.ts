import { describe, expect, it } from "vitest";
import { AnswerSchema, OwnerPublicChangesSchema, type Answer, type AnswerBranch, type OwnerPublicChanges } from "@debateai/contract";
import { STORY_FIXTURE_ANSWER, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";
import { buildV4Map, openQuestionsOf, restarMap } from "../../apps/ui/lib/v4/mapModel.js";

/*
 * The owner's own map of a public debate, with what its page shows that the answer does not (GET /v1/runs/{id}/public-changes): a path a
 * dig added from a card under the main question is an extra path after the debate's own, with the page's summary of it; the card it came
 * from leaves the open ground (and a "+ N more" item the list), so nothing for it stays under the main question; the page's "report older"
 * says so on the map.
 * Made-up words only.
 */

const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const changes = (added: readonly Readonly<{ ref: string; fate?: "HELD_UP" | "PARTLY_HELD" | "FELL" | "SET_ASIDE"; by?: string | null }>[], older = false): OwnerPublicChanges =>
  OwnerPublicChangesSchema.parse({ public_ref: PUBLIC_REF, ...(older ? { report_older: true } : {}),
    added_paths: added.map((one) => ({ position_ref: one.ref, line: `The path ${one.ref} added.`, summary: "In short.", fate: one.fate ?? "PARTLY_HELD",
      added_on: "2026-12-02", added_by: one.by === undefined ? "Steady Lark" : one.by })) });
const story = storyFixture("READY");
const changeText = story.story!.short.change.text;
const mapWith = (publicChanges?: OwnerPublicChanges | null, answer: Answer = STORY_FIXTURE_ANSWER) =>
  buildV4Map({ runId: "run-1", answer, story, ...(publicChanges === undefined ? {} : { publicChanges }) });

describe("the owner's map of a public debate: paths added from cards under the main question", () => {
  it("with nothing added, the map is exactly as before", () => {
    const before = mapWith();
    expect(mapWith(null)).toEqual(before);
    expect(mapWith(changes([]))).toEqual(before);
    expect(Object.keys(before)).not.toContain("publicReportOlder");
  });

  it("an added path comes after the debate's own, at the page's text, with its card's place, day, adder and summary; it has no bar and no open question", () => {
    const map = mapWith(changes([{ ref: "added:w" }]));
    expect(map.paths.map((path) => path.id)).toEqual(["n-hybrid", "n-yes", "n-not-now", "added:w"]);
    const added = map.paths[3]!;
    expect(added).toMatchObject({ id: "added:w", positionRef: "added:w", line: "The path added:w added.", fate: "PARTLY_HELD", points: [], open: [], trust: null,
      added: { place: "w", on: "2026-12-02", by: "Steady Lark", summary: "In short." } });
    expect(added.counts).toEqual({ SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 });
    expect(mapWith(changes([{ ref: "added:w", fate: "FELL", by: null }])).paths[3]).toMatchObject({ trust: "DIDNT_HOLD", added: { by: null } });
  });

  it("the card it came from leaves the main question: no longer open ground or the star, and drawn nowhere else", () => {
    const map = mapWith(changes([{ ref: "added:w" }]));
    expect(map.open.map((question) => question.id)).toEqual(["o:0"]);
    expect(openQuestionsOf(map).some((question) => question.id === "w")).toBe(false);
    // The star moves on to the objection, and stays off the card when the star is worked out again.
    expect(map.open.find((question) => question.star)?.id).toBe("o:0");
    expect(openQuestionsOf(restarMap(map, new Set())).find((question) => question.star)?.id).toBe("o:0");
    expect(map).not.toHaveProperty("landed");
    expect(openQuestionsOf(map).some((question) => question.text === changeText)).toBe(false);
    // An objection's card the same way, by its place in the answer's list.
    const objection = mapWith(changes([{ ref: "added:o:0" }]));
    expect(objection.open.map((question) => question.id)).toEqual(["w"]);
  });

  it("a path left out before Start leaves the \"+ N more\" list", () => {
    const branch: AnswerBranch = { path_id: "b1", order: 1, title: "Whole-system costs", question: "What does each choice cost?", author: "AI_SUGGESTION",
      viewpoints: [{ title: "Costs", question: "What does each choice cost?", own: false }], state: "ARGUED", root_node_id: "n-yes",
      outcome: { state: "READY", text: { line: "Line b1.", summary: "Summary.", fate: "PARTLY_HELD" }, what_changed: [], view: null, trust: "SURE_FOR_CASE", rests_on: [] } };
    const answer = AnswerSchema.parse({ ...STORY_FIXTURE_ANSWER, branches: { source: "MENU", width: 1, paths: [branch],
      more: [{ more_id: "more-kp02", title: "Falling prices", question: "Will falling prices change it?", is_new: false },
        { more_id: "more-kp07", title: "Building delays", question: "How often are new plants late?", is_new: true }],
      also_raised: [], main_trust: "SURE_FOR_CASE", carry_on_to_report: false } });
    const map = mapWith(changes([{ ref: "added:more-kp07" }]), answer);
    expect(map.paths.map((path) => path.id)).toEqual(["b1", "added:more-kp07"]);
    expect(map.more?.map((item) => item.id)).toEqual(["more-kp02"]);
  });

  it("a card this map does not show still adds its path; a path the map already has is not drawn twice", () => {
    const map = mapWith(changes([{ ref: "added:o:5" }, { ref: "added:w" }, { ref: "added:w" }]));
    expect(map.paths.map((path) => path.id)).toEqual(["n-hybrid", "n-yes", "n-not-now", "added:o:5", "added:w"]);
    expect(map.open.map((question) => question.id)).toEqual(["o:0"]);
  });

  it("a reference that is no added path is still left out, as any reference the map does not know", () => {
    const rewrite = { rewrite_id: "a1000000-0000-4000-8000-000000000001", dig_run_id: "d1000000-0000-4000-8000-000000000001", dig_level: 1,
      dig_finished_at: "2026-12-02T09:00:00.000Z", state: "WRITING" };
    const answer = AnswerSchema.parse({ ...STORY_FIXTURE_ANSWER, path_rewrites: { paths: [{ position_ref: "p-unknown", current: null, history: [rewrite] }],
      changed_since: { count: 0, since_report_version: null } } });
    expect(mapWith(changes([{ ref: "added:w" }]), answer).paths.map((path) => path.id)).toEqual(["n-hybrid", "n-yes", "n-not-now", "added:w"]);
  });

  it("the path an open point of the answer got is drawn like any other, and no card leaves the map for it", () => {
    const place = `op:${"0a".repeat(16)}`;
    const map = mapWith(changes([{ ref: `added:${place}` }]));
    expect(map.paths.at(-1)).toMatchObject({ line: `The path added:${place} added.`, added: { place, on: "2026-12-02", by: "Steady Lark" } });
    expect(map.open).toEqual(mapWith().open);
  });

  it("says the public report is older exactly when the page does", () => {
    expect(mapWith(changes([], true)).publicReportOlder).toBe(true);
    expect(mapWith(changes([{ ref: "added:w" }]))).not.toHaveProperty("publicReportOlder");
  });
});
