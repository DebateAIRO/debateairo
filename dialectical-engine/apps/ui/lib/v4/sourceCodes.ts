/*
 * The codes the arguing AIs cite a web extract by ("S1-22") and the links built on them, for the public page and the owner's map.
 *  - In a point's words, a code whose source is listed beside it becomes a link to that source's item; any other code stays plain text.
 *  - A source item's id names its list (`scope`: a dig and its path on the public page, a point on the map) as well as its code, because
 *    every dig numbers its extracts again from S1-1, so one code can name different pages on one page.
 *  - A source's link goes to the quoted words where the browser can (a text fragment, "#:~:text="); a browser that cannot just opens the
 *    page, and a link we cannot add one to safely stays as it was.
 * Pure: nothing here reads or changes the page.
 */

/** The codes the web step gives extracts, wherever they are written ("S2-3"; never part of a longer word or number). */
const EXTRACT_CODES = /(?<![A-Za-z0-9])S[0-9]{1,4}-[0-9]{1,4}(?![0-9])/gu;

export type CitedPart = Readonly<{ kind: "text"; text: string }> | Readonly<{ kind: "code"; code: string; target: string }>;

/**
 * The text cut into plain parts and code parts. A code is a code part only when `targets` names an item for it (the id it links to); every
 * other character, a code with no item among them, stays in the plain parts, in order, so the parts joined give the text back.
 */
export function citedParts(text: string, targets: ReadonlyMap<string, string>): readonly CitedPart[] {
  const parts: CitedPart[] = [];
  let at = 0;
  for (const match of text.matchAll(EXTRACT_CODES)) {
    const target = targets.get(match[0]);
    if (target === undefined) continue;
    if (match.index > at) parts.push({ kind: "text", text: text.slice(at, match.index) });
    parts.push({ kind: "code", code: match[0], target });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ kind: "text", text: text.slice(at) });
  return parts;
}

/** The id of a source's item in its list: the list's scope and the code, made safe for an id and a "#" link. */
export function sourceItemId(scope: string, code: string): string {
  return `src-${scope}-${code}`.replace(/[^A-Za-z0-9_-]/gu, "_");
}

/** Each listed code of one list, to its item's id. */
export function sourceTargets(scope: string, codes: Iterable<string>): ReadonlyMap<string, string> {
  return new Map([...codes].map((code) => [code, sourceItemId(scope, code)] as const));
}

/** One point's listed sources as link targets for the codes in its words: `scope` names the list (where it is shown, and the point). */
export function pointSourceTargets(scope: string, sources: readonly Readonly<{ extract_id: string }>[] | undefined): ReadonlyMap<string, string> {
  return sourceTargets(scope, (sources ?? []).map((source) => source.extract_id));
}

/** The cut mark a shown quote ends with when it was cut (packages/contract cutQuoteAtWordEdge). */
const CUT_MARK = "…";
/** How much of the quote's start the fragment names: a few words are enough to find it, and keep the link short. */
const FRAGMENT_WORDS_MAX = 8;
const FRAGMENT_CHARS_MAX = 100;
/** Fewer words than this could match anywhere on the page: no fragment. */
const FRAGMENT_WORDS_MIN = 2;

/** One part of a text directive, encoded as the syntax asks: percent-encoded, with "-", "," and "&" encoded too (they are its own signs). */
const directivePart = (text: string): string => encodeURIComponent(text).replace(/-/gu, "%2D");

/**
 * The page's link, going to the quote's first words where the browser can (a text fragment). The plain link when the link is not an http(s)
 * address, when it already has a fragment (which must be kept as it is), or when the quote gives too little to match safely: empty, or so
 * short once a cut word is left out that a few words cannot be named.
 */
export function quotedPassageLink(link: string, quote: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || link.includes("#")) return link;
  const cut = quote.trimEnd().endsWith(CUT_MARK);
  const words = quote.replace(/…\s*$/u, "").split(/\s+/u).filter((word) => word.length > 0);
  // The word before a cut mark may be only part of a word, which would never match: it is left out.
  if (cut) words.pop();
  const chosen: string[] = [];
  for (const word of words) {
    if (chosen.length >= FRAGMENT_WORDS_MAX || [...chosen, word].join(" ").length > FRAGMENT_CHARS_MAX) break;
    chosen.push(word);
  }
  // Punctuation at either end may be written differently on the page (quotation marks, brackets): the words between are matched.
  const start = chosen.join(" ").replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "");
  if (start.split(/\s+/u).filter((word) => word.length > 0).length < FRAGMENT_WORDS_MIN) return link;
  return `${link}#:~:text=${directivePart(start)}`;
}
