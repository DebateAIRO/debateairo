import Link from "next/link";
import type { ReactNode } from "react";
import type { PublicDebateSummary } from "@debateai/contract";
import { isComplete, relativeTime, statusLabel } from "@/lib/format";
import type { DebateSummary } from "@/lib/types";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { runFailureMessage } from "@/lib/v3/runFailure";
import { digFailureMessage, ownFailureSentence } from "@/lib/v4/failedRun";
import { ResetSentence } from "@/components/billing/ResetSentence";

/**
 * Stands for `{time}` in the waiting sentence, which ResetSentence splits around (its RESET_TIME_MARK). This list is drawn on
 * the server, where a value exported by a client module is only a reference, so the mark is written here as the same sign.
 */
const RESET_TIME_MARK = "\u0000";
import { LibraryVote } from "@/components/LibraryVote";
import { upvoteMessageCatalog } from "@/lib/upvoteWords";
import { Beam, CardGo, Mix, Spot, State } from "@/components/ui/kit";
import { PendingMark } from "@/components/ui/PendingMark";
import { V4TitleFade } from "@/components/v4/V4TitleFade";
import { howSureSentence } from "@/components/v4/V4TrustBar";
import { V4Totals } from "@/components/v4/V4Totals";
import { shelfDigHref, shelfStateText, type ShelfState } from "@/lib/v4/mapShelf";
import { publicCountsOf, rowLabelOf } from "@/lib/v4/trust";
import { TRUST_WORDS } from "@/lib/v4/types";

/* The published verdict, in the reader's locale (it used to be the enum title-cased in English). */
// OWNER WORDING — approve before R2b's upload (Q1 ships live, engine 1 included). Q1 option 1: CONTESTED's word becomes the locale's
// close-call word, and SPLIT takes the old "Contested" word.
const VERDICT_KEYS: Readonly<Record<NonNullable<PublicDebateSummary["verdict"]>, string>> = {
  SUPPORTED: "home.verdict.supported",
  CONTESTED: "home.verdict.contested",
  UNSUPPORTED: "home.verdict.unsupported",
  SPLIT: "home.verdict.split"
};

/*
 * The row's status pill state per verdict: total over the contract's states, so a new state fails typecheck here.
 * Named for the pill, not the contract's own `VERDICT_STATES` list (B4, @debateai/contract): pre-flight PF-R2b5.12.
 */
const VERDICT_PILL_STATES: Readonly<Record<NonNullable<PublicDebateSummary["verdict"]>, "complete" | "contested" | "unsupported" | "split">> = {
  SUPPORTED: "complete",
  CONTESTED: "contested",
  UNSUPPORTED: "unsupported",
  // R2: no majority is never "complete".
  SPLIT: "split"
};

/* The look of a row's state line (kit.state): working, waiting, ready, or something went wrong. */
type RowState = "complete" | "generating" | "waiting" | "failed";
const STATE_KIND: Readonly<Record<RowState, "run" | "wait" | "done" | "bad">> = {
  complete: "done", generating: "run", waiting: "wait", failed: "bad"
};

/** A row that waits (queued, waiting for the reset, held for a moment): its state line is the hollow, still mark. */
function waits(status: string): boolean {
  const s = (status || "").toLowerCase();
  return s === "waiting" || s === "queued" || s === "holding";
}

/** The quiet line under a question (kit `meta`): its parts with a hairline between them; an empty part is left out. */
function Meta({ parts }: { parts: readonly (Readonly<{ text: ReactNode; ai?: boolean; key: string }> | null)[] }) {
  const shown = parts.filter((part): part is Readonly<{ text: ReactNode; ai?: boolean; key: string }> => part !== null && part.text !== "" && part.text !== null);
  if (shown.length === 0) return null;
  return (
    <span className="lb-meta">
      {shown.map((part) => <span key={part.key} data-ai-generated={part.ai ? "true" : undefined}>{part.text}</span>)}
    </span>
  );
}

/** "Asked in Română": the reader's words around the language's own name, which is marked with its language. */
function askedIn(catalog: MessageCatalog, name: string, language: string | undefined): ReactNode {
  const [before = "", after = ""] = t(catalog, "home.languages.askedIn", { language: "\u0000" }).split("\u0000");
  return <span data-library-language="">{before}<bdi lang={language}>{name}</bdi>{after}</span>;
}

/** An empty list: the statement stands where the cards will be, with the round mark (the design's library, empty). */
function EmptyList({ text }: { text: string }) {
  return (
    <section className="says panel lg mid lb-none">
      <Spot icon="chat" kind="ask" />
      <div className="saysT"><p className="h-sec">{text}</p></div>
    </section>
  );
}

/*
 * The person's own debates are laid out as "My questions" lays them out (lib/v4/homeList.ts): a dig hangs under its question's card,
 * a dig on someone else's public page is a card of its own marked with that page's question, and a question's card says its totals line.
 * The redesign (build/app/screens/20-lists-report.js, Library; 28 Nov 2026): each of the person's debates is a living card,
 * one link to its map: an optional flag line, the question, its totals line (how many AIs, never which: no model's name
 * and no count of models is shown on a card but through that line), what a waiting or failed debate has to say, its state and, at the end, when it was asked. A debate really running has a thread travelling
 * its edge and says the person can leave the page.
 * The cards take the place of their own outline (components/OwnHomeLive.tsx), so they stand there at once. Rising in, as the public
 * ones do, they began from nothing: the outline's white cards went out and came back.
 */
export function DebatesBuffer({
  debates,
  catalog,
  timeCatalog,
  locale,
  checkingLabel,
  cardWords = {},
  emptyText
}: {
  readonly debates: readonly DebateSummary[];
  catalog: MessageCatalog;
  timeCatalog: MessageCatalog;
  locale: string;
  checkingLabel: string;
  /** The v4 words the cards share with the V4 pages ("Open the map", "You can leave this page. It keeps going."). */
  cardWords?: MessageCatalog;
  /** With no card to show: the sentence instead of "No questions yet" (a person whose only runs are digs of their private copies). */
  emptyText?: string;
}) {
  if (debates.length === 0) {
    return <EmptyList text={emptyText ?? t(catalog, "home.noDebates")} />;
  }
  return (
    <ul className="cards two">
      {debates.map((debate) => {
        const failed = debate.status === "failed";
        const checking = debate.synthesis_check === "CHECKING";
        const waitsUntil = debate.status === "waiting" ? debate.waits_until ?? null : null;
        // Budget spec §2.11: a waiting debate says when it will start (C). The time is formatted in the reader's browser, in
        // their own zone. Final review Part 1b, Important 1: one that waits only for its person's own running debates says so
        // in C's place, with no time. A failed row says what happened in the reader's words; its terminal reason code is for
        // operators and never reaches the page. A dig on someone else's public page says it about the dig, as its own page does.
        const publicDig = debate.shelf?.kind === "PUBLIC_DIG";
        const says: ReactNode = waitsUntil !== null && debate.waits_for === "OWN_DEBATES"
          ? t(catalog, "home.status.waitingOwnDebates")
          : waitsUntil !== null
            ? <ResetSentence text={t(catalog, "home.status.waiting", { time: RESET_TIME_MARK })} at={waitsUntil} locale={locale} />
            : !failed ? null
              : publicDig ? digFailureMessage(debate.terminal_reason, cardWords)
                : ownFailureSentence(debate.terminal_reason, cardWords) ?? runFailureMessage(debate.terminal_reason, catalog);
        const flagged = !checking && debate.synthesis_flag?.verdict === "FLAGGED";
        const labelKey = debate.publication_review?.review_state === "UNDER_REVIEW" ? "home.flagLine.underReview"
          : debate.publication_review?.review_state === "APPROVED" ? "home.flagLine.approved"
          : debate.publication_review?.review_state === "REFUSED" ? "home.flagLine.refused"
          : "home.flagLine.flagged";
        const state: RowState = checking ? "generating" : failed ? "failed" : isComplete(debate.status) ? "complete"
          : waits(debate.status) ? "waiting" : "generating";
        const running = state === "generating" && !checking;
        const shelf = debate.shelf;
        const digOn = shelf !== undefined && shelf.kind === "PUBLIC_DIG" && shelf.mainQuestion !== null
          ? t(cardWords, "v4.maps.digOn", { question: shelf.mainQuestion }) : null;
        return (
          <li key={debate.id} className="card lb-card" data-library-row="" data-flagged={flagged ? "true" : undefined}
            {...(publicDig ? { "data-shelf-public-dig": "" } : {})}>
            {state === "generating" ? <Beam /> : null}
            <div className="lb-head">
              <div className="lb-title">
                {flagged ? <span className="tag line" data-library-flag="">{t(catalog, labelKey)}</span> : null}
                {/* Migration 0237: a Publish that waits for its checks, or one that ended without publishing, which the debate's page says
                    why; the mark goes once that page was opened. */}
                {debate.publish_wait === undefined ? null
                  : <span className="tag line" data-library-publish-wait={debate.publish_wait}>{t(cardWords, `v4.listPublish.${debate.publish_wait}`)}</span>}
                {/* Every debate on the main site is a V4 one, so a card opens its V4 page, which is addressed by the run (a
                    served row's own id is its answer's id; an open run's id is already the run). */}
                <h2 className="q" dir="auto">
                  {shelf === undefined
                    ? <Link className="cardLink" href={`/debates/${encodeURIComponent(debate.run_ref ?? debate.id)}`}><V4TitleFade text={debate.topic} lines={2}><PendingMark /></V4TitleFade></Link>
                    : <Link className="cardLink" href={shelf.href} id={`own-${shelf.runRef}`} data-ai-generated={publicDig ? "true" : undefined}><V4TitleFade text={shelf.title} lines={2}><PendingMark /></V4TitleFade></Link>}
                </h2>
                {/* A public dig's card is marked with the question of the public debate it was made on (that page's author's own words). */}
                {digOn === null ? null : <p className="sm t2 mq-on" dir="auto" data-shelf-dig-on=""><V4TitleFade text={digOn} lines={2} plain /></p>}
                {/* The debate's totals line, its digs counted in, as its page says it (none on a dig's card). */}
                {shelf?.kind === "QUESTION" ? <V4Totals totals={shelf.totals} catalog={cardWords} locale={locale} className="lb-totals" /> : null}
              </div>
              <CardGo />
            </div>
            {says === null ? null : <p className="sm t2" data-library-says="">{says}</p>}
            {running ? <p className="sm t2">{t(cardWords, "v4.wait.leave")}</p> : null}
            <div className="lb-end">
              <State kind={STATE_KIND[state]} data-state={state}>{checking ? checkingLabel : statusLabel(debate.status, timeCatalog)}</State>
              <span className="lb-when">
                <span className="cardMore sm b">{t(cardWords, "v4.phone.openMap")}</span>
                <span className="sm mut">{relativeTime(debate.created_at, timeCatalog, locale)}</span>
              </span>
            </div>
            {/* Its digs, as "My questions" hangs them: each opens this debate's map at the dig, and says the question with it. */}
            {shelf === undefined || shelf.digs.length === 0 ? null : (
              <ul className="mq-digs" data-library-digs="">
                {shelf.digs.slice(0, OWN_CARD_DIGS_MAX).map((dig) => (
                  <li key={dig.runId}>
                    <Link className="mq-dig" href={shelfDigHref(shelf.runRef, dig.openAt)} aria-describedby={`own-${shelf.runRef}`}>
                      <span className="mq-digT" dir="auto" data-ai-generated="true">
                        {t(cardWords, dig.more ? "v4.maps.digMore" : "v4.maps.dig", { pick: dig.pick })}
                        <PendingMark />
                      </span>
                      <State kind={SHELF_STATE_KIND[dig.state]} data-state={dig.state}>{shelfStateText(dig.state, null, cardWords, locale, dig.pause)}</State>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Digs shown under each card (the newest); the rest are on the map itself, as "My questions" shows them. */
const OWN_CARD_DIGS_MAX = 5;
/** A dig's state line's look (kit.state), as "My questions" draws it. */
const SHELF_STATE_KIND: Readonly<Record<ShelfState, "run" | "wait" | "done" | "bad">> = {
  WORKING: "run", WAITING: "wait", PAUSED: "wait", READY: "done", FAILED: "bad"
};

/*
 * A card names no model and counts none: how many AIs took part is said only by the totals line. The redesign (LibraryPublic): a
 * public debate is a card with the upvote box at its start (the approved shape, drawn in ink), the question, the quiet line (by
 * whom, when, how sure), the "how sure"
 * mix with its sentence for a screen reader (owner, 30 Nov 2026), the verdict and "See its page". The list stays in the
 * server's order.
 * A row that carries its page's totals says the page's own totals line under its question (V4Totals, the one line the debate page says,
 * its digs counted in). A row without totals shows no line.
 */
export function PublicDebatesBuffer({
  debates,
  catalog,
  timeCatalog,
  locale,
  cardWords = {},
  votes,
  languageNames,
  emptyText
}: {
  readonly debates: readonly PublicDebateSummary[];
  catalog: MessageCatalog;
  timeCatalog: MessageCatalog;
  locale: string;
  /** The v4 words the cards share with the V4 pages ("See its page", and the "How sure" sentence said with a row's mix). */
  cardWords?: MessageCatalog;
  /** The home page's reader, for the vote boxes; absent everywhere else, and then no row has a box. */
  votes?: Readonly<{ signedIn: boolean; voted: ReadonlySet<string>; signInHref: string }>;
  /**
   * The Debates library's languages (design of 11 Dec 2026): each language's name, so a row that carries its language says it was
   * asked in it ("Asked in Română"), and its question is marked with it. Absent: no row names a language.
   */
  languageNames?: Readonly<Record<string, string>>;
  /** What an empty list says instead of "No debates have been published yet." (the languages it looked in). */
  emptyText?: string;
}) {
  if (debates.length === 0) {
    return <EmptyList text={emptyText ?? t(catalog, "home.noPublishedDebates")} />;
  }
  // Picked once, and only for the home page: other callers mount the list with no catalogue at all.
  const upvoteWords = votes === undefined ? null : upvoteMessageCatalog(catalog);
  return (
    <ul className="cards two rise lb-votes">
      {debates.map((debate) => {
        // A components-only snapshot whose label the engine kept (spec 2026-09-26 §14.4.4) shows that label, in the words
        // every other row uses, instead of "verdict unavailable" (Task M6).
        // The answer its page shows now was rewritten by a dig of one company, or no AI could check it: never "Supported" (lib/v4/trust.ts rowLabelOf).
        const label = rowLabelOf(debate, debate.verdict ?? debate.floor_verdict ?? null);
        const verdict = label === null ? t(catalog, "home.verdictUnavailable") : t(catalog, VERDICT_KEYS[label]);
        // Upvotes (design of 26 Nov 2026, section 4): a row is boxed only on the home page and only when the API sent its
        // count; a row with no count comes from an API before the upvotes and is not a zero.
        const count = debate.vote_count;
        const boxed = votes !== undefined && upvoteWords !== null && count !== undefined;
        const claimId = boxed ? `lib-claim-${debate.public_ref}` : undefined;
        // The "how sure" mix (LibraryPublic; owner, 30 Nov 2026): the shares the API counted by the page's own rule, drawn only
        // when a second AI checked at least one point, as the page draws its bar; said in the page's own words for a screen reader.
        const mix = debate.trust_counts === undefined ? null : publicCountsOf(debate.trust_counts);
        // Points only an AI of the writer's own company agreed with are the bar's grey part, and named in the words, which then never say sure.
        const agreed = mix?.sameCompanyAgreed ?? 0;
        const sureWords = mix === null || debate.main_answer_one_company === true || debate.answer_unchecked === true ? ""
          : howSureSentence(mix.counts, cardWords, mix.unchecked, debate.one_company === true, agreed);
        // The answer its page shows no AI could check: no bar either, as its page draws none beside it.
        const drawn = mix !== null && debate.answer_unchecked !== true && (agreed > 0 || TRUST_WORDS.some((word) => mix.counts[word] > 0)) ? mix : null;
        // The row's language: the one the debate was asked in, each language's debates its own (never a translation).
        const language = debate.language;
        const languageName = language === undefined ? undefined : languageNames?.[language];
        const spoken = language !== undefined && language !== "und" ? language : undefined;
        const words = (
          <div className="grow">
            <div className="lb-title">
              <h2 className="q" dir="auto" id={claimId} lang={spoken}>
                <Link className="cardLink" href={`/public/debate/${encodeURIComponent(debate.public_ref)}`}><V4TitleFade text={debate.question} lines={2}><PendingMark /></V4TitleFade></Link>
              </h2>
              <Meta parts={[
                { key: "by", text: t(catalog, "home.by", { name: debate.author_pseudonym }) },
                { key: "when", text: relativeTime(debate.published_at, timeCatalog, locale) },
                languageName === undefined ? null : { key: "language", text: askedIn(catalog, languageName, spoken) },
                debate.confidence_band && debate.answer_unchecked !== true ? { key: "sure", text: debate.confidence_band.toLowerCase(), ai: true } : null
              ]} />
              <V4Totals totals={debate.totals} catalog={cardWords} locale={locale} className="lb-totals" />
            </div>
            {drawn === null ? null : (
              <>
                <Mix sure={drawn.counts.SURE} cased={drawn.counts.SURE_FOR_CASE} same={agreed} argued={drawn.counts.STILL_ARGUED} fell={drawn.counts.DIDNT_HOLD} />
                {/* The answer its page shows was rewritten by one company's AIs: the count of the points never speaks for it there, nor here.
                    A debate one company's AIs ran never says that it is sure, whoever checked it, as on its page. */}
                {sureWords === "" ? null : (
                  <span className="sr" data-library-sure="">
                    {`${t(cardWords, "v4.panel.confidence")} ${sureWords}`}
                  </span>
                )}
              </>
            )}
            <div className="lb-end">
              <span className={label === null ? "tag line" : "tag"} data-state={label === null ? "generating" : VERDICT_PILL_STATES[label]}
                data-ai-generated={label !== null ? "true" : undefined} data-library-verdict="">{verdict}</span>
              <span className="lb-when"><span className="cardMore sm b">{t(cardWords, "v4.publicMark.seePage")}</span><CardGo /></span>
            </div>
          </div>
        );
        if (!boxed) {
          return (
            <li key={debate.public_ref}>
              <article className="card side lb-pub" data-library-row="">{words}</article>
            </li>
          );
        }
        return (
          <LibraryVote key={debate.public_ref} publicRef={debate.public_ref} initialCount={count}
            initialVoted={votes.voted.has(debate.public_ref)} signedIn={votes.signedIn} signInHref={votes.signInHref}
            catalog={upvoteWords} locale={locale} describedBy={claimId}>
            {words}
          </LibraryVote>
        );
      })}
    </ul>
  );
}
