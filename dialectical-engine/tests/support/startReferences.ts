const decoded = (part: string): string => Buffer.from(part, "base64url").toString("utf8");

/** Everything somebody holding an answer can read in it: its text, and the text of each signed reference's payload, however deep. */
export function readableIn(answer: string): string {
  const inside = [...answer.matchAll(/([A-Za-z0-9_-]{16,})\.[A-Za-z0-9_-]{16,}/gu)].map((ref) => decoded(ref[1]!));
  return [answer, ...inside.map(readableIn)].join("\n").toLowerCase();
}

/** What a brief's reference is bound to, as its payload carries it. */
export const contextOfRef = (ref: string): string => (JSON.parse(decoded(ref.split(".")[0]!)) as { c: string }).c;
