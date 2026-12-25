"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ContractClient, PrivateCopyPage } from "@debateai/contract";
import { AiNotice } from "@/components/AiNotice";
import { PublicDebateOverview } from "@/components/PublicDebateOverview";
import { SupportWidget } from "@/components/support/SupportWidget";
import { Says, Tile } from "@/components/ui/kit";
import { V4DebateHead, V4DebateUnderAnswer } from "@/components/v4/V4DebateHead";
import type { V4PublicLaneConfig } from "@/components/v4/V4PublicLane";
import { V4PrivateCopyDelete } from "@/components/v4/V4PrivateCopyDelete";
import { signInHrefs, usePublicSignedIn, V4PublicSessionProvider } from "@/components/v4/V4PublicSession";
import { contractClient } from "@/lib/contractClient";
import type { LocaleCode } from "@/lib/i18n/locales";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { useViewerZone } from "@/lib/i18n/viewerZone";
import {
  copyDigHomes, PrivateCopyProvider, privateCopyHref, unfinishedDigs, readPrivateCopyDebate, readPrivateCopyPage, retryPrivateCopyDig, runOfDigRefIn, type PrivateCopyDebateRead,
  calendarDay, type CopyDeleted, type PrivateCopyLane, type PrivateCopyRead
} from "@/lib/v4/privateCopy";
import { NEVER_DRAWN, type ReadPageUnseen } from "@/lib/v4/pageRedraw";

/*
 * A person's private copy of a public debate: the same view as the public debate, with their private digs' changes in place and their digs
 * where digs show, marked once at the top, "Private copy · only you see this", in the place of the public debate's byline: nothing at the top
 * says that this page is public. Its one Delete and its other lines come right after the answer. Every dig started on it is private.
 * While the public debate is under review the copy is closed: it says so and shows nothing of the copy, and offers no Delete. Once the public debate was taken down it says so, shows no text, and keeps Delete.
 *
 * Both reads are the person's own, made here in the browser with their session: what they keep private on the debate (its state, each
 * dig's state and place, the digs that could not join it, the debate the Delete's confirmation names), and the copy read as a debate. While
 * a dig on it runs, both are read again every RUNNING_REREAD_MS (not while the tab is hidden), and once more after each Start and Try again.
 */

/** While a dig of the copy runs or is just starting, its reads are made again this often. */
export const RUNNING_REREAD_MS = 15_000;

type Client = Pick<ContractClient, "readPrivateCopy" | "readPrivateCopyDebate" | "retryPrivateCopyDig" | "deletePrivateCopy">;

type Props = Readonly<{
  publicRef: string;
  locale: LocaleCode;
  storyLocale: LocaleCode;
  storyCatalog: MessageCatalog;
  publicCatalog: MessageCatalog;
  homeCatalog: MessageCatalog;
  chromeCatalog: MessageCatalog;
  v4Catalog: MessageCatalog;
  newDebateCatalog: MessageCatalog;
  crisisCountryHint?: string | null;
  client?: Client;
  rereadMs?: number;
}>;

export function PrivateCopyPageClient(props: Props) {
  return (
    <V4PublicSessionProvider>
      <CopyPage {...props} />
      <SupportWidget />
    </V4PublicSessionProvider>
  );
}

/** Whether a dig of the copy is running or just starting, by the person's page of it. */
function runningIn(page: PrivateCopyPage): boolean {
  return page.waiting || page.digs.some((dig) => dig.state === "RUNNING");
}

function CopyPage({ publicRef, locale, storyLocale, storyCatalog, publicCatalog, homeCatalog, chromeCatalog, v4Catalog, newDebateCatalog,
  crisisCountryHint = null, client = contractClient, rereadMs = RUNNING_REREAD_MS }: Props) {
  const signedIn = usePublicSignedIn();
  const [page, setPage] = useState<PrivateCopyRead | null>(null);
  const [debate, setDebate] = useState<PrivateCopyDebateRead | null>(null);
  const [deleted, setDeleted] = useState<"DELETED" | "DELETING" | null>(null);
  const [round, setRound] = useState(0);
  const again = useCallback(() => setRound((at) => at + 1), []);
  // After the first good read, what is on screen stays when a later read fails (no answer, a server failure): only the first read shows the
  // failure note, and the next read (the timed one while a dig runs, the tab's return, a press) may show the copy again. A read that finds
  // the session ended always hides the copy behind the sign-in note: it is private, and a shared computer must not keep it on screen.
  const shownRunning = useRef<boolean | null>(null);
  // The Delete found nothing to delete: once the page reads "none", focus goes to that sentence.
  const [focusNone, setFocusNone] = useState(false);
  useEffect(() => {
    if (signedIn !== true || deleted !== null) return undefined;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (): void => {
      timer = setTimeout(() => { if (typeof document === "undefined" || document.visibilityState !== "hidden") again(); }, rereadMs);
    };
    void (async () => {
      const read = await readPrivateCopyPage(publicRef, client);
      if (!active) return;
      const open = read.kind === "READ" && read.page.page_state === "OPEN" && read.page.copy !== null;
      const next = open ? await readPrivateCopyDebate(publicRef, client) : null;
      if (!active) return;
      const failed = read.kind === "FAILED" || next?.kind === "FAILED";
      if (failed && shownRunning.current !== null) {
        if (shownRunning.current) later();
        return;
      }
      setPage(read);
      setDebate(next);
      if (!failed) shownRunning.current = read.kind === "READ" && runningIn(read.page);
      // A dig still running: read again later, unless the tab is behind others (it reads again when it comes back to the front).
      if (read.kind === "READ" && runningIn(read.page)) later();
    })();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [signedIn, publicRef, client, round, deleted, again, rereadMs]);
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const onVisible = (): void => { if (document.visibilityState === "visible") again(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [again]);
  const read = page?.kind === "READ" ? page.page : null;
  const [retriedHidden, setRetriedHidden] = useState(false);
  const lane = useMemo<PrivateCopyLane | null>(() => read === null ? null : {
    publicRef,
    open: read.page_state === "OPEN" && read.copy?.state === "OPEN",
    digs: read.digs,
    homes: copyDigHomes(read.digs, debate?.kind === "READ" ? debate.read.debate : null),
    // The copy's own rows, by the debate's word, and each dig's own rewrite, by the person's page of it.
    ownRefs: new Set([...(debate?.kind === "READ" ? debate.read.own_refs ?? [] : []), ...read.digs.flatMap((dig) => (dig.dig_ref === undefined ? [] : [dig.dig_ref]))]
      .map((ref) => ref.toLowerCase())),
    runOfDigRef: runOfDigRefIn(read),
    retry: async (runId: string) => {
      const answer = await retryPrivateCopyDig(publicRef, runId, client);
      // A dig a team review hid: the read that follows no longer lists it, so its sentence is said at the mark, where it stays.
      if (answer === "HIDDEN_BY_REVIEW") setRetriedHidden(true);
      // Every answer but a lost one, or one that could not get the dig ready (nothing changed then), says something about the dig now
      // (NOT_FOUND: the copy went, deleted elsewhere): the copy is read again, so what the page shows is today's.
      if (answer !== "FAILED" && answer !== "UNAVAILABLE") again();
      return answer;
    },
    onStarted: again
  }, [read, debate, publicRef, client, again]);
  const title = useRef<HTMLHeadingElement>(null);
  // A dig of the copy refused because the page is out of date: the copy is read again, as after every press here. When
  // that is on screen is not known here, so the reason says nothing of what the page shows.
  const readCopyUnseen: ReadPageUnseen = async () => { again(); return NEVER_DRAWN; };
  const laneConfig: V4PublicLaneConfig = { catalog: v4Catalog, homeCatalog, newDebateCatalog, locale, crisisCountryHint,
    readAgain: readCopyUnseen };
  const toPublic = <Link className="btn out" href={`/public/debate/${encodeURIComponent(publicRef)}`} data-private-copy-to-public="">
    {t(v4Catalog, "v4.privateCopy.toPublic")}</Link>;

  if (deleted !== null) {
    return <Note kind="deleted" line={t(v4Catalog, `v4.privateCopy.delete.${deleted}`)} acts={toPublic} focus />;
  }
  if (signedIn === false) {
    const hrefs = signInHrefs(privateCopyHref(publicRef));
    return <Note kind="signed-out" line={t(v4Catalog, "v4.privateCopy.signedOut")}
      acts={<Link className="btn cta" href={hrefs.signIn}>{t(v4Catalog, "v4.public.signedOut.logIn")}</Link>} />;
  }
  if (signedIn === null || page === null) return <div className="main wide" data-private-copy-loading="" aria-busy="true" />;
  if (page.kind === "FAILED" || debate?.kind === "FAILED") {
    return <Note kind="could-not-load" line={t(v4Catalog, "v4.privateCopy.couldNotLoad")}
      acts={<button type="button" className="btn" onClick={again} data-private-copy-reload="">{t(v4Catalog, "v4.common.retry")}</button>} />;
  }
  if (page.kind === "SIGNED_OUT") {
    const hrefs = signInHrefs(privateCopyHref(publicRef));
    return <Note kind="signed-out" line={t(v4Catalog, "v4.privateCopy.signedOut")}
      acts={<Link className="btn cta" href={hrefs.signIn}>{t(v4Catalog, "v4.public.signedOut.logIn")}</Link>} />;
  }
  if (page.kind === "NONE" || read === null || debate?.kind === "NONE") {
    return <Note kind="none" line={t(v4Catalog, "v4.privateCopy.none")} acts={toPublic} focus={focusNone} />;
  }
  // Closed for a review, or the public debate taken down: one plain sentence, nothing of the copy, and its Delete. No copy but digs kept
  // apart with it (strays): only their line and Delete, with no sentence about the copy, since the page cannot tell a copy that went from
  // one never made (a first kept-private dig that could not join).
  // Closed for good with the day the site deletes the copy: that day is said (as the copy's own dates are, the calendar day as sent).
  const deleteOn = read.page_state === "TAKEN_DOWN" ? read.delete_on : undefined;
  const closed = read.page_state === "TAKEN_DOWN" ? (deleteOn === undefined ? "v4.privateCopy.takenDown" : "v4.privateCopy.closedDeleteOn")
    : read.page_state === "UNDER_REVIEW" || read.copy?.state === "UNDER_REVIEW" || debate?.kind === "UNDER_REVIEW" ? "v4.privateCopy.underReview"
      : null;
  // During a team review the copy shows its one sentence and no Delete; Delete is offered again once the review ends or the debate is
  // taken down for good. On the open copy the mark and what a review did stand in the head, and the rest comes right after the answer.
  const open = closed === null && debate?.kind === "READ";
  const mark = (
    <CopyMark page={read} underAnswer={open} publicRef={publicRef} catalog={v4Catalog} locale={locale} client={client} onDeleted={setDeleted}
      deletable={closed !== "v4.privateCopy.underReview"} retriedHidden={retriedHidden}
      onRefused={(answer) => { if (answer === "NOT_FOUND") setFocusNone(true); again(); }} />
  );
  if (closed !== null || debate?.kind !== "READ") {
    return (
      <div className="main narrow" data-private-copy-page="" data-private-copy-closed={closed ?? "strays"} id="page-content" tabIndex={-1}>
        <meta name="robots" content="noindex" />
        <div className="stack g16">
          <h1 className="h-page" data-private-copy-title="">{t(v4Catalog, "v4.privateCopy.title")}</h1>
          {mark}
          {closed === null ? null : (
            <p className="t2" role="status" data-private-copy-closed-line="">
              {t(v4Catalog, closed, deleteOn === undefined ? {} : { date: calendarDay(locale, deleteOn) })}
            </p>
          )}
          {/* A public debate taken down has no page left to go back to. */}
          {read.page_state === "TAKEN_DOWN" ? null : <p>{toPublic}</p>}
        </div>
      </div>
    );
  }
  const shown = debate.read.debate;
  return (
    <PrivateCopyProvider value={lane}>
      <div className="main wide" data-private-copy-page="" id="page-content" tabIndex={-1}>
        <meta name="robots" content="noindex" />
        <div className="pd-wrap">
          <div className="stack g16">
            <V4DebateHead
              question={shown.question}
              lang={storyLocale}
              titleRef={title}
              byline={{ kind: "PRIVATE_COPY" }}
              changedAfterReview={shown.changed_after_review === true}
              detailsTakenOut={shown.details_taken_out === true}
              // Only AIs from one company took part (the public read's `one_company`, as on the public page).
              {...(shown.one_company === true ? { oneCompany: "DONE" as const, otherChecked: shown.other_company_checked } : {})}
              answerUnchecked={shown.answer_unchecked === true}
              owner={<CopyReviewNotes page={read} catalog={v4Catalog} />}
              catalog={v4Catalog}
              publicCatalog={publicCatalog}
              homeCatalog={homeCatalog}
              locale={locale}
            />
            <AiNotice catalog={{ ...homeCatalog, ...chromeCatalog }} />
          </div>
          <PublicDebateOverview debate={shown} catalog={publicCatalog} storyCatalog={storyCatalog} storyLocale={storyLocale} locale={locale}
            lane={laneConfig} beforeMap={<V4DebateUnderAnswer owner={mark} />} onDetails={() => undefined} onRead={() => undefined} />
        </div>
      </div>
    </PrivateCopyProvider>
  );
}

/**
 * What a team review did to the open copy, in two quiet lines: that the public debate changed after the person's digs were made
 * (`changed_by_review`), then how many of their digs are hidden with what they changed (`hidden_by_review`).
 */
function CopyReviewNotes({ page, catalog }: Readonly<{ page: PrivateCopyPage; catalog: MessageCatalog }>) {
  if (page.page_state !== "OPEN") return null;
  return (
    <>
      {page.changed_by_review === true
        ? <p className="sm t2" data-private-copy-changed-by-review="">{t(catalog, "v4.privateCopy.changedByReview")}</p> : null}
      {(page.hidden_by_review ?? 0) > 0 ? (
        <p className="sm t2" data-private-copy-hidden-by-review="">{t(catalog, "v4.privateCopy.hiddenByReview", { count: page.hidden_by_review! })}</p>
      ) : null}
    </>
  );
}

/**
 * The copy's own lines: its one mark, "Private copy · only you see this", with its Delete beside it; under it, on the open copy, when the
 * public debate it was made from was read and the way back to that debate; one plain line while a dig on it is still being written, one
 * counting the digs that did not finish (each says so where it was dug), and one for the digs that could not join it, which its Delete
 * removes too; what a team review did to it; and, after a Try again that found its dig hidden by a review, that sentence, since the dig
 * itself is no longer drawn. `underAnswer`: right after the open copy's answer, where the mark and the review's lines are the head's.
 */
function CopyMark({ page, underAnswer, publicRef, catalog, locale, client, onDeleted, onRefused, deletable, retriedHidden }: Readonly<{
  page: PrivateCopyPage; underAnswer: boolean; publicRef: string; catalog: MessageCatalog; locale: string; client: Client; onDeleted: (state: "DELETED" | "DELETING") => void;
  /** False while the public debate is under a team review: no Delete is drawn. */
  deletable: boolean;
  /** A Try again on this page answered that its dig is hidden by a review. */
  retriedHidden: boolean;
  /** Any refusal of the Delete (a dig still running, a review begun, nothing to delete): the copy is read again. */
  onRefused: (answer: Exclude<CopyDeleted, "DELETED" | "DELETING">) => void;
}>) {
  const asOf = page.copy?.as_of;
  const zone = useViewerZone();
  const running = page.page_state !== "TAKEN_DOWN" && runningIn(page);
  const unfinished = page.page_state === "OPEN" ? unfinishedDigs(page) : 0;
  return (
    <div className="stack g8" data-private-copy-mark-row="">
      <div className="row g12">
        {underAnswer ? null : <p className="row g8 sm b" data-private-copy-mark=""><Tile icon="lock" size="sm" /><span>{t(catalog, "v4.privateCopy.mark")}</span></p>}
        {deletable ? (
          <V4PrivateCopyDelete publicRef={publicRef} deleteTarget={page.delete_target} digRunning={running} catalog={catalog} client={client} onDeleted={onDeleted}
            onRefused={onRefused} />
        ) : null}
      </div>
      {page.page_state !== "OPEN" ? null : (
        <p className="sm t2 row g8" data-private-copy-as-of-row="">
          {asOf === undefined ? null : (
            <span data-private-copy-as-of="">{t(catalog, "v4.privateCopy.asOf", { date: formatDate(locale, asOf, { day: "numeric", month: "long", year: "numeric", timeZone: zone }) })}</span>
          )}
          <Link className="link" href={`/public/debate/${encodeURIComponent(publicRef)}`} data-private-copy-back="">{t(catalog, "v4.privateCopy.toPublic")}</Link>
        </p>
      )}
      {running && page.page_state === "OPEN" ? <p className="sm t2" data-private-copy-running="">{t(catalog, "v4.privateCopy.running")}</p> : null}
      {underAnswer ? null : <CopyReviewNotes page={page} catalog={catalog} />}
      {retriedHidden ? <p className="sm t2" role="status" data-private-copy-retried-hidden="">{t(catalog, "v4.privateCopy.retried.HIDDEN_BY_REVIEW")}</p> : null}
      {unfinished === 0 ? null : <p className="sm t2" data-private-copy-unfinished="">{t(catalog, "v4.privateCopy.unfinished", { count: unfinished })}</p>}
      {page.strays.length === 0 ? null : (
        <p className="sm t2" data-private-copy-strays="">{t(catalog, "v4.privateCopy.strays", { count: page.strays.length })}</p>
      )}
    </div>
  );
}

const NOTE_MARKS = {
  "could-not-load": { icon: "warn", kind: "bad" },
  "signed-out": { icon: "user", kind: "tell" },
  none: { icon: "lock", kind: "tell" },
  deleted: { icon: "trash", kind: "tell" }
} as const;

/** A copy that cannot be shown is one plain sentence on the page, with what the person can do. `focus`: its heading takes focus when shown. */
function Note({ kind, line, acts, focus = false }: Readonly<{ kind: keyof typeof NOTE_MARKS; line: string; acts: ReactNode; focus?: boolean }>) {
  const mark = NOTE_MARKS[kind];
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const heading = place.current?.querySelector<HTMLElement>("h1") ?? null;
    if (heading === null) return;
    heading.setAttribute("tabindex", "-1");
    heading.focus();
  }, [focus]);
  return (
    <div className="main narrow">
      <meta name="robots" content="noindex" />
      <div ref={place} className="pd-msg" data-private-copy-note={kind} id="page-content" tabIndex={-1}>
        <Says icon={mark.icon} kind={mark.kind} tag="h1" title={<span role="status">{line}</span>} acts={acts} />
      </div>
    </div>
  );
}
