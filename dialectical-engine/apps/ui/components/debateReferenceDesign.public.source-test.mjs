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

// V's ruling of 2026-09-20 ("summary first, the argument tree one click away"), as the owner's screen review of 3 Nov 2026 rebuilt it (public-d1 A)
// and the one page for everyone (2 Dec) placed it: the public page is V4's, it leads with the answer (the owner's own answer card), and its body is
// the same map as the person's own, with nothing to tick on it (one map with a read-only switch, not a second copy) and a side panel that digs.
// The classic workspace no longer serves the public route; its own public mode is left as it was for the owner's page.
test("the public page leads with the answer, and the map is its body", () => {
  assert.match(publicPage, /<PublicDebateOverview/);
  assert.doesNotMatch(publicPage, /<DebatePageClient/);
  assert.match(publicOverview, /<V4PublicAnswerFirst/);
  assert.match(publicBody, /data-public-answer-first/);
  // The answer is the owner's answer card; the folded path rows and the button to a separate map are gone.
  assert.match(publicBody, /<V4AnswerCard/);
  assert.doesNotMatch(publicBody, /className="pd-paths"/);
  assert.doesNotMatch(publicBody, /data-public-explore/);
  // The map is the own map's pieces with the read-only switch: no copy of the tree is drawn here.
  assert.match(publicBody, /<V4MapTree key="fold" \{\.\.\.pieces\} fold \/>/);
  assert.match(publicBody, /<V4Outline key="outline" \{\.\.\.pieces\} \/>/);
  assert.match(publicBody, /readOnly: true/);
  // The owner's page keeps its own verdict-first switch.
  assert.match(debatePage, /!publicMode && process\.env\.NEXT_PUBLIC_VERDICT_FIRST_UI/);
  // The page is the design's wide column (main: "wide"), the map in it too; the page's parts stand in one column.
  assert.match(publicPage, /className="main wide"/);
  assert.match(pageCss, /\.pd-wrap\{display:flex;flex-direction:column;gap:44px\}/);
});
