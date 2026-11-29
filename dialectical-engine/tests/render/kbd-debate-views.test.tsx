// @vitest-environment jsdom
/*
 * Keyboard-only audit (2026-10-22), the debate views. Split moved focus to its heading whenever the
 * shown claim changed, including when a live run settled and renamed the root, so a reader typing
 * elsewhere lost their place. The Map was a Tab stop per wedge. The Tree's zoom cluster is hidden
 * (V, 2026-10-22: keep it hidden), so the keyboard had no way to zoom or fit the tree.
 */
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DebateNode } from "../../apps/ui/lib/types.js";
import { DebateSplit } from "../../apps/ui/components/DebateSplit.js";
import { DebateMap } from "../../apps/ui/components/DebateMap.js";
import { DebateCanvas } from "../../apps/ui/components/DebateCanvas.js";

function node(id: string, claim: string, nodeType: DebateNode["node_type"], children: DebateNode[] = []): DebateNode {
  return {
    id,
    debate_id: "debate:kbd",
    parent_id: nodeType === "ROOT_CLAIM" ? null : "root",
    node_type: nodeType,
    label: null,
    lens: null,
    depth: nodeType === "ROOT_CLAIM" ? 0 : 1,
    position: 0,
    claim,
    status: "complete",
    materialized_path: "0",
    active_generation_id: null,
    active_generation: null,
    maker: null,
    children
  };
}

function tree(rootId: string): DebateNode {
  return node(rootId, "The root claim.", "ROOT_CLAIM", [
    node("node:pro", "A supporting claim.", "PRO", [node("node:pro-con", "A rebuttal.", "CON")]),
    node("node:con", "An opposing claim.", "CON")
  ]);
}

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = '<input id="elsewhere" aria-label="elsewhere" />';
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function render(element: ReactElement): Promise<void> {
  await act(async () => root!.render(element));
}

function key(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("Split moves focus only when the reader picks a claim", () => {
  function SplitPage({ rootId }: { rootId: string }) {
    const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
    return (
      <DebateSplit
        root={tree(rootId)}
        focusNodeId={focusNodeId}
        expanded={new Set()}
        onFocus={setFocusNodeId}
        onOpenNode={() => undefined}
        onToggleExpand={() => undefined}
      />
    );
  }

  it("leaves focus where the reader is when a settling run renames the root", async () => {
    const elsewhere = document.getElementById("elsewhere")!;
    await render(<SplitPage rootId="run:live" />);
    elsewhere.focus();
    await render(<SplitPage rootId="answer:settled" />);
    expect(host.querySelector(".cl-sp-root [data-split-focus-heading]")).not.toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it("moves focus to the chosen claim's heading when the reader picks it", async () => {
    await render(<SplitPage rootId="run:live" />);
    const focusButton = [...host.querySelectorAll<HTMLButtonElement>("button.cl-a.go")][0]!;
    focusButton.focus();
    await act(async () => focusButton.click());
    const heading = host.querySelector<HTMLElement>(".cl-focus [data-split-focus-heading]")!;
    expect(heading.textContent).toBe("A supporting claim.");
    expect(document.activeElement).toBe(heading);
  });
});

describe("the Map is one Tab stop, walked with the arrow keys", () => {
  it("keeps one box in the tab order and moves it with the arrows, Home and End", async () => {
    const onOpenSplit = vi.fn();
    await render(<DebateMap root={tree("root")} onOpenSplit={onOpenSplit} />);
    const segments = [...host.querySelectorAll<HTMLButtonElement>("button.cl-cell")];
    const hub = host.querySelector<HTMLButtonElement>("button.cl-cell.root")!;
    const tabStops = () => segments.filter((segment) => segment.getAttribute("tabindex") === "0");
    expect(tabStops()).toEqual([hub]);

    act(() => hub.focus());
    key(hub, { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("For: A supporting claim.");
    expect(tabStops()).toEqual([document.activeElement]);

    key(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Against: A rebuttal.");
    key(document.activeElement!, { key: "End" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Against: An opposing claim.");
    key(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(hub);
    key(hub, { key: "ArrowLeft" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Against: An opposing claim.");
    key(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(hub);

    key(hub, { key: "ArrowRight" });
    key(document.activeElement!, { key: "Enter" });
    expect(onOpenSplit).toHaveBeenCalledWith("node:pro");
  });
});

describe("the Tree is a region the keyboard reaches", () => {
  /*
   * The redesign (28 Nov 2026, 15-classic `tree`): the Tree is the design's static tree in its tray, no longer a
   * pan-and-zoom canvas, so it has no zoom keys. Every card's own buttons are Tab stops. A tree deeper than the
   * design's two levels keeps each card's width and its tray scrolls sideways: the tray is then a named Tab stop,
   * so a keyboard can scroll it.
   */
  const canvas = (rootNode: DebateNode) => (
    <DebateCanvas root={rootNode} expanded={new Set()} selectedNodeId={null} showSetAside onOpenNode={() => undefined} onChallengeNode={() => undefined} onToggleExpand={() => undefined} />
  );
  const surface = () => host.querySelector<HTMLElement>('section[aria-label="Tree"]')!;

  it("is a named region whose cards hold the controls; at two levels it scrolls with the page", async () => {
    await render(canvas(tree("root")));
    expect(surface()).not.toBeNull();
    expect(surface().tabIndex).toBe(-1);
    expect(surface().querySelectorAll('[data-node-id] button[id^="canvas-details-"]')).toHaveLength(3);
    expect(surface().querySelectorAll('button[id^="canvas-challenge-"]')).toHaveLength(3);
  });

  it("becomes a Tab stop when a deeper tree scrolls sideways", async () => {
    const deep = node("root", "The root claim.", "ROOT_CLAIM", [
      node("node:pro", "A supporting claim.", "PRO", [node("node:pro-con", "A rebuttal.", "CON", [node("node:deep", "A reply to the rebuttal.", "PRO")])])
    ]);
    await render(canvas(deep));
    expect(surface().tabIndex).toBe(0);
    expect(surface().classList.contains("cl-wide")).toBe(true);
    expect(surface().getAttribute("aria-label")).toBe("Tree");
  });
});
