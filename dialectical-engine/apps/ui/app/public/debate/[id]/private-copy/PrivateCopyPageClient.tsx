"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ContractClient, PrivateCopyPage } from "@debateai/contract";
import { AiNotice } from "@/components/AiNotice";
import { PublicDebateOverview } from "@/components/PublicDebateOverview";
import { SupportWidget } from "@/components/support/SupportWidget";
import { Says, Tile } from "@/components/ui/kit";
import { V4DebateHead } from "@/components/v4/V4DebateHead";
import type { V4PublicLaneConfig } from "@/components/v4/V4PublicLane";
import { V4PrivateCopyDelete } from "@/components/v4/V4PrivateCopyDelete";
import { signInHrefs, usePublicSignedIn, V4PublicSessionProvider } from "@/components/v4/V4PublicSession";
import { contractClient } from "@/lib/contractClient";
import type { LocaleCode } from "@/lib/i18n/locales";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import {
  PrivateCopyProvider, privateCopyHref, readPrivateCopyDebate, readPrivateCopyPage, retryPrivateCopyDig, runOfDigRefIn, type PrivateCopyDebateRead,
  type PrivateCopyLane, type PrivateCopyRead
} from "@/lib/v4/privateCopy";

/*
 * A person's private copy of a public debate: the same view as the public debate, with their private digs' changes in place and their digs
 * where digs show, marked once at the top, "Private copy · only you see this", with its one Delete beside the mark (the place for Make public
 * is beside it too, once that exists). Every dig started on it is private. While the public debate is under review the copy is closed: it
 * says so and shows nothing of the copy. Once the public debate was taken down it says so, shows no text, and keeps Delete.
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
  useEffect(() => {
    if (signedIn !== true || deleted !== null) return undefined;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const read = await readPrivateCopyPage(publicRef, client);
      if (!active) return;
      const open = read.kind === "READ" && read.page.page_state === "OPEN" && read.page.copy !== null;
      const next = open ? await readPrivateCopyDebate(publicRef, client) : null;
      if (!active) return;
      setPage(read);
      setDebate(next);
      // A dig still running: read again later, unless the tab is behind others (it reads again when it comes back to the front).
      if (read.kind === "READ" && runningIn(read.page)) {
        timer = setTimeout(() => { if (typeof document === "undefined" || document.visibilityState !== "hidden") again(); }, rereadMs);
      }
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
  const lane = useMemo<PrivateCopyLane | null>(() => read === null ? null : {
    publicRef,
    open: read.page_state === "OPEN" && read.copy?.state === "OPEN",
    digs: read.digs,
    runOfDigRef: runOfDigRefIn(read),
    retry: async (runId: string) => {
      const answer = await retryPrivateCopyDig(publicRef, runId, client);
      if (answer === "REOPENED") again();
      return answer;
    },
    onStarted: again
  }, [read, publicRef, client, again]);
  const title = useRef<HTMLHeadingElement>(null);
  const laneConfig: V4PublicLaneConfig = { catalog: v4Catalog, homeCatalog, newDebateCatalog, locale, crisisCountryHint };
  const toPublic = <Link className="btn out" href={`/public/debate/${encodeURIComponent(publicRef)}`} data-private-copy-to-public="">
    {t(v4Catalog, "v4.privateCopy.toPublic")}</Link>;

  if (deleted !== null) {
    return <Note kind="deleted" line={t(v4Catalog, `v4.privateCopy.delete.${deleted}`)} acts={toPublic} />;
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
    return <Note kind="none" line={t(v4Catalog, "v4.privateCopy.none")} acts={toPublic} />;
  }
  const mark = (
    <CopyMark page={read} publicRef={publicRef} catalog={v4Catalog} locale={locale} client={client} onDeleted={setDeleted} />
  );
  // Closed for a review, or the public debate taken down: one plain sentence, nothing of the copy, and its Delete.
  const closed = read.page_state === "TAKEN_DOWN" ? "v4.privateCopy.takenDown"
    : read.page_state === "UNDER_REVIEW" || read.copy?.state === "UNDER_REVIEW" || debate?.kind === "UNDER_REVIEW" ? "v4.privateCopy.underReview"
      : read.copy === null ? "v4.privateCopy.gone" : null;
  if (closed !== null || debate?.kind !== "READ") {
    return (
      <div className="main narrow" data-private-copy-page="" data-private-copy-closed={closed ?? "gone"} id="page-content" tabIndex={-1}>
        <meta name="robots" content="noindex" />
        <div className="stack g16">
          <h1 className="h-page" data-private-copy-title="">{t(v4Catalog, "v4.privateCopy.title")}</h1>
          {mark}
          <p className="t2" role="status" data-private-copy-closed-line="">{t(v4Catalog, closed ?? "v4.privateCopy.gone")}</p>
          <p>{toPublic}</p>
        </div>
      </div>
    );
  }
  const shown = debate.read.debate;
  const author = shown.author_name_gone === true ? t(v4Catalog, "v4.public.aContributor") : shown.author_pseudonym;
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
              byline={{ kind: "PUBLISHED", author, at: shown.published_at }}
              changedAfterReview={shown.changed_after_review === true}
              owner={mark}
              catalog={v4Catalog}
              publicCatalog={publicCatalog}
              homeCatalog={homeCatalog}
              locale={locale}
            />
            <AiNotice catalog={{ ...homeCatalog, ...chromeCatalog }} />
          </div>
          <PublicDebateOverview debate={shown} catalog={publicCatalog} storyCatalog={storyCatalog} storyLocale={storyLocale} locale={locale}
            lane={laneConfig} onDetails={() => undefined} onRead={() => undefined} />
        </div>
      </div>
    </PrivateCopyProvider>
  );
}

/**
 * The one mark of the copy, at the top: "Private copy · only you see this", when the public debate it was made from was read, its Delete
 * beside it (the place for Make public too, once it exists), one plain line while a dig on it is still being written, and one for the digs
 * that could not join it, which its Delete removes too.
 */
function CopyMark({ page, publicRef, catalog, locale, client, onDeleted }: Readonly<{
  page: PrivateCopyPage; publicRef: string; catalog: MessageCatalog; locale: string; client: Client; onDeleted: (state: "DELETED" | "DELETING") => void;
}>) {
  const asOf = page.copy?.as_of;
  const running = page.page_state !== "TAKEN_DOWN" && runningIn(page);
  return (
    <div className="stack g8" data-private-copy-mark-row="">
      <div className="row g12">
        <p className="row g8 sm b" data-private-copy-mark=""><Tile icon="lock" size="sm" /><span>{t(catalog, "v4.privateCopy.mark")}</span></p>
        {/* Make public goes here, beside Delete, once publishing a whole copy exists. */}
        <V4PrivateCopyDelete publicRef={publicRef} deleteTarget={page.delete_target} digRunning={running} catalog={catalog} client={client} onDeleted={onDeleted} />
      </div>
      {asOf === undefined || page.page_state !== "OPEN" ? null : (
        <p className="sm t2" data-private-copy-as-of="">
          {t(catalog, "v4.privateCopy.asOf", { date: formatDate(locale, asOf, { day: "numeric", month: "long", year: "numeric" }) })}
        </p>
      )}
      {running && page.page_state === "OPEN" ? <p className="sm t2" data-private-copy-running="">{t(catalog, "v4.privateCopy.running")}</p> : null}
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

/** A copy that cannot be shown is one plain sentence on the page, with what the person can do. */
function Note({ kind, line, acts }: Readonly<{ kind: keyof typeof NOTE_MARKS; line: string; acts: ReactNode }>) {
  const mark = NOTE_MARKS[kind];
  return (
    <div className="main narrow">
      <meta name="robots" content="noindex" />
      <div className="pd-msg" data-private-copy-note={kind} id="page-content" tabIndex={-1}>
        <Says icon={mark.icon} kind={mark.kind} tag="h1" title={<span role="status">{line}</span>} acts={acts} />
      </div>
    </div>
  );
}
