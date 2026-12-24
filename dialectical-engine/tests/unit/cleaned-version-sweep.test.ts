// tests/unit/cleaned-version-sweep.test.ts
// The site preparing a version that can go public (apps/api cleaned-version/prepare.ts), with the database and the AIs stood in for. Every
// name is made up, and no AI is asked anything.
import { describe, expect, it } from "vitest";
import type { CleanedVersionBegun, CleanedVersionCurrent, CleanedVersionRefusal } from "@debateai/db";
import { digCheckCallValue } from "@debateai/judgement";
import type { PromptPacket } from "@debateai/providers";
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
function site(over: Readonly<{ ai?: (packet: PromptPacket, nth: number) => string; check?: () => PublicationCheckResult; copy?: () => CleanableCopy | "LATER" | null;
  hold?: (nth: number) => boolean; mayAsk?: () => boolean; sendsMost?: number }> = {}) {
  const state = { state: "PREPARING", parts: new Map<string, unknown>(), sends: 0, content: null as KeptVersion | null, outcome: null as string | null, refused: REFUSED,
    next: [] as number[], outOfDate: [] as string[], sent: 0, holds: 0, spent: 0, checked: [] as PublicDebate[], log: [] as string[], begun: [] as unknown[], tries: 0, due: true };
  const copy: CleanableCopy = { debate, digest: "a".repeat(64), answerId: "answer-1", answerVersion: 1, digestOf };
  const port = (providerRef: string): PublicationJudgePort => ({ providerRef, modelId: `${providerRef}-model`, async complete({ packet }) {
    state.sent += 1;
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
        sends: state.sends, changed: false, part_answers: [...state.parts].map(([call_key, content]) => ({ call_key, content })) }) as unknown as CleanedVersionCurrent,
      recordPartAnswer: async ({ callKey, sends, content }) => { state.parts.set(callKey, content); state.sends += sends; return "RECORDED"; },
      noteUnanswered: async (_id, sends) => { state.sends += sends; return true; },
      finish: async (_id, finished) => { state.state = finished.outcome === "READY" ? "OFFERED" : "NOT_POSSIBLE"; state.outcome = finished.outcome; if ("content" in finished) state.content = finished.content as unknown as KeptVersion; return "STORED"; },
      markOutOfDate: async (_run, digest) => { state.outOfDate.push(digest); state.state = "OUT_OF_DATE"; return true; },
      settle: async () => ({ last: null, changed: 0, removed: 0 }) as never
    } as CleanedVersionSweepDeps["proposals"],
    seal: async (_run, _carrier, _id, value) => value as never,
    open: async (_run, _carrier, _id, content) => content,
    copyOf: async () => over.copy === undefined ? copy : over.copy(),
    ais: () => ({ ports: [port("one"), port("two")], mayAsk: async () => over.mayAsk?.() ?? true }),
    companyOf: (port) => port.providerRef,
    contentCheck: () => ({ check: async ({ snapshot }) => { state.checked.push(snapshot); return over.check?.() ?? { outcome: "ALLOW" }; } }),
    recordSpend: async ({ inputTokens }) => { state.spent += inputTokens; return inputTokens; },
    log: (event, detail) => { state.log.push(JSON.stringify({ event, ...detail })); },
    defaults: { sendsMost: over.sendsMost ?? 60 }
  };
  return { state, copy, run: async () => { state.due = true; const sweep = createCleanedVersionSweep(deps); sweep.wake(); await sweep.idle(); } };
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
    expect(state.spent).toBe(state.sent * 100);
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

  it("asks nobody while every AI's gate is shut, and tries again later", async () => {
    const { state, run } = site({ mayAsk: () => false });
    await run();
    expect([state.sent, state.next]).toEqual([0, [60]]);
  });

  it("a cleaned copy the check refuses is offered to nobody: it is made again with both refusals; one the check could not read waits", async () => {
    const refused = site({ check: () => ({ outcome: "BLOCK", statement: { ground: "TERMS_BREACH" } as never, refused: [{ kind: "STORY", refusedFor: ["PERSONAL"] }] }) });
    await refused.run();
    expect(refused.state.content).toBeNull();
    expect(refused.state.begun).toEqual([expect.objectContaining({ versionRefused: true, madeWith: CLEANED_VERSION_MADE_WITH,
      refused: [{ kind: "ARGUMENTS", refusedFor: ["PERSONAL"] }, { kind: "STORY", refusedFor: ["PERSONAL"] }] })]);
    const waits = site({ check: () => ({ outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" }) });
    await waits.run();
    expect([waits.state.content, waits.state.next, waits.state.sends]).toEqual([null, [60], waits.state.sent + 1]);
  });

  it("gives up after so many paid calls that brought nothing, and stops at the gate's money stop at once", async () => {
    const useless = site({ ai: () => "no", sendsMost: 5 });
    for (let round = 0; round < 6 && useless.state.outcome === null; round += 1) await useless.run();
    expect(useless.state.outcome).toBe("CANNOT");
    expect(useless.state.sent).toBeLessThanOrEqual(9);
    const stopped = site({ ai: () => { throw new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", false, true); } });
    await stopped.run();
    expect([stopped.state.sent, stopped.state.next]).toEqual([1, [60]]);
  });

  it("joins two refusals without losing a kind or a reason", () => {
    expect(joinedRefusals([{ kind: "STORY", refusedFor: ["UNSURE"] }], [{ kind: "STORY", refusedFor: ["PERSONAL"] }, { kind: "SUMMARY", refusedFor: ["CONTENT"] }]))
      .toEqual([{ kind: "STORY", refusedFor: ["UNSURE", "PERSONAL"] }, { kind: "SUMMARY", refusedFor: ["CONTENT"] }]);
  });
});
