import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Answer } from "@debateai/contract";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShape, resolveDebateShapeV2 } from "@debateai/register";
import { publicCostEnvelopeBasis } from "@debateai/serve";
import { AnswerHonestyDrawer } from "../../apps/ui/components/AnswerHonestyDrawer.js";
import { createLiveRunState } from "../../apps/ui/lib/v3/liveEvents.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

const MESSAGES = resolve(process.cwd(), "apps/ui/messages");
const catalog = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(MESSAGES, locale, `${namespace}.json`), "utf8")) as Record<string, string>;
const noop = () => {};

function answerWith(comparison: Answer["judges_comparison"]): Answer {
  const base = buildFairShapedAnswer();
  const position = base.nodes.find((node) => node.node_id === "node:position")!;
  const second = { ...position, node_id: "node:position-b", claim: "The second position.", final_strength: { ...position.final_strength!, value: 0.3 } };
  return { ...base, nodes: [...base.nodes, second], ...(comparison === undefined ? {} : { judges_comparison: comparison }) };
}

function drawer(answer: Answer, locale: "en" | "ro" = "en"): string {
  return renderToStaticMarkup(
    <AnswerHonestyDrawer
      answer={answer} live={createLiveRunState()} ledgerDigest={null} ledgerError={null} inspection={null}
      inspectionError={null} onShowInspection={noop} onUnlinkMemory={noop} actionState={null} investigationInput={{}}
      onInvestigationInput={noop} onRecordInvestigation={noop}
      answerExport={{ available: false, reason: "LEDGER_DIGEST_PENDING", message: "Test-layer export pending." }}
      token={null} onClose={noop} catalog={catalog(locale, "misc")} debateChromeCatalog={catalog(locale, "debateChrome")}
    />
  );
}
const visible = (html: string): string => html.replace(/<[^>]*>/gu, " ").replace(/&#x27;/gu, "'").replace(/&quot;/gu, '"').replace(/&amp;/gu, "&");
const fill = (text: string, values: Record<string, number>) => text.replace(/\{([A-Za-z]+)\}/gu, (_m, name: string) => String(values[name]));

// No `as const` (pre-flight PF-R2b4.10): Answer["judges_comparison"] takes mutable arrays.
const COMPARISON: NonNullable<Answer["judges_comparison"]> = { judges_seated: 3, judges_counted: 2, answers: [
  { root_node_id: "node:position-b", honest_score: 0.3, judges_chose: 2, same_answer_as: [] },
  { root_node_id: "node:position", honest_score: 0.41, judges_chose: 0, same_answer_as: [] }
] };

describe("R2 honesty panel: how the answers compared", () => {
  it("names each answer by its statement, draws its case as a bar, and says how many counted choices picked it", () => {
    const en = catalog("en", "misc");
    const html = drawer(answerWith(COMPARISON));
    const text = visible(html);
    expect(text).toContain(en["misc.answerHonesty.comparison.title"]);
    expect(text).toContain(en["misc.answerHonesty.comparison.intro"]);
    expect(text).toContain(fill(en["misc.answerHonesty.comparison.counted"]!, { counted: 2, seated: 3 }));
    expect(text).toContain(en["misc.answerHonesty.comparison.notCounted"]);
    expect(text).not.toContain(en["misc.answerHonesty.comparison.noneCounted"]);
    expect(text.indexOf("The second position.")).toBeLessThan(text.indexOf("The position claim under test."));
    expect(text).toContain(fill(en["misc.answerHonesty.comparison.chosen"]!, { chose: 2, counted: 2 }));
    expect(text).toContain(fill(en["misc.answerHonesty.comparison.chosen"]!, { chose: 0, counted: 2 }));
    // The score is a bar, never a printed number.
    expect(html.match(/<meter class="cl-meter"/gu)).toHaveLength(2);
    expect(html).toContain(`aria-label="${en["misc.answerHonesty.comparison.strength"]}"`);
    // Screen readers hear the word, never the number (ruling PF-R2b4.7 (b); the owner may choose otherwise at O1).
    expect(html.split(`aria-valuetext="${en["misc.answerHonesty.comparison.strength"]}"`)).toHaveLength(3);
    expect(html).not.toContain("aria-valuenow");
    expect(text).not.toMatch(/0\.41|0\.3\b|41\s?%/u);
  });

  // Ruling W1 (R2b whole-branch review I1), the review's probe: A and B counted as the same answer, one choice each, C
  // one choice; A is served (a majority). The panel shows A with B, one sentence, one combined count, first.
  it("shows answers counted as the same together, with one sentence and one combined count, the served answer's group first", () => {
    const en = catalog("en", "misc");
    const base = answerWith(undefined);
    const third = { ...base.nodes.find((node) => node.node_id === "node:position-b")!, node_id: "node:position-c", claim: "The third position." };
    const html = drawer({ ...base, nodes: [...base.nodes, third], judges_comparison: { judges_seated: 3, judges_counted: 3, answers: [
      { root_node_id: "node:position", honest_score: 0.5, judges_chose: 1, same_answer_as: ["node:position-b"] },
      { root_node_id: "node:position-b", honest_score: 0.4, judges_chose: 1, same_answer_as: ["node:position"] },
      { root_node_id: "node:position-c", honest_score: 0.6, judges_chose: 1, same_answer_as: [] }
    ] } });
    const text = visible(html);
    const section = html.slice(html.indexOf(`aria-label="${en["misc.answerHonesty.comparison.title"]}"`));
    const items = [...section.slice(0, section.indexOf("</section>")).matchAll(/<li data-honesty-item="true">(.*?)<\/li>/gsu)]
      .map((match) => visible(match[1]!));
    expect(items).toHaveLength(2);
    expect(items[0]).toContain("The position claim under test.");
    expect(items[0]).toContain("The second position.");
    expect(items[0]).toContain(en["misc.answerHonesty.comparison.sameAnswer"]);
    expect(items[0]).toContain(fill(en["misc.answerHonesty.comparison.chosen"]!, { chose: 2, counted: 3 }));
    expect(items[1]).toContain("The third position.");
    expect(items[1]).not.toContain(en["misc.answerHonesty.comparison.sameAnswer"]);
    expect(items[1]).toContain(fill(en["misc.answerHonesty.comparison.chosen"]!, { chose: 1, counted: 3 }));
    expect(text.split(en["misc.answerHonesty.comparison.sameAnswer"]!)).toHaveLength(2);
    // Each answer keeps its own bar; every choice was counted, so no "does not count" sentence.
    expect(html.match(/<meter class="cl-meter"/gu)).toHaveLength(3);
    expect(text).not.toContain(en["misc.answerHonesty.comparison.notCounted"]);
  });

  it("says no choice counted when none did, and draws no bar for an answer without a strength", () => {
    const en = catalog("en", "misc");
    const html = drawer(answerWith({ judges_seated: 2, judges_counted: 0, answers: [
      { root_node_id: "node:position", honest_score: null, judges_chose: 0, same_answer_as: [] }
    ] }));
    expect(visible(html)).toContain(en["misc.answerHonesty.comparison.noneCounted"]);
    expect(visible(html)).not.toContain(en["misc.answerHonesty.comparison.notCounted"]);
    expect(html).not.toContain("<meter");
  });

  it("speaks the page's language", () => {
    const ro = catalog("ro", "misc");
    expect(visible(drawer(answerWith(COMPARISON), "ro"))).toContain(ro["misc.answerHonesty.comparison.title"]);
  });

  it("shows nothing new on an answer without the comparison (engine 1)", () => {
    const en = catalog("en", "misc");
    const html = drawer(answerWith(undefined));
    expect(visible(html)).not.toContain(en["misc.answerHonesty.comparison.title"]);
    expect(html).not.toContain("cl-meter");
  });
});

describe("the drawer's basis line prints only the receipt's members the page knows", () => {
  const withBasis = (basis: Record<string, unknown>): string => {
    const base = answerWith(undefined);
    return visible(drawer({ ...base, cost_envelope: { ...base.cost_envelope, basis } }));
  };
  /** The receipt as the API's answer read sends it (packages/serve). */
  const sent = (basis: Readonly<Record<string, unknown>>) => JSON.parse(JSON.stringify(publicCostEnvelopeBasis(basis))) as Record<string, unknown>;
  const TERMS = { maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1, maxCooldownHoldsPerRun: 2, branchingFactor: 2,
    compositionSegmentCap: 3, fixedOrgansPerComposition: 5, reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, panelSize: 4 };
  const POLICY = debateShapePolicyStartValues();
  const SETTINGS = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const;
  const PATHS = resolveDebateShapeV2(POLICY, "plus", { ...SETTINGS, paths: 5, pathsSource: "MENU" }, 4);
  const endGame = sent(computeStructuralCeilingBasis({ ...TERMS, depth: 1, shapeV2: { ...PATHS, endGameAttackers: 2 } }));

  it("the receipt of an answer that is the thing asked for: no word on who attacked it, nor its sizes' own name; the rest stays", () => {
    // What makes the case: the server does send both.
    expect(JSON.stringify(endGame)).toMatch(/attack_sites.*-end-game/u);
    const text = withBasis(endGame);
    expect(text).not.toMatch(/end[-_]game|attack_sites/iu);
    const { formula_version: _formula, ...rest } = endGame;
    const { attack_sites: _attacks, ...leg } = endGame.serve_leg as Record<string, unknown>;
    expect(text).toContain(JSON.stringify({ ...rest, serve_leg: leg }));
  });

  it("every ordinary receipt prints as before, byte for byte: each formula minted today, and every form of the two retired ones", () => {
    const retiredV3 = (serve_leg: Record<string, unknown>) => ({ kind: "COMPUTED_STRUCTURAL_CEILING", max_model_attempts: 90, panel_size: 2, depth: 1,
      per_site_attempts: { judge: 3, organ: 3, panel_member: 3, cooldown_site: 7 }, call_sites: { author: 3, panel: 3, reviewer: 3, serve: 6 },
      serve_leg, hold_cap: 2, final_retry_attempts: 1, formula_version: "DR-184-v3", bounds_source_ref: "engine-exports+register" });
    const ordinary = {
      plain: sent(computeStructuralCeilingBasis({ ...TERMS, depth: 3 })),
      backup: sent(computeStructuralCeilingBasis({ ...TERMS, depth: 3, backupSequencesProvisioned: 1 })),
      shaped: sent(computeStructuralCeilingBasis({ ...TERMS, depth: 3, shape: resolveDebateShape({ policy: POLICY, plan: "plus", makers: 4, settings: SETTINGS })! })),
      paths: sent(computeStructuralCeilingBasis({ ...TERMS, depth: 1, shapeV2: PATHS })),
      retiredV3: retiredV3({ composition_sites: 5, synthesis_loop_sites: 6, selected: "SYNTHESIS_LOOP" }),
      retiredV3Later: retiredV3({ composition_sites: 7, composition_sites_per_round: 5, post_compose_sites_per_run: 2, synthesis_loop_sites: 6,
        selected: "COMPOSITION" }),
      retiredV2: { kind: "COMPUTED_STRUCTURAL_CEILING", max_model_attempts: 42, panel_size: 2, depth: 1, per_site_attempts: { judge: 3, organ: 3 },
        hold_cap: 2, final_retry_attempts: 1, formula_version: "DR-184-v2", bounds_source_ref: "engine-exports+register" }
    };
    expect(new Set(Object.values(ordinary).map((basis) => basis.formula_version)).size).toBe(6);
    for (const [name, basis] of Object.entries(ordinary)) expect(withBasis(basis), name).toContain(JSON.stringify(basis));
  });

  it("a nested member the page does not know is left out, whatever it is called", () => {
    const { formula_version: _formula, ...rest } = sent(computeStructuralCeilingBasis({ ...TERMS, depth: 3 }));
    const text = withBasis({ ...rest, serve_leg: { ...(rest.serve_leg as object), a_later_member: 7 }, call_sites: { ...(rest.call_sites as object), a_later_site: { deep: 1 } },
      a_later_part: { inner: 9 } });
    expect(text).toContain(JSON.stringify(rest));
    expect(text).not.toContain("a_later");
  });
});
