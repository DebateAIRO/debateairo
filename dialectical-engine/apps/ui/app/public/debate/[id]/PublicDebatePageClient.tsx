"use client";

import { useEffect, useRef } from "react";
import type { PublicDebate } from "@debateai/contract";
import { AiNotice } from "@/components/AiNotice";
import { PublicAnswerDisclosure } from "@/components/PublicAnswerDisclosure";
import { V4PublicFlag } from "@/components/v4/V4PublicFlag";
import { V4PublicLaneProvider, V4PublicReportBar, type V4PublicLaneConfig } from "@/components/v4/V4PublicLane";
import { V4CopyLink } from "@/components/v4/V4PublicMark";
import { V4Totals } from "@/components/v4/V4Totals";
import { usePublicSignedIn, V4PublicSessionProvider } from "@/components/v4/V4PublicSession";
import { PublicDebateOverview } from "@/components/PublicDebateOverview";
import { SupportWidget } from "@/components/support/SupportWidget";
import { Tile, VoteArrow } from "@/components/ui/kit";
import { ThreadsHost } from "@/components/ui/ThreadsCanvas";
import type { LocaleCode } from "@/lib/i18n/locales";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { publicPageHref } from "@/lib/v4/publicState";
import { shortVoteCount } from "@/lib/upvoteWords";
import chromeEnglish from "@/messages/en/chrome.json";
import v4English from "@/messages/en/v4.json";
import { focusIsLost } from "@/lib/focusGuard";
import { takeRetried } from "./CouldNotLoad";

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
 * The redesign (build/app/screens/18-public-help.js, 28 Nov 2026): the site's one top bar (the layout's) with no quota ring; the page's head holds the
 * question, the byline under a globe, the report button, "Copy link" and "Report a problem"; then the answer and the paths; for a reader who is not signed in the
 * page's one call, "Ask your own question", with the threads behind it; and the standing notice on the blue tint (we tell).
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
  plansHref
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
}) {
  // Decision 13: the first author's account is gone: the name went, and the page says so in its own words.
  const author = debate.author_name_gone === true ? t(v4Catalog, "v4.public.aContributor") : debate.author_pseudonym;
  // The owner's answer to question 4 (5 Nov 2026, A): the long form with the year, "published 3 November 2026".
  const published = t(publicCatalog, "public.header.byline", { author, date: formatDate(locale, debate.published_at, { dateStyle: "long" }) });
  // Keyboard audit 2026-11-12: brought by "Try again" on the couldn't-load note, which went with the note: focus goes to
  // the question, the page's heading. A fresh load takes no focus (it starts at its top).
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeRetried() && focusIsLost()) title.current?.focus();
  }, []);
  // One lane for the head's report button and the body's presses (PublicDebateOverview's own provider then adds nothing).
  const lane: V4PublicLaneConfig = { catalog: v4Catalog, homeCatalog, newDebateCatalog, locale, crisisCountryHint };
  return (
    <V4PublicSessionProvider>
      <V4PublicLaneProvider debate={debate} lane={lane}>
        {/* The layout already holds the one <main>; the top bar above it shows the quota ring to a signed-in reader, as on every page. */}
        <div className="main wide" data-public-page id="page-content" tabIndex={-1}>
          <div className="pd-wrap">
            <div className="stack g16">
              <header className="pd-head">
                <div className="stack g12">
                  <h1 ref={title} tabIndex={-1} className="h-page pd-title" lang={storyLocale} dir="auto">{debate.question}</h1>
                  <div className="pd-by">
                    <div className="pd-byW"><Tile icon="globe" kind="pair" size="sm" /><p className="sm t2" data-public-byline>{published}</p></div>
                    {debate.vote_count === undefined ? null : (
                      <span className="tag" data-public-votes>
                        <span className="voteMark">
                          <VoteArrow />
                          <span aria-hidden="true">{shortVoteCount(locale, debate.vote_count)}</span>
                          <span className="sr">{t(homeCatalog, "home.landing.topVotes", { count: debate.vote_count })}</span>
                        </span>
                      </span>
                    )}
                  </div>
                  {debate.changed_after_review === true
                    ? <p className="sm mut" data-public-changed>{t(v4Catalog, "v4.public.changedAfterReview")}</p>
                    : null}
                  {/* What went into the answer, its digs counted in, as the owner published it; nothing for a copy published before. */}
                  <V4Totals totals={debate.calls?.totals} catalog={v4Catalog} locale={locale} className="pd-totals" />
                  {/* The report is one button beside the question: Write a report, Read the report, or the older report's two ways. */}
                  <V4PublicReportBar debate={debate} catalog={v4Catalog} locale={locale} />
                </div>
                <div className="pd-acts" data-public-acts>
                  {/* public-f26 (owner's screen review): "Copy link" at the top of the public page too (the phone's share sheet there). */}
                  <V4CopyLink href={publicPageHref(debate.public_ref)} catalog={v4Catalog} className="btn out sm" icon lineClassName="sm t2 pd-copied" />
                  <V4PublicFlag publicRef={debate.public_ref} catalog={v4Catalog} placement="top" />
                </div>
              </header>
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
      <SupportWidget />
    </V4PublicSessionProvider>
  );
}

/**
 * The page's one call, for a reader who is not signed in (public-f13: decided by the page's one session read, so it never shows to a signed-in reader):
 * "Ask your own question", what the product does, and "Ask a question" (to sign in, then the ask page). The threads run behind it and meet at the button.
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
      <div className="pd-askGo"><a className="btn cta lg" href={`/login?next=${encodeURIComponent("/v4")}`} data-flow-focus="">{t(catalog, "v4.maps.ask")}</a></div>
    </ThreadsHost>
  );
}
