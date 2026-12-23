import { teamAlarm } from "@debateai/kernel";

/**
 * A public debate whose page cannot be opened because of its key or its stored copy, and which does not mend by itself: the team must hear
 * of it (packages/kernel `teamAlarm`: a journal line, and a row the Team page lists). Raised only while the database still says the debate is
 * public, so a debate that was taken back, whose key is destroyed, raises none. Codes and ids only.
 */
export const PUBLIC_DEBATE_KEY_FAILED = "PUBLIC_DEBATE_KEY_FAILED" as const;

/**
 * KEY_UNREADABLE: the key's folder is there and the key in it cannot be read. KEY_MISSING: the store is there without this debate's key.
 * KEY_STORE_ABSENT: the whole store is not where it should be. COPY_UNREADABLE: the key was read and does not open the stored copy.
 */
export type PublicKeyFault = "KEY_UNREADABLE" | "KEY_MISSING" | "KEY_STORE_ABSENT" | "COPY_UNREADABLE";

/** The same fault of the same debate is raised at most once in this long by one process, however many visitors ask. */
export const PUBLIC_KEY_ALARM_EVERY_MS = 60 * 60_000;
/** How many faults are remembered; past it the oldest is forgotten, and may then be raised again sooner. */
const REMEMBERED_MAX = 1_000;

export type PublicKeyAlarm = (fault: PublicKeyFault, debate: Readonly<{ publicationRef: string; runId: string }>) => void;

export function createPublicKeyAlarm(input: Readonly<{ clock?: () => number; raise?: typeof teamAlarm }> = {}): PublicKeyAlarm {
  const clock = input.clock ?? (() => performance.now());
  const raise = input.raise ?? teamAlarm;
  const raisedAt = new Map<string, number>();
  return (fault, debate) => {
    // The whole store is one fault, whichever debate met it.
    const key = fault === "KEY_STORE_ABSENT" ? fault : `${fault}:${debate.publicationRef}`;
    const now = clock();
    const last = raisedAt.get(key);
    if (last !== undefined && now >= last && now - last < PUBLIC_KEY_ALARM_EVERY_MS) return;
    raisedAt.delete(key);
    raisedAt.set(key, now);
    if (raisedAt.size > REMEMBERED_MAX) raisedAt.delete(raisedAt.keys().next().value!);
    raise(PUBLIC_DEBATE_KEY_FAILED, { code: fault, ...(fault === "KEY_STORE_ABSENT" ? {} : { publicationRef: debate.publicationRef, runId: debate.runId }) });
  };
}
