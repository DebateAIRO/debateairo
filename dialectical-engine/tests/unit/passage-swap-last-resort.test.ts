// The passage swap and its sent form. Every held quote whose reference stands whole in a packet is filled back for the vendor, in one
// pass, so a quote holding another quote's reference name goes on record by its name too, and a packet that already holds references
// (a resent lost send, a recorded packet with a quote left in) reaches the vendor with every quote. When a swap still cannot be made
// exact, the call goes out with that quote left in its record and the team is alarmed, with codes and counts only. Everything is made
// up; the vendor is scripted.
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { webExtractTextRef } from "@debateai/db";
import { classifyStructuredArtifact } from "@debateai/judgement";
import { TEAM_ALARM_KIND } from "@debateai/kernel";
import {
  OpenAICompatibleProviderGateway, PROVIDER_SENT_FORM_INVALID, assertFramedPrompt, assertSentForm, buildFramedPrompt, buildFramedRepairPrompt,
  packetWithExactPassageRefs, packetWithPassageRefs, packetWithPassageTexts, readPromptFrame, schemaFailureLocator,
  type CallPromptRecordInput, type PromptPacket, type ProviderCallRequest
} from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  PASSAGE_TEXT_KEPT_ON_RECORD, holdRunPassages, passageRecordedPacket, passageRecordedRequest, passageRecordingGateway, releaseRunPassages
} from "../../apps/runner/src/passage-record.js";

const refOf = (n: number): string => webExtractTextRef(`11111111-1111-4111-8111-${String(n).padStart(12, "0")}`);
const [R1, R2, R3] = [refOf(1), refOf(2), refOf(3)] as const;
/** Quote 1: a plain quote. */
const PIER = "The pier opened in May, and the heron counted forty-one stones.";
/** Quote 2 holds quote 1's reference name: filled back one at a time, in the wrong order, that name could be read again. */
const NOTE = `The council's note cites ${R1} for the date.`;
const HELD: ReadonlyMap<string, string> = new Map([[R2, NOTE], [R1, PIER]]);
const RUN_ID = "44444444-4444-4444-8444-444444444444";

const contract = { contractId: "test.last-resort.v1", instruction: "Read the material.", answerForm: "Return only JSON {\"answer\": string}." };
const build = (randomBytes?: (size: number) => Buffer) => buildFramedPrompt({ contract, ...(randomBytes === undefined ? {} : { randomBytes }), material: [
  { name: "question", content: "When did the pier open?" },
  { name: "pier", content: PIER },
  { name: "sources", content: JSON.stringify([{ id: "S1-1", quote: NOTE }]) }
] });
const contents = (packet: PromptPacket): string[] => packet.messages.map((message) => message.content);

/**
 * A turn the frame would refuse, but the swap still reads (free prose keeps the backslash rule alone): two quotes that share one
 * quotation mark, the second of them a quote whose words are quote 1's reference name. The longer place is taken, the shorter stays,
 * and its name would then be read as a reference: the one way left to need the last resort.
 */
const SHARED = "a".repeat(80);
const sharedTurn = (): PromptPacket => ({ messages: [{ role: "user", content: `"${SHARED}"${R1}"` }] });
const SHARED_HELD: ReadonlyMap<string, string> = new Map([[R1, PIER], [R2, SHARED], [R3, R1]]);

afterEach(() => {
  vi.restoreAllMocks();
  releaseRunPassages(RUN_ID);
});

describe("packetWithExactPassageRefs", () => {
  it("is packetWithPassageRefs's recorded form when every swap is exact, in either order the quotes are held", () => {
    const packet = build().packet;
    for (const held of [new Map([[R1, PIER], [R2, NOTE]]), HELD]) {
      const form = packetWithExactPassageRefs(packet, held);
      expect(form).toMatchObject({ leftIn: 0, refused: null });
      expect(form.packet).toEqual(packetWithPassageRefs(packet, new Map([[R1, PIER], [R2, NOTE]])));
      // A quote holding another quote's name goes on record by its own name, and the sent form gives the packet back.
      expect(JSON.stringify(form.packet)).not.toContain("council's note");
      expect(JSON.stringify(form.packet)).not.toContain("heron");
      assertFramedPrompt(form.packet);
      const sent = packetWithPassageTexts(form.packet, held);
      expect(contents(sent)).toEqual(contents(packet));
      assertSentForm(form.packet, sent);
    }
  });

  it("leaves in the one quote whose swap cannot be made exact, swaps the rest, and the sent form gives back the packet", () => {
    const packet = sharedTurn();
    const form = packetWithExactPassageRefs(packet, SHARED_HELD);
    expect(form).toMatchObject({ leftIn: 1, refused: PROVIDER_SENT_FORM_INVALID });
    // The quote of R1's name went on record by its own name; the longer quote stays.
    expect(form.packet.messages[0]!.content).toBe(`"${SHARED}"${R3}"`);
    expect(contents(packetWithPassageTexts(form.packet, SHARED_HELD))).toEqual(contents(packet));
    // The same packet, held in another order, gives the same form.
    expect(packetWithExactPassageRefs(packet, new Map([...SHARED_HELD].reverse())).packet).toEqual(form.packet);
  });

  it("gives the same recorded form for a second build of the same packet (a retry, a continued copy under a new fence)", () => {
    const [fresh, other] = [build().packet, build().packet];
    expect(fresh.messages[1]!.content).not.toBe(other.messages[1]!.content);
    expect(canonicalPromptFingerprint(packetWithExactPassageRefs(fresh, HELD).packet.messages))
      .toBe(canonicalPromptFingerprint(packetWithExactPassageRefs(other, HELD).packet.messages));
  });

  it("leaves a quote's own words alone: a reference name quoted inside a quote is never filled", () => {
    const quoting = `The archive lists "${R1}" as its source.`;
    const held = new Map([[R1, PIER], [R2, quoting]]);
    const packet = buildFramedPrompt({ contract, material: [{ name: "sources", content: JSON.stringify([{ id: "S1-1", quote: quoting }]) }] }).packet;
    const form = packetWithExactPassageRefs(packet, held);
    expect(form).toMatchObject({ leftIn: 0, refused: null });
    expect(contents(packetWithPassageTexts(form.packet, held))).toEqual(contents(packet));
  });
});

const SCHEMA = z.object({ answer: z.string().min(1) }).strict();

/** A real gateway behind the passage record, with a scripted vendor: every body sent, every prompt recorded. */
function harness(replies: string[]) {
  const bodies: string[] = [];
  const prompts: CallPromptRecordInput[] = [];
  const inner = new OpenAICompatibleProviderGateway({
    endpoint: "http://fixture/v1", model: "fixture/model", maker: "fixture",
    fetchImplementation: async (_url, init) => {
      bodies.push(String(init?.body));
      return new Response(JSON.stringify({ id: `call-${String(bodies.length)}`, model: "fixture/model",
        choices: [{ message: { content: replies.shift() ?? "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } }));
    },
    sleepImplementation: async () => undefined,
    persistRawArtifact: async (artifact) => artifact.artifactId,
    appendLedgerEntry: async () => "ledger:1",
    persistCallPrompt: async (prompt) => { prompts.push(prompt); },
    assertNoOpenWriteTransaction: () => undefined
  });
  return { gateway: passageRecordingGateway(inner), bodies, prompts };
}

function requestOf(packet: PromptPacket, repairOf?: ReturnType<typeof build>): ProviderCallRequest {
  return { runId: RUN_ID, subjectItemId: "node:last-resort", callSiteKey: "JUDGE:last-resort", role: "JUDGE", lane: "served",
    bound: { maxAttempts: 3, tokenCeiling: 512, deadlineMs: 5_000 }, contractHash: "contract:last-resort", providerRef: "provider:last-resort",
    packet, classifyContent: (content, reply) => classifyStructuredArtifact(content, SCHEMA, reply, { fixer: {} }),
    ...(repairOf === undefined ? {} : { buildRepairPacket: (rejected) => buildFramedRepairPrompt(repairOf, schemaFailureLocator(rejected)) }) };
}

/** The team alarm lines written while `run` ran. */
async function alarmsOf(run: () => Promise<unknown> | unknown): Promise<Record<string, unknown>[]> {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await run();
  const lines = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(TEAM_ALARM_KIND))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  warn.mockRestore();
  return lines;
}

describe("passageRecordedRequest: the call goes out with every quote, and the record keeps their names", () => {
  it("first packet and repair packet: recorded by name, sent whole, no alarm", async () => {
    holdRunPassages(RUN_ID, HELD);
    const framed = build();
    const run = harness(["{\"answer\": \"In May\" \"date\": 5}", "{\"answer\": \"In May\"}"]);
    let answer: Awaited<ReturnType<typeof run.gateway.call>> | undefined;
    const alarms = await alarmsOf(async () => { answer = await run.gateway.call(requestOf(framed.packet, framed)); });
    expect(JSON.parse(answer!.content)).toEqual({ answer: "In May" });
    expect(run.bodies).toHaveLength(2);
    for (const body of run.bodies) {
      expect(body).toContain("council's note");
      expect(body).toContain("heron");
      expect(body).not.toContain(R2);
    }
    for (const prompt of run.prompts) {
      expect(prompt.promptText).not.toContain("council's note");
      expect(prompt.promptText).not.toContain("heron");
      expect(prompt.promptText).toContain(R2);
    }
    expect(alarms).toEqual([]);
  });

  it("a resent lost send (its recorded messages, holding references) reaches the vendor with every quote, with or without a repair builder", async () => {
    holdRunPassages(RUN_ID, HELD);
    const framed = build();
    const recorded = passageRecordedPacket(RUN_ID, framed.packet);
    for (const request of [requestOf(recorded, framed), requestOf(recorded)]) {
      const seen = passageRecordedRequest(request);
      expect(seen.vendorPacketOf).toBeDefined();
      const sent = await seen.vendorPacketOf!(seen.packet);
      expect(contents(sent)).toEqual(contents(framed.packet));
      assertSentForm(seen.packet, sent);
    }
    // Through the real gateway, with no repair builder: the body holds the quotes, never a reference name.
    const run = harness(["{\"answer\": \"In May\"}"]);
    await run.gateway.call(requestOf(recorded));
    expect(run.bodies[0]).toContain("council's note");
    expect(run.bodies[0]).toContain("heron");
    // Quote 2's own words name quote 1's reference; no reference stands in place of a quote.
    expect(run.bodies[0]).not.toContain(R2);
  });

  it("a packet that already holds one reference and one quote left in gets both quotes back", async () => {
    holdRunPassages(RUN_ID, HELD);
    const packet = buildFramedPrompt({ contract, material: [
      { name: "pier", content: PIER }, { name: "sources", content: JSON.stringify([{ id: "S1-1", quote: R2 }]) }
    ] }).packet;
    const seen = passageRecordedRequest(requestOf(packet));
    const sent = await seen.vendorPacketOf!(seen.packet);
    const sources = JSON.parse(readPromptFrame(sent).fields[1]!.content) as { quote: string }[];
    expect(sources[0]!.quote).toBe(NOTE);
    expect(JSON.stringify(sent)).toContain("heron");
    expect(JSON.stringify(seen.packet)).not.toContain("heron");
  });

  it("the last resort: a quote whose swap cannot be made exact stays in the record, the rest go by name, and the team is alarmed", async () => {
    holdRunPassages(RUN_ID, SHARED_HELD);
    const packet = sharedTurn();
    let seen: ProviderCallRequest | undefined;
    const alarms = await alarmsOf(() => { seen = passageRecordedRequest(requestOf(packet)); });
    expect(seen!.packet.messages[0]!.content).toBe(`"${SHARED}"${R3}"`);
    expect(contents(await seen!.vendorPacketOf!(seen!.packet))).toEqual(contents(packet));
    expect(alarms).toEqual([{ kind: TEAM_ALARM_KIND, alarm: PASSAGE_TEXT_KEPT_ON_RECORD, code: PROVIDER_SENT_FORM_INVALID, runId: RUN_ID,
      callSiteKey: "JUDGE:last-resort", textsLeftIn: 1, repairPacket: false }]);
    expect(JSON.stringify(alarms)).not.toContain(SHARED);
  });

  it("the replay book's fingerprint reads the same form: a retry and a continued copy (a new fence) match the record", () => {
    holdRunPassages(RUN_ID, HELD);
    const first = build();
    const recorded = passageRecordedRequest(requestOf(first.packet, first));
    const fingerprint = (packet: PromptPacket) => canonicalPromptFingerprint(passageRecordedPacket(RUN_ID, packet).messages);
    expect(fingerprint(first.packet)).toBe(canonicalPromptFingerprint(recorded.packet.messages));
    const again = build();
    expect(again.packet.messages[1]!.content).not.toBe(first.packet.messages[1]!.content);
    expect(fingerprint(again.packet)).toBe(fingerprint(first.packet));
  });
});

describe("the recorded form never depends on the order the quotes are held in", () => {
  it("two quotes of the same words: the one whose reference name comes first goes on record, held either way", () => {
    const packet = buildFramedPrompt({ contract, material: [{ name: "pier", content: PIER }] }).packet;
    const forms = [new Map([[R2, PIER], [R1, PIER]]), new Map([[R1, PIER], [R2, PIER]])].map((held) => packetWithExactPassageRefs(packet, held));
    expect(forms[0]!.packet).toEqual(forms[1]!.packet);
    expect(JSON.stringify(forms[0]!.packet)).toContain(R1);
    expect(JSON.stringify(forms[0]!.packet)).not.toContain(R2);
    // The older swap keeps the one held first: this is the one kind of packet that now goes on record differently.
    expect(JSON.stringify(packetWithPassageRefs(packet, new Map([[R2, PIER], [R1, PIER]])))).toContain(R2);
  });

  it("300 held quotes, 100 of them in the packet, any order: one form, every quote by name, given back exactly", () => {
    const quotes = Array.from({ length: 300 }, (_, at) => [refOf(100 + at), `Quote ${String(at)}: the ferry ran ${String(at)} times in May.`] as const);
    const packet = buildFramedPrompt({ contract, material: [{ name: "sources",
      content: JSON.stringify(quotes.slice(0, 100).map(([, quote], at) => ({ id: `S1-${String(at + 1)}`, quote }))) }] }).packet;
    const shuffled = [...quotes].sort((one, other) => (one[1].length * 7919 + one[0].charCodeAt(60)) % 13 - (other[1].length * 7919 + other[0].charCodeAt(60)) % 13);
    const one = packetWithExactPassageRefs(packet, new Map(quotes));
    const other = packetWithExactPassageRefs(packet, new Map(shuffled));
    expect(one).toMatchObject({ leftIn: 0, refused: null });
    expect(other.packet).toEqual(one.packet);
    expect(JSON.stringify(one.packet)).not.toContain("the ferry ran");
    expect(contents(packetWithPassageTexts(one.packet, new Map(shuffled)))).toEqual(contents(packet));
  });

  it("the last resort among 300 held quotes is the same form whatever their order, and gives the packet back", () => {
    const extra = Array.from({ length: 297 }, (_, at) => [refOf(500 + at), `Unused quote ${String(at)}.`] as const);
    const held = new Map([...SHARED_HELD, ...extra]);
    const form = packetWithExactPassageRefs(sharedTurn(), held);
    expect(form).toMatchObject({ leftIn: 1, refused: PROVIDER_SENT_FORM_INVALID });
    expect(packetWithExactPassageRefs(sharedTurn(), new Map([...held].reverse())).packet).toEqual(form.packet);
    expect(contents(packetWithPassageTexts(form.packet, held))).toEqual(contents(sharedTurn()));
  });
});

describe("one count of the form that is sent", () => {
  it("a caller's guard and the gateway's input line share one count, taken on the quotes, never on their references", async () => {
    const long = `${"The ferry ran at dawn and the pier was full. ".repeat(3000)}End of the long quote.`;
    holdRunPassages(RUN_ID, new Map([[R1, long]]));
    const packet = buildFramedPrompt({ contract, material: [{ name: "sources", content: JSON.stringify([{ id: "S1-1", quote: long }]) }] }).packet;
    const counted: string[] = [];
    const guardSaw: (number | null)[] = [];
    const inner = new OpenAICompatibleProviderGateway({
      endpoint: "http://fixture/v1", model: "fixture/model", maker: "fixture",
      countInputTokens: async ({ packet: asked }) => { counted.push(JSON.stringify(asked.messages)); return 40_000; },
      fetchImplementation: async () => new Response(JSON.stringify({ id: "c", model: "fixture/model",
        choices: [{ message: { content: "{\"answer\": \"At dawn\"}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } })),
      sleepImplementation: async () => undefined, persistRawArtifact: async (artifact) => artifact.artifactId, appendLedgerEntry: async () => "ledger:1",
      persistCallPrompt: async () => undefined, assertNoOpenWriteTransaction: () => undefined
    });
    await passageRecordingGateway(inner).call({ ...requestOf(packet), sentInputTokensBelow: 100_000,
      vendorPacketOf: async (recorded, count) => { guardSaw.push(await count!(recorded)); return recorded; } });
    expect(guardSaw).toEqual([40_000]);
    expect(counted).toHaveLength(1);
    expect(counted[0]).toContain("End of the long quote.");
    expect(counted[0]).not.toContain(R1);
  });
});
