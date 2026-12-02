// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { isValidElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CrisisHelpNumbers, CrisisSupportDialog } from "../../apps/ui/components/CrisisSupport";
import { CheckRemovalNotice, RemovalNoticeTake } from "../../apps/ui/components/CheckRemovalNotice";
import { ModeToggle } from "../../apps/ui/components/ModeToggle";
import { CRISIS_LINES, STABLE_CRISIS_COUNTRY_OPTIONS, crisisCountryOptions, formatCrisisHours } from "../../apps/ui/lib/crisisLines";
import HomePage from "../../apps/ui/app/page";
import home from "../../apps/ui/messages/en/home.json";

const { takeNotice, browserTake } = vi.hoisted(() => ({ takeNotice: vi.fn(), browserTake: vi.fn() }));
vi.mock("@/lib/api", async (original) => {
  const actual = await original() as Record<string, unknown>;
  return { ...actual, contractClient: { ...(actual.contractClient as object), takeRemovalNotice: browserTake } };
});
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("@/lib/serverApi", () => ({
  readSessionCookie: () => "test-session", readTrustedClientIp: () => null,
  listDebatesPageServer: async () => ({ summaries: [] }),
  createServerContractClient: () => ({
    readPublicDebates: async () => ({ items: [], total: 0 }),
    readAgeConfirmation: async () => ({ status: "none" }),
    getLegalStatus: async () => ({ must_accept: [] }),
    takeRemovalNotice: takeNotice
  })
}));
vi.mock("@/lib/i18n/server", () => ({ loadNamespace: async () => ({}) }));

function findTaker(tree: unknown): React.ReactElement | null {
  if (Array.isArray(tree)) return tree.map(findTaker).find(Boolean) ?? null;
  if (!isValidElement(tree)) return null;
  if (tree.type === RemovalNoticeTake) return tree;
  return findTaker((tree.props as { children?: unknown }).children);
}

describe("S01 removal notice", () => {
  const notice = () => renderToStaticMarkup(<CheckRemovalNotice catalog={home} locale="en" countryHint="US" onClose={() => {}} />);

  it("shows help numbers with the hinted country first", () => {
    const html = notice();
    expect(new Set(STABLE_CRISIS_COUNTRY_OPTIONS.map((option) => option.code)))
      .toEqual(new Set(Object.keys(CRISIS_LINES)));
    expect(html).toContain('data-part="country"');
    expect(html).toMatch(/<option value="US" selected="">/);
    expect(html).toContain('data-part="lines"');
  });

  it("prints localized country names in the server markup", () => {
    for (const [locale, code, name] of [["ro", "RO", "România"], ["de", "DE", "Deutschland"], ["ja", "JP", "日本"]]) {
      const html = renderToStaticMarkup(<CheckRemovalNotice catalog={home} locale={locale} countryHint={code} />);
      expect(html).toContain(`<option value="${code}" selected="">${name}</option>`);
      expect(crisisCountryOptions(locale).find((option) => option.code === code)?.name).toBe(name);
    }
  });

  it("keeps first-render names and weekday hours identical when browser Intl data differs", async () => {
    const page = <CheckRemovalNotice catalog={home} locale="mt" countryHint="MT" />;
    const markup = renderToString(page);
    const hours = [{ days: ["mon"], from: "09:00", to: "17:00" }] as const;
    const initialHours = formatCrisisHours(hours, "mt");
    expect(initialHours).not.toContain("Mon 09:00");
    const node = document.createElement("div"); node.innerHTML = markup; document.body.append(node);
    const original = Intl.DateTimeFormat;
    vi.stubGlobal("Intl", Object.assign(Object.create(Intl), { DateTimeFormat: class extends original {
      format(date: Date) { return "Mon"; }
    } }));
    const recovered: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => { root = hydrateRoot(node, page, { onRecoverableError: (error) => recovered.push(error) }); });
      expect(recovered).toEqual([]);
      expect(formatCrisisHours(hours, "mt")).toBe(initialHours);
    } finally { await act(async () => { root?.unmount(); }); vi.unstubAllGlobals(); node.remove(); }
  });

  it("hydrates the notice when browser country and ICU names differ from the server", async () => {
    const page = <div><header className="debateTopBar"><ModeToggle compact /></header>
      <CheckRemovalNotice catalog={home} locale="en" countryHint={null} onClose={() => {}} /></div>;
    const markup = renderToString(page);
    const node = document.createElement("div");
    node.innerHTML = markup;
    document.body.append(node);
    const priorLanguages = Object.getOwnPropertyDescriptor(navigator, "languages");
    Object.defineProperty(navigator, "languages", { configurable: true, value: ["en-US"] });
    const originalOf = Intl.DisplayNames.prototype.of;
    vi.spyOn(Intl.DisplayNames.prototype, "of").mockImplementation(function (this: Intl.DisplayNames, code: string) {
      return code === "HK" ? "Hong Kong" : originalOf.call(this, code);
    });
    const recovered: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => { root = hydrateRoot(node, page,
        { onRecoverableError: (error) => recovered.push(error) }); });
      expect(recovered).toEqual([]);
      expect(node.querySelector('[data-mode-toggle="true"]')).not.toBeNull();
      expect(node.querySelector<HTMLSelectElement>("select")?.value).toBe("US");
    } finally {
      await act(async () => { root?.unmount(); });
      vi.restoreAllMocks();
      if (priorLanguages) Object.defineProperty(navigator, "languages", priorLanguages);
      else delete (navigator as { languages?: readonly string[] }).languages;
      node.remove();
    }
  });

  it("first renders the locale country before using a different browser country", async () => {
    const page = <CrisisHelpNumbers catalog={home} locale="ro" countryHint={null} />;
    const markup = renderToString(page);
    expect(markup).toMatch(/<option value="RO" selected="">/);
    const node = document.createElement("div"); node.innerHTML = markup; document.body.append(node);
    const prior = Object.getOwnPropertyDescriptor(navigator, "languages");
    Object.defineProperty(navigator, "languages", { configurable: true, value: ["en-US"] });
    const recovered: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => { root = hydrateRoot(node, page, { onRecoverableError: (error) => recovered.push(error) }); });
      expect(recovered).toEqual([]);
      expect(node.querySelector<HTMLSelectElement>("select")?.value).toBe("US");
    } finally {
      await act(async () => { root?.unmount(); });
      if (prior) Object.defineProperty(navigator, "languages", prior);
      else delete (navigator as { languages?: readonly string[] }).languages;
      node.remove();
    }
  });

  it("retains a visitor-selected crisis country across locale changes", async () => {
    const node = document.createElement("div"); document.body.append(node);
    const root = createRoot(node);
    await act(async () => { root.render(<CrisisHelpNumbers catalog={home} locale="en" countryHint="US" />); });
    const select = () => node.querySelector<HTMLSelectElement>("select")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select(), "RO");
      select().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(select().value).toBe("RO");
    await act(async () => { root.render(<CrisisHelpNumbers catalog={home} locale="ro" countryHint="US" />); });
    expect(select().value).toBe("RO");
    act(() => root.unmount()); node.remove();
  });

  it("orders the title, explanation, help numbers, five reasons and Close", () => {
    const html = notice();
    const phrases = ["We deleted this debate",
      "It is gone from the service, and it cannot be restored, unless we restore the whole service from a backup that still holds it.",
      'data-part="country"', "Only this debate was deleted.",
      "Our automatic check of its conclusion found", "This decision was made by an automated tool",
      "Ground: our Terms of Service", "To complain, write to ", 'href="mailto:office@dezbatere.ro"', ">Close</button>"];
    let previous = -1;
    for (const phrase of phrases) {
      const at = html.indexOf(phrase);
      expect(at).toBeGreaterThan(previous);
      previous = at;
    }
    // The redesign (CheckRemovalNotice): the reasons are fact cards, the complaint's on the orange tint (the person may act).
    expect(html).toContain('data-part="removal-reasons"');
    expect(html).toMatch(/data-reason="complain"><span class="tile ask sm"/u);
  });

  it("contains no crisis screen small print or Back button", () => {
    const html = notice();
    expect(html).not.toContain("We did not start a debate");
    expect(html).not.toContain("Back to my question");
    expect(html).toContain('data-part="removal-close"');
  });

  it("calls onClose from Close", () => {
    const onClose = vi.fn();
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    act(() => root.render(<CheckRemovalNotice catalog={home} locale="en" countryHint="US" onClose={onClose} />));
    act(() => node.querySelector<HTMLButtonElement>('[data-part="removal-close"]')?.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    node.remove();
  });

  it("takes the notice from the browser once, even under React's double effects, and keeps it open until Close", async () => {
    // A signed-in POST needs the page's CSRF pair, which only the browser's client sends (a server take was refused).
    browserTake.mockReset().mockResolvedValueOnce({ notice: true }).mockResolvedValue({ notice: false });
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    await act(async () => { root.render(<StrictMode><RemovalNoticeTake catalog={home} locale="en" countryHint="US" /></StrictMode>); });
    expect(browserTake).toHaveBeenCalledTimes(1);
    expect(node.querySelector('[data-dialog="removal-notice"]')).not.toBeNull();
    act(() => node.querySelector<HTMLButtonElement>('[data-part="removal-close"]')?.click());
    expect(node.querySelector('[data-dialog="removal-notice"]')).toBeNull();
    act(() => root.unmount());
    node.remove();
  });

  it("shows nothing when there is no notice or the take fails", async () => {
    for (const take of [async () => ({ notice: false }), async () => { throw new Error("CSRF_VALIDATION_FAILED"); }]) {
      browserTake.mockReset().mockImplementation(take);
      const node = document.createElement("div");
      document.body.append(node);
      const root = createRoot(node);
      await act(async () => { root.render(<RemovalNoticeTake catalog={home} locale="en" countryHint="US" />); });
      expect(browserTake).toHaveBeenCalledTimes(1);
      expect(node.querySelector('[data-dialog="removal-notice"]')).toBeNull();
      act(() => root.unmount());
      node.remove();
    }
  });

  it("the home page leaves the take to the browser: no server take, and the taker on either tab, as a signed-in person lands on the public one", async () => {
    takeNotice.mockReset();
    const yours = await HomePage({ searchParams: Promise.resolve({ tab: "yours" }) });
    const publicTab = await HomePage({ searchParams: Promise.resolve({ tab: "public" }) });
    expect(findTaker(yours)?.props).toMatchObject({ locale: "en" });
    expect(findTaker(publicTab)?.props).toMatchObject({ locale: "en" });
    expect(takeNotice).not.toHaveBeenCalled();
  });

  // The redesign (25-gates CrisisHelp) changed the dialog's markup, so the old byte-for-byte hash went; what it guarded is
  // the order Design Document v2 (20b) set: the emergency line first, then the country, its helplines, the link to find
  // one elsewhere, the small print and the way back.
  it("keeps the crisis dialog's order after number extraction: the emergency line first", () => {
    const markup = renderToStaticMarkup(<CrisisSupportDialog catalog={home} locale="en" countryHint="US" onBack={() => {}} />);
    const parts = ['data-part="emergency"', 'data-part="country"', 'data-part="lines"', 'data-part="elsewhere"', 'data-part="fine"', 'data-part="back"'];
    let previous = -1;
    for (const part of parts) {
      const at = markup.indexOf(part);
      expect(at, part).toBeGreaterThan(previous);
      previous = at;
    }
  });
});
