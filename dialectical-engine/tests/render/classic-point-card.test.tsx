// @vitest-environment jsdom
/*
 * The classic debate's point card, redrawn 28 Nov 2026 (build/app/screens/15-classic.js `box`, `done`, `wait`,
 * `treeRunning`, `thread`). The Tree and the Thread share it. These pin what the card says and does in each state the
 * mock API cannot show: a slot still waiting, the point being written, a set-aside point, a point a person challenged,
 * one whose drawer or popover is open, a position the story says fell, and the running tray's thread.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ContractNode } from "../../apps/ui/lib/v3/adapter.js";
import type { DebateNode } from "../../apps/ui/lib/types.js";
import { DebateCanvas } from "../../apps/ui/components/DebateCanvas.js";
import { DebateThread } from "../../apps/ui/components/DebateThread.js";
import { PositionTitlesContext } from "../../apps/ui/components/PositionTitle.js";
import debateViewsEnglish from "../../apps/ui/messages/en/debateViews.json" with { type: "json" };

const noop = () => undefined;
const words = debateViewsEnglish as Record<string, string>;

function node(id: string, claim: string, nodeType: string, extra: Partial<DebateNode> = {}, children: DebateNode[] = []): DebateNode {
  return {
    id,
    debate_id: "debate:classic",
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
    active_generation: { model_id: "gpt-5.6-sol", maker: "OpenAI" },
    maker: "OpenAI",
    children,
    ...extra
  };
}

const review = (outcome: "agree" | "dispute" | "cannot-assess"): ContractNode["review"] => ({
  outcome,
  reasons: ["Checked."],
  provenance_ref: "prov:review",
  reviewer_lineage: { maker: "Anthropic", model_id: "claude-opus-5" }
} as ContractNode["review"]);

const contract = (id: string, extra: Partial<ContractNode> = {}): ContractNode => ({
  node_id: id,
  claim: id,
  way_of_knowing: "REASONING",
  review: null,
  ...extra
} as ContractNode);

const settled = node("root", "Should we move the family from Bucharest to Cluj for a higher salary?", "ROOT_CLAIM", {}, [
  node("p1", "Yes. The new salary more than covers the higher costs in Cluj.", "CLAIM", {}, [
    node("p1a", "The offer is about 35% above the current salary, after tax.", "PRO", { depth: 2 }),
    node("p1b", "Three-room rents in Cluj are about 30% higher.", "CON", { depth: 2 })
  ]),
  node("p2", "Not now. The first two years cost more than the salary brings.", "CLAIM", {}, [
    node("p2a", "An anonymous forum comment says the employer often refuses hybrid requests.", "CON", {
      depth: 2,
      path_status: "abandoned",
      stopping_status: "abandon",
      stopping_reason_human: "Branch not expanded: it could not move the answer"
    })
  ])
]);

const v3 = new Map<string, ContractNode>([
  ["p1", contract("p1", { review: review("agree") })],
  ["p1a", contract("p1a", { way_of_knowing: "LOOKED_UP", review: review("agree") })],
  ["p1b", contract("p1b", { review: review("dispute") })],
  ["p2", contract("p2", { review: review("cannot-assess") })],
  ["p2a", contract("p2a")]
]);

const titles = { locale: "en", byNodeId: new Map([["p1", "The case for moving at once, argued by GPT"]]) };

function tree(props: Partial<Parameters<typeof DebateCanvas>[0]> = {}, root: DebateNode = settled): Document {
  const html = renderToStaticMarkup(
    <PositionTitlesContext.Provider value={titles}>
      <DebateCanvas root={root} expanded={new Set()} selectedNodeId={null} v3NodesById={v3} showSetAside
        onOpenNode={noop} onChallengeNode={noop} onToggleExpand={noop} {...props} />
    </PositionTitlesContext.Provider>
  );
  return new DOMParser().parseFromString(html, "text/html");
}

const card = (page: Document, id: string) => page.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!;

describe("the Tree's point card", () => {
  it("is the design's tray, question box and living cards, with no box of its own when the page draws it", () => {
    const page = tree();
    const section = page.querySelector('section[aria-label="Tree"]')!;
    expect(section.className).toBe("tray cl-view");
    expect(section.querySelector(":scope > .cl-tree > .cl-pt [role=heading]")?.textContent).toBe(settled.claim);
    expect(section.querySelector('input[type="checkbox"]')).toBeNull();
    expect(section.querySelector(".beam")).toBeNull();
    expect(card(page, "p1").className).toBe("card tight cl-pt");
    expect(card(page, "p1").tagName).toBe("ARTICLE");
  });

  it("says the side, who made it, the way it was known and the second opinion, and offers Challenge and Details", () => {
    const page = tree();
    const point = card(page, "p1a");
    expect(point.querySelector(".cl-ptTop .stance.pro")?.textContent).toBe(words["debateViews.sideFor"]);
    expect(point.querySelector(".cl-ptTop .sm.mut")?.textContent).toBe("OpenAI gpt-5.6-sol");
    expect(point.querySelector(".cl-ptTop .tag")?.textContent).toBe("Looked up");
    expect(point.querySelector("h4, h3")?.className).toBe("cl-claim");
    expect(point.querySelector(".cl-ptFoot [data-review]")?.textContent).toBe(`${words["debateViews.secondOpinionAgrees"]} Anthropic claude-opus-5`);
    expect([...point.querySelectorAll(".cl-acts button")].map((button) => button.textContent)).toEqual([
      words["debateViews.challenge"],
      words["debateViews.details"]
    ]);
    expect(card(page, "p1b").querySelector(".stance.con")?.textContent).toBe(words["debateViews.sideAgainst"]);
    // A position: its title in place of the model line, its claim set as the design's question type.
    expect(card(page, "p1").querySelector("[data-position-title]")?.textContent).toBe("The case for moving at once, argued by GPT");
    expect(card(page, "p1").querySelector("h3")?.className).toBe("q");
    expect(card(page, "p2").querySelector(".cl-ptTop .sm.mut")?.textContent).toBe("OpenAI gpt-5.6-sol");
  });

  it("draws a set-aside point dashed, with its reason, when the set-aside paths are shown", () => {
    const shown = tree();
    expect(card(shown, "p2a").classList.contains("aside")).toBe(true);
    expect(card(shown, "p2a").textContent).toContain(words["debateViews.setAside"]);
    expect(card(shown, "p2a").textContent).toContain("Branch not expanded: it could not move the answer");
    expect(card(shown, "p2a").querySelector("[data-review]")?.textContent).toBe(words["debateViews.noSecondOpinionYet"]);
    expect(card(tree({ showSetAside: false }), "p2a")).toBeNull();
  });

  it("marks the point a person acts on: its drawer open, its Challenge open, the badge a person set", () => {
    expect(card(tree({ openNodeId: "p1a" }), "p1a").className).toBe("card tight cl-pt on");
    const held = card(tree({ challengeNodeId: "p1" }), "p1");
    expect(held.className).toBe("card tight cl-pt on cl-held");
    expect(held.querySelector("#canvas-challenge-p1")?.getAttribute("aria-expanded")).toBe("true");
    expect(card(tree(), "p1").querySelector("#canvas-challenge-p1")?.hasAttribute("aria-expanded")).toBe(false);
    const badged = card(tree({ scrutiny: { p1: "working" } }), "p1");
    expect(badged.classList.contains("on")).toBe(true);
    expect(badged.querySelector(".tag.ink")?.textContent).toBe("Investigating");
    expect(card(tree({ scrutiny: { p1: "refuted" } }), "p1").querySelector(".tag.ink")?.textContent).toBe("Refuted");
  });

  it("says Didn't hold only on a position the story says fell", () => {
    const page = tree({ fellNodeIds: new Set(["p2"]) });
    expect(card(page, "p2").querySelector(".tw.t-failed")?.textContent).toBe(words["debateViews.didntHold"]);
    expect(card(page, "p1").querySelector(".tw")).toBeNull();
  });

  it("while the debate runs: the tray's thread, a slot still waiting, the point being written, a finished point rising", () => {
    const running = node("root", settled.claim, "ROOT_CLAIM", { status: "generating" }, [
      node("p1", "Yes. The new salary more than covers the higher costs in Cluj.", "CLAIM", {}, [
        node("p1a", "", "PRO", { depth: 2, status: "pending", active_generation: null })
      ]),
      node("p2", "Not now.", "CLAIM", { status: "generating", active_generation: { model_id: "claude-opus-5", maker: "Anthropic", argument: "Not now. The first two years cost more than" } })
    ]);
    const page = tree({ v3NodesById: null }, running);
    const section = page.querySelector('section[aria-label="Tree"]')!;
    expect(section.className).toBe("tray cl-view cl-live");
    expect(section.querySelector(":scope > .beam")).not.toBeNull();
    const waiting = card(page, "p1a");
    expect(waiting.className).toBe("cl-pt");
    expect(waiting.querySelectorAll(".sk[aria-hidden=true]")).toHaveLength(2);
    expect(waiting.querySelector(".srOnly:not([role])")?.textContent).toBe("Loading…");
    const writing = card(page, "p2");
    expect(writing.className).toBe("cl-pt");
    expect(writing.querySelector(".q")?.textContent).toBe("Not now. The first two years cost more than");
    expect(writing.querySelector(".cl-cur[aria-hidden=true]")).not.toBeNull();
    expect(writing.querySelector(".state.run")?.textContent).toBe(words["debateViews.generating"]);
    expect(card(page, "p1").className).toBe("card tight cl-pt cl-in");
    expect(card(page, "p1").querySelector("[data-review]")?.textContent).toBe(words["debateViews.noSecondOpinionYet"]);
  });

  it("marks every AI-written point and never the person's question", () => {
    const page = tree();
    for (const id of ["p1", "p1a", "p1b", "p2"]) expect(card(page, id).getAttribute("data-ai-generated"), id).toBe("true");
    expect(card(page, "root").closest("[data-ai-generated]")).toBeNull();
  });
});

describe("the Thread's point card", () => {
  function thread(): Document {
    const html = renderToStaticMarkup(
      <DebateThread root={settled} expanded={new Set()} collapsed={new Set()} v3NodesById={v3}
        onOpenNode={noop} onChallengeNode={noop} onToggleExpand={noop} onToggleCollapse={noop} />
    );
    return new DOMParser().parseFromString(html, "text/html");
  }

  it("is one column under the question, with the line that says how to read it", () => {
    const page = thread();
    const column = page.querySelector('section[aria-label="Thread"] > .cl-th')!;
    expect(column.querySelector(":scope > .cl-pt .sm.mut:last-child")?.textContent).toBe(words["debateViews.followArgumentLinesNote"]);
    expect(column.querySelectorAll(":scope > ul > li")).toHaveLength(2);
    expect(column.querySelector('li.for [data-node-id="p1a"]')).not.toBeNull();
    expect(column.querySelector('li.con [data-node-id="p1b"]')).not.toBeNull();
  });

  it("words the second opinion as the review line, and says when there is none", () => {
    const page = thread();
    expect(card(page, "p1a").querySelector("[data-review]")?.textContent).toBe(`${words["debateViews.reviewAgreedByLead"]} Anthropic claude-opus-5`);
    expect(card(page, "p1b").querySelector("[data-review]")?.textContent).toBe(`${words["debateViews.reviewDisputedByLead"]} Anthropic claude-opus-5`);
    expect(card(page, "p2").querySelector("[data-review]")?.textContent).toBe(`${words["debateViews.reviewCouldNotAssessLead"]} Anthropic claude-opus-5`);
    expect(card(page, "p2a").querySelector("[data-review]")?.textContent).toBe(words["debateViews.noSecondOpinionYet"]);
    expect(page.body.textContent).not.toMatch(/REVIEW|BASE|FINAL/);
  });
});
