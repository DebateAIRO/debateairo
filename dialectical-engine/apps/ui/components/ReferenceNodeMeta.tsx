"use client";

import type { MouseEvent } from "react";
import type { ContractNode } from "@/lib/v3/adapter";
import type { DebateNode } from "@/lib/types";
import { ModelMetaLine } from "@/components/ModelPresentation";
import { PositionTitle, usePositionTitle } from "@/components/PositionTitle";
import { useDebateTextLang } from "@/components/debateTextLang";
import { I, State, TrustWord, cx } from "@/components/ui/kit";
import { v3NodeScoreState, v3ScorePresentation, wayOfKnowingLabel } from "@/lib/v3/adapter";
import { outlineLevel, renderStateOf, roleLabel, roleOf } from "@/lib/debatePresentation";
import { scrutinyStatus as scrutinyStatuses } from "@/lib/scrutiny";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import miscEnglish from "@/messages/en/misc.json";
import composeEnglish from "@/messages/en/compose.json";
import debateChromeEnglish from "@/messages/en/debateChrome.json";

/*
 * The point as the classic debate draws it (build/app/screens/15-classic.js `box`, `done`, `wait`, `rootBox`): the
 * Tree and the Thread show the same card, so it lives here once. A finished point is a living card (.card.tight.cl-pt):
 * its side, who made it, the claim (the card's own button: a press anywhere on the card opens the point), the second
 * opinion, and Challenge and Details above that press. No numbers about the debate are shown. The question and a slot
 * still waiting are still boxes (.cl-pt alone); the point being written shows its caret and its running mark.
 */

export function ReferenceAuthorPill({
  node,
  className = "sm mut",
  miscCatalog = miscEnglish,
  composeCatalog = composeEnglish
}: {
  node: DebateNode;
  className?: string;
  /** The interface locale's `misc` catalogue, for the model identity line. */
  miscCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue, for the model family name. */
  composeCatalog?: MessageCatalog;
}) {
  const generation = node.active_generation;
  if (!generation && node.maker === undefined) return null;
  return (
    <ModelMetaLine
      modelId={generation?.model_id ?? null}
      maker={node.maker}
      className={className}
      catalog={miscCatalog}
      composeCatalog={composeCatalog}
    />
  );
}

/**
 * V3's recorded numbers for a point. The classic page no longer shows them (no numbers about a debate on any screen);
 * kept for a caller that still asks, until none does.
 */
export function ReferenceScoreBadges({
  node,
  v3Node,
  onOpenNode,
  condensed = false,
  composeCatalog = composeEnglish
}: {
  node: DebateNode;
  v3Node?: ContractNode;
  onOpenNode: (nodeId: string) => void;
  condensed?: boolean;
  /** The interface locale's `compose` catalogue, for V3's score copy. */
  composeCatalog?: MessageCatalog;
}) {
  const { catalog } = useChromeI18n();
  if (!v3Node) return null;
  const presentation = v3ScorePresentation(v3NodeScoreState(node, new Map([[node.id, v3Node]])), composeCatalog);
  if (presentation.status === "ABSENT") {
    return (
      <span className="tag" title={presentation.badge.title}>
        {presentation.badge.pillText}
      </span>
    );
  }
  const name = `${presentation.badges.map((badge) => badge.pillText).join(" ")}, ${t(catalog, "debateViews.openRecordedScores", { claim: node.claim })}`;
  return (
    <button
      type="button"
      className="cl-a"
      data-ai-generated="true"
      aria-label={name}
      onClick={(event) => {
        event.stopPropagation();
        onOpenNode(node.id);
      }}
    >
      {presentation.badges.map((badge) => (
        <span key={badge.id} data-v3-score={badge.id} title={badge.title}>
          {condensed ? badge.pillText.replace(/^(BASE|FINAL)\s+/, "") : badge.pillText}
        </span>
      ))}
    </button>
  );
}

type ReviewOutcome = "agreed" | "disputed" | "unassessed" | "absent";

function reviewOutcomeOf(review: ContractNode["review"] | null | undefined): ReviewOutcome {
  return review?.outcome === "agree"
    ? "agreed"
    : review?.outcome === "dispute"
      ? "disputed"
      : review?.outcome === "cannot-assess"
        ? "unassessed"
        : "absent";
}

/**
 * The second opinion, in the words of the view it sits in: the Tree says "Second opinion: agrees", the Thread and the
 * Split "Review agreed by:"; then the model that checked. With no completed review, "No second opinion yet" and no
 * model. `data-node-review` keeps the engine's outcome and `data-review` the plain state, for tests and scripts.
 */
export function SecondOpinion({
  review,
  wording,
  miscCatalog = miscEnglish,
  composeCatalog = composeEnglish
}: {
  review: ContractNode["review"] | null | undefined;
  wording: "tree" | "thread";
  miscCatalog?: MessageCatalog;
  composeCatalog?: MessageCatalog;
}) {
  const { catalog } = useChromeI18n();
  const outcome = reviewOutcomeOf(review);
  const label = outcome === "absent"
    ? t(catalog, "debateViews.noSecondOpinionYet")
    : wording === "tree"
      ? t(catalog, outcome === "agreed" ? "debateViews.secondOpinionAgrees" : outcome === "disputed" ? "debateViews.secondOpinionDisagrees" : "debateViews.secondOpinionUnsure")
      : t(catalog, outcome === "agreed" ? "debateViews.reviewAgreedByLead" : outcome === "disputed" ? "debateViews.reviewDisputedByLead" : "debateViews.reviewCouldNotAssessLead");
  return (
    <span className="sm t2" data-node-review={review?.outcome ?? "absent"} data-review={outcome} data-ai-generated={review ? "true" : undefined}>
      {label}
      {review ? (
        <>
          {" "}
          <ModelMetaLine
            modelId={review.reviewer_lineage.model_id}
            maker={review.reviewer_lineage.maker}
            className="mut nowrap"
            catalog={miscCatalog}
            composeCatalog={composeCatalog}
          />
        </>
      ) : null}
    </span>
  );
}

/**
 * The Thread's and the Split's review line ("Review agreed by:" and the model). Nothing without a review, unless
 * `sayAbsent` asks for the design's "No second opinion yet".
 */
export function ReferenceReviewLine({
  review,
  sayAbsent = false,
  miscCatalog = miscEnglish,
  composeCatalog = composeEnglish
}: {
  review?: ContractNode["review"];
  sayAbsent?: boolean;
  /** The interface locale's `misc` catalogue, for the reviewer's identity line. */
  miscCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue, for the reviewer's model family name. */
  composeCatalog?: MessageCatalog;
}) {
  if (!review && !sayAbsent) return null;
  return <SecondOpinion review={review} wording="thread" miscCatalog={miscCatalog} composeCatalog={composeCatalog} />;
}

/* ---------- the point card ---------- */

/** A path the engine set aside: kept, shown only when the reader asks (Tree) and drawn dashed. */
export function isSetAsidePath(node: DebateNode): boolean {
  const pathStatus = node.path_status?.trim().toLowerCase();
  const stoppingStatus = node.stopping_status?.trim().toLowerCase();
  return pathStatus === "abandoned" || stoppingStatus === "abandon" || stoppingStatus === "abandoned";
}

/** The side word the card shows and the heading names: For, Against, or the branch's own label. */
export function pointStanceLabel(node: DebateNode, catalog: MessageCatalog, debateChromeCatalog: MessageCatalog): string {
  const role = roleOf(node);
  if (role === "root") return t(catalog, "debateViews.rootClaim");
  if (role === "pro") return t(catalog, "debateViews.sideFor");
  if (role === "con") return t(catalog, "debateViews.sideAgainst");
  return roleLabel(node, debateChromeCatalog);
}

/**
 * The way a point is known, as a tag, where it is not plain reasoning ("Looked up", "Ran"); a branch of its own kind
 * (a shared crux, an older debate's lens) says its name the same way.
 */
function wayTagOf(node: DebateNode, v3Node: ContractNode | undefined, composeCatalog: MessageCatalog, debateChromeCatalog: MessageCatalog): string | null {
  const way = v3Node?.way_of_knowing;
  if (way === "LOOKED_UP" || way === "RAN") return wayOfKnowingLabel(way, composeCatalog);
  if (roleOf(node) === "pov" && node.node_type !== "CLAIM") return roleLabel(node, debateChromeCatalog);
  return null;
}

/** The point is still running somewhere in this tree: the tray then carries the travelling thread. */
export function treeIsRunning(root: DebateNode): boolean {
  const status = (root.status ?? "").trim().toLowerCase();
  if (status === "generating" || status === "running") return true;
  const walk = (node: DebateNode): boolean => {
    const state = renderStateOf(node);
    return state === "pending" || state === "streaming" || (node.children ?? []).some(walk);
  };
  return (root.children ?? []).some(walk);
}

const WAIT_WIDTHS = ["78%", "64%", "86%", "70%"];

export type PointCardProps = {
  node: DebateNode;
  /** Depth under the question: 1 is an opening position. Sets the outline level of the card's heading. */
  depth: number;
  /** Which view draws it: the ids of its buttons and the wording of the second opinion follow it. */
  view: "canvas" | "thread";
  v3Node?: ContractNode;
  /** The served graph is in hand (a Map, even empty): a finished point then says what its second opinion was. */
  hasV3: boolean;
  scrutinyStatus?: string;
  /** The story says this position fell: it carries the trust word "Didn't hold". */
  fell?: boolean;
  /** Its detail drawer is open. */
  open?: boolean;
  /** Its Challenge popover is open: the card holds still above its neighbours. */
  held?: boolean;
  /** The debate is still running: a finished point rises once as it arrives. */
  arriving?: boolean;
  /** A slot still waiting: which of the design's bar widths it takes. */
  index?: number;
  expanded?: boolean;
  onOpenNode: (nodeId: string) => void;
  onChallengeNode?: (node: DebateNode, anchor: HTMLElement) => void;
  onToggleExpand?: (nodeId: string) => void;
  onProseSelect?: (node: DebateNode, event: MouseEvent) => void;
  miscCatalog?: MessageCatalog;
  debateChromeCatalog?: MessageCatalog;
  composeCatalog?: MessageCatalog;
};

export function PointCard({
  node,
  depth,
  view,
  v3Node,
  hasV3,
  scrutinyStatus,
  fell = false,
  open = false,
  held = false,
  arriving = false,
  index = 0,
  expanded = false,
  onOpenNode,
  onChallengeNode,
  onToggleExpand,
  onProseSelect,
  miscCatalog = miscEnglish,
  debateChromeCatalog = debateChromeEnglish,
  composeCatalog = composeEnglish
}: PointCardProps) {
  const { catalog } = useChromeI18n();
  const textLang = useDebateTextLang();
  const title = usePositionTitle(node.id);
  const role = roleOf(node);
  const state = renderStateOf(node);
  const stance = role === "pov" ? "reasoning" : role;
  const position = depth <= 1;
  const stanceLabel = pointStanceLabel(node, catalog, debateChromeCatalog);
  const setAside = isSetAsidePath(node);
  const scrutiny = scrutinyStatus ? scrutinyStatuses(composeCatalog)[scrutinyStatus] ?? null : null;
  const generation = node.active_generation;
  const level = outlineLevel(depth);
  const headingId = `${view}-arg-${node.id}`;
  const detailsId = `${view}-details-${node.id}`;
  const challengeId = `${view}-challenge-${node.id}`;
  const heading = node.claim ? `${stanceLabel}: ${node.claim}` : stanceLabel;
  const common = {
    "data-node-id": node.id,
    "data-node-state": state,
    "data-stance": stance,
    "data-set-aside": setAside ? "true" : undefined
  } as const;
  // The design's heading is an h3; the outline level under the question (h2) is kept for a screen reader.
  const ariaLevel = level === 3 ? undefined : level;

  // A slot still waiting: a still box with two grey bars; a screen reader hears its place and "Loading…".
  if (state === "pending") {
    return (
      <div className="cl-pt" {...common}>
        <div className="srOnly" role="heading" aria-level={level} id={headingId} {...textLang}>{heading}</div>
        <span className="srOnly">{t(debateChromeCatalog, "debateChrome.loading")}</span>
        <span className="sk" aria-hidden="true" style={{ display: "block", height: 12, width: "36%" }} />
        <span className="sk" aria-hidden="true" style={{ display: "block", height: 12, width: WAIT_WIDTHS[index % WAIT_WIDTHS.length] }} />
      </div>
    );
  }

  const top = (
    <div className="cl-ptTop">
      {role === "pro" || role === "con" ? <span className={`stance ${role}`}>{stanceLabel}</span> : null}
      {title !== undefined ? (
        <PositionTitle nodeId={node.id} />
      ) : (
        <ReferenceAuthorPill node={node} className="sm mut" miscCatalog={miscCatalog} composeCatalog={composeCatalog} />
      )}
      {wayTag(node, v3Node, composeCatalog, debateChromeCatalog)}
      {fell ? <TrustWord kind="failed">{t(catalog, "debateViews.didntHold")}</TrustWord> : null}
      {setAside && state !== "failed" ? <span className="tag">{t(catalog, "debateViews.setAside")}</span> : null}
      {state === "abandoned" ? <span className="tag">{t(catalog, "debateViews.stoppedPath")}</span> : null}
      {state === "failed" ? <span className="tag">{t(catalog, "debateViews.failedBranch")}</span> : null}
      {scrutiny ? <span className="tag ink" data-scrutiny={scrutinyStatus}>{scrutiny.label}</span> : null}
    </div>
  );

  // The point being written: a still box, its words arriving with the caret and its running mark.
  if (state === "streaming") {
    return (
      <article className="cl-pt" {...common} data-ai-generated="true">
        {top}
        <p
          className={position ? "q" : "cl-claim"}
          role="heading"
          aria-level={level}
          id={headingId}
          aria-label={heading}
          {...textLang}
          data-challenge-prose={generation?.argument ? node.id : undefined}
          onMouseUp={generation?.argument ? (event) => onProseSelect?.(node, event) : undefined}
        >
          {generation?.argument || node.claim}
          <span className="cl-cur" aria-hidden="true" />
        </p>
        <State kind="run">{t(catalog, "debateViews.generating")}</State>
      </article>
    );
  }

  // Nothing strong was found for this side: a dashed box that says so, with who looked.
  if (state === "empty") {
    return (
      <div className="cl-pt aside" {...common} data-ai-generated="true">
        <div className="srOnly" role="heading" aria-level={level} id={headingId} {...textLang}>{heading}</div>
        <div className="cl-ptTop">
          {role === "pro" || role === "con" ? <span className={`stance ${role}`}>{stanceLabel}</span> : null}
          {generation || node.maker !== undefined ? (
            <ModelMetaLine modelId={generation?.model_id ?? null} maker={node.maker} className="sm mut" catalog={miscCatalog} composeCatalog={composeCatalog} />
          ) : null}
          {generation ? <span className="sm mut">{t(catalog, "debateViews.conceded")}</span> : null}
        </div>
        <p className="cl-claim">{t(catalog, "debateViews.noStrongArgument")}</p>
      </div>
    );
  }

  const stopped = state === "abandoned" || state === "failed";
  const asideLine = state === "failed"
    ? t(catalog, "debateViews.generationFailedContinued")
    : setAside
      ? node.stopping_reason_human?.trim() || null
      : null;
  const claimText = node.claim || (state === "failed" ? t(catalog, "debateViews.generationFailed") : state === "abandoned" ? t(catalog, "debateViews.abandonedArgument") : "");
  const prose = view === "thread" && !stopped ? generation?.argument?.trim() || null : null;

  return (
    <article
      className={cx("card tight cl-pt", (setAside || stopped) && "aside", (open || held || scrutinyStatus === "working") && "on", held && "cl-held", arriving && "cl-in")}
      {...common}
      data-ai-generated="true"
    >
      {top}
      <h3
        className={position ? "q" : "cl-claim"}
        id={headingId}
        aria-level={ariaLevel}
        aria-label={heading}
        {...(node.claim ? textLang : {})}
      >
        <button type="button" className="cardLink" onClick={() => onOpenNode(node.id)}>{claimText}</button>
      </h3>
      {asideLine ? <p className="sm mut" {...(state === "failed" ? {} : textLang)}>{asideLine}</p> : null}
      {prose && expanded ? (
        <p className="t2 cl-prose" {...textLang} data-challenge-prose={node.id} onMouseUp={(event) => onProseSelect?.(node, event)}>
          {prose}
        </p>
      ) : null}
      <div className="cl-ptFoot">
        {stopped ? <span /> : hasV3 || view === "thread" ? (
          <SecondOpinion review={v3Node?.review} wording={view === "thread" ? "thread" : "tree"} miscCatalog={miscCatalog} composeCatalog={composeCatalog} />
        ) : <span />}
        <span className="cl-acts">
          {prose ? (
            <button
              type="button"
              className="cl-a"
              aria-expanded={expanded}
              onClick={(event) => {
                event.stopPropagation();
                onToggleExpand?.(node.id);
              }}
            >
              {t(catalog, expanded ? "debateViews.showLess" : "debateViews.read")}
            </button>
          ) : null}
          {onChallengeNode && !stopped ? (
            <button
              type="button"
              className={cx("cl-a", held && "on")}
              id={challengeId}
              aria-labelledby={`${challengeId} ${headingId}`}
              aria-expanded={held ? true : undefined}
              onClick={(event) => {
                event.stopPropagation();
                onChallengeNode(node, event.currentTarget);
              }}
            >
              {t(catalog, "debateViews.challenge")}
            </button>
          ) : null}
          <button
            type="button"
            className="cl-a go"
            id={detailsId}
            aria-label={t(catalog, "debateViews.details")}
            aria-labelledby={`${detailsId} ${headingId}`}
            onClick={(event) => {
              event.stopPropagation();
              onOpenNode(node.id);
            }}
          >
            {t(catalog, "debateViews.details")}
            <I.right />
          </button>
        </span>
      </div>
    </article>
  );
}

function wayTag(node: DebateNode, v3Node: ContractNode | undefined, composeCatalog: MessageCatalog, debateChromeCatalog: MessageCatalog) {
  const word = wayTagOf(node, v3Node, composeCatalog, debateChromeCatalog);
  return word === null ? null : <span className="tag">{word}</span>;
}

/** The question at the root of the Tree and the Thread: a still box, never a card. */
export function RootPoint({ root, note }: { root: DebateNode; note?: string }) {
  const { catalog } = useChromeI18n();
  const textLang = useDebateTextLang();
  return (
    <div className="cl-pt" data-node-id={root.id} data-node-state="root" data-stance="root">
      <span className="sm mut">{t(catalog, "debateViews.rootClaim")}</span>
      <p className="q" role="heading" aria-level={2} {...textLang}>{root.claim}</p>
      {note ? <p className="sm mut">{note}</p> : null}
    </div>
  );
}
