// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "../../packages/contract/src/client.js";
import { OWNER_CONCURRENT_DEBATES } from "../../packages/db/src/pool-budget.js";
import {
  addDig, addDigs, DIG_CANCELLED_SHOWN_MS, DIG_STARTED_SHOWN_MS, DIG_UNDO_MS, digTargetKey, dismissDig, holdDig, readDigUndo, resetDigUndo, startDigWithOneCompany, undoDig, waitingDigFor,
  type AddDigInput, type DigUndoResult
} from "../../apps/ui/lib/v4/digUndo.js";
import { cardTakenOf } from "../../apps/ui/lib/v4/digPageChange.js";
import { cardDigsOf, notesOf, runningNow, severalFit, severalOutcome, severalPercent, severalPhase, timesShare } from "../../apps/ui/lib/v4/severalDigs.js";
import type { OneCompanyAsk } from "../../apps/ui/lib/v4/oneCompany.js";
import { withSeveralDigs, type V4DigQuota } from "../../apps/ui/lib/v4/digQuota.js";
import { openPick } from "../../apps/ui/lib/v4/suggestions.js";
import type { TypicalShare } from "../../packages/contract/src/index.js";
import type { DigTarget, V4DigPick, V4OpenQuestion, V4Path } from "../../apps/ui/lib/v4/types.js";

/*
 * Several digs of one press: one window and one Undo for all, each sent on its own, one after another, and one note that stays whole until
 * every one of them has its answer.
 */

const target = (id: string): DigTarget => ({ kind: "path", path: { id, line: `Card ${id}` } as unknown as V4Path });
const started = (id: string): DigUndoResult => ({ kind: "STARTED", childRunId: id, startedAt: "2026-11-04T10:00:00.000Z" });
const refused = (message: string, more: Partial<Extract<DigUndoResult, { kind: "REFUSED" }>> = {}): DigUndoResult => ({ kind: "REFUSED", message, ...more });
const inputOf = (id: string, send: AddDigInput["send"], sharePercent: number | null = 11): AddDigInput => ({
  parentRunId: "public:page", runIds: [], dig: { target: target(id), mode: "quick", sendsAt: 0 }, sharePercent, showMode: false, send, failedLine: "Failed."
});
const press = (sends: Readonly<Record<string, AddDigInput["send"]>>): readonly number[] =>
  addDigs(Object.entries(sends).map(([id, send]) => inputOf(id, send)), Date.now() + DIG_UNDO_MS);
const phases = (): string[] => readDigUndo().map((entry) => entry.phase);
const pass = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };

beforeEach(() => {
  vi.useFakeTimers();
  resetDigUndo();
});
afterEach(() => {
  resetDigUndo();
  vi.useRealTimers();
});

describe("several digs of one press", () => {
  it("share one window: nothing is sent before it ends, then each is sent on its own, one after another", async () => {
    let inFlight = 0;
    let most = 0;
    const order: string[] = [];
    const send = (id: string) => async (): Promise<DigUndoResult> => {
      order.push(id);
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 100));
      inFlight -= 1;
      return started(id);
    };
    press({ a: send("a"), b: send("b"), c: send("c") });
    await pass(DIG_UNDO_MS - 1);
    expect(order).toEqual([]);
    expect(phases()).toEqual(["COUNTING", "COUNTING", "COUNTING"]);
    await pass(1);
    // All of them are past Undo in the same moment, though only the first is on its way.
    expect(phases()).toEqual(["SENDING", "SENDING", "SENDING"]);
    expect(order).toEqual(["a"]);
    await pass(300);
    expect(order).toEqual(["a", "b", "c"]);
    expect(most).toBe(1);
    expect(phases()).toEqual(["STARTED", "STARTED", "STARTED"]);
  });

  it("Undo on any one of them stops them all, and nothing is ever sent", async () => {
    const send = vi.fn(async () => started("x"));
    const ids = press({ a: send, b: send, c: send });
    await pass(2_000);
    expect(undoDig(ids[1]!)).toBe(true);
    expect(phases()).toEqual(["CANCELLED", "CANCELLED", "CANCELLED"]);
    await pass(DIG_UNDO_MS);
    expect(send).not.toHaveBeenCalled();
    await pass(DIG_CANCELLED_SHOWN_MS);
    expect(readDigUndo()).toEqual([]);
  });

  it("Undo after the window is too late for every one of them", async () => {
    const send = vi.fn(() => new Promise<DigUndoResult>(() => undefined));
    const ids = press({ a: send, b: send });
    await pass(DIG_UNDO_MS);
    expect(undoDig(ids[1]!)).toBe(false);
    expect(phases()).toEqual(["SENDING", "SENDING"]);
  });

  it("a dig pressed on its own keeps its own Undo beside them", async () => {
    const alone = vi.fn(async () => started("alone"));
    addDig({ ...inputOf("alone", alone), dig: { target: target("alone"), mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS } });
    const send = vi.fn(async () => started("x"));
    const ids = press({ a: send, b: send });
    undoDig(ids[0]!);
    await pass(DIG_UNDO_MS);
    expect(alone).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("the note stays whole until the last answer, then goes together", async () => {
    press({ a: async () => started("a"), b: async () => { await new Promise((resolve) => setTimeout(resolve, DIG_STARTED_SHOWN_MS * 3)); return started("b"); } });
    await pass(DIG_UNDO_MS + DIG_STARTED_SHOWN_MS * 2);
    expect(phases()).toEqual(["STARTED", "SENDING"]);
    await pass(DIG_STARTED_SHOWN_MS);
    expect(phases()).toEqual(["STARTED", "STARTED"]);
    await pass(DIG_STARTED_SHOWN_MS);
    expect(readDigUndo()).toEqual([]);
  });

  it("with one refused, the note stays until it is closed", async () => {
    const ids = press({ a: async () => started("a"), b: async () => refused("No.") });
    await pass(DIG_UNDO_MS + DIG_STARTED_SHOWN_MS * 5);
    expect(phases()).toEqual(["STARTED", "REFUSED"]);
    dismissDig(ids[1]!);
    // What is left all started: it goes by itself after its usual time.
    await pass(DIG_STARTED_SHOWN_MS);
    expect(readDigUndo()).toEqual([]);
  });

  it("a note with focus in it waits, for all of them", async () => {
    const ids = press({ a: async () => started("a"), b: async () => started("b") });
    await pass(DIG_UNDO_MS);
    for (const id of ids) holdDig(id, true);
    await pass(DIG_STARTED_SHOWN_MS * 3);
    expect(phases()).toEqual(["STARTED", "STARTED"]);
    for (const id of ids) holdDig(id, false);
    await pass(DIG_STARTED_SHOWN_MS);
    expect(readDigUndo()).toEqual([]);
  });

  it("one held for one company's AIs starts again alone, as it was sent", async () => {
    const ask = { args: [] } as unknown as OneCompanyAsk;
    const held = vi.fn(async (dig: { oneCompany?: OneCompanyAsk }) => (dig.oneCompany === undefined ? refused("One company.", { oneCompany: ask }) : started("b")));
    const other = vi.fn(async () => started("a"));
    const ids = press({ a: other, b: held });
    await pass(DIG_UNDO_MS);
    startDigWithOneCompany(ids[1]!);
    await pass(0);
    expect(held).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledTimes(1);
    expect(phases()).toEqual(["STARTED", "STARTED"]);
  });

  it("one held for one company's AIs and pressed again loses its notice; one refused for another reason, and another debate's, keep theirs", async () => {
    const ask = { args: [] } as unknown as OneCompanyAsk;
    const elsewhere = { ...inputOf("a", async () => refused("One company.", { oneCompany: ask })), parentRunId: "public:other" };
    addDig(elsewhere);
    press({ a: async () => refused("One company.", { oneCompany: ask }), b: async () => refused("Other."), c: async () => refused("One company.", { oneCompany: ask }) });
    await pass(DIG_UNDO_MS);
    expect(phases()).toEqual(["REFUSED", "REFUSED", "REFUSED", "REFUSED"]);
    addDigs([inputOf("a", async () => started("a")), inputOf("b", async () => started("b"))], Date.now() + DIG_UNDO_MS);
    expect(readDigUndo().map((entry) => [entry.parentRunId, entry.targetKey, entry.phase])).toEqual([
      ["public:other", "path:a", "REFUSED"], ["public:page", "path:b", "REFUSED"], ["public:page", "path:c", "REFUSED"],
      ["public:page", "path:a", "COUNTING"], ["public:page", "path:b", "COUNTING"]
    ]);
  });

  it("no digs, no note", () => {
    expect(addDigs([], Date.now())).toEqual([]);
    expect(readDigUndo()).toEqual([]);
  });
});

describe("what became of them", () => {
  it("counts the started ones and keeps each reason: cards taken one by one, the rest by reason, those held apart", async () => {
    const ask = { args: [] } as unknown as OneCompanyAsk;
    press({
      a: async () => started("a"), b: async () => refused("taken", { cardTaken: "DIGGING" }), c: async () => refused("Quota."), d: async () => refused("Quota."),
      e: async () => refused("Other."), f: async () => refused("dug", { cardTaken: "DUG" }), g: async () => refused("held", { oneCompany: ask })
    });
    await pass(DIG_UNDO_MS + 10);
    const outcome = severalOutcome(readDigUndo());
    const names = (entries: readonly { targetKey: string }[]): string[] => entries.map((entry) => entry.targetKey);
    expect(outcome.total).toBe(7);
    expect(names(outcome.started)).toEqual(["path:a"]);
    expect(outcome.taken.map((one) => [one.entry.targetKey, one.how])).toEqual([["path:b", "DIGGING"], ["path:f", "DUG"]]);
    expect(outcome.refused.map((group) => [group.message, names(group.entries)])).toEqual([["Quota.", ["path:c", "path:d"]], ["Other.", ["path:e"]]]);
    expect(outcome.held.map((one) => one.entry.targetKey)).toEqual(["path:g"]);
  });

  it("the total stays what was pressed when a screen took one of them over", async () => {
    press({ a: async () => started("a"), b: async () => ({ kind: "STOPPED" }), c: async () => refused("x", { cardTaken: "DIGGING" }) });
    await pass(DIG_UNDO_MS + 10);
    expect(readDigUndo()).toHaveLength(2);
    expect(severalOutcome(readDigUndo()).total).toBe(3);
  });

  it("one note for a press, where its first dig stands; every other dig its own", () => {
    const send = async (): Promise<DigUndoResult> => started("x");
    const single = { target: target("one"), mode: "quick" as const, sendsAt: Date.now() + DIG_UNDO_MS };
    addDig({ ...inputOf("one", send), dig: single });
    press({ a: send, b: send });
    addDig({ ...inputOf("two", send), dig: { ...single, target: target("two") } });
    press({ c: send, d: send });
    expect(notesOf(readDigUndo()).map((note) => note.map((entry) => entry.targetKey))).toEqual([["path:one"], ["path:a", "path:b"], ["path:two"], ["path:c", "path:d"]]);
  });

  it("the share is the sum, and unknown when one of them is", () => {
    const send = async (): Promise<DigUndoResult> => started("x");
    addDigs([inputOf("a", send, 11), inputOf("b", send, 22)], Date.now() + DIG_UNDO_MS);
    expect(severalPercent(readDigUndo())).toBe(33);
    expect(severalPhase(readDigUndo())).toBe("COUNTING");
    resetDigUndo();
    addDigs([inputOf("a", send, 11), inputOf("b", send, null)], Date.now() + DIG_UNDO_MS);
    expect(severalPercent(readDigUndo())).toBeNull();
  });

  it("the usual share so many times over", () => {
    expect(timesShare({ month_permille: 11, month_high_permille: 22, month_low_permille: 1, day_permille: 33, day_high_permille: 44, basis: "MEASURED" } as never, 3))
      .toEqual({ month_permille: 33, month_high_permille: 66, day_permille: 99, day_high_permille: 132, basis: "MEASURED" });
    expect(timesShare({ month_permille: 11, month_high_permille: 22 }, 2)).toEqual({ month_permille: 22, month_high_permille: 44 });
  });
});

describe("five at once", () => {
  it("is the server's own number", () => {
    expect(severalFit(0, OWNER_CONCURRENT_DEBATES)).toBe(true);
    expect(severalFit(0, OWNER_CONCURRENT_DEBATES + 1)).toBe(false);
  });

  it("counts what is running beside what is ticked; unknown, the server decides", () => {
    expect(severalFit(3, 2)).toBe(true);
    expect(severalFit(4, 2)).toBe(false);
    expect(severalFit(null, 9)).toBe(true);
  });

  it("counts a debate or dig that holds a place, not one waiting for a place or over", () => {
    const run = (state: string) => ({ state }) as never;
    expect(runningNow({ open_runs: ["QUEUED", "CLAIMED", "RUNNING", "HOLDING", "WAITING", "FAILED", "SETTLED"].map(run) })).toBe(4);
  });
});

describe("a card another dig took", () => {
  const failure = (status: number, code: string) => new ContractHttpError("SERVER_FAILURE", status, code, code);
  it("is told from every other refusal", () => {
    expect(cardTakenOf(failure(409, "PUBLIC_DIG_CARD_DIGGING"))).toBe("DIGGING");
    expect(cardTakenOf(failure(409, "PUBLIC_DIG_CARD_DUG"))).toBe("DUG");
    expect(cardTakenOf(failure(409, "SOMETHING_ELSE"))).toBeNull();
    expect(cardTakenOf(failure(500, "PUBLIC_DIG_CARD_DUG"))).toBeNull();
    expect(cardTakenOf(new Error("offline"))).toBeNull();
  });
});

describe("cards of the main question on the owner's map", () => {
  const card = (id: string, pathId: string | null = null): V4DigPick => openPick({ id, text: `Card ${id}?`, kind: "OBJECTION", pathId } as unknown as V4OpenQuestion);
  const picks = (path: V4Path | null, ...list: readonly V4DigPick[]): DigTarget => ({ kind: "picks", path, picks: list });
  const PATH = { id: "p1", line: "A path" } as unknown as V4Path;

  it("two or more are a dig each, in the order picked; one card, and picks of a path, stay one dig", () => {
    const three = cardDigsOf(picks(null, card("o:1"), card("w"), card("o:0")))!;
    expect(three.map((dig) => (dig.kind === "picks" ? dig.picks.map((pick) => pick.key) : []))).toStrictEqual([["open:o:1"], ["open:w"], ["open:o:0"]]);
    expect(three.every((dig) => dig.kind === "picks" && dig.path === null)).toBe(true);
    expect(cardDigsOf(picks(null, card("w")))).toBeNull();
    expect(cardDigsOf(picks(PATH, card("x", "p1"), card("y", "p1")))).toBeNull();
    expect(cardDigsOf({ kind: "path", path: PATH })).toBeNull();
    // The open questions an earlier dig named together, dug again: the same rule, and never for questions of a path.
    const question = (id: string, pathId: string | null = null) => ({ id, text: `Card ${id}?`, pathId } as unknown as V4OpenQuestion);
    expect(cardDigsOf({ kind: "open", questions: [question("w"), question("o:0")] })!.map(digTargetKey))
      .toStrictEqual([digTargetKey(picks(null, card("w"))), digTargetKey(picks(null, card("o:0")))]);
    expect(cardDigsOf({ kind: "open", questions: [question("w")] })).toBeNull();
    expect(cardDigsOf({ kind: "open", questions: [question("x", "p1"), question("y", "p1")] })).toBeNull();
  });

  it("one card alone is the same place whether it was ticked or dug from its own panel", () => {
    const open: DigTarget = { kind: "open", questions: [{ id: "w", text: "Card w?", pathId: null } as unknown as V4OpenQuestion] };
    expect(digTargetKey(picks(null, card("w")))).toBe(digTargetKey(open));
    expect(digTargetKey(picks(null, card("w")))).not.toBe(digTargetKey(picks(null, card("o:0"))));
  });

  it("a press that names a card whose dig waits is on its way, alone or among others; another card is not", () => {
    addDig({ ...inputOf("w", async () => started("a")), dig: { target: picks(null, card("w")), mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS } });
    const waits = (target: DigTarget): boolean => waitingDigFor(readDigUndo(), "public:page", target) !== null;
    expect(waits(picks(null, card("o:0"), card("w")))).toBe(true);
    expect(waits({ kind: "open", questions: [{ id: "w", text: "Card w?", pathId: null } as unknown as V4OpenQuestion] })).toBe(true);
    expect(waits(picks(null, card("o:0"), card("o:1")))).toBe(false);
    expect(waits(picks(PATH, card("w", "p1")))).toBe(false);
  });

  describe("their quota words", () => {
    const CATALOG = { "v4.cards.start": "Start {count} digs", "v4.undo.barShare": "up to {percent}%", "v4.dig.yourPicks.one": "Dig into this", "v4.dig.yourPicks.other": "Dig into your picks" };
    const usual: TypicalShare = { month_permille: 11, month_high_permille: 22 };
    const quota = (more: Partial<V4DigQuota> = {}): V4DigQuota => ({ label: () => "Dig into your picks · up to 11%", share: () => 11, typical: () => usual, waitLine: null, ...more } as V4DigQuota);
    const two = picks(null, card("w"), card("o:0"));
    const one = picks(null, card("w"));
    const of = (read: V4DigQuota): V4DigQuota => withSeveralDigs(read, cardDigsOf, CATALOG, "en");

    it("say how many start and what they take together; a press that is one dig keeps its own", () => {
      expect(of(quota()).label(two)).toBe("Start 2 digs · up to 22%");
      expect(of(quota()).share(two)).toBe(22);
      expect(of(quota()).typical!(two)).toStrictEqual({ month_permille: 22, month_high_permille: 44 });
      expect([of(quota()).label(one), of(quota()).share(one), of(quota()).typical!(one)]).toStrictEqual(["Dig into your picks · up to 11%", 11, usual]);
    });

    it("name no sum while the share of one is not known, and no first estimate, whose sentence is of one dig", () => {
      expect(of(quota({ share: () => null })).label(two)).toBe("Start 2 digs");
      expect(of(quota({ share: () => null })).share(two)).toBeNull();
      expect(of(quota({ typical: () => ({ ...usual, basis: "FIRST" }) as TypicalShare })).typical!(two)).toBeNull();
    });

    it("while new digs wait for a reset, keep the reset time", () => {
      const waiting = quota({ label: () => "Dig into your picks · after 14:00", waitLine: "Later." });
      expect(of(waiting).label(two)).toBe("Start 2 digs · after 14:00");
    });
  });
});
