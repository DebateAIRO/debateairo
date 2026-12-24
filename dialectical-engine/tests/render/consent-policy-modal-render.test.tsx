// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PrivacyPolicyModal,
  type PrivacyPolicyModalProps
} from "../../apps/ui/components/consent/PrivacyPolicyModal.js";
import { POLICY_JUMP, POLICY_SECTIONS } from "../../apps/ui/lib/privacyPolicy.js";
import { legalEffectiveDay } from "../support/legalText.js";
import "./legal-texts-loaded.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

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

/** Every element inside the dialog whose own text is exactly `label`. */
function textControls(dialog: HTMLElement, label: string): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>("button")].filter(
    (element) => element.textContent === label
  );
}

describe("privacy policy modal — rendered", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // S02-S33 — the prop type has exactly four members and `open: false` renders nothing.
  it("renders nothing at all when open is false", async () => {
    await render(
      <PrivacyPolicyModal open={false} mode="consent" onClose={vi.fn()} onAcknowledge={vi.fn()} />
    );

    expect(container!.childNodes.length).toBe(0);
  });

  // S02-S34 — the dim, the dialog with the crest and the two lights (the design's LegalModal), and the three ARIA attributes.
  it("announces itself as one dialog whose name resolves to its own title", async () => {
    await render(<PrivacyPolicyModal open mode="consent" onClose={vi.fn()} />);

    const scrims = document.querySelectorAll(".scrim.cc-in");
    expect(scrims.length).toBe(1);
    const dialogs = scrims[0]!.querySelectorAll('[role="dialog"]');
    expect(dialogs.length).toBe(1);
    const dialog = dialogs[0] as HTMLElement;

    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBe("policy-modal-title");
    const title = document.getElementById(labelledBy!);
    expect(title, `aria-labelledby="${labelledBy}" resolves to nothing`).not.toBeNull();
    expect(title!.textContent).toBe("What we store, and why");
    expect(dialog.querySelector(".lm-body")!.getAttribute("aria-label")).toBe(
      "Privacy Policy text"
    );

    expect(dialog.classList.contains("crest"), "the dialog carries the crest").toBe(true);
    expect(dialog.classList.contains("lit"), "and the two lights").toBe(true);
    expect(dialog.querySelectorAll(".lm-head > .tile.tell").length, "one blue tile at its head").toBe(1);
  });

  // S02-S35 — header copy is byte-exact and the close control is labelled. The version line and the lede are
  // derived from the draft's own version line by the generator; the design draws the version line's parts joined by
  // commas, not middle dots (build/app/screens/70-consent.js), with the document's own words.
  it("shows the header copy byte-exact and labels the close control", async () => {
    await render(<PrivacyPolicyModal open mode="consent" onClose={vi.fn()} />);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;

    expect(dialog.querySelector(".lm-head .stack > p.sm")!.textContent).toBe(
      `PRIVACY POLICY, v1.0, EFFECTIVE ${legalEffectiveDay("PRIVACY").toUpperCase()}`
    );
    expect(dialog.querySelector(".lm-head h2")!.textContent).toBe("What we store, and why");
    expect(dialog.querySelector(".lm-head p.read")!.textContent).toBe(
      "Your rights and our obligations under the GDPR (EU) 2016/679, in plain language. Fourteen sections and Annex B — scroll to the end."
    );

    const closers = [...dialog.querySelectorAll("*")].filter(
      (element) => element.getAttribute("aria-label") === "Close"
    );
    expect(closers.length).toBe(1);
    // The design's close control: a round icon button holding the x icon, hidden from screen readers.
    expect(closers[0]!.tagName).toBe("BUTTON");
    expect(closers[0]!.classList.contains("ibtn")).toBe(true);
    expect(closers[0]!.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  // S02-S36 — eight pills render in order and every `data-jump` resolves inside the modal.
  it("renders the eight jump pills in the design's order, each resolving to one section", async () => {
    await render(<PrivacyPolicyModal open mode="consent" onClose={vi.fn()} />);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;

    const pills = [...dialog.querySelectorAll<HTMLButtonElement>("button[data-jump]")];
    expect(pills.length).toBe(8);
    expect(pills.map((pill) => pill.textContent)).toEqual(POLICY_JUMP.map((jump) => jump.label));

    for (const pill of pills) {
      expect(pill.getAttribute("type")).toBe("button");
      const target = pill.dataset.jump!;
      const resolved = [...dialog.querySelectorAll("*")].filter(
        (element) => element.id === target
      );
      expect(resolved.length, `data-jump="${target}" resolves to ${resolved.length} elements`).toBe(
        1
      );
    }
  });

  // S02-S37 — every section of the v3.3 draft, in order: the summary, fourteen numbered
  // sections, the annex and its six parts, each with number, title, paragraphs, bullets and
  // accent.
  it("renders the twenty-two sections in order, with their paragraphs, lists and tables", async () => {
    await render(<PrivacyPolicyModal open mode="consent" onClose={vi.fn()} />);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;

    const sections = [...dialog.querySelectorAll<HTMLElement>('[id^="policy-section-"]')];
    expect(POLICY_SECTIONS.length).toBe(22);
    expect(sections.map((section) => section.id)).toEqual(
      POLICY_SECTIONS.map((section) => `policy-section-${section.no}`)
    );
    expect(sections[0]!.id).toBe("policy-section-00");
    expect(sections[1]!.id).toBe("policy-section-01");
    expect(sections[15]!.id).toBe("policy-section-B");
    expect(sections[21]!.id).toBe("policy-section-B.6");

    expect(sections.map((section) => section.querySelector("h3")!.textContent)).toEqual(
      POLICY_SECTIONS.map((section) => section.title)
    );
    expect(sections.map((section) => section.querySelector(".secNo")!.textContent)).toEqual(
      POLICY_SECTIONS.map((section) => section.no)
    );
    // The number is decorative (the heading names the section); it is hidden from screen readers.
    for (const section of sections) expect(section.querySelector(".secNo")!.getAttribute("aria-hidden")).toBe("true");

    // Paragraphs, list items and table rows are rendered in DOCUMENT order from the section's blocks. The expected
    // totals are DERIVED from the data and the data's own totals are then pinned, so neither a dropped paragraph, a
    // dropped table row nor a dropped list passes. The tables are drawn as tables (the design's `cols`, `inv`), each
    // cell in the document's own words; a table the draft broke with blank lines is drawn as the one table it is.
    const drawn = (element: Element) => {
      const copy = element.cloneNode(true) as Element;
      copy.querySelectorAll("[aria-hidden='true']").forEach((label) => label.remove());
      return copy.textContent;
    };
    for (const [index, section] of sections.entries()) {
      const blocks = POLICY_SECTIONS[index]!.blocks;
      const paragraphs = [...section.querySelectorAll(":scope > div > p")].map((element) => element.textContent);
      expect(paragraphs, `section ${POLICY_SECTIONS[index]!.no} paragraphs`).toEqual(
        blocks.filter((block) => block.kind === "p").map((block) => block.text)
      );
      const items = [...section.querySelectorAll("ul.list > li")].map((element) => element.textContent);
      expect(items, `section ${POLICY_SECTIONS[index]!.no} list items`).toEqual(
        blocks.flatMap((block) => (block.kind === "list" && block.table === undefined ? [...block.items] : []))
      );
      const rows = [...section.querySelectorAll("tbody tr")].map((row) => [...row.children].map(drawn));
      expect(rows, `section ${POLICY_SECTIONS[index]!.no} table rows`).toEqual(
        blocks.flatMap((block) => (block.kind === "list" && block.table !== undefined ? block.table.rows.map((row) => [...row]) : []))
      );
    }
    const expectedParagraphs = POLICY_SECTIONS.reduce(
      (total, section) => total + section.blocks.filter((block) => block.kind === "p").length,
      0
    );
    const expectedBullets = POLICY_SECTIONS.reduce(
      (total, section) =>
        total +
        section.blocks.reduce(
          (inner, block) => inner + (block.kind === "list" ? block.items.length : 0),
          0
        ),
      0
    );
    // 59 until Switzerland's part (Annex B.5, one paragraph) left on 14 November 2026.
    // 58 until section 7's drafting note on support and backup retention left on 15 November 2026.
    // 58 again since section 5 gained its paragraph on DeepInfra on 16 November 2026.
    // 59 since section 5 gained its paragraph on Amazon (Privacy 3.16).
    // 61 since section 8 gained its paragraphs on the publication check and the Report button's check (Privacy 1.2).
    // 62 since section 5 gained its paragraph on the models and checks Anthropic serves.
    // 63 since section 6 gained its paragraph on private copies of public debates.
    // 61 since section 5 describes its AI providers in one paragraph instead of three.
    expect(expectedParagraphs).toBe(61);
    // R22 item 15: section 2's and section 7's "Page settings and visits" rows add two. R22 decisions 35 and 36: the report's rows and the sealed original's row add three.
    // Privacy 3.12 (plan Task 83c): section 2's and section 7's "Questions not started yet" rows add two.
    // 0157 (Privacy 3.11, amended in place): three table rows more.
    // Privacy 3.14: section 4's product-news row left (we send no marketing email).
    // Privacy 3.15: section 7 gains the unfinished sign-up row, and its acceptance row becomes two.
    // Privacy 1.2: sections 2, 4 and 7 each gain a row on requests for help getting back into an account.
    // Privacy 1.3: sections 2, 4 and 7 each gain a row on upvotes on public debates.
    // Privacy 1.5: sections 2 and 7 each gain a row on reports by email.
    // Privacy 1.6: section 4 gains a row on emailing the report, section 7 two on the emailed codes and a session's steps.
    // Privacy 1.8: section 7 gains a row on remembered browsers, and section 13 the cookie that remembers one.
    // 104 since section 13's table lost the row of the under-age refusal cookie, which is no longer set.
    // 105 since section 13 gained the cookie that keeps the languages a reader added to the public debates (11 Dec 2026).
    // 106 since section 4 gained the row on saving help-chat conversations for 12 months.
    // 115: sections 2, 4 and 7 gain seven rows on failed work and on who on our team reads it, and section 7's rows on
    // the web-page texts and the search words count now that no blank line cuts its table.
    // 116 since section 2 gained the row on debates we could not continue; 118 since sections 4 and 7 each gained its row.
    // 125: the records of AI calls and the allowance add one row in section 2, two in section 4 and four in section 7.
    // 129: private copies of public debates add one row in section 2, one in section 4 and two in section 7.
    // 128: section 13's table loses the row of the Apple sign-in cookie, which is no longer set (Google is the one company).
    // 134: requests to make a debate public add one row in section 2 and two in section 7, requests to delete one two in section 7,
    // and what the tab keeps one in section 13.
    expect(expectedBullets).toBe(134);
    expect(dialog.querySelectorAll(".lm-body .sec > div > p").length).toBe(expectedParagraphs);
    expect(dialog.querySelectorAll(".lm-body ul.list > li").length + dialog.querySelectorAll(".lm-body tbody tr").length).toBe(expectedBullets);
  });

  // S02-S38 — footer contact line, end marker last in the scroll region, and NO `Download PDF`.
  it("ends the scroll region with the end marker, keeps the contact line, and offers no PDF", async () => {
    await render(<PrivacyPolicyModal open mode="consent" onClose={vi.fn()} />);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;

    const contacts = [...dialog.querySelectorAll("*")].filter(
      (element) => element.textContent === "Questions: privacy@dezbatere.ro"
    );
    expect(contacts.length).toBeGreaterThanOrEqual(1);

    const scrollRegion = dialog.querySelector(".lm-body")!;
    const last = scrollRegion.lastElementChild!;
    // The end marker, drawn as the design draws it: its parts joined by commas, under an ink tick.
    expect(last.classList.contains("lm-end")).toBe(true);
    expect(last.textContent).toBe("END OF POLICY, GDPR (EU) 2016/679, v1.0");

    // The honesty rule: this repository generates no policy PDF, so no control claims one.
    const pdf = [...dialog.querySelectorAll("*")].filter(
      (element) => element.textContent?.trim() === "Download PDF"
    );
    expect(pdf.length).toBe(0);
  });

  // S02-S39 — `mode="read"` and `mode="consent"` differ in exactly the specified way.
  it("offers Close and no acknowledgement in read mode", async () => {
    const onAcknowledge = vi.fn();
    await render(
      <PrivacyPolicyModal open mode="read" onClose={vi.fn()} onAcknowledge={onAcknowledge} />
    );
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;

    expect(textControls(dialog, "I have read it").length).toBe(0);
    expect(textControls(dialog, "Close").length).toBe(1);
    expect(
      [...dialog.querySelectorAll("*")].filter(
        (element) => element.textContent === "Questions: privacy@dezbatere.ro"
      ).length
    ).toBeGreaterThanOrEqual(1);

    const footerControls = [
      ...dialog.querySelectorAll<HTMLElement>(".lm-foot button, .lm-foot [role='button']")
    ];
    expect(footerControls.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      for (const control of footerControls) control.click();
    });

    expect(onAcknowledge).toHaveBeenCalledTimes(0);
  });

  it("offers the acknowledgement and no Close control in consent mode", async () => {
    await render(<PrivacyPolicyModal open mode="consent" onClose={vi.fn()} />);
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;

    expect(textControls(dialog, "I have read it").length).toBe(1);
    expect(textControls(dialog, "Close").length).toBe(0);
  });
});

// S02-S33, the two type-level pins. `onAcknowledge` is OPTIONAL, so this assignment compiles:
const optionalAcknowledge: PrivacyPolicyModalProps = {
  open: true,
  mode: "read",
  onClose: () => {}
};

// ...and the type is CLOSED, so a fifth member does not. The `@ts-expect-error` itself becomes
// an error if the assignment ever starts compiling, which is what pins the closure.
const fifthMember: PrivacyPolicyModalProps = {
  open: true,
  mode: "read",
  onClose: () => {},
  // @ts-expect-error - the prop type is closed: exactly four members, no fifth
  downloadPdf: () => {}
};

void optionalAcknowledge;
void fifthMember;
