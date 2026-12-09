// @vitest-environment jsdom
// The team tools' lock on the Team page (migration 0245), drawn under the key's panel: nothing at all where the server cannot start
// the hour itself (and nothing asked); after the key touch, while locked, one ask and "Unlocking the team tools", then "unlocked
// until HH:MM"; after the hour, the lock and a button for one more touch, which touches the key again and asks again; the day's
// limit without a button; a stale touch and a refusal in plain words. The audit list names the hour's own row.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type ToolsUnlockState } from "@debateai/contract";
import { StaffAccessPanel } from "../../apps/ui/components/StaffAccessPanel.js";
import { createStaffApiClient } from "../../apps/ui/lib/staffApi.js";
import type { ToolsUnlockClient } from "../../apps/ui/lib/toolsUnlockApi.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import staffEnglish from "../../apps/ui/messages/en/staff.json";
import staffRomanian from "../../apps/ui/messages/ro/staff.json";

const selfId = "11111111-1111-4111-8111-111111111111";
const handle = "a".repeat(43), expires = "2099-01-01T00:00:00.000Z";
const credential = { id: "aA", rawId: "aA", type: "public-key" as const, response: { clientDataJSON: "aA", authenticatorData: "aA", signature: "aA", userHandle: null }, clientExtensionResults: {} };
const options = { challenge_handle: handle, options: { challenge: handle, rpId: "app.test", timeout: 300000, userVerification: "required", allowCredentials: [{ id: "aA", type: "public-key" }] } };
const enrollment = { user_id: selfId, readiness: { account_active: true, email_verified: true, totp_active: true, security_hold: false, verified_credential_count: 2, owner_credential_requirement_met: true, delegated_credential_requirement_met: true } };
const E = staffEnglish as Record<string, string>;
const LOCKED: ToolsUnlockState = { state: "LOCKED", until: null, used_today: 0, day_limit: 10 };
const UNLOCKING: ToolsUnlockState = { state: "UNLOCKING", until: null, used_today: 1, day_limit: 10 };

let root: Root, host: HTMLDivElement, paths: string[], audit: unknown[];
const content = () => host.textContent ?? "";
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
async function click(label: string) { const b = button(label); expect(b, label).toBeDefined(); await act(async () => b!.click()); }
async function settle() { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); }

function staffClient() {
  return createStaffApiClient({ browser: { authenticate: async () => credential, register: async () => { throw Error("unused"); }, cancel() { } }, fetchImplementation: (async (input) => {
    const path = String(input);
    paths.push(path);
    if (path.endsWith("/enrollment")) return Response.json(enrollment);
    if (path.endsWith("/options")) return Response.json(options);
    if (path.endsWith("/elevation/verify")) return Response.json({ staff_id: selfId, capabilities: ["AUDIT_READ"], grant_revision: 0, expires_at: expires });
    if (path.includes("/audit?")) return Response.json({ events: audit, next_cursor: null, order: "RECORDED_AT_ID_ASC" });
    return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  }) as typeof fetch });
}

/** A lock that answers `reads` in turn (the last one again after the end) and `asks` in turn; an Error is thrown. */
function lock(reads: readonly (ToolsUnlockState | Error)[], asks: readonly (ToolsUnlockState | Error)[] = []) {
  const calls: string[] = [];
  let read = 0, ask = 0;
  const next = (list: readonly (ToolsUnlockState | Error)[], at: number) => { const value = list[Math.min(at, list.length - 1)]!; return value instanceof Error ? Promise.reject(value) : Promise.resolve(value); };
  const client = { cancel() { }, read: () => { calls.push("read"); return next(reads, read++); }, ask: () => { calls.push("ask"); return next(asks, ask++); } } as unknown as ToolsUnlockClient;
  return { client, calls };
}
const refused = (status: number, serverCode: string) => new ContractHttpError(status === 404 ? "SERVER_FAILURE" : "UNPROCESSABLE", status, "STAFF_REQUEST_FAILED", serverCode);

async function mount(client?: ToolsUnlockClient) {
  await act(async () => root.render(<StaffAccessPanel client={staffClient()} {...(client === undefined ? {} : { toolsUnlockClient: client })}/>));
  await settle();
}
const touch = async () => { await click(E["staff.elevate"]!); await settle(); };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  history.replaceState(null, "", "/admin/team");
  paths = []; audit = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("where the server cannot start the hour itself", () => {
  it("nothing is drawn and nothing is asked; without the line the page asks exactly what it asked before", async () => {
    const off = lock([refused(404, "NOT_FOUND")]);
    await mount(off.client);
    await touch();
    expect(off.calls).toEqual(["read"]);
    expect(host.querySelector("[data-tools-unlock]")).toBeNull();
    expect(content()).not.toContain(E["staff.toolsUnlock.locked"]);
    // The page without the line (the Team page's own switch off): the same requests as before this change.
    await act(async () => root.unmount());
    root = createRoot(host); paths = [];
    await mount();
    await touch();
    expect(paths.every((path) => !path.includes("tools-unlock"))).toBe(true);
    expect(host.querySelector("[data-tools-unlock]")).toBeNull();
  });
});

describe("after the key touch", () => {
  it("locked: one ask, 'being unlocked, about a minute', then 'unlocked until HH:MM' once the hour runs", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const until = new Date(Date.now() + 60 * 60_000).toISOString();
    const here = lock([LOCKED, { state: "UNLOCKED", until, used_today: 1, day_limit: 10 }], [UNLOCKING]);
    await mount(here.client);
    await touch();
    expect(here.calls).toEqual(["read", "ask"]);
    expect(host.querySelector("[data-tools-unlock]")?.getAttribute("data-tools-unlock")).toBe("UNLOCKING");
    expect(content()).toContain(E["staff.toolsUnlock.unlocking"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await settle();
    expect(host.querySelector("[data-tools-unlock]")?.getAttribute("data-tools-unlock")).toBe("UNLOCKED");
    expect(content()).toContain(E["staff.toolsUnlock.unlockedUntil"]!.replace("{time}", formatDate("en", until, { hour: "2-digit", minute: "2-digit" })));
    expect(here.calls).toEqual(["read", "ask", "read"]);
  });

  it("already unlocked by hand: no ask, and no end time is guessed", async () => {
    const here = lock([{ state: "UNLOCKED", until: null, used_today: 0, day_limit: 10 }]);
    await mount(here.client);
    await touch();
    expect(here.calls).toEqual(["read"]);
    expect(content()).toContain(E["staff.toolsUnlock.unlocked"]);
  });

  it("after the hour: the lock, why, and one more touch of the key, which touches it again and asks again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const until = new Date(Date.now() + 1_000).toISOString();
    const here = lock([{ state: "UNLOCKED", until, used_today: 1, day_limit: 10 }, LOCKED, LOCKED], [UNLOCKING]);
    await mount(here.client);
    await touch();
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    await settle();
    expect(host.querySelector("[data-tools-unlock]")?.getAttribute("data-tools-unlock")).toBe("LOCKED");
    expect(content()).toContain(E["staff.toolsUnlock.locked"]);
    expect(content()).toContain(E["staff.toolsUnlock.ended"]);
    const elevations = paths.filter((path) => path.endsWith("/elevation/verify")).length;
    await click(E["staff.toolsUnlock.again"]!);
    await settle();
    expect(paths.filter((path) => path.endsWith("/elevation/verify"))).toHaveLength(elevations + 1);
    expect(here.calls.slice(-2)).toEqual(["read", "ask"]);
    expect(content()).toContain(E["staff.toolsUnlock.unlocking"]);
  });

  it("at the day's limit: said plainly, with no button", async () => {
    const here = lock([{ state: "LOCKED", until: null, used_today: 10, day_limit: 10 }]);
    await mount(here.client);
    await touch();
    expect(here.calls).toEqual(["read"]);
    expect(content()).toContain(E["staff.toolsUnlock.dayLimit"]!.replace("{count}", "10"));
    expect(button(E["staff.toolsUnlock.again"]!)).toBeUndefined();
  });

  it("a touch the server finds too old, the day's limit reached meanwhile, and a refusal each say so; the first and last offer one more touch", async () => {
    for (const [failure, key, offered] of [[refused(409, "TOOLS_UNLOCK_TOUCH_STALE"), "staff.toolsUnlock.stale", true],
      [refused(429, "TOOLS_UNLOCK_DAY_LIMIT"), null, false], [refused(503, "TOOLS_UNLOCK_UNAVAILABLE"), "staff.toolsUnlock.refused", true]] as const) {
      await act(async () => root.unmount());
      root = createRoot(host); paths = [];
      const here = lock([LOCKED], [failure]);
      await mount(here.client);
      await touch();
      expect(here.calls).toEqual(["read", "ask"]);
      expect(content()).toContain(key === null ? E["staff.toolsUnlock.dayLimit"]!.replace("{count}", "10") : E[key]);
      expect(button(E["staff.toolsUnlock.again"]!) !== undefined).toBe(offered);
    }
  });
});

describe("the line never keeps a team session alive, and never shows what it can no longer know", () => {
  it("an hour started by hand is not read again on a schedule: half an hour later the line has made no read of its own", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const here = lock([{ state: "UNLOCKED", until: null, used_today: 0, day_limit: 10 }]);
    await mount(here.client);
    await touch();
    expect(here.calls).toEqual(["read"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(30 * 60_000); });
    await settle();
    expect(here.calls).toEqual(["read"]);
    expect(content()).toContain(E["staff.toolsUnlock.unlocked"]);
  });

  it("being unlocked is read every few seconds for at most five minutes; then the line stops reading and offers one more touch", async () => {
    // The page's clock moves with the timers here: the five minutes are counted on it.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const here = lock([LOCKED, UNLOCKING], [UNLOCKING]);
    await mount(here.client);
    await touch();
    for (let second = 0; second < 10 * 60; second += 5) await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await settle();
    const reads = here.calls.filter((call) => call === "read").length;
    // The read after the touch, then one every five seconds for five minutes.
    expect(reads).toBeLessThanOrEqual(1 + 60);
    expect(reads).toBeGreaterThan(50);
    expect(host.querySelector("[data-tools-unlock]")?.getAttribute("data-tools-unlock")).toBe("LOCKED");
    expect(content()).toContain(E["staff.toolsUnlock.notFinished"]);
    expect(button(E["staff.toolsUnlock.again"]!)).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(30 * 60_000); });
    expect(here.calls.filter((call) => call === "read")).toHaveLength(reads);
  });

  it("a read that fails at the hour's end (the team session ended) shows the lock and one more touch, never the old end time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const until = new Date(Date.now() + 1_000).toISOString();
    const shown = E["staff.toolsUnlock.unlockedUntil"]!.replace("{time}", formatDate("en", until, { hour: "2-digit", minute: "2-digit" }));
    const here = lock([{ state: "UNLOCKED", until, used_today: 1, day_limit: 10 }, refused(401, "STAFF_AUTHORITY_INVALID")]);
    await mount(here.client);
    await touch();
    expect(content()).toContain(shown);
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    await settle();
    expect(here.calls).toEqual(["read", "read"]);
    expect(content()).not.toContain(shown);
    expect(host.querySelector("[data-tools-unlock]")?.getAttribute("data-tools-unlock")).toBe("LOCKED");
    expect(content()).toContain(E["staff.toolsUnlock.ended"]);
    expect(button(E["staff.toolsUnlock.again"]!)).toBeDefined();
    // And nothing more is read by itself.
    await act(async () => { await vi.advanceTimersByTimeAsync(30 * 60_000); });
    expect(here.calls).toEqual(["read", "read"]);
  });

  it("a read that fails while the hour is being started stops the line rather than leave it saying so", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const here = lock([LOCKED, refused(401, "STAFF_AUTHORITY_INVALID")], [UNLOCKING]);
    await mount(here.client);
    await touch();
    expect(content()).toContain(E["staff.toolsUnlock.unlocking"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await settle();
    expect(host.querySelector("[data-tools-unlock]")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(here.calls).toEqual(["read", "ask", "read"]);
  });
});

describe("after an hour asked by a key touch, the tools may lock a little later than its end", () => {
  const hourThatEnds = () => ({ state: "UNLOCKED" as const, until: new Date(Date.now() + 1_000).toISOString(), used_today: 1, day_limit: 10 });
  const stillOpen: ToolsUnlockState = { state: "UNLOCKED", until: null, used_today: 1, day_limit: 10 };

  it("still unlocked at the end: read again every half minute; locked at the second read again, the lock and one more touch", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const here = lock([hourThatEnds(), stillOpen, stillOpen, LOCKED]);
    await mount(here.client);
    await touch();
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    await settle();
    expect(here.calls).toEqual(["read", "read"]);
    expect(content()).toContain(E["staff.toolsUnlock.unlocked"]);
    for (let n = 0; n < 2; n++) { await act(async () => { await vi.advanceTimersByTimeAsync(30_000); }); await settle(); }
    expect(here.calls).toEqual(["read", "read", "read", "read"]);
    expect(host.querySelector("[data-tools-unlock]")?.getAttribute("data-tools-unlock")).toBe("LOCKED");
    expect(content()).toContain(E["staff.toolsUnlock.ended"]);
    expect(button(E["staff.toolsUnlock.again"]!)).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(30 * 60_000); });
    expect(here.calls).toHaveLength(4);
  });

  it("still unlocked after the last read again (an hour started by hand): plain 'unlocked', and nothing more is read", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const here = lock([hourThatEnds(), stillOpen]);
    await mount(here.client);
    await touch();
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    for (let n = 0; n < 10; n++) { await act(async () => { await vi.advanceTimersByTimeAsync(30_000); }); await settle(); }
    // The read after the touch, the read at the hour's end, and six more half a minute apart: three minutes at most.
    expect(here.calls).toHaveLength(1 + 1 + 6);
    expect(host.querySelector("[data-tools-unlock]")?.getAttribute("data-tools-unlock")).toBe("UNLOCKED");
    expect(content()).toContain(E["staff.toolsUnlock.unlocked"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(60 * 60_000); });
    expect(here.calls).toHaveLength(8);
  });
});

describe("the texts and the audit list", () => {
  it("English and Romanian hold the same keys; the Romanian buttons speak formally", () => {
    const keys = Object.keys(E).filter((key) => key.startsWith("staff.toolsUnlock.") || key === "staff.event.TEAM_TOOLS_UNLOCK_ASKED").sort();
    expect(keys).toHaveLength(11);
    const ro = staffRomanian as Record<string, string>;
    expect(Object.keys(ro).filter((key) => key.startsWith("staff.toolsUnlock.") || key === "staff.event.TEAM_TOOLS_UNLOCK_ASKED").sort()).toEqual(keys);
    for (const key of ["staff.toolsUnlock.again", "staff.toolsUnlock.stale", "staff.toolsUnlock.notFinished", "staff.toolsUnlock.refused"])
      expect(ro[key], key).toMatch(/Atingeți|Încercați/u);
    for (const key of keys) expect(ro[key], key).not.toMatch(/(?<![\p{L}-])(?:atinge|încearcă|ta|tău|te)(?![\p{L}])/iu);
  });

  it("the ask's audit row reads as the ask, not as a change of permissions; a row like it in any other way does not", async () => {
    const otherId = "44444444-4444-4444-8444-444444444444";
    const row = (id: string, actor: string, subject: string | null, reason: Record<string, unknown>) => ({ event_id: id, actor_staff_id: actor,
      subject_staff_id: subject, event: "GRANTS_CHANGED", recorded_at: "2026-12-09T10:00:00.000Z", reason, delivery_state: "DELIVERED" });
    audit = [
      row("22222222-2222-4222-8222-222222222222", selfId, selfId, { code: "SECURITY_RESPONSE", ticket_ref: "team-tools-unlock" }),
      row("33333333-3333-4333-8333-333333333333", selfId, selfId, { code: "GRANT_CHANGE" }),
      // The same reference on a change of another member's permissions, or under another reason: a change of permissions.
      row("55555555-5555-4555-8555-555555555555", selfId, otherId, { code: "SECURITY_RESPONSE", ticket_ref: "team-tools-unlock" }),
      row("66666666-6666-4666-8666-666666666666", selfId, selfId, { code: "GRANT_CHANGE", ticket_ref: "team-tools-unlock" })
    ];
    await mount();
    await touch();
    const rows = [...host.querySelectorAll("[data-staff-audit-event]")].map((tr) => tr.querySelector("td")?.textContent);
    expect(rows).toEqual([E["staff.event.TEAM_TOOLS_UNLOCK_ASKED"], E["staff.event.GRANTS_CHANGED"], E["staff.event.GRANTS_CHANGED"], E["staff.event.GRANTS_CHANGED"]]);
    expect(E["staff.event.TEAM_TOOLS_UNLOCK_ASKED"]).toBe("A key touch asked to unlock the team tools");
  });
});
