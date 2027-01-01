import { ContractHttpError, type ContractClient, type DebateDeletion } from "@debateai/contract";
import { signInHasEnded } from "../signInEnded.js";

/*
 * What becomes of one confirmed Delete. The site keeps the request and finishes it by itself, so all the page has to do is hand it over
 * and be sure that it arrived. An answer that never came says nothing either way: the page then reads where the deletion stands, and sends
 * the same confirmed request again only when the server says that it holds none. Sending it twice is harmless; the server keeps one.
 *
 * A confirmation is good for five minutes. While it lasts the page keeps trying by itself; once it ran out with nothing kept, only the
 * person can confirm again, and nothing was deleted. While the server cannot be reached the page goes on asking and claims nothing.
 */

export type DeleteRunClient = Pick<ContractClient, "deletePrivateDebate" | "readDebateDeletion">;

/**
 * DELETED: gone. KEPT: the site holds the request and finishes it. WENT_PUBLIC: it was public a moment before, and stays. SIGNED_OUT: the
 * sign-in ended with nothing kept. NOT_KNOWN: it ended after a press whose answer never came, so the site may hold the request: nothing may
 * be claimed before it was asked. RAN_OUT: the confirmation's five minutes passed with nothing kept. CONFIRM_AGAIN: the server holds no
 * request and did not take this confirmation. LEGACY, NOT_OFFERED, SWITCHED_OFF: refused, nothing deleted. UNCONFIRMED: a server that keeps
 * no requests did not finish in time, so the page cannot say what happened. STOPPED: the page went away meanwhile.
 */
export type DeleteRunEnd = "DELETED" | "KEPT" | "WENT_PUBLIC" | "SIGNED_OUT" | "NOT_KNOWN" | "RAN_OUT" | "CONFIRM_AGAIN" | "LEGACY" | "NOT_OFFERED"
  | "SWITCHED_OFF" | "UNCONFIRMED" | "STOPPED";

/** Why it takes longer. LOST: an answer did not come, so it may have been deleted. NOT_KEPT: the server said that it could not keep it yet. */
export type DeleteTrouble = "LOST" | "NOT_KEPT";

/** How long a confirmation is good for, less a little for the way to the server. */
export const CONFIRMATION_MS = 5 * 60_000 - 5_000;
/** The waits between two tries; the last one repeats. */
export const DELETE_WAITS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 15_000];
/** An answer that takes longer counts as lost. */
const ANSWER_MS = 20_000;
/** How often one confirmation is sent to a server that says PENDING and yet holds no request (one built before requests were kept). */
const UNKEPT_SENDS = 3;

/** A read or send, given up after ANSWER_MS: the page then reads what became of it instead of waiting for ever. */
function answered<T>(send: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no answer in time")), ANSWER_MS);
    void Promise.resolve().then(send).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

const signedOut = (failure: unknown): boolean => signInHasEnded(failure) || failure instanceof ContractHttpError && (failure.status === 401 || failure.status === 403);

/** Where a debate's deletion stands: its state, NONE when the server holds no request for it, or why that could not be read. */
export async function readDeletionState(client: Pick<ContractClient, "readDebateDeletion">, runId: string):
Promise<DebateDeletion["state"] | "NONE" | "SIGNED_OUT" | "UNREAD"> {
  try {
    return (await answered(() => client.readDebateDeletion(runId))).state;
  } catch (failure) {
    if (signedOut(failure)) return "SIGNED_OUT";
    return failure instanceof ContractHttpError && failure.status === 404 ? "NONE" : "UNREAD";
  }
}

/**
 * What to say of a dig the server did not start because the debate it digs is not there: that the person deleted it, from another tab or
 * device, as far as the deletion is. Null when no deletion of theirs is known, so that is not said.
 */
export async function deletedMeanwhileKey(client: Pick<ContractClient, "readDebateDeletion">, runId: string): Promise<string | null> {
  const state = await readDeletionState(client, runId);
  return state === "DONE" ? "v4.deletePrivate.deleted" : state === "MARKED" ? "v4.deletePrivate.marked" : state === "MARKING" ? "v4.deletePrivate.working" : null;
}

export async function deleteRun(input: Readonly<{
  client: DeleteRunClient; runId: string; token: string;
  /** When the person confirmed (Date.now()). */
  confirmedAtMs: number;
  onTrouble: (trouble: DeleteTrouble) => void;
  /** False once the page went away: nothing more is asked or sent. */
  wanted: () => boolean;
  waits?: readonly number[];
}>): Promise<DeleteRunEnd> {
  const { client, runId, token, wanted, waits = DELETE_WAITS_MS } = input;
  let unkept = 0;
  /** A press went out and nobody has said yet what became of it. */
  let mayBeKept = false;
  for (let round = 0; ; round += 1) {
    let pending = false;
    let refused = false;
    try {
      const { status } = await answered(() => client.deletePrivateDebate(runId, token));
      if (status === "CLEANED") return "DELETED";
      pending = true;
      unkept += 1;
      mayBeKept = true;
    } catch (failure) {
      const code = failure instanceof ContractHttpError ? failure.serverCode : null;
      if (code === "DEBATE_MUST_BE_PRIVATE") return "WENT_PUBLIC";
      if (code === "LEGACY_CONTENT_RETAINED") return "LEGACY";
      if (code === "DIG_NOT_DELETABLE") return "NOT_OFFERED";
      if (code === "ACCOUNT_ERASURE_UNAVAILABLE") return "SWITCHED_OFF";
      // An answer lost before this one may have been a kept request: only a signed-in read can tell, and confirming again does no harm.
      if (signedOut(failure)) return mayBeKept ? "NOT_KNOWN" : "SIGNED_OUT";
      refused = failure instanceof ContractHttpError && failure.status === 404;
      if (!refused) {
        // The server's own word that it kept nothing yet (or did not look at all) is no lost answer.
        const notKept = code === "DELETE_NOT_KEPT" || code === "DELETE_NOT_CHECKED"
          || (failure instanceof ContractHttpError && failure.status === 429);
        if (!notKept) mayBeKept = true;
        if (wanted()) input.onTrouble(notKept ? "NOT_KEPT" : "LOST");
      }
    }
    // Where it stands, asked until the server answers: nothing is sent again, and nothing claimed, before it did.
    let state = await readDeletionState(client, runId);
    for (let tries = 0; state === "UNREAD"; tries += 1) {
      if (!wanted()) return "STOPPED";
      input.onTrouble("LOST");
      await new Promise((resolve) => setTimeout(resolve, waits[Math.min(tries, waits.length - 1)]));
      if (!wanted()) return "STOPPED";
      state = await readDeletionState(client, runId);
    }
    if (!wanted()) return "STOPPED";
    if (state === "SIGNED_OUT") return mayBeKept ? "NOT_KNOWN" : "SIGNED_OUT";
    if (state === "DONE") return "DELETED";
    if (state === "WENT_PUBLIC") return "WENT_PUBLIC";
    if (state !== "NONE") return "KEPT";
    mayBeKept = false;
    // The server holds no request. One that said PENDING all the same keeps none: it may have started, so nothing is ruled out.
    if (unkept > 0 && (!pending || unkept >= UNKEPT_SENDS)) return "UNCONFIRMED";
    if (Date.now() - input.confirmedAtMs > CONFIRMATION_MS) return "RAN_OUT";
    if (refused) return "CONFIRM_AGAIN";
    await new Promise((resolve) => setTimeout(resolve, waits[Math.min(round, waits.length - 1)]));
    if (!wanted()) return "STOPPED";
  }
}
