// tests/unit/gateway-refused-prompt.test.ts
// A failure says what and where (0252): a prompt one of OUR OWN checks refused before it was sent is handed back to the caller to be
// kept sealed with the debate (`refusedPromptRecord`), with the real checks: the frame's door, the sent form (a page reference it
// cannot place in the recorded packet; a built sent form that is not the recorded one), and the call's input line. A step's own
// throw inside the sent form (a page whose text was wiped) keeps nothing, nor does a record that fails change the refusal. Made-up
// pages, a scripted vendor, never a real call.
import { describe, expect, it } from "vitest";
import { webPageTextRef } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import {
  OpenAICompatibleProviderGateway, PROMPT_CHECK_REFUSALS, PROVIDER_PAGE_TEXT_UNPLACED, PROVIDER_SENT_FORM_INVALID, PROVIDER_SENT_INPUT_OVER_LIMIT,
  buildFramedPrompt, packetWithPageTexts, type PromptPacket, type ProviderCallRequest, type ProviderRefusedPrompt
} from "@debateai/providers";
import { keepRefusedPrompt } from "../../apps/runner/src/refused-prompt.js";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const PAGE = "Ferries ran at dawn; the timetable says seven.";
const REF = webPageTextRef("aaaaaaaa-1111-4111-8111-000000000001", Buffer.alloc(32, 1));
const TEXTS: ReadonlyMap<string, string> = new Map([[REF, PAGE]]);
const CONTRACT = Object.freeze({ contractId: "test.refused-prompt.v1", instruction: "Read the page and answer the question.",
  answerForm: "Return only JSON {\"answer\": string}." });
const FRAMED = buildFramedPrompt({ contract: CONTRACT, material: [{ name: "question", content: "Is the pier worth it?" },
  { name: "pages", content: JSON.stringify([{ page_id: "p1", text: REF }]) }] });

function harness() {
  const posts: string[] = [];
  const gateway = new OpenAICompatibleProviderGateway({
    endpoint: "http://fixture/v1", model: "fixture/model", maker: "fixture",
    fetchImplementation: async (_url, init) => {
      posts.push(String(init?.body));
      return new Response(JSON.stringify({ id: "call-1", model: "fixture/model", choices: [{ message: { content: "{\"answer\": \"yes\"}" },
        finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } }));
    },
    sleepImplementation: async () => undefined,
    persistRawArtifact: async (artifact) => artifact.artifactId,
    appendLedgerEntry: async () => "ledger:1",
    persistCallPrompt: async () => undefined,
    assertNoOpenWriteTransaction: () => undefined
  });
  const kept: ProviderRefusedPrompt[] = [];
  const request = (extra: Partial<ProviderCallRequest> = {}): ProviderCallRequest => ({
    runId: RUN_ID, subjectItemId: "node:web", callSiteKey: "JUDGE", role: "JUDGE", lane: "served",
    bound: { maxAttempts: 1, tokenCeiling: 64, deadlineMs: 5_000 }, contractHash: "contract:web", providerRef: "provider:web",
    packet: FRAMED.packet, vendorPacketOf: (recorded) => packetWithPageTexts(recorded, TEXTS),
    refusedPromptRecord: { keep: async (refused) => { kept.push(refused); } },
    ...extra
  });
  return { gateway, posts, kept, request };
}

describe("a prompt our own check refused is handed back to keep (0252)", () => {
  it("the frame's door: a packet our frame builder did not build", async () => {
    const run = harness();
    const unframed: PromptPacket = { messages: [{ role: "system", content: "Answer." }, { role: "user", content: "Is the pier worth it?" }] };
    await expect(run.gateway.call(run.request({ packet: unframed }))).rejects.toMatchObject({ code: "PROMPT_FRAME_ABSENT" });
    expect(run.kept).toEqual([{ code: "PROMPT_FRAME_ABSENT", callSiteKey: "JUDGE", packet: unframed }]);
    expect(run.posts).toEqual([]);
  });

  it("the sent form as recorded: a page reference standing outside a material block cannot be placed", async () => {
    const run = harness();
    const misplaced = buildFramedPrompt({ contract: { ...CONTRACT, instruction: `Read ${REF} and answer the question.` },
      material: [{ name: "pages", content: JSON.stringify([{ page_id: "p1", text: REF }]) }] }).packet;
    await expect(run.gateway.call(run.request({ packet: misplaced }))).rejects.toMatchObject({ code: PROVIDER_PAGE_TEXT_UNPLACED });
    expect(run.kept).toEqual([{ code: PROVIDER_PAGE_TEXT_UNPLACED, callSiteKey: "JUDGE", packet: misplaced }]);
    expect(run.posts).toEqual([]);
  });

  it("the sent form as built: a sent form that is not the recorded packet with only its material filled in", async () => {
    const run = harness();
    const altered = (recorded: PromptPacket): PromptPacket => ({ messages: recorded.messages.map((message, index) =>
      index === 0 ? { role: message.role, content: `${message.content}\nAnd one more rule.` } : message) });
    await expect(run.gateway.call(run.request({ vendorPacketOf: altered }))).rejects.toMatchObject({ code: PROVIDER_SENT_FORM_INVALID });
    expect(run.kept).toEqual([{ code: PROVIDER_SENT_FORM_INVALID, callSiteKey: "JUDGE", packet: FRAMED.packet }]);
    expect(run.posts).toEqual([]);
  });

  it("the call's input line: a sent form at or over it", async () => {
    const run = harness();
    await expect(run.gateway.call(run.request({ sentInputTokensBelow: 5 }))).rejects.toMatchObject({ code: PROVIDER_SENT_INPUT_OVER_LIMIT });
    expect(run.kept).toEqual([{ code: PROVIDER_SENT_INPUT_OVER_LIMIT, callSiteKey: "JUDGE", packet: FRAMED.packet }]);
    expect(run.posts).toEqual([]);
  });

  it("a step's own throw inside the sent form is no refusal of ours: nothing is kept, the throw passes on unchanged", async () => {
    const run = harness();
    const wiped = new TypedDomainError("WEB_PAGE_TEXT_WIPED", "the page's text is gone");
    await expect(run.gateway.call(run.request({ vendorPacketOf: () => { throw wiped; } }))).rejects.toBe(wiped);
    const pool = new TypedDomainError("DATABASE_POOL_FAILED", "pool");
    await expect(run.gateway.call(run.request({ vendorPacketOf: () => { throw pool; } }))).rejects.toBe(pool);
    expect(run.kept).toEqual([]);
    expect(PROMPT_CHECK_REFUSALS.has("WEB_PAGE_TEXT_WIPED")).toBe(false);
  });

  it("a record that fails never changes the refusal; a call that passes every check keeps nothing", async () => {
    const run = harness();
    const unframed: PromptPacket = { messages: [{ role: "user", content: "hi" }] };
    await expect(run.gateway.call(run.request({ packet: unframed, refusedPromptRecord: { keep: async () => { throw new Error("store down"); } } })))
      .rejects.toMatchObject({ code: "PROMPT_FRAME_ABSENT" });
    await run.gateway.call(run.request());
    expect(run.kept).toEqual([]);
    expect(run.posts).toHaveLength(1);
  });

  it("the runner's keeper asks for room first: past five it only counts, past 200 it does nothing, never sealing a prompt it would not keep", async () => {
    const asked: string[] = [];
    const pool = (room: string) => ({ query: async (text: string, values?: unknown[]) => {
      asked.push(text);
      if (text.includes("read_refused_prompt_room")) return { rows: [{ room }] };
      if (text.includes("record_refused_prompt")) {
        expect(values?.[4]).toBeNull();
        expect(values?.[5]).toBeNull();
        return { rows: [{ answer: { outcome: "COUNTED", refusal_no: 6, prompt_id: "00000000-0000-4000-8000-000000000006" } }] };
      }
      throw new Error(`test: the keeper must not lease or seal (${text.slice(0, 40)})`);
    } });
    const input = { runId: RUN_ID, callSiteKey: "JUDGE", code: PROVIDER_PAGE_TEXT_UNPLACED, refused: FRAMED.packet, built: null };
    expect(await keepRefusedPrompt(pool("COUNT") as never, input)).toBe("00000000-0000-4000-8000-000000000006");
    expect(asked.map((text) => /identity\.\w+/u.exec(text)?.[0])).toEqual(["identity.read_refused_prompt_room", "identity.record_refused_prompt"]);
    asked.length = 0;
    expect(await keepRefusedPrompt(pool("FULL") as never, input)).toBeNull();
    expect(await keepRefusedPrompt(pool("NOT_LIVE") as never, input)).toBeNull();
    expect(asked.map((text) => /identity\.\w+/u.exec(text)?.[0])).toEqual(["identity.read_refused_prompt_room", "identity.read_refused_prompt_room"]);
  });

  it("the runner's keeper keeps only our checks' refusals: another code never reaches the database", async () => {
    const untouched = { query: async () => { throw new Error("test: the keeper must not ask the database"); } };
    for (const code of ["WEB_PAGE_TEXT_WIPED", "DATABASE_POOL_FAILED", "RUN_CONTENT_LEASE_UNAVAILABLE"]) {
      expect(await keepRefusedPrompt(untouched as never, { runId: RUN_ID, callSiteKey: "JUDGE", code, refused: FRAMED.packet, built: null })).toBeNull();
    }
  });
});
