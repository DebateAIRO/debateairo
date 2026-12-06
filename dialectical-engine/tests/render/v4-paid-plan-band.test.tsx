// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PublicRunCalls } from "@debateai/contract";
import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4PaidPlanBand } from "../../apps/ui/components/v4/V4PaidPlanBand.js";
import { DEBATE_WORK } from "../../apps/ui/lib/billing/planWork.js";
import { callsWithoutWeb } from "../../apps/ui/lib/v4/runCalls.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

/*
 * Under a public debate that looked nothing up on the web, the page says what a paid plan adds to the same question
 * and links to the plans: only while paid plans are sold, only on the live page, and never under a debate that searched.
 */
const V4 = v4English as Record<string, string>;
const PUBLIC = publicEnglish as Record<string, string>;
const NO_WEB: PublicRunCalls = {
  paths: [
    { path_id: "b1", counts: [{ kind: "ARGUING", calls: 5, retries: 1 }, { kind: "SCORING", calls: 6, retries: 0 }] },
    { path_id: "b2", counts: [{ kind: "ARGUING", calls: 4, retries: 0 }, { kind: "SUMMING", calls: 2, retries: 0 }] }
  ]
};
const WITH_WEB: PublicRunCalls = {
  paths: [{ path_id: "b1", counts: [{ kind: "WEB", calls: 3, retries: 0 }, { kind: "ARGUING", calls: 5, retries: 0 }] }]
};

function page(calls: PublicRunCalls | undefined, plansHref?: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <PublicDebateOverview
      debate={publicReadsDebate(calls === undefined ? {} : { calls })} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en"
      onDetails={() => undefined} onRead={() => undefined} {...(plansHref === undefined ? {} : { plansHref })}
    />
  );
  return host;
}
const band = (host: HTMLElement): HTMLElement | null => host.querySelector<HTMLElement>("[data-public-paid-band]");

describe("a debate's calls when it looked nothing up", () => {
  it("adds up the paths' calls, retries too, when no path read the web and no point rests on a page", () => {
    expect(callsWithoutWeb(NO_WEB, [{}, { sources: [] }])).toBe(18);
  });

  it("is nothing when a path read the web, a point rests on a page, or the debate carries no counts", () => {
    expect(callsWithoutWeb(WITH_WEB, [])).toBeNull();
    expect(callsWithoutWeb(NO_WEB, [{ sources: [{}] }])).toBeNull();
    expect(callsWithoutWeb(undefined, [])).toBeNull();
    expect(callsWithoutWeb(null, [])).toBeNull();
    expect(callsWithoutWeb({ paths: [] }, [])).toBeNull();
  });
});

describe("the band under a debate that looked nothing up", () => {
  it("sets the debate's own calls beside a paid debate's, and leads to the plans", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<V4PaidPlanBand calls={18} plansHref="/pricing" catalog={V4} locale="en" />);
    const marks = host.querySelector(".pd-paidMarks")!;
    expect(marks.querySelectorAll("i:not(.more)")).toHaveLength(18);
    expect(marks.querySelectorAll("i.more")).toHaveLength(DEBATE_WORK.paid.calls - 18);
    expect(marks.getAttribute("aria-label")).toBe("18 marks beside 182 more: this debate's AI calls beside those of a paid plan");
    expect(host.textContent).toContain("nothing was looked up on the web");
    expect(host.textContent).toContain("5+ AIs, about 200 AI calls");
    expect(host.textContent).toContain("White: the 18 AI calls made on this debate's paths. The count at the top of the page is larger: it also includes the calls outside the paths, such as writing the answer.");
    const plans = host.querySelector<HTMLAnchorElement>("a.btn.cta")!;
    expect(plans.getAttribute("href")).toBe("/pricing");
    expect(plans.textContent).toBe("See the plans");
    expect(host.textContent).not.toMatch(/\$|€|USD|credit/iu);
  });

  it("never draws more marks than a paid debate makes, for a debate with more calls than that", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<V4PaidPlanBand calls={260} plansHref="/pricing" catalog={V4} locale="en" />);
    expect(host.querySelectorAll(".pd-paidMarks i")).toHaveLength(DEBATE_WORK.paid.calls);
    expect(host.querySelectorAll(".pd-paidMarks i.more")).toHaveLength(0);
  });

  it("stands on the page only while paid plans are sold, and only under a debate that looked nothing up", () => {
    expect(band(page(NO_WEB, "/pricing"))).not.toBeNull();
    // Billing off, or a publication review: no plans address, no band.
    expect(band(page(NO_WEB))).toBeNull();
    // A debate that searched, and one published before debates carried their counts.
    expect(band(page(WITH_WEB, "/pricing"))).toBeNull();
    expect(band(page(undefined, "/pricing"))).toBeNull();
  });
});
