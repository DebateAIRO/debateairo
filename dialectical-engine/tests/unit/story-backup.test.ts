import { describe, expect, it } from "vitest";
import {
  DAILY_COST_ENVELOPE_REACHED,
  PERSON_ALLOWANCE_REACHED,
  RUN_COST_ENVELOPE_MONEY_REACHED,
  STORY_COST_ENVELOPE_REACHED
} from "@debateai/budget";
import { TypedDomainError } from "@debateai/kernel";
import {
  PROVIDER_CONTENT_LENGTH_EXCEEDED,
  ProviderCallFailedError,
  ProviderContentUnacceptedError,
  type ProviderGateway
} from "@debateai/providers";
import {
  STORY_BACKUP_SIGNALS,
  STORY_BACKUP_USED,
  STORY_CHECKER_BACKUP_SIGNALS,
  STORY_CHECKER_BACKUP_UNAVAILABLE,
  STORY_CHECKER_BACKUP_USED,
  correctedByWhoeverCan,
  otherWritersOf,
  pickBackupChecker,
  pickBackupStoryteller,
  runWithBackupWriters,
  storyBackupCheckerOf,
  storyBackupSignalOf,
  storyCheckerBackupSignalOf,
  type RevisionStandIns,
  type StoryBackupCandidate
} from "@debateai/story";
import { CALL_LANE_HELD_BACK, CALL_LANE_STOPPED } from "../../apps/runner/src/call-scheduler.js";
import { RUN_MONTH_PAUSED } from "../../apps/runner/src/month-pause.js";
import { RUN_HANDOVER_IMPOSSIBLE } from "../../apps/runner/src/run-replay.js";

/**
 * Engine redesign R1d (spec 2026-10-15 §7.2 item 11, P4.6, G7; R1d decision 5): a backup storyteller only when the first
 * really cannot provide the story. Four signals, each read off the typed error the round-1 write threw; every other
 * ending (money, the attempt allowance, the call lane, an erased run, anything unknown) is no signal and no backup.
 */
describe("the backup storyteller's four signals", () => {
  it("names exactly four signals, frozen, and one record code", () => {
    expect(STORY_BACKUP_SIGNALS).toEqual(["UNREACHABLE", "TOO_SLOW", "OUT_OF_ROOM", "UNUSABLE"]);
    expect(Object.isFrozen(STORY_BACKUP_SIGNALS)).toBe(true);
    expect(STORY_BACKUP_USED).toBe("STORY_BACKUP_USED");
  });

  it("reads each signal from a constructed error of its class", () => {
    expect(storyBackupSignalOf(new ProviderCallFailedError(new Error("socket hang up"), 2, "FAILED", "ledger:dead")))
      .toBe("UNREACHABLE");
    expect(storyBackupSignalOf(new ProviderCallFailedError(new Error("deadline"), 2, "TIMED_OUT", "ledger:slow")))
      .toBe("TOO_SLOW");
    expect(storyBackupSignalOf(new ProviderContentUnacceptedError(
      2, PROVIDER_CONTENT_LENGTH_EXCEEDED, "cut off at the token ceiling", "artifact:cut", "ledger:cut",
      { cutOffs: 2, lastAtLowestLevel: true }
    ))).toBe("OUT_OF_ROOM");
    expect(storyBackupSignalOf(new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "[]", "artifact:bad", "ledger:bad")))
      .toBe("UNUSABLE");
    expect(storyBackupSignalOf(new ProviderContentUnacceptedError(2, "PARSE_FAILED", "not json", "artifact:bad", "ledger:bad")))
      .toBe("UNUSABLE");
  });

  // A writer's call that ended cut off at its output limit is out of room however often it was cut and at whatever thinking
  // level: the gateway sends a cut-off again inside the same call while it has a send left, so a refusal reaches the writer only
  // once the call is over. This used to wait for two cut-offs, the second at the lowest level, and so left a writer cut off in
  // its only send, or cut off twice with room to think left, with no backup while other companies stood unasked.
  it("a call that ended cut off is out of room, however often it was cut; a repair try cut off after another refusal is unusable", () => {
    const cut = (attempts: number, facts?: { cutOffs: number; lastAtLowestLevel: boolean }) => new ProviderContentUnacceptedError(
      attempts, PROVIDER_CONTENT_LENGTH_EXCEEDED, "cut off at the token ceiling", "artifact:cut", "ledger:cut", facts ?? null);
    expect(storyBackupSignalOf(cut(2, { cutOffs: 2, lastAtLowestLevel: true }))).toBe("OUT_OF_ROOM");
    // The one send of a call that may send once, cut off.
    expect(storyBackupSignalOf(cut(1, { cutOffs: 1, lastAtLowestLevel: false }))).toBe("OUT_OF_ROOM");
    expect(storyBackupSignalOf(cut(1, { cutOffs: 1, lastAtLowestLevel: true }))).toBe("OUT_OF_ROOM");
    // Two cut-offs, the second above the lowest level (thinking left the answer its room, so LG-B did not lower it).
    expect(storyBackupSignalOf(cut(2, { cutOffs: 2, lastAtLowestLevel: false }))).toBe("OUT_OF_ROOM");
    // A cut-off whose facts the gateway did not give (a wrapper's own refusal): still a call that ended cut off.
    expect(storyBackupSignalOf(cut(2))).toBe("OUT_OF_ROOM");
    // An earlier try was refused for another reason and the repair try after it was cut off (the same AI's follow-up,
    // or a full re-ask off the preview): the reply stayed unusable after repair, signal (d).
    expect(storyBackupSignalOf(cut(2, { cutOffs: 1, lastAtLowestLevel: false }))).toBe("UNUSABLE");
    expect(storyBackupSignalOf(cut(3, { cutOffs: 2, lastAtLowestLevel: false }))).toBe("UNUSABLE");
    // Two cut-offs, the last at the lowest level, after a refusal of another kind: out of room, as it always was.
    expect(storyBackupSignalOf(cut(3, { cutOffs: 2, lastAtLowestLevel: true }))).toBe("OUT_OF_ROOM");
  });

  it("gives no signal for money, the attempt allowance, the call lane, an erased run, or anything unknown", () => {
    const codes = [
      STORY_COST_ENVELOPE_REACHED,
      RUN_COST_ENVELOPE_MONEY_REACHED,
      DAILY_COST_ENVELOPE_REACHED,
      PERSON_ALLOWANCE_REACHED,
      "CALL_BUDGET_EXHAUSTED",
      "CALL_LANE_STOPPED",
      "CALL_LANE_HELD_BACK",
      "PRIVATE_CONTENT_ERASED",
      // LG-A: the structure-repair wrapper passes the run's attempt ceiling through unchanged.
      "RUN_COST_ENVELOPE_EXHAUSTED"
    ];
    for (const code of codes) expect(storyBackupSignalOf(new TypedDomainError(code, "refused"))).toBeNull();
    // Pre-flight PF-D6.1: a money stop the structure-repair call met keeps its name (structure-repair.ts passed stops),
    // so it reaches here as the stop itself — tests/unit/lg-a-repair-wiring.test.ts pins the wrapper's side.
    expect(storyBackupSignalOf(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "refused"))).toBeNull();
    expect(storyBackupSignalOf(new Error("plain"))).toBeNull();
    expect(storyBackupSignalOf(undefined)).toBeNull();
    expect(storyBackupSignalOf("TIMED_OUT")).toBeNull();
    expect(storyBackupSignalOf({ lastOutcome: "TIMED_OUT" })).toBeNull();
  });
});

describe("the backup storyteller's pick", () => {
  const member = (providerRef: string, maker: string): StoryBackupCandidate => Object.freeze({
    provider: { call: async () => { throw new Error("unused"); } } as ProviderGateway, providerRef, maker
  });
  const A = member("provider:a", "maker x");
  const B = member("provider:b", "maker y");
  const C = member("provider:c", "maker z");
  const D = member("provider:d", "maker w");
  const A2 = member("provider:a2", "maker x");
  const pick = (candidates: readonly StoryBackupCandidate[], first: string, checker: string) =>
    pickBackupStoryteller({ candidates, firstRef: first, checkerRef: checker });

  it("skips the first storyteller's maker and the checker's maker, and returns the member's own gateway", () => {
    const chosen = pick([A, B, A2, C], A.providerRef, B.providerRef);
    expect(chosen).toEqual({ provider: C.provider, providerRef: "provider:c" });
    expect(chosen?.provider).toBe(C.provider);
    // The role maker carries no maker name: it is a StoryRoleMaker.
    expect(Object.keys(chosen ?? {}).sort()).toEqual(["provider", "providerRef"]);
  });

  it("keeps the given order", () => {
    expect(pick([A, B, D, C], A.providerRef, B.providerRef)?.providerRef).toBe("provider:d");
    expect(pick([A, B, C, D], A.providerRef, B.providerRef)?.providerRef).toBe("provider:c");
  });

  it("returns null when every candidate shares a maker with the first storyteller or the checker", () => {
    expect(pick([A, B, A2], A.providerRef, B.providerRef)).toBeNull();
    expect(pick([], A.providerRef, B.providerRef)).toBeNull();
  });

  it("a ref not among the candidates excludes only itself", () => {
    // The first storyteller was the register's out-of-panel ref: its maker is unknown, so only B (the checker's maker) is skipped.
    expect(pick([A, B, C], "provider:off-panel", B.providerRef)?.providerRef).toBe("provider:a");
    // The checker is not a candidate: only the first storyteller's maker is skipped.
    expect(pick([A, A2, B, C], A.providerRef, "provider:sealed-checker")?.providerRef).toBe("provider:b");
    // Neither is a candidate: the first candidate serves.
    expect(pick([A, B], "provider:off-panel", "provider:sealed-checker")?.providerRef).toBe("provider:a");
  });

  // Whole-branch review Minor 1 (ruling W1; Review Focus 5): the maker rule reads the RESOLVED roles' makers from every
  // claim-eligible member of the run, before the sit-out filter, so a role whose ref the filter (or the panel) left out of
  // the candidates still excludes its maker.
  const makersOf = (members: readonly StoryBackupCandidate[]) =>
    members.map((candidate) => Object.freeze({ providerRef: candidate.providerRef, maker: candidate.maker }));

  it("the first storyteller benched: a second ref of the same maker, not benched, is never picked", () => {
    // The sit-out book benched A (the first storyteller): the runner leaves A out of the candidates, not out of the makers.
    const chosen = pickBackupStoryteller({
      candidates: [B, A2, C], firstRef: A.providerRef, checkerRef: B.providerRef, makers: makersOf([A, B, A2, C])
    });
    expect(chosen?.providerRef).toBe("provider:c");
    expect(pickBackupStoryteller({
      candidates: [B, A2], firstRef: A.providerRef, checkerRef: B.providerRef, makers: makersOf([A, B, A2])
    })).toBeNull();
  });

  it("a role ref outside the panel (rotation off: the register's checker ref) still excludes its maker", () => {
    // The register's checker ref is claim-eligible but not a panel member: never a candidate, still a known maker.
    const sealedChecker = Object.freeze({ providerRef: "provider:sealed-checker", maker: "maker y" });
    const chosen = pickBackupStoryteller({
      candidates: [A, B, C], firstRef: A.providerRef, checkerRef: sealedChecker.providerRef,
      makers: [...makersOf([A, B, C]), sealedChecker]
    });
    expect(chosen?.providerRef).toBe("provider:c");
  });
});

/**
 * The backup checker's signals: the backup writer's four, read by the same function, and one of its own. A checker's call site is
 * used once in one copy of a run, so its allowance can only be spent when an earlier copy spent it (SPENT_EARLIER): a resumed run
 * then reaches the same backup again. Every way a call ends that another model would meet as well is no signal.
 *
 * A checker's call that ended cut off is OUT_OF_ROOM however often it was cut, as a writer's is.
 */
describe("the backup checker's signals", () => {
  it("names the four writer's signals and SPENT_EARLIER, frozen, and two log codes", () => {
    expect(STORY_CHECKER_BACKUP_SIGNALS).toEqual(["UNREACHABLE", "TOO_SLOW", "OUT_OF_ROOM", "UNUSABLE", "SPENT_EARLIER"]);
    expect(Object.isFrozen(STORY_CHECKER_BACKUP_SIGNALS)).toBe(true);
    expect([STORY_CHECKER_BACKUP_USED, STORY_CHECKER_BACKUP_UNAVAILABLE]).toEqual(["STORY_CHECKER_BACKUP_USED", "STORY_CHECKER_BACKUP_UNAVAILABLE"]);
  });

  it("reads the writer's four signals exactly as the writer's rule does", () => {
    const failures: readonly unknown[] = [
      new ProviderCallFailedError(new Error("socket hang up"), 2, "FAILED", "ledger:dead"),
      new ProviderCallFailedError(new Error("deadline"), 2, "TIMED_OUT", "ledger:slow"),
      new ProviderContentUnacceptedError(2, PROVIDER_CONTENT_LENGTH_EXCEEDED, "cut off", "artifact:cut", "ledger:cut", { cutOffs: 2, lastAtLowestLevel: true }),
      new ProviderContentUnacceptedError(2, PROVIDER_CONTENT_LENGTH_EXCEEDED, "cut off", "artifact:cut", "ledger:cut", { cutOffs: 1, lastAtLowestLevel: false }),
      new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "[]", "artifact:bad", "ledger:bad"),
      new ProviderContentUnacceptedError(2, "PARSE_FAILED", "not json", "artifact:bad", "ledger:bad")
    ];
    expect(failures.map(storyCheckerBackupSignalOf)).toEqual(failures.map(storyBackupSignalOf));
    expect(failures.map(storyCheckerBackupSignalOf)).toEqual(["UNREACHABLE", "TOO_SLOW", "OUT_OF_ROOM", "UNUSABLE", "UNUSABLE", "UNUSABLE"]);
  });

  it("a checker's call that ended cut off is OUT_OF_ROOM however often it was cut, by the writer's rule too", () => {
    const cut = (attempts: number, facts: { cutOffs: number; lastAtLowestLevel: boolean } | null) => new ProviderContentUnacceptedError(
      attempts, PROVIDER_CONTENT_LENGTH_EXCEEDED, "cut off at the token ceiling", "artifact:cut", "ledger:cut", facts);
    const endings = [
      // The one send of a call that may send once, cut off: the report's check on a shared gate.
      cut(1, { cutOffs: 1, lastAtLowestLevel: true }),
      cut(1, { cutOffs: 1, lastAtLowestLevel: false }),
      // Cut off twice, the second above the lowest thinking level.
      cut(2, { cutOffs: 2, lastAtLowestLevel: false }),
      // The gateway gave no facts (a wrapper's own refusal).
      cut(1, null)
    ];
    expect(endings.map(storyBackupSignalOf)).toEqual(["OUT_OF_ROOM", "OUT_OF_ROOM", "OUT_OF_ROOM", "OUT_OF_ROOM"]);
    expect(endings.map(storyCheckerBackupSignalOf)).toEqual(["OUT_OF_ROOM", "OUT_OF_ROOM", "OUT_OF_ROOM", "OUT_OF_ROOM"]);
  });

  it("SPENT_EARLIER for the call site's own allowance, which the writer's rule does not read", () => {
    const spent = new TypedDomainError("CALL_BUDGET_EXHAUSTED", "subject");
    expect(storyCheckerBackupSignalOf(spent)).toBe("SPENT_EARLIER");
    expect(storyBackupSignalOf(spent)).toBeNull();
  });

  it("gives no signal for any way a call ends that another model would meet too", () => {
    const codes = [
      // Money: the story's own ceiling (the closing's reserve refuses with it too), the run's, the day's, the person's.
      STORY_COST_ENVELOPE_REACHED, RUN_COST_ENVELOPE_MONEY_REACHED, DAILY_COST_ENVELOPE_REACHED, PERSON_ALLOWANCE_REACHED,
      // The run's attempt ceiling, and a charge that cannot be counted.
      "RUN_COST_ENVELOPE_EXHAUSTED", "PROVIDER_USAGE_UNREPORTED", "COST_ENVELOPE_CHARGE_UNREPRESENTABLE",
      // The run's lane, its content, its claim, its time, its release, the month wall, a hand-over that cannot go on.
      CALL_LANE_STOPPED, CALL_LANE_HELD_BACK, "PRIVATE_CONTENT_ERASED", "RUNNER_CLAIM_LOST", "RUNNER_TIME_LIMIT_REACHED", "RUNNER_RETIRING",
      RUN_MONTH_PAUSED, RUN_HANDOVER_IMPOSSIBLE,
      // A reply the gateway took that a parser then refused, a dependency that broke its contract, a checker that answered badly.
      "PATH_REWRITE_CHECKER_CONTENT_INVALID", "PATH_OUTCOME_CHECKER_CONTENT_INVALID", "INVESTIGATION_REPORT_CHECKER_CONTENT_INVALID",
      "STORY_DEPENDENCY_RESULT_INVALID", "STORY_CHECKER_OBJECTION_REQUIRED",
      // A packet the guard refused before sending, and a scope the gateway refused.
      "PROMPT_FRAME_INVALID", "STORY_PROVIDER_SCOPE_UNAUTHORIZED", "STORY_ENVELOPE_MISSING"
    ];
    for (const code of codes) expect([code, storyCheckerBackupSignalOf(new TypedDomainError(code, "refused"))]).toEqual([code, null]);
    for (const thrown of [new Error("plain"), new TypeError("x is undefined"), undefined, null, "TIMED_OUT", { code: "CALL_BUDGET_EXHAUSTED" },
      { lastOutcome: "TIMED_OUT" }]) {
      expect(storyCheckerBackupSignalOf(thrown)).toBeNull();
    }
  });
});

describe("the backup checker's pick", () => {
  const member = (providerRef: string, maker: string): StoryBackupCandidate => Object.freeze({
    provider: { call: async () => { throw new Error("unused"); } } as ProviderGateway, providerRef, maker
  });
  const WRITER = member("provider:writer", "maker w");
  const CHECKER = member("provider:checker", "maker c");
  const WRITER_TWIN = member("provider:writer-twin", "maker w");
  const OTHER = member("provider:other", "maker o");
  const FOURTH = member("provider:fourth", "maker f");
  const makersOf = (members: readonly StoryBackupCandidate[]) =>
    members.map((candidate) => Object.freeze({ providerRef: candidate.providerRef, maker: candidate.maker }));

  it("the first candidate, in order, of neither the draft's writer's company nor the failed checker's", () => {
    const chosen = pickBackupChecker({ candidates: [WRITER, CHECKER, WRITER_TWIN, OTHER, FOURTH], writerRef: WRITER.providerRef, checkerRef: CHECKER.providerRef });
    expect(chosen).toEqual({ provider: OTHER.provider, providerRef: OTHER.providerRef });
    expect(pickBackupChecker({ candidates: [FOURTH, OTHER], writerRef: WRITER.providerRef, checkerRef: CHECKER.providerRef })?.providerRef)
      .toBe(FOURTH.providerRef);
  });

  it("none of another company: null", () => {
    expect(pickBackupChecker({ candidates: [WRITER, CHECKER, WRITER_TWIN], writerRef: WRITER.providerRef, checkerRef: CHECKER.providerRef })).toBeNull();
    expect(pickBackupChecker({ candidates: [], writerRef: WRITER.providerRef, checkerRef: CHECKER.providerRef })).toBeNull();
  });

  it("after a backup writer wrote the draft, the first writer's company is avoided too", () => {
    // The first writer (maker w) failed; the backup writer (maker o) wrote the draft; the checker (maker c) failed.
    const candidates = [WRITER, CHECKER, WRITER_TWIN, OTHER, FOURTH];
    expect(pickBackupChecker({ candidates, writerRef: OTHER.providerRef, checkerRef: CHECKER.providerRef })?.providerRef).toBe(WRITER.providerRef);
    expect(pickBackupChecker({ candidates, writerRef: OTHER.providerRef, checkerRef: CHECKER.providerRef, avoidRefs: [WRITER.providerRef] })?.providerRef)
      .toBe(FOURTH.providerRef);
    expect(pickBackupChecker({ candidates: [WRITER, CHECKER, WRITER_TWIN, OTHER], writerRef: OTHER.providerRef, checkerRef: CHECKER.providerRef,
      avoidRefs: [WRITER.providerRef] })).toBeNull();
  });

  it("makers are read before the sit-out filter: a benched role still excludes its company", () => {
    // The writer sits out, so the runner leaves it out of the candidates; its twin of the same company is never picked.
    expect(pickBackupChecker({ candidates: [CHECKER, WRITER_TWIN, OTHER], writerRef: WRITER.providerRef, checkerRef: CHECKER.providerRef,
      makers: makersOf([WRITER, CHECKER, WRITER_TWIN, OTHER]) })?.providerRef).toBe(OTHER.providerRef);
    // The avoided first writer benched: its company is still avoided.
    expect(pickBackupChecker({ candidates: [CHECKER, WRITER_TWIN, OTHER, FOURTH], writerRef: OTHER.providerRef, checkerRef: CHECKER.providerRef,
      avoidRefs: [WRITER.providerRef], makers: makersOf([WRITER, CHECKER, WRITER_TWIN, OTHER, FOURTH]) })?.providerRef).toBe(FOURTH.providerRef);
  });

  it("the loop's dependency: logs the backup by codes and refs, and hands the loop the chosen maker's own check", async () => {
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const checkedWith: string[] = [];
    const dependency = storyBackupCheckerOf({
      candidates: [WRITER, CHECKER, OTHER], checkerRef: CHECKER.providerRef, step: "PATH_REWRITE",
      checkWith: (maker) => async () => { checkedWith.push(maker.providerRef); throw new Error("unused"); },
      log: (event, detail) => { logged.push({ event, detail }); }
    });
    const chosen = dependency({ round: 2, writerRef: WRITER.providerRef, signal: "TOO_SLOW" });
    expect(chosen?.providerRef).toBe(OTHER.providerRef);
    await expect(chosen!.check({ round: 2, candidate: {} as never })).rejects.toThrow("unused");
    expect(checkedWith).toEqual([OTHER.providerRef]);
    expect(logged).toEqual([{ event: STORY_CHECKER_BACKUP_USED,
      detail: { step: "PATH_REWRITE", round: 2, signal: "TOO_SLOW", firstModel: CHECKER.providerRef, backupModel: OTHER.providerRef } }]);
    // No company left: null, and the code that says so.
    const none = storyBackupCheckerOf({ candidates: [WRITER, CHECKER], checkerRef: CHECKER.providerRef, step: "PATH_REWRITE",
      checkWith: () => async () => { throw new Error("unused"); }, log: (event, detail) => { logged.push({ event, detail }); } });
    expect(none({ round: 1, writerRef: WRITER.providerRef, signal: "UNREACHABLE" })).toBeNull();
    expect(logged.at(-1)).toEqual({ event: STORY_CHECKER_BACKUP_UNAVAILABLE,
      detail: { step: "PATH_REWRITE", round: 1, signal: "UNREACHABLE", firstModel: CHECKER.providerRef, reason: "NO_CANDIDATE" } });
  });

  it("asked again after a backup failed: the next company in order, never one that failed (nor its company), until none is left", () => {
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const OTHER_TWIN = member("provider:other-twin", "maker o");
    const dependency = storyBackupCheckerOf({
      candidates: [WRITER, CHECKER, OTHER, OTHER_TWIN, FOURTH], checkerRef: CHECKER.providerRef, step: "PATH_CLIMB",
      checkWith: () => async () => { throw new Error("unused"); }, log: (event, detail) => { logged.push({ event, detail }); }
    });
    expect(dependency({ round: 1, writerRef: WRITER.providerRef, signal: "UNUSABLE" })?.providerRef).toBe(OTHER.providerRef);
    expect(dependency({ round: 1, writerRef: WRITER.providerRef, signal: "UNUSABLE", failedRefs: [OTHER.providerRef] })?.providerRef).toBe(FOURTH.providerRef);
    expect(logged.at(-1)).toEqual({ event: STORY_CHECKER_BACKUP_USED, detail: { step: "PATH_CLIMB", round: 1, signal: "UNUSABLE", firstModel: CHECKER.providerRef,
      failedModels: [OTHER.providerRef], backupModel: FOURTH.providerRef } });
    expect(dependency({ round: 1, writerRef: WRITER.providerRef, signal: "TOO_SLOW", failedRefs: [OTHER.providerRef, FOURTH.providerRef] })).toBeNull();
    expect(logged.at(-1)).toEqual({ event: STORY_CHECKER_BACKUP_UNAVAILABLE, detail: { step: "PATH_CLIMB", round: 1, signal: "TOO_SLOW", firstModel: CHECKER.providerRef,
      failedModels: [OTHER.providerRef, FOURTH.providerRef], reason: "NO_CANDIDATE" } });
  });
});

describe("the backup writers on a resumed copy (an earlier copy spent the first writer's allowance)", () => {
  const spent = new TypedDomainError("CALL_BUDGET_EXHAUSTED", "the call site's attempts are spent");
  const failedLoop = Object.freeze({ outcome: "FAILED" as const, failureCode: "STORY_WRITE_FAILED", cause: "CALL_BUDGET_EXHAUSTED", rounds: Object.freeze([]) });
  const members: readonly StoryBackupCandidate[] = [
    Object.freeze({ provider: {} as never, providerRef: "ref-writer", maker: "Company A" }),
    Object.freeze({ provider: {} as never, providerRef: "ref-checker", maker: "Company B" }),
    Object.freeze({ provider: {} as never, providerRef: "ref-backup", maker: "Company C" })
  ];
  const run = (spentEarlier: boolean) => {
    const asked: string[] = [];
    return { asked, ran: runWithBackupWriters({ first: failedLoop, firstWrite: { failed: true, error: spent }, candidates: members,
      writerRef: "ref-writer", checkerRef: "ref-checker", step: "TEST", log: () => undefined, ...(spentEarlier ? { spentEarlier: true } : {}),
      loop: async (teller) => { asked.push(teller.providerRef); return failedLoop; } }) };
  };

  it("with `spentEarlier` (a path debate's main answer), the allowance an earlier copy spent asks the backup writer it is owed", async () => {
    const { asked, ran } = run(true);
    expect((await ran).backup).toEqual({ code: STORY_BACKUP_USED, signal: "SPENT_EARLIER", firstModel: "ref-writer" });
    expect(asked).toEqual(["ref-backup"]);
  });

  it("without it (every story and report), as before: no backup, so a late story's retry keeps the AIs its first write could ask", async () => {
    const { asked, ran } = run(false);
    expect((await ran).backup).toBeNull();
    expect(asked).toEqual([]);
  });
});

/**
 * A debate run on the AIs of one company: every candidate is that company's. A backup writer may then be any of them but the writer and
 * the checker themselves (`sameCompany`). Its backup checkers are the rest of its own ordered list, asked in that order.
 */
describe("one company: the backup writer is another model of it, the backup checker the next on its own list", () => {
  const member = (providerRef: string): StoryBackupCandidate => Object.freeze({ provider: {} as never, providerRef, maker: "Company A" });
  const [WRITER, CHECKER, OTHER, FOURTH] = [member("ref-a-1"), member("ref-a-2"), member("ref-a-3"), member("ref-a-4")];

  it("the pick: the first that is neither the writer nor the checker; without the flag, none (today's rule)", () => {
    const pick = (sameCompany: boolean) => pickBackupStoryteller({ candidates: [WRITER, CHECKER, OTHER, FOURTH], firstRef: WRITER.providerRef,
      checkerRef: CHECKER.providerRef, ...(sameCompany ? { sameCompany: true } : {}) })?.providerRef ?? null;
    expect(pick(true)).toBe(OTHER.providerRef);
    expect(pick(false)).toBeNull();
    // One model in every seat: nothing left to ask.
    expect(pickBackupStoryteller({ candidates: [WRITER], firstRef: WRITER.providerRef, checkerRef: WRITER.providerRef, sameCompany: true })).toBeNull();
    // Without the flag the backup checker keeps its rule: none of the company's models checks in another's place.
    expect(pickBackupChecker({ candidates: [WRITER, CHECKER, OTHER], writerRef: WRITER.providerRef, checkerRef: CHECKER.providerRef })).toBeNull();
  });

  it("the backup checker with the flag: the next on the list, the writer itself included, never one that failed, until none is left", () => {
    const HEAD: StoryBackupCandidate = Object.freeze({ provider: {} as never, providerRef: "ref-b-1", maker: "Company B" });
    const NEXT: StoryBackupCandidate = Object.freeze({ provider: {} as never, providerRef: "ref-c-1", maker: "Company C" });
    const dependency = (candidates: readonly StoryBackupCandidate[], sameCompany: boolean, limit?: number) => storyBackupCheckerOf({ candidates,
      checkerRef: HEAD.providerRef, step: "TEST", checkWith: () => async () => { throw new Error("unused"); }, log: () => undefined,
      ...(sameCompany ? { sameCompany: true } : {}), ...(limit === undefined ? {} : { limit }) });
    const asked = (candidates: readonly StoryBackupCandidate[], failedRefs: readonly string[], sameCompany = true, limit?: number) =>
      dependency(candidates, sameCompany, limit)({ round: 1, writerRef: WRITER.providerRef, signal: "UNREACHABLE", failedRefs })?.providerRef ?? null;
    expect(asked([NEXT, CHECKER], [])).toBe(NEXT.providerRef);
    expect(asked([NEXT, CHECKER], [NEXT.providerRef])).toBe(CHECKER.providerRef);
    expect(asked([NEXT, CHECKER], [NEXT.providerRef, CHECKER.providerRef])).toBeNull();
    expect(asked([NEXT, CHECKER], [NEXT.providerRef], true, 1)).toBeNull();
    // One model: the draft's own writer.
    expect(asked([WRITER], [])).toBe(WRITER.providerRef);
    expect(asked([WRITER], [], false)).toBeNull();
    expect(asked([], [])).toBeNull();
  });

  it("every backup writer in turn: each model that has not failed, never one twice", async () => {
    const failedLoop = Object.freeze({ outcome: "FAILED" as const, failureCode: "STORY_WRITE_FAILED", cause: "TRANSPORT_DEATH", rounds: Object.freeze([]) });
    const unreachable = new ProviderCallFailedError(new Error("socket hang up"), 2, "FAILED", "ledger:dead");
    const asked: string[] = [];
    const ran = await runWithBackupWriters({ first: failedLoop, firstWrite: { failed: true, error: unreachable }, candidates: [WRITER, CHECKER, OTHER, FOURTH],
      writerRef: WRITER.providerRef, checkerRef: CHECKER.providerRef, step: "TEST", log: () => undefined, sameCompany: true,
      loop: async (teller, _avoid, write) => { asked.push(teller.providerRef); write.failed = true; write.error = unreachable; return failedLoop; } });
    expect(asked).toEqual([OTHER.providerRef, FOURTH.providerRef]);
    expect(ran.backup).toMatchObject({ code: STORY_BACKUP_USED, firstModel: WRITER.providerRef });
  });
});

describe("the correction of a draft whose writer cannot be asked", () => {
  const away = new Error("refused, unsent");
  const member = (providerRef: string, maker: string): StoryBackupCandidate => Object.freeze({ provider: {} as never, providerRef, maker });
  const members = [member("writer", "A"), member("writer-2", "A"), member("checker", "B"), member("checker-2", "C"), member("third", "D"), member("fourth", "E")];
  /** Who was asked, and what came of it; `gone`: the AIs that are away, `silent`: those that are asked and fail. */
  const corrected = async (over: Partial<RevisionStandIns> = {}, gone: readonly string[] = ["writer"], silent: readonly string[] = []) => {
    const asked: string[] = [];
    const ended = await correctedByWhoeverCan({ standIns: { candidates: members, neverAsked: (error) => error === away, correctedBy: () => null, ...over },
      writer: { provider: {} as never, providerRef: "writer" }, checkerRefs: ["checker", "checker-2"], round: 2, step: "TEST", log: () => undefined,
      write: async ({ providerRef }, standsIn) => {
        asked.push(`${providerRef}${standsIn ? "*" : ""}`);
        if (gone.includes(providerRef)) throw away;
        if (silent.includes(providerRef)) throw new Error("asked and failed");
        return providerRef;
      } }).catch((error: unknown) => error);
    return { asked, ended };
  };

  it("the writer's own while it can be asked; one that is asked and fails leaves the draft as it is", async () => {
    expect(await corrected({}, [])).toEqual({ asked: ["writer"], ended: "writer" });
    expect(await corrected({}, [], ["writer"])).toEqual({ asked: ["writer"], ended: new Error("asked and failed") });
  });
  it("the writer is away: the next AI of another company than the writer's and than every checker's, passing over one that is away too", async () => {
    expect(await corrected()).toEqual({ asked: ["writer", "third*"], ended: "third" });
    expect(await corrected({}, ["writer", "third"])).toEqual({ asked: ["writer", "third*", "fourth*"], ended: "fourth" });
    expect(await corrected({}, ["writer"], ["third"])).toEqual({ asked: ["writer", "third*"], ended: new Error("asked and failed") });
  });
  it("nobody is left: the refusal, so the draft is kept", async () => {
    expect(await corrected({ candidates: members.slice(0, 4) })).toEqual({ asked: ["writer"], ended: away });
  });
  it("whoever corrected it before is asked first, though the writer is back; away with nothing for these words, the writer is next", async () => {
    expect(await corrected({ correctedBy: () => "fourth" }, [])).toEqual({ asked: ["fourth*"], ended: "fourth" });
    expect(await corrected({ correctedBy: () => "fourth" }, ["fourth"])).toEqual({ asked: ["fourth*", "writer"], ended: "writer" });
  });
  it("one company: another of its models, never the writer or a checker itself", async () => {
    const own = [member("writer", "A"), member("checker", "A"), member("checker-2", "A"), member("other", "A")];
    expect(await corrected({ candidates: own, sameCompany: true })).toEqual({ asked: ["writer", "other*"], ended: "other" });
  });
  it("every other writer of the text is kept from checking it, but in a one-company debate", () => {
    expect(otherWritersOf(["writer", "third", "writer"], "third", {})).toEqual(["writer"]);
    expect(otherWritersOf(["writer", "third"], "third", { sameCompany: true })).toEqual([]);
  });
});
