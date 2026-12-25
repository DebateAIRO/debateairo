import { z } from "zod";
import { cutQuoteAtWordEdge, oneLineText, settledTextOf, settlesBytesOf, wholeText, type PathSettles } from "@debateai/contract";
import { PATH_RESULT_LIMITS, TypedDomainError, cutPathText, type PathId } from "@debateai/kernel";
import type { PromptContract } from "@debateai/providers";

/**
 * The end game, stage 2, Task 24: WHAT A PATH SETTLES, ITEM BY ITEM, and why it did not take what it did not take. In a debate where the
 * person asked to be given a thing, the call that writes a path's answer so far fills in three members beside its texts: `items`, each with
 * the points it rests on and, where the arguing left it disputed, the other side's version; `not_taken`, every objection or fix that speaks
 * directly against the path's answer and that no item rests on, with one line why and the path it belongs to; `nothing_settled`, the one line
 * said when there is no item. This file holds what every contract that asks for them shares: the approved wordings, the members of the form,
 * code's checks of a reply, and the one time a reply that skips an objection is sent back. A point is named by its ref (P1) here; what is
 * stored names it by its id (`pathSettlesOf`), the text a page shows of it being `settledTextOf`'s, never the AI's.
 */

/** The three members as the writer gives them: flat beside its texts, points and paths by the refs and ids the material shows. */
export type PathSettlesDraft = Readonly<{
  /** `replaces` (row 77): the earlier item it takes the place of, in that item's words; only on a rewrite asked in those words, and never stored. */
  items: readonly Readonly<{ item: string; rests_on: readonly string[]; disputed: boolean; other: string | null; replaces?: string | null | undefined }>[];
  not_taken: readonly Readonly<{ point: string; what: string; why: string; path: string | null }>[];
  nothing_settled: string | null;
}>;

const L = PATH_RESULT_LIMITS;
/** A ref or a path id as written: whatever it says, code's checks tell the AI whether the material gives it. */
const named = z.string().trim();
/** The members, spread into a strict reply schema. Only their ends are trimmed. */
export const pathSettlesMembers = Object.freeze({
  items: z.array(z.object({
    item: oneLineText(L.settlesItemMaxChars),
    rests_on: z.array(named),
    disputed: z.boolean(),
    other: oneLineText(L.settlesItemMaxChars).nullable()
  }).strict()).max(L.settlesItemsMax),
  not_taken: z.array(z.object({
    point: named,
    what: oneLineText(L.settlesWhatMaxChars),
    why: wholeText.max(L.settlesWhyMaxChars),
    path: named.nullable()
  }).strict()).max(L.settlesNotTakenMax),
  nothing_settled: oneLineText(L.settlesNothingMaxChars).nullable()
});
/**
 * The same members of a rewrite whose AI may say why an item goes and which one it replaces (rows 75 and 77). `replaces` is read loosely, absent
 * too: code reads it only as the words of an earlier item (`withItemsThatWent`), so nothing that stands there is a reason to ask again. `what` may be
 * an item as it was, so it has an item's room; past its own, any other text is refused as before (`pathSettlesIssues`).
 */
export const pathSettlesMembersThatMayGo = Object.freeze({
  ...pathSettlesMembers,
  items: z.array(pathSettlesMembers.items.element.extend({ replaces: z.string().nullable().optional() }).strict()).max(L.settlesItemsMax),
  not_taken: z.array(pathSettlesMembers.not_taken.element.extend({ what: oneLineText(Number.MAX_SAFE_INTEGER).superRefine((what, context) => {
    // Longer than any item it is an item's no more: the limit it is told is its own, 200, and not an item's.
    if (what.length > L.settlesItemMaxChars) context.addIssue({ code: "too_big", origin: "string", maximum: L.settlesWhatMaxChars, inclusive: true, input: what });
  }) }).strict()).max(L.settlesNotTakenMax)
});

/* ----------------------------------------------------------------- code's checks */

/** Every content code the members can be refused under, each with its own follow-up sentence (packages/providers content-follow-up.ts). */
export const PATH_SETTLES_REPLY_ISSUES = Object.freeze({
  unknownRef: "PATH_SETTLES_REF_UNKNOWN",
  otherWithoutDispute: "PATH_SETTLES_OTHER_WITHOUT_DISPUTE",
  refInText: "PATH_SETTLES_REF_IN_TEXT",
  pointNamedTwice: "PATH_SETTLES_POINT_NAMED_TWICE",
  unknownPath: "PATH_SETTLES_PATH_UNKNOWN",
  nothingSettledPairing: "PATH_SETTLES_NOTHING_SETTLED_PAIRING"
} as const);
export type PathSettlesReplyCode = typeof PATH_SETTLES_REPLY_ISSUES[keyof typeof PATH_SETTLES_REPLY_ISSUES];
/**
 * An issue as zod writes one; `message` is a code above, or plain words for a limit the form's schema cannot see (a refusal of the form). A text that is
 * too long is told as zod tells it, so that the follow-up says how long it may be (packages/providers `issueSizeLimit`).
 */
export type PathSettlesIssue = Readonly<{ code: "custom"; path: readonly (string | number)[]; message: string }>
  | Readonly<{ code: "too_big"; origin: "string"; maximum: number; inclusive: true; path: readonly (string | number)[]; message: string }>;
const WHAT_TOO_LONG = Object.freeze({ code: "too_big", origin: "string", maximum: L.settlesWhatMaxChars, inclusive: true,
  message: `what has more than ${String(L.settlesWhatMaxChars)} characters` } as const);

/**
 * What the members are checked against: the refs of the points the material kept, each with its id, and the ids of the other paths.
 * `notTaken`: the refs a refusal may name, where they are fewer (after a dig an item may rest on a point of the path or of the dig, and only
 * the dig's are asked about); absent, every ref.
 */
export type PathSettlesIndex = Readonly<{ refs: ReadonlyMap<string, string>; notTaken?: ReadonlySet<string>; otherPaths: ReadonlySet<string>;
  mayGo?: ItemsThatMayGo }>;
/**
 * Set for a rewrite whose AI may say why an item the path held goes, and which one a new one replaces (the owner's rows 74 to 77); absent, the
 * rewrite is asked in the words before those, and every rule is as it was. `earlier`: the texts of the items the path held. `sameWords`: whether
 * two texts are one, word for word; `sameItem`: that, or one name with the same amounts and signs, as a refusal names an item; `namedBy`: the earlier items a
 * refusal's words are about, a long one's beginning included, which may begin several; `notProven`: the reply's items that take an earlier one's place
 * with nothing of the dig behind it, its doubt included: where each stands in the reply, which earlier item it is (`at`), and that one as it stays;
 * `respelt`: it is the same words written a little differently, no reason to ask again. `prior`: the reply it revises. The runner's to say.
 */
export type ItemsThatMayGo = Readonly<{ earlier: readonly string[]; sameWords: (one: string, other: string) => boolean; sameItem: (one: string, other: string) => boolean;
  namedBy: (what: string) => readonly string[]; notProven: (draft: PathSettlesDraft, prior?: PathSettlesDraft | null) =>
    readonly Readonly<{ place: number; at: number; own: PathSettlesDraft["items"][number]; respelt?: true }>[] }>;
/** Whether a refusal is the reason an item goes, not one of an objection. */
const namesAnItem = (mayGo: ItemsThatMayGo, what: string): boolean => mayGo.namedBy(what).length > 0;

/**
 * Code's checks of an accepted form, in the members' order. The two sizes come last and only for a reply right in every other way, since they
 * are taken as it would be stored: its text (`settledTextOf`, which adds the brackets of a disputed item to what the AI counted, so a reply at
 * the very edge of the form's 6,000 characters is over) and the whole part's bytes, a point's id being much longer than its ref.
 */
export function pathSettlesIssues(draft: PathSettlesDraft, index: PathSettlesIndex): readonly PathSettlesIssue[] {
  const issues: PathSettlesIssue[] = [];
  const found = (message: string, ...path: (string | number)[]): void => { issues.push(Object.freeze({ code: "custom", path, message })); };
  draft.items.forEach((one, at) => {
    one.rests_on.forEach((ref, on) => { if (!index.refs.has(ref)) found(PATH_SETTLES_REPLY_ISSUES.unknownRef, "items", at, "rests_on", on); });
    if (!one.disputed && one.other !== null) found(PATH_SETTLES_REPLY_ISSUES.otherWithoutDispute, "items", at, "other");
  });
  const taken = new Set(draft.items.flatMap((one) => one.rests_on));
  const refusable: Readonly<{ has: (ref: string) => boolean }> = index.notTaken ?? index.refs;
  draft.not_taken.forEach((one, at) => {
    // The reason an item goes: the item that takes its place may rest on the very point that shows it. One that names no point of the dig is no
    // reason, and no slip to ask again for: the item is put back (`withItemsThatWent`).
    const anItemGoes = index.mayGo !== undefined && namesAnItem(index.mayGo, one.what);
    if (!anItemGoes && !refusable.has(one.point)) found(PATH_SETTLES_REPLY_ISSUES.unknownRef, "not_taken", at, "point");
    else if (!anItemGoes && taken.has(one.point)) found(PATH_SETTLES_REPLY_ISSUES.pointNamedTwice, "not_taken", at, "point");
    if (one.what.length > L.settlesWhatMaxChars && index.mayGo?.earlier.some((text) => index.mayGo!.sameWords(text, one.what)) !== true) {
      issues.push(Object.freeze({ ...WHAT_TOO_LONG, path: Object.freeze(["not_taken", at, "what"]) }));
    }
    if (one.path !== null && !index.otherPaths.has(one.path)) found(PATH_SETTLES_REPLY_ISSUES.unknownPath, "not_taken", at, "path");
  });
  if ((draft.items.length === 0) !== (draft.nothing_settled !== null)) found(PATH_SETTLES_REPLY_ISSUES.nothingSettledPairing, "nothing_settled");
  if (issues.length === 0) {
    const stored = pathSettlesOf(draft, (ref) => index.refs.get(ref));
    if (settledTextOf(stored).length > L.settledMaxChars) found("the items are too long together", "items");
    if (settlesBytesOf(stored) > L.settlesMaxBytes) found("the items and what was not taken are too long together", "not_taken");
  }
  return Object.freeze(issues);
}

/** The members' texts, each with its place, for the check that no text a reader sees names a ref. */
export function pathSettlesTexts(draft: PathSettlesDraft): readonly Readonly<{ path: readonly (string | number)[]; text: string }>[] {
  const at = (path: readonly (string | number)[], text: string | null) => (text === null ? [] : [{ path, text }]);
  return [
    ...draft.items.flatMap((one, index) => [...at(["items", index, "item"], one.item), ...at(["items", index, "other"], one.other)]),
    ...draft.not_taken.flatMap((one, index) => [...at(["not_taken", index, "what"], one.what), ...at(["not_taken", index, "why"], one.why)]),
    ...at(["nothing_settled"], draft.nothing_settled)
  ];
}
/**
 * The texts an AI writes afresh in every reply: held to the rule that no text says how the answer was made. An item and its other side are
 * not: a path rewritten after a dig gives an item it keeps as it was.
 */
export const PATH_SETTLES_FRESH_PROSE = Object.freeze(["not_taken.*.what", "not_taken.*.why", "nothing_settled"] as const);
/** The same texts as the reply-language check names them. */
export const PATH_SETTLES_PROSE = Object.freeze(["items.*.item", "items.*.other", ...PATH_SETTLES_FRESH_PROSE] as const);

/** The refs of `direct` (the points that speak directly against the path's answer) that neither an item rests on nor `not_taken` names. */
export function objectionsLeftOut(draft: PathSettlesDraft, direct: ReadonlySet<string>): readonly string[] {
  const given = new Set([...draft.items.flatMap((one) => one.rests_on), ...draft.not_taken.map((one) => one.point)]);
  return Object.freeze([...direct].filter((ref) => !given.has(ref)));
}

/* ----------------------------------------------------------------- the items a path held before a dig */

type KeptItem = Pick<PathSettlesDraft["items"][number], "item" | "disputed" | "other">;
/**
 * The items a path held before this rewrite, each as code puts it back when a reply leaves it out (the runner says whether it is then marked
 * disputed), and where a reply has each of them, in their order: the place of the item it came back as (as it was or changed), NOT_TAKEN where the
 * reply gave the reason it went, null where it is in neither place. `path`: the path's id, for the log.
 */
export type EarlierItems = Readonly<{ path: string; items: readonly KeptItem[];
  placesIn: (draft: PathSettlesDraft) => readonly (number | "NOT_TAKEN" | null)[] }>;

/** Where a reply has each of the items an earlier one gave, in their order (`EarlierItems.placesIn`). */
export type PathItemPlaces = (earlier: readonly Readonly<{ item: string }>[], draft: PathSettlesDraft) => ReturnType<EarlierItems["placesIn"]>;

/** The earlier items (by their place) that a reply neither gives again nor gives the reason of, nor, with `mayGo`, shows a change of (`notProven`). */
export function earlierItemsLeftOut(draft: PathSettlesDraft, earlier: EarlierItems, mayGo?: ItemsThatMayGo): readonly number[] {
  const notProven = new Set(mayGo?.notProven(draft).filter((one) => one.respelt !== true).map((one) => one.at));
  return Object.freeze(earlier.placesIn(draft).flatMap((place, at) => (place === null || notProven.has(at) ? [at] : [])));
}

/** Whether the members stay within the limits a path is stored under (`idOf`: each ref's id, which counts there). */
function fitsStored(draft: PathSettlesDraft, idOf: (ref: string) => string | undefined): boolean {
  const stored = pathSettlesOf(draft, idOf);
  return stored.items.length <= L.settlesItemsMax && settledTextOf(stored).length <= L.settledMaxChars && settlesBytesOf(stored) <= L.settlesMaxBytes;
}

/**
 * The reply with an earlier item's own words wherever one takes its place with nothing of the dig behind it: one item, as the runner says it stays.
 * `kept`: which earlier items, by their place. One whose own words have no room any more gives its place up, never to the new wording: it is then left
 * out, and put back as any other (`withEarlierItemsPutBack`). Asked again until there is none, since such an item may be found again in another of the
 * reply; each time one more earlier item stands in its own words (and is not asked about again), or the reply has one item less. `prior`: the reply this
 * one revises (`notProven`). The same object when there is none.
 */
export function withEarlierWordsKept<D extends PathSettlesDraft>(draft: D, mayGo: ItemsThatMayGo, idOf: (ref: string) => string | undefined,
  prior: PathSettlesDraft | null = null): Readonly<{ draft: D; kept: readonly number[] }> {
  let now = draft;
  const [kept, stands] = [new Set<number>(), new Set<number>()];
  const notProvenYet = () => mayGo.notProven(now, prior).filter((one) => !stands.has(one.at));
  for (let notProven = notProvenYet(); notProven.length > 0; notProven = notProvenYet()) {
    const noRoom = new Set<number>();
    for (const { place, at, own } of notProven) {
      const whole: D = { ...now, items: now.items.map((one, index) => (index === place ? { ...own, replaces: null } : one)) };
      if (fitsStored(whole, idOf)) {
        now = whole;
        stands.add(at);
      } else noRoom.add(place);
      kept.add(at);
    }
    if (noRoom.size > 0) now = { ...now, items: now.items.filter((_, index) => !noRoom.has(index)) };
  }
  // A path is never left with no item at all, which its form cannot say here: it cannot happen while the refusals are of any sensible size.
  return kept.size === 0 || now.items.length === 0 ? Object.freeze({ draft, kept: [] }) : Object.freeze({ draft: Object.freeze(now), kept: [...kept] });
}

/**
 * The reply with the items it left out put back, each right after the earlier item it followed: a path never loses an item because an AI forgot
 * it. A put back item rests on nothing here (after a dig, what it rested on before is the runner's to give back), or on what `restsOn` gives by its
 * place, where the earlier reply named its points as this one does. They are put back in their order as long as
 * the whole stays within the limits a path is stored under (`fitsStored`); `noRoom`: the ones that did not fit, by
 * their place. Never a refusal: a rewrite somebody paid for is not lost over it. The same object when nothing was put back.
 */
export function withEarlierItemsPutBack<D extends PathSettlesDraft>(draft: D, earlier: EarlierItems, idOf: (ref: string) => string | undefined,
  restsOn: (at: number) => readonly string[] = () => []):
  Readonly<{ draft: D; putBack: readonly number[]; noRoom: readonly number[] }> {
  const places = earlier.placesIn(draft);
  const wholeWith = (chosen: readonly number[]): D => {
    const after = new Map<number, PathSettlesDraft["items"][number][]>();
    let last = -1;
    places.forEach((place, at) => {
      if (typeof place === "number") last = place;
      else if (chosen.includes(at)) {
        const { item, disputed, other } = earlier.items[at]!;
        after.set(last, [...after.get(last) ?? [], { item, rests_on: restsOn(at), disputed, other }]);
      }
    });
    const again = (at: number): PathSettlesDraft["items"] => after.get(at) ?? [];
    return Object.freeze({ ...draft, items: [...again(-1), ...draft.items.flatMap((one, at) => [one, ...again(at)])], nothing_settled: null });
  };
  let kept: Readonly<{ draft: D; putBack: readonly number[] }> = { draft, putBack: [] };
  const noRoom: number[] = [];
  places.forEach((place, at) => {
    if (place !== null) return;
    const putBack = [...kept.putBack, at];
    const whole = wholeWith(putBack);
    if (fitsStored(whole, idOf)) kept = { draft: whole, putBack };
    else noRoom.push(at);
  });
  return Object.freeze({ ...kept, noRoom });
}

/**
 * A later reply of the same writing (sent back for an objection it skipped, or written again on the checker's remarks) with every item of the
 * `before` it had to keep: what it neither gives again nor gives the reason of is put back as after a dig, disputed with no other side, since
 * nobody said why it went. It rests on what it rested on, but for a point this reply says it did not take. `placesOf`: the runner's placing.
 */
export function withItemsOfEarlierReply<D extends PathSettlesDraft>(draft: D, before: PathSettlesDraft, placesOf: PathItemPlaces, idOf: (ref: string) => string | undefined):
  ReturnType<typeof withEarlierItemsPutBack<D>> {
  const refused = new Set(draft.not_taken.map((one) => one.point));
  const items = before.items.map((one) => (one.disputed ? one : { ...one, disputed: true, other: null }));
  return withEarlierItemsPutBack(draft, { path: "", items, placesIn: (reply) => placesOf(before.items, reply) }, idOf,
    (at) => before.items[at]!.rests_on.filter((ref) => !refused.has(ref)));
}

/**
 * The members once every earlier item left out is put back, where an item may go: no item both stands and is set aside. A refusal of an item goes
 * when the item stands, changed or not, or when its point is none of the dig's (`digRefs`); an objection's stays. Another earlier item of its name does
 * not stand for it. One that begins several items names none, and they stand. `replaces` says an earlier item that stands no more, or null, as the form has it.
 */
export function withItemsThatWent<D extends PathSettlesDraft>(draft: D, mayGo: ItemsThatMayGo, digRefs: ReadonlySet<string>): D {
  const stands = (text: string): boolean => draft.items.some((one) => mayGo.sameWords(one.item, text));
  const stood = (text: string): boolean => mayGo.earlier.some((one) => mayGo.sameWords(one, text));
  const isGone = (text: string): boolean => stood(text) && !stands(text);
  return Object.freeze({ ...draft,
    items: draft.items.map((one) => ({ ...one, replaces: typeof one.replaces === "string" && isGone(one.replaces) ? one.replaces : null })),
    not_taken: draft.not_taken.filter((one) => !namesAnItem(mayGo, one.what)
      || (digRefs.has(one.point) && !draft.items.some(({ item }) => mayGo.sameItem(item, one.what) && !stood(item)) && !mayGo.namedBy(one.what).some(stands))) });
}

/**
 * What a refusal is stored under, within its limit whatever the reply's form took: an item too long for it is cut after a word and ends in the mark every
 * cut text has ("…"). A text with no space near its end is cut between two characters.
 */
function storedWhatOf(what: string): string {
  if (what.length <= L.settlesWhatMaxChars) return what;
  const most = L.settlesWhatMaxChars - 1;
  // The cut counts characters, the limit counts code units: an emoji is two.
  const [atAWord, anywhere] = [cutQuoteAtWordEdge(cutPathText(what, most + 1), most), cutPathText(what, most)];
  return atAWord.length <= most && atAWord.length > most / 2 ? atAWord : anywhere;
}

/** The members as they are stored: each point by its id (`idOf`, each once in an item), and the path a refusal belongs to as `path_id`. */
export function pathSettlesOf(draft: PathSettlesDraft, idOf: (ref: string) => string | undefined): PathSettles {
  const idsOf = (refs: readonly string[]): readonly string[] => [...new Set(refs.flatMap((ref) => idOf(ref) ?? []))];
  return {
    items: draft.items.map((one) => ({ item: one.item, rests_on: idsOf(one.rests_on), disputed: one.disputed, other: one.other })),
    not_taken: draft.not_taken.flatMap((one) => idsOf([one.point]).map((point) => ({ point, what: storedWhatOf(one.what), why: one.why, path_id: one.path as PathId | null }))),
    nothing_settled: draft.nothing_settled
  };
}

/* ----------------------------------------------------------------- the wordings */

// OWNER WORDING — H′, approved 22 December 2026.
export const PATH_SETTLES_PARAGRAPH = "Then write what this path settles for what the person asked for: the choice, the amounts and the steps as "
  + "they stand after the arguing, one item to a line, and for each item the points it rests on. Keep every amount as it was written unless a "
  + "point that held up changes it. Where a point left something disputed, give both and say which is disputed. For every objection or fix you "
  + "did not take, say in one line why, or which other path it belongs to. If the arguing settled nothing the answer can use, say so in one line.";

// OWNER WORDING — L21, approved 23 December 2026: the form's three members, then what they mean.
export const PATH_SETTLES_FORM_MEMBERS: readonly string[] = Object.freeze([
  "  \"items\": [{ \"item\": one line, \"rests_on\": [<the ref of a point>, ...], \"disputed\": true | false, \"other\": string | null }, ...],",
  "  \"not_taken\": [{ \"point\": <the ref of a point>, \"what\": one line, \"why\": non-empty string, \"path\": <the id of another path> | null }, ...],",
  "  \"nothing_settled\": string | null,"
]);
export const PATH_SETTLES_FORM_TEXT = "items is what this path settles, one entry for each item, an item with an amount written \"name: amount\"; its "
  + "rests_on names the points it rests on, and is empty when it stands as the path's own answer gave it. disputed is true when a point left the "
  + "item disputed, and other is then the other side's version, or null when it gives none; otherwise disputed is false and other is null. "
  + "not_taken has one entry for every objection or fix in the points field that speaks directly against the path's answer and that no item rests "
  + "on: what names the objection or fix in a few words, as the person would say it; why is one plain sentence; path is the id, copied from "
  + "other_paths, of the path it belongs to, or null when it belongs to this one or there is no other_paths. When an item took a fix, name that "
  + "objection in the item's rests_on, not here. nothing_settled is null when items has an entry; when items is empty, it is the one line that "
  + "says the arguing settled nothing the answer can use. An item and its other side stay under 400 characters each, what under 200 and why under "
  + "600; all items with their other sides stay under 6,000 together.";

// OWNER WORDING — L22, approved 23 December 2026: one more line in the checker's list.
export const PATH_SETTLES_CHECK_BULLET = "- every item it says the path settles is said no more firmly than its points allow, keeps its amounts, "
  + "and is marked as disputed where a point left it disputed, with the other side's version where there is one; and every objection or fix not "
  + "taken has a reason that nothing in the points contradicts;";

/** L23, approved 23 December 2026: the problem a reply that skipped an objection is sent back with, the refs as the material names them. */
export function objectionLeftOutProblem(refs: readonly string[]): string {
  return "The earlier answer leaves out an objection or fix: every point in the points field that speaks directly against the path's answer is "
    + "named either in the rests_on of an item or in not_taken, with one line saying why. Left out: " + `${refs.join(", ")}.`;
}
/** L37, approved 23 December 2026: the same for a path rewritten after a dig, whose material has the dig's paths and no points field. */
export function rewriteObjectionLeftOutProblem(refs: readonly string[]): string {
  return "The earlier answer leaves out an objection or fix: every point in dig_paths that speaks directly against the dig path it stands on is "
    + "named either in the rests_on of an item or in not_taken, with one line saying why. Left out: " + `${refs.join(", ")}.`;
}

// OWNER WORDING — row 74, approved 24 December 2026: the same for an item the path had settled before the dig. The part between square brackets in
// the owner's list is sent, without the brackets, since it goes only with rows 75 and 76, and so does this sentence here.
const EARLIER_ITEMS_LEFT_OUT = [
  "The earlier answer leaves out something the path had settled before the dig: every one of those items is given again, "
    + "as it was or as a point in dig_paths changed it",
  ", or is named in not_taken with one line saying why",
  ". Left out: {items}."
] as const;
/** `items`: the texts left out. Each stands in quotation marks its own words cannot close, and the whole in the box of what a reply is told (`revision_problems`). */
export function earlierItemsLeftOutProblem(items: readonly string[]): string {
  return EARLIER_ITEMS_LEFT_OUT.join("").replace("{items}", () => items.map((item) => JSON.stringify(item)).join(", "));
}

/** `parts` with `added` put in right before (or after) the one part `marks` picks; a typed refusal when the sealed text holds none or two. */
function putIn(parts: readonly string[], marks: (part: string) => boolean, added: readonly string[], side: "BEFORE" | "AFTER"): readonly string[] {
  if (parts.filter(marks).length !== 1) {
    throw new TypedDomainError("PATH_OUTCOME_RESULT_ANCHOR_MOVED", "The sealed wording no longer holds its anchor exactly once");
  }
  const at = parts.findIndex(marks) + (side === "AFTER" ? 1 : 0);
  return [...parts.slice(0, at), ...added, ...parts.slice(at)];
}

/**
 * A writer's contract, under a new id, that also asks what the path settles: H′ as its own paragraph right before the paragraph that starts with
 * `before`, the form's three members right after its line `member`, and what they mean right after its sentence `after`. `form`: the members
 * and their meaning as another material needs them said; absent, L21's.
 */
export function withPathSettles(contract: PromptContract, id: string, anchor: Readonly<{ before: string; member: string; after: string }>,
  form: Readonly<{ members: readonly string[]; text: string }> = { members: PATH_SETTLES_FORM_MEMBERS, text: PATH_SETTLES_FORM_TEXT }): PromptContract {
  const [ahead, behind, more] = contract.answerForm.split(anchor.after);
  if (ahead === undefined || behind === undefined || more !== undefined) {
    throw new TypedDomainError("PATH_OUTCOME_RESULT_ANCHOR_MOVED", "The sealed wording no longer holds its anchor exactly once");
  }
  return Object.freeze({
    contractId: id,
    instruction: putIn(contract.instruction.split("\n\n"), (paragraph) => paragraph.startsWith(anchor.before), [PATH_SETTLES_PARAGRAPH], "BEFORE").join("\n\n"),
    answerForm: putIn(`${ahead}${anchor.after} ${form.text}${behind}`.split("\n"), (line) => line === anchor.member,
      form.members, "AFTER").join("\n")
  });
}
/** A checker's instruction with L22 as one more line of its list, right before the line that starts with `before`. */
export function withPathSettlesCheck(instruction: string, before: string): string {
  return putIn(instruction.split("\n"), (line) => line.startsWith(before), [PATH_SETTLES_CHECK_BULLET], "BEFORE").join("\n");
}

/* ----------------------------------------------------------------- the one send-back */

/**
 * A reply that skipped an objection is sent back once. `first` when it left out nothing; else `again`, whose reply stands in its place only when
 * it leaves out fewer. In every other case the first is kept, so a path never loses its answer to this: the same reply again, a broken form, no
 * answer, no try left. Only an error that ends this copy of the debate (`endsCopy`) goes on.
 */
export async function withOneSendBack<D>(first: D, leftOut: (draft: D) => number, again: () => Promise<D>, endsCopy: (error: unknown) => boolean): Promise<D> {
  const before = leftOut(first);
  if (before === 0) return first;
  let second: D;
  try {
    second = await again();
  } catch (error) {
    if (endsCopy(error)) throw error;
    return first;
  }
  return leftOut(second) < before ? second : first;
}
