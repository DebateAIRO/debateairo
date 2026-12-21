// tests/unit/paths-result.test.ts
// Intent first, part 3a, Task 2 (plan decisions 1, 3 and 6): THE RESULT IS BUILT. A result debate's one build call, at RESULT:BUILD on the
// served lane by the writer's seat, asks result.build.v1 over the main answer's own dossier and three fields of its own: `wanted` (the
// brief), `settled` (what each path settled) and, only when the debate kept pages, `pages` (each page a W-ref after the dossier's own).
// The recorded packet holds no extract text. Code reads the reply before anyone sees it; a reply that fails is sent back with the
// report's follow-up sentence. No result on a refusal or when the material fits no cut. `builds_on`: null without pages, else the pages
// the reply rests on. Its money is the debate's attempts (BODY), never walled; its steps are the answer's. Data made up.
import { describe, expect, it } from "vitest";
import { DEBATE_RESULT_LIMITS, DebateResultSchema, type DebateResult, type PathOutcome } from "@debateai/contract";
import type { PathResultRow } from "@debateai/db";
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
  PATHS_RESULT_SUBJECT, PATHS_RESULT_TOO_LARGE, PATH_RESULT_PLAIN_MAX, pathResultFitsRow, pathsResultMaterial, repairPathsResult, runPathsResult,
  storeBuiltPathResult, type PathResultStorePort, type PathsResultInput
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


/* ----------------------------------------------------------------- Task 2 follow-ups (review of Task 2) */

/** The bytes `pathResultFitsRow` measures: the result with every line of its parts listed as unargued. */
const rowBytesOf = (result: DebateResult): number =>
  Buffer.byteLength(JSON.stringify({ ...result, unargued_amount_lines: result.parts.flatMap((part) => part.lines) }), "utf8");
const lineOf = (at: number, length: number): string => `${String(at)}. ${"Knead the dough and let it rest. ".repeat(13)}`.slice(0, length).trimEnd();

/** A result as `runPathsResult` makes it (no testing change, no pages) whose measured bytes are exactly `target`: lines, then one not-argued item. */
function resultOfBytes(target: number): DebateResult {
  const lines: string[] = [];
  const make = (items: string[], item: string): DebateResult => ({
    parts: Array.from({ length: Math.ceil(items.length / DEBATE_RESULT_LIMITS.linesPerPartMax) }, (_part, at) => ({ heading: null,
      lines: items.slice(at * DEBATE_RESULT_LIMITS.linesPerPartMax, (at + 1) * DEBATE_RESULT_LIMITS.linesPerPartMax) })),
    still_argued: [], not_argued: [item], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false });
  while (rowBytesOf(make([...lines, lineOf(lines.length, DEBATE_RESULT_LIMITS.lineMaxChars)], "x")) <= target - DEBATE_RESULT_LIMITS.listItemMaxChars) {
    lines.push(lineOf(lines.length, DEBATE_RESULT_LIMITS.lineMaxChars));
  }
  for (let length = 1; length <= DEBATE_RESULT_LIMITS.lineMaxChars; length += 1) {
    const withLine = [...lines, lineOf(lines.length, length)];
    const room = target - rowBytesOf(make(withLine, "x"));
    if (room >= 0 && room < DEBATE_RESULT_LIMITS.listItemMaxChars - 1) {
      const exact = make(withLine, "x".repeat(room + 1));
      if (rowBytesOf(exact) !== target) throw new Error("test: the size helper missed its target");
      return exact;
    }
  }
  throw new Error("test: the size helper found no size");
}

describe("Task 2 follow-up 1: a result too large to store is never used", () => {
  it("PATH_RESULT_PLAIN_MAX is the row's 262144 bytes as base64 holds them, less 1 KiB for the envelope", () => {
    expect(PATH_RESULT_PLAIN_MAX).toBe(Math.floor(262_144 * 3 / 4) - 1024);
  });

  it("measures the result with every part line listed as unargued: exactly at the line fits, one byte over does not", () => {
    const at = resultOfBytes(PATH_RESULT_PLAIN_MAX);
    expect(DebateResultSchema.safeParse(at).success).toBe(true);
    expect(pathResultFitsRow(at)).toBe(true);
    expect(pathResultFitsRow(resultOfBytes(PATH_RESULT_PLAIN_MAX + 1))).toBe(false);
  });

  it("a build whose result is just over the line: no result, logged; just under: kept", async () => {
    const replyOf = (result: DebateResult) => JSON.stringify({ parts: result.parts, still_argued: [], not_argued: result.not_argued, rests_on: [] });
    const logged: string[] = [];
    const over = await runPathsResult(inputOf({ gateway: scripted(() => replyOf(resultOfBytes(PATH_RESULT_PLAIN_MAX + 1))).gateway,
      log: (event) => { logged.push(event); } }));
    expect(over).toBeNull();
    expect(logged).toEqual([PATHS_RESULT_TOO_LARGE]);
    const under = await runPathsResult(inputOf({ gateway: scripted(() => replyOf(resultOfBytes(PATH_RESULT_PLAIN_MAX))).gateway }));
    expect(under!.result.parts).toEqual(resultOfBytes(PATH_RESULT_PLAIN_MAX).parts);
  });
});

/** A fake of the result's store: what it was given, and what it answers. */
function storeOf(answer: "RECORDED" | "ALREADY" | "RUN_ERASED", row: PathResultRow = { kind: "NONE" }) {
  const written: DebateResult[] = [];
  const reads: string[] = [];
  const store: PathResultStorePort = {
    recordPathResult: async (input) => { written.push(input.result); return answer; },
    readPathResultRow: async (runId) => { reads.push(runId); return row; }
  };
  return { store, written, reads };
}

describe("Task 2 follow-ups 1, 2 and 6: the write step (storeBuiltPathResult)", () => {
  const BUILT: DebateResult = Object.freeze({ parts: [{ heading: null, lines: ["Flour: 500 g"] }], still_argued: [], not_argued: [], testing_changed: null,
    unargued_amount_lines: [], builds_on: null, harm: false });
  const THEIRS: DebateResult = Object.freeze({ ...BUILT, parts: [{ heading: null, lines: ["Another copy's result."] }] });

  it("a failed build (nothing built) writes no row and leaves the run with no result", async () => {
    const team = storeOf("RECORDED");
    expect(await storeBuiltPathResult({ runId: RUN, built: null, amountSources: [], store: team.store, log: () => undefined })).toBeNull();
    expect(team.written).toEqual([]);
    expect(team.reads).toEqual([]);
  });

  it("a result its row would refuse is not written: no result, PATHS_RESULT_TOO_LARGE", async () => {
    const team = storeOf("RECORDED");
    const logged: string[] = [];
    const stored = await storeBuiltPathResult({ runId: RUN, built: resultOfBytes(PATH_RESULT_PLAIN_MAX + 1), amountSources: [], store: team.store,
      log: (event) => { logged.push(event); } });
    expect(stored).toBeNull();
    expect(team.written).toEqual([]);
    expect(logged).toEqual([PATHS_RESULT_TOO_LARGE]);
  });

  it("RECORDED: this copy's result, as stored, is the run's", async () => {
    const team = storeOf("RECORDED");
    const stored = await storeBuiltPathResult({ runId: RUN, built: BUILT, amountSources: ["500 g"], store: team.store, log: () => undefined });
    expect(stored).toEqual(BUILT);
    expect(team.written).toEqual([BUILT]);
    expect(team.reads).toEqual([]);
  });

  it("ALREADY: another copy stored first, and ITS row is the run's result from here on; none when that row cannot be read", async () => {
    const first = storeOf("ALREADY", { kind: "RESULT", result: THEIRS });
    const logged: Array<[string, Record<string, unknown>]> = [];
    expect(await storeBuiltPathResult({ runId: RUN, built: BUILT, amountSources: [], store: first.store,
      log: (event, detail) => { logged.push([event, detail]); } })).toEqual(THEIRS);
    expect(first.reads).toEqual([RUN]);
    expect(logged).toEqual([["PATHS_RESULT_NOT_RECORDED", { runId: RUN, outcome: "ALREADY" }]]);
    const unreadable = storeOf("ALREADY", { kind: "UNPARSED" });
    expect(await storeBuiltPathResult({ runId: RUN, built: BUILT, amountSources: [], store: unreadable.store, log: () => undefined })).toBeNull();
  });

  it("RUN_ERASED: the run has no result, and nothing is read back", async () => {
    const team = storeOf("RUN_ERASED");
    expect(await storeBuiltPathResult({ runId: RUN, built: BUILT, amountSources: [], store: team.store, log: () => undefined })).toBeNull();
    expect(team.reads).toEqual([]);
  });

  it("the copy's store port passes the three-way read through", async () => {
    const row: PathResultRow = { kind: "RESULT", result: BUILT };
    const store = { readPathOutcomes: async () => new Map<PathId, PathOutcome>(), recordPathOutcome: async () => "RECORDED" as const,
      readPathResultRow: async (_runId: string): Promise<PathResultRow> => row };
    const stops = pathCopyStops(scripted(() => reply()).gateway, store, () => false);
    expect(await stops.store.readPathResultRow!(RUN)).toBe(row);
  });
});

describe("Task 2 follow-up 4: builds_on names each page once", () => {
  it("one page named with and without its address is listed once, with the address, where it was first named", async () => {
    // W1 (path 1's source, with its link) and W2 (path 2's, the same page without one).
    const built = await runPathsResult(inputOf({ gateway: scripted(() => reply({ rests_on: ["W2", "W1"] })).gateway, packs: debateWebPacks([PACK], [], RUN) }));
    expect(built!.result.builds_on).toEqual([{ title: "Butter in stages", site: "bakery.example", link: "https://bakery.example/butter" }]);
  });

  it("a pack's page that is also a point's source is listed once", async () => {
    const butter: WebPack = Object.freeze({ pathRef: "b2",
      pages: [Object.freeze({ pageId: "page-2", rank: 1, title: "Butter in stages", site: "bakery.example", date: "2026-11-01", readDepth: "whole" as const })],
      extracts: [Object.freeze({ label: "S2-1", pageId: "page-2", quote: "Add the butter in four stages." })] });
    const links = async (pageId: string) => (pageId === "page-2" ? "https://bakery.example/butter" : await pageLinkOf(pageId));
    // W3 is the bread page (path 1), W4 the butter page (path 2); W2 is path 2's source on the same page, without its link.
    const built = await runPathsResult(inputOf({ gateway: scripted(() => reply({ rests_on: ["W2", "W4", "W1"] })).gateway,
      packs: debateWebPacks([PACK, butter], [], RUN), pageLinkOf: links }));
    expect(built!.result.builds_on).toEqual([{ title: "Butter in stages", site: "bakery.example", link: "https://bakery.example/butter" }]);
  });
});

describe("Task 2 follow-up 6: the size cuts", () => {
  it("material that fits only once the pages go: the last cut, the packet holds no pages, the build names no page", async () => {
    // A page's extracts that fill the pack's share (about 10 KB), and a brief of about 106 KB: with the pages the packet is over the
    // line even with no point; without them it fits (the window is about 101 to 111 KB of brief).
    const big: WebPack = Object.freeze({ ...PACK, extracts: Array.from({ length: 8 }, (_extract, at) => Object.freeze({ label: `S1-${String(at + 1)}`,
      pageId: "page-1", quote: `A slow rise ${String(at)}. ${"The dough rises slowly overnight. ".repeat(60)}` })) });
    const brief = "flour and butter ".repeat(6_235);
    const material = await pathsResultMaterial({ ...inputOf({ gateway: scripted(() => reply()).gateway }), brief, packs: debateWebPacks([big], [], RUN) });
    expect(material!.cut).toBe(3);
    expect(material!.pages).toBe(false);
    expect(material!.fields.map((entry) => entry.name).slice(-2)).toEqual(["wanted", "settled"]);
    expect(material!.fields.find((entry) => entry.name === "wanted")!.content).toBe(brief);
    expect(JSON.parse(material!.fields.find((entry) => entry.name === "settled")!.content)).toEqual([{ ref: "A1", settled: B1_SETTLED }]);
    expect(material!.fields.map((entry) => entry.content).join("\n")).not.toContain("The dough rises slowly overnight.");
    // With the brief a little shorter the pages are kept (cut 0), so the cut is the brief's doing alone.
    const kept = await pathsResultMaterial({ ...inputOf({ gateway: scripted(() => reply()).gateway }), brief: "flour and butter ".repeat(5_600),
      packs: debateWebPacks([big], [], RUN) });
    expect(kept!.cut).toBe(0);
    expect(kept!.fields.map((entry) => entry.name)).toContain("pages");
  });
});

/* ----------------------------------------------------------------- Task 5 fix round 1: a repaired result names its own pages */

describe("Task 5 fix round 1: a repair is shown what the result rested on, and the repaired result names the pages it rests on itself", () => {
  const REPAIRED = Object.freeze({ parts: [{ heading: "Ingredients", lines: ["Flour: 500 g", "Butter: 180 g"] },
    { heading: "Steps", lines: ["Mix the dough and let it rise for 12 hours.", "Bake at 170 °C for 50 minutes."] }], not_argued: [], still_argued: [],
    testing_changed: "The recipe now says how hot the oven is." });
  const repairOf = async (built: NonNullable<Awaited<ReturnType<typeof runPathsResult>>>, repairRestsOn: readonly string[]) => {
    const team = scripted(() => JSON.stringify({ ...REPAIRED, rests_on: repairRestsOn }));
    const repaired = await repairPathsResult({ runId: RUN, callSiteKey: "RESULT:REPAIR:1", send: (maker, request) => maker.provider.call(request),
      material: built.material, result: built.result, restsOn: built.restsOn, pageLinkOf,
      findings: [{ found: "The oven heat is missing.", why: null, fix: null }],
      builder: Object.freeze({ provider: team.gateway, providerRef: HAIKU.providerRef }), log: () => undefined });
    return { repaired, request: team.requests[0]! };
  };

  it("with pages: the repair's packet holds the build's rests_on; a repair resting on another page names that page only", async () => {
    // The build rests on the bread page (W3) and on path 1's source (W1); the repair on W1 alone.
    const built = await runPathsResult(inputOf({ gateway: scripted(() => reply({ rests_on: ["W3", "W1"] })).gateway, packs: debateWebPacks([PACK], [], RUN) }));
    expect(built!.restsOn).toEqual(["W3", "W1"]);
    expect(built!.result.builds_on).toEqual([
      { title: "Panettone at home", site: "bread.example", link: "https://bread.example/panettone" },
      { title: "Butter in stages", site: "bakery.example", link: "https://bakery.example/butter" }]);
    const { repaired, request } = await repairOf(built!, ["W1"]);
    const told = frameOf(request.packet).fields.find((entry) => entry.name === "result")!.content;
    expect(JSON.parse(told)).toEqual({ parts: REPLY.parts, not_argued: REPLY.not_argued, still_argued: REPLY.still_argued, rests_on: ["W3", "W1"] });
    expect(repaired!.restsOn).toEqual(["W1"]);
    // A replacement, not a union: the bread page the build named is gone.
    expect(repaired!.result.builds_on).toEqual([{ title: "Butter in stages", site: "bakery.example", link: "https://bakery.example/butter" }]);
    expect(repaired!.result.parts).toEqual(REPAIRED.parts);
  });

  it("with pages and a repair that rests on no page: builds_on is empty, not the build's", async () => {
    const built = await runPathsResult(inputOf({ gateway: scripted(() => reply({ rests_on: ["W3"] })).gateway, packs: debateWebPacks([PACK], [], RUN) }));
    const { repaired } = await repairOf(built!, ["A1"]);
    expect(repaired!.result.builds_on).toEqual([]);
  });

  it("without pages: builds_on is null before the repair and after it, whatever the repair rests on", async () => {
    const built = await runPathsResult(inputOf({ gateway: scripted(() => reply({ rests_on: ["A1", "W1"] })).gateway }));
    expect(built!.result.builds_on).toBeNull();
    const { repaired } = await repairOf(built!, ["W1", "A1"]);
    expect(repaired!.result.builds_on).toBeNull();
    expect(repaired!.result.harm).toBe(built!.result.harm);
  });
});
