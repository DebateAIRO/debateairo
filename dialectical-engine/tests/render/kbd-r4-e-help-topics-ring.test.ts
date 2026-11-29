import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { cssRules, rulesFor, stylesheet } from "./kbd-r4-e-css.js";

/*
 * Keyboard audit round 4 (E9, 12 Nov 2026): on /help at phone width the topic list became a sideways scroller with no
 * room above its buttons, and a topic showed the browser's ring just outside its edge, so the scroller cut the ring's
 * top (and the first and last topic's sides). At that width the focused topic's ring was drawn inside its own edge.
 *
 * The redesign (28 Nov 2026, build/app/screens/18-public-help.js): the topics are a plain list of living rows
 * (kit .rows / .rowLink, app/design/screens/18-public-help.css .hp-topic) at every width, never a sideways scroller, so
 * there is no scroller to cut a ring; a topic keeps the kit's ring, and nothing it sits in clips.
 */
const app = stylesheet("design/app.css");
const help = stylesheet("design/screens/18-public-help.css");
const assistant = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/support/Assistant.tsx"), "utf8");

it("the topics are a list of rows at every width, not a sideways scroller", () => {
  expect(assistant).toMatch(/<ul className="rows" aria-labelledby=\{`\$\{ids\}-top`\} data-support-topics="">/);
  expect(assistant).toMatch(/className="rowLink hp-topic"/);
  for (const css of [app, help]) {
    for (const rule of cssRules(css).filter((candidate) => candidate.selectors.some((selector) => /\.(?:rows|hp-topic|hp-side|hp-grid)\b/.test(selector)))) {
      expect(rule.body, rule.selectors.join(",")).not.toMatch(/overflow(?:-x)?\s*:\s*(?:auto|scroll|hidden|clip)/);
    }
  }
});

it("and a focused topic keeps the kit's ring, taken away by no rule", () => {
  expect(rulesFor(app, ":focus-visible")[0]?.body).toMatch(/outline:2px solid var\(--pro\)/);
  for (const css of [app, help]) {
    for (const rule of cssRules(css).filter((candidate) => candidate.selectors.some((selector) => /\.(?:rowLink|hp-topic)\b/.test(selector)))) {
      expect(rule.body, rule.selectors.join(",")).not.toMatch(/(?:^|;)\s*outline\s*:\s*(?:none|0)\b/);
    }
  }
});
