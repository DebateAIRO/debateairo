// tests/unit/investigation-dossier.test.ts
// W5-1: the final report's dossier — the same bytes every time, the rewrite cards in tree order, by map order, the rewritten
// paths with the story's line beside them, a FAILED rewrite bringing its dig's own material, the person's views beside
// their verdicts, the shown quotes cut to 120 characters, the earlier report from version 2 on, the 100K guard and the
// ladder: a level-10 tree still fits, whole statements only, and every shortening counted.
import { InvestigationReportPathSchema, purposeLinesMaterial } from "@debateai/contract";
import { describe, expect, it } from "vitest";
import { buildFramedPrompt } from "@debateai/providers";
import { REPORT_STORY_PROMPT_CONTRACT, STORY_LINE_REFUSAL_CODES } from "@debateai/story";
import {
  buildInvestigationDossier, digsInTreeOrder, dossierFieldsOf, investigationReportGuard, INVESTIGATION_REPORT_INPUT_OVER_LIMIT,
  type Dossier, type DossierDig
} from "../../apps/runner/src/investigation-dossier.js";
import { closeInvestigation, type InvestigationReportContent } from "../../apps/runner/src/investigation-close.js";
import { pathRewriteBodyBytes, pathRewriteBodyFits } from "../../apps/runner/src/path-rewrite-material.js";
import { versionPathGroups } from "../../apps/ui/lib/v4/reportPaths.js";
import {
  DIG_FAILED, DIG_NESTED, DIG_READY, OWN_VIEW, PATH_NO, PATH_YES, ROOT, closingOf, deepChain, failedDig, investigationInput, memoryReports,
  nestedDig, readyDig, settingsOver, team
} from "../support/investigation-close-world.js";

const built = (input = investigationInput()): Dossier => {
  const dossier = buildInvestigationDossier(input);
  if (dossier.kind !== "BUILT") throw new Error("the dossier did not fit");
  return dossier;
};
const field = (dossier: Dossier, name: string): unknown => JSON.parse(dossierFieldsOf(dossier).find((entry) => entry.name === name)!.content);

describe("W5-1 the final report's dossier", () => {
  it("is the same bytes every time, whatever order the store hands the digs in", () => {
    const first = built();
    const again = built();
    const shuffled = built(investigationInput({ digs: [readyDig(), failedDig(), nestedDig()] }));
    expect(JSON.stringify(dossierFieldsOf(again))).toBe(JSON.stringify(dossierFieldsOf(first)));
    expect(JSON.stringify(dossierFieldsOf(shuffled))).toBe(JSON.stringify(dossierFieldsOf(first)));
    expect(shuffled.fingerprint).toBe(first.fingerprint);
    expect(first.fingerprint).toMatch(/^[0-9a-f]{64}$/u);
    // A different investigation is a different dossier.
    expect(built(investigationInput({ digs: [readyDig()] })).fingerprint).not.toBe(first.fingerprint);
  });

  it("orders the cards in tree order, by map order: a path's digs, then the digs of their own paths, then the next path", () => {
    expect(digsInTreeOrder(investigationInput()).map((dig) => dig.runId)).toEqual([DIG_READY, DIG_NESTED, DIG_FAILED]);
    const cards = field(built(), "follow_ups") as Array<{ ref: string; from: unknown; level: number }>;
    expect(cards.map((card) => [card.ref, card.from, card.level])).toEqual([
      ["G1", { debate: "first", path: "A1" }, 1],
      ["G2", { debate: "G1", path: "G1.D1" }, 2],
      ["G3", { debate: "first", path: "A2" }, 1]
    ]);
  });

  it("gives each path its latest rewrite, the story's line beside it, and the rewrites that made it, in order", () => {
    const first = field(built(), "first_debate") as { answer: unknown; paths: Array<Record<string, unknown>> };
    expect(first.answer).toEqual({ short: "Yes, for rush hour.", summary: "A second pier relieves the morning crush.", would_change: "Falling ridership would change it." });
    expect(first.paths[0]).toMatchObject({ ref: "A1", line: "Partly: a second pier helps at rush hour, not in winter.", fate: "PARTLY_HELD",
      story_line: "Yes: a second pier would relieve rush hour.", rewritten_by: ["G1"] });
    // A FAILED rewrite changes nothing: the path keeps the story's line.
    expect(first.paths[1]).toMatchObject({ ref: "A2", line: "No: the money is better spent on buses.", fate: "HELD_UP", rewritten_by: ["G3"] });
    expect(first.paths[1]).not.toHaveProperty("story_line");
  });

  it("a READY card holds the picks marked, the text before and after, what the dig changed, the verdict and the dig's paths", () => {
    const [card] = field(built(), "follow_ups") as Array<Record<string, unknown>>;
    expect(card).toEqual({
      ref: "G1", from: { debate: "first", path: "A1" }, level: 1,
      picks: [{ text: OWN_VIEW, marked: "PERSON_OWN_VIEW" }, { text: "How full are winter ferries?", marked: "AI_SUGGESTION" }],
      rewrite: {
        state: "READY",
        before: { line: "Yes: a second pier would relieve rush hour.", fate: "HELD_UP" },
        after: { line: "Partly: a second pier helps at rush hour, not in winter.", summary: "The dig found winter ridership falls by half.", fate: "PARTLY_HELD" },
        what_changed: ["The dig weakened the year-round case: winter ridership falls."],
        view: { outcome: "HELPED", scope: "PATH", reason: "Winter ridership does fall by half." },
        dig_paths: [{ ref: "G1.D1", line: "Winter ridership falls.", fate: "HELD_UP" }]
      }
    });
    // The person's view, word for word, marked as theirs, beside its verdict.
    expect(field(built(), "views")).toEqual([{ card: "G1", words: [OWN_VIEW], marked: "PERSON",
      verdict: { outcome: "HELPED", scope: "PATH", reason: "Winter ridership does fall by half." } }]);
  });

  it("a FAILED rewrite brings in its dig's own material: its paths and their points", () => {
    const cards = field(built(), "follow_ups") as Array<Record<string, unknown>>;
    expect(cards[2]).toMatchObject({ ref: "G3", rewrite: { state: "FAILED" }, own_material: { answer: [],
      paths: [{ ref: "G3.D1", statement: "Buses carry fewer at the peak.",
        points: [{ text: "A bus carries 80 people; a ferry 400.", on: "G3.D1", side: "for" }] }] } });
    // Its points are refs the answer may rest on.
    const dossier = built();
    const pointRef = ((cards[2] as { own_material: { paths: Array<{ points: Array<{ ref: string }> }> } }).own_material.paths[0]!.points[0]!.ref);
    expect(dossier.material.index.refs.has(pointRef)).toBe(true);
    expect(dossier.material.index.cardRefs).toEqual(["G1", "G2", "G3"]);
    expect([...dossier.cardRuns]).toEqual([["G1", DIG_READY], ["G2", DIG_NESTED], ["G3", DIG_FAILED]]);
  });

  it("keeps only the quote people see (at most 120 characters) and reader 1's line; the newest rewrite read is recorded", () => {
    const dossier = built();
    const sources = field(dossier, "sources") as Array<{ ref: string; quote: string; line: string }>;
    // The two paths cite one page's one quote: one source, cited twice.
    expect(sources).toHaveLength(1);
    for (const source of sources) {
      expect(Array.from(source.quote).length).toBeLessThanOrEqual(120);
      expect(source.quote.endsWith("…")).toBe(true);
      expect(source.line).toBe("The city's own ridership counts.");
    }
    expect(dossier.sources.map((source) => [source.site, source.link])).toEqual([["city.example.org", "https://city.example.org/ferry-ridership"]]);
    expect(dossier.coveredRewrite).toEqual({ rewriteId: "88888888-8888-4888-8888-888888888888", recordedAt: "2026-10-31T12:05:00.000Z" });
    expect(buildInvestigationDossier(investigationInput({ digs: [] })).kind === "BUILT"
      && (built(investigationInput({ digs: [] })).coveredRewrite)).toBeNull();
  });

  it("from version 2 on holds the earlier report's answer (F8 A); version 1 has none", () => {
    expect(dossierFieldsOf(built()).some((entry) => entry.name === "earlier_report")).toBe(false);
    const later = built(investigationInput({ earlier: { version: 1, segments: ["Build it."] } }));
    expect(field(later, "earlier_report")).toEqual({ version: 1, answer: ["Build it."] });
  });

  it("puts the dossier first and the step's own fields after it, the reader and language fields last", () => {
    const dossier = built();
    const names = (fields: readonly { name: string }[]) => fields.map((entry) => entry.name);
    expect(names(dossier.material.answerWriter)).toEqual(["question", "first_debate", "follow_ups", "views", "sources", "answer_length"]);
    const opening = JSON.stringify(dossierFieldsOf(dossier));
    for (const fields of [dossier.material.answerWriter, dossier.material.storyWriterOf({ segments: [{ text: "Build it.", rests_on: [] }] })]) {
      expect(JSON.stringify(fields.slice(0, dossierFieldsOf(dossier).length))).toBe(opening);
    }
  });

  it("the 100K guard: a body of 195,904 bytes passes, 195,905 is refused before anything is sent unless the vendor's count is under the line", async () => {
    expect(pathRewriteBodyFits(195_904)).toBe(true);
    expect(pathRewriteBodyFits(195_905)).toBe(false);
    const huge = buildFramedPrompt({ contract: REPORT_STORY_PROMPT_CONTRACT, material: [{ name: "question", content: "q".repeat(200_000) }] }).packet;
    await expect(investigationReportGuard(huge)).rejects.toMatchObject({ code: INVESTIGATION_REPORT_INPUT_OVER_LIMIT });
    // Over by the estimate (about 101,700 tokens at bytes / 2 and the room), the vendor's own count decides.
    expect(await investigationReportGuard(huge, async () => 50_000)).toBe(huge);
    await expect(investigationReportGuard(huge, async () => 100_000)).rejects.toMatchObject({ code: INVESTIGATION_REPORT_INPUT_OVER_LIMIT });
    await expect(investigationReportGuard(huge, async () => null)).rejects.toMatchObject({ code: INVESTIGATION_REPORT_INPUT_OVER_LIMIT });
    // The story package's list of the line's refusals names this guard's code, so a report's story checker refused by it is served not checked.
    expect(STORY_LINE_REFUSAL_CODES).toContain(INVESTIGATION_REPORT_INPUT_OVER_LIMIT);
  });

  it("a level-10 tree fits the ladder: whole statements only, the shortening counted and disclosed", () => {
    const deep = investigationInput({ digs: deepChain(10) });
    const dossier = built(deep);
    expect(dossier.ladderStep).toBeGreaterThan(1);
    // The largest call (the storyteller's first packet plus round 2's room) stays under the line.
    const story = buildFramedPrompt({ contract: REPORT_STORY_PROMPT_CONTRACT, material: dossier.material.storyWriterOf({ segments: [{ text: "x", rests_on: [] }] }) }).packet;
    expect(pathRewriteBodyFits(pathRewriteBodyBytes(story))).toBe(true);
    expect(pathRewriteBodyFits(pathRewriteBodyBytes(buildFramedPrompt({ contract: REPORT_STORY_PROMPT_CONTRACT,
      material: dossier.material.answerWriter }).packet))).toBe(true);
    // Whole statements: every text kept is a text given, never cut inside.
    const cards = field(dossier, "follow_ups") as Array<Record<string, unknown>>;
    const given = new Set(deep.digs.flatMap((dig) => [dig.picks[0]!.text, ...(dig.rewrite?.whatChanged ?? [])]));
    for (const card of cards) {
      const texts = [(card.also_dug as { pick?: string } | undefined)?.pick, ...((card.rewrite as { what_changed?: string[] } | undefined)?.what_changed ?? []),
        ...((card.picks as Array<{ text: string }> | undefined) ?? []).map((pick) => pick.text)].filter((text): text is string => text !== undefined);
      for (const text of texts) expect(given.has(text)).toBe(true);
    }
    // The deepest levels went to one line first: a level-10 card is never fuller than a level-1 card.
    const form = (card: Record<string, unknown>) => ("also_dug" in card ? 0 : "before" in (card.rewrite as object) ? 2 : 1);
    const byLevel = new Map<number, number>();
    for (const card of cards) byLevel.set(card.level as number, Math.max(byLevel.get(card.level as number) ?? 0, form(card)));
    expect(byLevel.get(10) ?? 0).toBeLessThanOrEqual(byLevel.get(1) ?? 0);
    expect(dossierFieldsOf(dossier).some((entry) => entry.name === "left_out")).toBe(dossier.leftOut > 0);
    // So large that levels 1 to 3 alone do not fit: the list is gone, then the ladder runs on those levels. Nothing deeper is a card.
    expect(cards.every((card) => (card.level as number) <= 3)).toBe(true);
    expect(dossierFieldsOf(dossier).map((entry) => entry.name)).not.toContain("deeper_paths");
    expect((field(dossier, "left_out") as { deeper_paths: number }).deeper_paths).toBe(42);
    expect(dossier.ladderStep).toBeGreaterThanOrEqual(2);
  });

  it("decision 26: a list that does not fit leaves before any point at levels 1 to 3, the deepest level first", () => {
    const dossier = built(investigationInput({ digs: deepChain(10, 6, 1000) }));
    const cards = field(dossier, "follow_ups") as Array<Record<string, unknown>>;
    expect(cards.every((card) => (card.level as number) <= 3 && "before" in (card.rewrite as object))).toBe(true);
    const listed = field(dossier, "deeper_paths") as Array<{ level: number }>;
    expect(dossier.ladderStep).toBe(2);
    expect(listed.some((entry) => entry.level === 4)).toBe(true);
    expect(listed.some((entry) => entry.level === 10)).toBe(false);
    expect((field(dossier, "left_out") as { deeper_paths: number }).deeper_paths).toBe(42 - listed.length);
  });

  /* ------------------------------------------------- R22: "every path of the debate and every point argued on it" */

  const pointOf = (id: string, text: string, over: Partial<{ disputed: boolean; trust: string | null }> = {}) =>
    ({ id, text, onId: null, side: "for" as const, trust: over.trust ?? null, disputed: over.disputed ?? false });
  const DIG_PATH = "dddddddd-0000-4000-8000-000000000001";
  const withOwnPoints = (points = [pointOf("dddddddd-0000-4000-8000-0000000000b1", "Winter boats leave half empty.", { trust: "SURE" })]) => readyDig({ ownMaterial: {
    answer: [],
    paths: [{ positionRef: DIG_PATH, statement: "Winter ridership falls.", points, extracts: [] }],
    sources: [{ pointId: points[0]!.id, site: "port.example.org", link: "https://port.example.org/counts", title: null, quote: "Winter counts fell.", line: "The port's own counts." }]
  } });

  it("holds every point argued on a dig's own path, with its trust word and its source, and the answer may rest on it", () => {
    const dossier = built(investigationInput({ digs: [withOwnPoints()] }));
    const [card] = field(dossier, "follow_ups") as Array<{ rewrite: { dig_paths: Array<{ ref: string; line: string; points: Array<{ ref: string; text: string; trust: string }>; sources: string[] }> } }>;
    const path = card!.rewrite.dig_paths[0]!;
    expect(path).toMatchObject({ ref: "G1.D1", line: "Winter ridership falls.", fate: "HELD_UP", points: [{ text: "Winter boats leave half empty.", trust: "SURE" }] });
    expect(dossier.material.index.refs.has(path.points[0]!.ref)).toBe(true);
    expect(dossier.material.index.refs.has("G1.D1")).toBe(true);
    const sources = field(dossier, "sources") as Array<{ ref: string; site: string; line: string }>;
    expect(sources.find((source) => source.ref === path.sources[0])).toMatchObject({ site: "port.example.org", line: "The port's own counts." });
  });

  /** A dig whose one point cites two of the same site's pages by the codes its AIs wrote; the second code only its words name. */
  const withCodes = (text: string) => {
    const dig = withOwnPoints();
    const path = dig.ownMaterial!.paths[0]!;
    const source = { ...dig.ownMaterial!.sources[0]!, code: "S1-3" };
    return { ...dig, ownMaterial: { ...dig.ownMaterial!, paths: [{ ...path, points: [{ ...path.points[0]!, text }] }],
      sources: [source, { ...source, code: "S1-4", quote: "Summer counts rose.", onlyInWords: true as const }] } };
  };
  const stored = async (digs: readonly DossierDig[]): Promise<InvestigationReportContent> => {
    const store = memoryReports();
    await closeInvestigation(settingsOver({ store, vendors: team(), dossier: investigationInput({ digs: [...digs] }) }), closingOf());
    return store.contents.get(store.records[0]!.reportId) as InvestigationReportContent;
  };

  it("the stored version writes each code a point cites as its source's number in the version's list, and keeps a code with no source", async () => {
    const content = await stored([withCodes("Boats leave half empty (S1-3), also in summer (S1-3, S1-4); see S1-4 and S9-9.")]);
    const point = content.paths.flatMap((path) => path.points ?? []).find((candidate) => candidate.text.startsWith("Boats leave"))!;
    const numberOf = (quote: string) => content.sources.findIndex((source) => source.quote === quote) + 1;
    const [winter, summer] = [numberOf("Winter counts fell."), numberOf("Summer counts rose.")];
    expect(winter).toBeGreaterThan(0);
    expect(summer).toBeGreaterThan(0);
    expect(point.text).toBe(`Boats leave half empty [${String(winter)}], also in summer [${String(winter)}, ${String(summer)}]; see [${String(summer)}] and S9-9.`);
    expect(point.sources).toEqual([winter - 1, summer - 1]);
  });

  it("a page only a point's words name is listed for the reader alone: what the AIs read is the same bytes without it", () => {
    const dig = withCodes("Boats leave half empty (S1-4).");
    const without = { ...dig, ownMaterial: { ...dig.ownMaterial, sources: dig.ownMaterial.sources.slice(0, 1) } };
    expect(built(investigationInput({ digs: [dig] })).fingerprint).toBe(built(investigationInput({ digs: [without] })).fingerprint);
    expect(built(investigationInput({ digs: [dig] })).sources).toHaveLength(built(investigationInput({ digs: [without] })).sources.length + 1);
  });

  it("a dig path only the dig's own material names is still there: no path is dropped", () => {
    const dig = readyDig({ ownMaterial: { answer: [], sources: [], paths: [
      { positionRef: DIG_PATH, statement: "Winter ridership falls.", points: [], extracts: [] },
      { positionRef: "dddddddd-0000-4000-8000-000000000002", statement: "Summer ridership grows.", points: [], extracts: [] }] } });
    const [card] = field(built(investigationInput({ digs: [dig] })), "follow_ups") as Array<{ rewrite: { dig_paths: Array<{ line: string }> } }>;
    expect(card!.rewrite.dig_paths.map((path) => path.line)).toEqual(["Winter ridership falls.", "Summer ridership grows."]);
  });

  it("gives the first debate's label, a later update's newest text over the rewrite's, and the purpose lines; an old debate has none", () => {
    const paths = investigationInput().first.paths;
    const input = investigationInput({
      question: { ...investigationInput().question, place: "In Harbour Town", time: "Next year", purpose: "To vote at the council" },
      first: { ...investigationInput().first, answer: { headline: "Yes.", summary: "It helps.", change: "Less ridership.", confidence: "Fairly sure." },
        paths: [{ ...paths[0]!, current: { line: "Newest line, from a climb.", summary: "Climbed.", fate: "FELL" } }, paths[1]!] } });
    const dossier = built(input);
    const first = field(dossier, "first_debate") as { answer: { label: string }; paths: Array<{ line: string; fate: string }> };
    expect(first.answer.label).toBe("Fairly sure.");
    expect(first.paths[0]).toMatchObject({ line: "Newest line, from a climb.", fate: "FELL" });
    const names = dossierFieldsOf(dossier).map((entry) => [entry.name, entry.content]);
    expect(names.slice(0, 4)).toEqual([["question", input.question.line], ["place", "In Harbour Town"], ["time", "Next year"], ["purpose", "To vote at the council"]]);
    expect(dossierFieldsOf(built()).map((entry) => entry.name)).not.toContain("purpose");
    expect(dossier.paths[0]).toMatchObject({ line: "Newest line, from a climb.", summary: "Climbed.", fate: "FELL", level: 0 });
  });

  it("the checker reads the dossier and the candidate only: its approved wording has no length to read", () => {
    const dossier = built();
    const names = dossier.material.answerCheckerOf({ segments: [{ text: "x", rests_on: [] }] }).map((entry) => entry.name);
    expect(names).toEqual(["question", "first_debate", "follow_ups", "views", "sources", "candidate_answer"]);
  });

  it("lists the paths for the stored version as a tree: each path, then the paths of the digs under it, by their level", () => {
    const paths = built(investigationInput({ digs: [nestedDig(), readyDig()] })).paths;
    expect(paths.map((path) => [path.level, path.line])).toEqual([
      [0, "Partly: a second pier helps at rush hour, not in winter."],
      [1, "Winter ridership falls."],
      // A dig with no path of its own keeps its row: what was dug.
      [2, "Does the summer peak last?"],
      [0, "No: the money is better spent on buses."]
    ]);
  });

  it("a passage's words past the shown quote reach no field of any call, even when one is handed in by mistake", () => {
    const secret = "PASSAGE-WORDS-PAST-THE-QUOTE";
    const passage = `${"Rush-hour ridership grew by a quarter on the harbour line ".repeat(3)}${secret}`;
    const dig = withOwnPoints();
    const input = investigationInput({ digs: [{ ...dig, ownMaterial: { ...dig.ownMaterial!, sources: [{ ...dig.ownMaterial!.sources[0]!, quote: passage }],
      paths: dig.ownMaterial!.paths.map((path) => ({ ...path, extracts: [{ pointId: path.points[0]!.id, label: "S1-1", site: "port.example.org", title: null, quote: passage }] })) } }] });
    const dossier = built(input);
    const answer = { segments: [{ text: "x", rests_on: [] }] };
    const story = { short_answer: "x", what_would_change: "x", how_it_went: [], still_open: [] };
    const everything = JSON.stringify([dossier.material.answerWriter, dossier.material.answerCheckerOf(answer), dossier.material.storyWriterOf(answer),
      dossier.material.storyCheckerOf(answer, story), dossier.sources, dossier.paths]);
    expect(everything).toContain("Rush-hour ridership grew");
    expect(everything).not.toContain(secret);
  });

  it("IT MUST REFLECT EVERY PATH: while any card stands, every first-debate path and every dig path keeps its line and fate", () => {
    // Enough digs, each with whole-paragraph points, that the points go and then the cards go short and to one line.
    const wide = Array.from({ length: 60 }, (_, at) => {
      const id = `${String(at).padStart(8, "0")}-0000-4000-8000-000000000000`;
      const ref = `aaaa${String(at).padStart(4, "0")}-0000-4000-8000-000000000000`;
      return readyDig({ runId: id, finishedAt: `2026-10-31T10:${String(at).padStart(2, "0")}:00.000Z`,
        rewrite: { ...readyDig().rewrite!, rewriteId: id.replace(/^./u, "9"), whatChanged: ["y".repeat(800)],
          digPaths: [{ positionRef: ref, line: `Dig ${String(at)} path line ${"w".repeat(600)}`, fate: "HELD_UP" }] },
        ownMaterial: { answer: [], sources: [], paths: [{ positionRef: ref, statement: "s", extracts: [],
          points: Array.from({ length: 8 }, (__, p) => pointOf(`${String(at).padStart(4, "0")}${String(p).padStart(4, "0")}-0000-4000-8000-000000000000`, "z".repeat(900))) }] } });
    });
    const dossier = built(investigationInput({ digs: wide }));
    expect(dossier.ladderStep).toBeGreaterThanOrEqual(2);
    expect(dossier.ladderStep).toBeLessThan(5);
    expect(dossier.leftOut).toBeGreaterThan(0);
    const text = dossierFieldsOf(dossier).map((entry) => entry.content).join("\n");
    for (let at = 0; at < 60; at += 1) expect(text).toContain(`Dig ${String(at)} path line`);
    for (const line of ["No: the money is better spent on buses."]) expect(text).toContain(line);
    const first = field(dossier, "first_debate") as { paths: Array<{ line: string; fate: string }> };
    expect(first.paths).toHaveLength(2);
    // Every path, whatever the ladder did, in what the stored version lists.
    expect(dossier.paths.filter((path) => path.level === 1)).toHaveLength(60);
  });

  it("AT THE LIMIT: too many digs even as one line each, the oldest are left out whole and counted; the first debate's paths stay", () => {
    const huge = Array.from({ length: 200 }, (_, at) => {
      const id = `${String(at).padStart(8, "0")}-0000-4000-8000-000000000000`;
      return readyDig({ runId: id, finishedAt: new Date(Date.UTC(2026, 9, 31, 10, at)).toISOString(),
        picks: [{ text: `Pick ${String(at)} ${"p".repeat(1500)}`, by: "AI_SUGGESTION" }],
        rewrite: { ...readyDig().rewrite!, rewriteId: id.replace(/^./u, "9"), digPaths: [{ positionRef: `aaaa${String(at).padStart(4, "0")}-0000-4000-8000-000000000000`, line: `Dig ${String(at)} path ${"w".repeat(500)}`, fate: "HELD_UP" }] } });
    });
    const dossier = built(investigationInput({ digs: huge }));
    expect(dossier.ladderStep).toBe(5);
    const leftOut = field(dossier, "left_out") as { follow_ups: number };
    expect(leftOut.follow_ups).toBeGreaterThan(0);
    const cards = field(dossier, "follow_ups") as unknown[];
    expect(cards.length + leftOut.follow_ups).toBe(200);
    // The oldest went; the newest is there.
    const text = dossierFieldsOf(dossier).map((entry) => entry.content).join("\n");
    expect(text).not.toContain("Dig 0 path");
    expect(text).toContain("Dig 199 path");
    expect((field(dossier, "first_debate") as { paths: unknown[] }).paths).toHaveLength(2);
    // The stored version still lists every path.
    expect(dossier.paths.filter((path) => path.level === 1)).toHaveLength(200);
  });

  it("every step of a small investigation is step 1: nothing left out, nothing disclosed", () => {
    const dossier = built();
    expect(dossier.ladderStep).toBe(1);
    expect(dossier.leftOut).toBe(0);
    expect(dossierFieldsOf(dossier).some((entry) => entry.name === "left_out")).toBe(false);
    // Paths named by their map ids map back: A1 is the first path, A2 the second.
    expect((field(dossier, "first_debate") as { paths: Array<{ ref: string }> }).paths.map((path) => path.ref)).toEqual(["A1", "A2"]);
    expect([PATH_YES, PATH_NO]).toHaveLength(2);
  });
});

describe("decision 29: the person's step-2 answers reach the report's and the answer update's AI", () => {
  const LINE = "Should the town build a second pier?\n\nWhich town? Harbour Town.";
  const LINES = { answers: [{ question: "Which town?", answer: "Harbour Town" }], matters: "the cost" };
  it("what the question says goes in its field; what it does not, in the purpose field", () => {
    const base = investigationInput();
    const fields = dossierFieldsOf(built(investigationInput({ question: { ...base.question, line: LINE, ...purposeLinesMaterial(LINE, LINES) } })));
    expect(fields.find((entry) => entry.name === "question")?.content).toBe(LINE);
    expect(fields.find((entry) => entry.name === "purpose")?.content).toBe("the cost");
  });
});

describe("W4-4: pages added to researched", () => {
  const fieldsOf = dossierFieldsOf;
  const LONG = "A very long line copied from the page that goes well past the length a quote may be shown at, so that it has to be cut where a word ends, as every quote is.";

  it("the report reads each one's note and shown quote, by its path; a report without any keeps its fields", () => {
    const without = built();
    expect(fieldsOf(without).map((field) => field.name)).not.toContain("added_pages");
    const input = { ...investigationInput(), addedPages: [
      { path: PATH_YES, site: "added.example", title: "An added page", note: "It is a survey. It found queues. It leaves out winter.", quotes: [LONG] },
      { path: null, site: "dug.example", title: null, note: null, quotes: ["A quote from a dig's page."] }
    ] };
    const field = fieldsOf(built(input)).find((candidate) => candidate.name === "added_pages");
    const pages = JSON.parse(field!.content) as Array<{ path?: string; site: string; note?: string; quotes: string[] }>;
    expect(pages.map((page) => [page.site, page.note ?? null])).toEqual([["added.example", "It is a survey. It found queues. It leaves out winter."], ["dug.example", null]]);
    expect(pages[0]!.path).toEqual(expect.any(String));
    expect(pages[1]!.path).toBeUndefined();
    expect(pages[0]!.quotes[0]!.length).toBeLessThanOrEqual(120);
    expect(field!.content).not.toContain(LONG);
  });
});


/*
 * V4 start step, Task 55f (the coordinator's ruling on Task 55c's open point 3): a dig on the MAIN QUESTION itself is listed after the
 * first debate's paths and their digs, so with no mark the report page folded it under the last path. Each row such a dig adds to the
 * stored version says so, last, and so does each row of the digs dug from it (review of Task 55f: a dig the walk did not reach follows
 * them at any level, so only the mark tells the two apart); a dig of a first-level path and a dig the walk did not reach say nothing.
 * Made-up texts only.
 */
describe("Task 55f: a dig on the main question is marked in the stored version", () => {
  const ON_QUESTION = "66666666-0000-4000-8000-000000000001";
  const UNDER_IT = "66666666-0000-4000-8000-000000000002";
  const LOST = "66666666-0000-4000-8000-000000000003";
  const BRIDGE = "66666666-0000-4000-8000-0000000000d1";
  const onQuestion = (over: Partial<DossierDig> = {}): DossierDig => failedDig({ runId: ON_QUESTION, parentRunId: ROOT, positionRef: null,
    finishedAt: "2026-10-31T11:30:00.000Z", picks: [{ text: "Is a pier the right tool at all?", by: "AI_SUGGESTION" }], rewrite: null,
    ownMaterial: { answer: [], sources: [], paths: [
      { positionRef: BRIDGE, statement: "A bridge would cost less.", points: [], extracts: [] },
      { positionRef: "66666666-0000-4000-8000-0000000000d2", statement: "Boats are greener than cars.", points: [], extracts: [] }] }, ...over });
  // A dig of the question dig's first path, and a dig whose parent was erased (the walk does not reach it).
  const underIt = failedDig({ runId: UNDER_IT, parentRunId: ON_QUESTION, positionRef: BRIDGE, level: 2, finishedAt: "2026-10-31T11:40:00.000Z",
    picks: [{ text: "What would a bridge cost?", by: "AI_SUGGESTION" }], rewrite: null, ownMaterial: null });
  const lost = failedDig({ runId: LOST, parentRunId: "66666666-0000-4000-8000-000000000009", positionRef: null, level: 2, finishedAt: "2026-10-31T11:50:00.000Z",
    picks: [{ text: "A dig whose parent was erased.", by: "AI_SUGGESTION" }], rewrite: null, ownMaterial: null });

  it("marks each row of a dig under the main question and of the digs dug from it, last; a dig of a first-level path and a lost dig carry no mark", () => {
    const paths = built(investigationInput({ digs: [readyDig(), nestedDig(), failedDig(), onQuestion(), underIt, lost] })).paths;
    expect(paths.map((path) => [path.level, path.line, path.under ?? null])).toEqual([
      [0, "Partly: a second pier helps at rush hour, not in winter.", null],
      [1, "Winter ridership falls.", null],
      [2, "Does the summer peak last?", null],
      [0, "No: the money is better spent on buses.", null],
      [1, "Buses carry fewer at the peak.", null],
      // The dig on the question: its first path (with what was dug), the dig dug from it, and its second path, each marked.
      [1, "A bridge would cost less.", "QUESTION"],
      [2, "What would a bridge cost?", "QUESTION"],
      [1, "Boats are greener than cars.", "QUESTION"],
      [2, "A dig whose parent was erased.", null]
    ]);
    // Review of Task 55f: the page reads each where it belongs. The lost dig, as deep as a dig dug from the question's, keeps today's
    // place under the last path; the question's own part is last.
    const groups = versionPathGroups(paths.map((path) => InvestigationReportPathSchema.parse(path)));
    expect(groups.map((group) => [group.first?.line ?? null, group.dug.map((dug) => dug.line)])).toEqual([
      ["Partly: a second pier helps at rush hour, not in winter.", ["Winter ridership falls.", "Does the summer peak last?"]],
      ["No: the money is better spent on buses.", ["Buses carry fewer at the peak.", "A dig whose parent was erased."]],
      [null, ["A bridge would cost less.", "What would a bridge cost?", "Boats are greener than cars."]]
    ]);
    const bridge = paths[5]!;
    expect(bridge.dig?.picks).toEqual(["Is a pier the right tool at all?"]);
    expect(Object.keys(bridge).at(-1)).toBe("under");
    // A dig on the question with no path of its own keeps its one row, marked.
    const bare = built(investigationInput({ digs: [onQuestion({ ownMaterial: null })] })).paths;
    expect(bare.at(-1)).toMatchObject({ level: 1, line: "Is a pier the right tool at all?", under: "QUESTION" });
  });

  it("an investigation with no dig on the question stores no mark, and the AIs' material never reads one", () => {
    expect(built().paths.filter((path) => "under" in path)).toEqual([]);
    const marked = built(investigationInput({ digs: [readyDig(), onQuestion()] }));
    expect(JSON.stringify(dossierFieldsOf(marked))).not.toContain("QUESTION");
  });

  it("the closing's fallback keeps the mark when a runaway detail costs the rest of the row", async () => {
    const runaway = onQuestion({ ownMaterial: { answer: [], sources: [], paths: [{ positionRef: BRIDGE, statement: "A bridge would cost less.", extracts: [],
      points: [{ id: "66666666-0000-4000-8000-0000000000f1", text: "x".repeat(9_000), onId: null, side: "for", trust: null, disputed: false }] }] } });
    const store = memoryReports();
    expect(await closeInvestigation(settingsOver({ store, vendors: team(), dossier: investigationInput({ digs: [readyDig(), runaway] }) }), closingOf()))
      .toBe("RECORDED");
    const content = store.contents.get(store.records[0]!.reportId) as InvestigationReportContent;
    const bridge = content.paths!.find((path) => path.line === "A bridge would cost less.")!;
    expect(bridge.points).toBeUndefined();
    expect(bridge).toEqual({ line: "A bridge would cost less.", summary: null, fate: null, level: 1, under: "QUESTION" });
  });
});
