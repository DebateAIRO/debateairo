// @vitest-environment jsdom
import { act, createElement, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffAccessPanel } from "../../apps/ui/components/StaffAccessPanel.js";
import { TeamTab } from "../../apps/ui/components/staff/TeamNav.js";
import { countRead, FIRST_READS_LIMIT_MS } from "../../apps/ui/components/staff/staffReads.js";
import { NAVIGATION_PENDING_LIMIT_MS, watchLinkPresses } from "../../apps/ui/lib/navigationPending.js";
import { Tray } from "../../apps/ui/components/staff/StaffParts.js";
import type { StaffApiClient } from "../../apps/ui/lib/staffApi.js";
import enStaff from "../../apps/ui/messages/en/staff.json";
import enMisc from "../../apps/ui/messages/en/misc.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

/*
 * The Team page's tabs: before the key is verified the page is one column with no tabs; after it, a tab per group the
 * account may see, one group shown at a time, the chosen tab kept in the address, the arrow keys moving between tabs.
 * Who sees which group is still decided where it was (the capabilities the server gave, and the server's own answers):
 * the tabs only list what is there.
 */
const S = enStaff as Readonly<Record<string, string>>;
const M = enMisc as Readonly<Record<string, string>>;
const ALL = ["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE"];
const SELF = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE);
  history.replaceState(null, "", "/admin/team");
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => { root.unmount(); });
    host.remove();
  }
  vi.restoreAllMocks();
});

function accessClient(capabilities: string[]): StaffApiClient {
  const client = {
    withFundingPolicyVersion: () => client,
    cancel: vi.fn(),
    enrollment: async () => ({ user_id: "33333333-3333-4333-8333-333333333333", readiness: {
      account_active: true, email_verified: true, totp_active: true, security_hold: false,
      verified_credential_count: 2, owner_credential_requirement_met: true, delegated_credential_requirement_met: true
    } }),
    elevate: async () => ({ staff_id: SELF, capabilities, expires_at: "2099-01-01T00:00:00.000Z" }),
    team: async () => ({ members: [{ staff_id: SELF, pseudonym: "team_operator", status: "ACTIVE", capabilities, grant_revision: 1, credential_count: 2, last_privilege_at: null, delivery_state: "DELIVERED" }], next_cursor: null }),
    audit: async () => ({ events: [], next_cursor: null })
  };
  return client as unknown as StaffApiClient;
}
/** A group the page adds, drawn the staff pages' way; `count` things wait in it. */
function Group({ id, title, count }: { id: string; title: string; count?: number }) {
  return createElement(Tray, { id, title, icon: "user", ...(count === undefined ? {} : { count }), children: createElement("p", null, `${title} body`) });
}
/**
 * A group whose read answers after the page opens: only when the test says so (`drawLate`), never on a timer, so a busy
 * machine cannot draw it before the test has looked at the page without it.
 */
const lateDraws = new Set<() => void>();
function LateGroup({ id, title }: { id: string; title: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const draw = () => setShown(true);
    lateDraws.add(draw);
    return () => { lateDraws.delete(draw); };
  }, []);
  return shown ? createElement(Group, { id, title }) : null;
}
async function drawLate() {
  await act(async () => { for (const draw of lateDraws) draw(); await settle(); });
}
const Nothing = () => null;

async function settle() { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); }
async function mount(element: ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => { root.render(element); await settle(); });
  return host;
}
async function page(capabilities: string[] = ALL, extra: ReactNode = null) {
  const host = await mount(createElement(StaffAccessPanel, { client: accessClient(capabilities) },
    createElement(TeamTab, { id: "spending" }, createElement(Group, { id: "limit", title: "Limit" }), createElement(Group, { id: "quotas", title: "Quotas" })),
    createElement(TeamTab, { id: "buyers" }, createElement(Nothing)),
    createElement(TeamTab, { id: "recovery" }, createElement(Group, { id: "recovery", title: "Recovery", count: 2 })),
    extra));
  return host;
}
async function verify(host: HTMLElement) {
  const press = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(S["staff.elevate"]!))!;
  await act(async () => { press.click(); await settle(); });
}
const tabs = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[role=tab]")];
const names = (host: HTMLElement) => tabs(host).map((tab) => tab.querySelector("span")?.textContent);
const shown = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[data-team-tab]")].filter((panel) => !panel.hidden).map((panel) => panel.dataset.teamTab);
const tab = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`#sf-tab-${id}-tab`)!;
async function key(host: HTMLElement, name: string) {
  await act(async () => { (document.activeElement ?? host).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); await settle(); });
}

describe("the Team page before the key is verified", () => {
  it("has no tabs: one column with the verification alone; the other groups wait, mounted and hidden, for the key", async () => {
    // A reload with the team cookie still held: the groups' reads succeed, but the page says "Not verified" until the key is touched.
    const host = await page();
    expect(host.querySelector("[role=tablist]")).toBeNull();
    expect(host.querySelectorAll("[role=tabpanel]")).toHaveLength(0);
    expect(shown(host)).toEqual(["access"]);
    expect(host.querySelector<HTMLElement>("[data-team-tab=spending]")!.hidden).toBe(true);
    expect(host.textContent).toContain("Limit body");
    await verify(host);
    expect(host.querySelector("[role=tablist]")).not.toBeNull();
    expect(shown(host)).toEqual(["access"]);
    await act(async () => { tab(host, "spending").click(); await settle(); });
    expect(shown(host)).toEqual(["spending"]);
  });
});

/** A group that reads when access opens and hands its read to the page, as the page's own groups do; `answer` lets it answer. */
function ReadingGroup({ id, answered }: { id: string; answered: Promise<void> }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const opened = (event: Event) => countRead(event, answered.then(() => setShown(true)));
    window.addEventListener("debateai:staff-authority-changed", opened);
    return () => window.removeEventListener("debateai:staff-authority-changed", opened);
  }, [answered]);
  return shown ? createElement(Group, { id, title: id }) : null;
}

describe("the Team page opens in one step", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("keeps the verify card, switched off, until the groups' first reads have answered; then lists every tab at once, the named one first", async () => {
    history.replaceState(null, "", "/admin/team?tab=reading");
    let answer = (): void => undefined;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    const host = await page(ALL, createElement(TeamTab, { id: "reading", label: "Reading" }, createElement(ReadingGroup, { id: "reading", answered })));
    await verify(host);
    expect(host.querySelector("[role=tablist]")).toBeNull();
    const press = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(S["staff.elevate"]!))!;
    expect(press.disabled).toBe(true);
    // Every state of the list from here on: the first one is whole, and "Your access" is never shown on the way.
    const seen: string[] = [];
    const watch = new MutationObserver(() => { const state = `${tabs(host).length} ${shown(host).join()}`; if (seen.at(-1) !== state) seen.push(state); });
    watch.observe(host, { childList: true, subtree: true, attributes: true });
    await act(async () => { answer(); await settle(); });
    watch.disconnect();
    expect(seen).toEqual(["6 reading"]);
    expect(names(host).at(-1)).toBe("Reading");
  });

  it("a read that does not answer holds the page for a short while only", async () => {
    vi.useFakeTimers();
    const host = await page(ALL, createElement(TeamTab, { id: "reading", label: "Reading" }, createElement(ReadingGroup, { id: "reading", answered: new Promise<void>(() => undefined) })));
    await verify(host);
    expect(host.querySelector("[role=tablist]")).toBeNull();
    await act(async () => { vi.advanceTimersByTime(FIRST_READS_LIMIT_MS); await settle(); });
    expect(shown(host)).toEqual(["access"]);
    expect(names(host)).not.toContain("Reading");
  });
});

describe("a press on a tab", () => {
  it("shows no sign that another page is on its way, and tells the router the new address", async () => {
    const host = await page();
    await verify(host);
    const stop = watchLinkPresses();
    const mark = vi.spyOn(window, "setTimeout");
    const write = vi.spyOn(window.history, "replaceState");
    await act(async () => { tab(host, "members").click(); await settle(); });
    stop();
    // The sign's own limit is the one timer of that length: it was never started.
    expect(mark.mock.calls.some(([, delay]) => delay === NAVIGATION_PENDING_LIMIT_MS)).toBe(false);
    // The router passes over a state that already carries its mark, so none is handed to it.
    expect(write.mock.calls.map(([state]) => state)).toEqual([null]);
    expect(location.search).toBe("?tab=members");
  });
});

describe("the tabs' row on a phone", () => {
  it("each tab is the box its hidden count words are placed in, so they never widen the page beside the scrolling row", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/60-staff.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
    expect(/(^|\})\s*\.sf-tabs a\{[^}]*position:relative/u.test(css)).toBe(true);
    // The same for a table's scroller (a step's longer words), and a tag longer than its card wraps in it.
    expect(css).toContain(".sf-scope .tblWrap{position:relative}");
    expect(/\.sf-scope \.sf-tags \.tag\{[^}]*white-space:normal/u.test(css)).toBe(true);
  });
});

describe("the Team page's tabs", () => {
  it("lists a tab per group the account may see, in the page's order, and shows one panel at a time", async () => {
    const host = await page();
    await verify(host);
    // The buyers' tab holds a group that draws nothing (the server refused it): no tab for it.
    expect(names(host)).toEqual([M["misc.staff.yourAccess"], S["staff.members"], S["staff.audit"], S["staff.tabs.spending"], S["staff.tabs.recovery"]]);
    expect(shown(host)).toEqual(["access"]);
    const list = host.querySelector("[role=tablist]")!;
    expect(list.getAttribute("aria-orientation")).toBe("vertical");
    for (const each of tabs(host)) {
      const panel = document.getElementById(each.getAttribute("aria-controls")!)!;
      expect(panel.getAttribute("role")).toBe("tabpanel");
      expect(panel.getAttribute("aria-labelledby")).toBe(each.id);
      expect(each.getAttribute("aria-selected")).toBe(each.id === "sf-tab-access-tab" ? "true" : "false");
      expect(each.tabIndex).toBe(each.id === "sf-tab-access-tab" ? 0 : -1);
    }
  });

  it("a press on a tab opens its panel alone and keeps it in the address; every control of the group is there", async () => {
    const host = await page();
    await verify(host);
    await act(async () => { tab(host, "members").click(); await settle(); });
    expect(shown(host)).toEqual(["members"]);
    expect(location.search).toBe("?tab=members");
    const members = host.querySelector<HTMLElement>("#sf-tab-members")!;
    expect([...members.querySelectorAll("button")].map((node) => node.textContent)).toEqual(expect.arrayContaining([S["staff.refresh"], S["staff.action.invite"]]));
    expect(members.querySelector("[data-staff-member]")).not.toBeNull();
    await act(async () => { tab(host, "audit").click(); await settle(); });
    expect(shown(host)).toEqual(["audit"]);
    expect(host.querySelector("#sf-tab-audit")!.textContent).toContain(S["staff.auditRefresh"]);
    await act(async () => { tab(host, "spending").click(); await settle(); });
    // Two groups in one tab: both shown together.
    expect(shown(host)).toEqual(["spending"]);
    expect(host.querySelector("#sf-tab-spending")!.textContent).toContain("Limit body");
    expect(host.querySelector("#sf-tab-spending")!.textContent).toContain("Quotas body");
    // A closed panel keeps what it holds (nothing is read again when it opens).
    expect(host.querySelector("#sf-tab-members [data-staff-member]")).not.toBeNull();
  });

  it("each tab is a link to its own address, for opening in another window", async () => {
    const host = await page();
    await verify(host);
    expect(tabs(host).map((each) => each.getAttribute("href"))).toEqual(["?tab=access", "?tab=members", "?tab=audit", "?tab=spending", "?tab=recovery"]);
  });

  it("the arrow keys, Home and End move between the tabs and open the one they reach", async () => {
    const host = await page();
    await verify(host);
    tab(host, "access").focus();
    await key(host, "ArrowDown");
    expect(document.activeElement).toBe(tab(host, "members"));
    expect(shown(host)).toEqual(["members"]);
    await key(host, "ArrowRight");
    expect(document.activeElement).toBe(tab(host, "audit"));
    await key(host, "End");
    expect(document.activeElement).toBe(tab(host, "recovery"));
    expect(shown(host)).toEqual(["recovery"]);
    await key(host, "ArrowDown");
    expect(document.activeElement).toBe(tab(host, "access"));
    await key(host, "ArrowUp");
    expect(document.activeElement).toBe(tab(host, "recovery"));
    await key(host, "Home");
    expect(document.activeElement).toBe(tab(host, "access"));
    expect(location.search).toBe("?tab=access");
    expect(tabs(host).filter((each) => each.tabIndex === 0)).toEqual([tab(host, "access")]);
  });

  it("opens the tab the address names, after a reload or from a shared link", async () => {
    history.replaceState(null, "", "/admin/team?tab=audit");
    const host = await page();
    await verify(host);
    expect(shown(host)).toEqual(["audit"]);
    expect(tab(host, "audit").getAttribute("aria-selected")).toBe("true");
  });

  it("a tab the address names whose group has not drawn yet opens as soon as it draws; an unknown one opens the first", async () => {
    history.replaceState(null, "", "/admin/team?tab=late");
    const host = await page(ALL, createElement(TeamTab, { id: "late", label: "Late group" }, createElement(LateGroup, { id: "late", title: "Late" })));
    await verify(host);
    expect(shown(host)).toEqual(["access"]);
    expect(location.search).toBe("?tab=late");
    await drawLate();
    expect(names(host).at(-1)).toBe("Late group");
    expect(shown(host)).toEqual(["late"]);

    history.replaceState(null, "", "/admin/team?tab=nothing-here");
    const other = await page();
    await verify(other);
    expect(shown(other)).toEqual(["access"]);
  });

  it("a group with something waiting says how many on its tab; the number is read out with its meaning", async () => {
    const host = await page();
    await verify(host);
    const recovery = tab(host, "recovery");
    expect(recovery.querySelector(".sf-count")?.textContent).toBe("2");
    expect(recovery.querySelector(".sf-count")?.getAttribute("aria-hidden")).toBe("true");
    expect(recovery.querySelector(".sr")?.textContent).toBe(S["staff.tabs.waiting"]!.replace("{count}", "2"));
    expect(tab(host, "spending").querySelector(".sf-count")).toBeNull();
  });

  it("a group may word its own number (the gates say \"stopped\"); two counting groups in one tab keep the general words", async () => {
    const host = await page();
    await verify(host);
    const group = host.querySelector<HTMLElement>("#sf-tab-recovery [data-tab-count]")!;
    await act(async () => { group.setAttribute("data-tab-count-label", "2 stopped"); await settle(); });
    const recovery = tab(host, "recovery");
    expect(recovery.querySelector(".sf-count")?.textContent).toBe("2");
    expect(recovery.querySelector(".sr")?.textContent).toBe("2 stopped");
    // A second counting group in the same tab: the sum is no longer that group's number, so the general words stand.
    const second = document.createElement("div");
    second.setAttribute("data-tab-count", "1");
    await act(async () => { group.parentElement!.append(second); await settle(); });
    expect(recovery.querySelector(".sf-count")?.textContent).toBe("3");
    expect(recovery.querySelector(".sr")?.textContent).toBe(S["staff.tabs.waiting"]!.replace("{count}", "3"));
  });
});

describe("the Team page's own list of tabs", () => {
  it("adds the Owner's Failed steps as its own tab after Account recovery, named by its catalogue title", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/admin/team/page.tsx"), "utf8");
    expect([...source.matchAll(/<TeamTab id="([a-z-]+)"/gu)].map((match) => match[1])).toEqual(["right-now", "spending", "cost", "gates", "buyers", "recovery", "failed", "problems", "help-chats", "public"]);
    expect(source).toContain('<TeamTab id="failed" label={t(catalog, "staff.failedSteps.title")}><FailedStepsPanel locale={locale} catalog={catalog}/></TeamTab>');
    expect(S["staff.failedSteps.title"]).toBe("Failed steps");
  });

  it("opens the page's own groups with what is going on right now, named by its catalogue title", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/admin/team/page.tsx"), "utf8");
    expect(source).toContain('<TeamTab id="right-now" label={t(catalog, "staff.rightNow.tab")}><RightNowPanel locale={locale} catalog={catalog}/></TeamTab>');
    expect(S["staff.rightNow.tab"]).toBe("Right now");
  });

  it("adds the Owner's AI cost as its own tab right after Spending limits, named by its catalogue title", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/admin/team/page.tsx"), "utf8");
    expect(source).toContain('<TeamTab id="cost" label={t(catalog, "staff.aiCost.tab")}><AiCostPanel locale={locale} catalog={catalog}/></TeamTab>');
    expect(S["staff.aiCost.tab"]).toBe("AI cost");
  });

  it("adds the AI problems as their own tab right after Failed steps, named by its catalogue title, with the stories and reports that did not finish, the team alarms, the failed task's door and the Owner's list of who may read AI work", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/admin/team/page.tsx"), "utf8");
    // 0242: the stories and reports that did not finish sit in the same tab, between the problems and the readers; 0257: the debates and
    // digs that did not finish right above them, each with the door to what it holds (0258); 0258: the team alarms under that list.
    expect(source).toContain('<TeamTab id="problems" label={t(catalog, "staff.aiProblems.tab")}><AiProblemsPanel locale={locale} catalog={catalog}/>'
      + '<FailedTasksPanel locale={locale} catalog={catalog}/><TeamAlarmsPanel locale={locale} catalog={catalog}/><LateWorkPanel locale={locale} catalog={catalog}/>'
      + '<AiWorkReadersPanel locale={locale} catalog={catalog}/></TeamTab>');
    expect(S["staff.aiProblems.tab"]).toBe("AI problems");
  });

  it("adds the help chats as their own tab right after AI problems, named by its catalogue title, with the Owner's list of who may read help chats", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/admin/team/page.tsx"), "utf8");
    expect(source).toContain('<TeamTab id="help-chats" label={t(catalog, "staff.helpChats.tab")}><HelpChatsPanel locale={locale} catalog={catalog}/>'
      + '<HelpChatReadersPanel locale={locale} catalog={catalog}/></TeamTab>');
    expect(S["staff.helpChats.tab"]).toBe("Help chats");
  });

  it("adds the Owner's spending gates as their own tab right after AI cost, named by its catalogue title", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/admin/team/page.tsx"), "utf8");
    expect(source).toContain('<TeamTab id="gates" label={t(catalog, "staff.gates.tab")}><GatesPanel locale={locale} catalog={catalog}/></TeamTab>');
    expect(S["staff.gates.tab"]).toBe("Gates");
  });
});

describe("who sees which tab is decided as before", () => {
  it("a person who may only disable compromised access gets the emergency card, under its own name", async () => {
    const host = await page(["EMERGENCY_DISABLE"]);
    await verify(host);
    expect(names(host).slice(0, 2)).toEqual([M["misc.staff.yourAccess"], S["staff.emergency"]]);
    await act(async () => { tab(host, "members").click(); await settle(); });
    expect(host.querySelector("#sf-tab-members #sf-emergency")).not.toBeNull();
    expect(host.querySelector("[data-staff-member]")).toBeNull();
  });

  it("without the team and audit permissions there is no members' or audit tab", async () => {
    const host = await page(["PUBLICATION_REVIEW"]);
    await verify(host);
    expect(names(host)).toEqual([M["misc.staff.yourAccess"], S["staff.tabs.spending"], S["staff.tabs.recovery"]]);
    expect(host.querySelector("#sf-members")).toBeNull();
    expect(host.querySelector("#sf-audit")).toBeNull();
  });

  it("the Publication reviews page is listed under the tabs only for a person who holds that permission", async () => {
    const without = await page(["TEAM_READ"]);
    await verify(without);
    expect(without.querySelector('.sf-nav a[href="/admin/reviews"]')).toBeNull();
    const holder = await page(["TEAM_READ", "PUBLICATION_REVIEW"]);
    await verify(holder);
    expect(holder.querySelector('.sf-nav a[href="/admin/reviews"]')?.textContent).toBe(S["staff.reviews.link"]);
  });

  it("focus left in a panel that closes by itself goes to the open tab", async () => {
    // The address names a tab whose group is still on its way; the first tab shows meanwhile, and focus is in it.
    history.replaceState(null, "", "/admin/team?tab=late");
    const host = await page(ALL, createElement(TeamTab, { id: "late", label: "Late group" }, createElement(LateGroup, { id: "late", title: "Late" })));
    await verify(host);
    const inAccess = host.querySelector<HTMLElement>("#sf-tab-access button")!;
    inAccess.focus();
    await drawLate();
    expect(shown(host)).toEqual(["late"]);
    expect(document.activeElement).toBe(tab(host, "late"));
  });

  it("a tab's panel that holds nothing is out of reach", async () => {
    const host = await page();
    expect(host.querySelector("#sf-tab-buyers")!.hasAttribute("inert")).toBe(true);
    expect(host.querySelector("#sf-tab-spending")!.hasAttribute("inert")).toBe(false);
  });
});
