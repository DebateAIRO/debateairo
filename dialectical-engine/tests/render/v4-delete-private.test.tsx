// @vitest-environment jsdom

import { act, StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import settings from "../../apps/ui/messages/en/settings.json";
import publicCatalog from "../../apps/ui/messages/en/public.json";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { V4DeletePrivate } from "../../apps/ui/components/v4/V4DeletePrivate.js";
import { V4OwnerHeadLines } from "../../apps/ui/components/v4/V4PublicOwner.js";
import { SecurityActionResume } from "../../apps/ui/components/auth/SecurityActionResume.js";
import { allMapsDeletedHref, deletedNewsOf } from "../../apps/ui/lib/v4/allMaps.js";
import { click, input, mount, unmount } from "./task11-harness.js";
import { installFocusFixup } from "./kbd-focus-fixup.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

/*
 * "Delete this debate" on the owner's own private debate page, with the shapes the real server answers:
 *   - GET /v1/runs/{id}/visibility (apps/api/src/publications.ts readOwnedVisibility) answers PRIVATE or PUBLISHED, `dig: true` on a dig,
 *     `may_publish: true` on the owner's finished private debate that did not run on Free, `public_stage: "KEPT_PRIVATE"` on a Free debate
 *     the check kept private, a `publish_wait`, and 404 on someone else's debate. It names no stage before a Free debate's check, and it
 *     does not read the erasure: a deleted debate still reads PRIVATE.
 *   - DELETE /v1/debates/{id} answers 200 CLEANED (also for a debate already deleted, under a fresh confirmation), 202 PENDING, 409
 *     DEBATE_MUST_BE_PRIVATE or LEGACY_CONTENT_RETAINED, 404 NOT_FOUND, 503 ACCOUNT_ERASURE_UNAVAILABLE.
 * Offered on every debate the read says is private right now (a Free debate waiting for its check included), but a dig or one whose Make
 * public waits for its checks; read again when the dialog opens and before sending;
 * "nothing was deleted" only for a refusal the server states, "being deleted" once any send said PENDING, and "could not confirm" for an
 * answer that is lost or a failure with no refusal of the server's.
 */

const RUN = "11111111-1111-4111-8111-111111111111";
const C = v4 as Record<string, string>;
const P = publicCatalog as Record<string, string>;
const TOKEN = "g".repeat(43);
const PASSWORD_WAY = auth["auth.security.passwordMethod"].split(/\s+·\s+/u).join(", ");
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

/** The owner's finished private debate that did not run on Free, as the server reads it. */
const PAID_PRIVATE = Object.freeze({ state: "PRIVATE", public_ref: null, may_publish: true });
/** Private and no more: a Free debate waiting for its end check, or any debate with failed or queued work. */
const PLAIN_PRIVATE = Object.freeze({ state: "PRIVATE", public_ref: null });
const WAITING = Object.freeze({ state: "PRIVATE", public_ref: null, publish_wait: { state: "WAITING" } });

const http = (status: number, serverCode: string | null) => new ContractHttpError("HTTP_ERROR" as never, status, "x", serverCode);
const notFound = () => http(404, "NOT_FOUND");
const lost = () => new ContractHttpError("NETWORK_FAILURE", 0, "Network failure");
const grant = () => ({ status: "step_up_complete", csrf_token: "c".repeat(43),
  step_up_grant: { action: "DELETE_PRIVATE_DEBATE", target_run_id: RUN, token: TOKEN, expires_at: new Date(Date.now() + 300_000).toISOString() } });

function clientWith(over: Record<string, unknown> = {}) {
  return {
    readRunVisibility: vi.fn().mockResolvedValue(PAID_PRIVATE),
    deletePrivateDebate: vi.fn().mockResolvedValue({ status: "CLEANED" }),
    authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] }),
    stepUp: vi.fn().mockResolvedValue(grant()),
    ...over
  };
}

async function shown(client: ReturnType<typeof clientWith>, { digWorking = false, withDigs = false } = {}) {
  const onDeleted = vi.fn();
  const view = (dig: boolean) => <StrictMode><V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never}
    digWorking={dig} withDigs={withDigs} onDeleted={onDeleted} retryMs={0} /></StrictMode>;
  const { host, root } = await mount(view(digWorking));
  const unfix = installFocusFixup();
  cleanups.push(async () => { unfix(); await unmount(root, host); });
  /** The page now says a dig is (or is no longer) at work. */
  const digNow = (dig: boolean) => act(async () => root.render(view(dig)));
  return { host, onDeleted, digNow };
}

const dialog = () => document.querySelector<HTMLElement>("[data-delete-private-dialog]");
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const refused = () => dialog()?.querySelector("[data-delete-private-refused]");

/** Opens the dialog and waits for its fresh read. */
async function openIt(host: HTMLElement): Promise<void> {
  await click(host, C["v4.deletePrivate.open"]!);
  await settle();
}
/** Ticks the acknowledgement and presses Delete: the security check is open. */
async function toConfirm(host: HTMLElement): Promise<void> {
  await openIt(host);
  await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
  await click(document.body, P["public.publication.permanentlyDelete"]!);
}
/** Confirms with a password and code. */
async function prove(): Promise<void> {
  await click(document.body, PASSWORD_WAY);
  await input(document.body, "[name=security-password]", "test-password");
  await input(document.body, "[name=security-code]", "123456");
  await settle();
}
async function deleteIt(host: HTMLElement): Promise<void> {
  await toConfirm(host);
  await prove();
}

describe("the tab goes to Google for the sign-in and comes back", () => {
  it("the warning is open again, not ticked, and nothing was deleted: the person confirms once more", async () => {
    window.history.replaceState(null, "", `/debates/${RUN}`);
    const { host } = await shown(clientWith());
    await toConfirm(host);
    const client = clientWith();
    const trip = await toGoogleAndBack({ purpose: "CONFIRM", leave: async () => { while (cleanups.length) await cleanups.pop()!(); }, load: async () => { await shown(client); await settle(); } });
    expect([trip.left, trip.after]).toEqual([true, null]);
    expect(document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.checked).toBe(false);
    expect([client.stepUp.mock.calls, client.deletePrivateDebate.mock.calls]).toEqual([[], []]);
  });

  it("too long after the press: no dialog opens by itself", async () => {
    window.history.replaceState(null, "", `/debates/${RUN}`);
    const { host } = await shown(clientWith());
    await toConfirm(host);
    await toGoogleAndBack({ purpose: "CONFIRM", pressedAtMs: Date.now() - 31 * 60_000, leave: async () => { while (cleanups.length) await cleanups.pop()!(); }, load: async () => { await shown(clientWith()); await settle(); } });
    expect(dialog()).toBeNull();
  });
});

describe("where Delete is offered (the visibility read as the server sends it)", () => {
  it.each([
    ["the owner's finished private debate the read offers Make public on", PAID_PRIVATE],
    ["a private debate the read says nothing more of (a Free debate waiting for its check, or failed or queued work)", PLAIN_PRIVATE],
    ["a Free debate the check kept private", { state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE" }],
    ["a debate whose last Make public ended without publishing", { state: "PRIVATE", public_ref: null, publish_wait: { state: "NOT_CHECKED" } }]
  ])("on %s: one quiet line", async (_name, read) => {
    const { host } = await shown(clientWith({ readRunVisibility: vi.fn().mockResolvedValue(read) }));
    const open = host.querySelector<HTMLButtonElement>("[data-delete-private-open]");
    expect(open?.textContent).toBe(C["v4.deletePrivate.open"]);
    expect(open?.className).toContain("link");
  });

  it.each([
    ["a public debate", { state: "PUBLISHED", public_ref: "22222222-2222-4222-8222-222222222222" }],
    ["a debate whose Make public waits for its checks", WAITING],
    ["a dig, by the read's own word", { state: "PRIVATE", public_ref: null, dig: true }],
    ["a dig the read would offer Make public on", { state: "PRIVATE", public_ref: null, dig: true, may_publish: true }]
  ])("not on %s", async (_name, read) => {
    const { host } = await shown(clientWith({ readRunVisibility: vi.fn().mockResolvedValue(read) }));
    expect(host.querySelector("[data-delete-private]")).toBeNull();
    expect(host.textContent).toBe("");
  });

  it("not on someone else's debate (the owner-only read answers 404)", async () => {
    const { host } = await shown(clientWith({ readRunVisibility: vi.fn().mockRejectedValue(http(404, "RUN_NOT_FOUND")) }));
    expect(host.querySelector("[data-delete-private]")).toBeNull();
    expect(host.textContent).toBe("");
  });

  it("the owner's head lines draw it under the mark", async () => {
    const { host, root } = await mount(<V4OwnerHeadLines stage={null} catalog={C} makePublic={<p data-mark="">Private</p>}
      deletePrivate={<p data-delete="">Delete</p>} />);
    cleanups.push(() => unmount(root, host));
    expect([...host.children].map((child) => child.hasAttribute("data-mark") ? "mark" : "delete")).toEqual(["mark", "delete"]);
  });
});

describe("the dialog", () => {
  it("shows the older page's warning and asks for its acknowledgement before Delete can be pressed; Cancel sends nothing", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    await openIt(host);
    const open = dialog()!;
    expect(open.getAttribute("data-delete-private-step")).toBe("WARN");
    expect(open.textContent).toContain(P["public.publication.deleteHeading"]);
    expect(open.textContent).toContain(P["public.publication.deleteExplanation"]);
    expect(open.textContent).toContain(P["public.publication.deleteAcknowledgement"]);
    expect(open.querySelector<HTMLButtonElement>("[data-delete-private-press]")!.disabled).toBe(true);
    // A debate the page knows no dig of says nothing about digs.
    expect(open.querySelector("[data-delete-private-digs]")).toBeNull();
    expect(open.textContent).not.toContain(C["v4.deletePrivate.digsToo"]);
    await click(document.body, P["public.publication.cancel"]!);
    expect(dialog()).toBeNull();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
  });

  it("a debate with digs: the warning says, in a plain sentence, that its digs are deleted with it; the rest is unchanged", async () => {
    const client = clientWith();
    const { host } = await shown(client, { withDigs: true });
    await openIt(host);
    const open = dialog()!;
    expect(open.getAttribute("data-delete-private-step")).toBe("WARN");
    expect(open.querySelector("[data-delete-private-digs]")?.textContent).toBe(C["v4.deletePrivate.digsToo"]);
    expect(open.textContent).toContain(P["public.publication.deleteExplanation"]);
    expect(open.querySelector<HTMLButtonElement>("[data-delete-private-press]")!.disabled).toBe(true);
    await click(document.body, P["public.publication.cancel"]!);
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
  });

  it("asks the security check for DELETE_PRIVATE_DEBATE on this debate, and Cancel there deletes nothing", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    await toConfirm(host);
    expect(dialog()!.getAttribute("data-delete-private-step")).toBe("CONFIRM");
    await click(document.body, PASSWORD_WAY);
    await click(document.body, auth["auth.security.cancel"]);
    expect(dialog()).toBeNull();
    expect(host.querySelector("[data-delete-private-said]")?.textContent).toBe(C["v4.deletePrivate.cancelled"]);
    expect(client.stepUp).not.toHaveBeenCalled();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    await deleteIt(host);
    expect(client.stepUp).toHaveBeenCalledWith("test-password", "123456", { action: "DELETE_PRIVATE_DEBATE", target_run_id: RUN });
  });

  it("reads again as it opens: a debate whose Make public now waits for its checks is not deleted, and the line goes", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    client.readRunVisibility.mockResolvedValue(WAITING);
    await openIt(host);
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe("PUBLISH_WAITING");
    expect(refused()?.textContent).toBe(C["v4.deletePrivate.publishWaiting"]);
    expect(dialog()!.querySelector("[data-delete-private-confirm]")).toBeNull();
    await click(document.body, C["v4.deletePrivate.close"]!);
    expect(host.querySelector("[data-delete-private-open]")).toBeNull();
  });

  it("a read that fails as it opens: no warning, no security check, a plain sentence", async () => {
    const client = clientWith();
    const { host, onDeleted } = await shown(client);
    client.readRunVisibility.mockRejectedValue(lost());
    await openIt(host);
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe("READ_FAILED");
    expect(refused()?.textContent).toBe(C["v4.deletePrivate.readFailed"]);
    expect(dialog()!.querySelector("[data-delete-private-confirm], [data-delete-private-ack]")).toBeNull();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    await click(document.body, C["v4.deletePrivate.close"]!);
    expect(host.querySelector("[data-delete-private-open]")).not.toBeNull();
  });

  it("reads again just before sending: a debate that went public meanwhile is not sent, and the confirmation stays unused", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    await toConfirm(host);
    client.readRunVisibility.mockResolvedValue({ state: "PUBLISHED", public_ref: "22222222-2222-4222-8222-222222222222" });
    await prove();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(refused()?.textContent).toBe(P["public.publication.mustBePrivate"]);
  });

  it("a read that fails just before sending sends nothing", async () => {
    const client = clientWith();
    const { host, onDeleted } = await shown(client);
    await toConfirm(host);
    client.readRunVisibility.mockRejectedValue(lost());
    await prove();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(refused()?.textContent).toBe(C["v4.deletePrivate.readFailed"]);
  });

  it("while a dig of the debate works, says to wait for it and offers no Delete", async () => {
    const { host } = await shown(clientWith(), { digWorking: true });
    await openIt(host);
    expect(dialog()!.querySelector("[data-delete-private-dig-working]")?.textContent).toBe(C["v4.deletePrivate.digWorking"]);
    expect(dialog()!.querySelector("[data-delete-private-press]")).toBeNull();
    expect(dialog()!.querySelector("[data-delete-private-ack]")).toBeNull();
  });

  it("a dig that starts while the security check is open takes the check away, and nothing can be sent", async () => {
    const client = clientWith();
    const { host, digNow } = await shown(client);
    await toConfirm(host);
    expect(dialog()!.querySelector("[data-delete-private-confirm]")).not.toBeNull();
    await digNow(true);
    expect(dialog()!.querySelector("[data-delete-private-confirm]")).toBeNull();
    expect(dialog()!.querySelector("[data-delete-private-dig-working]")?.textContent).toBe(C["v4.deletePrivate.digWorking"]);
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
  });

  it("a dig that starts after the confirmation but before the send stops the send", async () => {
    let confirmNow: (value: unknown) => void = () => undefined;
    const client = clientWith({ stepUp: vi.fn(() => new Promise((resolve) => { confirmNow = resolve; })) });
    const { host, digNow, onDeleted } = await shown(client);
    await toConfirm(host);
    await click(document.body, PASSWORD_WAY);
    await input(document.body, "[name=security-password]", "test-password");
    await input(document.body, "[name=security-code]", "123456");
    // The confirmation lands and the page reads the debate again before sending; meanwhile the page says a dig started.
    let readDone: (value: unknown) => void = () => undefined;
    client.readRunVisibility.mockImplementation(() => new Promise((resolve) => { readDone = resolve; }));
    await act(async () => confirmNow(grant()));
    await settle();
    await digNow(true);
    await act(async () => readDone(PAID_PRIVATE));
    await settle();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(refused()?.textContent).toBe(C["v4.deletePrivate.digStarted"]);
  });
});

describe("what the delete answers", () => {
  it("CLEANED (also what a debate already deleted in another tab answers): the page is handed the news for the list", async () => {
    const client = clientWith();
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(client.deletePrivateDebate).toHaveBeenCalledWith(RUN, TOKEN);
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it("PENDING, then CLEANED: the same confirmation is sent again", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValueOnce({ status: "PENDING" }).mockResolvedValueOnce({ status: "CLEANED" }) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(2);
    expect(client.deletePrivateDebate).toHaveBeenNthCalledWith(2, RUN, TOKEN);
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it("PENDING every time: the list says it is being deleted", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValue({ status: "PENDING" }) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(3);
    expect(onDeleted).toHaveBeenCalledWith("PENDING");
  });

  it.each([
    ["no answer (the connection dropped)", lost()],
    ["a 5xx with no refusal of the server's", http(502, null)],
    ["the confirmation no longer accepted (the background finished and spent it)", notFound()],
    ["a debate saved the older way", http(409, "LEGACY_CONTENT_RETAINED")],
    ["deleting switched off", http(503, "ACCOUNT_ERASURE_UNAVAILABLE")],
    ["too many tries", http(429, "RATE_LIMITED")]
  ])("PENDING, then %s: being deleted, never \"nothing was deleted\"", async (_name, failure) => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValueOnce({ status: "PENDING" }).mockRejectedValueOnce(failure) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted).toHaveBeenCalledWith("PENDING");
    expect(refused()).toBeFalsy();
  });

  it.each([
    ["the first send's answer lost", lost()],
    // The API answers 404 NOT_FOUND also for a deletion that was marked but could not be verified (INVALID_EVIDENCE): never "not accepted".
    ["a 404 with the server's NOT_FOUND", notFound()],
    ["a 404 without a code", http(404, null)],
    ["the first send failing with a 5xx and no refusal of the server's", http(500, null)],
    ["a proxy error page", http(504, null)],
    ["an answer that cannot be read", new ContractHttpError("INVALID_RESPONSE", 200, "Invalid response")]
  ])("%s: could not confirm, never \"nothing was deleted\"", async (_name, failure) => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(failure) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe("UNCONFIRMED");
    expect(refused()?.textContent).toBe(C["v4.deletePrivate.unconfirmed"]);
    expect(dialog()!.textContent).toContain(C["v4.deletePrivate.unconfirmedTitle"]);
    expect(dialog()!.textContent).not.toMatch(/[Nn]othing was deleted|was not deleted/u);
  });

  it.each([
    ["the must-be-private refusal", http(409, "DEBATE_MUST_BE_PRIVATE"), "MUST_BE_PRIVATE", P["public.publication.mustBePrivate"]],
    ["a debate saved the older way", http(409, "LEGACY_CONTENT_RETAINED"), "LEGACY", C["v4.deletePrivate.legacy"]],
    // A dig the server refuses to delete alone (migration 0248): the plain "cannot be deleted here. Nothing was deleted." ending.
    ["a dig the server refuses to delete alone", http(409, "DIG_NOT_DELETABLE"), "NOT_OFFERED", C["v4.deletePrivate.notOffered"]],
    // The same rule could not be checked just now: the plain "could not check, nothing was deleted, try again" ending.
    ["the server could not check its rule just now", http(409, "DELETE_NOT_CHECKED"), "READ_FAILED", C["v4.deletePrivate.readFailed"]],
    ["a session refusal (401 with the server's code)", http(401, "SESSION_REQUIRED"), "NOT_ACCEPTED", C["v4.deletePrivate.notAccepted"]],
    ["a permission refusal (403 with the server's code)", http(403, "CSRF_REJECTED"), "NOT_ACCEPTED", C["v4.deletePrivate.notAccepted"]],
    ["deleting switched off", http(503, "ACCOUNT_ERASURE_UNAVAILABLE"), "UNAVAILABLE", C["v4.deletePrivate.unavailable"]]
  ])("%s, stated by the server: a plain sentence, nothing handed on", async (_name, failure, refusal, sentence) => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(failure) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe(refusal);
    expect(refused()?.textContent).toBe(sentence);
    expect(dialog()!.textContent).toContain(C["v4.deletePrivate.notDeletedTitle"]);
    expect(dialog()!.textContent).not.toMatch(/DEBATE_MUST_BE_PRIVATE|LEGACY_CONTENT_RETAINED|DIG_NOT_DELETABLE|DELETE_NOT_CHECKED|NOT_FOUND|ACCOUNT_ERASURE_UNAVAILABLE|409|404|503/u);
  });

  it("PENDING, then the must-be-private refusal (given only when nothing is marked): the debate is public and stays, said so", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValueOnce({ status: "PENDING" })
      .mockRejectedValueOnce(http(409, "DEBATE_MUST_BE_PRIVATE")) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe("MUST_BE_PRIVATE");
    expect(refused()?.textContent).toBe(P["public.publication.mustBePrivate"]);
  });

  it("PENDING, then the dig refusal (given only when nothing is marked): nothing was deleted, said so", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValueOnce({ status: "PENDING" })
      .mockRejectedValueOnce(http(409, "DIG_NOT_DELETABLE")) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe("NOT_OFFERED");
    expect(refused()?.textContent).toBe(C["v4.deletePrivate.notOffered"]);
    expect(dialog()!.textContent).not.toContain("DIG_NOT_DELETABLE");
  });

  it("the must-be-private refusal takes the line away once the dialog closes", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(http(409, "DEBATE_MUST_BE_PRIVATE")) });
    const { host } = await shown(client);
    await deleteIt(host);
    await click(document.body, C["v4.deletePrivate.close"]!);
    expect(dialog()).toBeNull();
    expect(host.querySelector("[data-delete-private-open]")).toBeNull();
  });
});

describe("coming back from a sign-in provider", () => {
  it("the security check is asked for exactly this debate's Delete before the browser goes to the provider, and nothing is stored", async () => {
    const client = clientWith({
      authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["provider"], step_up_providers: ["google"] }),
      beginSocialStepUp: vi.fn().mockRejectedValue(new Error("stop before leaving"))
    });
    const { host } = await shown(client);
    await toConfirm(host);
    await settle();
    await click(document.body, auth["auth.social.continue"].replace("{provider}", "Google"));
    await settle();
    expect(client.beginSocialStepUp).toHaveBeenCalledWith("google", { action: "DELETE_PRIVATE_DEBATE", target_run_id: RUN });
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
  });

  it("the resumed Delete leads back to the debate's current page, /debates/<id>, and sends the same delete", async () => {
    const deletePrivateDebate = vi.fn().mockResolvedValue({ status: "CLEANED" });
    const client = { authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 10, available_step_up_methods: ["passkey"], step_up_providers: [] }),
      deletePrivateDebate } as never;
    const { host, root } = await mount(<SecurityActionResume catalog={auth} settingsCatalog={settings} publicCatalog={publicCatalog} locale="en"
      client={client} takeProof={() => grant() as never} />);
    cleanups.push(() => unmount(root, host));
    await settle();
    expect(host.querySelector(`a[href="/debates/${RUN}"]`)?.textContent).toBe(auth["auth.security.returnToDebate"]);
    expect(host.querySelector(`a[href="/debate/${RUN}"]`)).toBeNull();
    await act(async () => host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    // The resume's own security check confirms with the proof that came back; its Confirm sends the delete.
    const confirm = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === auth["auth.security.confirm"]);
    if (confirm !== undefined) await act(async () => confirm.click());
    await settle();
    expect(deletePrivateDebate).toHaveBeenCalledWith(RUN, TOKEN);
  });

  it.each([
    ["refuses for a dig", "DIG_NOT_DELETABLE", "v4.deletePrivate.notOffered"],
    ["could not check its rule just now", "DELETE_NOT_CHECKED", "v4.deletePrivate.readFailed"]
  ])("a resumed Delete the server %s ends with the debate page's plain sentence: nothing was deleted", async (_name, code, key) => {
    const deletePrivateDebate = vi.fn().mockRejectedValue(http(409, code));
    const client = { authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 10, available_step_up_methods: ["passkey"], step_up_providers: [] }),
      deletePrivateDebate } as never;
    const { host, root } = await mount(<SecurityActionResume catalog={auth} settingsCatalog={settings} publicCatalog={publicCatalog}
      deleteCatalog={{ "v4.deletePrivate.notOffered": C["v4.deletePrivate.notOffered"]!, "v4.deletePrivate.readFailed": C["v4.deletePrivate.readFailed"]! }}
      locale="en" client={client} takeProof={() => grant() as never} />);
    cleanups.push(() => unmount(root, host));
    await settle();
    await act(async () => host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    const confirm = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === auth["auth.security.confirm"]);
    if (confirm !== undefined) await act(async () => confirm.click());
    await settle();
    expect(deletePrivateDebate).toHaveBeenCalledWith(RUN, TOKEN);
    // It cannot know whether the run is a dig, so it says "debate".
    expect(host.querySelector("[role=status]")?.textContent).toBe(C[key]);
    expect(host.textContent).not.toContain(P["public.publication.deletionUnauthorized"]);
    expect(host.textContent).not.toContain(code);
  });
});

describe("the list's address", () => {
  it("carries only whether it was deleted, and reads back the same", () => {
    expect(allMapsDeletedHref("DONE")).toBe("/debates?maps=all&deleted=1");
    expect(allMapsDeletedHref("PENDING")).toBe("/debates?maps=all&deleted=pending");
    expect(deletedNewsOf("1")).toBe("DONE");
    expect(deletedNewsOf("pending")).toBe("PENDING");
    expect(deletedNewsOf("yes")).toBeNull();
    expect(deletedNewsOf(undefined)).toBeNull();
  });
});
