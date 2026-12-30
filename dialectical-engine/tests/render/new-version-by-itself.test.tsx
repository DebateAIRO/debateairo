// @vitest-environment jsdom
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NEW_CODE, OLD_CODE, releaseOf, showTab, websiteServing } from "../support/new-version.js";

/**
 * A page left open through an upload loads the new version by itself, and what stops it: words, an open box or dialog, a running Undo, a
 * request on its way, a press a moment ago. The page around it is made up; the watch, the note and the guards are the site's own.
 */
type Note = typeof import("../../apps/ui/components/NewVersionNote.js");
type Watch = typeof import("../../apps/ui/lib/v3/releaseWatch.js");
type Load = typeof import("../../apps/ui/lib/v3/newVersionLoad.js");

let root: Root | null = null;
let host: HTMLElement;
let site: { code: string };
let web: ReturnType<typeof websiteServing>;
let watch: Watch;
let load: Load;

const wait = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** The site's frame (the note mounts the watch) around `page`, opened at `path`; the upload has happened. */
async function open(page: ReactNode, path = "/public/debate/one", outside: ReactNode = null): Promise<void> {
  window.history.replaceState({ __NA: true }, "", path);
  const { NewVersionNote } = await import("../../apps/ui/components/NewVersionNote.js") as Note;
  root = createRoot(host);
  await act(async () => { root!.render(<><NewVersionNote /><main id="main-content">{page}</main>{outside}</>); });
}
/** A read is refused, as `ready_by` or a new mark refuses it. */
async function refuse(): Promise<void> {
  await act(async () => { watch.announceNewerVersion("UNREADABLE"); });
  await wait(load.WAITING_LOOK_MS);
}
const input = (field: HTMLInputElement | HTMLTextAreaElement, text: string): void => { field.value = text; };
/** As the person types it. */
const typed = (field: HTMLInputElement | HTMLTextAreaElement, text: string): void => { input(field, text); field.dispatchEvent(new Event("input", { bubbles: true })); };

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetModules();
  window.history.replaceState(null, "", "/");
  host = document.createElement("div");
  document.body.append(host);
  site = { code: NEW_CODE };
  web = websiteServing(site);
  watch = await import("../../apps/ui/lib/v3/releaseWatch.js");
  load = await import("../../apps/ui/lib/v3/newVersionLoad.js");
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("a read was refused", () => {
  it("the page loads the new version once and says nothing", async () => {
    await open(<p>The debate as it was.</p>);
    await refuse();
    expect(web.loads()).toBe(1);
    await wait(60 * 60_000);
    expect(web.loads()).toBe(1);
    expect(host.textContent).toBe("The debate as it was.");
    // The router's own keys stay beside the page's mark.
    expect(window.history.state).toEqual({ __NA: true, [load.LOADED_FOR_KEY]: NEW_CODE });
  });

  it.each([
    ["words in a field", <textarea key="a" defaultValue="Why not trams?" />, "textarea"],
    ["a password", <input key="a" type="password" defaultValue="made up" />, "input"],
    ["a dig's open box, with no word in it", <section key="a" data-public-dig=""><button type="button">The north</button></section>, "section"],
    ["the box of the own map", <section key="a" data-dig-brief=""><button type="button">The north</button></section>, "section"],
    ["cards ticked to dig", <div key="a" data-several-cards="" data-several-ticked=""><button type="button">Start 2 digs</button></div>, "[data-several-ticked]"],
    ["the words of a box that went, shown to be copied", <span key="a" data-dig-typed-kept=""><textarea readOnly value="Why not trams?" /></span>, "span"],
    ["a question the page waits on", <span key="a" data-one-company-notice="dig"><button type="button">Try again later</button></span>, "span"],
    ["a note that says why a dig did not start", <div key="a" className="toast m4Undo m4Undo-done">We couldn't start this dig.</div>, ".m4Undo"],
    ["an open dialog", <div key="a" role="dialog" aria-label="Report">x</div>, "[role=dialog]"],
    ["a running Undo", <div key="a" className="toast v4Undo v4Undo-counting"><button type="button">Undo</button></div>, ".v4Undo"],
    ["a dig being sent", <div key="a" className="toast m4Undo m4Undo-sending">Starting</div>, ".m4Undo"]
  ] as const)("%s holds it; it comes when that is over, and never before", async (_what, page, selector) => {
    await open(page);
    await refuse();
    await wait(10 * 60_000);
    expect(web.loads()).toBe(0);
    const held = host.querySelector(selector)!;
    if (held instanceof HTMLTextAreaElement || held instanceof HTMLInputElement) input(held, "");
    else held.remove();
    await wait(load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("the cursor in an empty field holds it too, and so does a selected passage", async () => {
    await open(<><textarea /><p id="p">Some words.</p></>);
    host.querySelector("textarea")!.focus();
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    host.querySelector("textarea")!.blur();
    window.getSelection()!.selectAllChildren(host.querySelector("#p")!);
    await wait(60_000);
    expect(web.loads()).toBe(0);
    window.getSelection()!.removeAllRanges();
    await wait(load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  /** Requests that answer when told to. */
  type Told = Readonly<{ address: string; answer: (response: Response) => void }>;
  function requestsTold(): Told[] {
    const told: Told[] = [];
    const heads = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((address: string, init?: RequestInit) => init?.method === "HEAD" ? heads(address, init)
      : new Promise<Response>((answer) => { told.push({ address, answer }); })));
    return told;
  }
  const press = (): Promise<void> => act(async () => { host.dispatchEvent(new Event("pointerdown", { bubbles: true })); });

  it("a request that changes something is waited for, whoever sends it, until its whole answer has come", async () => {
    const told = requestsTold();
    // A part of the page that keeps `fetch` for itself, once the page has begun.
    await open(<p>x</p>);
    const own = window.fetch;
    void own("/api/v1/asks", { method: "POST", body: "{}" });
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    let more!: ReadableStreamDefaultController<Uint8Array>;
    await act(async () => { told[0]!.answer(new Response(new ReadableStream<Uint8Array>({ start: (controller) => { more = controller; } }))); });
    more.enqueue(new TextEncoder().encode("half of it"));
    await wait(60_000);
    expect(web.loads()).toBe(0);
    more.close();
    await wait(2 * load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("a request that fails is over as well", async () => {
    const heads = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((address: string, init?: RequestInit) => init?.method === "HEAD" ? heads(address, init) : Promise.reject(new TypeError("offline"))));
    await open(<p>x</p>);
    await expect(window.fetch("/api/v1/asks", { method: "POST" })).rejects.toThrow("offline");
    await refuse();
    expect(web.loads()).toBe(1);
  });

  it("the caller still reads the whole answer", async () => {
    const told = requestsTold();
    await open(<p>x</p>);
    const answered = window.fetch("/api/v1/asks", { method: "POST" });
    told[0]!.answer(new Response(JSON.stringify({ run_id: "one" })));
    expect(await (await answered).json()).toEqual({ run_id: "one" });
  });

  it("a file the person asked for is waited for until it has come, and a moment longer", async () => {
    const told = requestsTold();
    await open(<p>x</p>);
    await press();
    void window.fetch("/debates/x/report/pdf", { credentials: "same-origin" });
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    await act(async () => { told[0]!.answer(new Response("%PDF", { headers: { "content-type": "application/pdf" } })); });
    await wait(load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(0);
    await wait(load.QUIET_MS);
    expect(web.loads()).toBe(1);
  });

  it("the page's own read is waited for, ten seconds at most", async () => {
    const told = requestsTold();
    await open(<p>x</p>);
    void window.fetch("/api/v1/billing/usage");
    await refuse();
    await wait(2_000);
    expect(web.loads()).toBe(0);
    await act(async () => { told[0]!.answer(new Response("{}")); });
    await wait(100);
    expect(web.loads()).toBe(1);
  });

  it("the page's own read that never ends does not hold it for ever", async () => {
    requestsTold();
    await open(<p>x</p>);
    void window.fetch("/api/v1/billing/usage");
    await refuse();
    await wait(load.OWN_READS_MS - load.WAITING_LOOK_MS - 100);
    expect(web.loads()).toBe(0);
    await wait(2 * load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("the live connection, which never ends, does not hold it", async () => {
    const told = requestsTold();
    await open(<p>x</p>);
    await press();
    void window.fetch("/api/v1/live");
    await act(async () => { told[0]!.answer(new Response(new ReadableStream(), { headers: { "content-type": "text/event-stream" } })); });
    await wait(load.QUIET_MS);
    await refuse();
    expect(web.loads()).toBe(1);
  });

  it("a stream that a change asked for (the AIs writing, piece by piece) holds it until its end, with the page usable meanwhile", async () => {
    const told = requestsTold();
    await open(<p>x</p>);
    const answer = window.fetch("/api/v1/asks/paths/lists", { method: "POST", body: "{}" });
    let pieces!: ReadableStreamDefaultController<Uint8Array>;
    await act(async () => {
      told[0]!.answer(new Response(new ReadableStream<Uint8Array>({ start: (stream) => { pieces = stream; } }), { headers: { "content-type": "text/event-stream" } }));
    });
    const reader = (await answer).body!.getReader();
    const piece = new TextEncoder().encode("event: list");
    pieces.enqueue(piece);
    // The page has the first piece at once: seeing the end of the stream takes nothing from it and delays nothing.
    expect((await reader.read()).value).toEqual(piece);
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    await act(async () => { pieces.close(); });
    await wait(load.WAITING_LOOK_MS * 3);
    expect(web.loads()).toBe(1);
  });

  it("a stream the page called off is over", async () => {
    const heads = globalThis.fetch;
    const off = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => init?.method === "HEAD" ? heads(address, init)
      : new Response(new ReadableStream({ start: (stream) => { init!.signal!.addEventListener("abort", () => { stream.error(new DOMException("off", "AbortError")); }); } }),
        { headers: { "content-type": "text/event-stream" } })));
    await open(<p>x</p>);
    const answer = await window.fetch("/api/v1/asks/paths/check", { method: "POST", body: "{}", signal: off.signal });
    const read = answer.body!.getReader().read().catch(() => "OFF");
    await refuse();
    await wait(10_000);
    expect(web.loads()).toBe(0);
    await act(async () => { off.abort(); });
    expect(await read).toBe("OFF");
    await wait(load.WAITING_LOOK_MS * 3);
    expect(web.loads()).toBe(1);
  });

  it("words whose field went from the page hold it, until they are sent, or the person goes to another page", async () => {
    const told = requestsTold();
    function Box() {
      const [shown, setShown] = useState(true);
      return <>{shown ? <textarea id="words" /> : null}<button type="button" onClick={() => setShown(!shown)}>Close</button></>;
    }
    await open(<Box />);
    const button = host.querySelector("button")!;
    const typeAndClose = async (words: string): Promise<void> => {
      if (host.querySelector("#words") === null) await act(async () => { button.click(); });
      await act(async () => { typed(host.querySelector<HTMLTextAreaElement>("#words")!, words); });
      await act(async () => { button.click(); });
    };
    await typeAndClose("Why not trams?");
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    // A refused request leaves them unsent; an answered one that carries other words says nothing of them.
    void window.fetch("/api/v1/asks", { method: "POST", body: JSON.stringify({ text: "Why not trams?" }) });
    await act(async () => { told[0]!.answer(new Response("{}", { status: 422 })); });
    void window.fetch("/api/v1/asks", { method: "POST", body: JSON.stringify({ text: "Why not buses?" }) });
    await act(async () => { told[1]!.answer(new Response("{}")); });
    await wait(60_000);
    expect(web.loads()).toBe(0);
    void window.fetch("/api/v1/asks", { method: "POST", body: JSON.stringify({ asked: [{ text: "In the city: why not trams?  Why not trams?" }] }) });
    await act(async () => { told[2]!.answer(new Response("{}")); });
    await wait(2 * load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
    await typeAndClose("And the north?");
    expect(load.busyForLoad()).toBe(true);
    window.history.pushState(null, "", "/debates");
    expect(load.busyForLoad()).toBe(false);
  });

  it("a press that waits for a sign-in holds it from its refusal to the answer, also before the dialog is drawn", async () => {
    await open(<p>Nothing written, nothing open.</p>);
    const dialog = await import("../../apps/ui/lib/signInMoment.js");
    dialog.signInDialogOpens();
    await refuse();
    await wait(60_000);
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(load.busyForLoad()).toBe(true);
    expect(web.loads()).toBe(0);
    dialog.signInDialogIsOver();
    await wait(2 * load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("a word too short to be told inside a longer text counts as sent only by itself", async () => {
    const told = requestsTold();
    await open(<textarea id="words" />);
    const field = host.querySelector<HTMLTextAreaElement>("#words")!;
    await act(async () => { typed(field, "trams"); });
    field.remove();
    void window.fetch("/api/v1/asks", { method: "POST", body: JSON.stringify({ text: "all trams" }) });
    await act(async () => { told[0]!.answer(new Response("{}")); });
    await wait(60_000);
    expect(load.busyForLoad()).toBe(true);
    void window.fetch("/api/v1/asks", { method: "POST", body: JSON.stringify({ text: "trams" }) });
    await act(async () => { told[1]!.answer(new Response("{}")); });
    await wait(60_000);
    expect(load.busyForLoad()).toBe(false);
  });

  it("a box opened again takes its words back: once they are deleted there, nothing holds it", async () => {
    await open(<textarea id="words" />);
    const first = host.querySelector<HTMLTextAreaElement>("#words")!;
    await act(async () => { typed(first, "Why not trams?"); });
    first.remove();
    const second = document.createElement("textarea");
    second.value = "Why not trams?";
    host.append(second);
    await act(async () => { second.focus(); });
    await act(async () => { typed(second, ""); second.blur(); });
    await wait(60_000);
    expect(load.busyForLoad()).toBe(false);
  });

  it("a box opened again and closed without a change holds it as before", async () => {
    await open(<textarea id="words" />);
    const first = host.querySelector<HTMLTextAreaElement>("#words")!;
    await act(async () => { typed(first, "Why not trams?"); });
    first.remove();
    const second = document.createElement("textarea");
    second.value = "Why not trams?";
    host.append(second);
    await act(async () => { second.focus(); });
    second.remove();
    await wait(60_000);
    expect(load.busyForLoad()).toBe(true);
  });

  it("a part of the site that took `fetch` for itself as its script started is seen as well", async () => {
    const told = requestsTold();
    // Next runs this file before any other script of the page.
    await import("../../apps/ui/instrumentation-client.js");
    const taken = window.fetch;
    await open(<p>x</p>);
    expect(window.fetch).toBe(taken);
    void taken("/api/v1/staff/x", { method: "POST" });
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    await act(async () => { told[0]!.answer(new Response("{}")); });
    await wait(load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("a password, a code and the box that searches a list are nobody's words once their field is gone", async () => {
    await open(<><input type="password" /><input autoComplete="one-time-code" /><input type="search" /></>);
    for (const field of [...host.querySelectorAll("input")]) {
      await act(async () => { typed(field, "made up"); });
      field.remove();
    }
    await wait(60_000);
    expect(load.busyForLoad()).toBe(false);
  });

  it("a ticked box, a chosen entry and a field that only shows something do not hold it for ever", async () => {
    await open(<><input type="checkbox" defaultChecked /><input type="radio" defaultChecked /><select defaultValue="b"><option value="b">b</option></select>
      <textarea readOnly value="An address to copy" /><input disabled value="Not to be changed" /></>);
    await refuse();
    expect(web.loads()).toBe(1);
  });

  it.each(["wheel", "touchmove", "scroll"])("a page being read (%s) is not loaded; fifteen seconds after, it is", async (name) => {
    await open(<p>x</p>);
    const move = (): Promise<void> => act(async () => { document.dispatchEvent(new Event(name, { bubbles: true })); });
    await move();
    await refuse();
    for (let part = 0; part < 6; part += 1) {
      await wait(10_000);
      await move();
    }
    expect(web.loads()).toBe(0);
    await wait(load.READING_MS + load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("the page's own save that never ends: no load", async () => {
    let asked = 0;
    function Kept() {
      load.useWordsKeptForNewVersion(true, () => new Set(["Why not trams?"]), () => { asked += 1; return new Promise<boolean>(() => undefined); });
      return <textarea defaultValue="Why not trams?" />;
    }
    await open(<Kept />);
    await refuse();
    await wait(load.KEEP_LIMIT_MS - load.WAITING_LOOK_MS - 100);
    expect(asked).toBe(1);
    await wait(60_000);
    expect(asked).toBeGreaterThan(1);
    expect(web.loads()).toBe(0);
  });

  it("only a field that holds a kept text, whole, is taken as kept", async () => {
    function Kept() {
      load.useWordsKeptForNewVersion(true, () => new Set(["Why not trams?"]), async () => true);
      return <><textarea id="a" defaultValue="Why not  trams? " /><textarea id="b" defaultValue="Why not" /></>;
    }
    await open(<Kept />);
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    input(host.querySelector<HTMLTextAreaElement>("#b")!, "");
    await wait(load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("a press a moment ago holds it for two seconds", async () => {
    await open(<button type="button">Open</button>);
    await act(async () => { host.querySelector("button")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await refuse();
    expect(web.loads()).toBe(0);
    await wait(load.QUIET_MS);
    expect(web.loads()).toBe(1);
  });

  it("signing in, proving who one is and a link from an email are loaded at a link only", async () => {
    for (const path of ["/login", "/sign-up", "/verify-email", "/recover", "/cancel"]) {
      window.history.replaceState(null, "", path);
      expect(load.busyForLoad(), path).toBe(true);
    }
    for (const path of ["/", "/debates", "/debates/x/report", "/public/debate/x", "/pricing"]) {
      window.history.replaceState(null, "", path);
      expect(load.busyForLoad(), path).toBe(false);
    }
  });

  it.each(["/settings/security", "/checkout", "/admin/team"])("%s loads at once while nothing was done there", async (path) => {
    await open(<><p>x</p><input type="checkbox" /></>, path);
    await refuse();
    expect(web.loads()).toBe(1);
  });

  it.each([
    ["something chosen", async () => { await act(async () => { host.querySelector("input")!.click(); }); }],
    ["something sent", async () => { await act(async () => { await window.fetch("/api/v1/x", { method: "POST" }).catch(() => undefined); }); }]
  ])("a settings page with %s waits for the next page", async (_what, work) => {
    await open(<input type="checkbox" />, "/settings/security");
    await work();
    await refuse();
    await wait(10 * 60_000);
    expect(web.loads()).toBe(0);
    window.history.pushState(null, "", "/settings");
    await wait(load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("a settings page opened with a one-time token in its address is not loaded by itself; a plain part of it is", async () => {
    for (const [part, busy] of [["#email-change=confirm&token=" + "t".repeat(43), true], ["#security", false]] as const) {
      await open(<p>x</p>, `/settings${part}`);
      window.history.replaceState(null, "", "/settings");
      expect(load.busyForLoad(), part).toBe(busy);
      await act(async () => root!.unmount());
      root = null;
      vi.resetModules();
      load = await import("../../apps/ui/lib/v3/newVersionLoad.js");
    }
  });

  it("a page the site itself drew over its history entry after a load is still not loaded twice for that version", async () => {
    await open(<p>x</p>);
    await refuse();
    expect(web.loads()).toBe(1);
    await act(async () => root!.unmount());
    vi.resetModules();
    watch = await import("../../apps/ui/lib/v3/releaseWatch.js");
    const { NewVersionNote } = await import("../../apps/ui/components/NewVersionNote.js") as Note;
    load = await import("../../apps/ui/lib/v3/newVersionLoad.js");
    window.history.replaceState(null, "", "/public/debate/one");
    root = createRoot(host);
    await act(async () => { root!.render(<NewVersionNote />); });
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(1);
  });
});

describe("the page still reads its answers", () => {
  it("nothing by itself; shown again it loads, once", async () => {
    await open(<p>x</p>);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    await wait(60 * 60_000);
    expect(web.loads()).toBe(0);
    await act(showTab);
    await wait(1);
    expect(web.loads()).toBe(1);
    await act(showTab);
    await wait(1);
    expect(web.loads()).toBe(1);
  });

  it("brought back by the browser's Back, without a change of visibility: it loads", async () => {
    await open(<p>x</p>);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    const back = (persisted: boolean): Event => Object.assign(new Event("pageshow"), { persisted });
    await act(async () => { window.dispatchEvent(back(false)); });
    await wait(1);
    expect(web.loads()).toBe(0);
    await act(async () => { window.dispatchEvent(back(true)); });
    await wait(1);
    expect(web.loads()).toBe(1);
  });

  it("shown again: that the page was scrolled a moment ago does not matter, and the page's own reads are waited for", async () => {
    let answer = (_response: Response): void => undefined;
    const heads = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((address: string, init?: RequestInit) => init?.method === "HEAD" ? heads(address, init)
      : new Promise<Response>((resolve) => { answer = resolve; })));
    await open(<p>x</p>);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    await wait(1);
    await act(async () => { document.dispatchEvent(new Event("scroll")); void window.fetch("/api/v1/runs"); });
    await act(showTab);
    await wait(500);
    expect(web.loads()).toBe(0);
    await act(async () => { answer(new Response("{}")); });
    await wait(100);
    expect(web.loads()).toBe(1);
  });

  it("shown again with words the page keeps: they are saved, and it loads once the save is answered", async () => {
    const heads = globalThis.fetch;
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => {
      if (init?.method === "HEAD") return heads(address, init);
      sent.push(address);
      await new Promise((next) => { setTimeout(next, 300); });
      return new Response(new ReadableStream({ start: (whole) => { setTimeout(() => whole.close(), 300); } }));
    }));
    function Kept() {
      load.useWordsKeptForNewVersion(true, () => new Set(["Why not trams?"]), async () => (await window.fetch("/kept", { method: "PUT" })).ok);
      return <textarea defaultValue="Why not trams?" />;
    }
    await open(<Kept />);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    await wait(1);
    await act(showTab);
    await wait(500);
    expect(web.loads()).toBe(0);
    await wait(500);
    expect(sent).toEqual(["/kept"]);
    expect(web.loads()).toBe(1);
  });

  it("shown again with typed words: nothing, and nothing is said", async () => {
    await open(<textarea defaultValue="Why not trams?" />);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    await act(showTab);
    await wait(60_000);
    expect(web.loads()).toBe(0);
    expect(host.querySelector("[role=status]")).toBeNull();
  });

  it("a second tab decides for itself: what one tab did is not in the other", async () => {
    await open(<p>x</p>);
    await refuse();
    expect(web.loads()).toBe(1);
    await act(async () => root!.unmount());
    // Another tab: its own page and its own history entry.
    window.history.replaceState(null, "", "/");
    vi.resetModules();
    watch = await import("../../apps/ui/lib/v3/releaseWatch.js");
    load = await import("../../apps/ui/lib/v3/newVersionLoad.js");
    await open(<textarea defaultValue="Why not trams?" />);
    await refuse();
    expect(web.loads()).toBe(1);
    input(host.querySelector("textarea")!, "");
    await wait(load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(2);
  });
});

describe("what the site's own parts hold", () => {
  const answerAll = (told: (address: string, init: RequestInit) => Response | Promise<Response>): void => {
    const heads = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => init?.method === "HEAD" ? heads(address, init) : told(String(address), init ?? {})));
  };
  const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const letGo = (): Promise<void> => act(async () => { (document.activeElement as HTMLElement | null)?.blur(); });

  it("\"Report a problem\" closed with words in it: they are kept for when it is opened again, and nothing loads", async () => {
    const { V4PublicFlag } = await import("../../apps/ui/components/v4/V4PublicFlag.js");
    const words = "The second source says the opposite of what the page says.";
    // Typed before the page's watch began, so only the box itself can tell.
    window.history.replaceState(null, "", "/public/debate/one");
    root = createRoot(host);
    const { NewVersionNote } = await import("../../apps/ui/components/NewVersionNote.js") as Note;
    const readSession = async (): Promise<unknown> => ({});
    const page = (watched: boolean): ReactNode => <>{watched ? <NewVersionNote /> : null}<V4PublicFlag key="flag" publicRef="one" catalog={{}} locale="en" readSession={readSession} /></>;
    await act(async () => { root!.render(page(false)); });
    const toggle = host.querySelector<HTMLButtonElement>("[data-public-report]")!;
    await act(async () => { toggle.click(); });
    await act(async () => {
      const claim = document.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(claim, words);
      claim.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { document.querySelector<HTMLElement>("[role=dialog] .ibtn")!.click(); });
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await act(async () => { root!.render(page(true)); });
    await letGo();
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    await act(async () => { toggle.click(); });
    expect(document.querySelector("textarea")!.value).toBe(words);
  });

  it("the helper: a reply being written holds it with the cursor elsewhere, a link too; a saved conversation holds it until a link", async () => {
    let reply = (_response: Response): void => undefined;
    answerAll((address) => {
      if (address.includes("/support/messages")) return new Promise<Response>((resolve) => { reply = resolve; });
      return json({}, 401);
    });
    const { Assistant } = await import("../../apps/ui/components/support/Assistant.js");
    await open(<a id="other" href="/debates">Debates</a>, "/public/debate/one", <aside><Assistant /></aside>);
    /** Whether a link inside the site is left to the browser, which loads the new version in full. */
    const linkLoads = async (): Promise<boolean> => {
      const anchor = host.querySelector<HTMLAnchorElement>("#other")!;
      let target: string | null = null;
      const seen = (event: Event): void => { target = anchor.getAttribute("target"); event.preventDefault(); };
      window.addEventListener("click", seen);
      await act(async () => { anchor.click(); });
      window.removeEventListener("click", seen);
      return target === "_top";
    };
    await wait(100);
    const field = host.querySelector<HTMLInputElement>("[name=support-message]")!;
    await act(async () => { typed(field, "How do I add a passkey?"); });
    await act(async () => { field.form!.requestSubmit(); });
    await wait(100);
    expect(host.querySelector("[data-support-writing]")).not.toBeNull();
    await letGo();
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    expect(await linkLoads()).toBe(false);
    await act(async () => { reply(json({ outcome: "ANSWER_GROUNDED", text: "Go to Settings.", conversation: "c".repeat(43), reference: "ABCD2345", sources: [], actions: [] })); });
    await wait(60_000);
    expect(host.textContent).toContain("Go to Settings.");
    expect(web.loads()).toBe(0);
    // Nothing is under way any more: the next link brings the new version, as on every page.
    expect(await linkLoads()).toBe(true);
  });

  it("\"Download PDF\": the file comes first", async () => {
    let file = (_response: Response): void => undefined;
    answerAll(() => new Promise<Response>((resolve) => { file = resolve; }));
    const real = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL: () => "blob:made-up", revokeObjectURL: () => undefined });
    try {
      const { savePdf } = await import("../../apps/ui/components/v4/V4ReportActs.js");
      let saved: boolean | null = null;
      await open(<button type="button" onClick={() => { void savePdf("/debates/x/report/pdf", "x.pdf").then((done) => { saved = done; }); }}>Download PDF</button>, "/debates/x/report");
      await act(async () => {
        host.querySelector("button")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        host.querySelector("button")!.click();
      });
      await refuse();
      await wait(60_000);
      expect(web.loads()).toBe(0);
      await act(async () => { file(new Response("%PDF", { headers: { "content-type": "application/pdf" } })); });
      await wait(500);
      expect(saved).toBe(true);
      expect(web.loads()).toBe(0);
      await wait(load.QUIET_MS + load.WAITING_LOOK_MS);
      expect(web.loads()).toBe(1);
    } finally {
      Object.assign(URL, { createObjectURL: real.create, revokeObjectURL: real.revoke });
    }
  });
});

describe("the page that an automatic load brought", () => {
  const SAID = "The site was updated.";
  /** A page of the build now serving, opened with `mark` in the tab's history entry. */
  async function arrive(mark: string | null): Promise<void> {
    vi.stubEnv("NEXT_PUBLIC_DEBATEAI_RELEASE_CODE", NEW_CODE);
    window.history.replaceState({ __NA: true, ...(mark === null ? {} : { [load.LOADED_FOR_KEY]: mark }) }, "", "/public/debate/one");
    vi.resetModules();
    load = await import("../../apps/ui/lib/v3/newVersionLoad.js");
    const { NewVersionNote } = await import("../../apps/ui/components/NewVersionNote.js") as Note;
    root = createRoot(host);
    await act(async () => { root!.render(<NewVersionNote />); });
  }

  it("says once, to a screen reader only, that the site was updated", async () => {
    await arrive(NEW_CODE);
    // The status is there first and then changes: one that is there from the start is not read.
    const status = host.querySelector("[role=status]")!;
    expect(status.className).toBe("sr");
    expect(status.textContent).toBe("");
    await wait(1_000);
    expect(host.querySelector("[role=status]")).toBe(status);
    expect(status.textContent).toBe(SAID);
    await wait(10_000);
    expect(host.innerHTML).toBe("");
    // A reload the person makes later is not one.
    expect(window.history.state).toEqual({ __NA: true });
    await act(async () => root!.unmount());
    await arrive(null);
    await wait(2_000);
    expect(host.innerHTML).toBe("");
  });

  it("nothing is said on a page opened as always, nor when the load brought another build than it was for", async () => {
    for (const mark of [null, "c".repeat(12)]) {
      await arrive(mark);
      await wait(2_000);
      expect(host.innerHTML, String(mark)).toBe("");
      await act(async () => root!.unmount());
    }
    root = null;
    expect(window.history.state).toEqual({ __NA: true, [load.LOADED_FOR_KEY]: "c".repeat(12) });
  });
});

describe("a link to another page of the site", () => {
  /** Presses the link; whether the browser itself was left to follow it (a full load), as the router sees it. */
  async function follow(link: string, before: () => void = () => undefined): Promise<Readonly<{ target: string | null; after: string | null }>> {
    before();
    const anchor = document.querySelector<HTMLAnchorElement>(link)!;
    let target: string | null = null;
    const seen = (event: Event): void => { target = anchor.getAttribute("target"); event.preventDefault(); };
    window.addEventListener("click", seen);
    await act(async () => { anchor.click(); });
    window.removeEventListener("click", seen);
    await wait(1);
    return { target, after: anchor.getAttribute("target") };
  }
  const links = <><a id="other" href="/debates">Debates</a><a id="here" href="?at=x">A path</a><a id="part" href="#top">Top</a>
    <a id="away" href="https://example.com/">Away</a><a id="tab" href="/debates" target="_blank">New tab</a></>;

  it("is left to the browser, which loads it in full; the link is as it was after", async () => {
    await open(links);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    expect(await follow("#other")).toEqual({ target: "_top", after: null });
  });

  it("no update: the site moves as always", async () => {
    site.code = OLD_CODE;
    await open(links);
    await act(async () => { watch.announceNewerVersion("UNREADABLE"); });
    expect((await follow("#other")).target).toBeNull();
  });

  it("a part of this page, another site and a new tab are as always", async () => {
    await open(links);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    for (const link of ["#here", "#part", "#away"]) expect((await follow(link)).target, link).toBeNull();
    expect((await follow("#tab")).target).toBe("_blank");
  });

  it.each([
    ["a counting Undo", "toast m4Undo m4Undo-counting", null, null],
    ["a dig held on a question", "toast m4Undo m4Undo-done", { "data-one-company-notice": "dig" }, null],
    ["words a dig's note keeps", "toast m4Undo m4Undo-done", { "data-dig-typed-kept": "" }, null],
    ["a note that only says what happened", "toast m4Undo m4Undo-done", {}, "_top"]
  ] as const)("%s goes with the person inside the site", async (_what, note, holds, target) => {
    await open(links, "/public/debate/one", <div className={note}><span {...holds}>x</span></div>);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    expect((await follow("#other")).target).toBe(target);
  });

  it("a waiting dig, a request on its way and words typed beside the page leave the move to the site", async () => {
    const waiting = (event: Event): void => { event.preventDefault(); };
    let done = (_response: Response): void => undefined;
    const heads = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((address: string, init?: RequestInit) => init?.method === "HEAD" ? heads(address, init)
      : new Promise<Response>((resolve) => { done = resolve; })));
    await open(links, "/public/debate/one", <textarea id="helper" />);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    window.addEventListener("beforeunload", waiting);
    expect((await follow("#other")).target).toBeNull();
    window.removeEventListener("beforeunload", waiting);
    void window.fetch("/api/v1/asks", { method: "POST" });
    expect((await follow("#other")).target).toBeNull();
    await act(async () => { done(new Response("{}")); });
    const helper = document.querySelector<HTMLTextAreaElement>("#helper")!;
    expect((await follow("#other", () => input(helper, "How do I"))).target).toBeNull();
    expect((await follow("#other", () => input(helper, ""))).target).toBe("_top");
  });
});
