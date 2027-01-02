import { readFile,readdir } from "node:fs/promises";
import { extname,join } from "node:path";
import ts from "typescript-classic";
import { describe,expect,it } from "vitest";

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory,{ withFileTypes: true });
  return (await Promise.all(entries.map(async (entry) => {
    const path = join(directory,entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /[.]tsx$/u.test(entry.name) ? [path] : [];
  }))).flat();
}

function importedSpecifiers(file: string,source: string): readonly string[] {
  const root = ts.createSourceFile(
    file,source,ts.ScriptTarget.Latest,true,
    extname(file) === ".tsx" ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      && node.moduleSpecifier !== undefined
      && ts.isStringLiteral(node.moduleSpecifier)) specifiers.push(node.moduleSpecifier.text);
    ts.forEachChild(node,visit);
  };
  visit(root);
  return specifiers;
}

describe("SUP-04 widget mount boundary", () => {
  it("admits exactly the product-route importers, never a zone route", async () => {
    const files = await sourceFiles("apps/ui");
    const importers = (await Promise.all(files.map(async (file) => ({
      file,imports: importedSpecifiers(file,await readFile(file,"utf8"))
    })))).filter(({ imports }) => imports.includes("@/components/support/SupportWidget"))
      .map(({ file }) => file).sort();
    expect(importers).toEqual([
      "apps/ui/app/debate/[id]/DebatePageGate.tsx",
      // S01-R39: a deleted debate's notice shows on this address's 404 (taken from the browser), beside the chat.
      "apps/ui/app/debate/[id]/not-found.tsx",
      // The redesign (owner, 28 Nov 2026: "the support agent widget is missing"): the new product pages, the ask page and
      // "My questions", the map and the report, carry it too. Still per page, never in the root layout or a zone route.
      "apps/ui/app/debates/[id]/page.tsx",
      "apps/ui/app/debates/[id]/report/page.tsx",
      "apps/ui/app/debates/page.tsx",
      "apps/ui/app/new/NewDebatePageClient.tsx",
      // The library (the signed-in home); round two of the redesign (30 Nov 2026) took it off the signed-out landing,
      // where the design draws none (the import stays for the signed-in branch).
      "apps/ui/app/page.tsx",
      "apps/ui/app/public/debate/[id]/PublicDebatePageClient.tsx",
      // The same page's outline while the server reads the debate: the Help button stands there as on the page itself.
      "apps/ui/app/public/debate/[id]/loading.tsx",
      // A person's private copy of a public debate draws the same product page, so it carries the widget too.
      "apps/ui/app/public/debate/[id]/private-copy/PrivateCopyPageClient.tsx",
      // The report's outline, as the debate's above.
      "apps/ui/app/public/debate/[id]/report/loading.tsx",
      // A public debate's full report is a product page like the owner's report, so it carries the widget too.
      "apps/ui/app/public/debate/[id]/report/page.tsx"
    ]);
  });

  it("keeps the root layout and every zone route structurally support-free", async () => {
    const guarded = [
      "apps/ui/app/layout.tsx",
      ...(await Promise.all([
        "login","sign-up","verify-email","enroll-mfa","settings"
      ].map((directory) => sourceFiles(`apps/ui/app/${directory}`)))).flat()
    ];
    for (const file of guarded) {
      const imports = importedSpecifiers(file,await readFile(file,"utf8"));
      expect(imports).not.toContain("@/components/support/SupportWidget");
      expect(imports).not.toContain("@/components/support/Assistant");
    }
  });
});
