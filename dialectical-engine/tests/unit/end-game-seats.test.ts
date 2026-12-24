// tests/unit/end-game-seats.test.ts
// The end game, stage 1 (Task 6): WHO SITS IN AN ATTACKER'S SEAT, and how an attacker's call is known everywhere a call is read. Of
// several companies each attacker is of a company other than the writer's and than every seat before it; in a one-company debate they are
// that company's own AIs: its other models, each once; the writer's when it is alone, or when none of the others' attacks came back. A seat keeps the AI an earlier copy's record holds
// at its first key (turn 0). The key is ENDGAME:ATTACK:<n + 3 × turn>, and its money is the answer's (SERVE), never walled. Data made up.
import { describe, expect, it } from "vitest";
import { costJobCode, costStepCode } from "@debateai/budget";
import { TypedDomainError, debateRoleFromCallSiteKey, lengthCallStepOf } from "@debateai/kernel";
import {
  PreviewGateUnsent, PreviewUnbilledRefusal, ProviderCallFailedError, ProviderContentUnacceptedError, previewFinalWriterRoleOf, previewThinkingStepOf
} from "@debateai/providers";
import { providerCallCostEnvelopePhase, providerCallSharedWall } from "@debateai/runner";
import { END_GAME_ATTACK_PREFIX, endGameAttackKey, type StoryBackupCandidate, type StoryCheckerBackups } from "@debateai/story";
import { askedFirstThenCheapest } from "../../apps/runner/src/cheapest-first.js";
import { attackerSeats, oneCompanyAttackerSeats, oneCompanyLastAttacker, type AttackerSeat } from "../../apps/runner/src/end-game-seats.js";

const provider: StoryBackupCandidate["provider"] = { call: async () => { throw new Error("test: no call is made"); } };
const member = (providerRef: string, maker: string): StoryBackupCandidate => Object.freeze({ provider, providerRef, maker });
const seated = (seats: readonly AttackerSeat[]): readonly (readonly [number, string])[] => seats.map(({ n, seat }) => [n, seat.providerRef]);

describe("attackerSeats: several companies", () => {
  const candidates = [member("a/writer", "a"), member("a/other", "a"), member("b/x", "b"), member("c/x", "c"), member("c/y", "c"), member("d/x", "d")];
  const fourCompanies: StoryCheckerBackups = Object.freeze({ candidates });

  it("each seat is of another company than the writer's and than every seat before it, in the order given", () => {
    expect(attackerSeats(fourCompanies, "a/writer", 3).map((entry) => entry.seat.maker)).toEqual(["b", "c", "d"]);
    expect(seated(attackerSeats(fourCompanies, "a/writer", 2))).toEqual([[1, "b/x"], [2, "c/x"]]);
  });

  it("never more seats than the other companies there are; none for a count of 0", () => {
    const two = Object.freeze({ candidates: candidates.slice(0, 3) });
    expect(seated(attackerSeats(two, "a/writer", 3))).toEqual([[1, "b/x"]]);
    expect(attackerSeats(fourCompanies, "a/writer", 0, () => ["b/x"])).toEqual([]);
  });

  it("the writer's company is left out when only the makers list knows it", () => {
    const benched = Object.freeze({ candidates: [member("a/other", "a"), member("b/x", "b")], makers: [{ providerRef: "a/writer", maker: "a" }] });
    expect(seated(attackerSeats(benched, "a/writer", 2))).toEqual([[1, "b/x"]]);
  });

  it("a recorded seat keeps its AI at its own number; the empty seats are filled around it", () => {
    const seats = attackerSeats(fourCompanies, "a/writer", 2, (n) => (n === 2 ? ["b/x"] : []));
    expect(seats[1]!.seat.providerRef).toBe("b/x");
    expect(seated(seats)).toEqual([[1, "c/x"], [2, "b/x"]]);
  });

  it("a recorded AI that is gone, is the writer, is of a company already seated or sits beyond the count keeps no seat", () => {
    const at = (refs: Readonly<Record<number, string>>) => (n: number): readonly string[] => (refs[n] === undefined ? [] : [refs[n]]);
    expect(seated(attackerSeats(fourCompanies, "a/writer", 2, at({ 1: "gone", 2: "a/writer" })))).toEqual([[1, "b/x"], [2, "c/x"]]);
    expect(seated(attackerSeats(fourCompanies, "a/writer", 2, at({ 1: "c/x", 2: "c/y" })))).toEqual([[1, "c/x"], [2, "b/x"]]);
    expect(seated(attackerSeats(fourCompanies, "a/writer", 2, at({ 3: "d/x" })))).toEqual([[1, "b/x"], [2, "c/x"]]);
  });

  it("the empty seats follow the order the runner gives: asked first, then cheapest", () => {
    const ordered = askedFirstThenCheapest(candidates, (candidate) => candidate.providerRef, () => undefined, ["d/x"]);
    expect(seated(attackerSeats({ candidates: ordered }, "a/writer", 2))).toEqual([[1, "d/x"], [2, "b/x"]]);
  });
});

describe("oneCompanyAttackerSeats: that company's own AIs, each model once", () => {
  const big = member("a/big", "a");
  const small = member("a/small", "a");
  const oneCompany: StoryCheckerBackups = Object.freeze({ candidates: [big, small] });
  const modelOf = (ref: string): string => (ref === "a/big-again" ? "a/big" : ref);

  it("the other models only: fewer seats than the plan's number, never the writer's model in an empty one", () => {
    for (const count of [2, 3]) expect(seated(oneCompanyAttackerSeats(oneCompany, "a/big", count, modelOf)), String(count)).toEqual([[1, "a/small"]]);
    expect(seated(oneCompanyAttackerSeats(oneCompany, "a/big", 1, modelOf))).toEqual([[1, "a/small"]]);
    expect(oneCompanyAttackerSeats(oneCompany, "a/big", 0, modelOf)).toEqual([]);
  });

  it("another company's AI in the candidates comes before the company's own; the writer's model takes no seat beside either", () => {
    const other = member("b/x", "b");
    expect(seated(oneCompanyAttackerSeats({ candidates: [other, big, small] }, "a/big", 2, modelOf))).toEqual([[1, "b/x"], [2, "a/small"]]);
    expect(seated(oneCompanyAttackerSeats({ candidates: [other, big] }, "a/big", 1, modelOf))).toEqual([[1, "b/x"]]);
    expect(seated(oneCompanyAttackerSeats({ candidates: [other, big, small] }, "a/big", 3, modelOf))).toEqual([[1, "b/x"], [2, "a/small"]]);
    expect(seated(oneCompanyAttackerSeats({ candidates: [other, big] }, "a/big", 3, modelOf))).toEqual([[1, "b/x"]]);
  });

  it("one model: it attacks its own answer, once; a second way to the same model takes no seat", () => {
    expect(seated(oneCompanyAttackerSeats({ candidates: [big] }, "a/big", 3, modelOf))).toEqual([[1, "a/big"]]);
    expect(seated(oneCompanyAttackerSeats({ candidates: [big, member("a/big-again", "a")] }, "a/big", 3, modelOf))).toEqual([[1, "a/big"]]);
    expect(seated(oneCompanyAttackerSeats({ candidates: [big, member("a/big-again", "a"), small] }, "a/big", 3, modelOf))).toEqual([[1, "a/small"]]);
  });

  it("a recorded seat keeps its AI at its own number; one that is no candidate never sits", () => {
    expect(seated(oneCompanyAttackerSeats(oneCompany, "a/big", 2, modelOf, (n) => (n === 2 ? ["a/small"] : [])))).toEqual([[2, "a/small"]]);
    expect(seated(oneCompanyAttackerSeats(oneCompany, "a/big", 2, modelOf, () => ["b/x"]))).toEqual([[1, "a/small"]]);
    // The writer attacked while it was alone, and that was paid for: it keeps its seat, and the model that is there now takes the next.
    expect(seated(oneCompanyAttackerSeats(oneCompany, "a/big", 2, modelOf, (n) => (n === 1 ? ["a/big"] : [])))).toEqual([[1, "a/big"], [2, "a/small"]]);
  });
});

describe("oneCompanyLastAttacker: none of the attacks came back", () => {
  const big = member("a/big", "a");
  const small = member("a/small", "a");
  const other = member("b/x", "b");
  const candidates: StoryCheckerBackups = Object.freeze({ candidates: [other, small, big] });
  const modelOf = (ref: string): string => (ref === "a/big-again" ? "a/big" : ref);
  const failed = (cause: unknown): Error => new ProviderCallFailedError(cause, 1, "FAILED", "row");
  const FREE: readonly Error[] = [failed(new PreviewGateUnsent()), failed(new PreviewUnbilledRefusal("CONCURRENCY_LIMIT_REACHED")),
    failed(new TypedDomainError("CHECK_NOT_SENT", "not sent")), failed(new TypedDomainError("OTHER_COMPANY_NOT_ASKED", "not asked"))];
  const PAID: readonly Error[] = [failed(new Error("no answer in time")), new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "[]", "artifact", "row")];
  const lost = (n: number, providerRef: string, error: Error) => ({ n, providerRef, error });
  const last = (count: number, ...all: readonly ReturnType<typeof lost>[]) => {
    const one = oneCompanyLastAttacker(candidates, "a/big", count, modelOf, all);
    return one === null ? null : [one.n, one.seat.providerRef];
  };

  it("the writer takes the next free seat, whatever ended the others", () => {
    for (const error of [...FREE, ...PAID]) expect(last(2, lost(1, "a/small", error)), String(error)).toEqual([2, "a/big"]);
    expect(last(1)).toEqual([1, "a/big"]);
  });

  it("no seat is free: the seat of an attack that cost nothing; where each may have been paid for, nobody, so never more than the price counts", () => {
    for (const error of FREE) expect(last(2, lost(1, "b/x", PAID[0]!), lost(2, "a/small", error)), String(error)).toEqual([2, "a/big"]);
    for (const error of PAID) expect(last(2, lost(1, "b/x", error), lost(2, "a/small", error)), String(error)).toBeNull();
    for (const [first, second] of [...FREE, ...PAID].flatMap((one) => [...FREE, ...PAID].map((two) => [one, two] as const))) {
      const paid = [first, second].filter((error) => PAID.includes(error)).length;
      expect(paid + (last(2, lost(1, "b/x", first), lost(2, "a/small", second)) === null ? 0 : 1)).toBeLessThanOrEqual(2);
    }
  });

  it("nobody when the writer's own model was among them, when it cannot be asked, and on a plan without attackers", () => {
    expect(last(3, lost(1, "a/big", FREE[0]!))).toBeNull();
    expect(last(3, lost(1, "a/big-again", FREE[0]!))).toBeNull();
    expect(last(0)).toBeNull();
    expect(oneCompanyLastAttacker({ candidates: [other, small] }, "a/big", 3, modelOf, [])).toBeNull();
  });
});

describe("the attack's call key", () => {
  it("ENDGAME:ATTACK:<n + 3 × turn>, for seats 1 to 3 and whole turns from 0; anything else is refused", () => {
    expect([1, 2, 3].map((n) => endGameAttackKey(n, 0))).toEqual(["ENDGAME:ATTACK:1", "ENDGAME:ATTACK:2", "ENDGAME:ATTACK:3"]);
    expect(endGameAttackKey(1, 1)).toBe("ENDGAME:ATTACK:4");
    expect(endGameAttackKey(3, 2)).toBe("ENDGAME:ATTACK:9");
    for (const [n, turn] of [[4, 0], [0, 0], [1.5, 0], [1, -1], [1, 0.5]] as const) {
      expect(() => endGameAttackKey(n, turn), `${String(n)}, ${String(turn)}`).toThrow(TypedDomainError);
    }
    expect(endGameAttackKey(1, 0).startsWith(END_GAME_ATTACK_PREFIX)).toBe(true);
  });

  it("is an answer call everywhere it is read: the checker's job, step, size and thinking level, and the answer's money", () => {
    for (const key of [endGameAttackKey(1, 0), endGameAttackKey(3, 1)]) {
      const request = { callSiteKey: key, role: "EVALUATOR", lane: "served" } as const;
      expect(debateRoleFromCallSiteKey(key)).toBe("ANSWER_CHECKER");
      expect(lengthCallStepOf(key)).toBe("answer_checker");
      expect(previewThinkingStepOf(request)).toBe("answer_checker");
      expect(previewFinalWriterRoleOf(request)).toBe("ANSWER_CHECKER");
      expect(costJobCode({ modelRole: null, callSiteKey: key })).toBe("ANSWER_CHECKER");
      expect(costStepCode({ spendSource: "RUN", callSiteKey: key, providerRef: "preview:any" })).toBe("ENDGAME:ATTACK");
      expect(providerCallCostEnvelopePhase(request)).toBe("SERVE");
      expect(providerCallSharedWall(request)).toBe("EXEMPT");
      // A broken reply put back into its form is its original's: the answer's money too.
      expect(providerCallCostEnvelopePhase({ ...request, callSiteKey: `REPAIR:STRUCTURE:${key}` })).toBe("SERVE");
      expect(providerCallSharedWall({ ...request, callSiteKey: `REPAIR:STRUCTURE:${key}` })).toBe("EXEMPT");
    }
  });
});
