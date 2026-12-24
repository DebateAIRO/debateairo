// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addDig, addDigs, addRefusedDig, debateIsHere, DIG_UNDO_MS, digsOfGoneDebate, dropAllDigs, onlyTyped, readDigUndo, resetDigUndo, sendHeldDig, stopDigsAtSignOut,
  type AddDigInput, type DigUndoResult
} from "../../apps/ui/lib/v4/digUndo.js";
import { severalOutcome, severalPhase } from "../../apps/ui/lib/v4/severalDigs.js";
import { pageText, typedPartOf, writtenOver } from "../../apps/ui/lib/v4/typedPart.js";
import type { V4Path } from "../../apps/ui/lib/v4/types.js";

/*
 * Digs that wait when the page under them changes hands or loses its debate: what is stopped says so, what is under way is counted right,
 * and a debate that is gone is named by none of them. And, of a text the page began and the person changed, which part is theirs.
 */

const LINES = { one: "Cancelled. Your dig did not start.", several: "Nothing was sent." };
const REF = "f1000000-0000-4000-8000-000000000001";
const started = (childRunId: string): DigUndoResult => ({ kind: "STARTED", childRunId, startedAt: new Date().toISOString() });
const input = (id: string, send: AddDigInput["send"]): AddDigInput => ({
  parentRunId: `public:${REF}`, runIds: [], publicRef: REF, sharePercent: null, showMode: false, failedLine: "failed", send,
  dig: { target: { kind: "path", path: { id, line: `Path ${id}` } as unknown as V4Path }, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS }
});
const messages = (): (string | undefined)[] => readDigUndo().map(({ result }) => (result?.kind === "REFUSED" ? result.message : result?.kind));
const held: DigUndoResult = { kind: "REFUSED", message: "One company.", oneCompany: {} as never };

beforeEach(() => {
  vi.useFakeTimers();
  resetDigUndo();
});
afterEach(() => {
  resetDigUndo();
  vi.useRealTimers();
});

describe("a sign-out", () => {
  it("stops a dig in its Undo seconds and one that waits its turn, and takes the note of the one under way", async () => {
    const [first, second] = [vi.fn(() => new Promise<DigUndoResult>(() => undefined)), vi.fn(async () => started("b"))];
    addDig(input("a", first));
    addDig(input("b", second));
    await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 1);
    const third = vi.fn(async () => started("c"));
    addDig(input("c", third));
    expect(first).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
    stopDigsAtSignOut(LINES);
    expect(messages()).toEqual([LINES.one, LINES.one]);
    await vi.advanceTimersByTimeAsync(5 * DIG_UNDO_MS);
    expect(second).not.toHaveBeenCalled();
    expect(third).not.toHaveBeenCalled();
    expect(messages()).toEqual([LINES.one, LINES.one]);
  });

  it("the note of one press goes on counting all of its digs: the one that started, and the ones never sent", async () => {
    let answer: (result: DigUndoResult) => void = () => undefined;
    const rest = vi.fn(async () => started("x"));
    addDigs([input("a", () => new Promise((done) => { answer = done; })), input("b", rest), input("c", rest)], Date.now() + DIG_UNDO_MS);
    await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 1);
    stopDigsAtSignOut(LINES);
    expect(severalPhase(readDigUndo())).toBe("SENDING");
    answer(started("a-1"));
    await vi.advanceTimersByTimeAsync(1);
    const outcome = severalOutcome(readDigUndo());
    expect([outcome.total, outcome.started.length, outcome.refused.map((group) => [group.message, group.entries.length])]).toEqual([3, 1, [[LINES.several, 2]]]);
    expect(rest).not.toHaveBeenCalled();
  });

  it("a dig held for the one-company notice can no longer be started", async () => {
    const send = vi.fn(async () => held);
    const id = addDig(input("a", send));
    await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 1);
    stopDigsAtSignOut(LINES);
    expect(messages()).toEqual([LINES.one]);
    for (const choice of ["START", "WAIT"] as const) sendHeldDig(id, choice);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledOnce();
  });

  it("notes that say nothing the person needs go; the one that holds their words stays", async () => {
    addDig(input("a", async () => started("a-1")));
    addDig(input("b", async () => ({ kind: "REFUSED", message: "No." })));
    addDig(input("c", async () => ({ kind: "REFUSED", message: "Changed.", typed: [{ of: "VIEW", text: "Mine." }] })));
    await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 1);
    stopDigsAtSignOut(LINES);
    expect(messages()).toEqual(["Changed."]);
  });
});

it("somebody else: nothing is left of the last person's digs, and none is sent", async () => {
  const send = vi.fn(async () => started("a-1"));
  addDig(input("a", send));
  dropAllDigs();
  await vi.advanceTimersByTimeAsync(5 * DIG_UNDO_MS);
  expect(readDigUndo()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});

describe("a debate that is gone", () => {
  it("is named by none of its digs, whatever became of them; another debate's stay as they are", async () => {
    let answer: (result: DigUndoResult) => void = () => undefined;
    addDig(input("a", async () => started("a-1")));
    addDig(input("b", async () => held));
    addDig(input("c", () => new Promise((done) => { answer = done; })));
    await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 1);
    addDig(input("d", async () => started("d-1")));
    addDig({ ...input("other", async () => started("e-1")), publicRef: "another" });
    digsOfGoneDebate(REF, LINES);
    expect(messages()).toEqual(["STARTED", LINES.one, undefined, LINES.one, undefined]);
    answer({ kind: "REFUSED", message: "Under review.", typed: [{ of: "QUESTION", text: "Path c, and mine", own: "and mine" }, { of: "QUESTION", text: "Path c", own: "" }] });
    await vi.advanceTimersByTimeAsync(1);
    const ofIt = readDigUndo().filter((entry) => entry.publicRef === REF);
    expect(ofIt).toHaveLength(4);
    expect(JSON.stringify(ofIt)).not.toContain("Path");
    expect(JSON.stringify(ofIt)).toContain("and mine");
    expect(JSON.stringify(readDigUndo())).toContain("Path other");
  });

  it("nor in the note of a dig that was refused before it went, which held words with the page's own among them", () => {
    const typed = [{ of: "REPORT_WHERE", text: "Free fares, in winter?", own: "in winter?" }, { of: "QUESTION", text: "Free fares", own: "" }] as const;
    const { send: _send, sharePercent: _share, showMode: _mode, failedLine: _failed, ...rest } = input("a", async () => started("a"));
    addRefusedDig({ ...rest, message: "No.", typed });
    digsOfGoneDebate(REF, LINES);
    const [note] = readDigUndo();
    expect(note!.result).toMatchObject({ kind: "REFUSED", message: "No.", typed: [{ of: "REPORT_WHERE", text: "in winter?" }] });
    expect(JSON.stringify(note)).not.toContain("Free fares");
  });

  it("is named again by a dig pressed after it came back, and not by one that is noted while it is gone", () => {
    digsOfGoneDebate(REF, LINES);
    addDig(input("a", async () => started("a-1")));
    expect(readDigUndo()[0]!.debateGone).toBe(true);
    debateIsHere(REF);
    addDig(input("b", async () => started("b-1")));
    expect(readDigUndo()[1]!.debateGone).toBeUndefined();
  });
});

describe("a text the page began", () => {
  const typedInto = (from: string, ...after: string[]): string => typedPartOf(after.reduce(writtenOver, pageText(from)));

  it.each([
    ["nothing changed", "Free fares", ["Free fares"], ""],
    ["words added at the end", "Free fares", ["Free fares are", "Free fares are wrong"], "are wrong"],
    ["words added at the start", "Free fares", ["Why Free fares"], "Why"],
    ["words in the middle and at the end", "Free fares for all", ["Free bus fares for all", "Free bus fares for all here"], "bus here"],
    ["only taken away", "Free fares for all", ["Free fares"], ""],
    ["all of it written over", "Free fares", ["", "My own"], "My own"],
    ["added, then taken away again", "Free fares", ["Free fares now", "Free fares"], ""],
    ["a character of two halves", "a😀b", ["a😀😃b"], "😃"]
  ])("%s", (_what, from, after, own) => {
    expect(typedInto(from, ...after)).toBe(own);
  });

  it("of the words kept, one the person wrote alone stays as it is, and one they only changed keeps their part", () => {
    const alone = { of: "VIEW" as const, text: "Mine." };
    const kept = onlyTyped([alone, { of: "QUESTION", text: "Path a, and mine", own: "and mine" }, { of: "REPORT_WHERE", text: "Path a", own: "" }]);
    expect(kept[0]).toBe(alone);
    expect(kept).toEqual([alone, { of: "QUESTION", text: "and mine" }]);
  });
});
