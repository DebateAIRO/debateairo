// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, publicTrustCounts, type PublicDebateSummary } from "@debateai/contract";
import { howSureKeys } from "../../apps/ui/lib/v4/mapLooks.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => <a {...props}>{children}</a>
}));

import { PublicDebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";

/*
 * The public library row's "how sure" mix (design frame LibraryPublic, build/app/screens/20-lists-report.js `pub`; owner, 30 Nov 2026):
 * between the question's block (.lb-title) and the row's end (.lb-end), the four shades drawn from the counts the API sent
 * (`trust_counts`), then the "How sure" sentence for a screen reader, in the reader's language, in the page's own words. No bar and
 * no sentence when the API sent no counts, or when no point was checked by a second AI (the page draws no bar then either).
 */
const MESSAGES = resolve(process.cwd(), "apps/ui/messages");
const catalog = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(MESSAGES, locale, `${namespace}.json`), "utf8")) as Record<string, string>;
/** The v4 words the home page hands the rows (app/page.tsx LIST_CARD_KEYS and the v4.sure.* sentences). */
const cardWords = (locale: string): Record<string, string> => Object.fromEntries(Object.entries(catalog(locale, "v4")).filter(([key]) =>
  ["v4.phone.openMap", "v4.publicMark.seePage", "v4.wait.leave", "v4.panel.confidence"].includes(key) || key.startsWith("v4.sure.")));

const ROW: PublicDebateSummary = {
  public_ref: "33333333-3333-4333-8333-333333333333", author_pseudonym: "Calm Otter", question: "Should cities build more bike lanes?",
  published_at: "2026-10-24T08:00:00.000Z", models: [], verdict: "SUPPORTED", confidence_band: "moderate", vote_count: 999
};

function library(debates: readonly PublicDebateSummary[], locale = "en", voting = false): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(
    <PublicDebatesBuffer
      debates={debates}
      catalog={{ ...catalog(locale, "home"), ...catalog(locale, "chrome") }}
      timeCatalog={catalog(locale, "time")}
      locale={locale}
      cardWords={cardWords(locale)}
      {...(voting ? { votes: { signedIn: true, voted: new Set<string>(), signInHref: "/login" } } : {})}
    />
  );
  return container;
}

describe("the public library row's \"how sure\" mix (LibraryPublic)", () => {
  it("an answer no AI could check: no bar, no sentence, no band, and never the label of a clear answer", () => {
    const counts = { sure: 3, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0 };
    const rowOf = (extra: Partial<PublicDebateSummary>) => library([{ ...ROW, trust_counts: counts, ...extra }]).querySelector("article.lb-pub")!;
    const unchecked = rowOf({ answer_unchecked: true });
    expect(unchecked.querySelector(".mix, [data-library-sure]")).toBeNull();
    expect(unchecked.querySelector("[data-library-verdict]")!.textContent).toBe(rowOf({ verdict: "CONTESTED" }).querySelector("[data-library-verdict]")!.textContent);
    expect(unchecked.textContent).not.toContain("moderate");
    expect(rowOf({}).querySelector(".mix")).not.toBeNull();
    expect(rowOf({}).querySelector("[data-library-verdict]")!.textContent).not.toBe(unchecked.querySelector("[data-library-verdict]")!.textContent);
  });

  it("draws the four shades between the question's block and the row's end, then says the page's sentence to a screen reader", () => {
    const counts = { sure: 3, sure_for_case: 2, still_argued: 1, didnt_hold: 1, unchecked: 0 };
    const row = library([{ ...ROW, trust_counts: counts }]).querySelector("article.lb-pub")!;
    const words = row.querySelector(":scope > .grow")!;
    expect([...words.children].map((child) => child.className)).toEqual(["lb-title", "mix", "sr", "lb-end"]);
    const mix = words.querySelector(":scope > .mix")!;
    expect(mix.getAttribute("aria-hidden")).toBe("true");
    expect([...mix.children].map((shade) => [shade.className, (shade as HTMLElement).style.flexGrow])).toEqual([
      ["sh-sure", "3"], ["sh-case", "2"], ["sh-argued", "1"], ["sh-fell", "1"]]);
    expect(words.querySelector("[data-library-sure]")!.textContent).toBe("How sure: Mostly sure. One point is still argued. One point didn't hold.");
  });

  it("draws the row inside the vote box too, and leaves out a shade with no point", () => {
    const counts = { sure: 0, sure_for_case: 4, still_argued: 0, didnt_hold: 0, unchecked: 2 };
    const container = library([{ ...ROW, trust_counts: counts }], "en", true);
    const mix = container.querySelector(".lb-pub .grow > .mix")!;
    expect([...mix.children].map((shade) => shade.className)).toEqual(["sh-case"]);
    expect(container.querySelector("[data-library-sure]")!.textContent)
      .toBe("How sure: Sure for the case named. Some points were not checked by a second AI.");
  });

  it("draws nothing when the API sent no counts, or when no point was checked by a second AI", () => {
    const none = library([ROW, { ...ROW, public_ref: "44444444-4444-4444-8444-444444444444",
      trust_counts: { sure: 0, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 5 } }]);
    expect(none.querySelectorAll("article.lb-pub")).toHaveLength(2);
    expect(none.querySelector(".mix")).toBeNull();
    expect(none.querySelector("[data-library-sure]")).toBeNull();
  });

  it("says the sentence in the reader's language", () => {
    const counts = { sure: 1, sure_for_case: 1, still_argued: 2, didnt_hold: 0, unchecked: 0 };
    const ro = catalog("ro", "v4");
    const said = library([{ ...ROW, trust_counts: counts }], "ro").querySelector("[data-library-sure]")!.textContent;
    expect(said).toBe(`${ro["v4.panel.confidence"]} ${ro["v4.sure.mixed"]} ${ro["v4.sure.argued.some"]}`);
    expect(said).not.toContain("How sure");
  });

  it("says what the page it opens says: the row's sentence is the page's own for the same debate", () => {
    const v4 = catalog("en", "v4");
    for (const seeded of seedPublicDebates()) {
      const page = PublicDebateSchema.parse(seeded);
      const counted = publicTrustCounts(page);
      if (counted === null) continue;
      const { map } = publicMapOf(page);
      const pageSentence = `${v4["v4.panel.confidence"]} ${howSureKeys(map.counts, map.unchecked).map((key) => v4[key]).join(" ")}`;
      const said = library([{ ...ROW, public_ref: page.public_ref, trust_counts: counted }]).querySelector("[data-library-sure]")?.textContent;
      expect(said, page.public_ref).toBe(pageSentence);
    }
  });

  it("the home page hands the rows every sentence the rule can say (every key starts with v4.sure.)", () => {
    const words = cardWords("en");
    const samples = [{ SURE: 1, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 },
      { SURE: 1, SURE_FOR_CASE: 1, STILL_ARGUED: 2, DIDNT_HOLD: 2 }, { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 3 }];
    for (const counts of samples) for (const key of howSureKeys(counts, 1)) expect(words[key], key).toBeDefined();
    const page = readFileSync(resolve(process.cwd(), "apps/ui/app/page.tsx"), "utf8");
    expect(page).toContain('"v4.panel.confidence"]);');
    expect(page).toContain('(key) => LIST_CARD_KEYS.has(key) || key.startsWith("v4.sure.")');
  });
});

describe("the public library row names no model", () => {
  it("never names a model and counts none: how many AIs took part is said only by the totals line", () => {
    const models = ["deepseek-ai/DeepSeek-V4.1-Flash-1017", "zai-org/GLM-5.3-Flash", "Qwen/Qwen3.8-Flash", "claude-haiku-5-5"];
    const row = library([{ ...ROW, models }]).querySelector("article.lb-pub")!;
    expect(row.querySelector(".lb-meta")!.textContent).not.toMatch(/model/iu);
    for (const name of ["DeepSeek", "GLM", "Qwen", "Claude", "Haiku", "deepseek-ai", "zai-org"]) expect(row.textContent, name).not.toContain(name);
    expect(library([ROW]).querySelector(".lb-meta")!.textContent).not.toMatch(/model/iu);
  });
});
