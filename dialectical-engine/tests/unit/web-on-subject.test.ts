// tests/unit/web-on-subject.test.ts
// A Romanian dig asked what indicators show the direction of a political transition in Russia; its searches brought back
// ecology papers on early-warning signals in lakes, and the debate kept them. Three changes, no extra call: the dig's planner
// names what the question is about in each search (web.plan-dig.v4), reader 1 grades a page off the question's subject 0
// (web.read-all.v3), and a top page readers 2 and 3 both grade 0 leaves the pack. A path left with no page keeps no pack, as a
// search that found nothing, and argues from what the AIs know. Made-up pages, scripted vendors behind the real gateway.
import { describe, expect, it } from "vitest";
import {
  WEB_DIG_PLANNER_SUBJECT_SENTENCE, WEB_DIG_PLANNER_V3_INSTRUCTION, WEB_DIG_PLANNER_V4_CONTRACT_ID, WEB_DIG_PLANNER_V4_INSTRUCTION,
  WEB_DIG_PLANNER_V3_ANSWER_FORM, WEB_ON_SUBJECT_SEALED_CONTRACTS, WEB_READ_ALL_SUBJECT_SENTENCE, WEB_READ_ALL_V2_ANSWER_FORM,
  WEB_READ_ALL_V2_INSTRUCTION, WEB_READ_ALL_V3_CONTRACT_ID, WEB_READ_ALL_V3_INSTRUCTION
} from "@debateai/judgement";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import { webDigPlannerFramedPrompt } from "../../apps/runner/src/web-planner.js";
import { runWebTopReaders } from "../../apps/runner/src/web-readers-top.js";
import { runWebStep } from "../../apps/runner/src/web-step.js";
import { membersOf, memoryStore, openedValue, perplexity, stepInput, team } from "../support/web-step-world.js";
import type { WebSealed } from "@debateai/db";

const contractOf = (body: string): string => readPromptFrame({ messages: (JSON.parse(body) as { messages: PromptPacket["messages"] }).messages }).contractId;

describe("the two new wordings (drafts, sealed beside the ones they follow)", () => {
  it("the dig's planner v4 is v3 with one sentence after \"Name the thing to find\", its answer form unchanged", () => {
    expect(WEB_DIG_PLANNER_SUBJECT_SENTENCE).toBe("Each search must also name what the question is about (its subject, and its place when it has one), "
      + "so that it cannot bring back pages on another subject that only share the chosen words.");
    expect(WEB_DIG_PLANNER_V4_INSTRUCTION).toContain(`a study or an event. ${WEB_DIG_PLANNER_SUBJECT_SENTENCE} Leave out dates`);
    expect(WEB_DIG_PLANNER_V4_INSTRUCTION.replace(` ${WEB_DIG_PLANNER_SUBJECT_SENTENCE}`, "")).toBe(WEB_DIG_PLANNER_V3_INSTRUCTION);
    expect(WEB_ON_SUBJECT_SEALED_CONTRACTS[0]).toEqual({ contractId: "web.plan-dig.v4", instruction: WEB_DIG_PLANNER_V4_INSTRUCTION,
      answerForm: WEB_DIG_PLANNER_V3_ANSWER_FORM });
  });

  it("reader 1 v3 is v2 with one sentence after its grading sentence, its answer form unchanged", () => {
    expect(WEB_READ_ALL_SUBJECT_SENTENCE).toBe("Judge each page against the question too: a page about a different subject, place or kind of "
      + "system than the question gets grade 0, however well it fits the answer's words.");
    expect(WEB_READ_ALL_V3_INSTRUCTION).toContain(`the passages that bear on the answer. ${WEB_READ_ALL_SUBJECT_SENTENCE} For each page`);
    expect(WEB_READ_ALL_V3_INSTRUCTION.replace(` ${WEB_READ_ALL_SUBJECT_SENTENCE}`, "")).toBe(WEB_READ_ALL_V2_INSTRUCTION);
    expect(WEB_ON_SUBJECT_SEALED_CONTRACTS[1]).toEqual({ contractId: "web.read-all.v3", instruction: WEB_READ_ALL_V3_INSTRUCTION,
      answerForm: WEB_READ_ALL_V2_ANSWER_FORM });
  });

  it("a dig's planner (and a path debate's, word for word) asks v4, with the question beside the chosen words", () => {
    const framed = webDigPlannerFramedPrompt({ question: "Ce indicatori arată direcția tranziției politice din Rusia?", placeCountry: null,
      questionLanguage: null, chosen: "Semnalele concrete arată direcția tranziției.", alreadyInvestigated: "[]" });
    const frame = readPromptFrame(framed.packet);
    expect(frame.contractId).toBe(WEB_DIG_PLANNER_V4_CONTRACT_ID);
    expect(frame.fields.map((entry) => entry.name)).toEqual(["question", "chosen", "already_investigated"]);
  });
});

describe("pages off the question's subject leave the pack", () => {
  const LAKE = "lake";
  const lakeGrade = (text: string): number => text.includes(LAKE) ? 0 : 3;

  it("reader 1 is asked v3, with the question beside the answer", async () => {
    const ais = team();
    const store = memoryStore();
    await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare }));
    const readAll = ais.haiku.bodies.filter((body) => contractOf(body).startsWith("web.read-all"));
    expect(readAll.length).toBeGreaterThan(0);
    for (const body of readAll) {
      expect(contractOf(body)).toBe(WEB_READ_ALL_V3_CONTRACT_ID);
      const fields = readPromptFrame({ messages: (JSON.parse(body) as { messages: PromptPacket["messages"] }).messages }).fields.map((entry) => entry.name);
      expect(fields.slice(0, 2)).toEqual(["question", "answer"]);
    }
  });

  it("readers 2 and 3 name the top pages they both graded 0; a page only one of them graded 0 stays", async () => {
    const page = (pageId: string, text: string) => ({ pageId, title: pageId, site: `${pageId}.example`, date: null, text, textDigest: Buffer.alloc(32, 1) });
    const grades: Record<string, Record<string, number>> = { deepseek: { p1: 0, p2: 0, p3: 2 }, glm: { p1: 0, p2: 1, p3: 3 } };
    const result = await runWebTopReaders({
      pathIndex: 0, mode: "quick", question: "Q?", answer: "A.",
      pages: [page("x1", "one"), page("x2", "two"), page("x3", "three")], readerOne: [], readerOneMaker: "Anthropic",
      candidates: [{ maker: "DeepSeek", providerRef: "deepseek" }, { maker: "Z.AI", providerRef: "glm" }],
      verbatim: () => true,
      call: async (request) => ({ kind: "ANSWERED", maker: request.seat.maker, content: JSON.stringify({
        pages: ["p1", "p2", "p3"].map((id) => ({ page_id: id, grade: grades[request.seat.providerRef]![id], extracts: [] })), worth_looking_into: [] }) })
    });
    expect(result.offSubject).toEqual(["x1"]);
  });

  it("a top page both readers 2 and 3 graded 0 leaves the pack and the picks; its readings stay on record", async () => {
    // The first path's second page is on lakes: readers 2 and 3 both grade it 0.
    const lakeQuery = "harbour ferry pier queue times";
    const search = perplexity();
    const ais = team({ deepseek: { topGrade: (text) => lakeGrade(text) }, glm: { topGrade: (text) => lakeGrade(text) } });
    const store = memoryStore();
    const input = stepInput({ members: membersOf(ais.all), search: search.port, prepare: store.prepare });
    // Mark one page of the first path's "for" search as a lake page, by its text.
    const port = { search: async (request: Parameters<typeof search.port.search>[0]) => {
      const answer = await search.port.search(request);
      if (answer.outcome !== "FOUND" || request.query !== lakeQuery) return answer;
      return { ...answer, pages: answer.pages.map((found, at) => at === 1 ? { ...found, text: `${found.text} A ${LAKE} study.` } : found) };
    } };
    const result = await runWebStep({ ...input, search: port });
    const first = result.paths.find((path) => path.pathRef === "a1")!;
    const lakePage = [...store.pages.values()].find((row) => (openedValue(row.about as WebSealed) as { url: string }).url.includes("harbour-ferry-pier-queue-times-2"))!;
    const lakeId = lakePage.pageId as string;
    expect(first.status).toBe("SEARCHED");
    expect(first.top).not.toContain(lakeId);
    expect(store.picks.get("a1")).not.toContain(lakeId);
    const pack = openedValue(store.packs.get([...store.packs.keys()].find((key) => (store.packs.get(key)!.pathRef as string) === "a1")!)!.pack as WebSealed) as
      { pages: { page_id: string }[]; extracts: { page_id: string }[] };
    expect(pack.pages.map((entry) => entry.page_id)).not.toContain(lakeId);
    expect(pack.extracts.map((entry) => entry.page_id)).not.toContain(lakeId);
    expect([...store.readings.values()].filter((row) => row.pageId === lakeId && (row.reader === 2 || row.reader === 3)).map((row) => row.grade)).toEqual([0, 0]);
    expect(input.logged).toContain("WEB_TOP_PAGES_OFF_SUBJECT");
  });

  it("a path whose every top page both readers graded 0 keeps no pack: searched, as a search that found nothing", async () => {
    const ais = team({ deepseek: { topGrade: () => 0 }, glm: { topGrade: () => 0 } });
    const store = memoryStore();
    const result = await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: store.prepare }));
    for (const path of result.paths) {
      expect(path.status).toBe("SEARCHED");
      expect(path.packId).toBeNull();
      expect(path.top).toEqual([]);
      expect(path.extractLabels).toEqual([]);
    }
    expect(store.packs.size).toBe(0);
    expect(store.extracts.size).toBe(0);
  });
});
