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
