// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(value:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REGION_CONTINENTS, US_STATE_CODES, US_STATES, regionFlag } from "@debateai/kernel";
import { ContractHttpError } from "@debateai/contract";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { pickRegion } from "../support/signupRegion.js";
import english from "../../apps/ui/messages/en/auth.json";
import romanian from "../../apps/ui/messages/ro/auth.json";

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
async function pick(continent: string, code: string): Promise<void> {
  await click("#signup-region-trigger");
  await click(`.regionContinent[data-continent="${continent}"]`);
  await click(`.regionCountry[data-code="${code}"]`);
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
    expect(query<HTMLLabelElement>('label[for="signup-region-trigger"]').textContent).toBe("Region");
    const trigger = query<HTMLButtonElement>("#signup-region-trigger");
    expect(trigger.type).toBe("button");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.textContent).toContain("Select your region");
    // 2026-11-28 redesign: the design draws the chevron as its icon beside the trigger (.selWrap), not a ▾ glyph.
    expect(trigger.closest(".selWrap")?.querySelector(":scope > svg")).not.toBeNull();
    for (const selector of [".regionFlag", ".regionPath", ".regionPopover", "#signup-region-state"]) expect(host.querySelector(selector)).toBeNull();
  });

  it("E3 opens the seven continent rows in design order with their counts", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    expect(query("#signup-region-trigger").getAttribute("aria-expanded")).toBe("true");
    expect(query("#signup-region-trigger").getAttribute("aria-controls")).toBe("signup-region-popover");
    expect(query(".regionHeader").textContent).toBe("CONTINENT");
    expect(all<HTMLElement>(".regionContinent .regionContinentName").map((row) => row.textContent)).toEqual([...REGION_CONTINENTS]);
    expect(all<HTMLElement>(".regionContinent .regionCount").map((row) => row.textContent)).toEqual(["12", "12", "35", "10", "5", "7", "3"]);
    // 2026-11-28 redesign: each row ends with the design's arrow icon instead of a › glyph.
    expect(all<HTMLElement>(".regionContinent").every((row) => row.lastElementChild?.matches("svg.au-regionGo"))).toBe(true);
  });

  it("E4 shows the English Europe grid and returns to continents", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    await click('.regionContinent[data-continent="Europe"]');
    // 2026-11-28 redesign: the back arrow is the design's icon; the catalogue's ‹ is left off the words.
    expect(query(".regionBack").textContent).toBe("Continents");
    expect(query(".regionBack").firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(query(".regionContinentTitle").textContent).toBe("Europe");
    const cells = all<HTMLElement>(".regionCountry");
    expect(cells).toHaveLength(35);
    expect([cells[0]?.dataset.code, cells[0]?.querySelector(".regionCellName")?.textContent]).toEqual(["AT", "Austria"]);
    expect([cells.at(-1)?.dataset.code, cells.at(-1)?.querySelector(".regionCellName")?.textContent]).toEqual(["GB", "United Kingdom"]);
    for (const cell of cells) expect(cell.querySelector(".regionCellFlag")?.textContent).toBe(regionFlag(cell.dataset.code!));
    await click(".regionBack");
    expect(all(".regionContinent")).toHaveLength(7);
  });

  it("E5 shows a picked Romanian flag, name and continent path", async () => {
    await mountRegion();
    await pick("Europe", "RO");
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
    expect(description()).toBe("Select your region");
    await pick("Europe", "RO");
    expect(description()).toBe("Romania");
  });

  it("E6 reopens the picked continent and marks only that cell", async () => {
    await mountRegion();
    await pick("Europe", "RO");
    await click("#signup-region-trigger");
    expect(host.querySelector(".regionHeader")).toBeNull();
    expect(query('.regionCountry[data-code="RO"]').getAttribute("data-picked")).toBe("true");
    expect(all<HTMLElement>('.regionCountry[data-picked="false"]')).toHaveLength(34);
  });

  it("E7 closes by trigger, Escape and outside press while keeping the pick", async () => {
    await mountRegion();
    await pick("Europe", "RO");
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

  it("P4 keeps the picked path while browsing a different continent", async () => {
    await mountRegion();
    await pick("Europe", "RO");
    await click("#signup-region-trigger");
    await click(".regionBack");
    await click('.regionContinent[data-continent="Asia"]');
    await click("#signup-region-trigger");
    expect(query(".regionPath").textContent).toBe("Europe, RO");
    await click("#signup-region-trigger");
    expect(query(".regionContinentTitle").textContent).toBe("Europe");
  });

  it("P6 closes on Escape even when focus has left a pointer-opened popover", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector(".regionPopover")).toBeNull();
  });

  it("P16 closes when Tab exits the final continent row", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    await key('.regionContinent[data-continent="Oceania"]', "Tab");
    expect(host.querySelector(".regionPopover")).toBeNull();
  });

  it("Q1 keeps the list open when an inside header or padding press moves focus to body", async () => {
    await mountRegion();
    query<HTMLButtonElement>("#signup-region-trigger").focus();
    await click("#signup-region-trigger");
    await insidePress(".regionHeader");
    expect(host.querySelector(".regionPopover"), "inside header press").not.toBeNull();
    query<HTMLButtonElement>("#signup-region-trigger").focus();
    await insidePress(".regionPopover");
    expect(host.querySelector(".regionPopover"), "inside padding press").not.toBeNull();
  });

  it("Q2 keeps the grid open when an inside title or gap press moves focus to body", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    await click('.regionContinent[data-continent="Europe"]');
    expect(document.activeElement).toBe(query(".regionBack"));
    await insidePress(".regionContinentTitle");
    expect(host.querySelector(".regionPopover"), "inside title press").not.toBeNull();
    query<HTMLButtonElement>(".regionBack").focus();
    await insidePress(".regionGrid");
    expect(host.querySelector(".regionPopover"), "inside grid gap press").not.toBeNull();
  });

  // Round 4 (D4): the country grid is one Tab stop, so Tab from any country leaves the popover (it was: only the last
  // cell, when every country was a stop); Shift+Tab from a country goes back to Back and keeps it open.
  it("Q3 closes on Tab from the grid (one stop), but stays open on Shift+Tab from it", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    await click('.regionContinent[data-continent="Europe"]');
    const cells = all<HTMLButtonElement>(".regionCountry");
    await act(async () => cells.at(-2)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })));
    expect(host.querySelector(".regionPopover")).not.toBeNull();
    await key(`.regionCountry[data-code="${cells.at(-2)!.dataset.code}"]`, "Tab");
    expect(host.querySelector(".regionPopover")).toBeNull();
  });

  it("Q4 closes on Shift+Tab from the trigger, but stays open from the first row", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    const shiftTab = async (selector: string) => act(async () => query<HTMLElement>(selector).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })
    ));
    await shiftTab('.regionContinent[data-continent="Africa"]');
    expect(host.querySelector(".regionPopover")).not.toBeNull();
    await shiftTab("#signup-region-trigger");
    expect(host.querySelector(".regionPopover")).toBeNull();
  });

  /* What a browser does with a key on a focused native button (jsdom does not): Enter clicks on keydown, Space
     clicks on keyup — and Firefox/Safari send that keyup click to whatever holds focus by then. Unless the page
     cancelled the keydown, which is what the old per-button key handler did before running the action itself. */
  async function nativeKey(selector: string, value: "Enter" | " "): Promise<void> {
    const target = query<HTMLElement>(selector);
    target.focus();
    let allowed = true;
    await act(async () => { allowed = target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })); });
    if (value === "Enter") {
      if (allowed) await act(async () => target.click());
      return;
    }
    await act(async () => { await Promise.resolve(); });
    const keyupTarget = document.activeElement as HTMLElement;
    await act(async () => keyupTarget.dispatchEvent(new KeyboardEvent("keyup", { key: value, bubbles: true, cancelable: true })));
    await act(async () => keyupTarget.click());
  }

  it("E8 activates focusable rows and back controls with Enter and Space (native button activation)", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    const continent = query<HTMLButtonElement>('.regionContinent[data-continent="Europe"]');
    expect(continent.type).toBe("button");
    expect(isLocked(continent)).toBe(false);
    expect(continent.tabIndex).not.toBe(-1);
    await nativeKey('.regionContinent[data-continent="Europe"]', "Enter");
    expect(document.activeElement).toBe(query(".regionBack"));
    const country = query<HTMLButtonElement>('.regionCountry[data-code="RO"]');
    expect(country.type).toBe("button");
    expect(isLocked(country)).toBe(false);
    // Round 4 (D4): the grid is one Tab stop (roving tabindex); the country that has focus holds it.
    await act(async () => country.focus());
    expect(country.tabIndex).toBe(0);
    await nativeKey('.regionCountry[data-code="RO"]', " ");
    expect(query(".regionName").textContent).toBe("Romania");
    expect(document.activeElement).toBe(query("#signup-region-trigger"));
    await click("#signup-region-trigger");
    const back = query<HTMLButtonElement>(".regionBack");
    expect(back.type).toBe("button");
    expect(isLocked(back)).toBe(false);
    expect(back.tabIndex).not.toBe(-1);
    await nativeKey(".regionBack", "Enter");
    expect(document.activeElement).toBe(query('.regionContinent[data-continent="Europe"]'));
  });

  // Keyboard audit 2026-11-12 (AUTH-19): Space acts once. The keyup click must not reopen the list on the trigger
  // that took focus, nor flip back to the continents from the Back button that took focus.
  it("E8b Space on a continent or a country acts once", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    await nativeKey('.regionContinent[data-continent="Oceania"]', " ");
    expect(query(".regionContinentTitle").textContent).toBe("Oceania");
    expect(document.activeElement).toBe(query(".regionBack"));
    await nativeKey('.regionCountry[data-code="AU"]', " ");
    expect(query(".regionName").textContent).toBe("Australia");
    expect(host.querySelector(".regionPopover")).toBeNull();
    expect(document.activeElement).toBe(query("#signup-region-trigger"));
  });

  // Keyboard audit 2026-11-12 (AUTH-18): Back lands on the continent the person just left.
  it("E8c Back focuses the continent that was open", async () => {
    await mountRegion();
    await click("#signup-region-trigger");
    for (const continent of ["Oceania", "Asia"]) {
      await click(`.regionContinent[data-continent="${continent}"]`);
      await click(".regionBack");
      expect(document.activeElement).toBe(query(`.regionContinent[data-continent="${continent}"]`));
    }
  });

  it("E9 gates the 51 US states, clears after leaving the US and retains on re-pick", async () => {
    await mountRegion();
    await pick("North America", "US");
    expect(query<HTMLLabelElement>('label[for="signup-region-state"]').textContent).toBe("State");
    const select = query<HTMLSelectElement>("#signup-region-state");
    expect(Array.from(select.options, (option) => option.value)).toEqual(["", ...US_STATE_CODES]);
    expect(Array.from(select.options, (option) => option.textContent)).toEqual(["Select a state", ...US_STATES.map((state) => state.name)]);
    expect(select.dataset.state).toBe("bad");
    // 2026-11-28 redesign: the design marks the line with its icon, so the catalogue's ✗ and ✓ are left off the words.
    expect(query('.authValidity[data-state="bad"]').textContent).toBe("Select your state.");
    expect(query('.authValidity[data-state="bad"] svg')).not.toBeNull();
    await act(async () => { select.value = "CA"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(query<HTMLSelectElement>("#signup-region-state").dataset.state).toBe("ok");
    expect(query('.authValidity[data-state="ok"]').textContent).toBe("Region complete");
    await click("#signup-region-trigger");
    await click(".regionBack");
    await click('.regionContinent[data-continent="Europe"]');
    await click('.regionCountry[data-code="RO"]');
    expect(host.querySelector("#signup-region-state")).toBeNull();
    await click("#signup-region-trigger");
    await click(".regionBack");
    await click('.regionContinent[data-continent="North America"]');
    await click('.regionCountry[data-code="US"]');
    expect(query<HTMLSelectElement>("#signup-region-state").value).toBe("");
    const again = query<HTMLSelectElement>("#signup-region-state");
    await act(async () => { again.value = "TX"; again.dispatchEvent(new Event("change", { bubbles: true })); });
    await click("#signup-region-trigger");
    await click('.regionCountry[data-code="US"]');
    expect(query<HTMLSelectElement>("#signup-region-state").value).toBe("TX");
  });

  it("E10 localizes Romanian continent and country names while state names stay English", async () => {
    await mountRegion("ro");
    await click("#signup-region-trigger");
    expect(all(".regionContinentName").map((row) => row.textContent)).toEqual(REGION_CONTINENTS.map((continent) => romanian[`auth.region.continent.${continent === "Middle East" ? "middleEast" : continent === "North America" ? "northAmerica" : continent === "South America" ? "southAmerica" : continent.toLowerCase()}` as keyof typeof romanian]));
    await click('.regionContinent[data-continent="Europe"]');
    const names = all(".regionCellName").map((row) => row.textContent!);
    expect(names).toContain("Germania");
    expect(names).toEqual([...names].sort(new Intl.Collator("ro").compare));
    await click(".regionBack");
    await click('.regionContinent[data-continent="North America"]');
    expect(all(".regionCellName").map((row) => row.textContent)).toContain("Statele Unite ale Americii");
    await click('.regionCountry[data-code="US"]');
    expect(Array.from(query<HTMLSelectElement>("#signup-region-state").options, (option) => option.textContent).slice(1)).toEqual(US_STATES.map((state) => state.name));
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
