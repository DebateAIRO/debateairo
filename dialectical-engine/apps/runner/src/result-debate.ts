import type { ShapeLegKind } from "./shape-plan.js";

/**
 * Intent first, part 2 (plan decision 2) — WHICH ARGUING LEG OF A RESULT DEBATE TAKES THE RESULT WORDING, pure. A result debate is one
 * whose person asked to be given a thing (`purposeLinesAskForResult` over its stored step-2 lines, read once per run). Only a round-1
 * point of a path debate argues about "the answer" itself, so only it is marked (wording D or E in place of the directive); a reply, a
 * defence, a scrutiny leg or a cross-reply argues about an earlier objection and keeps today's directive. Undefined: today's leg, byte
 * for byte (the mark is never written as false).
 */
export function resultLegMark(resultDebate: boolean, pathsRun: boolean, shapeLegKind: ShapeLegKind | undefined): true | undefined {
  return resultDebate && pathsRun && shapeLegKind === "POINT" ? true : undefined;
}
