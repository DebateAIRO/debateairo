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
import { PublicDebateSchema, publicTrustCounts, type PublicDebate } from "@debateai/contract";
import type { PublicPageUpdateRead } from "@debateai/db";
import { oneCompanyShownOf } from "../../apps/api/src/one-company-tree.js";
import { mainAnswerWithCompanies, mainAnswerWithDiggers } from "@debateai/serve";
import type { Answer } from "@debateai/contract";
import { withMainAnswerCompanies, withRewriteCompanies } from "../../apps/api/src/one-company-tree.js";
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
    const rows = [{ answer_seq: 1, update_id: "update-1", trigger_run_id: "dig-several", owned: true, one_company: false },
      { answer_seq: 2, update_id: "update-2", trigger_run_id: "dig-one", owned: true, one_company: true }];
    const read = await withMainAnswerCompanies({ query: async (...args: unknown[]) => { asked.push(args); return { rows: asked.length === 1 ? rows : [] }; } } as never, "run-1", OWNER, answer);
    // One more for the one-company version alone: who checked it.
    expect(asked).toHaveLength(2);
    expect((asked[1] as unknown[])[1]).toEqual([["update-2"], ["dig-one"]]);
    expect(read?.main_answer?.current).not.toHaveProperty("other_company_checked");
    // Keyed to the reader: only a trigger run the reader owns gives its yes.
    expect(asked[0]).toEqual([expect.stringContaining("core.run_is_owned_by(run.run_id, $2::uuid, $3)"), ["run-1", OWNER.ownerRef, null]]);
    expect(read?.main_answer?.history.map((each) => each.one_company)).toEqual([undefined, true]);
    const none = { run_ref: "run-1" } as unknown as Answer;
    expect(await withMainAnswerCompanies({ query: async () => { throw new Error("asked"); } } as never, "run-1", OWNER, none)).toBe(none);
    const failed = await withMainAnswerCompanies({ query: async () => { throw new Error("down"); } } as never, "run-1", OWNER, answer);
    expect(failed?.main_answer?.history.map((each) => each.one_company)).toEqual([true, true]);
    expect(failed?.main_answer?.current).toMatchObject({ one_company: true });
  });

  it("a version another account's dig wrote: one more read, only then, asking only that run's yes or no; its failure marks that version alone", async () => {
    const answer = { run_ref: "run-1", main_answer: main } as unknown as Answer;
    const versions = [{ answer_seq: 1, update_id: "update-1", trigger_run_id: "dig-own", owned: true, one_company: false },
      { answer_seq: 2, update_id: "update-2", trigger_run_id: "dig-visitor", owned: false, one_company: false }];
    const pool = (second: () => Promise<{ rows: unknown[] }>) => {
      const asked: unknown[][] = [];
      return { asked, pool: { query: async (...args: unknown[]) => { asked.push(args); return asked.length === 1 ? { rows: versions } : asked.length === 2 ? second() : { rows: [] }; } } as never };
    };
    const yes = pool(async () => ({ rows: [{ run_id: "dig-visitor" }] }));
    const read = await withMainAnswerCompanies(yes.pool, "run-1", OWNER, answer);
    expect(read?.main_answer?.history.map((each) => each.one_company)).toEqual([undefined, true]);
    // Of a visitor's one-company dig, one more: who checked its version.
    expect(yes.asked).toHaveLength(3);
    expect(yes.asked[2]![1]).toEqual([["update-2"], ["dig-visitor"]]);
    // The second read names the other account's run alone, from the versions' own rows, and returns ids only.
    expect([String(yes.asked[1]![0]).replace(/\s+/gu, " "), yes.asked[1]![1]]).toEqual([
      "SELECT lower(run.run_id::text) AS run_id FROM core.run AS run WHERE run.run_id = ANY($1::uuid[]) AND run.envelope_basis->'one_company' = 'true'::jsonb",
      [["dig-visitor"]]]);
    const no = pool(async () => ({ rows: [] }));
    expect((await withMainAnswerCompanies(no.pool, "run-1", OWNER, answer))?.main_answer?.history.map((each) => each.one_company)).toEqual([undefined, undefined]);
    expect(no.asked).toHaveLength(2);
    const down = pool(async () => { throw new Error("down"); });
    expect((await withMainAnswerCompanies(down.pool, "run-1", OWNER, answer))?.main_answer?.history.map((each) => each.one_company)).toEqual([undefined, true]);
    // Every trigger run the reader's own: no second read.
    const ownAsked: unknown[] = [];
    await withMainAnswerCompanies({ query: async (...args: unknown[]) => { ownAsked.push(args); return { rows: [versions[0]] }; } } as never, "run-1", OWNER,
      { run_ref: "run-1", main_answer: { ...main, history: [main.history[0]!], current: main.history[0]! } } as unknown as Answer);
    expect(ownAsked).toHaveLength(1);
  });

  it("a one-company version another company's AI checked says so, the reader's own and a visitor's; what cannot be read keeps the cautious words", async () => {
    const answer = { run_ref: "run-1", main_answer: main } as unknown as Answer;
    const versions = [{ answer_seq: 1, update_id: "update-1", trigger_run_id: "dig-own", owned: true, one_company: true },
      { answer_seq: 2, update_id: "update-2", trigger_run_id: "dig-visitor", owned: false, one_company: false }];
    const read = async (checked: (ids: readonly string[]) => readonly string[]) => (await withMainAnswerCompanies({ query: async (sql: string, values: unknown[]) =>
      sql.includes("version->>'answer_seq'") ? { rows: versions } : sql.includes("unnest($1::text[]")
        ? { rows: checked(values[0] as string[]).map((update_id) => ({ update_id })) } : { rows: [{ run_id: "dig-visitor" }] } } as never, "run-1", OWNER, answer))!.main_answer!;
    const saysOf = (read: { history: readonly { one_company?: true | undefined; other_company_checked?: true | undefined }[] }) =>
      read.history.map((each) => [each.one_company, each.other_company_checked]);
    const all = await read((ids) => ids);
    expect(saysOf(all)).toEqual([[true, true], [true, true]]);
    expect(all.current).toMatchObject({ version: 2, one_company: true, other_company_checked: true });
    expect(saysOf(await read((ids) => ids.filter((id) => id === "update-1")))).toEqual([[true, true], [true, undefined]]);
    expect(saysOf(await read(() => { throw new Error("down"); }))).toEqual([[true, undefined], [true, undefined]]);
  });

  it("the public page's copy keeps it beside `one_company`, and never without it", () => {
    const shown = (extra: Record<string, unknown>) => page([update(1, null, answer(extra))]).debate.main_answer_update;
    expect(shown({ one_company: true, other_company_checked: true })).toMatchObject({ one_company: true, other_company_checked: true });
    expect(shown({ one_company: true })).not.toHaveProperty("other_company_checked");
    expect(shown({ other_company_checked: true })).not.toHaveProperty("other_company_checked");
  });

  it("whose dig wrote each version: the reader's own or a visitor's, the current one too, in the same one query; nobody is named when it cannot be told", async () => {
    const answer = { run_ref: "run-1", main_answer: main } as unknown as Answer;
    const read = (rows: readonly unknown[]) => withMainAnswerCompanies({ query: async (sql: string) => {
      expect(sql).toContain("version->>'paid_by_owner_ref'");
      return { rows };
    } } as never, "run-1", OWNER, answer);
    const own = { answer_seq: 1, trigger_run_id: "dig-own", owned: true, one_company: false, dug_by: "OWNER" };
    const told = await read([own, { ...own, answer_seq: 2, trigger_run_id: "dig-own-two", dug_by: "VISITOR" }]);
    expect(told?.main_answer?.history.map((each) => each.dug_by)).toEqual(["OWNER", "VISITOR"]);
    expect(told?.main_answer?.current).toMatchObject({ version: 2, dug_by: "VISITOR" });
    // Its account is gone (null), or a value of no meaning: the version says nobody's.
    const gone = await read([own, { ...own, answer_seq: 2, dug_by: null }]);
    expect(gone?.main_answer?.current).not.toHaveProperty("dug_by");
    expect(gone?.main_answer?.history[0]).toMatchObject({ dug_by: "OWNER" });
    const failed = await withMainAnswerCompanies({ query: async () => { throw new Error("down"); } } as never, "run-1", OWNER, answer);
    expect(failed?.main_answer?.history.map((each) => "dug_by" in each)).toEqual([false, false]);
    expect(mainAnswerWithDiggers(main, new Map())).toBe(main);
  });
});

describe("the owner's answer: a rewrite a one-company dig wrote says so", () => {
  const rewrite = (run: string, state: string) => ({ rewrite_id: `w-${run}`, dig_run_id: run, state });
  const answer = { run_ref: "run-1", path_rewrites: { changed_since: 2, paths: [
    { position_ref: "p1", current: null, history: [rewrite("DIG-one", "READY"), rewrite("dig-several", "READY_WITH_RESERVATION"), rewrite("dig-writing", "WRITING")] },
    // A deeper dig's change, climbed up to this path: the same dig.
    { position_ref: "p2", current: null, history: [rewrite("dig-one", "READY")] }] } } as unknown as Answer;
  const marks = (read: Answer | null) => read?.path_rewrites?.paths.map((path) => path.history.map((each) => (each as { one_company?: true }).one_company));

  it("one query names the finished rewrites' digs, once each, and only a yes marks; a failed read marks every finished one", async () => {
    const asked: unknown[][] = [];
    const read = await withRewriteCompanies({ query: async (...args: unknown[]) => { asked.push(args); return { rows: [{ run_id: "dig-one" }] }; } } as never, answer);
    expect(marks(read)).toEqual([[true, undefined, undefined], [true]]);
    expect(asked.map((args) => args[1])).toEqual([[["dig-one", "dig-several"]]]);
    expect(marks(await withRewriteCompanies({ query: async () => ({ rows: [] }) } as never, answer))).toEqual([[undefined, undefined, undefined], [undefined]]);
    expect(marks(await withRewriteCompanies({ query: async () => { throw new Error("down"); } } as never, answer))).toEqual([[true, true, undefined], [true]]);
  });

  it("a dig's own rewrite the same; nothing finished, nothing asked, the answer as it was", async () => {
    const dig = { run_ref: "dig-one", dig: { rewrite: rewrite("dig-one", "READY") } } as unknown as Answer;
    expect((await withRewriteCompanies({ query: async () => ({ rows: [{ run_id: "dig-one" }] }) } as never, dig))?.dig?.rewrite).toMatchObject({ one_company: true });
    const never = { query: async () => { throw new Error("asked"); } } as never;
    for (const plain of [{ run_ref: "run-1" }, { run_ref: "dig-1", dig: { rewrite: null } }, { run_ref: "run-1", path_rewrites: { changed_since: 0, paths: [
      { position_ref: "p1", current: null, history: [rewrite("dig-one", "FAILED"), rewrite("dig-two", "WRITING")] }] } }] as unknown as Answer[]) {
      expect(await withRewriteCompanies(never, plain)).toBe(plain);
    }
    expect(await withRewriteCompanies(never, null)).toBeNull();
  });
});

// The public list counts a row's "how sure" mix without the page's one-company fact (it reads no receipt); the page counts it with. They
// agree because each published point names the company that wrote it and the one that checked it, and those two decide; the fact is read
// only for a point whose companies cannot be, and the database keeps no check without both on record (ledger.raw_artifact.maker).
describe("the public list's mix and its page's agree on a one-company debate", () => {
  const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
  const withReviews = (outcomes: readonly (string | null)[], checker: string): PublicDebate => PublicDebateSchema.parse({ ...seeded,
    answer: { ...seeded.answer, nodes: (seeded.answer.nodes ?? []).map((node, at) => {
      const outcome = outcomes[at % outcomes.length]!;
      return { ...node, maker_lineage: { maker: "DeepSeek", model_id: "made-up-writer" }, review: outcome === null ? null
        : { ...(node.review ?? {}), outcome, reasons: ["A reason."], provenance_ref: "REDACTED_OWNER_ONLY",
          reviewer_lineage: { maker: at % 2 === 0 ? checker : "DeepSeek", model_id: "made-up-checker" } } };
    }) } });

  it("the mix is the same with the fact and without it, whatever the checks said and whoever made them", () => {
    expect((seeded.answer.nodes ?? []).length).toBeGreaterThan(2);
    for (const checker of ["DeepSeek", "Anthropic"]) {
      for (const outcomes of [[null], [null, "dispute", "cannot-assess"], ["agree"], ["agree", null, "dispute", "agree"]]) {
        const page = withReviews(outcomes, checker);
        expect(publicTrustCounts(page), JSON.stringify([checker, outcomes])).toEqual(publicTrustCounts({ ...page, one_company: true }));
      }
    }
    const nodes = seeded.answer.nodes!.length;
    expect(publicTrustCounts(withReviews(["agree"], "DeepSeek"))?.same_company_agreed).toBe(nodes);
    expect(publicTrustCounts(withReviews(["agree"], "Anthropic"))?.same_company_agreed).toBe(Math.floor(nodes / 2));
  });
});
