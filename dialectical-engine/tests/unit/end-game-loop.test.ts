// tests/unit/end-game-loop.test.ts
// The end game, stage 1, Task 7 (design 2026-12-22, parts 6 and 7): THE WRITING LOOP. One writer, code's checks, a checker, the attackers,
// at most one repair by the same writer, and on paid plans a second reading: which calls are asked, in which order and never more; what each
// call reads; what a reply is refused for, and with which sentence; what stands at the end; and what a failure at each step leaves. The
// instructions are stand-ins (the real ones are Task 8's) and so are the AIs. Data made up.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { END_GAME_LIMITS, endGamePlainFits } from "@debateai/contract";
import { TypedDomainError, replyLanguageCheckFor } from "@debateai/kernel";
import {
  CONTENT_FOLLOW_UP_SENTENCES, ProviderCallFailedError, ProviderContentUnacceptedError, contentRepairsOf, readPromptFrame, type PromptContract, type PromptPacket,
  type ProviderCallRequest, type ProviderCallResult, type ProviderGateway
} from "@debateai/providers";
import {
  END_GAME_FINDING_FIELDS, END_GAME_PROSE, EndGameAttackReplySchema, EndGameCheckReplySchema, EndGameRepairAfterDigReplySchema,
  EndGameRepairReplySchema, EndGameWriteAfterDigReplySchema, EndGameWriteReplySchema, endGameOrdinaryRefWordsOf, writeEndGame, type EndGameCall,
  type EndGameDraft, type EndGameFinding, type EndGameWritten, type StoryBackupCandidate, type StoryRoleMaker
} from "@debateai/story";

const QUESTION = "How do I bake one large panettone at home that stays soft for a week?";
const contract = (step: string): PromptContract => ({ contractId: `t.${step}`, instruction: `Stand-in instruction: ${step}.`, answerForm: `Stand-in form: ${step}.` });
const CONTRACTS = { write: contract("write"), check: contract("check"), attack: contract("attack"), repair: contract("repair") };

/* ----------------------------------------------------------------- what the stand-in AIs reply */

const line = (text: string, over: Record<string, unknown> = {}) => ({ text, state: "settled", other: null, why: null, rests_on: ["N2"], ...over });
const ANSWER = {
  title: "One large panettone",
  parts: [{ heading: "Dough", lines: [line("Butter: 180 g"), line("Sugar: 120 g", { state: "still_open", other: "150 g", why: "The two paths gave different amounts." }),
    line("Rest it overnight in the fridge", { state: "not_argued", rests_on: [] })] }],
  choices: [{ choice: "A cold rise", why: "It keeps the crumb soft for longer.", rests_on: ["A1"] }],
  entries: [{ entry: "N1", used: true, why: null }, { entry: "N2", used: true, why: null }, { entry: "N3", used: false, why: "It is meant for a small tin." }],
  why_this_version: "It stays soft the longest.", stands_against: "", what_next: "Buy strong flour first."
};
const withLine = (over: Record<string, unknown>) => ({ ...ANSWER, parts: [{ heading: "Dough", lines: [line("Butter: 180 g", over)] }] });
const REPAIRED = { ...ANSWER, title: "One large panettone, repaired", checking_changed: "The oven temperature was added." };
const DIG_PARTS = { moved: "The butter went down to 180 g.", settled: "Less butter keeps the crumb standing.",
  still_open: { text: "Whether honey helps as well.", would_settle: "Two loaves baked side by side." } };
const NO_GAPS = { gaps: [] };
const GAP = { gap: "The oven temperature is missing.", entry: "N3", line: "L2", change: "Add a line: bake at 170 degrees." };
const attackersWhy = "A thin tin burns the base before the middle is baked.";
const ATTACK = { found: "The base will burn.", why: attackersWhy, fix: "Put a tray under the tin after 20 minutes.", line: "L3" };
const NOTHING = { found: null, why: null, fix: null, line: null };
const gap: EndGameFinding = { by: "CODE", line: null, entry: "N3", found: "A stand-in for code's sentence.", why: null, change: null };

/* ----------------------------------------------------------------- the run */

const down = () => new ProviderCallFailedError(new Error("down"), 1, "FAILED", "ledger:down");
const copyStop = new TypedDomainError("RUN_CLAIM_LOST", "this copy of the run must stop");
/** A reply, or a function of the call that gives one (or throws); a list: the first try's reply, the next one's, the last for every later one. */
type Script = unknown;
type Options = Readonly<{
  gaps?: readonly EndGameFinding[]; gapsAfterRepair?: readonly EndGameFinding[];
  check?: "none" | "gap" | "stops the copy"; checkAgain?: "none" | "gap"; attack?: "none" | "finds" | "fails" | "finds, the first is down";
  repair?: "ok" | "fails" | "down"; repairStillBad?: boolean; attackers?: number; secondReading?: boolean; afterDig?: boolean;
  writer?: "ok" | "down" | "stops the copy" | "spent"; backup?: "ok" | "down"; checker?: "ok" | "down"; checkerBackup?: "ok" | "down";
  /** The replies at one key, in the place of what the options above say. */
  replies?: Readonly<Record<string, Script>>;
  /** What the caller's `updateFields` gives; absent: no such hook. */
  updateFields?: EndGameCall["updateFields"];
  over?: Partial<EndGameCall>;
}>;

let asked: { request: ProviderCallRequest; packets: PromptPacket[] }[] = [];
/** What `attackersFor` was asked with, each time. */
let namedFor: { writerRef: string; failedRefs: readonly string[] }[] = [];
let logged: { event: string; detail: Record<string, unknown> }[] = [];
afterEach(() => { asked = []; logged = []; namedFor = []; });

/** The answer as another AI reads it: numbered lines, as the caller's `textOf` gives them. */
const textOf = (draft: EndGameDraft): string => [draft.title, ...draft.parts.flatMap((part) => part.lines).map((item, at) => `L${String(at + 1)} ${item.text}`)].join("\n");
const LANGUAGE = replyLanguageCheckFor(QUESTION, { code: "en", name: "English" }, END_GAME_PROSE);

function scriptOf(options: Options): (key: string, ref: string) => Script {
  const parts = options.afterDig === true ? DIG_PARTS : {};
  const fail = (error: unknown) => () => { throw error; };
  return (key, ref) => {
    const own = options.replies?.[key];
    if (own !== undefined) return own;
    const step = key.replace(/ BACKUP$/u, "");
    if (step === "WRITE") {
      const state = ref === "writer" ? options.writer ?? "ok" : options.backup ?? "ok";
      return state === "ok" ? { ...ANSWER, ...parts } : state === "stops the copy" ? fail(copyStop)
        : state === "spent" ? fail(new TypedDomainError("CALL_BUDGET_EXHAUSTED", "spent")) : fail(down());
    }
    if (step === "REPAIR") return options.repair === "fails" ? { broken: true } : options.repair === "down" ? fail(down()) : { ...REPAIRED, ...parts };
    if (step === "CHECK" || step === "CHECK_AGAIN") {
      if ((ref === "checker" ? options.checker : options.checkerBackup) === "down") return fail(down());
      if (options.check === "stops the copy") return fail(copyStop);
      const says = step === "CHECK_AGAIN" ? options.checkAgain ?? (options.repairStillBad === true ? "gap" : "none") : options.check ?? "none";
      return says === "gap" ? { gaps: [GAP] } : NO_GAPS;
    }
    if (options.attack === "fails") return { broken: true };
    if (options.attack === "finds, the first is down") return key === "ATTACK 1" ? fail(down()) : ATTACK;
    return options.attack === "finds" ? ATTACK : NOTHING;
  };
}

/** A gateway as the real one behaves for this loop: a refused reply is sent back once with its follow-up, then refused for good. */
function gatewayOf(script: ReturnType<typeof scriptOf>): ProviderGateway {
  return { async call(request): Promise<ProviderCallResult> {
    const packets = [request.packet];
    asked.push({ request, packets });
    await request.vendorPacketOf?.(request.packet);
    const said = script(request.callSiteKey, request.providerRef);
    for (let attempt = 1; ; attempt += 1) {
      const one: unknown = Array.isArray(said) ? said[Math.min(attempt, said.length) - 1] : said;
      const content = JSON.stringify(typeof one === "function" ? (one as () => unknown)() : one);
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

const field = (name: string, content: string) => ({ name, content });
const SHARED = [field("question", QUESTION), field("wanted", "A full recipe for one large panettone."), field("notebook", "[{\"ref\":\"N1\"},{\"ref\":\"N2\"},{\"ref\":\"N3\"}]")];

async function run(options: Options = {}): Promise<EndGameWritten> {
  asked = [];
  logged = [];
  namedFor = [];
  const provider = gatewayOf(scriptOf(options));
  const maker = (providerRef: string): StoryRoleMaker => ({ provider, providerRef });
  const member = (providerRef: string): StoryBackupCandidate => ({ ...maker(providerRef), maker: `${providerRef} company` });
  let codeRead = 0;
  return await writeEndGame({
    runId: "run-1", subjectItemId: "paths-main-answer", contractHash: "hash", lane: "served", contracts: CONTRACTS,
    keyOf: (step, backup) => (backup ? `${step} BACKUP` : step), attackKeyOf: (n) => `ATTACK ${String(n)}`,
    writer: maker("writer"), checker: maker("checker"),
    writerBackups: { candidates: options.backup === undefined ? [] : [member("backup")], makers: [member("writer"), member("checker"), member("backup")] },
    checkerBackups: { candidates: options.checkerBackup === undefined ? [] : [member("second checker")], makers: [member("writer"), member("checker"), member("second checker")] },
    attackersFor: (writerRef, failedRefs) => {
      namedFor.push({ writerRef, failedRefs });
      return Array.from({ length: options.attackers ?? (options.attack === undefined ? 0 : 1) }, (_, at) => ({ n: at + 1, seat: maker(`attacker ${String(at + 1)}`) }));
    },
    ...(options.updateFields === undefined ? {} : { updateFields: options.updateFields }),
    secondReading: options.secondReading ?? false, afterDig: options.afterDig ?? false,
    material: { shared: SHARED, closing: [field("reader", "An adult.")], refs: new Set(["N1", "N2", "N3", "A1", "P4"]), questionLine: QUESTION },
    codeGaps: () => { codeRead += 1; return codeRead === 1 ? options.gaps ?? [] : options.gapsAfterRepair ?? (options.repairStillBad === true ? [gap] : []); },
    fits: (draft) => draft.title.length + draft.parts.flatMap((part) => part.lines).reduce((sum, item) => sum + item.text.length, 0) <= 1_000,
    textOf, send: (to, request) => to.provider.call(request), guard: async (packet) => packet, languageCheck: LANGUAGE,
    randomBytes: (size) => createHash("sha512").update("one seed").digest().subarray(0, size),
    writerBound: { maxAttempts: 3, tokenCeiling: 16_000, deadlineMs: 300_000 }, checkerBound: { maxAttempts: 2, tokenCeiling: 4_000, deadlineMs: 120_000 },
    endsCopy: (error) => error === copyStop, log: (event, detail) => { logged.push({ event, detail }); }, ...options.over
  });
}

/** The keys the last run asked, in order. */
const keysOf = (_written: EndGameWritten): string[] => asked.map(({ request }) => request.callSiteKey);
const callAt = (key: string) => asked.find(({ request }) => request.callSiteKey === key)!;
const framesOf = (packet: PromptPacket) => readPromptFrame({ messages: packet.messages });
const fieldsOf = (key: string): string[] => framesOf(callAt(key).request.packet).fields.map((entry) => entry.name);
const fieldOf = (key: string, name: string): string => framesOf(callAt(key).request.packet).fields.find((entry) => entry.name === name)!.content;
const reasonAt = (key: string): string | undefined => {
  const again = callAt(key).packets[1];
  return again === undefined ? undefined : framesOf(again).fields.find((entry) => entry.name === "machine_rejection_reason")?.content;
};
/** What the call's own reader says is wrong with a reply. */
const refusal = (request: ProviderCallRequest, reply: unknown): string => {
  const read = request.classifyContent!(JSON.stringify(reply), { finishReason: "stop" });
  if (read.parseStatus === "PARSED") throw new Error("not refused");
  return read.parseError;
};
/** The sentence the writer is asked again with after `firstReply`; its second reply is a good one. */
async function followUpAfter(input: Readonly<{ firstReply: unknown }>, options: Options = {}): Promise<string | undefined> {
  const good = options.afterDig === true ? { ...ANSWER, ...DIG_PARTS } : ANSWER;
  expect(await run({ ...options, replies: { WRITE: [input.firstReply, good] } })).toMatchObject({ outcome: "WRITTEN" });
  return reasonAt("WRITE");
}
/** Where the follow-up at `key` says the reply is wrong, and the limit it states there. */
const placeAt = (key: string): readonly (string | undefined)[] => ["machine_rejection_path", "machine_rejection_limit"]
  .map((name) => framesOf(callAt(key).packets[1]!).fields.find((entry) => entry.name === name)?.content);
/** What code mended in the reply taken at `key`, as the log names it; undefined when it was taken as it came. */
const mendedAt = (key: string): unknown => logged.find(({ event, detail }) => event === "END_GAME_REPLY_MENDED" && detail.callSiteKey === key)?.detail.repairs;
/** The one draft line of a first reply that needed no follow-up. */
const lineTaken = async (firstReply: unknown) => {
  const taken = written(await run({ replies: { WRITE: firstReply } })).draft;
  expect(callAt("WRITE").packets).toHaveLength(1);
  return taken.parts[0]!.lines[0]!;
};
const written = (result: EndGameWritten) => {
  if (result.outcome !== "WRITTEN") throw new Error(`not written: ${result.failureCode} ${result.cause}`);
  return result;
};
const firstDraft: EndGameDraft = { ...ANSWER, checking_changed: null, parts: [{ heading: "Dough", lines: [
  { text: "Butter: 180 g", state: "SETTLED", other: null, why: null, rests_on: ["N2"] },
  { text: "Sugar: 120 g", state: "STILL_OPEN", other: "150 g", why: "The two paths gave different amounts.", rests_on: ["N2"] },
  { text: "Rest it overnight in the fridge", state: "NOT_ARGUED", other: null, why: null, rests_on: [] }] }] };

/* ----------------------------------------------------------------- the tests */

describe("which calls are asked, and in which order", () => {
  it("nothing found: the writer, the checker and the attackers, and no repair", async () => {
    expect(keysOf(await run({ gaps: [], check: "none", attackers: 2 }))).toEqual(["WRITE", "CHECK", "ATTACK 1", "ATTACK 2"]);
    expect(await run({ attackers: 2, secondReading: true })).toMatchObject({ outcome: "WRITTEN", standing: [], repaired: false, checked: true, attempt: 1 });
    expect(asked).toHaveLength(4);
  });

  it("anything found, by code, the checker or an attacker: one repair, then the second reading where the plan has it", async () => {
    expect(keysOf(await run({ check: "gap", attackers: 2, secondReading: true }))).toEqual(["WRITE", "CHECK", "ATTACK 1", "ATTACK 2", "REPAIR", "CHECK_AGAIN"]);
    expect(keysOf(await run({ check: "none", attack: "finds", attackers: 2, secondReading: true })).at(-1)).toBe("CHECK_AGAIN");
    expect(keysOf(await run({ gaps: [gap], check: "none", attackers: 0, secondReading: false }))).toEqual(["WRITE", "CHECK", "REPAIR"]);
  });

  it("the most calls each plan can make, with everything found at every step: never a second repair, never a second round of attacks", async () => {
    const worst = { gaps: [gap], check: "gap", attack: "finds", repairStillBad: true } as const;
    const most = async (attackers: number, secondReading: boolean) => keysOf(await run({ ...worst, attackers, secondReading }));
    expect(await most(0, false)).toEqual(["WRITE", "CHECK", "REPAIR"]);
    expect(await most(2, true)).toEqual(["WRITE", "CHECK", "ATTACK 1", "ATTACK 2", "REPAIR", "CHECK_AGAIN"]);
    expect(await most(3, true)).toEqual(["WRITE", "CHECK", "ATTACK 1", "ATTACK 2", "ATTACK 3", "REPAIR", "CHECK_AGAIN"]);
    // After a dig on a paid plan: no attackers.
    expect(await most(0, true)).toEqual(["WRITE", "CHECK", "REPAIR", "CHECK_AGAIN"]);
    expect(keysOf(await run({ check: "gap", repairStillBad: true, secondReading: true })).filter((key) => key === "REPAIR")).toHaveLength(1);
  });

  it("a repair that failed is never read again and never asked of another AI", async () => {
    for (const repair of ["fails", "down"] as const) {
      expect(keysOf(await run({ gaps: [gap], repair, backup: "ok", secondReading: true }))).toEqual(["WRITE", "CHECK", "REPAIR"]);
    }
  });

  it("each call carries its role, its bound, its lane and its contract", async () => {
    await run({ check: "gap", attackers: 1, secondReading: true, over: { lane: "story" } });
    expect(asked.map(({ request }) => [request.callSiteKey, request.role, request.bound.tokenCeiling, framesOf(request.packet).contractId])).toEqual([
      ["WRITE", "SYNTHESIZER", 16_000, "t.write"], ["CHECK", "EVALUATOR", 4_000, "t.check"], ["ATTACK 1", "EVALUATOR", 4_000, "t.attack"],
      ["REPAIR", "SYNTHESIZER", 16_000, "t.repair"], ["CHECK_AGAIN", "EVALUATOR", 4_000, "t.check"]]);
    for (const { request } of asked) {
      expect(request).toMatchObject({ runId: "run-1", subjectItemId: "paths-main-answer", contractHash: "hash", lane: "story", sharedFirstFieldCount: SHARED.length });
    }
  });
});

describe("who attacks", () => {
  it("is asked once, when it is known who wrote and who failed, and exactly the seats named are asked", async () => {
    const seat = (n: number, providerRef: string) => ({ n, seat: { provider: gatewayOf(() => NOTHING), providerRef } });
    const names: { writerRef: string; failedRefs: readonly string[]; asked: number }[] = [];
    const attackersFor = (writerRef: string, failedRefs: readonly string[]) => {
      names.push({ writerRef, failedRefs, asked: asked.length });
      return [seat(1, "third"), seat(3, "fourth")];
    };
    await run({ writer: "down", backup: "ok", secondReading: true, gaps: [gap], over: { attackersFor } });
    // After the first check (three calls: two writings and the check), and never again after the repair.
    expect(names).toEqual([{ writerRef: "backup", failedRefs: ["writer"], asked: 3 }]);
    expect(asked.filter(({ request }) => request.callSiteKey.startsWith("ATTACK")).map(({ request }) => [request.callSiteKey, request.providerRef]))
      .toEqual([["ATTACK 1", "third"], ["ATTACK 3", "fourth"]]);
  });

  it("the checkers that failed are named too, the planned one included; nobody failed: nobody named", async () => {
    await run({ checker: "down", checkerBackup: "down" });
    expect(namedFor).toEqual([{ writerRef: "writer", failedRefs: ["checker", "second checker"] }]);
    await run();
    expect(namedFor).toEqual([{ writerRef: "writer", failedRefs: [] }]);
    await run({ writer: "down" });
    expect(namedFor).toEqual([]);
  });

  it("no seat named: no attack; a seat named twice is asked once", async () => {
    expect(await run({ backup: "ok", writer: "down", attackers: 0 })).toMatchObject({ attacked: 0 });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "WRITE BACKUP", "CHECK"]);
    const twice = { n: 1, seat: { provider: gatewayOf(() => NOTHING), providerRef: "third" } };
    expect(await run({ over: { attackersFor: () => [twice, twice] } })).toMatchObject({ attacked: 1 });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "CHECK", "ATTACK 1"]);
  });

  it("a caller's function that throws costs no answer: nobody attacks, a code in the log and no text", async () => {
    const attackersFor = () => { throw new Error("Butter: 180 g broke it"); };
    expect(await run({ check: "gap", secondReading: true, over: { attackersFor } })).toMatchObject({ outcome: "WRITTEN", attacked: 0, checked: true, repaired: true, secondReading: "RAN" });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "CHECK", "REPAIR", "CHECK_AGAIN"]);
    expect(logged.find(({ event }) => event === "END_GAME_ATTACKERS_FAILED")?.detail).toEqual({ runId: "run-1", reason: "Error" });
    expect(JSON.stringify(logged)).not.toContain("Butter");
    // A stop that ends this copy of the run still leaves as it came.
    const stop = new Error("this copy ends");
    await expect(run({ over: { attackersFor: () => { throw stop; }, endsCopy: (error) => error === stop } })).rejects.toBe(stop);
  });

  it("none of them answered: the caller names one more, told which seats were lost and why; what it finds counts like any attack", async () => {
    const told: unknown[] = [];
    const lastAttacker: EndGameCall["lastAttacker"] = (writerRef, lost) => {
      told.push([writerRef, lost.map(({ n, providerRef, error }) => [n, providerRef, error instanceof Error])]);
      return { n: 3, seat: { provider: gatewayOf(() => ATTACK), providerRef: writerRef } };
    };
    expect(await run({ attack: "fails", attackers: 2, secondReading: true, over: { lastAttacker } })).toMatchObject({ attacked: 1, repaired: true });
    expect(told).toEqual([["writer", [[1, "attacker 1", true], [2, "attacker 2", true]]]]);
    expect(asked.map(({ request }) => [request.callSiteKey, request.providerRef]).slice(2)).toEqual([["ATTACK 1", "attacker 1"], ["ATTACK 2", "attacker 2"],
      ["ATTACK 3", "writer"], ["REPAIR", "writer"], ["CHECK_AGAIN", "checker"]]);
    // Nobody was named at all: it is asked too. Its own failure ends there.
    expect(await run({ attackers: 0, over: { lastAttacker: () => ({ n: 1, seat: { provider: gatewayOf(() => () => { throw down(); }), providerRef: "writer" } }) } }))
      .toMatchObject({ outcome: "WRITTEN", attacked: 0 });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "CHECK", "ATTACK 1"]);
  });

  it("one of them answered, even with nothing found: nobody more is asked; a caller that names nobody or throws costs no answer", async () => {
    const never = () => { throw new Error("asked"); };
    expect(await run({ attack: "finds, the first is down", attackers: 2, over: { lastAttacker: never } })).toMatchObject({ attacked: 1 });
    expect(await run({ attackers: 1, attack: "none", over: { lastAttacker: never } })).toMatchObject({ attacked: 1 });
    expect(logged.some(({ event }) => event === "END_GAME_ATTACKERS_FAILED")).toBe(false);
    expect(await run({ attack: "fails", over: { lastAttacker: () => null } })).toMatchObject({ outcome: "WRITTEN", attacked: 0 });
    expect(await run({ attack: "fails", over: { lastAttacker: never } })).toMatchObject({ outcome: "WRITTEN", attacked: 0 });
    expect(logged.some(({ event }) => event === "END_GAME_ATTACKERS_FAILED")).toBe(true);
    const stop = new Error("this copy ends");
    await expect(run({ attack: "fails", over: { lastAttacker: () => { throw stop; }, endsCopy: (error) => error === stop } })).rejects.toBe(stop);
  });

  it("the attackers that answered are counted, one that found nothing included, one that failed not", async () => {
    const fail = () => { throw down(); };
    expect(await run({ attackers: 2, replies: { "ATTACK 1": fail } })).toMatchObject({ attacked: 1, standing: [], repaired: false });
    expect(logged.find(({ event }) => event === "END_GAME_FOUND")?.detail).toMatchObject({ attackers: 0, attacked: 1 });
    expect(await run({ attackers: 3, attack: "finds", secondReading: true })).toMatchObject({ attacked: 3, repaired: true });
    expect(await run({ attackers: 2, attack: "fails" })).toMatchObject({ attacked: 0 });
  });
});

describe("a mark the writer copied from its own answer", () => {
  const counts = () => { const { marks_removed, marks_inside } = logged.find(({ event }) => event === "END_GAME_WRITTEN")!.detail; return [marks_removed, marks_inside]; };
  const repairedWith = (text: string, over: Record<string, unknown> = {}) => ({ ...REPAIRED, parts: [{ heading: "Dough", lines: [line(text, over)] }] });

  it.each([
    ["not argued in this debate", { state: "not_argued", rests_on: [] }],
    ["still open: The paths differ.", { state: "still_open", why: "The paths differ." }],
    ["still open: The paths differ; the other option: 150 g", { state: "still_open", why: "The paths differ", other: "150 g" }]
  ])("[%s] at the end of a line is removed, in a first writing and in a repair", async (mark, over) => {
    const text = `Butter: 180 g [${mark}]`;
    expect(written(await run({ replies: { WRITE: withLine({ ...over, text }) } })).draft.parts[0]!.lines[0]!.text).toBe("Butter: 180 g");
    expect(counts()).toEqual([1, 0]);
    const kept = written(await run({ check: "gap", replies: { REPAIR: repairedWith(text, over) } }));
    expect(kept.draft.parts[0]!.lines[0]).toMatchObject({ text: "Butter: 180 g", state: String(over.state).toUpperCase() });
    expect(counts()).toEqual([1, 0]);
  });

  it("a real ending in brackets stays; a mark inside a text, or in a title or a heading, stays and is counted, and no text is logged", async () => {
    expect(written(await run({ replies: { WRITE: withLine({ text: "Butter: 180 g [cold]" }) } })).draft.parts[0]!.lines[0]!.text).toBe("Butter: 180 g [cold]");
    expect(counts()).toEqual([0, 0]);
    const mark = "[not argued in this debate]";
    const marked = { ...ANSWER, title: `One large panettone ${mark}`, parts: [{ heading: `Dough ${mark}`, lines: [line(`Butter ${mark}: 180 g`), line(`Eggs: 3 ${mark}`)] }] };
    const { draft } = written(await run({ replies: { WRITE: marked } }));
    expect([draft.title, draft.parts[0]!.heading, ...draft.parts[0]!.lines.map((one) => one.text)])
      .toEqual([marked.title, `Dough ${mark}`, `Butter ${mark}: 180 g`, "Eggs: 3"]);
    expect(counts()).toEqual([1, 3]);
    expect(JSON.stringify(logged)).not.toMatch(/Butter|Dough|argued/u);
  });

  it("the limits see the text without it; a line that is nothing but a mark is refused at its place", async () => {
    const long = `${"x".repeat(END_GAME_LIMITS.lineMaxChars)} [not argued in this debate]`;
    const read: string[] = [];
    const fits = (draft: EndGameDraft) => { read.push(draft.parts[0]!.lines[0]!.text); return true; };
    expect(written(await run({ replies: { WRITE: withLine({ text: long }) }, over: { fits } })).draft.parts[0]!.lines[0]!.text).toHaveLength(END_GAME_LIMITS.lineMaxChars);
    expect(read.every((text) => text === "x".repeat(END_GAME_LIMITS.lineMaxChars))).toBe(true);
    expect(await followUpAfter({ firstReply: withLine({ text: "[not argued in this debate]" }) })).toBe(CONTENT_FOLLOW_UP_SENTENCES.SCHEMA_FAILED);
    expect(placeAt("WRITE")).toEqual(["parts.0.lines.0.text", "parts.0.lines.0.text: at least 1 character"]);
  });
});

describe("what each call reads", () => {
  it("the shared fields first and the closing ones last, with the answer, and for the repair what was found, between them", async () => {
    await run({ check: "gap", attack: "finds", attackers: 2, secondReading: true });
    const shared = SHARED.map((entry) => entry.name);
    expect(fieldsOf("WRITE")).toEqual([...shared, "reader"]);
    expect(fieldsOf("ATTACK 1")).toEqual(expect.arrayContaining(["question", "wanted", "notebook", "candidate_answer"]));
    for (const key of ["CHECK", "ATTACK 1", "ATTACK 2", "CHECK_AGAIN"]) expect(fieldsOf(key)).toEqual([...shared, "candidate_answer", "reader"]);
    expect(fieldsOf("REPAIR")).toEqual([...shared, "your_answer", "findings", "reader"]);
  });

  it("the checker and the attackers read the same answer, and no attacker reads what another AI found", async () => {
    await run({ check: "gap", attack: "finds", attackers: 2, secondReading: true });
    for (const key of ["CHECK", "ATTACK 1", "ATTACK 2"]) expect(fieldOf(key, "candidate_answer")).toBe(textOf(firstDraft));
    for (const key of ["ATTACK 1", "ATTACK 2"]) {
      expect(JSON.stringify(callAt(key).request.packet)).not.toContain(GAP.gap);
      expect(JSON.stringify(callAt(key).request.packet)).not.toContain(attackersWhy);
    }
    expect(fieldOf("CHECK_AGAIN", "candidate_answer")).toContain(REPAIRED.title);
  });

  it("the repair reads the answer it wrote and every finding, code's first, under the approved names", async () => {
    await run({ gaps: [gap], check: "gap", attack: "finds", attackers: 2 });
    expect(fieldOf("REPAIR", "findings")).toContain(attackersWhy);
    expect(fieldOf("REPAIR", "your_answer")).toBe(textOf(firstDraft));
    expect(END_GAME_FINDING_FIELDS).toEqual(["line", "entry", "found", "why", "change"]);
    const attacked = { line: "L3", entry: null, found: ATTACK.found, why: ATTACK.why, change: ATTACK.fix };
    expect(JSON.parse(fieldOf("REPAIR", "findings"))).toEqual([
      { line: null, entry: "N3", found: gap.found, why: null, change: null },
      { line: "L2", entry: "N3", found: GAP.gap, why: null, change: GAP.change }, attacked, attacked]);
  });

  it("a material that holds the seeded fence takes a fresh one, and the call is still made", async () => {
    const seeded = framesOf((await run(), callAt("WRITE").request.packet)).fence;
    expect(await run({ over: { material: { shared: [...SHARED, field("pages", seeded)], closing: [], refs: new Set(["N1", "N2", "N3", "A1"]), questionLine: QUESTION } } }))
      .toMatchObject({ outcome: "WRITTEN" });
    expect(framesOf(callAt("WRITE").request.packet).fence).not.toBe(seeded);
  });
});

describe("what stands at the end", () => {
  it("without a successful repair, every finding stands on the first draft", async () => {
    expect((written(await run({ check: "gap", repair: "fails" }))).standing).toHaveLength(1);
    expect((written(await run({ attack: "finds", repair: "fails" }))).standing[0]).toMatchObject({ by: "ATTACK", why: attackersWhy });
    const kept = written(await run({ gaps: [gap], check: "gap", attack: "finds", repair: "down" }));
    expect(kept.standing.map((finding) => finding.by)).toEqual(["CODE", "CHECK", "ATTACK"]);
    expect(kept).toMatchObject({ draft: firstDraft, repaired: false, writerArtifactRef: "raw:WRITE", attempt: 1 });
  });

  it("after a repair, only what code and the second reading find on the repaired answer stands", async () => {
    const clean = written(await run({ gaps: [gap], check: "gap", attack: "finds", secondReading: true }));
    expect(clean).toMatchObject({ standing: [], repaired: true, checked: true, writerArtifactRef: "raw:REPAIR", attempt: 2,
      checkerArtifactRefs: ["raw:CHECK", "raw:CHECK_AGAIN"] });
    expect(clean.draft).toMatchObject({ title: REPAIRED.title, checking_changed: REPAIRED.checking_changed });
    const bad = written(await run({ check: "gap", repairStillBad: true, secondReading: true }));
    expect(bad.standing).toEqual([gap, { by: "CHECK", line: "L2", entry: "N3", found: GAP.gap, why: null, change: GAP.change }]);
    // Free: code's checks alone after the repair.
    expect(written(await run({ check: "gap", repairStillBad: true })).standing).toEqual([gap]);
  });

  it("the reply's states are the contract's, and the first draft has nothing that checking changed", async () => {
    expect(written(await run()).draft).toEqual(firstDraft);
  });
});

describe("when an AI cannot be had", () => {
  it("a backup writer writes, and repairs what it wrote, at the backups' keys", async () => {
    expect(await run({ writer: "down", backup: "ok" })).toMatchObject({ outcome: "WRITTEN", writerLineage: { provider_ref: "backup" }, attempt: 3 });
    expect(await run({ writer: "down", backup: "ok", check: "gap" })).toMatchObject({ repaired: true, attempt: 4, writerLineage: { provider_ref: "backup" } });
    expect(asked.map(({ request }) => [request.callSiteKey, request.providerRef])).toEqual([
      ["WRITE", "writer"], ["WRITE BACKUP", "backup"], ["CHECK", "checker"], ["REPAIR BACKUP", "backup"]]);
  });

  it("a writer whose tries an earlier copy spent goes to its backup too", async () => {
    expect(await run({ writer: "spent", backup: "ok" })).toMatchObject({ outcome: "WRITTEN", writerLineage: { provider_ref: "backup" } });
  });

  it("no writer at all: failed, with a code and a cause, and nothing else is asked", async () => {
    expect(await run({ writer: "down", backup: "down" })).toEqual({ outcome: "FAILED", failureCode: "STORY_TRANSPORT_DEATH", cause: "PROVIDER_CALL_FAILED" });
    expect(asked).toHaveLength(2);
    expect(await run({ replies: { WRITE: { broken: true } } })).toMatchObject({ outcome: "FAILED", failureCode: "STORY_WRITE_REJECTED" });
  });

  it("at most two backups are asked for one answer and for one check, however many are handed in", async () => {
    const provider = gatewayOf(() => () => { throw down(); });
    const many = { candidates: ["b1", "b2", "b3", "b4"].map((ref) => ({ provider, providerRef: ref, maker: `${ref} company` })) };
    await run({ writer: "down", over: { writerBackups: many } });
    expect(asked.map(({ request }) => request.providerRef)).toEqual(["writer", "b1", "b2"]);
    await run({ checker: "down", over: { checkerBackups: many } });
    expect(asked.map(({ request }) => request.providerRef)).toEqual(["writer", "checker", "b1", "b2"]);
  });

  it("a one-company debate's list is asked to its end, whatever their company: the writer's own model checks when nobody before it could", async () => {
    const down1 = () => { throw down(); };
    const asks = (ref: string, ok: boolean): StoryBackupCandidate => ({ provider: gatewayOf(() => ok ? NO_GAPS : down1), providerRef: ref, maker: "one company" });
    const listOf = (...candidates: readonly StoryBackupCandidate[]) => ({ candidates, sameCompany: true as const });
    for (const list of [listOf(asks("writer", true)), listOf(asks("second", false), asks("third", false), asks("writer", true))]) {
      expect(await run({ checker: "down", gaps: [gap], secondReading: true, over: { checkerBackups: list } }))
        .toMatchObject({ checked: true, repaired: true, secondReading: "RAN", checkerLineage: { provider_ref: "writer" } });
      const checks = asked.map(({ request }) => request).filter((request) => request.callSiteKey.startsWith("CHECK"));
      // Each is asked once for the first reading; who answered it reads the repaired answer.
      expect(checks.map((request) => request.providerRef)).toEqual(["checker", ...list.candidates.map((one) => one.providerRef), "writer"]);
    }
    // Several companies: the writer never, and at most two in the planned checker's place.
    await run({ checker: "down", over: { checkerBackups: { candidates: [{ ...asks("writer", true), maker: "writer company" }], makers: [] } } });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "CHECK"]);
  });

  it("no checker: the answer is written unchecked, and the attackers are still asked", async () => {
    expect(await run({ checker: "down", checkerBackup: "down" })).toMatchObject({ outcome: "WRITTEN", checked: false, checkerLineage: null, checkerArtifactRefs: [] });
    expect(keysOf(await run({ checker: "down", attackers: 1 }))).toEqual(["WRITE", "CHECK", "ATTACK 1"]);
  });

  it("no checker for an answer a dig wrote again: no repair is bought, since a version needs a reader first", async () => {
    const result = await run({ gaps: [gap], checker: "down", checkerBackup: "down", secondReading: true, afterDig: true });
    expect(keysOf(result)).toEqual(["WRITE", "CHECK", "CHECK BACKUP"]);
    expect(result).toMatchObject({ outcome: "WRITTEN", checked: false, repaired: false, checkerLineage: null, standing: [gap] });
  });

  it("a backup checker checks at its own key, and reads the repaired answer too", async () => {
    expect(await run({ checker: "down", checkerBackup: "ok", check: "gap", secondReading: true }))
      .toMatchObject({ checked: true, checkerLineage: { provider_ref: "second checker" }, checkerArtifactRefs: ["raw:CHECK BACKUP", "raw:CHECK_AGAIN BACKUP"] });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "CHECK", "CHECK BACKUP", "REPAIR", "CHECK_AGAIN BACKUP"]);
  });

  it("a one-company debate's check on record, given in the planned checker's place: it is read back first, and the repaired answer starts at the head of the list", async () => {
    const down1 = () => { throw down(); };
    const asks = (ref: string, reply: Script = NO_GAPS): StoryBackupCandidate => ({ provider: gatewayOf(() => reply), providerRef: ref, maker: "one company" });
    const own = asks("writer", { gaps: [GAP] });
    const checksAsked = () => asked.map(({ request }) => request).filter((request) => request.callSiteKey.startsWith("CHECK"))
      .map((request) => `${request.callSiteKey}|${request.providerRef}`);
    const holding = (key: string) => ({ checkers: [own], holds: (request: ProviderCallRequest) => request.callSiteKey === key && request.providerRef === "writer" });
    const list = { candidates: [asks("second"), own], sameCompany: true as const };
    expect(await run({ secondReading: true, over: { checkerBackups: { ...list, onRecord: holding("CHECK BACKUP") } } }))
      .toMatchObject({ checked: true, repaired: true, secondReading: "RAN", checkerLineage: { provider_ref: "checker" } });
    expect(checksAsked()).toEqual(["CHECK BACKUP|writer", "CHECK_AGAIN|checker"]);
    // The planned checker gives none for the repaired answer: the next on the list does, the writer's own model last.
    await run({ checker: "down", secondReading: true, over: { checkerBackups: { ...list, onRecord: holding("CHECK BACKUP") } } });
    expect(checksAsked()).toEqual(["CHECK BACKUP|writer", "CHECK_AGAIN|checker", "CHECK_AGAIN BACKUP|second"]);
    // The repair is on record too: the first check is only read back, also from one that is on the list no more.
    await run({ secondReading: true, over: { checkOnRecord: { checkerRef: "writer" },
      checkerBackups: { ...list, candidates: [asks("second")], onRecord: holding("CHECK BACKUP") } } });
    expect(checksAsked()).toEqual(["CHECK BACKUP|writer", "CHECK_AGAIN|checker"]);
    // A check on record that cannot be read back is asked for as if there were none.
    const lost = asks("writer", down1);
    await run({ over: { checkerBackups: { candidates: [asks("second"), lost], sameCompany: true, onRecord: { ...holding("CHECK BACKUP"), checkers: [lost] } } } });
    expect(checksAsked()).toEqual(["CHECK BACKUP|writer", "CHECK|checker"]);
  });

  it("a second reading that was due and cannot be had: the repaired answer, on which what led to the repair still stands", async () => {
    const fail = () => { throw down(); };
    const kept = written(await run({ gaps: [gap], gapsAfterRepair: [{ ...gap, entry: "N2" }], check: "gap", attack: "finds", secondReading: true, replies: { CHECK_AGAIN: fail } }));
    expect(kept).toMatchObject({ repaired: true, checked: true, secondReading: "UNAVAILABLE", checkerArtifactRefs: ["raw:CHECK"], draft: { title: REPAIRED.title } });
    // Code's gaps are the repaired answer's own; the first answer's are not carried over.
    expect(kept.standing.map((finding) => [finding.by, finding.entry, finding.line])).toEqual([["CODE", "N2", null], ["CHECK", "N3", "L2"], ["ATTACK", null, "L3"]]);
  });

  it("such a finding follows its line into the repaired answer, and names none when the line is gone, changed or there twice", async () => {
    const lines = (...texts: string[]) => ({ ...REPAIRED, parts: [{ heading: null, lines: texts.map((text) => line(text)) }] });
    const lineAfter = async (repair: unknown) => written(await run({ check: "gap", secondReading: true,
      replies: { REPAIR: repair, CHECK_AGAIN: () => { throw down(); } } })).standing.map((finding) => finding.line);
    // The checker's gap is on L2, "Sugar: 120 g".
    expect(await lineAfter(lines("Bake at 170 degrees", "Butter: 180 g", "Sugar: 120 g"))).toEqual(["L3"]);
    expect(await lineAfter(lines("Butter: 180 g", "Sugar: 150 g"))).toEqual([null]);
    expect(await lineAfter(lines("Butter: 180 g"))).toEqual([null]);
    expect(await lineAfter(lines("Sugar: 120 g", "Butter: 180 g", "Sugar: 120 g"))).toEqual([null]);
  });

  it("nor when its words stood twice in the first answer: nobody can tell which of the two it was", async () => {
    const parts = (texts: readonly string[]) => [{ heading: null, lines: texts.map((text) => line(text)) }];
    const lineAfter = async (before: readonly string[], after: readonly string[]) => written(await run({ secondReading: true, replies: {
      WRITE: { ...ANSWER, parts: parts(before) }, CHECK: { gaps: [{ ...GAP, line: "L3" }] }, REPAIR: { ...REPAIRED, parts: parts(after) },
      CHECK_AGAIN: () => { throw down(); } } })).standing.map((finding) => finding.line);
    const twice = ["Rest 30 minutes", "Knead", "Rest 30 minutes", "Bake"];
    expect(await lineAfter(twice, ["Rest 30 minutes", "Knead", "Rest 2 hours", "Bake"])).toEqual([null]);
    expect(await lineAfter(twice, ["Rest 30 minutes", "Knead", "Bake"])).toEqual([null]);
    expect(await lineAfter(["Fold", "Rest", "Fold", "Bake"], ["Weigh", "Mix", "Fold", "Rest", "Fold", "Bake"])).toEqual([null]);
    expect(await lineAfter(twice, twice)).toEqual([null]);
    // Once in both: its new place, or its old one.
    expect(await lineAfter(["Fold", "Rest", "Shape", "Bake"], ["Weigh", "Mix", "Fold", "Rest", "Shape", "Bake"])).toEqual(["L5"]);
    expect(await lineAfter(["Fold", "Rest", "Shape", "Bake"], ["Fold", "Rest", "Shape", "Bake"])).toEqual(["L3"]);
  });

  it("whether the second reading ran, was not due, or could not be had", async () => {
    expect(await run({ check: "gap", secondReading: true })).toMatchObject({ secondReading: "RAN" });
    expect(await run({ check: "gap" })).toMatchObject({ secondReading: "NOT_DUE", repaired: true });
    expect(await run({ secondReading: true })).toMatchObject({ secondReading: "NOT_DUE", repaired: false });
    expect(await run({ check: "gap", repair: "fails", secondReading: true })).toMatchObject({ secondReading: "NOT_DUE", repaired: false });
  });

  it("code's checks throwing on the repaired answer: the first answer with its findings, a code in the log and no text", async () => {
    let read = 0;
    const codeGaps = () => { read += 1; if (read === 2) throw new Error("Butter: 180 g broke it"); return [gap]; };
    expect(await run({ secondReading: true, over: { codeGaps } })).toMatchObject({ outcome: "WRITTEN", repaired: false, draft: firstDraft, standing: [gap], writerArtifactRef: "raw:WRITE" });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "CHECK", "REPAIR"]);
    expect(logged.find(({ event }) => event === "END_GAME_REPAIR_FAILED")?.detail).toEqual({ runId: "run-1", reason: "Error" });
    expect(JSON.stringify(logged)).not.toContain("Butter");
  });

  // Both ask at the same call site, where the writer's own tries may be used up already.
  it("the writer cannot be asked for the repair: whoever repairs in its place has tries of its own", async () => {
    const other = { provider: gatewayOf(() => REPAIRED), providerRef: "other", maker: "other company" };
    expect(await run({ check: "gap", repair: "down", over: { revisionStandIns: { candidates: [other], neverAsked: () => true, correctedBy: () => null } } }))
      .toMatchObject({ repaired: true });
    expect(asked.filter(({ request }) => request.callSiteKey === "REPAIR").map(({ request }) => [request.providerRef, request.attemptScope]))
      .toEqual([["writer", undefined], ["other", "actor"]]);
  });

  it("no checker for the first answer: the second reading asks the planned checker again, never a backup that failed", async () => {
    const first = () => { throw down(); };
    expect(await run({ gaps: [gap], checkerBackup: "down", secondReading: true, replies: { CHECK: first } }))
      .toMatchObject({ repaired: true, checked: true, checkerLineage: { provider_ref: "checker" }, checkerArtifactRefs: ["raw:CHECK_AGAIN"] });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "CHECK", "CHECK BACKUP", "REPAIR", "CHECK_AGAIN"]);
    await run({ gaps: [gap], checker: "down", checkerBackup: "down", secondReading: true });
    expect(asked.map(({ request }) => request.callSiteKey)).toEqual(["WRITE", "CHECK", "CHECK BACKUP", "REPAIR", "CHECK_AGAIN"]);
  });

  it("an attacker that fails or is refused finds nothing, and the others still count", async () => {
    expect(await run({ attack: "fails", attackers: 2 })).toMatchObject({ outcome: "WRITTEN", standing: [], repaired: false });
    expect(written(await run({ attack: "finds, the first is down", attackers: 2, repair: "fails" })).standing).toHaveLength(1);
  });

  it("a stop that ends this copy leaves as it came, at every step", async () => {
    await expect(run({ check: "stops the copy" })).rejects.toBe(copyStop);
    await expect(run({ writer: "stops the copy", backup: "ok" })).rejects.toBe(copyStop);
    const stops = () => { throw copyStop; };
    await expect(run({ attackers: 2, replies: { "ATTACK 2": stops } })).rejects.toBe(copyStop);
    await expect(run({ check: "gap", replies: { REPAIR: stops } })).rejects.toBe(copyStop);
    await expect(run({ check: "gap", secondReading: true, replies: { CHECK_AGAIN: stops } })).rejects.toBe(copyStop);
  });

  it("the log says ids, counts and codes, never a text, and a log that throws costs nothing", async () => {
    await run({ gaps: [gap], check: "gap", attack: "finds", repair: "fails", writer: "down", backup: "ok" });
    const all = JSON.stringify(logged);
    expect(logged.length).toBeGreaterThan(0);
    for (const text of [QUESTION, ANSWER.title, "Butter", gap.found, GAP.gap, GAP.change, ATTACK.found, attackersWhy, ATTACK.fix]) expect(all).not.toContain(text);
    expect(await run({ attack: "fails", over: { log: () => { throw new Error("the sink is gone"); } } })).toMatchObject({ outcome: "WRITTEN" });
  });
});

const ROMANIAN = "Aluatul trebuie lăsat la rece peste noapte, pentru că altfel miezul se usucă foarte repede și nu mai este bun după două zile.";

describe("what a reply is refused for: always one of the sentences there are", () => {
  const { SCHEMA_FAILED, INVESTIGATION_REPORT_REF_NOT_IN_THE_MATERIAL: UNKNOWN_REF, INVESTIGATION_REPORT_REF_IN_PROSE: REF_IN_PROSE,
    TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE: PROCESS_TALK, TEXT_NOT_IN_QUESTION_LANGUAGE: OTHER_LANGUAGE } = CONTENT_FOLLOW_UP_SENTENCES;

  it("an answer longer than the plain text may be", async () => {
    const longerThanThePlainTextLimit = { ...ANSWER, parts: [{ heading: null, lines: Array.from({ length: 40 }, (_, at) => line(`Knead the dough well, step ${String(at)}`)) }] };
    expect(await followUpAfter({ firstReply: longerThanThePlainTextLimit })).toBe(SCHEMA_FAILED);
    // The repaired answer too: asked again once, and when it stays too long the first answer is kept.
    const tooLong = { ...longerThanThePlainTextLimit, checking_changed: "Every step was written out." };
    expect(await run({ check: "gap", replies: { REPAIR: [tooLong, REPAIRED] } })).toMatchObject({ repaired: true, draft: { title: REPAIRED.title } });
    expect(reasonAt("REPAIR")).toBe(SCHEMA_FAILED);
    expect(await run({ check: "gap", replies: { REPAIR: tooLong } })).toMatchObject({ outcome: "WRITTEN", repaired: false, draft: firstDraft });
  });

  describe("the two totals, each at the member that is too long, with the most it may have for the total to fit", () => {
    /** The previous release's own limit, as the caller checks it. */
    const fits = (draft: EndGameDraft) => endGamePlainFits({ asked_for: "A recipe.", title: draft.title, choices: draft.choices.map(({ choice, why }) => ({ choice, why })),
      parts: draft.parts.map((part) => ({ heading: part.heading, lines: part.lines.map(({ rests_on: _refs, ...one }) => ({ ...one, unargued_amount: false })) })),
      reasons: { why_this_version: draft.why_this_version, stands_against: draft.stands_against, what_next: draft.what_next }, open: [], set_aside: [],
      checking_changed: draft.checking_changed, builds_on: null, harm: false });
    const refused = async (over: Record<string, unknown>) => {
      expect(await followUpAfter({ firstReply: { ...ANSWER, ...over } }, { over: { fits } })).toBe(SCHEMA_FAILED);
      return placeAt("WRITE");
    };
    const long = (size: number) => "word ".repeat(size / 5).trim();
    const limitOf = (stated: string | undefined) => Number(/at most (\d+) characters$/u.exec(stated ?? "")![1]);
    /** The size of text `at` when `size` characters are shared over `count` texts. */
    const sizeOf = (size: number, count: number, at: number) => Math.floor(size / count) + (at < size % count ? 1 : 0);
    const choices = (count: number) => Array.from({ length: count }, () => ({ choice: long(500), why: long(500), rests_on: [] }));

    it("the title and the parts: the parts", async () => {
      const [path, limit] = await refused({ parts: [{ heading: null, lines: Array.from({ length: 50 }, () => line(long(300))) }] });
      expect(path).toBe("parts");
      // The title, and the blank line before each of the 50 lines, are not the parts' own words.
      expect(limitOf(limit)).toBe(12_000 - ANSWER.title.length - 50 * 2);
    });

    it("what code puts between the texts is taken off, so a reply whose own words keep to the number passes", async () => {
      const lines = (size: number) => ({ parts: [0, 1].map(() => ({ heading: "x".repeat(20), lines: Array.from({ length: 50 }, () => line("Mix it")) }))
        .map((part, at) => ({ ...part, lines: part.lines.map((one, on) => ({ ...one, text: "y".repeat(sizeOf(size - 40, 100, at * 50 + on)) })) })) });
      const some = (size: number) => ({ choices: Array.from({ length: 24 }, (_, at) => ({ choice: "y".repeat(sizeOf(size, 48, at * 2)), why: "y".repeat(sizeOf(size, 48, at * 2 + 1)), rests_on: [] })) });
      for (const [name, reply] of [["parts", lines], ["choices", some]] as const) {
        const [path, stated] = await refused(reply(11_990));
        expect(path).toBe(name);
        const most = limitOf(stated);
        expect(await followUpAfter({ firstReply: { ...ANSWER, ...reply(most) } }, { over: { fits } }), name).toBeUndefined();
        expect((await refused(reply(most + 1)))[0], name).toBe(name);
      }
      // Another option is shown in brackets: three more.
      const open = (size: number) => ({ parts: [{ heading: null, lines: Array.from({ length: 40 }, (_, at) => line("y".repeat(sizeOf(size, 80, at * 2)),
        { state: "still_open", why: "They differ.", other: "y".repeat(sizeOf(size, 80, at * 2 + 1)) })) }] });
      const most = limitOf((await refused(open(11_990)))[1]);
      expect(most).toBe(12_000 - ANSWER.title.length - 40 * 5);
      expect(await followUpAfter({ firstReply: { ...ANSWER, ...open(most) } }, { over: { fits } })).toBeUndefined();
    });

    it("the reasons and the choices: the choices, when only they are long", async () => {
      const [path, limit] = await refused({ choices: choices(14) });
      expect(path).toBe("choices");
      expect(limitOf(limit)).toBeGreaterThan(11_800);
      expect(limitOf(limit)).toBeLessThan(12_000);
    });

    it("several long ones: every one of them is named, the longest first, and a reply within the stated limits is taken", async () => {
      const over = { why_this_version: long(4_000), stands_against: long(3_900), what_next: long(4_000), choices: choices(6) };
      const [path, limit] = await refused(over);
      expect(path).toBe("choices");
      const parsed = JSON.parse(refusal(callAt("WRITE").request, { ...ANSWER, ...over })) as { path: string[]; maximum: number }[];
      expect(parsed.map((issue) => issue.path)).toEqual([["choices"], ["why_this_version"], ["what_next"], ["stands_against"]]);
      const [forChoices, ...forReasons] = parsed.map((issue) => issue.maximum);
      const max = forReasons[0]!;
      // One share for each, less what goes with it when it goes: nothing for the two reasons every answer has, a blank line for what stands
      // against it, a blank line and a dash for each of the six choices.
      expect(forReasons).toEqual([max, max, max - 2]);
      expect(forChoices).toBe(limitOf(limit));
      expect(max - forChoices!).toBe(6 * 5);
      expect(max).toBeGreaterThan(2_900);
      const cut = { why_this_version: "y".repeat(max), stands_against: "y".repeat(max - 2), what_next: "y".repeat(max), choices: choices(Math.floor(forChoices! / 1_000)) };
      expect(await followUpAfter({ firstReply: { ...ANSWER, ...cut } }, { over: { fits } })).toBeUndefined();
      // A short one beside them is never named.
      const short = JSON.parse(refusal(callAt("WRITE").request, { ...ANSWER, ...over, choices: choices(10), what_next: "Buy strong flour first." })) as { path: string[] }[];
      expect(short.map((issue) => issue.path)).toEqual([["choices"]]);
    });
  });

  it("each is told at the member it is in, a line break and an answer resting on nothing it was shown too", async () => {
    const place = async (firstReply: unknown) => { await followUpAfter({ firstReply }); return placeAt("WRITE")[0]; };
    expect(await place(withLine({ text: "One\ntwo" }))).toBe("parts.0.lines.0.text");
    expect(await place({ ...withLine({ rests_on: ["N9"] }), choices: [] })).toBe("parts.0.lines.0.rests_on");
    await run({ replies: { CHECK: [{ gaps: [GAP, { ...GAP, gap: "The earlier answer had one." }] }, NO_GAPS] } });
    expect(placeAt("CHECK")[0]).toBe("gaps.1.gap");
    // A gap that says nothing is left out before the others are read; the place named is still the reply's own.
    await run({ replies: { CHECK: [{ gaps: [{ ...GAP, gap: "", change: null }, GAP, { ...GAP, gap: "The earlier answer had one." }] }, NO_GAPS] } });
    expect(placeAt("CHECK")[0]).toBe("gaps.2.gap");
    await run({ attackers: 1, replies: { "ATTACK 1": [{ ...ATTACK, why: "The earlier answer had one." }, NOTHING] } });
    expect(placeAt("ATTACK 1")[0]).toBe("why");
  });

  it("a title, a heading or another option on two lines is put on one", async () => {
    const { draft } = written(await run({ replies: { WRITE: { ...ANSWER, title: "One\ntwo", parts: [{ heading: "Dough\n\nand rest",
      lines: [line("Sugar: 120 g", { state: "still_open", why: "They differ.", other: "150 g\nor less" })] }] } } }));
    expect(draft).toMatchObject({ title: "One two", parts: [{ heading: "Dough and rest", lines: [{ other: "150 g or less" }] }] });
    expect(mendedAt("WRITE")).toEqual(["LINE_BREAK_JOINED"]);
  });

  it("more gaps than an answer may have lines", async () => {
    const most = END_GAME_LIMITS.partsMax * END_GAME_LIMITS.linesPerPartMax;
    const gaps = (count: number) => ({ gaps: Array.from({ length: count }, () => GAP) });
    expect(EndGameCheckReplySchema.safeParse(gaps(most)).success).toBe(true);
    await run({ replies: { CHECK: [gaps(most + 1), NO_GAPS] } });
    expect(reasonAt("CHECK")).toBe(SCHEMA_FAILED);
  });

  it("an entry set aside without a reason, or one the notebook does not have, is left out of the list; the answer stands, and code says which entry is missing", async () => {
    for (const why of [null, " "]) {
      const { draft } = written(await run({ replies: { WRITE: { ...ANSWER, entries: [ANSWER.entries[0], { entry: "N3", used: false, why }] } } }));
      expect(draft.entries).toEqual([ANSWER.entries[0]]);
      expect(mendedAt("WRITE")).toEqual(["ENTRY_LEFT_OUT"]);
    }
    for (const entry of ["N9", "L1"]) {
      expect(written(await run({ replies: { WRITE: { ...ANSWER, entries: [...ANSWER.entries, { entry, used: true, why: null }] } } })).draft.entries).toEqual(ANSWER.entries);
    }
    expect(await followUpAfter({ firstReply: ANSWER })).toBeUndefined();
    expect(mendedAt("WRITE")).toBeUndefined();
  });

  it.each([
    ["still open without saying why", { state: "still_open", other: "150 g", why: null }],
    ["a state that is not one", { state: "agreed" }],
    ["a line of two lines", { text: "Butter: 180 g\nSugar: 120 g" }],
    ["a line that is too long", { text: "x".repeat(END_GAME_LIMITS.lineMaxChars + 1) }],
    ["another option that is too long", { state: "still_open", why: "They differ.", other: "x".repeat(END_GAME_LIMITS.noteMaxChars + 1) }],
    ["a reason that is too long", { state: "still_open", why: "x".repeat(END_GAME_LIMITS.noteMaxChars + 1) }]
  ])("a line %s", async (_name, over) => {
    expect(await followUpAfter({ firstReply: withLine(over) })).toBe(SCHEMA_FAILED);
  });

  it("a dispute told on a line called settled is never lost: with both its texts the line is still open, with one of them it is sent back", async () => {
    for (const half of [{ other: "150 g" }, { why: "The paths differ." }, { other: "150 g", why: " " }]) expect(await followUpAfter({ firstReply: withLine(half) })).toBe(SCHEMA_FAILED);
    expect(await lineTaken(withLine({ other: "150 g", why: "The paths differ." })))
      .toEqual({ text: "Butter: 180 g", state: "STILL_OPEN", other: "150 g", why: "The paths differ.", rests_on: ["N2"] });
    expect(mendedAt("WRITE")).toEqual(["LINE_DISPUTE_KEPT"]);
  });

  it("small slips of form in an answer cost nothing: a yes written as a text, no list of choices, no heading", async () => {
    const { heading: _none, ...noHeading } = ANSWER.parts[0]!;
    const taken = written(await run({ replies: { WRITE: { ...ANSWER, parts: [noHeading], choices: null, stands_against: null,
      entries: [{ entry: "N1", used: "true", why: null }, { entry: "N2", used: "yes", why: null }, { entry: "N3", used: "false", why: "It is meant for a small tin." }] } } })).draft;
    expect(callAt("WRITE").packets).toHaveLength(1);
    expect(taken).toMatchObject({ choices: [], stands_against: "", parts: [{ heading: null }], entries: ANSWER.entries });
    expect(mendedAt("WRITE")).toEqual(["ENTRY_USED_READ", "EMPTY_MEMBER_READ"]);
  });

  it("what belongs to another state is dropped from a line nobody argued, and the state is read in any spelling", async () => {
    const settled = { text: "Butter: 180 g", state: "SETTLED", other: null, why: null, rests_on: ["N2"] };
    // A line the writer itself says nobody argued never gains a support.
    expect(await lineTaken(withLine({ state: "not_argued", rests_on: ["N2"] }))).toEqual({ ...settled, state: "NOT_ARGUED", rests_on: [] });
    expect(await lineTaken(withLine({ state: "not_argued", other: "150 g", why: "Nobody spoke of it.", rests_on: [] }))).toEqual({ ...settled, state: "NOT_ARGUED", rests_on: [] });
    expect(mendedAt("WRITE")).toEqual(["LINE_NOTE_DROPPED"]);
    expect(await lineTaken(withLine({ state: "Settled" }))).toEqual(settled);
    expect(mendedAt("WRITE")).toEqual(["LINE_STATE_READ"]);
    expect(await lineTaken(withLine({ state: "Still open", why: "They differ.", other: "150 g" }))).toMatchObject({ state: "STILL_OPEN", other: "150 g", why: "They differ." });
  });

  it("still open with no other option is allowed, and a blank text where null is meant reads as null", async () => {
    expect(await followUpAfter({ firstReply: withLine({ state: "still_open", other: "", why: "The paths differ." }) })).toBeUndefined();
    expect(written(await run({ replies: { WRITE: withLine({ other: "", why: " " }) } })).draft.parts[0]!.lines[0]).toMatchObject({ other: null, why: null });
  });

  it("support the material does not hold is left out, so a line claims no more than it can show; an answer that knows none is sent back", async () => {
    expect(await lineTaken(withLine({ rests_on: ["N9", "N2"] }))).toMatchObject({ rests_on: ["N2"] });
    expect(mendedAt("WRITE")).toEqual(["SUPPORT_NOT_FOUND"]);
    expect(await lineTaken(withLine({ rests_on: ["N9"] }))).toMatchObject({ state: "SETTLED", rests_on: [] });
    expect(await lineTaken(withLine({ rests_on: ["[n2]"] }))).toMatchObject({ rests_on: ["N2"] });
    expect(mendedAt("WRITE")).toEqual(["SUPPORT_MARK_READ"]);
    const { draft } = written(await run({ replies: { WRITE: { ...ANSWER, choices: [{ ...ANSWER.choices[0]!, rests_on: ["A7", "A1"] }] } } }));
    expect(draft.choices[0]!.rests_on).toEqual(["A1"]);
    expect(await followUpAfter({ firstReply: { ...withLine({ rests_on: ["N9"] }), choices: [{ ...ANSWER.choices[0]!, rests_on: ["A7"] }] } })).toBe(UNKNOWN_REF);
  });

  it("a finding on a line or an entry nobody can tell is kept, on the answer as a whole", async () => {
    const found = async (options: Options, key: string) => {
      const { standing } = written(await run({ ...options, repair: "fails" }));
      expect(callAt(key).packets).toHaveLength(1);
      return standing[0];
    };
    expect(await found({ replies: { CHECK: { gaps: [{ ...GAP, line: "L4", entry: "N9" }] } } }, "CHECK")).toMatchObject({ found: GAP.gap, line: null, entry: null });
    expect(mendedAt("CHECK")).toEqual(["LINE_NOT_FOUND", "ENTRY_NOT_FOUND"]);
    expect(await found({ attackers: 1, replies: { "ATTACK 1": { ...ATTACK, line: "L4" } } }, "ATTACK 1")).toMatchObject({ found: ATTACK.found, line: null });
    expect(mendedAt("ATTACK 1")).toEqual(["LINE_NOT_FOUND"]);
    // The mark of an entry where the line is asked, or the other way round, goes where it belongs.
    expect(await found({ replies: { CHECK: { gaps: [{ ...GAP, line: "N2", entry: null }] } } }, "CHECK")).toMatchObject({ line: null, entry: "N2" });
    expect(await found({ replies: { CHECK: { gaps: [{ ...GAP, line: null, entry: "L1" }] } } }, "CHECK")).toMatchObject({ line: "L1", entry: null });
    expect(await found({ attackers: 1, replies: { "ATTACK 1": { ...ATTACK, line: "N2" } } }, "ATTACK 1")).toMatchObject({ line: null, entry: "N2" });
    expect(mendedAt("ATTACK 1")).toEqual(["LINE_AND_ENTRY_SWAPPED"]);
  });

  it("a ref in the answer's own texts; in a note beside them, or in brackets, it is told in words or taken out", async () => {
    for (const firstReply of [withLine({ text: "Butter as in N2: 180 g" }), { ...ANSWER, title: "The cake of A1" }, { ...ANSWER, what_next: "Do what P4 says." }]) {
      expect(await followUpAfter({ firstReply })).toBe(REF_IN_PROSE);
    }
    const material = { shared: SHARED, closing: [], refs: new Set(["N1", "N2", "N3", "A1"]), questionLine: QUESTION,
      wordsOfRef: (ref: string) => (ref === "N2" ? "Butter: 180 g in all" : null) };
    const taken = written(await run({ over: { material }, replies: { WRITE: { ...ANSWER, what_next: "Buy strong flour first (N2, A1).",
      entries: [{ entry: "N3", used: false, why: "N2 says it better." }] } } })).draft;
    expect(taken).toMatchObject({ what_next: "Buy strong flour first.", entries: [{ why: "\"Butter: 180 g in all\" says it better." }] });
    expect(mendedAt("WRITE")).toEqual(["MARK_IN_TEXT_TOLD"]);
    const repaired = written(await run({ check: "gap", replies: { REPAIR: { ...REPAIRED, checking_changed: "The sugar line L2 changed." } } }));
    expect(repaired).toMatchObject({ repaired: true, draft: { checking_changed: "The sugar line \"Sugar: 120 g\" changed." } });
  });

  it("a ref in a finding is no reason to refuse it: the writer reads the AI's words, a person reads the line's", async () => {
    const check = written(await run({ replies: { CHECK: { gaps: [{ ...GAP, gap: "Line L2 gives no temperature." }] } }, repair: "fails" }));
    expect(check.standing[0]).toMatchObject({ found: "Line L2 gives no temperature.", shown: { found: "Line \"Sugar: 120 g\" gives no temperature.", why: null } });
    const attack = written(await run({ attackers: 1, replies: { "ATTACK 1": { ...ATTACK, found: "The base in L3 burns.", why: "Because N2 is wrong (L1)." } }, repair: "fails" }));
    // N2 has no words here, so only its mark goes.
    expect(attack.standing[0]).toMatchObject({ found: "The base in L3 burns.",
      shown: { found: "The base in \"Rest it overnight in the fridge\" burns.", why: "Because is wrong." } });
    expect(JSON.parse(fieldOf("REPAIR", "findings"))[0]).toEqual({ line: "L3", entry: null, found: "The base in L3 burns.", why: "Because N2 is wrong (L1).", change: ATTACK.fix });
    expect(mendedAt("ATTACK 1")).toEqual(["MARK_IN_TEXT_TOLD"]);
    // A finding without a mark is held as it always was.
    expect(written(await run({ check: "gap", repair: "fails" })).standing[0]).not.toHaveProperty("shown");
  });

  it("the exact change is for the writer alone, so it may name a ref; and a word the material uses itself is no ref", async () => {
    await run({ replies: { CHECK: { gaps: [{ ...GAP, change: "Take the amount from N2 into L2." }] } } });
    expect(reasonAt("CHECK")).toBeUndefined();
    const ordinary = endGameOrdinaryRefWordsOf(["{\"ref\":\"N2\",\"text\":\"Wear an N3 mask, not an N1 one\"}", "[\"L1\"]"]);
    expect([...ordinary].sort()).toEqual(["N1", "N3"]);
    expect(await followUpAfter({ firstReply: { ...ANSWER, what_next: "Wear an N3 mask." } }, { over: { material: { shared: SHARED, closing: [],
      refs: new Set(["N1", "N2", "N3", "A1"]), questionLine: QUESTION, ordinaryRefWords: ordinary } } })).toBeUndefined();
  });

  it("a text about how the answer was made, and a text in another language", async () => {
    expect(await followUpAfter({ firstReply: { ...ANSWER, why_this_version: "Compared with the earlier answer it stays soft longer." } })).toBe(PROCESS_TALK);
    expect(await followUpAfter({ firstReply: { ...ANSWER, why_this_version: ROMANIAN } })).toBe(OTHER_LANGUAGE);
    for (const [wrong, sentence] of [["The earlier answer had a temperature.", PROCESS_TALK], [ROMANIAN, OTHER_LANGUAGE]] as const) {
      await run({ replies: { CHECK: [{ gaps: [{ ...GAP, gap: wrong }] }, NO_GAPS] } });
      expect(reasonAt("CHECK")).toBe(sentence);
      for (const member of ["found", "why"]) {
        await run({ attackers: 1, replies: { "ATTACK 1": [{ ...ATTACK, [member]: wrong }, NOTHING] } });
        expect(reasonAt("ATTACK 1")).toBe(sentence);
      }
    }
  });

  it("a finding whose texts are too long is cut for the writer; one with a part missing is sent back, on a line that is read or on none", async () => {
    const max = END_GAME_LIMITS.reasonMaxChars;
    const long = `The base burns. ${"word ".repeat(max / 5)}`;
    const standing = async (options: Options) => written(await run({ ...options, repair: "fails" })).standing[0]!;
    for (const [options, name] of [[{ replies: { CHECK: { gaps: [{ ...GAP, gap: long }] } } }, "found"], [{ replies: { CHECK: { gaps: [{ ...GAP, change: long }] } } }, "change"],
      [{ attackers: 1, replies: { "ATTACK 1": { ...ATTACK, found: long } } }, "found"], [{ attackers: 1, replies: { "ATTACK 1": { ...ATTACK, fix: long } } }, "change"]] as const) {
      const finding = await standing(options);
      expect(finding[name]!.length).toBeLessThanOrEqual(max);
      expect(finding[name]!.length).toBeGreaterThan(max - 20);
      // A person never reads half a sentence of it.
      if (name === "found") expect(finding.shown!.found).toBe("The base burns.");
    }
    for (const [half, place] of [[{ why: null }, "why"], [{ fix: undefined }, "fix"], [{ why: null, line: null }, "why"], [{ fix: null, line: "the whole answer" }, "fix"],
      [{ why: null, fix: null }, "why"]] as const) {
      expect(written(await run({ attackers: 1, replies: { "ATTACK 1": [{ ...ATTACK, ...half }, NOTHING] } }))).toMatchObject({ repaired: false, standing: [] });
      expect([reasonAt("ATTACK 1"), placeAt("ATTACK 1")[0]]).toEqual([SCHEMA_FAILED, place]);
    }
    // A finding written in the reason alone, on a line: never read as nothing found.
    await run({ attackers: 1, replies: { "ATTACK 1": [{ ...NOTHING, why: ATTACK.why, line: "L3" }, ATTACK] } });
    expect(reasonAt("ATTACK 1")).toBe(SCHEMA_FAILED);
    expect(JSON.parse(fieldOf("REPAIR", "findings"))).toMatchObject([{ found: ATTACK.found, line: "L3" }]);
    for (const over of [{ change: null }, { change: null, line: null, entry: null, gap: "It has no temperature. It has no time." }]) {
      await run({ replies: { CHECK: [{ gaps: [{ ...GAP, ...over }] }, NO_GAPS] } });
      expect([reasonAt("CHECK"), placeAt("CHECK")[0]]).toEqual([SCHEMA_FAILED, "gaps.0.change"]);
    }
    await run({ attackers: 1, replies: { "ATTACK 1": [{ ...ATTACK, found: null }, NOTHING] } });
    expect(reasonAt("ATTACK 1")).toBe(SCHEMA_FAILED);
    await run({ replies: { CHECK: [{ gaps: [{ ...GAP, gap: null }] }, NO_GAPS] } });
    expect(reasonAt("CHECK")).toBe(SCHEMA_FAILED);
  });

  it("the second reading is for a person alone, so nothing of it is cut or left out: it is sent back", async () => {
    for (const gaps of [[{ ...GAP, gap: "x".repeat(END_GAME_LIMITS.reasonMaxChars + 1) }], [GAP, { ...GAP, gap: "" }]]) {
      await run({ check: "gap", secondReading: true, replies: { CHECK_AGAIN: [{ gaps }, NO_GAPS] } });
      expect(reasonAt("CHECK_AGAIN")).toBe(SCHEMA_FAILED);
    }
  });

  it("a tester or a checker that says in words that it found nothing is asked again; its nothing in the form buys no repair and nothing stands", async () => {
    for (const found of ["I found nothing that would make it fail.", "The answer holds."]) {
      const attacked = written(await run({ attackers: 1, replies: { "ATTACK 1": [{ ...NOTHING, found }, NOTHING] } }));
      expect(attacked).toMatchObject({ attacked: 1, repaired: false, standing: [] });
      expect(callAt("ATTACK 1").packets).toHaveLength(2);
      const nothing = { gap: found, entry: null, line: null, change: null };
      const checked = written(await run({ replies: { CHECK: [{ gaps: [nothing] }, NO_GAPS] } }));
      expect(checked).toMatchObject({ checked: true, repaired: false, standing: [] });
      expect(callAt("CHECK").packets).toHaveLength(2);
      await run({ check: "gap", secondReading: true, replies: { CHECK_AGAIN: [{ gaps: [nothing] }, NO_GAPS] } });
      expect(callAt("CHECK_AGAIN").packets).toHaveLength(2);
    }
  });

  it.each([
    ["a short finding with nothing beside it", { ...NOTHING, found: ATTACK.found }], ["the whole of it in the reason", { ...NOTHING, why: `${ATTACK.found} ${ATTACK.fix}` }],
    ["its other parts under other names", { ...NOTHING, found: ATTACK.found, reason: ATTACK.why, change: ATTACK.fix }]
  ])("a tester's finding is never lost in silence: %s is asked again, and what comes back reaches the writer", async (_name, reply) => {
    const { attacked } = written(await run({ attackers: 1, replies: { "ATTACK 1": [reply, ATTACK] } }));
    expect(attacked).toBe(1);
    expect(callAt("ATTACK 1").packets).toHaveLength(2);
    expect(JSON.parse(fieldOf("REPAIR", "findings"))).toMatchObject([{ found: ATTACK.found, change: ATTACK.fix, line: "L3" }]);
  });

  it("nor a checker's: gaps written as bare texts, or one without its change beside a good one", async () => {
    const other = { gap: "The eggs are missing.", entry: null, line: null, change: "Add three eggs." };
    for (const gaps of [[GAP.gap, other.gap], [GAP, { ...other, change: null }]]) {
      await run({ replies: { CHECK: [{ gaps }, { gaps: [GAP, other] }] } });
      expect(callAt("CHECK").packets).toHaveLength(2);
      expect(JSON.parse(fieldOf("REPAIR", "findings"))).toMatchObject([{ found: GAP.gap }, { found: other.gap }]);
    }
  });

  it("a second reply no better than the first ends the call as every refused reply does: that tester found nothing, and the refusal is told", async () => {
    const half = { ...NOTHING, found: "Nothing is wrong with this line.", why: "It is well supported.", line: "L1" };
    const result = written(await run({ attackers: 1, replies: { "ATTACK 1": half } }));
    expect(result).toMatchObject({ attacked: 0, repaired: false, standing: [] });
    expect(logged.find(({ event }) => event === "END_GAME_ATTACK_FAILED")?.detail).toMatchObject({ codes: ["SCHEMA_FAILED"] });
  });

  it("a place that could be two lines, or a copy with another word, is no line: the writer reads the finding on the answer as a whole", async () => {
    const lines = [line("Bake at 170 °C"), line("Butter: 180 g"), line("Bake at 170 °C for 50 minutes on the lowest shelf")];
    const answer = { ...ANSWER, parts: [{ heading: "Baking", lines }] };
    for (const place of ["Bake at 170 °C for 50 min on the lowest shelf", "lines 1-3", "L1 to 3", "L1, 3", "line 2 of Baking", { part: 2, line: 2 }, "Bake at 170 °C…"]) {
      const replies = { WRITE: answer, CHECK: { gaps: [{ ...GAP, line: place }] }, "ATTACK 1": { ...ATTACK, line: place } };
      await run({ attackers: 1, replies });
      for (const key of ["CHECK", "ATTACK 1"]) expect(callAt(key).packets).toHaveLength(1);
      expect(JSON.parse(fieldOf("REPAIR", "findings")), JSON.stringify(place)).toMatchObject([{ line: null, found: GAP.gap }, { line: null, found: ATTACK.found }]);
    }
  });

  it("one gap that says nothing never costs the others", async () => {
    const { standing } = written(await run({ repair: "fails", replies: { CHECK: { gaps: [{ gap: " ", entry: null, line: null, change: null }, GAP] } } }));
    expect(standing.map((finding) => finding.found)).toEqual([GAP.gap]);
    expect(mendedAt("CHECK")).toEqual(["FINDING_LEFT_OUT"]);
  });
});

describe("who pays for a refused reply: the reader says it with the refusal", () => {
  const payerOf = (key: string, reply: unknown, finishReason = "stop"): string => {
    const read = callAt(key).request.classifyContent!(typeof reply === "string" ? reply : JSON.stringify(reply), { finishReason });
    expect(read.parseStatus, JSON.stringify(reply)).not.toBe("PARSED");
    return "sitePays" in read && read.sitePays === true ? "SITE" : "PERSON";
  };

  it("every call of the answer, its repair and second reading and those after a dig too: ours when the reply holds a text, the AI's when it holds none", async () => {
    for (const options of [{ attackers: 1 }, { afterDig: true }] satisfies Options[]) {
      await run({ ...options, check: "gap", secondReading: true });
      const keys = asked.map(({ request }) => request.callSiteKey);
      expect(keys).toEqual(expect.arrayContaining(["WRITE", "CHECK", "REPAIR", "CHECK_AGAIN", ...("attackers" in options ? ["ATTACK 1"] : [])]));
      for (const key of keys) {
        expect(payerOf(key, { findings: [{ what: "The base burns." }] }), key).toBe("SITE");
        for (const none of [{}, { findings: [] }, { gaps: [{}], found: {}, title: " ", score: 3 }]) expect(payerOf(key, none), key).toBe("PERSON");
        expect(payerOf(key, { findings: [{ what: "The base burns." }] }, "length"), key).toBe("PERSON");
        for (const noForm of ["", "The base burns.", "{\"found\": \"The base"]) expect(payerOf(key, noForm), key).toBe("PERSON");
      }
    }
  });

  it("each rule of the reader's, and the one that is the AI's fault: another language", async () => {
    await run({ attackers: 1 });
    for (const reply of [{ ...NOTHING, found: "Nothing is wrong." }, { ...ATTACK, found: null }, { ...ATTACK, why: "The earlier answer had one." }]) expect(payerOf("ATTACK 1", reply)).toBe("SITE");
    expect(payerOf("ATTACK 1", { ...ATTACK, why: ROMANIAN })).toBe("PERSON");
    for (const gap of [{ ...GAP, change: null }, { ...GAP, gap: "The earlier answer had one." }]) expect(payerOf("CHECK", { gaps: [GAP, gap] })).toBe("SITE");
    expect(payerOf("CHECK", { gaps: [{ ...GAP, gap: ROMANIAN }] })).toBe("PERSON");
    for (const over of [{ title: "x".repeat(1_000) }, { title: "The cake of A1" }, { parts: [] }, { why_this_version: "Compared with the earlier answer it stays soft longer." }]) {
      expect(payerOf("WRITE", { ...ANSWER, ...over })).toBe("SITE");
    }
    expect(payerOf("WRITE", { ...withLine({ rests_on: ["N9"] }), choices: [{ ...ANSWER.choices[0]!, rests_on: ["A7"] }] })).toBe("SITE");
    expect(payerOf("WRITE", { ...ANSWER, why_this_version: ROMANIAN })).toBe("PERSON");
  });
});

describe("the six replies the reader once refused, two for each of three attackers", () => {
  const MARKED = "Rest it overnight in the fridge [not argued in this debate]";
  const SIX: readonly (readonly [string, Record<string, unknown>, string | null, string])[] = [
    ["the line copied whole, longer than a mark", { line: "Rest it overnight in the fridge" }, "L3", "LINE_COPY_MATCHED"],
    ["a line the answer does not have", { line: "L14" }, null, "LINE_NOT_FOUND"],
    ["the line copied with its state", { line: MARKED }, "L3", "LINE_COPY_MATCHED"],
    ["a mark in the text", { found: "Nobody argued L3, and the base will burn.", line: "L3" }, "L3", "MARK_IN_TEXT_TOLD"],
    ["the line as a number", { line: 3 }, "L3", "LINE_MARK_READ"],
    ["the mark, then the line copied", { line: `L3 ${MARKED}` }, "L3", "LINE_COPY_MATCHED"]
  ];
  it.each(SIX)("%s: taken at the first reply, and it reaches the one repair", async (_name, over, ref, code) => {
    const reply = { ...ATTACK, ...over };
    const result = written(await run({ attackers: 1, replies: { "ATTACK 1": reply } }));
    expect(result).toMatchObject({ attacked: 1, repaired: true });
    expect(callAt("ATTACK 1").packets).toHaveLength(1);
    expect(JSON.parse(fieldOf("REPAIR", "findings"))).toEqual([{ line: ref, entry: null, found: reply.found, why: ATTACK.why, change: ATTACK.fix }]);
    // The gateway stores the code with the reply.
    const read = callAt("ATTACK 1").request.classifyContent!(JSON.stringify(reply), { finishReason: "stop" });
    expect(contentRepairsOf(read)).toEqual([code]);
    expect(mendedAt("ATTACK 1")).toEqual([code]);
  });

  it.each<readonly [string, unknown, string | null, string]>([
    ["a list of one mark", ["L3"], "L3", "LINE_MARK_READ"],
    ["a list of the mark and its words", ["L3", MARKED], "L3", "LINE_MARK_READ"],
    ["an object with the number", { number: 3 }, "L3", "LINE_MARK_READ"],
    ["a list of two lines", ["L1", "L3"], null, "LINE_NOT_FOUND"],
    ["a truth value", true, null, "LINE_NOT_FOUND"],
    ["nothing at all, the member left out", undefined, null, "LINE_NOT_FOUND"]
  ])("the line given as %s: the finding is used, on that line when one alone is meant", async (_name, line, ref, code) => {
    await run({ attackers: 1, replies: { "ATTACK 1": { ...ATTACK, line } } });
    expect(callAt("ATTACK 1").packets).toHaveLength(1);
    expect(JSON.parse(fieldOf("REPAIR", "findings"))).toMatchObject([{ line: ref, found: ATTACK.found }]);
    expect(mendedAt("ATTACK 1")).toEqual([code]);
  });

  it("three attackers, each answering in one of these forms: all three findings are used", async () => {
    const replies = Object.fromEntries([0, 1, 4].map((at, n) => [`ATTACK ${String(n + 1)}`, { ...ATTACK, found: `Finding ${String(n + 1)}.`, ...SIX[at]![1] }]));
    expect(written(await run({ attackers: 3, replies }))).toMatchObject({ attacked: 3, repaired: true });
    expect(logged.some(({ event }) => event === "END_GAME_ATTACK_FAILED")).toBe(false);
    expect((JSON.parse(fieldOf("REPAIR", "findings")) as { found: string }[]).map(({ found }) => found)).toEqual(["Finding 1.", "Finding 2.", "Finding 3."]);
  });

  it("a reply still refused says in the log what it broke, in codes and never in words", async () => {
    await run({ attackers: 1, replies: { "ATTACK 1": { ...ATTACK, found: "The earlier answer was better." } } });
    expect(logged.find(({ event }) => event === "END_GAME_ATTACK_FAILED")!.detail)
      .toEqual({ runId: "run-1", n: 1, reason: "PROVIDER_CONTENT_UNACCEPTED", codes: ["TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE"] });
  });
});

describe("after a dig", () => {
  it("the reply says what moved, what was settled and what is still open; before one it may not", async () => {
    expect(await run({ afterDig: true })).toMatchObject({ outcome: "WRITTEN", update: { moved: expect.any(String) } });
    expect(written(await run({ afterDig: true })).update).toEqual(DIG_PARTS);
    expect(written(await run({ afterDig: true, check: "gap" }))).toMatchObject({ repaired: true, update: DIG_PARTS });
    expect(written(await run()).update).toBeNull();
    expect(await followUpAfter({ firstReply: { ...ANSWER, ...DIG_PARTS } })).toBe(CONTENT_FOLLOW_UP_SENTENCES.SCHEMA_FAILED);
    expect(await followUpAfter({ firstReply: ANSWER }, { afterDig: true })).toBe(CONTENT_FOLLOW_UP_SENTENCES.SCHEMA_FAILED);
  });

  it("the checker reads what the dig changed beside the answer, in the caller's own fields; no other call does", async () => {
    const updateFields = (update: { moved: string }) => [field("a_stand_in_name", update.moved)];
    const more = { check: "gap", secondReading: true, attackers: 1, updateFields } as const;
    await run({ ...more, afterDig: true });
    const own = (key: string) => fieldsOf(key).filter((name) => !SHARED.some((entry) => entry.name === name));
    for (const key of ["CHECK", "CHECK_AGAIN"]) {
      expect(own(key)).toEqual(["candidate_answer", "a_stand_in_name", "reader"]);
      expect(fieldOf(key, "a_stand_in_name")).toBe(DIG_PARTS.moved);
    }
    for (const key of ["WRITE", "ATTACK 1", "REPAIR"]) expect(fieldsOf(key)).not.toContain("a_stand_in_name");
    await run(more);
    for (const key of ["CHECK", "CHECK_AGAIN"]) expect(own(key)).toEqual(["candidate_answer", "reader"]);
    await run({ afterDig: true });
    expect(own("CHECK")).toEqual(["candidate_answer", "reader"]);
  });

  it("one of the three that breaks a rule is left out alone: it never sends the whole answer back", async () => {
    const updateOf = async (over: Record<string, unknown>) => {
      const update = written(await run({ afterDig: true, replies: { WRITE: { ...ANSWER, ...DIG_PARTS, ...over } } })).update;
      expect(callAt("WRITE").packets).toHaveLength(1);
      return update;
    };
    expect(await updateOf({ moved: "The butter of N2 went down." })).toEqual({ ...DIG_PARTS, moved: "" });
    expect(await updateOf({ settled: "The earlier answer was wrong." })).toEqual({ ...DIG_PARTS, settled: "" });
    expect(await updateOf({ still_open: { text: "Whether A1 holds.", would_settle: "A test." } })).toEqual({ ...DIG_PARTS, still_open: null });
    expect(await updateOf({ settled: "", still_open: null })).toEqual({ ...DIG_PARTS, settled: "", still_open: null });
  });
});

describe("the forms' shapes", () => {
  it("each form reads its own members and no other", () => {
    const forms = [[EndGameWriteReplySchema, ANSWER], [EndGameRepairReplySchema, REPAIRED], [EndGameWriteAfterDigReplySchema, { ...ANSWER, ...DIG_PARTS }],
      [EndGameRepairAfterDigReplySchema, { ...REPAIRED, ...DIG_PARTS }], [EndGameCheckReplySchema, { gaps: [GAP] }], [EndGameAttackReplySchema, ATTACK]] as const;
    for (const [schema, reply] of forms) {
      expect(schema.safeParse(reply).success).toBe(true);
      expect(schema.safeParse({ ...reply, extra: 1 }).success).toBe(false);
      for (const name of Object.keys(reply)) {
        const { [name]: _gone, ...rest } = reply as Record<string, unknown>;
        expect(schema.safeParse(rest).success, name).toBe(false);
      }
    }
    expect(EndGameAttackReplySchema.safeParse(NOTHING).success).toBe(true);
  });
});
