// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { LINGER_MS, SETTLE_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { useLiveReading, type LiveRedraw } from "../../apps/ui/lib/v4/liveReading.js";
import { useLiveChanges, useLiveLineOpen, type LiveChange, type LiveWatch } from "../../apps/ui/lib/v4/useLiveChanges.js";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * The hooks a page uses, on the real line of the tab, with the browser's own events. A small page stands in for the ones that will use
 * them: it shows a number the server holds, and has a box one can type in. Its function that reads and draws has the form of the site's own
 * (a held version draws itself when the box closes, and tells nobody).
 */
const REF = "pub-1";
let server: LiveLineStandIn;
let root: Root;
let host: HTMLDivElement;
let visibility: DocumentVisibilityState = "visible";
let serverHolds = 0;
let gone = false;
let draws = 0;

function Page() {
  const [read, setRead] = useState(() => ({ token: server.publicToken(REF), shows: serverHolds }));
  const [box, setBox] = useState(false);
  const [left, setLeft] = useState(false);
  const held = useRef<(() => void) | null>(null);
  useEffect(() => { if (!box) held.current?.(); }, [box]);
  const { again, showNow } = useLiveReading(async (): Promise<LiveRedraw> => {
    const found = { token: server.publicToken(REF), shows: serverHolds };
    held.current = null;
    if (gone) { setLeft(true); return { kind: "GONE" }; }
    if (found.shows === read.shows) return { kind: "SAME" };
    const draw = (): void => { held.current = null; draws += 1; setRead(found); };
    if (!box) { draw(); return { kind: "DRAWN" }; }
    held.current = draw;
    return { kind: "HELD", showNow: draw };
  }, read);
  useLiveChanges({ publicRef: REF, token: read.token }, again);
  return (
    <main>
      <output>{read.shows}</output>
      {showNow === null ? null : <button id="show" onClick={showNow}>held</button>}
      <button id="box" onClick={() => setBox(!box)}>box</button>
      {box ? <textarea defaultValue="" /> : null}
      {left ? <p>gone</p> : null}
    </main>
  );
}
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = (id: string) => act(async () => { host.querySelector<HTMLButtonElement>(`#${id}`)!.click(); });
const render = (what: React.ReactNode) => act(async () => { root.render(what); });
const change = async (): Promise<void> => {
  serverHolds += 1;
  await act(async () => { server.change("PAGE", REF); await vi.advanceTimersByTimeAsync(0); });
};

beforeEach(() => {
  vi.useFakeTimers();
  server = new LiveLineStandIn();
  serverHolds = 0;
  gone = false;
  draws = 0;
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.stubGlobal("fetch", liveLineFetch(server));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await vi.advanceTimersByTimeAsync(LINGER_MS);
  expect(server.openLines).toBe(0);
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("useLiveChanges", () => {
  it("a change on the server is on the page by itself, over one line, though React mounts every part twice", async () => {
    await render(<StrictMode><Page /></StrictMode>);
    await pass(SETTLE_MS);
    expect(server.asked).toHaveLength(1);
    expect(host.querySelector("output")!.textContent).toBe("0");
    await change();
    expect(host.querySelector("output")!.textContent).toBe("1");
    expect(server.asked).toHaveLength(1);
  });

  it("words typed in an open box survive every change; the page says one is waiting, and draws it when the box closes", async () => {
    await render(<Page />);
    await pass(SETTLE_MS);
    await press("box");
    const field = host.querySelector("textarea")!;
    field.value = "my own words";
    await change();
    await pass(10_000);
    await change();
    await pass(10_000);
    expect(host.querySelector("textarea")).toBe(field);
    expect(field.value).toBe("my own words");
    expect(draws).toBe(0);
    expect(host.querySelector("#show")).not.toBeNull();
    await press("box");
    expect(host.querySelector("output")!.textContent).toBe("2");
    expect(host.querySelector("#show")).toBeNull();
    expect(draws).toBe(1);
  });

  it("\"show now\" draws it under the open box, and the words stay", async () => {
    await render(<Page />);
    await pass(SETTLE_MS);
    await press("box");
    host.querySelector("textarea")!.value = "my own words";
    await change();
    await press("show");
    expect(host.querySelector("output")!.textContent).toBe("1");
    expect(host.querySelector("textarea")!.value).toBe("my own words");
    expect(host.querySelector("#show")).toBeNull();
    expect(draws).toBe(1);
  });

  it("a debate that is gone: nothing is waiting any more, and the words are still there", async () => {
    await render(<Page />);
    await pass(SETTLE_MS);
    await press("box");
    host.querySelector("textarea")!.value = "my own words";
    await change();
    expect(host.querySelector("#show")).not.toBeNull();
    gone = true;
    await pass(10_000);
    await change();
    expect(host.querySelector("p")!.textContent).toBe("gone");
    expect(host.querySelector("#show")).toBeNull();
    expect(host.querySelector("textarea")!.value).toBe("my own words");
  });

  it("the browser's own events: hidden closes the line in the end, shown opens it once and brings what was missed", async () => {
    await render(<Page />);
    await pass(SETTLE_MS);
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    await pass(60_000);
    expect(server.openLines).toBe(0);
    await change();
    visibility = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(server.asked).toHaveLength(2);
    expect(host.querySelector("output")!.textContent).toBe("1");
    window.dispatchEvent(new Event("pagehide"));
    await pass(0);
    expect(server.openLines).toBe(0);
  });

  it("nothing is watched, nothing is asked; the open mark follows the line; the server draws without a browser", async () => {
    const heard: LiveChange[] = [];
    const Part = ({ watch }: Readonly<{ watch: LiveWatch | null }>) => {
      useLiveChanges(watch, (told) => heard.push(told));
      return <i>{String(useLiveLineOpen())}</i>;
    };
    expect(renderToString(<Part watch={{ publicRef: REF, token: null }} />)).toBe("<i>false</i>");
    await render(<Part watch={null} />);
    await pass(60_000);
    expect(server.asked).toHaveLength(0);
    await render(<Part watch={{ publicRef: REF, token: server.publicToken(REF) }} />);
    await pass(SETTLE_MS);
    expect(host.querySelector("i")!.textContent).toBe("true");
    await act(async () => { server.closeAll(); await vi.advanceTimersByTimeAsync(0); });
    expect(host.querySelector("i")!.textContent).toBe("false");
    // A newer read of the same debate goes on listening on the same line.
    await pass(6_000);
    const asked = server.asked.length;
    await render(<Part watch={{ publicRef: REF, token: "newer" }} />);
    await pass(6_000);
    expect(server.asked).toHaveLength(asked);
    expect(heard).toHaveLength(0);
  });

  it("one's own debate, read a while ago and again just before the line opened: nobody is sent to look", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(`__Host-debateai-csrf=${"s".repeat(43)}`);
    vi.stubGlobal("fetch", liveLineFetch(server, () => true));
    const heard: LiveChange[] = [];
    const Part = ({ readAt }: Readonly<{ readAt: number }>) => {
      useLiveChanges({ runId: "run-1", readAt }, (told) => heard.push(told));
      return null;
    };
    await render(<Part readAt={Date.now() - 60_000} />);
    await render(<Part readAt={Date.now()} />);
    await pass(SETTLE_MS);
    expect(server.asked.map((one) => one.path)).toEqual(["/v1/live?run=run-1"]);
    await pass(20_000);
    expect(heard).toHaveLength(0);
  });
});
