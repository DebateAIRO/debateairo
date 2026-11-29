/**
 * The report PDF's file name, shared by the download (reportRoute.ts) and the report by email (mailReportPdf.ts), so the
 * file a person saves and the file they are mailed are named alike.
 */

/**
 * The slug's limits. 60 characters (as a reader counts them) keeps the name
 * readable; 180 UTF-8 bytes keeps "debate-<slug>-<yyyy-mm-dd>.pdf" within the
 * 255-byte file-name limit of common file systems, whatever the script.
 */
const SLUG_LIMITS = Object.freeze({ characters: 60, utf8Bytes: 180 });
const SLUG_FALLBACK = "report";

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/**
 * A slug cut to SLUG_LIMITS: whole characters only, at the last word break in
 * reach when there is one, and the fallback when nothing is left.
 */
function limitSlug(slug: string): string {
  const pieces = Array.from(graphemes.segment(slug), ({ segment }) => segment);
  let kept = 0;
  let bytes = 0;
  while (kept < pieces.length && kept < SLUG_LIMITS.characters) {
    const size = Buffer.byteLength(pieces[kept]!, "utf8");
    if (bytes + size > SLUG_LIMITS.utf8Bytes) break;
    bytes += size;
    kept += 1;
  }
  let cut = pieces;
  if (kept < pieces.length) {
    const lastBreak = pieces[kept] === "-" ? kept : pieces.lastIndexOf("-", kept - 1);
    cut = pieces.slice(0, lastBreak > 0 ? lastBreak : kept);
  }
  const result = cut.join("").replace(/-+$/u, "");
  return result.length === 0 ? SLUG_FALLBACK : result;
}

/**
 * The ASCII fallback slug for `filename="…"`: the Latin letters and digits
 * that survive dropping their accents (no transliteration), lower-case,
 * joined by hyphens; "report" when none survive.
 */
export function reportSlug(question: string): string {
  return limitSlug(question
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, ""));
}

/**
 * The real slug for `filename*=UTF-8''…`: the question's own letters, marks
 * and digits in any script, lower-case, joined by hyphens; "report" when none
 * are left. A broken UTF-16 pair is not a letter, so it never reaches the
 * percent-encoding.
 */
export function reportUnicodeSlug(question: string): string {
  return limitSlug(question
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, ""));
}

function datedName(slug: string, now: Date): string {
  return `debate-${slug}-${now.toISOString().slice(0, 10)}.pdf`;
}

/** The ASCII file name: `debate-<slug>-<yyyy-mm-dd>.pdf`. */
export function reportFilename(question: string, now: Date): string {
  return datedName(reportSlug(question), now);
}

/** RFC 5987 value-chars: percent-encode everything but the attr-chars encodeURIComponent would let through. */
function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * The attachment header: the ASCII name for every browser, and the real name
 * (RFC 6266 / RFC 5987) for the browsers that read it, so a Romanian or
 * Japanese question keeps readable letters.
 */
export function reportContentDisposition(question: string, now: Date): string {
  const unicodeName = datedName(reportUnicodeSlug(question), now);
  return `attachment; filename="${reportFilename(question, now)}"; filename*=UTF-8''${rfc5987(unicodeName)}`;
}
