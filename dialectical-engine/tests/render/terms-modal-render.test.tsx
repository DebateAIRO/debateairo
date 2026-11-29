// @vitest-environment jsdom

/**
 * The Terms of Service modal — a twin of the privacy policy modal (design 10c), rendering the
 * Terms draft as data. It shares the chrome, the scroll-to-end consent gate and the modal
 * semantics with the privacy modal through one shared component, so what is pinned here is the
 * Terms-specific surface: its own chrome strings, its own DOM ids (the two modals must be
 * distinguishable by an assistive technology and by a test), its sections, and that the gate
 * behaves identically.
 */

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TermsOfServiceModal,
  type TermsOfServiceModalProps
} from "../../apps/ui/components/consent/TermsOfServiceModal.js";
import { TERMS_JUMP, TERMS_SECTIONS } from "../../apps/ui/lib/termsOfService.js";
import { legalEffectiveDay } from "../support/legalText.js";

/**
 * Locked: natively disabled, or aria-disabled — a locked control that stays in the Tab order so a
 * screen reader can reach it and hear why it is locked. Either way it must not act.
 */
const isLocked = (control: HTMLButtonElement | HTMLSelectElement): boolean =>
  control.disabled || control.getAttribute("aria-disabled") === "true";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const METRIC_KEYS = ["scrollTop", "clientHeight", "scrollHeight"] as const;
type MetricKey = (typeof METRIC_KEYS)[number];

/** The scroll region's metrics, driven by the test — the privacy suites' idiom, reused. */
let metrics: Record<MetricKey, number> = { scrollTop: 0, clientHeight: 200, scrollHeight: 500 };

function stubScrollMetrics(): void {
  for (const key of METRIC_KEYS) {
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get(this: HTMLElement): number {
        return this.classList.contains("lm-body") ? metrics[key] : 0;
      }
    });
  }
}

function restoreScrollMetrics(): void {
  for (const key of METRIC_KEYS) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function render(element: ReactNode): Promise<void> {
  await act(async () => {
    root!.render(element);
  });
  await settle();
}

function dialog(): HTMLElement {
  return document.querySelector('[role="dialog"]') as HTMLElement;
}

/** Every element inside the dialog whose own text is exactly `label`. */
function textControls(label: string): HTMLElement[] {
  return [...dialog().querySelectorAll<HTMLElement>("*")].filter(
    (element) => element.textContent === label
  );
}

function acknowledgeButton(): HTMLButtonElement {
  const found = textControls("I have read it").filter((element) => element.tagName === "BUTTON");
  expect(found.length, "exactly one `I have read it` control").toBe(1);
  return found[0] as HTMLButtonElement;
}

describe("terms of service modal — rendered", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    metrics = { scrollTop: 0, clientHeight: 200, scrollHeight: 500 };
    stubScrollMetrics();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root !== null) await act(async () => root!.unmount());
    root = null;
    container?.remove();
    container = null;
    document.body.innerHTML = "";
    restoreScrollMetrics();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders nothing at all when open is false", async () => {
    await render(
      <TermsOfServiceModal open={false} mode="consent" onClose={vi.fn()} onAcknowledge={vi.fn()} />
    );

    expect(container!.childNodes.length).toBe(0);
  });

  it("announces itself as one dialog named by its own title, with its own ids", async () => {
    await render(<TermsOfServiceModal open mode="consent" onClose={vi.fn()} />);

    const scrims = document.querySelectorAll(".scrim.cc-in");
    expect(scrims.length).toBe(1);
    const dialogs = scrims[0]!.querySelectorAll('[role="dialog"]');
    expect(dialogs.length).toBe(1);

    expect(dialog().getAttribute("aria-modal")).toBe("true");
    expect(dialog().getAttribute("aria-labelledby")).toBe("terms-modal-title");
    expect(document.getElementById("terms-modal-title")!.textContent).toBe("What you agree to");
    expect(document.getElementById("policy-modal-title")).toBeNull();
    expect(dialog().querySelector(".lm-body")!.getAttribute("aria-label")).toBe(
      "Terms of Service text"
    );
    // The design's LegalModal: the crest, the two lights, and one blue tile at the head.
    expect(dialog().classList.contains("crest")).toBe(true);
    expect(dialog().classList.contains("lit")).toBe(true);
    expect(dialog().querySelectorAll(".lm-head > .tile.tell").length).toBe(1);
  });

  it("shows the Terms chrome derived from the draft's version line", async () => {
    await render(<TermsOfServiceModal open mode="consent" onClose={vi.fn()} />);

    // The version line's parts, joined by commas as the design draws them (no middle dots), in the document's own words.
    expect(dialog().querySelector(".lm-head .stack > p.sm")!.textContent).toBe(
      `TERMS OF SERVICE, v1.2, EFFECTIVE ${legalEffectiveDay("TERMS").toUpperCase()}`
    );
    expect(dialog().querySelector(".lm-head h2")!.textContent).toBe("What you agree to");
    expect(dialog().querySelector(".lm-head p.read")!.textContent).toBe(
      "The contract between you and DMS Merchandise Shop S.R.L., in plain language. Nineteen sections and Annex A — scroll to the end."
    );

    const closers = [...dialog().querySelectorAll("*")].filter(
      (element) => element.getAttribute("aria-label") === "Close"
    );
    expect(closers.length).toBe(1);
    // The design's round close button holds the x icon, hidden from screen readers.
    expect(closers[0]!.classList.contains("ibtn")).toBe(true);
    expect(closers[0]!.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

    const contacts = [...dialog().querySelectorAll("*")].filter(
      (element) => element.textContent === "Questions: support@dezbatere.ro"
    );
    expect(contacts.length).toBeGreaterThanOrEqual(1);

    const last = dialog().querySelector(".lm-body")!.lastElementChild!;
    expect(last.classList.contains("lm-end")).toBe(true);
    expect(last.textContent).toBe("END OF TERMS, v1.2");

    const pdf = [...dialog().querySelectorAll("*")].filter(
      (element) => element.textContent?.trim() === "Download PDF"
    );
    expect(pdf.length).toBe(0);
  });

  it("renders the ten jump pills in order, each resolving to one section", async () => {
    await render(<TermsOfServiceModal open mode="consent" onClose={vi.fn()} />);

    const pills = [...dialog().querySelectorAll<HTMLButtonElement>("button[data-jump]")];
    expect(pills.length).toBe(10);
    expect(pills.map((pill) => pill.textContent)).toEqual(TERMS_JUMP.map((jump) => jump.label));
    for (const pill of pills) {
      expect(pill.getAttribute("type")).toBe("button");
      const target = pill.dataset.jump!;
      const resolved = [...dialog().querySelectorAll("*")].filter(
        (element) => element.id === target
      );
      expect(resolved.length, `data-jump="${target}" resolves to ${resolved.length} elements`).toBe(1);
    }
  });

  it("renders the twenty-seven sections in order, with their paragraphs, lists and tables", async () => {
    await render(<TermsOfServiceModal open mode="consent" onClose={vi.fn()} />);

    const sections = [...dialog().querySelectorAll<HTMLElement>('[id^="terms-section-"]')];
    expect(TERMS_SECTIONS.length).toBe(27);
    expect(sections.map((section) => section.id)).toEqual(
      TERMS_SECTIONS.map((section) => `terms-section-${section.no}`)
    );
    expect(dialog().querySelectorAll('[id^="policy-section-"]').length).toBe(0);

    expect(sections.map((section) => section.querySelector("h3")!.textContent)).toEqual(
      TERMS_SECTIONS.map((section) => section.title)
    );
    expect(sections.map((section) => section.querySelector(".secNo")!.textContent)).toEqual(
      TERMS_SECTIONS.map((section) => section.no)
    );
    const drawn = (element: Element) => {
      const copy = element.cloneNode(true) as Element;
      copy.querySelectorAll("[aria-hidden='true']").forEach((label) => label.remove());
      return copy.textContent;
    };

    for (const [index, section] of sections.entries()) {
      const blocks = TERMS_SECTIONS[index]!.blocks;
      expect(
        [...section.querySelectorAll(":scope > div > p")].map((element) => element.textContent),
        `section ${TERMS_SECTIONS[index]!.no} paragraphs`
      ).toEqual(blocks.filter((block) => block.kind === "p").map((block) => block.text));
      expect(
        [...section.querySelectorAll("ul.list > li")].map((element) => element.textContent),
        `section ${TERMS_SECTIONS[index]!.no} list items`
      ).toEqual(blocks.flatMap((block) => (block.kind === "list" && block.table === undefined ? [...block.items] : [])));
      // A table is drawn as a table, each cell in the document's own words (the design's two-column `kv` table).
      expect(
        [...section.querySelectorAll("tbody tr")].map((row) => [...row.children].map(drawn)),
        `section ${TERMS_SECTIONS[index]!.no} table rows`
      ).toEqual(blocks.flatMap((block) => (block.kind === "list" && block.table !== undefined ? block.table.rows.map((row) => [...row]) : [])));
      // The number is decorative (the heading names the section): hidden from screen readers.
      expect(section.querySelector(".secNo")!.getAttribute("aria-hidden")).toBe("true");
    }
    // 131 until Switzerland's part (Annex A.5, one paragraph) left on 14 November 2026.
    // 131 again since section 8 gained its paragraph on DeepInfra on 16 November 2026.
    // 132 since Annex A.2 gained its paragraph on Mississippi on 18 November 2026.
    // 133 since section 14's change history gained the 2.19 entry (Terms 2.19, effective 19 November 2026).
    // 120 since Terms 1.0 dropped section 14's thirteen change-history entries (owner's decision of 19 November 2026).
    // 122 since section 8 gained its paragraph on Amazon and section 14 its first history entry (Terms 1.1).
    // 121 since launch renumbered the text 1.0 and section 14's history entry left (owner's decision of 20 November 2026).
    // 122 since Terms 1.1 added section 14's change summary (the partner company of DeepInfra no longer named).
    // 123 since section 9 gained its paragraph on upvotes (Terms 1.2).
    expect(dialog().querySelectorAll(".lm-body .sec > div > p").length).toBe(123);
    expect(dialog().querySelectorAll(".lm-body ul.list > li").length + dialog().querySelectorAll(".lm-body tbody tr").length).toBe(14);
  });

  it("offers Close and no acknowledgement in read mode", async () => {
    const onAcknowledge = vi.fn();
    await render(
      <TermsOfServiceModal open mode="read" onClose={vi.fn()} onAcknowledge={onAcknowledge} />
    );

    expect(textControls("I have read it").length).toBe(0);
    expect(textControls("Close").length).toBe(1);
    const footerControls = [...dialog().querySelectorAll<HTMLElement>(".lm-foot button")];
    await act(async () => {
      for (const control of footerControls) control.click();
    });
    expect(onAcknowledge).toHaveBeenCalledTimes(0);
  });

  it("gates the acknowledgement on reaching the end, then acknowledges before closing", async () => {
    const calls: string[] = [];
    const onClose = vi.fn(() => calls.push("close"));
    const onAcknowledge = vi.fn(() => calls.push("acknowledge"));
    await render(
      <TermsOfServiceModal open mode="consent" onClose={onClose} onAcknowledge={onAcknowledge} />
    );

    expect(textControls("Close").length).toBe(0);
    const button = acknowledgeButton();
    expect(isLocked(button)).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBe("terms-modal-gate-hint");
    expect(document.getElementById("terms-modal-gate-hint")!.textContent).toBe(
      "Scroll to the end of the policy to continue."
    );
    expect(document.getElementById("policy-modal-gate-hint")).toBeNull();

    metrics = { scrollTop: 292, clientHeight: 200, scrollHeight: 500 };
    await act(async () => {
      dialog().querySelector(".lm-body")!.dispatchEvent(new Event("scroll", { bubbles: false }));
    });

    expect(isLocked(acknowledgeButton())).toBe(false);
    // The design's LegalModalEnd: the line under the button stays, and now tells the reader they may go on.
    expect(document.getElementById("terms-modal-gate-hint")!.textContent).toBe(
      "You have reached the end. You can now continue."
    );
    expect(document.getElementById("terms-modal-gate-hint")!.className).toBe("lm-why tell");

    await act(async () => {
      acknowledgeButton().click();
    });
    expect(calls).toEqual(["acknowledge", "close"]);
  });
});

// The prop type is the privacy modal's, member for member: `onAcknowledge` is OPTIONAL…
const optionalAcknowledge: TermsOfServiceModalProps = {
  open: true,
  mode: "read",
  onClose: () => {}
};

// …and the type is CLOSED, so a fifth member does not compile.
const fifthMember: TermsOfServiceModalProps = {
  open: true,
  mode: "read",
  onClose: () => {},
  // @ts-expect-error - the prop type is closed: exactly four members, no fifth
  downloadPdf: () => {}
};

void optionalAcknowledge;
void fifthMember;
