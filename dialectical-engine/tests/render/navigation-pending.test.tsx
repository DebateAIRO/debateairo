// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Every press shows at once that something is happening. The top bar's sign (a small spinner beside the wordmark, one hidden
 * "Loading…") shows while another page of the site is on its way: on a plain press of a link to another page here, and on a
 * page's own navigation (useGo). A press that opens elsewhere (a modifier, a new tab, a download, another site), one that goes
 * nowhere new (this address, a part of this page) and one a page held on its way shows nothing. The sign goes when the address
 * changes, and in any case after the limit. A pressed link shows its own spinner while its page comes (PendingMark); a button
 * that opens a page shows it too, is busy, and opens the page once. The session check says its words beside the spinner in
 * one status line, and the cards that waited blank for their data show a still outline until it comes. Only the router, the
 * link's state and the reads are stood in. All words are the catalogue's own.
 */

const place = vi.hoisted(() => ({ pathname: "/here", search: "" }));
const router = vi.hoisted(() => ({ pushed: [] as string[], replaced: [] as string[] }));
const link = vi.hoisted(() => ({ pending: false }));
const session = vi.hoisted(() => ({ validate: () => new Promise<never>(() => undefined) }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: (href: string) => router.pushed.push(href), replace: (href: string) => router.replaced.push(href) }),
  usePathname: () => place.pathname,
  useSearchParams: () => new URLSearchParams(place.search)
}));
// The site's own next/link (the UI's copy, which a bare "next/link" from this folder does not reach), with the link's state
// stood in.
vi.mock("../../apps/ui/node_modules/next/link.js", async (original) => {
  const real = await original<Record<string, unknown>>();
  return { ...real, useLinkStatus: () => ({ pending: link.pending }) };
});
vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("../../apps/ui/lib/api.js")>(),
  validateSession: () => session.validate()
}));
vi.mock("@/lib/ageConfirmation", () => ({ ageConfirmationRequired: async () => false, ageConfirmationHref: (next: string) => next }));

import { NavigationPendingSign } from "../../apps/ui/components/TopBar.js";
import { AuthGate } from "../../apps/ui/components/AuthGate.js";
import { BusyMark, PendingMark } from "../../apps/ui/components/ui/PendingMark.js";
import { SubscriptionControls, type SubscriptionClient } from "../../apps/ui/components/billing/SubscriptionControls.js";
import { UsageBars } from "../../apps/ui/components/billing/UsageBars.js";
import { ModerationNotices } from "../../apps/ui/components/ModerationNotices.js";
import { NAVIGATION_PENDING_LIMIT_MS, endNavigationPending, useGo } from "../../apps/ui/lib/navigationPending.js";

let root: Root | null = null;
let host: HTMLElement | null = null;
/** The browser's own following of a link, which jsdom cannot do: held once the press has gone through the page. */
const noBrowserNavigation = (event: Event): void => event.preventDefault();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  place.pathname = "/here";
  place.search = "";
  router.pushed = [];
  router.replaced = [];
  link.pending = false;
  window.history.replaceState(null, "", "/here");
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  host = null;
  window.removeEventListener("click", noBrowserNavigation);
  endNavigationPending();
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount(node: ReactNode): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
}

async function again(node: ReactNode): Promise<void> {
  await act(async () => root!.render(node));
}

const sign = (): HTMLElement => document.querySelector<HTMLElement>(".topWait")!;
const signShows = (): boolean => sign().hasAttribute("data-navigation-pending") && sign().querySelector("svg.spin") !== null;

async function press(target: Element, init: MouseEventInit = {}): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
    await new Promise((done) => setTimeout(done, 0));
  });
}

function Page({ links }: Readonly<{ links: ReactNode }>) {
  return (
    <>
      <header><NavigationPendingSign catalog={{}} /></header>
      <main>{links}</main>
    </>
  );
}

const links = (
  <>
    <a href="/there" data-go="">There</a>
    <a href="/there" target="_blank" data-blank="">There, new tab</a>
    <a href="/there.pdf" download data-download="">The file</a>
    <a href="https://elsewhere.example/there" data-away="">Elsewhere</a>
    <a href="/here" data-same="">Here</a>
    <a href="/here#part" data-part="">A part of here</a>
    <a href="/here?tab=two" data-query=""><span data-inner="">Here, the second tab</span></a>
  </>
);

describe("the top bar's sign", () => {
  it("holds its place, says nothing and turns nothing while no page is on its way", async () => {
    await mount(<Page links={links} />);
    expect(sign()).not.toBeNull();
    expect(signShows()).toBe(false);
    const status = sign().querySelectorAll('[role="status"]');
    expect(status).toHaveLength(1);
    expect(status[0]!.textContent).toBe("");
  });

  it("shows at once on a plain press of a link to another page of the site, with one Loading… read out", async () => {
    await mount(<Page links={links} />);
    window.addEventListener("click", noBrowserNavigation);
    await press(document.querySelector("[data-go]")!);
    expect(signShows()).toBe(true);
    const status = document.querySelectorAll('[role="status"]');
    expect(status).toHaveLength(1);
    expect(status[0]!.textContent).toBe("Loading…");
    // It never takes focus from where the person is.
    expect(document.activeElement).toBe(document.body);
  });

  it("counts a press on what a link holds, and the same page with another query", async () => {
    await mount(<Page links={links} />);
    window.addEventListener("click", noBrowserNavigation);
    await press(document.querySelector("[data-inner]")!);
    expect(signShows()).toBe(true);
  });

  it("shows nothing for a press with a modifier or another button, a new tab, a download, another site, this address or a part of it", async () => {
    await mount(<Page links={links} />);
    window.addEventListener("click", noBrowserNavigation);
    for (const modifier of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) {
      await press(document.querySelector("[data-go]")!, { [modifier]: true });
      expect(signShows(), modifier).toBe(false);
    }
    await press(document.querySelector("[data-go]")!, { button: 1 });
    for (const which of ["blank", "download", "away", "same", "part"]) {
      await press(document.querySelector(`[data-${which}]`)!);
      expect(signShows(), which).toBe(false);
    }
  });

  it("shows nothing for a press the page held before it went through (a leave question), nor one held already", async () => {
    await mount(<Page links={links} />);
    window.addEventListener("click", noBrowserNavigation);
    const hold = (event: Event): void => { event.preventDefault(); event.stopPropagation(); };
    document.addEventListener("click", hold, true);
    try {
      await press(document.querySelector("[data-go]")!);
      expect(signShows()).toBe(false);
    } finally {
      document.removeEventListener("click", hold, true);
    }
    const target = document.querySelector("[data-go]")!;
    const held = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    held.preventDefault();
    await act(async () => {
      target.dispatchEvent(held);
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(signShows()).toBe(false);
  });

  it("shows nothing for a press whose page wrote the address itself (a tab that replaces it in the history)", async () => {
    // The staff page's tabs: the link's own handler shows the panel and writes "?tab=two" with replaceState, so the page
    // is already where the link leads when the press comes back up and nothing is on its way. (The router is not told of
    // such an address, so the sign used to turn until the limit.)
    const tab = (event: { preventDefault(): void }): void => {
      event.preventDefault();
      window.history.replaceState(window.history.state, "", "/here?tab=two");
    };
    await mount(<Page links={<a href="/here?tab=two" data-tab="" onClick={tab}>The second tab</a>} />);
    await press(document.querySelector("[data-tab]")!);
    expect(signShows()).toBe(false);
    // The same link pressed where the page does not write the address is a page on its way, as before.
    window.history.replaceState(null, "", "/here");
    await again(<Page links={links} />);
    window.addEventListener("click", noBrowserNavigation);
    await press(document.querySelector("[data-query]")!);
    expect(signShows()).toBe(true);
  });

  it("goes when the address the page shows changes", async () => {
    await mount(<Page links={links} />);
    window.addEventListener("click", noBrowserNavigation);
    await press(document.querySelector("[data-go]")!);
    expect(signShows()).toBe(true);
    place.pathname = "/there";
    await again(<Page links={links} />);
    expect(signShows()).toBe(false);
    expect(document.querySelector('[role="status"]')!.textContent).toBe("");
  });

  it("goes when the browser moves back or forward", async () => {
    await mount(<Page links={links} />);
    window.addEventListener("click", noBrowserNavigation);
    await press(document.querySelector("[data-go]")!);
    expect(signShows()).toBe(true);
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(signShows()).toBe(false);
  });

  it("goes by itself after the limit, so it can never turn for ever", async () => {
    vi.useFakeTimers();
    await mount(<Page links={links} />);
    window.addEventListener("click", noBrowserNavigation);
    await act(async () => {
      document.querySelector("[data-go]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    });
    expect(signShows()).toBe(true);
    await act(async () => { vi.advanceTimersByTime(NAVIGATION_PENDING_LIMIT_MS - 1); });
    expect(signShows()).toBe(true);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(signShows()).toBe(false);
  });
});

function GoButton({ to }: Readonly<{ to: string }>) {
  const go = useGo();
  return (
    <button type="button" data-open="" aria-busy={go.pending ? "true" : undefined} onClick={() => go.push(to)}>
      Open<BusyMark on={go.pending} />
    </button>
  );
}

describe("a button that opens a page itself (useGo)", () => {
  it("shows the sign and its own spinner at once, is busy, keeps its name and opens the page once", async () => {
    await mount(<Page links={<GoButton to="/there" />} />);
    const button = document.querySelector<HTMLButtonElement>("[data-open]")!;
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(button.querySelector("[data-pending-mark]")).toBeNull();
    await press(button);
    await press(button);
    expect(router.pushed).toEqual(["/there"]);
    expect(signShows()).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector("[data-pending-mark] svg.spin")).not.toBeNull();
    expect(button.querySelector("[data-pending-mark]")!.getAttribute("aria-hidden")).toBe("true");
    expect(button.textContent).toBe("Open");
    // Arrived: the button is free again.
    place.pathname = "/there";
    await again(<Page links={<GoButton to="/there" />} />);
    expect(signShows()).toBe(false);
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(button.querySelector("[data-pending-mark]")).toBeNull();
  });

  it("opens the address the page already shows without a sign that would wait for nothing", async () => {
    await mount(<Page links={<GoButton to="/here" />} />);
    await press(document.querySelector("[data-open]")!);
    expect(router.pushed).toEqual(["/here"]);
    expect(signShows()).toBe(false);
  });
});

describe("the pressed link's own spinner (PendingMark)", () => {
  it("shows only while its link's page is on its way, never read out, and stands in for the arrow it replaces", async () => {
    await mount(<p><a href="/there">There<PendingMark /></a><a href="/else">Else<PendingMark idle={<i data-arrow="" />} /></a></p>);
    expect(document.querySelector("[data-pending-mark]")).toBeNull();
    expect(document.querySelector("[data-arrow]")).not.toBeNull();
    link.pending = true;
    await again(<p><a href="/there">There<PendingMark /></a><a href="/else">Else<PendingMark idle={<i data-arrow="" />} /></a></p>);
    const marks = document.querySelectorAll("[data-pending-mark]");
    expect(marks).toHaveLength(2);
    for (const mark of marks) {
      expect(mark.getAttribute("aria-hidden")).toBe("true");
      expect(mark.querySelector("svg.spin")).not.toBeNull();
    }
    expect(document.querySelector("[data-arrow]")).toBeNull();
    expect(document.querySelector('a[href="/there"]')!.textContent).toBe("There");
  });
});

describe("the words", () => {
  it("the one Loading… is the ask pages' own, copied into the shared words in every language", () => {
    const dir = resolve(import.meta.dirname, "../../apps/ui/messages");
    const locales = readdirSync(dir).filter((name) => !name.startsWith("_"));
    expect(locales.length).toBeGreaterThan(30);
    for (const locale of locales) {
      const chrome = JSON.parse(readFileSync(resolve(dir, locale, "chrome.json"), "utf8")) as Record<string, string>;
      const v4 = JSON.parse(readFileSync(resolve(dir, locale, "v4.json"), "utf8")) as Record<string, string>;
      expect(chrome["v4.common.loading"], locale).toBe(v4["v4.common.loading"]);
    }
  });
});

describe("the waits inside pages", () => {
  it("the session check says its words beside the spinner, in one status line", async () => {
    await mount(<AuthGate>{() => <p>Inside</p>}</AuthGate>);
    const status = document.querySelectorAll('[role="status"]');
    expect(status).toHaveLength(1);
    expect(status[0]!.querySelector("svg.spin")).not.toBeNull();
    expect(status[0]!.textContent).toBe("One moment…");
  });

  it("the plan card shows a still outline while it is read, and the card once it comes", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const client = {
      getBillingSubscription: () => new Promise((resolve) => { answer = resolve; }),
      getBillingInvoices: async () => ({ invoices: [] }),
      getBillingCardDetails: async () => { throw new Error("not read here"); },
      readAccountEmail: async () => { throw new Error("not read here"); }
    } as unknown as SubscriptionClient;
    await mount(<SubscriptionControls client={client} />);
    const outline = document.querySelector("[data-subscription-outline]")!;
    expect(outline).not.toBeNull();
    expect(outline.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(outline.querySelector('[role="status"]')!.textContent).toBe("Loading…");
    expect(outline.querySelector('[aria-hidden="true"] .sk')).not.toBeNull();
    expect(document.querySelector(".shimmer, [class*=shimmer]")).toBeNull();
    await act(async () => { answer({ subscription: null }); });
    expect(document.querySelector("[data-subscription-outline]")).toBeNull();
    expect(document.querySelector("#subscription-heading")).not.toBeNull();
  });

  it("the usage block shows a still outline while it is read, and its meters once they come", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const client = { getBillingUsage: () => new Promise((resolve) => { answer = resolve; }) } as never;
    await mount(<UsageBars catalog={{}} locale="en" client={client} />);
    const outline = document.querySelector("[data-usage-outline]")!;
    expect(outline).not.toBeNull();
    expect(outline.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(outline.querySelector('[aria-hidden="true"] .sk')).not.toBeNull();
    await act(async () => {
      answer({ plan_id: "FREE", windows: [{ scope: "PERSON_MONTH", percent: 12, resets_at: "2026-12-31T00:00:00.000Z" }] });
    });
    expect(document.querySelector("[data-usage-outline]")).toBeNull();
    expect(document.querySelector("[data-usage-bars]")).not.toBeNull();
  });

  it("the notices list shows a still outline while it is read, and its answer once it comes", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const client = { readModerationStatements: () => new Promise((resolve) => { answer = resolve; }) } as never;
    await mount(<ModerationNotices catalog={{}} locale="en" client={client} />);
    const outline = document.querySelector("[data-notices-outline]")!;
    expect(outline).not.toBeNull();
    expect(outline.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(outline.querySelector('[aria-hidden="true"] .sk')).not.toBeNull();
    await act(async () => { answer({ statements: [] }); });
    expect(document.querySelector("[data-notices-outline]")).toBeNull();
    expect(document.querySelector('[role="status"]')).not.toBeNull();
  });
});
