// tests/unit/answer-role.test.ts
// The end game, stage 2, Task 20: whether a run argues for the person's answer, and in which role. A first debate whose person asked for a thing
// writes that answer (FIRST); a dig in a debate that has one works for it (DIG): its stored ask holds the API's mark, and what the person wants
// is read from its own stored lines (a private dig holds its parent's) or from the public page it was started on. That page joins a moment after
// the dig starts, so the run waits for it in place, for a while; a dig it does not reach runs as every dig did before, and never fails for it.
// Every question and page is made up.
import { describe, expect, it } from "vitest";
import type { PublicMaterial, PurposeLines } from "@debateai/contract";
import {
  DIG_END_GAME_ASK_CONTRACT_MEMBER, answerRoleOfRun, digEndGameOfAskContract, wishOf
} from "../../apps/runner/src/result-debate.js";
import { HELD_COPY_SWEEP_DEFAULTS } from "../../apps/runner/src/held-copy-dig.js";
import { correctedGame } from "../support/end-game-corrected.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";

type Input = Parameters<typeof answerRoleOfRun>[0];
type PublicAnswer = Awaited<ReturnType<Input["publicAskedFor"]>>;
const BRIEF = "Both doughs, every amount, the schedule.";
const WISH = "a complete recipe";
const LINES = { answers: [{ question: "What should it give you?", answer: "A recipe", result: true, brief: BRIEF }] } as unknown as PurposeLines;
const ONE_PAUSE = 10_000;
const MARKED = { dig_run: true, dig_end_game: { version: null, ref: null } };

/** A run with a clock of its own: `wait` moves it, nothing sleeps. */
function run(change: Partial<Input> = {}) {
  const clock = { at: 1_000_000 };
  const waits: number[] = [];
  const logs: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
  const asked = { ask: 0, page: 0 };
  const base: Input = {
    pathsSource: "MENU", readAskContract: async () => ({ decision_scope: "personal" }), lines: LINES, receiptResult: true,
    publicAskedFor: async () => "NOT_JOINED_YET", wait: async (ms) => { waits.push(ms); clock.at += ms; }, startedAt: clock.at, now: () => clock.at,
    log: (event, detail) => { logs.push({ event, detail }); }, ...change
  };
  const input: Input = { ...base, readAskContract: async () => { asked.ask += 1; return base.readAskContract(); },
    publicAskedFor: async () => { asked.page += 1; return base.publicAskedFor(); } };
  return { input, clock, waits, logs, asked, role: () => answerRoleOfRun(input), logged: (event: string) => logs.some((one) => one.event === event) };
}
const digOf = (askContract: unknown, change: Partial<Input> = {}) => run({ pathsSource: "RUN_BUILT", receiptResult: false, readAskContract: async () => askContract, ...change });
const digOfPicks = (change: Partial<Input> = {}) => digOf(MARKED, { pathsSource: "DIG_PICKS", ...change });
const publicDig = (publicAskedFor: Input["publicAskedFor"], change: Partial<Input> = {}) => digOfPicks({ lines: null, publicAskedFor, ...change });
const joinedAt = (no: number, answer: PublicAnswer): Input["publicAskedFor"] => {
  let asked = 0;
  return async () => { asked += 1; return asked < no ? "NOT_JOINED_YET" : answer; };
};
const throwing = async (): Promise<never> => { throw new Error("read"); };

describe("a first debate", () => {
  it("whose person asked for a thing writes the answer: FIRST, with the brief of what was asked for", async () => {
    for (const pathsSource of ["MENU", "RUN_BUILT"] as const) {
      const first = run({ pathsSource });
      expect(await first.role()).toEqual({ role: "FIRST", wanted: BRIEF });
      expect(first.asked).toEqual({ ask: 1, page: 0 });
    }
  });

  it("a judgement debate, one started with the switch off or before this release, and one with no stored ask have no role", async () => {
    for (const none of [run({ lines: { place: "Cluj" } as unknown as PurposeLines }), run({ lines: null }), run({ receiptResult: false }), run({ readAskContract: async () => null })]) {
      expect(await none.role()).toBeNull();
      expect([none.asked.page, none.waits, none.logs]).toEqual([0, [], []]);
    }
  });

  it("whose receipt holds an end game and whose stored ask cannot be read fails there, as before; any other run goes on without a role", async () => {
    await expect(run({ readAskContract: throwing }).role()).rejects.toThrow("read");
    expect(await run({ readAskContract: throwing, receiptResult: false }).role()).toBeNull();
  });
});

describe("a dig", () => {
  it("in a debate that has an answer works for it, whatever its paths come from: DIG, with its parent's brief from its own stored lines", async () => {
    for (const pathsSource of ["RUN_BUILT", "DIG_PICKS"] as const) {
      const dig = digOf(MARKED, { pathsSource });
      expect(await dig.role()).toEqual({ role: "DIG", wanted: BRIEF });
      expect([dig.asked.page, dig.waits]).toEqual([0, []]);
    }
    // Its receipt never decides: a dig's holds no end game, and one that did would still be a dig.
    expect(await digOf(MARKED, { receiptResult: true }).role()).toMatchObject({ role: "DIG" });
  });

  it("without the mark (its first debate has no end game, or the switch was off) has none, whatever its lines say", async () => {
    expect(await digOf({ dig_run: true }).role()).toBeNull();
    expect(await digOf({ dig_run: true }, { receiptResult: true }).role()).toBeNull();
    // The mark counts on a dig only.
    expect(await run({ readAskContract: async () => ({ dig_end_game: MARKED.dig_end_game }), receiptResult: false }).role()).toBeNull();
  });

  it("whose stored ask cannot be read goes on without a role, and says so by a code alone", async () => {
    const dig = digOfPicks({ readAskContract: throwing });
    expect(await dig.role()).toBeNull();
    expect(dig.logs).toEqual([{ event: "ANSWER_ROLE_ASK_UNREAD", detail: {} }]);
  });

  it("on a public page takes the page's wish", async () => {
    const dig = publicDig(async () => ({ wish: WISH }));
    expect(await dig.role()).toEqual({ role: "DIG", wanted: WISH });
    expect([dig.asked.page, dig.waits, dig.logs]).toEqual([1, [], []]);
  });

  it("whose page joins a moment later waits for it in place", async () => {
    const late = publicDig(joinedAt(3, { wish: WISH }));
    expect(await late.role()).toEqual({ role: "DIG", wanted: WISH });
    expect(late.waits).toHaveLength(2);
    expect(late.logs).toEqual([]);
  });

  it("whose page never joins stops waiting two minutes after its start, asks a last time then, and runs as a dig did before", async () => {
    const never = publicDig(async () => "NOT_JOINED_YET");
    expect(await never.role()).toBeNull();
    const waited = never.waits.reduce((sum, ms) => sum + ms, 0);
    expect(waited).toBe(HELD_COPY_SWEEP_DEFAULTS.materialWaitMs);
    expect(waited).toBeLessThanOrEqual(2 * 60_000 + ONE_PAUSE);
    expect(Math.max(...never.waits)).toBeLessThanOrEqual(ONE_PAUSE);
    expect(never.asked.page).toBe(never.waits.length + 1);
    expect(never.logs).toEqual([{ event: "DIG_END_GAME_NOT_JOINED", detail: {} }]);
    // Counted from the dig's start, not from the first ask: what came before it is time gone.
    const slow = publicDig(async () => "NOT_JOINED_YET", { startedAt: 1_000_000 - 110_000 });
    expect(await slow.role()).toBeNull();
    expect(slow.waits.reduce((sum, ms) => sum + ms, 0)).toBe(10_000);
    // The time over before it is asked at all: asked once, never waited for.
    const over = publicDig(async () => ({ wish: WISH }), { startedAt: 0 });
    expect(await over.role()).toEqual({ role: "DIG", wanted: WISH });
    expect(over.waits).toEqual([]);
  });

  it("whose page cannot be read is asked again as one not joined yet, and never fails for it", async () => {
    let asked = 0;
    const once = publicDig(async () => { asked += 1; if (asked === 1) throw new Error("secret words"); return { wish: WISH }; });
    expect(await once.role()).toEqual({ role: "DIG", wanted: WISH });
    expect(once.waits).toHaveLength(1);
    const always = publicDig(throwing);
    expect(await always.role()).toBeNull();
    expect(always.logs).toEqual([{ event: "DIG_END_GAME_NOT_JOINED", detail: { unread: true } }]);
  });

  it("stops waiting when its copy ends: the runner's own wait throws, and that leaves as it came", async () => {
    const ended = Object.assign(new Error("another copy"), { code: "RUNNER_CLAIM_LOST" });
    await expect(publicDig(async () => "NOT_JOINED_YET", { wait: async () => { throw ended; } }).role()).rejects.toBe(ended);
  });

  it("whose page holds no end game has no wish: no role, said once, no wait", async () => {
    const without = publicDig(async () => ({ wish: null }));
    expect(await without.role()).toBeNull();
    expect(without.waits).toEqual([]);
    expect(without.logs).toEqual([{ event: "DIG_END_GAME_WITHOUT_WISH", detail: {} }]);
  });
});

describe("the wish of a page a dig was started on", () => {
  const page = (endGameBase?: unknown) => ({ question: "How do I bake a panettone?", ...(endGameBase === undefined ? {} : { end_game_base: endGameBase }) }) as unknown as PublicMaterial;

  it("is what its answer was asked for; the page's own question once staff corrected it; none without an end game", () => {
    expect(wishOf(page({ end_game: publicEndGame({ asked_for: WISH }), notebook: {} }))).toBe(WISH);
    expect(wishOf(page({ end_game: correctedGame(false), notebook: {} }))).toBe("How do I bake a panettone?");
    expect(wishOf(page())).toBeNull();
  });
});

describe("the mark in the stored ask", () => {
  it("is read only from a dig's ask, whole", () => {
    expect(DIG_END_GAME_ASK_CONTRACT_MEMBER).toBe("dig_end_game");
    expect(digEndGameOfAskContract(MARKED)).toEqual({ version: null, ref: null });
    expect(digEndGameOfAskContract({ dig_run: true, dig_end_game: { version: "first", ref: "N5" } })).toEqual({ version: "first", ref: "N5" });
    for (const none of [null, undefined, "x", {}, { dig_run: true }, { dig_end_game: { version: null, ref: null } }, { dig_run: true, dig_end_game: true },
      { dig_run: true, dig_end_game: null }, { dig_run: true, dig_end_game: {} }, { dig_run: true, dig_end_game: { version: 1, ref: null } }]) {
      expect(digEndGameOfAskContract(none), JSON.stringify(none)).toBeNull();
    }
  });
});
