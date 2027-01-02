// @vitest-environment jsdom
import { act, use, useContext, useState, type MouseEventHandler, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryLists, LibraryWait } from "../../apps/ui/components/LibraryLists.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/link", () => ({
  default: ({ href, children, onClick, className, ...rest }: {
    href: string; children: ReactNode; onClick?: MouseEventHandler<HTMLAnchorElement>; className?: string;
  }) => <a href={href} className={className} onClick={onClick} {...rest}>{children}</a>
}));
// The router's push is the test's: it moves the page to the asked tab, as the server's answer does.
const moves = vi.hoisted(() => ({ push: (_href: string): void => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (href: string) => moves.push(href) }) }));

/**
 * The library's tabs answer a press at once. Until the asked list arrives the pressed tab is marked, the count gives way
 * to the spinner, and the cards' outline stands where the list will be; a screen reader hears one "Loading…". When the
 * list is there the outline is gone and the count is the new list's.
 */
type Tab = "yours" | "public";
let arrive: (() => void) | undefined;
let arrival: Promise<void> | undefined;

/** The list of one tab; "yours" is not there until the test lets it arrive, as a list still on its way from the server. */
function List({ tab }: { tab: Tab }) {
  if (tab === "yours" && arrival !== undefined) use(arrival);
  return <p data-list={tab}>list of {tab}</p>;
}

/** The public tab's own row over its list (the languages): a press on it draws the same tab's list again. */
let again: (() => void) | undefined;
function Languages() {
  const wait = useContext(LibraryWait);
  return <button type="button" data-tools="" onClick={() => wait?.(() => again?.())}>languages</button>;
}

function Page() {
  const [tab, setTab] = useState<Tab>("public");
  const [drawn, setDrawn] = useState(0);
  moves.push = (href) => setTab(href === "/?tab=yours" ? "yours" : "public");
  again = () => setDrawn((times) => times + 1);
  return (
    <LibraryLists tab={tab} label="Debate library" yoursLabel="Your debates" publicLabel="Public debates"
      count={tab === "yours" ? "14 total" : "3 total"} loadingLabel="Loading…" tools={tab === "public" ? <Languages /> : null}>
      {drawn > 0 && arrival !== undefined ? <Late /> : <List tab={tab} />}
    </LibraryLists>
  );
}
/** The public list drawn again, not there until the test lets it arrive. */
function Late() {
  if (arrival !== undefined) use(arrival);
  return <p data-list="public">list of public, again</p>;
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = undefined; host = undefined; arrival = undefined; arrive = undefined; });

const tabOf = (href: string): HTMLAnchorElement => host!.querySelector<HTMLAnchorElement>(`.tabs a[href="${href}"]`)!;

describe("the library's tabs while a list is on its way", () => {
  it("draws the asked tab, its count and its list, as links, with nothing waiting", () => {
    const markup = renderToStaticMarkup(
      <LibraryLists tab="yours" label="Debate library" yoursLabel="Your debates" publicLabel="Public debates" count="14 total"
        loadingLabel="Loading…"><p>the list</p></LibraryLists>
    );
    expect(markup).toContain('<a aria-current="page" class="tab on" href="/?tab=yours">Your debates</a>');
    expect(markup).toContain('<a class="tab" href="/?tab=public">Public debates</a>');
    expect(markup).toContain('<span class="sm mut" data-library-count="">14 total</span>');
    expect(markup).toContain("<p>the list</p>");
    expect(markup).not.toContain("data-library-waiting");
  });

  it("marks the pressed tab at once and shows the cards' outline until the list arrives", async () => {
    arrival = new Promise<void>((resolve) => { arrive = resolve; });
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => { root!.render(<Page />); });
    expect(host.querySelector("[data-list]")?.textContent).toBe("list of public");
    expect(host.querySelector("[data-library-count]")?.textContent).toBe("3 total");

    await act(async () => { tabOf("/?tab=yours").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })); });
    // The list has not arrived: the page already shows the asked tab and the outline, never the list it is leaving.
    expect(tabOf("/?tab=yours").className).toBe("tab on");
    expect(tabOf("/?tab=yours").getAttribute("aria-current")).toBe("page");
    expect(tabOf("/?tab=public").className).toBe("tab");
    expect(tabOf("/?tab=public").hasAttribute("aria-current")).toBe(false);
    expect(host.querySelector("[data-list]")).toBeNull();
    expect(host.querySelector("[data-library-count]")).toBeNull();
    expect(host.querySelector(".lb-bar .spin")).not.toBeNull();
    // The public tab's own row goes with its cards: kept until the other list came, it held the outline one row too low.
    expect(host.querySelector("[data-tools]")).toBeNull();
    const waiting = host.querySelector("[data-library-waiting]")!;
    expect(waiting.querySelector('[role="status"]')?.textContent).toBe("Loading…");
    expect(waiting.querySelector("ul")?.getAttribute("aria-hidden")).toBe("true");
    expect(waiting.querySelectorAll("li.card.lb-card")).toHaveLength(4);
    expect(waiting.querySelectorAll(".sk").length).toBeGreaterThan(0);

    await act(async () => { arrive!(); await arrival; });
    expect(host.querySelector("[data-library-waiting]")).toBeNull();
    expect(host.querySelector(".lb-bar .spin")).toBeNull();
    expect(host.querySelector("[data-list]")?.textContent).toBe("list of yours");
    expect(host.querySelector("[data-library-count]")?.textContent).toBe("14 total");
    expect(tabOf("/?tab=yours").className).toBe("tab on");
  });

  it("keeps the tab's own row over the outline while that tab's list is drawn again", async () => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => { root!.render(<Page />); });
    expect(host.querySelector("[data-tools]")).not.toBeNull();
    // The other tab was pressed last, and the browser's Back brought this one: the wait is still this tab's.
    await act(async () => { tabOf("/?tab=yours").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })); });
    expect(host.querySelector("[data-list]")?.textContent).toBe("list of yours");
    await act(async () => { moves.push("/?tab=public"); });
    expect(host.querySelector("[data-list]")?.textContent).toBe("list of public");
    arrival = new Promise<void>((resolve) => { arrive = resolve; });
    await act(async () => { host!.querySelector<HTMLButtonElement>("[data-tools]")!.click(); });
    expect(host.querySelector("[data-library-waiting]")).not.toBeNull();
    expect(host.querySelector("[data-tools]")).not.toBeNull();
    expect(tabOf("/?tab=public").className).toBe("tab on");
    await act(async () => { arrive!(); await arrival; });
    expect(host.querySelector("[data-library-waiting]")).toBeNull();
    expect(host.querySelector("[data-tools]")).not.toBeNull();
    expect(host.querySelector("[data-list]")?.textContent).toBe("list of public, again");
  });

  it("leaves a press that opens a new tab or window to the browser", async () => {
    const pushed: string[] = [];
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => { root!.render(<Page />); });
    moves.push = (href) => { pushed.push(href); };
    // Whether the page took the press for itself, noted after the page's own handler; the test's browser then goes nowhere.
    const taken: boolean[] = [];
    host.addEventListener("click", (event) => { taken.push(event.defaultPrevented); event.preventDefault(); });
    for (const held of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      await act(async () => {
        tabOf("/?tab=yours").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...held }));
      });
    }
    expect(taken).toEqual([false, false, false, false, false]);
    expect(pushed).toEqual([]);
    expect(host.querySelector("[data-library-waiting]")).toBeNull();
  });
});
