// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import homeEnglish from "../../apps/ui/messages/en/home.json" with { type: "json" };
import homeFrench from "../../apps/ui/messages/fr/home.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/*
 * The count on a public debate's byline (design frames PublicDebate and PublicDebateSignedIn, build/app/screens/18-public-help.js
 * `head`; owner, 30 Nov 2026): after the byline, a tag with the upvote arrow and the short count, the exact count said to a screen
 * reader. Shown, never pressed: the vote box lives on the library's list, so the page has no voting control. No tag when the API
 * sent no count (its count read failed, or an API from before it).
 */
const base = PublicDebateSchema.parse({
  public_ref: "22222222-2222-4222-8222-222222222222", author_pseudonym: "Made-up Author", question: "A made-up public question?",
  published_at: "2026-08-24T00:00:00.000Z",
  answer: { terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate", summary_segments: [{ text: "A made-up summary." }],
    badges: [], residual_objections: [], reversal_point: "A made-up turn.", as_of: "2026-08-24T00:00:00.000Z" }
});

let root: Root | null = null;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network in this test"); }));
});
afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function page(debate: PublicDebate, locale: "en" | "fr" = "en"): Promise<HTMLElement> {
  const main = document.createElement("main");
  document.body.append(main);
  root = createRoot(main);
  await act(async () => {
    root!.render(<PublicDebatePageClient debate={debate} locale={locale} storyLocale="en" storyCatalog={publicEnglish} publicCatalog={publicEnglish}
      homeCatalog={locale === "fr" ? homeFrench : homeEnglish} v4Catalog={v4English} />);
  });
  return main;
}

describe("the count on a public debate's byline (PublicDebate, PublicDebateSignedIn)", () => {
  it("is a tag after the byline: the arrow, the short count, and the exact count for a screen reader", async () => {
    const main = await page({ ...base, vote_count: 1248 });
    const by = main.querySelector(".pd-by")!;
    expect([...by.children].map((child) => child.className)).toEqual(["pd-byW", "tag"]);
    const tag = by.querySelector(":scope > .tag")!;
    const mark = tag.querySelector(":scope > .voteMark")!;
    expect(mark.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    const [, shown, said] = [...mark.children];
    expect([shown?.getAttribute("aria-hidden"), shown?.textContent]).toEqual(["true", "1.2k"]);
    expect([said?.className, said?.textContent]).toEqual(["sr", "Upvotes: 1248"]);
  });

  it("is shown, never pressed: the page has no vote control", async () => {
    const main = await page({ ...base, vote_count: 0 });
    expect(main.querySelector(".pd-by .tag")?.textContent).toBe("0Upvotes: 0");
    expect(main.querySelector(".vote, button[aria-pressed], [data-press]")).toBeNull();
    expect(main.querySelector(".pd-by .tag button, .pd-by .tag a")).toBeNull();
  });

  it("writes the count in the reader's language", async () => {
    const main = await page({ ...base, vote_count: 12345 }, "fr");
    const [, shown, said] = [...main.querySelector(".pd-by .voteMark")!.children];
    expect(shown?.textContent).toBe("12,3k");
    expect(said?.textContent).toBe(homeFrench["home.landing.topVotes"].replace("{count}", "12345"));
  });

  it("is left out when the API sent no count", async () => {
    const main = await page(base);
    expect(main.querySelector(".pd-by .tag")).toBeNull();
    expect([...main.querySelector(".pd-by")!.children].map((child) => child.className)).toEqual(["pd-byW"]);
  });
});
