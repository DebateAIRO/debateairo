// @vitest-environment jsdom

import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import type { DebateNode } from "../../apps/ui/lib/types.js";
import { DebateThread } from "../../apps/ui/components/DebateThread.js";
import { DebateSplit } from "../../apps/ui/components/DebateSplit.js";
import { DebateCanvas } from "../../apps/ui/components/DebateCanvas.js";
import { NodeDetailDrawer } from "../../apps/ui/components/NodeDetailDrawer.js";
import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import timeEnglish from "../../apps/ui/messages/en/time.json" with { type: "json" };
import debateChromeEnglish from "../../apps/ui/messages/en/debateChrome.json" with { type: "json" };
import debateViewsEnglish from "../../apps/ui/messages/en/debateViews.json" with { type: "json" };
import debateDrawersEnglish from "../../apps/ui/messages/en/debateDrawers.json" with { type: "json" };
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };

const PUBLIC_PAGE_I18N = {
  locale: "en" as const,
  publicCatalog: publicEnglish,
  timeCatalog: timeEnglish,
  debateChromeCatalog: debateChromeEnglish
};

function labeledNumber(value: number) {
  return {
    value,
    kind: "probability",
    source: "published source",
    producer: "published producer",
    provenance_ref: "REDACTED_OWNER_ONLY",
    replay_handle: "REDACTED_OWNER_ONLY"
  } as const;
}

function publicNode(nodeId: string, claim: string, value: number) {
  return {
    node_id: nodeId,
    claim,
    way_of_knowing: "REASONING" as const,
    base_score: labeledNumber(value),
    final_strength: labeledNumber(value),
    provenance_ref: "REDACTED_OWNER_ONLY",
    maker_lineage: null,
    // Wave 2 (public-d1 A): each published point carries a second AI's review, so the public page words it as the own map does.
    review: { outcome: "agree" as const, reasons: ["The second AI agreed."], provenance_ref: "REDACTED_OWNER_ONLY", reviewer_lineage: { maker: "published maker", model_id: "published-model" } },
    locator: null,
    stranger_restatement: { check_status: "NOT_SAMPLED" as const },
    defeater_refs: [],
    defeater_exhaustion_marked: true,
    disagreement: null,
    condition_marks: [],
    abstention: null,
    staleness_state: "FRESH" as const,
    relevant_as_of: "2026-08-24T00:00:00.000Z"
  };
}

const publicTreeDebate = PublicDebateSchema.parse({
  public_ref: "55555555-5555-4555-8555-555555555555",
  author_pseudonym: "Public Tree Author",
  question: "Does the public tree preserve every reading mode?",
  published_at: "2026-08-24T00:00:00.000Z",
  answer: {
    terminal: "SERVED",
    verdict: "SUPPORTED",
    verdict_available: true,
    confidence_band: "moderate",
    summary_segments: [{ text: "The public graph remains readable." }],
    badges: [],
    residual_objections: [],
    reversal_point: "A contrary public graph.",
    as_of: "2026-08-24T00:00:00.000Z",
    nodes: [
      publicNode("node:public-parent", "The public parent claim.", 0.8),
      publicNode("node:public-support", "A public supporting claim.", 0.7),
      publicNode("node:public-counter", "A public counterclaim.", 0.4)
    ],
    edges: [
      {
        edge_id: "edge:public-support",
        from_node_ref: "node:public-support",
        target_kind: "NODE",
        target_ref: "node:public-parent",
        relation: "support",
        strength: { status: "PRESENT", number: labeledNumber(0.7) },
        provenance_ref: "REDACTED_OWNER_ONLY",
        placeholder: false
      },
      {
        edge_id: "edge:public-counter",
        from_node_ref: "node:public-counter",
        target_kind: "NODE",
        target_ref: "node:public-parent",
        relation: "attack",
        strength: { status: "PRESENT", number: labeledNumber(0.4) },
        provenance_ref: "REDACTED_OWNER_ONLY",
        placeholder: false
      }
    ],
    tree_included: true
  }
});

const child: DebateNode = {
  id: "node:public-child",
  debate_id: "public:fixture",
  parent_id: "public:fixture",
  node_type: "PRO",
  label: null,
  lens: null,
  depth: 1,
  position: 0,
  claim: "A public child argument.",
  status: "complete",
  materialized_path: "0.0",
  active_generation_id: null,
  active_generation: null,
  maker: null,
  children: []
};

const rootNode: DebateNode = {
  id: "public:fixture",
  debate_id: "public:fixture",
  parent_id: null,
  node_type: "ROOT_CLAIM",
  label: null,
  lens: null,
  depth: 0,
  position: 0,
  claim: "The public root claim.",
  status: "complete",
  materialized_path: "0",
  active_generation_id: null,
  active_generation: null,
  maker: null,
  children: [child]
};

let root: Root | null = null;

async function render(element: ReactElement): Promise<HTMLDivElement> {
  if (root !== null) await act(async () => root!.unmount());
  document.body.replaceChildren();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
  return container;
}

afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("S02 shared tree leaves in public read-only mode", () => {
  it("omits every challenge trigger when the caller supplies no challenge callback", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const noOp = () => undefined;

    const thread = await render(
      <DebateThread
        root={rootNode}
        expanded={new Set()}
        collapsed={new Set()}
        meta={{ nodes: 1, depth: 1 }}
        onOpenNode={noOp}
        onToggleExpand={noOp}
        onToggleCollapse={noOp}
      />
    );
    expect(thread.textContent).not.toContain("⚐ Challenge");
    // The redesign's Challenge has no glyph: a read-only Thread renders no Challenge button at all.
    expect(thread.querySelector('[id^="thread-challenge-"]')).toBeNull();

    const split = await render(
      <DebateSplit
        root={rootNode}
        focusNodeId={child.id}
        expanded={new Set()}
        onFocus={noOp}
        onOpenNode={noOp}
        onToggleExpand={noOp}
      />
    );
    expect(split.textContent).not.toContain("⚐ Challenge");
    expect(split.textContent).not.toContain("challenge it to spawn a rebuttal");
    // The redesign's Challenge has no glyph: a read-only Split renders no Challenge button at all.
    expect([...split.querySelectorAll("button")].some((button) => button.textContent === debateViewsEnglish["debateViews.challenge"])).toBe(false);

    const splitRoot = await render(
      <DebateSplit
        root={rootNode}
        focusNodeId={null}
        expanded={new Set()}
        onFocus={noOp}
        onOpenNode={noOp}
        onToggleExpand={noOp}
      />
    );
    expect(splitRoot.textContent).not.toContain("⚐ Challenge");
    expect([...splitRoot.querySelectorAll("button")].some((button) => button.textContent === debateViewsEnglish["debateViews.challenge"])).toBe(false);

    const canvas = await render(
      <DebateCanvas
        root={rootNode}
        expanded={new Set()}
        selectedNodeId={null}
        meta={{ claims: 1, depth: 1, judged: 0, derivedStanding: 0, setAside: 0 }}
        onOpenNode={noOp}
        onToggleExpand={noOp}
      />
    );
    expect(canvas.textContent).not.toContain("⚐ Challenge");
    expect(canvas.querySelector('[id^="canvas-challenge-"]')).toBeNull();

    const drawer = await render(
      <NodeDetailDrawer
        node={child}
        token={null}
        onClose={noOp}
        onFocusRecommendationNode={() => false}
        canFocusRecommendationNode={() => false}
        onQueued={noOp}
        onError={noOp}
        onAuthRejected={noOp}
      />
    );
    expect(drawer.textContent).not.toContain("⚐ Challenge");
  });

  it("preserves the owner challenge trigger when a callback is supplied", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const split = await render(
      <DebateSplit
        root={rootNode}
        focusNodeId={child.id}
        expanded={new Set()}
        onFocus={() => undefined}
        onOpenNode={() => undefined}
        onChallengeNode={() => undefined}
        onToggleExpand={() => undefined}
      />
    );
    // The redesign's Challenge is a plain button with no glyph (build/app/screens/15-classic.js `split`).
    expect([...split.querySelectorAll("button")].some((button) => button.textContent === debateViewsEnglish["debateViews.challenge"])).toBe(true);
    expect(split.textContent).toContain(debateViewsEnglish["debateViews.leafWithChallenge"]);
    expect(split.textContent).toContain("challenge it to spawn a rebuttal");

    const drawer = await render(
      <NodeDetailDrawer
        node={child}
        token={null}
        onClose={() => undefined}
        onChallenge={() => undefined}
        onFocusRecommendationNode={() => false}
        canFocusRecommendationNode={() => false}
        onQueued={() => undefined}
        onError={() => undefined}
        onAuthRejected={() => undefined}
      />
    );
    // The drawer's Challenge is a plain outlined button with no glyph too (15-classic `pointDrawer`).
    expect([...drawer.querySelectorAll("button")].some((button) => button.textContent === debateDrawersEnglish["debateDrawers.node.challenge"])).toBe(true);
    expect(debateDrawersEnglish["debateDrawers.node.challenge"]).toBe("Challenge");
  });

  it("gives every Thread row a Challenge button, named with its claim, that opens the challenge", async () => {
    // 2026-10-22 keyboard audit: Thread took the callback and never rendered it, so a keyboard
    // user could challenge from Tree and Split but not from Thread.
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onChallengeNode = vi.fn();
    const thread = await render(
      <DebateThread
        root={rootNode}
        expanded={new Set()}
        collapsed={new Set()}
        meta={{ nodes: 1, depth: 1 }}
        onOpenNode={() => undefined}
        onChallengeNode={onChallengeNode}
        onToggleExpand={() => undefined}
        onToggleCollapse={() => undefined}
      />
    );
    const button = thread.querySelector<HTMLButtonElement>(`#thread-challenge-${CSS.escape(child.id)}`)!;
    // The redesign (15-classic `act("Challenge")`): the word alone, no glyph.
    expect(button.textContent).toBe("Challenge");
    const name = button.getAttribute("aria-labelledby")!.split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(name).toEqual(["Challenge", child.claim]);

    await act(async () => button.click());
    expect(onChallengeNode).toHaveBeenCalledWith(expect.objectContaining({ id: child.id }), button);
  });
});

/*
 * V's ruling of 2026-09-20 (a public visitor lands on the conclusion and the argument tree is one click away), as the owner's screen review of 3 Nov
 * 2026 rebuilt it (public-d1 A): the page leads with the answer; the published points are read under their path, each in its trust word; and "Explore
 * the map" opens the same map as the person's own, read-only. Nothing on it can be ticked, challenged or dug from the map itself, and no score, model or
 * count reaches the page (public-f1).
 */
describe("S02 public argument-tree projection", () => {
  it("lands on the answer; the published points are one click away under their path, and the map opens read-only", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = await render(
      <PublicDebatePageClient debate={publicTreeDebate} {...PUBLIC_PAGE_I18N} storyLocale="en" storyCatalog={publicEnglish} homeCatalog={{}} />
    );
    // The answer first, with no classic view switch and no canvas.
    expect(container.querySelector("[data-public-answer-first] [data-public-answer]")!.textContent).toContain("The public graph remains readable.");
    expect(container.querySelectorAll(`[role="group"][aria-label="${chromeEnglish["chrome.view"]}"] > button`)).toHaveLength(0);
    expect(container.querySelector(".canvasViewport, .thread, .split")).toBeNull();
    // For and Against: the strongest published point on each side, in one sentence, with no score or model.
    expect(container.querySelector('[data-public-side="for"]')!.textContent).toContain("A public supporting claim.");
    expect(container.querySelector('[data-public-side="against"]')!.textContent).toContain("A public counterclaim.");
    expect(container.textContent).not.toMatch(/80%|70%|40%|published-model|published maker|→/u);
    // A snapshot without a story reads as the own map does: one path holding every point. Opening it shows the real projected claims.
    const head = container.querySelector<HTMLButtonElement>(".pd-pathH")!;
    expect(head.getAttribute("aria-expanded")).toBe("false");
    await act(async () => head.click());
    const row = container.querySelector("[data-public-path]")!;
    for (const claim of ["The public parent claim.", "A public supporting claim.", "A public counterclaim."]) expect(row.textContent).toContain(claim);
    expect(row.textContent).toContain("Sure, for the case named");
    expect(container.textContent).not.toContain("⚐ Challenge");
    // "Explore the map": the same map, read-only, in the page address.
    await act(async () => container.querySelector<HTMLButtonElement>("[data-public-explore]")!.click());
    expect(window.location.search).toContain("view=map");
    const map = container.querySelector("[data-public-map]")!;
    expect(map.querySelector(".m4Map")).not.toBeNull();
    expect(map.querySelector(".m4MapPick, .m4OutPick, input[type=checkbox]")).toBeNull();
    expect(map.textContent).not.toContain("⚐ Challenge");
    expect(document.activeElement).toBe(map.querySelector("[data-public-map-back]"));
    // Picking the path's card comes back to its row, opened and focused.
    await act(async () => map.querySelector<HTMLButtonElement>(".m4MapPath")!.click());
    expect(container.querySelector("[data-public-map]")).toBeNull();
    expect(window.location.search).not.toContain("view=map");
    expect(document.activeElement).toBe(container.querySelector(".pd-pathH"));
    expect(container.querySelector(".pd-pathH")!.getAttribute("aria-expanded")).toBe("true");
    window.history.replaceState(null, "", "/");
  });

  it("renders no tree controls for a legacy answer-only publication", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const legacyDebate = PublicDebateSchema.parse({
      ...publicTreeDebate,
      answer: {
        terminal: publicTreeDebate.answer.terminal,
        verdict: publicTreeDebate.answer.verdict,
        verdict_available: publicTreeDebate.answer.verdict_available,
        confidence_band: publicTreeDebate.answer.confidence_band,
        summary_segments: publicTreeDebate.answer.summary_segments,
        badges: publicTreeDebate.answer.badges,
        residual_objections: publicTreeDebate.answer.residual_objections,
        reversal_point: publicTreeDebate.answer.reversal_point,
        as_of: publicTreeDebate.answer.as_of
      }
    });
    const container = await render(
      <PublicDebatePageClient debate={legacyDebate} {...PUBLIC_PAGE_I18N} storyLocale="en" storyCatalog={publicEnglish} homeCatalog={{}} />
    );
    expect(container.querySelectorAll(
      `[role="group"][aria-label="${chromeEnglish["chrome.view"]}"] > button`
    )).toHaveLength(0);
    expect(container.querySelector(".canvasViewport, .thread, .split, .map")).toBeNull();
    expect(container.querySelector("[data-public-explore], [data-public-path], [data-public-side]")).toBeNull();
    expect(container.textContent).toContain("The public graph remains readable.");
    // public-f1: the engine's own words for the snapshot's kind are not shown to a stranger.
    expect(container.textContent).not.toContain("predates argument-tree publishing");
  });
});
