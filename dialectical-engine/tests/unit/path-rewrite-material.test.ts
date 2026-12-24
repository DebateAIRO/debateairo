// tests/unit/path-rewrite-material.test.ts
// W3-5 (dig-model revision 2026-10-30): the path rewrite's material is built by code, the same bytes every time; the 100K
// guard (W0-1 §1.4) passes a body of 195,904 bytes and refuses 195,905; the ladder keeps whole statements, never cutting
// inside a text, and a material that fits on no step is TOO_LARGE. Made-up debates.
import { purposeLinesMaterial } from "@debateai/contract";
import { describe, expect, it } from "vitest";
import { buildFramedPrompt, type PromptPacket } from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { PATH_REWRITE_REPLY_ISSUES, PATH_REWRITE_WRITER_V3_PROMPT_CONTRACT, STORY_LINE_REFUSAL_CODES, ordinaryRefWordsOf, pathRewriteReplyIssues, type PathRewriteDraft } from "@debateai/story";
import {
  PATH_REWRITE_BODY_MAX_BYTES, PATH_REWRITE_BODY_OTHER_MEMBERS_BYTES, PATH_REWRITE_INPUT_OVER_LIMIT, buildPathRewriteMaterial,
  pathRewriteBodyBytes, pathRewriteBodyFits, pathRewriteDigPathsOf, pathRewriteGuard, type PathRewriteDigPath,
  type PathRewriteMaterialInput, type PathRewritePoint
} from "../../apps/runner/src/path-rewrite-material.js";
import { AI_PICK, DIG_NODES, OWN_VIEW, PARENT_POINTS, dig, digSnapshot, storyParentPath } from "../support/path-rewrite-world.js";

const input = (overrides: Partial<PathRewriteMaterialInput> = {}): PathRewriteMaterialInput => ({
  question: dig().question, parent: storyParentPath(), picks: [AI_PICK, OWN_VIEW],
  digPaths: pathRewriteDigPathsOf(digSnapshot("55555555-5555-4555-8555-555555555555", { resolve: () => null, backups: [] }),
    new Map([[DIG_NODES.bridge, { reviewOutcome: "dispute" as const }]])),
  ...overrides
});
const built = (material: ReturnType<typeof buildPathRewriteMaterial>) => {
  if (material.kind !== "BUILT") throw new Error("expected a built material");
  return material;
};
const fieldsOf = (material: ReturnType<typeof built>) => new Map(material.material.writer.map((entry) => [entry.name, entry.content] as const));

describe("W3-5 the rewrite's material", () => {
  it("is the same bytes every time, and the framed prompts are byte-identical once the fence and canary are masked", () => {
    const one = built(buildPathRewriteMaterial(input()));
    const two = built(buildPathRewriteMaterial(input()));
    expect(JSON.stringify(two.material.writer)).toBe(JSON.stringify(one.material.writer));
    const packet = (fields: typeof one.material.writer) => buildFramedPrompt({ contract: PATH_REWRITE_WRITER_V3_PROMPT_CONTRACT, material: fields }).packet;
    expect(canonicalPromptFingerprint(packet(two.material.writer).messages)).toBe(canonicalPromptFingerprint(packet(one.material.writer).messages));
    expect([...fieldsOf(one).keys()]).toEqual(["question", "place", "purpose", "path", "picks", "dig_paths", "reader"]);
    expect(one.ladderStep).toBe(1);
  });

  it("carries the parent path with its trust words and only the extracts its points cite, the picks marked, the dig's paths in the judges' order", () => {
    const material = built(buildPathRewriteMaterial(input({ parent: storyParentPath({ extracts: [
      ...storyParentPath().extracts, { pointId: "not-a-point-of-the-path", label: "S9-9", site: "x.example", title: null, quote: "Unrelated." }] }) })));
    const fields = fieldsOf(material);
    expect(JSON.parse(fields.get("path")!)).toEqual({
      line: "Yes: a second pier would cut the queues.", fate: "HELD_UP",
      points: [{ ref: "P1", text: "Queues at the pier run long at rush hour.", on: "path", side: "for", trust: "SURE_FOR_CASE" },
        { ref: "P2", text: "A pier costs more than a bus line.", on: "path", side: "against", trust: "STILL_ARGUED", disputed: true }],
      sources: [{ ref: "S1-1", point: "P1", site: "harbour.example", title: "Pier queues", quote: "Queues reach forty minutes at eight." }]
    });
    expect(JSON.parse(fields.get("picks")!)).toEqual([{ text: AI_PICK.text, marked: "AI_SUGGESTION" }, { text: OWN_VIEW.text, marked: "PERSON_OWN_VIEW" }]);
    const digPaths = JSON.parse(fields.get("dig_paths")!) as Array<{ ref: string; place: number; statement: string; points: unknown[] }>;
    expect(digPaths.map((path) => [path.ref, path.place, path.statement])).toEqual([
      ["D1", 1, "No: winter ridership falls by half."], ["D2", 2, "Yes: winter crowds fill both piers."]]);
    expect(digPaths[0]!.points).toEqual([{ ref: "P3", text: "Winter queues are short.", on: "D1", side: "for" },
      { ref: "P4", text: "The bridge takes winter traffic.", on: "D1", side: "for", disputed: true }]);
    expect(material.material.index).toEqual({ pointRefs: new Set(["P1", "P2", "P3", "P4", "P5"]), digPathRefs: ["D1", "D2"], personWords: true, ordinaryRefWords: new Set(),
      questionLine: "Should Harbour Town build a second ferry pier?" });
    expect(material.digPathRefs.get("D1")).toBe(DIG_NODES.no);
    expect(material.pointIds.get("P4")).toBe(DIG_NODES.bridge);
  });

  it("the 100K guard: (bytes / 2) + 2,048 ≤ 100,000 passes 195,904 and refuses 195,905, on every packet sent, unless the vendor's count is under", async () => {
    expect(PATH_REWRITE_BODY_MAX_BYTES).toBe(195_904);
    expect(pathRewriteBodyFits(195_904)).toBe(true);
    expect(pathRewriteBodyFits(195_905)).toBe(false);
    const packetOf = (bodyBytes: number): PromptPacket => {
      const empty = Buffer.byteLength(JSON.stringify({ messages: [{ role: "user", content: "" }] }), "utf8") + PATH_REWRITE_BODY_OTHER_MEMBERS_BYTES;
      return { messages: [{ role: "user", content: "x".repeat(bodyBytes - empty) }] };
    };
    expect(pathRewriteBodyBytes(packetOf(195_904))).toBe(195_904);
    expect(await pathRewriteGuard(packetOf(195_904))).toEqual(packetOf(195_904));
    await expect(pathRewriteGuard(packetOf(195_905))).rejects.toMatchObject({ code: PATH_REWRITE_INPUT_OVER_LIMIT });
    // Over the estimate, the vendor's own count decides; a failed count leaves the estimate's answer.
    expect(await pathRewriteGuard(packetOf(195_905), async () => 99_999)).toEqual(packetOf(195_905));
    await expect(pathRewriteGuard(packetOf(195_905), async () => 100_000)).rejects.toMatchObject({ code: PATH_REWRITE_INPUT_OVER_LIMIT });
    await expect(pathRewriteGuard(packetOf(195_905), async () => null)).rejects.toMatchObject({ code: PATH_REWRITE_INPUT_OVER_LIMIT });
    // The story package's list of the line's refusals names this guard's code, so a dig's own rewrite whose checker it refused is served
    // not checked (migration 0260).
    expect(STORY_LINE_REFUSAL_CODES).toContain(PATH_REWRITE_INPUT_OVER_LIMIT);
  });

  it("the ladder: a big dig keeps fewer WHOLE points, disputed first, with only their extracts; no text is ever cut", () => {
    const long = (label: string, at: number) => `${label} ${String(at)}: ${"winter ferries carry fewer riders than summer ones; ".repeat(60)}end.`;
    const points = (pathAt: number): PathRewritePoint[] => Array.from({ length: 12 }, (_, at) => ({
      id: `p-${String(pathAt)}-${String(at)}`, text: long(`point ${String(pathAt)}`, at), onId: null, side: "for" as const, trust: null, disputed: at === 11 }));
    const bigPaths: PathRewriteDigPath[] = Array.from({ length: 6 }, (_, pathAt) => ({ positionRef: `pos-${String(pathAt)}`,
      statement: long("answer", pathAt), points: points(pathAt),
      extracts: points(pathAt).map((point) => ({ pointId: point.id, label: `E-${point.id}`, site: "x.example", title: null, quote: long("quote", pathAt) })) }));
    const whole = new Set([...bigPaths.flatMap((path) => [path.statement, ...path.points.map((point) => point.text), ...path.extracts.map((entry) => entry.quote)])]);
    const material = built(buildPathRewriteMaterial(input({ digPaths: bigPaths })));
    expect(material.ladderStep).toBeGreaterThan(1);
    expect(pathRewriteBodyFits(material.bodyBytes)).toBe(true);
    const digPaths = JSON.parse(fieldsOf(material).get("dig_paths")!) as Array<{ statement: string; points: Array<{ ref: string; text: string; disputed?: true }>;
      sources: Array<{ point: string; quote: string }> }>;
    expect(digPaths).toHaveLength(6);
    for (const path of digPaths) {
      // Every statement stays, whole; every kept text is one of the input's texts, whole.
      expect(whole.has(path.statement)).toBe(true);
      for (const point of path.points) expect(whole.has(point.text)).toBe(true);
      for (const source of path.sources) expect(whole.has(source.quote)).toBe(true);
      expect(path.points.length).toBeLessThan(12);
      // The disputed point is kept first, and only the kept points' extracts ride along.
      if (path.points.length > 0) expect(path.points.some((point) => point.disputed === true)).toBe(true);
      expect(path.sources.every((source) => path.points.some((point) => point.ref === source.point))).toBe(true);
    }
    // A point the step left out is not a ref the reply may rest on; refs keep their numbers across steps.
    const kept = new Set(digPaths.flatMap((path) => path.points.map((point) => point.ref)));
    expect([...material.material.index.pointRefs].filter((name) => !["P1", "P2"].includes(name)).sort()).toEqual([...kept].sort());
    expect(material.pointIds.get("P3")).toBe("p-0-0");
  });

  // The end game, stage 2, Task 28d: many points of a dig may name one long complete example (a recipe). Its text counted once for each of them
  // filled the room, and points were left out with nothing said.
  describe("a complete example that many points name", () => {
    const example = (bytes: number, label = "S1-1") => ({ label, site: "recipes.example", title: "Croissants", quote: `Croissants ${"r".repeat(bytes - 11)}`, example: true as const });
    const pathOf = (at: number, count: number, extract: (n: number) => Omit<PathRewriteDigPath["extracts"][number], "pointId">): PathRewriteDigPath => {
      const points = Array.from({ length: count }, (_, n): PathRewritePoint => ({ id: `d${String(at)}-${String(n)}`, text: `Point ${String(n)}.`, onId: null, side: "for", trust: null, disputed: false }));
      return { positionRef: `b${String(at)}`, statement: "Rest the dough a day.", points, extracts: points.map((point, n) => ({ pointId: point.id, ...extract(n) })) };
    };
    type Shown = Array<{ points: Array<{ ref: string }>; sources: Array<{ ref: string; point: string; quote: string }> }>;
    const shown = (digPaths: readonly PathRewriteDigPath[], version?: "v4") => {
      const material = built(buildPathRewriteMaterial(input({ digPaths, ...(version === undefined ? {} : { version }) })));
      return { bodyBytes: material.bodyBytes, ladderStep: material.ladderStep, paths: JSON.parse(fieldsOf(material).get("dig_paths")!) as Shown };
    };

    it("nine points naming one 16,000-byte example: every point stays, and its text goes once, naming the nine", () => {
      const long = example(16_000);
      const { paths: [path], bodyBytes } = shown([pathOf(1, 9, () => long)], "v4");
      expect(path!.points).toHaveLength(9);
      expect(path!.sources).toEqual([{ ref: "S1-1", point: "P3, P4, P5, P6, P7, P8, P9, P10, P11", site: "recipes.example", title: "Croissants", quote: long.quote }]);
      expect(pathRewriteBodyFits(bodyBytes)).toBe(true);
    });

    it("once in the whole rewrite, also when points of two of the dig's paths name it; every other source stays as it was", () => {
      const long = example(16_000);
      const fact = { label: "S1-2", site: "two.example", title: null, quote: "Butter sets at 4 degrees." };
      const { paths } = shown([pathOf(1, 6, () => long), pathOf(2, 6, (n) => n === 5 ? fact : long)]);
      expect(paths.map((path) => path.points.length)).toEqual([6, 6]);
      expect(paths.map((path) => path.sources.map((source) => [source.ref, source.point, source.quote.length]))).toEqual([
        [["S1-1", "P3, P4, P5, P6, P7, P8, P9, P10, P11, P12, P13", 16_000]], [["S1-2", "P14", 25]]]);
    });

    it("too many long examples even once each: cut to the short quote people are shown, as the story does, and every point stays", () => {
      const { paths: [path] } = shown([pathOf(1, 12, (n) => example(16_000, `S1-${String(n + 1)}`))]);
      expect(path!.points).toHaveLength(12);
      for (const source of path!.sources) {
        expect(source.quote.endsWith("…")).toBe(true);
        expect(source.quote.length).toBeLessThanOrEqual(120);
      }
      expect(path!.sources.map((source) => source.point)).toEqual(Array.from({ length: 12 }, (_, n) => `P${String(n + 3)}`));
    });

    // Review of 28d, Important 1: the list of names an example's one entry carries is code's own writing, never the material's ordinary words.
    it("a reply that names one of those points in its text is still refused, and the material's own \"vitamin D3\" still passes", () => {
      const facts = (at: number) => pathOf(at, 1, () => ({ label: `S${String(at)}-1`, site: "two.example", title: null, quote: "Butter holds vitamin D3." }));
      const refusedIn = (digPaths: readonly PathRewriteDigPath[]) => {
        const { index } = built(buildPathRewriteMaterial(input({ digPaths }))).material;
        const refused = (line: string) => pathRewriteReplyIssues({ line, summary: "Rest it.", fate: "HELD_UP", what_changed: [{ text: "Rest it.", rests_on: ["P4"] }], view: null,
          dig_paths: [] } as unknown as PathRewriteDraft, index).some((issue) => issue.message === PATH_REWRITE_REPLY_ISSUES.refInProse);
        return { ordinary: index.ordinaryRefWords, refused };
      };
      const nine = refusedIn([pathOf(1, 9, () => example(16_000))]);
      expect(nine.ordinary).toEqual(new Set());
      expect(nine.refused("As P4 and P5 show, a day in the cold works best.")).toBe(true);
      expect(nine.refused("A day in the cold works best.")).toBe(false);
      const three = refusedIn([pathOf(1, 9, () => example(16_000)), facts(2), facts(3)]);
      expect(three.ordinary).toEqual(new Set(["D3"]));
      expect(three.refused("It holds vitamin D3.")).toBe(false);
      expect(three.refused("It holds vitamin D3, as P11 says.")).toBe(true);
    });

    it("where everything fits as it is (a Quick dig of a few points), and where no source is an example: the same bytes as without the mark", () => {
      const bytesOf = (digPaths: readonly PathRewriteDigPath[]) => JSON.stringify(built(buildPathRewriteMaterial(input({ digPaths }))).material.writer);
      const unmarked = ({ example: _example, ...extract }: ReturnType<typeof example>) => extract;
      const quick = bytesOf([pathOf(1, 5, () => example(16_000))]);
      expect(quick).toBe(bytesOf([pathOf(1, 5, () => unmarked(example(16_000)))]));
      expect(quick.split("Croissants r").length - 1).toBe(5);
      // Twelve ordinary quotes too big together: today's step, fewer whole points, each with its own whole quote.
      const plain = shown([pathOf(1, 12, () => unmarked(example(16_000)))]);
      expect(plain.ladderStep).toBe(2);
      expect(plain.paths[0]!.points).toHaveLength(8);
      expect(plain.paths[0]!.sources.map((source) => [source.point, source.quote.length])).toEqual(Array.from({ length: 8 }, (_, n) => [`P${String(n + 3)}`, 16_000]));
    });
  });

  it("nothing fits on any step: TOO_LARGE (the rewrite is stored FAILED, the path keeps its text)", () => {
    const huge = "a ferry line that runs all night ".repeat(7000);
    expect(buildPathRewriteMaterial(input({ parent: storyParentPath({ line: huge }) }))).toMatchObject({ kind: "TOO_LARGE" });
  });

  it("the dig's own paths: the winner, the runner-up, then by strength; each point once; a set-aside node is left out", () => {
    const snapshot = digSnapshot("55555555-5555-4555-8555-555555555555", { resolve: () => null, backups: [] });
    const third = { ...snapshot.nodes[0]!, nodeId: "aaaaaaaa-0000-4000-8000-000000000009", claim: "Maybe: build it later.", finalStrength: 0.9 };
    const aside = { ...snapshot.nodes[2]!, nodeId: "aaaaaaaa-0000-4000-8000-00000000000a", claim: "Set aside.", excludedReason: "OFF_TOPIC" };
    const paths = pathRewriteDigPathsOf({ ...snapshot, nodes: [...snapshot.nodes, third, aside],
      arrows: [...snapshot.arrows, { sourceNodeId: aside.nodeId, targetNodeId: DIG_NODES.no, polarity: "attack" as const }] }, new Map());
    expect(paths.map((path) => path.positionRef)).toEqual([DIG_NODES.no, DIG_NODES.yes, third.nodeId]);
    expect(paths[0]!.points.map((point) => point.id)).toEqual([DIG_NODES.queues, DIG_NODES.bridge]);
    expect(paths[1]!.points.map((point) => [point.id, point.side])).toEqual([[DIG_NODES.buses, "against"]]);
  });
});

describe("decision 29: the person's step-2 answers reach the rewrite's AI", () => {
  const LINE = "Should the town build a second pier?\n\nWhich town? Harbour Town.\nPlease also look at: fishing jobs.";
  const LINES = { answers: [{ question: "Which town?", answer: "Harbour Town" }], angles: ["fishing jobs"] };
  const packetText = (question: ReturnType<typeof input>["question"]) =>
    [...fieldsOf(built(buildPathRewriteMaterial(input({ question })))).entries()].map(([name, content]) => `${name}=${content}`);
  it("in the question's own field, on every language, and not a second time", () => {
    const fields = packetText({ ...dig().question, line: LINE, ...purposeLinesMaterial(LINE, LINES) });
    expect(fields).toContain(`question=${LINE}`);
    expect(fields.some((field) => field.startsWith("purpose="))).toBe(false);
  });
  it("in the purpose field, when the question's words no longer say them", () => {
    const fields = packetText({ ...dig().question, line: "Should the town build a second pier?", ...purposeLinesMaterial("Should the town build a second pier?", LINES) });
    expect(fields).toContain("purpose=Which town? Harbour Town.\nfishing jobs");
  });
  it("an old debate's first-shape lines stay in their own fields", () => {
    const fields = packetText({ ...dig().question, ...purposeLinesMaterial("Q?", { place: "In Harbour Town", time: "Next year", purpose: "To vote" }) });
    expect(fields).toEqual(expect.arrayContaining(["place=In Harbour Town", "time=Next year", "purpose=To vote"]));
  });

  describe("no prose names a point or a dig path by its ref (found on a saved Romanian debate: 'P1-P6', 'D1 and D2')", () => {
    const index = { pointRefs: new Set(["P1", "P2"]), digPathRefs: ["D1"], personWords: false };
    const reply = (over: Partial<PathRewriteDraft> = {}): PathRewriteDraft => ({ line: "A line.", summary: "A summary.", fate: "HELD_UP",
      what_changed: [{ text: "A sentence.", rests_on: ["P1"] }], view: null, dig_paths: [{ position_ref: "D1", line: "A dig line.", fate: "HELD_UP" }], ...over }) as PathRewriteDraft;
    const refused = (draft: PathRewriteDraft, words?: ReadonlySet<string>) => pathRewriteReplyIssues(draft, { ...index, ...(words === undefined ? {} : { ordinaryRefWords: words }) })
      .filter((issue) => issue.message === PATH_REWRITE_REPLY_ISSUES.refInProse).map((issue) => issue.path);

    it("refuses a ref in every field a reader meets, and says which", () => {
      expect(refused(reply())).toEqual([]);
      expect(refused(reply({ summary: "Points P1-P2 and D1 say so." }))).toEqual([["summary"]]);
      expect(refused(reply({ line: "(P2) holds." }))).toEqual([["line"]]);
      expect(refused(reply({ what_changed: [{ text: "D1 și mai mult.", rests_on: ["P1"] }] }))).toEqual([["what_changed", 0, "text"]]);
      expect(refused(reply({ dig_paths: [{ position_ref: "D1", line: "As P1 said.", fate: "HELD_UP" }] }))).toEqual([["dig_paths", 0, "line"]]);
    });

    it("leaves a word alone that merely looks like one: not given by this material, or part of a longer word, or the material's own word", () => {
      expect(refused(reply({ summary: "Route P9 and the P1X engine, and P2P." }))).toEqual([]);
      expect(refused(reply({ summary: "Vitamin D1 helps." }), new Set(["D1"]))).toEqual([]);
    });

    it("the material tells the material's own words from the refs it hands out", () => {
      const parent = storyParentPath();
      const built = buildPathRewriteMaterial(input({ parent: { ...parent, line: "Does vitamin D2 help on the piers?" } }));
      if (built.kind !== "BUILT") throw new Error(built.kind);
      expect(built.material.index.ordinaryRefWords).toEqual(new Set(["D2"]));
    });

    it("every form the material writes its refs in is code's own: one name, a list in one text, and the points an item rests on", () => {
      const words = ordinaryRefWordsOf([JSON.stringify({ points: [{ ref: "P1", on: "D1" }], sources: [{ ref: "S1-1", point: "P1" }, { ref: "S1-2", point: "P1, P2" }] }),
        JSON.stringify({ items: [{ item: "Rest it a day", rests_on: ["P1", "P3"], disputed: false }, { item: "Vitamin D3 keeps", rests_on: [] }, { item: "Fold it", rests_on: ["P2"] }] })]);
      expect(words).toEqual(new Set(["D3"]));
      const three = { ...index, pointRefs: new Set(["P1", "P2", "P3"]), digPathRefs: ["D1", "D2", "D3"], ordinaryRefWords: words };
      const lines = (line: string) => pathRewriteReplyIssues(reply({ line }), three).filter((issue) => issue.message === PATH_REWRITE_REPLY_ISSUES.refInProse).map((issue) => issue.path);
      expect(lines("As P1 shows, rest it.")).toEqual([["line"]]);
      expect(lines("Vitamin D3 keeps.")).toEqual([]);
      // A page's own words that look like that writing are quoted once more inside the material: they stay the material's words.
      expect(ordinaryRefWordsOf([JSON.stringify({ quote: 'Seat "rests_on":["P1"] here' })])).toEqual(new Set(["P1"]));
      expect(ordinaryRefWordsOf([JSON.stringify({ quote: 'Seat "point":"P1, P2" here' })])).toEqual(new Set(["P1", "P2"]));
    });

    it("a rewrite in items, built for real: items resting on several points, on one and on none add no ordinary word, so a name is still refused", () => {
      const item = (text: string, rests_on: readonly string[]) => ({ item: text, rests_on: [...rests_on], disputed: false, other: null });
      const settles = { items: [item("Butter: 180 g", [PARENT_POINTS.queues, PARENT_POINTS.cost]), item("Yeast: 7 g", [PARENT_POINTS.cost]), item("Salt: 8 g", [])], not_taken: [], nothing_settled: null };
      const { material } = built(buildPathRewriteMaterial(input({ version: "v4", endGame: { before: { kind: "ITEMS", settles }, otherPaths: [], dug: null } })));
      const path = material.writer.find((entry) => entry.name === "path")!.content;
      for (const list of ['"rests_on":["P1","P2"]', '"rests_on":["P2"]', '"rests_on":[]']) expect(path, list).toContain(list);
      expect(material.index.ordinaryRefWords).toEqual(new Set());
      const at = (over: Partial<PathRewriteDraft>) => pathRewriteReplyIssues(reply(over), material.index)
        .filter((issue) => issue.message === PATH_REWRITE_REPLY_ISSUES.refInProse).map((issue) => issue.path);
      expect(at({ line: "As P1 shows, use less butter." })).toEqual([["line"]]);
      expect(at({ summary: "P2 says no." })).toEqual([["summary"]]);
      expect(at({})).toEqual([]);
    });
  });
});

// The dig brief: a dig started from its brief carries the brief's note for the debaters as a line of its own question. The path writer reads
// the dig's own question in a field of its own (code's material: the sealed writer's words are unchanged), after the picks.
describe("the dig's own question in the path writer's material", () => {
  const asked = "Which storage could carry a windless week?\n\n“Should we build more nuclear?”\nWhich week? A winter week.\nAlready found: renewables are cheaper. Weigh batteries against pumped hydro.";
  it("is given whole, after the picks and before the dig's paths, when it was read", () => {
    const material = built(buildPathRewriteMaterial(input({ digQuestion: asked })));
    expect(fieldsOf(material).get("dig_question")).toBe(asked);
    const names = material.material.writer.map((entry) => entry.name);
    expect(names.indexOf("dig_question")).toBe(names.indexOf("picks") + 1);
    expect(names.indexOf("dig_paths")).toBe(names.indexOf("dig_question") + 1);
  });
  it("is left out when it was not read: the material as before, byte for byte", () => {
    expect(fieldsOf(built(buildPathRewriteMaterial(input()))).has("dig_question")).toBe(false);
  });
});
