// @vitest-environment jsdom

import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, createContractClient } from "@debateai/contract";
import auth from "../../apps/ui/messages/en/auth.json";
import settings from "../../apps/ui/messages/en/settings.json";
import publicCatalog from "../../apps/ui/messages/en/public.json";
import { SecurityActionResume } from "../../apps/ui/components/auth/SecurityActionResume.js";
import { publishDebate, publishFailureOf } from "../../apps/ui/lib/publication/publishDebate.js";
import { mount, unmount } from "./task11-harness.js";

vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));
// The security check stands in as one press that confirms with the provider's proof (the resumed publish below).
vi.mock("@/components/auth/SecurityConfirmation", () => ({ SecurityConfirmation: ({ onConfirmed, initialProof }: {
  onConfirmed: (proof: unknown) => void; initialProof?: unknown
}) => <button type="button" data-confirm="" onClick={() => onConfirmed(initialProof)}>Confirm</button> }));

/*
 * The one publish press every page shares (lib/publication/publishDebate.ts): what each answer of the route means, the press itself (the
 * grant and the warning's acknowledgement), and the words of the publish resumed after a sign-in provider's security check
 * (SecurityActionResume), which reads its answer through the same piece.
 */

const runId = "33333333-3333-4333-8333-333333333333";
const http = (status: number, serverCode: string | null, statement: unknown = null) =>
  new ContractHttpError("HTTP_ERROR" as never, status, String(serverCode), serverCode, statement as never);
const statement = { outcome: "BLOCK", parts: ["QUESTION"], ground: "PERSONAL_DATA", personal_details: { parts: ["QUESTION"] }, automated: true, visibility: "PRIVATE" };

describe("what a publish press's answer means", () => {
  it("reads each answer of the route", () => {
    expect(publishFailureOf(http(410, "DEBATE_REMOVED_BY_CHECK"))).toEqual({ kind: "REMOVED" });
    expect(publishFailureOf(http(409, "PUBLICATION_APPROVAL_REQUIRED"))).toEqual({ kind: "APPROVAL_REQUIRED" });
    expect(publishFailureOf(http(409, "PUBLICATION_CONTENT_REFUSED", statement))).toEqual({ kind: "REFUSED", statement });
    expect(publishFailureOf(http(503, "PUBLICATION_CHECK_UNAVAILABLE"))).toEqual({ kind: "CHECK_UNAVAILABLE" });
    expect(publishFailureOf(http(503, "PUBLICATION_UNAVAILABLE"))).toEqual({ kind: "PUBLISHING_UNAVAILABLE" });
    expect(publishFailureOf(http(409, "DIG_NOT_PUBLISHABLE"))).toEqual({ kind: "DIG" });
    expect(publishFailureOf(http(409, "CONFIRMATION_EXPIRED"))).toEqual({ kind: "CONFIRMATION_EXPIRED" });
    expect(publishFailureOf(http(409, "ALREADY_PUBLIC"))).toEqual({ kind: "ALREADY_PUBLIC" });
    expect(publishFailureOf(http(401, null))).toEqual({ kind: "SIGNED_OUT" });
    // The limit's answer carries when the next press may come; without it the time is not known, and none is made up.
    expect(publishFailureOf(http(429, "ADMISSION_RATE_LIMITED"))).toEqual({ kind: "LIMIT", retryAfterMs: null });
    expect(publishFailureOf(new ContractHttpError("HTTP_ERROR" as never, 429, "x", "ADMISSION_RATE_LIMITED", null, null, 7_200_000))).toEqual({ kind: "LIMIT", retryAfterMs: 7_200_000 });
    expect(publishFailureOf(http(409, "DEBATE_DELETED"))).toEqual({ kind: "DELETED" });
    expect(publishFailureOf(http(404, "RUN_NOT_FOUND"))).toEqual({ kind: "UNAUTHORIZED" });
    expect(publishFailureOf(http(400, "BAD_REQUEST"))).toEqual({ kind: "UNAUTHORIZED" });
    expect(publishFailureOf(http(500, null))).toEqual({ kind: "UNKNOWN" });
    expect(publishFailureOf(new Error("offline"))).toEqual({ kind: "UNKNOWN" });
  });

  it("presses the route with the grant and the warning's acknowledgement, and never throws", async () => {
    const sent: unknown[] = [];
    const fetchStub = vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ state: "PUBLISHED", public_ref: "11111111-1111-4111-8111-111111111111" }), { status: 201, headers: { "content-type": "application/json" } });
    });
    const client = createContractClient("http://api.test", fetchStub as never);
    const grant = "g".repeat(43);
    await expect(publishDebate(client, runId, grant)).resolves.toEqual({ kind: "PUBLISHED", visibility: { state: "PUBLISHED", public_ref: "11111111-1111-4111-8111-111111111111" } });
    expect(sent).toEqual([{ step_up_grant: grant, warning_acknowledged: true }]);
    await expect(publishDebate({ publishRun: async () => { throw http(503, "PUBLICATION_CHECK_UNAVAILABLE"); } }, runId, grant))
      .resolves.toEqual({ kind: "CHECK_UNAVAILABLE" });
  });
});

describe("the publish resumed after a sign-in provider's security check", () => {
  const proof = { status: "step_up_complete", csrf_token: "c".repeat(43),
    step_up_grant: { action: "PUBLISH", target_run_id: runId, token: "g".repeat(43), expires_at: new Date(Date.now() + 300_000).toISOString() } };
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
  });

  async function resumed(publishRun: () => Promise<unknown>): Promise<HTMLElement> {
    const client = {
      readPublicationReview: vi.fn().mockResolvedValue({ flagged: false, state: "NONE", categories: [], asks_used: 0, may_ask: false, refusal: null }),
      authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 10, available_step_up_methods: ["passkey"], step_up_providers: [] }),
      publishRun: vi.fn(publishRun)
    };
    const { host, root } = await mount(<SecurityActionResume catalog={auth} settingsCatalog={settings} publicCatalog={publicCatalog} locale="en"
      client={client as never} takeProof={() => proof as never} />);
    cleanup = () => unmount(root, host);
    // Its own acknowledgement, then the provider's proof confirms the action.
    await act(async () => host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    await act(async () => host.querySelector<HTMLButtonElement>("[data-confirm]")!.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(client.publishRun).toHaveBeenCalledWith(runId, "g".repeat(43));
    return host;
  }

  // Before the shared piece, these two said "Publication change was not authorized"; whether anything changed is not known, so they now
  // say the status is unavailable, as the older debate page always did.
  it.each([
    ["no answer (offline)", async () => { throw new TypeError("Failed to fetch"); }],
    ["an answer it cannot read", async () => { throw new ContractHttpError("INVALID_RESPONSE" as never, 201, "unreadable", null); }]
  ])("%s: the status is unavailable, never 'not authorized'", async (_name, publishRun) => {
    const host = await resumed(publishRun);
    expect(host.textContent).toContain(publicCatalog["public.publication.statusUnavailable"]);
    expect(host.textContent).not.toContain(publicCatalog["public.publication.changeUnauthorized"]);
  });

  it("a request the route refused still says it was not authorized", async () => {
    const host = await resumed(async () => { throw http(404, "RUN_NOT_FOUND"); });
    expect(host.textContent).toContain(publicCatalog["public.publication.changeUnauthorized"]);
  });
});
