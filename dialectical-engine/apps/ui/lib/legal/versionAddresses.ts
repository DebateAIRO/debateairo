import { legalArchive, type LegalArchiveKind } from "@debateai/legal-manifest";
import { LOCALES } from "../i18n/locales.js";

/**
 * The hashes that have a page under /terms/versions/ and /privacy/versions/, read from the legal manifest's archive, the
 * same index those pages look a hash up in (lib/legal/archive.ts), so a newly published version is known here by itself.
 * It holds hashes only, never a text: the middleware reads it for every request.
 */
const hashesOf = (kind: LegalArchiveKind): ReadonlySet<string> =>
  new Set(LOCALES.flatMap(({ code }) => legalArchive(kind, code).map(({ sha256 }) => sha256)));

const KNOWN: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({ terms: hashesOf("TERMS"), privacy: hashesOf("PRIVACY") });
const VERSION_ADDRESS = /^\/(terms|privacy)\/versions\/([^/]+)$/u;

/** Whether an address has the form of one published version's page and names a version that was never published. */
export function namesNoPublishedVersion(pathname: string): boolean {
  const found = VERSION_ADDRESS.exec(pathname);
  if (found === null) return false;
  try {
    return !KNOWN[found[1]!]!.has(decodeURIComponent(found[2]!));
  } catch {
    // A broken escape is left to Next, which refuses it as before.
    return false;
  }
}
