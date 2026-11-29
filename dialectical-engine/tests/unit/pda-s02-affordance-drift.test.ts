import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ownerPage = readFileSync(
  resolve(process.cwd(), "apps/ui/app/debate/[id]/DebatePageClient.tsx"),
  "utf8"
);
const ownerHonesty = readFileSync(
  resolve(process.cwd(), "apps/ui/components/AnswerHonestyDrawer.tsx"),
  "utf8"
);
const chromeEnglish = JSON.parse(
  readFileSync(resolve(process.cwd(), "apps/ui/messages/en/chrome.json"), "utf8")
) as Readonly<Record<string, string>>;
const miscEnglish = JSON.parse(
  readFileSync(resolve(process.cwd(), "apps/ui/messages/en/misc.json"), "utf8")
) as Readonly<Record<string, string>>;

function between(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  expect(startIndex, `missing start anchor ${start}`).toBeGreaterThanOrEqual(0);
  expect(endIndex, `missing end anchor ${end}`).toBeGreaterThan(startIndex);
  return source.slice(startIndex, endIndex);
}

function occurrences(source: string, token: string): number {
  return source.split(token).length - 1;
}

function expectLocalizedAriaLabel(
  source: string,
  key: string,
  english: string,
  count: number
): void {
  expect(chromeEnglish[key], `${key} English catalogue value`).toBe(english);
  expect(occurrences(source, `aria-label={t(chromeCatalog, "${key}")}`)).toBe(count);
}

describe("S02 owner/public affordance drift pins", () => {
  it("pins and classifies the owner top-bar affordance inventory", () => {
    // The redesign (build/app/screens/15-classic.js): the site's one top bar is the layout's (TopBar, with the Library
    // link, the language, the mode and the account menu), so the debate page's own affordances are its head row's tools
    // (`const tools`) and the bar of view tabs under the answer (`const viewTabs`, then `const viewBar`). The set-aside
    // box sits in that bar. Replay, the scoring pill, the ⋯ overflow menu and the page's own Library, Settings and
    // account controls are gone: the design draws none of them.
    const topBar = between(ownerPage, "const VIEW_TABS:", "  const chooseView")
      + between(ownerPage, "const setAsideBox = ", "  const openNode = ")
      + between(ownerPage, "  const tools = (", "  const viewPart = ");

    // READ + PUBLIC-ONLY ADDITION — four reading-mode controls are shared with
    // the public page (Tree, Thread, Split, Map), drawn from one table. V's ruling of 2026-09-20
    // added a FIFTH, Overview, which the public surface has and the owner does
    // not: a shared link opens on the published summary with the argument tree
    // one click away, and the owner has no published summary to open.
    //
    // This is the first affordance in this inventory that runs PUBLIC-only —
    // every other divergence pinned below is owner-only — so the gate is pinned
    // beside the count: drop the `publicMode &&` and the owner gets an Overview
    // tab with no publicOverview behind it, which falls through every view branch
    // and renders blank. That is exactly the kind of silent divergence this file exists to catch.
    expect(chromeEnglish["chrome.view"], "chrome.view English catalogue value").toBe("View");
    expect(occurrences(topBar, 'role="group" aria-label={t(chromeCatalog, "chrome.view")}')).toBe(1);
    for (const tab of ["tree", "thread", "split", "map"]) expect(occurrences(topBar, `["${tab}", t(chromeCatalog, "chrome.${tab}")`)).toBe(1);
    expect(occurrences(topBar, "aria-pressed={view === id}")).toBe(1);
    expect(occurrences(topBar, 'aria-pressed={view === "overview"}')).toBe(1);
    expect(occurrences(topBar, "{publicMode && publicOverview ? (")).toBe(1);
    // GONE — the scoring pill (it opened the diagnostics drawer, which no request ever fills), Replay, the page's own
    // Library link (the top bar has it), Settings and the ⋯ overflow that duplicated the head row's actions on a phone.
    expectLocalizedAriaLabel(topBar, "chrome.openScoringDiagnostics", "Open scoring diagnostics", 0);
    expectLocalizedAriaLabel(topBar, "chrome.library", "Library", 0);
    expectLocalizedAriaLabel(topBar, "chrome.replay", "Replay", 0);
    expectLocalizedAriaLabel(topBar, "chrome.settings", "Settings", 0);
    expectLocalizedAriaLabel(topBar, "chrome.moreDebateActions", "More debate actions", 0);
    expect(occurrences(ownerPage, "<AccountMenu")).toBe(0);
    // MUTATION-CAPABLE OWNER SURFACE — workspace stays off the public envelope route.
    expectLocalizedAriaLabel(topBar, "chrome.workspace", "Workspace", 1);
    expect(occurrences(topBar, "{hasArtifacts && !publicMode ? (")).toBe(1);
    // READ — public page supplies its public-envelope honesty counterpart.
    expectLocalizedAriaLabel(topBar, "chrome.honesty", "Honesty", 1);
    // READ — public page supplies its public-envelope export counterpart.
    expectLocalizedAriaLabel(topBar, "chrome.export", "Export", 1);
    // READ — explanatory copy is covered by the public disclosure/honesty surfaces.
    expectLocalizedAriaLabel(topBar, "chrome.howItWorks", "How it works", 1);
    // MUTATION — challenge callbacks stay owner-only. The owner and public routes
    // are now one component, so the split is no longer "which page renders the
    // prop" but "does publicMode withhold it". Both handler surfaces are pinned:
    // the three tree call sites share one spread that is empty in publicMode, and
    // the node drawer's onChallenge is spread conditionally. Withholding — not a
    // no-op handler — is what removes the trigger, because every consumer gates
    // its affordance on the callback being present (behaviourally pinned in
    // tests/render/pda-s02-public-tree.test.tsx).
    expect(occurrences(ownerPage, "{...challengeProps}")).toBe(3);
    expect(occurrences(ownerPage, "const challengeProps = publicMode\n    ? {}\n    : { onChallengeNode:")).toBe(1);
    expect(occurrences(ownerPage, "{...(publicMode\n            ? {}\n            : { onChallenge:")).toBe(1);
    // MUTATION — publication and private-delete controls stay owner-only.
    expect(occurrences(ownerPage, "<PublicationControl")).toBe(1);

    // This total is the backstop for the named pins: it catches an interactive element ADDED to the head row or the
    // bar that none of the counts above happens to name. Overview, the tabs' one button (drawn four times), the
    // set-aside box, Workspace, Honesty, Export and How it works.
    const interactiveElementCount = (topBar.match(/<(?:button|a|Link|summary|input)\b/g) ?? []).length;
    expect(interactiveElementCount).toBe(7);
  });

  it("pins and classifies every owner honesty section", () => {
    const sections = [...ownerHonesty.matchAll(
      /<section (?:className="[^"]*" )?aria-label=\{t\(catalog, "([^"]+)"\)\}/g
    )]
      .map((match) => match[1]);
    const expectedSections = [
      // The redesign (15-classic honesty) leads with the verdict, the comparison, the objections, the limits and the
      // models chosen; the record's other sections follow in folds; inspection, investigation and export close it.
      // PUBLIC DRAWER — rendered from verdict/confidence fields.
      ["misc.answerHonesty.verdict", "Verdict"],
      // OWNER DRAWER — the judges' comparison (R2 B6) is the asker's own record; not in the public envelope.
      ["misc.answerHonesty.comparison.title", "How the answers compared"],
      // PUBLIC DRAWER — rendered when present.
      ["misc.answerHonesty.residualObjections", "Residual objections"],
      // TYPED ABSENCE — named explicitly as not included in the public snapshot.
      ["misc.answerHonesty.costEnvelope", "Spending and attempt limits"],
      // N/A — the model assignment is not in the public envelope (A21.1): the owner's own answer
      // routes and the JSON export only. The title claims a choice, never use (carry 6).
      ["misc.answerHonesty.modelsChosen.title", "Models chosen for this debate"],
      // PUBLIC DRAWER — rendered from the public answer state.
      ["misc.answerHonesty.answerState", "Answer state"],
      // NODE DRAWER — public contract nodes retain condition marks.
      ["misc.answerHonesty.conditionMarks", "Condition marks"],
      // NODE DRAWER — public contract nodes retain redacted abstention records.
      ["misc.answerHonesty.abstention", "Abstention"],
      // NODE DRAWER — public contract nodes retain relevant-as-of state.
      ["misc.answerHonesty.perItemFreshness", "Per-item freshness"],
      // TREE SURFACE — public edges are projected into the shared reading views.
      ["misc.answerHonesty.graphEdges", "Graph edges"],
      // NODE DRAWER — public nodes retain labeled numbers with owner pointers redacted.
      ["misc.answerHonesty.numbersAndReplay", "Numbers and replay"],
      // PUBLIC DRAWER — rendered when present.
      ["misc.answerHonesty.badges", "Badges"],
      // PUBLIC DRAWER — rendered directly.
      ["misc.answerHonesty.whatWouldReverseThis", "What would reverse this"],
      // N/A — value hinges are not in the public envelope.
      ["misc.answerHonesty.valueHinges", "Value hinges"],
      // N/A — shadow suppressions are not in the public envelope.
      ["misc.answerHonesty.shadowSuppressions", "Shadow suppressions"],
      // N/A — answer lineage is not in the public envelope.
      ["misc.answerHonesty.buildsOnPreviousAnswer", "Builds on a previous answer"],
      // TYPED ABSENCE — named explicitly as not included.
      ["misc.answerHonesty.executionLedgerDigest", "Execution ledger digest"],
      // N/A — live cycle refusal records are not publication fields.
      ["misc.answerHonesty.cycleRefusals", "Cycle refusals"],
      // N/A — immutable public snapshots have no live event stream.
      ["misc.answerHonesty.liveHonestyEvents", "Live honesty events"],
      // TYPED ABSENCE — owner-only and named explicitly.
      ["misc.answerHonesty.authorizedInspection", "Authorized inspection"],
      // N/A — investigation recording is a mutation and stays owner-only.
      ["misc.answerHonesty.investigateDeeper", "Investigate deeper"],
      // PUBLIC PAGE — represented by the public-envelope export affordance.
      ["misc.answerHonesty.export", "Export"]
    ] as const;

    expect(sections).toEqual(expectedSections.map(([key]) => key));
    for (const [key, english] of expectedSections) {
      expect(miscEnglish[key], `${key} English catalogue value`).toBe(english);
    }
    expect(sections).toHaveLength(22);
  });
});
