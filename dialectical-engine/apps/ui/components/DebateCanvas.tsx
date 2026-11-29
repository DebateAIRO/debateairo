"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import type { DebateNode, NodeScoringError, NodeScoringPayload } from "@/lib/types";
import { roleOf, treeDepth } from "@/lib/debatePresentation";
import { isLowStrengthNode } from "@/lib/debateTreeUtils";
import { PointCard, RootPoint, isSetAsidePath, treeIsRunning } from "@/components/ReferenceNodeMeta";
import type { ContractNode } from "@/lib/v3/adapter";
import { Beam, I, cx } from "@/components/ui/kit";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import miscEnglish from "@/messages/en/misc.json";
import debateChromeEnglish from "@/messages/en/debateChrome.json";
import composeEnglish from "@/messages/en/compose.json";
import { focusIsLost } from "@/lib/focusGuard";

// Verdict-first UI (Phase 9): low-strength node dimming is additive and gated behind NEXT_PUBLIC_VERDICT_FIRST_UI; flag
// off leaves the cards untouched. See debateTreeUtils.isLowStrengthNode (a missing score is never low strength).
const VERDICT_FIRST_UI_ENABLED = process.env.NEXT_PUBLIC_VERDICT_FIRST_UI === "true";

function withoutSetAsidePaths(node: DebateNode): DebateNode {
  const children = node.children
    .filter((child) => !isSetAsidePath(child))
    .map(withoutSetAsidePaths);
  return { ...node, children };
}

export type CanvasCallbacks = {
  onOpenNode: (nodeId: string) => void;
  onChallengeNode?: (node: DebateNode, anchor: HTMLElement) => void;
  onToggleExpand: (nodeId: string) => void;
  onProseSelect?: (node: DebateNode, event: MouseEvent) => void;
};

type DebateCanvasProps = CanvasCallbacks & {
  root: DebateNode;
  expanded: Set<string>;
  selectedNodeId: string | null;
  scrutiny?: Record<string, string>;
  scoringByNodeId?: Map<string, NodeScoringPayload>;
  scoringErrorsByNodeId?: Map<string, NodeScoringError>;
  scoreFilterNodeIds?: Set<string> | null;
  /**
   * The served answer's contract nodes, keyed by node id: each card reads its second opinion and its way of knowing
   * here. `undefined` = the caller supplies no V3 data, `null` = no served answer yet, a Map = the served graph.
   */
  v3NodesById?: ReadonlyMap<string, ContractNode> | null;
  lowStrengthThreshold?: number;
  /** Kept for callers that still pass it; the redesign shows no counts about the debate. */
  meta?: { claims: number; depth: number; judged: number; derivedStanding: number; setAside: number; decomposer?: string };
  canvasRef?: (el: HTMLDivElement | null) => void;
  /**
   * Whether set-aside paths show. Given, the page draws the "Show set-aside paths" box in its own bar
   * (15-classic `bar("Tree", setAside)`); left out, the Tree keeps its own box and state.
   */
  showSetAside?: boolean;
  /** The point whose detail drawer is open: its card is the chosen one. */
  openNodeId?: string | null;
  /** The point whose Challenge popover is open: its card is chosen and holds still. */
  challengeNodeId?: string | null;
  /** The positions the story says fell: they carry "Didn't hold" (lib/v4/trust.ts `fellPositionsOf`). */
  fellNodeIds?: ReadonlySet<string> | null;
  /** The interface locale's `misc` catalogue, for the model identity lines. */
  miscCatalog?: MessageCatalog;
  /** The interface locale's `debateChrome` catalogue: role labels, "Loading…". */
  debateChromeCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: scrutiny status, ways of knowing, model family. */
  composeCatalog?: MessageCatalog;
};

/**
 * The Tree view (build/app/screens/15-classic.js `tree`, `treeRunning`): the question on the left, its positions, then
 * the points under each, joined by hairlines in the colour of their side. A static tree, not a pan-and-zoom canvas: it
 * fits the column at the design's two levels; a deeper tree keeps each card's width and the tray scrolls sideways,
 * as a named Tab stop. While the debate runs, the tray carries the travelling thread.
 */
export function DebateCanvas({
  root,
  expanded,
  scrutiny = {},
  scoreFilterNodeIds,
  scoringByNodeId,
  v3NodesById,
  lowStrengthThreshold,
  canvasRef,
  showSetAside,
  openNodeId = null,
  challengeNodeId = null,
  fellNodeIds = null,
  onOpenNode,
  onChallengeNode,
  onToggleExpand,
  onProseSelect,
  miscCatalog = miscEnglish,
  debateChromeCatalog = debateChromeEnglish,
  composeCatalog = composeEnglish
}: DebateCanvasProps) {
  const { catalog } = useChromeI18n();
  const [ownShowSetAside, setOwnShowSetAside] = useState(false);
  const shown = showSetAside ?? ownShowSetAside;
  const visibleRoot = shown ? root : withoutSetAsidePaths(root);
  const live = treeIsRunning(root);
  const wide = treeDepth(visibleRoot) > 2;
  const sectionRef = useRef<HTMLElement | null>(null);

  // Keyboard audit 2026-11-12: a card can leave the Tree under focus (a settled run sets its path aside, the reader
  // hides set-aside paths). Focus then goes to the Tree itself, not to the page.
  const focusedCard = useRef<string | null>(null);
  useEffect(() => {
    const note = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const section = sectionRef.current;
      const card = target !== null && section !== null && section.contains(target)
        ? target.closest<HTMLElement>("[data-node-id]")
        : null;
      focusedCard.current = card?.dataset.nodeId ?? null;
    };
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, []);
  useLayoutEffect(() => {
    const held = focusedCard.current;
    const section = sectionRef.current;
    if (held === null || section === null) return;
    const still = [...section.querySelectorAll<HTMLElement>("[data-node-id]")].some((card) => card.dataset.nodeId === held);
    if (still) return;
    focusedCard.current = null;
    if (section.isConnected && focusIsLost()) section.focus({ preventScroll: true });
  });

  const branch = (node: DebateNode, depth: number, index: number) => {
    const role = roleOf(node);
    const side = depth > 1 ? (role === "pro" ? "for" : role === "con" ? "con" : undefined) : undefined;
    const kids = node.children ?? [];
    const lowStrength = VERDICT_FIRST_UI_ENABLED && lowStrengthThreshold !== undefined
      && isLowStrengthNode(scoringByNodeId?.get(node.id)?.scores?.strength, lowStrengthThreshold);
    const filteredOut = Boolean(scoreFilterNodeIds) && !scoreFilterNodeIds!.has(node.id);
    return (
      <li
        key={node.id}
        className={side}
        data-low-strength={lowStrength ? "true" : undefined}
        data-score-filter-match={scoreFilterNodeIds ? (filteredOut ? "false" : "true") : undefined}
      >
        <PointCard
          node={node}
          depth={depth}
          view="canvas"
          index={index}
          v3Node={v3NodesById?.get(node.id)}
          hasV3={v3NodesById !== undefined}
          scrutinyStatus={scrutiny[node.id]}
          fell={depth === 1 && (fellNodeIds?.has(node.id) ?? false)}
          open={openNodeId === node.id}
          held={challengeNodeId === node.id}
          arriving={live}
          expanded={expanded.has(node.id)}
          onOpenNode={onOpenNode}
          onChallengeNode={onChallengeNode}
          onToggleExpand={onToggleExpand}
          onProseSelect={onProseSelect}
          miscCatalog={miscCatalog}
          debateChromeCatalog={debateChromeCatalog}
          composeCatalog={composeCatalog}
        />
        {kids.length > 0 ? <ul>{kids.map((kid, kidIndex) => branch(kid, depth + 1, index + kidIndex + 1))}</ul> : null}
      </li>
    );
  };

  return (
    <section
      className={cx("tray cl-view", live && "cl-live", wide && "cl-wide")}
      aria-label={t(catalog, "chrome.tree")}
      tabIndex={wide ? 0 : -1}
      ref={sectionRef}
      data-tree-view
    >
      {live ? <Beam /> : null}
      {showSetAside === undefined ? (
        <div className="trayTop">
          <label className={cx("chk", ownShowSetAside && "on")}>
            <input
              type="checkbox"
              className="srOnly"
              checked={ownShowSetAside}
              onChange={(event) => setOwnShowSetAside(event.currentTarget.checked)}
            />
            <span className="chkBox" aria-hidden="true"><I.tick /></span>
            <span>{t(catalog, "debateViews.showSetAsidePaths")}</span>
          </label>
        </div>
      ) : null}
      <div className="cl-tree" ref={canvasRef}>
        <RootPoint root={visibleRoot} />
        {visibleRoot.children.length > 0 ? (
          <ul>{visibleRoot.children.map((node, index) => branch(node, 1, index))}</ul>
        ) : null}
      </div>
    </section>
  );
}
