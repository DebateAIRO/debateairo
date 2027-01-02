"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ContractHttpError, type PublicDebate } from "@debateai/contract";
import { AiNotice } from "@/components/AiNotice";
import { UNSEEN_ATTRIBUTE } from "@/components/DocumentTitle";
import { PublicAnswerDisclosure } from "@/components/PublicAnswerDisclosure";
import { V4DebateHead, V4DebateUnderAnswer, V4PublicHeadActs } from "@/components/v4/V4DebateHead";
import { PublicReportHidItContext, V4ReportHidIt } from "@/components/v4/V4PublicFlag";
import { V4PublicLaneProvider, V4PublicReportBar, type V4PublicLaneConfig } from "@/components/v4/V4PublicLane";
import { V4PublicOwnerHead, V4PublicOwnerNotes } from "@/components/v4/V4PublicOwner";
import { V4Totals } from "@/components/v4/V4Totals";
import { useLookAtPublicSession, usePublicSessionTurn, usePublicSignedIn, V4PublicSessionProvider } from "@/components/v4/V4PublicSession";
import { useFieldWrittenIn, V4PageChangedLine } from "@/components/v4/V4PageChangedLine";
import { PublicDebateOverview } from "@/components/PublicDebateOverview";
import { PublicFirstAddressContext } from "@/components/v4/V4PublicPage";
import { SupportWidget } from "@/components/support/SupportWidget";
import { ThreadsHost } from "@/components/ui/ThreadsCanvas";
import type { LocaleCode } from "@/lib/i18n/locales";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { usePublicOwnRead } from "@/lib/v4/publicOwner";
import { privateCopyHref, readPrivateCopyPage, usePrivateCopyOfferRead, type PrivateCopyOfferRead } from "@/lib/v4/privateCopy";
import Link from "next/link";
import chromeEnglish from "@/messages/en/chrome.json";
import v4English from "@/messages/en/v4.json";
import { contractClient } from "@/lib/contractClient";
import { focusIsLost } from "@/lib/focusGuard";
import { ReadPageAgainContext, useReadPublicPageAgain } from "@/lib/v4/pageRedraw";
import { debateIsHere, digsOfGoneDebate, stopDigsAtSignOut, type DigStopLines } from "@/lib/v4/digUndo";
import { forgetPublicDigsOf } from "@/lib/v4/publicDig";
import { useSessionDoubt } from "@/lib/v4/sessionDoubt";
import { usePublicPageLive } from "@/lib/v4/usePublicPageLive";
import { useWordsKept } from "@/lib/v4/wordsInBoxes";
import { V4WordsKept } from "@/components/v4/V4WordsKept";
import { takeRetried } from "./CouldNotLoad";
import { PublicDebateOutline } from "./PublicDebateOutline";
import { keepHasCopy, keptHasCopy, serverWordUsed, sessionNow, markServerWordUsed } from "./private-copy/copyKept";
import { PublicPageNote } from "./PublicPageNote";

/*
 * A published debate, as a stranger reads it. Owner's screen review, 3 Nov 2026:
 *   - public-d1 A: a V4 page that leads with the answer (the body is PublicDebateOverview → components/v4/V4PublicPage.tsx), in place of the classic
 *     workspace. That workspace's extra doors are gone with it (public-f1): the folded "Published by" header with its badges and disclosure, the
 *     "Details" drawer with its measures, and the snapshot download whose file carried the scores. The published line stays, as one quiet line.
 *   - public-f4: "Report a problem" (r2-14 A) sits under the answer and at the foot of each path; "Part of this debate was changed after review."
 *     is a quiet grey line under the question; the question's title is at the top on every screen.
 *   - public-f13: one sign-in read for the whole page; the report link, the dig boxes, the report press and the page's one call all read it.
 *   - Kept from the old page, in the reader's language: the site's AI notice (its strip, with the AI transparency link: published debates are labelled
 *     for readers), and, at the foot, that published debates may be indexed and when the evidence dates from (PublicAnswerDisclosure without its
 *     engine lines).
 * The site's one top bar (the layout's); the page's head (V4DebateHead, the same head the owner's own address draws) holds the question and the
 * byline under a globe; then the answer; then, in one block (V4DebateUnderAnswer, the owner's own address's too), the totals line, the report
 * button, "Copy link" and "Report a problem"; then the map; for a reader who is
 * not signed in the page's one call, "Ask your own question", with the threads behind it; and the standing notice on the blue tint (we tell).
 * One page for everyone, with a few more controls for its owner: once the owner's own read (usePublicOwner) says this page is theirs, that block adds
 * their Public mark, and above the map what their digs did since their last visit and the line while a
 * dig is at work. Nobody else sees any of these, and the public read itself carries nothing about who is reading.
 * The props of the old workspace's catalogues stay, so the server page and its callers need no change; they are no longer read.
 * The byline's upvote count (design frames PublicDebate and PublicDebateSignedIn; owner, 30 Nov 2026): a tag after the byline, shown, never
 * pressed (the vote box lives on the library's list of public debates); none when the API sent no count (its count read failed, or an
 * API from before it).
 */
export function PublicDebatePageClient({
  debate,
  liveToken = null,
  locale,
  storyLocale,
  storyCatalog,
  publicCatalog,
  homeCatalog,
  chromeCatalog = chromeEnglish,
  v4Catalog = v4English,
  newDebateCatalog,
  crisisCountryHint = null,
  plansHref,
  privateCopyOn = false,
  firstAddress = null,
  noSessionAtFirst = false,
  hasCopyAtFirst = false,
  children
}: {
  debate: PublicDebate;
  /** What the server's read of the debate answered with beside it (`x-debateai-live`); null from an API that sends none. */
  liveToken?: string | null;
  locale: LocaleCode;
  /** The locale of the language the debate was argued in (spec 2026-09-26 §14.3); the reader's own when the snapshot does not say. */
  storyLocale: LocaleCode;
  /** The `public` catalogue of `storyLocale`: the short story's fixed words. */
  storyCatalog: MessageCatalog;
  publicCatalog: MessageCatalog;
  /** The old workspace's catalogues: no longer read. */
  timeCatalog?: MessageCatalog;
  debateChromeCatalog?: MessageCatalog;
  debateDrawersCatalog?: MessageCatalog;
  miscCatalog?: MessageCatalog;
  composeCatalog?: MessageCatalog;
  homeCatalog: MessageCatalog;
  /** The reader's `chrome` catalogue: with `home`, the words of the site's AI notice (AiNotice reads both). */
  chromeCatalog?: MessageCatalog;
  /** Decision 13: the contributions, reports and dig box, and what a dig's ask reads. */
  v4Catalog?: MessageCatalog;
  newDebateCatalog?: MessageCatalog;
  crisisCountryHint?: string | null;
  /** The plans page's address while paid plans are sold; none while billing is off. */
  plansHref?: string;
  /** The website's own switch for private copies (lib/v4/privateCopySwitch.ts): off, nothing of them is read or drawn. */
  privateCopyOn?: boolean;
  /** The query of the address the server drew the page for: the place it names is open from the first drawing (V4PublicPage.tsx). */
  firstAddress?: string | null;
  /** The request carried no session cookie: the page is a visitor's from its first drawing (V4PublicSession.tsx). */
  noSessionAtFirst?: boolean;
  /** The server's own read with the reader's session found their private copy of this debate: its line is in the first drawing. */
  hasCopyAtFirst?: boolean;
  /** What the server's page sends after the page itself: the script that brings the map into view (page.tsx); none otherwise. */
  children?: ReactNode;
}) {
  const lane: V4PublicLaneConfig = { catalog: v4Catalog, homeCatalog, newDebateCatalog, locale, crisisCountryHint };
  const wordsKept = useWordsKept();
  return (
    <V4PublicSessionProvider follow noSessionAtFirst={noSessionAtFirst} wordsLost={wordsKept.keep} signedOut={() => stopDigsAtSignOut(stopLines(v4Catalog))} otherPerson={wordsKept.forget}>
      <PublicFirstAddressContext.Provider value={firstAddress}>
        <PublicDebatePage debate={debate} liveToken={liveToken} wordsKept={wordsKept} locale={locale} storyLocale={storyLocale} storyCatalog={storyCatalog} publicCatalog={publicCatalog}
          homeCatalog={homeCatalog} chromeCatalog={chromeCatalog} v4Catalog={v4Catalog} lane={lane} privateCopyOn={privateCopyOn} hasCopyAtFirst={hasCopyAtFirst}
          {...(plansHref === undefined ? {} : { plansHref })} />
      </PublicFirstAddressContext.Provider>
      <SupportWidget />
      {children}
    </V4PublicSessionProvider>
  );
}

/**
 * Whether the one quiet line to the signed-in reader's private copy is drawn. Their own read decides, made once the offer route answered
 * and again each `round` (a dig kept private was started from the page), as lib/v4/privateCopy.ts useHasPrivateCopy reads it. Until it
 * answers, what is already known stands, so the line does not arrive late and push the map down:
 *  - what the server read with their session for this very drawing (`first`, which came with `page`): SHOWN;
 *  - else what this tab last read for the session it still holds (the way Back; ./private-copy/copyKept.ts): only the line's ROOM until
 *    the server has said that they are still signed in, and then SHOWN.
 * A read that fails leaves what is known. Never for a visitor or on a site without private copies; and once somebody signed out here, or
 * another person signed in, what was known for the one before is not shown to the next.
 */
function useOwnCopyLine(publicRef: string, page: object, on: boolean, signedIn: boolean | null, offer: PrivateCopyOfferRead | null, round: number,
  first: boolean): "SHOWN" | "ROOM" | null {
  const answered = offer?.kind === "ANSWERED";
  const turn = usePublicSessionTurn();
  const [known, setKnown] = useState<Readonly<{ turn: number; from: "SERVER" | "TAB" }> | null>(() => (
    first && !serverWordUsed(page) ? { turn, from: "SERVER" } : keptHasCopy(publicRef) === true ? { turn, from: "TAB" } : null));
  const [read, setRead] = useState<Readonly<{ publicRef: string; has: boolean }> | null>(null);
  useEffect(() => markServerWordUsed(page), [page]);
  useEffect(() => {
    if (signedIn === false) setKnown(null);
  }, [signedIn]);
  useEffect(() => {
    if (!answered) {
      setRead(null);
      return undefined;
    }
    let active = true;
    const session = sessionNow();
    void readPrivateCopyPage(publicRef).then((answer) => {
      if (!active || answer.kind === "FAILED") return;
      setRead({ publicRef, has: answer.kind === "READ" });
      keepHasCopy(publicRef, answer.kind === "READ", session);
    });
    return () => { active = false; };
  }, [publicRef, answered, round]);
  if (!on || signedIn === false || offer?.kind === "ABSENT") return null;
  if (answered && read !== null && read.publicRef === publicRef) return read.has ? "SHOWN" : null;
  if (known === null || known.turn !== turn) return null;
  return known.from === "SERVER" || signedIn === true ? "SHOWN" : "ROOM";
}

/** What the note of a dig that was stopped before it was sent says. */
const stopLines = (catalog: MessageCatalog): DigStopLines => ({ one: t(catalog, "v4.undo.cancelled"), several: t(catalog, "v4.makePublic.cancelled") });

/** The page inside the session's one read, so the owner's own read can follow it. */
function PublicDebatePage({ debate: drawn, liveToken, wordsKept, locale, storyLocale, storyCatalog, publicCatalog, homeCatalog, chromeCatalog, v4Catalog, lane: baseLane, plansHref,
  privateCopyOn, hasCopyAtFirst }: Readonly<{
  debate: PublicDebate; liveToken: string | null; wordsKept: ReturnType<typeof useWordsKept>; locale: LocaleCode; storyLocale: LocaleCode; storyCatalog: MessageCatalog; publicCatalog: MessageCatalog;
  homeCatalog: MessageCatalog; chromeCatalog: MessageCatalog; v4Catalog: MessageCatalog; lane: V4PublicLaneConfig; plansHref?: string; privateCopyOn: boolean;
  hasCopyAtFirst: boolean;
}>) {
  // What says that this page is out of date (a refused dig, a change someone else made) reads the debate again and draws it in place.
  const page = useReadPublicPageAgain(drawn, wordsKept.keep);
  const { debate, gone } = page;
  const { readAgain, showNow, first, tryAgain } = usePublicPageLive(page, liveToken, useLookAtPublicSession());
  const fieldWrittenIn = useFieldWrittenIn();
  // The reader's own report hid the debate: the same as a refusal that says it is under review, and the report's answer is said here.
  const [reportHidIt, setReportHidIt] = useState(false);
  const onReportHidIt = useCallback((): void => {
    setReportHidIt(true);
    void readAgain({ cause: "PUBLIC_DIG_UNDER_REVIEW" }, null);
  }, [readAgain]);
  const { words, ownOnly } = wordsKept;
  // The box they were typed in went from under the person's eyes: they are taken to where their words are now.
  useEffect(() => {
    if (wordsKept.words.length === 0) return undefined;
    const drawnBy = setTimeout(() => document.querySelector("[data-words-kept]")?.scrollIntoView?.({ block: "nearest" }), 0);
    return () => clearTimeout(drawnBy);
  }, [wordsKept.words]);
  const publicRef = debate.public_ref;
  const before = useRef(gone);
  useLayoutEffect(() => {
    if (gone === null) return debateIsHere(publicRef);
    digsOfGoneDebate(publicRef, stopLines(v4Catalog));
    forgetPublicDigsOf(publicRef);
  }, [gone, publicRef, v4Catalog]);
  // Once the debate is gone nothing of its own text is shown among the person's words, nor kept.
  useLayoutEffect(() => {
    if (gone !== null) ownOnly();
  }, [gone, words, ownOnly]);
  useEffect(() => {
    if (before.current === gone) return;
    before.current = gone;
    // Back after a review: what the person's own report said of it is over.
    if (gone === null) setReportHidIt(false);
    // Someone at their kept words keeps their place in them; the box is the same one before and after.
    const box = document.querySelector("[data-words-kept]");
    if (box !== null && (box.contains(document.activeElement) || box.contains(document.getSelection()?.anchorNode ?? null))) box.scrollIntoView?.({ block: "nearest" });
    else if (focusIsLost()) document.getElementById("page-content")?.focus();
  }, [gone]);
  // The page comes after "couldn't load", which went with its button.
  const firstBefore = useRef(first);
  useEffect(() => {
    if (firstBefore.current === "FAILED" && first === null && focusIsLost()) document.getElementById("page-content")?.focus();
    firstBefore.current = first;
  }, [first]);
  // Decision 13: the first author's account is gone: the name went, and the page says so in its own words.
  const author = debate.author_name_gone === true ? t(v4Catalog, "v4.public.aContributor") : debate.author_pseudonym;
  // Keyboard audit 2026-11-12: brought by "Try again" on the couldn't-load note, which went with the note: focus goes to
  // the question, the page's heading. A fresh load takes no focus (it starts at its top).
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeRetried() && focusIsLost()) title.current?.focus();
  }, []);
  // The owner of this page, signed in, sees their own controls on it; the public read says nothing of who owns it, so their own read does.
  // One read of the person's own: whether this page is theirs, and their reports its check kept off it (the report bar's line).
  const signedIn = usePublicSignedIn();
  const doubt = useSessionDoubt();
  const ownRead = usePublicOwnRead(debate.public_ref, doubt ? null : signedIn);
  // Private copies, only while the website offers them: the offer is read once for the page; the person's own copy (the one quiet line to
  // it) only once the offer route answered, whatever it said. A 404 offer reads nothing more for the life of the page.
  const offer = usePrivateCopyOfferRead(privateCopyOn, signedIn);
  // After a dig kept private is started from this page, the own copy is read again, so the line shows even once the dig's note has gone.
  const [copyRound, setCopyRound] = useState(0);
  const copyLine = useOwnCopyLine(debate.public_ref, drawn, privateCopyOn, signedIn, offer, copyRound, hasCopyAtFirst);
  const offered = offer?.kind === "ANSWERED" && offer.offered;
  const lane = useMemo<V4PublicLaneConfig>(() => ({ ...baseLane, privateCopyOffered: offered, onPrivateDigStarted: () => setCopyRound((at) => at + 1), readAgain }),
    [baseLane, offered, readAgain]);
  const ownRunId = ownRead.runId;
  // One lane for the report button under the answer and the body's presses (PublicDebateOverview's own provider then adds nothing).
  // The debate went from the page: nothing of it stays on screen; the lane stays, so the site's note keeps the reason and the typed words.
  // What comes right after the answer: the block the owner's own address draws there too, then the one quiet line to the reader's private copy.
  const underAnswer = (
    <>
      <V4DebateUnderAnswer
        owner={ownRunId === null ? null : <V4PublicOwnerHead runId={ownRunId} catalog={v4Catalog} />}
        // What went into the answer, its digs counted in, as the owner published it; nothing for a copy published before.
        totals={<V4Totals totals={debate.calls?.totals} catalog={v4Catalog} locale={locale} className="pd-totals" />}
        report={<V4PublicReportBar debate={debate} catalog={v4Catalog} locale={locale} keptOffReports={ownRead.keptOffReports} lateReports={ownRead.lateReports} />}
        acts={<V4PublicHeadActs publicRef={debate.public_ref} catalog={v4Catalog} locale={locale} />}
      />
      {copyLine !== null && !doubt ? (
        // Only its room, out of sight and out of reach, until the server has said that the person it was read for is still signed in.
        <p className="sm t2 row g8" data-private-copy-line="" {...(copyLine === "ROOM" ? { "aria-hidden": true, style: { visibility: "hidden" } } : {})}>
          <span>{t(v4Catalog, "v4.privateCopy.publicLine")}</span>
          <Link className="link" href={privateCopyHref(debate.public_ref)} data-private-copy-open="">{t(v4Catalog, "v4.privateCopy.openCopy")}</Link>
        </p>
      ) : null}
    </>
  );
  // The words the person typed stand between the two, one place in the tree for both: a debate that goes or comes back does not take them out
  // of the person's hands.
  const note = gone === null ? null : (
    <PublicPageNote kind={gone === "UNDER_REVIEW" ? "under-review" : "no-longer-public"} v4Catalog={v4Catalog} signedIn={signedIn === true}
      line={t(v4Catalog, gone === "UNDER_REVIEW" ? "v4.public.underReview" : "v4.public.refusal.notPublic")}
      after={reportHidIt && gone === "UNDER_REVIEW" ? <V4ReportHidIt catalog={v4Catalog} /> : null} />
  );
  const body = gone !== null ? null : (
      <ReadPageAgainContext.Provider value={readAgain}>
      <PublicReportHidItContext.Provider value={onReportHidIt}>
      {/* The layout already holds the one <main>; the top bar above it shows the quota ring to a signed-in reader, as on every page. */}
      <div className="main wide" data-public-page id="page-content" tabIndex={-1}>
        <div className="pd-wrap">
          <div className="stack g16">
            {/* The debate's head, the same at the owner's own address (components/v4/V4DebateHead.tsx). */}
            <V4DebateHead
              question={debate.question}
              lang={storyLocale}
              titleRef={title}
              byline={{ kind: "PUBLISHED", author, at: debate.published_at }}
              {...(debate.vote_count === undefined ? {} : { votes: debate.vote_count })}
              changedAfterReview={debate.changed_after_review === true}
              detailsTakenOut={debate.details_taken_out === true}
              // Only AIs from one company took part (the public read's `one_company`, worked out by the API at each read).
              {...(debate.one_company === true ? { oneCompany: "DONE" as const, otherChecked: debate.other_company_checked } : {})}
              answerUnchecked={debate.answer_unchecked === true}
              catalog={v4Catalog}
              publicCatalog={publicCatalog}
              homeCatalog={homeCatalog}
              locale={locale}
            />
            <AiNotice catalog={{ ...homeCatalog, ...chromeCatalog }} />
          </div>
          <PublicDebateOverview
            debate={debate}
            catalog={publicCatalog}
            storyCatalog={storyCatalog}
            storyLocale={storyLocale}
            locale={locale}
            lane={lane}
            {...(plansHref === undefined ? {} : { plansHref })}
            beforeMap={<>{underAnswer}{ownRunId === null ? null : <V4PublicOwnerNotes runId={ownRunId} debate={debate} catalog={v4Catalog} locale={locale} />}</>}
            onDetails={() => undefined}
            onRead={() => undefined}
          />
          <AskYourOwn catalog={v4Catalog} />
          <section className="pd-disc" aria-label={t(publicCatalog, "public.disclosure.aria")} data-public-foot>
            <PublicAnswerDisclosure answer={debate.answer} catalog={publicCatalog} locale={locale} engineLines={false}
              title={t(v4Catalog, "v4.publicMark.public")} />
          </section>
        </div>
      </div>
      </PublicReportHidItContext.Provider>
      </ReadPageAgainContext.Provider>
  );
  return (
    <>
      {first === "READING" ? <div className="pd-first"><PublicDebateOutline /></div> : null}
      {first === "FAILED" ? (
        <PublicPageNote kind="could-not-load" v4Catalog={v4Catalog} line={t(v4Catalog, "v4.public.couldNotLoad")} signedIn={signedIn === true} waysOn={false}
          retry={<button type="button" className="btn" data-public-retry="" onClick={tryAgain}>{t(v4Catalog, "v4.common.retry")}</button>} />
      ) : null}
      {/* Until it has been read again it is there but not seen, so that the reading place, and what stands in its boxes, are kept. */}
      <div {...(first === null ? {} : { [UNSEEN_ATTRIBUTE]: "" })} style={{ display: first === "FAILED" ? "none" : "contents", ...(first === "READING" ? { visibility: "hidden" } : {}) }}>
        <V4PublicLaneProvider debate={debate} lane={lane} gone={gone !== null}
          pageLine={showNow === null || gone !== null ? null : <V4PageChangedLine showNow={showNow} field={fieldWrittenIn} catalog={v4Catalog} />}>
          {note}
          <div className={gone === null ? "pd-kept" : "pd-kept narrow"}><V4WordsKept typed={words} onClose={wordsKept.forget} catalog={v4Catalog} /></div>
          {body}
        </V4PublicLaneProvider>
      </div>
    </>
  );
}

/**
 * The page's one call, for a reader who is not signed in (public-f13: decided by the page's one session read, so it never shows to a signed-in reader):
 * "Ask your own question", what the product does, and "Ask a question" (to sign up, then the ask page). The threads run behind it and meet at the button.
 */
function AskYourOwn({ catalog }: Readonly<{ catalog: MessageCatalog }>) {
  const signedIn = usePublicSignedIn();
  if (signedIn !== false) return null;
  return (
    <ThreadsHost as="section" className="pd-ask lit crest" density={0.3} aria-labelledby="pd-askT" data-public-ask>
      <div className="stack g12">
        <h2 className="q big" id="pd-askT" data-quiet="">{t(catalog, "v4.public.askYourOwn")}</h2>
        <p className="lead read" data-quiet="">{t(catalog, "v4.ask.promise")}</p>
      </div>
      <div className="pd-askGo"><a className="btn cta lg" href={`/sign-up?next=${encodeURIComponent("/debates")}`} data-flow-focus="">{t(catalog, "v4.maps.ask")}</a></div>
    </ThreadsHost>
  );
}
