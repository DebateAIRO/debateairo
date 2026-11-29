/*
 * a11y repair (2026-11-19): a legal table arrives as a list of rows whose cells are joined with an
 * em dash, and its header row used to be thrown away, so a screen reader heard "Account — Email
 * address … — You, at registration" with no way to tell which column a value came from.
 * Redesign (28 Nov 2026, build/app/screens/50-legal.js): the tables are drawn as real tables again
 * (kit `cols`, `kv`, `inv`), so every value is named by its column header the way a table names it,
 * with the roles written out because on a phone the rows are laid out as blocks (Safari drops a
 * table's meaning then). The words of each cell are the generated document's own.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseBlocks } from "../../apps/ui/scripts/generate-legal-data.mjs";
import { LegalDocumentBody } from "../../apps/ui/components/legal/LegalBodies.js";
import { PRIVACY_POLICY } from "../../apps/ui/lib/privacyPolicy.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { LegalPageLayout } from "../../apps/ui/components/legal/LegalPageLayout.js";
import { LegalCookiesBody } from "../../apps/ui/components/legal/LegalBodies.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };
import legalEnglish from "../../apps/ui/messages/en/legal.json" with { type: "json" };

const source = (path: string) => readFileSync(resolve(__dirname, "../..", path), "utf8");

describe("a legal page asked for in another language says which language it is in", () => {
  const layout = (locale?: string) =>
    renderToStaticMarkup(
      <LegalPageLayout current="privacy" chromeCatalog={chromeEnglish} legalCatalog={legalEnglish} eyebrow="E" title="T" meta="M" locale={locale}>
        <p>body</p>
      </LegalPageLayout>
    );

  it("tags the navigation and the text with the language they are in", () => {
    expect(layout("ar")).toContain('<div class="main legalGrid" lang="ar">');
  });

  it("adds no lang when no language is passed", () => {
    expect(layout()).toContain('<div class="main legalGrid">');
  });

  it("the two pages that take ?lang pass the language they loaded", () => {
    for (const page of ["apps/ui/app/privacy/page.tsx", "apps/ui/app/terms/page.tsx"]) {
      expect(source(page), page).toMatch(/<LegalPageLayout[^>]*\n?[^>]*locale=\{locale\}/);
    }
  });
});

describe("the cookie tables keep their column headers when stacked", () => {
  it("has explicit table roles and a header row that is never display:none", () => {
    const markup = renderToStaticMarkup(<LegalCookiesBody legalCatalog={legalEnglish} />);
    expect(markup).toContain('<table class="tbl lg-inv" role="table">');
    expect(markup).toContain('<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">');
    expect(markup).toMatch(/<td role="cell" class="lg-ty">/);
    // The column names are out of sight only (clipped), never display:none, so a screen reader still names each cell.
    const css = source("apps/ui/app/design/screens/50-legal.css");
    expect(css).toMatch(/\.lg-inv thead\{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect\(0 0 0 0\)\}/);
    expect(css).not.toMatch(/thead\s*\{\s*display:\s*none/);
  });
});

const TABLE = [
  "| Category | What, exactly | Source |",
  "| --- | --- | --- |",
  "| **Account** | Email address | You, at registration |",
  "| Bot check |  | Cloudflare |"
];

describe("legal tables keep their column names", () => {
  it("parseBlocks keeps the visible rows and adds the header and cells", () => {
    expect(parseBlocks(TABLE)).toEqual([
      {
        kind: "list",
        items: ["Account — Email address — You, at registration", "Bot check — Cloudflare"],
        table: {
          head: ["Category", "What, exactly", "Source"],
          rows: [
            ["Account", "Email address", "You, at registration"],
            ["Bot check", "", "Cloudflare"]
          ]
        }
      }
    ]);
  });

  it("a plain bulleted list carries no table", () => {
    expect(parseBlocks(["- one", "- two"])).toEqual([{ kind: "list", items: ["one", "two"] }]);
  });

  // That every table of the policy is drawn as a real table, each column named and each row's cells in the
  // document's own words, is checked on the rendered page in tests/render/legal-pages.test.tsx (it needs a DOM).

  it("the generated privacy policy carries its table headers", () => {
    const tables = PRIVACY_POLICY.sections.flatMap((section) =>
      section.blocks.filter((block) => block.kind === "list" && block.table !== undefined)
    );
    expect(tables.length).toBeGreaterThan(0);
    for (const block of tables) {
      if (block.kind !== "list" || block.table === undefined) throw new Error("unreachable");
      expect(block.table.rows).toHaveLength(block.items.length);
      block.table.rows.forEach((row, index) => {
        expect(row.filter((cell) => cell.length > 0).join(" — ")).toBe(block.items[index]);
      });
    }
  });
});
