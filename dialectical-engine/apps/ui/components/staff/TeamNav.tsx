"use client";

/*
 * The Team page's tabs: a list down the left (a row that scrolls sideways on a phone) and one group of the page shown at
 * a time. Each tab is a `TeamTab` on the page, in the page's order; a tab is listed only while what it holds draws
 * something, because each group shows only when the server lets this account read it. The chosen tab is kept in the
 * address (`?tab=members`), so a reload or a shared link opens the same one. A group that has something waiting on a
 * staff member says how many on its tab (`data-tab-count` on the group, from what the page has already read). The number
 * is read out as "N waiting" unless the group gives its own words for it (`data-tab-count-label`, already worded: the
 * gates say "N stopped", since a stopped gate waits on nobody's request).
 *
 * Before the key is verified there are no tabs: the page is the one narrow column it always was, and only the access
 * tab's box is shown in it (the verification). The other groups stay mounted but hidden until the key is verified: after a
 * reload with the team cookie still held their reads succeed, and showing them stacked under "Not verified" would say two
 * things at once.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type JSX, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { keepPress } from "@/lib/navigationPending";
import { I } from "@/components/ui/kit";
import { tm } from "./StaffParts";

/** What each tab is called, by its id. A `TeamTab` may bring its own name instead (a group the page adds later). */
const NAMES: Readonly<Record<string, string>> = {
  access: "misc.staff.yourAccess", members: "staff.members", audit: "staff.audit", spending: "staff.tabs.spending",
  buyers: "misc.staff.whoMayBuy", recovery: "staff.tabs.recovery", public: "staff.tabs.public"
};
/** The address word that keeps the tab, as the home page keeps its own (`/?tab=public`). */
const PARAM = "tab";
/** The tab shown before the key is verified: the access panel, which holds the verification itself. */
const BEFORE_VERIFIED = "access";

type Tabs = Readonly<{ active: boolean; selected: string | null }>;
const TabsContext = createContext<Tabs>({ active: false, selected: null });

/**
 * One tab's panel. Every group of the page sits in one: it is the same element before and after the key is verified, so
 * nothing in it is mounted again (a form half filled in, a read in flight). While the tabs are on, only the chosen one
 * is shown; the others stay mounted and hidden, so coming back to a tab finds it as it was left.
 */
export function TeamTab({ id, label, children }: { id: string; label?: string; children: ReactNode }): JSX.Element {
  const { active, selected } = useContext(TabsContext);
  // A panel whose groups draw nothing (not allowed, or gone with the access that showed them) is out of reach as well as
  // out of sight: focus lost from a group that went is then kept by the column around it, as before there were tabs.
  const box = useRef<HTMLDivElement>(null);
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    const host = box.current;
    if (host === null) return;
    const read = (): void => setEmpty(host.childElementCount === 0);
    read();
    const watch = new MutationObserver(read);
    watch.observe(host, { childList: true });
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} className="sf-tab" id={`sf-tab-${id}`} data-team-tab={id} data-team-tab-label={label} inert={empty}
      role={active ? "tabpanel" : undefined} aria-labelledby={active ? `sf-tab-${id}-tab` : undefined} hidden={active ? selected !== id : id !== BEFORE_VERIFIED}>
      {children}
    </div>
  );
}

type Listed = Readonly<{ id: string; label: string | null; count: number; countLabel: string | null }>;
export type TeamTabsState = Readonly<{ listed: readonly Listed[]; selected: string | null; select: (id: string) => void }>;

function wantedInAddress(): string | null {
  return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(PARAM);
}

/**
 * Which tabs there are (read from the page's `TeamTab`s that hold something) and which one is chosen. A tab named in the
 * address that has not drawn yet (its read is still on its way) is chosen as soon as it draws; until then, and when it
 * never does, the first tab shows. `active`: the key is verified and the tabs are on; the list is read again in that very
 * step, before it is painted, so a group that drew together with it is in the list from the first.
 */
export function useTeamTabs(column: RefObject<HTMLElement | null>, active: boolean): TeamTabsState {
  const [listed, setListed] = useState<readonly Listed[]>([]);
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => {
    setWanted(wantedInAddress());
    const back = () => setWanted(wantedInAddress());
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useLayoutEffect(() => {
    const host = column.current;
    if (host === null) return;
    const read = (): void => {
      const next = [...host.querySelectorAll<HTMLElement>("[data-team-tab]")].filter((tab) => tab.childElementCount > 0).map((tab) => ({
        id: tab.dataset.teamTab ?? "",
        label: tab.dataset.teamTabLabel ?? null,
        count: [...tab.querySelectorAll<HTMLElement>("[data-tab-count]")].reduce((sum, group) => sum + (Number(group.dataset.tabCount) || 0), 0),
        // A group's own words for its number count only when it is the tab's one counting group: they name that number.
        countLabel: ((groups) => groups.length === 1 ? groups[0]!.dataset.tabCountLabel || null : null)(
          [...tab.querySelectorAll<HTMLElement>("[data-tab-count]")].filter((group) => (Number(group.dataset.tabCount) || 0) > 0))
      }));
      setListed((current) => current.length === next.length && current.every((tab, index) => tab.id === next[index]!.id && tab.label === next[index]!.label && tab.count === next[index]!.count && tab.countLabel === next[index]!.countLabel) ? current : next);
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-tab-count", "data-tab-count-label", "data-team-tab-label"] });
    return () => watch.disconnect();
  }, [column, active]);
  const select = useCallback((id: string) => {
    setWanted(id);
    const address = new URL(window.location.href);
    address.searchParams.set(PARAM, id);
    address.hash = "";
    // Replaced, not added: Back leaves the page rather than walking back through the tabs. No state is handed over: the router
    // puts its own in, and learns the new address by it (it takes a state that is already its own for its own writing).
    window.history.replaceState(null, "", address);
  }, []);
  const selected = listed.some((tab) => tab.id === wanted) ? wanted : listed[0]?.id ?? null;
  return { listed, selected, select };
}

/** Puts the tabs' state where every `TeamTab` under it reads it. `active` is false before the key is verified. */
export function TeamTabsScope({ active, selected, children }: { active: boolean; selected: string | null; children: ReactNode }): JSX.Element {
  return <TabsContext.Provider value={{ active, selected }}>{children}</TabsContext.Provider>;
}

/**
 * The list of tabs. Up and Down (Left and Right on a phone's row too), Home and End move between the tabs and open the
 * one they reach; Tab goes on into the open panel. Each tab is a link to its own address, so it can be opened in a new
 * window. `links` are the other staff pages, under the tabs.
 */
export function TeamNav({ tabs, catalog, links }: { tabs: TeamTabsState; catalog: MessageCatalog; links?: ReactNode }): JSX.Element {
  const { listed, selected, select } = tabs;
  const list = useRef<HTMLDivElement>(null);
  const name = (tab: Listed): string => {
    if (tab.label !== null) return tab.label;
    const key = NAMES[tab.id] ?? tab.id;
    return key.startsWith("misc.") ? tm(catalog, key) : t(catalog, key);
  };
  const go = (id: string): void => {
    select(id);
    document.getElementById(`sf-tab-${id}-tab`)?.focus();
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>): void => {
    const at = listed.findIndex((tab) => tab.id === selected);
    if (at < 0) return;
    const to = event.key === "ArrowDown" || event.key === "ArrowRight" ? (at + 1) % listed.length
      : event.key === "ArrowUp" || event.key === "ArrowLeft" ? (at - 1 + listed.length) % listed.length
        : event.key === "Home" ? 0 : event.key === "End" ? listed.length - 1 : null;
    if (to === null) return;
    event.preventDefault();
    go(listed[to]!.id);
  };
  const click = (event: MouseEvent<HTMLAnchorElement>, id: string): void => {
    // A press with a modifier opens the tab's address elsewhere, as a link does.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    // The tab is on this page: nothing is on its way, so the top bar shows no sign for this press.
    keepPress(event.nativeEvent);
    select(id);
  };
  // On a phone the tabs are a row that scrolls sideways: the chosen one is brought into the row's view (the row only, never
  // the page). Measured from the two boxes on screen, so it holds whatever element the tab's offsets are counted from; done
  // again once the page's fonts have loaded, since the tabs' widths change with them.
  useLayoutEffect(() => {
    const reveal = (): void => {
      const row = list.current;
      const tab = selected === null ? null : document.getElementById(`sf-tab-${selected}-tab`);
      if (row === null || tab === null || row.scrollWidth <= row.clientWidth) return;
      const box = row.getBoundingClientRect();
      const place = tab.getBoundingClientRect();
      if (place.left < box.left) row.scrollLeft -= box.left - place.left;
      else if (place.right > box.right) row.scrollLeft += place.right - box.right;
    };
    reveal();
    let live = true;
    void document.fonts?.ready.then(() => { if (live) reveal(); });
    return () => { live = false; };
  }, [selected, listed]);
  // Focus left inside a panel that has just closed (the key verified while the address named another tab, or a tab
  // gone with the access that showed it) goes to the open tab, so the keyboard is never stranded on nothing.
  useEffect(() => {
    if (selected === null) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.closest("[data-team-tab][hidden]") !== null) document.getElementById(`sf-tab-${selected}-tab`)?.focus();
  }, [selected, listed]);
  const label = tm(catalog, "misc.staff.onThisPage");
  return (
    <nav className="sf-nav" aria-label={label}>
      <p className="menuLbl" aria-hidden="true">{label}</p>
      <div ref={list} className="menu sf-tabs" role="tablist" aria-label={label} aria-orientation="vertical" onKeyDown={keys}>
        {listed.map((tab) => {
          const on = tab.id === selected;
          return (
            <a key={tab.id} id={`sf-tab-${tab.id}-tab`} role="tab" href={`?${PARAM}=${encodeURIComponent(tab.id)}`} aria-selected={on} aria-controls={`sf-tab-${tab.id}`}
              tabIndex={on ? 0 : -1} className={on ? "on" : undefined} onClick={(event) => click(event, tab.id)}>
              <span>{name(tab)}</span>
              {tab.count > 0 ? <><span className="tag ask sf-count" aria-hidden="true">{tab.count}</span>{" "}<span className="sr">{tab.countLabel ?? t(catalog, "staff.tabs.waiting", { count: tab.count })}</span></> : null}
            </a>
          );
        })}
      </div>
      {links === undefined || links === null ? null : <><hr className="hr hideS" /><div className="menu hideS">{links}</div></>}
    </nav>
  );
}

/** A link to another staff page under the tabs (the design's "other pages" row, as on the account pages). */
export function TeamNavLink({ href, children }: { href: string; children: ReactNode }): JSX.Element {
  return <a href={href}><span>{children}</span><I.right /></a>;
}
