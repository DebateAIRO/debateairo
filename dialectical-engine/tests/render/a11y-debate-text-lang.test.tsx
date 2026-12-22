// @vitest-environment jsdom
/*
 * a11y repair (2026-10-17): a debate's own text (topic, claims, arguments) is tagged with the
 * language it was argued in, so a screen reader reads it in that language's voice while the
 * controls around it stay in the interface's. Outside a debate page nothing is tagged.
 */
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerHonestyDrawer } from "../../apps/ui/components/AnswerHonestyDrawer.js";
import { DebateMap } from "../../apps/ui/components/DebateMap.js";
import { DebateSplit } from "../../apps/ui/components/DebateSplit.js";
import { DebateTextLocaleProvider, useDebateTextLang } from "../../apps/ui/components/debateTextLang.js";
import { NodeDetailDrawer } from "../../apps/ui/components/NodeDetailDrawer.js";
import { SynthesisPanel } from "../../apps/ui/components/SynthesisPanel.js";
import type { DebateNode } from "../../apps/ui/lib/types.js";
import { debateDetailFromAnswer } from "../../apps/ui/lib/v3/adapter.js";
import { createLiveRunState } from "../../apps/ui/lib/v3/liveEvents.js";
import debateChromeEnglish from "../../apps/ui/messages/en/debateChrome.json" with { type: "json" };
import miscEnglish from "../../apps/ui/messages/en/misc.json" with { type: "json" };
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import { mount, unmount } from "./task11-harness.js";
import { AnswerSchema, RunProjectionSchema } from "../../packages/contract/src/index.js";
import * as storyFixtures from "../../apps/ui/lib/v3/storyFixture.js";
import { createSeed, END_GAME_FAILED, END_GAME_SCENES, endGameAnswerOf, endGameFailedRunOf } from "../../tools/v4-mock-api/seed.js";
import { click, harness, mountMap, page, resetHarness, seededStory, unmountMap } from "./v4-debate-harness.js";

// The V4 debate page's own reads, as its click tests stand them in (tests/render/v4-debate-harness.tsx).
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

function Claim() {
  const textLang = useDebateTextLang();
  return (
    <div>
      <p id="claim" {...textLang}>Munca de acasă este mai productivă.</p>
      <button type="button" id="details">Details</button>
    </div>
  );
}

let mounted: Awaited<ReturnType<typeof mount>> | null = null;
afterEach(async () => {
  if (mounted) await unmount(mounted.root, mounted.host);
  mounted = null;
});

describe("useDebateTextLang", () => {
  it("tags debate text with the debate's language and leaves the controls alone", async () => {
    mounted = await mount(<DebateTextLocaleProvider value="ro"><Claim /></DebateTextLocaleProvider>);
    const claim = document.getElementById("claim")!;
    expect(claim.getAttribute("lang")).toBe("ro");
    expect(claim.getAttribute("dir")).toBe("ltr");
    expect(document.getElementById("details")!.hasAttribute("lang")).toBe(false);
  });

  it("gives a right-to-left language its direction", async () => {
    mounted = await mount(<DebateTextLocaleProvider value="ar"><Claim /></DebateTextLocaleProvider>);
    expect(document.getElementById("claim")!.getAttribute("lang")).toBe("ar");
    expect(document.getElementById("claim")!.getAttribute("dir")).toBe("rtl");
  });

  it("tags nothing outside a debate page", async () => {
    mounted = await mount(<Claim />);
    const claim = document.getElementById("claim")!;
    expect(claim.hasAttribute("lang")).toBe(false);
    expect(claim.hasAttribute("dir")).toBe(false);
  });
});

/*
 * The second pass (2026-10-18), from walking a finished Romanian debate: the synthesis, Split's
 * rebuttal lines, the Map's readout and the drawers' model sentences were still read in the
 * interface's voice. A claim whose text has not arrived yet is read as "Loading…", untagged.
 */
const noop = () => undefined;
const LOADING = debateChromeEnglish["debateChrome.loading"];

function inRomanian(element: ReactElement): Document {
  return new DOMParser().parseFromString(
    renderToStaticMarkup(<DebateTextLocaleProvider value="ro">{element}</DebateTextLocaleProvider>),
    "text/html"
  );
}

function argument(id: string, claim: string, nodeType: string, children: DebateNode[] = []): DebateNode {
  return {
    id, debate_id: "debate:lang", parent_id: "node:root", node_type: nodeType, depth: 1, position: 0, claim,
    status: claim === "" ? "pending" : "complete", materialized_path: `0.${id}`,
    active_generation_id: claim === "" ? null : `generation:${id}`,
    active_generation: claim === "" ? null : { model_id: "gpt-5.6-sol", maker: "OpenAI", argument: `${claim} Pe larg.` },
    maker: "OpenAI", children
  };
}

const ROOT: DebateNode = {
  ...argument("node:root", "Ar trebui orașele să interzică mașinile?", "ROOT_CLAIM", [
    argument("node:pro", "Aerul din centre devine mai curat.", "PRO", [
      argument("node:rebuttal", "Comercianții pierd clienți.", "CON"),
      argument("node:pending", "", "CON")
    ])
  ]),
  parent_id: null,
  depth: 0,
  materialized_path: "0"
};

describe("debate text the first pass missed", () => {
  it("tags the synthesis' own words and leaves its placeholders alone", () => {
    const view = { ready: true, pending: false, streaming: false, structured: false, meta: "" };
    const page = inRomanian(
      <SynthesisPanel {...view} proClaim="Aer mai curat." conClaim="Comerț mai slab." verdict="Interdicția parțială câștigă."
        sections={[{ title: "Key takeaways", items: ["Excepțiile contează."] }]} />
    );
    // The redesign (15-classic `answerRunning`) draws the verdict and the lists on the answer's slab; the empty
    // "strongest pro / con" cards of the older two-sided format are gone, so their claims are not drawn.
    expect(page.querySelector("[data-synthesis-verdict]")?.getAttribute("lang")).toBe("ro");
    expect(page.querySelector("[data-verdict-body] + .stack li")?.getAttribute("lang")).toBe("ro");
    expect(page.querySelector("[data-verdict-body] + .stack h3")?.hasAttribute("lang")).toBe(false);
    expect(page.body.textContent).not.toContain("Aer mai curat.");

    const waiting = inRomanian(<SynthesisPanel {...view} proClaim="" conClaim="" verdict="" />);
    expect(waiting.querySelector("[data-verdict-body]")?.hasAttribute("lang")).toBe(false);
    expect(waiting.querySelector("[data-verdict-body] [lang]")).toBeNull();
  });

  it("tags Split's rebuttal lines and reads a claim not yet arrived as loading", () => {
    const page = inRomanian(
      <DebateSplit root={ROOT} focusNodeId={ROOT.id} expanded={new Set()} onFocus={noop} onOpenNode={noop} onChallengeNode={noop} onToggleExpand={noop} />
    );
    const [said, pending] = [...page.querySelectorAll(".cl-sp-subClaim")];
    expect(said?.textContent?.trim()).toBe("Comercianții pierd clienți.");
    expect(said?.getAttribute("lang")).toBe("ro");
    expect(pending?.textContent?.trim()).toBe(LOADING);
    expect(pending?.hasAttribute("lang")).toBe(false);
  });

  it("names a focused claim not yet arrived as loading in Split", () => {
    const page = inRomanian(
      <DebateSplit root={ROOT} focusNodeId="node:pending" expanded={new Set()} onFocus={noop} onOpenNode={noop} onChallengeNode={noop} onToggleExpand={noop} />
    );
    const heading = page.querySelector(".cl-focus [data-split-focus-heading]");
    expect(heading?.textContent).toBe(LOADING);
    expect(heading?.getAttribute("aria-label")).toMatch(new RegExp(`: ${LOADING}$`, "u"));
    expect(heading?.hasAttribute("lang")).toBe(false);
  });

  it("tags the Map's readout", () => {
    const page = inRomanian(<DebateMap root={ROOT} onOpenSplit={noop} />);
    expect(page.querySelector("[data-reference-map-readout] h3")?.getAttribute("lang")).toBe("ro");
  });

  it("tags the drawers' model sentences", () => {
    const answer = buildFairShapedAnswer();
    const reviewed = answer.nodes.find((node) => node.review !== null)!;
    const detail = debateDetailFromAnswer(answer);
    const node = detail.tree!.children.find((child) => child.id === reviewed.node_id) ?? detail.tree!.children[0]!;
    const nodeDrawer = inRomanian(
      <NodeDetailDrawer node={node} v3={reviewed} token={null} onClose={noop} onFocusRecommendationNode={() => false}
        canFocusRecommendationNode={() => false} onQueued={noop} onError={noop} onAuthRejected={noop} debateChromeCatalog={debateChromeEnglish} />
    );
    const reasons = [...nodeDrawer.querySelectorAll("[data-review-reasons]")].find((e) => e.textContent === reviewed.review!.reasons.join(" "));
    expect(reasons?.getAttribute("lang")).toBe("ro");

    const answerDrawer = inRomanian(
      <AnswerHonestyDrawer answer={answer} live={createLiveRunState()} ledgerDigest={null} ledgerError={null} inspection={null}
        inspectionError={null} onShowInspection={noop} onUnlinkMemory={noop} actionState={null} investigationInput={{}}
        onInvestigationInput={noop} onRecordInvestigation={noop} token={null} onClose={noop}
        answerExport={{ available: false, reason: "LEDGER_DIGEST_PENDING", message: "Pending." }}
        catalog={miscEnglish} debateChromeCatalog={debateChromeEnglish} />
    );
    const said = (text: string) => [...answerDrawer.querySelectorAll('[data-ai-generated="true"]')].find((e) => e.textContent === text);
    expect(said(answer.residual_objections[0]!)?.getAttribute("lang")).toBe("ro");
    expect(said(answer.reversal_point!)?.getAttribute("lang")).toBe("ro");
  });
});

/*
 * The end game (design 2026-12-22): on the V4 debate page the text of the answer that is the thing asked for (its title, headings, lines,
 * what is open, why, what was set aside) is tagged with the language the debate was argued in and reads in that language's direction;
 * its labels are the site's, in the interface's language and direction, untagged.
 */
describe("the end game on the debate page", () => {
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });

  it("tags the AI's text with the debate's language (Hebrew, right to left) and leaves the site's labels alone", async () => {
    vi.useFakeTimers();
    resetHarness();
    const runId = crypto.randomUUID();
    const scene = END_GAME_SCENES.find((one) => one.key === "HEBREW")!;
    const answer = AnswerSchema.parse({ ...endGameAnswerOf(createSeed(storyFixtures), scene), run_ref: runId });
    harness.answer = answer;
    // The run read says the question was argued in Hebrew; the interface is English.
    await mountMap(1600, runId, null, "background", { kind: "SERVED", runId, answer, story: seededStory(), language: "he" });
    const parts = [...page().querySelectorAll<HTMLElement>("[data-end-game], [data-end-game-details]")];
    expect(parts).toHaveLength(2);
    const ai = parts.flatMap((part) => [...part.querySelectorAll<HTMLElement>("[data-ai-generated]")]);
    // The title, the folded lines and headings, their other options, and every text of the sections under them.
    const count = (within: Element | undefined): number => within?.querySelectorAll("[data-ai-generated]").length ?? -1;
    // The title; three headings; twelve lines, seven of them a name and an amount apart (19); one other option.
    expect(count(parts[0])).toBe(24);
    // Two open points; three reasons, one choice with its why, what checking changed; two things set aside, one with a reason of the AIs'.
    expect([...parts[1]!.querySelectorAll("section")].map(count)).toEqual([2, 6, 3]);
    expect(ai).toHaveLength(35);
    for (const element of ai) {
      expect(element.getAttribute("lang"), element.textContent!).toBe("he");
      expect(element.closest("[dir]")!.getAttribute("dir"), element.textContent!).toMatch(/^(?:rtl|ltr)$/u);
      if (!element.matches("bdi")) expect(element.closest("[dir]")!.getAttribute("dir"), element.textContent!).toBe("rtl");
    }
    // No Hebrew word stands outside the AI's text.
    const site = parts.map((part) => part.cloneNode(true) as HTMLElement);
    for (const part of site) for (const element of part.querySelectorAll("[data-ai-generated]")) element.remove();
    expect(site.map((part) => part.textContent).join(" ")).not.toMatch(/\p{Script=Hebrew}/u);
    const labels = parts.flatMap((part) => [...part.querySelectorAll<HTMLElement>("[data-end-game-mark], [data-end-game-note], h2, h3, button")])
      .filter((label) => !label.matches("[data-ai-generated]") && label.querySelector("[data-ai-generated]") === null && label.closest("[data-end-game-row]") !== label);
    expect(labels.map((label) => label.textContent)).toEqual(expect.arrayContaining(["What could still change it", "Why this version", "Set aside, and why", "Show all"]));
    for (const label of labels) {
      expect(label.closest("[lang]")?.getAttribute("lang") ?? null, label.textContent!).not.toBe("he");
      expect(label.closest("[dir]")?.getAttribute("dir") ?? "ltr", label.textContent!).toBe("ltr");
    }
  });

  const hebrew = END_GAME_SCENES.find((one) => one.key === "HEBREW")!;
  /** The texts of what a path decides and what it settled, each with its language and direction. */
  const pathTexts = (within: ParentNode) => [...within.querySelectorAll<HTMLElement>("[data-path-decides] [data-ai-generated], .m4PathSettledList li")]
    .map((element) => [element.textContent, element.getAttribute("lang"), element.getAttribute("dir")]);
  const expected = (paths: typeof hebrew.paths) => paths.flatMap((path) => [path.question, ...(path.settled ?? "").split("\n")])
    .map((text) => [text, "he", "auto"]);

  it("tags what each path decides and what it settled, on its card and in its panel", async () => {
    vi.useFakeTimers();
    resetHarness();
    const runId = crypto.randomUUID();
    const answer = AnswerSchema.parse({ ...endGameAnswerOf(createSeed(storyFixtures), hebrew), run_ref: runId });
    harness.answer = answer;
    await mountMap(1600, runId, null, "background", { kind: "SERVED", runId, answer, story: seededStory(), language: "he" });
    expect(pathTexts(page())).toEqual(expected(hebrew.paths));
    await click(page().querySelector<HTMLButtonElement>("[data-path-card='b1'] .m4PathCardMain")!);
    const panel = page().querySelector<HTMLElement>(".m4Panel-path")!;
    expect(pathTexts(panel)).toEqual(expected(hebrew.paths.slice(0, 1)).slice(1));
    const question = [...panel.querySelectorAll("p")].find((element) => element.textContent === hebrew.paths[0]!.question)!;
    expect([question.getAttribute("lang"), question.getAttribute("dir")]).toEqual(["he", "auto"]);
  });

  it("tags the paths of a debate whose writing failed, their titles and lines too", async () => {
    vi.useFakeTimers();
    resetHarness();
    const { branches } = endGameAnswerOf(createSeed(storyFixtures), hebrew);
    harness.run = RunProjectionSchema.parse({ ...endGameFailedRunOf(), branches, argument_language: { tag: "he", name: "Hebrew" } });
    await mountMap(1600, END_GAME_FAILED.runRef);
    const paths = page().querySelector<HTMLElement>("[data-failed-paths]")!;
    expect(pathTexts(paths)).toEqual(expected(hebrew.paths));
    const ai = [...paths.querySelectorAll<HTMLElement>("[data-ai-generated]")];
    // Two titles, two questions, three settled items, two lines.
    expect(ai).toHaveLength(9);
    for (const element of ai) expect(element.getAttribute("lang"), element.textContent!).toBe("he");
    // A debate whose language nobody could tell is tagged with none.
    await unmountMap();
    harness.run = RunProjectionSchema.parse({ ...endGameFailedRunOf(), branches, argument_language: { tag: "und", name: "Unknown" } });
    await mountMap(1600, END_GAME_FAILED.runRef);
    expect(page().querySelectorAll("[data-failed-paths] [lang]")).toHaveLength(0);
  });
});
