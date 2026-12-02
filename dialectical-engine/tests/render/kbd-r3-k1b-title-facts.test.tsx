// @vitest-environment jsdom
/*
 * Keyboard audit round 2, wave 3 (2026-11-12): facts a sighted keyboard user never saw, because they lived only in a
 * `title` tooltip (a keyboard never opens one).
 * - DEB1-11: the Tree's score pills (strength kind, uncertainty drivers, V3's exact percentage, the no-score reason) and
 *   the debate page's cut completion reason. The argument's drawer now says each pill's sentence, in the same words.
 * - CSS-7: the synthesis lean's source, and the reason on the drawer's two switched-off feedback buttons.
 * - CHR1-6: the model names on a library row's dots.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Node as ContractNode } from "@debateai/contract";
import { NodeDetailDrawer } from "../../apps/ui/components/NodeDetailDrawer.js";
import { SynthesisPanel } from "../../apps/ui/components/SynthesisPanel.js";
import { DebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import type { DebateNode, DebateSummary, NodeScoringPayload } from "../../apps/ui/lib/types.js";
import { formatScorePercent, formatStrengthPill } from "../../apps/ui/lib/scoringFormat.js";
import { v3ScorePercentage } from "../../apps/ui/lib/v3/adapter.js";
import composeEnglish from "../../apps/ui/messages/en/compose.json" with { type: "json" };
import debateDrawersEnglish from "../../apps/ui/messages/en/debateDrawers.json" with { type: "json" };
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import timeEnglish from "../../apps/ui/messages/en/time.json" with { type: "json" };
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

const COMPOSE = composeEnglish as Readonly<Record<string, string>>;
const DRAWERS = debateDrawersEnglish as Readonly<Record<string, string>>;

const argumentNode: DebateNode = {
  id: "node:k1b", debate_id: "debate:k1b", parent_id: "node:root", node_type: "PRO", label: null, lens: null, depth: 1, position: 0,
  claim: "The claim under test.", status: "complete", materialized_path: "0.0", active_generation_id: "generation:k1b",
  active_generation: { model_id: "gpt-5.6-sol", maker: "OpenAI", argument: "The argument." }, maker: "OpenAI", children: []
};
const rootNode: DebateNode = { ...argumentNode, id: "node:root", parent_id: null, node_type: "ROOT_CLAIM", depth: 0 };

// Only the fields the drawer and the card pills read.
const scoring = {
  node_id: argumentNode.id,
  scores: { strength: 0.72, uncertainty: 0.48, impact: 0.5 },
  labels: { strength_label: "strong", uncertainty_label: "medium", impact_label: "medium" },
  uncertainty_drivers: [{ code: "no_evidence_refs", label: "no external evidence" }, { code: "ambiguity", label: "ambiguous wording" }],
  uncertainty_source: "heuristic",
  strength_kind: "argument_only",
  rationale: { short: "" },
  holes: [],
  fatal_flags: [],
  recommended_investigations: []
} as unknown as NodeScoringPayload;

let root: Root | null = null;
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
async function render(element: ReactElement): Promise<HTMLDivElement> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
  return container;
}
function drawer(extra: Partial<Parameters<typeof NodeDetailDrawer>[0]> = {}): ReactElement {
  return (
    <NodeDetailDrawer
      node={argumentNode}
      token={null}
      onClose={() => undefined}
      onFocusRecommendationNode={() => false}
      canFocusRecommendationNode={() => false}
      onQueued={() => undefined}
      onError={() => undefined}
      onAuthRejected={() => undefined}
      {...extra}
    />
  );
}
/** Text a sighted reader sees: not inside a `title`, an `aria-label` or a visually hidden span. */
const visibleText = (container: HTMLElement): string => {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(".srOnly").forEach((element) => element.remove());
  return copy.textContent ?? "";
};

describe("DEB1-11: the drawer says what the Tree's score pills say only in their tooltip", () => {
  // The redesign (build/app/screens/15-classic.js) shows no numbers about a debate: the Tree's cards carry no score
  // pills. The per-node scoring record (which today's engine never sends: lib/api.ts getDebateScoring is a typed
  // absence) keeps its facts in the drawer's folds as plain sentences, never as an abbreviation or a raw source.
  it("V2 scores: the strength kind's sentence and the uncertainty's drivers, without the abbreviation or the source", async () => {
    const strengthTitle = formatStrengthPill("argument_only", formatScorePercent(0.72)).title!;
    const container = await render(drawer({ scoring }));
    const seen = visibleText(container);
    expect(seen).toContain(strengthTitle);
    expect(seen).toContain("no external evidence; ambiguous wording");
    expect(seen).not.toContain("UNC");
    expect(seen).not.toContain("heuristic");
  });

  it("V3 scores: the drawer shows no percentage, nor the pills' sentences with ids and kinds", async () => {
    const base = buildFairShapedAnswer().nodes[0]! as ContractNode;
    const v3: ContractNode = { ...base, base_score: { ...base.base_score, value: 0.6234917 } };
    const container = await render(drawer({ v3 }));
    expect(visibleText(container)).not.toContain(v3ScorePercentage(0.6234917).detail);
    expect(visibleText(container)).not.toContain(v3ScorePercentage(v3.final_strength!.value).detail);
    expect(visibleText(container)).not.toContain(base.base_score.replay_handle);
    expect(visibleText(container)).not.toContain(base.base_score.source);
    expect(container.querySelector("[data-v3-score-detail]")).toBeNull();
  });

  it("no score: the question line's reason, in plain words", async () => {
    const question = await render(drawer({ node: rootNode }));
    expect(visibleText(question)).toContain(DRAWERS["debateDrawers.node.noScore.question"]);
    expect(visibleText(question)).not.toContain(COMPOSE["compose.v3.score.questionHasNoScore"]);
  });
});

describe("DEB1-11: a card with no score says why in its drawer, not only in the pill's tooltip", () => {
  // The page knows which of the two it is (lib/v3/adapter.ts v3NodeScoreState) and hands the drawer the reason.
  // Fix round (B1): the reason in plain words of the drawer's own catalog, not the pill tooltip's ("V3", "served answer").
  it.each([
    ["NO_SERVED_ANSWER", "debateDrawers.node.noScore.notYet", "compose.v3.score.answerHasNoScoreYet"],
    ["NODE_ABSENT_FROM_SERVED_ANSWER", "debateDrawers.node.noScore.notInAnswer", "compose.v3.score.cardHasNoScore"]
  ] as const)("%s: the reason shows in the drawer in plain words", async (reason, key, tooltipKey) => {
    const container = await render(drawer({ scoreAbsence: reason }));
    const lines = [...container.querySelectorAll("[data-no-score-reason]")].map((line) => line.textContent);
    expect(lines).toContain(DRAWERS[key]);
    expect(visibleText(container)).not.toContain(COMPOSE[tooltipKey]);
    expect(visibleText(container)).not.toContain("V3");
  });

  it("no reason handed over and not the question card: nothing is claimed", async () => {
    const container = await render(drawer());
    const text = container.textContent ?? "";
    for (const key of ["debateDrawers.node.noScore.notYet", "debateDrawers.node.noScore.notInAnswer", "debateDrawers.node.noScore.question"]) {
      expect(text).not.toContain(DRAWERS[key]);
    }
  });

  it("the debate page hands the drawer the same state the Tree's card shows", () => {
    const page = readFileSync(resolve(process.cwd(), "apps/ui/app/debate/[id]/DebatePageClient.tsx"), "utf8");
    expect(page).toMatch(/scoreAbsence=\{v3ScoreAbsenceOf\(v3NodeScoreState\(detailNode, v3NodeById\)\)\}/);
  });
});

describe("CSS-7: the drawer's switched-off feedback buttons", () => {
  // The redesign drops the two feedback buttons that never worked (build/app/screens/15-classic.js ClassicPoint), and
  // the line that said why with them: no control is left that a keyboard meets switched off.
  it("are gone, with the line that explained them", async () => {
    const container = await render(drawer({ scoring }));
    expect(container.querySelector('[data-scoring-feedback="user-feedback"]')).toBeNull();
    expect(container.textContent).not.toContain(DRAWERS["debateDrawers.node.scoringFeedbackUnavailable"]);
    expect([...container.querySelectorAll("button")].filter((button) => button.disabled)).toHaveLength(0);
  });
});

describe("CSS-7: the synthesis lean's source", () => {
  const view = {
    ready: true, pending: false, streaming: false, structured: false, proClaim: "Pro.", conClaim: "Con.", verdict: "Verdict.", meta: "",
    lean: { pct: 60, label: "Pro", source: "structural" as const }
  };
  // The redesign shows no numbers about a debate, so the "Leans" bar is gone, and with it the source that a tooltip
  // carried: nothing is said only on hover.
  it("has no lean bar left to describe, and no tooltip", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<SynthesisPanel {...view} />);
    expect(host.textContent).not.toContain("60");
    expect(host.textContent).not.toContain(DRAWERS["debateDrawers.synthesis.leanStructuralTitle"]);
    expect(host.querySelector("[title]")).toBeNull();
  });
});

describe("CHR1-6: a library row says how many AI models argued, where a keyboard reaches it", () => {
  it("the card shows the count as text, with no model's name and no dots' tooltips", () => {
    const debate = {
      id: "run:k1b", topic: "A library question", status: "complete", created_at: "2026-11-12T10:00:00.000Z", completed_at: null,
      models: ["claude-sonnet-4", "gpt-5.6-sol"]
    } as DebateSummary;
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <>{DebatesBuffer({ debates: [debate], catalog: homeEnglish, timeCatalog: timeEnglish, locale: "en", checkingLabel: "Checking" })}</>
    );
    // The redesign (build/app/screens/20-lists-report.js, Library): the card's quiet line under the question says how many
    // AI models argued, always on screen (no dots, no tooltip), so a keyboard and a screen reader meet it with the card. No
    // model is named on a card.
    const card = host.querySelector<HTMLElement>("[data-library-row]")!;
    const meta = card.querySelector<HTMLElement>(".lb-meta")!;
    expect(meta).not.toBeNull();
    expect(meta.textContent).toBe("2 AI models");
    expect(card.textContent).not.toMatch(/Claude|GPT|sonnet|gpt-/iu);
    expect(card.querySelector("a.cardLink")!.compareDocumentPosition(meta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.querySelector(".libDots, [title]")).toBeNull();
  });
});

describe("the CSS that shows these lines to a keyboard user", () => {
  // The redesign's stylesheets (app/design/app.css holds the kit's state line; 15-classic.css the classic page).
  const css = ["app.css", "screens/15-classic.css"]
    .map((file) => readFileSync(resolve(import.meta.dirname, `../../apps/ui/app/design/${file}`), "utf8"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  it("the completion reason in the debate's head row is said in the state line itself and wraps, never cut", () => {
    // The page puts the reason in the head row's state line (kit State, its `extra`), as visible text.
    const page = readFileSync(resolve(process.cwd(), "apps/ui/app/debate/[id]/DebatePageClient.tsx"), "utf8");
    expect(page).toContain("<span role=\"status\" title={completionReason}>{completionReason}</span>");
    for (const match of css.matchAll(/([^{}]*\.state\b[^{}]*)\{([^}]*)\}/g)) {
      expect(match[2], match[1]!.trim()).not.toMatch(/white-space:\s*nowrap|line-clamp|text-overflow/);
    }
    for (const match of css.matchAll(/([^{}]*\.cl-head\b[^{}]*)\{([^}]*)\}/g)) {
      expect(match[2], match[1]!.trim()).not.toMatch(/white-space:\s*nowrap|line-clamp|text-overflow/);
    }
  });
});
