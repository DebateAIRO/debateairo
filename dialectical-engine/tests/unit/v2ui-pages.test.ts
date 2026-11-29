import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  debateHeaderElementIntrinsicWidth,
  measureDebateHeaderCollapse,
  observeDebateHeaderFit,
  readDebateHeaderGeometry,
  shouldCollapseDebateHeaderActions
} from "../../apps/ui/lib/debateHeaderOverflow.js";
import { V3_MISSING_CAPABILITIES } from "../../apps/ui/lib/v3/missingCapabilities.js";

/**
 * UI-01 page-wiring guards. The root suite has no DOM renderer, so these
 * assert on the page SOURCE — the same style V2 used for its own page
 * invariants (app/**\/*.source-test.mjs), but in the ENFORCED root vitest
 * suite (the rev-3 advisory: a node --test [...] glob silently runs zero
 * tests).
 *
 * What they protect: DR-180 leaves risk, budget, and depth on the asker-facing
 * surface while the five machine-owned values are derived and submitted
 * without rendering controls.
 */

function source(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../apps/ui/${relativePath}`, import.meta.url)), "utf8");
}

function englishCatalog(namespace: string): Readonly<Record<string, string>> {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), `apps/ui/messages/en/${namespace}.json`), "utf8")
  ) as Readonly<Record<string, string>>;
}

const english = {
  debateChrome: englishCatalog("debateChrome"),
  debateViews: englishCatalog("debateViews"),
  debateDrawers: englishCatalog("debateDrawers"),
  misc: englishCatalog("misc"),
  settings: englishCatalog("settings")
} as const;

function region(text: string, start: string, end: string): string {
  const startIndex = text.indexOf(start);
  expect(startIndex, `missing region start: ${start}`).toBeGreaterThanOrEqual(0);
  const endIndex = text.indexOf(end, startIndex + start.length);
  expect(endIndex, `missing region end: ${end}`).toBeGreaterThan(startIndex);
  return text.slice(startIndex, endIndex);
}

function buttonBlocksContaining(text: string, label: string): string[] {
  return [...text.matchAll(/<button\b[\s\S]*?<\/button>/g)]
    .map(([block]) => block)
    .filter((block) => block.includes(label));
}

const USER_ASK_FIELDS = [
  { config: "risk_tier", state: "riskTier", source: "page", write: "setRiskTier(value)" },
  { config: "composition_budget_tier", state: "budgetTier", source: "page", write: "setBudgetTier(value as CompositionBudgetTier)" }
] as const;

const MACHINE_ASK_FIELDS = ["decisionScope", "asOf"] as const;

describe("v2-ui /new collects every value the V3 ask requires", () => {
  const newPage = source("app/new/NewDebatePageClient.tsx");
  const defaults = source("app/new/defaults.tsx");

  it.each(USER_ASK_FIELDS)("binds a control the asker can actually fill for $config", (field) => {
    // A controlled input: the state is rendered as a value AND a change
    // handler writes it back. State that is only declared can never be
    // supplied. The control is a segmented pill group rather than a select,
    // so the write arrives as the chosen option's value.
    const controlSource = field.source === "page" ? newPage : defaults;
    expect(controlSource).toMatch(new RegExp(`value=\\{${field.state}\\}`));
    expect(controlSource).toContain(field.write);
  });

  it("gates the submit button on every required ask field, not just the topic", () => {
    const readyLine = newPage.split("\n").find((line) => line.includes("const ready ="));
    expect(readyLine).toBeDefined();
    const readyBlock = newPage.slice(newPage.indexOf("const ready ="), newPage.indexOf("async function submit"));
    for (const field of [...USER_ASK_FIELDS, ...MACHINE_ASK_FIELDS.map((state) => ({ state }))]) {
      expect(readyBlock).toContain(field.state);
    }
  });

  it("DR-180 computes every machine value without rendering the retired disclosure", () => {
    expect(newPage).not.toContain("Advanced");
    expect(newPage).not.toContain("machineOwnedAskFields");
    expect(defaults).not.toContain("MachineOwnedAskFields");
    for (const state of MACHINE_ASK_FIELDS) expect(newPage).toContain(state);
  });

  it("never silently posts V2 controls the V3 ask cannot carry", () => {
    // V2's branching / concurrency / max-token / role-override knobs have no
    // slot in the V3 ask. They may stay on screen (design authority) but must
    // not be packed into a config the ask builder will drop on the floor.
    const submitBlock = region(newPage, "async function submit", "return (");
    for (const dropped of ["branching", "concurrency", "maxTokens", "role_overrides", "adaptive_expansion"]) {
      expect(submitBlock).not.toContain(dropped);
    }
  });

  it("offers the ruled depth range without exposing the computed tripwire", () => {
    expect(newPage).not.toContain("contractClient.readDeployment");
    // S1-1/J6 reconciled with UX-01: the surviving control is a SLIDER, so the
    // ruled range lives in its bounds — and those bounds are read from the
    // contract's single source, not re-declared here. Both intents hold: the
    // range is still offered, and `apps/ui/app/new/page.tsx` holds no second
    // definition of the bound (tests/unit/s1-1-depth-contract.test.ts scans
    // shipped code for exactly that).
    expect(newPage).toContain('from "@debateai/contract"');
    expect(newPage).toMatch(/min=\{EXPANSION_DEPTH_MIN\}\s+max=\{EXPANSION_DEPTH_MAX\}/);
    expect(newPage).not.toMatch(/const\s+DEPTH_(?:MIN|MAX)\s*=/);
    expect(newPage).not.toContain("runCostEnvelope");
    expect(newPage).not.toContain("maxModelAttempts");
    expect(newPage).not.toContain("up to 9 model attempts");
  });
});

describe("v2-ui export never claims a ledger it does not carry (S14 dual gate)", () => {
  const client = source("app/debate/[id]/DebatePageClient.tsx");
  const drawer = source("components/AnswerHonestyDrawer.tsx");

  it("builds the export through one decision that both surfaces share", () => {
    // S14 gated the export affordance on answer AND ledgerDigest
    // (web/app/debate/[id]/DebatePageClient.tsx:109). Restoring that gate in
    // two places by hand is how the toast and the drawer copy drifted apart
    // from the payload in the first place — so there is now ONE decision.
    expect(client).toContain("buildAnswerExport(");
    expect(drawer).toContain("answerExport");
  });

  it("hangs the top-bar Export affordance and its toast off that decision", () => {
    // RED evidence for this rework: the shipped code rendered the affordance
    // on `exportHref && answer` and hardcoded the toast string, so an answer
    // with no ledger digest still offered "Exported answer + honesty + ledger".
    expect(client).not.toContain('showToast("Exported answer + honesty + ledger")');
    expect(client).toMatch(/showToast\(answerExport\.toast\)/);
    expect(client).not.toMatch(/\{exportHref && answer \?/);
  });

  it("never hardcodes the '+ ledger' claim in either surface's label", () => {
    for (const [name, text] of [
      ["DebatePageClient", client],
      ["AnswerHonestyDrawer", drawer]
    ] as const) {
      const hardcoded = text.match(/(?:Export|Exported) answer \+ honesty \+ ledger/g) ?? [];
      expect(hardcoded, `${name} hardcodes the ledger claim`).toEqual([]);
    }
  });

  it("states WHY the export is missing instead of always blaming a pending load", () => {
    // "Export becomes available once the ledger digest loads" is false when the
    // digest read FAILED — it will never load. The reason must come from the
    // decision, not from a fixed string.
    expect(drawer).not.toContain("Export becomes available once the ledger digest loads.");
    expect(drawer).toMatch(/answerExport\.message/);
  });
});

describe("ordinary debate UI does not probe operator deployment state", () => {
  const client = source("app/debate/[id]/DebatePageClient.tsx");

  it("leaves the privileged hidden-node threshold unavailable without a forbidden request", () => {
    expect(client).not.toContain("contractClient.readDeployment");
    expect(client).not.toContain("hiddenNodeScoreThresholdFromDeployment");
  });
});

describe("v2-ui scoring copy consults the V3 absence rule before crying failure", () => {
  const copy = source("lib/scoringStatusCopy.ts");

  it("asks the V3 layer for a label before falling through to V2's failure copy", () => {
    const unavailableBranch = copy.slice(
      copy.indexOf('if (input.scoringStatus === "unavailable")'),
      copy.indexOf('if (isStaleInputHashMismatch(input))')
    );
    // ADDRESS CHANGE, not a relaxation (FIX-DEBATE-CATALOGS follow-up 2, 2026-09-26): the
    // absence reason is recognised in the reader's compose catalogue.
    expect(unavailableBranch).toContain("v3ScoringStatusLabel(input.reason, input.composeCatalog ?? composeEnglish)");
    const failureCopy = 't(catalog, "debateChrome.scoring.checkFailed")';
    expect(english.debateChrome["debateChrome.scoring.checkFailed"]).toBe("Scoring check failed");
    // The V3 branch must come BEFORE the failure branch, or the label never wins.
    expect(unavailableBranch.indexOf("v3ScoringStatusLabel")).toBeLessThan(
      unavailableBranch.indexOf(failureCopy)
    );
  });

  // lib/scoringResponse.ts is V2-legacy and does not compile under the ROOT
  // program's stricter options, so the root suite cannot import it to exercise
  // formatScoringVisibilityState directly. The DECISION it makes is testable
  // though — v3ScoringStatusLabel lives in the adapter and is covered by
  // v2ui-data-layer.test.ts — so what is pinned here is that this file
  // consults that decision, uses it as the title, and reaches it first.
  it("titles the scoring-insights strip through the same V3 rule (UI-02a)", () => {
    const responseCopy = source("lib/scoringResponse.ts");
    expect(responseCopy).toContain('import { v3ScoringStatusLabel } from "./v3/adapter"');
    // ADDRESS CHANGE, not a relaxation (FIX-DEBATE-CATALOGS follow-up 2, 2026-09-26): the
    // absence reason is recognised in the reader's compose catalogue.
    expect(responseCopy).toContain("const v3ScoringLabel = v3ScoringStatusLabel(reason, input.composeCatalog ?? composeEnglish);");
    expect(responseCopy).toContain("title: v3ScoringLabel,");
    // The V3 branch must be reached before BOTH V2 fall-throughs, or a reason
    // mentioning a model/provider or the generic failure title wins instead.
    expect(responseCopy.indexOf("v3ScoringStatusLabel(reason)")).toBeLessThan(
      responseCopy.indexOf("looksProviderOrTokenRequired(reason)")
    );
    expect(responseCopy.indexOf("v3ScoringStatusLabel(reason)")).toBeLessThan(
      responseCopy.indexOf('title: "Scoring unavailable"')
    );
    // V2's own copy for real failures survives untouched.
    expect(responseCopy).toContain('title: "Scoring unavailable"');
  });
});

describe("UI-02a: the node card shows V3's recorded numbers, in V2's own vocabulary", () => {
  // THE REDESIGN (build/app/screens/15-classic.js `box`, `pointDrawer`): no screen shows numbers about a debate, so the
  // Tree's cards and the argument drawer no longer draw V3's two percentages. What these rows guarded still holds and is
  // pinned where it now lives: the card reads the served contract node, never a raw score field; the one renderer of
  // V3's numbers that is left (ReferenceScoreBadges, components/ReferenceNodeMeta.tsx) still takes its text and its typed
  // absence from the adapter; and the drawer still projects the record through the adapter's rows.
  const adapter = source("lib/v3/adapter.ts");
  const canvas = source("components/DebateCanvas.tsx");
  const meta = source("components/ReferenceNodeMeta.tsx");
  const debatePage = source("app/debate/[id]/DebatePageClient.tsx");
  const drawer = source("components/NodeDetailDrawer.tsx");
  const card = region(meta, "export function PointCard(", "function wayTag(");
  const badges = region(meta, "export function ReferenceScoreBadges(", "type ReviewOutcome");

  it("passes the served answer's contract nodes into the canvas", () => {
    expect(debatePage).toContain("v3NodesById={v3NodeById}");
    // v3NodeById is null while no served answer exists — the canvas must be
    // able to tell "not served yet" from "no V3 data path at all".
    expect(debatePage).toContain("answer === null ? null : contractNodesById(answer)");
  });

  it("resolves each card through the served contract node instead of reading fields inline", () => {
    // ADDRESS CHANGE (the redesign): the Tree's card is the shared PointCard; the canvas hands it the card's own
    // contract node and whether a V3 data path exists at all.
    expect(canvas).toContain("v3Node={v3NodesById?.get(node.id)}");
    expect(canvas).toContain("hasV3={v3NodesById !== undefined}");
    // No hand-rolled field access: the projection owns the absence rules.
    for (const text of [canvas, meta]) {
      expect(text).not.toContain(".base_score.");
      expect(text).not.toContain(".final_strength.");
    }
    // The design shows no numbers about a debate: the card draws no score badge at all.
    expect(card).not.toContain("ReferenceScoreBadges");
    expect(card).not.toContain("pillText");
  });

  it("the renderer of V3's numbers that is left reads them through the adapter, number and name together", () => {
    expect(badges).toContain("v3ScorePresentation(v3NodeScoreState(node, new Map([[node.id, v3Node]])), composeCatalog)");
    expect(badges).toContain("badge.pillText");
    // The label/provenance travels with the number as title, and the accessible name carries the numbers.
    expect(badges).toContain("title={badge.title}");
    expect(badges).toContain("aria-label={name}");
  });

  it("renders the typed absence rather than a placeholder number (DR-115)", () => {
    expect(badges).toContain('presentation.status === "ABSENT"');
    expect(badges).toContain("{presentation.badge.pillText}");
    expect(badges).toContain("title={presentation.badge.title}");
    // No literal stand-in for a real number anywhere in the V3 badge block, nor on the card.
    for (const text of [badges, card]) expect(text).not.toMatch(/>\s*(0|—|-{1,2}|N\/A)\s*</);
    // The drawer says in words why a point has no score (the redesign: it shows no number either way).
    expect(drawer).toContain("data-no-score-reason>{t(catalog, NO_SCORE_KEYS[noScoreReason])}");
  });

  it("gets the ruled percentage from the adapter instead of formatting a V3 number on the card", () => {
    for (const transform of ["formatScorePercent", "toFixed", "Math.round", "* 100"]) {
      expect(badges).not.toContain(transform);
      expect(card).not.toContain(transform);
    }
  });

  // SYNC3 fix round 1: this was ONE row whose first assertion fails on dev itself
  // (dev's b7ca2c41 moved the helper into lib/v3/adapter.ts), which kept the two
  // raw-value bans below from ever running while the row was listed as known red.
  // The bans run in their own row; dev's pin is alone in the next.
  it("forbids raw-value JSX on the executable drawer projection", () => {
    expect(drawer).not.toContain("base_score");
    expect(drawer).not.toContain("final_strength");
  });

  it("dev's b7ca2c41 pin: the drawer projects the fuller record through the adapter (v3NodeHonestyRows over v3NodeScoreDetails)", () => {
    // ADDRESS CHANGE (the redesign): the drawer shows the record's rows but not its two percentages, so it takes the
    // adapter's rows and skips the first two (base score, final strength); the rows still come from v3NodeScoreDetails.
    expect(drawer).toContain("const [, , replay, restatement, defeaters, disagreement] = v3NodeHonestyRows(v3, composeCatalog, locale);");
    expect(region(adapter, "export function v3NodeHonestyRows(", "return [")).toContain("v3NodeScoreDetails(node, catalog)");
  });

  it("keeps adapter source text-searchable while preserving escaped NUL delimiters", () => {
    expect(adapter).not.toContain("\u0000");
    expect(adapter).toContain("\\u0000");
  });
});

describe("v2-ui /admin/workers does not probe operator deployment state", () => {
  const workersPage = source("app/admin/workers/page.tsx");
  const homePage = source("app/page.tsx");

  it("keeps the ordinary route honest without invoking operator APIs", () => {
    expect(workersPage).toContain('t(catalog, "settings.workers.operatorOnly")');
    expect(english.settings["settings.workers.operatorOnly"]).toBe("Operator-only view");
    expect(workersPage).not.toMatch(/backendStatus|readDeployment|contractClient|setInterval/);
    expect(homePage).not.toContain('href="/admin/workers"');
  });
});

describe("v2-ui /settings reports the deployment without inventing money", () => {
  const settingsPage = source("app/settings/page.tsx");
  const settingsClient = source("components/SettingsPageClient.tsx");

  it("reads the deployment projection instead of a V2 settings resource", () => {
    expect(settingsClient).toContain("getSettingsView");
    expect(settingsClient).not.toContain("apiFetch");
  });

  it("renders no fabricated spend or cap number (DR-115)", () => {
    expect(settingsPage).not.toMatch(/toFixed\(/);
    expect(settingsPage).not.toMatch(/\$\{?[a-zA-Z_]*[Ss]pend/);
  });

  it("offers no write path, because deployment configuration is register-governed", () => {
    expect(settingsPage).not.toContain("saveSettings");
    expect(settingsPage).not.toMatch(/method:\s*"PUT"/);
  });
});

describe("UI-01 DR-146 rework keeps newer V2 chrome and honest V3 gaps", () => {
  const client = source("app/debate/[id]/DebatePageClient.tsx");
  const canvas = source("components/DebateCanvas.tsx");
  // The redesign's stylesheets (app/layout.tsx): the design's app.css, the app's glue and the classic page's screen CSS.
  const globals = ["app/design/app.css", "app/design/base.css", "app/design/shell.css", "app/design/screens/15-classic.css"].map(source).join("\n");
  const drawer = source("components/NodeDetailDrawer.tsx");
  const thread = source("components/DebateThread.tsx");
  const tree = source("components/DebateTree.tsx");
  const settings = source("components/SettingsPageClient.tsx");

  // THE REDESIGN (build/app/screens/15-classic.js `tree`): the Tree is a static tree of the shared point cards
  // (components/ReferenceNodeMeta.tsx PointCard), not a pan-and-zoom canvas, so CanvasViewport is gone; and no screen
  // shows numbers about a debate, so the card has no score row. The inputs this row guarded still reach the card: its
  // contract node (the second opinion, the way of knowing) and its recorded maker.
  const meta = source("components/ReferenceNodeMeta.tsx");
  const card = region(meta, "export function PointCard(", "function wayTag(");

  it("hands each Tree card its V3 contract node and its maker (CanvasViewport went with the redesign)", () => {
    expect(canvas).toContain('import { PointCard, RootPoint, isSetAsidePath, treeIsRunning } from "@/components/ReferenceNodeMeta"');
    expect(canvas).toContain("<PointCard");
    expect(canvas).toContain("v3Node={v3NodesById?.get(node.id)}");
    expect(canvas).not.toContain("CanvasViewport");
    expect(meta).toMatch(/export function ReferenceAuthorPill\([\s\S]*?<ModelMetaLine[\s\S]*?maker=\{node\.maker\}[\s\S]*?\/>/);
    expect(client).toContain("v3NodesById={v3NodeById}");
  });

  /**
   * ADDRESS CHANGE (the redesign). The card's V3 render site is now the second opinion in the card's foot (the score
   * badges are gone: no numbers about a debate), and the maker line sits in the card's top row. Each guard still watches
   * exactly one deletable thing, and each region is bounded on both sides.
   */
  it("kills MUT-A: deleting the card's V3 render site (the second opinion in its foot)", () => {
    const foot = region(card, '<div className="cl-ptFoot">', '<span className="cl-acts">');
    expect(foot).toContain("<SecondOpinion review={v3Node?.review}");
  });

  it("kills MUT-C: deleting the maker meta line from the contentful node header", () => {
    const top = region(card, '<div className="cl-ptTop">', "{wayTag(");
    expect(top).toContain("<ReferenceAuthorPill node={node}");
    // The point that found nothing strong still names who looked.
    const empty = region(card, 'if (state === "empty")', "const stopped =");
    expect(empty).toMatch(/\{generation \|\| node\.maker !== undefined \? \([\s\S]*?<ModelMetaLine[\s\S]*?maker=\{node\.maker\}[\s\S]*?\) : null\}/);
  });

  it("the head row lays its few tools beside the question and stacks them under it on a phone (DR-160's overflow menu went with the redesign)", () => {
    // ADDRESS CHANGE (the redesign, 15-classic `head`): the head row holds the question, its state, and a short row of
    // tools (Workspace, Honesty, Export, How it works), with no overflow menu to measure; lib/debateHeaderOverflow.ts
    // is no longer used by the page (its own arithmetic is still pinned in the rows below). On a narrow screen the
    // tools drop under the question instead of overflowing.
    expect(client).toContain('<header className="cl-head" id="page-content" tabIndex={-1} data-debate-reference-chrome>');
    expect(client).toContain('<div className="cl-tools">');
    expect(client).not.toContain("measureDebateHeaderCollapse");
    expect(globals).toMatch(/\.cl-head\{display:grid;grid-template-columns:minmax\(0,1fr\) auto;/);
    expect(globals).toMatch(/@media[^{]*max-width[^{]*\{[^@]*?\.cl-head\{grid-template-columns:minmax\(0,1fr\)\}/);
  });

  it("keeps the ruled predicate boundary exact", () => {
    expect(shouldCollapseDebateHeaderActions({ neededWidth: 526, availableWidth: 34 })).toBe(true);
    expect(shouldCollapseDebateHeaderActions({ neededWidth: 526, availableWidth: 159 })).toBe(true);
    expect(shouldCollapseDebateHeaderActions({ neededWidth: 526, availableWidth: 526 })).toBe(false);
  });

  it("kills B4 shrunk-rect regression and MUT-E through synthetic intrinsic action-row arithmetic", () => {
    expect(
      debateHeaderElementIntrinsicWidth({
        scrollWidth: 252,
        getBoundingClientRect: () => ({ width: 44 })
      })
    ).toBe(252);

    const phone = measureDebateHeaderCollapse({
      availableWidth: 420,
      layout: "stacked",
      headerPaddingInline: 16,
      headerGap: 6,
      identityGap: 8,
      claimGap: 12,
      titleIntrinsicWidth: 193,
      claimFixedWidths: [60],
      identityFixedWidths: [44],
      controlGap: 8,
      controlIntrinsicWidths: [300, 44, 252]
    });

    expect(phone).toEqual({ neededWidth: 628, availableWidth: 420, collapse: true });
  });

  it("reads live header geometry behaviorally before applying the collapse predicate", () => {
    type StubElement = {
      name: string;
      clientWidth: number;
      scrollWidth: number;
      width: number;
      children: StubElement[];
      classes: string[];
      getBoundingClientRect(): { width: number };
      classList: { contains(name: string): boolean };
    };
    const element = (
      name: string,
      options: Partial<Pick<StubElement, "clientWidth" | "scrollWidth" | "width" | "children" | "classes">> = {}
    ): StubElement => {
      const stub: StubElement = {
        name,
        clientWidth: options.clientWidth ?? 0,
        scrollWidth: options.scrollWidth ?? 0,
        width: options.width ?? 0,
        children: options.children ?? [],
        classes: options.classes ?? [],
        getBoundingClientRect: () => ({ width: stub.width }),
        classList: { contains: (className) => stub.classes.includes(className) }
      };
      return stub;
    };
    const title = element("title", { scrollWidth: 193, width: 44, classes: ["debateTopTitleMeasure"] });
    const hiddenClaimAction = element("hidden-claim", { scrollWidth: 999 });
    const claim = element("claim", {
      children: [title, element("visible-claim", { scrollWidth: 60 }), hiddenClaimAction]
    });
    const identity = element("identity", { children: [claim, element("identity-action", { width: 44 })] });
    const overflow = element("overflow", { scrollWidth: 999, classes: ["debateOverflow"] });
    const controls = element("controls", {
      children: [element("control-a", { scrollWidth: 300 }), element("control-b", { width: 44 }), overflow]
    });
    const header = element("header", { clientWidth: 420 });
    const styles: Record<string, { display: string; paddingInlineStart: string; paddingInlineEnd: string; columnGap: string }> = {
      header: { display: "grid", paddingInlineStart: "8px", paddingInlineEnd: "8px", columnGap: "6px" },
      identity: { display: "flex", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "8px" },
      claim: { display: "flex", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "12px" },
      controls: { display: "flex", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "8px" },
      "hidden-claim": { display: "none", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "0" },
      "visible-claim": { display: "block", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "0" },
      "identity-action": { display: "block", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "0" },
      "control-a": { display: "block", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "0" },
      "control-b": { display: "block", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "0" },
      overflow: { display: "block", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "0" },
      title: { display: "block", paddingInlineStart: "0", paddingInlineEnd: "0", columnGap: "0" }
    };

    expect(readDebateHeaderGeometry({ header, identity, claim, titleMeasure: title, controls }, (node) => styles[node.name]!)).toEqual({
      availableWidth: 420,
      layout: "stacked",
      headerPaddingInline: 16,
      headerGap: 6,
      identityGap: 8,
      claimGap: 12,
      titleIntrinsicWidth: 193,
      claimFixedWidths: [60],
      identityFixedWidths: [44],
      controlGap: 8,
      controlIntrinsicWidths: [300, 44]
    });
  });

  it("kills MUT-G title width x0 and MUT-F always-collapse through the measurement path", () => {
    const common = {
      availableWidth: 1280,
      layout: "row" as const,
      headerPaddingInline: 44,
      headerGap: 18,
      identityGap: 18,
      claimGap: 12,
      claimFixedWidths: [60],
      identityFixedWidths: [100],
      controlGap: 8,
      controlIntrinsicWidths: [196, 98, 252]
    };

    expect(measureDebateHeaderCollapse({ ...common, titleIntrinsicWidth: 880 }).collapse).toBe(true);
    expect(measureDebateHeaderCollapse({ ...common, titleIntrinsicWidth: 193 }).collapse).toBe(false);
  });

  it("kills MUT-H observer and resize-listener removal through the observation seam", () => {
    const observed: string[] = [];
    const removed: string[] = [];
    let disconnected = false;
    let resizeListener: (() => void) | null = null;
    let measurements = 0;
    const cleanup = observeDebateHeaderFit({
      observer: {
        observe: (target: string) => observed.push(target),
        disconnect: () => {
          disconnected = true;
        }
      },
      targets: ["header", "title", "actions"],
      resizeTarget: {
        addEventListener: (type, listener) => {
          expect(type).toBe("resize");
          resizeListener = listener;
        },
        removeEventListener: (type) => removed.push(type)
      },
      measure: () => {
        measurements += 1;
      }
    });

    expect(observed).toEqual(["header", "title", "actions"]);
    expect(resizeListener).not.toBeNull();
    (resizeListener as unknown as () => void)();
    expect(measurements).toBe(1);
    cleanup();
    expect(disconnected).toBe(true);
    expect(removed).toEqual(["resize"]);
  });

  it("kills MUT-B: re-enabling Regenerate while retaining its truthful tooltip", () => {
    expect(english.debateViews["debateViews.regenerate"]).toBe("Regenerate");
    expect(english.debateViews["debateViews.nodeRegenerationUnavailable"]).toBe(
      "V3 exposes no node-regeneration resource."
    );
    // DR-146: the localized tooltip stays tied to the ONE capability vocabulary,
    // so a change to the registry text cannot leave these surfaces drifting.
    expect(english.debateViews["debateViews.nodeRegenerationUnavailable"]).toBe(
      V3_MISSING_CAPABILITIES.nodeRegeneration
    );
    expect(english.debateDrawers["debateDrawers.node.regenerate"]).toBe("Regenerate");
    expect(english.debateDrawers["debateDrawers.node.regenerationUnavailable"]).toBe(
      V3_MISSING_CAPABILITIES.nodeRegeneration
    );
    // ADDRESS CHANGE (the redesign, 15-classic): the classic page's Tree, Thread, Split and argument drawer no longer
    // draw Regenerate at all (it never worked; see the drawer's own note). The old V2 tree card
    // (components/DebateTree.tsx, which no page draws any more) still has one, and it must stay switched off.
    const split = source("components/DebateSplit.tsx");
    for (const [name, text] of [["canvas", canvas], ["thread", thread], ["split", split], ["point card", meta], ["drawer", drawer]] as const) {
      expect(text, `${name} draws no Regenerate`).not.toMatch(/debateViews\.regenerate"|debateDrawers\.node\.regenerate"/);
      expect(text, name).not.toContain("regenerateNode(");
    }
    const buttons = buttonBlocksContaining(tree, 't(catalog, "debateViews.regenerate")');
    expect(buttons.length, "tree regenerate button count").toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button, "tree regenerate disabled").toMatch(/\bdisabled\b/);
      expect(button, "tree regenerate aria-disabled").toContain('aria-disabled="true"');
      expect(button, "tree regenerate capability").toContain('t(catalog, "debateViews.nodeRegenerationUnavailable")');
      expect(button, "tree regenerate has no click path").not.toContain("onClick=");
    }
    expect(tree).not.toContain("await regenerateNode(");
  });

  it("makes no scoring-feedback or adaptive-depth approval call (the redesign removed their switched-off controls)", () => {
    // ADDRESS CHANGE (the redesign): DR-146 kept these two visible but switched off. The design removed both from the
    // drawer and the page (they never worked); what is left to guard is that neither refused resource is ever called,
    // and that the capability copy stays tied to the one registry for any surface that names it again.
    expect(english.debateDrawers["debateDrawers.node.scoringFeedbackUnavailable"]).toBe(
      V3_MISSING_CAPABILITIES.scoringFeedback
    );
    expect(english.debateChrome["debateChrome.adaptiveDepth.approvalUnavailable"]).toBe(
      "V3 exposes no adaptive-depth approval resource."
    );
    expect(english.debateChrome["debateChrome.adaptiveDepth.approvalUnavailable"]).toBe(
      V3_MISSING_CAPABILITIES.adaptiveDepthApproval
    );
    expect(drawer).not.toContain("V3_MISSING_CAPABILITIES");
    expect(drawer).not.toContain('onClick={() => onSubmit("up")}');
    expect(drawer).not.toContain('onClick={() => onSubmit("down")}');
    for (const text of [client, drawer]) {
      expect(text).not.toContain("submitScoringFeedback(");
      expect(text).not.toContain("approveDebateAdaptiveDepthExpansion(");
    }
  });

  it("restores the V2 settings write affordance as disabled-not-hidden", () => {
    expect(english.settings["settings.operator.saveChanges"]).toBe("Save changes");
    expect(english.settings["settings.operator.writeUnavailable"]).toBe(
      "V3 exposes no settings-write resource; deployment configuration is register-governed."
    );
    expect(english.settings["settings.operator.writeUnavailable"]).toBe(
      V3_MISSING_CAPABILITIES.settingsWrite
    );
    const saveButtons = buttonBlocksContaining(settings, 't(catalog, "settings.operator.saveChanges")');
    expect(saveButtons).toHaveLength(1);
    expect(saveButtons[0]).toMatch(/\bdisabled\b/);
    expect(saveButtons[0]).toContain('aria-disabled="true"');
    expect(saveButtons[0]).toContain('t(catalog, "settings.operator.writeUnavailable")');
    expect(saveButtons[0]).not.toContain("onClick=");
    expect(settings).not.toContain("saveSettings(");
  });
});

describe("UI-02c B1 — both shared model renderers consume the tested house label", () => {
  const presentation = source("components/ModelPresentation.tsx");

  it("routes ModelMetaLine and ModelBadge through makerIdentityLabel", () => {
    expect(presentation).toContain('import { makerIdentityLabel } from "@/lib/makerIdentity"');
    // ADDRESS CHANGE, not a relaxation (FIX-DEBATE-CATALOGS follow-up 2, 2026-09-26): the
    // friendly family name reads the reader's compose catalogue; both renderers still route through it.
    expect(presentation.match(/makerIdentityLabel\(\{ maker, modelId, catalog: composeCatalog \}\)/g)).toHaveLength(2);
    expect(english.misc["misc.model.houseUnavailable"]).toBe("House unavailable");
    const metaLine = region(presentation, "export function ModelMetaLine", "export function ModelBadge");
    const badge = presentation.slice(presentation.indexOf("export function ModelBadge"));
    for (const [name, renderer] of [["ModelMetaLine", metaLine], ["ModelBadge", badge]] as const) {
      expect(renderer.match(/makerIdentityLabel\(\{ maker, modelId, catalog: composeCatalog \}\)/g), name).toHaveLength(1);
      // ADDRESS CHANGE (the redesign, 15-classic): the tested label still decides absence; the words shown are the
      // house and the exact recorded model id ("OpenAI gpt-5.6-sol"), with no friendly family between them.
      expect(
        renderer.match(/const visibleLabel = label\.absence \? t\(catalog, "misc\.model\.houseUnavailable"\) : modelIdentityText\(maker, modelId\);/g),
        name
      ).toHaveLength(1);
      expect(renderer.match(/\{visibleLabel\}/g), name).toHaveLength(1);
    }
  });

  it("says why a typed absence has no house, and gives it no identity dot or colour", () => {
    expect(english.misc["misc.model.noRecordedHouse"]).toBe(
      "No recorded house is available for this argument."
    );
    expect(presentation.match(
      /const absenceExplanation = t\(catalog, "misc\.model\.noRecordedHouse"\);/g
    )).toHaveLength(2);
    expect(presentation.match(
      /title=\{label\.absence \? absenceExplanation : undefined\}/g
    )).toHaveLength(2);
    expect(presentation.match(
      /aria-label=\{label\.absence \? absenceExplanation : undefined\}/g
    )).toHaveLength(2);
    expect(presentation.match(/data-maker-absence=\{label\.absence \? "true" : undefined\}/g)).toHaveLength(2);
    // ADDRESS CHANGE (the redesign): in a debate blue and orange mean For and Against and nothing else, so no model
    // line draws an identity dot at all, and the badge's colour is withheld for an absence. The design draws the absence
    // in the line's own words and type, so there is no separate unavailable-pill rule to pin.
    expect(presentation).not.toContain("modelDot");
    expect(presentation).toContain("style={label.absence ? undefined : ({ \"--model-color\": color } as CSSProperties)}");
  });
});

describe("UI-02d — every non-canvas maker surface preserves its recorded maker prop", () => {
  it("pins tree, thread, outline, split, map, and drawer at all eight call sites", () => {
    const tree = source("components/DebateTree.tsx");
    const thread = source("components/DebateThread.tsx");
    const outline = source("components/DebateOutline.tsx");
    const split = source("components/DebateSplit.tsx");
    const map = source("components/DebateMap.tsx");
    const drawer = source("components/NodeDetailDrawer.tsx");

    const meta = source("components/ReferenceNodeMeta.tsx");

    // ADDRESS CHANGE, not a relaxation (coordinator's ruling, 2026-09-20).
    // 2b670d30 moved Thread's and Split's maker readout into the shared
    // ReferenceAuthorPill and gave the drawer's two a className. The recorded
    // maker prop is still carried at all eight sites — that is what this row
    // is named for and it is still what is checked. The shared component is
    // pinned FIRST and on purpose: three of the eight sites now sit behind it,
    // so dropping `maker` there would strip all three at once, and without
    // this line re-pointing would have been a quiet weakening.
    expect(meta).toMatch(/export function ReferenceAuthorPill\([\s\S]*?<ModelMetaLine[\s\S]*?maker=\{node\.maker\}[\s\S]*?\/>/);
    // ADDRESS CHANGE, not a relaxation (FIX-DEBATE-CATALOGS, 2026-09-26): every
    // site now also threads the locale's misc catalogue (a Hebrew page must not
    // fall back to English identity copy); the maker prop is pinned exactly as before.
    // Follow-up 2 adds the compose catalogue (model family name) at the same sites.
    expect(tree).toContain('<ModelBadge modelId={generation?.model_id ?? null} maker={node.maker} catalog={miscCatalog} composeCatalog={composeCatalog} />');
    // ADDRESS CHANGE (the redesign): the Thread draws the shared PointCard, whose top row is the shared
    // ReferenceAuthorPill (pinned above); components/DebateTree.tsx and DebateOutline.tsx are no longer drawn by a page.
    expect(thread).toContain("<PointCard");
    expect(meta).toContain('<ReferenceAuthorPill node={node} className="sm mut" miscCatalog={miscCatalog} composeCatalog={composeCatalog} />');
    expect(outline).toContain('<ModelMetaLine modelId={generation?.model_id ?? null} maker={node.maker} catalog={miscCatalog} composeCatalog={composeCatalog} />');
    expect(split.match(/<ReferenceAuthorPill node=\{(?:focus|node)\} miscCatalog=\{miscCatalog\} composeCatalog=\{composeCatalog\} \/>/g)).toHaveLength(2);
    expect(map).toMatch(/<ModelMetaLine\s+modelId=\{readoutNode\.active_generation\?\.model_id \?\? null\}\s+maker=\{readoutNode\.maker\}\s+catalog=\{miscCatalog\}\s+composeCatalog=\{composeCatalog\}\s+\/>/);
    // The drawer's two (its head and the version comparison) wear the design's small muted line.
    expect(drawer.match(/<ModelMetaLine\s+modelId=\{generation\?\.model_id \?\? null\}\s+maker=\{node\.maker\}\s+className="sm mut"\s+catalog=\{miscCatalog\}\s+composeCatalog=\{composeCatalog\}\s*\/>/g)).toHaveLength(2);
  });
});

describe("XREV-01 — node review uses the existing V2 card and drawer vocabulary", () => {
  const drawer = source("components/NodeDetailDrawer.tsx");
  // ADDRESS CHANGE (the redesign): the Tree's and the Thread's card is the shared PointCard, whose second opinion is
  // SecondOpinion (components/ReferenceNodeMeta.tsx).
  const meta = source("components/ReferenceNodeMeta.tsx");
  const opinion = region(meta, "export function SecondOpinion(", "export function ReferenceReviewLine(");

  it("shows typed review outcome and reviewer house on cards, including honest absence", () => {
    expect(opinion).toContain('data-node-review={review?.outcome ?? "absent"}');
    expect(opinion).toContain("maker={review.reviewer_lineage.maker}");
    // ADDRESS CHANGE, not a relaxation (V's ruling of 2026-09-28, wording
    // column C). The card's words now go through the debateViews catalogue in
    // 35 languages, as the drawer's already do (the pins below), so the English
    // literals "REVIEW N/A" and outcome.toUpperCase() became one key per state.
    // Every state keeps its own pin, absence keeps its own words, and the
    // outcome-to-words mapping itself is pinned by behaviour in t1-canvas
    // ("labels every review state in plain words…"), which also refuses any
    // "REVIEW" engine wording on the card.
    expect(opinion).toContain('t(catalog, outcome === "agreed" ? "debateViews.secondOpinionAgrees" : outcome === "disputed" ? "debateViews.secondOpinionDisagrees" : "debateViews.secondOpinionUnsure")');
    expect(opinion).toContain('t(catalog, "debateViews.noSecondOpinionYet")');
    expect(english.debateViews["debateViews.secondOpinionAgrees"]).toBe("Second opinion: agrees");
    expect(english.debateViews["debateViews.secondOpinionDisagrees"]).toBe("Second opinion: disagrees");
    expect(english.debateViews["debateViews.secondOpinionUnsure"]).toBe("Second opinion: unsure");
    expect(english.debateViews["debateViews.noSecondOpinionYet"]).toBe("No second opinion yet");
  });

  it("shows reviewer lineage, reasons, and typed absence in the existing drawer", () => {
    expect(drawer).toContain('data-node-review={v3.review?.outcome ?? "absent"}');
    expect(drawer).toContain("v3.review?.reviewer_lineage.maker ?? null");
    expect(drawer).toContain('t(catalog, "debateDrawers.node.noCompletedReview")');
    expect(english.debateDrawers["debateDrawers.node.noCompletedReview"]).toBe(
      "No completed second-maker review is recorded for this node."
    );
    expect(drawer).toContain('v3.review.reasons.join(" ")');
  });
});
