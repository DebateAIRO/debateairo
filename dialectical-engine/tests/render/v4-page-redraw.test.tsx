// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicDebateSchema, type OwnerPublicChanges, type PublicDebate } from "@debateai/contract";
import { useReadOwnMapAgain, useReadPublicPageAgain, writingOutside, type PageRedraw, type ReadPageAgain } from "../../apps/ui/lib/v4/pageRedraw.js";
import type { DigTypedWords } from "../../apps/ui/lib/v4/digUndo.js";
import { useWordsInBox } from "../../apps/ui/lib/v4/wordsInBoxes.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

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
const mapClient = { readOwnerPublicChanges };
function OwnMap({ words }: Readonly<{ words?: string }>) {
  const [added, setAdded] = useState(true);
  again = useReadOwnMapAgain({ runId: "run-1", draw: (_run, changes) => { mapDrawn.push(changes); setAdded(changes.added_paths.length > 0); },
    drawGone: () => { mapDrawn.push("GONE"); setAdded(false); }, wordsLost, readDigs, readStage }, mapClient);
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
  it("showNow draws what is held, once; a newer version takes the place of the one held", async () => {
    await render(<PublicPage other />);
    const first = await read(at("own"));
    readPublicDebate.mockResolvedValueOnce(debate("Newer still?"));
    const second = await read(at("own"));
    await act(async () => { if (first.kind === "HELD") first.showNow(); });
    expect(shown()).toBe(OLD.question);
    await act(async () => { if (second.kind === "HELD") second.showNow(); });
    expect(shown()).toBe("Newer still?");
  });
  it("one failed read, a 404 too, removes nothing and claims nothing: the read says 404 while it is only busy", async () => {
    await render(<PublicPage other={false} />);
    for (const failure of [new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND: x", "RUN_NOT_FOUND"), new Error("offline")]) {
      readPublicDebate.mockRejectedValueOnce(failure);
      expect((await read(null)).kind).toBe("NOT_DRAWN");
      expect(shown()).toBe(OLD.question);
    }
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
  it("a page the server drew before does not bring a gone debate back; a newer read that finds it does", async () => {
    await render(<PublicPage other={false} />);
    await read(null, { cause: "PUBLIC_DIG_NOT_PUBLIC" });
    await render(<PublicPage other={false} drawn={debate("Drawn earlier?")} />);
    expect(shown()).toBe("NOT_PUBLIC");
    expect((await read(null)).kind).toBe("DRAWN");
    expect(shown()).toBe(NEW);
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
