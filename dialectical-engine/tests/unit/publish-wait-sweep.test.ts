import { describe, expect, it } from "vitest";
import type { PublicationRefusalStatement } from "@debateai/contract";
import type { PublishWaitDue, PublishWaitEnding, PublishWaitTry } from "@debateai/db";
import {
  PUBLISH_WAIT_DEFAULTS, publishWaitViewOf, publishWaitsOf, sweepPublishWaits, type WaitingPublishOutcome
} from "../../apps/api/src/publish-wait.js";

/*
 * Migration 0237's sweep (apps/api/src/publish-wait.ts): each due wait has its try counted before anything is asked, a try that ends the
 * wait other than by publishing writes how, the last try that still could not run ends it NOT_CHECKED at once, and nothing is tried while
 * the sweeps' shared check rests. The database's own rules (spacing, the bound, what must hold) are tests/integration/publish-waits-0237.
 */

const STATEMENT: PublicationRefusalStatement = { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
const due = (runId: string): PublishWaitDue => ({ run_id: runId, owner_ref: "owner", user_id: "user", answer_id: "answer", answer_version: 1,
  public_copy_digest: "0".repeat(64), tries: 0 });

function store(rows: readonly PublishWaitDue[], takes: Readonly<Record<string, PublishWaitTry>> = {}) {
  const taken: string[] = [];
  const ended: [string, PublishWaitEnding, unknown][] = [];
  return {
    taken, ended,
    waits: {
      readDue: async () => rows,
      takeTry: async (runId: string) => { taken.push(runId); return takes[runId] ?? { outcome: "TAKEN" as const, tries: 1 }; },
      end: async (runId: string, outcome: PublishWaitEnding, refusal: unknown = null) => { ended.push([runId, outcome, refusal]); return "RECORDED" as const; }
    }
  };
}

describe("a press kept as a wait", () => {
  it("is told to the publishing, by its debate's id, when the debate waits now, and never when no wait could be kept", async () => {
    for (const [outcome, told] of [["WAITING", ["run"]], ["ALREADY_WAITING", ["run"]], ["NOT_ALLOWED", []]] as const) {
      const opened: string[] = [];
      const waits = publishWaitsOf({ open: async () => outcome } as never, (runId) => { opened.push(runId); });
      expect(await waits.open({ runId: "run", authenticated: { userId: "user", ownerRef: "owner", session: { session_id: "session" } } as never, grantToken: "grant-token-of-thirty-two-characters-or-more",
        answer: { answer_id: "answer", answer_version: 1 } as never, publicCopyDigest: "0".repeat(64) }), outcome).toBe(told.length === 1);
      expect(opened, outcome).toEqual(told);
    }
  });
});

describe("one pass of the waiting Publishes", () => {
  it("counts each try before it asks; published is left as the database marked it; a refusal, a flag, a change and an end end the wait so", async () => {
    const outcomes: Record<string, WaitingPublishOutcome> = {
      published: { kind: "PUBLISHED" }, refused: { kind: "REFUSED", statement: STATEMENT }, flagged: { kind: "APPROVAL_REQUIRED" }, changed: { kind: "CHANGED" },
      gone: { kind: "ENDED" }, down: { kind: "CHECK_UNAVAILABLE" }
    };
    const fake = store(Object.keys(outcomes).map(due));
    const asked: string[] = [];
    const result = await sweepPublishWaits({ waits: fake.waits, publishOne: async (wait) => {
      expect(fake.taken).toContain(wait.run_id);
      asked.push(wait.run_id);
      return outcomes[wait.run_id]!;
    } });
    expect(asked).toEqual(Object.keys(outcomes));
    expect(fake.ended).toEqual([["refused", "REFUSED", STATEMENT], ["flagged", "APPROVAL_REQUIRED", null], ["changed", "CHANGED", null],
      ["gone", "ENDED", null]]);
    expect(result).toEqual({ listed: 6, published: 1, ended: 4 });
  });

  it("the last try that still could not run ends the wait NOT_CHECKED at once; an earlier one leaves it waiting", async () => {
    const max = PUBLISH_WAIT_DEFAULTS.maxTries;
    const fake = store([due("earlier"), due("last"), due("threw")], {
      earlier: { outcome: "TAKEN", tries: max - 1 }, last: { outcome: "TAKEN", tries: max }, threw: { outcome: "TAKEN", tries: max }
    });
    await sweepPublishWaits({ waits: fake.waits, publishOne: async (wait) => {
      if (wait.run_id === "threw") throw new TypeError("PUBLICATION_CHECK_UNDER_CONTENT_LEASE");
      return { kind: "CHECK_UNAVAILABLE" };
    } });
    expect(fake.ended).toEqual([["last", "NOT_CHECKED", null], ["threw", "NOT_CHECKED", null]]);
  });

  it("a try the database does not give (not due, not waiting, ended, gave up) asks nothing", async () => {
    const fake = store([due("not-due"), due("not-waiting"), due("ended"), due("gave-up")], {
      "not-due": { outcome: "NOT_DUE", tries: 1 }, "not-waiting": { outcome: "NOT_WAITING", tries: null },
      ended: { outcome: "ENDED", tries: 0 }, "gave-up": { outcome: "GAVE_UP", tries: 8 }
    });
    const asked: string[] = [];
    const result = await sweepPublishWaits({ waits: fake.waits, publishOne: async (wait) => { asked.push(wait.run_id); return { kind: "PUBLISHED" }; } });
    expect(asked).toEqual([]);
    expect(fake.ended).toEqual([]);
    expect(result).toEqual({ listed: 4, published: 0, ended: 2 });
  });

  it("while the shared check rests nothing is counted or asked, and a list that cannot be read is no pass", async () => {
    const fake = store([due("one")]);
    expect(await sweepPublishWaits({ waits: fake.waits, resting: () => true, publishOne: async () => ({ kind: "PUBLISHED" }) }))
      .toEqual({ listed: 0, published: 0, ended: 0 });
    expect(fake.taken).toEqual([]);
    const broken = { ...fake.waits, readDue: async () => { throw new Error("down"); } };
    expect(await sweepPublishWaits({ waits: broken, publishOne: async () => ({ kind: "PUBLISHED" }) })).toEqual({ listed: 0, published: 0, ended: 0 });
  });

  it("logs codes and ids only", async () => {
    const lines: Record<string, unknown>[] = [];
    const fake = store([due("run-1")]);
    await sweepPublishWaits({ waits: fake.waits, log: (event, detail) => lines.push({ event, ...detail }),
      publishOne: async () => { throw Object.assign(new Error("the debate's own words"), { name: "TypeError" }); } });
    expect(lines).toEqual([{ event: "PUBLISH_WAIT_NOT_FINISHED", runId: "run-1", code: "TypeError" },
      { event: "PUBLISH_WAIT_TRIED", runId: "run-1", outcome: "CHECK_UNAVAILABLE", tries: 1 }]);
  });
});

describe("what the owner's page is told of a wait", () => {
  it("WAITING and the endings without publishing; a refusal with its statement; nothing for a stopped or published wait", () => {
    const at = { asked_at: "2026-12-08T10:00:00.000Z", ended_at: null };
    expect(publishWaitViewOf(null)).toBeNull();
    expect(publishWaitViewOf({ ...at, state: "WAITING", refusal: null })).toEqual({ state: "WAITING" });
    for (const state of ["APPROVAL_REQUIRED", "NOT_CHECKED", "CHANGED", "ENDED"] as const) expect(publishWaitViewOf({ ...at, state, refusal: null })).toEqual({ state });
    expect(publishWaitViewOf({ ...at, state: "REFUSED", refusal: STATEMENT })).toEqual({ state: "REFUSED", statement: STATEMENT });
    // A stored statement that no longer reads as the contract's is told as ENDED, never guessed.
    expect(publishWaitViewOf({ ...at, state: "REFUSED", refusal: { outcome: "BLOCK" } })).toEqual({ state: "ENDED" });
    expect(publishWaitViewOf({ ...at, state: "CANCELLED", refusal: null })).toBeNull();
    expect(publishWaitViewOf({ ...at, state: "PUBLISHED", refusal: null })).toBeNull();
  });
});
