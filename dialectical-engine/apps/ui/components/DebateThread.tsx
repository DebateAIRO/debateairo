"use client";

import type { MouseEvent } from "react";
import type { ContractNode } from "@/lib/v3/adapter";
import type { DebateNode } from "@/lib/types";
import { roleOf } from "@/lib/debatePresentation";
import { PointCard, RootPoint } from "@/components/ReferenceNodeMeta";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import miscEnglish from "@/messages/en/misc.json";
import debateChromeEnglish from "@/messages/en/debateChrome.json";
import composeEnglish from "@/messages/en/compose.json";

export type ThreadCallbacks = {
  onOpenNode: (nodeId: string) => void;
  onChallengeNode?: (node: DebateNode, anchor: HTMLElement) => void;
  onRegenNode?: (node: DebateNode, anchor: HTMLElement) => void;
  onToggleExpand: (nodeId: string) => void;
  onToggleCollapse: (nodeId: string) => void;
  onProseSelect?: (node: DebateNode, event: MouseEvent) => void;
};

type DebateThreadProps = ThreadCallbacks & {
  root: DebateNode;
  expanded: Set<string>;
  collapsed: Set<string>;
  scrutiny?: Record<string, string>;
  v3NodesById?: ReadonlyMap<string, ContractNode>;
  /** Kept for callers that still pass it; the redesign shows no counts about the debate. */
  meta?: { nodes: number; depth: number };
  /** The point whose detail drawer is open: its card is the chosen one. */
  openNodeId?: string | null;
  /** The point whose Challenge popover is open: its card is chosen and holds still. */
  challengeNodeId?: string | null;
  /** The positions the story says fell: they carry "Didn't hold" (lib/v4/trust.ts `fellPositionsOf`). */
  fellNodeIds?: ReadonlySet<string> | null;
  /** The interface locale's `misc` catalogue, for the model identity lines. */
  miscCatalog?: MessageCatalog;
  /** The interface locale's `debateChrome` catalogue: branch role labels, "Loading…". */
  debateChromeCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: scrutiny status, ways of knowing, model family. */
  composeCatalog?: MessageCatalog;
};

/**
 * The Thread view (build/app/screens/15-classic.js `thread`): one column, the question first, then each point as a
 * card indented under the one it answers, joined by an elbow in the colour of its side. The page scrolls it; the
 * second opinion reads "Review agreed by:" and the model that checked.
 */
export function DebateThread({
  root,
  expanded,
  collapsed,
  scrutiny = {},
  v3NodesById,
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
}: DebateThreadProps) {
  const { catalog } = useChromeI18n();

  const row = (node: DebateNode, depth: number, index: number) => {
    const role = roleOf(node);
    const side = role === "pro" ? "for" : role === "con" ? "con" : undefined;
    // A collapsed point keeps its card and hides the points under it.
    const kids = collapsed.has(node.id) ? [] : node.children ?? [];
    return (
      <li key={node.id} className={side}>
        <PointCard
          node={node}
          depth={depth}
          view="thread"
          index={index}
          v3Node={v3NodesById?.get(node.id)}
          hasV3={v3NodesById !== undefined}
          scrutinyStatus={scrutiny[node.id]}
          fell={depth === 1 && (fellNodeIds?.has(node.id) ?? false)}
          open={openNodeId === node.id}
          held={challengeNodeId === node.id}
          expanded={expanded.has(node.id)}
          onOpenNode={onOpenNode}
          onChallengeNode={onChallengeNode}
          onToggleExpand={onToggleExpand}
          onProseSelect={onProseSelect}
          miscCatalog={miscCatalog}
          debateChromeCatalog={debateChromeCatalog}
          composeCatalog={composeCatalog}
        />
        {kids.length > 0 ? <ul>{kids.map((kid, kidIndex) => row(kid, depth + 1, index + kidIndex + 1))}</ul> : null}
      </li>
    );
  };

  const positions = collapsed.has(root.id) ? [] : root.children ?? [];
  return (
    <section className="tray cl-view" aria-label={t(catalog, "chrome.thread")} data-thread-view>
      <div className="cl-th">
        <RootPoint root={root} note={t(catalog, "debateViews.followArgumentLinesNote")} />
        {positions.length > 0 ? <ul>{positions.map((node, index) => row(node, 1, index))}</ul> : null}
      </div>
    </section>
  );
}
