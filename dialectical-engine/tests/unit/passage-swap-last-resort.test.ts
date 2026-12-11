// The passage swap's last resort: when one quote's swap for its reference cannot be made exact (what is left of that: a quote
// holding another quote's reference name), the call still goes out. It is recorded with the swaps that are exact and that one
// quote's text left in, the sent form still gives back the packet byte for byte, the team is alarmed with codes and counts only,
// and a second build of the same packet gives the same recorded form. Everything is made up; the vendor is scripted.
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { webExtractTextRef } from "@debateai/db";
import { classifyStructuredArtifact } from "@debateai/judgement";
import { TEAM_ALARM_KIND } from "@debateai/kernel";
import {
  OpenAICompatibleProviderGateway, PROVIDER_PAGE_TEXT_UNPLACED, assertFramedPrompt, assertSentForm, buildFramedPrompt, buildFramedRepairPrompt,
  packetWithExactPassageRefs, packetWithPageTexts, packetWithPassageRefs, schemaFailureLocator,
  type CallPromptRecordInput, type PromptPacket, type ProviderCallRequest
} from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  PASSAGE_TEXT_KEPT_ON_RECORD, holdRunPassages, passageRecordedPacket, passageRecordedRequest, passageRecordingGateway, releaseRunPassages
} from "../../apps/runner/src/passage-record.js";

const refOf = (n: number): string => webExtractTextRef(`11111111-1111-4111-8111-${String(n).padStart(12, "0")}`);
const [R1, R2] = [refOf(1), refOf(2)] as const;
/** Quote 1: a plain quote. */
const PIER = "The pier opened in May, and the heron counted forty-one stones.";
/** Quote 2 holds quote 1's reference name: filled back first, it leaves that name standing where it cannot be read back. */
const NOTE = `The council's note cites ${R1} for the date.`;
/** Held in this order, the swap of both at once cannot fill back exactly. */
const HELD: ReadonlyMap<string, string> = new Map([[R2, NOTE], [R1, PIER]]);
const RUN_ID = "44444444-4444-4444-8444-444444444444";

const contract = { contractId: "test.last-resort.v1", instruction: "Read the material.", answerForm: "Return only JSON {\"answer\": string}." };
const build = (randomBytes?: (size: number) => Buffer) => buildFramedPrompt({ contract, ...(randomBytes === undefined ? {} : { randomBytes }), material: [
  { name: "question", content: "When did the pier open?" },
  { name: "pier", content: PIER },
  { name: "sources", content: JSON.stringify([{ id: "S1-1", quote: NOTE }]) }
] });

afterEach(() => {
  vi.restoreAllMocks();
  releaseRunPassages(RUN_ID);
});

describe("packetWithExactPassageRefs", () => {
  it("is today's recorded form, filled back with every text, when every swap is exact", () => {
    const packet = build().packet;
    const inOrder = new Map([[R1, PIER], [R2, NOTE]]);
    const form = packetWithExactPassageRefs(packet, inOrder);
    expect(form).toMatchObject({ leftIn: 0, refused: null });
    expect(form.named).toBe(inOrder);
    expect(form.packet).toEqual(packetWithPassageRefs(packet, inOrder));
  });

  it("leaves the one text in whose swap cannot be made exact, swaps the rest, and the sent form gives back the packet", () => {
    const packet = build().packet;
    expect(() => packetWithPassageRefs(packet, HELD)).toThrow(expect.objectContaining({ code: PROVIDER_PAGE_TEXT_UNPLACED }));
    const form = packetWithExactPassageRefs(packet, HELD);
    expect(form).toMatchObject({ leftIn: 1, refused: PROVIDER_PAGE_TEXT_UNPLACED });
    expect([...form.named.keys()]).toEqual([R2]);
    const recorded = JSON.stringify(form.packet);
    expect(recorded).not.toContain("council's note");
    expect(recorded).toContain(R2);
    expect(recorded).toContain("heron");
    assertFramedPrompt(form.packet);
    const sent = packetWithPageTexts(form.packet, form.named);
    expect(sent.messages.map((message) => message.content)).toEqual(packet.messages.map((message) => message.content));
    assertSentForm(form.packet, sent);
  });

  it("gives the same recorded form for a second build of the same packet, and a held quote the packet lacks changes nothing", () => {
    const same = (size: number) => Buffer.alloc(size, 9);
    const one = packetWithExactPassageRefs(build(same).packet, HELD);
    const two = packetWithExactPassageRefs(build(same).packet, HELD);
    expect(two.packet).toEqual(one.packet);
    // Taken one at a time, the texts go by reference name: one more held quote, not in this packet, changes nothing.
    const third = packetWithExactPassageRefs(build(same).packet, new Map([...HELD, [refOf(3), "A quote this packet does not hold."]]));
    expect(third.packet).toEqual(one.packet);
    // Two builds under two fences: the same recorded form, as the replay book's fingerprint reads it.
    const [fresh, other] = [build().packet, build().packet];
    expect(fresh.messages[1]!.content).not.toBe(other.messages[1]!.content);
    expect(canonicalPromptFingerprint(packetWithExactPassageRefs(fresh, HELD).packet.messages))
      .toBe(canonicalPromptFingerprint(packetWithExactPassageRefs(other, HELD).packet.messages));
  });

  it("leaves both in when two quotes hold each other's names, and the packet goes on record as it was built", () => {
    const crossed = new Map([[R1, `See ${R2} first.`], [R2, `See ${R1} first.`]]);
    const packet = buildFramedPrompt({ contract, material: [{ name: "a", content: crossed.get(R1)! }, { name: "b", content: crossed.get(R2)! }] }).packet;
    const form = packetWithExactPassageRefs(packet, crossed);
    expect(form).toMatchObject({ leftIn: 2, refused: PROVIDER_PAGE_TEXT_UNPLACED });
    expect(form.packet).toBe(packet);
    expect(packetWithPageTexts(form.packet, form.named)).toBe(packet);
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

function requestOf(framed: ReturnType<typeof build>): ProviderCallRequest {
  return { runId: RUN_ID, subjectItemId: "node:last-resort", callSiteKey: "JUDGE:last-resort", role: "JUDGE", lane: "served",
    bound: { maxAttempts: 3, tokenCeiling: 512, deadlineMs: 5_000 }, contractHash: "contract:last-resort", providerRef: "provider:last-resort",
    packet: framed.packet,
    classifyContent: (content, reply) => classifyStructuredArtifact(content, SCHEMA, reply, { fixer: {} }),
    buildRepairPacket: (rejected) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)) };
}

/** The team alarm lines written while `run` ran. */
async function alarmsOf(run: () => Promise<unknown>): Promise<Record<string, unknown>[]> {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await run();
  return warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(TEAM_ALARM_KIND))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("passageRecordedRequest: the call goes out", () => {
  it("on the first packet and on a repair packet: recorded with the one text left in, sent whole, the team alarmed", async () => {
    holdRunPassages(RUN_ID, HELD);
    const framed = build();
    const run = harness(["{\"answer\": \"In May\" \"date\": 5}", "{\"answer\": \"In May\"}"]);
    let answer: Awaited<ReturnType<typeof run.gateway.call>> | undefined;
    const alarms = await alarmsOf(async () => { answer = await run.gateway.call(requestOf(framed)); });
    expect(JSON.parse(answer!.content)).toEqual({ answer: "In May" });
    // Two sends: the first packet and the repair packet. The vendor got both quotes; the record has quote 2 by its name only.
    expect(run.bodies).toHaveLength(2);
    for (const body of run.bodies) {
      expect(body).toContain("council's note");
      expect(body).toContain("heron");
      expect(body).not.toContain(R2);
    }
    expect(run.prompts).toHaveLength(2);
    for (const prompt of run.prompts) {
      expect(prompt.promptText).not.toContain("council's note");
      expect(prompt.promptText).toContain(R2);
      expect(prompt.promptText).toContain("heron");
    }
    expect(alarms).toEqual([
      { kind: TEAM_ALARM_KIND, alarm: PASSAGE_TEXT_KEPT_ON_RECORD, code: PROVIDER_PAGE_TEXT_UNPLACED, runId: RUN_ID,
        callSiteKey: "JUDGE:last-resort", textsLeftIn: 1, repairPacket: false },
      { kind: TEAM_ALARM_KIND, alarm: PASSAGE_TEXT_KEPT_ON_RECORD, code: PROVIDER_PAGE_TEXT_UNPLACED, runId: RUN_ID,
        callSiteKey: "JUDGE:last-resort", textsLeftIn: 1, repairPacket: true }
    ]);
    expect(JSON.stringify(alarms)).not.toContain("heron");
  });

  it("each recorded packet is filled back with the texts its own record names, and agrees with its sent form", async () => {
    holdRunPassages(RUN_ID, HELD);
    const framed = build();
    const seen = await (async () => {
      let made: ProviderCallRequest | undefined;
      await alarmsOf(async () => { made = passageRecordedRequest(requestOf(framed)); });
      return made!;
    })();
    const sent = await seen.vendorPacketOf!(seen.packet);
    expect(sent.messages.map((message) => message.content)).toEqual(framed.packet.messages.map((message) => message.content));
    assertSentForm(seen.packet, sent);
    let repair: PromptPacket | undefined;
    await alarmsOf(async () => { repair = seen.buildRepairPacket!({ rawText: "{}", parseStatus: "SCHEMA_FAILED", parseError: "E" }); });
    const repairBuilt = buildFramedRepairPrompt(framed, schemaFailureLocator({ parseStatus: "SCHEMA_FAILED", parseError: "E" }));
    expect(JSON.stringify(repair)).not.toContain("council's note");
    const repairSent = await seen.vendorPacketOf!(repair!);
    expect(repairSent.messages.map((message) => message.content)).toEqual(repairBuilt.messages.map((message) => message.content));
    assertSentForm(repair!, repairSent);
  });

  it("the replay book's fingerprint reads the same form: a retry and a continued copy (a new fence) match the record", async () => {
    holdRunPassages(RUN_ID, HELD);
    const first = build();
    let recorded: ProviderCallRequest | undefined;
    await alarmsOf(async () => { recorded = passageRecordedRequest(requestOf(first)); });
    const fingerprint = (packet: PromptPacket) => canonicalPromptFingerprint(passageRecordedPacket(RUN_ID, packet).messages);
    expect(fingerprint(first.packet)).toBe(canonicalPromptFingerprint(recorded!.packet.messages));
    const again = build();
    expect(again.packet.messages[1]!.content).not.toBe(first.packet.messages[1]!.content);
    expect(fingerprint(again.packet)).toBe(fingerprint(first.packet));
  });
});
