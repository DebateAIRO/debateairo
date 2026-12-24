// V4 start step, Task 79c (owner answer Q33 A, 5 Nov 2026): "Your maps" shows a dig made on someone else's public page as a card of its
// own, "Dig: {its pick}" (dig-f30's words), the one case of a dig card of its own. GET /v1/answers says it on each row: `dug_on_public`,
// and for such a dig its first pick's words (`dig_pick`). The page part is the review session's; this is the data it reads. Over
// stand-ins for 0137's own-contributions read, the owner-gated run read and 0135's pick reader; made-up texts only.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApi, type AskApplication } from "@debateai/api";
import {
  AnswerIndexSchema, AnswerSummarySchema, OpenRunSummarySchema, WEB_CONTRACT_LIMITS, contractInventory, type AnswerIndex
} from "@debateai/contract";
import type { PublicContributionRead } from "@debateai/db";
import type { OwnRunListFacts } from "@debateai/serve";
import type { AccountMemoryStore } from "../../apps/api/src/account-memory.js";
import { publicDigRowPart } from "../../tools/v4-mock-api/public-seed.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const PERSON = testHttpIdentity("answers-public-dig-person");
/** An ordinary question of the person's. */
const QUESTION = "11111111-1111-4111-8111-111111111111";
/** The person's own debate, public, and their dig of it (a contribution to its public tree, as every dig on a public debate is). */
const OWN_PUBLIC = "22222222-2222-4222-8222-222222222222";
const OWN_DIG = "33333333-3333-4333-8333-333333333333";
/** Digs on someone else's public page: one answered, one still running under it, one whose pick cannot be read. */
const PUBLIC_DIG = "44444444-4444-4444-8444-444444444444";
const PUBLIC_DIG_RUNNING = "55555555-5555-4555-8555-555555555555";
const NO_PICK_DIG = "66666666-6666-4666-8666-666666666666";
/** The stranger's debate behind that page, and the page. */
const STRANGER_ROOT = "77777777-7777-4777-8777-777777777777";
const PUBLICATION = "88888888-8888-4888-8888-888888888888";

const PICK = "Is storage cheap enough for a two-week winter lull?";
const RUNNING_PICK = "Small towns behave differently.";

const answerRow = (runRef: string, seq: number, question: string) => ({
  answer_id: `aaaa${runRef.slice(4)}`, run_ref: runRef, answer_version: 1, question_line: question, verdict_state: null, abstention: null,
  serve_state: "COMPOSED" as const, staleness_state: "FRESH" as const, builds_on_previous: false, created_at_sequence: seq
});
const INDEX: AnswerIndex = AnswerIndexSchema.parse({
  items: [
    answerRow(NO_PICK_DIG, 9, "Look deeper into this part of the answer: free fares for everyone."),
    answerRow(PUBLIC_DIG, 8, "Look deeper into this part of the answer: mostly renewables."),
    answerRow(OWN_DIG, 7, "Look deeper into this part of the answer: keep the old reactors."),
    answerRow(OWN_PUBLIC, 6, "Should my country keep its old nuclear reactors running?"),
    answerRow(QUESTION, 5, "Should my town close the old centre to cars at weekends?")
  ],
  open_runs: [{ run_ref: PUBLIC_DIG_RUNNING, question_line: "Look deeper into this part of the answer: small towns.", state: "RUNNING",
    terminal_reason: null, created_at_sequence: 10 }],
  limit: 20, offset: 0, total: 6
});

const contribution = (digRunId: string, rootRunId: string, parentRunId: string, state: Partial<PublicContributionRead> = {}): PublicContributionRead => ({
  dig_run_id: digRunId, publication_ref: PUBLICATION, root_run_id: rootRunId, parent_run_id: parentRunId, position_ref: "b1",
  contributed_at: "2026-11-05T09:00:00.000Z", outcome: null, checked_at: null, contributor: "quiet-heron", ...state
});
/** Let through by the check, on the page: the one state in which a dig's row names the page. */
const ON_PAGE: Partial<PublicContributionRead> = { outcome: "ALLOWED", checked_at: "2026-11-05T09:10:00.000Z", off_for_review: false };
/** The person's contributions, as 0137 keeps them: two on the page, one still being checked. */
const CONTRIBUTIONS: readonly PublicContributionRead[] = [
  contribution(OWN_DIG, OWN_PUBLIC, OWN_PUBLIC, ON_PAGE),
  contribution(PUBLIC_DIG, STRANGER_ROOT, STRANGER_ROOT, ON_PAGE),
  contribution(PUBLIC_DIG_RUNNING, STRANGER_ROOT, PUBLIC_DIG),
  contribution(NO_PICK_DIG, STRANGER_ROOT, STRANGER_ROOT, ON_PAGE)
];
/** The person's own runs: the owner-gated run read finds these, and nothing of the stranger's. */
const OWN_RUNS = new Set([QUESTION, OWN_PUBLIC, OWN_DIG, PUBLIC_DIG, PUBLIC_DIG_RUNNING, NO_PICK_DIG]);

type Faults = Partial<Readonly<{ readOwn: string; readRun: string; pick: string }>>;
type Seen = { readOwn: string[]; readRun: string[]; picks: string[]; readRunAsked: unknown[] };

function apiOver(input: Readonly<{ publicTree?: boolean; faults?: Faults; picks?: Readonly<Record<string, string | null>>;
  contributions?: readonly PublicContributionRead[]; facts?: ReadonlyMap<string, OwnRunListFacts> | "FAILS" | "NO_READ"; factReads?: (readonly string[])[];
  memory?: AccountMemoryStore }> = {}) {
  const contributions = input.contributions ?? CONTRIBUTIONS;
  const seen: Seen = { readOwn: [], readRun: [], picks: [], readRunAsked: [] };
  const faults = input.faults ?? {};
  const picks = input.picks ?? { [PUBLIC_DIG]: PICK, [PUBLIC_DIG_RUNNING]: RUNNING_PICK, [NO_PICK_DIG]: null };
  const application = {
    readAnswerIndex: async () => INDEX,
    // By default the list's own read says every public page asked about is still its debate's current publication, and nothing else.
    ...(input.facts === "NO_READ" ? {} : { readOwnRunListFacts: async (runIds: readonly string[]) => {
      input.factReads?.push(runIds);
      if (input.facts === "FAILS") throw new Error("list facts down");
      return input.facts ?? new Map(runIds.map((runId): [string, OwnRunListFacts] =>
        [runId, { dugFrom: undefined, pathFirst: null, digRoot: null, publicPageCurrent: true }]));
    } }),
    readRun: async (runId: string, _session: unknown, _ownership: unknown, read?: unknown) => {
      seen.readRun.push(runId);
      seen.readRunAsked.push(read);
      if (faults.readRun === runId) throw new Error("run read failed");
      return OWN_RUNS.has(runId) ? { run_ref: runId, question_line: "q", state: "SETTLED", terminal_reason: null, hold_until: null } : null;
    }
  } as unknown as AskApplication;
  const api = buildApi({
    application,
    sessions: testSessionApplication([PERSON]),
    allowedOrigin: TEST_APP_ORIGIN,
    ...(input.memory === undefined ? {} : { accountMemory: input.memory }),
    ...(input.publicTree === false ? {} : {
      publicTree: {
        pool: {} as never,
        ownPage: { holdsPrivateDig: async () => false, standsSince: async () => null },
        tree: {} as never,
        // 0137's read_own_public_contributions: the person's own, where the run is the dig, its parent or its root.
        contributions: { readOwn: async (ownerRef: string, runId: string) => {
          seen.readOwn.push(runId);
          if (faults.readOwn === runId) throw new Error("contributions read failed");
          return ownerRef !== PERSON.authenticated.ownerRef ? [] : contributions.filter((entry) =>
            entry.dig_run_id === runId || entry.parent_run_id === runId || entry.root_run_id === runId);
        } } as never,
        readPublicDebate: async () => null, readPublicPageForDig: async () => null
      },
      // 0135's reader: the dig's first pick, opened under its own run key.
      publicDigPick: async (digRunId: string) => {
        seen.picks.push(digRunId);
        if (faults.pick === digRunId) throw new Error("pick read failed");
        return picks[digRunId] ?? null;
      }
    })
  });
  return { api, seen };
}

/** `digLinks`: the list as the shelf asks for it, every row saying whether it is a dig (`dig_links=1`). */
async function readIndex(api: ReturnType<typeof apiOver>["api"], digLinks = false) {
  const response = await api.inject({ method: "GET", url: `/v1/answers?limit=20&offset=0${digLinks ? "&dig_links=1" : ""}`, headers: testSessionHeaders(PERSON) });
  expect(response.statusCode).toBe(200);
  return response.json() as AnswerIndex & { items: Record<string, unknown>[]; open_runs: Record<string, unknown>[] };
}
const rowOf = (index: { items: Record<string, unknown>[]; open_runs: Record<string, unknown>[] }, runRef: string) =>
  [...index.items, ...index.open_runs].find((row) => row.run_ref === runRef)!;

describe("GET /v1/answers marks a dig made on someone else's public page, with its pick (Q33 A)", () => {
  it("a dig on a public page is true with its first pick's words; a dig of the person's own debate and an ordinary question are false", async () => {
    const { api, seen } = apiOver();
    const index = await readIndex(api);
    expect(rowOf(index, PUBLIC_DIG)).toMatchObject({ dug_on_public: true, dig_pick: PICK });
    // Still running: the open row says it too.
    expect(rowOf(index, PUBLIC_DIG_RUNNING)).toMatchObject({ dug_on_public: true, dig_pick: RUNNING_PICK });
    // A dig of the person's own public debate is a contribution too, but it sits under its own question.
    expect(rowOf(index, OWN_DIG).dug_on_public).toBe(false);
    // Its debate's read lists that contribution (its root): only the row's own contribution counts.
    expect(rowOf(index, OWN_PUBLIC).dug_on_public).toBe(false);
    expect(rowOf(index, QUESTION).dug_on_public).toBe(false);
    for (const runRef of [OWN_DIG, OWN_PUBLIC, QUESTION]) expect(Object.hasOwn(rowOf(index, runRef), "dig_pick"), runRef).toBe(false);
    // A dig on a public page whose pick cannot be read (none kept, or its key gone) is marked without one.
    expect(rowOf(index, NO_PICK_DIG).dug_on_public).toBe(true);
    expect(Object.hasOwn(rowOf(index, NO_PICK_DIG), "dig_pick")).toBe(false);
    // Each that is on the page says the page and the path of it it was made on, so its card opens the page at the dig. The one still
    // being checked is on no page yet: its row names none, and its card opens its own map.
    for (const runRef of [PUBLIC_DIG, NO_PICK_DIG]) {
      expect(rowOf(index, runRef), runRef).toMatchObject({ dig_public_ref: PUBLICATION, dig_public_place: "b1" });
    }
    for (const runRef of [PUBLIC_DIG_RUNNING, OWN_DIG, OWN_PUBLIC, QUESTION]) {
      expect(Object.hasOwn(rowOf(index, runRef), "dig_public_ref"), runRef).toBe(false);
      expect(Object.hasOwn(rowOf(index, runRef), "dig_public_place"), runRef).toBe(false);
    }
    // The members come last, as the contract names them.
    expect(Object.keys(rowOf(index, PUBLIC_DIG)).slice(-4)).toEqual(["dug_on_public", "dig_pick", "dig_public_ref", "dig_public_place"]);
    expect(Object.keys(rowOf(index, PUBLIC_DIG_RUNNING)).slice(-2)).toEqual(["dug_on_public", "dig_pick"]);
    expect(Object.keys(rowOf(index, QUESTION)).at(-1)).toBe("dug_on_public");
    // Each debate behind a contribution is asked about once; a pick is read only for a dig on someone else's page.
    expect([...seen.readRun].sort()).toEqual([OWN_PUBLIC, STRANGER_ROOT]);
    // Whether each is the person's only: no one-company fact is read for a row.
    expect(seen.readRunAsked).toEqual([{ withOneCompany: false }, { withOneCompany: false }]);
    expect([...seen.picks].sort()).toEqual([PUBLIC_DIG, PUBLIC_DIG_RUNNING, NO_PICK_DIG].sort());
    expect(AnswerIndexSchema.safeParse(index).success).toBe(true);
    await api.close();
  });

  it("names the page only while the dig is on it: never while it is checked, delayed, kept private, unfinished, removed or held off for a review", async () => {
    const states: readonly (readonly [string, Partial<PublicContributionRead>])[] = [
      ["being checked", {}],
      ["kept private by the check", { outcome: "REFUSED", checked_at: "2026-11-05T09:10:00.000Z" }],
      ["not finished", { outcome: "UNAVAILABLE", checked_at: "2026-11-05T09:10:00.000Z" }],
      ["held off the page for a review", { ...ON_PAGE, off_for_review: true }],
      ["removed after a review", { ...ON_PAGE, removed_after_review: true }],
      ["kept private by a review", { ...ON_PAGE, kept_private_after_review: true }],
      ["on the page", ON_PAGE]
    ];
    for (const [state, part] of states) {
      const { api } = apiOver({ contributions: [contribution(PUBLIC_DIG, STRANGER_ROOT, STRANGER_ROOT, part)] });
      const row = rowOf(await readIndex(api), PUBLIC_DIG);
      expect(row.dug_on_public, state).toBe(true);
      expect(row.dig_pick, state).toBe(PICK);
      if (state === "on the page") expect(row, state).toMatchObject({ dig_public_ref: PUBLICATION, dig_public_place: "b1" });
      else {
        expect(Object.hasOwn(row, "dig_public_ref"), state).toBe(false);
        expect(Object.hasOwn(row, "dig_public_place"), state).toBe(false);
      }
      await api.close();
    }
  });

  it("reads what the list knows of its own runs once for the whole page, and puts each run's totals and parent on its row", async () => {
    const totals = { ais: 4, calls: 58, searches: 3, pages: 7, digs: 1, first_searches: 0 };
    const factReads: (readonly string[])[] = [];
    const facts = new Map<string, OwnRunListFacts>([
      [QUESTION, { totals, dugFrom: undefined, pathFirst: null, digRoot: null, publicPageCurrent: null }],
      [OWN_PUBLIC, { totals, dugFrom: null, pathFirst: null, digRoot: null, publicPageCurrent: null }],
      [OWN_DIG, { dugFrom: OWN_PUBLIC, pathFirst: true, digRoot: OWN_PUBLIC, publicPageCurrent: null }],
      [PUBLIC_DIG, { dugFrom: undefined, pathFirst: null, digRoot: null, publicPageCurrent: true }],
      // The public page this dig was on is no longer its debate's current publication: its card opens the dig's own map.
      [NO_PICK_DIG, { dugFrom: undefined, pathFirst: null, digRoot: null, publicPageCurrent: false }]
    ]);
    const { api } = apiOver({ contributions: [contribution(OWN_DIG, OWN_PUBLIC, OWN_PUBLIC, ON_PAGE), contribution(PUBLIC_DIG, STRANGER_ROOT, STRANGER_ROOT, ON_PAGE),
      contribution(NO_PICK_DIG, STRANGER_ROOT, STRANGER_ROOT, ON_PAGE)], facts, factReads });
    const index = await readIndex(api);
    // One read for the page, whatever its length, asking for every run on it.
    expect(factReads).toHaveLength(1);
    expect([...factReads[0]!].sort()).toEqual([QUESTION, OWN_PUBLIC, OWN_DIG, PUBLIC_DIG, NO_PICK_DIG, PUBLIC_DIG_RUNNING].sort());
    expect(rowOf(index, QUESTION)).toMatchObject({ totals });
    expect(Object.hasOwn(rowOf(index, QUESTION), "dug_from")).toBe(false);
    expect(rowOf(index, OWN_PUBLIC)).toMatchObject({ totals, dug_from: null });
    expect(rowOf(index, OWN_DIG)).toMatchObject({ dug_from: OWN_PUBLIC, dig_path_first: true, dig_root: OWN_PUBLIC });
    expect(Object.hasOwn(rowOf(index, PUBLIC_DIG), "dig_root")).toBe(false);
    expect(Object.hasOwn(rowOf(index, OWN_DIG), "totals")).toBe(false);
    expect(rowOf(index, PUBLIC_DIG)).toMatchObject({ dig_public_ref: PUBLICATION });
    expect(Object.hasOwn(rowOf(index, NO_PICK_DIG), "dig_public_ref")).toBe(false);
    expect(Object.keys(rowOf(index, OWN_PUBLIC)).slice(-3)).toEqual(["dug_on_public", "dug_from", "totals"]);
    expect(Object.keys(rowOf(index, OWN_DIG)).slice(-4)).toEqual(["dug_on_public", "dug_from", "dig_path_first", "dig_root"]);
    expect(AnswerIndexSchema.safeParse(index).success).toBe(true);
    await api.close();
  });

  it("a list read that fails serves the list without the line, the parents or the page names it would have given", async () => {
    const factReads: (readonly string[])[] = [];
    const { api } = apiOver({ contributions: [contribution(PUBLIC_DIG, STRANGER_ROOT, STRANGER_ROOT, ON_PAGE)], facts: "FAILS", factReads });
    const index = await readIndex(api);
    expect(factReads).toHaveLength(1);
    for (const row of [...index.items, ...index.open_runs]) {
      for (const member of ["totals", "dug_from", "dig_path_first", "dig_root"]) expect(Object.hasOwn(row, member), `${String(row.run_ref)} ${member}`).toBe(false);
    }
    // The public dig is still marked with its pick, but its page is not known to be current, so the row names no page and its card
    // opens the dig's own map.
    expect(rowOf(index, PUBLIC_DIG)).toMatchObject({ dug_on_public: true, dig_pick: PICK });
    expect(Object.hasOwn(rowOf(index, PUBLIC_DIG), "dig_public_ref")).toBe(false);
    expect(Object.hasOwn(rowOf(index, PUBLIC_DIG), "dig_public_place")).toBe(false);
    expect(AnswerIndexSchema.safeParse(index).success).toBe(true);
    await api.close();
  });

  it("names a public dig's page only when the list's read says it is still current: not when the read is missing or says nothing of it", async () => {
    const only = [contribution(PUBLIC_DIG, STRANGER_ROOT, STRANGER_ROOT, ON_PAGE)];
    for (const [label, facts] of [["no read", "NO_READ"], ["the run absent from the read", new Map<string, OwnRunListFacts>()],
      ["the read saying not known", new Map<string, OwnRunListFacts>([[PUBLIC_DIG, { dugFrom: undefined, pathFirst: null, digRoot: null, publicPageCurrent: null }]])]] as const) {
      const { api } = apiOver({ contributions: only, facts });
      const row = rowOf(await readIndex(api), PUBLIC_DIG);
      expect(row, label).toMatchObject({ dug_on_public: true, dig_pick: PICK });
      expect(Object.hasOwn(row, "dig_public_ref"), label).toBe(false);
      await api.close();
    }
  });

  it("without the public tree the rows are today's, byte for byte", async () => {
    const { api } = apiOver({ publicTree: false });
    const response = await api.inject({ method: "GET", url: "/v1/answers?limit=20&offset=0", headers: testSessionHeaders(PERSON) });
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe(JSON.stringify(INDEX));
    await api.close();
  });

  it("a read that fails leaves its row unmarked; a pick that fails or does not fit leaves the mark without the words", async () => {
    const failing = apiOver({ faults: { readOwn: PUBLIC_DIG, readRun: STRANGER_ROOT } });
    const index = await readIndex(failing.api);
    for (const runRef of [PUBLIC_DIG, PUBLIC_DIG_RUNNING, NO_PICK_DIG]) {
      expect(rowOf(index, runRef).dug_on_public, runRef).toBe(false);
      expect(Object.hasOwn(rowOf(index, runRef), "dig_pick"), runRef).toBe(false);
      expect(Object.hasOwn(rowOf(index, runRef), "dig_public_ref"), runRef).toBe(false);
    }
    await failing.api.close();
    const blank = apiOver({ faults: { pick: PUBLIC_DIG }, picks: { [PUBLIC_DIG_RUNNING]: "  ", [NO_PICK_DIG]: "x".repeat(WEB_CONTRACT_LIMITS.pickTextMaxChars + 1) } });
    const marked = await readIndex(blank.api);
    for (const runRef of [PUBLIC_DIG, PUBLIC_DIG_RUNNING, NO_PICK_DIG]) {
      expect(rowOf(marked, runRef).dug_on_public, runRef).toBe(true);
      expect(Object.hasOwn(rowOf(marked, runRef), "dig_pick"), runRef).toBe(false);
    }
    await blank.api.close();
  });
});

/**
 * A stand-in for 0131's dig-link read: the person's runs (OWN_RUNS) answer with the parent their link names (none: no link), and
 * every other run, or another person, reads as not theirs (null). Each call is recorded; `failing` runs throw.
 */
function digLinkStore(parents: Readonly<Record<string, readonly [string, readonly string[]]>>, failing: ReadonlySet<string> = new Set()) {
  const asked: string[] = [];
  const store = {
    readDigLinks: async (ownerRef: string, runId: string) => {
      asked.push(runId);
      if (failing.has(runId)) throw new Error("dig links down");
      if (ownerRef !== PERSON.authenticated.ownerRef || !OWN_RUNS.has(runId)) return null;
      const parent = parents[runId];
      return { parent: parent === undefined ? null : { parent_run_id: parent[0], child_run_id: runId, places: [...parent[1]], mode: "quick" as const,
        created_at: "2026-11-05T09:00:00.000Z" }, children: [] };
    }
  } as unknown as AccountMemoryStore;
  return { store, asked };
}

describe("GET /v1/answers says on every row whether it is a dig, from the account's dig links when its investigation does not", () => {
  it("reads no dig link for a list that does not ask: the rows stay as the list's own read left them", async () => {
    const { store, asked } = digLinkStore({ [OWN_DIG]: [OWN_PUBLIC, ["path:b1"]] });
    const { api } = apiOver({ publicTree: false, memory: store });
    const index = await readIndex(api);
    expect(asked).toEqual([]);
    for (const runRef of [QUESTION, OWN_DIG]) expect(Object.hasOwn(rowOf(index, runRef), "dug_from"), runRef).toBe(false);
    await api.close();
  });

  it("an ordinary debate in no investigation is null; a dig known only by its link names its parent and whether its first place is a path's", async () => {
    const { store, asked } = digLinkStore({ [OWN_DIG]: [OWN_PUBLIC, ["path:b1", "w"]], [PUBLIC_DIG_RUNNING]: [PUBLIC_DIG, ["n-2"]] });
    const { api } = apiOver({ publicTree: false, memory: store });
    const index = await readIndex(api, true);
    for (const runRef of [QUESTION, OWN_PUBLIC, PUBLIC_DIG, NO_PICK_DIG]) {
      expect(rowOf(index, runRef).dug_from, runRef).toBeNull();
      expect(Object.hasOwn(rowOf(index, runRef), "dig_path_first"), runRef).toBe(false);
    }
    expect(rowOf(index, OWN_DIG)).toMatchObject({ dug_from: OWN_PUBLIC, dig_path_first: true });
    // An open run is placed by the same rule.
    expect(rowOf(index, PUBLIC_DIG_RUNNING)).toMatchObject({ dug_from: PUBLIC_DIG, dig_path_first: false });
    // One read per row, side by side; a parent on the page is not read again to know it is the person's.
    expect([...asked].sort()).toEqual([...OWN_RUNS].sort());
    expect(AnswerIndexSchema.safeParse(index).success).toBe(true);
    await api.close();
  });

  it("asks only the rows the list's own read left unsaid, and none the list's read did not find", async () => {
    const { store, asked } = digLinkStore({});
    const facts = new Map<string, OwnRunListFacts>([
      [QUESTION, { dugFrom: undefined, pathFirst: null, digRoot: null, publicPageCurrent: null }],
      [OWN_PUBLIC, { dugFrom: null, pathFirst: null, digRoot: null, publicPageCurrent: null }],
      [OWN_DIG, { dugFrom: OWN_PUBLIC, pathFirst: true, digRoot: OWN_PUBLIC, publicPageCurrent: null }]
    ]);
    const { api } = apiOver({ publicTree: false, memory: store, facts });
    const index = await readIndex(api, true);
    expect(asked).toEqual([QUESTION]);
    expect(rowOf(index, QUESTION).dug_from).toBeNull();
    expect(rowOf(index, OWN_DIG)).toMatchObject({ dug_from: OWN_PUBLIC, dig_path_first: true, dig_root: OWN_PUBLIC });
    for (const runRef of [PUBLIC_DIG, NO_PICK_DIG, PUBLIC_DIG_RUNNING]) expect(Object.hasOwn(rowOf(index, runRef), "dug_from"), runRef).toBe(false);
    await api.close();
  });

  it("a dig marked as made on someone else's public page is not asked", async () => {
    const { store, asked } = digLinkStore({});
    const { api } = apiOver({ memory: store });
    const index = await readIndex(api, true);
    expect([...asked].sort()).toEqual([QUESTION, OWN_PUBLIC, OWN_DIG].sort());
    for (const runRef of [PUBLIC_DIG, NO_PICK_DIG, PUBLIC_DIG_RUNNING]) expect(Object.hasOwn(rowOf(index, runRef), "dug_from"), runRef).toBe(false);
    await api.close();
  });

  it("never names another account's run: a link to a run that is not the person's leaves the row as it was", async () => {
    const { store, asked } = digLinkStore({ [OWN_DIG]: [STRANGER_ROOT, ["path:b1"]] });
    const { api } = apiOver({ publicTree: false, memory: store });
    const response = await api.inject({ method: "GET", url: "/v1/answers?limit=20&offset=0&dig_links=1", headers: testSessionHeaders(PERSON) });
    expect(response.body.includes(STRANGER_ROOT)).toBe(false);
    const index = response.json() as AnswerIndex & { items: Record<string, unknown>[]; open_runs: Record<string, unknown>[] };
    for (const member of ["dug_from", "dig_path_first"]) expect(Object.hasOwn(rowOf(index, OWN_DIG), member), member).toBe(false);
    // Its parent was asked once, to learn it is not the person's.
    expect(asked.filter((runId) => runId === STRANGER_ROOT)).toHaveLength(1);
    await api.close();
  });

  it("a read that fails leaves its row without the member; no store leaves every row without it", async () => {
    const { store } = digLinkStore({}, new Set([QUESTION]));
    const failing = apiOver({ publicTree: false, memory: store });
    const index = await readIndex(failing.api, true);
    expect(Object.hasOwn(rowOf(index, QUESTION), "dug_from")).toBe(false);
    expect(rowOf(index, OWN_PUBLIC).dug_from).toBeNull();
    await failing.api.close();
    const none = apiOver({ publicTree: false });
    const bare = await readIndex(none.api, true);
    for (const row of [...bare.items, ...bare.open_runs]) expect(Object.hasOwn(row, "dug_from"), String(row.run_ref)).toBe(false);
    await none.api.close();
  });
});

describe("the contract's rows name the two members (Task 79c)", () => {
  const ITEM = answerRow(QUESTION, 5, "Should my town close the old centre to cars at weekends?");
  const OPEN = { run_ref: PUBLIC_DIG_RUNNING, question_line: "Look deeper.", state: "RUNNING", terminal_reason: null, created_at_sequence: 10 };

  it("both row shapes end with them, optional: an old row parses unchanged", () => {
    // The list's own members follow them: the run a row was dug from, on a served row its totals line, and last the private copy a dig
    // belongs to (0265).
    expect(Object.keys(AnswerSummarySchema.shape).slice(-9)).toEqual(["dug_on_public", "dig_pick", "dig_public_ref", "dig_public_place", "dug_from",
      "dig_path_first", "dig_root", "totals", "private_copy_of"]);
    expect(Object.keys(OpenRunSummarySchema.shape).slice(-8)).toEqual(["dug_on_public", "dig_pick", "dig_public_ref", "dig_public_place", "dug_from",
      "dig_path_first", "dig_root", "private_copy_of"]);
    for (const schema of [AnswerSummarySchema, OpenRunSummarySchema]) {
      const json = z.toJSONSchema(schema, { unrepresentable: "any" }) as { required: string[] };
      expect(json.required).not.toContain("dug_on_public");
      expect(json.required).not.toContain("dig_pick");
    }
    expect(AnswerSummarySchema.parse(ITEM)).toEqual(ITEM);
    expect(OpenRunSummarySchema.parse(OPEN)).toEqual(OPEN);
    expect(AnswerSummarySchema.parse({ ...ITEM, dug_on_public: false })).toEqual({ ...ITEM, dug_on_public: false });
    expect(OpenRunSummarySchema.parse({ ...OPEN, dug_on_public: true, dig_pick: PICK })).toEqual({ ...OPEN, dug_on_public: true, dig_pick: PICK });
  });

  it("a pick only on a row marked true, as words that fit a pick", () => {
    for (const [schema, row] of [[AnswerSummarySchema, ITEM], [OpenRunSummarySchema, OPEN]] as const) {
      expect(schema.safeParse({ ...row, dug_on_public: true, dig_pick: PICK }).success).toBe(true);
      expect(schema.safeParse({ ...row, dug_on_public: true }).success).toBe(true);
      expect(schema.safeParse({ ...row, dig_pick: PICK }).success).toBe(false);
      expect(schema.safeParse({ ...row, dug_on_public: false, dig_pick: PICK }).success).toBe(false);
      expect(schema.safeParse({ ...row, dug_on_public: true, dig_pick: " " }).success).toBe(false);
      expect(schema.safeParse({ ...row, dug_on_public: true, dig_pick: "x".repeat(WEB_CONTRACT_LIMITS.pickTextMaxChars + 1) }).success).toBe(false);
      expect(schema.safeParse({ ...row, dug_on_public: "yes" }).success).toBe(false);
    }
  });

  it("the page and the place only on a row marked true, the place only beside its page", () => {
    for (const [schema, row] of [[AnswerSummarySchema, ITEM], [OpenRunSummarySchema, OPEN]] as const) {
      expect(schema.safeParse({ ...row, dug_on_public: true, dig_public_ref: PUBLICATION, dig_public_place: "b1" }).success).toBe(true);
      expect(schema.safeParse({ ...row, dug_on_public: true, dig_public_ref: PUBLICATION }).success).toBe(true);
      expect(schema.safeParse({ ...row, dug_on_public: true, dig_public_place: "b1" }).success).toBe(false);
      expect(schema.safeParse({ ...row, dug_on_public: false, dig_public_ref: PUBLICATION }).success).toBe(false);
      expect(schema.safeParse({ ...row, dig_public_ref: PUBLICATION }).success).toBe(false);
      expect(schema.safeParse({ ...row, dug_on_public: true, dig_public_ref: "not-a-page" }).success).toBe(false);
      expect(schema.safeParse({ ...row, dug_on_public: true, dig_public_ref: PUBLICATION, dig_public_place: "x".repeat(161) }).success).toBe(false);
    }
  });

  it("the inventory keeps the same shapes, whose field lists (as generate.ts writes them) end with the two; no route is added", () => {
    const resources = contractInventory.resources as unknown as Record<string, unknown>;
    expect(resources.AnswerSummarySchema).toBe(AnswerSummarySchema);
    expect(resources.OpenRunSummarySchema).toBe(OpenRunSummarySchema);
    expect(resources.AnswerIndexSchema).toBe(AnswerIndexSchema);
    for (const name of ["AnswerSummarySchema", "OpenRunSummarySchema"]) {
      const schema = resources[name] as z.ZodObject;
      const keys = Object.keys(schema.shape);
      expect(keys.slice(keys.indexOf("dug_on_public"), keys.indexOf("dug_on_public") + 4), name).toEqual(["dug_on_public", "dig_pick", "dig_public_ref", "dig_public_place"]);
    }
    expect(contractInventory.routes.filter((route) => route.startsWith("GET /v1/answers"))).toContain("GET /v1/answers");
  });
});

describe("the mock API serves both (Task 79c)", () => {
  it("a dig on someone else's public page says true with its pick, or true alone without one; every other row says false", () => {
    expect(publicDigRowPart(undefined)).toEqual({ dug_on_public: false });
    expect(publicDigRowPart({ pick: RUNNING_PICK })).toEqual({ dug_on_public: true, dig_pick: RUNNING_PICK });
    expect(publicDigRowPart({ pick: null })).toEqual({ dug_on_public: true });
    expect(publicDigRowPart({ pick: null, publicRef: PUBLICATION, place: "b1" }, true)).toEqual({ dug_on_public: true, dig_public_ref: PUBLICATION, dig_public_place: "b1" });
    expect(publicDigRowPart({ pick: PICK, publicRef: PUBLICATION, place: null }, true)).toEqual({ dug_on_public: true, dig_pick: PICK, dig_public_ref: PUBLICATION });
    // Not on the page (checked, kept private, removed): no page.
    expect(publicDigRowPart({ pick: PICK, publicRef: PUBLICATION, place: "b1" }, false)).toEqual({ dug_on_public: true, dig_pick: PICK });
    const item = answerRow(QUESTION, 5, "Should my town close the old centre to cars at weekends?");
    for (const part of [publicDigRowPart(undefined), publicDigRowPart({ pick: PICK }), publicDigRowPart({ pick: null })]) {
      expect(AnswerSummarySchema.safeParse({ ...item, ...part }).success).toBe(true);
    }
  });

  it("the answer list adds it to served and open rows; the seeded digs on a public page and a new public dig carry their pick", () => {
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    const shelf = server.slice(server.indexOf("function shelfPart("), server.indexOf("function answerIndex("));
    expect(shelf.match(/publicDigRowPart\(run\.publicDig, onPage\)/gu)).toHaveLength(2);
    // The seeded digs on the public debate (each in one state of its check), with the pick their answer carries.
    expect(server).toContain('run.publicDig = Object.freeze({ pick: SEEDED_CONTRIBUTION_PICK, publicRef: PUBLIC_REF, place: "p-fares" });');
    expect(server).toContain('picks: [{ kind: "OWN_VIEW", place: "path:p-fares", text: SEEDED_CONTRIBUTION_PICK, by: "PERSON_OWN_VIEW" }]');
    // A dig the page sends with `public_parent`: its first pick, or none; waiting or running alike.
    expect(server).toContain("Object.freeze({ pick: publicParent.picks?.[0]?.text ?? null, publicRef: publicParent.public_ref, place: publicPlace });");
    expect(server).toContain("const run = addRun({ runRef, question, seq, waiting: true, ...(publicDig === undefined ? {} : { publicDig }) });");
    expect(server).toContain("if (publicDig !== undefined) run.publicDig = publicDig;");
  });
});
