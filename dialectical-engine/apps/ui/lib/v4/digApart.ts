import type { AnswerContribution, ContractClient } from "@debateai/contract";
import { contractClient } from "../contractClient.js";

/*
 * A dig is part of the debate it was made on and is never shown as a debate of its own. What its own address
 * (`/debates/<dig>`) does, decided from what the debate page already reads:
 *
 *  - a dig made on a public debate that is on that page now: the browser goes (replacing the address) to the public page at the path
 *    the dig was made on, as "My questions" opens it. The place is the answer list's own word for this dig (`dig_public_ref` and
 *    `dig_public_place`, sent only while the dig is on that page and the page is its debate's current one), so the person is never
 *    sent to a page they cannot read;
 *  - any other dig made on a public debate (refused by the check, kept private by a review, still being checked, delayed, not
 *    finished, or taken off the page, or on a page that cannot be found now): it keeps a page of its own, which names the public debate,
 *    links to it and says what became of the dig. Delete is offered there only where deleting can never leave anything of it on a
 *    public page (DELETABLE_STATES);
 *  - a dig whose own debate is gone (deleted before deleting a debate also deleted its digs): a page of its own that says so, with
 *    Delete when the dig has no digs of its own (deleting a dig alone deletes that dig only);
 *  - a dig of the person's own debate that is still there: the page as before (its own map, which the debate's page opens for it
 *    and from which a deeper dig is made).
 */

/**
 * The states of a dig on a public debate that Delete is offered for: only KEPT_PRIVATE, the check refused it. A refusal is final (no new
 * attempt is ever opened for it), nothing of the dig was written to the public page, and the server's delete removes its record of the
 * dig with the dig itself.
 * Not offered, because deleting could leave the dig's text on a public page (the server then keeps that text, without the person's
 * name, and the dialog could not say truly that the dig is gone):
 *  - CHECKING and DELAYED: a check that ends ALLOWED while the delete is being finished puts the text on the page;
 *  - NOT_FINISHED: the team may still try it again, and that try may end ALLOWED;
 *  - KEPT_PRIVATE_BY_REVIEW: the page cannot tell a dig the review stopped before its check from an allowed one whose text the
 *    hidden debate already holds;
 *  - ON_THE_PAGE, OFF_THE_PAGE_FOR_REVIEW, REMOVED_AFTER_REVIEW: allowed digs; their text belongs to the public page, and only a request
 *    to the team takes it off.
 */
export const DELETABLE_STATES: ReadonlySet<AnswerContribution["state"]> = new Set(["KEPT_PRIVATE"]);

/** Whether Delete is offered for a dig on a public debate in this state. */
export function contributionDeletable(state: AnswerContribution["state"]): boolean {
  return DELETABLE_STATES.has(state);
}

/** Where a dig made on a public debate shows now: that page and the path of it (null: the page at its question). */
export type PublicDigPage = Readonly<{ ref: string; place: string | null }>;

/** The address of a public page at the path a dig was made on, as "My questions" opens it (`?at=path:<place>`). */
export function publicDigHref(page: PublicDigPage): string {
  const base = `/public/debate/${encodeURIComponent(page.ref)}`;
  return page.place === null ? base : `${base}?${new URLSearchParams({ at: `path:${page.place}` }).toString()}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** Rows per page of the answer list, and how many pages are read at most while looking for the dig's row. */
const PAGE_ROWS = 128;
const PAGES_MAX = 10;

/**
 * The public page a dig of the person's shows on now, from its row of the answer list: null when the row does not name one (the dig is
 * not on a public page now, or that page is gone) or the row was not found. Throws when the list cannot be read.
 */
export async function readPublicDigPage(runId: string, client: Pick<ContractClient, "readAnswerIndex"> = contractClient): Promise<PublicDigPage | null> {
  const wanted = runId.toLowerCase();
  for (let pageNo = 0; pageNo < PAGES_MAX; pageNo += 1) {
    const page = await client.readAnswerIndex(PAGE_ROWS, pageNo * PAGE_ROWS, { digLinks: true });
    const row = page.items.find((item) => item.run_ref.toLowerCase() === wanted);
    if (row !== undefined) {
      const loose = row as unknown as Readonly<Record<string, unknown>>;
      if (loose.dug_on_public !== true || typeof loose.dig_public_ref !== "string" || !UUID.test(loose.dig_public_ref)) return null;
      const place = typeof loose.dig_public_place === "string" ? loose.dig_public_place.trim() : "";
      return { ref: loose.dig_public_ref, place: place.length > 0 ? place : null };
    }
    if (page.items.length === 0 || (pageNo + 1) * PAGE_ROWS >= page.total) return null;
  }
  return null;
}

/** What the dig's own address shows (see the head of this file). */
export type DigApart =
  /** Not a dig that keeps a page of its own, or not known yet: the page as before. */
  | Readonly<{ kind: "NONE" }>
  /** A dig made on a public debate: its own short page; `deletable` per DELETABLE_STATES. */
  | Readonly<{ kind: "PUBLIC"; contribution: AnswerContribution; deletable: boolean }>
  /** A dig whose own debate is gone; `deletable` when it has no digs of its own. */
  | Readonly<{ kind: "GONE"; deletable: boolean }>;

/**
 * The page's facts about a served dig whose debate is not known: whether the server's records say it is a dig at all (`visibilityDig`,
 * the owner-only visibility read's `dig`), whether its answer names its debate (`answerDig`), the account's dig records (null: not read),
 * and whether the debate it was dug from was found by its text in the person's list (`foundByText`; null: the list is not read yet).
 */
export type GoneFacts = Readonly<{
  visibilityDig: boolean | null;
  answerDig: boolean;
  records: Readonly<{ parent: unknown; children: readonly unknown[] }> | null;
  foundByText: boolean | null;
}>;

/**
 * Whether a served dig with no contribution is one whose own debate is gone: the server says it is a dig, yet neither its answer nor
 * its records name the debate it was made from, and the person's list has no debate its text names. Anything not read yet, or not
 * readable, says no: the page then shows the dig as before.
 */
export function debateGone(facts: GoneFacts): boolean {
  return facts.visibilityDig === true && !facts.answerDig && facts.records !== null && facts.records.parent === null
    && facts.foundByText === false;
}

/** What a served debate's own address shows, from its contribution (a dig made on a public debate) or the facts above. */
export function digApartOf(contribution: AnswerContribution | undefined, gone: GoneFacts | null): DigApart {
  if (contribution !== undefined) return { kind: "PUBLIC", contribution, deletable: contributionDeletable(contribution.state) };
  if (gone !== null && debateGone(gone)) return { kind: "GONE", deletable: gone.records!.children.length === 0 };
  return { kind: "NONE" };
}
