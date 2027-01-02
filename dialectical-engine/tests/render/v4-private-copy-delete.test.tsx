// @vitest-environment jsdom

import { act, StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { V4PrivateCopyDelete } from "../../apps/ui/components/v4/V4PrivateCopyDelete.js";
import { click, input, mount, unmount } from "./task11-harness.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

/*
 * The one Delete of a private copy (the whole copy, never one dig), the same kind of confirmation as deleting a private debate: a warning
 * with its acknowledgement, the security check for DELETE_PRIVATE_DEBATE given for the debate the server names, then the delete
 * (DELETE /v1/account/private-copies/{id}), whose every answer is said: DELETED and DELETING are handed to the page; WAIT_RUNNING,
 * NOT_CONFIRMED, NOT_FOUND, a refusal of the route's policy and a lost answer each have their sentence in the dialog. While a dig is known to
 * run, the dialog says to wait and offers no Delete.
 */

const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const TARGET = "f6100000-0000-4000-8000-000000000001";
const C = v4 as Record<string, string>;
const TOKEN = "g".repeat(43);
const PASSWORD_WAY = auth["auth.security.passwordMethod"].split(/\s+·\s+/u).join(", ");
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

const grant = () => ({ status: "step_up_complete", csrf_token: "c".repeat(43),
  step_up_grant: { action: "DELETE_PRIVATE_DEBATE", target_run_id: TARGET, token: TOKEN, expires_at: new Date(Date.now() + 300_000).toISOString() } });
const clientWith = (deleted: () => Promise<unknown>) => ({
  deletePrivateCopy: vi.fn(deleted),
  authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] }),
  stepUp: vi.fn().mockResolvedValue(grant())
});
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const dialog = () => document.querySelector<HTMLElement>("[data-private-copy-delete-dialog]");

async function shown(client: ReturnType<typeof clientWith>, digRunning = false, target: string | null = TARGET) {
  const onDeleted = vi.fn();
  const onRefused = vi.fn();
  const { host, root } = await mount(<StrictMode><V4PrivateCopyDelete publicRef={PUBLIC_REF} deleteTarget={target} digRunning={digRunning} catalog={C}
    client={client as never} onDeleted={onDeleted} onRefused={onRefused} /></StrictMode>);
  cleanups.push(() => unmount(root, host));
  return { host, onDeleted, onRefused };
}
async function deleteIt(host: HTMLElement): Promise<void> {
  await click(host, C["v4.privateCopy.delete.open"]!);
  expect(dialog()!.querySelector("[data-private-copy-delete-warning]")!.textContent).toBe(C["v4.privateCopy.delete.explanation"]);
  await act(async () => document.querySelector<HTMLInputElement>("[data-private-copy-delete-ack]")!.click());
  await click(document.body, C["v4.privateCopy.delete.press"]!);
  await click(document.body, PASSWORD_WAY);
  await input(document.body, "[name=security-password]", "test-password");
  await input(document.body, "[name=security-code]", "123456");
  await settle();
}

describe("the tab goes to Google for the sign-in and comes back", () => {
  it("the warning is open again, not ticked, and nothing was deleted: the person confirms once more", async () => {
    window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF}/private-copy`);
    const { host } = await shown(clientWith(async () => ({ state: "DELETED", dig_count: 0 })));
    await click(host, C["v4.privateCopy.delete.open"]!);
    await act(async () => document.querySelector<HTMLInputElement>("[data-private-copy-delete-ack]")!.click());
    await click(document.body, C["v4.privateCopy.delete.press"]!);
    const client = clientWith(async () => ({ state: "DELETED", dig_count: 0 }));
    const trip = await toGoogleAndBack({ purpose: "CONFIRM", leave: async () => { while (cleanups.length) await cleanups.pop()!(); }, load: async () => { await shown(client); await settle(); } });
    expect([trip.left, trip.after]).toEqual([true, null]);
    expect(document.querySelector<HTMLInputElement>("[data-private-copy-delete-ack]")!.checked).toBe(false);
    expect([client.stepUp.mock.calls, client.deletePrivateCopy.mock.calls]).toEqual([[], []]);
  });
});

describe("the private copy's one Delete", () => {
  it("nothing to delete: nothing is drawn", async () => {
    const { host } = await shown(clientWith(async () => ({ state: "DELETED", dig_count: 0 })), false, null);
    expect(host.querySelector("[data-private-copy-delete]")).toBeNull();
  });

  it.each(["DELETED", "DELETING"] as const)("%s: confirmed for the debate the server names, then handed to the page", async (state) => {
    const client = clientWith(async () => ({ state, dig_count: 2 }));
    const { host, onDeleted } = await shown(client);
    await deleteIt(host);
    expect(client.stepUp.mock.calls[0]![2]).toEqual({ action: "DELETE_PRIVATE_DEBATE", target_run_id: TARGET });
    expect(client.deletePrivateCopy).toHaveBeenCalledWith(PUBLIC_REF, TOKEN);
    expect(onDeleted).toHaveBeenCalledWith(state);
  });

  it.each([
    ["WAIT_RUNNING", async () => ({ state: "WAIT_RUNNING", dig_count: 0 })],
    // A page read just before a team review began: the server refuses with WAIT_REVIEW, and nothing was deleted.
    ["WAIT_REVIEW", async () => ({ state: "WAIT_REVIEW", dig_count: 0 })],
    ["NOT_CONFIRMED", async () => ({ state: "NOT_CONFIRMED", dig_count: 0 })],
    ["NOT_FOUND", async () => ({ state: "NOT_FOUND", dig_count: 0 })],
    ["NOT_ACCEPTED", async () => { throw new ContractHttpError("FORBIDDEN" as never, 403, "x", "CSRF_REQUIRED"); }],
    ["UNCONFIRMED", async () => { throw new ContractHttpError("NETWORK_FAILURE", 0, "Network failure"); }],
    // A 409 this page does not know yet (a newer server's answer, such as one for a review): nothing was deleted, the general sentence.
    ["NOT_CONFIRMED", async () => { throw new ContractHttpError("INVALID_RESPONSE" as never, 409, "an answer this page does not know"); }]
  ] as const)("%s: said in the dialog, nothing handed to the page, the page told of the answer", async (answer, deleted) => {
    const { host, onDeleted, onRefused } = await shown(clientWith(deleted));
    await deleteIt(host);
    expect(dialog()!.querySelector(`[data-private-copy-delete-refused='${answer}']`)!.textContent).toBe(C[`v4.privateCopy.delete.${answer}`]);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onRefused).toHaveBeenCalledWith(answer);
    await click(document.body, C["v4.privateCopy.delete.close"]!);
    expect(dialog()).toBeNull();
  });

  it("WAIT_REVIEW is said in its own words", () => {
    expect(C["v4.privateCopy.delete.WAIT_REVIEW"]).toBe("The public debate is being reviewed. You can delete your copy when the review ends. Nothing was deleted.");
  });

  // Flicker check (1 Jan 2027): the dialog fell to one small line while the delete was sent, and then the page was replaced.
  it("while the delete is sent the confirm step stays drawn, locked, with the line that says so, and cannot be closed", async () => {
    let answer = (_given: unknown): void => undefined;
    const { host, onDeleted } = await shown(clientWith(() => new Promise((done) => { answer = done; })));
    await deleteIt(host);
    expect(dialog()!.getAttribute("data-private-copy-delete-step")).toBe("WORKING");
    expect(dialog()!.querySelector("[data-private-copy-delete-working]")!.textContent).toBe(C["v4.privateCopy.delete.deleting"]);
    expect(dialog()!.querySelector("[data-private-copy-delete-warning]")).not.toBeNull();
    expect(dialog()!.querySelector<HTMLInputElement>("[data-private-copy-delete-ack]")!.disabled).toBe(true);
    const confirm = dialog()!.querySelector("[data-private-copy-delete-confirm]")!;
    expect(confirm.querySelector("[name=security-password]")).not.toBeNull();
    expect([...confirm.querySelectorAll<HTMLButtonElement>("button, input")].filter((one) => !one.matches(":disabled")).map((one) => one.outerHTML)).toEqual([]);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialog()).not.toBeNull();
    await act(async () => { answer({ state: "DELETED", dig_count: 1 }); });
    await settle();
    expect(onDeleted).toHaveBeenCalledWith("DELETED");
  });

  it("a dig known to be running: the dialog says to wait, with no acknowledgement and no Delete", async () => {
    const client = clientWith(async () => ({ state: "DELETED", dig_count: 1 }));
    const { host } = await shown(client, true);
    await click(host, C["v4.privateCopy.delete.open"]!);
    expect(dialog()!.querySelector("[data-private-copy-delete-running]")!.textContent).toBe(C["v4.privateCopy.delete.digRunning"]);
    expect(dialog()!.querySelector("[data-private-copy-delete-ack], [data-private-copy-delete-press]")).toBeNull();
    expect(client.deletePrivateCopy).not.toHaveBeenCalled();
  });
});
