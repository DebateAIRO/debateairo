import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path) => readFileSync(join(process.cwd(), path), "utf8");
const publicOverview = read("components/PublicDebateOverview.tsx");
const publicPage = read("app/public/debate/[id]/PublicDebatePageClient.tsx");
const publicBody = read("components/v4/V4PublicPage.tsx");
const debatePage = read("app/debate/[id]/DebatePageClient.tsx");
const pageCss = read("app/design/screens/18-public-help.css");

// V's ruling of 2026-09-20 ("summary first, the argument tree one click away"), as the owner's screen review of 3 Nov 2026 rebuilt it (public-d1 A):
// the public page is V4's, it leads with the answer, and "Explore the map" opens the same map as the person's own, read-only (one map with a read-only
// switch, not a second copy). The classic workspace no longer serves the public route; its own public mode is left as it was for the owner's page.
test("the public page leads with the answer, and the map is one click away, read-only", () => {
  assert.match(publicPage, /<PublicDebateOverview/);
  assert.doesNotMatch(publicPage, /<DebatePageClient/);
  assert.match(publicOverview, /<V4PublicAnswerFirst/);
  assert.match(publicBody, /data-public-answer-first/);
  // The redesign (18-public-help.js): the answer is the slab in its tray, the paths a column of cards.
  assert.match(publicBody, /className="slab pd-ans"/);
  assert.match(publicBody, /className="pd-paths"/);
  assert.match(publicBody, /data-public-explore/);
  // The map is the own map's pieces with the read-only switch: no copy of the tree is drawn here.
  assert.match(publicBody, /<V4MapTree \{\.\.\.pieces\} fold=/);
  assert.match(publicBody, /<V4Outline \{\.\.\.pieces\} \/>/);
  assert.match(publicBody, /readOnly: true/);
  // The owner's page keeps its own verdict-first switch.
  assert.match(debatePage, /!publicMode && process\.env\.NEXT_PUBLIC_VERDICT_FIRST_UI/);
  // The page is the design's wide column (main: "wide"), the map in it too; the page's parts stand in one column.
  assert.match(publicPage, /className="main wide"/);
  assert.match(pageCss, /\.pd-wrap\{display:flex;flex-direction:column;gap:44px\}/);
});
