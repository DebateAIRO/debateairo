// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicDebateSchema, type OwnerPublicChanges, type PublicDebate } from "@debateai/contract";
import { useReadOwnMapAgain, useReadPublicPageAgain, writingOutside, type PageRedraw, type ReadPageAgain } from "../../apps/ui/lib/v4/pageRedraw.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * The one function per page that reads it again and draws what came back: the read comes first, and nothing is drawn under an open dig box
 * or a field with words or focus. The new version waits, and is drawn once they are done, or when the person asks for it.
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
let mapDrawn: OwnerPublicChanges[] = [];
function PublicPage({ other }: Readonly<{ other: boolean }>) {
  const page = useReadPublicPageAgain(OLD, { readPublicDebate });
  again = page.readAgain;
  return (
    <main>
      <h1>{page.gone ?? page.debate.question}</h1>
      <div data-public-dig="" id="own"><textarea id="own-words" /></div>
      {other ? <div data-public-dig="" id="other"><textarea id="other-words" /></div> : null}
      <textarea id="report" />
      <textarea id="kept" readOnly value="Kept words." />
    </main>
  );
}
function OwnMap() {
  again = useReadOwnMapAgain({ runId: "run-1", draw: (_run, changes) => { mapDrawn.push(changes); }, readDigs, readStage }, { readOwnerPublicChanges });
  return <textarea id="report" />;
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
  it("nothing found: gone only when the refusal says it is not public, or when it is news", async () => {
    const nothing = new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND: x", "RUN_NOT_FOUND");
    readPublicDebate.mockRejectedValue(nothing);
    await render(<PublicPage other={false} />);
    expect((await read(at("own"))).kind).toBe("NOT_DRAWN");
    expect(shown()).toBe(OLD.question);
    write("report", "Half a sentence");
    const held = await read(null, { cause: null, news: true });
    // Gone while someone writes: the words stay on the page until they are done.
    expect(held.kind).toBe("HELD");
    expect(at("report").value).toBe("Half a sentence");
    await act(async () => { if (held.kind === "HELD") held.showNow(); });
    expect(shown()).toBe("NOT_PUBLIC");
    readPublicDebate.mockImplementation(async () => debate(NEW));
  });
});

describe("the owner's own map", () => {
  it("draws the page's changes, names only the open questions it draws, and asks for the stage only when the change is about it", async () => {
    await render(<OwnMap />);
    expect(await read(null)).toEqual({ kind: "DRAWN", openPlaces: ["open:p-1"] });
    expect(mapDrawn).toHaveLength(1);
    expect(readDigs).toHaveBeenCalledTimes(1);
    expect(readStage).not.toHaveBeenCalled();
    readOwnerPublicChanges.mockResolvedValueOnce(changesOf([]));
    expect(await read(null, { cause: "PUBLIC_DIG_UNDER_REVIEW" })).toEqual({ kind: "DRAWN", openPlaces: [] });
    expect(readStage).toHaveBeenCalledWith("run-1");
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
