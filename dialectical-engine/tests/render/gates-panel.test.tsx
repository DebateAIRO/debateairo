// @vitest-environment jsdom
import { act } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GatesPanel } from "../../apps/ui/components/staff/GatesPanel.js";
import { GATE_HALT_REASONS } from "../../apps/ui/components/staff/gateWords.js";
import { createGatesClient } from "../../apps/ui/lib/gatesApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import romanian from "../../apps/ui/messages/ro/staff.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

// The team panels read once the team sign-in is done: each test starts in a browser that holds its cookies.
beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

/**
 * The Owner's "Gates" tab on the Team page, through the real client over a fake server, so each case reads the bodies that
 * would reach the API: the key ceremony's intent and the re-open with its proof handle. Made-up gates: no amount anywhere.
 */
const S = english as Readonly<Record<string, string>>;
const HALTED_AT = "2026-12-06T09:14:03.123456+00:00";
const handle = "a".repeat(43);
const proofHandle = "b".repeat(43);
const credential = { id: "aA", rawId: "aA", type: "public-key" as const, response: { clientDataJSON: "aA", authenticatorData: "aA", signature: "aA", userHandle: null }, clientExtensionResults: {} };
type Row = Record<string, unknown>;
const counts = (changes: Row = {}) => ({ today_posts: 0, max_paid_posts_per_day: 400, today_booked_max: 0, today_unbilled_releases: 0, today_uncertain: 0,
  today_refused_or_lost: 0, today_undelivered: 0, undelivered_streak: 0, today_vendor_cost_unreported: 0, vendor_cost_unreported_streak: 0, unsent_streak: 0,
  in_flight: 0, ...changes });
const COMMAND = "/usr/bin/python3 -I /made/up/preview_budget_authority.py activate --private /made/up/private --go /made/up/go.json";
const gate = (name: string, changes: Row = {}): Row => ({
  gate: name, reachable: true, state: "active", reason: null, halted_at: null, activated_at: "2026-12-01T08:00:00+00:00",
  open_until_utc: "2027-01-01T08:00:00+00:00", window_open: true, today: "2026-12-06", enabled_models: ["made-up/model"], counts: counts(),
  halts: [], halts_total: 0, halt_entry: null, reopen: { offered: true, allowed_now: false, refusal: "REOPEN_NOT_HALTED", used_today: 0, day_limit: 3 },
  reopens: [], server_command: COMMAND, ...changes
});
const ON = gate("deepinfra", { counts: counts({ today_posts: 37, in_flight: 2 }) });
const REOPENABLE = gate("anthropic", { state: "halted", reason: "provider_unreachable", halted_at: HALTED_AT, window_open: false,
  counts: counts({ today_posts: 1, unsent_streak: 5 }), halts: [{ reason: "provider_unreachable", at: HALTED_AT, entry_id: null }], halts_total: 3,
  reopen: { offered: true, allowed_now: true, refusal: null, used_today: 1, day_limit: 3 } });
const MONEY = gate("perplexity", { state: "halted", reason: "charge_overrun", halted_at: HALTED_AT, window_open: false, counts: counts({ today_booked_max: 1 }),
  halts: [{ reason: "charge_overrun", at: HALTED_AT, entry_id: "made-up-entry" }], halts_total: 1,
  halt_entry: { model: "made-up/search", entry_state: "settled", entry_reason: "charge_overrun", http_status: 200, invalid_reason: "currency", elapsed_seconds: 1.5, reserved_at: HALTED_AT },
  reopen: { offered: true, allowed_now: false, refusal: "REOPEN_REASON_NOT_ALLOWED", used_today: 0, day_limit: 3 } });
const SILENT: Row = { gate: "nanogpt", reachable: false };
const PAGE = { gates: [ON, REOPENABLE, MONEY, SILENT] };
const AFTER = gate("anthropic", { counts: counts({ today_posts: 1 }), halts: REOPENABLE.halts, halts_total: 3,
  reopen: { offered: true, allowed_now: false, refusal: "REOPEN_NOT_HALTED", used_today: 2, day_limit: 3 }, reopens: [{ at: "2026-12-06T09:20:00+00:00", reason: "provider_unreachable" }] });

type Call = Readonly<{ path: string; method: string; body: Record<string, unknown> | null; headers: Headers }>;
/** A small API: `reopen` is what the re-open answers (a status and a body); `page` what every read returns (null: refused). */
function server(page: unknown, options: { reopen?: readonly [number, unknown]; status?: number; authenticate?: () => Promise<typeof credential>; laterRead?: number } = {}) {
  const calls: Call[] = [];
  let read = 0;
  const fetchImplementation = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input).slice(String(input).indexOf("/v1/")), "http://localhost");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ path: url.pathname, method, body, headers: new Headers(init?.headers) });
    if (url.pathname === "/v1/admin/gates" && method === "GET") {
      // `laterRead`: the status every read after the first answers with.
      if (read++ > 0 && options.laterRead !== undefined) return Response.json({ error: "STAFF_UNAVAILABLE" }, { status: options.laterRead });
      return page === null ? Response.json({ error: "STAFF_REQUEST_REFUSED" }, { status: options.status ?? 403 }) : Response.json(page);
    }
    if (url.pathname === "/v1/admin/webauthn/action/options") return Response.json({ challenge_handle: handle, options: { challenge: handle, rpId: "app.test", timeout: 300000, userVerification: "required", allowCredentials: [{ id: "aA", type: "public-key" }] } });
    if (url.pathname === "/v1/admin/webauthn/action/verify") return Response.json({ proof_handle: proofHandle, expires_at: "2099-01-01T00:00:00.000Z" });
    if (url.pathname.startsWith("/v1/admin/gates/")) {
      const [status, answer] = options.reopen ?? [200, AFTER];
      return Response.json(answer, { status });
    }
    return Response.json({ error: "UNEXPECTED" }, { status: 500 });
  }) as typeof fetch;
  const client = createGatesClient({ fetchImplementation, browser: { authenticate: options.authenticate ?? (async () => credential), register: async () => { throw Error("unused"); }, cancel() {} } });
  return { client, calls };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const settle = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); };
const mount = async (api: ReturnType<typeof server>, catalog: Readonly<Record<string, string>> = english) => {
  await act(async () => { root.render(<GatesPanel client={api.client} catalog={catalog}/>); await settle(); });
};
const block = (name: string) => host.querySelector<HTMLElement>(`[data-gate="${name}"]`)!;
const press = async (button: HTMLButtonElement) => { await act(async () => { button.click(); await settle(); }); };
const buttonIn = (element: HTMLElement, text: string) => [...element.querySelectorAll("button")].find((node) => node.textContent === text)!;
/** The browser's clipboard for one test (jsdom has none); afterEach takes it away again. */
function clipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}
afterEach(() => { Reflect.deleteProperty(navigator, "clipboard"); });
const reads = (calls: readonly Call[]) => calls.filter((call) => call.path === "/v1/admin/gates" && call.method === "GET").length;

describe("the Gates tab", () => {
  it("draws nothing at all for anyone the server refuses (a non-Owner), and nothing when the server has no gates to show", async () => {
    for (const status of [403, 401, 404]) {
      const api = server(null, { status });
      await mount(api);
      expect(host.innerHTML).toBe("");
      await act(async () => root.unmount());
      root = createRoot(host);
    }
    await mount(server({ gates: [] }));
    expect(host.querySelector("[data-gates-empty]")?.textContent).toBe(S["staff.gates.empty"]);
  });

  it("a gate that is on says so in words, since when, and today's calls; a count of 0 is left out, and there is no button or command", async () => {
    await mount(server(PAGE));
    const on = block("deepinfra");
    expect(on.querySelector("[data-gate-pill]")?.textContent).toBe(S["staff.gates.pill.on"]);
    expect(on.querySelector("h3")?.textContent).toBe(S["staff.gates.name.deepinfra"]);
    expect(on.querySelector("[data-gate-since]")?.textContent).toMatch(/^On since /u);
    expect([...on.querySelectorAll("[data-gate-count]")].map((line) => line.textContent)).toEqual(["37 calls today, of at most 400 a day", "2 calls out right now"]);
    expect(on.querySelector("[data-gate-reopens-today]")?.textContent).toBe("Re-opened from this page today: 0 of 3");
    expect(on.querySelector("button")).toBeNull();
    expect(on.querySelector("[data-gate-command]")).toBeNull();
    // The tab says how many gates are stopped, as the other groups say what waits.
    expect(host.querySelector("[data-gates-panel]")?.getAttribute("data-tab-count")).toBe("2");
    // In the gates' own words: a stopped gate waits on nobody's request.
    expect(host.querySelector("[data-gates-panel]")?.getAttribute("data-tab-count-label")).toBe("2 stopped");
  });

  it("a gate on its older program: the page says that no debate waits in line now, and which gate to update", async () => {
    await mount(server({ ...PAGE, waiting_off: ["deepinfra"] }));
    expect([...host.querySelectorAll("[data-gates-waiting-off]")].map((line) => line.textContent)).toEqual(["Debates do not wait in line now: DeepInfra's gate still runs its older program. While the AIs are busy, a new debate is refused, as before. Update that gate to switch waiting on."]);
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(server(PAGE));
    expect(host.querySelector("[data-gates-waiting-off]")).toBeNull();
  });

  it("a gate that did not answer says that and nothing else", async () => {
    await mount(server(PAGE));
    const silent = block("nanogpt");
    expect(silent.hasAttribute("data-gate-unreachable")).toBe(true);
    expect(silent.textContent).toBe(`${S["staff.gates.name.nanogpt"]}${S["staff.gates.noAnswer"]}`);
  });

  it("the OpenAI gate has its own name in both catalogues, beside NanoGPT's", async () => {
    expect([S["staff.gates.name.openai"], (romanian as Readonly<Record<string, string>>)["staff.gates.name.openai"]]).toEqual(["OpenAI", "OpenAI"]);
    await mount(server({ gates: [ON, { gate: "openai", reachable: false }, SILENT] }));
    expect(block("openai").textContent).toBe(`OpenAI${S["staff.gates.noAnswer"]}`);
    expect(block("nanogpt").textContent).toBe(`NanoGPT${S["staff.gates.noAnswer"]}`);
  });

  it("a stopped gate that tries by itself says so, with its next try, in place of what to check; the count says what comes after four in a row", async () => {
    await mount(server({ gates: [{ ...REOPENABLE, next_try_at: "2026-12-06T09:16:03+00:00" }] }));
    const check = block("anthropic").querySelector("[data-gate-check]")?.textContent ?? "";
    const time = new Intl.DateTimeFormat("en-GB", { minute: "2-digit" }).format(new Date("2026-12-06T09:16:03Z"));
    expect(check).toMatch(/^The gate tries by itself and opens when the vendor answers\. Next try: .*2026.*\.$/);
    expect(check).toContain(`:${time}`);
    expect(check).not.toContain("status page");
    expect(block("anthropic").querySelector('[data-gate-count="unsent_streak"]')?.textContent)
      .toBe("5 calls in a row that never reached the vendor (after four in a row the gate holds new calls back and asks the vendor itself)");
    expect(buttonIn(block("anthropic"), S["staff.gates.reopen.button"]!)).toBeTruthy();
  });

  it("a stopped gate the gate lets the page re-open: the reason, what to check, and the button; the press asks the key for exactly this halt", async () => {
    const api = server(PAGE);
    await mount(api);
    const stopped = block("anthropic");
    expect(stopped.querySelector("[data-gate-pill]")?.textContent).toBe(S["staff.gates.pill.stopped"]);
    expect(stopped.querySelector("[data-gate-why]")?.textContent).toBe(S["staff.gates.halt.provider_unreachable.why"]);
    expect(stopped.querySelector("[data-gate-check]")?.textContent).toBe(S["staff.gates.halt.provider_unreachable.check"]);
    expect(stopped.querySelector("[data-gate-command]")).toBeNull();
    expect(stopped.querySelector("[data-gate-halts] summary")?.textContent).toBe("Earlier stops (3 in all)");
    await press(buttonIn(stopped, S["staff.gates.reopen.button"]!));
    const confirm = stopped.querySelector<HTMLElement>("[data-gate-confirm]")!;
    expect(confirm.textContent).toContain("Re-open Anthropic now?");
    await press(buttonIn(confirm, S["staff.gates.reopen.confirm"]!));
    const ceremony = api.calls.find((call) => call.path === "/v1/admin/webauthn/action/options")!;
    expect(ceremony.body).toEqual({ intent: { action: "GATE_REOPEN", gate: "anthropic", halted_at: HALTED_AT, reason: "provider_unreachable", operation_id: expect.any(String) } });
    const sent = api.calls.find((call) => call.path === "/v1/admin/gates/anthropic/reopen")!;
    expect(sent.method).toBe("POST");
    expect(sent.body).toEqual({ halted_at: HALTED_AT, reason: "provider_unreachable", operation_id: (ceremony.body!.intent as Row).operation_id, proof_handle: proofHandle });
    expect(sent.headers.get("x-staff-csrf-token")).not.toBeNull();
    // The gate's new state is shown at once, with the outcome said in place.
    const after = block("anthropic");
    expect(after.querySelector("[data-gate-pill]")?.textContent).toBe(S["staff.gates.pill.on"]);
    expect(after.querySelector("[data-gate-said]")?.textContent).toBe(S["staff.gates.reopen.done"]);
    expect(after.querySelector("[data-gate-reopens-today]")?.textContent).toBe("Re-opened from this page today: 2 of 3");
    expect(after.querySelector("button")).toBeNull();
  });

  it("Cancel asks nothing of the key and sends nothing", async () => {
    const api = server(PAGE);
    await mount(api);
    await press(buttonIn(block("anthropic"), S["staff.gates.reopen.button"]!));
    await press(buttonIn(block("anthropic").querySelector<HTMLElement>("[data-gate-confirm]")!, S["staff.gates.reopen.cancel"]!));
    expect(block("anthropic").querySelector("[data-gate-confirm]")).toBeNull();
    expect(api.calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("a stopped gate where money may be in doubt: no button; why, the call it names, and root's command with Copy", async () => {
    const writeText = vi.fn(async () => undefined);
    clipboard(writeText);
    await mount(server(PAGE));
    const money = block("perplexity");
    expect(money.querySelector("[data-gate-reopen]")).toBeNull();
    expect(money.querySelector("[data-gate-why]")?.textContent).toBe(S["staff.gates.halt.charge_overrun.why"]);
    expect(money.querySelector("[data-gate-refusal]")?.textContent).toBe(S["staff.gates.refusal.REOPEN_REASON_NOT_ALLOWED"]);
    expect([...money.querySelectorAll("[data-gate-entry] dd")].map((cell) => cell.textContent)).toEqual(["made-up/search", "200", "currency"]);
    expect(money.querySelector("[data-gate-command] code")?.textContent).toBe(COMMAND);
    expect([...money.querySelectorAll("[data-gate-count]")].map((line) => line.textContent)).toEqual(["0 calls today, of at most 400 a day",
      "1 call counted at its full set-aside amount"]);
    await press(buttonIn(money, S["staff.gates.copy"]!));
    expect(writeText).toHaveBeenCalledWith(COMMAND);
    expect(money.querySelector("[data-gate-copy]")?.textContent).toBe(S["staff.gates.copied"]);
  });

  it("a Copy the browser refuses changes nothing on the page", async () => {
    clipboard(vi.fn(async () => { throw new Error("NotAllowedError"); }));
    await mount(server(PAGE));
    await press(buttonIn(block("perplexity"), S["staff.gates.copy"]!));
    expect(block("perplexity").querySelector("[data-gate-copy]")?.textContent).toBe(S["staff.gates.copy"]);
  });

  it("a gate stopped for the day's last re-open, or whose settings do not offer the button, says why and shows the command", async () => {
    const used = gate("nanogpt", { state: "halted", reason: "provider_no_credit", halted_at: HALTED_AT,
      reopen: { offered: true, allowed_now: false, refusal: "REOPEN_DAY_LIMIT_REACHED", used_today: 3, day_limit: 3 } });
    const notOffered = gate("deepinfra", { state: "halted", reason: "operator_stop", halted_at: HALTED_AT,
      reopen: { offered: false, allowed_now: false, refusal: "REOPEN_NOT_OFFERED", used_today: 0, day_limit: 3 } });
    await mount(server({ gates: [notOffered, used] }));
    expect(block("nanogpt").querySelector("[data-gate-refusal]")?.textContent).toBe("This page has already re-opened the gate 3 times today, the most it may.");
    expect(block("nanogpt").querySelector("[data-gate-reopens-today]")?.textContent).toBe("Re-opened from this page today: 3 of 3");
    expect(block("deepinfra").querySelector("[data-gate-refusal]")?.textContent).toBe(S["staff.gates.refusal.REOPEN_NOT_OFFERED"]);
    expect(block("deepinfra").querySelector("[data-gate-reopens-today]")).toBeNull();
    for (const name of ["nanogpt", "deepinfra"]) expect(block(name).querySelector("[data-gate-command]")).not.toBeNull();
  });

  it("the gate's refusal after the press is said in plain words, and every gate is read again", async () => {
    const api = server(PAGE, { reopen: [409, { error: "REOPEN_DAY_LIMIT_REACHED" }] });
    await mount(api);
    await press(buttonIn(block("anthropic"), S["staff.gates.reopen.button"]!));
    await press(buttonIn(block("anthropic").querySelector<HTMLElement>("[data-gate-confirm]")!, S["staff.gates.reopen.confirm"]!));
    expect(block("anthropic").querySelector("[data-gate-said]")?.textContent).toBe("This page has already re-opened the gate 3 times today, the most it may.");
    expect(reads(api.calls)).toBe(2);
  });

  it("a read again after a refused re-open that the server could not finish keeps the page; a refusal of the read takes it away", async () => {
    const failing = server(PAGE, { reopen: [409, { error: "REOPEN_HALT_CHANGED" }], laterRead: 503 });
    await mount(failing);
    await press(buttonIn(block("anthropic"), S["staff.gates.reopen.button"]!));
    await press(buttonIn(block("anthropic").querySelector<HTMLElement>("[data-gate-confirm]")!, S["staff.gates.reopen.confirm"]!));
    expect(reads(failing.calls)).toBe(2);
    expect(block("anthropic").querySelector("[data-gate-said]")?.textContent).toBe(S["staff.gates.refusal.REOPEN_HALT_CHANGED"]);
    await act(async () => root.unmount());
    root = createRoot(host);
    const refused = server(PAGE, { reopen: [409, { error: "REOPEN_HALT_CHANGED" }], laterRead: 403 });
    await mount(refused);
    await press(buttonIn(block("anthropic"), S["staff.gates.reopen.button"]!));
    await press(buttonIn(block("anthropic").querySelector<HTMLElement>("[data-gate-confirm]")!, S["staff.gates.reopen.confirm"]!));
    expect(host.innerHTML).toBe("");
  });

  it("a gate that did not answer the re-open says it may or may not have opened; locked team tools say so; a key never touched changes nothing", async () => {
    const silent = server(PAGE, { reopen: [503, { error: "GATE_DID_NOT_ANSWER" }] });
    await mount(silent);
    await press(buttonIn(block("anthropic"), S["staff.gates.reopen.button"]!));
    await press(buttonIn(block("anthropic").querySelector<HTMLElement>("[data-gate-confirm]")!, S["staff.gates.reopen.confirm"]!));
    expect(block("anthropic").querySelector("[data-gate-said]")?.textContent).toBe(S["staff.gates.reopen.noAnswer"]);
    expect(reads(silent.calls)).toBe(2);
    await act(async () => root.unmount());
    root = createRoot(host);
    const locked = server(PAGE, { reopen: [503, { error: "STAFF_ALERT_UNAVAILABLE" }] });
    await mount(locked);
    await press(buttonIn(block("anthropic"), S["staff.gates.reopen.button"]!));
    await press(buttonIn(block("anthropic").querySelector<HTMLElement>("[data-gate-confirm]")!, S["staff.gates.reopen.confirm"]!));
    expect(block("anthropic").querySelector("[data-gate-said]")?.textContent).toBe(S["staff.gates.reopen.locked"]);
    await act(async () => root.unmount());
    root = createRoot(host);
    const untouched = server(PAGE, { authenticate: async () => { throw new Error("STAFF_WEBAUTHN_CANCELLED"); } });
    await mount(untouched);
    await press(buttonIn(block("anthropic"), S["staff.gates.reopen.button"]!));
    await press(buttonIn(block("anthropic").querySelector<HTMLElement>("[data-gate-confirm]")!, S["staff.gates.reopen.confirm"]!));
    expect(block("anthropic").querySelector("[data-gate-said]")?.textContent).toBe(S["staff.gates.reopen.nothingChanged"]);
    expect(untouched.calls.some((call) => call.path.startsWith("/v1/admin/gates/"))).toBe(false);
    expect(reads(untouched.calls)).toBe(1);
  });

  it("every halt reason the gate writes has its own two sentences, and an unknown one names its code", async () => {
    const sentences = new Set<string>();
    for (const reason of GATE_HALT_REASONS) {
      for (const part of ["why", "check"]) {
        const text = S[`staff.gates.halt.${reason}.${part}`];
        expect(text, `${reason}.${part}`).toBeTruthy();
        expect(text!, `${reason}.${part}`).not.toMatch(/\$|\bUSD\b|\d+\.\d\d/u);
        sentences.add(text!);
      }
    }
    expect(sentences.size).toBe(GATE_HALT_REASONS.length * 2);
    await mount(server({ gates: [gate("deepinfra", { state: "halted", reason: "some_new_reason", halted_at: HALTED_AT })] }));
    expect(block("deepinfra").querySelector("[data-gate-why]")?.textContent).toBe("The gate stopped for a reason this page does not know (some_new_reason).");
    expect(block("deepinfra").querySelector("[data-gate-check]")?.textContent).toBe(S["staff.gates.halt.other.check"]);
  });

  it("the Romanian catalogue holds every key of the tab, with the same English words until it is translated", () => {
    const ro = romanian as Readonly<Record<string, string>>;
    const keys = Object.keys(S).filter((key) => key.startsWith("staff.gates."));
    expect(keys.length).toBeGreaterThan(90);
    // The one sentence written in both languages at once.
    for (const key of keys.filter((name) => name !== "staff.gates.waitingOff")) expect(ro[key], key).toBe(S[key]);
    expect(ro["staff.gates.waitingOff"]).toMatch(/^Acum dezbaterile nu așteaptă la rând: poarta companiei \{company\}/u);
  });

  it("the server command wraps on a phone instead of running past the page's edge", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/60-staff.css"), "utf8");
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    const box = document.createElement("div");
    box.className = "sf-cmd";
    const code = document.createElement("code");
    code.className = "sf-cmdT";
    box.append(code);
    document.body.append(box);
    expect(getComputedStyle(box).flexWrap).toBe("wrap");
    expect(getComputedStyle(code).overflowWrap).toBe("anywhere");
    expect(getComputedStyle(code).minWidth).toBe("0px");
    style.remove();
  });
});
