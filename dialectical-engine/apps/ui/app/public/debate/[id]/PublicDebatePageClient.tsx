"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContractHttpError, type PublicDebate } from "@debateai/contract";
import { AiNotice } from "@/components/AiNotice";
import { PublicAnswerDisclosure } from "@/components/PublicAnswerDisclosure";
import { V4DebateHead, V4PublicHeadActs } from "@/components/v4/V4DebateHead";
import { V4PublicLaneProvider, V4PublicReportBar, type V4PublicLaneConfig } from "@/components/v4/V4PublicLane";
import { V4PublicOwnerHead, V4PublicOwnerNotes } from "@/components/v4/V4PublicOwner";
import { V4Totals } from "@/components/v4/V4Totals";
import { usePublicSignedIn, V4PublicSessionProvider } from "@/components/v4/V4PublicSession";
import { PublicDebateOverview } from "@/components/PublicDebateOverview";
import { SupportWidget } from "@/components/support/SupportWidget";
import { ThreadsHost } from "@/components/ui/ThreadsCanvas";
import type { LocaleCode } from "@/lib/i18n/locales";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { usePublicOwnRead } from "@/lib/v4/publicOwner";
import { privateCopyHref, useHasPrivateCopy, usePrivateCopyOfferRead } from "@/lib/v4/privateCopy";
import Link from "next/link";
import chromeEnglish from "@/messages/en/chrome.json";
import v4English from "@/messages/en/v4.json";
import { contractClient } from "@/lib/contractClient";
import { focusIsLost } from "@/lib/focusGuard";
import { boundedRead, type DigPageChange } from "@/lib/v4/digPageChange";
import { takeRetried } from "./CouldNotLoad";
import { PublicPageNote } from "./PublicPageNote";

/*
 * A published debate, as a stranger reads it. Owner's screen review, 3 Nov 2026:
 *   - public-d1 A: a V4 page that leads with the answer (the body is PublicDebateOverview → components/v4/V4PublicPage.tsx), in place of the classic
 *     workspace. That workspace's extra doors are gone with it (public-f1): the folded "Published by" header with its badges and disclosure, the
 *     "Details" drawer with its measures, and the snapshot download whose file carried the scores. The published line stays, as one quiet line.
 *   - public-f4: "Report a problem" (r2-14 A) sits at the top of the page and at the foot of each path; "Part of this debate was changed after review."
 *     is a quiet grey line under the question; the question's title is at the top on every screen.
 *   - public-f13: one sign-in read for the whole page; the report link, the dig boxes, the report press and the page's one call all read it.
 *   - Kept from the old page, in the reader's language: the site's AI notice (its strip, with the AI transparency link: published debates are labelled
 *     for readers), and, at the foot, that published debates may be indexed and when the evidence dates from (PublicAnswerDisclosure without its
 *     engine lines).
 * The site's one top bar (the layout's); the page's head (V4DebateHead, the same head the owner's own address draws) holds the question, the
 * byline under a globe, the totals line, the report button, "Copy link" and "Report a problem"; then the answer and the map; for a reader who is
 * not signed in the page's one call, "Ask your own question", with the threads behind it; and the standing notice on the blue tint (we tell).
 * One page for everyone, with a few more controls for its owner: once the owner's own read (usePublicOwner) says this page is theirs, the head adds
 * their Public mark with "Copy link" and what the question used, and above the map what their digs did since their last visit and the line while a
 * dig is at work. Nobody else sees any of these, and the public read itself carries nothing about who is reading.
 * The props of the old workspace's catalogues stay, so the server page and its callers need no change; they are no longer read.
 * The byline's upvote count (design frames PublicDebate and PublicDebateSignedIn; owner, 30 Nov 2026): a tag after the byline, shown, never
 * pressed (the vote box lives on the library's list of public debates); none when the API sent no count (its count read failed, or an
 * API from before it).
 */
export function PublicDebatePageClient({
  debate,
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
  privateCopyOn = false
}: {
  debate: PublicDebate;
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
}) {
  const lane: V4PublicLaneConfig = { catalog: v4Catalog, homeCatalog, newDebateCatalog, locale, crisisCountryHint };
  return (
    <V4PublicSessionProvider>
      <PublicDebatePage debate={debate} locale={locale} storyLocale={storyLocale} storyCatalog={storyCatalog} publicCatalog={publicCatalog}
        homeCatalog={homeCatalog} chromeCatalog={chromeCatalog} v4Catalog={v4Catalog} lane={lane} privateCopyOn={privateCopyOn}
        {...(plansHref === undefined ? {} : { plansHref })} />
      <SupportWidget />
    </V4PublicSessionProvider>
  );
}

/** What a dig's refusal made the page read since the server drew it: the debate as it is now, or the note that stands where it went. */
type ReadSince = Readonly<{ drawn: PublicDebate; debate: PublicDebate } | { drawn: PublicDebate; gone: "UNDER_REVIEW" | "NOT_PUBLIC" }>;

/** The page inside the session's one read, so the owner's own read can follow it. */
function PublicDebatePage({ debate: drawn, locale, storyLocale, storyCatalog, publicCatalog, homeCatalog, chromeCatalog, v4Catalog, lane: baseLane, plansHref,
  privateCopyOn }: Readonly<{
  debate: PublicDebate; locale: LocaleCode; storyLocale: LocaleCode; storyCatalog: MessageCatalog; publicCatalog: MessageCatalog;
  homeCatalog: MessageCatalog; chromeCatalog: MessageCatalog; v4Catalog: MessageCatalog; lane: V4PublicLaneConfig; plansHref?: string; privateCopyOn: boolean;
}>) {
  // A dig refused because this page is out of date: the debate is read again here, in place, and the page draws what came back. A read that
  // fails changes nothing on the page. The next page the server draws stands over it.
  const [readSince, setReadSince] = useState<ReadSince | null>(null);
  const since = readSince !== null && readSince.drawn === drawn ? readSince : null;
  const debate = since !== null && "debate" in since ? since.debate : drawn;
  const gone = since !== null && "gone" in since ? since.gone : null;
  const drawnRef = useRef(drawn);
  useEffect(() => { drawnRef.current = drawn; });
  const readAgain = useCallback(async (change: DigPageChange): Promise<void> => {
    const at = drawnRef.current;
    let next: ReadSince;
    try {
      next = { drawn: at, debate: await boundedRead(contractClient.readPublicDebate(at.public_ref)) };
    } catch (failure) {
      // Hidden for a review, as the read itself says; no longer public, when the refusal said so and the read finds nothing either.
      const held = failure instanceof ContractHttpError && failure.serverCode === "DEBATE_UNDER_REVIEW";
      const left = failure instanceof ContractHttpError && failure.status === 404 && change.cause === "PUBLIC_DIG_NOT_PUBLIC";
      if (!held && !left) return;
      next = { drawn: at, gone: held ? "UNDER_REVIEW" : "NOT_PUBLIC" };
    }
    // Drawn before this answers: what the refusal says is said on the page it speaks of.
    flushSync(() => setReadSince(next));
  }, []);
  useEffect(() => {
    if (gone !== null && focusIsLost()) document.getElementById("page-content")?.focus();
  }, [gone]);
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
  const ownRead = usePublicOwnRead(debate.public_ref, signedIn);
  // Private copies, only while the website offers them: the offer is read once for the page; the person's own copy (the one quiet line to
  // it) only once the offer route answered, whatever it said. A 404 offer reads nothing more for the life of the page.
  const offer = usePrivateCopyOfferRead(privateCopyOn, signedIn);
  // After a dig kept private is started from this page, the own copy is read again, so the line shows even once the dig's note has gone.
  const [copyRound, setCopyRound] = useState(0);
  const hasCopy = useHasPrivateCopy(debate.public_ref, offer, copyRound);
  const offered = offer?.kind === "ANSWERED" && offer.offered;
  const lane = useMemo<V4PublicLaneConfig>(() => ({ ...baseLane, privateCopyOffered: offered, onPrivateDigStarted: () => setCopyRound((at) => at + 1), readAgain }),
    [baseLane, offered, readAgain]);
  const ownRunId = ownRead.runId;
  // One lane for the head's report button and the body's presses (PublicDebateOverview's own provider then adds nothing).
  // The debate went from the page: nothing of it stays on screen; the lane stays, so the site's note keeps the reason and the typed words.
  if (gone !== null) {
    return (
      <V4PublicLaneProvider debate={debate} lane={lane}>
        <PublicPageNote kind={gone === "UNDER_REVIEW" ? "under-review" : "no-longer-public"} v4Catalog={v4Catalog} signedIn={signedIn === true}
          line={t(v4Catalog, gone === "UNDER_REVIEW" ? "v4.public.underReview" : "v4.public.refusal.notPublic")} />
      </V4PublicLaneProvider>
    );
  }
  return (
    <V4PublicLaneProvider debate={debate} lane={lane}>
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
              // Only AIs from one company took part (the public read's `one_company`, worked out by the API at each read).
              {...(debate.one_company === true ? { oneCompany: "DONE" as const } : {})}
              owner={ownRunId === null ? null : <V4PublicOwnerHead runId={ownRunId} catalog={v4Catalog} />}
              // What went into the answer, its digs counted in, as the owner published it; nothing for a copy published before.
              totals={<V4Totals totals={debate.calls?.totals} catalog={v4Catalog} locale={locale} className="pd-totals" />}
              report={<V4PublicReportBar debate={debate} catalog={v4Catalog} locale={locale} keptOffReports={ownRead.keptOffReports} lateReports={ownRead.lateReports} />}
              acts={<V4PublicHeadActs publicRef={debate.public_ref} catalog={v4Catalog} />}
              catalog={v4Catalog}
              publicCatalog={publicCatalog}
              homeCatalog={homeCatalog}
              locale={locale}
            />
            {hasCopy ? (
              <p className="sm t2 row g8" data-private-copy-line="">
                <span>{t(v4Catalog, "v4.privateCopy.publicLine")}</span>
                <Link className="link" href={privateCopyHref(debate.public_ref)} data-private-copy-open="">{t(v4Catalog, "v4.privateCopy.openCopy")}</Link>
              </p>
            ) : null}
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
            {...(ownRunId === null ? {} : { beforeMap: <V4PublicOwnerNotes runId={ownRunId} debate={debate} catalog={v4Catalog} locale={locale} /> })}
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
    </V4PublicLaneProvider>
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
