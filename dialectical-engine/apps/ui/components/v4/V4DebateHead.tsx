"use client";

import type { OtherCompanyChecked } from "@debateai/contract";
import type { ReactNode, RefObject } from "react";
import { cx, Tile, VoteArrow } from "@/components/ui/kit";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { shortVoteCount } from "@/lib/upvoteWords";
import { companyHeadKey, companyLineKey, companyStateOf } from "@/lib/v4/oneCompany";
import { publicPageHref } from "@/lib/v4/publicState";
import { V4TitleHead } from "./V4TitleFade";
import { V4PublicFlag } from "./V4PublicFlag";
import { V4CopyLink } from "./V4PublicMark";

/*
 * The top of a debate's page, one component for both of its addresses: the owner's (`/debates/<run id>`) and the public one
 * (`/public/debate/<public ref>`), and for the owner's page while the debate still runs. The same debate shows the same head at both
 * addresses, in this order: the four steps (only while a debate runs); the question as the page's title; who asked it and when (with the
 * upvote count on a public debate); the owner's own lines (the Public / Private mark, what the question used), shown to
 * the owner only; the line that part of it was changed after review; the line that only AIs from one company take part, when they do; the
 * totals line; the report's one button. "Copy link" and "Report a
 * problem" stand at the end side on a public debate, for everyone. Each page hands the head what it reads from its own source; the head
 * only draws it, so nothing here reads the network.
 */

/**
 * Who asked the question and when. PUBLISHED: a public debate's byline. PUBLIC: a public debate whose public copy could not be read (the
 * owner's address says it is public, with what it knows). ASKED: the owner's line for a debate that is not public. HOLD: the line's room,
 * kept empty while the reads that decide it have not answered, so nothing under the head moves when it comes.
 */
export type V4HeadByline =
  | Readonly<{ kind: "PUBLISHED"; author: string; at: string }>
  | Readonly<{ kind: "PUBLIC" }>
  | Readonly<{ kind: "ASKED"; at: string }>
  | Readonly<{ kind: "HOLD" }>;

export type V4DebateHeadProps = Readonly<{
  /** The question as the page's title says it (and the tab's title reads it). */
  question: string;
  /** The question as drawn, when it differs from the title's words (a running debate draws it as it was sent); said by nobody. */
  shownQuestion?: string;
  /** The language the question is written in (a BCP 47 tag); absent: the page's own. */
  lang?: string;
  /** The title, for a page that moves focus to it. */
  titleRef?: RefObject<HTMLHeadingElement | null>;
  /** The four steps, while a debate is asked and runs; nothing once it has finished. */
  steps?: ReactNode;
  byline: V4HeadByline | null;
  /** A public debate's upvote count; absent: no count (a debate that is not public, or a read that did not carry it). */
  votes?: number;
  /** A public debate a review changed in part. */
  changedAfterReview?: boolean;
  /** A public debate whose owner published a version without some of its details. */
  detailsTakenOut?: boolean;
  /**
   * Only AIs from one company take part in this debate (the run read's or the public read's `one_company`), so no AI from another company
   * checks it: said while it runs (RUNNING) and once it has finished (DONE), where the changed-after-review line stands. Absent: no line.
   */
  oneCompany?: "RUNNING" | "DONE";
  /** With `oneCompany`: what AIs of another company checked in it since (the same read's `other_company_checked`), which the line then says. */
  otherChecked?: OtherCompanyChecked | undefined;
  /** No AI could check its answer: the finished debate's one-company line follows that. */
  answerUnchecked?: boolean;
  /** The owner's own lines, under the byline; null for everyone else, and when the owner has none to show. */
  owner?: ReactNode;
  /** The totals line (V4Totals, fed from the page's own read). */
  totals?: ReactNode;
  /** The report's one button, in whichever of its states the page's own read says. */
  report?: ReactNode;
  /** The end side on a public debate: "Copy link" and "Report a problem". Null on one that is not public. */
  acts?: ReactNode;
  className?: string;
  /** The V4 catalogue, the `public` one (the byline's words) and the `home` one (the upvote count's spoken words). */
  catalog: MessageCatalog;
  publicCatalog: MessageCatalog;
  homeCatalog: MessageCatalog;
  locale: string;
}>;

function bylineText(byline: V4HeadByline, props: V4DebateHeadProps): string {
  if (byline.kind === "HOLD") return " ";
  if (byline.kind === "PUBLIC") return t(props.catalog, "v4.head.publicByYou");
  const date = formatDate(props.locale, byline.at, { dateStyle: "long" });
  return byline.kind === "PUBLISHED"
    ? t(props.publicCatalog, "public.header.byline", { author: byline.author, date })
    : t(props.catalog, "v4.head.askedByYou", { date });
}

export function V4DebateHead(props: V4DebateHeadProps) {
  const { byline, votes, acts, owner } = props;
  const held = byline?.kind === "HOLD";
  return (
    <header className={cx("pd-head v4DebateHead", props.className)} data-debate-head="">
      <div className="stack g12">
        {props.steps ?? null}
        {/* The title keeps to three lines, the last fading out when the question runs longer, and opens where it stands (V4TitleHead). */}
        <V4TitleHead text={props.shownQuestion ?? props.question} said={props.question}
          opens={{ all: t(props.catalog, "v4.paths.lineAll"), less: t(props.catalog, "v4.paths.lineLess") }}
          heading={{ ref: props.titleRef, tabIndex: -1, className: "h-page pd-title", lang: props.lang, dir: "auto", "data-debate-title": "" }} />
        {byline === null && votes === undefined ? null : (
          <div className={cx("pd-by", held && "v4HeadHeld")} aria-hidden={held ? "true" : undefined} data-debate-byline-row=""
            {...(held ? { "data-debate-byline-held": "" } : {})}>
            {byline === null ? null : (
              <div className="pd-byW">
                <Tile icon={byline.kind === "ASKED" ? "user" : "globe"} kind="pair" size="sm" />
                <p className="sm t2" {...(held ? {} : { "data-public-byline": "" })}>{bylineText(byline, props)}</p>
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
        {owner === undefined || owner === null ? null : <div className="stack g8" data-debate-owner="">{owner}</div>}
        {props.changedAfterReview === true ? <p className="sm mut" data-public-changed="">{t(props.catalog, "v4.public.changedAfterReview")}</p> : null}
        {props.detailsTakenOut === true ? <p className="sm mut" data-public-details-out="">{t(props.catalog, "v4.cleaned.detailsTakenOut")}</p> : null}
        {props.oneCompany === undefined ? null : (
          <V4OneCompanyLine when={props.oneCompany} otherChecked={props.otherChecked} unchecked={props.answerUnchecked === true} catalog={props.catalog} />
        )}
        {props.totals ?? null}
        {props.report === undefined || props.report === null ? null : <div className="v4HeadReport" data-debate-report="">{props.report}</div>}
      </div>
      {acts === undefined || acts === null ? null : <div className="pd-acts" data-public-acts="">{acts}</div>}
    </header>
  );
}

/**
 * The line that only AIs from one company take part (RUNNING) or took part (DONE) in this debate, or, once AIs of another company checked
 * something in it (`otherChecked`), that they joined in. `unchecked`: no AI could check its answer.
 */
export function V4OneCompanyLine({ when, otherChecked, unchecked = false, catalog }: Readonly<{ when: "RUNNING" | "DONE";
  otherChecked?: OtherCompanyChecked | undefined; unchecked?: boolean; catalog: MessageCatalog }>) {
  const state = companyStateOf(true, otherChecked);
  const key = when === "RUNNING" ? companyLineKey(state, "HEAD_RUNNING") : companyHeadKey(state, "HEAD_DONE", unchecked);
  return key === null ? null : <p className="sm t2" data-one-company={when}>{t(catalog, key)}</p>;
}

/**
 * The head's end side on a public debate, the same at both addresses and for every reader: "Copy link" (the public page's own address) and
 * "Report a problem". `held`: the debate may be public but its read has not answered; the place is kept, drawn empty, so nothing moves.
 */
export function V4PublicHeadActs({ publicRef, held = false, catalog }: Readonly<{ publicRef: string | null; held?: boolean; catalog: MessageCatalog }>) {
  if (held || publicRef === null) {
    return (
      <span className="v4HeadHeld row g8" aria-hidden="true" data-public-acts-held="">
        <span className="btn out sm">{t(catalog, "v4.publicMark.copyLink")}</span>
        <span className="btn quiet sm">{t(catalog, "v4.public.report")}</span>
      </span>
    );
  }
  return (
    <>
      <V4CopyLink href={publicPageHref(publicRef)} catalog={catalog} className="btn out sm" icon lineClassName="sm t2 pd-copied" />
      <V4PublicFlag publicRef={publicRef} catalog={catalog} placement="top" />
    </>
  );
}
