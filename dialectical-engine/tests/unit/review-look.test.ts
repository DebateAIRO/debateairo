// tests/unit/review-look.test.ts
// The end game, stage 2: the site's team takes words off a public page while a dig's turn is being WRITTEN. The runner looks at the review again before
// every packet of the turn (apps/runner/src/review-look.ts), so no AI is given the old text after it, and nothing of the turn is kept. Through the real
// gateway with scripted vendors and ports in memory; the same on a real database: tests/integration/public-dig-end-game.test.ts. Data is made up.
import { describe, expect, it } from "vitest";
import type { PathUpdateRecord, PathUpdateTurnRead, WebSealed } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { withStructureRepair, type PromptPacket, type ProviderGateway } from "@debateai/providers";
import { writePublicDigLevel, type TreeUpdatePorts, type TreeUpdateSettings } from "../../apps/runner/src/path-climb.js";
import type { PathRewriteDigPath } from "../../apps/runner/src/path-rewrite-material.js";
import { createReplayBook, recordedCalls } from "../../apps/runner/src/run-replay.js";
import {
  AI_PICK, DIG_A, DIG_NODES, OBJECTION, PARENT_RUN, SATISFIED, contractIdOf, dig, fittingRewrite, isChecker, membersOf, recorded, storyParentPath, team, vendor, type Team
} from "../support/path-rewrite-world.js";

/** What the team takes off the page: the words of the path the dig rewrites. */
const TAKEN = "TAKEN-OFF: the pier master's own address.";
const [WRITER, CHECKER] = ["path-rewrite.writer.v5", "path-rewrite.checker.v4"] as const;
const PAGE_REVIEWED = "MAIN_ANSWER_PAGE_REVIEWED";
const ENDS = Object.freeze({ kind: "ENDS" as const, failureCode: PAGE_REVIEWED });
const OWN_PATHS: readonly PathRewriteDigPath[] = [{ positionRef: "b1", statement: "Winter ridership falls.", extracts: [], points: [
  { id: DIG_NODES.queues, text: "Winter queues are short.", onId: null, side: "for", trust: null, disputed: false }] }];
type Look = NonNullable<TreeUpdatePorts["reviewSeen"]>;
/** The reply that comes while the team acts, and which one it is (1: the turn's first). */
type Says = (packet: PromptPacket, nth: number) => string;
const fitting: Says = (packet) => (isChecker(packet) ? SATISFIED : fittingRewrite(packet));

/** One dig's own rewrite. `takenAt`: the reply during which the team acts; from then on the look answers `answers`. */
function turnOf(input: Readonly<{ says?: Says; takenAt?: number; answers?: Look; noLook?: true; giveUpMs?: number; before?: Team; wrap?: (gateway: ProviderGateway) => ProviderGateway }> = {}) {
  const sent: PromptPacket[] = [];
  const [stored, sealed, logged]: [PathUpdateRecord[], unknown[], string[]] = [[], [], []];
  let [looks, took]: [number, number | null] = [0, null];
  const script = (packet: PromptPacket): string => {
    sent.push(packet);
    if (sent.length === input.takenAt) took = sent.length;
    return (input.says ?? fitting)(packet, sent.length);
  };
  const vendors = team({ haiku: script, glm: script, deepseek: script, qwen: script });
  const members = membersOf(vendors, input.wrap);
  const refused = (what: string) => async (): Promise<never> => { throw new Error(`test: ${what} is not read here`); };
  const turn = (updateId: string): PathUpdateTurnRead => ({ update_id: updateId, parent_run_id: PARENT_RUN, position_ref: storyParentPath().positionRef, kind: "PUBLIC_DIG",
    climb_step: 0, cause_kind: "DIG_SETTLED", cause_id: null, state: "FRONT", waiting_for: 0, base_kind: null, base_id: null });
  const ports: TreeUpdatePorts = {
    tree: { takeTurn: async () => "TAKEN", readTurn: async (updateId: string) => turn(updateId), record: async (record: PathUpdateRecord) => { stored.push(record); return "RECORDED"; },
      readLine: async () => [], readClimbNext: async () => null, recordMainAnswer: refused("recordMainAnswer"), readMainAnswers: async () => [], markDigSettled: async () => undefined } as unknown as TreeUpdatePorts["tree"],
    digOf: refused("digOf"), ownRewriteOf: async () => null, parentPathOf: async () => storyParentPath({ line: TAKEN }),
    childOf: async () => ({ picks: [AI_PICK], digPaths: OWN_PATHS }),
    sealUpdate: async (_runId, updateId, content): Promise<WebSealed> => { sealed.push(content); return Object.freeze({ envelope: { sealed: updateId } as never, attestation: Buffer.from("made-up") }); },
    sealMainAnswer: refused("sealMainAnswer"), openMainAnswer: async () => null, answerInputOf: async () => null, payerOf: async () => null, answerSpentMicros: async () => 0,
    ...(input.before === undefined ? {} : { replayBookOf: async () => createReplayBook({ earlierNodes: [], calls: recordedCalls(recorded(input.before!.all)) }) }),
    ...(input.noLook === true ? {} : { reviewSeen: async (step) => { looks += 1; return took === null ? null : await (input.answers ?? (async () => ENDS))(step); } })
  };
  const settings: TreeUpdateSettings = { ports, writerRoleRef: "ref-haiku", checkerRoleRef: "ref-glm",
    roles: { resolveProvider: members.resolve, backupCandidates: members.backups, backupMakers: vendors.all.map(({ providerRef, maker }) => ({ providerRef, maker })) },
    wait: { pollMs: 1, maxWaitMs: 1_000, sleep: async () => undefined }, giveUpMs: input.giveUpMs ?? 0, ownRewriteNotChecked: true, log: (event) => { logged.push(event); } };
  const run = () => writePublicDigLevel(settings, { digRunId: DIG_A, dig: dig() });
  /** The calls given the words after the team took them off. */
  const holding = () => sent.slice(took ?? sent.length).filter((packet) => JSON.stringify(packet).includes(TAKEN)).map(contractIdOf);
  return { run, sent, stored, sealed, logged, vendors, holding, calls: () => sent.map(contractIdOf), looks: () => looks };
}
type Turn = ReturnType<typeof turnOf>;
const nothingKept = (turn: Turn): void => {
  expect(turn.stored.map((record) => [record.outcome, record.failureCode, record.content])).toEqual([["FAILED", PAGE_REVIEWED, null]]);
  expect(turn.sealed).toEqual([]);
};

describe("the team takes words off the page while a dig's rewrite is being written", () => {
  it("nothing taken: the very same calls and the very same row as without the look, and the look is asked before each call and before the row", async () => {
    const [plain, looked] = [turnOf({ noLook: true }), turnOf()];
    expect([await plain.run(), await looked.run()]).toEqual(["CHANGED", "CHANGED"]);
    expect(looked.calls()).toEqual([WRITER, CHECKER]);
    expect(looked.calls()).toEqual(plain.calls());
    // The words are in what both AIs read: a case below in which they are in no packet says something.
    expect(looked.sent.every((packet) => JSON.stringify(packet).includes(TAKEN))).toBe(true);
    expect(looked.stored.map(({ outcome, rounds }) => [outcome, rounds])).toEqual(plain.stored.map(({ outcome, rounds }) => [outcome, rounds]));
    expect([plain.looks(), looked.looks()]).toEqual([0, 5]);
  }, 20_000);

  it.each<readonly [string, number, Says, readonly string[]]>([
    ["while the writer writes: the checker is not asked", 1, fitting, [WRITER]],
    ["while the writer writes a reply nobody can read: it is not asked to repair it, nor is another writer", 1, () => "not json", [WRITER]],
    ["while the checker reads, its reply unreadable: neither it nor another checker is asked again", 2, (packet) => (isChecker(packet) ? "not json" : fittingRewrite(packet)), [WRITER, CHECKER]],
    ["while the checker reads, and it is satisfied: the text is not kept, so the page's check is not given it", 2, fitting, [WRITER, CHECKER]],
    ["while the checker reads, and it objects: the writer is not asked for a better text, and the one objected to is not kept", 2, (packet) => (isChecker(packet) ? OBJECTION : fittingRewrite(packet)), [WRITER, CHECKER]]
  ])("%s", async (_what, takenAt, says, calls) => {
    const turn = turnOf({ says, takenAt });
    expect(await turn.run()).toBe("STOPPED");
    expect(turn.calls()).toEqual(calls);
    expect(turn.holding()).toEqual([]);
    nothingKept(turn);
  }, 20_000);

  it("a reply broken in form is not handed to the AI that would copy it, once the words are gone", async () => {
    const copied = (takenAt?: number) => {
      const copier = vendor("copier", "claude-haiku-5-5", "Anthropic", () => "not json");
      const broken: Says = (packet) => (isChecker(packet) ? SATISFIED : `{"line": "${TAKEN}", "summary": `);
      const turn = turnOf({ says: broken, ...(takenAt === undefined ? {} : { takenAt }),
        wrap: (gateway) => withStructureRepair(gateway, { providerRef: copier.providerRef, gateway: copier.gateway, bound: { tokenCeiling: 4_000, deadlineMs: 20_000 } }) });
      return { copier, turn };
    };
    const kept = copied();
    await kept.turn.run();
    expect(kept.copier.bodies.length).toBeGreaterThan(0);
    expect(kept.copier.bodies[0]).toContain(TAKEN);
    // The writer's last own reply before the first copy call.
    const gone = copied(kept.turn.vendors.haiku.bodies.length);
    expect(await gone.turn.run()).toBe("STOPPED");
    expect(gone.copier.bodies).toEqual([]);
    expect(gone.turn.holding()).toEqual([]);
    nothingKept(gone.turn);
  }, 20_000);

  it("a lane that waits or closes its round by itself is told by its own error, and no row is written", async () => {
    const error = new TypedDomainError("HELD_COPY_UNDER_REVIEW", "waits");
    const turn = turnOf({ takenAt: 1, answers: async () => ({ kind: "LEAVES", error }) });
    await expect(turn.run()).rejects.toBe(error);
    expect(turn.calls()).toEqual([WRITER]);
    expect([turn.stored, turn.sealed]).toEqual([[], []]);
  }, 20_000);

  it("the look itself fails: the checker is not given the old text; the turn waits, asked no more, and a later try buys only what was never answered", async () => {
    const down = turnOf({ takenAt: 1, giveUpMs: 60_000, answers: async () => { throw Object.assign(new Error("connection lost"), { code: "08006" }); } });
    expect(await down.run()).toBe("LEFT");
    expect(down.calls()).toEqual([WRITER]);
    expect([down.stored, down.sealed]).toEqual([[], []]);
    // Two looks for the writer's packet, and the one that failed: whatever the turn still tries, nobody is asked again.
    expect(down.looks()).toBe(3);
    const later = turnOf({ before: down.vendors });
    expect(await later.run()).toBe("CHANGED");
    expect(later.calls()).toEqual([CHECKER]);
    expect(later.stored.map((record) => record.outcome)).toEqual(["READY"]);
  }, 20_000);
});
