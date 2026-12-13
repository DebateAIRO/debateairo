import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";
import { publicMapOf, publicSubId } from "../../apps/ui/lib/v4/publicMap.js";
import { publicDigAsk, publicPointDigAsk, publicPointView } from "../../apps/ui/lib/v4/publicPage.js";
import { waitingPublicDig } from "../../apps/ui/lib/v4/publicDig.js";
import type { DigUndoEntry } from "../../apps/ui/lib/v4/digUndo.js";
import { PUBLIC_ADDED_PATH_UPDATE_REF, PUBLIC_REF, PUBLIC_REF_HOMEWORK, PUBLIC_UPDATE_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * One debate page for everyone (the owner's design of 2 December): the public page's body is the map. These check the map model it is drawn from
 * (lib/v4/publicMap.ts): what a dig found hangs under the path it was made on, a path a dig added says which card it came from and stands in that
 * card's place, a path debate's path keeps its title; and the dig asks of the places the map offers to dig (lib/v4/publicPage.ts): a still-argued
 * point, a whole path, a dig's own path.
 */
const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const seeded = (ref: string): PublicDebate => PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === ref));

describe("the public map's model", () => {
  it("hangs each dig's own paths under the path the dig was made on, by an id that names the dig and the path", () => {
    const { subs, subById } = publicMapOf(seeded(PUBLIC_REF));
    const under = subs.get("p-fares")!;
    expect(under.map((sub) => sub.id)).toEqual([publicSubId(PUBLIC_UPDATE_REF, "p-towns")]);
    expect(under[0]!.view.line).toContain("Small towns behave like large cities here");
    expect(under[0]!.digRef).toBe(PUBLIC_UPDATE_REF);
    expect(under[0]!.parentId).toBe("p-fares");
    // A dig's own path can be dug under that dig.
    expect(under[0]!.view.canDig).toBe(true);
    expect(subById.get(under[0]!.id)).toBe(under[0]);
    expect(subs.get("p-service")).toBeUndefined();
    // No colon: the id is one part of a selection ("sub:<id>") and of a map row ("sub:<id>@path:<id>").
    expect(under[0]!.id).not.toContain(":");
  });

  it("an added path says which card it came from, when and by whom, stands in that card's place, and has what its dig found under it", () => {
    const { map, subs } = publicMapOf(seeded(PUBLIC_REF_HOMEWORK));
    const added = map.paths.find((path) => path.id === "added:w")!;
    expect(added.added).toEqual({ place: "w", on: "2026-11-04", by: "Gentle Finch",
      summary: "A dig looked for careful studies of homework in the first school years. The few it found saw no clear gain in what children learned.",
      // The adding row and the card kind, so the person's private copy can say a path their own private dig added is theirs.
      ref: "f4100000-0000-4000-8000-000000000002", from: "wouldChange" });
    // The card "what would change the answer" is gone from the map: its path stands in its place. The objection is still there.
    expect(map.open.map((question) => question.id)).toEqual(["o:0"]);
    // Both of its dig's own paths hang under it.
    expect((subs.get("added:w") ?? []).map((sub) => [sub.digRef, sub.view.ref])).toEqual([
      [PUBLIC_ADDED_PATH_UPDATE_REF, "f4100000-0000-4000-8000-0000000000c1"], [PUBLIC_ADDED_PATH_UPDATE_REF, "f4100000-0000-4000-8000-0000000000c2"]
    ]);
    // The first cites two checked pages, by the codes its points write.
    expect(subs.get("added:w")![0]!.view.sources.map((source) => source.extract_id)).toEqual(["S1-1", "S1-2"]);
  });

  it("keeps the star on a still-argued point under a path, which the map now offers to dig", () => {
    const { map } = publicMapOf(seeded(PUBLIC_REF_HOMEWORK));
    const starred = map.paths.flatMap((path) => path.open).filter((question) => question.star);
    expect(starred).toHaveLength(1);
    expect(starred[0]!.kind).toBe("STILL_ARGUED");
    const path = map.paths.find((one) => one.id === "p-age")!;
    // A dig on the point rewrites its whole path: the point carries that path's position and its line now.
    expect(publicPointView(starred[0]!, { ref: "p-age", line: path.line }))
      .toMatchObject({ ref: starred[0]!.id, digRef: null, point: { place: starred[0]!.id, path: "p-age", pathLine: path.line } });
  });

  it("a path debate's path keeps its title on the map, the person's own never marked as theirs by an AI", () => {
    const debate = seeded("f4000000-0000-4000-8000-000000000003");
    const { map } = publicMapOf(debate);
    expect(map.paths[0]!.title).toEqual({ text: "Office trials kept the same output", theirs: false });
  });

  it("offers the composed answer as the whole answer only when it says more than the short one", () => {
    const debate = seeded(PUBLIC_REF_HOMEWORK);
    // A page whose composed answer is its short summary has nothing more to open.
    expect(publicMapOf(debate).map.sections).toEqual([]);
    const longer = { ...debate, answer: { ...debate.answer, summary_segments: [{ text: "First part of the whole answer." }, { text: "Second part." }] } };
    expect(publicMapOf(longer).map.sections).toEqual([{ title: "", paragraphs: ["First part of the whole answer.", "Second part."] }]);
  });
});

describe("the dig asks of the places the map offers", () => {
  const base = { publicRef: PUBLIC_REF, question: "Should cities make public transport free?", catalog: CATALOG, locale: "en" };

  it("a still-argued point is dug at its own place, with the person's views there; under no dig it names none", () => {
    const sent = publicPointDigAsk({ ...base, point: { place: "p:n-drivers", path: "p-fares", text: "Many drivers switched." }, digRef: null, views: [" Mine. "] })!;
    expect(sent.parent).toEqual({ public_ref: PUBLIC_REF, places: ["p:n-drivers"], mode: "quick",
      picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "p:n-drivers", text: "Mine." }] });
    expect(sent.questionLine).toContain("Many drivers switched.");
    // In the site's one Undo list the dig is the point's own.
    expect(sent.target.kind === "picks" ? sent.target.path?.id : null).toBe("p:n-drivers");
  });

  it("a path dug from its brief with nothing picked is the whole path, by its place alone, under its dig when it is a dig's own", () => {
    const path = { ref: "p-towns", digRef: PUBLIC_UPDATE_REF, line: "Small towns behave like large cities here: partly held.", fate: "PARTLY_HELD" as const };
    expect(publicDigAsk({ ...base, path, views: [] })).toBeNull();
    const brief = { question: "Do small towns behave like cities?", answers: [], ownWords: [] };
    const sent = publicDigAsk({ ...base, path, views: [], whole: true, brief })!;
    expect(sent.parent).toEqual({ public_ref: PUBLIC_REF, dig_ref: PUBLIC_UPDATE_REF, places: ["path:p-towns"], mode: "quick" });
    expect(sent.target.kind).toBe("path");
    expect(sent.questionLine.split("\n\n")[0]).toBe("Do small towns behave like cities?");
    // Its box knows its dig is waiting, whatever was picked.
    const entry = { id: 1, phase: "COUNTING", parentRunId: `public:${PUBLIC_REF}/${PUBLIC_UPDATE_REF}`, targetKey: "path:p-towns" } as unknown as DigUndoEntry;
    expect(waitingPublicDig([entry], PUBLIC_REF, { ref: "p-towns", digRef: PUBLIC_UPDATE_REF })).toBe(entry);
    expect(waitingPublicDig([entry], PUBLIC_REF, { ref: "p-towns", digRef: null })).toBeNull();
  });
});
