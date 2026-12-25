// tests/unit/leftover.test.ts
// The end game, stage 2, Task 30 (design 2026-12-22, part 5): ONE THING THE DEBATE LEFT OPEN IS ARGUED by two plain calls. The first AI's
// words and the second's, letter for letter as approved; what each reads; the second is always asked; a reply too long is asked again, never
// cut; what a failure of either call leaves; and the one rule on how many scrutiny rounds are held back. The AIs are stand-ins. Data made up.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { NOTEBOOK_LIMITS } from "@debateai/contract";
import { TypedDomainError, debateRoleFromCallSiteKey, heldScrutinyRoundsOf, replyLanguageCheckFor } from "@debateai/kernel";
import {
  CONTENT_FOLLOW_UP_SENTENCES, ProviderCallFailedError, ProviderContentUnacceptedError, readPromptFrame, type PromptPacket, type ProviderCallRequest,
  type ProviderCallResult, type ProviderGateway
} from "@debateai/providers";
import {
  LEFTOVER_ATTACK_CALL_SITE_PREFIX, LEFTOVER_PROSE, LEFTOVER_REPLY_CALL_SITE_PREFIX, LEFTOVER_SEALED_CONTRACTS, STRICT_FORM_LINE,
  LeftoverReplyReplySchema, argueLeftover, type LeftoverArgued, type LeftoverCall
} from "@debateai/story";
import { engineContractHash, engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";

/* ----------------------------------------------------------------- the approved words, as literals */

// OWNER WORDING — APPROVED 23 Dec 2026: L26 and L27, instruction and form.
const L26 = "Below are a point a debate left open for the answer a person asked for, and what the debate settled around it. Say what the answer should do about this point for this person, and why: where there are two choices, which is better; where something is missing, what belongs there; where there is a fix or an example, what to take from it. Give the exact change it makes to the answer, with its amounts where it has them. If nothing needs to change, say so.";
const L26_FORM = "{ \"change\": string | null, \"why\": non-empty string }\nchange is the part of the answer that changes, as the person should read it after the change, an item with an amount written \"name: amount\"; null when nothing needs to change. why is one or two plain sentences. Each stays under 1,000 characters. Write in the question's language.";
const L27 = "Below are a point a debate left open for the answer a person asked for, what the debate settled around it, and another AI's proposal for it. Say whether the proposal is right for this person. Give the part of the answer it is about as it should now stand, with its amounts where it has them. Say plainly whether you take the proposal, and if not, why.";
const L27_FORM = "{ \"agrees\": true | false, \"answer_now\": non-empty string, \"why\": non-empty string }\nagrees is true only when you take the proposal as it stands, also when it is that nothing needs to change; when you would change any part of it, agrees is false. answer_now is the part of the answer the proposal is about, as the person should now read it, an item with an amount written \"name: amount\"; when nothing changes, it says so in one line. why is one or two plain sentences. Each stays under 1,000 characters. Write in the question's language.";
/** Wording R's own words for what its reader is given (a proposal is not one yet: Ruling 24). */
const R = "an answer given to this person";
/** What each member of both forms holds at most, as their words say it. */
const MEMBER_MAX_CHARS = 1_000;

/* ----------------------------------------------------------------- the run */

const QUESTION = "How do I bake one large panettone at home that stays soft for a week?";
const field = (name: string, content: string) => ({ name, content });
const MATERIAL = [field("question", QUESTION), field("wanted", "A full recipe for one large panettone."), field("open_point", "Butter: 180 g or 200 g"),
  field("settled_so_far", "[\"Flour: 500 g\"]"), field("example", "A baker's page uses 170 g.")];
const ATTACK = { change: "Butter: 170 g", why: "It collapses at 200 g." };
const REPLY = { agrees: true, answer_now: "Butter: 170 g", why: "It holds." };
const copyStop = new TypedDomainError("RUN_CLAIM_LOST", "this copy of the run must stop");
const down = () => new ProviderCallFailedError(new Error("down"), 1, "FAILED", "ledger:down");

let asked: { request: ProviderCallRequest; packets: PromptPacket[] }[] = [];
let logged: { event: string; detail: Record<string, unknown> }[] = [];
afterEach(() => { asked = []; logged = []; });

/** What the AI at each call says: a reply, an error it throws, or a list (the first try's reply, then the next one's). */
type Says = Readonly<{ ATTACK?: unknown; REPLY?: unknown }>;

/** A gateway as the real one behaves here: a refused reply is sent back once with its follow-up, then refused for good. */
function gatewayOf(says: Says): ProviderGateway {
  return { async call(request): Promise<ProviderCallResult> {
    const packets = [request.packet];
    asked.push({ request, packets });
    await request.vendorPacketOf?.(request.packet);
    const said = request.callSiteKey.startsWith(LEFTOVER_ATTACK_CALL_SITE_PREFIX) ? says.ATTACK ?? ATTACK : says.REPLY ?? REPLY;
    for (let attempt = 1; ; attempt += 1) {
      const one: unknown = Array.isArray(said) ? said[Math.min(attempt, said.length) - 1] : said;
      if (one instanceof Error) throw one;
      const content = JSON.stringify(one);
      const read = request.classifyContent!(content, { finishReason: "stop" });
      if (read.parseStatus === "PARSED") {
        return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: "ledger", content, provider: "openai-compatible-http",
          model: `${request.providerRef}/model`, maker: `${request.providerRef} company`, modelVersion: "test" };
      }
      if (attempt === 2) throw new ProviderContentUnacceptedError(attempt, read.parseStatus, read.parseError, "raw:refused", "ledger:refused");
      packets.push(request.buildRepairPacket!({ rawText: content, parseStatus: read.parseStatus, parseError: read.parseError, failureClass: "CONTENT" }));
    }
  } };
}

async function argue(says: Says = {}, over: Partial<LeftoverCall> = {}): Promise<LeftoverArgued | null> {
  asked = [];
  logged = [];
  const provider = gatewayOf(says);
  return await argueLeftover({
    n: 2, runId: "run-1", subjectItemId: "paths-main-answer", contractHash: "hash", attacker: { provider, providerRef: "first" }, replier: { provider, providerRef: "second" },
    material: MATERIAL, closing: [field("reader", "An adult.")], send: (to, request) => to.provider.call(request), guard: async (packet) => packet,
    languageCheck: replyLanguageCheckFor(QUESTION, { code: "en", name: "English" }, LEFTOVER_PROSE),
    randomBytes: (size) => createHash("sha512").update("one seed").digest().subarray(0, size), bound: { maxAttempts: 2, tokenCeiling: 4_000, deadlineMs: 120_000 },
    endsCopy: (error) => error === copyStop, log: (event, detail) => { logged.push({ event, detail }); }, ...over
  });
}

const framesOf = (packet: PromptPacket) => readPromptFrame({ messages: packet.messages });
const fieldsOf = (packet: PromptPacket): string[] => framesOf(packet).fields.map((entry) => entry.name);
const contentOf = (packet: PromptPacket, name: string): string | undefined => framesOf(packet).fields.find((entry) => entry.name === name)?.content;
const [attackContract, replyContract] = LEFTOVER_SEALED_CONTRACTS as readonly [typeof LEFTOVER_SEALED_CONTRACTS[number], typeof LEFTOVER_SEALED_CONTRACTS[number]];

/* ----------------------------------------------------------------- the tests */

describe("the words of the two calls", () => {
  it("are the approved ones, letter for letter", () => {
    expect(LEFTOVER_SEALED_CONTRACTS.map((contract) => contract.contractId)).toEqual(["leftover.attack.v1", "leftover.reply.v1"]);
    expect(attackContract.instruction).toBe(L26);
    expect(attackContract.answerForm).toBe(`${STRICT_FORM_LINE}\n${L26_FORM}`);
    expect(replyContract.instruction).toBe(L27);
    expect(replyContract.answerForm).toBe(`${STRICT_FORM_LINE}\n${L27_FORM}`);
    expect(replyContract.instruction).not.toContain(R);
    for (const contract of LEFTOVER_SEALED_CONTRACTS) expect(contract.answerForm).toContain("Each stays under 1,000 characters.");
    // The forms hold each member to that number: 1,000 signs pass, one more is asked again.
    const members = (length: number) => ({ agrees: true, answer_now: "x".repeat(length), why: "x".repeat(length) });
    expect([MEMBER_MAX_CHARS, MEMBER_MAX_CHARS + 1].map((length) => LeftoverReplyReplySchema.safeParse(members(length)).success)).toEqual([true, false]);
  });

  it("stand in a frozen list of their own, the two of the engine's seal right before the four in which an item may go", () => {
    for (const held of [LEFTOVER_SEALED_CONTRACTS, ...LEFTOVER_SEALED_CONTRACTS]) expect(Object.isFrozen(held)).toBe(true);
    const sealed = new Set(engineSealedContracts().map((contract) => contract.contractId));
    expect(engineSealedContracts().slice(-6, -4)).toEqual(LEFTOVER_SEALED_CONTRACTS);
    expect([sealed.size, engineContractHash()]).toEqual([218, "446db6ac43408c843fabb7a2b91088bd56a9bee329032eab64a5a50118b043d2"]);
  });
});

describe("one leftover is argued", () => {
  it("the reply agrees: both texts, the change and what the answer now says", async () => {
    expect(await argue()).toEqual({ argument: "It collapses at 200 g. — Butter: 170 g", reply: "Butter: 170 g — It holds.", agrees: true,
      change: "Butter: 170 g", answerNow: "Butter: 170 g" });
    expect(logged).toEqual([]);
  });

  it("the first AI would change nothing: the second is asked all the same, and may disagree", async () => {
    const argued = await argue({ ATTACK: { change: null, why: "Both amounts work." }, REPLY: { agrees: false, answer_now: "Butter: 180 g", why: "200 g needs a mixer." } });
    expect(argued).toEqual({ argument: "Both amounts work.", reply: "Butter: 180 g — 200 g needs a mixer.", agrees: false, change: null, answerNow: "Butter: 180 g" });
    expect(asked).toHaveLength(2);
    expect(JSON.parse(contentOf(asked[1]!.request.packet, "proposal")!)).toEqual({ change: null, why: "Both amounts work." });
  });

  it("a blank change says nothing, so it is none", async () => {
    expect(await argue({ ATTACK: { change: " ", why: "Both amounts work." } })).toMatchObject({ argument: "Both amounts work.", change: null });
  });

  it("two plain calls, by their number: role JUDGE, served, no turn in the key, each at its own AI", async () => {
    await argue();
    expect(asked.map(({ request }) => [request.callSiteKey, request.role, request.lane, request.providerRef])).toEqual([
      ["LEFTOVER:ATTACK:2", "JUDGE", "served", "first"], ["LEFTOVER:REPLY:2", "JUDGE", "served", "second"]]);
    expect([LEFTOVER_ATTACK_CALL_SITE_PREFIX, LEFTOVER_REPLY_CALL_SITE_PREFIX].map((prefix) => debateRoleFromCallSiteKey(`${prefix}1`)))
      .toEqual(["SUPPORT_ATTACK", "SUPPORT_ATTACK"]);
    expect(asked.map(({ request }) => framesOf(request.packet).contractId)).toEqual(["leftover.attack.v1", "leftover.reply.v1"]);
  });

  it("both read the same material; the reply also reads the proposal, never as a position under debate", async () => {
    await argue();
    const [attack, reply] = [asked[0]!.request.packet, asked[1]!.request.packet];
    expect(fieldsOf(attack)).toEqual(["question", "wanted", "open_point", "settled_so_far", "example", "reader"]);
    expect(fieldsOf(reply)).toEqual(["question", "wanted", "open_point", "settled_so_far", "example", "proposal", "reader"]);
    expect(contentOf(reply, "open_point")).toBe("Butter: 180 g or 200 g");
    expect(JSON.parse(contentOf(reply, "proposal")!)).toEqual(ATTACK);
  });

  it("the longest texts of both forms fit the notebook", async () => {
    const long = "x".repeat(MEMBER_MAX_CHARS);
    const argued = await argue({ ATTACK: { change: long, why: long }, REPLY: { agrees: false, answer_now: long, why: long } }, { languageCheck: undefined });
    for (const text of [argued!.argument, argued!.reply]) expect(text.length).toBeLessThanOrEqual(NOTEBOOK_LIMITS.argumentMaxChars);
    expect(argued!.change!.length).toBeLessThanOrEqual(NOTEBOOK_LIMITS.otherMaxChars);
  });
});

describe("a reply that may not be taken is asked again", () => {
  const long = `${"The dough needs time. ".repeat(50)}`;
  const reasonAt = (at: number): string | undefined => contentOf(asked[at]!.packets[1]!, "machine_rejection_reason");

  it.each([
    ["the first AI's change", { ATTACK: [{ ...ATTACK, change: long }, ATTACK] }, 0, "change"],
    ["the first AI's why", { ATTACK: [{ ...ATTACK, why: long }, ATTACK] }, 0, "why"],
    ["the second AI's answer_now", { REPLY: [{ ...REPLY, answer_now: long }, REPLY] }, 1, "answer_now"],
    ["the second AI's why", { REPLY: [{ ...REPLY, why: long }, REPLY] }, 1, "why"]
  ] as const)("%s over 1,000 characters: told its limit, never cut", async (_name, says, at, path) => {
    expect(await argue(says)).toMatchObject({ change: "Butter: 170 g", answerNow: "Butter: 170 g" });
    const again = asked[at]!.packets[1]!;
    expect(contentOf(again, "machine_rejection_path")).toBe(path);
    expect(contentOf(again, "machine_rejection_limit")).toBe(`${path}: at most 1000 characters`);
  });

  it("a text that tells how the answer was made, or one in another language, is asked again in the words every such reply is", async () => {
    await argue({ ATTACK: [{ ...ATTACK, why: "The earlier answer had too much butter." }, ATTACK] });
    expect(reasonAt(0)).toBe(CONTENT_FOLLOW_UP_SENTENCES.TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE);
    await argue({ REPLY: [{ ...REPLY, why: "Aluatul nu se ridică bine dacă punem prea mult unt, pentru că devine greu." }, REPLY] });
    expect(reasonAt(1)).toBe(CONTENT_FOLLOW_UP_SENTENCES.TEXT_NOT_IN_QUESTION_LANGUAGE);
  });

  it("a question about an earlier report may be answered about it; the question is the box named `question`, so under another name that is lost", async () => {
    const about = "Is the earlier report on butter in panettone right?";
    const says = { ATTACK: [{ ...ATTACK, why: "The earlier report says 200 g." }, ATTACK], REPLY: [{ ...REPLY, why: "The earlier report is wrong." }, REPLY] };
    const under = async (name: string) => {
      await argue(says, { material: [field(name, about), ...MATERIAL.slice(1)] });
      return asked.map(({ packets }) => packets.length);
    };
    expect(await under("question")).toEqual([1, 1]);
    expect(await under("question_line")).toEqual([2, 2]);
    expect([reasonAt(0), reasonAt(1)]).toEqual(Array.from({ length: 2 }, () => CONTENT_FOLLOW_UP_SENTENCES.TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE));
  });
});

describe("a leftover that was not argued", () => {
  it.each([
    ["the first call fails", { ATTACK: down() }, "ATTACK", "PROVIDER_CALL_FAILED", 1],
    ["the reply's call fails", { REPLY: down() }, "REPLY", "PROVIDER_CALL_FAILED", 2],
    ["a ceiling refuses the reply", { REPLY: new TypedDomainError("CALL_BUDGET_EXHAUSTED", "spent") }, "REPLY", "CALL_BUDGET_EXHAUSTED", 2],
    ["the first AI's form is never kept", { ATTACK: { broken: true } }, "ATTACK", "PROVIDER_CONTENT_UNACCEPTED", 1]
  ] as const)("%s: null, with its number, step and reason logged", async (_name, says, step, reason, calls) => {
    expect(await argue(says)).toBeNull();
    expect(asked).toHaveLength(calls);
    expect(logged).toEqual([{ event: "LEFTOVER_NOT_ARGUED", detail: { runId: "run-1", n: 2, step, reason } }]);
  });

  it("a log that throws costs nothing", async () => {
    expect(await argue({ ATTACK: down() }, { log: () => { throw new Error("no sink"); } })).toBeNull();
  });

  it("a stop that ends this copy of the run leaves as it came, from either call", async () => {
    for (const says of [{ ATTACK: copyStop }, { REPLY: copyStop }]) await expect(argue(says)).rejects.toBe(copyStop);
    expect(logged).toEqual([]);
  });
});

describe("the scrutiny rounds held back for leftovers", () => {
  it("half of them, rounded up", () => {
    expect([0, 1, 2, 3].map(heldScrutinyRoundsOf)).toEqual([0, 1, 1, 2]);
  });
});
