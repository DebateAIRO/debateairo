/** The owner's digs on their own public debate's page: how many work, how many are paused, how many wait for their AIs. */
import { describe, expect, it } from "vitest";
import type { PublicDebate, RunProjection } from "@debateai/contract";
import { readOwnerPublicNotes } from "../../apps/ui/lib/v4/publicOwner.js";
import { STORY_FIXTURE_ANSWER, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";

const countsOf = async (runs: Readonly<Record<string, Partial<RunProjection> | null>>) =>
  (await readOwnerPublicNotes("the-debate", { contributions: [] } as unknown as PublicDebate, {
    readLastVisit: async () => null,
    readRunAnswer: async () => STORY_FIXTURE_ANSWER,
    readStory: async () => storyFixture("READY"),
    readDigLinks: async () => ({ children: Object.keys(runs).map((child_run_id) => ({ child_run_id })) }) as never,
    readRun: async (id) => { const run = runs[id]; if (run == null) throw new Error("not read"); return run as RunProjection; }
  })).counts;

describe("the owner's digs on their public debate", () => {
  it("one that waits for its AIs is counted as waiting, never as one that works", async () => {
    expect(await countsOf({ a: { state: "WAITING", waits_for_ais: "BUSY" } })).toEqual({ running: 0, paused: 0, waiting: 1 });
    expect(await countsOf({ a: { state: "WAITING", waits_for_ais: "ONE_COMPANY" }, b: { state: "RUNNING" }, c: { state: "WAITING" }, d: { state: "SETTLED" }, e: null }))
      .toEqual({ running: 2, paused: 0, waiting: 1 });
  });
});
