// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import { AnswerSchema, type Answer, type AskParent, type DigSuggestion } from "../../packages/contract/src/index.js";
import {
  advance, branch, CATALOG, click, expandBranch, harness, mountMap, panel, PATHS, resetHarness, seededAnswer, unmountMap
} from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
// The dig brief is the harness's: none unless a test asks for one, so "Dig here" starts the dig as these tests read it.
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

/*
 * A dig of one point starts small. On the still-argued point's panel, the path's AI suggestions that rest on that point are its
 * angles: the first is ticked, up to three may be, and the point's own button ("Dig here") digs the point with the ticked angles
 * as picks, one path each; with none ticked it digs the point alone, which the server argues as one path. The button's share
 * follows the number of paths (the room read's share per path count). Only the reads and the ask are stand-ins; every text and
 * share is made up.
 */

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const POINT = "n-renew-storage";
const angle = (id: string, text: string, points: readonly string[]): DigSuggestion =>
  ({ suggestion_id: id, kind: "UNDOCUMENTED", side: null, text, places: ["path:n-renew"], points: [...points] });
const ANGLES = [
  angle("s-a", "How long can storage carry a calm week?", [POINT]),
  angle("s-b", "What does storage cost per stored hour?", [POINT, "n-renew-cost"]),
  angle("s-other", "Is the winter gap real?", ["n-renew-winter"]),
  angle("s-c", "Which storage kinds are proven at scale?", [POINT]),
  angle("s-d", "Who pays for idle storage?", [POINT])
];

function room(extra: Partial<AskRoom> & Readonly<Record<string, unknown>> = {}): AskRoom {
  return { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", ...extra } as AskRoom;
}
/** The seeded answer with these suggestions under the renewables path. */
function answerWith(runId: string, suggestions: readonly DigSuggestion[]): Answer {
  const seeded = seededAnswer(runId);
  const web = seeded.web!;
  return AnswerSchema.parse({ ...seeded, web: { ...web, paths: web.paths.map((path) => (path.position_ref !== "n-renew" ? path
    : { ...path, suggestions: [...suggestions] })) } });
}
const angleBoxes = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>(".m4PointAngles input[type=checkbox]")];
const digButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
const buttonWords = (): string => (digButton().textContent ?? "").replace(/\s+/g, " ").trim();
const shareBeside = (): string => panel().querySelector(".m4DigPeriod")?.textContent ?? "";
async function openPoint(): Promise<void> {
  await expandBranch(PATHS.renew);
  const leaf = [...branch(PATHS.renew).querySelectorAll<HTMLElement>(".m4MapLeafOpen")]
    .find((element) => element.querySelector(".m4MapOpenMain") !== null && element.textContent?.includes("storage") === true)
    ?? branch(PATHS.renew).querySelector<HTMLElement>(".m4MapLeafOpen")!;
  await click(leaf.querySelector<HTMLButtonElement>(".m4MapOpenMain")!);
}
const sentParent = (): AskParent => (harness.submit.mock.calls[0] as unknown[])[3] as AskParent;

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
});

afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("a point's dig: one angle by default, up to three, the share following the count", () => {
  it("lists the angles that rest on the point, the first ticked; the button keeps 'Dig here' and its share moves with each tick", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerWith(runId, ANGLES);
    harness.room = room({ dig_share_percent: 10, dig_share_by_paths: [3, 5, 6, 8] });
    await mountMap(1600, runId);
    await openPoint();
    expect(panel().classList.contains("m4Panel-open")).toBe(true);
    expect(panel().textContent).toContain(CATALOG["v4.pointDig.heading"]);
    expect(panel().textContent).toContain(word("v4.pointDig.hint", { count: 3 }));
    // Only the four that rest on this point, in the AIs' order; the first ticked.
    expect([...panel().querySelectorAll(".m4PointAngles [data-ai-generated]")].map((text) => text.textContent))
      .toEqual([ANGLES[0]!.text, ANGLES[1]!.text, ANGLES[3]!.text, ANGLES[4]!.text]);
    expect(angleBoxes().map((box) => box.checked)).toEqual([true, false, false, false]);
    expect(buttonWords()).toBe(`${CATALOG["v4.panel.dig"]} · ${word("v4.undo.barShare", { percent: 3 })}`);
    expect(shareBeside()).toContain("3%");
    await click(angleBoxes()[1]!);
    expect(shareBeside()).toContain("5%");
    await click(angleBoxes()[2]!);
    expect(shareBeside()).toContain("6%");
    // Three ticked: the fourth box is closed, with its reason in sight.
    expect(angleBoxes()[3]!.disabled).toBe(true);
    expect(panel().textContent).toContain(CATALOG["v4.suggest.full"]);
    expect(buttonWords()).toBe(`${CATALOG["v4.panel.dig"]} · ${word("v4.undo.barShare", { percent: 6 })}`);

    await click(digButton());
    await advance(DIG_UNDO_MS + 1_000);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    // The point among the places (the dig hangs under it); each ticked angle a pick, so the server argues three paths.
    expect(sentParent().places).toEqual(expect.arrayContaining(["path:n-renew", `p:${POINT}`]));
    expect(sentParent().picks?.map((pick) => pick.suggestion_id)).toEqual(["s-a", "s-b", "s-c"]);
  });

  it("with every angle unticked the point digs alone, one path the AIs choose, at the one-path share", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerWith(runId, ANGLES);
    harness.room = room({ dig_share_percent: 10, dig_share_by_paths: [3, 5, 6, 8] });
    await mountMap(1600, runId);
    await openPoint();
    await click(angleBoxes()[0]!);
    expect(angleBoxes().every((box) => !box.checked)).toBe(true);
    expect(panel().textContent).toContain(CATALOG["v4.pointDig.aiChooses"]);
    expect(shareBeside()).toContain("3%");
    await click(digButton());
    await advance(DIG_UNDO_MS + 1_000);
    expect(sentParent().places).toEqual([`p:${POINT}`]);
    expect(sentParent().picks).toBeUndefined();
  });

  it("a point no angle rests on says the AIs choose its one angle, and digs it alone at the one-path share", async () => {
    const runId = crypto.randomUUID();
    harness.answer = answerWith(runId, [ANGLES[2]!]);
    harness.room = room({ dig_share_percent: 10, dig_share_by_paths: [3, 5, 6, 8] });
    await mountMap(1600, runId);
    await openPoint();
    expect(angleBoxes()).toHaveLength(0);
    expect(panel().textContent).toContain(CATALOG["v4.pointDig.aiChooses"]);
    expect(shareBeside()).toContain("3%");
    await click(digButton());
    await advance(DIG_UNDO_MS + 1_000);
    expect(sentParent().picks).toBeUndefined();
  });
});
