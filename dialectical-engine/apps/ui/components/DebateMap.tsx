"use client";

import { useId, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import type { DebateNode } from "@/lib/types";
import { ModelMetaLine } from "@/components/ModelPresentation";
import { renderStateOf, roleLabel, roleOf } from "@/lib/debatePresentation";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import miscEnglish from "@/messages/en/misc.json";
import debateChromeEnglish from "@/messages/en/debateChrome.json";
import composeEnglish from "@/messages/en/compose.json";
import { useDebateTextLang } from "@/components/debateTextLang";
import { Stance, cx } from "@/components/ui/kit";

/**
 * The Map view (design: build/app/screens/15-classic.js `map`, screen ClassicMap): one row a level, each box as wide
 * as the amount of debate under it, tinted by its side; beside it, the point in focus. A box is a small living card.
 * The whole map is still ONE Tab stop walked with the arrow keys, and choosing a box opens Split with it in focus.
 */

/** A role as the reader names it: For and Against for the two sides, the branch's own word for a position. */
function localizedRoleLabel(node: DebateNode, catalog: MessageCatalog, debateChromeCatalog: MessageCatalog): string {
  const role = roleOf(node);
  if (role === "root") return t(catalog, "debateViews.rootClaim");
  if (role === "pro") return t(catalog, "debateViews.sideFor");
  if (role === "con") return t(catalog, "debateViews.sideAgainst");
  return roleLabel(node, debateChromeCatalog);
}

type DebateMapProps = {
  root: DebateNode;
  onOpenSplit: (nodeId: string) => void;
  /** The point Split has in focus: the Map shows it beside the boxes while no box is under the pointer or the keys. */
  focusNodeId?: string | null;
  /** The interface locale's `misc` catalogue, for the model identity line. */
  miscCatalog?: MessageCatalog;
  /** The interface locale's `debateChrome` catalogue: branch role labels. */
  debateChromeCatalog?: MessageCatalog;
  /** The interface locale's `compose` catalogue: model family names. */
  composeCatalog?: MessageCatalog;
};

/** How much debate hangs under a point: its leaves, so a box is as wide as what it holds. */
function leafCount(node: DebateNode): number {
  const kids = node.children || [];
  if (kids.length === 0) return 1;
  return kids.reduce((sum, child) => sum + leafCount(child), 0);
}

/** The points in the order the tree reads (depth first), the question first: the order the arrow keys walk. */
function treeOrder(node: DebateNode, into: DebateNode[] = []): DebateNode[] {
  into.push(node);
  for (const child of node.children || []) treeOrder(child, into);
  return into;
}

/** A box's side: For and Against are tinted, a position or the question is not, a set-aside or empty point is an open slot. */
function sideClass(node: DebateNode): string | false {
  const role = roleOf(node);
  return role === "pro" ? "for" : role === "con" ? "con" : false;
}

function isSetAsidePath(node: DebateNode): boolean {
  const pathStatus = node.path_status?.trim().toLowerCase();
  const stoppingStatus = node.stopping_status?.trim().toLowerCase();
  return pathStatus === "abandoned" || stoppingStatus === "abandon" || stoppingStatus === "abandoned";
}

export function DebateMap({
  root,
  onOpenSplit,
  focusNodeId = null,
  miscCatalog = miscEnglish,
  debateChromeCatalog = debateChromeEnglish,
  composeCatalog = composeEnglish
}: DebateMapProps) {
  const { catalog } = useChromeI18n();
  const textLang = useDebateTextLang();
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const boxRefs = useRef(new Map<string, HTMLButtonElement>());
  // The keys hint says which keys work; the box focus enters the map on is described by it, and the boxes the
  // arrows move on to are not, so a screen reader hears it once per visit (keyboard audit 2026-11-12).
  const hintId = useId();
  const [hintOnTabStop, setHintOnTabStop] = useState(true);

  // The whole map is ONE Tab stop: the question, then every box in the order the tree reads (depth
  // first), and the arrow keys walk between them (Home and End jump to either end). A Tab stop per
  // box put dozens of stops between a keyboard reader and the point in focus on a large debate.
  const order = treeOrder(root);
  const boxIds = order.map((node) => node.id);
  const tabStopId = activeId !== null && boxIds.includes(activeId) ? activeId : root.id;
  const boxRef = (id: string) => (element: HTMLButtonElement | null) => {
    if (element === null) boxRefs.current.delete(id);
    else boxRefs.current.set(id, element);
  };
  function onBoxKeyDown(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open(id);
      return;
    }
    const index = boxIds.indexOf(id);
    const last = boxIds.length - 1;
    const next = event.key === "ArrowRight" || event.key === "ArrowDown"
      ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? (index === 0 ? last : index - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (next === null) return;
    event.preventDefault();
    const nextId = boxIds[next]!;
    setActiveId(nextId);
    boxRefs.current.get(nextId)?.focus();
  }
  function open(id: string) {
    onOpenSplit(id);
  }

  // The point beside the boxes: the one under the pointer or the keys, else the one Split has in focus, else the question.
  const byId = new Map(order.map((node) => [node.id, node]));
  const readoutNode = (hoverId !== null ? byId.get(hoverId) : undefined)
    ?? (focusNodeId !== null ? byId.get(focusNodeId) : undefined)
    ?? root;
  const readoutRole = roleOf(readoutNode);

  const box = (node: DebateNode, style?: CSSProperties): ReactNode => {
    const role = roleOf(node);
    const isRoot = role === "root";
    const empty = renderStateOf(node) === "empty";
    const label = isRoot ? node.claim : `${localizedRoleLabel(node, catalog, debateChromeCatalog)}: ${node.claim}`;
    const on = node.id === readoutNode.id;
    return (
      <button
        key={node.id}
        type="button"
        ref={boxRef(node.id)}
        className={cx("card tight cl-cell", isRoot && "root", sideClass(node), (isSetAsidePath(node) || empty) && "aside", on && "on")}
        style={style}
        aria-pressed={on}
        aria-label={label}
        aria-describedby={node.id === tabStopId && hintOnTabStop ? hintId : undefined}
        tabIndex={node.id === tabStopId ? 0 : -1}
        lang={textLang.lang}
        data-ai-generated={isRoot ? undefined : "true"}
        data-node-id={node.id}
        onClick={() => open(node.id)}
        onMouseEnter={() => setHoverId(node.id)}
        onFocus={() => {
          setHoverId(node.id);
          setActiveId(node.id);
        }}
        onKeyDown={(event) => onBoxKeyDown(event, node.id)}
      >
        {isRoot ? node.claim : (
          <>
            {role === "pro" || role === "con" ? <Stance side={role}>{localizedRoleLabel(node, catalog, debateChromeCatalog)}</Stance> : null}
            <span className="cl-clamp">{empty ? t(catalog, "debateViews.noStrongArgument") : node.claim}</span>
          </>
        )}
      </button>
    );
  };
  // A point with points under it is a column: its box, then a band of what hangs under it. A leaf is a box in its band.
  const column = (node: DebateNode): ReactNode => {
    const kids = node.children || [];
    if (kids.length === 0) return box(node);
    return (
      <div key={node.id} className="cl-col" style={{ flexGrow: leafCount(node) }}>
        {box(node)}
        <div className="cl-band">{kids.map(column)}</div>
      </div>
    );
  };

  return (
    <section className="tray" aria-label={t(catalog, "chrome.map")} data-debate-view="map">
      <div className="cl-mapGrid">
        <div className="cl-mapArea">
          <div
            className="cl-map"
            data-map-boxes
            onMouseLeave={() => setHoverId(null)}
            onFocus={(event: FocusEvent<HTMLDivElement>) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) setHintOnTabStop(false);
            }}
            onBlur={(event: FocusEvent<HTMLDivElement>) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHintOnTabStop(true);
            }}
          >
            {box(root)}
            {(root.children || []).length > 0 ? <div className="cl-band">{root.children.map(column)}</div> : null}
          </div>
          <p className="key">
            <span><i style={{ background: "var(--pro)" }} />{t(catalog, "debateViews.supports")}</span>
            <span><i style={{ background: "var(--con)" }} />{t(catalog, "debateViews.opposes")}</span>
            <span><i className="cl-sw" />{t(catalog, "debateViews.mapReasoning")}</span>
            <span>{t(catalog, "debateViews.mapLegendHint")}</span>
          </p>
        </div>
        <aside className="panel stack g12" aria-label={t(catalog, "debateViews.pointInFocus")} data-reference-map-readout>
          <div className="cl-ptTop">
            {readoutRole === "pro" || readoutRole === "con" ? (
              <Stance side={readoutRole}>{localizedRoleLabel(readoutNode, catalog, debateChromeCatalog)}</Stance>
            ) : readoutRole === "root" ? (
              <span className="sm mut">{localizedRoleLabel(readoutNode, catalog, debateChromeCatalog)}</span>
            ) : (
              <span className="tag">{localizedRoleLabel(readoutNode, catalog, debateChromeCatalog)}</span>
            )}
            {readoutNode.active_generation || readoutNode.maker !== undefined ? (
              <span className="sm mut">
                <ModelMetaLine
                  modelId={readoutNode.active_generation?.model_id ?? null}
                  maker={readoutNode.maker}
                  catalog={miscCatalog}
                  composeCatalog={composeCatalog}
                />
              </span>
            ) : null}
          </div>
          <h3 className="q" {...textLang} data-ai-generated={readoutRole === "root" ? undefined : "true"}>{readoutNode.claim}</h3>
          <button type="button" className="btn out sm" onClick={() => onOpenSplit(readoutNode.id)}>
            {t(catalog, "debateViews.openInSplit")}
          </button>
          {/* The keys hint shows only while a box has the keyboard's ring, in place of the pointer's (15-classic.css). */}
          <p className="sm mut cl-mp-hints">
            <span className="cl-mp-pointer">{t(catalog, "debateViews.mapInteractionHint")}</span>
            <span className="cl-mp-keys" id={hintId}>{t(catalog, "debateViews.mapKeysHint")}</span>
          </p>
        </aside>
      </div>
    </section>
  );
}
