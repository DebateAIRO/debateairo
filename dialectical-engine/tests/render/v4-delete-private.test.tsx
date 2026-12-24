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
import { deleteEndingsOf } from "../../apps/ui/lib/v4/deleteEndings.js";
import { allMapsDeletedHref, deletedNewsOf } from "../../apps/ui/lib/v4/allMaps.js";
import { click, input, mount, unmount } from "./task11-harness.js";
import { installFocusFixup } from "./kbd-focus-fixup.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

/*
 * "Delete this debate" on the owner's own private debate page, with the shapes the real server answers:
 *   - GET /v1/runs/{id}/visibility (apps/api/src/publications.ts readOwnedVisibility) answers PRIVATE or PUBLISHED, `dig: true` on a dig,
 *     `may_publish: true` on the owner's finished private debate that did not run on Free, `public_stage: "KEPT_PRIVATE"` on a Free debate
 *     the check kept private, a `publish_wait`, and 404 on someone else's debate.
 *   - DELETE /v1/debates/{id} answers 200 CLEANED (gone), 202 PENDING (the site keeps the request and finishes it), 503 DELETE_NOT_KEPT
 *     (nothing kept, the confirmation still good), 409 DEBATE_MUST_BE_PRIVATE, LEGACY_CONTENT_RETAINED or DIG_NOT_DELETABLE, 404 for a
 *     confirmation it does not take, 503 ACCOUNT_ERASURE_UNAVAILABLE.
 *   - GET /v1/debates/{id}/deletion says how far a kept request is, and 404 when none is kept.
 * Offered on every debate the read says is private right now, one whose Make public waits included. The page is never told to reload, to
 * wait, or to press again: it finds out what became of a press by itself, and "nothing was deleted" is said only when that is certain.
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
    readDebateDeletion: vi.fn().mockImplementation(async () => { throw notFound(); }),
    authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] }),
    stepUp: vi.fn().mockResolvedValue(grant()),
    ...over
  };
}

async function shown(client: ReturnType<typeof clientWith>, { working = false, withDigs = false, waits = [0] as readonly number[] } = {}) {
  const onDeleted = vi.fn();
  const onBusy = vi.fn();
  const { host, root } = await mount(<StrictMode><V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never}
    working={working} withDigs={withDigs} onDeleted={onDeleted} onBusy={onBusy} waits={waits} /></StrictMode>);
  const unfix = installFocusFixup();
  let gone = false;
  const leave = async (): Promise<void> => {
    if (gone) return;
    gone = true;
    unfix();
    await unmount(root, host);
  };
  cleanups.push(leave);
  return { host, onDeleted, onBusy, leave };
}
const deletion = (state: string) => ({ state, asked_at: "2026-12-24T09:00:00.000Z" });
const saidOn = (host: HTMLElement) => host.querySelector("[data-delete-private-said]")?.textContent;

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
    ["a debate whose Make public waits for its checks", WAITING],
    ["a debate whose last Make public ended without publishing", { state: "PRIVATE", public_ref: null, publish_wait: { state: "NOT_CHECKED" } }]
  ])("on %s: one quiet line", async (_name, read) => {
    const { host } = await shown(clientWith({ readRunVisibility: vi.fn().mockResolvedValue(read) }));
    const open = host.querySelector<HTMLButtonElement>("[data-delete-private-open]");
    expect(open?.textContent).toBe(C["v4.deletePrivate.open"]);
    expect(open?.className).toContain("link");
  });

  it.each([
    ["a public debate", { state: "PUBLISHED", public_ref: "22222222-2222-4222-8222-222222222222" }],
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

  it("a read that fails takes nothing away: the server decides at the press", async () => {
    const client = clientWith({ readRunVisibility: vi.fn().mockRejectedValue(lost()) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
    expect(onDeleted).toHaveBeenCalledWith("DONE");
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

  it("a Make public that waits for its checks: the warning says that it stops too, and Delete can be pressed", async () => {
    const client = clientWith({ readRunVisibility: vi.fn().mockResolvedValue(WAITING) });
    const { host, onDeleted } = await shown(client);
    await openIt(host);
    expect(dialog()!.querySelector("[data-delete-private-publish-waits]")?.textContent)
      .toBe("This debate is waiting to go public. If you delete it, we stop that too.");
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await click(document.body, P["public.publication.permanentlyDelete"]!);
    await prove();
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it("a debate still being worked on: the warning says that everything stops, and Delete can be pressed", async () => {
    const { host, onDeleted } = await shown(clientWith(), { working: true });
    await openIt(host);
    expect(dialog()!.querySelector("[data-delete-private-still-worked]")?.textContent).toBe("This debate is still being worked on. If you "
      + "delete it, everything stops now. What the AIs have already done stays counted in your quota.");
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await click(document.body, P["public.publication.permanentlyDelete"]!);
    await prove();
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it("a debate at rest says neither", async () => {
    const { host } = await shown(clientWith());
    await openIt(host);
    expect(dialog()!.querySelector("[data-delete-private-publish-waits], [data-delete-private-still-worked]")).toBeNull();
  });

  it("reads again as it opens: a debate that is public now is said so, and the line goes", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    client.readRunVisibility.mockResolvedValue({ state: "PUBLISHED", public_ref: "22222222-2222-4222-8222-222222222222" });
    await openIt(host);
    expect(refused()?.textContent).toBe(P["public.publication.mustBePrivate"]);
    await click(document.body, C["v4.deletePrivate.close"]!);
    expect(host.querySelector("[data-delete-private-open]")).toBeNull();
  });

  it("a read that fails as it opens still shows the warning", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    client.readRunVisibility.mockRejectedValue(lost());
    await openIt(host);
    expect(dialog()!.getAttribute("data-delete-private-step")).toBe("WARN");
  });

  it("tells the page while a step is open, so the screen under it stands still", async () => {
    const { host, onBusy } = await shown(clientWith());
    expect(onBusy.mock.calls.at(-1)).toEqual([false]);
    await openIt(host);
    expect(onBusy.mock.calls.at(-1)).toEqual([true]);
    await click(document.body, P["public.publication.cancel"]!);
    expect(onBusy.mock.calls.at(-1)).toEqual([false]);
  });
});

describe("what the delete answers", () => {
  it("until the site has answered nothing is claimed, neither that it is being deleted nor that it is not, and there is nothing to press", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { host, onDeleted } = await shown(clientWith({ deletePrivateDebate: vi.fn(() => new Promise((resolve) => { answer = resolve; })) }));
    await deleteIt(host);
    expect(dialog()!.querySelector("[data-delete-private-working]")?.textContent).toBe("One moment…");
    expect(saidOn(host)).toBe("One moment…");
    expect(dialog()!.querySelectorAll("button")).toHaveLength(0);
    await act(async () => answer({ status: "CLEANED" }));
    await settle();
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it("CLEANED: the page is handed the news for the list", async () => {
    const client = clientWith();
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(client.deletePrivateDebate).toHaveBeenCalledWith(RUN, TOKEN);
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it.each([["MARKING", "PENDING"], ["MARKED", "PENDING"], ["DONE", "DONE"]])(
    "PENDING, kept by the site and %s: sent once, and the page takes over", async (state, news) => {
      const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValue({ status: "PENDING" }),
        readDebateDeletion: vi.fn().mockResolvedValue(deletion(state)) });
      const { host, onDeleted } = await shown(client);
      await deleteIt(host);
      expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
      expect(onDeleted.mock.calls).toEqual([[news]]);
    });

  it.each([
    ["the connection dropped", lost()],
    ["a proxy error page", http(504, null)],
    ["an answer that cannot be read", new ContractHttpError("INVALID_RESPONSE", 200, "Invalid response")]
  ])("%s, but the site had kept it: found out by itself, never sent twice", async (_name, failure) => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(failure),
      readDebateDeletion: vi.fn().mockResolvedValue(deletion("MARKED")) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
    expect(onDeleted.mock.calls).toEqual([["PENDING"]]);
  });

  it("answers lost and nothing kept: the same confirmed press is sent again by itself until it lands", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValueOnce(lost()).mockRejectedValueOnce(http(503, "DELETE_NOT_KEPT"))
      .mockResolvedValueOnce({ status: "CLEANED" }) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    await settle();
    expect(client.deletePrivateDebate.mock.calls).toEqual([[RUN, TOKEN], [RUN, TOKEN], [RUN, TOKEN]]);
    expect(client.stepUp).toHaveBeenCalledTimes(1);
    expect(onDeleted.mock.calls).toEqual([["DONE"]]);
  });

  it("while the server cannot be reached it says so, sends nothing again, and may be closed; the line then says it on the page", async () => {
    const read = vi.fn().mockRejectedValue(lost());
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(lost()), readDebateDeletion: read });
    const { host, onDeleted, onBusy } = await shown(client, { waits: [5] });
    await deleteIt(host);
    const line = "We lost the connection while deleting. We are checking whether it was deleted; this line updates by itself.";
    expect(dialog()!.querySelector("[data-delete-private-working]")?.textContent).toBe(line);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
    await click(document.body, C["v4.deletePrivate.close"]!);
    expect(dialog()).toBeNull();
    expect(host.querySelector("[data-delete-private-behind]")?.textContent).toBe(line);
    expect(host.querySelector("[data-delete-private-open]")).toBeNull();
    expect(onBusy.mock.calls.at(-1)).toEqual([true]);
    read.mockResolvedValue(deletion("DONE"));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(onDeleted.mock.calls).toEqual([["DONE"]]);
  });

  const NOT_YET = "We couldn't start deleting yet. We keep trying; this line updates by itself.";
  it("the site could not write it down yet: said so, never \"Deleting\", and sent again by itself", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValueOnce(http(503, "DELETE_NOT_KEPT")).mockResolvedValue({ status: "CLEANED" }) });
    const { host, onDeleted } = await shown(client, { waits: [60] });
    await deleteIt(host);
    const line = dialog()!.querySelector("[data-delete-private-working]")!;
    expect(line.getAttribute("data-delete-private-working")).toBe("NOT_KEPT");
    expect(line.textContent).toBe(NOT_YET);
    expect(dialog()!.querySelector("[data-delete-private-close]")).not.toBeNull();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    expect(onDeleted.mock.calls).toEqual([["DONE"]]);
  });

  it("closed meanwhile: the page says the same and really keeps trying, until the site has it", async () => {
    const deletePrivateDebate = vi.fn().mockRejectedValue(http(503, "DELETE_NOT_KEPT"));
    const client = clientWith({ deletePrivateDebate });
    const { host, onDeleted } = await shown(client, { waits: [20] });
    await deleteIt(host);
    await click(document.body, C["v4.deletePrivate.close"]!);
    const sent = deletePrivateDebate.mock.calls.length;
    expect(host.querySelector("[data-delete-private-behind]")?.textContent).toBe(NOT_YET);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
    expect(deletePrivateDebate.mock.calls.length).toBeGreaterThan(sent);
    expect(host.querySelector("[data-delete-private-behind]")?.textContent).toBe(NOT_YET);
    expect(dialog()).toBeNull();
    deletePrivateDebate.mockResolvedValue({ status: "CLEANED" });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
    expect(onDeleted.mock.calls).toEqual([["DONE"]]);
  });

  it("closed, and the confirmation ran out with nothing written down: nothing was deleted, no dialog opens, and it can be deleted again", async () => {
    const started = Date.now();
    const clock = vi.spyOn(Date, "now");
    cleanups.push(() => clock.mockRestore());
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(http(503, "DELETE_NOT_KEPT")) });
    const { host, onDeleted } = await shown(client, { waits: [20] });
    await deleteIt(host);
    await click(document.body, C["v4.deletePrivate.close"]!);
    clock.mockReturnValue(started + 300_000);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    const sent = client.deletePrivateDebate.mock.calls.length;
    expect(host.querySelector("[data-delete-private-after]")?.textContent).toBe(C["v4.deletePrivate.cancelled"]);
    expect(dialog()).toBeNull();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(sent);
    expect(host.querySelector("[data-delete-private-open]")).not.toBeNull();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("the confirmation ran out with nothing kept: only the security check again, and it says why", async () => {
    const started = Date.now();
    const clock = vi.spyOn(Date, "now");
    const client = clientWith({ deletePrivateDebate: vi.fn(async () => { clock.mockReturnValue(started + 300_000); throw lost(); }) });
    cleanups.push(() => clock.mockRestore());
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(dialog()!.getAttribute("data-delete-private-step")).toBe("CONFIRM");
    expect(dialog()!.querySelector("[data-confirmation-ran-out]")?.textContent)
      .toBe("Your security confirmation is good for five minutes, and it ran out. Confirm once more and we go on.");
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
    expect(onDeleted).not.toHaveBeenCalled();
    clock.mockRestore();
    client.deletePrivateDebate.mockImplementation(async () => ({ status: "CLEANED" }) as never);
    await prove();
    expect(onDeleted.mock.calls).toEqual([["DONE"]]);
  });

  it("the confirmation ran out behind a closed dialog: said on the page, and no dialog opens by itself", async () => {
    const started = Date.now();
    const clock = vi.spyOn(Date, "now");
    cleanups.push(() => clock.mockRestore());
    const { host } = await shown(clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(lost()) }), { waits: [30] });
    await deleteIt(host);
    await click(document.body, C["v4.deletePrivate.close"]!);
    clock.mockReturnValue(started + 300_000);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
    expect(dialog()).toBeNull();
    expect(host.querySelector("[data-delete-private-after]")?.textContent).toBe("Nothing was deleted.");
    expect(host.querySelector("[data-delete-private-open]")).not.toBeNull();
  });

  it.each([["401", http(401, "SESSION_REQUIRED")], ["403", http(403, "CSRF_REJECTED")]])(
    "a sign-in that ended (%s): the security check once more, nothing claimed", async (_name, failure) => {
      const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(failure) });
      const { host, onDeleted } = await shown(client);
      await deleteIt(host);
      expect(dialog()!.getAttribute("data-delete-private-step")).toBe("CONFIRM");
      expect(dialog()!.querySelector("[data-confirmation-ran-out]")).toBeNull();
      expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
      expect(onDeleted).not.toHaveBeenCalled();
    });

  const UNSURE = "We did not get a clear answer, so we cannot say whether the debate was deleted. Check My questions in a minute: if it is still there, open it and try again.";
  /** The answer to the press is lost, and the sign-in ends before the site can be asked; `then`: what the site says after that. */
  const lostThenSignedOut = (then: () => Promise<unknown>) => clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(lost()),
    readDebateDeletion: vi.fn().mockRejectedValueOnce(http(401, "SESSION_REQUIRED")).mockImplementation(then) });

  it.each([["the sign-in is still over", async () => { throw http(401, "SESSION_REQUIRED"); }], ["the site cannot be reached", async () => { throw lost(); }]])(
    "the answer was lost, the sign-in ended, and the person cancels: %s, so the page does not say that nothing was deleted", async (_name, then) => {
      const client = lostThenSignedOut(then);
      const { host, onDeleted } = await shown(client);
      await deleteIt(host);
      expect(dialog()!.getAttribute("data-delete-private-step")).toBe("CONFIRM");
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await settle();
      expect(dialog()).toBeNull();
      expect(host.querySelector("[data-delete-private-after]")?.textContent).toBe(UNSURE);
      expect(host.textContent).not.toContain("Nothing was deleted");
      expect(onDeleted).not.toHaveBeenCalled();
      expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
    });

  it.each([["DONE", "DONE"], ["MARKED", "PENDING"], ["MARKING", "PENDING"]])(
    "the same, and the site says %s when it is asked at Cancel: the page moves on as for any deleted debate", async (state, news) => {
      const { host, onDeleted } = await shown(lostThenSignedOut(async () => deletion(state)));
      await deleteIt(host);
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await settle();
      expect(onDeleted.mock.calls).toEqual([[news]]);
      expect(host.textContent).not.toContain("Nothing was deleted");
    });

  it("the same, and the site holds nothing: only then nothing was deleted", async () => {
    const { host } = await shown(lostThenSignedOut(async () => { throw notFound(); }));
    await deleteIt(host);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(host.querySelector("[data-delete-private-after]")?.textContent).toBe("Nothing was deleted.");
  });

  it("the same, and it went public: said, and Delete is no longer offered", async () => {
    const { host } = await shown(lostThenSignedOut(async () => deletion("WENT_PUBLIC")));
    await deleteIt(host);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(host.querySelector("[data-delete-private-after]")?.textContent).toBe(C["v4.deletePrivate.wentPublic"]);
    expect(host.querySelector("[data-delete-private-open]")).toBeNull();
  });

  it("the sign-in ends behind a closed dialog after a lost answer: the page says that it cannot say", async () => {
    const read = vi.fn().mockRejectedValue(lost());
    const { host } = await shown(clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(lost()), readDebateDeletion: read }), { waits: [20] });
    await deleteIt(host);
    await click(document.body, C["v4.deletePrivate.close"]!);
    read.mockRejectedValue(http(401, "SESSION_REQUIRED"));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(dialog()).toBeNull();
    expect(host.querySelector("[data-delete-private-after]")?.textContent).toBe(UNSURE);
  });

  it("a second confirmation that meets an ended sign-in leaves the first press as unknown as it was", async () => {
    const client = lostThenSignedOut(async () => { throw http(401, "SESSION_REQUIRED"); });
    client.deletePrivateDebate.mockReset().mockRejectedValueOnce(lost()).mockRejectedValue(http(401, "SESSION_REQUIRED"));
    const { host } = await shown(client);
    await deleteIt(host);
    await prove();
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(2);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    expect(host.querySelector("[data-delete-private-after]")?.textContent).toBe(UNSURE);
  });

  it("a confirmation the server does not take: asked for once more, and the second time it cannot be deleted here", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(notFound()) });
    const { host } = await shown(client);
    await deleteIt(host);
    expect(dialog()!.getAttribute("data-delete-private-step")).toBe("CONFIRM");
    await prove();
    expect(refused()?.textContent).toBe(C["v4.deletePrivate.notOffered"]);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(2);
  });

  it("a debate deleted already in another tab: gone, not \"not found\"", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(notFound()), readDebateDeletion: vi.fn().mockResolvedValue(deletion("DONE")) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted.mock.calls).toEqual([["DONE"]]);
  });

  it.each([
    ["the debate went public a moment before", http(409, "DEBATE_MUST_BE_PRIVATE"), "WENT_PUBLIC", "Your debate went public a moment before you "
      + "pressed Delete, so it can't be deleted here. If it shows personal details, write to office@dezbatere.ro."],
    ["a debate saved the older way", http(409, "LEGACY_CONTENT_RETAINED"), "LEGACY", C["v4.deletePrivate.legacy"]],
    // A dig the server refuses to delete alone (migration 0248): the plain "cannot be deleted here. Nothing was deleted." ending.
    ["a dig the server refuses to delete alone", http(409, "DIG_NOT_DELETABLE"), "NOT_OFFERED", C["v4.deletePrivate.notOffered"]],
    ["deleting switched off", http(503, "ACCOUNT_ERASURE_UNAVAILABLE"), "SWITCHED_OFF", "We have switched off deleting for now, so nothing was "
      + "deleted. Delete comes back by itself when it is on again."]
  ])("%s, stated by the server: a plain sentence, nothing handed on", async (_name, failure, refusal, sentence) => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(failure) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe(refusal);
    expect(refused()?.textContent).toBe(sentence);
    expect(dialog()!.textContent).toContain(C["v4.deletePrivate.notDeletedTitle"]);
    expect(dialog()!.textContent).not.toMatch(/DEBATE_MUST_BE_PRIVATE|LEGACY_CONTENT_RETAINED|DIG_NOT_DELETABLE|NOT_FOUND|ACCOUNT_ERASURE_UNAVAILABLE|409|404|503/u);
  });

  it("went public before its turn, as the kept request says: said the same", async () => {
    const { host } = await shown(clientWith({ deletePrivateDebate: vi.fn().mockResolvedValue({ status: "PENDING" }),
      readDebateDeletion: vi.fn().mockResolvedValue(deletion("WENT_PUBLIC")) }));
    await deleteIt(host);
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe("WENT_PUBLIC");
    await click(document.body, C["v4.deletePrivate.close"]!);
    expect(host.querySelector("[data-delete-private-open]")).toBeNull();
  });

  it("a server that says PENDING and keeps nothing (one built before requests were kept): sent three times, then said as not certain", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValue({ status: "PENDING" }) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    await settle();
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(3);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(refused()?.textContent).toBe(C["v4.deletePrivate.unconfirmed"]);
    expect(dialog()!.textContent).not.toMatch(/[Nn]othing was deleted|was not deleted/u);
  });

  it("such a server that finishes on the second press: deleted", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValueOnce({ status: "PENDING" }).mockResolvedValueOnce({ status: "CLEANED" }) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted.mock.calls).toEqual([["DONE"]]);
  });

  it("once the page is gone nothing more is asked or sent", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(lost()), readDebateDeletion: vi.fn().mockRejectedValue(lost()) });
    const { host, leave } = await shown(client, { waits: [5] });
    await deleteIt(host);
    await leave();
    const asked = client.readDebateDeletion.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(client.readDebateDeletion.mock.calls.length).toBe(asked);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(1);
  });

  it("no sentence of the Delete asks for a reload, a wait or another press", () => {
    const sentences = ["working", "deleting", "marked", "lost", "notStartedYet", "switchedOff", "wentPublic", "stillWorked", "publishWaitsToo", "deleted"]
      .map((key) => C[`v4.deletePrivate.${key}`]!);
    for (const sentence of sentences) expect(sentence).not.toMatch(/reload|in a few minutes|delete it again|try again|press .* again/iu);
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

  /** The resumed Delete: ticked, confirmed with the proof that came back, and sent. */
  async function resumed(client: Record<string, unknown>, endings = true): Promise<HTMLElement> {
    const { host, root } = await mount(<SecurityActionResume catalog={auth} settingsCatalog={settings} publicCatalog={publicCatalog}
      {...(endings ? { deleteEndings: deleteEndingsOf(C) } : {})} locale="en" takeProof={() => grant() as never}
      client={{ authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 10, available_step_up_methods: ["passkey"],
        step_up_providers: [] }), readDebateDeletion: vi.fn().mockRejectedValue(notFound()), ...client } as never} />);
    cleanups.push(() => unmount(root, host));
    await settle();
    await act(async () => host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    const confirm = [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === auth["auth.security.confirm"]);
    if (confirm !== undefined) await act(async () => confirm.click());
    await settle();
    return host;
  }

  it("a resumed Delete the server refuses for a dig ends with the debate page's plain sentence: nothing was deleted", async () => {
    const host = await resumed({ deletePrivateDebate: vi.fn().mockRejectedValue(http(409, "DIG_NOT_DELETABLE")) });
    // It cannot know whether the run is a dig, so it says "debate".
    expect(host.querySelector("[role=status]")?.textContent).toBe(C["v4.deletePrivate.notOffered"]);
    expect(host.textContent).not.toContain("DIG_NOT_DELETABLE");
  });

  it("a resumed Delete the site keeps: said as the debate page says it, sent once", async () => {
    const deletePrivateDebate = vi.fn().mockResolvedValue({ status: "PENDING" });
    const host = await resumed({ deletePrivateDebate, readDebateDeletion: vi.fn().mockResolvedValue(deletion("MARKED")) });
    expect(deletePrivateDebate.mock.calls).toEqual([[RUN, TOKEN]]);
    expect(host.querySelector("[role=status]")?.textContent).toBe(C["v4.deletePrivate.marked"]);
  });

  it("a resumed Delete the site could not write down yet says so, never that it is being deleted", async () => {
    const host = await resumed({ deletePrivateDebate: vi.fn().mockRejectedValue(http(503, "DELETE_NOT_KEPT")) });
    expect(host.querySelector("[role=status]")?.textContent).toBe("We couldn't start deleting yet. We keep trying; this line updates by itself.");
  });

  it("a resumed Delete whose answer was lost before the sign-in ended: the page cannot say whether it was deleted", async () => {
    const host = await resumed({ deletePrivateDebate: vi.fn().mockRejectedValue(lost()), readDebateDeletion: vi.fn().mockRejectedValue(http(401, "SESSION_REQUIRED")) });
    expect(host.querySelector("[role=status]")?.textContent).toBe(C["v4.deletePrivate.unconfirmed"]);
  });

  it("a resumed Delete whose answer is lost says so while it finds out", async () => {
    const host = await resumed({ deletePrivateDebate: vi.fn().mockRejectedValue(lost()), readDebateDeletion: vi.fn().mockRejectedValue(lost()) });
    expect(host.querySelector("[role=status]")?.textContent).toBe(C["v4.deletePrivate.lost"]);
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
