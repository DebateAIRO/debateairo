/**
 * The owner's rule for later digs ("drop the notes"): a first debate on one company is shown as one company while no dig of several companies
 * in its tree has served; once one has, its notes drop, and they never come back. A dig's own page keeps its own receipt's fact. And the
 * reverse case: a version of the main answer a one-company dig wrote says so, as does a public contribution of a one-company dig.
 *  - the rule itself (`oneCompanyShownOf`), case by case;
 *  - the public page (`mergedPublicPage`): a shown copy without the `one_company` mark is a several-company dig shown; a copy with it
 *    carries the dig's fact onto its contribution and its main-answer version.
 * The database reads are walked in tests/integration/one-company-ask.test.ts. Made-up words and ids only.
 */
import { describe, expect, it } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import type { PublicPageUpdateRead } from "@debateai/db";
import { oneCompanyShownOf } from "../../apps/api/src/one-company-tree.js";
import { mainAnswerWithCompanies } from "@debateai/serve";
import type { Answer } from "@debateai/contract";
import { withMainAnswerCompanies } from "../../apps/api/src/one-company-tree.js";
import { mergedPublicPage } from "../../apps/api/src/public-tree.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

const several = (served: boolean) => ({ member: false, served });
const oneCompany = (served: boolean) => ({ member: true, served });

describe("the rule: when a first debate is shown as one company", () => {
  it.each([
    ["a one-company debate alone", { ownMember: true, isDig: false, digs: [] }, true],
    ["with a finished one-company dig", { ownMember: true, isDig: false, digs: [oneCompany(true)] }, true],
    ["with a several-company dig still running (nothing served)", { ownMember: true, isDig: false, digs: [several(false)] }, true],
    ["with a several-company dig failed or set aside (nothing served)", { ownMember: true, isDig: false, digs: [several(false), oneCompany(false)] }, true],
    ["with a finished several-company dig", { ownMember: true, isDig: false, digs: [several(true)] }, false],
    ["with a finished several-company dig two levels down (the list holds every depth)", { ownMember: true, isDig: false, digs: [oneCompany(true), several(true)] }, false],
    ["a several-company debate, whatever its digs", { ownMember: false, isDig: false, digs: [oneCompany(true)] }, false],
    ["a one-company dig keeps its own fact, whatever is below it", { ownMember: true, isDig: true, digs: [several(true)] }, true],
    ["a several-company dig never says one company", { ownMember: false, isDig: true, digs: [] }, false]
  ] as const)("%s", (_name, tree, shown) => {
    expect(oneCompanyShownOf(tree)).toBe(shown);
  });
});

const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
const { contributions: _c, main_answer_update: _m, reports: _r, ...snapshot } = seeded;
const SNAPSHOT = snapshot as PublicDebate;
const id = (seq: number): string => `f2000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
const copy = (extra: Record<string, unknown> = {}) => ({ v: 1, line: "A path, after the dig.", summary: "In short.", fate: "PARTLY_HELD",
  what_changed: ["It changed."], own_rewrite: true, written_at: "2026-12-01T10:00:00.000Z", on_ref: null, dig_paths: [], ...extra });
const answer = (extra: Record<string, unknown> = {}) => ({ v: 1, segments: ["The main answer, updated."], written_at: "2026-12-01T10:00:00.000Z", ...extra });
const update = (seq: number, positionRef: string | null, content: unknown): PublicPageUpdateRead => ({
  update_seq: seq, update_id: id(seq), kind: positionRef === null ? "MAIN_ANSWER" : "PATH", position_ref: positionRef, recorded_at: "2026-12-01T10:00:00.000Z",
  contributed_at: positionRef === null ? null : "2026-12-01T10:00:00.000Z", contributor: "Steady Lark", content: content as never });
const page = (updates: readonly PublicPageUpdateRead[]) => mergedPublicPage(SNAPSHOT, { updates, reports: [], open: (content) => content });

describe("the public page: which digs it shows", () => {
  it("no dig on the page: no several-company dig shown", () => {
    expect(page([]).severalCompanyDigShown).toBe(false);
  });

  it("a one-company dig's rewrite and main-answer version: none shown, and each carries the dig's fact", () => {
    const read = page([update(1, "p-fares", copy({ one_company: true })), update(2, null, answer({ one_company: true }))]);
    expect(read.severalCompanyDigShown).toBe(false);
    expect(read.debate.contributions?.[0]).toMatchObject({ one_company: true });
    expect(read.debate.main_answer_update).toMatchObject({ one_company: true });
  });

  it("a several-company dig's rewrite (a copy without the mark) is shown: the first debate's notes drop; nothing marked", () => {
    const read = page([update(1, "p-fares", copy({ one_company: true })), update(2, "p-fares", copy())]);
    expect(read.severalCompanyDigShown).toBe(true);
    expect(read.debate.contributions?.[1]).not.toHaveProperty("one_company");
  });

  it("a several-company dig's main-answer version alone is shown too", () => {
    const read = page([update(1, null, answer())]);
    expect(read.severalCompanyDigShown).toBe(true);
    expect(read.debate.main_answer_update).not.toHaveProperty("one_company");
  });

  it("a copy that does not open is not shown, so it drops nothing", () => {
    const read = mergedPublicPage(SNAPSHOT, { updates: [update(1, "p-fares", "shut")], reports: [],
      open: (content) => { if (content === ("shut" as never)) throw new Error("no key"); return content; } });
    expect(read.severalCompanyDigShown).toBe(false);
  });
});

describe("the reverse case on the owner's answer: a main-answer version a one-company dig wrote says so", () => {
  const version = (n: number) => ({ version: n, updated_at: "2026-12-01T10:00:00.000Z", trigger: "PATH_REWRITE" as const, position_ref: "b1",
    segments: [{ text: `Version ${String(n)}.` }] });
  const main = { current: version(2), history: [version(1), version(2)] };
  const triggers = new Map([[1, "dig-several"], [2, "dig-one"]]);

  it("the version a one-company dig wrote is marked, the current one too; the others are not", () => {
    const marked = mainAnswerWithCompanies(main, triggers, new Set(["dig-one"]));
    expect(marked.current).toMatchObject({ version: 2, one_company: true });
    expect(marked.history[0]).not.toHaveProperty("one_company");
    expect(marked.history[1]).toMatchObject({ one_company: true });
  });

  it("no version of a one-company dig: the answer as read, the same object", () => {
    expect(mainAnswerWithCompanies(main, triggers, new Set())).toBe(main);
  });

  const OWNER = { ownerRef: "a0000000-0000-4000-8000-000000000001", legacyAskerId: null };
  it("the API's read: one query, none for an answer with no version; a read that fails marks every version, the cautious way", async () => {
    const answer = { run_ref: "run-1", main_answer: main } as unknown as Answer;
    const asked: unknown[] = [];
    const rows = [{ answer_seq: 1, trigger_run_id: "dig-several", one_company: false }, { answer_seq: 2, trigger_run_id: "dig-one", one_company: true }];
    const read = await withMainAnswerCompanies({ query: async (...args: unknown[]) => { asked.push(args); return { rows }; } } as never, "run-1", OWNER, answer);
    expect(asked).toHaveLength(1);
    // Keyed to the reader: only a trigger run the reader owns gives its yes.
    expect(asked[0]).toEqual([expect.stringContaining("core.run_is_owned_by(run.run_id, $2::uuid, $3)"), ["run-1", OWNER.ownerRef, null]]);
    expect(read?.main_answer?.history.map((each) => each.one_company)).toEqual([undefined, true]);
    const none = { run_ref: "run-1" } as unknown as Answer;
    expect(await withMainAnswerCompanies({ query: async () => { throw new Error("asked"); } } as never, "run-1", OWNER, none)).toBe(none);
    const failed = await withMainAnswerCompanies({ query: async () => { throw new Error("down"); } } as never, "run-1", OWNER, answer);
    expect(failed?.main_answer?.history.map((each) => each.one_company)).toEqual([true, true]);
    expect(failed?.main_answer?.current).toMatchObject({ one_company: true });
  });

  it("the owner's answer read goes through it (the real database case is in public-tree-flow, through the same function)", async () => {
    const { readFile } = await import("node:fs/promises");
    const api = await readFile(new URL("../../apps/api/src/index.ts", import.meta.url), "utf8");
    expect(api.match(/const answer = await withMainAnswerCompanies\(this\.pool, runId, ownership, await this\.#serve\.readRunAnswerProjection\(runId, ownership\)\);/gu)).toHaveLength(1);
  });
});
