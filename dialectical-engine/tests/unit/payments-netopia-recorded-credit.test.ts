// tests/unit/payments-netopia-recorded-credit.test.ts
// Spec 2026-10-05 §2.12.3: what NETOPIA's sandbox answered on 29 November 2026 to the credit call (one payment given back
// whole, one in parts) and to the status reads after it, run through the package's REAL readers. The recordings are scrubbed
// (no key, no POS signature, a made-up payer and merchant); they pin the facts the refund code rests on.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { paymentNothingSent } from "@debateai/billing-core";
import { parseJsonKeepingNumberText } from "@debateai/payments-netopia";
import { readCreditAnswer, readPaymentAnswer } from "../../packages/payments-netopia/src/answers.js";
import { buildCreditBody } from "../../packages/payments-netopia/src/requests.js";

const DIRECTORY = resolve(import.meta.dirname, "../fixtures/netopia-credit");
type Capture = Readonly<{
  format: string; kind: string; environment: string; recordedOn: string;
  request: Readonly<{ method: string; path: string; bodyText: string }>; httpStatus: number; bodyText: string;
}>;
const captures: Capture[] = readdirSync(DIRECTORY).filter((name) => name.endsWith(".json"))
  .map((name) => JSON.parse(readFileSync(join(DIRECTORY, name), "utf8")) as Capture);
const capture = (kind: string): Capture => {
  const found = captures.find((candidate) => candidate.kind === kind);
  if (found === undefined) throw new Error(`NETOPIA credit capture missing: ${kind}`);
  return found;
};
const answer = (kind: string): unknown => parseJsonKeepingNumberText(capture(kind).bodyText);
const request = (kind: string) => JSON.parse(capture(kind).request.bodyText) as { ntpID: string; amount: number; orderID?: string };
const NOW = new Date("2026-11-30T00:00:00Z");
const WHOLE_ORDER = request("whole-status-after").orderID!;
const PART_ORDER = request("part-status-after-first").orderID!;
const codeOf = (run: () => unknown): string => {
  try { run(); } catch (error) { if (error instanceof TypedDomainError) return error.code; throw error; }
  throw new Error("expected a refusal");
};

describe("NETOPIA's recorded answers to the credit call (sandbox, 29 November 2026)", () => {
  it("are the eleven recordings, of the sandbox, with nothing that looks like a key or a real POS signature", () => {
    expect(captures.map((candidate) => candidate.kind).sort()).toEqual([
      "part-credit-after-all", "part-credit-first", "part-credit-rest", "part-credit-too-much", "part-status-after-first",
      "part-status-after-rest", "unknown-payment-credit", "whole-credit", "whole-credit-again", "whole-status-after", "whole-status-before"
    ]);
    for (const candidate of captures) {
      expect(candidate.format, candidate.kind).toBe("debateai.netopia-credit-capture.v1");
      expect(candidate.environment, candidate.kind).toBe("sandbox");
      const text = `${candidate.request.bodyText}${candidate.bodyText}`;
      for (const pos of text.match(/[A-Z0-9]{4}(?:-[A-Z0-9]{4}){4}/gu) ?? []) expect(pos, candidate.kind).toBe("XXXX-XXXX-XXXX-XXXX-XXXX");
      expect(text, candidate.kind).not.toMatch(/authorization|"[^"]*token[^"]*"\s*:\s*"[^"[]/iu);
    }
  });

  it("were asked with exactly the body the client writes: the payment id and the amount", () => {
    for (const kind of ["whole-credit", "part-credit-first", "part-credit-rest"]) {
      const sent = request(kind);
      expect(capture(kind).request.path, kind).toBe("/operation/credit");
      expect(buildCreditBody({ providerPaymentId: sent.ntpID, amountMicros: sent.amount * 1_000_000 }), kind).toBe(capture(kind).request.bodyText);
    }
  });

  it("read a whole refund as made: approved, the payment asked for, status 8, the amount given back", () => {
    const sent = request("whole-credit");
    const report = readCreditAnswer(answer("whole-credit"), { orderId: WHOLE_ORDER, providerPaymentId: sent.ntpID, now: NOW });
    expect(report).toMatchObject({
      orderId: WHOLE_ORDER, providerPaymentId: sent.ntpID, state: "REFUNDED", providerStatus: "8", amountMicros: 10_000_000, currency: "RON"
    });
    // NETOPIA's time carries no zone, so the caller keeps its own clock.
    expect(report.occurredAt).toBeNull();
  });

  it("read each part of a refund as made, with the part's own amount and the same status 8", () => {
    for (const [kind, micros] of [["part-credit-first", 4_000_000], ["part-credit-rest", 6_000_000]] as const) {
      const report = readCreditAnswer(answer(kind), { orderId: PART_ORDER, providerPaymentId: request(kind).ntpID, now: NOW });
      expect(report, kind).toMatchObject({ state: "REFUNDED", providerStatus: "8", amountMicros: micros });
    }
  });

  it("show the status read after a refund: REFUNDED after a part as after the whole, with the payment's own amount, never the part", () => {
    expect(readPaymentAnswer(answer("whole-status-before"), { orderId: WHOLE_ORDER, now: NOW, purpose: "STATUS" }))
      .toMatchObject({ kind: "REPORT", report: { state: "PAID", providerStatus: "3", amountMicros: 10_000_000 } });
    for (const [kind, orderId] of [["whole-status-after", WHOLE_ORDER], ["part-status-after-first", PART_ORDER], ["part-status-after-rest", PART_ORDER]] as const) {
      // The answer carries error 99 "Error" beside status 8: the status still reads.
      expect((answer(kind) as { error: { code: string } }).error.code, kind).toBe("99");
      expect(readPaymentAnswer(answer(kind), { orderId, now: NOW, purpose: "STATUS" }), kind)
        .toMatchObject({ kind: "REPORT", report: { state: "REFUNDED", providerStatus: "8", amountMicros: 10_000_000 } });
    }
  });

  it("refuse a second refund of a payment given back in full, and one above what is left: HTTP 400, which the client maps as a refusal", () => {
    for (const kind of ["whole-credit-again", "part-credit-too-much", "part-credit-after-all"]) {
      expect(capture(kind).httpStatus, kind).toBe(400);
      expect((answer(kind) as { code: string }).code, kind).toBe("400");
    }
    // After 4 of 10 went back, 7 more was refused and 6 was approved.
    expect([request("part-credit-first").amount, request("part-credit-too-much").amount, request("part-credit-rest").amount]).toEqual([4, 7, 6]);
  });

  it("read a refund of a payment number NETOPIA does not hold as its refusal 103: nothing went back", () => {
    expect(capture("unknown-payment-credit").httpStatus).toBe(200);
    let caught: unknown = null;
    try {
      readCreditAnswer(answer("unknown-payment-credit"), { orderId: WHOLE_ORDER, providerPaymentId: request("unknown-payment-credit").ntpID, now: NOW });
    } catch (error) { caught = error; }
    expect((caught as TypedDomainError).code).toBe("PAYMENT_CONFIGURATION_REFUSED:103");
    expect(paymentNothingSent(caught)).toBe(true);
    expect(codeOf(() => readCreditAnswer(answer("whole-credit"), { orderId: WHOLE_ORDER, providerPaymentId: "1111111", now: NOW })))
      .toBe("PAYMENT_RESPONSE_INVALID:ntpID");
  });
});
