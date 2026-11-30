"use client";

import { Fragment, useContext, useEffect, useRef, type MouseEvent } from "react";
import type { ContractNode } from "@/lib/v3/adapter";
import type { DebateNode } from "@/lib/types";
import { renderStateOf, roleLabel, roleOf } from "@/lib/debatePresentation";
import { findNodePathById, partitionArgumentChildren, perspectiveChildren } from "@/lib/debateTreeUtils";
import { ReferenceAuthorPill, ReferenceReviewLine } from "@/components/ReferenceNodeMeta";
import { PositionTitlesContext } from "@/components/PositionTitle";
import { scrutinyStatus as scrutinyStatuses } from "@/lib/scrutiny";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { localeDirection } from "@/lib/i18n/questionLocale";
import { focusIsLost } from "@/lib/focusGuard";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import miscEnglish from "@/messages/en/misc.json";
import debateChromeEnglish from "@/messages/en/debateChrome.json";
import composeEnglish from "@/messages/en/compose.json";
import { useDebateTextLang } from "@/components/debateTextLang";
import { I, Note, Stance, cx } from "@/components/ui/kit";

/**
 * The Split view (design: build/app/screens/15-classic.js `split`, screen ClassicSplit). The path from the root as
 * chips, the point in focus as the chosen card, then the two sides, each argument a living card a press makes the focus.
 * No numbers about the debate are shown: the old meter (how many arguments, the balance bar, which way it leaned) and a
 * position's "{pro} for, {con} against" are gone; Regenerate, which never worked, is gone.
 */

/** A role as the reader names it: For and Against for the two sides, the branch's own word for a position. */
function localizedRoleLabel(node: DebateNode, catalog: MessageCatalog, debateChromeCatalog: MessageCatalog): string {
  const role = roleOf(node);
  if (role === "root") return t(catalog, "debateViews.rootClaim");
  if (role === "pro") return t(catalog, "debateViews.sideFor");
  if (role === "con") return t(catalog, "debateViews.sideAgainst");
  return roleLabel(node, debateChromeCatalog);
}

export type SplitCallbacks = {
  onFocus: (nodeId: string) => void;
  onOpenNode: (nodeId: string) => void;
  onChallengeNode?: (node: DebateNode, anchor: HTMLElement) => void;
  onToggleExpand: (nodeId: string) => void;
  onProseSelect?: (node: DebateNode, event: MouseEvent) => void;
};

type DebateSplitProps = SplitCallbacks & {
  root: DebateNode;
  focusNodeId: string | null;
  expanded: Set<string>;
  scrutiny?: Record<string, string>;
  v3NodesById?: ReadonlyMap<string, ContractNode>;
  /** The point whose Challenge popover is open: its card is held still and its Challenge says it is expanded. */
  challengeNodeId?: string | null;
  /** The point whose detail drawer is open: its card is the chosen one. */
  openNodeId?: string | null;
  /** The interface locale's `misc` catalogue, for the model identity lines. */
  miscCatalog?: MessageCatalog;
  /** The interface locale's `debateChrome` catalogue: branch role labels. */
  debateChromeCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: scrutiny status, V3 score copy, model family. */
  composeCatalog?: MessageCatalog;
};

/**
 * A claim as Split shows it: its text, or "Loading…" while a live run has not delivered that
 * text yet, so no chip, heading or button is left without a name. Only the claim itself takes
 * the debate's language (`node.claim ? textLang : {}` at each use).
 */
function shownClaim(node: DebateNode, debateChromeCatalog: MessageCatalog): string {
  return node.claim || (renderStateOf(node) === "pending" ? t(debateChromeCatalog, "debateChrome.loading") : "");
}

/** "The case for {answer}, argued by {ai}" for an opening position, in the question's language (PositionTitle's context). */
function usePositionTitle(nodeId: string): { title: string; lang: string; dir: "ltr" | "rtl" } | null {
  const titles = useContext(PositionTitlesContext);
  const title = titles.byNodeId.get(nodeId);
  return title === undefined ? null : { title, lang: titles.locale, dir: localeDirection(titles.locale) };
}

export function DebateSplit({
  root,
  focusNodeId,
  expanded,
  scrutiny = {},
  v3NodesById,
  challengeNodeId = null,
  openNodeId = null,
  onFocus,
  onOpenNode,
  onChallengeNode,
  onToggleExpand,
  onProseSelect,
  miscCatalog = miscEnglish,
  debateChromeCatalog = debateChromeEnglish,
  composeCatalog = composeEnglish
}: DebateSplitProps) {
  const { catalog } = useChromeI18n();
  const textLang = useDebateTextLang();
  const path = focusNodeId ? findNodePathById(root, focusNodeId) : [root];
  const focus = path.length ? path[path.length - 1] : root;
  const shownPath = path.length ? path : [root];
  const isRootFocus = focus.node_type === "ROOT_CLAIM";
  // Focus, a chip or a rebuttal unmounts the button that was pressed. When the reader picks a
  // claim here, keyboard focus moves to its heading, so they land on what they chose instead of
  // the top of the page. Any other change of the shown claim moves focus only when it was already
  // lost to the page: opening Split from a Map box (which unmounts with the Map) does, and
  // opening it from the view switcher does not. Nor does a live run settling, which renames the
  // root from the run ref to the answer id under a reader who may be typing elsewhere.
  const focusHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const shownFocusId = useRef<string | null>(null);
  const pickedFocusId = useRef<string | null>(null);
  const pick = (nodeId: string) => {
    pickedFocusId.current = nodeId;
    onFocus(nodeId);
  };
  useEffect(() => {
    if (shownFocusId.current === focus.id) return;
    shownFocusId.current = focus.id;
    const picked = pickedFocusId.current === focus.id;
    pickedFocusId.current = null;
    if (picked || focusIsLost()) focusHeadingRef.current?.focus();
  }, [focus.id]);

  const { proChildren, conChildren } = partitionArgumentChildren(focus);
  const perspectives = perspectiveChildren(focus);
  const hasSides = proChildren.length > 0 || conChildren.length > 0;
  const focusRole = roleOf(focus);
  const focusTitle = usePositionTitle(focus.id);
  const focusScrutiny = scrutiny[focus.id] ? scrutinyStatuses(composeCatalog)[scrutiny[focus.id]!] : null;
  const focusHeld = challengeNodeId === focus.id;

  const cardProps = {
    expandedIds: expanded,
    scrutiny,
    v3NodesById,
    challengeNodeId,
    openNodeId,
    onOpenNode,
    onFocus: pick,
    onChallengeNode,
    onToggleExpand,
    onProseSelect,
    miscCatalog,
    debateChromeCatalog,
    composeCatalog
  };

  return (
    <section className="tray" aria-label={t(catalog, "chrome.split")} data-debate-view="split">
      <div className="trayTop">
        <nav className="cl-path" aria-label={t(catalog, "debateViews.pathFromRoot")}>
          <span className="b" style={{ marginRight: 4 }}>{t(catalog, "debateViews.pathFromRoot")}</span>
          {shownPath.map((node, index) => {
            const current = index === shownPath.length - 1;
            const isRoot = node.node_type === "ROOT_CLAIM";
            return (
              <Fragment key={node.id}>
                {index > 0 ? <I.right /> : null}
                <button
                  type="button"
                  className={cx("cl-crumb", current && "on")}
                  aria-current={current ? "true" : undefined}
                  onClick={() => pick(node.id)}
                  {...(!isRoot && node.claim ? textLang : {})}
                  data-ai-generated={!isRoot && node.claim ? "true" : undefined}
                >
                  {/* The words sit in their own box, so a long claim ends in an ellipsis (a flex box gives its text none). */}
                  <span className="cl-crumbT">{isRoot ? t(catalog, "debateViews.root") : shownClaim(node, debateChromeCatalog)}</span>
                </button>
              </Fragment>
            );
          })}
        </nav>
        <span className="sm mut">{t(catalog, "debateViews.clickLevelToStepBack")}</span>
      </div>

      {isRootFocus ? (
        <div className="cl-pt cl-sp-root" data-reference-split-focus>
          <span className="sm mut">{t(catalog, "debateViews.rootClaim")}</span>
          <h3 className="q big" tabIndex={-1} ref={focusHeadingRef} data-split-focus-heading {...textLang}>{root.claim}</h3>
        </div>
      ) : (
        <article
          className={cx("card on cl-focus", focusHeld && "cl-held")}
          data-reference-split-focus
          data-node-id={focus.id}
        >
          {focusRole === "pro" || focusRole === "con" || focusScrutiny ? (
            <div className="cl-ptTop">
              {focusRole === "pro" || focusRole === "con" ? (
                <Stance side={focusRole}>{localizedRoleLabel(focus, catalog, debateChromeCatalog)}</Stance>
              ) : null}
              {focusScrutiny ? <span className="tag ink">{focusScrutiny.label}</span> : null}
            </div>
          ) : null}
          {/* One name for the whole heading: VoiceOver reads a heading split into a hidden
              prefix and visible text as two runs with a stray "level" between them. */}
          <h3
            className="q big"
            tabIndex={-1}
            ref={focusHeadingRef}
            data-split-focus-heading
            aria-label={`${localizedRoleLabel(focus, catalog, debateChromeCatalog)}: ${shownClaim(focus, debateChromeCatalog)}`}
            {...(focus.claim ? textLang : {})}
            data-ai-generated={focus.claim ? "true" : undefined}
          >
            <button type="button" className="cardLink" onClick={() => onOpenNode(focus.id)}>
              {shownClaim(focus, debateChromeCatalog)}
            </button>
          </h3>
          {focus.active_generation?.argument ? (
            <div
              className="t2 cl-sp-prose open"
              {...textLang}
              data-ai-generated="true"
              data-challenge-prose={focus.id}
              onMouseUp={(event) => onProseSelect?.(focus, event)}
            >
              {focus.active_generation.argument}
            </div>
          ) : null}
          <div className="stack g4">
            {focusTitle !== null ? (
              <p className="sm t2" lang={focusTitle.lang} dir={focusTitle.dir} data-ai-generated="true">{focusTitle.title}</p>
            ) : (
              <ReferenceAuthorPill node={focus} miscCatalog={miscCatalog} composeCatalog={composeCatalog} />
            )}
            {v3NodesById?.get(focus.id)?.review ? (
              <p><ReferenceReviewLine review={v3NodesById.get(focus.id)?.review} miscCatalog={miscCatalog} composeCatalog={composeCatalog} /></p>
            ) : null}
          </div>
          <div className="row g8">
            {onChallengeNode ? (
              <button
                type="button"
                className="btn out sm"
                aria-expanded={focusHeld ? true : undefined}
                onClick={(event) => {
                  event.stopPropagation();
                  onChallengeNode(focus, event.currentTarget);
                }}
              >
                {t(catalog, "debateViews.challenge")}
              </button>
            ) : null}
            <button type="button" className="btn out sm" onClick={() => onOpenNode(focus.id)}>
              <span>{t(catalog, "debateViews.openFullAnalysis")}</span><I.right />
            </button>
          </div>
        </article>
      )}

      {perspectives.length > 0 ? (
        <div className="cl-sp-povs">
          {perspectives.map((node) => (
            <PerspectiveCard key={node.id} node={node} onFocus={pick} debateChromeCatalog={debateChromeCatalog} />
          ))}
        </div>
      ) : null}

      {hasSides ? (
        <div className="grid2 cl-sides">
          <div className="cl-side">
            <h3 className="h-sec cl-for">{t(catalog, "debateViews.caseFor")}</h3>
            {proChildren.length > 0 ? (
              proChildren.map((node) => <SplitCard key={node.id} node={node} {...cardProps} />)
            ) : (
              <p className="sm mut cl-sp-none">{t(catalog, "debateViews.noSupportingArguments")}</p>
            )}
          </div>
          <div className="cl-side">
            <h3 className="h-sec cl-con">{t(catalog, "debateViews.caseAgainst")}</h3>
            {conChildren.length > 0 ? (
              conChildren.map((node) => <SplitCard key={node.id} node={node} {...cardProps} />)
            ) : (
              <p className="sm mut cl-sp-none">{t(catalog, "debateViews.noOpposingArguments")}</p>
            )}
          </div>
        </div>
      ) : perspectives.length === 0 ? (
        <Note kind="quiet" className="cl-sp-leaf">
          {onChallengeNode
            ? t(catalog, "debateViews.leafWithChallenge")
            : t(catalog, "debateViews.leafWithoutChallenge")}
        </Note>
      ) : null}

      {hasSides || perspectives.length > 0 ? (
        <p className="sm mut" style={{ padding: "6px 12px 8px" }}>{t(catalog, "debateViews.focusChoiceHint")}</p>
      ) : null}
    </section>
  );
}

/** An opening position at the root: its title, its claim; a press anywhere on it makes it the focus. */
function PerspectiveCard({
  node,
  onFocus,
  debateChromeCatalog
}: {
  node: DebateNode;
  onFocus: (id: string) => void;
  debateChromeCatalog: MessageCatalog;
}) {
  const { catalog } = useChromeI18n();
  const textLang = useDebateTextLang();
  const title = usePositionTitle(node.id);
  return (
    <article className="card tight cl-pt" data-node-id={node.id}>
      <div className="cl-ptTop">
        {title !== null ? (
          <span className="sm t2" lang={title.lang} dir={title.dir} data-ai-generated="true">{title.title}</span>
        ) : (
          <span className="tag">{localizedRoleLabel(node, catalog, debateChromeCatalog)}</span>
        )}
      </div>
      <h4 className="q" {...(node.claim ? textLang : {})} data-ai-generated={node.claim ? "true" : undefined}>
        <button type="button" className="cardLink" onClick={() => onFocus(node.id)}>{shownClaim(node, debateChromeCatalog)}</button>
      </h4>
      <div className="cl-ptFoot">
        <span />
        <span className="cl-acts">
          <button type="button" className="cl-a go" onClick={() => onFocus(node.id)}>
            {t(catalog, "debateViews.focus")}<I.right />
          </button>
        </span>
      </div>
    </article>
  );
}

type SplitCardProps = {
  node: DebateNode;
  expandedIds: Set<string>;
  scrutiny: Record<string, string>;
  v3NodesById?: ReadonlyMap<string, ContractNode>;
  challengeNodeId: string | null;
  openNodeId: string | null;
  onFocus: (id: string) => void;
  onOpenNode: (id: string) => void;
  onChallengeNode?: (node: DebateNode, anchor: HTMLElement) => void;
  onToggleExpand: (id: string) => void;
  onProseSelect?: (node: DebateNode, event: MouseEvent) => void;
  miscCatalog: MessageCatalog;
  debateChromeCatalog: MessageCatalog;
  composeCatalog: MessageCatalog;
};

/** An argument under the point in focus (the design's sCard): a press anywhere on it makes it the focus. */
function SplitCard({
  node,
  expandedIds,
  scrutiny: scrutinyByNode,
  challengeNodeId,
  openNodeId,
  onFocus,
  onChallengeNode,
  onToggleExpand,
  onProseSelect,
  miscCatalog,
  debateChromeCatalog,
  composeCatalog
}: SplitCardProps) {
  const { catalog } = useChromeI18n();
  const textLang = useDebateTextLang();
  const state = renderStateOf(node);
  const empty = state === "empty";
  const expanded = expandedIds.has(node.id);
  const scrutinyStatus = scrutinyByNode[node.id];
  const scrutiny = scrutinyStatus ? scrutinyStatuses(composeCatalog)[scrutinyStatus] : null;
  const held = challengeNodeId === node.id;
  const rebuttals = node.children || [];
  const claimId = `split-claim-${node.id}`;
  const challengeId = `split-challenge-${node.id}`;

  if (empty) {
    // Nothing here opens: a still box, as an open slot is drawn.
    return (
      <div className="cl-pt aside" data-node-id={node.id}>
        <p className="sm mut">{t(catalog, "debateViews.noStrongArgument")}</p>
      </div>
    );
  }

  return (
    <article
      className={cx("card tight cl-pt", (held || openNodeId === node.id || scrutiny) && "on", held && "cl-held")}
      data-node-id={node.id}
    >
      {scrutiny ? (
        <div className="cl-ptTop"><span className="tag ink">{scrutiny.label}</span></div>
      ) : null}
      <h4 className="cl-claim" {...(node.claim ? textLang : {})} data-ai-generated={node.claim ? "true" : undefined}>
        <button type="button" className="cardLink" id={claimId} onClick={() => onFocus(node.id)}>
          {shownClaim(node, debateChromeCatalog)}
        </button>
      </h4>
      {node.active_generation?.argument ? (
        <div
          className={cx("sm t2 cl-sp-prose", expanded && "open")}
          {...textLang}
          data-ai-generated="true"
          data-challenge-prose={node.id}
          onMouseUp={(event) => onProseSelect?.(node, event)}
        >
          {node.active_generation.argument}
        </div>
      ) : null}
      <div className="cl-ptFoot">
        {/* The maker line (span.sm.mut); with none, an empty span keeps the actions on the right. */}
        {node.active_generation || node.maker !== undefined ? (
          <ReferenceAuthorPill node={node} miscCatalog={miscCatalog} composeCatalog={composeCatalog} />
        ) : <span />}
        <span className="cl-acts">
          <button type="button" className="cl-a go" onClick={() => onFocus(node.id)}>
            {t(catalog, "debateViews.focus")}<I.right />
          </button>
          {/* The same Challenge the focused claim and Thread's rows have, so a side card's
              passage is one press away (keyboard audit 2026-11-12, DEB1-9). */}
          {onChallengeNode && state !== "pending" && state !== "streaming" ? (
            <button
              type="button"
              className={cx("cl-a", held && "on")}
              id={challengeId}
              aria-labelledby={`${challengeId} ${claimId}`}
              aria-expanded={held ? true : undefined}
              onClick={(event) => {
                event.stopPropagation();
                onChallengeNode(node, event.currentTarget);
              }}
            >
              {t(catalog, "debateViews.challenge")}
            </button>
          ) : null}
          {node.active_generation?.argument ? (
            <button type="button" className="cl-a" aria-expanded={expanded} onClick={() => onToggleExpand(node.id)}>
              {expanded ? t(catalog, "debateViews.showLess") : t(catalog, "debateViews.read")}
            </button>
          ) : null}
        </span>
      </div>
      {rebuttals.length > 0 ? (
        <ul className="cl-sp-below">
          {rebuttals.map((child) => {
            const role = roleOf(child);
            const relation = role === "pro"
              ? t(catalog, "debateViews.supports")
              : role === "con"
                ? t(catalog, "debateViews.rebuts")
                : t(catalog, "debateViews.branches");
            return (
              <li key={child.id}>
                <button type="button" className="cl-sp-sub" onClick={() => onFocus(child.id)}>
                  {role === "pro" || role === "con"
                    ? <Stance side={role}>{relation}</Stance>
                    : <span className="stance cl-sp-pov">{relation}</span>}
                  <span className="cl-sp-subClaim" {...(child.claim ? textLang : {})} data-ai-generated={child.claim ? "true" : undefined}>
                    {renderStateOf(child) === "empty" ? t(catalog, "debateViews.noStrongArgument") : shownClaim(child, debateChromeCatalog)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </article>
  );
}
