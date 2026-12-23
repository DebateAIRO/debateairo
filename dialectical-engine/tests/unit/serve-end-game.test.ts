// tests/unit/serve-end-game.test.ts (the end game, stage 1, Task 10). THE ANSWER AND ITS STRUCTURE COME FROM ONE VERSION: which version's
// text the answer serves (`servedVersionKeyOf`), that version's end game and no other's (`readEndGameOf`), whether the "no professional
// advice" line stays when it has none (`readAdviceLine`), and what of the two an answer carries, with what it costs to know
// (`endGameMembersOf`: one read of a name for a judgement debate). The database side runs in tests/integration/end-game-serve-database.test.ts
// and tests/integration/v2-paths-run.test.ts. Every id and text here is made up.
import { describe, expect, it, vi } from "vitest";
import { AnswerMainAnswerSchema, EndGameSchema, endGamePlainTexts, type EndGame, type PurposeLines } from "@debateai/contract";
import type { AnswerVersionKey, MainAnswerUpdateRead } from "@debateai/db";
import { CryptoAuthenticationError } from "@debateai/crypto";
import { TypedDomainError } from "@debateai/kernel";
import { serveMainAnswer, servedVersionKeyOf, type MainAnswerRow } from "../../packages/serve/src/path-rewrites.js";
import { endGameMembersOf, readAdviceLine, readEndGameOf } from "../../packages/serve/src/branches.js";
import { branchesFixture } from "../support/branchesFixture.js";

const AT = "2026-12-21T10:00:00.000Z";
const DIG = "66666666-6666-4666-8666-666666666666";
const RUN = "77777777-7777-4777-8777-777777777777";

const endGameOf = (title: string, harm = false): EndGame => EndGameSchema.parse({ asked_for: "A recipe I can bake", title,
  parts: [{ heading: "Dough", lines: [{ text: "Flour: 500 g", state: "SETTLED", other: null, why: null, unargued_amount: false }] }], choices: [],
  reasons: { why_this_version: "It keeps what the paths settled.", stands_against: "", what_next: "Bake it once." }, open: [], set_aside: [],
  checking_changed: null, builds_on: null, harm });
const linesOf = (harm?: true): PurposeLines => ({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake", result: true,
  brief: "A full panettone recipe." }], ...(harm === undefined ? {} : { harm }) }) as PurposeLines;

const idOf = (seq: number): string => `00000000-0000-4000-8000-00000000000${String(seq)}`;
const version = (seq: number, outcome: MainAnswerUpdateRead["outcome"] = "READY", opened?: unknown): MainAnswerRow => ({
  row: { update_id: idOf(seq), answer_seq: seq, based_on_update_id: null, trigger_kind: "PATH_REWRITE", trigger_id: DIG, trigger_run_id: DIG,
    paid_by_owner_ref: null, outcome, failure_code: null, recorded_at: AT, content: null },
  opened: opened === undefined ? { v: 1, segments: [`Version ${String(seq)} of the answer.`], position_ref: "b2", trigger: "PATH_REWRITE" } : opened
});

describe("which version's text the answer serves (servedVersionKeyOf)", () => {
  const keyOf = (rows: readonly MainAnswerRow[], writing = false) => servedVersionKeyOf(rows, serveMainAnswer(rows, writing));

  it("the first while no version is served, else the update whose text is `current`", () => {
    expect(keyOf([])).toBe("first");
    // A path is being rewritten: nothing newer is served yet.
    expect(keyOf([], true)).toBe("first");
    expect(keyOf([version(1)])).toBe(idOf(1));
    expect(keyOf([version(1), version(2, "READY_WITH_RESERVATION")], true)).toBe(idOf(2));
  });

  it("a version whose text is not served is not it: one that failed, one that does not open, one that does not read", () => {
    expect(keyOf([version(1), version(2, "FAILED")])).toBe(idOf(1));
    expect(keyOf([version(1), version(2, "READY", null)])).toBe(idOf(1));
    expect(keyOf([version(1), version(2, "READY", { v: 1, segments: "not a list" })])).toBe(idOf(1));
    expect(keyOf([version(1, "FAILED")])).toBe("first");
  });

  it("the served versions keep their shape: no id and no structure of a version in `main_answer`", () => {
    const served = serveMainAnswer([version(1), version(2)], false);
    expect(AnswerMainAnswerSchema.safeParse(served).success).toBe(true);
    expect(JSON.stringify(served)).not.toContain(idOf(2));
  });
});

/** The ports over stored parts by version, every read named in order. */
function portsOf(stored: Readonly<Partial<Record<string, EndGame>>>, lines: PurposeLines | null = linesOf(), extra: Readonly<{ structure?: Error; lines?: Error }> = {}) {
  const reads: string[] = [];
  return { reads, ports: {
    runHasEndGame: async (runId: string) => { reads.push(`name ${runId}`); return Object.keys(stored).length > 0; },
    readEndGame: async (runId: string, key: AnswerVersionKey) => { reads.push(`structure ${runId} ${key}`);
      if (extra.structure !== undefined) throw extra.structure;
      return stored[key] ?? null; },
    readPurposeLines: async (runId: string) => { reads.push(`lines ${runId}`); if (extra.lines !== undefined) throw extra.lines; return lines; }
  } };
}
const FIRST = endGameOf("Panettone at home");
const ERASED = new TypedDomainError("PRIVATE_CONTENT_ERASED", "erased");
const BROKEN: readonly Error[] = [new Error("connection reset"), new CryptoAuthenticationError(), new TypedDomainError("CONTENT_DECRYPT_FAILED", "it does not open")];

describe("the end game of one version (readEndGameOf)", () => {
  it("is that version's, never an older one's", async () => {
    const { reads, ports } = portsOf({ first: FIRST });
    expect(await readEndGameOf(ports, RUN, "first")).toEqual(FIRST);
    expect(await readEndGameOf(ports, RUN, idOf(1))).toBeNull();
    expect(reads).toEqual([`structure ${RUN} first`, `structure ${RUN} ${idOf(1)}`]);
  });

  it("is none when it cannot be read, each time told by a code and the run, never by the failure's words; only the debate's erasure goes on, untold", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const structure of BROKEN) expect(await readEndGameOf(portsOf({ first: FIRST }, null, { structure }).ports, RUN, "first")).toBeNull();
    const told = errors.mock.calls.map((call) => JSON.parse(String(call[0])) as unknown);
    expect(told).toEqual(["Error", "CRYPTO_AUTHENTICATION_FAILED", "CONTENT_DECRYPT_FAILED"].map((diagnostic) =>
      ({ event: "serve.end_game_unread", run_id: RUN, diagnostic })));
    // The database's own error calls itself "error": its code is told; a code of another shape is not, its class is.
    errors.mockClear();
    for (const [code, name] of [["57014", "error"], ["ECONNRESET", "Error"], ["a text of a person", "error"], [undefined, "error"]] as const) {
      const structure = Object.assign(new Error("canceling statement"), { code, name });
      expect(await readEndGameOf(portsOf({ first: FIRST }, null, { structure }).ports, RUN, "first")).toBeNull();
    }
    expect(errors.mock.calls.map((call) => (JSON.parse(String(call[0])) as { diagnostic: string }).diagnostic)).toEqual(["57014", "ECONNRESET", "error", "error"]);
    errors.mockClear();
    for (const structure of BROKEN) await readEndGameOf(portsOf({ first: FIRST }, null, { structure }).ports, RUN, "first");
    // A version that has none is no fault.
    expect(await readEndGameOf(portsOf({ first: FIRST }).ports, RUN, idOf(1))).toBeNull();
    await expect(readEndGameOf(portsOf({ first: FIRST }, null, { structure: ERASED }).ports, RUN, "first")).rejects.toBe(ERASED);
    expect(errors).toHaveBeenCalledTimes(BROKEN.length);
    errors.mockRestore();
  });
});

describe("whether the advice line stays without an end game (readAdviceLine)", () => {
  it("null for a debate that never had an end game, whatever its lines say, and its lines are not read", async () => {
    const { reads, ports } = portsOf({}, linesOf(true));
    expect(await readAdviceLine(ports, RUN)).toBeNull();
    expect(reads).toEqual([`name ${RUN}`]);
  });

  it("the lines' own mark; true when there are none or they cannot be read; an erased debate throws", async () => {
    expect(await readAdviceLine(portsOf({ first: FIRST }, linesOf(true)).ports, RUN)).toBe(true);
    expect(await readAdviceLine(portsOf({ first: FIRST }, linesOf()).ports, RUN)).toBe(false);
    expect(await readAdviceLine(portsOf({ first: FIRST }, null).ports, RUN)).toBe(true);
    for (const lines of BROKEN) expect(await readAdviceLine(portsOf({ first: FIRST }, null, { lines }).ports, RUN)).toBe(true);
    await expect(readAdviceLine(portsOf({ first: FIRST }, null, { lines: ERASED }).ports, RUN)).rejects.toBe(ERASED);
  });
});

describe("what of the two an answer carries (endGameMembersOf)", () => {
  const base = { runId: RUN, branches: branchesFixture(3), version: "first" as AnswerVersionKey | null, text: endGamePlainTexts(FIRST) as readonly string[], legacyAsker: false,
    dig: false };

  it("the served version's end game, which version it is, and nothing else beside it: its own `harm` says the line", async () => {
    const harmful = endGameOf("A dose", true);
    for (const structure of [FIRST, harmful]) {
      const { reads, ports } = portsOf({ first: structure }, linesOf(true));
      expect(await endGameMembersOf(ports, { ...base, text: endGamePlainTexts(structure) })).toEqual({ end_game_version: "first", end_game: structure });
      expect(reads).toEqual([`name ${RUN}`, `structure ${RUN} first`]);
    }
  });

  it("one that says no AI could check it is served saying so", async () => {
    const unchecked: EndGame = { ...FIRST, unchecked: true };
    expect(await endGameMembersOf(portsOf({ first: unchecked }).ports, base)).toEqual({ end_game_version: "first", end_game: unchecked });
  });

  it("a structure whose own plain texts are not the served text, of any version: withheld as one that does not read, told by a code and the run alone", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const [answer, details] = endGamePlainTexts(FIRST);
    const others: readonly (readonly string[])[] = [["The ordinary answer.", details], [answer, `${details} `], [answer], [answer, details, "More."], [details, answer], [`${answer}\n${details}`], []];
    for (const key of ["first", idOf(1)]) for (const text of others) {
      const { reads, ports } = portsOf({ first: FIRST, [idOf(1)]: FIRST }, linesOf(true));
      expect(await endGameMembersOf(ports, { ...base, version: key, text }), JSON.stringify(text)).toEqual({ advice_line: true });
      expect(reads).toEqual([`name ${RUN}`, `structure ${RUN} ${key}`, `lines ${RUN}`]);
      expect(await endGameMembersOf(portsOf({ first: FIRST, [idOf(1)]: FIRST }, linesOf()).ports, { ...base, version: key, text })).toEqual({});
    }
    expect([...new Set(errors.mock.calls.map((call) => String(call[0])))]).toEqual([JSON.stringify({ event: "serve.end_game_unread", run_id: RUN, diagnostic: "TEXT_MISMATCH" })]);
    expect(errors).toHaveBeenCalledTimes(2 * 2 * others.length);
    errors.mockClear();
    // Its own text, and a version that has no structure at all: nothing to tell.
    expect(await endGameMembersOf(portsOf({ [idOf(1)]: FIRST }, linesOf(true)).ports, { ...base, version: idOf(1) })).toEqual({ end_game_version: idOf(1), end_game: FIRST });
    expect(await endGameMembersOf(portsOf({ first: FIRST }, linesOf(true)).ports, { ...base, version: idOf(1), text: ["Another text."] })).toEqual({ advice_line: true });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("a newer version without one: no end game; the advice line only when the lines say harm; the name is read once", async () => {
    const newer = { ...base, version: idOf(1) };
    const harm = portsOf({ first: FIRST }, linesOf(true));
    expect(await endGameMembersOf(harm.ports, newer)).toEqual({ advice_line: true });
    expect(harm.reads).toEqual([`name ${RUN}`, `structure ${RUN} ${idOf(1)}`, `lines ${RUN}`]);
    expect(await endGameMembersOf(portsOf({ first: FIRST }, linesOf()).ports, newer)).toEqual({});
  });

  it("an answer that serves no text (`version` null) carries no structure, and the advice line still", async () => {
    const { reads, ports } = portsOf({ first: FIRST }, linesOf(true));
    expect(await endGameMembersOf(ports, { ...base, version: null })).toEqual({ advice_line: true });
    expect(reads).toEqual([`name ${RUN}`, `lines ${RUN}`]);
  });

  it("a judgement debate costs one read of a name and carries neither, marked harm or not", async () => {
    const { reads, ports } = portsOf({}, linesOf(true));
    expect(await endGameMembersOf(ports, base)).toEqual({});
    expect(reads).toEqual([`name ${RUN}`]);
  });

  it("nothing, and nothing read: a debate that keeps no paths, a dig's own answer (also known by its paths alone), a legacy asker", async () => {
    for (const input of [{ ...base, branches: null }, { ...base, dig: true }, { ...base, legacyAsker: true },
      { ...base, branches: branchesFixture(3, { source: "DIG_PICKS" }) }]) {
      const { reads, ports } = portsOf({ first: FIRST }, linesOf(true));
      expect(await endGameMembersOf(ports, input)).toEqual({});
      expect(reads).toEqual([]);
    }
  });

  it("an erased debate throws, as every read of that answer does", async () => {
    await expect(endGameMembersOf(portsOf({ first: FIRST }, null, { structure: ERASED }).ports, base)).rejects.toBe(ERASED);
    await expect(endGameMembersOf(portsOf({ first: FIRST }, null, { lines: ERASED }).ports, { ...base, version: idOf(1) })).rejects.toBe(ERASED);
  });
});
