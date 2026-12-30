// @vitest-environment jsdom
import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { V4PublicFlag } from "../../apps/ui/components/v4/V4PublicFlag.js";
import { V4PublicSessionProvider } from "../../apps/ui/components/v4/V4PublicSession.js";
import { V4PublicTopMenu } from "../../apps/ui/components/v4/V4PublicPage.js";
import { V4CopyLink } from "../../apps/ui/components/v4/V4PublicMark.js";
import { pressPublicFlag, type PublicFlagPorts } from "../../apps/api/src/public-flag.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => <a href={href} className={className}>{children as never}</a> }));
/**
 * Decision 35, the button: signed out it offers sign-in and the address; signed in, a bound report and one line back. Owner screen review (3 Nov):
 * the label is "Report a problem" (r2-14); a box left too short asks for a little more; focus goes into the form and back to the link; the line for a
 * refusal gives the addresses and the routes, and is true whatever stopped the report (the DSA notices, D5). Round two of the redesign (30 Nov,
 * PublicDebateReportSent; the design wins over public-f5): once sent, the dialog stays open and says so inside it, "Thank you." over its line, and the
 * check's answer takes that line's place; closed before the answer came, the answer lands in the quiet line by the link.
 */
const V4 = JSON.parse(readFileSync(resolve(process.cwd(), "apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const REF = "11111111-1111-4111-8111-111111111111";
let root: Root | undefined, host: HTMLDivElement | undefined;
afterEach(() => { act(() => root?.unmount()); host?.remove(); });
const toggle = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>("[data-public-report]")!;
const line = (): string => host!.querySelector("[data-public-flag-line]")!.textContent ?? "";
/** What the open dialog says once the report is sent: its title and its line, read as one. */
const sentBox = (): HTMLElement | null => host!.querySelector<HTMLElement>("[data-public-flag-sent]");
const said = (): string => [...(sentBox()?.querySelectorAll("p") ?? [])].map((one) => one.textContent).join(" ");
async function mount(signedIn: boolean, send = vi.fn(async () => ({ state: "NOT_FOUND" as const }))) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => { root!.render(<V4PublicFlag publicRef={REF} catalog={V4} locale="en" send={send as never} readSession={async () => { if (!signedIn) throw new Error("out"); }} />); });
  await act(async () => { toggle().click(); });
  return send;
}
function set(field: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
const goodFaith = (): HTMLInputElement => host!.querySelector<HTMLInputElement>("input[name=goodFaith]")!;
async function fill(where: string, claim: string, inGoodFaith = true) {
  await act(async () => {
    set(host!.querySelector<HTMLInputElement>("input[name=where]")!, where);
    set(host!.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!, claim);
    if (goodFaith().checked !== inGoodFaith) goodFaith().click();
  });
  await act(async () => { host!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

describe("the tab goes to Google for the sign-in and comes back", () => {
  it("the report that was being sent goes once more, with its words and its tick", async () => {
    window.history.replaceState(null, "", `/public/debate/${REF}`);
    await mount(true, vi.fn(() => new Promise(() => undefined)) as never);
    await fill("The first path", "It names a private person's home.");
    const send = vi.fn(async () => ({ state: "WITH_A_PERSON" as const }));
    const trip = await toGoogleAndBack({ purpose: "REQUEST", leave: async () => { act(() => root?.unmount()); host?.remove(); }, load: async () => {
      host = document.body.appendChild(document.createElement("div"));
      root = createRoot(host);
      await act(async () => { root!.render(<V4PublicFlag publicRef={REF} catalog={V4} locale="en" send={send as never} readSession={async () => undefined} />); });
      await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    } });
    expect([trip.left, trip.after]).toEqual([true, null]);
    expect(send.mock.calls).toEqual([[REF, { where: "The first path", claim: "It names a private person's home.", good_faith: true }]]);
    expect(said()).toBe(V4["v4.public.flag.WITH_A_PERSON"]);
  });
});

describe("Report a problem on a public page", () => {
  it("the link reads \"Report a problem\" (r2-14)", async () => {
    await mount(true);
    expect(toggle().textContent).toBe("Report a problem");
  });
  it("signed out: sign-in back to this page and the address; no form, and nothing is sent", async () => {
    const send = await mount(false);
    const signedOut = host!.querySelector("[data-public-flag-signed-out]")!;
    expect(signedOut.textContent).toContain("support@dezbatere.ro");
    expect(signedOut.querySelector("a")!.getAttribute("href")).toBe(`/login?next=${encodeURIComponent(`/public/debate/${REF}`)}`);
    expect(host!.querySelector("form")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    ["NOT_FOUND", "We have not acted on this report: it was stopped automatically, and no person has read it. If you think that is wrong, write to support@dezbatere.ro and a person will read it, or complain to office@dezbatere.ro within six months; you can also go to a certified out-of-court body or to court."],
    ["HIDDEN", "Thank you. An automatic check agreed with your report and hid this debate, with no person involved. A person will now review it."],
    ["WITH_A_PERSON", V4["v4.public.flag.WITH_A_PERSON"]]
  ] as const)("signed in, %s: its one line, word for word", async (state, words) => {
    const send = await mount(true, vi.fn(async () => ({ state })) as never);
    await fill("The first path", "It names a private person's home.");
    expect(send).toHaveBeenCalledWith(REF, { where: "The first path", claim: "It names a private person's home.", good_faith: true });
    expect(said()).toBe(words);
    expect(sentBox()!.getAttribute("role")).toBe("status");
    expect(line(), "said once, in the dialog").toBe("");
  });
  it("the good-faith box is required (DSA Art 16(2)(d)): left empty, a line under it asks for it, focus goes to it, and nothing is sent", async () => {
    const send = await mount(true);
    expect(goodFaith().required).toBe(true);
    expect(host!.querySelector(`label[for="${goodFaith().id}"]`)!.textContent).toBe("I believe in good faith that this report is accurate and complete.");
    await fill("Here", "A long enough claim.", false);
    expect(send).not.toHaveBeenCalled();
    expect([...host!.querySelectorAll("[data-public-flag-more]")].map((one) => one.textContent)).toEqual([V4["v4.public.flag.goodFaithMore"]]);
    expect(goodFaith().getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(goodFaith());
    await fill("Here", "A long enough claim.");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("focus goes into the form when it opens, and back to the link when it closes", async () => {
    await mount(true);
    expect(document.activeElement).toBe(host!.querySelector("input[name=where]"));
    await act(async () => { [...host!.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.flag.cancel"])!.click(); });
    expect(host!.querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });
  it("Send keeps the dialog open: the form gives way to the thank-you, focus is on it, and the check's answer takes its line's place", async () => {
    let answer: (value: { state: "WITH_A_PERSON" }) => void = () => undefined;
    const send = vi.fn(() => new Promise<{ state: "WITH_A_PERSON" }>((settle) => { answer = settle; }));
    await mount(true, send as never);
    await fill("The second path", "It names a private person's home.");
    expect(send).toHaveBeenCalledTimes(1);
    const dialog = host!.querySelector(".pd-flag")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.querySelector("form")).toBeNull();
    // The design (PublicDebateReportSent): no orange mark once it is sent, the done mark and "Thank you." over its line.
    expect(dialog.querySelector(".pd-flagH .tile")).toBeNull();
    expect(sentBox()!.closest(".pd-flag")).toBe(dialog);
    expect(sentBox()!.querySelector(".spot")).not.toBeNull();
    expect(sentBox()!.querySelector(".h-sec")!.textContent).toBe(V4["v4.public.flag.sentTitle"]);
    expect(said()).toBe(`${V4["v4.public.flag.sentTitle"]} ${V4["v4.public.flag.sentWait"]}`);
    expect(document.activeElement, "focus is on the statement, inside the dialog").toBe(sentBox());
    expect(line()).toBe("");
    await act(async () => { answer({ state: "WITH_A_PERSON" }); });
    expect(said()).toBe("Thank you. A person will read this.");
    expect(said()).toBe(V4["v4.public.flag.WITH_A_PERSON"]);
    expect(line()).toBe("");
    // Closing gives focus back to the link; the next press opens a fresh form.
    await act(async () => { host!.querySelector<HTMLButtonElement>(`.pd-flagH button[aria-label="${V4["v4.dig.close"]}"]`)!.click(); });
    expect(host!.querySelector(".pd-flag")).toBeNull();
    expect(document.activeElement).toBe(toggle());
    await act(async () => { toggle().click(); });
    expect(sentBox()).toBeNull();
    expect(host!.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!.value).toBe("");
  });
  it("closed before the check answers, the answer lands in the quiet line by the link", async () => {
    let answer: (value: { state: "HIDDEN" }) => void = () => undefined;
    const send = vi.fn(() => new Promise<{ state: "HIDDEN" }>((settle) => { answer = settle; }));
    await mount(true, send as never);
    await fill("The second path", "It names a private person's home.");
    await act(async () => { host!.querySelector<HTMLButtonElement>(`.pd-flagH button[aria-label="${V4["v4.dig.close"]}"]`)!.click(); });
    expect(document.activeElement).toBe(toggle());
    expect(line()).toBe("");
    await act(async () => { answer({ state: "HIDDEN" }); });
    expect(line()).toBe(V4["v4.public.flag.HIDDEN"]);
    expect(host!.querySelector(".pd-flag")).toBeNull();
  });
  it("spaces only, or a claim too short: a short line under that box asks for more, and nothing is sent", async () => {
    const send = await mount(true);
    await fill("   ", "A long enough claim.");
    expect(send).not.toHaveBeenCalled();
    expect(host!.querySelector("[data-public-flag-more]")!.textContent).toBe(V4["v4.public.flag.whereMore"]);
    expect(document.activeElement).toBe(host!.querySelector("input[name=where]"));
    await fill("Here", "short     ");
    expect(send).not.toHaveBeenCalled();
    const more = [...host!.querySelectorAll("[data-public-flag-more]")].map((one) => one.textContent);
    expect(more).toEqual([V4["v4.public.flag.claimMore"]]);
    expect(host!.querySelector("textarea[name=claim]")!.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(host!.querySelector("textarea[name=claim]"));
  });
  it("a failed send says so in the dialog, with the address, and keeps the words for another try", async () => {
    await mount(true, vi.fn(async () => { throw new Error("down"); }) as never);
    await fill("Here", "A long enough claim.");
    const failed = host!.querySelector("[data-public-flag-failed]")!;
    expect(failed.getAttribute("role")).toBe("alert");
    expect(failed.textContent).toContain("support@dezbatere.ro");
    expect(host!.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!.value).toBe("A long enough claim.");
    expect(document.activeElement, "focus on Send, for another try").toBe(host!.querySelector("form button[type=submit]"));
  });
  it("on the page, the one session read of the page decides: the flag reads no session of its own (public-f13)", async () => {
    const own = vi.fn(async () => undefined);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => {
      root!.render(<V4PublicSessionProvider readSession={async () => { throw new Error("out"); }}><V4PublicFlag publicRef={REF} catalog={V4} locale="en" readSession={own} /></V4PublicSessionProvider>);
    });
    await act(async () => { toggle().click(); });
    expect(own).not.toHaveBeenCalled();
    expect(host!.querySelector("[data-public-flag-signed-out]")).not.toBeNull();
  });
});

/*
 * public-f4 (owner screen review, 3 Nov): the link sits in the page's top bar (on a phone, in the bar's menu) and at the foot of each path, where the
 * form already names the path; the form opens as a small window on a computer and as a sheet from the bottom on a phone, never as loose lines.
 */
/*
 * Gap 4 of the DSA notices (Art 16(5)-(6)): what the reporter reads must be true whatever stopped the report. The server answers every refusal with
 * one state, so nothing about the limits leaks; each case below goes through the real press, and the line it ends on says that no person has read
 * the report and gives the routes, and never that a person will read it or that a check ran.
 */
describe("Report a problem: the reporter's line is true in each case (DSA Art 16(5)-(6))", () => {
  const debate = { question: "Should fares be free?" } as never;
  const judge = (verdict: string) => () => ({ providerRef: "provider-a", modelId: "model-a", complete: async () => ({
    text: JSON.stringify(verdict === "AGREE" ? { verdict, reason: "PERSONAL", quote: "Should fares be free?" } : { verdict, reason: null, quote: null }), usage: null }) }) as never;
  const ports = (opened: string, settled: string | null, verdict = "NOT_FOUND"): PublicFlagPorts => ({
    repository: { readTarget: async () => (opened === "NOT_PUBLIC" ? null : "22222222-2222-4222-8222-222222222222"), open: async () => opened as never },
    settlement: { settle: async () => settled as never },
    judge: judge(verdict), seal: async () => ({}) as never, readPublicDebate: async () => debate, limits: {} as never
  });
  const shared = "We have not acted on this report: it was stopped automatically, and no person has read it. If you think that is wrong, write to support@dezbatere.ro and a person will read it, or complain to office@dezbatere.ro within six months; you can also go to a certified out-of-court body or to court.";
  it.each([
    ["LIMITED (over the limit: nothing is stored, no check ran)", ports("LIMITED", null), shared],
    ["NOT_PUBLIC (a guessed or private debate)", ports("NOT_PUBLIC", null), shared],
    ["the check's NOT_FOUND", ports("CHECK", "NOT_FOUND"), shared],
    ["HIDDEN (the check agreed; no person was involved)", ports("CHECK", "HIDDEN", "AGREE"), "Thank you. An automatic check agreed with your report and hid this debate, with no person involved. A person will now review it."]
  ])("%s", async (_case, given, words) => {
    const send = vi.fn(async (publicRef: string, body: { where: string; claim: string }) => ({
      state: await pressPublicFlag({ ownerRef: "33333333-3333-4333-8333-333333333333", publicationRef: publicRef, flagId: "44444444-4444-4444-8444-444444444444", ...body }, given) }));
    await mount(true, send as never);
    await fill("The question", "It names a private person in its words.");
    expect(said()).toBe(words);
    expect(said()).not.toMatch(/limit|report again/iu);
    if (words === shared) expect(said()).not.toMatch(/thank you|a person will read this|didn't find/iu);
  });
});

describe("Report a problem: the sent dialog's two parts are the reviewed sentence, in every language", () => {
  const root = resolve(process.cwd(), "apps/ui/messages");
  const languages = readdirSync(root).filter((name) => statSync(resolve(root, name)).isDirectory());
  it.each(languages)("%s", (language) => {
    const words = JSON.parse(readFileSync(resolve(root, language, "v4.json"), "utf8")) as Record<string, string>;
    for (const state of ["WITH_A_PERSON", "HIDDEN"] as const) {
      const whole = words[`v4.public.flag.${state}`]!;
      const title = words["v4.public.flag.sentTitle"]!, text = words[`v4.public.flag.${state}.text`]!;
      expect(whole.startsWith(title), `${state}: starts with the title`).toBe(true);
      expect(whole.slice(title.length).trim(), `${state}: the rest is its line`).toBe(text);
    }
    expect(words["v4.public.flag.sentWait"]!.length).toBeGreaterThan(0);
  });
});

describe("Report a problem: where it sits and how its form opens (public-f4)", () => {
  // The redesign (18-public-help.js, PublicDebateReport): the form is the design's dialog on its cover (app.css .scrim/.dlg),
  // held to the screen by the page's own rules (18-public-help.css).
  const css = readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/18-public-help.css"), "utf8");
  it("at the foot of a path, the form already names that path, and the person can still change it", async () => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    const send = vi.fn(async () => ({ state: "WITH_A_PERSON" as const }));
    await act(async () => { root!.render(<V4PublicFlag publicRef={REF} catalog={V4} locale="en" where="Better service first" placement="foot" send={send as never} readSession={async () => undefined} />); });
    expect(host.querySelector("[data-public-flag]")!.getAttribute("data-placement")).toBe("foot");
    await act(async () => { toggle().click(); });
    const where = host.querySelector<HTMLInputElement>("input[name=where]")!;
    expect(where.value).toBe("Better service first");
    expect(toggle().getAttribute("aria-controls")).toBe(host.querySelector(".pd-flag")!.id);
    await act(async () => { set(host!.querySelector<HTMLTextAreaElement>("textarea[name=claim]")!, "It names a private person's home."); goodFaith().click(); });
    await act(async () => { host!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(send).toHaveBeenCalledWith(REF, { where: "Better service first", claim: "It names a private person's home.", good_faith: true });
    // After sending (the dialog says so, and is closed), the next report on this path starts from the path's name again.
    expect(said()).toBe(V4["v4.public.flag.WITH_A_PERSON"]);
    await act(async () => { toggle().click(); });
    await act(async () => { toggle().click(); });
    expect(host.querySelector<HTMLInputElement>("input[name=where]")!.value).toBe("Better service first");
  });

  it("the form is the design's dialog on a cover fixed to the screen, styled, never loose lines", async () => {
    await mount(true);
    const panel = host!.querySelector(".pd-flag")!;
    // ACCESS-12: a dialog, named, with the page behind covered (its own test is below).
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.classList.contains("dlg")).toBe(true);
    expect(panel.closest(".scrim.pd-scrim")).not.toBeNull();
    expect(panel.querySelector("form[data-public-flag-form]")).not.toBeNull();
    expect(panel.querySelectorAll(".field .input, .field .textarea")).toHaveLength(2);
    expect(css).toMatch(/\.pd-scrim,\.cn-scrim\{position:fixed;z-index:60;overflow-y:auto\}/u);
    // Nothing moves: the cover and the dialog appear at once.
    const own = [...css.matchAll(/[^{}]*\.pd-(?:flag|scrim)[A-Za-z]*[^{}]*\{[^}]*\}/gu)].map((rule) => rule[0]).join("\n");
    expect(own.length).toBeGreaterThan(0);
    expect(own).not.toMatch(/animation|transition/u);
  });

  it("in the top bar, a phone folds the link into the bar's menu; Escape closes an open form first, then the menu", async () => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => {
      root!.render(<V4PublicTopMenu catalog={V4}><V4PublicFlag publicRef={REF} catalog={V4} locale="en" placement="top" readSession={async () => undefined} /></V4PublicTopMenu>);
    });
    const menu = host.querySelector("[data-public-top-menu]")!;
    const button = menu.querySelector<HTMLButtonElement>(".v4PubTopMenuButton")!;
    expect(button.textContent).toContain(V4["v4.public.menu"]);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(menu.querySelector(`#${CSS.escape(button.getAttribute("aria-controls")!)}`)!.contains(toggle())).toBe(true);
    await act(async () => { button.click(); });
    expect(menu.getAttribute("data-open")).toBe("true");
    await act(async () => { toggle().click(); });
    const field = host.querySelector<HTMLInputElement>("input[name=where]")!;
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(host.querySelector("form")).toBeNull();
    expect(menu.getAttribute("data-open")).toBe("true");
    expect(document.activeElement).toBe(toggle());
    await act(async () => { toggle().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(menu.getAttribute("data-open")).toBe("false");
    expect(document.activeElement).toBe(button);
  });

  describe("ACCESS-12 (the wave-2 checks): the form is a dialog, in the top bar's menu and at the foot of a question", () => {
    const cases = [
      ["top", (flag: React.ReactElement) => <V4PublicTopMenu catalog={V4}>{flag}</V4PublicTopMenu>],
      ["foot", (flag: React.ReactElement) => <div className="v4PubFoot">{flag}</div>]
    ] as const;
    async function open(placement: "top" | "foot"): Promise<HTMLElement> {
      host = document.body.appendChild(document.createElement("div"));
      root = createRoot(host);
      const wrap = cases.find(([name]) => name === placement)![1];
      await act(async () => {
        root!.render(<>
          <button type="button" data-before="">Before</button>
          {wrap(<V4PublicFlag publicRef={REF} catalog={V4} locale="en" placement={placement} where="The first path" readSession={async () => undefined} />)}
          <button type="button" data-after="">After</button>
        </>);
      });
      const menuButton = host.querySelector<HTMLButtonElement>(".v4PubTopMenuButton");
      if (menuButton !== null) await act(async () => { menuButton.click(); });
      toggle().focus();
      await act(async () => { toggle().click(); });
      await act(async () => { for (let turn = 0; turn < 4; turn += 1) await Promise.resolve(); });
      return host.querySelector<HTMLElement>(".pd-flag")!;
    }
    const tab = async (shift = false): Promise<void> => {
      await act(async () => {
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: shift, bubbles: true, cancelable: true }));
      });
    };

    for (const [placement] of cases) {
      it(`${placement}: named, modal, focus inside; Tab and Shift+Tab wrap; the page behind is hidden from screen readers`, async () => {
        const panel = await open(placement);
        expect(panel.getAttribute("role")).toBe("dialog");
        expect(panel.getAttribute("aria-modal")).toBe("true");
        expect(panel.getAttribute("aria-label")).toBe(V4["v4.public.report"]);
        const where = panel.querySelector<HTMLInputElement>("input[name=where]")!;
        expect(document.activeElement).toBe(where);
        // The page behind is hidden from screen readers while it is open.
        expect(host!.querySelector("[data-before]")!.getAttribute("aria-hidden")).toBe("true");
        expect(host!.querySelector("[data-after]")!.getAttribute("aria-hidden")).toBe("true");
        // Tab past Cancel comes back to the dialog's first control (the redesign: its Close in the head, before the first box);
        // Shift+Tab from it goes to Cancel: focus never leaves the form.
        const cancel = [...panel.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.flag.cancel"])!;
        const first = panel.querySelector<HTMLButtonElement>(".pd-flagH button")!;
        expect(first.getAttribute("aria-label")).toBe(V4["v4.dig.close"]);
        cancel.focus();
        await tab();
        expect(document.activeElement).toBe(first);
        await tab(true);
        expect(document.activeElement).toBe(cancel);
        expect(panel.contains(document.activeElement)).toBe(true);
      });

      it(`${placement}: Escape, Cancel or a click on the cover beside it closes it and gives focus back to the link; the page comes back`, async () => {
        let panel = await open(placement);
        await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
        expect(host!.querySelector(".pd-flag")).toBeNull();
        expect(document.activeElement).toBe(toggle());
        expect(toggle().getAttribute("aria-expanded")).toBe("false");
        expect(host!.querySelector("[data-before]")!.hasAttribute("aria-hidden")).toBe(false);
        // A click on the cover beside it (the page behind cannot be pressed while it is open).
        toggle().focus();
        await act(async () => { toggle().click(); });
        panel = host!.querySelector<HTMLElement>(".pd-flag")!;
        expect(panel).not.toBeNull();
        const scrim = host!.querySelector<HTMLElement>("[data-public-flag-scrim]")!;
        await act(async () => { scrim.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); scrim.click(); });
        expect(host!.querySelector(".pd-flag")).toBeNull();
        expect(document.activeElement).toBe(toggle());
        // In the top bar's menu the cover is inside the menu, so the menu stays open with focus on the link.
        const menu = host!.querySelector("[data-public-top-menu]");
        if (menu !== null) expect(menu.getAttribute("data-open")).toBe("true");
      });
    }

    it("the second browser check: a press on the cover keeps focus in the form until the click, and focus going to the page's <main> keeps the menu open", async () => {
      await open("top");
      const scrim = host!.querySelector<HTMLElement>("[data-public-flag-scrim]")!;
      const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      await act(async () => { scrim.dispatchEvent(press); });
      expect(press.defaultPrevented).toBe(true);
      const menu = host!.querySelector<HTMLElement>("[data-public-top-menu]")!;
      await act(async () => { scrim.click(); });
      expect(document.activeElement).toBe(toggle());
      // A click on plain text gives focus to the page's <main> (it can take focus for the skip link), which holds the menu.
      const main = host!;
      main.tabIndex = -1;
      await act(async () => { main.focus(); });
      expect(menu.getAttribute("data-open")).toBe("true");
    });

  });

  it("ACCESS-12 (the wave-2 checks): the bar's menu also closes on a click outside it and when focus moves out of it", async () => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      await act(async () => {
        root!.render(<V4PublicTopMenu catalog={V4}><V4PublicFlag publicRef={REF} catalog={V4} locale="en" placement="top" readSession={async () => undefined} /></V4PublicTopMenu>);
      });
      const menu = host.querySelector("[data-public-top-menu]")!;
      const button = menu.querySelector<HTMLButtonElement>(".v4PubTopMenuButton")!;
      await act(async () => { button.click(); });
      expect(menu.getAttribute("data-open")).toBe("true");
      // A click inside keeps it open; one outside closes it.
      await act(async () => { toggle().dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
      expect(menu.getAttribute("data-open")).toBe("true");
      await act(async () => { outside.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
      expect(menu.getAttribute("data-open")).toBe("false");
      // Focus moving out of it closes it too.
      await act(async () => { button.click(); });
      button.focus();
      await act(async () => { outside.focus(); });
      expect(menu.getAttribute("data-open")).toBe("false");
    } finally {
      outside.remove();
    }
  });
});

/*
 * RC-1 and RC-2 (the checks of the last fixes, 4 Nov): a small box that opens from a control in the public page's top bar
 * stays on screen wherever the header has put that control. The phone's menu: the Menu button sits at the start of the
 * bar's second row at about 467 px and below, but beside the brand, near the end side, from about 468 to 767 px (landscape
 * phones, small tablets), where a box held to its start edge ran about 60 px off the screen. The computer bar's "Link
 * copied." line also says "We couldn't copy the link…" (57 characters), which ran past the window's edge on one line.
 * The page measures which half of the window the control sits in and holds the box to the edge that opens it toward
 * the room (lib/v4/useOpenSide.ts), in both reading directions.
 */
describe("RC-1 / RC-2: the top bar's menu and Copy link's line open toward the room, at every width and in both directions", () => {
  // The redesign: the page's head lays out its own actions (18-public-help.css); the menu's own look went with public-lane.css.
  const css = readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/18-public-help.css"), "utf8");
  const innerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth")!;
  afterEach(() => { Object.defineProperty(window, "innerWidth", innerWidth); });
  const rect = (left: number, width: number): DOMRect =>
    ({ left, right: left + width, width, top: 70, bottom: 114, height: 44, x: left, y: 70, toJSON: () => ({}) }) as DOMRect;
  /** A window `width` wide, laid out in `dir`. */
  function windowOf(width: number, dir: "ltr" | "rtl"): HTMLDivElement {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    host = document.body.appendChild(document.createElement("div"));
    host.setAttribute("dir", dir);
    root = createRoot(host);
    return host;
  }

  it.each([
    // [window width, the Menu button's left edge, direction, the edge the open box is held to]
    // Two rows (about 467 px and below): Menu starts the second row, so the box opens toward the end side.
    [375, 16, "ltr", "start"],
    [430, 16, "ltr", "start"],
    [375, 275, "rtl", "start"],
    // One row (about 468 to 767 px): Menu sits near the end side, so the box opens toward the start side (it ran ~60 px off).
    [600, 440, "ltr", "end"],
    [767, 607, "ltr", "end"],
    [600, 76, "rtl", "end"],
    [767, 76, "rtl", "end"]
  ] as const)("%i px, Menu at x %i (%s): the box is held to the button's %s edge", async (width, left, dir, side) => {
    windowOf(width, dir);
    await act(async () => { root!.render(<V4PublicTopMenu catalog={V4}><span>Copy link</span></V4PublicTopMenu>); });
    const menu = host!.querySelector<HTMLElement>("[data-public-top-menu]")!;
    const button = menu.querySelector<HTMLButtonElement>(".v4PubTopMenuButton")!;
    button.getBoundingClientRect = () => rect(left, 84);
    await act(async () => { button.click(); });
    expect(menu.getAttribute("data-open")).toBe("true");
    expect(menu.getAttribute("data-side")).toBe(side);
  });

  it("a window that changes size while the menu is open (a phone turned) is measured again", async () => {
    windowOf(375, "ltr");
    await act(async () => { root!.render(<V4PublicTopMenu catalog={V4}><span>Copy link</span></V4PublicTopMenu>); });
    const menu = host!.querySelector<HTMLElement>("[data-public-top-menu]")!;
    const button = menu.querySelector<HTMLButtonElement>(".v4PubTopMenuButton")!;
    button.getBoundingClientRect = () => rect(16, 84);
    await act(async () => { button.click(); });
    expect(menu.getAttribute("data-side")).toBe("start");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 667 });
    button.getBoundingClientRect = () => rect(507, 84);
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    expect(menu.getAttribute("data-side")).toBe("end");
  });

  it.each([
    // [window width, Copy link's left edge, direction, the edge its line is held to]
    [1280, 982, "ltr", "end"],
    [768, 460, "ltr", "end"],
    [1280, 228, "rtl", "end"],
    // The header wrapped (the flag's thank-you line beside its link on a narrow computer): Copy link starts the second row.
    [800, 32, "ltr", "start"],
    [800, 698, "rtl", "start"]
  ] as const)("Copy link's line at %i px, the link at x %i (%s): held to the link's %s edge", async (width, left, dir, side) => {
    windowOf(width, dir);
    const writeText = vi.fn(async () => { throw new Error("denied"); });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await act(async () => { root!.render(<span className="v4PubCopyLink"><V4CopyLink href={`/public/debate/${REF}`} catalog={V4} /></span>); });
    const link = host!.querySelector<HTMLButtonElement>("[data-public-copy-link]")!;
    link.getBoundingClientRect = () => rect(left, 70);
    await act(async () => { link.click(); });
    await act(async () => { for (let turn = 0; turn < 4; turn += 1) await Promise.resolve(); });
    const said = host!.querySelector<HTMLElement>(".v4PublicMarkCopied")!;
    expect(said.textContent).toBe(V4["v4.publicMark.copyFailed"]);
    expect(said.getAttribute("data-side")).toBe(side);
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("on a computer the line sits under the link and wraps within the window: never one long line past its edge", () => {
    // The redesign: the line takes a row of its own under the head's actions and wraps there; empty, it takes no room.
    expect(css).toMatch(/\.pd-acts > \.pd-copied,[^{]*\{flex-basis:100%;order:3\}/u);
    expect(css).toMatch(/\.pd-copied:empty\{display:none\}/u);
    const rules = [...css.matchAll(/[^{}]*\.pd-copied[^{}]*\{[^}]*\}/gu)].map((rule) => rule[0]).join("\n");
    expect(rules).not.toMatch(/nowrap/u);
  });
});

/**
 * The owner's pick (29 Dec 2026, design D "Key"): "Report a problem" is a real button in both places, not bold words (under the answer) or
 * one underlined line (at the foot of a question): a rose Key with a flag, 44px high, that travels down when pressed and stays down while
 * its form is open. The owner's caveat: the link mark in "Copy link" tilts the same way as the flag.
 */
describe("Report a problem is the rose Key button with a flag, in both places (design D)", () => {
  const css = readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/18-public-help.css"), "utf8");
  const app = readFileSync(resolve(process.cwd(), "apps/ui/app/design/app.css"), "utf8");
  const ruleOf = (selector: string): string => {
    const at = css.indexOf(`${selector}{`);
    expect(at, selector).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("}", at) + 1);
  };

  it.each(["top", "foot"] as const)("%s: the same button, a flag before its words, and its words unchanged", async (placement) => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => { root!.render(<V4PublicFlag publicRef={REF} catalog={V4} locale="en" placement={placement} readSession={async () => undefined} />); });
    const button = toggle();
    expect(button.tagName).toBe("BUTTON");
    expect([...button.classList].sort()).toEqual(["btn", "pd-rep", "sm"]);
    expect(button.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(button.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(button.textContent).toBe(V4["v4.public.report"]);
    // It says whether its form is open: the look that stays down hangs on this.
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { button.click(); });
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
  });

  it("the rose is its own colour, in the light and in both dark blocks, and the rule for it is written down", () => {
    expect(app).toMatch(/--bad:#B42318; --bad-bg:#FBEAE7; --report:#A61E3A;/u);
    expect(app.match(/--bad:#FF9C8F; --bad-bg:#3A2422; --report:#FF8FA0;/gu)).toHaveLength(2);
    expect(app).toMatch(/Rose \(--report\) marks "Report a problem" on a public page, and nothing else/u);
    // Never the error red and never the orange of the question button.
    const own = [...css.matchAll(/[^{}]*\.pd-rep[^{}]*\{[^}]*\}/gu)].map((rule) => rule[0].slice(rule[0].lastIndexOf("*/") + 2)).join("\n");
    expect(own).not.toMatch(/--bad|--cta|--con/u);
  });

  it("a Key: 44px at least, 14px corners, on a darker edge; pressed or with its form open it travels down onto the edge", () => {
    const rest = ruleOf(".btn.pd-rep");
    expect(rest).toMatch(/min-height:44px/u);
    expect(rest).toMatch(/border-radius:14px/u);
    expect(rest).toMatch(/color:var\(--report\)/u);
    expect(rest).toMatch(/box-shadow:0 4px 0 var\(--pd-rep-edge\)/u);
    // Long words (Ukrainian, Lithuanian) wrap inside it on a narrow phone instead of running past the panel.
    expect(rest).toMatch(/max-width:100%/u);
    expect(rest).toMatch(/white-space:normal/u);
    expect(css).toMatch(/\.btn\.pd-rep:active,\.btn\.pd-rep\[aria-expanded="true"\]\{transform:translateY\(3px\);box-shadow:0 1px 0 var\(--pd-rep-edge\)/u);
    expect(ruleOf(".btn.pd-rep:focus-visible")).toMatch(/border-radius:14px/u);
    // "Copy link" beside it is as high.
    expect(ruleOf(".pd-acts .btn.sm")).toBe(".pd-acts .btn.sm{height:44px}");
  });

  it("the flag and Copy link's link mark tilt the same way, under the pointer and under a press", () => {
    expect(css).toMatch(/\.btn\.pd-rep:hover svg,\.pd-acts \.btn\.out:hover svg\{transform:rotate\(-12deg\)\}/u);
    expect(css).toMatch(/\.btn\.pd-rep:active svg,\.pd-acts \.btn\.out:active svg\{transform:rotate\(-12deg\)\}/u);
    // Read right to left the flag flies the other way, tilted or not.
    expect(css).toMatch(/\[dir="rtl"\] \.btn\.pd-rep svg\{transform:scaleX\(-1\)\}/u);
    expect(css).toMatch(/\[dir="rtl"\] \.btn\.pd-rep:hover svg\{transform:scaleX\(-1\) rotate\(-12deg\)\}/u);
  });

  it("for people who asked for less motion nothing travels or tilts", () => {
    const still = css.slice(css.lastIndexOf("@media (prefers-reduced-motion:reduce){"));
    for (const part of [".btn.pd-rep:hover", ".btn.pd-rep:active", '.btn.pd-rep[aria-expanded="true"]', ".btn.pd-rep:hover svg", ".pd-acts .btn.out:hover svg", ".pd-acts .btn.out:active svg"]) {
      expect(still, part).toContain(part);
    }
    expect(still).toMatch(/\{transform:none\}/u);
  });
});
