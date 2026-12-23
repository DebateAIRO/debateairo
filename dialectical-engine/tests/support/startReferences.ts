import { createHmac } from "node:crypto";
import type { StartStepKey } from "../../apps/api/src/start-step/signing.js";

const decoded = (part: string): string => Buffer.from(part, "base64url").toString("utf8");

/** Everything somebody holding an answer can read in it: its text, and the text of each signed reference's payload, however deep. */
export function readableIn(answer: string): string {
  const inside = [...answer.matchAll(/([A-Za-z0-9_-]{16,})\.[A-Za-z0-9_-]{16,}/gu)].map((ref) => decoded(ref[1]!));
  return [answer, ...inside.map(readableIn)].join("\n").toLowerCase();
}

export const payloadOfRef = (ref: string): Record<string, unknown> => JSON.parse(decoded(ref.split(".")[0]!)) as Record<string, unknown>;

/** A brief's reference as the release before made it: the same payload with the run itself in its context, under the same key. */
export function signedByReleaseBefore(key: StartStepKey, ref: string, parentRunId: string): string {
  const payload = payloadOfRef(ref);
  const { run, ...context } = JSON.parse(payload.c as string) as Record<string, unknown>;
  if (run === undefined) throw new Error("the reference names no debate");
  const older = Object.fromEntries(Object.entries({ ...context, parentRunId }).sort(([a], [b]) => a < b ? -1 : 1));
  const part = Buffer.from(JSON.stringify({ ...payload, c: JSON.stringify(older) }), "utf8").toString("base64url");
  return `${part}.${createHmac("sha256", key.bytes).update(`debateai:start-step-ref:v1\0${part}`, "utf8").digest("base64url")}`;
}
