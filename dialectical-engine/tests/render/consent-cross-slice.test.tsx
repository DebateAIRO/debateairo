// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignUpFlow } from "../../apps/ui/components/SignUpFlow.js";
import { CookieConsent } from "../../apps/ui/components/consent/CookieConsent.js";
import { openSurfaceCount } from "../../apps/ui/components/consent/modalSemantics.js";
import consentEnglish from "../../apps/ui/messages/en/consent.json" with { type: "json" };
import "./legal-texts-loaded.js";

const EN = consentEnglish as Record<string, string>;
const WHAT_WE_STORE = EN["consent.bar.whatWeStore"]!;

/**
 * The CROSS-SLICE integration suite (`COMMON.md` §10.53): both slices' surfaces in ONE
 * document, mounted in the order `apps/ui/app/layout.tsx:45-49` composes them — page content
 * (which on `/sign-up` is `SignUpFlow`, and its policy modal renders INLINE inside it,
 * `SignUpFlow.tsx:339-347`) and then `<CookieConsent />`.
 *
 * Promoted from the blind reviewer's own fixture,
 * `.hermes/reports/consent-ui/probes/code-rev-s02-c9-r1-crossslice.probe.test.tsx`
 * (CODE-REV-S02-C9 r1, finding B1). Changes from that file, all declared: the `LANE`
 * environment variable becomes `process.cwd()`, which is where the acceptance command runs
 * (same idiom as `consent-policy-link.test.tsx:29`); the `@/…` specifiers become the
 * `../../apps/ui/….js` form every other suite in `tests/render/` uses; P4 carries the
 * assertions the reviewer's REMEDY names instead of a `console.log`; P6 and P7 are rewritten
 * to the mechanism and the outcome this commit ships. P1, P2, P3 and P5 are the reviewer's.
 *
 * Why this file exists at all: nine clusters of this mission ran without one test mounting both
 * slices together, and B1 — one `Escape` closing the cookie card UNDERNEATH the open sign-up
 * policy — lived in exactly that gap.
 */

/** The consent surfaces' stylesheet (the redesign keeps one per screen group: build/app/screens/70-consent.js). */
const CSS = readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/70-consent.css"), "utf8");

let root: Root | null = null;
let container: HTMLDivElement | null = null;

/**
 * `PrivacyPolicyModal`'s scroll gate reads these three metrics, and jsdom reports 0 for all of
 * them. Stubbed on the prototype and scoped to `.lm-body`, so the gate sees a scrollable
 * region that is NOT yet at its end.
 */
const KEYS = ["scrollTop", "clientHeight", "scrollHeight"] as const;
const METRICS: Record<string, number> = { scrollTop: 0, clientHeight: 200, scrollHeight: 500 };
function stub(): void {
  for (const k of KEYS)
    Object.defineProperty(HTMLElement.prototype, k, {
      configurable: true,
      get(this: HTMLElement): number {
        return this.classList.contains("lm-body") ? METRICS[k]! : 0;
      }
    });
}
function unstub(): void {
  for (const k of KEYS) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  stub();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root !== null) act(() => root!.unmount());
  root = null;
  container = null;
  document.body.replaceChildren();
  unstub();
  vi.unstubAllGlobals();
  localStorage.clear();
  expect(openSurfaceCount(), "no surface leaked out of this case").toBe(0);
});

const labelled = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].filter(
    (b) => b.textContent?.trim() === label
  );
  expect(found.length, `expected exactly one control labelled ${label}`).toBe(1);
  return found[0]!;
};
const dialogs = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const card = (): HTMLElement | null => document.querySelector<HTMLElement>(".cc-card");
const policy = (): HTMLElement | null => document.querySelector<HTMLElement>(".lm");
const bar = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[role="region"][aria-label="${EN["consent.bar.label"]}"]`);
const privacyBox = (): HTMLInputElement =>
  document.querySelector<HTMLInputElement>('input[name="privacy-accepted"]')!;
/** The Privacy Policy name in the privacy row's sentence: the one control that opens the sign-up's policy. */
const privacyLink = (): HTMLElement =>
  privacyBox().closest(".consentRow")!.querySelector<HTMLElement>(".consentPolicyLink")!;
const press = (key: string): void => {
  act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
};
const activate = (b: HTMLButtonElement): void => {
  act(() => {
    b.focus();
    b.click();
  });
};

/** BOTH slices mounted in ONE document, the way `layout.tsx:45-49` composes them. */
async function mountBoth(): Promise<void> {
  const client = { register: vi.fn() };
  await act(async () => {
    root!.render(
      <div className="appShell">
        <SignUpFlow client={client} />
        <CookieConsent />
      </div>
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("cross-slice integration — both consent surfaces in one document", () => {
  it("P1 · both slices' surfaces coexist in one document", async () => {
    await mountBoth();
    // Three rows: the age box, privacy, terms.
    expect(document.querySelectorAll(".consentGroup .consentRow").length, "S02 rows").toBe(3);
    expect(bar(), "S01 cookie bar").not.toBeNull();
    expect(dialogs().length, "no dialog open at rest").toBe(0);
  });

  it("P2 · the Esc STACK: cookie card open + policy from `Privacy notice` -> Esc closes ONLY the policy", async () => {
    await mountBoth();
    activate(labelled(WHAT_WE_STORE));
    expect(card(), "the cookie preferences card must be open").not.toBeNull();
    activate(labelled("Privacy notice"));
    expect(policy(), "the policy must be open over the card").not.toBeNull();
    expect(dialogs().length, "two surfaces open").toBe(2);

    press("Escape");

    expect(policy(), "Escape closes the policy").toBeNull();
    expect(card(), "and the card underneath STAYS open").not.toBeNull();
    expect(dialogs().length, "exactly one surface left").toBe(1);

    press("Escape");
    expect(card(), "a second Escape closes the card").toBeNull();
  });

  it("P3 · the S01 card asks for READ mode; the sign-up card asks for CONSENT mode", async () => {
    await mountBoth();
    activate(labelled(WHAT_WE_STORE));
    activate(labelled("Privacy notice"));
    // Scoped to the policy dialog: the cookie card underneath renders a `Close` of its own
    // (CT-N1, REV-S01-p1), so a document-wide collection would pass with the policy's missing.
    expect(policy(), "the read-mode policy is open").not.toBeNull();
    const readButtons = [...policy()!.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(readButtons, "read mode: a Close, and NO `I have read it`").toContain("Close");
    expect(readButtons).not.toContain("I have read it");
    press("Escape");
    press("Escape");

    await act(async () => {
      privacyLink().click();
    });
    expect(policy(), "the consent-mode policy is open").not.toBeNull();
    // The policy's own root is its dim (the `.scrim` that wraps the `.lm` dialog), and the cookie card is closed by now:
    // a bare `Close` anywhere in the dim fails, not only inside the dialog (CT2-N1, REV-S01-p2).
    const scrims = [...document.querySelectorAll<HTMLElement>(".scrim.cc-in")].filter((scrim) => scrim.querySelector(".lm"));
    expect(scrims.length, "exactly one policy scrim: the consent-mode policy's").toBe(1);
    expect(scrims[0]!.contains(policy()), "the dialog sits inside its scrim").toBe(true);
    const consentButtons = [...scrims[0]!.querySelectorAll("button")].map((b) =>
      b.textContent?.trim()
    );
    expect(consentButtons, "consent mode: `I have read it` present").toContain("I have read it");
    expect(consentButtons, "consent mode: no bare `Close` label").not.toContain("Close");
    press("Escape");
  });

  /**
   * P4 — THE BINDING CASE (CODE-REV-S02-C9 r1 B1, ticket `t_cde7254d`).
   *
   * PROPERTY: `Escape` reaches the surface the visitor most recently OPENED, which on this page
   * is the one painted on top (`--z-policy-card: 78` over `--z-consent-card: 76`,
   * `globals.css:93-94`) — never the surface underneath it.
   *
   * This is the arrangement no single-slice suite can reach. `<CookieConsent />` is mounted
   * AFTER `{children}` (`layout.tsx:45-49`) while the sign-up policy renders inside them, so the
   * cookie card is LATER in document order and HIGHER on the screen is the policy. Ranking by
   * `compareDocumentPosition` — the mechanism at base `bd314084` — hands `Escape` to the card:
   * the visitor loses the category choices they were making, the bar flashes back underneath,
   * and the policy they are reading stays open with focus trapped inside it.
   */
  it("P4 · one Escape closes the sign-up policy, not the cookie card underneath it", async () => {
    await mountBoth();
    expect(openSurfaceCount(), "nothing is open at rest").toBe(0);

    activate(labelled(WHAT_WE_STORE));
    expect(card(), "the cookie preferences card is open").not.toBeNull();
    expect(openSurfaceCount(), "one surface on the stack").toBe(1);

    await act(async () => {
      privacyLink().click();
    });
    expect(policy(), "the sign-up policy is open OVER the card").not.toBeNull();
    expect(openSurfaceCount(), "two surfaces on the stack").toBe(2);
    expect(dialogs().length, "two dialogs in the document").toBe(2);

    press("Escape");

    expect(openSurfaceCount(), "(i) exactly one surface consumed the Escape: 2 -> 1").toBe(1);
    expect(card(), "(ii) the cookie card the visitor was filling in is STILL open").not.toBeNull();
    expect(bar(), "(ii) so the cookie bar has NOT come back underneath").toBeNull();
    expect(policy(), "(iii) the policy — the surface on top — is the one that closed").toBeNull();
    expect(dialogs().length, "exactly one dialog left").toBe(1);

    press("Escape");
    expect(openSurfaceCount(), "a second Escape closes the card").toBe(0);
  });

  it("P5 · the consent stylesheet parses and carries a rule for every consent surface", () => {
    // The suite already runs in jsdom, so the ambient document IS the parser.
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.append(style);
    const sheet = document.styleSheets[document.styleSheets.length - 1]!;
    const rules = [...(sheet.cssRules as unknown as CSSRule[])];
    const sel = (r: CSSRule): string =>
      (r as unknown as { selectorText?: string }).selectorText ?? "";
    const has = (s: string): boolean =>
      rules.some((r) =>
        sel(r)
          .split(",")
          .map((x) => x.trim())
          .includes(s)
      );
    // The bar, the cookie card, the policy dialog and the dim both dialogs share. (The sign-up form's own consent
    // rows are drawn by the sign-up screens' stylesheet, not this one.)
    for (const s of [".consentBar.cc-bar", ".cc-card", ".lm", ".lm-body", ".scrim.cc-in"]) {
      expect(has(s), `the consent sheet must carry a rule for ${s}`).toBe(true);
    }
    expect(rules.length, "the consent sheet parsed into rules").toBeGreaterThan(40);
    style.remove();
  });

  /**
   * P6 — the MECHANISM pin, and P4's mirror image.
   *
   * The reviewer built this case as the control that discriminated document order from open
   * order: with the two surfaces opened the OTHER way round, ranking by document position gives
   * `Escape` to the cookie card in BOTH orders, which is what proved the winner was not the
   * last-opened surface. Under V-20 (b) the answer is no longer the same in both orders — it is
   * the surface opened LAST in each of them. Here that surface is the cookie card, so the
   * ASSERTIONS below are unchanged from the reviewer's fixture and only their reason moved;
   * P4 is the same pair in the opposite order and expects the opposite surface. Neither case
   * alone pins open order — the PAIR does, and a helper that ranks by document position, or by
   * the FIRST registered entry, fails one of the two.
   */
  it("P6 · with the policy opened FIRST, Escape closes the cookie card — the one opened LAST", async () => {
    await mountBoth();
    await act(async () => {
      privacyLink().click(); // the sign-up policy FIRST
    });
    expect(policy(), "the sign-up policy is open").not.toBeNull();
    activate(labelled(WHAT_WE_STORE)); // the cookie card SECOND
    expect(card(), "the cookie card is open").not.toBeNull();
    expect(dialogs().length, "two surfaces open").toBe(2);

    press("Escape");

    expect(card(), "the cookie card — opened last — is the one that closed").toBeNull();
    expect(policy(), "and the policy, opened first, is STILL open").not.toBeNull();
    expect(openSurfaceCount(), "exactly one surface consumed the Escape").toBe(1);

    press("Escape");
  });

  /**
   * P7 — what the visitor is left with, asserted rather than logged.
   *
   * The reviewer's version recorded the DEFECT's aftermath (the bar back, the policy still
   * trapping focus). This one records the shipped outcome: the surface that closes is the one
   * the visitor was last in, the card underneath is still open with its twenty-one rows, and focus
   * returns to the control that opened the policy — the privacy checkbox in the sign-up card,
   * which is still on the page.
   */
  it("P7 · the closed policy returns focus to its own opener and leaves the card's state alone", async () => {
    const rows = (): number => document.querySelectorAll(".cc-card .cc-item").length;

    await mountBoth();
    activate(labelled(WHAT_WE_STORE));
    expect(rows(), "the card's twenty-one rows are present").toBe(21);

    await act(async () => {
      privacyLink().click();
    });
    press("Escape");

    expect(policy(), "the policy closed").toBeNull();
    expect(card(), "the card is still there").not.toBeNull();
    expect(bar(), "the bar has not come back underneath it").toBeNull();
    expect(rows(), "and the card still shows its twenty-one rows").toBe(21);
    expect(document.activeElement, "focus returns to the box the opened policy is about").toBe(
      privacyBox()
    );

    press("Escape");
  });
});
