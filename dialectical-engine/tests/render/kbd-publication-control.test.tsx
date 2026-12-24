// @vitest-environment jsdom
// Keyboard-only check (2026-10-22): every control on the debate's Visibility card swaps itself out — Publish… opens a
// form in its place, the form's Cancel brings the button back, a finished publish takes Publish… away (the debate stays public), the
// security check's Cancel unmounts it — and focus fell to <body> each time. It now lands on what replaced the
// control, on the control that opened the check, or on the card's heading.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicationControl } from "../../apps/ui/components/PublicationControl.js";
import pub from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { deleteEndingsOf } from "../../apps/ui/lib/v4/deleteEndings.js";

const runId = "11111111-1111-4111-8111-111111111111";
const methods = { methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] };
const client = (overrides: Record<string, unknown> = {}) => ({
  readRunVisibility: vi.fn(async () => ({ state: "PRIVATE" as const, public_ref: null })),
  // synthesis-flag S02: the control reads the debate's review state beside its visibility (an unflagged debate here).
  readPublicationReview: vi.fn(async () => ({ flagged: false, state: "NONE", categories: [], asks_used: 0, may_ask: false, refusal: null })),
  publishRun: vi.fn(async () => ({ state: "PUBLISHED" as const, public_ref: "22222222-2222-4222-8222-222222222222" })),
  deletePrivateDebate: vi.fn(async () => ({ status: "CLEANED" as const })),
  readDebateDeletion: vi.fn(async () => ({ state: "MARKED" as const, asked_at: "2026-12-24T09:00:00.000Z" })),
  authMethods: vi.fn(async () => methods),
  stepUp: vi.fn(async (_password: string, _code: string, authorization: Record<string, string>) => ({
    status: "step_up_complete", csrf_token: "c".repeat(43),
    step_up_grant: { ...authorization, token: "g".repeat(43), expires_at: new Date(Date.now() + 300_000).toISOString() }
  })),
  ...overrides
});
let root: Root | null = null;
async function settle() { await act(async () => { for (let index = 0; index < 6; index += 1) await Promise.resolve(); }); }
async function mount(api: ReturnType<typeof client>) {
  const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => { root!.render(<PublicationControl runId={runId} client={api as never} catalog={pub}/>); }); await settle();
}
function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
  expect(found, `missing button ${label}`).toBeDefined();
  return found as HTMLButtonElement;
}
/** A keyboard press: the control holds focus, then activates. */
async function press(target: HTMLElement) { target.focus(); expect(document.activeElement).toBe(target); await act(async () => { target.click(); }); await settle(); }
/** The security check's own Cancel (the publish and delete forms have a Cancel of their own). */
const checkCancel = () => [...document.querySelectorAll<HTMLButtonElement>(".authSecurityConfirmation button")].find((node) => node.textContent === "Cancel")!;
const checkbox = (label: string) => [...document.querySelectorAll("label")].find((node) => node.textContent?.includes(label))!.querySelector("input")!;
async function type(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
}
/** The security check's password-and-code way: the catalogue says "Password · 6-digit authentication code"; the
 *  redesign draws the two parts with a comma. Publishing offers it as a button; deleting, in the classic page's delete
 *  dialog (15-classic ClassicDelete), as a radio. */
const passwordWay = (): HTMLElement => {
  const words = /^Password[ ,·]+6-digit authentication code$/u;
  const found = [...document.querySelectorAll("button")].find((candidate) => words.test(candidate.textContent?.trim() ?? ""))
    ?? [...document.querySelectorAll("label.rad")].find((candidate) => words.test(candidate.textContent?.trim() ?? ""))?.querySelector<HTMLInputElement>('input[type="radio"]')
    ?? undefined;
  expect(found, "missing the password and code way").toBeDefined();
  return found as HTMLElement;
};
/** The card's status line (design 15-classic): the catalogue's "Private — …" is drawn as a bold "Private:" and the rest. */
const statusParts = (line: string): string[] => line.split(/\s[\u2014\u2013]\s/u);
async function prove() {
  await press(passwordWay());
  await type('[name="security-password"]', "correct horse");
  await type('[name="security-code"]', "123456");
}
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); });
afterEach(async () => { if (root !== null) await act(async () => root!.unmount()); root = null; document.body.replaceChildren(); vi.unstubAllGlobals(); });

describe("publishing", () => {
  it("Publish… lands on the form's acknowledgement, and the form's Cancel lands on Publish… again", async () => {
    await mount(client());
    await press(button(pub["public.publication.publishEllipsis"]));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(checkbox(pub["public.publication.acknowledgePublish"]));
    await press(button(pub["public.publication.cancel"]));
    expect(document.activeElement).toBe(button(pub["public.publication.publishEllipsis"]));
  });

  it("Cancel on the security check returns focus to Publish publicly", async () => {
    await mount(client());
    await press(button(pub["public.publication.publishEllipsis"]));
    await press(checkbox(pub["public.publication.acknowledgePublish"]));
    await press(button(pub["public.publication.publishPublicly"]));
    expect(document.querySelector(".authSecurityConfirmation")).not.toBeNull();
    await press(checkCancel());
    expect(document.querySelector(".authSecurityConfirmation")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(button(pub["public.publication.publishPublicly"]));
  });

  it("a finished publish lands on the card's heading: nothing replaces the form, a public debate stays public", async () => {
    const api = client();
    await mount(api);
    await press(button(pub["public.publication.publishEllipsis"]));
    await press(checkbox(pub["public.publication.acknowledgePublish"]));
    await press(button(pub["public.publication.publishPublicly"]));
    await prove();
    expect(api.publishRun).toHaveBeenCalled();
    expect(document.body.textContent).toContain(pub["public.publication.publishedSuccess"]);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.querySelector("section h2"));
    expect([...document.querySelectorAll("section button")]).toEqual([]);
  });

  it("a published debate says it is public and offers no way to take it back (owner decision 13)", async () => {
    await mount(client({ readRunVisibility: vi.fn(async () => ({ state: "PUBLISHED" as const, public_ref: "22222222-2222-4222-8222-222222222222" })) }));
    for (const part of statusParts(pub["public.publication.publishedStatus"])) expect(document.body.textContent).toContain(part);
    expect(document.querySelector('a[href="/public/debate/22222222-2222-4222-8222-222222222222"]')).not.toBeNull();
    expect([...document.querySelectorAll("section button")]).toEqual([]);
  });

  it("a dig says it is private and offers no Publish…, no review of a flagged synthesis (security review F2: a dig is never published) and no Delete (a dig goes with its debate)", async () => {
    const api = client({
      readRunVisibility: vi.fn(async () => ({ state: "PRIVATE" as const, public_ref: null, dig: true })),
      readPublicationReview: vi.fn(async () => ({ flagged: true, state: "NONE", categories: ["HATE_SPEECH"], asks_used: 0, may_ask: true, refusal: null }))
    });
    await mount(api);
    for (const part of statusParts(pub["public.publication.privateStatus"])) expect(document.body.textContent).toContain(part);
    expect(document.body.textContent).not.toContain(pub["public.publicationReview.askButton"]);
    expect([...document.querySelectorAll("section button")]).toEqual([]);
    expect(document.body.textContent).not.toContain(pub["public.publication.deleteHeading"]);
    expect(api.publishRun).not.toHaveBeenCalled();
    expect(api.deletePrivateDebate).not.toHaveBeenCalled();
  });
});

describe("deleting a private debate", () => {
  it.each([
    ["DIG_NOT_DELETABLE", 409, "notOffered"],
    ["DEBATE_MUST_BE_PRIVATE", 409, "wentPublic"],
    ["ACCOUNT_ERASURE_UNAVAILABLE", 503, "switchedOff"]
  ] as const)("a delete the server refuses with %s ends with the debate page's plain sentence", async (code, status, ending) => {
    const { ContractHttpError } = await import("@debateai/contract");
    const endings = deleteEndingsOf(v4);
    const api = client({ deletePrivateDebate: vi.fn(async () => { throw new ContractHttpError("HTTP_ERROR" as never, status, "x", code); }) });
    const host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    await act(async () => { root!.render(<PublicationControl runId={runId} client={api as never} catalog={pub} deleteEndings={endings}/>); }); await settle();
    await press(button(pub["public.publication.deletePrivateEllipsis"]));
    await press(checkbox(pub["public.publication.deleteAcknowledgement"]));
    await press(button(pub["public.publication.permanentlyDelete"]));
    await press(passwordWay());
    await type('input[autocomplete="current-password"]', "test-password");
    await type('input[autocomplete="one-time-code"]', "123456");
    await press([...document.querySelectorAll<HTMLButtonElement>(".authSecurityConfirmation button")].find((node) => /confirm/iu.test(node.textContent ?? ""))!);
    expect(api.deletePrivateDebate).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain(endings[ending]);
    expect(document.body.textContent).not.toContain(pub["public.publication.deletionUnauthorized"]);
  });

  it("Delete private debate… lands on its acknowledgement, and Cancel lands on the button again", async () => {
    await mount(client());
    await press(button(pub["public.publication.deletePrivateEllipsis"]));
    expect(document.activeElement).toBe(checkbox(pub["public.publication.deleteAcknowledgement"]));
    await press([...document.querySelectorAll("form")].at(-1)!.querySelector<HTMLButtonElement>('button[type="button"]')!);
    expect(document.activeElement).toBe(button(pub["public.publication.deletePrivateEllipsis"]));
  });

  it("Cancel on the security check returns focus to Delete private debate", async () => {
    await mount(client());
    await press(button(pub["public.publication.deletePrivateEllipsis"]));
    await press(checkbox(pub["public.publication.deleteAcknowledgement"]));
    await press(button(pub["public.publication.permanentlyDelete"]));
    expect(document.querySelector(".authSecurityConfirmation")).not.toBeNull();
    await press(checkCancel());
    expect(document.querySelector(".authSecurityConfirmation")).toBeNull();
    expect(document.activeElement).toBe(button(pub["public.publication.permanentlyDelete"]));
  });

  it("a finished deletion lands on the tombstone's heading", async () => {
    await mount(client());
    await press(button(pub["public.publication.deletePrivateEllipsis"]));
    await press(checkbox(pub["public.publication.deleteAcknowledgement"]));
    await press(button(pub["public.publication.permanentlyDelete"]));
    await prove();
    const heading = document.querySelector<HTMLHeadingElement>("h2")!;
    expect(heading.textContent).toBe(pub["public.publication.privateDeletedHeading"]);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(heading);
  });

  it("a pending deletion, whose button is now disabled, lands on the card's heading", async () => {
    await mount(client({ deletePrivateDebate: vi.fn(async () => ({ status: "PENDING" as const })) }));
    await press(button(pub["public.publication.deletePrivateEllipsis"]));
    await press(checkbox(pub["public.publication.deleteAcknowledgement"]));
    await press(button(pub["public.publication.permanentlyDelete"]));
    await prove();
    expect(button(pub["public.publication.deletionPendingShort"]).disabled).toBe(true);
    const heading = document.querySelector<HTMLHeadingElement>("h2")!;
    expect(heading.textContent).toBe(pub["public.publication.visibility"]);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(heading);
  });
});
