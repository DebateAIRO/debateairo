// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(value:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SERVED_REGION_COUNTRIES, SERVED_US_STATES, regionFlag } from "@debateai/kernel";
import { ContractHttpError } from "@debateai/contract";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { pickRegion } from "../support/signupRegion.js";
import english from "../../apps/ui/messages/en/auth.json";
import romanian from "../../apps/ui/messages/ro/auth.json";
import "./legal-texts-loaded.js";

/**
 * Locked: natively disabled, or aria-disabled — a locked control that stays in the Tab order so a
 * screen reader can reach it and hear why it is locked. Either way it must not act.
 */
const isLocked = (control: HTMLButtonElement | HTMLSelectElement): boolean =>
  control.disabled || control.getAttribute("aria-disabled") === "true";

let root: Root;
let host: HTMLDivElement;
const query = <T extends Element>(selector: string): T => {
  const match = host.querySelector<T>(selector);
  expect(match, `missing ${selector}`).not.toBeNull();
  return match!;
};
const all = <T extends Element>(selector: string): T[] => Array.from(host.querySelectorAll<T>(selector));

async function click(selector: string): Promise<void> {
  await act(async () => query<HTMLElement>(selector).click());
}
async function key(selector: string, value: string): Promise<void> {
  await act(async () => query<HTMLElement>(selector).dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })));
}
async function insidePress(selector: string): Promise<void> {
  const target = query<HTMLElement>(selector);
  await act(async () => target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })));
  await act(async () => (document.activeElement as HTMLElement | null)?.blur());
  await act(async () => {
    target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
async function mountRegion(locale = "en"): Promise<void> {
  const specifier = "../../apps/ui/components/" + "RegionField.js";
  const { RegionField, EMPTY_REGION_PICK } = await import(/* @vite-ignore */ specifier);
  function Controlled() {
    const [value, onChange] = useState(EMPTY_REGION_PICK);
    return <RegionField catalog={locale === "ro" ? romanian : english} locale={locale} value={value} onChange={onChange} disabled={false} />;
  }
  await act(async () => root.render(<Controlled />));
}
const checkAge = vi.fn();
const register = vi.fn();
async function mountFlow(key = "initial"): Promise<void> {
  checkAge.mockReset().mockResolvedValue({ outcome: "allowed" });
  register.mockReset().mockResolvedValue({ message: "Registration sent", retry_after_seconds:60 });
  await act(async () => root.render(<SignUpFlow key={key} catalog={english} turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ checkAge, register }} />));
}
async function fillFlow(): Promise<void> {
  for (const [name, value] of [["dob-d", "01"], ["dob-m", "01"], ["dob-y", "1990"]] as const) {
    const input = query<HTMLInputElement>(`input[name="${name}"]`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  for (const [name, value] of [["email", "person@example.test"], ["phone", "+40722123456"], ["password", "Passw0rd!"]] as const) {
    query<HTMLInputElement>(`input[name="${name}"]`).value = value;
  }
  for (const name of ["privacy-accepted", "terms-accepted"]) query<HTMLInputElement>(`input[name="${name}"]`).checked = true;
}
async function submitFlow(): Promise<void> {
  await act(async () => { query<HTMLFormElement>('form[data-form="signup"]').dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}
async function pick(code: string): Promise<void> {
  await click("#signup-region-trigger");
  await click(`.regionCountry[data-code="${code}"]`);
}
/** Types into the open picker's search as a person would (React reads the native value setter and an input event). */
async function typeSearch(text: string): Promise<void> {
  const input = query<HTMLInputElement>("#signup-region-search");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("RegionField artboard states", () => {
  it("E1 places one region field between password and date of birth", async () => {
    await mountFlow();
    const form = query<HTMLFormElement>('form[data-form="signup"]');
    const confirmation = query("#signup-password");
    const region = query("#signup-region-trigger");
    // 2026-11-28 redesign: the date of birth is the design's fieldset (.au-dob, its first box named dob-…).
    const date = query('input[name^="dob-"]');
    expect(form.querySelectorAll(".regionField")).toHaveLength(1);
    expect(confirmation.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("E2 renders a labelled empty trigger without picked-only content", async () => {
    await mountRegion();
    expect(query<HTMLLabelElement>('label[for="signup-region-trigger"]').textContent).toBe("Country");
    const trigger = query<HTMLButtonElement>("#signup-region-trigger");
    expect(trigger.type).toBe("button");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.textContent).toContain("Select your country");
    // 2026-11-28 redesign: the design draws the chevron as its icon beside the trigger (.selWrap), not a ▾ glyph.
    expect(trigger.closest(".selWrap")?.querySelector(":scope > svg")).not.toBeNull();
    for (const selector of [".regionFlag", ".regionPath", ".regionPopover", "#signup-region-state"]) expect(host.querySelector(selector)).toBeNull();
  });

  it("E3 opens a search the caret starts in, over one list of every country", async () => {
    await mountRegion();
    query<HTMLButtonElement>("#signup-region-trigger").focus();
    await click("#signup-region-trigger");
    expect(query("#signup-region-trigger").getAttribute("aria-expanded")).toBe("true");
    expect(query("#signup-region-trigger").getAttribute("aria-controls")).toBe("signup-region-popover");
    const search = query<HTMLInputElement>("#signup-region-search");
    expect(document.activeElement).toBe(search);
    expect(search.getAttribute("role")).toBe("combobox");
    expect(search.getAttribute("aria-controls")).toBe("signup-region-list");
    expect(search.getAttribute("aria-label")).toBe("Search countries");
    expect(search.placeholder).toBe("Type a country");
    // No continents any more: one list of the countries we serve, alphabetical.
    expect(host.querySelector(".regionContinent")).toBeNull();
    const cells = all<HTMLElement>(".regionCountry");
    expect(cells).toHaveLength(SERVED_REGION_COUNTRIES.length);
    const names = cells.map((cell) => cell.querySelector(".regionCellName")!.textContent!);
    expect(names).toEqual([...names].sort(new Intl.Collator("en").compare));
    for (const cell of cells) expect(cell.querySelector(".regionCellFlag")?.textContent).toBe(regionFlag(cell.dataset.code!));
    // Countries we do not serve are not offered.
    for (const code of ["GB", "CH", "LI", "UA", "RS", "BR", "TW"]) expect(host.querySelector(`.regionCountry[data-code="${code}"]`)).toBeNull();
  });

  it("E4 narrows the list as the person types, by name, code, English alias or a word inside the name", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    const codes = () => all<HTMLElement>(".regionCountry").map((cell) => cell.dataset.code);
    await typeSearch("rom");
    expect(codes()).toEqual(["RO"]);
    await typeSearch("ROMÂ");
    expect(codes(), "case and accents never matter").toEqual(["RO"]);
    await typeSearch("usa");
    expect(codes()[0], "a common English name").toBe("US");
    await typeSearch("uk");
    expect(codes(), "a country we do not serve is never found").not.toContain("GB");
    await typeSearch("de");
    expect(codes()[0], "the whole code first").toBe("DE");
    await typeSearch("zeal");
    expect(codes(), "a word inside the name").toEqual(["NZ"]);
    await typeSearch("zzzz");
    expect(codes()).toEqual([]);
    expect(query(".regionEmpty").textContent).toBe("No country matches that.");
    expect(query<HTMLElement>(".regionList").hidden).toBe(true);
    await typeSearch("");
    expect(codes()).toHaveLength(SERVED_REGION_COUNTRIES.length);
    expect(host.querySelector(".regionEmpty")).toBeNull();
  });

  it("E5 shows a picked Romanian flag, name and continent path", async () => {
    await mountRegion();
    await pick("RO");
    expect(query("#signup-region-trigger").getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector(".regionPopover")).toBeNull();
    expect(query(".regionFlag").textContent).toBe("🇷🇴");
    expect(query(".regionName").textContent).toBe("Romania");
    // 2026-11-28 redesign: the words carry no middle dot (BUILD.md), so the path is "continent, code".
    expect(query(".regionPath").textContent).toBe("Europe, RO");
  });

  it("tells a screen reader what is picked: the label names the trigger, the pick describes it (a11y 2026-10-17)", async () => {
    await mountRegion();
    const description = (): string =>
      (query("#signup-region-trigger").getAttribute("aria-describedby") ?? "").split(" ").map((id) => host.querySelector(`#${id}`)?.textContent ?? "").join(" ");
    expect(description()).toBe("Select your country");
    await pick("RO");
    expect(description()).toBe("Romania");
  });

  it("E6 reopens with an empty search, the picked country active and the only one marked", async () => {
    await mountRegion();
    await pick("RO");
    await click("#signup-region-trigger");
    expect(query<HTMLInputElement>("#signup-region-search").value).toBe("");
    expect(query('.regionCountry[data-code="RO"]').getAttribute("data-picked")).toBe("true");
    expect(query('.regionCountry[data-code="RO"]').getAttribute("aria-selected")).toBe("true");
    expect(all<HTMLElement>('.regionCountry[data-picked="false"]')).toHaveLength(SERVED_REGION_COUNTRIES.length - 1);
    expect(query("#signup-region-search").getAttribute("aria-activedescendant")).toBe("signup-region-option-RO");
  });

  it("E7 closes by trigger, Escape and outside press while keeping the pick", async () => {
    await mountRegion();
    await pick("RO");
    await click("#signup-region-trigger");
    await click("#signup-region-trigger");
    expect(host.querySelector(".regionPopover")).toBeNull();
    await click("#signup-region-trigger");
    await key(".regionPopover", "Escape");
    expect(host.querySelector(".regionPopover")).toBeNull();
    expect(document.activeElement).toBe(query("#signup-region-trigger"));
    await click("#signup-region-trigger");
    await act(async () => query(".regionPopover").dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(host.querySelector(".regionPopover")).not.toBeNull();
    await act(async () => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(host.querySelector(".regionPopover")).toBeNull();
    expect(query(".regionName").textContent).toBe("Romania");
  });

  it("P4 keeps the picked country while a search is typed and then abandoned", async () => {
    await mountRegion();
    await pick("RO");
    await click("#signup-region-trigger");
    await typeSearch("ger");
    await click("#signup-region-trigger");
    expect(query(".regionName").textContent).toBe("Romania");
    expect(query(".regionPath").textContent).toBe("Europe, RO");
  });

  it("P6 closes on Escape even when focus has left a pointer-opened popover", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector(".regionPopover")).toBeNull();
  });

  it("Q1 keeps the list open when an inside press on the padding or the list moves focus to body", async () => {
    await mountRegion();
    query<HTMLButtonElement>("#signup-region-trigger").focus();
    await click("#signup-region-trigger");
    await insidePress(".regionPopover");
    expect(host.querySelector(".regionPopover"), "inside padding press").not.toBeNull();
    await insidePress(".regionList");
    expect(host.querySelector(".regionPopover"), "inside list press").not.toBeNull();
  });

  it("Q3 the search is the popover's one Tab stop: Tab or Shift+Tab from it closes the list", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    expect(all<HTMLButtonElement>(".regionCountry").every((cell) => cell.tabIndex === -1)).toBe(true);
    await key("#signup-region-search", "Tab");
    expect(host.querySelector(".regionPopover")).toBeNull();
    await click("#signup-region-trigger");
    await act(async () => query("#signup-region-search").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })));
    expect(host.querySelector(".regionPopover")).toBeNull();
  });

  it("Q4 closes on Shift+Tab from the trigger", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    await act(async () => query("#signup-region-trigger").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })));
    expect(host.querySelector(".regionPopover")).toBeNull();
  });

  it("E8 a country is a button: a pointer press keeps the caret in the search, a click picks it", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    const country = query<HTMLButtonElement>('.regionCountry[data-code="RO"]');
    expect(country.type).toBe("button");
    expect(isLocked(country)).toBe(false);
    let allowed = true;
    await act(async () => { allowed = country.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); });
    expect(allowed, "the press does not take focus from the search").toBe(false);
    await act(async () => country.click());
    expect(query(".regionName").textContent).toBe("Romania");
    expect(document.activeElement).toBe(query("#signup-region-trigger"));
  });

  it("E9 gates the served US states (not Tennessee or Mississippi), clears after leaving the US and retains on re-pick", async () => {
    await mountRegion();
    await pick("US");
    expect(query<HTMLLabelElement>('label[for="signup-region-state"]').textContent).toBe("State");
    const select = query<HTMLSelectElement>("#signup-region-state");
    expect(Array.from(select.options, (option) => option.value)).toEqual(["", ...SERVED_US_STATES.map((state) => state.code)]);
    for (const closed of ["TN", "MS"]) expect(Array.from(select.options, (option) => option.value)).not.toContain(closed);
    expect(Array.from(select.options, (option) => option.textContent)).toEqual(["Select a state", ...SERVED_US_STATES.map((state) => state.name)]);
    expect(select.dataset.state).toBe("bad");
    // 2026-11-28 redesign: the design marks the line with its icon, so the catalogue's ✗ and ✓ are left off the words.
    expect(query('.authValidity[data-state="bad"]').textContent).toBe("Select your state.");
    expect(query('.authValidity[data-state="bad"] svg')).not.toBeNull();
    await act(async () => { select.value = "CA"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(query<HTMLSelectElement>("#signup-region-state").dataset.state).toBe("ok");
    expect(query('.authValidity[data-state="ok"]').textContent).toBe("Region complete");
    await pick("RO");
    expect(host.querySelector("#signup-region-state")).toBeNull();
    await pick("US");
    expect(query<HTMLSelectElement>("#signup-region-state").value).toBe("");
    const again = query<HTMLSelectElement>("#signup-region-state");
    await act(async () => { again.value = "TX"; again.dispatchEvent(new Event("change", { bubbles: true })); });
    await pick("US");
    expect(query<HTMLSelectElement>("#signup-region-state").value).toBe("TX");
  });

  it("E10 localizes and searches Romanian country names, finds the English name too, while state names stay English", async () => {
    await mountRegion("ro");
    await click("#signup-region-trigger");
    expect(query<HTMLInputElement>("#signup-region-search").placeholder).toBe(romanian["auth.region.searchPlaceholder"]);
    const names = all(".regionCellName").map((row) => row.textContent!);
    expect(names).toContain("Germania");
    expect(names).toEqual([...names].sort(new Intl.Collator("ro").compare));
    await typeSearch("germ");
    expect(all<HTMLElement>(".regionCountry").map((cell) => cell.dataset.code)).toEqual(["DE"]);
    await typeSearch("germany");
    expect(all<HTMLElement>(".regionCountry").map((cell) => cell.dataset.code), "the English name").toEqual(["DE"]);
    await typeSearch("statele");
    expect(all(".regionCellName").map((row) => row.textContent)).toContain("Statele Unite ale Americii");
    await click('.regionCountry[data-code="US"]');
    expect(Array.from(query<HTMLSelectElement>("#signup-region-state").options, (option) => option.textContent).slice(1)).toEqual(SERVED_US_STATES.map((state) => state.name));
  });

  it("E11 disables creation until a country and, for the US, a state are picked", async () => {
    await mountFlow();
    await fillFlow();
    for (const name of ["privacy-accepted", "terms-accepted"]) {
      query<HTMLInputElement>(`input[name="${name}"]`).checked = false;
      await act(async () => query<HTMLInputElement>(`input[name="${name}"]`).click());
      const acknowledge = all<HTMLButtonElement>('[role="dialog"] button').find((button) => button.textContent === "I have read it");
      expect(acknowledge).toBeDefined();
      await act(async () => acknowledge!.click());
    }
    const button = query<HTMLButtonElement>("button.authPrimary");
    expect(isLocked(button)).toBe(true);
    await pickRegion("RO");
    expect(isLocked(button)).toBe(false);
    await pickRegion("US");
    expect(isLocked(button)).toBe(true);
    const select = query<HTMLSelectElement>("#signup-region-state");
    await act(async () => { select.value = "CA"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(isLocked(button)).toBe(false);
  });

  it("E12 stops a scripted submit with no complete pick before any client call", async () => {
    await mountFlow();
    await fillFlow();
    await submitFlow();
    expect(checkAge).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("E13 disables region controls during an unresolved submit and after success", async () => {
    await mountFlow();
    await pickRegion("US", "TX");
    await fillFlow();
    register.mockImplementation(() => new Promise(() => {}));
    await submitFlow();
    expect(isLocked(query<HTMLButtonElement>("#signup-region-trigger"))).toBe(true);
    expect(isLocked(query<HTMLSelectElement>("#signup-region-state"))).toBe(true);
    await mountFlow("success");
    await pickRegion("US", "TX");
    await fillFlow();
    await submitFlow();
    expect(host.querySelector("#signup-region-trigger")).toBeNull();
    expect(host.querySelector("#signup-region-state")).toBeNull();
  });

  it("P11 keeps the sent pick during an in-flight request when its grid was already open", async () => {
    await mountFlow();
    await pickRegion("RO");
    let rejectRegister: (reason: unknown) => void = () => undefined;
    register.mockImplementation(() => new Promise((_resolve, reject) => { rejectRegister = reject; }));
    await fillFlow();
    await click("#signup-region-trigger");
    expect(host.querySelector(".regionPopover"), "the grid is open immediately before submit").not.toBeNull();
    await submitFlow();
    expect(register).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".regionPopover"), "busy closes the already-open grid").toBeNull();
    const sent = register.mock.calls[0]?.[0];
    const cell = host.querySelector<HTMLButtonElement>('.regionCountry[data-code="DE"]');
    if (cell !== null) await act(async () => cell.click());
    await act(async () => rejectRegister(new ContractHttpError("FORBIDDEN", 403, "COUNTRY_UNKNOWN", "COUNTRY_UNKNOWN")));
    expect(sent).toMatchObject({ country: "RO" });
    expect(sent).not.toHaveProperty("us_state");
    expect(query(".regionName").textContent).toBe("Romania");
  });

  it.each(["LEGAL_DOCUMENT_STALE", "COUNTRY_SIGNUP_UNAVAILABLE", "COUNTRY_UNKNOWN", "TOR_REFUSED", "GENERIC"])("E14 keeps US/TX after %s refusal", async (code) => {
    await mountFlow();
    await pickRegion("US", "TX");
    await fillFlow();
    register.mockRejectedValue(code === "GENERIC" ? new Error("boom") : new ContractHttpError("FORBIDDEN", 403, code, code));
    await submitFlow();
    expect(register).toHaveBeenCalledTimes(1);
    expect(query(".regionName").textContent).toBe("United States");
    expect(query<HTMLSelectElement>("#signup-region-state").value).toBe("TX");
  });

  it("E15 sends the complete US and non-US picks in the registration request", async () => {
    await mountFlow();
    await pickRegion("US", "TX");
    await fillFlow();
    await submitFlow();
    expect(register.mock.calls[0]?.[0]).toMatchObject({ country: "US", us_state: "TX" });
    await mountFlow("non-us");
    await pickRegion("RO");
    await fillFlow();
    await submitFlow();
    expect(register.mock.calls[0]?.[0]).toMatchObject({ country: "RO" });
    expect(register.mock.calls[0]?.[0]).not.toHaveProperty("us_state");
  });
});
