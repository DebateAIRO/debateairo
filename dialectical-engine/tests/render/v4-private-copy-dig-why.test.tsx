// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PrivateCopyDigState } from "@debateai/contract";
import { V4PrivateCopyDigState } from "../../apps/ui/components/v4/V4PrivateCopyDigState.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/* The reason line of a private dig that did not finish on the copy: a dig written in part is never said as kept from being written. */
const CATALOG = v4English as Record<string, string>;
const RUN = "c0000000-0000-4000-8000-000000000003";
const why = (dig: PrivateCopyDigState): string => {
  const html = renderToStaticMarkup(<V4PrivateCopyDigState dig={dig} catalog={CATALOG} onRetry={async () => "REOPENED"} />);
  return new DOMParser().parseFromString(html, "text/html").querySelector("[data-private-copy-dig-why]")?.textContent ?? "";
};

describe("why a private dig did not finish", () => {
  it("written in part, Try again offered: part of it stopped, what was written stays, and Try again goes on from there", () => {
    expect(why({ run_ref: RUN, state: "PARTLY", code: "HELD_COPY_WRITE_FAILED", can_retry: true })).toBe(CATALOG["v4.privateCopy.notWrittenPart"]);
  });

  it("written in part, no Try again: the same sentence without its last clause", () => {
    expect(why({ run_ref: RUN, state: "PARTLY", can_retry: false })).toBe(CATALOG["v4.privateCopy.notWrittenPartFinal"]);
    expect(CATALOG["v4.privateCopy.notWrittenPartFinal"]).not.toContain("Try again");
  });

  it("nothing written: the existing sentence, as before", () => {
    expect(why({ run_ref: RUN, state: "NOT_WRITTEN", code: "HELD_COPY_WRITE_FAILED", can_retry: true })).toBe(CATALOG["v4.privateCopy.notWritten"]);
  });

  it.each([
    ["HELD_COPY_PAGE_REVIEWED", "Our team reviewed the public debate while this dig was waiting. Press Try again to finish it with the debate as it is now.",
      "Our team reviewed the public debate while this dig was waiting."],
    ["HELD_COPY_PAGE_CLOSED", "This dig stopped while the public debate was closed. Press Try again to finish it.",
      "This dig stopped while the public debate was closed."]
  ] as const)("an end the public debate caused (%s): its own sentence, written in part or not; without Try again, its first sentence alone",
    (code, withRetry, without) => {
    for (const state of ["NOT_WRITTEN", "PARTLY"] as const) {
      expect(why({ run_ref: RUN, state, code, can_retry: true })).toBe(withRetry);
      expect(why({ run_ref: RUN, state, code, can_retry: false })).toBe(without);
    }
  });
});
