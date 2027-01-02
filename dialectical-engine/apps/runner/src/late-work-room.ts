import { gateMayBeAsked, modelKeptFromText, previewModelRowForRef, type PreviewGateRemaining } from "@debateai/providers";
import type { CallSubjectResolver } from "./call-lane-gateway.js";

/**
 * 0242: whether the gates have room for a late try asking these members now (all the gates, with none named): every gate that serves
 * one of them is active, its day open, with a call left and money left for its largest hold. A gate that cannot be read has none. With
 * no room the try waits and nothing is counted; each call is still reserved by its gate before it is sent.
 *
 * An AI that may not be asked, and a gate that serves only such AIs, are left out: the try never asks them, and a gate shut for good
 * would keep every late story and report waiting until its day is over.
 */
export function createLateWorkRoom(input: Readonly<{
  subjects: CallSubjectResolver;
  remaining: Readonly<Record<string, () => Promise<PreviewGateRemaining>>>;
}>): (providerRefs?: readonly string[]) => Promise<boolean> {
  return async (providerRefs) => {
    const gates = (providerRefs === undefined ? Object.keys(input.remaining)
      : [...new Set(providerRefs.filter((ref) => !modelKeptFromText(previewModelRowForRef(ref)?.model))
        .map((ref) => input.subjects.subjectOf(ref).gate).filter((gate): gate is NonNullable<typeof gate> => gate !== null))])
      .filter(gateMayBeAsked);
    for (const gate of gates) {
      const read = input.remaining[gate];
      if (read === undefined) return false;
      const remaining = await read().catch(() => null);
      if (remaining === null || remaining.state !== "active" || !remaining.windowOpen || remaining.remainingCalls < 1
        || remaining.remainingNanoUsd < remaining.largestReservationNanoUsd) return false;
    }
    return true;
  };
}
