import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  SUPPORT_ACTION_CATALOG,
  SUPPORT_CAPABILITIES,
  SUPPORT_GUIDE_LABELS,
  SUPPORT_PAGE_ROUTES,
  SUPPORT_PROXY_ROUTES,
  SUPPORT_SOURCE_POLICIES,
} from "../../packages/support-kb/src/catalog.js";

function discoverPageRoutes(directory: string, root = directory): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return discoverPageRoutes(path, root);
    if (!entry.isFile() || entry.name !== "page.tsx") return [];
    const parent = relative(root, directory).split(sep).filter(Boolean).join("/");
    return [parent === "" ? "/" : `/${parent}`];
  });
}

describe("Support catalog route coverage", () => {
  it("accounts for every current page pathname by name", () => {
    // Property: adding or removing a route fails with the exact unmapped pathname, not merely a count mismatch.
    const appDirectory = fileURLToPath(new URL("../../apps/ui/app/", import.meta.url));
    const discovered = discoverPageRoutes(appDirectory).sort();

    expect([...SUPPORT_PAGE_ROUTES].sort()).toEqual(discovered);
    expect(SUPPORT_PAGE_ROUTES).toEqual([
      "/",
      "/about",
      "/admin/invitation",
      "/admin/reviews",
      "/admin/team",
      "/admin/workers",
      "/ai-transparency",
      "/social/complete",
      "/cancel",
      "/checkout",
      "/checkout/return",
      "/contact",
      "/cookies",
      "/debate/[id]",
      "/debates",
      "/debates/[id]",
      "/debates/[id]/report",
      "/enroll-mfa",
      "/export",
      "/help",
      "/legal",
      "/login",
      "/new",
      "/pricing",
      "/privacy",
      "/privacy/us-health-data",
      "/privacy/versions",
      "/privacy/versions/[sha256]",
      "/providers",
      "/public/debate/[id]",
      "/public/debate/[id]/private-copy",
      "/public/debate/[id]/report",
      "/recover",
      "/recover-authenticator",
      "/recover/help",
      "/reset-password",
      "/settings",
      "/settings/security",
      "/settings/card",
      "/settings/notices",
      "/sign-up",
      "/terms",
      "/terms/versions",
      "/terms/versions/[sha256]",
      "/verify-backup-email",
      "/verify-email",
      "/verify-recovery-email",
      "/withdraw",
    ].sort());
  });

  it("marks sensitive stateful pages as excluded from ordinary actions", () => {
    // Property: known routes do not automatically become model-selectable navigation.
    const disposition = new Map(SUPPORT_CAPABILITIES.map(({ route, disposition }) => [route, disposition]));

    expect(disposition.get("/verify-email")).toBe("excluded");
    expect(disposition.get("/enroll-mfa")).toBe("excluded");
    expect(SUPPORT_PAGE_ROUTES).toContain("/export");
    expect(SUPPORT_CAPABILITIES.find(({ route }) => route === "/export")).toBeUndefined();
    for (const route of ["/reset-password", "/recover-authenticator", "/verify-backup-email"]) {
      expect(SUPPORT_PAGE_ROUTES).toContain(route);
      expect(SUPPORT_CAPABILITIES.find(capability => capability.route === route)).toBeUndefined();
    }
    expect(disposition.get("/admin/workers")).toBe("excluded");
    expect(SUPPORT_PAGE_ROUTES).toContain("/admin/reviews");
    expect(SUPPORT_CAPABILITIES.find(({ route }) => route === "/admin/reviews")).toBeUndefined();
    expect(disposition.get("/debate/[id]")).toBe("trusted-context-only");
    expect(disposition.get("/public/debate/[id]")).toBe("trusted-context-only");
    expect(SUPPORT_PROXY_ROUTES).toEqual(["/api/[...path]"]);
  });

  it("keeps the Turn 15 legal pages public, actionless, and backed by the privacy article", () => {
    // Property: a legal page is reference reading — the assistant may name it, never act through it.
    for (const route of ["/legal", "/terms", "/terms/versions", "/privacy", "/privacy/us-health-data", "/cookies", "/providers"]) {
      expect(SUPPORT_CAPABILITIES.find((capability) => capability.route === route), route).toMatchObject({
        audience: "any", availability: "public", actionIds: [], articleIds: ["privacy-consent"]
      });
    }
  });

  it("keeps the paid-plan pages actionless, and the card pages out of Support", () => {
    // Property: the assistant may name a paid-plan page but never act through one, and it never names the pages
    // that carried the first card form (A11), now the billing details and NETOPIA's page.
    const byRoute = new Map(SUPPORT_CAPABILITIES.map((capability) => [capability.route, capability]));
    const publicPages = ["/cancel", "/pricing", "/withdraw", "/privacy/versions", "/terms/versions/[sha256]", "/privacy/versions/[sha256]"];
    for (const route of publicPages) {
      expect(byRoute.get(route), route).toMatchObject({
        audience: "any", availability: "public", disposition: "action", actionIds: []
      });
    }
    const cardPages = ["/checkout", "/checkout/return", "/settings/card"];
    for (const route of cardPages) {
      expect(byRoute.get(route), route).toMatchObject({
        audience: "member", availability: "excluded", disposition: "excluded", actionIds: []
      });
    }
    for (const route of ["/privacy/versions", "/terms/versions/[sha256]", "/privacy/versions/[sha256]"]) {
      expect(byRoute.get(route)?.articleIds, route).toEqual(["privacy-consent"]);
    }
  });

  it("maps every capability article id to a complete bilingual pair", () => {
    // Property: catalog additions cannot name knowledge that is absent in one visitor language.
    const contentDirectory = fileURLToPath(new URL("../../packages/support-kb/content/", import.meta.url));
    const filenames = new Set(readdirSync(contentDirectory));

    for (const capability of SUPPORT_CAPABILITIES) {
      expect(capability.articleIds.length, capability.id).toBeGreaterThan(0);
      for (const articleId of capability.articleIds) {
        expect(filenames.has(`${articleId}.en.md`), `${capability.id} -> ${articleId}.en.md`).toBe(true);
        expect(filenames.has(`${articleId}.ro.md`), `${capability.id} -> ${articleId}.ro.md`).toBe(true);
      }
    }
  });

  it("keeps product identity public, actionless, and backed by one bilingual article", () => {
    expect(SUPPORT_CAPABILITIES.find(({ id }) => id === "product-identity")).toMatchObject({
      availability: "public",actionIds: [],articleIds: ["product-identity"]
    });
  });

  it("keeps the AI transparency page public, actionless, and backed by one bilingual article", () => {
    expect(SUPPORT_CAPABILITIES.find(({ id }) => id === "ai-transparency")).toMatchObject({
      route: "/ai-transparency",audience: "any",availability: "public",
      actionIds: [],articleIds: ["ai-transparency"]
    });
  });

  it("maps the public-guide families to bilingual articles and only closed Settings actions", () => {
    const capabilities = new Map(SUPPORT_CAPABILITIES.map((item) => [item.id,item]));
    expect(capabilities.get("home-library")?.articleIds).toContain("app-navigation");
    expect(capabilities.get("owner-debate")?.articleIds).toContain("debate-workspace-menus");
    expect(capabilities.get("settings")).toMatchObject({
      articleIds: expect.arrayContaining(["settings-help-menus"]),
      actionIds: expect.arrayContaining(["active-sessions","security","delete-account"])
    });
    expect(capabilities.get("help-desk")?.articleIds).toEqual(expect.arrayContaining([
      "app-navigation","settings-help-menus","support-status-limits"
    ]));

    const actions = new Map<string,(typeof SUPPORT_ACTION_CATALOG)[number]>(
      SUPPORT_ACTION_CATALOG.map((item) => [item.id,item])
    );
    expect(actions.get("active-sessions")).toMatchObject({
      availability:"signed-in",href:"/settings#active-sessions-heading"
    });
    expect(actions.get("security")).toMatchObject({availability:"signed-in",href:"/settings/security"});
    expect(actions.has("claim-legacy")).toBe(false);
    expect(actions.get("delete-account")).toMatchObject({
      availability:"signed-in",href:"/settings#account-deletion-heading"
    });
    expect(actions.has("pricing")).toBe(false);
    expect(actions.has("theme")).toBe(false);
    expect(actions.has("replay")).toBe(false);
  });

  it("binds every public guide label to reviewed content and a closed action", () => {
    const contentDirectory = fileURLToPath(new URL("../../packages/support-kb/content/", import.meta.url));
    const filenames = new Set(readdirSync(contentDirectory));
    const actionIds = new Set(SUPPORT_ACTION_CATALOG.map(({ id }) => id));

    for (const label of SUPPORT_GUIDE_LABELS) {
      expect(filenames.has(`${label.articleId}.en.md`),label.articleId).toBe(true);
      expect(filenames.has(`${label.articleId}.ro.md`),label.articleId).toBe(true);
      if (label.actionId !== null) expect(actionIds.has(label.actionId),label.actionId).toBe(true);
      expect(label.labels.en.length,label.articleId).toBeGreaterThan(0);
      expect(label.labels.ro.length,label.articleId).toBeGreaterThan(0);
      expect(label.sourceBinding || label.capabilityBinding || label.actionId !== null,label.articleId)
        .toBe(true);
    }
  });

  it("declares the compound debate-library source contract from closed menu actions", () => {
    expect(SUPPORT_SOURCE_POLICIES).toEqual([{
      id:"your-and-public-debates",
      requiredActionIds:["your-debates","public-catalog"],
      requiredSourceIds:["app-navigation"],
      allowedSourceIds:["app-navigation","browse-public-debates"],
      recoverySourceIds:["app-navigation"]
    }]);
  });

  it("keeps the browser-safe catalog free of Node-only imports and exports it as a subpath", () => {
    // Property: UI consumers can share the authority without bundling filesystem or crypto modules.
    const packageDirectory = fileURLToPath(new URL("../../packages/support-kb/", import.meta.url));
    const catalogSource = readFileSync(join(packageDirectory, "src/catalog.ts"), "utf8");
    const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8")) as {
      exports: Record<string, string>;
    };

    expect(catalogSource).not.toMatch(/from ["']node:/u);
    expect(manifest.exports["./catalog"]).toBe("./src/catalog.ts");
  });
});
