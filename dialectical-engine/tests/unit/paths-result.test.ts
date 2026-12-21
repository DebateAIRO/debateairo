// tests/unit/paths-result.test.ts
// Intent first, part 3a, Task 2 (plan decisions 1, 3 and 6): THE RESULT IS BUILT. A result debate's one build call, at RESULT:BUILD on the
// served lane by the writer's seat, asks result.build.v1 over the main answer's own dossier and three fields of its own: `wanted` (the
// brief), `settled` (what each path settled) and, only when the debate kept pages, `pages` (each page a W-ref after the dossier's own).
// The recorded packet holds no extract text. Code reads the reply before anyone sees it; a reply that fails is sent back with the
// report's follow-up sentence. No result on a refusal or when the material fits no cut. `builds_on`: null without pages, else the pages
// the reply rests on. Its money is the debate's attempts (BODY), never walled; its steps are the answer's. Data made up.
import { describe, expect, it } from "vitest";
import { DebateResultSchema, type DebateResult, type PathOutcome } from "@debateai/contract";
import { TypedDomainError, lengthCallStepOf, questionLanguageOf, type PathId } from "@debateai/kernel";
import {
  PREVIEW_V2_FINAL_SEATS, ProviderContentUnacceptedError, previewThinkingStepOf, readPromptFrame, type PromptPacket, type ProviderCallRequest,
  type ProviderCallResult, type ProviderGateway
} from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import { callPlaceOf } from "@debateai/serve";
import { RESULT_BUILD_CONTRACT_ID, RESULT_CALL_SITE_PREFIX, resultCallSiteKey, resultCallSiteRole } from "@debateai/story";
import { providerCallCostEnvelopePhase, providerCallSharedWall } from "@debateai/runner";
import { buildInvestigationDossier, dossierFieldsOf } from "../../apps/runner/src/investigation-dossier.js";
import { pathCopyStops } from "../../apps/runner/src/path-outcomes.js";
import { holdRunPassages, passageRecordedPacket, releaseRunPassages } from "../../apps/runner/src/passage-record.js";
import type { PathRewriteQuestion } from "../../apps/runner/src/path-rewrite-material.js";
import { pathsDossierInput, type PathsDossierPath } from "../../apps/runner/src/paths-main-answer.js";
import {
  PATHS_RESULT_SUBJECT, PATHS_RESULT_TOO_LARGE, pathsResultMaterial, runPathsResult, type PathsResultInput
} from "../../apps/runner/src/paths-result.js";
import { debateWebPacks, type WebPack } from "../../apps/runner/src/web-packs.js";

/* ----------------------------------------------------------------- the world */

const RUN = "44444444-4444-4444-8444-444444444444";
const Q = "Give me a panettone recipe I can bake at home this weekend.";
const QUESTION: PathRewriteQuestion = Object.freeze({ line: Q, place: null, time: null, purpose: null, readingLevel: null, language: null });
const HAIKU = Object.freeze({ providerRef: "ref-haiku", model: PREVIEW_V2_FINAL_SEATS.writer, maker: "Anthropic" });
const GLM = Object.freeze({ providerRef: "ref-glm", model: PREVIEW_V2_FINAL_SEATS.checker, maker: "Z.AI" });
const BRIEF = "A full recipe with amounts, steps and times for one large panettone.";
const B1_SETTLED = "A long cold rise of 12 hours gives the crumb its strands.";
const QUOTE = "A slow overnight rise in a cool kitchen gives the dough its long strands.";

const ready = (line: string, over: Partial<PathOutcome> = {}): PathOutcome => Object.freeze({
  state: "READY", text: { line, summary: `${line} The arguing showed why.`, fate: "HELD_UP" }, what_changed: ["The arguing changed it."], view: null,
  trust: "SURE", rests_on: [], ...over
}) as PathOutcome;
const point = (id: string, text: string) => Object.freeze({ id, text, onId: null, side: "for" as const, trust: "SURE", disputed: false });
function pathOf(no: number, over: Partial<PathsDossierPath> = {}): PathsDossierPath {
  return Object.freeze({
    pathId: `b${String(no)}` as PathId, rootNodeId: `root-${String(no)}`, title: `Path ${String(no)}`, question: `What does path ${String(no)} ask?`,
    ownWords: [], outcome: ready(`Path ${String(no)} holds up.`),
    points: [point(`n${String(no)}-1`, `The dough needs butter in three additions (${String(no)}).`)],
    sources: [{ pointId: `n${String(no)}-1`, site: "bakery.example", link: no === 1 ? "https://bakery.example/butter" : null, title: "Butter in stages",
      quote: `Add the butter in ${String(no + 2)} stages.`, line: null }],
    ...over
  });
}
const PATHS: readonly PathsDossierPath[] = Object.freeze([
  pathOf(1, { outcome: ready("A cold rise holds up.", { settled: B1_SETTLED }) }),
  pathOf(2)
]);
const PACK: WebPack = Object.freeze({
  pathRef: "b1",
  pages: [Object.freeze({ pageId: "page-1", rank: 1, title: "Panettone at home", site: "bread.example", date: "2026-11-02", readDepth: "whole" as const })],
  extracts: [Object.freeze({ label: "S1-1", pageId: "page-1", quote: QUOTE })]
});
const pageLinkOf = async (pageId: string): Promise<string | null> => (pageId === "page-1" ? "https://bread.example/panettone" : null);

type Answer = (request: ProviderCallRequest, attempt: number) => string;
const sentOf = async (request: ProviderCallRequest, packet: PromptPacket): Promise<PromptPacket> =>
  request.vendorPacketOf === undefined ? packet : request.vendorPacketOf(packet);
function resultOf(request: ProviderCallRequest, content: string): ProviderCallResult {
  return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: `ledger:${request.callSiteKey}`, content, provider: "openai-compatible-http",
    model: HAIKU.model, maker: HAIKU.maker, modelVersion: "test" };
}
/** A gateway that answers as `answer` says: a refused reply is sent back once with its repair packet (as a routed call's), then refused for good. */
function scripted(answer: Answer) {
  const requests: ProviderCallRequest[] = [];
  const sent: PromptPacket[] = [];
  const gateway: ProviderGateway = {
    async call(request) {
      requests.push(request);
      let packet = await sentOf(request, request.packet);
      for (let attempt = 1; ; attempt += 1) {
        sent.push(packet);
        const content = answer(request, attempt);
        const read = request.classifyContent?.(content, { finishReason: "stop" }) ?? { parseStatus: "PARSED" as const, parseError: null };
        if (read.parseStatus === "PARSED") return resultOf(request, content);
        if (attempt >= 2) throw new ProviderContentUnacceptedError(attempt, read.parseStatus, read.parseError, "raw:refused", "ledger:refused");
        // As the routed gateway sends a refused content check back: with its class, which the step's builder turns into the plain reason.
        packet = await sentOf(request, request.buildRepairPacket!({ rawText: content, parseStatus: read.parseStatus, parseError: read.parseError,
          failureClass: "CONTENT" }));
      }
    }
  };
  return { gateway, requests, sent };
}
const REPLY = Object.freeze({
  parts: [{ heading: "Ingredients", lines: ["Flour: 500 g", "Butter: 180 g"] }, { heading: "Steps", lines: ["Mix the dough and let it rise for 12 hours."] }],
  not_argued: ["Candied orange: 120 g"], still_argued: [], rests_on: ["A1"]
});
const reply = (over: Partial<typeof REPLY> = {}) => JSON.stringify({ ...REPLY, ...over });
const frameOf = (packet: PromptPacket) => readPromptFrame({ messages: packet.messages.slice(0, 2) });
const textOf = (packet: PromptPacket): string => packet.messages.map((message) => message.content).join("\n");
function inputOf(over: Partial<PathsResultInput> & Pick<PathsResultInput, "gateway">): PathsResultInput {
  return Object.freeze({ runId: RUN, question: QUESTION, paths: PATHS, answerWords: 300, brief: BRIEF, harm: false, packs: null, pageLinkOf,
    seats: { writer: HAIKU, checker: GLM }, tokenCount: undefined, log: () => undefined, ...over });
}

/* ----------------------------------------------------------------- the call and its material */

describe("runPathsResult: one build call over what the paths settled", () => {
  it("asks result.build.v1 at RESULT:BUILD on the served lane by the writer, over the main answer's dossier, then wanted and settled; no pages without packs", async () => {
    const team = scripted(() => reply());
    const built = await runPathsResult(inputOf({ gateway: team.gateway }));
    expect(team.requests).toHaveLength(1);
    const [request] = team.requests;
    expect(request).toMatchObject({ runId: RUN, subjectItemId: PATHS_RESULT_SUBJECT, callSiteKey: "RESULT:BUILD", role: "SYNTHESIZER", lane: "served",
      providerRef: HAIKU.providerRef, preferredResponseFormat: "json_object", bound: INVESTIGATION_REPORT_POLICY.answerBound });
    expect(frameOf(request!.packet).contractId).toBe(RESULT_BUILD_CONTRACT_ID);
    // The main answer's own dossier fields first (the same input, the same fit), then the result's own, then nothing of the main answer's.
    const dossier = buildInvestigationDossier(pathsDossierInput({ runId: RUN, question: QUESTION, paths: PATHS, answerWords: 300 }));
    if (dossier.kind !== "BUILT") throw new Error("the dossier did not fit");
    const names = built!.material.fields.map((entry) => entry.name);
    expect(names).toEqual([...dossierFieldsOf(dossier).map((entry) => entry.name), "wanted", "settled"]);
    expect(names).not.toContain("pages");
    expect(names).not.toContain("answer_length");
    const fieldOf = (name: string) => built!.material.fields.find((entry) => entry.name === name)!.content;
    expect(fieldOf("wanted")).toBe(BRIEF);
    // A path that settled nothing is left out.
    expect(JSON.parse(fieldOf("settled"))).toEqual([{ ref: "A1", settled: B1_SETTLED }]);
    expect(request!.sharedFirstFieldCount).toBe(dossierFieldsOf(dossier).length);
    // The result: its parts and lists as written; no page given, so it builds on the AI's own knowledge (null); the later members empty.
    expect(built!.result).toEqual({ parts: REPLY.parts, still_argued: [], not_argued: ["Candied orange: 120 g"], testing_changed: null,
      unargued_amount_lines: [], builds_on: null, harm: false });
    expect(DebateResultSchema.safeParse(built!.result).success).toBe(true);
  });

  it("carries the purpose lines' harm mark", async () => {
    const built = await runPathsResult(inputOf({ gateway: scripted(() => reply()).gateway, harm: true }));
    expect(built!.result.harm).toBe(true);
  });

  it("with packs: pages, each page a W-ref after the dossier's own sources, its extracts kept out of the recorded packet; builds_on resolved", async () => {
    const packs = debateWebPacks([PACK], [], RUN);
    holdRunPassages(RUN, packs!.passages);
    try {
      // The dossier's sources are W1 and W2 (one a path), so the page is W3; the reply rests on it, on W1 and on a path.
      const team = scripted(() => reply({ rests_on: ["A1", "W3", "W1", "W3"] }));
      const built = await runPathsResult(inputOf({ gateway: team.gateway, packs }));
      const fields = built!.material.fields;
      expect(fields.map((entry) => entry.name).slice(-3)).toEqual(["wanted", "settled", "pages"]);
      expect(JSON.parse(fields.find((entry) => entry.name === "pages")!.content)).toEqual([
        { path: "A1", pages: [{ ref: "W3", title: "Panettone at home", site: "bread.example", date: "2026-11-02", extracts: [QUOTE] }] }]);
      expect(built!.material.index.refs).toEqual(new Set(["A1", "A2", "P1", "P2", "W1", "W2", "W3"]));
      // Sent with the quote; recorded without it (the gateway's passage swap).
      const request = team.requests[0]!;
      expect(textOf(request.packet)).toContain(QUOTE);
      expect(textOf(passageRecordedPacket(RUN, request.packet))).not.toContain(QUOTE);
      // The page by its sealed row's link, the dossier's source by its own; no repeats, in the reply's order.
      expect(built!.result.builds_on).toEqual([
        { title: "Panettone at home", site: "bread.example", link: "https://bread.example/panettone" },
        { title: "Butter in stages", site: "bakery.example", link: "https://bakery.example/butter" }]);
    } finally {
      releaseRunPassages(RUN);
    }
  });

  it("with packs and a reply that rests on no page: builds_on is empty, not null", async () => {
    const built = await runPathsResult(inputOf({ gateway: scripted(() => reply()).gateway, packs: debateWebPacks([PACK], [], RUN) }));
    expect(built!.result.builds_on).toEqual([]);
  });

  it("a reply naming a ref the material does not give is sent back with the report's follow-up sentence, and the repaired reply is the result", async () => {
    const team = scripted((_request, attempt) => (attempt === 1 ? reply({ rests_on: ["W9"] }) : reply()));
    const built = await runPathsResult(inputOf({ gateway: team.gateway }));
    expect(team.sent).toHaveLength(2);
    expect(textOf(team.sent[1]!)).toContain("The earlier answer's rests_on lists a ref that the material does not give.");
    expect(built!.result.parts).toEqual(REPLY.parts);
  });

  it("a reply refused after its repair: no result, and the failure is logged", async () => {
    const logged: string[] = [];
    const team = scripted(() => reply({ rests_on: ["W9"] }));
    const built = await runPathsResult(inputOf({ gateway: team.gateway, log: (event) => { logged.push(event); } }));
    expect(built).toBeNull();
    expect(team.requests).toHaveLength(1);
    expect(logged).toContain("PATHS_RESULT_FAILED");
  });

  it("a provider failure: no result; a stop that ends this copy leaves as it came", async () => {
    const failing: ProviderGateway = { call: async () => { throw new Error("the vendor is down"); } };
    expect(await runPathsResult(inputOf({ gateway: failing }))).toBeNull();
    const stop = new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer");
    const stopped: ProviderGateway = { call: async () => { throw stop; } };
    await expect(runPathsResult(inputOf({ gateway: stopped }))).rejects.toBe(stop);
  });

  it("material over the size line after the last cut: no call, no result, PATHS_RESULT_TOO_LARGE", async () => {
    const logged: string[] = [];
    const team = scripted(() => reply());
    const built = await runPathsResult(inputOf({ gateway: team.gateway, brief: "flour and butter ".repeat(24_000), packs: debateWebPacks([PACK], [], RUN),
      log: (event) => { logged.push(event); } }));
    expect(built).toBeNull();
    expect(team.requests).toEqual([]);
    expect(logged).toContain(PATHS_RESULT_TOO_LARGE);
    expect(await pathsResultMaterial({ runId: RUN, question: QUESTION, paths: PATHS, answerWords: 300, brief: "flour ".repeat(70_000), harm: false,
      packs: null, tokenCount: undefined, log: () => undefined })).toBeNull();
  });

  it("a reply whose lines are mostly amounts passes the language check, with no lock and with the question's own", async () => {
    const amounts = JSON.stringify({ parts: [{ heading: "Ingredients", lines: ["Flour: 500 g", "Sugar: 150 g", "Butter: 180 g", "Eggs: 4",
      "Yolks: 6", "Milk: 120 ml", "Yeast: 7 g", "Salt: 5 g"] }, { heading: "Bake", lines: ["170 °C, 50 min"] }], not_argued: [], still_argued: [],
    rests_on: [] });
    for (const language of [null, questionLanguageOf("en", Q)]) {
      const team = scripted(() => amounts);
      const built = await runPathsResult(inputOf({ gateway: team.gateway, question: { ...QUESTION, language } }));
      expect(team.sent, String(language?.code ?? "no lock")).toHaveLength(1);
      expect(built?.result.parts[0]!.lines, String(language?.code ?? "no lock")).toHaveLength(8);
    }
  });
});

/* ----------------------------------------------------------------- the call sites */

describe("the result's call sites", () => {
  it("are RESULT:BUILD, RESULT:TEST:<1-3> and RESULT:REPAIR:<1-2>; the build and a repair write, a tester checks", () => {
    expect(RESULT_CALL_SITE_PREFIX).toBe("RESULT:");
    expect([resultCallSiteKey("BUILD"), resultCallSiteKey("TEST", 1), resultCallSiteKey("TEST", 3), resultCallSiteKey("REPAIR", 1),
      resultCallSiteKey("REPAIR", 2)]).toEqual(["RESULT:BUILD", "RESULT:TEST:1", "RESULT:TEST:3", "RESULT:REPAIR:1", "RESULT:REPAIR:2"]);
    for (const [site, n] of [["BUILD", 1], ["TEST", 0], ["TEST", 4], ["TEST", undefined], ["REPAIR", 3], ["REPAIR", 1.5]] as const) {
      expect(() => resultCallSiteKey(site, n), `${site} ${String(n)}`).toThrow(expect.objectContaining({ code: "RESULT_CALL_SITE_INVALID" }));
    }
    expect(resultCallSiteRole("RESULT:BUILD")).toBe("SYNTHESIZER");
    expect(resultCallSiteRole("RESULT:REPAIR:2")).toBe("SYNTHESIZER");
    expect(resultCallSiteRole("RESULT:TEST:1")).toBe("EVALUATOR");
    for (const key of ["RESULT:TEST:4", "RESULT:BUILD:1", "RESULT:REPAIR", "COMPOSER:SYNTHESIZER:INITIAL:1"]) expect(resultCallSiteRole(key), key).toBeNull();
  });

  const SITES = ["RESULT:BUILD", "RESULT:TEST:1", "RESULT:TEST:3", "RESULT:REPAIR:1", "RESULT:REPAIR:2"] as const;

  it("draw on the debate's attempts (BODY) and are never walled, a structure repair of one too", () => {
    for (const key of SITES) {
      const role = resultCallSiteRole(key)!;
      expect(providerCallCostEnvelopePhase({ role, lane: "served", callSiteKey: key }), key).toBe("BODY");
      expect(providerCallSharedWall({ role, lane: "served", callSiteKey: key }), key).toBe("EXEMPT");
      expect(providerCallCostEnvelopePhase({ role, lane: "served", callSiteKey: `REPAIR:STRUCTURE:${key}` }), key).toBe("BODY");
      expect(providerCallSharedWall({ role, lane: "served", callSiteKey: `REPAIR:STRUCTURE:${key}` }), key).toBe("EXEMPT");
    }
    // The main answer's own calls stay the answer's money.
    expect(providerCallCostEnvelopePhase({ role: "SYNTHESIZER", lane: "served", callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1" })).toBe("SERVE");
  });

  it("run at the answer's thinking steps, count as the answer's calls on the page, and have no length step", () => {
    expect(SITES.map((key) => previewThinkingStepOf({ callSiteKey: key, lane: "served" }))).toEqual(["answer_writer", "answer_checker", "answer_checker",
      "answer_writer", "answer_writer"]);
    expect(previewThinkingStepOf({ callSiteKey: "RESULT:TEST:4", lane: "served" })).toBeNull();
    for (const key of SITES) {
      expect(callPlaceOf(key, () => null), key).toMatchObject({ kind: "ANSWER", pathAt: null });
      expect(lengthCallStepOf(key), key).toBeNull();
      expect(lengthCallStepOf(key, "served"), key).toBeNull();
    }
  });
});

/* ----------------------------------------------------------------- the store port and the one-line rule */

describe("the paths' store port stores the result once and never after a stop", () => {
  it("passes a read and a record through until a stop this copy kept; then the record is refused with that stop", async () => {
    const recorded: unknown[] = [];
    const store = {
      readPathOutcomes: async () => new Map<PathId, PathOutcome>(),
      recordPathOutcome: async () => "RECORDED" as const,
      readPathResult: async (_runId: string): Promise<DebateResult | null> => null,
      recordPathResult: async (input: Readonly<{ runId: string; result: DebateResult }>) => { recorded.push(input.runId); return "RECORDED" as const; }
    };
    const stop = new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer");
    let fail = false;
    const gateway: ProviderGateway = { call: async (request) => { if (fail) throw stop; return resultOf(request, "{}"); } };
    const stops = pathCopyStops(gateway, store, (error) => error === stop);
    const built = (await runPathsResult(inputOf({ gateway: scripted(() => reply()).gateway })))!.result;
    expect(await stops.store.readPathResult!(RUN)).toBeNull();
    expect(await stops.store.recordPathResult!({ runId: RUN, result: built })).toBe("RECORDED");
    fail = true;
    await expect(stops.gateway.call({ callSiteKey: "RESULT:BUILD" } as ProviderCallRequest)).rejects.toBe(stop);
    await expect(stops.store.recordPathResult!({ runId: RUN, result: built })).rejects.toBe(stop);
    expect(recorded).toEqual([RUN]);
  });
});

describe("the result's one-line rule (contract)", () => {
  it("refuses a line break of any kind inside a heading, a line or an item of the two lists: LF, CR, VT, FF, NEL, LS and PS", () => {
    const base = { parts: [{ heading: "Ingredients", lines: ["Flour: 500 g"] }], still_argued: [], not_argued: [], testing_changed: null,
      unargued_amount_lines: [], builds_on: null, harm: false };
    expect(DebateResultSchema.safeParse(base).success).toBe(true);
    for (const breaker of ["\n", "\r", "\u000B", "\u000C", "\u0085", "\u2028", "\u2029"]) {
      const text = `Flour${breaker}500 g`;
      expect(DebateResultSchema.safeParse({ ...base, parts: [{ heading: text, lines: ["Flour: 500 g"] }] }).success, JSON.stringify(breaker)).toBe(false);
      expect(DebateResultSchema.safeParse({ ...base, parts: [{ heading: null, lines: [text] }] }).success, JSON.stringify(breaker)).toBe(false);
      expect(DebateResultSchema.safeParse({ ...base, still_argued: [text] }).success, JSON.stringify(breaker)).toBe(false);
      expect(DebateResultSchema.safeParse({ ...base, not_argued: [text] }).success, JSON.stringify(breaker)).toBe(false);
    }
  });
});

