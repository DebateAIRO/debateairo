// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The header's quota circle (the owner's answers of 5 Nov 2026, questions 14 B and 15 with both rounds of follow-ups; the
 * word is "quota"). A round circle fills as quota is used, with the whole percentage inside, and shows the FULLEST period
 * the plan counts, the longest on a tie (a Free or paid person whose month is used up reads the month). Past 100% (a
 * running debate's finish leeway, map-f9: never "100%") it is a full ring with "Over" inside. Its name is the record's line
 * for that period ("This week: 70% of your quota used", ask-f4), which holds the figure it shows; past 100% a drafted name
 * that keeps the "Over" it shows. Tapping it opens one bar per period the plan counts (paid: today, this week, this month;
 * Free: this month; a team grant: its own windows), each with its percentage; a bar past 100% says "Today: more than your
 * quota used". Keyboard focus leaving the circle closes the bars, as a click outside does (UI-11). Never what is left. It
 * is read again after each quota moment and when the tab is shown again (wait-f22, public-f15, map-f9), quietly, in
 * place. Nothing shows without a read.
 */
const server = vi.hoisted(() => ({ usage: null as unknown, reads: 0, answer: null as Promise<unknown> | null, session: "IN" as "IN" | "OUT" | "CHECKING" }));
vi.mock("@/lib/api", () => ({
  contractClient: {
    // The top bar's own session read (its ring shows only for a signed-in person).
    readSession: () => server.session === "CHECKING" ? new Promise(() => undefined)
      : server.session === "IN" ? Promise.resolve({ session_id: "synthetic" }) : Promise.reject(new Error("SESSION_REQUIRED")),
    readAccountEmail: async () => ({ email: "maria@example.com", recovery_email: null, pending: null }),
    getBillingUsage: async () => {
      server.reads += 1;
      // A test that holds the answer back (ask-f16's held place) hands its own promise.
      if (server.answer !== null) return server.answer;
      if (server.usage === null) throw new Error("404: billing off");
      return server.usage;
    },
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" })
  }
}));

// The redesign (build/app/kit.js quota, top): the ring is the app's one top bar's (components/TopBar.tsx), which hands it the
// layout's shared words; the account button has its own test (v4-header-account). Most of this file renders the ring
// itself (V4QuotaPill), as the bar does; the bar's own part (when it shows the ring and reads the usage) is at the end.
import { TopBar } from "../../apps/ui/components/TopBar.js";
import { circleName, circleShare, pillDetails, pillText, pillWindow, V4QuotaPill } from "../../apps/ui/components/v4/V4QuotaPill.js";
import { quotaChanged } from "../../apps/ui/lib/v4/quotaPulse.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const RESET = "2026-12-01T00:00:00.000Z";
const window_ = (scope: string, percent: number) => ({ scope, percent, resets_at: RESET });
const paid = (...windows: ReturnType<typeof window_>[]) => ({ plan_id: "PLUS", windows });
const free = (percent: number) => ({ plan_id: "FREE", windows: [window_("PERSON_MONTH", percent)] });
const team = (...windows: ReturnType<typeof window_>[]) => ({ plan_id: null, funding: { kind: "INTERNAL", expires_at: RESET }, windows });

/** One of the design's stylesheets (app/design), comments taken out. */
const designCss = (name: string): string =>
  readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design", name), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
const CHROME = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/chrome.json"), "utf8")) as Record<string, string>;

let root: Root | null = null;
beforeEach(() => { server.usage = null; server.reads = 0; server.answer = null; server.session = "IN"; });
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
});

async function flush(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  });
}

async function mountHeader(showQuota?: boolean): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(showQuota === undefined
      ? <V4QuotaPill catalog={CATALOG} />
      : <V4QuotaPill catalog={CATALOG} wanted={showQuota} />);
  });
  await flush();
  return host;
}

const circleOf = (host: ParentNode): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>("button.quota");
/** What the circle shows inside, and its name; null when there is no circle. */
const shownBy = (host: ParentNode): Readonly<{ share: string; name: string | null }> | null => {
  const circle = circleOf(host);
  return circle === null ? null : { share: circle.querySelector(".num")!.textContent ?? "", name: circle.getAttribute("aria-label") };
};
/** How much of the ring is drawn, out of 100. */
const ringOf = (host: ParentNode): string | null => host.querySelector(".qFill")?.getAttribute("stroke-dasharray") ?? null;

describe("the top bar's quota ring (questions 14 B and 15, 5 Nov)", () => {
  it.each([
    ["a paid person mid-day reads today", paid(window_("PERSON_DAY", 15), window_("PERSON_WEEK", 5), window_("PERSON_MONTH", 2)), "15%", "Today: 15% of your quota used", "15 100"],
    // 14 B: always the fullest period, so a fuller week is named even while today is light.
    ["a paid person whose week is fuller reads the week", paid(window_("PERSON_DAY", 10), window_("PERSON_WEEK", 70), window_("PERSON_MONTH", 30)), "70%", "This week: 70% of your quota used", "70 100"],
    ["a paid person whose month is fuller reads the month", paid(window_("PERSON_DAY", 10), window_("PERSON_WEEK", 20), window_("PERSON_MONTH", 45)), "45%", "This month: 45% of your quota used", "45 100"],
    ["a Free person reads the month", free(60), "60%", "This month: 60% of your quota used", "60 100"],
    ["a Free person whose month is used up reads a full month", free(100), "100%", "This month: 100% of your quota used", "100 100"],
    ["a used-up month outweighs a lighter day", paid(window_("PERSON_DAY", 5), window_("PERSON_WEEK", 40), window_("PERSON_MONTH", 100)), "100%", "This month: 100% of your quota used", "100 100"],
    ["a tie names the longest period", paid(window_("PERSON_DAY", 40), window_("PERSON_WEEK", 40), window_("PERSON_MONTH", 12)), "40%", "This week: 40% of your quota used", "40 100"],
    ["a tie at the top names the longest period", paid(window_("PERSON_DAY", 100), window_("PERSON_WEEK", 100), window_("PERSON_MONTH", 100)), "100%", "This month: 100% of your quota used", "100 100"],
    // The second round of follow-ups (5 Nov) with map-f9: past 100% a full ring with "Over", never "100%" or the real share.
    ["a finish leeway past 100% is a full ring with 'Over'", paid(window_("PERSON_DAY", 108), window_("PERSON_WEEK", 20), window_("PERSON_MONTH", 4)), "Over", "Quota used: today, over your quota", "100 100"],
    ["a team grant reads its fullest window, 'In total' here", team(window_("PERSON_DAY", 10), window_("PERSON_WEEK", 20), window_("PERSON_GRANT", 90)), "90%", "In total: 90% of your quota used", "90 100"]
  ])("%s", async (_name, usage, share, name, ring) => {
    server.usage = usage;
    const host = await mountHeader();
    expect(shownBy(host)).toEqual({ share, name });
    expect(ringOf(host)).toBe(ring);
    // The old words ("Today: 14% of your quota used") are no longer shown on the header, at any size: the only words its
    // row shows for the quota are the circle's share (the bars, hidden until tapped, hold the rest).
    const row = host.querySelector(".quotaWrap")!.cloneNode(true) as HTMLElement;
    row.querySelector(".quotaBars")?.remove();
    expect(row.textContent).toBe(share);
    expect(circleOf(host)!.hasAttribute("data-quota-over")).toBe(share === "Over");
  });

  it("the circle's name under 100% is the record's own line for its period (ask-f4), with no words of its own", () => {
    for (const scope of ["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH", "PERSON_GRANT"] as const) {
      for (const percent of [0, 31, 100]) expect(circleName({ scope, percent }, CATALOG)).toBe(pillText({ scope, percent }, CATALOG));
    }
    // Past 100% the name keeps the word the circle shows ("Over"), a drafted line, never the bar's "more than" line.
    expect(circleName({ scope: "PERSON_DAY", percent: 104 }, CATALOG)).toBe(CATALOG["v4.header.circleOver.PERSON_DAY"]);
    expect(Object.keys(CATALOG).filter((key) => key.startsWith("v4.header.circle."))).toEqual([]);
  });

  it("the circle's name keeps the figure it shows (WCAG 2.5.3), and never says 100% past it", () => {
    for (const percent of [0, 7, 70, 100]) {
      const window = { scope: "PERSON_WEEK" as const, percent };
      expect(circleName(window, CATALOG)).toContain(circleShare(window, CATALOG));
    }
    const over = { scope: "PERSON_MONTH" as const, percent: 104 };
    expect(circleShare(over, CATALOG)).toBe("Over");
    expect(circleName(over, CATALOG).toLowerCase()).toContain(circleShare(over, CATALOG).toLowerCase());
    expect(circleName(over, CATALOG)).not.toMatch(/\d/u);
  });

  it("a page that shows no quota (a gate before the account can be used) reads no usage and shows no circle", async () => {
    server.usage = paid(window_("PERSON_DAY", 15));
    const host = await mountHeader(false);
    expect(circleOf(host)).toBeNull();
    expect(host.querySelector(".quotaHold")).toBeNull();
    expect(server.reads).toBe(0);
  });

  describe("ask-f16 with the wave-2 checks: the ring's place is held for a person who is, or may be, signed in", () => {
    /** The ring as the bar hands it a session: still checking (held, nothing read), signed in (read), signed out (none). */
    const pill = (session: "CHECKING" | "IN" | "OUT") => (
      <V4QuotaPill catalog={CATALOG} wanted={session === "IN"} hold={session === "CHECKING"} />
    );
    async function mountWith(session: "CHECKING" | "IN" | "OUT", answer: Promise<unknown>): Promise<HTMLDivElement> {
      const host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      server.answer = answer;
      await act(async () => {
        root!.render(pill(session));
      });
      return host;
    }

    it("signed in: an empty, hidden place until the read answers, then the ring in it", async () => {
      let answer: (usage: unknown) => void = () => undefined;
      const host = await mountWith("IN", new Promise((resolve) => { answer = resolve; }));
      const hold = host.querySelector(".quotaHold");
      expect(hold).not.toBeNull();
      expect(hold!.getAttribute("aria-hidden")).toBe("true");
      expect(hold!.textContent).toBe("");
      expect(circleOf(host)).toBeNull();
      await act(async () => answer(free(60)));
      await flush();
      expect(host.querySelector(".quotaHold")).toBeNull();
      expect(shownBy(host)).toEqual({ share: "60%", name: "This month: 60% of your quota used" });
    });

    it("signed out: no held place and no usage read (they never get a ring, so nothing jumps)", async () => {
      const host = await mountWith("OUT", Promise.resolve(free(60)));
      await flush();
      expect(host.querySelector(".quotaHold")).toBeNull();
      expect(circleOf(host)).toBeNull();
      expect(server.reads).toBe(0);
    });

    const render = async (session: "CHECKING" | "IN" | "OUT"): Promise<void> => {
      await act(async () => root!.render(pill(session)));
    };

    it("the wave-2 checks (P2 / W2L-1): still checking, the place is held from the first frame and nothing is read; signed in, the same place waits for the read", async () => {
      let answer: (usage: unknown) => void = () => undefined;
      const host = await mountWith("CHECKING", new Promise((resolve) => { answer = resolve; }));
      await flush();
      const held = host.querySelector(".quotaHold");
      expect(held).not.toBeNull();
      expect(held!.getAttribute("aria-hidden")).toBe("true");
      expect(server.reads).toBe(0);
      // The session answers IN: the very same held place stays (nothing moves), and only now is the usage read.
      await render("IN");
      await flush();
      expect(host.querySelector(".quotaHold")).toBe(held);
      expect(server.reads).toBe(1);
      await act(async () => answer(free(60)));
      await flush();
      expect(host.querySelector(".quotaHold")).toBeNull();
      expect(shownBy(host)?.share).toBe("60%");
    });

    it("the wave-2 checks (P2): still checking and then signed out, the held place closes at once and nothing was read", async () => {
      const host = await mountWith("CHECKING", Promise.resolve(free(60)));
      await flush();
      expect(host.querySelector(".quotaHold")).not.toBeNull();
      await render("OUT");
      await flush();
      expect(host.querySelector(".quotaHold")).toBeNull();
      expect(circleOf(host)).toBeNull();
      expect(server.reads).toBe(0);
    });

    it("a read that fails lets the held place go (billing off): nothing is left behind", async () => {
      const host = await mountWith("IN", Promise.reject(new Error("404: billing off")));
      await flush();
      expect(host.querySelector(".quotaHold")).toBeNull();
      expect(circleOf(host)).toBeNull();
    });
  });

  it("shows nothing when the usage read fails (billing off, a local site)", async () => {
    server.usage = null;
    const host = await mountHeader();
    expect(circleOf(host)).toBeNull();
    expect(host.querySelector(".quotaWrap, .quotaHold")).toBeNull();
  });

  it("shows nothing when the read names no window", () => {
    expect(pillWindow({ plan_id: "PLUS", windows: [] } as never)).toBeNull();
    expect(pillWindow(null)).toBeNull();
    expect(pillDetails(null)).toEqual([]);
  });

  /** The open circle's bars: what each shows, what each reads out, and how full each is drawn. */
  const barsOf = (host: ParentNode) => [...host.querySelectorAll<HTMLLIElement>(".quotaBars > li")].map((bar) => ({
    shows: bar.querySelector(".quotaBarHead")!.textContent,
    says: bar.querySelector(".srOnly")!.textContent,
    fill: bar.querySelector<HTMLElement>(".quotaBarFill")!.style.width
  }));

  it("tapping the circle opens one bar per period, day first, each with its percentage; Escape or a click outside closes them", async () => {
    server.usage = paid(window_("PERSON_MONTH", 9), window_("PERSON_DAY", 14), window_("PERSON_WEEK", 31));
    const host = await mountHeader();
    const circle = circleOf(host)!;
    expect(shownBy(host)).toEqual({ share: "31%", name: "This week: 31% of your quota used" });
    const bars = host.querySelector<HTMLUListElement>(".quotaBars")!;
    expect(bars.hidden).toBe(true);
    expect(circle.getAttribute("aria-expanded")).toBe("false");
    expect(circle.getAttribute("aria-controls")).toBe(bars.id);
    expect(bars.getAttribute("aria-label")).toBe(CATALOG["v4.header.quotaDetails"]);
    await act(async () => circle.click());
    expect(bars.hidden).toBe(false);
    expect(circle.getAttribute("aria-expanded")).toBe("true");
    expect(barsOf(host)).toEqual([
      { shows: "Today14%", says: "Today: 14% of your quota used", fill: "14%" },
      { shows: "This week31%", says: "This week: 31% of your quota used", fill: "31%" },
      { shows: "This month9%", says: "This month: 9% of your quota used", fill: "9%" }
    ]);
    await act(async () => circle.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(bars.hidden).toBe(true);
    expect(document.activeElement).toBe(circle);
    await act(async () => circle.click());
    await act(async () => document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    expect(bars.hidden).toBe(true);
    // Never what is left (r2-2 A, journey-f8).
    expect(host.textContent).not.toMatch(/\bleft\b/u);
  });

  it("UI-11 (the wave-4 checks, 5 Nov): keyboard focus leaving the circle closes its bars, as a click outside does", async () => {
    server.usage = paid(window_("PERSON_DAY", 14), window_("PERSON_WEEK", 31), window_("PERSON_MONTH", 9));
    const host = await mountHeader();
    // The next control the keyboard meets (the bar's Ask button, outside the ring here).
    const next = document.createElement("button");
    document.body.append(next);
    const circle = circleOf(host)!;
    const bars = host.querySelector<HTMLUListElement>(".quotaBars")!;
    await act(async () => circle.focus());
    await act(async () => circle.click());
    expect(bars.hidden).toBe(false);
    // A blur with no new target (Safari's click) is left to the click-outside rule, so the bars stay.
    await act(async () => circle.blur());
    expect(bars.hidden).toBe(false);
    await act(async () => circle.focus());
    // Tab onward: the bars close and the focus stays where it went (never under an open panel).
    await act(async () => next.focus());
    expect(bars.hidden).toBe(true);
    expect(circle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(next);
  });

  it("the browser check (5 Nov): a share of four characters ('100%', 'Over') is drawn smaller, so it never touches the ring", async () => {
    for (const [usage, wide] of [[free(100), true], [paid(window_("PERSON_DAY", 108)), true], [free(70), false], [free(7), false]] as const) {
      server.usage = usage;
      const host = await mountHeader();
      const share = host.querySelector(".quota .num")!;
      expect(share.hasAttribute("data-quota-wide"), share.textContent ?? "").toBe(wide);
      await act(async () => root!.unmount());
      root = null;
      host.remove();
    }
    // The design's share is .875rem; a four-character one is drawn at .75rem (app/design/shell.css).
    expect(designCss("shell.css")).toMatch(/\.quota \.num\[data-quota-wide\]\{[^}]*font-size:\.75rem/u);
    expect(designCss("app.css")).toMatch(/\.quota \.num\{font-size:\.875rem/u);
  });

  it("Free opens too: one bar, this month", async () => {
    server.usage = free(30);
    const host = await mountHeader();
    await act(async () => circleOf(host)!.click());
    expect(barsOf(host)).toEqual([{ shows: "This month30%", says: "This month: 30% of your quota used", fill: "30%" }]);
  });

  it("a team grant opens its own windows, its total named 'In total'", async () => {
    server.usage = team(window_("PERSON_GRANT", 50), window_("PERSON_DAY", 10));
    const host = await mountHeader();
    await act(async () => circleOf(host)!.click());
    expect(barsOf(host).map((bar) => bar.says)).toEqual(["Today: 10% of your quota used", "In total: 50% of your quota used"]);
  });

  it("past 100%: the full bar says 'Today: more than your quota used', and nothing says 100% or the real share", async () => {
    server.usage = paid(window_("PERSON_DAY", 108), window_("PERSON_WEEK", 20), window_("PERSON_MONTH", 4));
    const host = await mountHeader();
    await act(async () => circleOf(host)!.click());
    expect(barsOf(host)[0]).toEqual({ shows: "Today: more than your quota used", says: "Today: more than your quota used", fill: "100%" });
    expect(host.textContent).not.toMatch(/100%|108/u);
  });

  it("wait-f22 / public-f15 / map-f9: read again after a quota moment and when the tab is shown again, quietly and in place", async () => {
    server.usage = paid(window_("PERSON_DAY", 14), window_("PERSON_WEEK", 31), window_("PERSON_MONTH", 9));
    const host = await mountHeader();
    const circle = circleOf(host)!;
    expect(server.reads).toBe(1);
    server.usage = paid(window_("PERSON_DAY", 34), window_("PERSON_WEEK", 40), window_("PERSON_MONTH", 12));
    await act(async () => quotaChanged());
    await flush();
    expect(server.reads).toBe(2);
    // The same circle, redrawn at once: no new element, no highlight, no animation.
    expect(circleOf(host)).toBe(circle);
    expect(shownBy(host)).toEqual({ share: "40%", name: "This week: 40% of your quota used" });
    expect(ringOf(host)).toBe("40 100");
    expect(host.querySelector(".v4Highlight")).toBeNull();
    // A failed read keeps what was shown (no blinking out).
    server.usage = null;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await flush();
    expect(server.reads).toBe(3);
    expect(shownBy(host)?.share).toBe("40%");
  });

  it("the ring and its bars never move: no transition or animation in their styles, and the same ring at every screen size", () => {
    let count = 0;
    for (const sheet of ["app.css", "shell.css"]) {
      const css = designCss(sheet);
      for (const [, selector, body] of css.matchAll(/([^{}@]+)\{([^{}]*)\}/gu)) {
        if (!/\.(?:quota|qTrack|qFill)/u.test(selector!)) continue;
        count += 1;
        expect(body, selector).not.toMatch(/transition|animation/u);
      }
      // No screen size hides it or swaps it for words.
      for (const media of css.matchAll(/@media[^{]*\{((?:[^{}]*\{[^}]*\})*)\s*\}/gu)) expect(media[1], sheet).not.toMatch(/\.(?:quota|topQuota)\b/u);
    }
    expect(count).toBeGreaterThan(8);
    // The browser check (5 Nov): in dark mode the bars' empty part was nearly invisible; each bar's track is drawn with
    // the ring's own track colour, and its fill with the ring's fill, so a bar reads as a share of a whole in both modes.
    const ringTrack = /\.qTrack\{[^}]*stroke:([^;}]+)/u.exec(designCss("app.css"))?.[1];
    expect(ringTrack).toBe("var(--line-strong)");
    expect(/\.quotaBarTrack\{[^}]*background:([^;}]+)/u.exec(designCss("shell.css"))?.[1]).toBe(ringTrack);
    const ringFill = /\.qFill\{[^}]*stroke:([^;}]+)/u.exec(designCss("app.css"))?.[1];
    expect(/\.quotaBarFill\{[^}]*background:([^;}]+)/u.exec(designCss("shell.css"))?.[1]).toBe(ringFill);
  });

  it("no V4 component draws the old words pill or a header level control any more", () => {
    // The old pill's and level menu's rules went with v4-ask.css (retired by the redesign); no
    // component emits those classes, so they cannot match anything (a check on the stylesheet alone would pass anyway).
    const dir = resolve(import.meta.dirname, "../../apps/ui/components/v4");
    const sources = readdirSync(dir).filter((name) => name.endsWith(".tsx")).map((name) => [name, readFileSync(resolve(dir, name), "utf8")] as const);
    expect(sources.length).toBeGreaterThan(20);
    expect(sources.filter(([, text]) => /v4HdrAllowance|v4HdrLevel/u.test(text)).map(([name]) => name)).toEqual([]);
  });

  it("every window has its 'more than' line, and the bars' words come from the catalogue", () => {
    for (const scope of ["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH", "PERSON_GRANT"]) {
      expect(CATALOG[`v4.header.over.${scope}`], scope).toMatch(/^[A-Z][a-z ]+: more than your quota used$/u);
    }
    expect(pillText({ scope: "PERSON_MONTH", percent: 101 }, CATALOG)).toBe("This month: more than your quota used");
    expect(pillText({ scope: "PERSON_DAY", percent: 100 }, CATALOG)).toBe("Today: 100% of your quota used");
  });

  it("every window it can name has its own line, in the word the owner chose and with no other number", () => {
    for (const scope of ["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH", "PERSON_GRANT"]) {
      const line = CATALOG[`v4.header.used.${scope}`];
      expect(line, scope).toMatch(/^[A-Z][a-z ]+: \{percent\}% of your quota used$/u);
    }
    expect(Object.values(CATALOG).filter((line) => /allowance/u.test(line) && /\{percent\}% of your/u.test(line))).toEqual([]);
  });
});

describe("the top bar's part (components/TopBar.tsx): when it shows the ring and reads the usage", () => {
  async function mountBar(page?: React.ReactNode): Promise<HTMLDivElement> {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<><TopBar />{page}</>));
    await flush();
    await flush();
    return host;
  }

  it("signed in, the bar holds the ring in its own slot, with the layout's shared words", async () => {
    server.usage = paid(window_("PERSON_DAY", 15));
    const host = await mountBar();
    expect(server.reads).toBe(1);
    expect(host.querySelector("header.topbar .topQuota button.quota")).toBe(circleOf(host));
    expect(shownBy(host)).toEqual({ share: "15%", name: "Today: 15% of your quota used" });
  });

  it("the shared words (chrome) the bar hands the ring hold every line it says, in every language", () => {
    const keys = Object.keys(CATALOG).filter((key) => /^v4\.header\.(?:used|over|bar|circleOver)\.|^v4\.header\.(?:circleShare|circleShareOver|quotaDetails)$/u.test(key));
    expect(keys.length).toBe(19);
    const dir = resolve(import.meta.dirname, "../../apps/ui/messages");
    for (const locale of readdirSync(dir)) {
      const chrome = JSON.parse(readFileSync(resolve(dir, locale, "chrome.json"), "utf8")) as Record<string, string>;
      const v4 = JSON.parse(readFileSync(resolve(dir, locale, "v4.json"), "utf8")) as Record<string, string>;
      for (const key of keys) expect(chrome[key], `${locale}:${key}`).toBe(v4[key]);
    }
    expect(CHROME["v4.header.used.PERSON_DAY"]).toBe(CATALOG["v4.header.used.PERSON_DAY"]);
  });

  it("signed in, the ring shows on every page: My questions, the report and a public page (its note and its outline too) read the usage", async () => {
    server.usage = paid(window_("PERSON_DAY", 15));
    const pages = [
      <div key="maps" className="main mq-page" data-rl-page="" />,
      <div key="report" className="main wide" data-rl-page="" />,
      <div key="public" className="main wide" data-public-page="" />,
      <div key="note" className="main narrow" />,
      <div key="outline" className="main wide" data-public-loading="" />
    ];
    for (const page of pages) {
      server.reads = 0;
      const host = await mountBar(page);
      expect(server.reads, String(page.key)).toBe(1);
      expect(shownBy(host)?.share, String(page.key)).toBe("15%");
      await act(async () => root!.unmount());
      root = null;
      host.remove();
    }
    // None of those pages marks itself any more; only the gates before the account can be used do.
    const ui = resolve(import.meta.dirname, "../../apps/ui");
    for (const file of ["components/v4/V4AllMaps.tsx", "components/v4/V4ReportClient.tsx", "app/public/debate/[id]/PublicDebatePageClient.tsx",
      "app/public/debate/[id]/PublicPageNote.tsx", "app/public/debate/[id]/loading.tsx"]) {
      expect(readFileSync(resolve(ui, file), "utf8"), file).not.toContain("data-no-quota");
    }
  });

  it("on a gate before the account can be used (data-no-quota: the age check, the legal acceptance) no usage is read, and the ring's place stays hidden", async () => {
    server.usage = paid(window_("PERSON_DAY", 15));
    const host = await mountBar(<div className="main wide" data-no-quota="" />);
    expect(server.reads).toBe(0);
    expect(circleOf(host)).toBeNull();
    // The place is the same hidden one the server drew, so nothing differs between the two renders.
    expect(host.querySelector(".topQuota .quotaHold")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("a page that draws its own chrome (the bar steps back) reads no usage either", async () => {
    server.usage = paid(window_("PERSON_DAY", 15));
    await mountBar(<div data-own-chrome="" />);
    expect(server.reads).toBe(0);
  });

  it("a page that comes later with the mark (a client navigation) stops the reads; a page without it reads again", async () => {
    server.usage = paid(window_("PERSON_DAY", 15));
    const host = await mountBar();
    expect(server.reads).toBe(1);
    const page = document.createElement("div");
    page.setAttribute("data-no-quota", "");
    await act(async () => { host.append(page); await new Promise((done) => setTimeout(done, 0)); });
    await flush();
    expect(circleOf(host)).toBeNull();
    await act(async () => quotaChanged());
    await flush();
    expect(server.reads).toBe(1);
    await act(async () => { page.remove(); await new Promise((done) => setTimeout(done, 0)); });
    await flush();
    expect(server.reads).toBe(2);
    expect(shownBy(host)?.share).toBe("15%");
  });

  it("signed out, or while the session is still checked, the bar shows no ring and reads no usage", async () => {
    server.usage = paid(window_("PERSON_DAY", 15));
    for (const session of ["OUT", "CHECKING"] as const) {
      server.session = session;
      const host = await mountBar();
      expect(host.querySelector(".topQuota, .quota"), session).toBeNull();
      expect(server.reads, session).toBe(0);
      await act(async () => root!.unmount());
      root = null;
      host.remove();
    }
  });
});
