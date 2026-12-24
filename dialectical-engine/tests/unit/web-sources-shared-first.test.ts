// tests/unit/web-sources-shared-first.test.ts
// The arguing legs of a path debate (and of a dig) all read the same packs, so their `sources` field is the same text on
// every call. A vendor's cache serves a text only when it sits at the start of the request, under the same bytes. So such a
// debate frames its sourced legs under one fence and sends the sources block first, before the instruction, on every wire.
// The packet as built and recorded does not change; a debate whose legs read different packs, and a leg without sources,
// send today's request. Every text here is made up.
import { describe, expect, it } from "vitest";
import { LENGTH_GUIDANCE_START, type LengthGuide } from "@debateai/kernel";
import { Judge, type JudgeInput, type JudgeLeg } from "@debateai/judgement";
import {
  ANTHROPIC_DOSSIER_FIRST_SYSTEM, anthropicMessagesRequestBody, readPromptFrame, sharedFenceRandomBytes, sharedFirstChatMessages,
  splitFramedMaterialField, type ProviderCallRequest, type ProviderGateway
} from "@debateai/providers";
import { readFramedMaterial, wirePacket } from "../support/framed-packet.js";
import { debateWebPacks, legWithWebSources, packsWithOwnExamples, pathsPackShares, type WebPack } from "../../apps/runner/src/web-packs.js";

const GUIDE: LengthGuide = { words: 120, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord };
const Q = "Should a mid-sized town make its central bus lines free?";
const page = (pageId: string, rank: number, site: string) =>
  ({ pageId, rank, title: `Page ${pageId}`, site, date: "2026-01-15", readDepth: "whole" as const });
const PACKS: readonly WebPack[] = [
  { pathRef: "b1", pages: [page("p11", 1, "budget.example.org")],
    extracts: [{ label: "S1-1", pageId: "p11", quote: "Fares cover 14% of the cost of local buses." }] },
  { pathRef: "b2", pages: [page("p21", 1, "riders.example.org")],
    extracts: [{ label: "S2-1", pageId: "p21", quote: "Ridership rose by a third in the first year." }] }
];
const PATHS = [{ pathRef: "b1", label: "Cost and who pays" }, { pathRef: "b2", label: "Who rides" }];
/** A path debate: every path reads every path's pack. */
const SHARED = debateWebPacks(PACKS, pathsPackShares(PATHS))!;
/** A first debate of the older kind: each path reads only its own pack. */
const OWN = debateWebPacks(PACKS)!;

const support = (position: string): JudgeLeg => ({ kind: "support", positionUnderDebate: position });
const attack = (position: string): JudgeLeg => ({ kind: "attack", positionUnderDebate: position });

/** The request `Judge.judge` hands the gateway for a leg. */
async function requestOf(leg: JudgeLeg, extra: Partial<JudgeInput> = {}): Promise<ProviderCallRequest> {
  let seen: ProviderCallRequest | undefined;
  const capturing: ProviderGateway = { call: async (request) => { seen = request; throw new Error("captured"); } };
  await new Judge(capturing).judge({
    runId: null, subjectItemId: "item-1", callSiteKey: "JUDGE:test", questionLine: Q, argumentLanguageName: "English", length: GUIDE, leg,
    providerRef: "preview:test", contractHash: "hash", bound: { maxAttempts: 2, tokenCeiling: 1024, deadlineMs: 1000 }, ...extra
  }).catch((error: unknown) => { if (!(error instanceof Error) || error.message !== "captured") throw error; });
  return seen!;
}
const userBlockOf = (request: ProviderCallRequest): string => request.packet.messages[1]!.content;
const canaryOf = (request: ProviderCallRequest): string => /DBAI-CANARY-[0-9a-f]{24}/u.exec(request.packet.messages[0]!.content)![0];

describe("the packs tell the debate whether its legs read the same sources", () => {
  it("a path debate's legs do; a debate whose paths each read their own pack do not", () => {
    expect(SHARED.sharedByLegs).toBe(true);
    expect(OWN.sharedByLegs).toBe(false);
    const first = legWithWebSources(support("Free buses pay for themselves."), SHARED, { own: "b1" });
    const second = legWithWebSources(attack("Riders gain little."), SHARED, { own: "b2" });
    expect("sources" in first && "sources" in second && first.sources === second.sources).toBe(true);
  });
});

describe("one fence for the legs that share their sources", () => {
  it("is the same fence on every call of one seed, another on another seed, with a fresh canary each time", () => {
    const source = sharedFenceRandomBytes(Buffer.alloc(32, 7));
    expect(source(16).equals(source(16))).toBe(true);
    expect(source(16).equals(sharedFenceRandomBytes(Buffer.alloc(32, 8))(16))).toBe(false);
    expect(source(12).equals(source(12))).toBe(false);
  });

  it("two legs on different paths, a defender and a critic, carry the very same sources block and say which field goes first", async () => {
    const fence = sharedFenceRandomBytes(Buffer.alloc(32, 7));
    const first = await requestOf(legWithWebSources(support("Free buses pay for themselves."), SHARED, { own: "b1" }), { sharedSourcesFence: fence });
    const second = await requestOf(legWithWebSources(attack("Riders gain little."), SHARED, { own: "b2" }), { sharedSourcesFence: fence });
    expect(first.sharedFirstFieldName).toBe("sources");
    expect(second.sharedFirstFieldName).toBe("sources");
    const [one, two] = [splitFramedMaterialField(userBlockOf(first), "sources")!, splitFramedMaterialField(userBlockOf(second), "sources")!];
    expect(one.shared).toBe(two.shared);
    expect(one.rest).not.toBe(two.rest);
    expect(canaryOf(first)).not.toBe(canaryOf(second));
    // The packet as built keeps its table: the sources ride right before the length, as before.
    const names = readPromptFrame(first.packet).fields.map((field) => field.name);
    expect(names.indexOf("sources")).toBe(names.indexOf("length") - 1);
  });

  it("Task 28c: a path's own examples go with the rest of the call, so the block every path shares stays the same bytes and first", async () => {
    const example = `Flour ${"w".repeat(13_000)}`;
    const long: readonly WebPack[] = [{ ...PACKS[0]!, extracts: [{ label: "S1-9", pageId: "p11", quote: example, example: true }, ...PACKS[0]!.extracts] }, PACKS[1]!];
    const marked = packsWithOwnExamples(debateWebPacks(long, pathsPackShares(PATHS))!, { asked: true, recorded: [], pathRefs: ["b1", "b2"] });
    const fence = sharedFenceRandomBytes(Buffer.alloc(32, 7));
    const [own, other] = [await requestOf(legWithWebSources(support("Free buses pay for themselves."), marked, { own: "b1" }), { sharedSourcesFence: fence }),
      await requestOf(legWithWebSources(attack("Riders gain little."), marked, { own: "b2" }), { sharedSourcesFence: fence })];
    const [one, two] = [splitFramedMaterialField(userBlockOf(own), "sources")!, splitFramedMaterialField(userBlockOf(other), "sources")!];
    expect(one.shared).toBe(two.shared);
    expect([one.shared.includes(example), one.rest.includes(example), userBlockOf(other).includes(example)]).toEqual([false, true, false]);
    expect(own.sharedFirstFieldName).toBe("sources");
  });

  it("a leg without sources, and a debate without the shared fence, send today's request", async () => {
    const fence = sharedFenceRandomBytes(Buffer.alloc(32, 7));
    const bare = await requestOf(support("Free buses pay for themselves."), { sharedSourcesFence: fence });
    expect(bare.sharedFirstFieldName).toBeUndefined();
    const again = await requestOf(support("Free buses pay for themselves."), { sharedSourcesFence: fence });
    expect(userBlockOf(bare).split("\n")[0]).not.toBe(userBlockOf(again).split("\n")[0]);
    const own = await requestOf(legWithWebSources(support("Free buses pay for themselves."), OWN, { own: "b1" }));
    expect(own.sharedFirstFieldName).toBeUndefined();
  });
});

describe("the shared field goes first on the wire", () => {
  it("splits one named field from a block, and refuses what it cannot split", () => {
    const fence = "#|F|#";
    const block = [fence, JSON.stringify({ format: "f", frame: "v", fields: [{ name: "a", content: "1" }, { name: "sources", content: "2" }, { name: "b", content: "3" }] }), fence].join("\n");
    const split = splitFramedMaterialField(block, "sources")!;
    expect(JSON.parse(split.shared.split("\n")[1]!).fields).toEqual([{ name: "sources", content: "2" }]);
    expect(JSON.parse(split.rest.split("\n")[1]!).fields).toEqual([{ name: "a", content: "1" }, { name: "b", content: "3" }]);
    expect(splitFramedMaterialField(block, "absent")).toBeNull();
    expect(splitFramedMaterialField("not a block", "sources")).toBeNull();
    const alone = [fence, JSON.stringify({ fields: [{ name: "sources", content: "2" }] }), fence].join("\n");
    expect(splitFramedMaterialField(alone, "sources")).toBeNull();
  });

  it("a chat request opens with the same bytes on two calls, up to the end of the sources block", async () => {
    const fence = sharedFenceRandomBytes(Buffer.alloc(32, 7));
    const first = await requestOf(legWithWebSources(support("Free buses pay for themselves."), SHARED, { own: "b1" }), { sharedSourcesFence: fence });
    const second = await requestOf(legWithWebSources(attack("Riders gain little."), SHARED, { own: "b2" }), { sharedSourcesFence: fence });
    const sent = [first, second].map((request) => sharedFirstChatMessages(request.packet.messages, "sources", ANTHROPIC_DOSSIER_FIRST_SYSTEM));
    const shared = splitFramedMaterialField(userBlockOf(first), "sources")!.shared;
    for (const messages of sent) {
      expect(messages.map((message) => message.role)).toEqual(["system", "user"]);
      expect(messages[0]!.content).toBe(ANTHROPIC_DOSSIER_FIRST_SYSTEM);
      expect(messages[1]!.content.startsWith(`${shared}\n\n`)).toBe(true);
    }
    // The instruction, the safety frame and the call's own markers follow the shared block, untouched, then the other fields.
    expect(sent[0]![1]!.content).toBe(
      `${shared}\n\n${first.packet.messages[0]!.content}\n\n${splitFramedMaterialField(userBlockOf(first), "sources")!.rest}`);
    // A double that reads the wire through the frame reader sees the packet's fields again, the shared one leading.
    const read = readFramedMaterial(wirePacket(JSON.stringify({ model: "m", messages: sent[0] })));
    expect(read.contractId).toBe(readPromptFrame(first.packet).contractId);
    expect([...read.fields].sort((left, right) => left.name.localeCompare(right.name)))
      .toEqual([...readPromptFrame(first.packet).fields].sort((left, right) => left.name.localeCompare(right.name)));
    expect(read.fields[0]!.name).toBe("sources");
  });

  it("a repair's later turns follow as they are, and a packet that cannot be split is sent as it is", async () => {
    const fence = sharedFenceRandomBytes(Buffer.alloc(32, 7));
    const request = await requestOf(legWithWebSources(support("Free buses pay for themselves."), SHARED, { own: "b1" }), { sharedSourcesFence: fence });
    const later = [{ role: "assistant" as const, content: "{}" }, { role: "user" as const, content: "again" }];
    const sent = sharedFirstChatMessages([...request.packet.messages, ...later], "sources", ANTHROPIC_DOSSIER_FIRST_SYSTEM);
    expect(sent.slice(2)).toEqual(later);
    const plain = [{ role: "user" as const, content: "Reply exactly: OK" }];
    expect(sharedFirstChatMessages(plain, "sources", ANTHROPIC_DOSSIER_FIRST_SYSTEM)).toBe(plain);
    const bare = await requestOf(support("Free buses pay for themselves."));
    expect(sharedFirstChatMessages(bare.packet.messages, "sources", ANTHROPIC_DOSSIER_FIRST_SYSTEM)).toBe(bare.packet.messages);
  });

  it("the Anthropic request carries the sources block first, with the one cache mark, then the instruction, then the rest", async () => {
    const fence = sharedFenceRandomBytes(Buffer.alloc(32, 7));
    const request = await requestOf(legWithWebSources(support("Free buses pay for themselves."), SHARED, { own: "b1" }), { sharedSourcesFence: fence });
    const body = JSON.parse(anthropicMessagesRequestBody({ model: "claude-haiku-5-5", maxTokens: 64, thinkingLevel: "medium",
      messages: request.packet.messages, sharedFirstFieldName: request.sharedFirstFieldName! })) as
      { system: string; messages: { content: { text: string; cache_control?: unknown }[] }[] };
    const split = splitFramedMaterialField(userBlockOf(request), "sources")!;
    expect(body.system).toBe(ANTHROPIC_DOSSIER_FIRST_SYSTEM);
    const blocks = body.messages[0]!.content;
    expect(blocks.map((block) => block.cache_control !== undefined)).toEqual([true, false, false]);
    expect(blocks[0]!.text).toBe(split.shared);
    expect(blocks[1]!.text).toBe(`\n\n${request.packet.messages[0]!.content}`);
    expect(blocks[2]!.text).toBe(`\n\n${split.rest}`);
  });
});
