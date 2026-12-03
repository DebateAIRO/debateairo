// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, createContractClient } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import settings from "../../apps/ui/messages/en/settings.json";
import publicCatalog from "../../apps/ui/messages/en/public.json";
import { SecurityActionResume } from "../../apps/ui/components/auth/SecurityActionResume.js";
import { publishDebate, publishFailureOf, publishReturnHref, rememberPublishReturn } from "../../apps/ui/lib/publication/publishDebate.js";
import { mount, unmount } from "./task11-harness.js";

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));
// The security check stands in as one press that confirms with the provider's proof.
vi.mock("@/components/auth/SecurityConfirmation", () => ({ SecurityConfirmation: ({ onConfirmed, initialProof }: {
  onConfirmed: (proof: unknown) => void; initialProof?: unknown
}) => <button type="button" data-confirm="" onClick={() => onConfirmed(initialProof)}>Confirm</button> }));

/*
 * The one publish press both debate pages share (lib/publication/publishDebate.ts): what each answer of the route means, the press itself
 * (the grant and the warning's acknowledgement), and the way back from a sign-in provider's security check to the page the press started on.
 */

const runId = "33333333-3333-4333-8333-333333333333";
const http = (status: number, serverCode: string | null, statement: unknown = null) =>
  new ContractHttpError("HTTP_ERROR" as never, status, String(serverCode), serverCode, statement as never);
const statement = { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" };

beforeEach(() => {
  try { window.sessionStorage.clear(); } catch { /* none */ }
});

describe("what a publish press's answer means", () => {
  it("reads each answer of the route", () => {
    expect(publishFailureOf(http(410, "DEBATE_REMOVED_BY_CHECK"))).toEqual({ kind: "REMOVED" });
    expect(publishFailureOf(http(409, "PUBLICATION_APPROVAL_REQUIRED"))).toEqual({ kind: "APPROVAL_REQUIRED" });
    expect(publishFailureOf(http(409, "PUBLICATION_CONTENT_REFUSED", statement))).toEqual({ kind: "REFUSED", statement });
    expect(publishFailureOf(http(503, "PUBLICATION_CHECK_UNAVAILABLE"))).toEqual({ kind: "CHECK_UNAVAILABLE" });
    expect(publishFailureOf(http(409, "DIG_NOT_PUBLISHABLE"))).toEqual({ kind: "DIG" });
    expect(publishFailureOf(http(429, "ADMISSION_RATE_LIMITED"))).toEqual({ kind: "LIMIT" });
    expect(publishFailureOf(http(404, "RUN_NOT_FOUND"))).toEqual({ kind: "UNAUTHORIZED" });
    expect(publishFailureOf(http(500, null))).toEqual({ kind: "UNKNOWN" });
    expect(publishFailureOf(new Error("offline"))).toEqual({ kind: "UNKNOWN" });
  });

  it("presses the route with the grant and the warning's acknowledgement, and never throws", async () => {
    const sent: unknown[] = [];
    const fetchStub = vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ state: "PUBLISHED", public_ref: "11111111-1111-4111-8111-111111111111" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const client = createContractClient("http://api.test", fetchStub as never);
    const grant = "g".repeat(43);
    await expect(publishDebate(client, runId, grant)).resolves.toEqual({ kind: "PUBLISHED", visibility: { state: "PUBLISHED", public_ref: "11111111-1111-4111-8111-111111111111" } });
    expect(sent).toEqual([{ step_up_grant: grant, warning_acknowledged: true }]);
    await expect(publishDebate({ publishRun: async () => { throw http(503, "PUBLICATION_CHECK_UNAVAILABLE"); } }, runId, grant))
      .resolves.toEqual({ kind: "CHECK_UNAVAILABLE" });
  });
});

describe("the way back from a sign-in provider's security check", () => {
  const proof = { status: "step_up_complete", csrf_token: "c".repeat(43),
    step_up_grant: { action: "PUBLISH", target_run_id: runId, token: "g".repeat(43), expires_at: new Date(Date.now() + 300_000).toISOString() } };
  const client = (publishRun: () => Promise<unknown>) => ({
    readPublicationReview: vi.fn().mockResolvedValue({ flagged: false, state: "NONE", categories: [], asks_used: 0, may_ask: false, refusal: null }),
    authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 10, available_step_up_methods: ["passkey"], step_up_providers: [] }),
    publishRun: vi.fn(publishRun)
  }) as never;
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
    vi.unstubAllGlobals();
  });

  it("leads to the owner's own debate page when the press started there, and to the older page otherwise", async () => {
    expect(publishReturnHref(runId)).toBe(`/debate/${runId}`);
    rememberPublishReturn(runId, `/v4/debate/${runId}`);
    expect(publishReturnHref(runId)).toBe(`/v4/debate/${runId}`);
    expect(publishReturnHref("another")).toBe("/debate/another");
    const { host, root } = await mount(<SecurityActionResume catalog={auth} settingsCatalog={settings} publicCatalog={publicCatalog} locale="en"
      client={client(async () => ({ state: "PUBLISHED", public_ref: null }))} takeProof={() => proof as never} />);
    cleanup = () => unmount(root, host);
    expect(host.querySelector(`a[href="/v4/debate/${runId}"]`)?.textContent).toBe("Return to your debate");
  });

  it("a publish finished there takes the person back to the owner's own debate page", async () => {
    rememberPublishReturn(runId, `/v4/debate/${runId}`);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, pathname: "/settings/security" });
    const resumeClient = client(async () => ({ state: "PUBLISHED", public_ref: null }));
    const { host, root } = await mount(<SecurityActionResume catalog={auth} settingsCatalog={settings} publicCatalog={publicCatalog} locale="en"
      client={resumeClient} takeProof={() => proof as never} />);
    cleanup = () => unmount(root, host);
    // Its own acknowledgement, then the provider's proof confirms the action.
    await act(async () => host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    await act(async () => host.querySelector<HTMLButtonElement>("[data-confirm]")!.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect((resumeClient as unknown as { publishRun: ReturnType<typeof vi.fn> }).publishRun).toHaveBeenCalledWith(runId, "g".repeat(43));
    expect(assign).toHaveBeenCalledWith(`/v4/debate/${runId}`);
  });
});
