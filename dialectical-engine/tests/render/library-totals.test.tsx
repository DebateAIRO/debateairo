// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PublicDebateListSchema, type PublicDebateSummary, type RunTotals } from "@debateai/contract";
import { MemoryPublicationKeyStore, PublicationCipher, loadKek, type CryptoEnvelope } from "../../packages/crypto/src/index.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import type { PostgresPublicationRepository } from "@debateai/db";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => <a {...props}>{children}</a>
}));

import { PublicDebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import { LandingSample } from "../../apps/ui/components/landing/LandingSample.js";

/*
 * The totals line on the public lists' cards: the home page's public list and the landing's five most upvoted. Each row says the
 * line its page says under its question (V4Totals, lib/v4/runTotals.ts), from the totals the API's list read takes from the page it
 * reads anyway (PostgresPublicationApplication.list). The line names how many AIs took part, so the row's count of AI models goes; a
 * row without totals shows no line and keeps that count. Made-up ids and counts only.
 */
const MESSAGES = resolve(process.cwd(), "apps/ui/messages");
const catalog = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(MESSAGES, locale, `${namespace}.json`), "utf8")) as Record<string, string>;
/** The v4 words the home page hands the rows (app/page.tsx: LIST_CARD_KEYS, the v4.sure.* sentences and the v4.totals.* words). */
const cardWords = (locale: string): Record<string, string> => Object.fromEntries(Object.entries(catalog(locale, "v4")).filter(([key]) =>
  ["v4.phone.openMap", "v4.publicMark.seePage", "v4.wait.leave", "v4.panel.confidence"].includes(key) || key.startsWith("v4.sure.")
  || key.startsWith("v4.totals.")));

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const DIGS_ONLY: RunTotals = { ais: 4, calls: 58, searches: 3, pages: 7, digs: 1, first_searches: 0 };

function page(publicationRef: string, question: string, totals?: RunTotals) {
  return {
    public_ref: publicationRef, author_pseudonym: "Calm Otter", question, published_at: "2026-10-24T08:00:00.000Z",
    answer: {
      terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate",
      summary_segments: [{ text: "A made-up answer." }], badges: [], residual_objections: [], reversal_point: "Made-up evidence",
      as_of: "2026-10-24T08:00:00.000Z"
    },
    ...(totals === undefined ? {} : { calls: { paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 5, retries: 0 }] }], totals } })
  };
}

/** The API's own list read over stored pages: the application reads each page as its public route does, then the list's row. */
async function apiList(pages: readonly ReturnType<typeof page>[]): Promise<readonly PublicDebateSummary[]> {
  const cipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xd3))));
  const stored = new Map<string, Readonly<{ publicationRef: string; runId: string; contentCiphertext: CryptoEnvelope; createdAt: Date }>>();
  for (const one of pages) {
    const prepared = await cipher.create(one.public_ref, RUN_ID);
    try {
      stored.set(one.public_ref, { publicationRef: one.public_ref, runId: RUN_ID, contentCiphertext: prepared.encrypt(one), createdAt: new Date(one.published_at) });
    } finally {
      prepared.close();
    }
  }
  const repository = {
    withContentLease: async <T,>(_ref: string, use: () => Promise<T>) => use(),
    readPublic: async (ref: string) => {
      const one = stored.get(ref);
      return one === undefined ? null : { ...one, authorPseudonym: "Calm Otter" };
    },
    listPublicRefs: async () => ({ refs: [...stored.keys()], total: stored.size, upvotes: {} }),
    revalidatePublic: async () => true
  } as unknown as PostgresPublicationRepository;
  const application = new PostgresPublicationApplication(repository, cipher, () => new Date(), repository, undefined, undefined, null);
  return PublicDebateListSchema.parse(await application.list(50, 0)).items;
}

const flat = (node: Element | null): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();

function library(rows: readonly PublicDebateSummary[], locale = "en"): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <PublicDebatesBuffer debates={rows} catalog={{ ...catalog(locale, "home"), ...catalog(locale, "chrome") }}
      timeCatalog={catalog(locale, "time")} locale={locale} cardWords={cardWords(locale)} />
  );
  return host;
}

describe("the public list's cards say their page's totals line", () => {
  const WITH = "aaaaaaaa-0000-4000-8000-000000000001";
  const WITHOUT = "aaaaaaaa-0000-4000-8000-000000000002";

  it("from the API's list read to the card: the page's own line, the digs counted in, under the quiet line", async () => {
    const rows = await apiList([page(WITH, "Should cities make buses free?", DIGS_ONLY), page(WITHOUT, "Should schools start later?")]);
    expect(rows.find((row) => row.public_ref === WITH)?.totals).toEqual(DIGS_ONLY);
    const host = library(rows);
    const card = host.querySelector(`a[href="/public/debate/${WITH}"]`)!.closest("article")!;
    const line = card.querySelector("[data-v4-totals]");
    expect(flat(line)).toBe("What went into this answer: 4 AIs, each from a different company · 58 AI calls · "
      + "first debate not checked on the web · 3 web searches in digs · 7 pages read · including its dig");
    expect(line!.closest(".lb-title")).not.toBeNull();
    expect(flat(card)).not.toMatch(/AI models?\b/u);
  });

  it("shows no line on a row without totals, and keeps that row's count of AI models", () => {
    const row: PublicDebateSummary = { public_ref: WITHOUT, author_pseudonym: "Calm Otter", question: "Should schools start later?",
      published_at: "2026-10-24T08:00:00.000Z", models: ["one", "two", "three"], verdict: "SUPPORTED", confidence_band: "moderate" };
    const host = library([row]);
    expect(host.querySelector("[data-v4-totals]")).toBeNull();
    expect(flat(host.querySelector(".lb-meta"))).toContain("3 AI models");
    // With totals, the line says how many AIs, and the count of models goes.
    const totaled = library([{ ...row, totals: { ais: 3, calls: 25, searches: 0, pages: 0, digs: 0 } }]);
    expect(flat(totaled.querySelector("[data-v4-totals]"))).toBe("What went into this answer: 3 AIs, each from a different company · 25 AI calls · not checked on the web");
    expect(flat(totaled.querySelector(".lb-meta"))).not.toContain("AI models");
  });

  it("wraps only between parts: each part is a box of its own that keeps the dot after it, and the line takes the card's width", () => {
    const host = library([{ public_ref: WITH, author_pseudonym: "Calm Otter", question: "Should cities make buses free?",
      published_at: "2026-10-24T08:00:00.000Z", verdict: "SUPPORTED", confidence_band: "moderate", totals: DIGS_ONLY }]);
    const parts = [...host.querySelectorAll("[data-v4-totals] .m4TotalsPart")].map((part) => part.textContent);
    expect(parts).toEqual(["4 AIs, each from a different company ·", "58 AI calls ·", "first debate not checked on the web ·",
      "3 web searches in digs ·", "7 pages read ·", "including its dig"]);
    // No part starts with a dot, so a dot never starts a line.
    expect(parts.every((part) => !part!.startsWith("·"))).toBe(true);
    const sheet = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
    // A part is kept whole by being one inline box; the line is not balanced into a narrow column, and on a card it takes the card's width.
    expect(sheet("apps/ui/app/design/screens/12-map.css")).toMatch(/\.m4TotalsPart\{display:inline-block;max-width:100%\}/u);
    expect(sheet("apps/ui/app/design/screens/12-map.css")).not.toMatch(/\.m4Totals\{[^}]*text-wrap:balance/u);
    expect(sheet("apps/ui/app/design/screens/20-lists-report.css")).toMatch(/\.lb-totals\{align-self:stretch;/u);
  });

  it("says the line in Romanian", () => {
    const host = library([{ public_ref: WITH, author_pseudonym: "Calm Otter", question: "Ar trebui autobuzele să fie gratuite?",
      published_at: "2026-10-24T08:00:00.000Z", verdict: "SUPPORTED", confidence_band: "moderate", totals: DIGS_ONLY }], "ro");
    expect(flat(host.querySelector("[data-v4-totals]"))).toBe("Ce a stat la baza acestui răspuns: 4 modele IA, fiecare de la altă companie · "
      + "58 de apeluri către modelele IA · prima dezbatere fără verificare pe web · 3 căutări pe web în aprofundări · 7 pagini citite · "
      + "inclusiv aprofundarea sa");
  });
});

describe("the landing's five most upvoted say their page's totals line", () => {
  it("under each debate that carries totals, and nothing under one that does not", async () => {
    const refs = Array.from({ length: 5 }, (_, at) => `bbbbbbbb-0000-4000-8000-00000000000${String(at + 1)}`);
    const rows = await apiList(refs.map((ref, at) => page(ref, `Made-up question ${String(at + 1)}?`, at === 4 ? undefined : DIGS_ONLY)));
    const top = rows.map((row, at) => ({ ...row, vote_count: 10 - at }));
    const words = { ...catalog("en", "home"), ...cardWords("en") };
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<LandingSample catalog={words} locale="en" top={top} />);
    const items = [...host.querySelectorAll(".topItem")];
    expect(items).toHaveLength(5);
    const lines = items.map((item) => item.querySelector("[data-v4-totals]"));
    expect(lines.filter((line) => line !== null)).toHaveLength(4);
    expect(flat(lines[0]!)).toContain("first debate not checked on the web · 3 web searches in digs");
    const lastRef = rows.at(-1)!.public_ref;
    expect(host.querySelector(`a[href="/public/debate/${lastRef}"]`)!.closest(".topItem")!.querySelector("[data-v4-totals]")).toBeNull();
  });
});
