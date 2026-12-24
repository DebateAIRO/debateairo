// tests/unit/cleaned-version-sweep.test.ts
// The site preparing a version that can go public (apps/api cleaned-version/prepare.ts), with the database and the AIs stood in for. Every
// name is made up, and no AI is asked anything.
import { describe, expect, it } from "vitest";
import type { CleanedVersionBegun, CleanedVersionCurrent, CleanedVersionRefusal } from "@debateai/db";
import { digCheckCallValue } from "@debateai/judgement";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import { CLEANED_VERSION_MADE_WITH, createCleanedVersionSweep, joinedRefusals, type CleanableCopy, type CleanedVersionSweepDeps, type KeptVersion } from "../../apps/api/src/cleaned-version/prepare.js";
import { cleanedCopyOf } from "../../apps/api/src/cleaned-version/page.js";
import { agreedCopyDigestOf } from "../../apps/api/src/publications.js";
import { PublicationJudgeFailure, type PublicationCheckResult, type PublicationJudgePort } from "../../apps/api/src/publication-check/check.js";
import type { PublicDebate } from "../../packages/contract/src/index.js";
import { standInReply } from "../../tools/clean-trial/stand-in.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

const NAME = "Ilinca Vrabiescu";
const RUN = "00000000-0000-4000-8000-000000000001", PROPOSAL = "00000000-0000-4000-8000-000000000002";
const debate = (() => {
  const made = structuredClone(publicReadsDebate()) as PublicDebate;
  made.answer.nodes![0]!.claim = `${NAME} has run the bakery at the corner since the spring.`;
  return made;
})();
const ANSWERS = { details: [{ reason: "PRIVATE_PERSON" as const, role: "TENANT" as const, forms: [NAME] }], edits: [{ words: NAME, role: "TENANT" as const, put: "the tenant" }] };
const reply = (packet: PromptPacket): string => JSON.stringify({ call: digCheckCallValue(packet), ...standInReply(ANSWERS, packet, "en") });
const REFUSED: readonly CleanedVersionRefusal[] = [{ kind: "ARGUMENTS", refusedFor: ["PERSONAL"] }];

const digestOf = (copy: PublicDebate): string => agreedCopyDigestOf(copy, copy.author_pseudonym);
function site(over: Readonly<{ ai?: (packet: PromptPacket, nth: number) => string; check?: (...asked: Parameters<CleanedVersionSweepDeps["contentCheck"]>) => PublicationCheckResult | Promise<PublicationCheckResult>; copy?: () => CleanableCopy | "LATER" | null;
  hold?: (nth: number) => boolean; mayAsk?: () => boolean; madeBefore?: boolean; useless?: number; language?: string; refusedVersions?: readonly string[] }> = {}) {
  const state = { state: "PREPARING", parts: new Map<string, unknown>(), sends: 0, useless: over.useless ?? 0, content: null as KeptVersion | null, outcome: null as string | null, refused: REFUSED,
    next: [] as number[], outOfDate: [] as string[], sent: 0, holds: 0, charged: { PERSON: [] as string[], SITE: [] as string[] }, asking: "", checked: [] as PublicDebate[], log: [] as string[], begun: [] as unknown[], tries: 0, due: true };
  const text = over.language === undefined ? debate : { ...debate, language: over.language } as PublicDebate;
  const copy: CleanableCopy = { debate: text, digest: "a".repeat(64), answerId: "answer-1", answerVersion: 1, digestOf };
  const port = (providerRef: string): PublicationJudgePort => ({ providerRef, modelId: `${providerRef}-model`, async complete({ packet }) {
    state.sent += 1;
    state.asking = packet === null ? "" : readPromptFrame(packet).contractId.includes("clean-check") ? "CHECK" : "PROPOSE";
    return { text: over.ai?.(packet, state.sent) ?? reply(packet), usage: { input_tokens: 100, output_tokens: 10 } };
  } });
  const deps: CleanedVersionSweepDeps = {
    proposals: {
      readStand: async () => "b".repeat(64),
      begin: async (input): Promise<CleanedVersionBegun> => { state.begun.push(input); state.state = "OUT_OF_DATE"; return { outcome: "NEW", proposal_id: input.newProposalId, round: 2 }; },
      readDue: async () => state.due && state.state === "PREPARING" ? [RUN] : [],
      takeTry: async () => { if (!state.due) return null; state.due = false; state.tries += 1; return { try_id: "t", proposal_id: PROPOSAL, owner_ref: "o", user_id: "u", tries: state.tries }; },
      holdTry: async () => { state.holds += 1; return over.hold?.(state.holds) ?? true; },
      endTry: async (_id, _try, seconds) => { state.next.push(seconds); return true; },
      readCurrent: async () => ({ proposal_id: PROPOSAL, answer_id: "answer-1", answer_version: 1, copy_digest: copy.digest, debate_stand: "b".repeat(64), refused: state.refused, possibly_illegal: false,
        sends: state.sends, useless_answers: state.useless, made_before: over.madeBefore === true, refused_versions: over.refusedVersions ?? [], changed: false, part_answers: [...state.parts].map(([call_key, content]) => ({ call_key, content })) }) as unknown as CleanedVersionCurrent,
      recordPartAnswer: async ({ callKey, sends, content }) => { state.parts.set(callKey, content); state.sends += sends; return "RECORDED"; },
      noteUnanswered: async (_id, sends, useless) => { state.sends += sends; state.useless += useless; return true; },
      finish: async (_id, finished) => { state.state = finished.outcome === "READY" ? "OFFERED" : "NOT_POSSIBLE"; state.outcome = finished.outcome; if ("content" in finished) state.content = finished.content as unknown as KeptVersion; return "STORED"; },
      markOutOfDate: async (_run, digest) => { state.outOfDate.push(digest); state.state = "OUT_OF_DATE"; return true; },
      settle: async () => ({ last: null, changed: 0, removed: 0 }) as never
    } as CleanedVersionSweepDeps["proposals"],
    seal: async (_run, _carrier, _id, value) => value as never,
    open: async (_run, _carrier, _id, content) => content,
    copyOf: async () => over.copy === undefined ? copy : over.copy(),
    ais: () => ({ ports: [port("one"), port("two")], mayAsk: async () => over.mayAsk?.() ?? true }),
    companyOf: (port) => port.providerRef,
    contentCheck: (ports, earlier) => ({ check: async ({ snapshot }) => { state.checked.push(snapshot); return await over.check?.(ports, earlier) ?? { outcome: "ALLOW" }; } }),
    chargeOf: ({ inputTokens }) => inputTokens,
    recordSpend: async ({ payer }) => { state.charged[payer].push(state.asking); },
    log: (event, detail) => { state.log.push(JSON.stringify({ event, ...detail })); }
  };
  const sweep = createCleanedVersionSweep(deps);
  return { state, copy, run: async () => { state.due = true; sweep.wake(); await sweep.idle(); } };
}

describe("the site prepares a version by itself", () => {
  it("offers it only once the whole cleaned copy passed the check of every public debate, and tells no name to the log", async () => {
    const { state, copy, run } = site();
    await run();
    expect(state.outcome).toBe("READY");
    expect(state.checked).toHaveLength(1);
    expect(state.checked[0]).toEqual(cleanedCopyOf(copy.debate, state.content!.version));
    expect(state.content!.cleaned_digest).toBe(digestOf(state.checked[0]!));
    expect(JSON.stringify(state.checked)).not.toContain("Vrabiescu");
    expect(state.content!.changes).toEqual([{ kind: "ARGUMENTS", reason: "PRIVATE_PERSON", before: debate.answer.nodes![0]!.claim, after: expect.not.stringContaining("Ilinca") }]);
    expect(state.charged).toEqual({ PERSON: ["PROPOSE", "CHECK"], SITE: [] });
    expect(state.log.join()).not.toMatch(/Ilinca|Vrabiescu|bakery/u);
  });

  it("after a restart asks only what it had not been answered", async () => {
    const whole = site();
    await whole.run();
    const broken = site({ ai: (packet, nth) => { if (nth > 1) throw new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED"); return reply(packet); } });
    await broken.run();
    expect(broken.state.next).toEqual([60]);
    const kept = broken.state.parts.size;
    expect(kept).toBe(1);
    const after = site();
    for (const [key, value] of broken.state.parts) after.state.parts.set(key, value);
    await after.run();
    expect(after.state.outcome).toBe("READY");
    expect(after.state.sent).toBe(whole.state.sent - kept);
  });

  it("sends nothing more once the debate is deleted, changed, or another server's", async () => {
    const { state, run } = site({ hold: (nth) => nth < 3 });
    await run();
    expect(state.sent).toBeLessThanOrEqual(1);
    expect(state.next).toEqual([]);
    expect(state.outcome).toBeNull();
    const changed = site({ copy: () => ({ debate, digest: "c".repeat(64), answerId: "answer-1", answerVersion: 1, digestOf }) });
    await changed.run();
    expect([changed.state.sent, changed.state.outOfDate]).toEqual([0, ["c".repeat(64)]]);
    const gone = site({ copy: () => null });
    await gone.run();
    expect([gone.state.sent, gone.state.state]).toEqual([0, "OUT_OF_DATE"]);
    const unread = site({ copy: () => "LATER" });
    await unread.run();
    expect([unread.state.sent, unread.state.state, unread.state.next]).toEqual([0, "PREPARING", [60]]);
  });

  it("a cleaned copy the check refused before is refused again without asking it", async () => {
    const first = site();
    await first.run();
    const refusedVersions = [first.state.content!.cleaned_digest];
    const again = site({ refusedVersions });
    await again.run();
    expect([again.state.checked, again.state.outcome]).toEqual([[], null]);
    expect(again.state.begun).toEqual([expect.objectContaining({ refusedVersion: refusedVersions[0], refused: REFUSED })]);
  });

  it("asks nobody while every AI's gate is shut, and tries again later", async () => {
    const { state, run } = site({ mayAsk: () => false });
    await run();
    expect([state.sent, state.next]).toEqual([0, [60]]);
  });

  it("a cleaned copy the check refuses is offered to nobody: it is made again with both refusals; one the check could not read waits", async () => {
    const refused = site({ check: () => ({ outcome: "BLOCK", statement: { ground: "TERMS_BREACH" } as never, refused: [{ kind: "STORY", refusedFor: ["PERSONAL"] }] }) });
    await refused.run();
    expect(refused.state.content).toBeNull();
    expect(refused.state.begun).toEqual([expect.objectContaining({ refusedVersion: digestOf(refused.state.checked[0]!), madeWith: CLEANED_VERSION_MADE_WITH,
      refused: [{ kind: "ARGUMENTS", refusedFor: ["PERSONAL"] }, { kind: "STORY", refusedFor: ["PERSONAL"] }] })]);
    const waits = site({ check: () => ({ outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" }) });
    await waits.run();
    expect([waits.state.content, waits.state.next, waits.state.sends]).toEqual([null, [60], waits.state.sent + 1]);
  });

  /** Each AI's answer to a call it was not asked before is of no use; the same call sent again is answered. */
  const firstOfEachUseless = () => {
    const asked = new Set<string>();
    return (packet: PromptPacket): string => { const key = JSON.stringify(packet); if (asked.has(key)) return reply(packet); asked.add(key); return "no"; };
  };

  it("the person pays for one proposing answer and one check of it; what is asked again, in this round or a later one, is the site's", async () => {
    const again = site({ ai: firstOfEachUseless() });
    await again.run();
    expect([again.state.outcome, again.state.sent, again.state.useless]).toEqual(["READY", 4, 2]);
    expect(again.state.charged.PERSON).toEqual(["PROPOSE", "CHECK"]);
    expect(again.state.charged.SITE).toHaveLength(2);
    // Another round for the same text: the person has paid for it already.
    const round = site({ madeBefore: true });
    await round.run();
    expect([round.state.outcome, round.state.charged]).toEqual(["READY", { PERSON: [], SITE: ["PROPOSE", "CHECK"] }]);
    // After a restart, the task whose answer is kept is not paid for again.
    const broken = site({ ai: (packet, nth) => { if (nth > 1) throw new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED"); return reply(packet); } });
    await broken.run();
    expect(broken.state.charged).toEqual({ PERSON: ["PROPOSE"], SITE: [] });
    const kept = [...broken.state.parts][0]!;
    const after = site();
    after.state.parts.set(kept[0], kept[1]);
    await after.run();
    expect(after.state.charged).toEqual({ PERSON: ["CHECK"], SITE: [] });
  });

  it("looks for no version any more after eight answers of no use, over every round for the text, and the person pays none of them", async () => {
    const never = site({ ai: () => "no" });
    for (let round = 0; round < 20 && never.state.outcome === null; round += 1) await never.run();
    expect([never.state.outcome, never.state.sent, never.state.useless]).toEqual(["CANNOT", 8, 8]);
    expect([never.state.charged.PERSON, never.state.charged.SITE.length]).toEqual([[], 8]);
    // An AI that replies and declines, or is cut off, answered too; it told no usage, so there is no charge to write.
    const cutOff = site({ ai: () => { throw new PublicationJudgeFailure("JUDGE_ANSWER_SCHEMA", false, false, false, false, true); } });
    for (let round = 0; round < 20 && cutOff.state.outcome === null; round += 1) await cutOff.run();
    expect([cutOff.state.outcome, cutOff.state.sent]).toEqual(["CANNOT", 8]);
    const spentBefore = site({ useless: 8, madeBefore: true });
    await spentBefore.run();
    expect([spentBefore.state.outcome, spentBefore.state.sent]).toEqual(["CANNOT", 0]);
  });

  it("an AI that does not answer is no such answer: the work waits for it, and it is not said that no version could be made", async () => {
    const silent = site({ ai: () => { throw new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED"); } });
    for (let round = 0; round < 8; round += 1) await silent.run();
    expect([silent.state.outcome, silent.state.useless, silent.state.state]).toEqual([null, 0, "PREPARING"]);
    expect(silent.state.sends).toBe(silent.state.sent);
    // The site's cost has an end even then, and still nothing says that no version could be made.
    for (let round = 0; round < 60 && silent.state.state === "PREPARING"; round += 1) await silent.run();
    expect([silent.state.outcome, silent.state.state, silent.state.charged]).toEqual([null, "OUT_OF_DATE", { PERSON: [], SITE: [] }]);
    expect(silent.state.sent).toBeLessThan(65);
    const stopped = site({ ai: () => { throw new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", false, true); } });
    await stopped.run();
    expect([stopped.state.sent, stopped.state.next]).toEqual([1, [60]]);
  });

  it("a check of the finished version that answers and never usably ends it too; what it allowed stands for the next try, and a check nobody answered does not count", async () => {
    const seen: number[] = [];
    let more = true;
    const checks = site({ check: async ([port], { allowedBefore, allowed }) => {
      seen.push(allowedBefore.size);
      await port!.complete({ packet: null, signal: null } as never).catch(() => undefined);
      if (more) allowed("part 1");
      more = false;
      return { outcome: "UNAVAILABLE", cause: "JUDGE_ANSWER_SCHEMA" };
    }, ai: (packet) => packet === null ? "no" : reply(packet) });
    for (let round = 0; round < 20 && checks.state.outcome === null; round += 1) await checks.run();
    expect([checks.state.outcome, seen]).toEqual(["CANNOT", [0, 1, 1, 1, 1, 1, 1, 1, 1]]);
    expect(checks.state.charged).toEqual({ PERSON: ["PROPOSE", "CHECK"], SITE: [] });
    const nobody = site({ check: () => ({ outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" }) });
    for (let round = 0; round < 12; round += 1) await nobody.run();
    expect([nobody.state.outcome, nobody.state.useless]).toEqual([null, 0]);
  });

  it("a debate whose language is not known asks no AI at all, and says that no version could be made", async () => {
    const { state, run } = site({ language: "und" });
    await run();
    expect([state.outcome, state.sent]).toEqual(["CANNOT", 0]);
  });

  it("joins two refusals without losing a kind or a reason", () => {
    expect(joinedRefusals([{ kind: "STORY", refusedFor: ["UNSURE"] }], [{ kind: "STORY", refusedFor: ["PERSONAL"] }, { kind: "SUMMARY", refusedFor: ["CONTENT"] }]))
      .toEqual([{ kind: "STORY", refusedFor: ["UNSURE", "PERSONAL"] }, { kind: "SUMMARY", refusedFor: ["CONTENT"] }]);
  });
});
