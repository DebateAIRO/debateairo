// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, createContractClient, PublicDebateSchema, type OwnerPublicChanges, type PublicDebate } from "@debateai/contract";
import { goneChangeOf, useReadOwnMapAgain, useReadPublicPageAgain, writingOutside, type PageRedraw, type ReadPageAgain } from "../../apps/ui/lib/v4/pageRedraw.js";
import { resetKeptPages } from "../../apps/ui/lib/v4/keptPage.js";
import type { ReadOwnerChanges } from "../../apps/ui/lib/v4/publicState.js";
import { DIG_REDRAW_WAIT_MS } from "../../apps/ui/lib/v4/digPageChange.js";
import type { DigTypedWords } from "../../apps/ui/lib/v4/digUndo.js";
import { useWordsInBox, useWordsKept } from "../../apps/ui/lib/v4/wordsInBoxes.js";
import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { ADVICE, correctedGame } from "../support/end-game-corrected.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

/*
 * The one function per page that reads it again and draws what came back: the read comes first, and nothing is drawn under an open dig box
 * or a field with words or focus. The new version waits, and is drawn once they are done, or when the person asks for it. A debate that is
 * hidden or no longer public never waits: it goes at once, on the refusal alone, and no older read brings it back; the words typed in the
 * boxes that go with it are handed over.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const debate = (question: string): PublicDebate =>
  ({ ...PublicDebateSchema.parse(structuredClone(seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF)!)), question });
const OLD = debate("Old question?");
const NEW = "New question?";
const readPublicDebate = vi.fn(async (_ref: string): Promise<PublicDebate> => debate(NEW));
const changesOf = (refs: readonly string[]) => ({ added_paths: refs.map((position_ref) => ({ position_ref })),
  open_now: [{ kind: "STILL_OPEN", text: "a", would_settle: "b", under: "p-1", place: "open:p-1" }] }) as unknown as OwnerPublicChanges;
const readOwnerPublicChanges = vi.fn(async (_run: string): Promise<OwnerPublicChanges> => changesOf(["p-1"]));
const readDigs = vi.fn(async (): Promise<unknown> => undefined);
const readStage = vi.fn(async (_run: string): Promise<unknown> => undefined);

let root: Root | null = null;
let host: HTMLDivElement;
let again: ReadPageAgain;
let timed: ReadOwnerChanges;
let mapDrawn: (OwnerPublicChanges | "GONE")[] = [];
let lost: DigTypedWords[] = [];
const wordsLost = (words: readonly DigTypedWords[]): void => { lost.push(...words); };
/** A box whose words the page would lose with it. */
function Box({ words }: Readonly<{ words: string }>) {
  useWordsInBox([{ of: "VIEW", text: words }]);
  return <textarea id="box" defaultValue={words} />;
}
const publicClient = { readPublicDebate };
function PublicPage({ other, words, drawn = OLD }: Readonly<{ other: boolean; words?: string; drawn?: PublicDebate }>) {
  const page = useReadPublicPageAgain(drawn, wordsLost, publicClient);
  again = page.readAgain;
  if (page.gone !== null) return <h1>{page.gone}</h1>;
  return (
    <main>
      <h1>{page.debate.question}</h1>
      {words === undefined ? null : <Box words={words} />}
      <div data-public-dig="" id="own"><textarea id="own-words" /></div>
      {other ? <div data-public-dig="" id="other"><textarea id="other-words" /></div> : null}
      <textarea id="report" />
      <textarea id="kept" readOnly value="Kept words." />
    </main>
  );
}
/** A page that shows the words it kept. */
function KeepingPage() {
  const kept = useWordsKept();
  const page = useReadPublicPageAgain(OLD, kept.keep, publicClient);
  again = page.readAgain;
  return <><h1>{page.debate.question}</h1>{page.debate === OLD ? <Box words="Mine." /> : null}<p id="told">{kept.words.map((one) => one.text)}</p></>;
}
const mapClient = { readOwnerPublicChanges };
function OwnMap({ words }: Readonly<{ words?: string }>) {
  const [shownNow, setShownNow] = useState<OwnerPublicChanges | null>(null);
  const [added, setAdded] = useState(true);
  const map = useReadOwnMapAgain({ runId: "run-1", shown: shownNow, draw: (_run, changes) => { mapDrawn.push(changes); setShownNow(changes); setAdded(changes.added_paths.length > 0); },
    drawGone: () => { mapDrawn.push("GONE"); setShownNow(null); setAdded(false); }, wordsLost, readDigs, readStage }, mapClient);
  again = map.readAgain;
  timed = map.readTimed;
  return <><textarea id="report" />{added && words !== undefined ? <Box words={words} /> : null}</>;
}
const shown = (): string => host.querySelector("h1")!.textContent!;
const at = (id: string): HTMLTextAreaElement => host.querySelector<HTMLTextAreaElement>(`#${id}`)!;
const settle = async (): Promise<void> => { await act(async () => { await new Promise((done) => setTimeout(done, 5)); }); };
const read = async (own: Element | null, change: Parameters<ReadPageAgain>[0] = { cause: null }): Promise<PageRedraw> => {
  let answer: PageRedraw | null = null;
  await act(async () => { answer = await again(change, own); });
  return answer!;
};
const write = (id: string, value: string): void => {
  at(id).value = value;
  at(id).dispatchEvent(new Event("input", { bubbles: true }));
};
const render = async (node: React.ReactNode): Promise<void> => { await act(async () => root!.render(node)); };

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mapDrawn = [];
  lost = [];
  resetKeptPages();
  for (const mock of [readPublicDebate, readOwnerPublicChanges, readDigs, readStage]) mock.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
});

describe("the public page", () => {
  it("nobody writes elsewhere: drawn before it answers, under the refused box too, whose words stay", async () => {
    await render(<PublicPage other={false} />);
    write("own-words", "Mine.");
    const answer = await read(at("own"));
    expect(answer.kind).toBe("DRAWN");
    expect(shown()).toBe(NEW);
    expect(at("own-words").value).toBe("Mine.");
  });
  it("another dig box is open: held, then drawn by itself once every box is closed or empty of the person", async () => {
    await render(<PublicPage other />);
    write("other-words", "Something else.");
    expect((await read(at("own"))).kind).toBe("HELD");
    await settle();
    expect(shown()).toBe(OLD.question);
    // The other box closes; the refused one is still open, and its words would go with the page: still held.
    await render(<PublicPage other={false} />);
    await settle();
    expect(shown()).toBe(OLD.question);
    await act(async () => { host.querySelector("#own")!.removeAttribute("data-public-dig"); write("report", ""); });
    await settle();
    expect(shown()).toBe(NEW);
  });
  it("a field with words holds it, and one with focus; a field that only shows words does not", async () => {
    await render(<PublicPage other={false} />);
    const own = at("own");
    expect(writingOutside(own)).toBe(false);
    write("report", "This is wrong.");
    expect(writingOutside(own)).toBe(true);
    write("report", "");
    expect(writingOutside(own)).toBe(false);
    at("report").focus();
    expect(writingOutside(own)).toBe(true);
    at("report").blur();
    expect(writingOutside(own)).toBe(false);
    expect(writingOutside(null)).toBe(true);
  });
  it("selected text holds it, and so does an open dialog; the own map, which a phone opens as one, does not", async () => {
    await render(<PublicPage other={false} />);
    await act(async () => { host.querySelector("#own")!.removeAttribute("data-public-dig"); });
    document.getSelection()!.selectAllChildren(host.querySelector("h1")!);
    expect((await read(null)).kind).toBe("HELD");
    expect(shown()).toBe(OLD.question);
    await act(async () => { document.getSelection()!.removeAllRanges(); document.dispatchEvent(new Event("selectionchange")); });
    await settle();
    expect(shown()).toBe(NEW);
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("aria-modal", "true");
    expect(writingOutside(null)).toBe(true);
    readPublicDebate.mockResolvedValueOnce(debate("Newer still?"));
    expect((await read(null)).kind).toBe("HELD");
    await act(async () => { dialog.remove(); });
    await settle();
    expect(shown()).toBe("Newer still?");
    dialog.className = "m4DebSheet";
    document.body.append(dialog);
    expect(writingOutside(null)).toBe(false);
    dialog.remove();
  });
  it("text selected inside the refused box does not hold it, as its words do not", async () => {
    await render(<PublicPage other={false} />);
    const reason = document.createElement("p");
    reason.textContent = "The reason.";
    host.querySelector("#own")!.append(reason);
    document.getSelection()!.selectAllChildren(reason);
    expect(document.getSelection()!.toString()).toBe("The reason.");
    expect(writingOutside(null)).toBe(true);
    expect((await read(at("own"))).kind).toBe("DRAWN");
    expect(shown()).toBe(NEW);
    document.getSelection()!.removeAllRanges();
  });
  it("words that went with their box are on the page by the time it answers", async () => {
    await render(<KeepingPage />);
    let told: string | null = null;
    await act(async () => {
      await again({ cause: null }, at("box"));
      told = host.querySelector("#told")!.textContent;
    });
    expect(told).toBe("Mine.");
  });
  it("showNow draws the newest version held, once, whichever read gave it", async () => {
    await render(<PublicPage other />);
    const first = await read(at("own"));
    readPublicDebate.mockResolvedValueOnce(debate("Newer still?"));
    const second = await read(at("own"));
    expect(second.kind).toBe("HELD");
    await act(async () => { if (first.kind === "HELD") first.showNow(); });
    expect(shown()).toBe("Newer still?");
    readPublicDebate.mockResolvedValueOnce(debate("And one more?"));
    await read(null);
    const waiting = shown();
    await act(async () => { if (second.kind === "HELD") second.showNow(); });
    expect([waiting, shown()]).toEqual(["Newer still?", "And one more?"]);
  });
  it("nothing changed: SAME, though someone writes, and nothing waits any more", async () => {
    const open_now = [{ kind: "STILL_OPEN" as const, text: "a", would_settle: "b", under: "p-1" }];
    await render(<PublicPage other />);
    write("other-words", "Something else.");
    expect((await read(null)).kind).toBe("HELD");
    // The same debate, its members in another order and one said to be undefined.
    const again_ = Object.fromEntries(Object.entries(structuredClone(OLD)).reverse()) as unknown as PublicDebate;
    readPublicDebate.mockResolvedValueOnce({ ...again_, report_older: undefined } as PublicDebate);
    expect((await read(null)).kind).toBe("SAME");
    await render(<PublicPage other={false} />);
    await act(async () => { host.querySelector("#own")!.removeAttribute("data-public-dig"); write("own-words", ""); });
    await settle();
    expect(shown()).toBe(OLD.question);
    readPublicDebate.mockResolvedValueOnce({ ...OLD, open_now } as PublicDebate);
    expect((await read(null)).kind).toBe("DRAWN");
  });
  it("a main answer written later whose copy reached the page earlier than the one shown is a new version: drawn, and held while someone writes", async () => {
    const next: PublicDebate = { ...OLD, main_answer_update: { updated_at: "2026-12-01T10:05:00.000Z", segments: [{ text: "The newer version." }] } };
    const now: PublicDebate = { ...next, main_answer_update: { updated_at: "2026-12-01T10:07:00.000Z", segments: [{ text: "The older version." }] } };
    readPublicDebate.mockResolvedValueOnce(next).mockResolvedValueOnce(next).mockResolvedValueOnce(next);
    await render(<PublicPage other={false} drawn={now} />);
    expect((await read(at("own"))).kind).toBe("DRAWN");
    expect((await read(at("own"))).kind).toBe("SAME");
    await render(<PublicPage other={false} drawn={{ ...now }} />);
    write("report", "Half a thought.");
    expect((await read(at("own"))).kind).toBe("HELD");
  });
  it("an upvote alone is drawn when nobody writes, and is no new version for someone who does", async () => {
    await render(<PublicPage other />);
    readPublicDebate.mockResolvedValue({ ...OLD, vote_count: 41 });
    expect((await read(null)).kind).toBe("SAME");
    await render(<PublicPage other={false} />);
    expect((await read(at("own"))).kind).toBe("DRAWN");
    expect((await read(at("own"))).kind).toBe("SAME");
    readPublicDebate.mockImplementation(async () => debate(NEW));
  });
  it("the session is over: not drawn, and another try cannot help; any other failure may be tried again", async () => {
    await render(<PublicPage other={false} />);
    readPublicDebate.mockRejectedValueOnce(new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"));
    expect(await read(null)).toEqual({ kind: "NOT_DRAWN", again: false });
    readPublicDebate.mockRejectedValueOnce(new Error("offline"));
    expect(await read(null)).toEqual({ kind: "NOT_DRAWN" });
  });
  describe("what the server's answer to the read says", () => {
    const route = (code: string) => () => Response.json({ error: code }, { status: code === "DEBATE_UNDER_REVIEW" ? 410 : 404 });
    const answers = (answer: () => Response | Promise<Response>) => readPublicDebate.mockImplementationOnce(
      (ref) => createContractClient("https://site.test", (async () => answer()) as typeof fetch).readPublicDebate(ref));
    it.each([
      ["the debate route's own 'not found': not public any more", route("DEBATE_NOT_FOUND"), "NOT_PUBLIC"],
      ["the debate route's own 'under review'", route("DEBATE_UNDER_REVIEW"), "UNDER_REVIEW"]
    ] as const)("%s: gone at once, though someone writes", async (_name, answer, why) => {
      answers(answer);
      // The same failure, heard by a read beside this one, is handed over as this change.
      expect(goneChangeOf(await readPublicDebate(PUBLIC_REF).catch((failure: unknown) => failure))).toEqual({ cause: `PUBLIC_DIG_${why}` });
      answers(answer);
      await render(<PublicPage other words="Half a sentence" />);
      expect((await read(null)).kind).toBe("GONE");
      expect(shown()).toBe(why);
      expect(lost).toHaveLength(1);
    });
    it.each([
      ["a proxy's 404 page", () => new Response("<h1>404</h1>", { status: 404, headers: { "content-type": "text/html" } })],
      ["a 404 of a route that is not there", () => Response.json({ error: "Not Found", message: "Route GET:/v1/public/debates/x not found", statusCode: 404 }, { status: 404 })],
      ["a 404 that speaks of something else", route("RUN_NOT_FOUND")],
      ["a 500", () => Response.json({ error: "INTERNAL_ERROR" }, { status: 500 })],
      ["the API's 503 for a debate it cannot read for the moment", () => Response.json({ error: "SERVICE_BUSY", message: "SERVICE_BUSY" }, { status: 503, headers: { "retry-after": "2" } })],
      ["a 503 that names the debate", () => Response.json({ error: "DEBATE_NOT_FOUND" }, { status: 503 })],
      ["no connection", () => Promise.reject(new TypeError("fetch failed"))]
    ] as const)("%s: nothing is removed and nothing is claimed", async (_name, answer) => {
      answers(answer);
      expect(goneChangeOf(await readPublicDebate(PUBLIC_REF).catch((failure: unknown) => failure))).toBeNull();
      answers(answer);
      await render(<PublicPage other={false} />);
      expect(await read(null)).toEqual({ kind: "NOT_DRAWN" });
      expect(shown()).toBe(OLD.question);
    });
    it("an older read's 'not found' that comes late does not remove what a newer read found", async () => {
      let late: (answer: Response) => void = () => undefined;
      answers(() => new Promise<Response>((done) => { late = done; }));
      await render(<PublicPage other={false} />);
      const older = again({ cause: null }, null);
      expect((await read(at("own"))).kind).toBe("DRAWN");
      await act(async () => { late(route("DEBATE_NOT_FOUND")()); });
      expect((await older).kind).toBe("DRAWN");
      expect(shown()).toBe(NEW);
    });
    it("no answer in time: nothing is removed and nothing is claimed", async () => {
      vi.useFakeTimers();
      try {
        answers(() => new Promise<Response>(() => undefined));
        await render(<PublicPage other={false} />);
        const late = again({ cause: null }, null);
        await act(async () => { await vi.advanceTimersByTimeAsync(DIG_REDRAW_WAIT_MS); });
        expect(await late).toEqual({ kind: "NOT_DRAWN" });
        expect(shown()).toBe(OLD.question);
      } finally {
        vi.useRealTimers();
      }
    });
  });
  it.each([["PUBLIC_DIG_UNDER_REVIEW", "UNDER_REVIEW"], ["PUBLIC_DIG_NOT_PUBLIC", "NOT_PUBLIC"]] as const)(
    "a refusal that says %s is enough: gone at once under every open box, with no read to wait for", async (cause, why) => {
      await render(<PublicPage other words="Half a sentence" />);
      write("other-words", "Something else.");
      expect((await read(at("own"), { cause })).kind).toBe("GONE");
      expect(readPublicDebate).not.toHaveBeenCalled();
      expect(shown()).toBe(why);
      expect(host.textContent).not.toContain(OLD.question);
      expect(lost).toEqual([{ of: "VIEW", text: "Half a sentence" }]);
    });
  it("the read itself says under review: gone at once too, though someone writes", async () => {
    readPublicDebate.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW: x", "DEBATE_UNDER_REVIEW"));
    await render(<PublicPage other words="Half a sentence" />);
    write("report", "This is wrong.");
    expect((await read(null)).kind).toBe("GONE");
    expect(shown()).toBe("UNDER_REVIEW");
    expect(lost).toHaveLength(1);
  });
  it("a version held before the debate went is never drawn after it", async () => {
    await render(<PublicPage other />);
    const held = await read(at("own"));
    await read(null, { cause: "PUBLIC_DIG_UNDER_REVIEW" });
    await act(async () => { if (held.kind === "HELD") held.showNow(); });
    await settle();
    expect(shown()).toBe("UNDER_REVIEW");
  });
  it("an older read that answers late is dropped: a gone debate stays gone, and a newer version stands", async () => {
    let answer: (one: PublicDebate) => void = () => undefined;
    const late = () => readPublicDebate.mockImplementationOnce(() => new Promise<PublicDebate>((done) => { answer = done; }));
    await render(<PublicPage other={false} />);
    late();
    let older: Promise<PageRedraw> = again({ cause: null }, at("own"));
    await read(at("own"));
    await act(async () => { answer(debate("Older?")); });
    expect((await older).kind).toBe("DRAWN");
    expect(shown()).toBe(NEW);
    late();
    older = again({ cause: null }, null);
    await read(null, { cause: "PUBLIC_DIG_UNDER_REVIEW" });
    await act(async () => { answer(debate("Older?")); });
    expect((await older).kind).toBe("GONE");
    expect(shown()).toBe("UNDER_REVIEW");
  });
  it("an older read that answers after a version our team corrected does not bring the old words back", async () => {
    await render(<PublicPage other={false} />);
    let answer!: (found: PublicDebate) => void;
    readPublicDebate.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const older = again({ cause: null }, null);
    readPublicDebate.mockResolvedValueOnce({ ...debate(NEW), changed_after_review: true });
    expect((await read(null)).kind).toBe("DRAWN");
    expect(shown()).toBe(NEW);
    await act(async () => { answer(debate("Older question?")); await older; });
    expect((await older).kind).toBe("DRAWN");
    expect(shown()).toBe(NEW);
  });
  it("a page the server drew before does not bring a gone debate back; a newer read that finds it does", async () => {
    await render(<PublicPage other={false} />);
    await read(null, { cause: "PUBLIC_DIG_NOT_PUBLIC" });
    await render(<PublicPage other={false} drawn={debate("Drawn earlier?")} />);
    expect(shown()).toBe("NOT_PUBLIC");
    expect((await read(null)).kind).toBe("DRAWN");
    expect(shown()).toBe(NEW);
  });
});

// The page draws the thing the person asked for from the read in force alone: what a newer read no longer holds is nowhere on it.
describe("the public page that shows the thing the person asked for", () => {
  const RECIPE = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
  const SETTLED = ["Zanzibar cloves at dusk", "Quince paste rests nine days"];
  /** The page's debate with what its first path settled, in words that stand nowhere else on it. */
  const debateWith = (holds: Readonly<Record<string, unknown>>): PublicDebate => {
    const base = publicReadsDebate();
    return { ...PublicDebateSchema.parse({ ...base, ...holds }),
      branches: { ...base.branches!, paths: base.branches!.paths.map((path, at) => (at === 0 ? { ...path, settled: SETTLED.join("\n") } : path)) } } as PublicDebate;
  };
  const FULL = debateWith({ end_game: RECIPE });
  function ThingPage() {
    const page = useReadPublicPageAgain(FULL, wordsLost, publicClient);
    again = page.readAgain;
    return <PublicDebateOverview debate={page.debate} catalog={publicEnglish} storyCatalog={publicEnglish} storyLocale="en" locale="en"
      onDetails={() => undefined} onRead={() => undefined} />;
  }
  const flat = (words: string): string => words.replace(/\s+/gu, " ").trim();
  const drawn = (): string => flat(host.textContent!);
  /** Every text of the thing's structure the page wrote out before the read, less what the newer debate itself says. */
  const wordsOf = (value: unknown): string[] => typeof value === "string" ? [flat(value)]
    : value !== null && typeof value === "object" ? Object.values(value).flatMap(wordsOf) : [];
  const oldWords = (next: PublicDebate): string[] => {
    const { branches: _paths, ...said } = next;
    const still = flat(wordsOf(said).join(" "));
    return [...new Set([...wordsOf(RECIPE), ...SETTLED])].filter((words) => words.length > 8 && drawn().includes(words) && !still.includes(words));
  };

  it.each([
    ["a corrected one: the team's plain lines", { end_game: correctedGame(false) }, "Corrected by our team"],
    ["a page without it: the ordinary answer with its warning", { advice_line: true }, ADVICE]
  ] as const)("the page is read again and brings %s; nothing of the old thing stays", async (_name, holds, says) => {
    await render(<ThingPage />);
    // Every line in the open, and the first path's panel beside it.
    await act(async () => { host.querySelector<HTMLButtonElement>(".m4EndGameAll")!.click(); });
    await act(async () => { host.querySelector<HTMLElement>(`[data-row="path:${FULL.branches!.paths[0]!.path_id}"]`)!.click(); });
    expect(host.querySelector("[data-public-panel='path']")).not.toBeNull();
    const next = debateWith(holds);
    const before = oldWords(next);
    for (const words of [RECIPE.title, RECIPE.reasons.why_this_version, RECIPE.choices[0]!.why, ...SETTLED]) expect(before).toContain(flat(words));
    expect(drawn()).not.toContain(says);

    readPublicDebate.mockResolvedValueOnce(next);
    expect((await read(null)).kind).toBe("DRAWN");
    expect(drawn()).toContain(says);
    expect(before.filter((words) => drawn().includes(words))).toEqual([]);
    expect(host.querySelector("[data-end-game-asked], [data-end-game-mark], [data-end-game-open], .m4EndGameAll, [data-path-decides], .m4PathSettledList")).toBeNull();
  });
});

describe("the owner's own map", () => {
  it("draws the page's changes, names only the open questions it draws, and asks for the stage only when the change is about it", async () => {
    await render(<OwnMap />);
    expect(await read(null)).toEqual({ kind: "DRAWN", openPlaces: ["open:p-1"] });
    expect(mapDrawn).toHaveLength(1);
    expect(readDigs).toHaveBeenCalledTimes(1);
    expect(readStage).not.toHaveBeenCalled();
  });
  it.each(["PUBLIC_DIG_UNDER_REVIEW", "PUBLIC_DIG_NOT_PUBLIC"] as const)("%s: what the page added goes at once, whoever writes and whatever fails", async (cause) => {
    readOwnerPublicChanges.mockRejectedValue(new Error("offline"));
    readDigs.mockRejectedValueOnce(new Error("offline"));
    readStage.mockRejectedValueOnce(new Error("offline"));
    await render(<OwnMap words="Half a sentence" />);
    write("report", "Words");
    expect((await read(null, { cause })).kind).toBe("GONE");
    readOwnerPublicChanges.mockImplementation(async () => changesOf(["p-1"]));
    expect(mapDrawn).toEqual(["GONE"]);
    expect(lost).toEqual([{ of: "VIEW", text: "Half a sentence" }]);
    expect(readStage).toHaveBeenCalledWith("run-1");
  });
  it("the route's own 'not found' for what its page added: that goes, and the stage is asked; a bare 404 leaves it", async () => {
    await render(<OwnMap words="Half a sentence" />);
    readOwnerPublicChanges.mockRejectedValueOnce(new ContractHttpError("NOT_FOUND", 404, "x", null));
    expect(await read(null)).toEqual({ kind: "NOT_DRAWN" });
    readOwnerPublicChanges.mockRejectedValueOnce(new ContractHttpError("NOT_FOUND", 404, "DEBATE_NOT_FOUND", "DEBATE_NOT_FOUND"));
    expect(await read(null)).toEqual({ kind: "GONE" });
    expect(mapDrawn).toEqual(["GONE"]);
    expect(lost).toHaveLength(1);
    expect(readStage).toHaveBeenCalledTimes(1);
    readOwnerPublicChanges.mockRejectedValueOnce(new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND", "RUN_NOT_FOUND"));
    expect(await read(null)).toEqual({ kind: "GONE" });
  });
  it("the map's own timed read says 'not found': the same, though someone writes", async () => {
    await render(<OwnMap words="Half a sentence" />);
    const failing = (failure: Error) => act(async () => { timed("run-1", async () => { throw failure; }, () => true); });
    await failing(new Error("offline"));
    expect(mapDrawn).toEqual([]);
    await failing(new ContractHttpError("NOT_FOUND", 404, "DEBATE_NOT_FOUND", "DEBATE_NOT_FOUND"));
    expect(mapDrawn).toEqual(["GONE"]);
  });
  it("an older read that answers late does not bring back what went", async () => {
    let answer: (one: OwnerPublicChanges) => void = () => undefined;
    readOwnerPublicChanges.mockImplementationOnce(() => new Promise<OwnerPublicChanges>((done) => { answer = done; }));
    await render(<OwnMap />);
    const older = again({ cause: null }, null);
    await read(null, { cause: "PUBLIC_DIG_UNDER_REVIEW" });
    await act(async () => { answer(changesOf(["p-1"])); });
    expect((await older).kind).toBe("GONE");
    expect(mapDrawn).toEqual(["GONE"]);
  });
  it("nothing changed: SAME, and nothing is drawn again; an ended session says that another try cannot help", async () => {
    await render(<OwnMap />);
    await read(null);
    write("report", "Words");
    expect(await read(null)).toEqual({ kind: "SAME", openPlaces: ["open:p-1"] });
    expect(mapDrawn).toHaveLength(1);
    readOwnerPublicChanges.mockRejectedValueOnce(new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"));
    expect(await read(null)).toEqual({ kind: "NOT_DRAWN", again: false });
  });
  describe("the map's own timed read", () => {
    const readNow = async (refs: readonly string[], wanted = true): Promise<void> => {
      await act(async () => { timed("run-1", async () => changesOf(refs), () => wanted); });
    };
    it("waits for someone writing, as every read does, and is not drawn over by an older one held before it", async () => {
      await render(<OwnMap />);
      write("report", "Words");
      readOwnerPublicChanges.mockResolvedValueOnce(changesOf(["older"]));
      expect((await read(null)).kind).toBe("HELD");
      await readNow(["p-1", "p-2"]);
      expect(mapDrawn).toEqual([]);
      await act(async () => { write("report", ""); });
      await settle();
      expect(mapDrawn).toEqual([changesOf(["p-1", "p-2"])]);
    });
    it("one that began before the debate was hidden, or whose map is gone, draws nothing", async () => {
      let answer: (one: OwnerPublicChanges) => void = () => undefined;
      await render(<OwnMap />);
      timed("run-1", () => new Promise<OwnerPublicChanges>((done) => { answer = done; }), () => true);
      await read(null, { cause: "PUBLIC_DIG_UNDER_REVIEW" });
      await act(async () => { answer(changesOf(["p-1"])); });
      await readNow(["p-1"], false);
      expect(mapDrawn).toEqual(["GONE"]);
    });
  });
  it("a read that fails draws nothing; someone writing holds it", async () => {
    await render(<OwnMap />);
    readOwnerPublicChanges.mockRejectedValueOnce(new Error("offline"));
    expect((await read(null)).kind).toBe("NOT_DRAWN");
    write("report", "Words");
    expect((await read(null)).kind).toBe("HELD");
    await settle();
    expect(mapDrawn).toHaveLength(0);
    await act(async () => { write("report", ""); });
    await settle();
    expect(mapDrawn).toHaveLength(1);
  });
});
