// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_KEY } from "../../apps/ui/lib/consent.js";
import { CookiePreferencesCard } from "../../apps/ui/components/consent/CookiePreferencesCard.js";
import { LEGAL_INVENTORY, inventoryCopy } from "../../apps/ui/lib/legal/pages.js";
import consentEnglish from "../../apps/ui/messages/en/consent.json" with { type: "json" };
import legalEnglish from "../../apps/ui/messages/en/legal.json" with { type: "json" };
import type { MessageCatalog } from "../../apps/ui/lib/i18n/translate.js";

// The acceptance command is pinned to the lane root, so source fixtures resolve
// from process.cwd(); `import.meta.url` can carry a non-file scheme under vitest
// (TOOLING-TRAPS, CODE-T1C3 / CODE-T5C1).
const cardSource = (): string =>
  readFileSync(
    resolve(process.cwd(), "apps/ui/components/consent/CookiePreferencesCard.tsx"),
    "utf8"
  );
const consentSource = (): string =>
  readFileSync(resolve(process.cwd(), "apps/ui/components/consent/CookieConsent.tsx"), "utf8");
/** The design's stylesheet for the consent surfaces (build/app/screens/70-consent.js, merged). */
const consentCss = (): string =>
  readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/70-consent.css"), "utf8");

// PLAN §3 copy drafts, adopted by DONE.md as the copy of record (artboard S01-04).
const TITLE = "Cookies and browser storage";
const LEDE =
  "22 items, each needed for the service to work. Nothing here is optional, and none of these items is shared with anyone else.";
const FOOTER = ["Privacy notice", "Cookie policy", "Close"];

/** PLAN §2 Key map, en, EXACT (SPEC-v2 R09): kind and lifetime per INV item, in INV order. */
const EN_KIND = [
  "Cookie (HttpOnly)",
  "Cookie",
  "Cookie",
  "Cookie (HttpOnly)",
  "Cookie",
  "Cookie (HttpOnly)",
  "Cookie",
  "Cookie (HttpOnly)",
  "Cookie",
  "Cookie (HttpOnly)",
  "Cookie (HttpOnly)",
  "Cookie (HttpOnly)",
  "Cookie", // debateai.debateLanguages (the Debates library's languages, 11 Dec 2026)
  "Local storage",
  "Local storage",
  "Session storage",
  "Session storage",
  "Session storage",
  "Session storage",
  "Session storage",
  "Session storage",
  "Session storage"
];
const EN_LIFE = [
  "14 days",
  "14 days",
  "1 year",
  "Up to 8 hours; 15-minute idle expiry",
  "Up to 8 hours; 15-minute idle expiry",
  "Up to 30 minutes",
  "Up to 30 minutes",
  "Up to 299 seconds",
  "Up to 299 seconds",
  "Up to 5 minutes",
  "Up to 5 minutes",
  "30 days",
  "1 year", // debateai.debateLanguages
  "Until you clear it",
  "Until you clear it",
  "Until you close the tab",
  "Until you close the tab",
  "Until you close the tab",
  "15 minutes or until earlier clearing",
  "Until tab close, sign-out, a new link, the first successful download, or an invalid or wrong-account result",
  "Until tab close, sign-out, or a new link",
  "Until you close the tab or sign out"
];
const DURATION = /\b\d+\s*(days?|years?|months?|hours?|minutes?|seconds?)\b/gi;

/** The catalogue the card is served: consent plus inventory strings of legal (D-28). */
const CARD_CATALOG: MessageCatalog = {
  ...consentEnglish,
  ...inventoryCopy(legalEnglish as MessageCatalog)
};

const COLOUR_LITERAL = /oklch\(|#[0-9a-f]{3,8}\b|\brgba?\(/i;

// The four CSS readers below are duplicated from `consent-bar.test.tsx` rather
// than shared: a helper module would be a file outside cluster C4's own surface
// (PLAN §Boundaries, "a cluster may write no file outside its own row").

const withoutComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The block with every at-rule removed — the unconditional rules. */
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

let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root !== null) act(() => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  localStorage.clear();
});

type CardHandlers = {
  onDismiss?: () => void;
  onRequestPolicy?: () => void;
};

function mountCard(handlers: CardHandlers = {}, catalog: MessageCatalog = CARD_CATALOG): HTMLElement {
  act(() => {
    root!.render(
      <CookiePreferencesCard
        catalog={catalog}
        onDismiss={handlers.onDismiss ?? ((): void => {})}
        onRequestPolicy={handlers.onRequestPolicy ?? ((): void => {})}
      />
    );
  });
  const card = document.querySelector<HTMLElement>('[role="dialog"]');
  expect(card, "the card renders as a dialog").not.toBeNull();
  return card!;
}

const footerControls = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(".cc-foot button, .cc-foot a[href]")
];

describe("S01 the cookie card (10b): a read-only list of the twenty-two items", () => {
  it("renders one row per LEGAL_INVENTORY item, in order: the name, and kind and lifetime equal to the English /cookies strings, and a purpose", () => {
    // PROPERTY (R02, R18 card side): one row per LISTED item in INV order; the row's name is the
    // INV name, its kind and lifetime are the English /cookies strings of that item (R09, EXACT),
    // and its purpose is that item's /cookies purpose, non-empty.
    mountCard();
    const rows = [...document.querySelectorAll<HTMLElement>(".cc-item")];
    expect(rows.length, "one row per LEGAL_INVENTORY item").toBe(LEGAL_INVENTORY.length);
    expect(LEGAL_INVENTORY.length, "twenty-two items").toBe(22);
    rows.forEach((row, index) => {
      const item = LEGAL_INVENTORY[index]!;
      const legal = legalEnglish as MessageCatalog;
      expect(row.querySelector("code")?.textContent, `row ${index + 1} name`).toBe(item.name);
      expect(row.querySelector(".cc-what .tag")?.textContent, `row ${index + 1} kind`).toBe(legal[item.kindKey]);
      expect(row.querySelector(".cc-what .tag")?.textContent, `row ${index + 1} kind (R09)`).toBe(EN_KIND[index]);
      expect(row.querySelector(".cc-lasts > span:last-child")?.textContent, `row ${index + 1} lifetime`).toBe(legal[item.lifeKey]);
      expect(row.querySelector(".cc-lasts > span:last-child")?.textContent, `row ${index + 1} lifetime (R09)`).toBe(EN_LIFE[index]);
      // The lifetime's small label is the /cookies column name, in the reader's language.
      expect(row.querySelector(".cc-lasts > span.mut")?.textContent, `row ${index + 1} lifetime label`).toBe(legal["legal.cookies.colLasts"]);
      const purpose = row.querySelector(".cc-why > p:first-child")?.textContent ?? "";
      expect(purpose.trim(), `row ${index + 1} purpose is non-empty`).not.toBe("");
      expect(purpose, `row ${index + 1} purpose`).toBe(legal[item.purposeKey]);
    });
    expect(cardSource().includes("localStorage"), "the card reaches storage itself").toBe(false);
  });

  it("renders the card's own strings byte-exact", () => {
    // PROPERTY (R07, DONE.md 10b, redesign 70-consent.js CookieCard): the title, the lede's two sentences as the
    // design's two fact cards, and the three footer controls are the copy of record; the footer carries Privacy
    // notice, the /cookies link and Close, in order. The design draws no small label above the title.
    mountCard();
    expect(document.querySelector(".cc-head h2")?.textContent, "title").toBe(TITLE);
    const facts = [...document.querySelectorAll(".cc-card .facts .fact p")].map((fact) => fact.textContent);
    expect(facts, "the lede's two sentences, one fact card each").toEqual([
      consentEnglish["consent.preferences.factCount"],
      consentEnglish["consent.preferences.factNothing"]
    ]);
    expect(facts.join(" "), "the two facts are the lede's own words").toBe(LEDE);
    expect(document.querySelector(".cc-card")?.textContent, "no eyebrow above the title").not.toContain("WHAT WE STORE");
    expect(footerControls().map((control) => control.textContent?.trim()), "footer, in DOM order").toEqual(FOOTER);
    expect(consentEnglish["consent.preferences.title"]).toBe(TITLE);
    expect(consentEnglish["consent.preferences.lede"]).toBe(LEDE);
  });

  it("ships the card's geometry in the design's consent stylesheet, with no switch rule", () => {
    // PROPERTY (R02 look, redesign 70-consent.js CookieCard): the card is the design's dialog, its numbers are the
    // design's, the item list is the element that scrolls, no rule for a deleted element survives, and no colour
    // literal appears (every colour is a token). jsdom computes no layout: the drawn look is checked in pictures.
    const css = consentCss();
    const block = withoutComments(css);
    const base = unconditional(block);

    expectDeclarations(base, ".cc-card", ["display:flex", "flex-direction:column", "gap:20px", "padding:28px 0 0"]);
    expectDeclarations(base, ".cc-head", ["display:flex", "align-items:center", "gap:16px"]);
    expectDeclarations(base, ".cc-list", ["overflow-y:auto", "border-top:1px solid var(--line)", "border-bottom:1px solid var(--line)"]);
    expectDeclarations(base, ".cc-item", ["display:grid", "grid-template-columns:292px minmax(0,1fr)", "padding:16px 28px", "border-top:1px solid var(--line)"]);
    expectDeclarations(base, ".cc-name", ["color:var(--ink)", "font-weight:600"]);
    // In the app the dim covers the whole window and stays put while the page behind scrolls.
    expectDeclarations(base, ".scrim.cc-in", ["position:fixed", "overflow-y:auto"]);

    const deleted = /\.consentSwitch|\.consentKnob|\.consentTag-quality|\.consentTag-analytics|\.swi\b/;
    const selectors = [...block.matchAll(/([^{}]+)\{/g)].map((match) => (match[1] ?? "").trim());
    expect(
      selectors.filter((selector) => deleted.test(selector)),
      "rules for a deleted element (switch, knob, quality or analytics tag)"
    ).toEqual([]);

    const literals = css
      .split("\n")
      .filter((line) => COLOUR_LITERAL.test(line));
    expect(literals, "no colour literal anywhere in the consent stylesheet").toEqual([]);
  });

  it("draws Close as the design's ink button, at the end of the footer", () => {
    // PROPERTY (D-31, redesign CookieCard): Close is the main (ink) button of the card's footer and stands at its end.
    mountCard();
    const close = footerControls().at(-1);
    expect(close?.textContent?.trim(), "the last footer control is Close").toBe("Close");
    expect(close?.className, "Close is the ink button").toBe("btn");
    expect(footerControls()[0]?.className, "Privacy notice is the quiet button").toBe("btn quiet");

    const base = unconditional(withoutComments(consentCss()));
    expectDeclarations(base, ".cc-foot .btn:last-child", ["margin-left:auto"]);
  });

  it("offers nothing to choose: no switch, checkbox, input, select or textarea, no Save choices or Essential only, and one link to /cookies", () => {
    // PROPERTY (R02, R04): the card is read-only.
    const card = mountCard();
    expect(card.querySelectorAll('[role="switch"], [role="checkbox"]').length, "switches or checkboxes").toBe(0);
    expect(card.querySelectorAll("input, select, textarea").length, "form fields").toBe(0);
    const labels = [...card.querySelectorAll("button")].map((button) => button.textContent?.trim());
    expect(labels, "no Save choices").not.toContain("Save choices");
    expect(labels, "no Essential only").not.toContain("Essential only");
    expect(card.querySelectorAll('a[href="/cookies"]').length, "one link to /cookies").toBe(1);
    expect(localStorage.getItem(CONSENT_KEY), "the card itself stores nothing").toBeNull();
  });

  it("announces itself as a modal dialog named by its own visible title", () => {
    // PROPERTY (S01-R18, R20): a screen-reader user is told what the surface is
    // before its contents. The three attributes are NECESSARY, not sufficient —
    // whether a screen reader announces it correctly is UNVERIFIED by anyone.
    const card = mountCard();

    expect(card.getAttribute("role"), "role").toBe("dialog");
    expect(card.getAttribute("aria-modal"), "aria-modal").toBe("true");
    const labelledBy = card.getAttribute("aria-labelledby");
    expect(labelledBy, "aria-labelledby is set").toBeTruthy();
    expect(
      document.getElementById(labelledBy!)?.textContent,
      "aria-labelledby points at the visible title"
    ).toBe(TITLE);

    // SPEC §Out of scope bans a second document-level Esc listener and a second
    // focus trap of any kind: the shared `modalSemantics.ts` is the only one.
    const source = cardSource();
    expect(source.includes("addEventListener"), "the card registers a listener").toBe(false);
    expect(source.includes(".focus()"), "the card moves focus itself").toBe(false);
    expect(/\bdocument\b/.test(source), "the card reaches the document").toBe(false);
    expect(/["']Escape["']/.test(source), "the card acts on Escape").toBe(false);
    // R20's own clause: no `.focus(` call in the machine either.
    expect(consentSource().includes(".focus("), "CookieConsent.tsx moves focus itself").toBe(false);
  });

  it("shows every item's name once and no duration outside the twenty-two lifetimes", () => {
    // PROPERTY (R11, card side): the card's code texts are exactly the twenty INV names, each
    // once, and every duration string it renders is an INV lifetime that carries a number.
    const card = mountCard();
    const names = [...card.querySelectorAll("code")].map((code) => code.textContent);
    expect([...names].sort(), "every INV name, each once").toEqual(LEGAL_INVENTORY.map((item) => item.name).sort());
    for (const match of (card.textContent ?? "").matchAll(DURATION)) {
      expect(["14 days", "30 days", "1 year", "8 hours", "15 minutes", "30 minutes", "299 seconds", "5 minutes"], `duration ${match[0]}`).toContain(match[0]);
    }
  });

  it("lets the keyboard reach and scroll the item list: a named region that is a Tab stop", () => {
    // The list scrolls under the 92vh cap and holds only text, so without a Tab stop of its own
    // a keyboard user could never scroll to the items below the fold (2026-10-22 keyboard audit).
    const card = mountCard();
    const list = card.querySelector<HTMLElement>(".cc-list")!;
    expect(list.getAttribute("role")).toBe("region");
    expect(list.tabIndex).toBe(0);
    expect(document.getElementById(list.getAttribute("aria-labelledby")!)?.textContent).toBe(TITLE);

    // Close holds the initial focus and is the last control, so Tab wraps to the list first.
    expect(document.activeElement?.textContent?.trim()).toBe("Close");
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(list);

    // The ring is the app's own focus ring, drawn inside the list so the dialog does not clip it.
    expectDeclarations(unconditional(withoutComments(consentCss())), ".cc-list:focus-visible", ["outline-offset:-2px"]);
  });
});
