// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createRef, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_KEY } from "../../apps/ui/lib/consent.js";
import { CookieBar } from "../../apps/ui/components/consent/CookieBar.js";
import consentEnglish from "../../apps/ui/messages/en/consent.json" with { type: "json" };
import consentRomanian from "../../apps/ui/messages/ro/consent.json" with { type: "json" };
import type { MessageCatalog } from "../../apps/ui/lib/i18n/translate.js";
import { LEGAL_INVENTORY } from "../../apps/ui/lib/legal/pages.js";

// The acceptance command is pinned to the lane root, so source fixtures resolve
// from process.cwd(); `import.meta.url` can carry a non-file scheme under vitest
// (TOOLING-TRAPS, CODE-T1C3 / CODE-T5C1).
const barSource = (): string =>
  readFileSync(resolve(process.cwd(), "apps/ui/components/consent/CookieBar.tsx"), "utf8");
/** The design's stylesheet for the consent surfaces (build/app/screens/70-consent.js, merged). */
const consentCss = (): string =>
  readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/70-consent.css"), "utf8");
const COLOUR_LITERAL = /oklch\(|#[0-9a-f]{3,8}\b|\brgba?\(/i;

const withoutComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The block with every at-rule (media queries) removed — the unconditional rules. */
function unconditional(css: string): string {
  let out = "";
  let index = 0;
  for (;;) {
    const at = css.indexOf("@media", index);
    if (at === -1) return out + css.slice(index);
    out += css.slice(index, at);
    let depth = 0;
    let cursor = css.length;
    for (let position = css.indexOf("{", at); position < css.length; position += 1) {
      if (css[position] === "{") depth += 1;
      else if (css[position] === "}") {
        depth -= 1;
        if (depth === 0) {
          cursor = position + 1;
          break;
        }
      }
    }
    index = cursor;
  }
}

/** The body of the at-rule whose prelude contains `query`. */
function atRule(css: string, query: string): string {
  const at = css.indexOf(query);
  expect(at, `the block carries ${query}`).toBeGreaterThan(-1);
  const open = css.indexOf("{", at);
  let depth = 0;
  for (let position = open; position < css.length; position += 1) {
    if (css[position] === "{") depth += 1;
    else if (css[position] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, position);
    }
  }
  throw new Error(`unbalanced at-rule for ${query}`);
}

/** Every declaration this stylesheet fragment applies to exactly `selector`. */
function declarationsFor(css: string, selector: string): string {
  const bodies: string[] = [];
  const rules = /([^{}]+)\{([^{}]*)\}/g;
  for (;;) {
    const match = rules.exec(css);
    if (match === null) break;
    const selectors = (match[1] ?? "").split(",").map((one) => one.trim());
    if (selectors.includes(selector)) bodies.push(match[2] ?? "");
  }
  expect(bodies.length, `${selector} is declared`).toBeGreaterThan(0);
  return bodies.join(" ");
}

function expectDeclarations(css: string, selector: string, declarations: string[]): void {
  const body = declarationsFor(css, selector);
  for (const declaration of declarations) {
    expect(body.includes(declaration), `${selector} declares ${declaration}`).toBe(true);
  }
}

// PLAN §3 copy drafts, which DONE.md (V, 2026-09-29) adopted as the copy of record — the
// canvas carries them verbatim, except the counts in BODY, which follow the /cookies inventory
// (14 cookies, 8 storage items; tests/unit/cookie-inventory-drift.test.ts checks every locale).
// The body's apostrophe is ASCII U+0027. The redesign (build/app/screens/70-consent.js, CookieBar) draws no small
// label above the title: the old eyebrow is checked to be gone.
const EYEBROW = "YOUR DATA, ON THE RECORD";
const TITLE = "We store only what keeps the bench running.";
const BODY =
  "14 cookies and 8 items in your browser's storage, each needed for Dialectical Engine to work. Nothing optional, and none of them is shared with anyone else.";
const LABEL = "Cookie notice";
/**
 * The three controls in DOM order. DONE.md default (2) and its step 3 fix the order
 * `Cookie policy` → `What we store` → `OK` (the tab order V tests); PLAN S16 listed the same
 * three controls in the reverse order, and DONE.md is V's.
 */
const CONTROLS = ["Cookie policy", "What we store", "OK"];
const OLD_LABELS = ["Essential only", "Choose what to store", "Accept all"];
const DURATION = /\b\d+\s*(days?|years?|months?|hours?|minutes?)\b/gi;
const INV_NAMES = LEGAL_INVENTORY.map((item) => item.name);

let root: Root | null = null;
let container: HTMLDivElement | null = null;

// vitest.config.ts:19 sets fileParallelism:false and there is no shared setup
// file, so a leaked key survives into later test files in the same worker.
// Precedent: tests/render/t1-canvas.test.tsx:105,133.
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (root !== null) act(() => root!.unmount());
  root = null;
  container = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  localStorage.clear();
});

type BarHandlers = {
  onAcknowledge?: () => void;
  onOpenCard?: (opener: HTMLElement | null) => void;
  cardButtonRef?: RefObject<HTMLButtonElement | null>;
};

function mountBar(handlers: BarHandlers = {}, catalog: MessageCatalog = consentEnglish): HTMLElement {
  act(() => {
    root!.render(
      <CookieBar
        catalog={catalog}
        onAcknowledge={handlers.onAcknowledge ?? ((): void => {})}
        onOpenCard={handlers.onOpenCard ?? ((): void => {})}
        cardButtonRef={handlers.cardButtonRef}
      />
    );
  });
  const bar = document.querySelector<HTMLElement>(".consentBar");
  expect(bar, "the bar renders").not.toBeNull();
  return bar!;
}

function text(selector: string): string {
  const element = document.querySelector(selector);
  expect(element, `missing rendered element ${selector}`).not.toBeNull();
  return element!.textContent ?? "";
}

/** The bar's operable controls — every `button` and `a[href]` — in DOM order. */
const controls = (scope: ParentNode = document): HTMLElement[] => [
  ...scope.querySelectorAll<HTMLElement>("button, a[href]")
];
const controlTexts = (scope: ParentNode = document): (string | undefined)[] =>
  controls(scope).map((control) => control.textContent?.trim());

describe("S01 the cookie notice bar (10a)", () => {
  it("renders the bar strings byte-exact, and reaches no storage", () => {
    // PROPERTY (R01, R03, DONE.md 10a, redesign CookieBar): the title, the body and the three control
    // texts equal the copy of record by `textContent`; the bar is presentational and touches no
    // storage, so `CookieConsent` stays the only reader and writer.
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const bar = mountBar();

    expect(bar.textContent?.includes(EYEBROW), "the redesign draws no eyebrow").toBe(false);
    expect(text(".cc-barText p.b"), "title").toBe(TITLE);
    expect(text(".cc-barText p.sm"), "body paragraph").toBe(BODY);
    expect(bar.querySelectorAll(".cc-barSay > .tile.tell").length, "one blue cookie tile beside the words").toBe(1);
    expect(controlTexts(), "the three control texts, in DOM order").toEqual(CONTROLS);
    expect(getItem, "the bar reads no storage").not.toHaveBeenCalled();
    expect(setItem, "the bar writes no storage").not.toHaveBeenCalled();
  });

  it("keeps the bar's English catalogue values byte-exact", () => {
    // PROPERTY (PLAN §3 as adopted by DONE.md): the English catalogue holds the copy of record.
    expect(consentEnglish["consent.bar.label"]).toBe(LABEL);
    expect(consentEnglish["consent.bar.title"]).toBe(TITLE);
    expect(consentEnglish["consent.bar.body"]).toBe(BODY);
    expect(consentEnglish["consent.bar.acknowledge"]).toBe("OK");
    expect(consentEnglish["consent.bar.whatWeStore"]).toBe("What we store");
    expect(consentEnglish["consent.link.cookiePolicy"]).toBe("Cookie policy");
  });

  it("renders Romanian consent copy from the catalogue into the DOM", () => {
    mountBar({}, consentRomanian);

    expect(text(".cc-barText p.b"), "Romanian title").toBe(
      consentRomanian["consent.bar.title"]
    );
    expect(text(".cc-barText p.sm"), "Romanian body").toBe(consentRomanian["consent.bar.body"]);
    expect(controlTexts(), "Romanian controls in DOM order").toEqual([
      (consentRomanian as MessageCatalog)["consent.link.cookiePolicy"],
      (consentRomanian as MessageCatalog)["consent.bar.whatWeStore"],
      (consentRomanian as MessageCatalog)["consent.bar.acknowledge"]
    ]);
  });

  it("renders exactly one link to /cookies, the what-we-store button and the acknowledgement, in that DOM order, and none of the three old labels", () => {
    // PROPERTY (R01, DONE.md answer 2): exactly three operable elements, in the DOM (and tab)
    // order Cookie policy → What we store → OK — one link whose href is /cookies, one button
    // that opens the card, one acknowledgement button — and none of the old labels. The title
    // states that order because the assertion below checks it (CT-N2, REV-S01-p1).
    const acknowledged: number[] = [];
    const openers: (HTMLElement | null)[] = [];
    const cardButtonRef = createRef<HTMLButtonElement>();
    const bar = mountBar({
      onAcknowledge: () => acknowledged.push(1),
      onOpenCard: (opener) => openers.push(opener),
      cardButtonRef
    });

    const found = controls(bar);
    expect(found.length, "button + a[href] count").toBe(3);
    expect(controlTexts(bar), "the controls, in DOM order").toEqual(CONTROLS);
    const [link, whatWeStore, ok] = found as [HTMLElement, HTMLElement, HTMLElement];
    expect(link.tagName, "the first control is a link").toBe("A");
    expect(link.getAttribute("href"), "to /cookies").toBe("/cookies");
    expect(bar.querySelectorAll('a[href="/cookies"]').length, "one link to /cookies").toBe(1);
    expect(whatWeStore.tagName, "what we store is a button").toBe("BUTTON");
    expect(ok.tagName, "the acknowledgement is a button").toBe("BUTTON");
    expect(cardButtonRef.current, "the card button is lent to the caller's ref").toBe(whatWeStore);

    act(() => whatWeStore.click());
    expect(openers, "what we store opens the card, carrying itself as the opener").toEqual([whatWeStore]);
    act(() => ok.click());
    expect(acknowledged, "OK acknowledges, once").toEqual([1]);

    for (const label of OLD_LABELS) {
      expect(bar.textContent?.includes(label), `the old label ${label}`).toBe(false);
    }

    const source = barSource();
    expect(source.includes(".focus()"), "CookieBar.tsx calls .focus()").toBe(false);
    expect(source.includes("addEventListener"), "CookieBar.tsx registers a listener").toBe(false);
  });

  it("names the acknowledgement and the region with none of accept, agree, consent, allow", () => {
    // PROPERTY (R05): the acknowledgement is not a consent — neither its visible label nor the
    // region's accessible name asks for one (en).
    const bar = mountBar();
    const ok = bar.querySelector<HTMLButtonElement>(".cc-barActs button.btn:not(.out)");
    expect(ok, "the acknowledgement renders").not.toBeNull();
    const banned = /accept|agree|consent|allow/i;
    expect(ok!.textContent ?? "", "the acknowledgement label").not.toMatch(banned);
    expect(bar.getAttribute("aria-label") ?? "", "the region's accessible name").not.toMatch(banned);
    expect(bar.getAttribute("aria-label"), "the region's accessible name").toBe(LABEL);
  });

  it("shows no cookie name or duration outside the eight items", () => {
    // PROPERTY (R11, bar side): every `code` text is an INV name and every duration string is
    // one of the INV lifetimes that carry a number.
    const bar = mountBar();
    for (const code of bar.querySelectorAll("code")) {
      expect(INV_NAMES, `code text ${code.textContent}`).toContain(code.textContent);
    }
    for (const match of (bar.textContent ?? "").matchAll(DURATION)) {
      expect(["14 days", "30 days", "1 year"], `duration ${match[0]}`).toContain(match[0]);
    }
  });

  it("is a non-modal region that takes no focus when it appears", () => {
    // PROPERTY (R20, bar side): role region with a non-empty accessible name, no aria-modal,
    // and the element that held focus before the bar appeared still holds it after.
    const elsewhere = document.createElement("button");
    elsewhere.textContent = "page control";
    document.body.prepend(elsewhere);
    elsewhere.focus();
    const before = document.activeElement;
    expect(before, "the page control holds focus first").toBe(elsewhere);

    const bar = mountBar();
    expect(bar.getAttribute("role"), "role").toBe("region");
    expect((bar.getAttribute("aria-label") ?? "").trim(), "a non-empty accessible name").not.toBe("");
    expect(bar.hasAttribute("aria-modal"), "no aria-modal").toBe(false);
    expect(bar.querySelector("[aria-modal]"), "no aria-modal inside").toBeNull();
    expect(document.activeElement, "focus did not move when the bar appeared").toBe(before);
  });

  it("offers no dismissal that is not a decision: Escape leaves it standing and writes nothing", () => {
    // PROPERTY (S01-R13): the bar leaves only by a decision. There is no close
    // control and no fourth affordance of any kind, Escape does nothing to it,
    // and nothing reaches storage on a keystroke — the design gives 10a three
    // controls and no close glyph, and row V-7 says the bar shows until they
    // choose.
    const bar = mountBar();

    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
      );
    });

    expect(document.body.contains(bar), "the bar survives Escape").toBe(true);
    expect(localStorage.getItem(CONSENT_KEY), "Escape writes nothing").toBeNull();

    const controls = [...bar.querySelectorAll("button,a,[role='button']")];
    expect(
      controls.map((control) => control.textContent?.trim()),
      "there is no fourth control and no ×"
    ).toEqual(CONTROLS);
    expect(bar.textContent?.includes("×"), "the bar renders no close glyph").toBe(false);
  });

  it("ships the bar's geometry in the design's consent stylesheet, every colour a token", () => {
    // PROPERTY (S01-R09 as redrawn by build/app/screens/70-consent.js, CookieBar): the bar is the design's raised
    // surface (its strong line, its 20px corners and padding, the page's 1280px column with the gutter), fixed over the
    // foot of the window above the page's own floating parts, and every colour in the stylesheet is a `var(--token)`.
    // jsdom computes NO layout, so this asserts the declared rule TEXT; the drawn bar is checked in pictures.
    const css = consentCss();
    const base = unconditional(withoutComments(css));

    expectDeclarations(base, ".cc-bar", [
      "left:max(var(--gut),calc((100% - 1280px) / 2))",
      "right:max(var(--gut),calc((100% - 1280px) / 2))",
      "display:flex",
      "align-items:center",
      "justify-content:space-between",
      "padding:20px",
      "border:1px solid var(--line-strong)",
      "border-radius:20px",
      "background-color:var(--surface)"
    ]);
    expectDeclarations(base, ".consentBar.cc-bar", ["position:fixed", "z-index:45"]);
    expectDeclarations(base, ".cc-barActs", ["flex:none", "display:flex"]);
    // The bar's `Cookie policy` link keeps its label on one line.
    expectDeclarations(base, ".cc-barActs .link", ["white-space:nowrap"]);

    const literals = css
      .split("\n")
      .filter((line) => COLOUR_LITERAL.test(line));
    expect(literals, "no colour literal anywhere in the consent stylesheet").toEqual([]);
  });

  it("draws the bar's acknowledgement as the design's ink button, and its arrival stops for reduced motion", () => {
    // PROPERTY (CODE-REV-S01-C3C4 r1, redesign CookieBar): the design draws `OK` as the kit's ink button, `What we
    // store` as its outlined button and `Cookie policy` as a text link; the kit owns their padding and hover. The bar
    // rises once when it arrives, and the slice owns that motion's reduced-motion counterpart (S01-R27).
    const bar = mountBar();
    const [link, whatWeStore, ok] = controls(bar) as [HTMLElement, HTMLElement, HTMLElement];
    expect(link.className, "the policy is a text link").toBe("link");
    expect(whatWeStore.className, "what we store is the outlined button").toBe("btn out");
    expect(ok.className, "OK is the ink button").toBe("btn");

    const block = withoutComments(consentCss());
    expectDeclarations(unconditional(block), ".consentBar.cc-bar", ["animation:rise .55s var(--ease) backwards"]);
    const reduced = atRule(block, "@media (prefers-reduced-motion:reduce){.consentBar");
    expectDeclarations(reduced, ".consentBar.cc-bar", ["animation:none"]);
  });

  it("stacks below 1000px, and on a phone gives the two buttons the row and the link its own line", () => {
    // PROPERTY (S01-R10, redesign CookieBar): below the design's 1000px breakpoint the button group moves under the
    // words and may wrap; on a phone the bar sits 12px from the edges, the link takes its own line and the two buttons
    // share the row. Whether it ACTUALLY stacks is checked in pictures (1440 and 390).
    const block = withoutComments(consentCss());
    const stacked = atRule(block, "@media (max-width:999px)");
    expectDeclarations(stacked, ".cc-bar", ["flex-direction:column", "align-items:stretch"]);
    expectDeclarations(stacked, ".cc-barActs", ["flex-wrap:wrap"]);

    const phone = atRule(block, "@media (max-width:759px){\n  .cc-bar");
    expectDeclarations(phone, ".cc-bar", ["left:12px", "right:12px"]);
    expectDeclarations(phone, ".cc-barActs .link", ["flex:1 0 100%"]);
    expectDeclarations(phone, ".cc-barActs .btn", ["flex:1 1 0"]);
  });

  it("carries no route-conditional offset, so no layout-level component learns its route", () => {
    // PROPERTY (S01-R29): the bar's bottom offset is the same expression on every route: a plain inset plus the
    // phone's safe-area inset, in both layouts, and no selector in the consent stylesheet is conditioned on a route.
    // Teaching a layout-level component which route it is on would trade a temporary overlap for permanent coupling.
    const block = withoutComments(consentCss());

    const barBottoms: string[] = [];
    const rules = /([^{}]+)\{([^{}]*)\}/g;
    for (;;) {
      const match = rules.exec(block);
      if (match === null) break;
      const selectors = (match[1] ?? "").split(",").map((one) => one.trim());
      if (!selectors.includes(".consentBar.cc-bar")) continue;
      for (const declaration of (match[2] ?? "").split(";")) {
        const [property, ...rest] = declaration.split(":");
        if (property?.trim() === "bottom") barBottoms.push(rest.join(":").trim());
      }
    }
    expect(barBottoms.length, "the bar declares a bottom offset in both layouts").toBe(2);
    for (const value of barBottoms) {
      expect(value, "every bar offset is a plain inset plus the safe-area inset").toMatch(
        /^calc\(\d+px \+ env\(safe-area-inset-bottom, 0px\)\)$/
      );
    }

    const selectors = [...block.matchAll(/([^{}@]+)\{/g)].map((match) => match[1]?.trim() ?? "");
    expect(
      selectors.filter((selector) => /debate|tokendock/i.test(selector)),
      "no selector in the consent stylesheet is conditioned on a route"
    ).toEqual([]);
  });
});
