import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: [
    { find: "server-only", replacement: resolve(import.meta.dirname, "tests/render/stubs/server-only.ts") },
    {
      find: /^(?:@\/|(?:\.\.\/)+)lib\/i18n\/I18nProvider$/,
      replacement: resolve(import.meta.dirname, "tests/render/stubs/i18n-provider.tsx")
    },
    { find: "next/headers", replacement: resolve(import.meta.dirname, "tests/render/stubs/next-headers.ts") },
    { find: "next/navigation", replacement: resolve(import.meta.dirname, "tests/render/stubs/next-navigation.ts") },
    /*
     * Two parts of the site are fetched late, each through a small file of its own that waits for the part's script
     * (phone loading, 6 Dec 2026). The site's server waits for the script before it sends the page; a test that draws a
     * page in one pass cannot, and one that draws in a browser stand-in would pass or fail by how fast the script was
     * read. So a test is handed the part itself where the site names the waiting file. The waiting files are checked on
     * their own in tests/render/lazy-parts.test.tsx, which names them by path.
     */
    { find: /^@\/components\/LibraryComposerLazy$/, replacement: resolve(import.meta.dirname, "apps/ui/components/LibraryComposer.tsx") },
    { find: /^@\/components\/OwnHomeLiveLazy$/, replacement: resolve(import.meta.dirname, "apps/ui/components/OwnHomeLive.tsx") },
    {
      find: /^@\/components\/v4\/V4PublicLaneSignedInLazy$/,
      replacement: resolve(import.meta.dirname, "apps/ui/components/v4/V4PublicLaneSignedIn.tsx")
    },
    // The ask page's map after Start is fetched late the same way (7 Dec 2026), and handed over the same way.
    { find: /^@\/components\/v4\/V4PendingMapLazy$/, replacement: resolve(import.meta.dirname, "apps/ui/components/v4/V4PendingMap.tsx") },
    /*
     * The self-harm check's script is fetched after the page, and a press waits for it (apps/ui/lib/crisisCheck.ts; phone
     * loading, 7 Dec 2026). A test cannot say when a fetched script arrives, so a test is handed a stand-in whose check
     * is there from the start. The real file is tested by path in tests/render/crisis-check-loader.test.tsx.
     */
    { find: /^@\/lib\/crisisCheck$/, replacement: resolve(import.meta.dirname, "tests/render/stubs/crisis-check.ts") },
    /*
     * The browser's API client lives in apps/ui/lib/contractClient.ts so the parts on every page can read it without
     * the older debate functions of lib/api.ts, which exports the client too (phone loading, 7 Dec 2026). Tests have
     * always put their stand-in client on lib/api.ts, so where a part of the site names the client's own file a test is
     * handed lib/api.ts: one stand-in still reaches every part. lib/api.ts itself reads the real file (`./`, never handed
     * over), and a test
     * that wants the real file names it by path from tests/.
     */
    { find: /^(?:@\/lib\/|(?:\.\.\/)+(?:lib\/)?)contractClient(?:\.js)?$/, replacement: resolve(import.meta.dirname, "apps/ui/lib/api.ts") },
    /*
     * The client's maker is a script fetched apart from the page (apps/ui/lib/contractClientLate.ts); a test cannot say
     * when it arrives, so tests get the maker from the start. The fetching and the wait have their own tests
     * (tests/unit/late-contract-client.test.ts).
     */
    { find: /^(?:@\/lib\/|\.\/)contractClientLate(?:\.js)?$/, replacement: resolve(import.meta.dirname, "tests/render/stubs/contract-client-late.ts") },
    // Starting a debate lives in apps/ui/lib/askApi.ts for the same reason, and is handed over the same way.
    { find: /^(?:@\/lib\/|(?:\.\.\/)+(?:lib\/)?)askApi(?:\.js)?$/, replacement: resolve(import.meta.dirname, "apps/ui/lib/api.ts") },
    { find: "@", replacement: resolve(import.meta.dirname, "apps/ui") },
    { find: "react", replacement: resolve(import.meta.dirname, "apps/ui/node_modules/react") },
    { find: "react-dom", replacement: resolve(import.meta.dirname, "apps/ui/node_modules/react-dom") }
  ] },
  oxc: { jsx: { runtime: "automatic", importSource: "react" } },
  test: {
    include: [
      "tests/**/*.test.ts",
      "tests/**/*.test.tsx",
      "acceptance/**/*.test.ts"
    ],
    // One file at a time, except the two test steps of .github/workflows/security.yml on CI (verify, auth-integration).
    fileParallelism: process.env.CI_TEST_FILES_SIDE_BY_SIDE === "1",
    hookTimeout: 120_000,
    testTimeout: 120_000,
    // Authority checks get a longer limit in tests than the live 750 ms; the file says why and how a test asks for the live one.
    setupFiles: ["tests/support/authority-check-limit.ts"],
    reporters: ["verbose"]
  }
});
