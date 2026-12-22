import type { EndGame, Notebook, NotebookEntry } from "@debateai/contract";
import type { EndGameDraft, EndGameGapKind } from "@debateai/story";
import { amountRunsOf } from "./result-amounts.js";

/**
 * CODE'S OWN CHECKS OF A WRITTEN ANSWER (design 2026-12-22, part 7, step 1), with no AI call: does the draft take in what the notebook
 * settled, show what is open, place the examples, account for every entry, and give no amount that nothing it rests on holds
 * (`endGameGaps`); and the draft turned into the end game as stored (`finishEndGame`), which never drops an entry.
 *
 * COVERED: what an entry needs, by its status, read on the draft as the writer gave it:
 *  - settled, with an amount: a line that rests on it and holds its name and all its amounts, or a still-open line that rests on it;
 *  - settled without an amount, argued, found: a line that rests on it, or the writer's word that it was used (code cannot check more);
 *  - open, not argued: a line that rests on it and is itself still open or not argued, so a dispute never disappears under a settled line;
 *  - any of them: a choice that rests on it, or being set aside with a reason;
 *  - the brief, and an example that was not read in full: nothing.
 */

type DraftLine = EndGameDraft["parts"][number]["lines"][number];

/** `entry`: the notebook entry's ref; `line`: the draft's line (L1, L2, … over all parts). Null when the gap concerns none. */
export type EndGameGap = Readonly<{ kind: EndGameGapKind; entry: string | null; line: string | null }>;
/** What the checker or an attacker still objects to after the repair, in words a person can read. */
export type EndGameStanding = Readonly<{ line: string | null; entry: string | null; text: string }>;

// "NAME: AMOUNT". The page's rule (`resultRowOf` in apps/ui/lib/v4/resultModel.ts, where each constant is explained), copied because the
// runner cannot import from the page; tests/support/end-game-samples.ts holds both to the same lines.
const AMOUNT_SIDE_MAX = 32;
const LEADER = /^(.*?)[ \t]*(?:\.{3,}|…+|\t)(?:[ \t…]|\.(?!\p{Nd}))*(.*)$/u;
const COLON = /^([^:]*?)[ \t]*:[ \t]+(.*)$/u;
const AMOUNT_START = /^[~≈<>±]?(?:\.?\p{Nd}|[\u00BC-\u00BE\u2150-\u215E])/u;

/**
 * A list marker at the very start of a text: a bullet, or a number and "." or ")", with the spaces after it. A dash, an asterisk or a number
 * is one only before a space, so "1.5 l tin" and "2 eggs" start with none. It is left out where texts are compared, never where they are stored.
 */
const LIST_MARKER = /^\s*(?:[•‣◦▪●]\s*|(?:[-–—*]|\p{Nd}+[.)])\s+)(?=\S)/u;
const withoutMarker = (text: string): string => text.replace(LIST_MARKER, "");

/**
 * A line as a name, without its list marker, and the amounts of its tail (none for "½ cup"), or null when it is one plain line. The marker
 * has no say in whether the line is an item, which stays the page's rule.
 */
export function itemOf(line: string): Readonly<{ name: string; amounts: readonly string[] }> | null {
  for (const rule of [LEADER, COLON]) {
    const match = rule.exec(line);
    if (match === null) continue;
    const name = match[1]!.trim();
    const tail = match[2]!.trim();
    if (name !== "" && AMOUNT_START.test(tail) && [...tail].length <= AMOUNT_SIDE_MAX) return { name: withoutMarker(name), amounts: amountRunsOf(tail) };
  }
  return null;
}

/** A text as names are compared: one form of each character, no upper or lower case, no dot leaders, single spaces. */
const nameForm = (text: string): string =>
  text.normalize("NFKC").toUpperCase().toLowerCase().replace(/\.{3,}/gu, " ").replace(/\s+/gu, " ").trim();
const holdsName = (line: DraftLine, name: string): boolean => nameForm(line.text).includes(nameForm(name));

/** Whether a line that holds the item's name holds all its amounts too. The name's own numbers ("Weeks 1 and 2") are not amounts. */
function holdsAmounts(line: DraftLine, item: Readonly<{ name: string; amounts: readonly string[] }>): boolean {
  const runs = amountRunsOf(withoutMarker(line.text));
  for (const run of amountRunsOf(item.name)) {
    const at = runs.indexOf(run);
    if (at !== -1) runs.splice(at, 1);
  }
  return item.amounts.every((amount) => runs.includes(amount));
}

/** The settled item an entry names with an amount, or null when it is no such entry. */
function settledAmountOf(entry: NotebookEntry): Readonly<{ name: string; amounts: readonly string[] }> | null {
  const item = entry.status === "SETTLED" ? itemOf(entry.text) : null;
  return item !== null && item.amounts.length > 0 ? item : null;
}

/** A text that says something, trimmed, or null. */
const said = (text: string | null): string | null => (text === null || text.trim() === "" ? null : text.trim());
const setAsideWhy = (draft: EndGameDraft, ref: string): string | null => {
  for (const item of draft.entries) {
    const why = item.entry === ref && !item.used ? said(item.why) : null;
    if (why !== null) return why;
  }
  return null;
};
const linesRestingOn = (draft: EndGameDraft, ref: string): DraftLine[] =>
  draft.parts.flatMap((part) => part.lines).filter((line) => line.rests_on.includes(ref));
const isUnreadExample = (entry: NotebookEntry): boolean => entry.kind === "EXAMPLE" && entry.status === "SET_ASIDE";

function isCovered(draft: EndGameDraft, entry: NotebookEntry): boolean {
  if (entry.kind === "BRIEF" || isUnreadExample(entry)) return true;
  if (setAsideWhy(draft, entry.ref) !== null || draft.choices.some((choice) => choice.rests_on.includes(entry.ref))) return true;
  const resting = linesRestingOn(draft, entry.ref);
  if (entry.status === "OPEN" || entry.status === "NOT_ARGUED") return resting.some((line) => line.state !== "SETTLED");
  const item = settledAmountOf(entry);
  if (item !== null) return resting.some((line) => line.state === "STILL_OPEN" || (holdsName(line, item.name) && holdsAmounts(line, item)));
  return resting.length > 0 || draft.entries.some((named) => named.entry === entry.ref && named.used);
}
const uncoveredEntries = (draft: EndGameDraft, notebook: Notebook): NotebookEntry[] => notebook.entries.filter((entry) => !isCovered(draft, entry));

type NumberedLine = Readonly<{ ref: string; line: DraftLine }>;
/** The draft's parts, their lines numbered L1, L2, … over all parts. */
function numberedParts(draft: EndGameDraft): { heading: string | null; lines: NumberedLine[] }[] {
  let count = 0;
  return draft.parts.map((part) => ({ heading: part.heading, lines: part.lines.map((line) => {
    count += 1;
    return { ref: `L${String(count)}`, line };
  }) }));
}

type AmountSources = Readonly<{ textsOfRef: ReadonlyMap<string, readonly string[]>; alwaysArgued: readonly string[] }>;
const amountsOfLine = (line: DraftLine): string[] => [withoutMarker(line.text), line.other ?? ""].flatMap(amountRunsOf);

/** Whether a line gives an amount that no text of what it rests on holds, nor any of `alwaysArgued`. */
function amountNotFound(line: DraftLine, sources: AmountSources): boolean {
  const amounts = amountsOfLine(line);
  if (line.state === "NOT_ARGUED" || amounts.length === 0) return false;
  const argued = new Set([...line.rests_on.flatMap((ref) => sources.textsOfRef.get(ref) ?? []), ...sources.alwaysArgued].flatMap(amountRunsOf));
  return amounts.some((amount) => !argued.has(amount));
}

/** The gap an uncovered entry makes, the first that applies, or null (Ruling 8: a gap point and an unanswered attack are only listed). */
function gapOfEntry(draft: EndGameDraft, entry: NotebookEntry, lines: readonly NumberedLine[]): EndGameGap | null {
  if (entry.kind === "GAP" || entry.attack === "UNANSWERED") return null;
  const item = settledAmountOf(entry);
  if (item !== null) {
    const differs = lines.find(({ line }) => line.rests_on.includes(entry.ref) && holdsName(line, item.name));
    return differs === undefined ? { kind: "SETTLED_MISSING", entry: entry.ref, line: null }
      : { kind: "SETTLED_AMOUNT_DIFFERS", entry: entry.ref, line: differs.ref };
  }
  if (entry.status === "OPEN") return { kind: "OPEN_NOT_SHOWN", entry: entry.ref, line: null };
  if (entry.kind === "EXAMPLE") return { kind: "EXAMPLE_NOT_PLACED", entry: entry.ref, line: null };
  return draft.entries.some((named) => named.entry === entry.ref) ? null : { kind: "ENTRY_NOT_ACCOUNTED", entry: entry.ref, line: null };
}

/**
 * What code finds wrong with a draft: at most one gap per entry, in the notebook's order, then one per line with an amount nothing holds.
 * `textsOfRef`: the texts behind every ref a line may rest on, the notebook's entries included. `alwaysArgued`: texts whose amounts count
 * as argued on every line, whatever the line names (what the person typed; after a dig, the earlier answer's argued lines).
 */
export function endGameGaps(input: Readonly<{ draft: EndGameDraft; notebook: Notebook } & AmountSources>): readonly EndGameGap[] {
  const lines = numberedParts(input.draft).flatMap((part) => part.lines);
  return [
    ...uncoveredEntries(input.draft, input.notebook).flatMap((entry) => gapOfEntry(input.draft, entry, lines) ?? []),
    ...lines.filter(({ line }) => amountNotFound(line, input)).map(({ ref }): EndGameGap => ({ kind: "AMOUNT_NOT_FOUND", entry: null, line: ref }))
  ];
}

type OpenItem = EndGame["open"][number];
/** Ruling 8: the mark of an entry the answer leaves out, by its status alone. Only an example is ever SET_ASIDE, and it is not listed here. */
const LEFT_OUT_MARK = Object.freeze({
  OPEN: "STILL_OPEN",
  NOT_ARGUED: "NOT_CHECKED",
  SETTLED: "SETTLED_LEFT_OUT",
  ARGUED: "SETTLED_LEFT_OUT",
  FOUND: "FOUND_LEFT_OUT",
  SET_ASIDE: "FOUND_LEFT_OUT"
} as const satisfies Record<NotebookEntry["status"], OpenItem["mark"]>);

const openItem = (text: string, mark: OpenItem["mark"]): OpenItem => ({ text, mark, would_change: null });
const withReason = (text: string, why: string | null): string => (why === null ? text : `${text} — ${why}`);

/** What the answer set aside: the writer's reasons, and the examples that were not read in full, whatever the writer says of those. */
const setAsideOf = (draft: EndGameDraft, notebook: Notebook): EndGame["set_aside"] => notebook.entries.flatMap((entry): EndGame["set_aside"] => {
  if (entry.kind === "BRIEF") return [];
  if (isUnreadExample(entry)) return [{ what: entry.text, why: null, reason: "NOT_READ_IN_FULL" }];
  const why = setAsideWhy(draft, entry.ref);
  return why === null ? [] : [{ what: entry.text, why, reason: null }];
});

/**
 * The end game as stored, and the notebook with what each line rests on. It never throws and never drops an entry: one the draft does not
 * cover is listed in `open`.
 *  - A line with an amount nothing holds is marked, and is not argued when the writer called it settled.
 *  - A standing finding opens its line and is its reason; when the line has one already, or there is no such line, it is an item of `open`.
 *  - `open`: the open lines, then those findings, then the entries left out. A line's own reason is in neither plain text, so its item
 *    carries it for a person on the previous release.
 * No sentence written for an AI goes in: `standing` holds the checker's and the attackers' findings, never code's gaps.
 */
export function finishEndGame(input: Readonly<{ draft: EndGameDraft; notebook: Notebook; standing: readonly EndGameStanding[]; askedFor: string;
  harm: boolean; buildsOn: EndGame["builds_on"] } & AmountSources>): Readonly<{ endGame: EndGame; notebook: Notebook }> {
  const { draft, notebook } = input;
  const numbered = numberedParts(draft);
  const lineOf = new Map<string, DraftLine>(numbered.flatMap((part) => part.lines).map(({ ref, line }) => [ref, line]));
  const whyOf = new Map<string, string | null>([...lineOf].map(([ref, line]) => [ref, said(line.why)]));
  const opened = new Set<string>();
  const findingItems: OpenItem[] = [];
  for (const finding of input.standing) {
    const line = finding.line === null ? undefined : lineOf.get(finding.line);
    if (finding.line === null || line === undefined) {
      findingItems.push(openItem(finding.text, "STILL_OPEN"));
      continue;
    }
    opened.add(finding.line);
    if ((whyOf.get(finding.line) ?? null) === null) whyOf.set(finding.line, finding.text);
    else findingItems.push(openItem(withReason(line.text, finding.text), "STILL_OPEN"));
  }

  const parts = numbered.map((part) => ({ heading: part.heading, lines: part.lines.map(({ ref, line }) => {
    const notFound = amountNotFound(line, input);
    const kept = notFound && line.state === "SETTLED" ? "NOT_ARGUED" : line.state;
    const state = opened.has(ref) ? "STILL_OPEN" : kept;
    const open = state === "STILL_OPEN";
    return { text: line.text, state, other: open ? said(line.other) : null, why: open ? whyOf.get(ref) ?? null : null,
      unargued_amount: notFound || (line.state === "NOT_ARGUED" && amountsOfLine(line).length > 0) };
  }) }));
  const openLines = parts.flatMap((part) => part.lines).filter((line) => line.state === "STILL_OPEN")
    .map((line) => openItem(withReason(line.other === null ? line.text : `${line.text} (${line.other})`, line.why), "STILL_OPEN"));

  return {
    endGame: {
      asked_for: input.askedFor,
      title: draft.title,
      parts,
      choices: draft.choices.map(({ choice, why }) => ({ choice, why })),
      reasons: { why_this_version: draft.why_this_version, stands_against: draft.stands_against, what_next: draft.what_next },
      open: [...openLines, ...findingItems, ...uncoveredEntries(draft, notebook).map((entry) => openItem(entry.text, LEFT_OUT_MARK[entry.status]))],
      set_aside: setAsideOf(draft, notebook),
      checking_changed: draft.checking_changed,
      builds_on: input.buildsOn,
      harm: input.harm
    },
    notebook: { ...notebook, rests_on: draft.parts.flatMap((part, partAt) => part.lines.map((line, lineAt) =>
      ({ part: partAt, line: lineAt, refs: [...line.rests_on] }))) }
  };
}
