// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, RunEvent } from "@debateai/contract";
import { debateDetailFromAnswer, debateDetailFromRunProjection } from "../../apps/ui/lib/v3/adapter.js";
import { testHttpIdentity } from "../support/httpSession.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import { DebateCanvas } from "../../apps/ui/components/DebateCanvas.js";
import { ModelMetaLine } from "../../apps/ui/components/ModelPresentation.js";
import { SynthesisPanel } from "../../apps/ui/components/SynthesisPanel.js";
import type { DebateNode } from "../../apps/ui/lib/types.js";
import debateViewsEnglish from "../../apps/ui/messages/en/debateViews.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };

const mocks = vi.hoisted(() => ({
  getDebateBundle: vi.fn(),
  streamEvents: vi.fn(),
  readEvents: vi.fn(),
  readLedgerDigest: vi.fn(),
  readRunVisibility: vi.fn(),
  readPublicationReview: vi.fn()
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../apps/ui/lib/api.js")>();
  return {
    ...actual,
    COOKIE_SESSION_MARKER: "cookie-session",
    validateSession: vi.fn().mockResolvedValue(undefined),
    contractClient: {
      readSession: vi.fn(async()=>testHttpIdentity("t1-canvas").authenticated.session),
      streamEvents: mocks.streamEvents,
      readEvents: mocks.readEvents,
      readLedgerDigest: mocks.readLedgerDigest,
      readRunVisibility: mocks.readRunVisibility,
      readPublicationReview: mocks.readPublicationReview
    },
    getDebateBundle: mocks.getDebateBundle
  };
});

vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => <a {...props}>{children}</a>
}));

import DebatePageClient from "../../apps/ui/app/debate/[id]/DebatePageClient.js";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const answer = buildFairShapedAnswer();
const runningRun = {
  run_ref: "run:t1-canvas",
  question_line: answer.question_line,
  state: "RUNNING" as const,
  terminal_reason: null,
  hold_until: null
};
const treeLessDebate = {
  ...debateDetailFromRunProjection(runningRun),
  root_node_id: null,
  tree: null
};

let root: Root | null = null;

async function settleEffects(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mountDebate(initialAnswer: Answer | null): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <DebatePageClient
        id={runningRun.run_ref}
        initialDebate={initialAnswer
          ? debateDetailFromAnswer(initialAnswer)
          : treeLessDebate}
        initialAnswer={initialAnswer}
        initialPending={initialAnswer === null}
        storyLocale="en"
        storyCatalog={publicEnglish}
      />
    );
  });
  await settleEffects();
  return container;
}

async function mountElement(element: ReactNode): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
  await settleEffects();
  return container;
}

describe("chrome and views", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.documentElement.removeAttribute("data-mode");
    localStorage.clear();
    mocks.getDebateBundle.mockReset().mockImplementation(async (
      _id: string,
      _token: string,
      _client: unknown,
      options?: { currentAnswer?: Answer | null }
    ) => options?.currentAnswer
      ? { kind: "served", answer: options.currentAnswer, detail: debateDetailFromAnswer(options.currentAnswer), run: null, floorRead: { floor: null, failed: false } }
      : { kind: "loading", answer: null, detail: treeLessDebate, run: runningRun });
    mocks.readEvents.mockReset().mockResolvedValue([]);
    mocks.readLedgerDigest.mockReset().mockRejectedValue(new Error("not needed by T1 chrome tests"));
    mocks.readRunVisibility.mockReset().mockResolvedValue({ state: "PRIVATE", public_ref: null });
    mocks.readPublicationReview.mockReset().mockResolvedValue({ flagged: false, state: "NONE", categories: [], asks_used: 0, may_ask: false, refusal: null });
    mocks.streamEvents.mockReset().mockImplementation(async (_runRef: string, _emit: (event: RunEvent) => void) => {
      await new Promise<void>(() => {});
    });
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    document.body.replaceChildren();
    document.documentElement.removeAttribute("data-mode");
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("renders the four existing view labels on the owner debate canvas", async () => {
    // PROPERTY (T1-C1-1): the owner debate's view group exposes the four reading-mode labels, now as the design's tab
    // bar under the answer (build/app/screens/15-classic.js `bar`), in the design's order.
    const container = await mountDebate(answer);
    const labels = [...container.querySelectorAll<HTMLButtonElement>('.cl-bar [role="group"][aria-label="View"] button')]
      .map((button) => button.textContent?.trim());

    expect(labels).toEqual(["Tree", "Thread", "Split", "Map"]);
  });

  it("moves aria-pressed across all four view controls", async () => {
    // PROPERTY (T1-C1-2): activating a reading mode moves the existing
    // aria-pressed marker exclusively to that control (and the design's `on` look with it).
    const container = await mountDebate(answer);
    const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('.cl-bar [role="group"] button')];

    expect(buttons()).toHaveLength(4);
    for (const label of ["Tree", "Thread", "Split", "Map"]) {
      await act(async () => buttons().find((button) => button.textContent?.trim() === label)!.click());
      for (const candidate of buttons()) {
        const chosen = candidate.textContent?.trim() === label;
        expect(candidate.getAttribute("aria-pressed"), candidate.textContent ?? "view control").toBe(chosen ? "true" : "false");
        expect(candidate.classList.contains("on")).toBe(chosen);
      }
    }
  });

  it("mounts the matching reference screen for every working navbar choice", async () => {
    // A regression that leaves the tabs working but draws only Tree would keep aria-pressed green; each choice must
    // mount its own designed screen.
    const container = await mountDebate(answer);
    const screens = [
      ["Thread", 'section[aria-label="Thread"] .cl-th'],
      ["Split", 'section.tray[aria-label="Split"]'],
      ["Tree", 'section[aria-label="Tree"] .cl-tree'],
      ["Map", 'section.tray[aria-label="Map"] .cl-mapGrid']
    ] as const;

    for (const [label, selector] of screens) {
      const button = [...container.querySelectorAll<HTMLButtonElement>('.cl-bar [role="group"] button')]
        .find((candidate) => candidate.textContent?.trim() === label)!;
      await act(async () => button.click());
      expect(container.querySelector(selector), `${label} screen`).not.toBeNull();
    }
  });

  it("draws the debate's head row, not a second bar: the question, its state, the page's own tools", async () => {
    // The redesign (28 Nov 2026): the layout's one top bar carries the account, the language and the theme; the page
    // draws the design's head row under it (15-classic `head`). No scoring pill, no mode toggle, no menu of its own.
    const container = await mountDebate(answer);
    const chrome = container.querySelector<HTMLElement>("[data-debate-reference-chrome]");

    expect(chrome?.matches("header.cl-head")).toBe(true);
    expect(chrome?.querySelector("h1.h-page")?.textContent).toBe(answer.question_line);
    expect(chrome?.querySelector(".state")).not.toBeNull();
    expect(chrome?.querySelector('.cl-tools button[aria-label="How it works"]')).not.toBeNull();
    expect(chrome?.querySelector("[data-debate-scoring-pill]")).toBeNull();
    expect(chrome?.querySelector("[data-mode-toggle]")).toBeNull();
    expect(chrome?.querySelector("details")).toBeNull();
    expect(chrome?.querySelector('.ainote.cl-ai[role="note"]')).not.toBeNull();
  });

  it("keeps the head row before a tree exists, with no view tabs yet", async () => {
    // PROPERTY (mount contract): a still-generating debate keeps its question and How it works; the tabs come with the tree.
    const container = await mountDebate(null);

    expect(container.querySelector(".cl-bar")).toBeNull();
    expect(container.querySelector('header.cl-head .cl-tools button[aria-label="How it works"]')).not.toBeNull();
  });
});

describe("card anatomy", () => {
  function answerWithProAndCon(): Answer {
    const position = answer.nodes[0]!;
    const attack = answer.edges[0]!;
    return {
      ...answer,
      nodes: [
        ...answer.nodes,
        {
          ...position,
          node_id: "node:supporter",
          claim: "The supporting claim under test.",
          provenance_ref: "prov:node:supporter",
          defeater_refs: []
        }
      ],
      edges: [
        ...answer.edges,
        {
          ...attack,
          edge_id: "edge:support:1",
          from_node_ref: "node:supporter",
          relation: "support",
          provenance_ref: "prov:edge:support:1"
        }
      ]
    };
  }

  function answerWithEveryReviewState(): Answer {
    const base = answerWithProAndCon();
    const position = base.nodes.find((node) => node.node_id === "node:position")!;
    const attack = base.edges[0]!;
    const unassessed = {
      ...position,
      node_id: "node:unassessed",
      claim: "The cannot-assess review state under test.",
      provenance_ref: "prov:node:unassessed",
      review: {
        ...position.review!,
        outcome: "cannot-assess" as const,
        reasons: ["The reviewer recorded that this claim could not be assessed."]
      },
      defeater_refs: []
    };
    const unreviewed = {
      ...position,
      node_id: "node:unreviewed",
      claim: "The absent review state under test.",
      provenance_ref: "prov:node:unreviewed",
      review: null,
      defeater_refs: []
    };
    return buildFairShapedAnswer({
      nodes: [...base.nodes, unassessed, unreviewed],
      edges: [
        ...base.edges,
        {
          ...attack,
          edge_id: "edge:support:unassessed",
          from_node_ref: unassessed.node_id,
          relation: "support",
          provenance_ref: "prov:edge:support:unassessed"
        },
        {
          ...attack,
          edge_id: "edge:support:unreviewed",
          from_node_ref: unreviewed.node_id,
          relation: "support",
          provenance_ref: "prov:edge:support:unreviewed"
        }
      ]
    });
  }

  function canvasTreeWithRenderStates(): DebateNode {
    const projected = debateDetailFromAnswer(answerWithProAndCon()).tree!;
    const seed = projected.children.find((node) => node.id === "node:position")!;
    const card = (id: string, status: string, claim: string): DebateNode => ({
      ...seed,
      id,
      parent_id: projected.id,
      node_type: "PRO",
      status,
      claim,
      active_generation_id: null,
      active_generation: null,
      maker: null,
      children: []
    });
    return {
      ...projected,
      children: [
        card("node:healthy", "complete", "A healthy completed argument."),
        card("node:empty", "complete", ""),
        card("node:abandoned", "abandoned", "An abandoned argument."),
        card("node:failed", "failed", "A failed argument.")
      ]
    };
  }

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.documentElement.removeAttribute("data-mode");
    localStorage.clear();
    mocks.getDebateBundle.mockReset().mockImplementation(async (
      _id: string,
      _token: string,
      _client: unknown,
      options?: { currentAnswer?: Answer | null }
    ) => options?.currentAnswer
      ? { kind: "served", answer: options.currentAnswer, detail: debateDetailFromAnswer(options.currentAnswer), run: null, floorRead: { floor: null, failed: false } }
      : { kind: "loading", answer: null, detail: treeLessDebate, run: runningRun });
    mocks.readEvents.mockReset().mockResolvedValue([]);
    mocks.readLedgerDigest.mockReset().mockRejectedValue(new Error("not needed by T1 card-anatomy tests"));
    mocks.readRunVisibility.mockReset().mockResolvedValue({ state: "PRIVATE", public_ref: null });
    mocks.readPublicationReview.mockReset().mockResolvedValue({ flagged: false, state: "NONE", categories: [], asks_used: 0, may_ask: false, refusal: null });
    mocks.streamEvents.mockReset().mockImplementation(async (_runRef: string, _emit: (event: RunEvent) => void) => {
      await new Promise<void>(() => {});
    });
  });

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount());
      root = null;
    }
    document.body.replaceChildren();
    document.documentElement.removeAttribute("data-mode");
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("maps all completed review outcomes and absence to four distinct compact states", async () => {
    // PROPERTY (T1-C2-5): data-review is a total, collision-free rendering of
    // agree, dispute, cannot-assess, and no review.
    const container = await mountDebate(answerWithEveryReviewState());
    const expected = [
      ["node:position", "agree", "agreed"],
      ["node:defeater", "dispute", "disputed"],
      ["node:unassessed", "cannot-assess", "unassessed"],
      ["node:unreviewed", "absent", "absent"]
    ] as const;
    const rendered: string[] = [];

    for (const [nodeId, raw, compact] of expected) {
      const mark = container.querySelector<HTMLElement>(
        `[data-node-id="${nodeId}"] [data-review]`
      );
      expect(mark, `${nodeId} review mark`).not.toBeNull();
      expect(mark?.dataset.nodeReview).toBe(raw);
      expect(mark?.dataset.review).toBe(compact);
      rendered.push(mark!.dataset.review!);
    }

    expect(new Set(rendered).size).toBe(4);
  });

  it("labels every review state in plain words beside the checking model", async () => {
    // PROPERTY (V's ruling of 2026-09-28, wording column C): the compact mark
    // says what the second model concluded in the reader's words, never the
    // engine's "REVIEW <OUTCOME>" vocabulary, and names the model that checked;
    // with no completed review the checker's house is an honest absence.
    const container = await mountDebate(answerWithEveryReviewState());
    // The checker is the REVIEWER's house, never the author's: node:position is
    // written by OpenAI and checked by Reviewer-B (support/v2uiFixtures.ts).
    const expected = [
      ["node:position", "Second opinion: agrees", "Reviewer-B"],
      ["node:defeater", "Second opinion: disagrees", "Reviewer-A"],
      ["node:unassessed", "Second opinion: unsure", "Reviewer-B"],
      ["node:unreviewed", "No second opinion yet", undefined]
    ] as const;

    for (const [nodeId, label, reviewer] of expected) {
      const mark = container.querySelector<HTMLElement>(
        `[data-node-id="${nodeId}"] [data-review]`
      );
      expect(mark, `${nodeId} review mark`).not.toBeNull();
      expect(mark?.textContent).toContain(label);
      expect(mark?.textContent).not.toMatch(/REVIEW/);
      // The model that checked follows the words (15-classic `rev1`); with no review there is none.
      const checker = mark?.querySelector<HTMLElement>("[data-maker]");
      expect(checker?.dataset.maker).toBe(reviewer);
    }
  });

  it("names every maker by its house and exact model id, with no colour of its own", async () => {
    // The redesign (28 Nov 2026, 15-classic): "OpenAI gpt-5.6-sol". Inside a debate blue and orange mean For and
    // Against and nothing else, so a model's line carries no coloured dot; the house stays machine-readable.
    const makers = ["Anthropic", "OpenAI", "Google", "xAI", "Alibaba", "Meta", "Mistral", "Unknown House"] as const;
    const container = await mountElement(
      <div>
        {makers.map((maker) => (
          <ModelMetaLine key={maker} maker={maker} modelId={`model:${maker}`} />
        ))}
      </div>
    );
    for (const maker of makers) {
      const line = container.querySelector<HTMLElement>(`[data-maker="${maker}"]`);
      expect(line?.textContent, maker).toBe(`${maker} model:${maker}`);
      expect(line?.querySelector(".modelDot"), maker).toBeNull();
      expect(line?.getAttribute("style"), maker).toBeNull();
    }
  });

  it("draws an empty, a stopped and a failed point as the dashed aside box, a healthy one as a card", async () => {
    // PROPERTY (N5, redrawn 28 Nov 2026): a point that did not finish keeps a look of its own (15-classic `.cl-pt.aside`,
    // the dashed set-aside box), never a healthy card's.
    const tree = canvasTreeWithRenderStates();
    const container = await mountElement(
      <DebateCanvas
        root={tree}
        expanded={new Set()}
        selectedNodeId={null}
        meta={{ claims: 4, depth: 1, judged: 0, derivedStanding: 0, setAside: 0 }}
        onOpenNode={() => {}}
        onToggleExpand={() => {}}
      />
    );
    const card = (nodeId: string) => container.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`);

    expect(card("node:healthy")?.classList.contains("card")).toBe(true);
    expect(card("node:healthy")?.classList.contains("aside")).toBe(false);
    for (const nodeId of ["node:empty", "node:abandoned", "node:failed"]) {
      expect(card(nodeId)?.classList.contains("aside"), nodeId).toBe(true);
    }
    expect(card("node:empty")?.dataset.nodeState).toBe("empty");
    expect(card("node:abandoned")?.textContent).toContain(debateViewsEnglish["debateViews.stoppedPath"]);
    expect(card("node:failed")?.textContent).toContain(debateViewsEnglish["debateViews.failedBranch"]);
    expect(card("node:failed")?.textContent).toContain(debateViewsEnglish["debateViews.generationFailedContinued"]);
  });

});

describe("set-aside and synthesis", () => {
  it("changes the visible set-aside card count when the toggle changes", async () => {
    const projected = debateDetailFromAnswer(answer).tree!;
    const seed = projected.children[0]!;
    const setAside: DebateNode = {
      ...seed,
      id: "node:set-aside",
      parent_id: projected.id,
      claim: "The set-aside path under test.",
      path_status: "abandoned",
      stopping_status: "abandoned",
      children: []
    };
    const container = await mountElement(
      <DebateCanvas
        root={{ ...projected, children: [...projected.children, setAside] }}
        expanded={new Set()}
        selectedNodeId={null}
        meta={{ claims: 3, depth: 1, judged: 2, derivedStanding: 2, setAside: 1 }}
        onOpenNode={() => {}}
        onChallengeNode={() => {}}
        onToggleExpand={() => {}}
      />
    );
    // Without the page's own box (the `showSetAside` prop), the Tree keeps its own "Show set-aside paths" box.
    const toggle = container.querySelector<HTMLInputElement>(
      '[data-tree-view] input[type="checkbox"]'
    );
    const countVisibleSetAside = () => container.querySelectorAll('[data-set-aside="true"]').length;
    const before = countVisibleSetAside();

    expect(toggle, "set-aside toggle").not.toBeNull();
    await act(async () => toggle!.click());
    expect(countVisibleSetAside()).not.toBe(before);
  });

  it("draws the answer on the slab with no lean bar and no number about the debate", async () => {
    // The redesign shows no numbers about a debate (15-classic): the old "Leans" bar and its percentage are gone, and
    // so are the empty strongest-pro / strongest-con cards of the older two-sided format. The verdict stays.
    const container = await mountElement(
      <SynthesisPanel
        ready
        pending={false}
        streaming={false}
        structured={false}
        proClaim="The strongest supporting case."
        conClaim="The strongest opposing case."
        verdict="The verdict under test."
        meta="claude-opus-5"
        lean={{ pct: 62, label: "PRO 62%", source: "dialectical" }}
      />
    );

    expect(container.querySelector(".slab.cl-ans [data-verdict-body]")?.textContent).toBe("The verdict under test.");
    expect(container.textContent).not.toContain("62");
    expect(container.textContent).not.toContain("STRONGEST");
    expect(container.querySelector(".synthLeanBar")).toBeNull();
  });

  it("offers no Challenge and no Regenerate without a challenge callback", async () => {
    // A read-only caller hands no onChallengeNode: the card then offers only Details (no locked stand-in, no emoji),
    // and Regenerate, which never worked, is gone from every card.
    const container = await mountElement(
      <DebateCanvas
        root={debateDetailFromAnswer(answer).tree!}
        expanded={new Set()}
        selectedNodeId={null}
        meta={{ claims: 4, depth: 1, judged: 0, derivedStanding: 0, setAside: 0 }}
        onOpenNode={() => {}}
        onToggleExpand={() => {}}
      />
    );
    const actions = container.querySelector(".cl-acts");

    expect(actions?.textContent).toContain(debateViewsEnglish["debateViews.details"]);
    expect(actions?.textContent).not.toContain(debateViewsEnglish["debateViews.challenge"]);
    expect(container.textContent).not.toContain(debateViewsEnglish["debateViews.regenerate"]);
    expect(container.textContent).not.toContain("🔒");
  });
});
