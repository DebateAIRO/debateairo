// @vitest-environment jsdom

import { act, StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import publicCatalog from "../../apps/ui/messages/en/public.json";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { V4DeletePrivate } from "../../apps/ui/components/v4/V4DeletePrivate.js";
import { allMapsDeletedHref, deletedNewsOf, DELETED_NEWS_KEY } from "../../apps/ui/lib/v4/allMaps.js";
import { click, input, mount, unmount } from "./task11-harness.js";
import { installFocusFixup } from "./kbd-focus-fixup.js";

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

/*
 * "Delete this dig" on a dig that keeps a page of its own (lib/v4/digApart.ts): the debate's Delete with all its steps, offered only when
 * the visibility read says it is a private dig AND the page's own `stillApart` says it may still be deleted, both read again as the dialog
 * opens and just before sending, and said in a dig's words. The read's shapes are the server's (apps/api/src/publications.ts): a dig
 * reads PRIVATE with `dig: true`.
 */

const RUN = "33333333-3333-4333-8333-333333333333";
const C = v4 as Record<string, string>;
const P = publicCatalog as Record<string, string>;
const TOKEN = "h".repeat(43);
const PASSWORD_WAY = auth["auth.security.passwordMethod"].split(/\s+·\s+/u).join(", ");
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

const A_DIG = Object.freeze({ state: "PRIVATE", public_ref: null, dig: true });
const http = (status: number, serverCode: string | null) => new ContractHttpError("HTTP_ERROR" as never, status, "x", serverCode);
const lost = () => new ContractHttpError("NETWORK_FAILURE", 0, "Network failure");
const grant = () => ({ status: "step_up_complete", csrf_token: "c".repeat(43),
  step_up_grant: { action: "DELETE_PRIVATE_DEBATE", target_run_id: RUN, token: TOKEN, expires_at: new Date(Date.now() + 300_000).toISOString() } });

function clientWith(over: Record<string, unknown> = {}) {
  return {
    readRunVisibility: vi.fn().mockResolvedValue(A_DIG),
    deletePrivateDebate: vi.fn().mockResolvedValue({ status: "CLEANED" }),
    authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] }),
    stepUp: vi.fn().mockResolvedValue(grant()),
    ...over
  };
}

async function shown(client: ReturnType<typeof clientWith>, stillApart = vi.fn<() => Promise<boolean | null>>().mockResolvedValue(true)) {
  const onDeleted = vi.fn();
  const { host, root } = await mount(<StrictMode><V4DeletePrivate runId={RUN} catalog={C} publicCatalog={P} client={client as never}
    dig={{ stillApart }} onDeleted={onDeleted} retryMs={0} /></StrictMode>);
  const unfix = installFocusFixup();
  cleanups.push(async () => { unfix(); await unmount(root, host); });
  await settle();
  return { host, onDeleted, stillApart };
}

const dialog = () => document.querySelector<HTMLElement>("[data-delete-private-dialog]");
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const refused = () => dialog()?.querySelector("[data-delete-private-refused]");

async function openIt(host: HTMLElement): Promise<void> {
  await click(host, C["v4.deleteDig.open"]!);
  await settle();
}
async function toConfirm(host: HTMLElement): Promise<void> {
  await openIt(host);
  await act(async () => document.querySelector<HTMLInputElement>("[data-delete-private-ack]")!.click());
  await click(document.body, C["v4.deleteDig.press"]!);
}
async function prove(): Promise<void> {
  await click(document.body, PASSWORD_WAY);
  await input(document.body, "[name=security-password]", "test-password");
  await input(document.body, "[name=security-code]", "123456");
  await settle();
}

describe("where Delete is offered on a dig", () => {
  it("a private dig the page still offers it on: one quiet line in a dig's words", async () => {
    const { host, stillApart } = await shown(clientWith());
    const open = host.querySelector<HTMLButtonElement>("[data-delete-private-open]");
    expect(open?.textContent).toBe("Delete this dig");
    expect(host.querySelector("[data-delete-dig]")).not.toBeNull();
    expect(stillApart).toHaveBeenCalled();
  });

  it.each([
    ["a debate that is no dig, by the read's word", { state: "PRIVATE", public_ref: null }, true],
    ["a published run", { state: "PUBLISHED", public_ref: "22222222-2222-4222-8222-222222222222", dig: true }, true],
    ["a dig whose Make public waits (never for a dig; refused all the same)", { state: "PRIVATE", public_ref: null, dig: true, publish_wait: { state: "WAITING" } }, true],
    ["a dig the page no longer offers it on", A_DIG, false],
    ["a dig whose page could not say", A_DIG, null]
  ] as const)("not on %s", async (_name, read, apart) => {
    const { host } = await shown(clientWith({ readRunVisibility: vi.fn().mockResolvedValue(read) }), vi.fn().mockResolvedValue(apart));
    expect(host.querySelector("[data-delete-private]")).toBeNull();
    expect(host.textContent).toBe("");
  });
});

describe("the dig's dialog", () => {
  it("says dig, not debate: heading, warning, acknowledgement and button; nothing about digs of it or a dig at work", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    await openIt(host);
    const open = dialog()!;
    expect(open.getAttribute("data-delete-private-step")).toBe("WARN");
    expect(open.querySelector("h2")!.textContent).toBe("Delete this dig");
    expect(open.querySelector("[data-delete-private-warning]")!.textContent).toBe(C["v4.deleteDig.explanation"]);
    expect(open.textContent).toContain("I understand that I cannot get this dig back once its keys are destroyed.");
    expect(open.textContent).not.toContain(P["public.publication.deleteExplanation"]);
    expect(open.textContent).not.toContain("debate");
    expect(open.querySelector("[data-delete-private-digs], [data-delete-private-dig-working]")).toBeNull();
    expect(open.querySelector<HTMLButtonElement>("[data-delete-private-press]")!.textContent).toBe("Delete dig");
    expect(open.querySelector<HTMLButtonElement>("[data-delete-private-press]")!.disabled).toBe(true);
    await click(document.body, P["public.publication.cancel"]!);
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
  });

  it("asks the page again as it opens: a dig no longer offered is said so in a dig's words, and the line goes", async () => {
    const client = clientWith();
    const { host, stillApart } = await shown(client);
    stillApart.mockResolvedValue(false);
    await openIt(host);
    expect(refused()?.getAttribute("data-delete-private-refused")).toBe("NOT_OFFERED");
    expect(refused()?.textContent).toBe("This dig cannot be deleted here. Nothing was deleted.");
    expect(dialog()!.querySelector("h2")!.textContent).toBe("This dig was not deleted");
    await click(document.body, C["v4.deletePrivate.close"]!);
    expect(host.querySelector("[data-delete-private-open]")).toBeNull();
  });

  it("asks the page again just before sending: a dig no longer offered is not sent", async () => {
    const client = clientWith();
    const { host, stillApart, onDeleted } = await shown(client);
    await toConfirm(host);
    stillApart.mockResolvedValue(false);
    await prove();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(refused()?.textContent).toBe(C["v4.deleteDig.notOffered"]);
  });

  it("a page that cannot say just before sending sends nothing, and says it in a dig's words", async () => {
    const client = clientWith();
    const { host, stillApart } = await shown(client);
    await toConfirm(host);
    stillApart.mockResolvedValue(null);
    await prove();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(refused()?.textContent).toBe("We could not check the dig just now, so nothing was deleted. Try again in a moment.");
  });

  it("a read that says it is no dig any more just before sending sends nothing", async () => {
    const client = clientWith();
    const { host } = await shown(client);
    await toConfirm(host);
    client.readRunVisibility.mockResolvedValue({ state: "PRIVATE", public_ref: null });
    await prove();
    expect(client.deletePrivateDebate).not.toHaveBeenCalled();
    expect(refused()?.textContent).toBe(C["v4.deleteDig.notOffered"]);
  });

  it("CLEANED: the security check is the debate's own action on this run, and the page is told it is deleted", async () => {
    const client = clientWith();
    const { host, onDeleted } = await shown(client);
    await toConfirm(host);
    await prove();
    expect(client.stepUp).toHaveBeenCalledWith("test-password", "123456", { action: "DELETE_PRIVATE_DEBATE", target_run_id: RUN });
    expect(client.deletePrivateDebate).toHaveBeenCalledWith(RUN, TOKEN);
    expect(onDeleted).toHaveBeenCalledWith("DONE");
  });

  it.each([
    ["the server says it was saved the older way", http(409, "LEGACY_CONTENT_RETAINED"), C["v4.deleteDig.legacy"], "This dig was not deleted"],
    ["the server says it must be private (never for a dig)", http(409, "DEBATE_MUST_BE_PRIVATE"), C["v4.deleteDig.notOffered"], "This dig was not deleted"],
    // Migration 0248: the server's rule refuses the dig, or could not be checked just now; nothing was deleted either way.
    ["the server's rule refuses it", http(409, "DIG_NOT_DELETABLE"), C["v4.deleteDig.notOffered"], "This dig was not deleted"],
    ["the server could not check its rule just now", http(409, "DELETE_NOT_CHECKED"), C["v4.deleteDig.readFailed"], "This dig was not deleted"],
    ["the answer is lost", lost(), C["v4.deleteDig.unconfirmed"], C["v4.deletePrivate.unconfirmedTitle"]]
  ])("%s: said in a dig's words", async (_name, failure, line, title) => {
    const client = clientWith({ deletePrivateDebate: vi.fn().mockRejectedValue(failure) });
    const { host, onDeleted } = await shown(client);
    await toConfirm(host);
    await prove();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(refused()?.textContent).toBe(line);
    expect(dialog()!.querySelector("h2")!.textContent).toBe(title);
  });
});

describe("the list's news after a dig was deleted", () => {
  it("has addresses of its own, read back, and its own sentences", () => {
    expect(allMapsDeletedHref("DIG_DONE")).toBe("/debates?maps=all&deleted=dig");
    expect(allMapsDeletedHref("DIG_PENDING")).toBe("/debates?maps=all&deleted=dig-pending");
    expect(deletedNewsOf("dig")).toBe("DIG_DONE");
    expect(deletedNewsOf("dig-pending")).toBe("DIG_PENDING");
    // A debate's news is unchanged.
    expect(allMapsDeletedHref("DONE")).toBe("/debates?maps=all&deleted=1");
    expect(deletedNewsOf("1")).toBe("DONE");
    expect(C[DELETED_NEWS_KEY.DIG_DONE]).toBe("Your dig was deleted.");
    expect(C[DELETED_NEWS_KEY.DIG_PENDING]).toBe("Your dig is being deleted. If you can still open it in a few minutes, delete it again.");
    expect(C[DELETED_NEWS_KEY.DONE]).toBe(C["v4.deletePrivate.deleted"]);
  });
});
