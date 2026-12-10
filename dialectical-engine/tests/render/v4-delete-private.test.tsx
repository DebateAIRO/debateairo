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

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

/*
 * "Delete this debate" on the owner's own private debate page: offered only where the owner-only visibility read says private (not a
 * public debate, not one on its way to public, not someone else's), behind the older page's warning, its acknowledgement and the
 * security check for DELETE_PRIVATE_DEBATE; every answer of DELETE /v1/debates/{id} ends in the list or a plain sentence, never a code.
 */

const RUN = "11111111-1111-4111-8111-111111111111";
const C = v4 as Record<string, string>;
const P = publicCatalog as Record<string, string>;
const TOKEN = "g".repeat(43);
const PASSWORD_WAY = auth["auth.security.passwordMethod"].split(/\s+·\s+/u).join(", ");
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

const notFound = () => new ContractHttpError("NOT_FOUND", 404, "not found", "NOT_FOUND");
const grant = () => ({ status: "step_up_complete", csrf_token: "c".repeat(43),
  step_up_grant: { action: "DELETE_PRIVATE_DEBATE", target_run_id: RUN, token: TOKEN, expires_at: new Date(Date.now() + 300_000).toISOString() } });

function clientWith(over: Record<string, unknown> = {}) {
  return {
    readRunVisibility: vi.fn().mockResolvedValue({ state: "PRIVATE", public_ref: null }),
    deletePrivateDebate: vi.fn().mockResolvedValue({ status: "CLEANED" }),
    authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] }),
    stepUp: vi.fn().mockResolvedValue(grant()),
    ...over
  };
}

async function shown(client: ReturnType<typeof clientWith>, digWorking = false) {
  const onDeleted = vi.fn();
  const { host, root } = await mount(<StrictMode><V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never}
    digWorking={digWorking} onDeleted={onDeleted} retryMs={0} /></StrictMode>);
  const unfix = installFocusFixup();
  cleanups.push(async () => { unfix(); await unmount(root, host); });
  return { host, onDeleted };
}

const dialog = () => document.querySelector<HTMLElement>("[data-delete-private-dialog]");
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });

/** Opens the dialog, ticks the acknowledgement, presses Delete and confirms with a password and code. */
async function deleteIt(host: HTMLElement): Promise<void> {
  await click(host, C["v4.deletePrivate.open"]!);
  await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
  await click(document.body, P["public.publication.permanentlyDelete"]!);
  await click(document.body, PASSWORD_WAY);
  await input(document.body, "[name=security-password]", "test-password");
  await input(document.body, "[name=security-code]", "123456");
  await settle();
}

describe("where Delete is offered", () => {
  it("on the owner's private debate: one quiet line", async () => {
    const { host } = await shown(clientWith());
    const open = host.querySelector<HTMLButtonElement>("[data-delete-private-open]");
    expect(open?.textContent).toBe(C["v4.deletePrivate.open"]);
    expect(open?.className).toContain("link");
  });

  it("on a private debate the check kept private (Free): offered too", async () => {
    const { host } = await shown(clientWith({ readRunVisibility: vi.fn().mockResolvedValue({ state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE" }) }));
    expect(host.querySelector("[data-delete-private-open]")).not.toBeNull();
  });

  it.each([
    ["a public debate", { state: "PUBLISHED", public_ref: "22222222-2222-4222-8222-222222222222" }],
    ["a debate that will be public once finished", { state: "PRIVATE", public_ref: null, public_stage: "WILL_BE_PUBLIC" }],
    ["a debate being checked before it goes public", { state: "PRIVATE", public_ref: null, public_stage: "BEING_CHECKED" }],
    ["a debate whose Make public waits for its checks", { state: "PRIVATE", public_ref: null, publish_wait: { state: "WAITING" } }]
  ])("not on %s", async (_name, read) => {
    const { host } = await shown(clientWith({ readRunVisibility: vi.fn().mockResolvedValue(read) }));
    expect(host.querySelector("[data-delete-private]")).toBeNull();
    expect(host.textContent).toBe("");
  });

  it("not on someone else's debate (the owner-only read answers 404)", async () => {
    const { host } = await shown(clientWith({ readRunVisibility: vi.fn().mockRejectedValue(notFound()) }));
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
    await click(host, C["v4.deletePrivate.open"]!);
    const open = dialog()!;
    expect(open.getAttribute("data-delete-private-step")).toBe("WARN");
    expect(open.textContent).toContain(P["public.publication.deleteHeading"]);
    expect(open.textContent).toContain(P["public.publication.deleteExplanation"]);
    expect(open.textContent).toContain(P["public.publication.deleteAcknowledgement"]);
    expect(open.querySelector<HTMLButtonElement>("[data-delete-private-press]")!.disabled).toBe(true);
    await click(document.body, P["public.publication.cancel"]!);
    expect(dialog()).toBeNull();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
  });

  it("asks the security check for DELETE_PRIVATE_DEBATE on this debate, and Cancel there deletes nothing", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    await click(host, C["v4.deletePrivate.open"]!);
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await click(document.body, P["public.publication.permanentlyDelete"]!);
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

  it("while a dig of the debate works, says to wait for it and offers no Delete", async () => {
    const client = clientWith();
    const { host } = await shown(client, true);
    await click(host, C["v4.deletePrivate.open"]!);
    expect(dialog()!.querySelector("[data-delete-private-dig-working]")?.textContent).toBe(C["v4.deletePrivate.digWorking"]);
    expect(dialog()!.querySelector("[data-delete-private-press]")).toBeNull();
    expect(dialog()!.querySelector("[data-delete-private-ack]")).toBeNull();
  });
});

describe("what the delete answers", () => {
  it("CLEANED: the page is handed the news for the list", async () => {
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

  it("PENDING every time while the debate still reads private: the list says it is being deleted", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValue({ status: "PENDING" }) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(client.deletePrivateDebate).toHaveBeenCalledTimes(3);
    expect(onDeleted).toHaveBeenCalledWith("PENDING");
  });

  it("PENDING, then a refused resend, and the debate can no longer be read: it was finished in the background", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockResolvedValueOnce({ status: "PENDING" }).mockRejectedValueOnce(notFound()) });
    const { host, onDeleted } = await shown(client);
    client.readRunVisibility.mockRejectedValue(notFound());
    await deleteIt(host);
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it("refused, and the debate can no longer be read: it was already deleted (another tab)", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(notFound()) });
    const { host, onDeleted } = await shown(client);
    client.readRunVisibility.mockRejectedValue(notFound());
    await deleteIt(host);
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it.each([
    ["the must-be-private refusal", new ContractHttpError("CONFLICT", 409, "x", "DEBATE_MUST_BE_PRIVATE"), "MUST_BE_PRIVATE", P["public.publication.mustBePrivate"]],
    ["a debate saved the older way", new ContractHttpError("CONFLICT", 409, "x", "LEGACY_CONTENT_RETAINED"), "LEGACY", C["v4.deletePrivate.legacy"]],
    ["a confirmation not accepted", notFound(), "NOT_ACCEPTED", C["v4.deletePrivate.notAccepted"]],
    ["deleting switched off", new ContractHttpError("UNAVAILABLE", 503, "x", "ACCOUNT_ERASURE_UNAVAILABLE"), "UNAVAILABLE", C["v4.deletePrivate.unavailable"]]
  ])("%s: a plain sentence in the dialog, nothing handed on", async (_name, failure, refusal, sentence) => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(failure) });
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(onDeleted).not.toHaveBeenCalled();
    const said = dialog()!.querySelector(`[data-delete-private-refused="${refusal}"]`);
    expect(said?.textContent).toBe(sentence);
    expect(dialog()!.textContent).not.toMatch(/DEBATE_MUST_BE_PRIVATE|LEGACY_CONTENT_RETAINED|NOT_FOUND|ACCOUNT_ERASURE_UNAVAILABLE|409|404|503/u);
  });

  it("refused while the debate went public meanwhile: says it cannot be deleted, and Delete is no longer offered", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(new ContractHttpError("CONFLICT", 409, "x", "DEBATE_MUST_BE_PRIVATE")) });
    const { host } = await shown(client);
    await deleteIt(host);
    await click(document.body, C["v4.deletePrivate.close"]!);
    expect(dialog()).toBeNull();
    expect(host.querySelector("[data-delete-private-open]")).toBeNull();
  });

  it("no answer and the debate cannot be read either: says so, without claiming nothing was deleted", async () => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) });
    const { host, onDeleted } = await shown(client);
    client.readRunVisibility.mockRejectedValue(new ContractHttpError("UNAVAILABLE", 503, "x", "UNAVAILABLE"));
    await deleteIt(host);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(dialog()!.querySelector("[data-delete-private-refused=UNKNOWN]")?.textContent).toBe(C["v4.deletePrivate.unknown"]);
  });
});

describe("coming back from a sign-in provider", () => {
  it("the security check is asked for exactly this debate's Delete before the browser goes to the provider, and nothing is stored", async () => {
    const client = clientWith({
      authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["provider"], step_up_providers: ["google"] }),
      beginSocialStepUp: vi.fn().mockRejectedValue(new Error("stop before leaving"))
    });
    const { host } = await shown(client);
    await click(host, C["v4.deletePrivate.open"]!);
    await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
    await click(document.body, P["public.publication.permanentlyDelete"]!);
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
