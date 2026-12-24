// tests/unit/answer-role.test.ts
// The end game, stage 2, Task 20: whether a run argues for the person's answer, and in which role. A first debate whose person asked for a thing
// writes that answer (FIRST); a dig in a debate that has one works for it (DIG): its stored ask holds the API's mark, and beside it whether the
// dig goes on a public page. One that does works for what the page was asked for, never for lines of its own; one that does not, for its own stored
// lines' wish (its parent's, copied). A page joins a moment after the dig starts, so the run waits for it in place, for a while; a dig it does not
// reach runs as every dig did before, and never fails for it.
// Every question and page is made up.
import { describe, expect, it } from "vitest";
import type { PublicMaterial, PurposeLines } from "@debateai/contract";
import {
  DIG_END_GAME_ASK_CONTRACT_MEMBER, DIG_ON_PAGE_ASK_CONTRACT_MEMBER, answerRoleOfRun, digEndGameOfAskContract, digOnPageOfAskContract, wishOf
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
/** As stored between Task 20 and its first fix, without the word on its page. */
const MARKED = { dig_run: true, dig_end_game: { version: null, ref: null } };
const PRIVATE = { ...MARKED, dig_on_page: false };
const ON_PAGE = { ...MARKED, dig_on_page: true };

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
const digOfPicks = (change: Partial<Input> = {}) => digOf(ON_PAGE, { pathsSource: "DIG_PICKS", ...change });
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
      const dig = digOf(PRIVATE, { pathsSource });
      expect(await dig.role()).toEqual({ role: "DIG", wanted: BRIEF });
      expect([dig.asked.page, dig.waits]).toEqual([0, []]);
    }
    // Its receipt never decides: a dig's holds no end game, and one that did would still be a dig.
    expect(await digOf(PRIVATE, { receiptResult: true }).role()).toMatchObject({ role: "DIG" });
  });

  it("that goes on no page and holds no wish of its own has no role at once: no page is looked for, nothing is waited for", async () => {
    for (const lines of [null, { place: "Cluj" } as unknown as PurposeLines]) {
      const dig = digOf(PRIVATE, { lines });
      expect(await dig.role()).toBeNull();
      expect([dig.asked.page, dig.waits]).toEqual([0, []]);
      expect(dig.logs).toEqual([{ event: "DIG_END_GAME_WITHOUT_WISH", detail: {} }]);
    }
  });

  it("the author's, on their own published debate whose page staff corrected, works for what the page says now, never for the author's stored sentence", async () => {
    // From their own map: its lines are the debate's, copied, and hold the sentence the correction took off the page.
    const corrected = wishOf({ question: "How do I bake a panettone?", end_game_base: { end_game: correctedGame(false), notebook: {} } } as unknown as PublicMaterial);
    for (const no of [1, 3]) {
      const dig = digOf(ON_PAGE, { publicAskedFor: joinedAt(no, { wish: corrected }) });
      expect(await dig.role()).toEqual({ role: "DIG", wanted: "How do I bake a panettone?" });
      expect(dig.waits).toHaveLength(no - 1);
    }
  });

  it("a visitor's, on somebody else's page, that sends lines of its own: the page's wish, and without one none; the sentence sent is never used", async () => {
    expect(await digOf(ON_PAGE, { publicAskedFor: joinedAt(3, { wish: WISH }) }).role()).toEqual({ role: "DIG", wanted: WISH });
    for (const publicAskedFor of [async () => ({ wish: null }), async () => "NOT_JOINED_YET" as const, throwing]) {
      const dig = digOf(ON_PAGE, { publicAskedFor });
      expect(await dig.role()).toBeNull();
      expect(JSON.stringify(dig.logs)).not.toContain(BRIEF);
    }
  });

  it("stored without the word on its page (before this rule) has no role, on every copy of it alike: neither its lines nor a page are used", async () => {
    for (const askContract of [MARKED, { ...MARKED, dig_on_page: "yes" }]) {
      for (const publicAskedFor of [async () => ({ wish: WISH }), async () => "NOT_JOINED_YET" as const]) {
        const dig = digOf(askContract, { publicAskedFor });
        expect(await dig.role()).toBeNull();
        expect([dig.asked.page, dig.waits]).toEqual([0, []]);
        expect(dig.logs).toEqual([{ event: "DIG_END_GAME_PAGE_UNSAID", detail: {} }]);
      }
    }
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

  it("says beside it whether the dig goes on a page: yes, no, or nothing said", () => {
    expect(DIG_ON_PAGE_ASK_CONTRACT_MEMBER).toBe("dig_on_page");
    expect([ON_PAGE, PRIVATE].map(digOnPageOfAskContract)).toEqual([true, false]);
    for (const none of [null, undefined, "x", {}, MARKED, { dig_on_page: true }, { dig_run: true, dig_on_page: 1 }]) {
      expect(digOnPageOfAskContract(none), JSON.stringify(none)).toBeNull();
    }
  });
});
