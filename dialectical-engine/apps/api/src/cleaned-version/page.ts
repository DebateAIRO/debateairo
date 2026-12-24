import { PublicDebateSchema, endGamePlainTexts, type PublicDebate } from "@debateai/contract";
import { cleanPageOf, detailHitsOf, pageWordsOf, type CleanDetail, type CleanPage, type CleanReason, type CleanedVersion } from "@debateai/judgement";
import type { CleanedVersionRefusal } from "@debateai/db";
import { CHECKED_TEXT_PATHS } from "../publication-check/material.js";
import { correctedPiece } from "../public-tree.js";

/**
 * A CLEANED VERSION PUT INTO THE COPY THAT WOULD GO PUBLIC. The proposer (packages/judgement cleaned-version.ts) names places and their new
 * words; here they go into the debate's public copy, and only there: the person's own debate is not touched.
 *
 * It fails shut. A place that is not where it was, a copy the page could not show, or one detail left anywhere in the copy gives no copy at
 * all, and nothing is offered or published.
 */

/** What stands where a point is taken out: its place stays, for other points hang on it. A language with no approved sentence gets the sign of an omission. */
const TAKEN_OUT_TEXT: Readonly<Record<string, string>> = Object.freeze({ en: "This sentence is taken out.", ro: "Această propoziție este scoasă." });
const OMITTED = "[…]";
const takenOutText = (language: string): string => TAKEN_OUT_TEXT[language.toLowerCase().split("-")[0] ?? ""] ?? OMITTED;

/** The page as the proposer reads it. A copy that says no language is one whose language is not known. */
export const cleanInputPageOf = (debate: PublicDebate): CleanPage => cleanPageOf(debate, CHECKED_TEXT_PATHS, debate.language ?? "und");

type Json = Record<string, unknown> | unknown[];
const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null;
function parentOf(value: unknown, pointer: string): Readonly<{ parent: Json; key: string }> {
  const steps = pointer.split("/").slice(1);
  let at: unknown = value;
  for (const step of steps.slice(0, -1)) at = isJson(at) ? (at as Record<string, unknown>)[step] : undefined;
  const key = steps.at(-1);
  if (!isJson(at) || key === undefined || !(key in at)) throw new Error("CLEANED_VERSION_PLACE_LOST");
  return { parent: at, key };
}

/**
 * An objection taken out leaves an empty text. It is a card under the main question named by its number ("o:<n>"), and the author's own map,
 * read from their own answer, counts the same list: were it removed, every later card would name another one there than here. Nothing shows an
 * empty one, and the server finds no card at its number.
 */
const NUMBERED_CARD = /^\/answer\/residual_objections\/\d+$/u;
/** The lists whose items go away whole when a text of theirs is taken out: nothing names their items by number. Every other text taken out leaves the sentence in its place. */
const ITEMS_THAT_GO = /^\/(?:map_view\/also_raised|branches\/also_raised|branches\/paths\/\d+\/outcome\/what_changed)\/\d+$/u;
const A_CLAIM = /^\/answer\/nodes\/(\d+)\/claim$/u;

/** Every text of a copy that is not the author's pen name: what is searched for a detail that was left. */
function textsIn(value: unknown): readonly string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  return isJson(value) ? Object.entries(value).flatMap(([key, one]) => key === "author_pseudonym" ? [] : textsIn(one)) : [];
}
const AN_ID = /^[0-9a-f-]{36}$/iu;
/** A link's encoded letters are read as letters. */
function readable(text: string): string {
  if (!/^https?:\/\//iu.test(text)) return text;
  try { return decodeURIComponent(text).replace(/[+_\-/?=&%]+/gu, " "); } catch { return text.replace(/[+_\-/?=&%]+/gu, " "); }
}

/** Whether a text says, or may say, one of these details. `page`: the debate's own copy, whose ordinary words are not taken for names. */
export function mayHoldADetail(text: string, details: readonly CleanDetail[], page: PublicDebate): boolean {
  const { language, texts, sources } = cleanInputPageOf(page);
  const words = pageWordsOf([...texts.map((one) => one.text), ...sources.map((source) => Object.values(source.texts).join("\n"))], language);
  return detailHitsOf(readable(text), details, language, words).length > 0;
}

/**
 * The copy with the version's words in it; null when it cannot be made, and then nothing is offered. `debate`: the very copy the version was
 * made from (its digest is the caller's to compare). An answer that is the thing the person asked for is rendered again from that thing, so
 * its two forms never differ.
 */
export function cleanedCopyOf(debate: PublicDebate, version: CleanedVersion): PublicDebate | null {
  if (version.outcome !== "READY" || version.places.some((place) => place.action === "OPEN")) return null;
  const language = debate.language ?? "en";
  try {
    const copy = structuredClone(correctedPiece(debate, version.places.flatMap((place) =>
      place.action === "REWRITTEN" ? [{ pointer: place.pointer, text: place.after }]
        : place.action === "TAKEN_OUT" ? [{ pointer: place.pointer, text: NUMBERED_CARD.test(place.pointer) ? "" : takenOutText(language) }] : []))) as PublicDebate;
    const gone = [...version.places.filter((place) => place.action === "TAKEN_OUT" && ITEMS_THAT_GO.test(place.pointer)).map((place) => place.pointer),
      ...version.droppedSources.map((source) => source.pointer)];
    // The last of a list first, so each pointer still names its own item.
    const at = (pointer: string): number => Number(pointer.slice(pointer.lastIndexOf("/") + 1));
    for (const pointer of [...new Set(gone)].sort((a, b) => at(b) - at(a))) {
      const { parent, key } = parentOf(copy, pointer);
      if (!Array.isArray(parent)) throw new Error("CLEANED_VERSION_PLACE_LOST");
      parent.splice(Number(key), 1);
    }
    // A point with other words, or without the page it was checked against, is no longer one that was checked against a page.
    const changedClaims = new Set(version.places.flatMap((place) => { const node = A_CLAIM.exec(place.pointer)?.[1]; return node === undefined ? [] : [Number(node)]; }));
    copy.answer.nodes?.forEach((node, index) => {
      if (node.looked_up_checked === true && (changedClaims.has(index) || !(node.sources ?? []).some((source) => source.extract_id === node.locator))) node.looked_up_checked = false;
    });
    if (copy.end_game !== undefined && !("corrected" in copy.end_game)) copy.answer.summary_segments = endGamePlainTexts(copy.end_game).map((text) => ({ text }));
    const read = PublicDebateSchema.safeParse(copy);
    if (!read.success) return null;
    const page = cleanInputPageOf(debate);
    const words = pageWordsOf([...page.texts.map((one) => one.text), ...page.sources.map((source) => Object.values(source.texts).join("\n"))], page.language);
    const left = textsIn(read.data).some((text) => !AN_ID.test(text) && detailHitsOf(readable(text), version.details, page.language, words).some((hit) => hit.sure));
    return left ? null : read.data;
  } catch {
    return null;
  }
}

/** One change as the person reads it. `after` null: the text is taken out. */
export type ShownChange = Readonly<{ kind: CleanedVersionRefusal["kind"]; reason: CleanReason; before: string; after: string | null }>;
export type ShownSource = Readonly<{ title: string | null; site: string | null; link: string | null }>;
const textAt = (value: unknown, pointer: string): string | null => {
  try { const { parent, key } = parentOf(value, pointer); const text = (parent as Record<string, unknown>)[key]; return typeof text === "string" ? text : null; } catch { return null; }
};
/** What differs between the two copies, each difference once: the same sentence stands in several places of a debate. */
export function shownChangesOf(debate: PublicDebate, cleaned: PublicDebate, version: CleanedVersion): Readonly<{ changes: readonly ShownChange[]; droppedSources: readonly ShownSource[] }> {
  const rendered = debate.end_game !== undefined;
  const seen = new Set<string>();
  const changes = version.places.flatMap((place): readonly ShownChange[] => {
    // The answer's plain text repeats the thing asked for, whose own lines are listed.
    if (rendered && place.pointer.startsWith("/answer/summary_segments/")) return [];
    const after = place.action === "REWRITTEN" ? place.after : null;
    const key = JSON.stringify([place.before, after]);
    if (seen.has(key)) return [];
    seen.add(key);
    return [Object.freeze({ kind: place.kind, reason: place.reason, before: place.before, after })];
  });
  const segments = rendered ? [] : cleaned.answer.summary_segments.flatMap(({ text }, index) => {
    const before = debate.answer.summary_segments[index]?.text ?? null;
    return before === null || before === text || seen.has(JSON.stringify([before, text])) ? [] : [Object.freeze({ kind: "SUMMARY" as const, reason: "SAME_DETAIL" as const, before, after: text })];
  });
  const pages = new Map(version.droppedSources.map(({ pointer }) => {
    const source = { title: textAt(debate, `${pointer}/title`), site: textAt(debate, `${pointer}/site`), link: textAt(debate, `${pointer}/link`) };
    return [source.link ?? JSON.stringify(source), Object.freeze(source)] as const;
  }));
  return Object.freeze({ changes: Object.freeze([...changes, ...segments]), droppedSources: Object.freeze([...pages.values()]) });
}

/** Which places of a public page were changed, and by whom: codes and places only, no text. */
export const markOf = (version: CleanedVersion) => Object.freeze({ v: 1 as const,
  places: [...version.places.map((place) => ({ pointer: place.pointer, by: "AI" as const, action: place.action })),
    ...version.droppedSources.map((source) => ({ pointer: source.pointer, by: "AI" as const, action: "TAKEN_OUT" as const }))] });
