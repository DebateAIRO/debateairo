// @vitest-environment jsdom
import { act, type ReactNode } from "react";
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

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetModules();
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

  it("a request that changes something is waited for; a plain read is not", async () => {
    const { createSameOriginFetch } = await import("../../apps/ui/lib/contractClient.js");
    const answers: Array<() => void> = [];
    const slow = createSameOriginFetch("/api", (() => new Promise<Response>((resolve) => {
      answers.push(() => resolve(new Response(null, { status: 204 })));
    })) as unknown as typeof fetch);
    await open(<p>x</p>);
    const sent = slow("http://localhost/v1/asks", { method: "POST" });
    await refuse();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    answers[0]!();
    await sent;
    void slow("http://localhost/v1/billing/usage");
    await wait(load.WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
  });

  it("a request that fails is over as well", async () => {
    const { countedWrite, writesInFlight } = await import("../../apps/ui/lib/v3/inFlightWrites.js");
    const failed = countedWrite(Promise.reject(new Error("offline")));
    expect(writesInFlight()).toBe(1);
    await expect(failed).rejects.toThrow("offline");
    expect(writesInFlight()).toBe(0);
  });

  it("a press a moment ago holds it for two seconds", async () => {
    await open(<button type="button">Open</button>);
    await act(async () => { host.querySelector("button")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await refuse();
    expect(web.loads()).toBe(0);
    await wait(load.QUIET_MS);
    expect(web.loads()).toBe(1);
  });

  it("a page whose steps live in the page alone is never loaded by itself", async () => {
    for (const path of ["/login", "/sign-up", "/settings/security", "/checkout", "/admin/team", "/verify-email"]) {
      window.history.replaceState(null, "", path);
      expect(load.busyForLoad(), path).toBe(true);
    }
    for (const path of ["/", "/debates", "/debates/x/report", "/public/debate/x", "/pricing"]) {
      window.history.replaceState(null, "", path);
      expect(load.busyForLoad(), path).toBe(false);
    }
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
    await open(links, "/public/debate/one", <textarea id="helper" />);
    await act(async () => { watch.noteReleaseHeader(releaseOf(NEW_CODE)); });
    window.addEventListener("beforeunload", waiting);
    expect((await follow("#other")).target).toBeNull();
    window.removeEventListener("beforeunload", waiting);
    const { countedWrite } = await import("../../apps/ui/lib/v3/inFlightWrites.js");
    let done = (): void => undefined;
    const sent = countedWrite(new Promise<void>((resolve) => { done = resolve; }));
    expect((await follow("#other")).target).toBeNull();
    done();
    await sent;
    const helper = document.querySelector<HTMLTextAreaElement>("#helper")!;
    expect((await follow("#other", () => input(helper, "How do I"))).target).toBeNull();
    expect((await follow("#other", () => input(helper, ""))).target).toBe("_top");
  });
});
