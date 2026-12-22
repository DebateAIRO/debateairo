// @vitest-environment jsdom

import { createRef, StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import v4 from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { V4MakePublic } from "../../apps/ui/components/v4/V4MakePublic.js";
import { click, input, mount, unmount } from "./task11-harness.js";
import { installFocusFixup } from "./kbd-focus-fixup.js";

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));

/*
 * "Make public" with the real security check: a wrong password or code, or too many tries, is said by the check itself, inside the dialog,
 * and tried again there; a session that ended opens the sign-in window over it. The dialog does not close and nothing is published until a
 * confirmation succeeds.
 * Mounted in React's strict mode, as the site runs in development: mounted twice, the control still answers its press.
 */

const RUN = "11111111-1111-4111-8111-111111111111";
const REF = "22222222-2222-4222-8222-222222222222";
const C = v4 as Record<string, string>;
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

async function opened(stepUp: ReturnType<typeof vi.fn>) {
  const publishRun = vi.fn().mockResolvedValue({ state: "PUBLISHED", public_ref: REF });
  const onPublished = vi.fn();
  const client = {
    readRunVisibility: vi.fn().mockResolvedValue({ state: "PRIVATE", public_ref: null, may_publish: true }),
    readAccountEmail: vi.fn().mockResolvedValue({ email: "a@example.com", recovery_email: null, pending: null }),
    authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ["password_totp"], step_up_providers: [] }),
    stepUp, publishRun,
    readPublicationReview: vi.fn(), requestPublicationReview: vi.fn()
  };
  const placeRef = createRef<HTMLDivElement>();
  const { host, root } = await mount(<StrictMode><V4MakePublic runId={RUN} catalog={C} client={client as never} placeRef={placeRef}
    onPublished={onPublished} onRemoved={vi.fn()} /></StrictMode>);
  const unfix = installFocusFixup();
  cleanups.push(async () => { unfix(); await unmount(root, host); });
  await click(host, C["v4.makePublic.open"]!);
  await click(document.body, C["v4.makePublic.confirm"]!);
  await click(document.body, auth["auth.security.passwordMethod"].split(/\s+·\s+/u).join(", "));
  return { host, publishRun, onPublished };
}

async function prove(code = "123456"): Promise<void> {
  await input(document.body, "[name=security-password]", "test-password");
  await input(document.body, "[name=security-code]", code);
}

it.each([
  [401, "REFUSED", "auth.security.wrongPassword"],
  [429, "REFUSED", "auth.security.tooManyAttempts"]
] as const)("a %s from the security check is said inside the dialog, which stays; the next try publishes", async (status, code, message) => {
  const stepUp = vi.fn()
    .mockRejectedValueOnce(new ContractHttpError("REFUSED", status, "refused", code))
    .mockResolvedValueOnce({ status: "step_up_complete", csrf_token: "c".repeat(43),
      step_up_grant: { action: "PUBLISH", target_run_id: RUN, token: "g".repeat(43), expires_at: new Date(Date.now() + 300_000).toISOString() } });
  const { publishRun, onPublished } = await opened(stepUp);
  await prove();
  const dialog = document.querySelector("[data-make-public-dialog]")!;
  expect(dialog.getAttribute("data-make-public-step")).toBe("CONFIRM");
  expect(dialog.querySelector("[role=alert]")?.textContent).toBe(auth[message]);
  expect(publishRun).not.toHaveBeenCalled();
  await prove("654321");
  expect(publishRun).toHaveBeenCalledWith(RUN, "g".repeat(43));
  expect(onPublished).toHaveBeenCalledWith({ state: "PUBLISHED", public_ref: REF }, "PUBLISHED");
});

it("a session that ended opens the sign-in window over the dialog, which stays, and nothing is published", async () => {
  const stepUp = vi.fn().mockRejectedValue(new ContractHttpError("UNAUTHORIZED", 401, "ended", "SESSION_REQUIRED"));
  const { publishRun } = await opened(stepUp);
  await prove();
  expect(document.querySelector("[data-make-public-dialog]")!.getAttribute("data-make-public-step")).toBe("CONFIRM");
  expect(document.querySelector("[data-sign-in-window]")!.textContent).toContain(C["v4.signInWindow.title"]);
  expect(document.querySelector("a[data-sign-in-window-open]")!.getAttribute("href")).toMatch(/^\/login/u);
  expect(publishRun).not.toHaveBeenCalled();
});
