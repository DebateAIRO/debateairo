// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async () => { const { useEffect } = await import("react"); return { TurnstileChallenge: ({ onToken }: { onToken: (token: string) => void }) => { useEffect(() => onToken("test-proof"), [onToken]); return null; } }; });
// The region picker (sign-up, social sign-up, /pricing) is a search over one list of every country (2026-11-29; it was
// continents, then a grid of that continent's countries, see the keyboard audit of 2026-11-12). The keyboard contract:
// a letter on the closed trigger opens it already searching for that letter, the arrows on the trigger open it, the
// caret starts in the search and stays there (a combobox: the list is never a Tab stop), Up/Down and PageUp/PageDown
// move the active country (aria-activedescendant), Enter picks it without submitting the form around it, Escape closes
// and gives focus back to the trigger. Sign-up is tested on the hosted site by the owner, so this file is the proof here.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SERVED_REGION_COUNTRIES } from "@debateai/kernel";
import { RegionField, EMPTY_REGION_PICK, type RegionPick } from "../../apps/ui/components/RegionField.js";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import english from "../../apps/ui/messages/en/auth.json";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });

const trigger = () => host.querySelector<HTMLButtonElement>("#signup-region-trigger")!;
const search = () => host.querySelector<HTMLInputElement>("#signup-region-search");
const codes = () => [...host.querySelectorAll<HTMLElement>(".regionCountry")].map((cell) => cell.dataset.code!);
const activeCode = () => search()?.getAttribute("aria-activedescendant")?.replace("signup-region-option-", "") ?? null;
const markedActive = () => [...host.querySelectorAll<HTMLElement>('.regionCountry[data-active="true"]')].map((cell) => cell.dataset.code);

function Controlled({ initial = EMPTY_REGION_PICK, onPick }: { initial?: RegionPick; onPick?: (next: RegionPick) => void }) {
  const [value, setValue] = useState<RegionPick>(initial);
  return <RegionField catalog={english} locale="en" value={value} onChange={(next) => { setValue(next); onPick?.(next); }} disabled={false} />;
}
async function press(target: Element, key: string, init: KeyboardEventInit = {}): Promise<boolean> {
  let prevented = false;
  await act(async () => { prevented = !target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });
  return prevented;
}
async function type(text: string): Promise<void> {
  const input = search()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function open(): Promise<void> {
  trigger().focus();
  await act(async () => trigger().click());
}

describe("opening from the keyboard", () => {
  it("a letter on the closed trigger opens the list already searching for it, the caret in the search", async () => {
    await act(async () => root.render(<Controlled />));
    trigger().focus();
    expect(await press(trigger(), "r")).toBe(true);
    expect(search()).not.toBeNull();
    expect(document.activeElement).toBe(search());
    expect(search()!.value).toBe("r");
    expect(codes().length).toBeLessThan(SERVED_REGION_COUNTRIES.length);
    expect(codes().length).toBeGreaterThan(0);
  });

  it("ArrowDown on the trigger opens it with nothing typed; Space, and a key with Control, do not type", async () => {
    await act(async () => root.render(<Controlled />));
    trigger().focus();
    expect(await press(trigger(), " ")).toBe(false);
    expect(search()).toBeNull();
    expect(await press(trigger(), "r", { ctrlKey: true })).toBe(false);
    expect(search()).toBeNull();
    expect(await press(trigger(), "ArrowDown")).toBe(true);
    expect(search()!.value).toBe("");
    expect(codes()).toHaveLength(SERVED_REGION_COUNTRIES.length);
  });
});

describe("the active country", () => {
  it("with nothing chosen it is the first country; with one chosen it is that one", async () => {
    await act(async () => root.render(<Controlled />));
    await open();
    expect(activeCode()).toBe(codes()[0]);
    expect(markedActive()).toEqual([codes()[0]]);
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<Controlled initial={{ country: "RO", usState: "" }} />));
    await open();
    expect(activeCode()).toBe("RO");
  });

  it("follows what is typed: the best match is active", async () => {
    await act(async () => root.render(<Controlled initial={{ country: "RO", usState: "" }} />));
    await open();
    await type("ger");
    expect(activeCode()).toBe("DE");
    await type("zzzz");
    expect(activeCode()).toBeNull();
  });

  it("Down/Up move by one and stop at the ends, PageDown/PageUp by eight, and none of them moves the caret", async () => {
    await act(async () => root.render(<Controlled />));
    await open();
    const list = codes();
    expect(await press(search()!, "ArrowUp")).toBe(true);
    expect(activeCode()).toBe(list[0]);
    await press(search()!, "ArrowDown");
    await press(search()!, "ArrowDown");
    expect(activeCode()).toBe(list[2]);
    await press(search()!, "PageDown");
    expect(activeCode()).toBe(list[10]);
    await press(search()!, "PageUp");
    expect(activeCode()).toBe(list[2]);
    for (let step = 0; step < list.length + 2; step += 1) await press(search()!, "ArrowDown");
    expect(activeCode()).toBe(list.at(-1));
    expect(document.activeElement).toBe(search());
  });
});

describe("picking and leaving", () => {
  it("Enter picks the active country, gives focus back to the trigger and never submits the form", async () => {
    const onPick = vi.fn();
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    const form = document.createElement("form");
    form.addEventListener("submit", onSubmit);
    host.append(form);
    const formRoot = createRoot(form);
    await act(async () => formRoot.render(<Controlled onPick={onPick} />));
    form.querySelector<HTMLButtonElement>("#signup-region-trigger")!.focus();
    await act(async () => form.querySelector<HTMLButtonElement>("#signup-region-trigger")!.click());
    await type("roman");
    expect(await press(search()!, "Enter")).toBe(true);
    expect(onPick).toHaveBeenCalledWith({ country: "RO", usState: "" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(form.querySelector("#signup-region-trigger"));
    await act(async () => formRoot.unmount());
  });

  it("Enter with no match picks nothing and keeps the list open", async () => {
    const onPick = vi.fn();
    await act(async () => root.render(<Controlled onPick={onPick} />));
    await open();
    await type("zzzz");
    await press(search()!, "Enter");
    expect(onPick).not.toHaveBeenCalled();
    expect(search()).not.toBeNull();
  });

  it("Escape closes and puts focus on the trigger, keeping the pick", async () => {
    await act(async () => root.render(<Controlled initial={{ country: "RO", usState: "" }} />));
    await open();
    await type("ger");
    await press(search()!, "Escape");
    expect(search()).toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(trigger());
    expect(host.querySelector(".regionName")!.textContent).toBe("Romania");
  });
});

describe("inside the sign-up form", () => {
  it("type, arrow and Enter pick a country there too", async () => {
    await act(async () => root.render(<SignUpFlow catalog={english} turnstile={{ siteKey: "test-site", nonce: "test-nonce" }} client={{ checkAge: vi.fn(), register: vi.fn() } as never} />));
    trigger().focus();
    await press(trigger(), "u");
    await type("united");
    expect(codes(), "of the Uniteds only the States are served").toEqual(["US"]);
    while (activeCode() !== "US") await press(search()!, "ArrowDown");
    await press(search()!, "Enter");
    expect(host.querySelector(".regionName")!.textContent).toBe("United States");
    expect(host.querySelector("#signup-region-state")).not.toBeNull();
  });
});
