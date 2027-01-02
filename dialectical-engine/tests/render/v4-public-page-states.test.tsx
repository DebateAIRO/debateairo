// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, Suspense, use, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/*
 * Owner screen review (3 Nov), the public debate page before the debate shows:
 * - public-f6: a plain grey outline shows at once while the server reads the debate: header, title, answer card, three rows; no words, no spinner.
 * - public-f7: "not found" only for a debate that does not exist; a passing fault, the read limit or a lost connection says "We couldn't load this
 *   debate just now." with Try again, which asks the server again in place.
 * - public-f8: "under review" and "made by a newer version" sit inside the normal header, with "See other public debates" and "Ask your own question".
 * - Wave 2: the server's read of the debate gives up after a while (an AbortSignal.timeout on its fetch), so a hung API ends in "We couldn't load this
 *   debate just now." with Try again, instead of the grey outline staying (the Phase A click-through saw it stay over 60 s).
 */
const mocks = vi.hoisted(() => ({
  readPublicDebate: vi.fn(), readBillingUsage: vi.fn(async () => null as unknown), fetchImpl: null as typeof fetch | null,
  /** The visitor's session cookie (43 characters, the cookie's grammar); null: signed out. */
  session: "s".repeat(43) as string | null
}));
// The request's cookies: the session as `mocks.session` says, no language cookie (English).
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => name === "__Host-debateai-session" && mocks.session !== null ? { value: mocks.session } : undefined }),
  headers: async () => new Headers({ "user-agent": "vitest-render-browser" })
}));
vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: (fetchImpl: typeof fetch) => {
    mocks.fetchImpl = fetchImpl;
    return { readPublicDebate: mocks.readPublicDebate };
  }
}));
// A signed-in visitor's quota is the top bar's (the layout's) to show; a public page's note itself never reads it.
vi.mock("@/lib/billing/usage", () => ({ readBillingUsage: mocks.readBillingUsage }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const V4 = v4English as Record<string, string>;
const REF = "22222222-2222-4222-8222-222222222222";

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  mocks.session = "s".repeat(43);
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Navigation = typeof import("./stubs/next-navigation.js");

/**
 * The page's own module graph; `failure` is built from that graph's error class (instanceof holds within one), and `nav` is that graph's
 * next/navigation stand-in, whose notFound() throws NEXT_NOT_FOUND (so reaching an element proves it was not called) and which records refreshes.
 */
async function pageFor(failure: (contract: typeof import("@debateai/contract")) => unknown): Promise<Readonly<{ element: ReactElement; nav: Navigation }>> {
  vi.resetModules();
  mocks.readPublicDebate.mockReset();
  mocks.readPublicDebate.mockRejectedValue(failure(await import("@debateai/contract")));
  const { default: PublicDebatePage } = await import("../../apps/ui/app/public/debate/[id]/page.js");
  const nav = await import("./stubs/next-navigation.js");
  nav.resetRefreshes();
  return { element: await PublicDebatePage({ params: Promise.resolve({ id: REF }) }) as ReactElement, nav };
}

async function mount(element: ReactElement): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root!.render(element); });
  return host;
}

describe("a debate that cannot be shown", () => {
  it("only a debate that does not exist is 'not found'", async () => {
    await expect(pageFor(({ ContractHttpError }) => new ContractHttpError("NOT_FOUND", 404, "x", "DEBATE_NOT_FOUND"))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it.each([
    ["the read limit", ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("RATE_LIMITED", 429, "x")],
    ["a server fault", ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("SERVER_FAILURE", 502, "x")],
    ["a debate that cannot be read for the moment", ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("SERVER_FAILURE", 503, "SERVICE_BUSY: SERVICE_BUSY", "SERVICE_BUSY")],
    ["a lost connection", ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("NETWORK_FAILURE", 0, "x")],
    ["a failed fetch", () => new TypeError("fetch failed")]
  ])("%s says it couldn't load just now, inside the header, with Try again that asks the server again", async (_case, failure) => {
    const { element, nav } = await pageFor(failure);
    mocks.readBillingUsage.mockReset();
    mocks.readBillingUsage.mockResolvedValue({ plan_id: "PLUS", windows: [{ scope: "PERSON_DAY", percent: 15, resets_at: "2026-12-01T00:00:00.000Z" }] });
    const page = await mount(element);
    const note = page.querySelector("[data-public-note=could-not-load]")!;
    expect(note.querySelector("[role=status]")!.textContent).toBe("We couldn't load this debate just now.");
    // The redesign: the site's one top bar is the layout's (it shows the quota ring to a signed-in reader, as on every page); the note
    // itself reads no usage.
    expect(page.querySelector(".main.narrow")?.contains(note)).toBe(true);
    expect(page.querySelector("[data-no-quota]")).toBeNull();
    expect(mocks.readBillingUsage).not.toHaveBeenCalled();
    const retry = [...note.querySelectorAll("button")].find((button) => button.textContent === V4["v4.common.retry"])!;
    await act(async () => { retry.click(); });
    expect(nav.readRefreshes()).toHaveLength(1);
    expect(page.querySelector('meta[name="robots"]')?.getAttribute("content") ?? document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex");
  });

  it.each([
    ["under review", "under-review", ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("NOT_FOUND", 410, "x", "DEBATE_UNDER_REVIEW"), V4["v4.public.underReview"]],
    ["made by a newer version", "newer-release", ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("NOT_FOUND", 409, "x", "MADE_BY_NEWER_RELEASE"),
      chromeEnglish["chrome.release.madeByNewer"]]
  ])("%s: its one line inside the normal header, with the two ways on for a signed-in visitor", async (_case, kind, failure, line) => {
    const html = renderToStaticMarkup((await pageFor(failure)).element);
    const page = new DOMParser().parseFromString(html, "text/html");
    const note = page.querySelector(`[data-public-note=${kind}]`)!;
    expect(note.querySelector("[role=status]")!.textContent).toBe(line);
    // The redesign: the note is the statement card in the page's column under the site's bar (the layout's), its ways on its buttons.
    expect(page.querySelector(".main.narrow")?.contains(note)).toBe(true);
    const ways = [...note.querySelectorAll(".saysA a")].map((link) => [link.textContent, link.getAttribute("href")]);
    expect(ways).toEqual([["See other public debates", "/?tab=public"], ["Ask your own question", "/debates"]]);
    expect(page.querySelector('meta[name="robots"]')!.getAttribute("content")).toBe("noindex");
    // Nothing of the debate is shown.
    expect(html).not.toContain(REF);
  });

  // A signed-out visitor's "/" is the landing, which has no list of public debates: only the ask page is offered.
  it.each([
    ["under review", "under-review", ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("NOT_FOUND", 410, "x", "DEBATE_UNDER_REVIEW")],
    ["made by a newer version", "newer-release", ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("NOT_FOUND", 409, "x", "MADE_BY_NEWER_RELEASE")]
  ])("%s, signed out: no 'See other public debates', only 'Ask your own question'", async (_case, kind, failure) => {
    mocks.session = null;
    const html = renderToStaticMarkup((await pageFor(failure)).element);
    const page = new DOMParser().parseFromString(html, "text/html");
    const note = page.querySelector(`[data-public-note=${kind}]`)!;
    const ways = [...note.querySelectorAll(".saysA a")].map((link) => [link.textContent, link.getAttribute("href")]);
    expect(ways).toEqual([["Ask your own question", "/debates"]]);
    expect(html).not.toContain("/?tab=public");
  });
});

it.each([["p-mark", "p-mark"], [null, null]])("the page is given what the read answered with for its live line: %s", async (sent, given) => {
  vi.resetModules();
  mocks.readPublicDebate.mockReset();
  vi.stubGlobal("fetch", async () => new Response("{}", sent === null ? {} : { headers: { "x-debateai-live": sent } }));
  mocks.readPublicDebate.mockImplementation(async () => {
    await mocks.fetchImpl!("http://api.invalid/v1/public/debates/x");
    return { public_ref: REF };
  });
  const { default: PublicDebatePage } = await import("../../apps/ui/app/public/debate/[id]/page.js");
  const element = await PublicDebatePage({ params: Promise.resolve({ id: REF }) }) as ReactElement<{ liveToken: string | null }>;
  expect(element.props.liveToken).toBe(given);
});

describe("a read that hangs", () => {
  it("gives up with a timeout on the server's fetch, and then says it couldn't load just now, with Try again", async () => {
    // A fetch that answers only when its signal aborts, as a hung API does.
    const hung = vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal === undefined || signal === null) return;
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason));
    }));
    vi.stubGlobal("fetch", hung);
    // The timeout, already spent (the real one is 15 s): what matters is that the read carries it, and what the page does when it fires.
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort(new DOMException("timed out", "TimeoutError")));
    const { element } = await pageFor(() => new Error("unused"));
    expect(element).toBeDefined();
    // pageFor's read rejects at once; read again through the page's own fetch so the hung API is what it meets.
    mocks.readPublicDebate.mockReset();
    mocks.readPublicDebate.mockImplementation(async () => {
      await mocks.fetchImpl!(`https://api.test/v1/public/debates/${REF}`);
      throw new Error("a hung read never answers");
    });
    const { default: PublicDebatePage } = await import("../../apps/ui/app/public/debate/[id]/page.js");
    const page = await mount(await PublicDebatePage({ params: Promise.resolve({ id: REF }) }) as ReactElement);
    expect(timeout).toHaveBeenCalled();
    expect(timeout.mock.calls.at(-1)![0]).toBeGreaterThan(0);
    expect(hung).toHaveBeenCalledTimes(1);
    expect(hung.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    const note = page.querySelector("[data-public-note=could-not-load]")!;
    expect(note.querySelector("[role=status]")!.textContent).toBe("We couldn't load this debate just now.");
    expect([...note.querySelectorAll("button")].map((button) => button.textContent)).toEqual([V4["v4.common.retry"]]);
  });
});

describe("W2L-4 (RC-3, the checks of the last fixes): Try again while the page asks the server again", () => {
  it("keeps its focus (never natively disabled, but aria-disabled and aria-busy); a press meanwhile asks nothing more", async () => {
    vi.resetModules();
    const { CouldNotLoadRetry } = await import("../../apps/ui/app/public/debate/[id]/CouldNotLoad.js");
    const nav = await import("./stubs/next-navigation.js");
    nav.resetRefreshes();
    // The page's new read takes a while: the refresh's update waits on it, as a server read in a transition does.
    let answer: () => void = () => undefined;
    const read = new Promise<void>((resolve) => { answer = resolve; });
    function Read() {
      use(read);
      return <p data-read-again="">read</p>;
    }
    function Page() {
      const [asked, setAsked] = useState(false);
      nav.setRefreshEffect(() => setAsked(true));
      return <><CouldNotLoadRetry catalog={V4} /><Suspense fallback={<p data-fallback="">…</p>}>{asked ? <Read /> : null}</Suspense></>;
    }
    const page = await mount(<Page />);
    const retry = page.querySelector<HTMLButtonElement>("[data-public-retry]")!;
    expect(retry.textContent).toBe(V4["v4.common.retry"]);
    retry.focus();
    await act(async () => { retry.click(); });
    expect(nav.readRefreshes()).toHaveLength(1);
    expect(retry.isConnected).toBe(true);
    expect(retry.disabled).toBe(false);
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    expect(retry.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(retry);
    await act(async () => { retry.click(); });
    expect(nav.readRefreshes()).toHaveLength(1);
    // The read answers: the page shows it, and the button is pressable again with focus still on it.
    await act(async () => { answer(); await read; });
    expect(page.querySelector("[data-read-again]")).not.toBeNull();
    expect(retry.hasAttribute("aria-busy")).toBe(false);
    expect(document.activeElement).toBe(retry);
    nav.resetRefreshes();
  });
});

describe("while a public debate loads", () => {
  const css = [readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/18-public-help.css"), "utf8"),
    readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/app.css"), "utf8")].join("\n");

  // Flicker check (1 Jan 2027): the outline was a title, a white box and three rows, which is not this page, so every block jumped when the
  // debate arrived. It is now the page's own blocks, in the page's own classes and order.
  it("a plain grey outline in the page's own shape: the head, the answer's slab, the line under it and the map, with no words and no movement", async () => {
    const { default: LoadingPublicDebate } = await import("../../apps/ui/app/public/debate/[id]/loading.js");
    const page = await mount(<LoadingPublicDebate />);
    const outline = page.querySelector("[data-public-loading]")!;
    expect(outline.getAttribute("aria-busy")).toBe("true");
    expect(outline.textContent).toBe("");
    expect(outline.querySelector(":scope > [aria-hidden=true]")).not.toBeNull();
    const blocks = [".pd-skHead .pd-skTitle", ".pd-skHead .pd-skBy", ".pd-skHead .pd-skNote", ".tray.mp-answer > .slab.mp-ans", ".pd-head .pd-skTotals", ".pd-head .pd-acts", ".mp-cols .pd-skMap", ".mp-cols .pd-skPanel"]
      .map((block) => outline.querySelector(block));
    expect(blocks.every((block) => block !== null)).toBe(true);
    for (let at = 1; at < blocks.length; at += 1) expect(blocks[at - 1]!.compareDocumentPosition(blocks[at]!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(outline.querySelectorAll(".pd-skAnswer")).toHaveLength(1);
    expect(outline.querySelector("[role=progressbar], svg, img")).toBeNull();
    const skeleton = [...css.matchAll(/[^{}]*\.(?:sk|pd-sk[A-Za-z]*)\b[^{}]*\{[^}]*\}/gu)].map((rule) => rule[0]).join("\n");
    expect(skeleton.length).toBeGreaterThan(0);
    expect(skeleton).not.toMatch(/animation|transition|@keyframes/u);
  });

  // The router moves to the top of a new page only when that top is out of sight. An outline shorter than the window left the top in
  // sight, so the page then opened at the place the reader had scrolled to on the page before.
  it("the outline is at least a window tall, so a reader who comes scrolled down is taken to the top; over a page read again it takes no room", () => {
    expect(css).toContain(".pd-skPage{min-height:100vh}");
    expect(css).toContain(".pd-first .pd-skPage{min-height:0}");
  });

  it("the report has an outline of its own, in the report's shape, not the debate page's", async () => {
    const { default: LoadingPublicReport } = await import("../../apps/ui/app/public/debate/[id]/report/loading.js");
    const page = await mount(<LoadingPublicReport />);
    expect(page.querySelector("[data-public-loading]")).toBeNull();
    const outline = page.querySelector("[data-public-report-loading]")!;
    expect(outline.getAttribute("aria-busy")).toBe("true");
    expect(outline.textContent).toBe("");
    expect(outline.querySelector(":scope > .side.rp-wrap.pd-skPage[aria-hidden=true]")).not.toBeNull();
    expect(outline.querySelector(".rp-aside + .rp-doc .rp-open > .tray > .slab.rp-cov")).not.toBeNull();
    expect(outline.querySelectorAll(".rp-row.rp-ch").length).toBeGreaterThan(1);
    expect(outline.querySelector("[role=progressbar], svg, img")).toBeNull();
  });
});

// Flicker check (1 Jan 2027): the page opened at its top and jumped to the map once its scripts ran, and a visitor's parts came late.
describe("what the server's page is given for its first drawing", () => {
  async function pageAt(query: Record<string, string>): Promise<ReactElement<{ firstAddress: string; noSessionAtFirst: boolean; children?: unknown }>> {
    vi.resetModules();
    mocks.readPublicDebate.mockReset();
    mocks.readPublicDebate.mockResolvedValue({ public_ref: REF });
    vi.stubGlobal("fetch", async () => new Response("{}"));
    const { default: PublicDebatePage } = await import("../../apps/ui/app/public/debate/[id]/page.js");
    return await PublicDebatePage({ params: Promise.resolve({ id: REF }), searchParams: Promise.resolve(query) }) as never;
  }
  const scriptOf = (element: ReactElement<{ children?: unknown }>): string => renderToStaticMarkup(<>{element.props.children as never}</>);

  it("an address that names a place or asks for the map: the place, and the script that brings the map into view before the first paint", async () => {
    const element = await pageAt({ at: "path:p-fares", utm_source: "x" });
    expect(element.props.firstAddress).toBe("?at=path%3Ap-fares");
    expect(scriptOf(element)).toMatch(/^<script>\(function\(\)\{.*getElementById\('public-map'\).*<\/script>$/u);
    expect(scriptOf(await pageAt({ view: "map" }))).toContain("scrollIntoView");
  });

  it("any other address: no script, no place", async () => {
    const element = await pageAt({ utm_source: "x" });
    expect(element.props.firstAddress).toBe("");
    expect(scriptOf(element)).toBe("");
  });

  it("a request with no session cookie is a visitor's page from the first drawing; one with a cookie waits for its read", async () => {
    expect((await pageAt({})).props.noSessionAtFirst).toBe(false);
    mocks.session = null;
    expect((await pageAt({})).props.noSessionAtFirst).toBe(true);
  });
});
