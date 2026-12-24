import { createHmac, hkdfSync, randomBytes } from "node:crypto";

/**
 * The token of an open page's line: what was there to read, as one short part for each thing watched, joined by dots. A part is a keyed
 * digest of the thing and its mark, so nobody can work back from it to a mark, or tell that two people watch the same debate from their
 * own parts. The key comes from a server secret every process holds, so a token given by one process, or one release, is understood by the
 * next: a page that returns after an upload is told nothing unless something changed.
 *
 *   p  a public page    c  which of its cards are being dug    d  one of the person's own debates    l  the person's own list
 */
export type LiveTokenKey = Readonly<{ bytes: Uint8Array }>;
export const LIVE_PART_KINDS = ["d", "p", "c", "l"] as const;
export type LivePartKind = (typeof LIVE_PART_KINDS)[number];
export type LiveParts = Readonly<Partial<Record<LivePartKind, string>>>;

const PART = /^([a-z])([A-Za-z0-9_-]{22})$/u;
/** Longer than any token this API gives: read no further. */
const LONGEST_TOKEN = 200;

/** HKDF-SHA-256 over a server secret the API already loads, with this purpose's own salt and label (as the start step's key). */
export function liveTokenKeyFrom(root: Uint8Array): LiveTokenKey {
  if (root.byteLength < 32) throw new TypeError("LIVE_TOKEN_KEY_ROOT_INVALID");
  return Object.freeze({ bytes: Buffer.from(hkdfSync("sha256", root, Buffer.from("debateai:live-line:v1"), Buffer.from("live-token-v1"), 32)) });
}

/** A per-process key, for tests. */
export const newLiveTokenKey = (): LiveTokenKey => Object.freeze({ bytes: randomBytes(32) });

/** 128 bits of the digest: enough that two marks never share a part. */
export function livePart(key: LiveTokenKey, kind: LivePartKind, id: string, mark: string): string {
  const digest = createHmac("sha256", key.bytes).update(JSON.stringify([kind, id, mark]), "utf8").digest();
  return `${kind}${digest.subarray(0, 16).toString("base64url")}`;
}

export function liveTokenOf(parts: Readonly<Partial<Record<LivePartKind, string | undefined>>>): string {
  return LIVE_PART_KINDS.flatMap((kind) => parts[kind] ?? []).join(".");
}

/** The parts of a presented token. What this API could not have written is left out, so a made-up token is no token. */
export function livePartsOf(presented: unknown): LiveParts {
  if (typeof presented !== "string" || presented.length > LONGEST_TOKEN) return {};
  const parts: Partial<Record<LivePartKind, string>> = {};
  for (const part of presented.split(".")) {
    const kind = LIVE_PART_KINDS.find((known) => known === PART.exec(part)?.[1]);
    if (kind !== undefined) parts[kind] = part;
  }
  return parts;
}
