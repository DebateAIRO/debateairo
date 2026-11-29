import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const read = (path) => readFileSync(join(process.cwd(), path), "utf8");
const drawer = read("components/NodeDetailDrawer.tsx");
const app = read("app/design/app.css");
const classic = read("app/design/screens/15-classic.css");

// The redesign's argument drawer (build/app/screens/15-classic.js `pointDrawer`): the design's 460px drawer, a head band
// with the side's tile, a scrolling body that is a named Tab stop, and the record in folds with a two-column table.
test("the argument drawer draws the redesign's point drawer", () => {
  assert.match(drawer, /className="drawer cl-d"/);
  assert.match(drawer, /className="stack g24 cl-dBody" data-drawer-body ref=\{bodyRef\} tabIndex=\{0\} role="region"/);
  assert.match(drawer, /<header className="cl-dh top">/);
  assert.match(drawer, /className="cl-folds"/);
  assert.match(drawer, /<dl className="kv cl-kv sm" data-drawer-section-table>/);
  assert.match(app, /\.drawer\{[^}]*width:min\(460px,100%\)/);
  assert.match(classic, /\.cl-kv\{grid-template-columns:148px minmax\(0,1fr\)\}/);
  // The body scrolls, keeps its scroll to itself, and shows its focus ring inside the drawer's edge.
  assert.match(classic, /\.cl-dBody\{[^}]*overflow-y:auto;overscroll-behavior:contain/);
  assert.match(classic, /\.cl-dBody:focus-visible\{outline-offset:-2px/);
});
