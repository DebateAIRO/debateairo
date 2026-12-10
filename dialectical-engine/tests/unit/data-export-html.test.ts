import { describe, expect, it } from "vitest";
import { renderYourDataHtml } from "../../apps/api/src/data-export/html-page.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { snapshotA } from "../fixtures/data-export/snapshot-a.js";

const page = () => renderYourDataHtml(snapshotA, loadArchiveCatalog("en"));

describe("data export readable page", () => {
  it("H-1 is self-contained without active or external resources", () => {
    const html = page();
    for (const pattern of [/<script/i, / src=/i, /href="http/i, /<link/i]) expect(html).not.toMatch(pattern);
    expect(html.match(/<style>/g)).toHaveLength(1);
  });
  it("H-2 shows localized heading, generation time, and account", () => {
    const html = page();
    expect(html).toContain("Your Dialectical Engine data");
    expect(html).toContain("Prepared on 9 October 2026 at 00:15 UTC for Ada.");
    expect(html).toContain("Ada");
    expect(html).toContain("ada@example.test");
    expect(html).toContain("Member since");
    expect(html).toContain("2 Jan 2024");
  });
  it("H-3 orders debate questions newest first", () => {
    const html = page();
    expect(html.indexOf("MARK-Q2")).toBeLessThan(html.indexOf("MARK-Q1"));
  });
  it("H-4 shows producer visibility, newest answer, nine story paths, claims, and verdict words", () => {
    const html = page();
    expect(snapshotA.debates.debates.map((debate) => debate.visibility_history.at(-1)?.state))
      .toEqual(["PUBLISHED", "PRIVATE", "PRIVATE"]);
    expect(html).toMatch(/MARK-Q1[\s\S]*?Published/);
    for (const n of [1, 2]) {
      expect(html).toContain(`MARK-Q${n}`);
      expect(html).toContain(n === 1 ? "8 Oct 2026" : "9 Oct 2026");
      expect(html).toContain(n === 1 ? "Published" : "Private");
      expect(html).toContain(n === 1 ? "Supported" : "Close call");
      for (const path of ["headline", "summary", "confidence", "paths.line", "change.text", "why.reasons.text", "long.sections.title", "long.sections.paragraphs.text", "reviewer_note.text"]) {
        expect(html).toContain(`MARK-STORY-${path}-${n}`);
      }
      for (const letter of ["a", "b", "c"]) expect(html).toContain(`MARK-NODE${n}${letter}-v2`);
      expect(html).toContain(`MARK-ANSWER${n}-v2`);
      expect(html).not.toContain(`MARK-ANSWER${n}-v1`);
    }
  });
  it("H-5 explains content whose key was destroyed", () => {
    expect(page()).toContain("The content of this debate can no longer be read: its key was destroyed.");
  });
  it("H-6 explains an archive with no debates", () => {
    expect(renderYourDataHtml({ ...snapshotA, debates: { ...snapshotA.debates, debates: [] } }, loadArchiveCatalog("en"))).toContain("You have no debates.");
  });
  // The one reference the page may show is a public debate's address, so the person can find the debate their dig was made on.
  it("H-7 never renders a UUID, except in a public debate's address", () => {
    const withoutAddresses = page().replace(/\/public\/debate\/[0-9a-f-]{36}/g, "");
    expect(withoutAddresses).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });
  it("H-13 shows each dig under its debate, a dig of a dig under its dig, never among the debates", () => {
    const html = page();
    expect(html).toContain("Your debates (3)");
    const debate2 = html.indexOf("<h3>MARK-Q2</h3>"), debate1 = html.indexOf("<h3>MARK-Q1</h3>");
    const dig4 = html.indexOf("<h3>MARK-DIG4</h3>"), dig5 = html.indexOf("<h3>MARK-DIG5</h3>");
    expect(debate2).toBeGreaterThan(-1);
    expect(dig4).toBeGreaterThan(debate2);
    expect(dig4).toBeLessThan(debate1);
    expect(dig5).toBeGreaterThan(dig4);
    expect(dig5).toBeLessThan(debate1);
    expect(html).toMatch(/<h3>MARK-Q2<\/h3>[\s\S]*?<div class="digs"><p class="label section-label">Digs into this debate<\/p><article>[\s\S]*?<h3>MARK-DIG4<\/h3>[\s\S]*?<div class="digs"><p class="label section-label">Digs into this debate<\/p><article>[\s\S]*?<h3>MARK-DIG5<\/h3>/);
  });
  it("H-14 lists the digs on someone else's public debate with its address and outcome, and the digs whose debate is gone", () => {
    const html = renderYourDataHtml(snapshotA, loadArchiveCatalog("en"), "https://site.example.test/");
    const publicAt = html.indexOf("Your digs on other people&#39;s public debates");
    const goneAt = html.indexOf("Digs whose debate no longer exists");
    expect(publicAt).toBeGreaterThan(html.indexOf("<h3>MARK-Q1</h3>"));
    expect(html).toContain("Made on the public debate at https://site.example.test/public/debate/10000000-0000-4000-8000-000000000050");
    expect(html).toMatch(/<h3>MARK-DIG6<\/h3>[\s\S]*?<p class="meta">Passed the check for the public debate<\/p>/);
    expect(html).toMatch(/<h3>MARK-DIG7<\/h3>[\s\S]*?<p class="meta">Not on the public debate: it stayed private<\/p>/);
    expect(goneAt).toBeGreaterThan(publicAt);
    expect(html.indexOf("<h3>MARK-DIG8</h3>")).toBeGreaterThan(goneAt);
    expect(html.slice(goneAt)).toContain("Some saved details could not be opened, so they are listed without their text.");
    expect(html.slice(0, goneAt)).not.toContain("Some saved details could not be opened");
    // Without the site's address, the public address starts at its path; never a link (the page loads nothing).
    expect(page()).toContain("Made on the public debate at /public/debate/10000000-0000-4000-8000-000000000050");
    expect(html).not.toMatch(/href=/);
  });
  it("H-16 lists a dig made on a debate that is not the person's under its own heading, naming no debate", () => {
    const html = renderYourDataHtml(snapshotA, loadArchiveCatalog("en"));
    const notYoursAt = html.indexOf("Your digs on debates that are not yours");
    expect(notYoursAt).toBeGreaterThan(html.indexOf("Digs whose debate no longer exists"));
    expect(html.indexOf("<h3>MARK-DIG9</h3>")).toBeGreaterThan(notYoursAt);
    expect(html.slice(notYoursAt)).not.toContain("/public/debate/");
  });
  it("H-17 says a debate's own saved details did not open in words true of a debate that is not a dig", () => {
    const debate = { ...snapshotA.debates.debates[0]!, records_content_status: "UNREADABLE" as const };
    const html = renderYourDataHtml({ ...snapshotA, debates: { ...snapshotA.debates, debates: [debate], digs_on_public_debates: [], digs_whose_debate_is_gone: [], digs_on_debates_not_yours: [] } }, loadArchiveCatalog("en"));
    expect(html).toContain("Some saved details could not be opened, so they are listed without their text.");
    expect(html).not.toMatch(/this dig/);
  });
  it("H-15 draws no dig group when there is none", () => {
    const html = renderYourDataHtml({ ...snapshotA, debates: { ...snapshotA.debates, digs_on_public_debates: [], digs_whose_debate_is_gone: [], digs_on_debates_not_yours: [] } }, loadArchiveCatalog("en"));
    expect(html).not.toContain("Your digs on other people");
    expect(html).not.toContain("Your digs on debates that are not yours");
    expect(html).not.toContain("Digs whose debate no longer exists");
  });
  it("H-8 has one dark mode rule, escapes user text, and follows S5 structure", () => {
    const altered = { ...snapshotA, debates: { ...snapshotA.debates, debates: [{ ...snapshotA.debates.debates[0]!, question: `<b>&"'` }] } };
    const html = renderYourDataHtml(altered, loadArchiveCatalog("en"));
    expect(html.match(/@media \(prefers-color-scheme: dark\)/g)).toHaveLength(1);
    expect(html).toContain("&lt;b&gt;&amp;&quot;&#39;");
    expect(html).not.toContain(`<b>&"'`);
    const archiveHtml = page();
    expect(archiveHtml).toMatch(/<header>[\s\S]*?<h1>[^<]+<\/h1>[\s\S]*?<\/header>/);
    expect(archiveHtml).toMatch(/<section class="account-section">[\s\S]*?<div class="account-card">[\s\S]*?<dl>/);
    expect(archiveHtml).toMatch(/<p class="label">Question<\/p>\s*<h3>MARK-Q2<\/h3>\s*<p class="meta">/);
    expect(archiveHtml).toMatch(/<p class="label verdict-label">Verdict<\/p>\s*<span class="pill contested" data-ai-generated="true">Close call<\/span>/);
    expect(archiveHtml).toMatch(/<footer>[^<]*README\.txt[^<]*<\/footer>/);
    // Design Document v2 (18 November 2026): the page carries the site's own light and dark colours, and none of the
    // beige theme it replaced.
    for (const token of ["#F3F5F9", "#FFFFFF", "#121826", "#0E131D", "#171E2B", "#EEF2F8", "#FFC08A", "#8C4510"]) {
      expect(archiveHtml).toContain(token);
    }
    for (const token of ["#F9F6F1", "#FDFBF6", "#29261F", "#14110E", "#181410", "#F2EAD9", "Georgia"]) {
      expect(archiveHtml).not.toContain(token);
    }
  });
  it("H-9 uses the drawn short dates for the German account and debates", () => {
    const html = renderYourDataHtml({ ...snapshotA, locale: "de" }, loadArchiveCatalog("de"));
    expect(html).toContain("02.01.2024");
    expect(html).toContain("08.10.2026");
    expect(html).toContain("09.10.2026");
  });
  it("H-11 (V-42) does not show the role rotation record", () => {
    const html = page();
    expect(html).not.toMatch(/MARK-ROT|Maker [ABCD]|LEAST_SHARE_SEEDED_TIE_V1/);
  });

  it("H-12 (EU AI Act Art. 50(2)) marks each AI-generated part for machines, never the person's question, and shows nothing new", () => {
    const html = page();
    const marked = (pattern: RegExp) => html.match(pattern)?.length ?? 0;
    for (const n of [1, 2]) {
      expect(html).toMatch(new RegExp(`<div class="answer" data-ai-generated="true">MARK-ANSWER${n}-v2`));
      expect(html).toMatch(new RegExp(`<p class="story-text" data-ai-generated="true">MARK-STORY-headline-${n}</p>`));
      expect(html).toMatch(new RegExp(`<ul data-ai-generated="true"><li>MARK-NODE${n}a-v2</li>`));
      // The question is the person's own words: never marked.
      expect(html).toMatch(new RegExp(`<h3>MARK-Q${n}</h3>`));
    }
    expect(marked(/<span class="pill [a-z]+" data-ai-generated="true">/g)).toBe(2);
    expect(marked(/<div class="answer" data-ai-generated="true">/g)).toBe(2);
    expect(marked(/<p class="story-text" data-ai-generated="true">/g)).toBeGreaterThanOrEqual(18);
    expect(marked(/<p class="story-text">/g)).toBe(0);
    expect(marked(/<ul data-ai-generated="true">/g)).toBe(2);
    expect(html).not.toMatch(/<h3[^>]*data-ai-generated/);
    // The mark is an attribute only: the style sheet never selects on it, so nothing a reader sees changes.
    expect(html.match(/<style>([\s\S]*?)<\/style>/)?.[1]).not.toContain("data-ai-generated");
  });

  it("H-10 keeps the S5 heading, label, and unreadable metadata declarations", () => {
    const style = page().match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
    const declarations = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const block = style.match(new RegExp(`(?:^|[}\\n])${escaped}\\{([^}]*)\\}`))?.[1] ?? "";
      return Object.fromEntries(block.split(";").filter(Boolean).map((item) => item.split(":")));
    };
    expect(declarations("h1")).toMatchObject({ "font-size": "30px", "font-weight": "700", "letter-spacing": "-.02em" });
    expect(declarations("h2")).toMatchObject({ "font-size": "20px", "font-weight": "700" });
    expect(declarations("h3")).toMatchObject({ "font-size": "22px", "font-weight": "700", "line-height": "1.3" });
    expect(declarations(".label")).toMatchObject({ color: "var(--muted)", margin: "18px 0 6px" });
    expect(declarations(".label:first-child")["margin-top"]).toBe("0");
    expect(declarations("article>.meta:first-child")["margin-top"]).toBe("0");
  });
});
