import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The API's index.ts loads the staff routes and spreads their list of rights while it loads. A file of apps/api/src/staff that loads index.ts
 * back closes a circle: whoever loads the staff routes first, as several tests do, then finds that list not made yet. What such a file needs
 * of index.ts is handed to it; a type alone loads nothing.
 */
const STAFF = fileURLToPath(new URL("../../apps/api/src/staff/", import.meta.url));

describe("the staff routes", () => {
  it("load first, before the API's index, with their list of rights whole", async () => {
    const { staffAuthorizationPolicyInventory } = await import("../../apps/api/src/staff/routes.js");
    const { authorizationPolicyInventory } = await import("../../apps/api/src/index.js");
    expect(staffAuthorizationPolicyInventory.length).toBeGreaterThan(0);
    const routes = new Set(authorizationPolicyInventory.map(({ route }) => route));
    expect(staffAuthorizationPolicyInventory.filter(({ route }) => !routes.has(route))).toEqual([]);
  });
  it("no file of theirs loads the API's index", () => {
    const loads = readdirSync(STAFF, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"))
      .filter((file) => /^\s*(?:import|export)\s+(?!type\b)[^;]*?["']\.\.\/index\.js["']|import\(\s*["']\.\.\/index\.js["']/mu.test(readFileSync(STAFF + file, "utf8")));
    expect(loads).toEqual([]);
  });
});
