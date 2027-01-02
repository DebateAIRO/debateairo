// tests/unit/path-rewrite-sweep.test.ts
// W3-7 (dig-model revision 2026-10-30): the path rewrite made robust. Every turn ends with a row (an unreadable parent or
// unreadable dig paths end it FAILED, the path keeping its text, and the next dig goes on); the dig's own paths are stored
// before the turn is taken; a turn waiting behind another is held at most its bound and then left to the sweep; the sweep
// runs a rewrite whose runner stopped again from the store alone, its answered calls replayed (nothing paid twice), never
// beside a live copy, and ends FAILED a dig whose material cannot be read once it has waited past the give-up time.
import { describe, expect, it } from "vitest";
import type { UnwrittenPathRewrite } from "@debateai/db";
import type { ProviderGateway } from "@debateai/providers";
import {
  UNKNOWN_PARENT_CODES, createPathRewriteInFlight, digPathsOf, runDigPathRewrite, type PathRewriteRunnerSettings, type PathRewriteStoredInput
} from "../../apps/runner/src/path-rewrite.js";
import { composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import { delayedDigs } from "../../apps/runner/src/path-climb.js";
import { sweepPathRewrites } from "../../apps/runner/src/path-rewrite-sweep.js";
import { createReplayBook, recordedCalls } from "../../apps/runner/src/run-replay.js";
import {
  DIG_A, DIG_B, PARENT_RUN, POSITION, dig, digSnapshot, down, memoryStore, membersOf, parentOf, recorded, settingsOver, team, until, vendor,
  writesFitting, type Logged
} from "../support/path-rewrite-world.js";

/** The runner's pool as these compositions read it: a run's receipt and panel only (the final steps' one-company seats), no run row here. */
const NO_RUN_ROW = { query: async () => ({ rows: [] }) } as never;

/** 0135's material in memory: what `recordInput` stored, read back by `storedInputOf`. */
function inputStore() {
  const stored = new Map<string, PathRewriteStoredInput>();
  const order: string[] = [];
  return Object.freeze({
    stored, order,
    sources: {
      recordInput: async (runId: string, workItemId: string, digPaths: PathRewriteStoredInput["digPaths"]) => {
        order.push(`input ${runId}`);
        if (stored.has(runId)) return "ALREADY";
        stored.set(runId, JSON.parse(JSON.stringify({ workItemId, digPaths })) as PathRewriteStoredInput);
        return "RECORDED";
      },
      storedInputOf: async (runId: string) => stored.get(runId) ?? null
    }
  });
}

function withSources(settings: PathRewriteRunnerSettings, extra: Partial<PathRewriteRunnerSettings["sources"]>): PathRewriteRunnerSettings {
  return Object.freeze({ ...settings, sources: Object.freeze({ ...settings.sources, ...extra }) });
}

const open = (runId: string, pathSeq: number | null, since = "2026-10-31T00:00:00.000Z"): UnwrittenPathRewrite =>
  Object.freeze({ runId, parentRunId: PARENT_RUN, positionRef: POSITION, pathSeq, since });
const NOW = () => new Date("2026-10-31T01:00:00.000Z");
/** The runner's configured members, as the sweep is handed them (the story writer's boot resolver's). */
const rolesOf = (vendors: ReturnType<typeof team>) => {
  const members = membersOf(vendors);
  return { resolveProvider: members.resolve, backupCandidates: members.backups };
};

describe("W3-7 every turn ends with a row", () => {
  it("an unreadable parent ends the turn FAILED with the clear codes, and the next dig of the path writes", async () => {
    const store = memoryStore();
    const parent = parentOf(store);
    let broken = true;
    const settings = withSources(settingsOver({ store, parent, digs: new Map([[DIG_A, dig()], [DIG_B, dig()]]) }), {
      parentPathOf: async (input) => { if (broken) throw Object.assign(new Error("gone"), { code: "57P01" }); return parent.parentPathOf(input); },
      parentCodesOf: async () => ({ answerVersion: 3, fate: "HELD_UP" as const })
    });
    const vendors = team();
    expect(await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(vendors)))).toBe(true);
    expect(store.rewrites[0]).toMatchObject({ digRunId: DIG_A, outcome: "FAILED", failureCode: "PATH_REWRITE_PARENT_UNREAD",
      parentAnswerVersion: 3, fateBefore: "HELD_UP", rounds: 0, content: null, writerLineage: null });
    // Nothing was sent for it: no material, no call.
    expect(vendors.haiku.bodies).toHaveLength(0);
    broken = false;
    await runDigPathRewrite(settings, digSnapshot(DIG_B, membersOf(team())));
    expect(store.rewrites.map((row) => [row.digRunId, row.outcome])).toEqual([[DIG_A, "FAILED"], [DIG_B, "READY"]]);
  });

  it("without readable codes either, the FAILED row takes the unknown codes (never served)", async () => {
    const store = memoryStore();
    const settings = withSources(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), {
      parentPathOf: async () => { throw new Error("gone"); },
      parentCodesOf: async () => { throw new Error("also gone"); }
    });
    await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(team())));
    expect(store.rewrites[0]).toMatchObject({ outcome: "FAILED", parentAnswerVersion: UNKNOWN_PARENT_CODES.answerVersion,
      fateBefore: UNKNOWN_PARENT_CODES.fate });
  });

  it("the dig's own paths unreadable: the turn is still taken and ends FAILED, so no later dig waits", async () => {
    const store = memoryStore();
    const settings = withSources(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), {
      readEnrichment: async () => { throw new Error("review store down"); }
    });
    expect(await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(team())))).toBe(true);
    expect(store.turns).toHaveLength(1);
    expect(store.rewrites[0]).toMatchObject({ outcome: "FAILED", failureCode: "PATH_REWRITE_DIG_PATHS_UNREAD", fateBefore: "HELD_UP" });
  });
});

describe("W3-7 the dig's material is stored before its turn", () => {
  it("recordInput comes first, with the work item and the dig's own paths the rewrite then uses", async () => {
    const store = memoryStore();
    const inputs = inputStore();
    const settings = withSources(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), inputs.sources);
    const turns = { ...store.turnsPort, takeRewriteTurn: async (...args: Parameters<typeof store.turnsPort.takeRewriteTurn>) => {
      inputs.order.push("turn"); return store.turnsPort.takeRewriteTurn(...args); } };
    const snapshot = digSnapshot(DIG_A, membersOf(team()));
    await runDigPathRewrite({ ...settings, turns }, snapshot);
    expect(inputs.order).toEqual([`input ${DIG_A}`, "turn"]);
    const stored = inputs.stored.get(DIG_A)!;
    expect(stored.workItemId).toBe(snapshot.workItemId);
    expect(stored.digPaths.map((path) => path.statement)).toEqual(["No: winter ridership falls by half.", "Yes: winter crowds fill both piers."]);
    expect(store.rewrites[0]!.outcome).toBe("READY");
  });
});

describe("W3-7 waiting is bounded, then the sweep's", () => {
  it("a dig behind an unfinished one waits at most its bound and leaves its turn open; the sweep writes it at the front", async () => {
    const store = memoryStore();
    const inputs = inputStore();
    const logged: Logged = [];
    let sleeps = 0;
    const settings = withSources(settingsOver({ store, logged, digs: new Map([[DIG_A, dig()], [DIG_B, dig()]]), extra: {
      wait: { pollMs: 5_000, maxWaitMs: 15_000, sleep: async () => { sleeps += 1; } } } }), inputs.sources);
    // DIG_A took its turn and its runner stopped (no row).
    await store.turnsPort.takeRewriteTurn(DIG_A, PARENT_RUN, POSITION);
    await runDigPathRewrite(settings, digSnapshot(DIG_B, membersOf(team())));
    expect(sleeps).toBe(3);
    expect(store.rewrites).toHaveLength(0);
    expect(logged.map((entry) => entry.event)).toContain("PATH_REWRITE_LEFT_TO_SWEEP");
    // DIG_A ends FAILED once given up (its material was never stored); then DIG_B is at the front and the sweep writes it.
    const vendors = team();
    const pass = await sweepPathRewrites({ rewrite: settings, roles: rolesOf(vendors), now: NOW, giveUpMs: 30 * 60_000,
      list: async () => [open(DIG_A, 1), open(DIG_B, 2)] });
    expect(pass).toEqual({ listed: 2, rewritten: 2, skipped: 0 });
    expect(store.rewrites.map((row) => [row.digRunId, row.outcome, row.failureCode])).toEqual([
      [DIG_A, "FAILED", "PATH_REWRITE_INPUT_UNREAD"], [DIG_B, "READY", null]]);
    expect(vendors.haiku.requests).toHaveLength(1);
  });
});

describe("W3-7 the sweep runs a stopped rewrite again", () => {
  it("from the store alone: the same prompts, the writer replayed from the record, the checker bought once, one row", async () => {
    const store = memoryStore();
    const inputs = inputStore();
    const plain = withSources(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), inputs.sources);
    const first = team();
    let writerAnswered = false;
    const marking = (gateway: ProviderGateway): ProviderGateway => ({ call: async (request) => {
      const result = await gateway.call(request);
      if (request.callSiteKey.startsWith("PATH_REWRITE:WRITER:")) writerAnswered = true;
      return result;
    } });
    // The first copy dies once its writer has answered.
    void runDigPathRewrite(plain, digSnapshot(DIG_A, membersOf(first, marking), {
      stepLease: <T>(use: () => Promise<T>) => (writerAnswered ? new Promise<T>(() => undefined) : use())
    }));
    await until(() => writerAnswered);
    for (let at = 0; at < 20; at += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    expect(store.rewrites).toHaveLength(0);
    expect(inputs.stored.has(DIG_A)).toBe(true);

    // The sweep, on a fresh runner: the configured members, the first copy's records as the dig's replay book.
    const again = team();
    const book = createReplayBook({ calls: recordedCalls(recorded(first.all)), earlierNodes: [] });
    const pass = await sweepPathRewrites({ rewrite: { ...plain, replayBookOf: async (runId, workItemId) => {
      expect([runId, workItemId]).toEqual([DIG_A, inputs.stored.get(DIG_A)!.workItemId]); return book; } },
    roles: rolesOf(again), now: NOW, list: async () => [open(DIG_A, 1)] });
    expect(pass).toEqual({ listed: 1, rewritten: 1, skipped: 0 });
    expect(again.haiku.bodies).toHaveLength(0);
    expect(again.glm.bodies).toHaveLength(1);
    expect(first.haiku.bodies).toHaveLength(1);
    expect(store.rewrites.map((row) => [row.digRunId, row.outcome])).toEqual([[DIG_A, "READY"]]);
    // A second pass finds the row: nothing more is sent.
    await sweepPathRewrites({ rewrite: plain, roles: rolesOf(again), now: NOW, list: async () => [open(DIG_A, 1)] });
    expect(again.glm.bodies).toHaveLength(1);
    expect(store.rewrites).toHaveLength(1);
  });

  it("never beside a live copy of the same dig in this process", async () => {
    const store = memoryStore();
    const inFlight = createPathRewriteInFlight();
    const settings = settingsOver({ store, digs: new Map([[DIG_A, dig()]]), extra: { inFlight } });
    const release = inFlight.begin(DIG_A)!;
    const vendors = team();
    expect(await sweepPathRewrites({ rewrite: settings, roles: rolesOf(vendors), now: NOW, list: async () => [open(DIG_A, 1)] }))
      .toEqual({ listed: 1, rewritten: 0, skipped: 1 });
    expect(await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(vendors)))).toBe(true);
    expect(vendors.haiku.bodies).toHaveLength(0);
    release();
    expect(inFlight.has(DIG_A)).toBe(false);
  });

  it("a dig whose reads fail is tried again later, and ends FAILED only past the give-up time", async () => {
    const store = memoryStore();
    const settings = withSources(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), {
      digOf: async () => { throw new Error("store blip"); }
    });
    const roles = rolesOf(team());
    expect(await sweepPathRewrites({ rewrite: settings, roles, now: NOW, giveUpMs: 2 * 60 * 60_000, list: async () => [open(DIG_A, null)] }))
      .toEqual({ listed: 1, rewritten: 0, skipped: 1 });
    expect(store.turns).toHaveLength(0);
    await sweepPathRewrites({ rewrite: settings, roles, now: () => new Date("2026-10-31T03:00:00.000Z"), giveUpMs: 2 * 60 * 60_000,
      list: async () => [open(DIG_A, null)] });
    expect(store.rewrites.map((row) => [row.digRunId, row.outcome, row.failureCode])).toEqual([[DIG_A, "FAILED", "PATH_REWRITE_INPUT_UNREAD"]]);
  });

  it("more digs than a pass writes: those waiting for their next try take no place, and those nothing can be read of are passed by the next pass", async () => {
    const digNo = (no: number): string => `00000000-0000-4000-8000-${String(no).padStart(12, "0")}`;
    const waitingDigs = Array.from({ length: 25 }, (_, no) => digNo(no));
    const unread = Array.from({ length: 25 }, (_, no) => digNo(100 + no));
    const behind = digNo(200);
    const all = [...waitingDigs, ...unread, behind];
    const delays = delayedDigs();
    waitingDigs.forEach((dig) => delays.failed(dig, NOW().getTime()));
    const looked: string[] = [];
    const settings = { ...withSources(settingsOver({ store: memoryStore(), digs: new Map() }), { digOf: async (runId) => { looked.push(runId); throw new Error("gone"); } }), delays };
    // The database's promise: the oldest first, at most as many as asked for.
    const sweep = { rewrite: settings, list: async (_before: Date, limit: number) => all.slice(0, limit).map((dig) => open(dig, 1, "2026-10-31T00:30:00.000Z")), roles: rolesOf(team()), now: NOW };
    const reached = new Set<string>();
    const pass = async () => { looked.length = 0; await sweepPathRewrites(sweep, reached); return [...looked]; };
    expect(await pass()).toEqual(unread.slice(0, 20));
    expect(await pass()).toEqual([...unread.slice(20), behind]);
    // The next round begins with the oldest again.
    expect(await pass()).toEqual(unread.slice(0, 20));
  });

  it("a list that cannot be read is one code line and no work", async () => {
    const logged: Logged = [];
    const settings = settingsOver({ store: memoryStore(), logged, digs: new Map() });
    expect(await sweepPathRewrites({ rewrite: settings, roles: rolesOf(team()), now: NOW,
      list: async () => { throw Object.assign(new Error("Should Harbour Town build a pier?"), { code: "57P01" }); } }))
      .toEqual({ listed: 0, rewritten: 0, skipped: 0 });
    expect(logged).toEqual([{ event: "PATH_REWRITE_SWEEP_UNREAD", detail: { code: "57P01" } }]);
  });
});

/**
 * The runner's composed rewrite serves every settings version it still runs, so its configured members include DeepSeek's older
 * build (for older debates), configured before the newer one. A dig's backup is one of the AIs its own settings version seats.
 */
describe("the composed rewrite's backups are the dig's own settings version's", () => {
  const MODELS: Readonly<Record<string, string>> = Object.freeze({ "ref-haiku": "claude-haiku-5-5", "ref-glm": "zai-org/GLM-5.3-Flash",
    "ref-deepseek-replaced": "deepseek-ai/DeepSeek-V4.1-Flash", "ref-deepseek": "deepseek-ai/DeepSeek-V4.1-Flash-1017", "ref-qwen": "Qwen/Qwen3.8-Flash" });
  /** The composition over the given team plus the older DeepSeek build, configured right before the newer one. */
  function composed(vendors: ReturnType<typeof team>, seatedModelsOf?: (runId: string, free: boolean) => readonly string[] | null) {
    const replaced = vendor("deepseek-replaced", MODELS["ref-deepseek-replaced"]!, "DeepSeek", writesFitting);
    const configured = [vendors.haiku, vendors.glm, replaced, vendors.deepseek, vendors.qwen];
    const made = composePathRewrite({ pool: NO_RUN_ROW, log: () => undefined,
      targets: configured.map((entry) => ({ providerRef: entry.providerRef, model: MODELS[entry.providerRef]! })),
      members: configured.map((entry) => ({ provider: entry.gateway, providerRef: entry.providerRef, maker: entry.maker })),
      ...(seatedModelsOf === undefined ? {} : { seatedModelsOf }) })!;
    return { made, replaced };
  }
  /** The dig's own paths stored and its turn left without a row, as a runner that stopped mid-rewrite leaves it; then one sweep pass. */
  async function sweptWith(roles: Parameters<typeof sweepPathRewrites>[0]["roles"], store: ReturnType<typeof memoryStore>) {
    const inputs = inputStore();
    const settings = withSources(settingsOver({ store, digs: new Map([[DIG_A, dig()]]) }), inputs.sources);
    const digPaths = await digPathsOf(settings, digSnapshot(DIG_A, membersOf(team())), (use) => use());
    await inputs.sources.recordInput(DIG_A, "item-2222", digPaths);
    return sweepPathRewrites({ rewrite: settings, roles, now: NOW, list: async () => [open(DIG_A, 1)] });
  }

  it("GLM down: the newer build the dig's version seats checks; the older build configured before it is never asked", async () => {
    const vendors = team({ glm: down });
    const asked: string[] = [];
    const { made, replaced } = composed(vendors, (runId, free) => {
      asked.push(`${runId}:${String(free)}`);
      return free ? [MODELS["ref-glm"]!, MODELS["ref-deepseek"]!] : [MODELS["ref-haiku"]!, MODELS["ref-glm"]!, MODELS["ref-deepseek"]!, MODELS["ref-qwen"]!];
    });
    // The climb, the main-answer update and a public dig's check are handed the very same roles.
    expect(made.treeSweep.tree.roles).toBe(made.sweep.roles);
    expect(made.publicTree.roles).toBe(made.sweep.roles);
    const store = memoryStore();
    expect(await sweptWith(made.sweep.roles, store)).toEqual({ listed: 1, rewritten: 1, skipped: 0 });
    expect(store.rewrites[0]).toMatchObject({ outcome: "READY", failureCode: null });
    expect(store.rewrites[0]!.checkerLineage).toMatchObject({ maker: "DeepSeek", provider_ref: "ref-deepseek" });
    expect(replaced.requests).toEqual([]);
    expect(vendors.deepseek.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:CHECKER:1:BACKUP"]);
    expect(vendors.qwen.requests).toEqual([]);
    // The dig's own version, on its plan side (this dig is paid).
    expect(new Set(asked)).toEqual(new Set([`${DIG_A}:false`]));
  });

  it("no line-up: every configured member may stand in, in the configured order, as before", async () => {
    const vendors = team({ glm: down });
    const { made, replaced } = composed(vendors);
    const store = memoryStore();
    await sweptWith(made.sweep.roles, store);
    expect(store.rewrites[0]!.checkerLineage).toMatchObject({ provider_ref: "ref-deepseek-replaced" });
    expect(replaced.requests.map((request) => request.callSiteKey)).toEqual(["PATH_REWRITE:CHECKER:1:BACKUP"]);
    expect(vendors.deepseek.requests).toEqual([]);
  });
});
