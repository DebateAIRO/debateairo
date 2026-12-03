"use client";

import type { ReactNode, RefObject } from "react";
import { cx, Tile, VoteArrow } from "@/components/ui/kit";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { shortVoteCount } from "@/lib/upvoteWords";

/*
 * The top of a debate's page, one component for both of its addresses: the owner's (`/v4/debate/<run id>`) and the public one
 * (`/public/debate/<public ref>`). The same debate shows the same head at both, in this order: the question as the page's title; who asked it
 * and when (with the upvote count on a public debate); the owner's own lines (the Public / Private mark with "Copy link", and what the question
 * used), shown to the owner only; the line that part of it was changed after review; the totals line; the report's one button. "Report a
 * problem" stands at the end side on a public debate, for everyone. Each page hands the head what it reads from its own source; the head only
 * draws it, so nothing here reads the network.
 */

/** Who asked the question and when: a public debate's byline, or the owner's own line for a debate that is not public. */
export type V4HeadByline =
  | Readonly<{ kind: "PUBLISHED"; author: string; at: string }>
  | Readonly<{ kind: "ASKED"; at: string }>;

export type V4DebateHeadProps = Readonly<{
  question: string;
  /** The language the question is written in (a BCP 47 tag); absent: the page's own. */
  lang?: string;
  /** The title, for a page that moves focus to it. */
  titleRef?: RefObject<HTMLHeadingElement | null>;
  byline: V4HeadByline | null;
  /** A public debate's upvote count; absent: no count (a debate that is not public, or a read that did not carry it). */
  votes?: number;
  /** A public debate a review changed in part. */
  changedAfterReview?: boolean;
  /** The owner's own lines, under the byline; null for everyone else. */
  owner?: ReactNode;
  /** The totals line (V4Totals, fed from the page's own read). */
  totals: ReactNode;
  /** The report's one button, in whichever of its states the page's own read says. */
  report: ReactNode;
  /** "Report a problem", on a public debate; null on one that is not public. */
  flag?: ReactNode;
  className?: string;
  /** The V4 catalogue, the `public` one (the byline's words) and the `home` one (the upvote count's spoken words). */
  catalog: MessageCatalog;
  publicCatalog: MessageCatalog;
  homeCatalog: MessageCatalog;
  locale: string;
}>;

function bylineText(byline: V4HeadByline, props: V4DebateHeadProps): string {
  const date = formatDate(props.locale, byline.at, { dateStyle: "long" });
  return byline.kind === "PUBLISHED"
    ? t(props.publicCatalog, "public.header.byline", { author: byline.author, date })
    : t(props.catalog, "v4.head.askedByYou", { date });
}

export function V4DebateHead(props: V4DebateHeadProps) {
  const { byline, votes, flag } = props;
  return (
    <header className={cx("pd-head v4DebateHead", props.className)} data-debate-head="">
      <div className="stack g12">
        <h1 ref={props.titleRef} tabIndex={-1} className="h-page pd-title" lang={props.lang} dir="auto" data-debate-title="">{props.question}</h1>
        {byline === null && votes === undefined ? null : (
          <div className="pd-by" data-debate-byline-row="">
            {byline === null ? null : (
              <div className="pd-byW">
                <Tile icon={byline.kind === "PUBLISHED" ? "globe" : "user"} kind="pair" size="sm" />
                <p className="sm t2" data-public-byline="">{bylineText(byline, props)}</p>
              </div>
            )}
            {votes === undefined ? null : (
              <span className="tag" data-public-votes="">
                <span className="voteMark">
                  <VoteArrow />
                  <span aria-hidden="true">{shortVoteCount(props.locale, votes)}</span>
                  <span className="sr">{t(props.homeCatalog, "home.landing.topVotes", { count: votes })}</span>
                </span>
              </span>
            )}
          </div>
        )}
        {props.owner === undefined || props.owner === null ? null : <div className="stack g8" data-debate-owner="">{props.owner}</div>}
        {props.changedAfterReview === true ? <p className="sm mut" data-public-changed="">{t(props.catalog, "v4.public.changedAfterReview")}</p> : null}
        {props.totals}
        <div className="v4HeadReport" data-debate-report="">{props.report}</div>
      </div>
      {flag === undefined || flag === null ? null : <div className="pd-acts" data-public-acts="">{flag}</div>}
    </header>
  );
}
