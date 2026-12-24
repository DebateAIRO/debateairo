// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type AnswerIndex } from "@debateai/contract";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";

/*
 * The signed-in person's home page, open for hours: "Your debates" follows what happens elsewhere, what is typed in the question box stays,
 * and the page ends with its person's session. The server draws the page, so here a small page stands in for its drawing: the router's
 * refresh is what the site calls to have it drawn again.
 */
const lane = vi.hoisted(() => {
  const refresh = vi.fn();
  return { refresh, router: { refresh }, readAnswerIndex: vi.fn(), session: null as unknown as () => Promise<unknown> };
});
vi.mock("next/navigation", () => ({ useRouter: () => lane.router }));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(),
  contractClient: { readAnswerIndex: (...args: unknown[]) => lane.readAnswerIndex(...args) }, validateSession: () => lane.session() }));

import { OwnHomeCount, OwnHomeList, OwnHomeSession } from "../../apps/ui/components/OwnHomeLive.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { LINGER_MS, LOOK_EVERY_MS, SETTLE_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { READ_AGAIN_MS } from "../../apps/ui/lib/v4/liveReading.js";
import { HOME_INDEX_ROWS, homeIndexMark } from "../../apps/ui/lib/v4/homeList.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const FERRY = "Should our town build a second ferry pier?";
const TRAM = "Should the city fund the tram line?";
const TYPED = "Should the harbour be dredged?";
const HINT = "Sign in or create an account above to see your debates.";
const row = (n: number, question: string, extra: Record<string, unknown> = {}) => ({ answer_id: `a-${n}`, run_ref: `r-${n}`, question_line: question, serve_state: "COMPOSED", created_at_sequence: n, ...extra });
const indexOf = (items: unknown[], runs: unknown[] = []): AnswerIndex => ({ items, open_runs: runs, limit: 50, offset: 0, total: items.length + runs.length }) as unknown as AnswerIndex;

let line: LiveLineStandIn;
let root: Root | null = null;
let host: HTMLDivElement;
let cookie = "";
let serverIndex: AnswerIndex;
/** Whose page the server draws now; null: the visitor's. */
let account: string | null;
let drawAgain: () => void = () => undefined;

function Box() {
  const [text, setText] = useState("");
  return <textarea value={text} onChange={(event) => setText(event.target.value)} />;
}
const handOver = () => ({ account, index: serverIndex, list: { mark: homeIndexMark(serverIndex) } });
/** The page as the router keeps it; null: the server draws it. */
let kept: ReturnType<typeof handOver> | null = null;
/** What the server draws, for whoever is signed in as it draws. */
function ServerPage() {
  const [page, setPage] = useState(() => kept ?? handOver());
  // The router keeps the very page the server drew.
  kept = page;
  drawAgain = () => setPage(handOver());
  if (page.account === null) return <p id="landing">A better way to decide.</p>;
  return (
    <OwnHomeSession>
      <Box />
      <b><OwnHomeCount>{`${page.index.total} total`}</OwnHomeCount></b>
      <OwnHomeList list={page.list} signedOutText={HINT} loadingText="Loading…">
        <ul>{[...page.index.open_runs, ...page.index.items].map((one) => <li key={one.run_ref}>{one.question_line}</li>)}</ul>
      </OwnHomeList>
    </OwnHomeSession>
  );
}
const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await pass(0); };
const listed = (): string[] => [...host.querySelectorAll("li")].map((one) => one.textContent ?? "");
const box = (): HTMLTextAreaElement | null => host.querySelector("textarea");
async function changed(): Promise<void> {
  line.change("LIST");
  await flush();
}
async function type(text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box()!, text);
    box()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const signIn = (letter: string, who: string): void => {
  account = who;
  cookie = `__Host-debateai-csrf=${letter.repeat(43)}`;
  lane.session = async () => ({ asker_id: who });
};
const signOutElsewhere = (): void => {
  account = null;
  cookie = "";
  lane.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
};
/** The browser puts the whole page away (pagehide), or takes it out again as it was (pageshow), at Back or Forward. */
const browserKeeps = (type: "pagehide" | "pageshow", persisted = true): void => {
  act(() => { window.dispatchEvent(Object.assign(new Event(type), { persisted })); });
};
const anotherTabSays = async (): Promise<void> => { await act(async () => announceSessionChange()); await flush(); };

beforeEach(async () => {
  vi.useFakeTimers();
  line = new LiveLineStandIn();
  kept = null;
  signIn("a", "ana");
  serverIndex = indexOf([row(20, FERRY)]);
  lane.refresh.mockReset().mockImplementation(() => drawAgain());
  lane.readAnswerIndex.mockReset().mockImplementation(async () => structuredClone(serverIndex));
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookie);
  vi.stubGlobal("fetch", liveLineFetch(line, () => cookie !== ""));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<ServerPage />));
  await pass(SETTLE_MS);
  await flush();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await vi.advanceTimersByTimeAsync(LINGER_MS + SETTLE_MS);
  expect(line.openLines).toBe(0);
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("\"Your debates\" on the home page", () => {
  it("as it opens, one look at the same list; the page the server just drew is not drawn again", () => {
    expect(lane.readAnswerIndex.mock.calls).toEqual([[HOME_INDEX_ROWS, 0]]);
    expect(lane.refresh).not.toHaveBeenCalled();
    expect(listed()).toEqual([FERRY]);
    expect(host.querySelector("b")!.textContent).toBe("1 total");
  });

  it("a debate asked elsewhere is there by itself, and one deleted elsewhere goes; the words being typed stay, and so does the cursor", async () => {
    await type(TYPED);
    const field = box()!;
    field.focus();
    serverIndex = indexOf([row(20, FERRY)], [{ run_ref: "r-30", question_line: TRAM, state: "RUNNING", created_at_sequence: 30 }]);
    await pass(TELL_GAP_MS);
    await changed();
    expect(listed()).toEqual([TRAM, FERRY]);
    serverIndex = indexOf([row(20, FERRY)]);
    await pass(TELL_GAP_MS);
    await changed();
    expect(listed()).toEqual([FERRY]);
    expect(box()).toBe(field);
    expect(field.value).toBe(TYPED);
    expect(document.activeElement).toBe(field);
    expect(line.asked.filter((one) => !one.once)).toHaveLength(1);
  });

  it("a change that leaves the list saying the same draws nothing", async () => {
    await pass(TELL_GAP_MS);
    await changed();
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(2);
    expect(lane.refresh).not.toHaveBeenCalled();
  });

  it("a server that cannot answer just now: the list stays as it is, and is tried again", async () => {
    await pass(TELL_GAP_MS);
    serverIndex = indexOf([]);
    lane.readAnswerIndex.mockImplementation(async () => { throw new ContractHttpError("RATE_LIMITED", 429, "x", "RATE_LIMITED"); });
    await changed();
    expect(lane.refresh).not.toHaveBeenCalled();
    expect(listed()).toEqual([FERRY]);
    lane.readAnswerIndex.mockImplementation(async () => structuredClone(serverIndex));
    await pass(READ_AGAIN_MS * 1.25);
    await flush();
    expect(listed()).toEqual([]);
  });

  it("a waiting debate's expected start is in no list, so a change always draws the page then", () => {
    expect(homeIndexMark(indexOf([], [{ run_ref: "r-1", state: "WAITING" }]))).toBeNull();
    expect(homeIndexMark(indexOf([row(1, FERRY, { private_copy_of: "x" })]))).toBeNull();
    expect(homeIndexMark(indexOf([row(1, FERRY)]))).toBe(homeIndexMark(indexOf([row(1, FERRY)])));
    expect(homeIndexMark(indexOf([row(1, FERRY)]))).not.toBe(homeIndexMark(indexOf([row(1, TRAM)])));
  });
});

describe("who is signed in", () => {
  it("signed out in another tab, nothing being written: the page becomes the visitor's", async () => {
    signOutElsewhere();
    await anotherTabSays();
    expect(host.querySelector("#landing")).not.toBeNull();
    expect(host.textContent).not.toContain(FERRY);
  });

  it("their list is off the screen before the new page is there", async () => {
    lane.refresh.mockImplementation(() => undefined);
    signOutElsewhere();
    await anotherTabSays();
    expect(host.textContent).toBe(HINT);
    lane.readAnswerIndex.mockClear();
    await pass(TELL_GAP_MS);
    await changed();
    await pass(300_000);
    expect(lane.readAnswerIndex).not.toHaveBeenCalled();
  });

  it("signed out in another tab while a question is typed: only the list goes, the words stay; signed in once more, the list is back", async () => {
    await type(TYPED);
    signOutElsewhere();
    await anotherTabSays();
    expect(lane.refresh).not.toHaveBeenCalled();
    expect(box()!.value).toBe(TYPED);
    expect(listed()).toEqual([]);
    expect(host.textContent).toContain(HINT);
    expect(host.querySelector("b")!.textContent).toBe("");
    await pass(LINGER_MS + SETTLE_MS);
    const asked = line.asked.length;
    await pass(600_000);
    expect([line.openLines, line.asked.length]).toEqual([0, asked]);
    signIn("b", "ana");
    serverIndex = indexOf([row(30, TRAM), row(20, FERRY)]);
    await anotherTabSays();
    expect(listed()).toEqual([TRAM, FERRY]);
    expect(box()!.value).toBe(TYPED);
  });

  it("the session ended and no tab says so: the line hears it, the list goes, the typed words stay", async () => {
    await type(TYPED);
    signIn("y", "ana");
    await anotherTabSays();
    let over = false;
    vi.stubGlobal("fetch", liveLineFetch(line, () => cookie !== "" && !over));
    vi.spyOn(document, "cookie", "set").mockImplementation(() => { cookie = ""; });
    line.closeAll();
    await pass(LOOK_EVERY_MS);
    expect(listed()).toEqual([FERRY]);
    over = true;
    lane.session = async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED"); };
    line.closeAll();
    await pass(LOOK_EVERY_MS);
    expect(listed()).toEqual([]);
    expect(host.textContent).toContain(HINT);
    expect(box()!.value).toBe(TYPED);
  });

  it("Back to a page the router kept: a debate deleted meanwhile is never seen again; one that is still there is, after a read, without a new drawing", async () => {
    const away = async (): Promise<void> => {
      await act(async () => root!.render(null));
      let answer: () => void = () => undefined;
      lane.readAnswerIndex.mockReset().mockImplementation(async () => { await new Promise<void>((done) => { answer = done; }); return structuredClone(serverIndex); });
      await act(async () => root!.render(<ServerPage />));
      await flush();
      expect(listed()).toEqual([]);
      expect(host.textContent).toContain("Loading…");
      await act(async () => answer());
      await flush();
    };
    lane.refresh.mockClear();
    await away();
    expect(listed()).toEqual([FERRY]);
    expect(lane.refresh).not.toHaveBeenCalled();
    serverIndex = indexOf([row(30, TRAM)]);
    await away();
    expect(listed()).toEqual([TRAM]);
    expect(lane.refresh).toHaveBeenCalledTimes(1);
  });

  it("put away by the browser: the list is off the page by then, and comes back from a read; the typed words are still there", async () => {
    await type(TYPED);
    browserKeeps("pagehide", false);
    expect(listed()).toEqual([FERRY]);
    browserKeeps("pagehide");
    expect(listed()).toEqual([]);
    serverIndex = indexOf([row(30, TRAM)]);
    let ok = false;
    lane.readAnswerIndex.mockImplementation(async () => { if (!ok) throw new ContractHttpError("BUSY", 503, "x", "BUSY"); return structuredClone(serverIndex); });
    browserKeeps("pageshow");
    await flush();
    expect(listed()).toEqual([]);
    ok = true;
    await pass(READ_AGAIN_MS * 1.3);
    await flush();
    expect(listed()).toEqual([TRAM]);
    expect(box()!.value).toBe(TYPED);
  });

  it("somebody else signed in: neither the last person's list nor their words are shown to the next", async () => {
    await type(TYPED);
    signIn("b", "bogdan");
    serverIndex = indexOf([row(70, "Should the market move?")]);
    let arrives: () => void = () => undefined;
    // As the router's: the drawing is under way until the server's page is in.
    lane.refresh.mockImplementation(() => new Promise<void>((done) => { arrives = () => { drawAgain(); done(); }; }));
    await anotherTabSays();
    expect(host.textContent).not.toContain(FERRY);
    await act(async () => arrives());
    await flush();
    expect(box()?.value ?? "").toBe("");
    expect(host.textContent).not.toContain(TYPED);
  });
});
