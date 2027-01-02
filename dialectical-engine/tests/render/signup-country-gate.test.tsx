// @vitest-environment jsdom
vi.mock("@/components/auth/TurnstileChallenge", async()=>{const {useEffect}=await import("react");return {TurnstileChallenge:({onToken}:{onToken:(token:string)=>void})=>{useEffect(()=>onToken("test-proof"),[onToken]);return null;}};});
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { pickRegion } from "../support/signupRegion.js";

const mocks = vi.hoisted(() => ({
  availability: vi.fn(),
  cookies: new Map<string, string>(),
  clientArgs: [] as unknown[][]
}));
vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: (...args: unknown[]) => {
    mocks.clientArgs.push(args);
    return { getGeoAvailability: mocks.availability };
  }
}));
// The page reads the language cookie; each case sets exactly the cookies it needs.
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (mocks.cookies.has(name) ? { value: mocks.cookies.get(name)! } : undefined)
  }),
  headers: async () => new Headers({ "user-agent": "vitest-render-browser", "x-debateai-client-ip": "203.0.113.9" })
}));

import SignUpPage from "../../apps/ui/app/sign-up/page.js";

const G1 = "DebateFirst isn't available in your country yet.";
const STATE_REFUSED = "DebateFirst isn't available in the state where you live.";
let root: Root | null = null;

async function mount(element: ReactElement): Promise<void> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
  await act(async () => { for (let index = 0; index < 4; index += 1) await Promise.resolve(); });
}

describe("sign-up says the country is not open, instead of the form (paid plans G3b, sentence G1)", () => {
  beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
  afterEach(async () => {
    if (root !== null) await act(async () => root!.unmount());
    root = null;
    document.body.replaceChildren();
    mocks.availability.mockReset();
    mocks.cookies.clear();
    mocks.clientArgs.length = 0;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("shows G1 and no form when sign-up is closed for this visitor", async () => {
    mocks.availability.mockResolvedValue({ signup: false, pay: false, service: false });
    await mount(await SignUpPage());
    expect(document.body.textContent).toContain(G1);
    expect(document.querySelector('form[data-form="signup"]')).toBeNull();
    // G1 is said once. Sign-in is closed at the same addresses (G3a, sign-in), so no link leads there.
    expect(document.body.textContent!.split(G1).length - 1).toBe(1);
    expect(document.querySelector('a[href="/login"]')).toBeNull();
  });

  it("shows the form when sign-up is open, and when the check itself fails", async () => {
    mocks.availability.mockResolvedValue({ signup: true, pay: false, service: true });
    await mount(await SignUpPage());
    expect(document.querySelector('form[data-form="signup"]')).not.toBeNull();
    await act(async () => root!.unmount());
    mocks.availability.mockRejectedValue(new Error("unreachable"));
    await mount(await SignUpPage());
    expect(document.querySelector('form[data-form="signup"]')).not.toBeNull();
  });

  // Owner's goal, 10 December 2026: the address's country fills Country, and the person changes it when it is wrong.
  const HINT = "We picked this from your internet connection. Change it if you live in another country.";
  const picked = () => document.querySelector("#signup-region-value")?.textContent;

  it("starts Country with the address's country picked, says where it came from, and sends it", async () => {
    mocks.availability.mockResolvedValue({ signup: true, pay: true, service: true, country: "RO" });
    await mount(await SignUpPage());
    expect(picked()).toBe("Romania");
    expect(document.querySelector("#signup-region-hint")?.textContent).toBe(HINT);
    expect(document.querySelector("#signup-region-trigger")!.getAttribute("aria-describedby")).toBe("signup-region-value signup-region-hint");
    // Nothing else is filled in for the person: the boxes are still theirs to tick.
    expect(document.querySelector<HTMLInputElement>('input[name="age-confirmed"]')!.checked).toBe(false);
    expect(document.body.textContent).not.toContain("Choose your country above to continue.");
  });

  it("lets the person change a country that is not theirs, and then stops saying it came from the connection", async () => {
    mocks.availability.mockResolvedValue({ signup: true, pay: true, service: true, country: "RO" });
    await mount(await SignUpPage());
    await pickRegion("DE");
    expect(picked()).toBe("Germany");
    expect(document.querySelector("#signup-region-hint")).toBeNull();
  });

  it("sends the filled-in country with the registration when the person leaves it as it is", async () => {
    const register = vi.fn().mockResolvedValue({ retry_after_seconds: 60 });
    await mount(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register }} suggestedCountry="RO" />);
    const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    await act(async () => { field("age-confirmed").click(); });
    field("email").value = "person@example.test";
    field("password").value = "Correct horse 7!";
    for (const box of ["privacy-accepted", "terms-accepted"]) field(box).checked = true;
    await act(async () => {
      document.querySelector<HTMLFormElement>('form[data-form="signup"]')!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => { await Promise.resolve(); });
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]![0]).toMatchObject({ country: "RO" });
  });

  it("fills in the United States without guessing the state, and keeps the note while the state is chosen", async () => {
    await mount(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register: vi.fn() }} suggestedCountry="US" />);
    const state = document.querySelector<HTMLSelectElement>("#signup-region-state")!;
    expect(state.value).toBe("");
    await act(async () => { state.value = "TX"; state.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(picked()).toBe("United States");
    expect(document.querySelector("#signup-region-hint")?.textContent).toBe(HINT);
  });

  it("picks nothing when no country is named, or the named one is not in the list", async () => {
    mocks.availability.mockResolvedValue({ signup: true, pay: false, service: true });
    await mount(await SignUpPage());
    expect(picked()).toBe("Select your country");
    expect(document.querySelector("#signup-region-hint")).toBeNull();
    await act(async () => root!.unmount());
    // The picker lists only the countries we serve; one outside it is never shown as picked.
    await mount(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register: vi.fn() }} suggestedCountry="RU" />);
    expect(picked()).toBe("Select your country");
    expect(document.querySelector("#signup-region-hint")).toBeNull();
  });

  it("asks with the visitor's address and user agent, and vouches for the address only behind server.mjs", async () => {
    // Hosted mode: without the address every visitor looks like the loopback SSR hop, which the
    // country gate reads as unknown (COUNTRY_UNKNOWN), so everyone would see G1 and no form.
    vi.stubEnv("DIALECTICAL_UI_EDGE", "server.mjs");
    mocks.availability.mockResolvedValue({ signup: true, pay: false, service: true });
    await SignUpPage();
    // Two reads: the country, and the other ways in (Google), which the page's first paint has to know too.
    expect(mocks.clientArgs).toHaveLength(2);
    for (const args of mocks.clientArgs) {
      expect(args[1]).toBeUndefined();
      expect(args[2]).toBe("vitest-render-browser");
      expect(args[3]).toBe("203.0.113.9");
    }
    // A bare `next start` (no server.mjs in front) must not trust the header.
    vi.stubEnv("DIALECTICAL_UI_EDGE", "");
    await SignUpPage();
    expect(mocks.clientArgs).toHaveLength(4);
    expect(mocks.clientArgs[2]![3]).toBeUndefined();
    expect(mocks.clientArgs[3]![3]).toBeUndefined();
  });

  it("asks the country even when an old age lockout cookie is still in the browser: nothing reads it any more", async () => {
    mocks.cookies.set("__Host-debateai-age-refusal", "refused");
    mocks.availability.mockResolvedValue({ signup: false, pay: false, service: false });
    await mount(await SignUpPage());
    expect(mocks.availability).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain(G1);
    expect(document.querySelector('[data-screen="age-refusal"]')).toBeNull();
  });

  it("shows G1 when the registration itself is refused for the country", async () => {
    const register = vi.fn().mockRejectedValue(
      new ContractHttpError("FORBIDDEN", 403, "COUNTRY_SIGNUP_UNAVAILABLE", "COUNTRY_SIGNUP_UNAVAILABLE")
    );
    await mount(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register }} />);
    const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    // The age box is React state: ticked first, with a real click.
    await act(async () => { field("age-confirmed").click(); });
    await pickRegion("RO");
    field("email").value = "person@example.test";
    field("phone").value = "+40712345678";
    field("password").value = "Correct horse 7!";
    for (const box of ["privacy-accepted", "terms-accepted"]) field(box).checked = true;
    await act(async () => {
      document.querySelector<HTMLFormElement>('form[data-form="signup"]')!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => { await Promise.resolve(); });
    expect(register).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(G1);
  });

  it("does not offer Tennessee or Mississippi, the states the Terms keep out, in the state list", async () => {
    await mount(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register: vi.fn() }} />);
    await pickRegion("US");
    const states = [...document.querySelector<HTMLSelectElement>("#signup-region-state")!.options].map((option) => option.value);
    expect(states).toContain("TX");
    for (const closed of ["TN", "MS"]) expect(states).not.toContain(closed);
  });

  // The selector no longer offers a closed state, but the server still refuses one (a state it closes before the
  // selector's list follows): the person is then told the state where they live is closed.
  it("says the state where you live is closed when the server refuses the declared US state", async () => {
    const register = vi.fn().mockRejectedValue(
      new ContractHttpError("FORBIDDEN", 403, "STATE_SIGNUP_UNAVAILABLE", "STATE_SIGNUP_UNAVAILABLE")
    );
    await mount(<SignUpFlow turnstile={{siteKey:"test-site",nonce:"test-nonce"}} client={{ register }} />);
    const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    // The age box is React state: ticked first, with a real click.
    await act(async () => { field("age-confirmed").click(); });
    await pickRegion("US", "TX");
    field("email").value = "person@example.test";
    field("phone").value = "+40712345678";
    field("password").value = "Correct horse 7!";
    for (const box of ["privacy-accepted", "terms-accepted"]) field(box).checked = true;
    await act(async () => {
      document.querySelector<HTMLFormElement>('form[data-form="signup"]')!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => { await Promise.resolve(); });
    expect(register).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(STATE_REFUSED);
  });
});
