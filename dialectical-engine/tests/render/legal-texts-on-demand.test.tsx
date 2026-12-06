// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * A page carries the legal texts only when it shows them. Every page gets a summary of each document (its edition and
 * headings); the full text is fetched when a person opens it. These tests count the fetches of the English texts: each
 * fetch reads the text out of its module once, and the modules below count those reads.
 */
const fetched = vi.hoisted(() => ({ privacy: 0, terms: 0 }));
vi.mock("@/lib/privacyPolicy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../apps/ui/lib/privacyPolicy.js")>();
  return { get PRIVACY_POLICY() { fetched.privacy += 1; return actual.PRIVACY_POLICY; } };
});
vi.mock("@/lib/termsOfService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../apps/ui/lib/termsOfService.js")>();
  return { get TERMS_OF_SERVICE() { fetched.terms += 1; return actual.TERMS_OF_SERVICE; } };
});

import { LegalAcceptGate } from "../../apps/ui/components/billing/LegalAcceptGate.js";
import { LegalDocumentsProvider } from "../../apps/ui/components/consent/LegalDocumentsProvider.js";
import { PrivacyPolicyModal } from "../../apps/ui/components/consent/PrivacyPolicyModal.js";
import {
  forgetLegalDocuments,
  useLegalDocumentSummary
} from "../../apps/ui/components/consent/useLegalDocument.js";
import type { CatalogLocaleCode } from "../../apps/ui/lib/i18n/locales.js";
import { summarizeLegalDocument, type LegalDocumentSummary } from "../../apps/ui/lib/legal/summary.js";
import type { LegalDocument } from "../../apps/ui/lib/legalDocument.js";
import newDebateEnglish from "../../apps/ui/messages/en/newDebate.json" with { type: "json" };

const UI = resolve(import.meta.dirname, "../../apps/ui");

let root: Root | null = null;
let privacy: LegalDocument;
let terms: LegalDocument;
let privacySummary: LegalDocumentSummary;
let termsSummary: LegalDocumentSummary;

async function settle(): Promise<void> {
  await act(async () => { for (let round = 0; round < 5; round += 1) await Promise.resolve(); });
}

/** Waits, in act(), until a condition holds: a fetched text arrives after real module loading, not after a microtask. */
async function until(condition: () => boolean, what: string): Promise<void> {
  for (let round = 0; round < 200; round += 1) {
    if (condition()) return;
    await act(async () => { await new Promise((done) => setTimeout(done, 5)); });
  }
  throw new Error(`timed out waiting for ${what}`);
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].filter((node) => node.textContent === label);
  expect(found.length, `one button labelled ${label}`).toBe(1);
  return found[0]!;
}

async function render(node: React.ReactNode): Promise<void> {
  await act(async () => root!.render(node));
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The real texts, read here only to build the summaries a server render would serve; the counts start after.
  privacy = (await vi.importActual<typeof import("../../apps/ui/lib/privacyPolicy.js")>("../../apps/ui/lib/privacyPolicy.js")).PRIVACY_POLICY;
  terms = (await vi.importActual<typeof import("../../apps/ui/lib/termsOfService.js")>("../../apps/ui/lib/termsOfService.js")).TERMS_OF_SERVICE;
  privacySummary = summarizeLegalDocument(privacy);
  termsSummary = summarizeLegalDocument(terms);
  forgetLegalDocuments();
  fetched.privacy = 0;
  fetched.terms = 0;
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  forgetLegalDocuments();
  vi.unstubAllGlobals();
});

describe("what every page carries", () => {
  it("the layout hands the provider summaries, never a document's text", () => {
    const layout = readFileSync(resolve(UI, "app/layout.tsx"), "utf8");
    expect(layout).toMatch(/loadLegalDocument\(locale, "privacy"\)\.then\(summarizeLegalDocument\)/);
    expect(layout).toMatch(/loadLegalDocument\(locale, "terms"\)\.then\(summarizeLegalDocument\)/);
    expect(layout).toMatch(/<LegalDocumentsProvider locale=\{locale\} privacy=\{privacy\} terms=\{terms\}>/);
  });

  it("a summary holds the edition and the headings, and none of the text", () => {
    for (const [document, summary] of [[privacy, privacySummary], [terms, termsSummary]] as const) {
      expect(Object.keys(summary).sort()).toEqual(["key", "sections", "sha256", "version"]);
      expect(summary).toMatchObject({ key: document.key, version: document.version, sha256: document.sha256 });
      expect(summary.sections).toEqual(document.sections.map(({ no, title }) => ({ no, title })));
      const served = JSON.stringify(summary);
      // The first paragraph of the text is not in it, and the whole summary is small.
      const firstParagraph = document.sections[0]!.blocks.find((block) => block.kind === "p")!;
      expect(served).not.toContain((firstParagraph as { text: string }).text.slice(0, 60));
      expect(served.length).toBeLessThan(4000);
    }
  });

  it("no module every page loads imports a full text", () => {
    for (const path of ["components/consent/useLegalDocument.ts", "components/consent/LegalDocumentsProvider.tsx", "lib/legal/summary.ts"]) {
      const source = readFileSync(resolve(UI, path), "utf8");
      expect(source, path).not.toMatch(/^import .*(privacyPolicy|termsOfService)/m);
    }
  });
});

function FactsProbe({ override }: Readonly<{ override?: CatalogLocaleCode }>) {
  const facts = useLegalDocumentSummary("terms", override);
  return <p data-sha={facts.summary?.sha256 ?? ""} data-stale={String(facts.stale)} />;
}

describe("a page that needs only facts about a document", () => {
  it("renders from the served summary and fetches no text", async () => {
    await render(
      <LegalDocumentsProvider locale="en" privacy={privacySummary} terms={termsSummary}>
        <FactsProbe />
      </LegalDocumentsProvider>
    );
    await settle();
    expect(document.querySelector("p")!.getAttribute("data-sha")).toBe(terms.sha256);
    expect(document.querySelector("p")!.getAttribute("data-stale")).toBe("false");
    expect(fetched).toEqual({ privacy: 0, terms: 0 });
  });

  it("the accept screen shows and waits with no text fetched until a document is opened", async () => {
    const client = {
      getLegalStatus: vi.fn().mockResolvedValue({ must_accept: [{ kind: "TERMS", version: terms.version, sha256: terms.sha256 }] }),
      acceptLegal: vi.fn(),
      logout: vi.fn()
    };
    await render(
      <LegalDocumentsProvider locale="en" privacy={privacySummary} terms={termsSummary}>
        <LegalAcceptGate catalog={newDebateEnglish} client={client}><p>inside</p></LegalAcceptGate>
      </LegalDocumentsProvider>
    );
    await settle();
    expect(button("Accept and continue").disabled).toBe(true);
    expect(fetched).toEqual({ privacy: 0, terms: 0 });
  });
});

describe("opening a document", () => {
  it("fetches its text, says it is loading, then shows the text", async () => {
    await render(
      <LegalDocumentsProvider locale="en" privacy={privacySummary} terms={termsSummary}>
        <PrivacyPolicyModal open mode="read" onClose={vi.fn()} />
      </LegalDocumentsProvider>
    );
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-busy")).toBe("true");
    const status = dialog.querySelectorAll('[role="status"]');
    expect(status.length).toBe(1);
    expect(status[0]!.classList.contains("sr")).toBe(true);
    expect(dialog.querySelector("svg.spin")).not.toBeNull();
    await until(() => document.body.textContent!.includes(privacy.sections[0]!.title), "the policy text");
    expect(document.querySelector('[role="dialog"]')!.getAttribute("aria-labelledby")).toBe(privacy.titleId);
    expect(document.body.textContent).toContain(privacy.title);
    expect(fetched).toEqual({ privacy: 1, terms: 0 });
  });

  it("says so when the text cannot be fetched, and tries again on request", async () => {
    await render(
      <LegalDocumentsProvider locale="en" privacy={privacySummary} terms={termsSummary}>
        <PrivacyPolicyModal open mode="read" locale={"xx" as CatalogLocaleCode} onClose={vi.fn()} />
      </LegalDocumentsProvider>
    );
    await until(() => document.querySelector('[role="dialog"] h2') !== null, "the failed state");
    expect(document.querySelector('[role="dialog"] h2')!.textContent).toBe("Something went wrong");
    expect(document.querySelector('[role="dialog"]')!.getAttribute("aria-busy")).toBe("false");
    const failedBefore = document.querySelector('[role="dialog"] h2');
    await act(async () => { button("Try again").click(); });
    // The retry fetched again (and failed again here): the failed view was replaced, not left standing.
    await until(() => document.querySelector('[role="dialog"] h2') !== null, "the failed state again");
    expect(document.querySelector('[role="dialog"] h2')).not.toBe(failedBefore);
  });
});

describe("a text that is not the edition the page names", () => {
  const owedTerms = () => ({ must_accept: [{ kind: "TERMS", version: terms.version, sha256: terms.sha256 }] });

  it("takes the stale path on the accept screen and sends nothing", async () => {
    const client = { getLegalStatus: vi.fn().mockResolvedValue(owedTerms()), acceptLegal: vi.fn(), logout: vi.fn() };
    const reloadPage = vi.fn();
    // The page was rendered before a release that changed the Terms: its summary names an older edition.
    const older = { ...termsSummary, sha256: "0".repeat(64) };
    await render(
      <LegalDocumentsProvider locale="en" privacy={privacySummary} terms={older}>
        <LegalAcceptGate catalog={newDebateEnglish} client={client} reloadPage={reloadPage}><p>inside</p></LegalAcceptGate>
      </LegalDocumentsProvider>
    );
    await settle();
    await act(async () => { button("Read the Terms of Service").click(); });
    await until(() => document.querySelector('[role="alert"]') !== null, "the stale notice");
    // The text was never offered for consent: the dialog is gone, nothing was marked read, and the way on is a reload.
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(newDebateEnglish["newDebate.legalGate.stale"]);
    expect(button("Accept and continue").disabled).toBe(true);
    await act(async () => { button(newDebateEnglish["newDebate.legalGate.reload"]).click(); });
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(client.acceptLegal).not.toHaveBeenCalled();
  });

  it("is still shown when only read, since nothing is accepted", async () => {
    const older = { ...privacySummary, version: "0.9" };
    await render(
      <LegalDocumentsProvider locale="en" privacy={older} terms={termsSummary}>
        <PrivacyPolicyModal open mode="read" onClose={vi.fn()} />
      </LegalDocumentsProvider>
    );
    await until(() => document.body.textContent!.includes(privacy.sections[0]!.title), "the policy text");
  });
});

describe("what an acceptance sends", () => {
  it("names the summary's edition, and only after the text shown matched it", async () => {
    const client = {
      getLegalStatus: vi.fn()
        .mockResolvedValueOnce({ must_accept: [
          { kind: "TERMS", version: terms.version, sha256: terms.sha256 },
          { kind: "PRIVACY", version: privacy.version, sha256: privacy.sha256 }
        ] })
        .mockResolvedValueOnce({ must_accept: [] }),
      acceptLegal: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn()
    };
    await render(
      <LegalDocumentsProvider locale="en" privacy={privacySummary} terms={termsSummary}>
        <LegalAcceptGate catalog={newDebateEnglish} client={client}><p>inside</p></LegalAcceptGate>
      </LegalDocumentsProvider>
    );
    await settle();
    for (const label of ["Read the Terms of Service", "Read the Privacy Policy"]) {
      expect(button("Accept and continue").disabled).toBe(true);
      await act(async () => { button(label).click(); });
      await until(() => document.querySelector(".lm-body") !== null, `${label}: the text`);
      await act(async () => { button("I have read it").click(); });
      await settle();
    }
    expect(fetched).toEqual({ privacy: 1, terms: 1 });
    await act(async () => { button("Accept and continue").click(); });
    await settle();
    expect(client.acceptLegal).toHaveBeenCalledWith({
      documents: [
        { kind: "TERMS", version: termsSummary.version, sha256: termsSummary.sha256 },
        { kind: "PRIVACY", version: privacySummary.version, sha256: privacySummary.sha256 }
      ],
      locale: "en"
    });
    expect(document.body.textContent).toContain("inside");
  });
});
