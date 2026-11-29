import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DebateCanvas } from "../../apps/ui/components/DebateCanvas.js";
import {
  contractNodesById,
  debateDetailFromAnswer
} from "../../apps/ui/lib/v3/adapter.js";
import type { DebateNode } from "../../apps/ui/lib/types.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import debateViewsEnglish from "../../apps/ui/messages/en/debateViews.json" with { type: "json" };

const noop = () => {};
// The redesign names a point's maker as the house and the exact model id (build/app/screens/15-classic.js).
const IDENTITY = "OpenAI gpt-5";

function renderedCanvas(): string {
  const answer = buildFairShapedAnswer();
  const projected = debateDetailFromAnswer(answer);
  const scored = projected.tree!.children[0]!;
  const empty: DebateNode = {
    ...scored,
    id: "node:empty",
    claim: "",
    active_generation_id: "generation:empty",
    active_generation: {
      model_id: "gpt-5",
      maker: "OpenAI",
      argument: ""
    },
    maker: "OpenAI",
    children: []
  };
  const typedAbsence: DebateNode = {
    ...scored,
    id: "node:typed-absence",
    claim: "A claim whose maker and score records are absent.",
    active_generation_id: null,
    active_generation: null,
    maker: null,
    children: []
  };
  const root: DebateNode = {
    ...projected.tree!,
    children: [scored, empty, typedAbsence]
  };

  return renderToStaticMarkup(
    <DebateCanvas
      root={root}
      expanded={new Set()}
      selectedNodeId={null}
      v3NodesById={contractNodesById(answer)}
      meta={{ claims: 3, depth: 1, judged: 1, derivedStanding: 1, setAside: 1 }}
      onOpenNode={noop}
      onChallengeNode={noop}
      onToggleExpand={noop}
    />
  );
}

function renderedCard(html: string, nodeId: string): string {
  const start = html.indexOf(`data-node-id="${nodeId}"`);
  expect(start).toBeGreaterThanOrEqual(0);
  const nextCard = html.indexOf('data-node-id="', start + 1);
  const canvasControls = html.indexOf('class="canvasZoomCluster"', start + 1);
  const end = nextCard >= 0 ? nextCard : canvasControls;
  return html.slice(start, end >= 0 ? end : undefined);
}

function renderedCanvasWithIndependence(): string {
  const answer = buildFairShapedAnswer();
  const projected = debateDetailFromAnswer(answer);
  const scored = projected.tree!.children[0]!;
  const sourced: DebateNode = {
    ...scored,
    id: "node:sourced",
    evidence_independence: {
      distinct_source_count: 2,
      pairs: [["nature.com", "LOOKED_UP"], ["replication.org", "RAN"]]
    },
    children: []
  };
  // A node that carries an independence RECORD whose count is zero. This is
  // the boundary the helper guards, and it is distinct from a node with no
  // record at all — only this fixture can prove the `<= 0` arm.
  const zeroSourced: DebateNode = {
    ...scored,
    id: "node:zero-sourced",
    evidence_independence: { distinct_source_count: 0, pairs: [] },
    children: []
  };

  return renderToStaticMarkup(
    <DebateCanvas
      root={{ ...projected.tree!, children: [sourced, zeroSourced] }}
      expanded={new Set()}
      selectedNodeId={null}
      v3NodesById={contractNodesById(answer)}
      meta={{ claims: 2, depth: 1, judged: 1, derivedStanding: 0, setAside: 0 }}
      onOpenNode={noop}
      onChallengeNode={noop}
      onToggleExpand={noop}
    />
  );
}

describe("UI-02e renders the real DebateCanvas gate surface", () => {
  it("shows no numbers about the debate on a card: no sources count, no score badges", () => {
    // The redesign (28 Nov 2026, 15-classic): a point says its side, who made it and what the second opinion was.
    // Sourcing breadth, BASE and FINAL stay in the record (the drawer, the export); none reaches the Tree.
    const html = renderedCanvasWithIndependence();
    expect(html).not.toContain("sources:");
    expect(html).not.toContain("distinct source-domain/method pairs");
    expect(renderedCanvas()).not.toMatch(/BASE \d+%|FINAL \d+%|NO SCORE/);
    expect(renderedCanvas()).not.toContain('data-v3-score="');
  });

  it("draws no census of the tree: the redesign counts nothing about a debate", () => {
    const html = renderedCanvas();
    expect(html).not.toContain(debateViewsEnglish["debateViews.across"]);
    expect(html).not.toContain("judged");
    expect(html).not.toContain("standing on");
  });

  it("pins maker identity at both the empty-state and contentful-card call sites", () => {
    const html = renderedCanvas();

    expect(html.match(new RegExp(`>${IDENTITY}<`, "g"))).toHaveLength(2);
    expect(html.match(/data-maker="OpenAI"/g)).toHaveLength(2);
    expect(html).toContain(debateViewsEnglish["debateViews.noStrongArgument"]);
    expect(html).toContain("No strong argument found.");
    expect(html).toContain("The position claim under test.");
  });

  it("keeps typed maker absence visible instead of collapsing to silence", () => {
    const card = renderedCard(renderedCanvas(), "node:typed-absence");

    expect(card.match(/>House unavailable<\/span>/g)).toHaveLength(1);
    expect(card).toContain('aria-label="No recorded house is available for this argument."');
    // With no completed review the card says so, and names no checking model.
    expect(card).toContain(debateViewsEnglish["debateViews.noSecondOpinionYet"]);
  });
});
