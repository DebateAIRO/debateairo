import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PREVIEW_MODEL_ROWS, PROVIDER_COMPANY_HOSTS } from "@debateai/providers";
import en from "../../apps/ui/messages/en/legal.json";
import ro from "../../apps/ui/messages/ro/legal.json";
import { LegalProvidersBody } from "../../apps/ui/components/legal/LegalBodies.js";
import {
  AI_JOBS,
  AMAZON_BEDROCK_PROVIDER,
  ANTHROPIC_PREVIEW_PROVIDER,
  DEEPINFRA_PROVIDER,
  GOOGLE_PREVIEW_PROVIDER,
  MODEL_PROVIDERS,
  NANOGPT_PROVIDER,
  OPENAI_PROVIDER,
  PERPLEXITY_PROVIDER,
  PROVIDER_KINDS,
  legalRegister,
  providerRegister,
  type ProviderRegisterEntry
} from "../../apps/ui/lib/legal/pages.js";

/**
 * Side-by-side spec §13, addition D24 (owner's answer to Q-L6, 2026-10-22: "I would list only the providers, not
 * necessarely the models used [...] these need to be done automatically, so if we add a new provider, the page would
 * also list that"). The Model providers page is built from the AI companies the API says the site may send text to
 * (`GET /v1/public/ai-providers`, read by `readAiProviderCompanies`), not from a build flag: each reviewed company it
 * names gets its checked row (Anthropic, then DeepInfra), an unknown host an unchecked row headed by its host name
 * (ruling R20); no answer lists the whole reviewed catalogue. No row names a
 * model, in any of the 35 languages, and the hosted cloud rows (OpenAI, xAI, Google, the own-servers Qwen) never show.
 *
 * DeepInfra's and Perplexity's rows carry the facts their published terms give. No model DeepInfra forwards to a partner
 * company is seated any more (its preview row's `partnerServed` mark), so the Register has no row for such a company.
 */
const MODEL_NAMES = ["GLM-5.3-Flash", "DeepSeek-V4.1-Flash", "MiMo-V2.6-Pro", "Qwen3.8-Flash", "Claude Haiku 5.5", "Gemini"] as const;
/** The labels every AI provider's row shows, in order: the Privacy Policy §5 facts without the jobs, which stand once above the list. */
const FACT_LABEL_KEYS = [
  "legal.providers.colEntity",
  "legal.providers.colCountry",
  "legal.providers.colLocation",
  "legal.providers.colRetention",
  "legal.providers.colZeroRetention",
  "legal.providers.colTraining",
  "legal.providers.colBasis",
  "legal.providers.colContact",
  "legal.providers.colChecked"
] as const;
/** The web search provider's row also says what it receives, and why. */
const SEARCH_LABEL_KEYS = [...FACT_LABEL_KEYS.slice(0, 2), "legal.providers.colPurpose", ...FACT_LABEL_KEYS.slice(2)] as const;
const NEW_KEYS = [
  "legal.providers.ireland",
  "legal.providers.locationAnthropic",
  "legal.providers.locationGoogle",
  "legal.providers.retentionAnthropic",
  "legal.providers.retentionGoogle",
  "legal.providers.sccBasis",
  "legal.providers.locationDeepInfra",
  "legal.providers.retentionDeepInfra",
  "legal.providers.locationPerplexity",
  "legal.providers.retentionPerplexity"
] as const;
const ACME = "host:api.acme.example";

/** Text as React's static renderer escapes it. */
const escaped = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const keysOf = (entries: readonly ProviderRegisterEntry[]) => entries.map((entry) => entry.key);
const messages = resolve(process.cwd(), "apps/ui/messages");
const locales = readdirSync(messages);
const catalogOf = (locale: string) =>
  JSON.parse(readFileSync(resolve(messages, locale, "legal.json"), "utf8")) as Record<string, string>;

/** Every company list the page can be built from, and the rows each gives. */
const CASES: ReadonlyArray<readonly [label: string, companies: readonly string[] | null, keys: readonly string[]]> = [
  ["anthropic + deepinfra", ["anthropic", "deepinfra"], ["claude", "deepinfra", "perplexity"]],
  ["the answer's order does not matter", ["deepinfra", "anthropic"], ["claude", "deepinfra", "perplexity"]],
  ["deepinfra alone (the GLM-only set)", ["deepinfra"], ["deepinfra", "perplexity"]],
  ["anthropic alone", ["anthropic"], ["claude", "perplexity"]],
  // No answer lists every reviewed company but Amazon and NanoGPT, which the site uses for none of its models: Amazon
  // refuses OpenAI's models for our account, and the site calls GPT-6 Luna at OpenAI itself instead of through NanoGPT.
  ["no answer", null, ["claude", "deepinfra", "openai", "perplexity"]],
  ["an empty answer", [], ["claude", "deepinfra", "openai", "perplexity"]],
  // Named by the API, Amazon still gets its checked row, after DeepInfra's, whatever the answer's order.
  ["amazon + anthropic + deepinfra", ["amazon", "anthropic", "deepinfra"], ["claude", "deepinfra", "amazon", "perplexity"]],
  ["deepinfra + amazon", ["deepinfra", "amazon"], ["deepinfra", "amazon", "perplexity"]],
  // NanoGPT serves the same model under its own id: its row comes after Amazon's, whatever the answer's order.
  ["nanogpt + amazon + anthropic + deepinfra", ["nanogpt", "amazon", "anthropic", "deepinfra"], ["claude", "deepinfra", "amazon", "nanogpt", "perplexity"]],
  ["deepinfra + nanogpt", ["nanogpt", "deepinfra"], ["deepinfra", "nanogpt", "perplexity"]],
  // OpenAI's own row comes after NanoGPT's, whatever the answer's order.
  ["openai + nanogpt + anthropic + deepinfra", ["openai", "nanogpt", "anthropic", "deepinfra"], ["claude", "deepinfra", "nanogpt", "openai", "perplexity"]],
  ["deepinfra + openai", ["openai", "deepinfra"], ["deepinfra", "openai", "perplexity"]],
  ["deepinfra + an unknown host", ["deepinfra", ACME], ["deepinfra", ACME, "perplexity"]],
  ["perplexity named by the API is still listed once", ["deepinfra", "perplexity"], ["deepinfra", "perplexity"]]
];

describe("the rows are the companies the API answers (addition D24)", () => {
  for (const [label, companies, keys] of CASES) {
    it(`${label} → ${keys.join(", ")}`, () => {
      const entries = providerRegister(companies);
      expect(keysOf(entries)).toEqual(keys);
      expect(Object.isFrozen(entries)).toBe(true);
      // The support chat's model has no row of its own: its company is an AI provider like the others.
      expect(keysOf(entries)).not.toContain("support");
      if (keys.includes("claude")) expect(entries.find((entry) => entry.key === "claude")).toBe(ANTHROPIC_PREVIEW_PROVIDER);
      if (keys.includes("deepinfra")) expect(entries.find((entry) => entry.key === "deepinfra")).toBe(DEEPINFRA_PROVIDER);
      // No row for a partner of DeepInfra: no model DeepInfra forwards to one is seated.
      expect(keys.filter((key) => key.includes("partner"))).toEqual([]);
    });
  }

  it("unknown hosts come after the reviewed rows, sorted, once each", () => {
    expect(keysOf(providerRegister(["host:b.example", "deepinfra", "host:a.example", "host:b.example", "anthropic"])))
      .toEqual(["claude", "deepinfra", "host:a.example", "host:b.example", "perplexity"]);
  });

  it("the no-answer list leaves out exactly the companies whose every reviewed model is not served to us", () => {
    // The website's own copy (pages.ts COMPANIES_NOT_SERVING_US) of the providers' row mark (notServedToUs).
    const serving = new Set(PREVIEW_MODEL_ROWS.filter((row) => row.notServedToUs !== true)
      .map((row) => PROVIDER_COMPANY_HOSTS[new URL(row.baseUrl).hostname]));
    const fallback = providerRegister(null);
    for (const company of new Set(Object.values(PROVIDER_COMPANY_HOSTS))) {
      expect(fallback.includes(providerRegister([company])[0]!), company).toBe(serving.has(company));
    }
    expect([...serving].sort()).toEqual(["anthropic", "deepinfra", "openai"]);
    expect(fallback).not.toContain(AMAZON_BEDROCK_PROVIDER);
    expect(fallback).not.toContain(NANOGPT_PROVIDER);
    expect(providerRegister(["nanogpt"])[0]).toBe(NANOGPT_PROVIDER);
    expect(providerRegister(["amazon"])[0]).toBe(AMAZON_BEDROCK_PROVIDER);
  });

  it("every company the API's host table can name is a reviewed row, never an unchecked one", () => {
    for (const company of new Set(Object.values(PROVIDER_COMPANY_HOSTS))) {
      const [row] = providerRegister([company]);
      expect(row?.key, company).not.toMatch(/^host:/u);
      expect(row?.checkedOn, company).not.toBeNull();
    }
  });

  it("an unknown host is an unchecked row headed by its host name: every fact to confirm, never checked (ruling R20)", () => {
    const row = providerRegister(["deepinfra", ACME]).find((entry) => entry.key === ACME);
    expect(row).toMatchObject({
      provider: "api.acme.example",
      kind: "ai",
      entity: "[…]",
      homeCountryKey: "legal.providers.unconfirmed",
      locationKey: "legal.providers.unconfirmed",
      retentionKey: "legal.providers.unconfirmed",
      zeroRetention: "unconfirmed",
      training: "unconfirmed",
      // Ruling R35 (final fix wave F5): never a US transfer basis for a company nobody has checked.
      basisKey: "legal.providers.unconfirmed",
      contact: "[…]",
      checkedOn: null
    });
    for (const catalog of [en, ro]) {
      const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale="en" entries={providerRegister(["deepinfra", ACME])} />);
      const section = html.slice(html.indexOf(`id="legal-provider-${ACME}"`), html.indexOf('id="legal-provider-perplexity"'));
      expect(section).toContain(">api.acme.example</span></h3>");
      expect(section).toContain(escaped(catalog["legal.providers.notChecked"]));
      // Every fact cell is bracketed: "[…]", "[to confirm]", the bracketed basis, "[not checked yet]".
      const cells = [...section.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gu)].map((match) => match[1]!);
      expect(cells).toHaveLength(FACT_LABEL_KEYS.length);
      for (const [index, cell] of cells.entries()) {
        expect(cell, FACT_LABEL_KEYS[index]).toContain("[");
      }
      // Ruling R35: the basis cell reads "[to confirm]", not the bracketed EU–US wording.
      const basis = cells[FACT_LABEL_KEYS.indexOf("legal.providers.colBasis")];
      expect(basis).toBe(escaped(catalog["legal.providers.unconfirmed"]));
      expect(section).not.toContain(escaped(catalog["legal.providers.usBasis"]));
    }
  });

  it("LegalProvidersBody renders exactly the entries it is given, in order", () => {
    for (const entries of [[PERPLEXITY_PROVIDER], [DEEPINFRA_PROVIDER, PERPLEXITY_PROVIDER], [DEEPINFRA_PROVIDER, ANTHROPIC_PREVIEW_PROVIDER], []]) {
      const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={en} locale="en" entries={entries} />);
      expect([...html.matchAll(/data-provider="([^"]+)"/gu)].map((match) => match[1])).toEqual(keysOf(entries));
      // The intro is set as the design's paragraphs: each one, whole, in the order the catalogue gives them.
      expect(html).toContain(en["legal.providers.intro"]!.split("\n\n").map((paragraph) => `<p>${escaped(paragraph)}</p>`).join(""));
    }
  });

  it("the intro promises an automatic, current list, not advance notice (owner 2026-10-23, supersedes ruling R21)", () => {
    const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={en} locale="en" entries={[DEEPINFRA_PROVIDER, PERPLEXITY_PROVIDER]} />);
    expect(html).toContain("This list is kept up to date automatically. It always shows the companies we may send your text to.");
    expect(html).not.toContain("We tell you before a new provider receives any data.");
  });
});

describe("no row names a model, in any of the 35 languages (owner 2026-10-22: providers, not models)", () => {
  it("has 35 locales", () => expect(locales).toHaveLength(35));
  for (const locale of locales) {
    it(`${locale}: every case shows only the company facts, no model and no models line`, () => {
      const catalog = catalogOf(locale);
      for (const [label, companies, keys] of CASES) {
        const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale="en" entries={providerRegister(companies)} />);
        for (const name of MODEL_NAMES) expect(html, `${locale} ${label} ${name}`).not.toContain(name);
        // Each AI provider's labels are exactly the nine fact labels: no models line and no job.
        const labels = [...html.slice(0, html.indexOf('id="legal-provider-changes"')).matchAll(/<th scope="row"[^>]*>([\s\S]*?)<\/th>/gu)].map((match) => match[1]);
        expect(labels, `${locale} ${label}`).toEqual(keys.flatMap((row) => (row === "perplexity" ? SEARCH_LABEL_KEYS : FACT_LABEL_KEYS).map((key) => escaped(catalog[key] ?? "missing"))));
        expect(html.match(/class="lg-prov"/gu)?.length ?? 0, `${locale} ${label}`).toBe(keys.length);
      }
    });
  }
  it("English has no Models label at all", () => {
    for (const [, companies] of CASES) {
      expect(renderToStaticMarkup(<LegalProvidersBody legalCatalog={en} locale="en" entries={providerRegister(companies)} />)).not.toMatch(/>Models</u);
    }
  });
});

describe("the hosted site's cloud rows never show (owner, 10 October 2026; addition D24)", () => {
  for (const [label, companies] of CASES) {
    it(`no OpenAI, xAI, hosted Google or own-servers Qwen row: ${label}`, () => {
      const entries = providerRegister(companies);
      for (const key of ["gpt", "gemini", "grok", "qwen"]) expect(keysOf(entries), key).not.toContain(key);
      for (const hosted of MODEL_PROVIDERS) expect(entries).not.toContain(hosted);
      for (const catalog of [en, ro]) {
        // OpenAI's own reviewed row (key `openai`, the company the site calls GPT-6 Luna at) names OpenAI by right; the hosted
        // cloud row it is not (key `gpt`) never shows.
        const rendered = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale="en" entries={entries.filter((entry) => entry !== OPENAI_PROVIDER)} />);
        // The dated list of changes names every company the list started with.
        const html = rendered.slice(0, rendered.indexOf('id="legal-provider-changes"'));
        for (const key of ["gpt", "gemini", "grok", "qwen"]) expect(html, key).not.toContain(`id="legal-provider-${key}"`);
        for (const company of ["OpenAI", "OpenAI Ireland Limited", "X.AI LLC", "xAI", "Google"]) expect(html, company).not.toContain(company);
        expect(html).not.toContain(escaped(catalog["legal.providers.ownServers"]));
        expect(html).not.toContain(escaped(catalog["legal.providers.ownLocation"]));
        expect(html).not.toContain(escaped(catalog["legal.providers.retentionGoogle"]));
        expect(html).not.toContain("legal-notices@google.com");
      }
    });
  }

  it("the reviewed Anthropic row keeps its checked facts in every language", () => {
    // S17 re-pin: the row's checked facts themselves (they were pinned before addition D24 removed the build flag), so
    // they cannot drift unnoticed. Addition D24: no models line, so `models` is not one of them.
    expect(ANTHROPIC_PREVIEW_PROVIDER).toMatchObject({
      key: "claude",
      provider: "Anthropic",
      entity: "Anthropic Ireland, Limited",
      homeCountryKey: "legal.providers.ireland",
      locationKey: "legal.providers.locationAnthropic",
      retentionKey: "legal.providers.retentionAnthropic",
      zeroRetention: "no",
      training: "no",
      basisKey: "legal.providers.sccBasis",
      contact: "privacy@anthropic.com",
      checkedOn: "2026-10-10"
    });
    for (const locale of ["en", "ro", "ja", "ko", "zh", "ga"]) {
      const catalog = catalogOf(locale);
      const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale="en" entries={providerRegister(["anthropic", "deepinfra"])} />);
      expect(html.match(/id="legal-provider-deepinfra"/g), locale).toHaveLength(1);
      expect(html.match(/id="legal-provider-claude"/g), locale).toHaveLength(1);
      // The Anthropic row's own section (it comes before DeepInfra's).
      const section = html.slice(html.indexOf('id="legal-provider-claude"'), html.indexOf('id="legal-provider-deepinfra"'));
      expect(section.length, locale).toBeGreaterThan(0);
      expect(section, locale).toContain("Anthropic Ireland, Limited");
      expect(section, locale).toContain('href="mailto:privacy@anthropic.com"');
      for (const key of ["legal.providers.ireland", "legal.providers.locationAnthropic", "legal.providers.retentionAnthropic", "legal.providers.sccBasis"]) {
        expect(section, `${locale} ${key}`).toContain(escaped(catalog[key] ?? "missing"));
      }
    }
  });

  it("the kept-for-later Google row keeps its checked facts, and no company the API answers shows it", () => {
    // S17 re-pin: these facts were pinned while a build flag could show the row; addition D24 maps no company to it, so
    // it shows nowhere today (checked above), but its reviewed facts stay as they were checked on 10 October 2026.
    expect(GOOGLE_PREVIEW_PROVIDER).toMatchObject({
      key: "gemini",
      provider: "Google",
      entity: "Google Cloud EMEA Limited",
      homeCountryKey: "legal.providers.ireland",
      locationKey: "legal.providers.locationGoogle",
      retentionKey: "legal.providers.retentionGoogle",
      zeroRetention: "no",
      training: "no",
      // The EU–US Data Privacy Framework listing could not be read: the basis stays bracketed.
      basisKey: "legal.providers.usBasis",
      contact: "legal-notices@google.com",
      checkedOn: "2026-10-10"
    });
    for (const company of [...new Set(Object.values(PROVIDER_COMPANY_HOSTS)), "google", "gemini"]) {
      expect(providerRegister([company]), company).not.toContain(GOOGLE_PREVIEW_PROVIDER);
    }
  });
});

/**
 * Addition D24 item 3: the page's server-side reader. One ask at most a minute, 2 s each; a refusal, a malformed or
 * empty body or a slow API keeps the last good answer, else null (the whole reviewed catalogue). Never throws.
 */
describe("readAiProviderCompanies (addition D24 item 3)", () => {
  const BASE = "http://api.test.invalid";
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  /** A fresh reader (its memory is per module) over a stubbed fetch. */
  async function reader(fetchImplementation: typeof fetch) {
    vi.stubEnv("DIALECTICAL_API_BASE", BASE);
    vi.stubGlobal("fetch", vi.fn(fetchImplementation));
    vi.resetModules();
    const { readAiProviderCompanies } = await import("../../apps/ui/lib/legal/providerCompanies.js");
    return { read: readAiProviderCompanies, fetch: globalThis.fetch as unknown as ReturnType<typeof vi.fn> };
  }
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("returns a good answer, asks the public route, and keeps it for the next 60 s", async () => {
    vi.useFakeTimers({ now: new Date("2026-10-22T10:00:00.000Z") });
    const { read, fetch } = await reader(async () => json({ companies: ["anthropic", "deepinfra"] }));
    expect(await read()).toEqual(["anthropic", "deepinfra"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]?.[0])).toBe(`${BASE}/v1/public/ai-providers`);
    fetch.mockImplementation(async () => { throw new Error("down"); });
    vi.advanceTimersByTime(59_000);
    // Within 60 s a failing API is not even asked: the cached answer stands.
    expect(await read()).toEqual(["anthropic", "deepinfra"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    // After 60 s it asks again; the failure keeps the last good answer.
    vi.advanceTimersByTime(2_000);
    expect(await read()).toEqual(["anthropic", "deepinfra"]);
    expect(fetch).toHaveBeenCalledTimes(2);
    // A later good answer replaces it.
    fetch.mockImplementation(async () => json({ companies: ["deepinfra", ACME] }));
    vi.advanceTimersByTime(61_000);
    expect(await read()).toEqual(["deepinfra", ACME]);
  });

  it("a slow API (over 2 s) gives null with nothing cached, and the cached answer once there is one", async () => {
    vi.useFakeTimers({ now: new Date("2026-10-22T10:00:00.000Z") });
    const never = (_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    });
    const { read, fetch } = await reader(never as typeof globalThis.fetch);
    const first = read();
    await vi.advanceTimersByTimeAsync(2_001);
    expect(await first).toBeNull();
    // The abort reached the request.
    expect((fetch.mock.calls[0]?.[1] as RequestInit | undefined)?.signal?.aborted).toBe(true);
    fetch.mockImplementation(async () => json({ companies: ["deepinfra"] }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await read()).toEqual(["deepinfra"]);
    fetch.mockImplementation(never as typeof globalThis.fetch);
    await vi.advanceTimersByTimeAsync(60_000);
    const slow = read();
    await vi.advanceTimersByTimeAsync(2_001);
    expect(await slow).toEqual(["deepinfra"]);
  });

  for (const [label, answer] of [
    ["a 404", () => json({ error: "NOT_FOUND", message: "NOT_FOUND" }, 404)],
    ["a 429", () => json({ error: "ADMISSION_RATE_LIMITED", message: "ADMISSION_RATE_LIMITED" }, 429)],
    ["a malformed body", () => new Response("not json", { status: 200 })],
    ["an extra member", () => json({ companies: ["deepinfra"], models: ["zai-org/GLM-5.3-Flash"] })],
    ["an empty list", () => json({ companies: [] })],
    ["a network failure", () => { throw new TypeError("fetch failed"); }]
  ] as const) {
    it(`${label} gives null with nothing cached and the cached answer once there is one; it never throws`, async () => {
      vi.useFakeTimers({ now: new Date("2026-10-22T10:00:00.000Z") });
      const { read, fetch } = await reader(async () => answer());
      await expect(read()).resolves.toBeNull();
      fetch.mockImplementation(async () => json({ companies: ["anthropic"] }));
      vi.advanceTimersByTime(60_000);
      expect(await read()).toEqual(["anthropic"]);
      fetch.mockImplementation(async () => answer());
      vi.advanceTimersByTime(60_000);
      await expect(read()).resolves.toEqual(["anthropic"]);
    });
  }

  it("with no API base configured it gives null rather than throwing", async () => {
    vi.stubEnv("DIALECTICAL_API_BASE", "");
    vi.resetModules();
    const { readAiProviderCompanies } = await import("../../apps/ui/lib/legal/providerCompanies.js");
    await expect(readAiProviderCompanies()).resolves.toBeNull();
  });
});

describe("the Register words still exist in all 35 languages", () => {
  for (const locale of locales) {
    it(`${locale} has every checked-row key, filled and unbracketed`, () => {
      const catalog = catalogOf(locale);
      for (const key of NEW_KEYS) {
        expect(typeof catalog[key], `${locale} ${key}`).toBe("string");
        expect(catalog[key]?.trim(), `${locale} ${key}`).not.toBe("");
        expect(catalog[key], `${locale} ${key}`).not.toContain("[");
      }
      // The numbers are facts: 30 days, 7 years for safety-check results, 55 days at Google, 30 days after the service ends at Perplexity.
      // No language gives Perplexity's 30 days any more: its search terms let it keep search phrases, and the row says
      // that instead (English and Romanian first; every other language since it was translated again on 24 November 2026).
      expect(catalog["legal.providers.retentionPerplexity"], locale).not.toMatch(/\b30\b/u);
      expect(catalog["legal.providers.retentionDeepInfra"], locale).toContain("DeepInfra");
      // Every language says where DeepInfra processes and nothing about another company (all translated again on
      // 24 November 2026; the older line pointed to a partner's entry).
      expect(catalog["legal.providers.locationDeepInfra"], locale).not.toContain("DeepInfra");
      for (const key of ["legal.providers.locationPerplexity", "legal.providers.retentionPerplexity"]) expect(catalog[key], `${locale} ${key}`).toContain("Perplexity");
      expect(catalog["legal.providers.retentionAnthropic"], locale).toMatch(/30[^0-9][\s\S]*7[^0-9]|30[^0-9][\s\S]*7$/);
      expect(catalog["legal.providers.retentionGoogle"], locale).toContain("55");
      if (locale !== "en") {
        // Facts other than the brand names are translated, not copied from English.
        expect(catalog["legal.providers.retentionGoogle"], locale).not.toBe(en["legal.providers.retentionGoogle"]);
        for (const key of NEW_KEYS.slice(-4)) expect(catalog[key], `${locale} ${key}`).not.toBe(en[key]);
      }
      // Addition D24: the models label is gone from every catalogue (nothing reads it any more).
      expect(Object.keys(catalog).filter((key) => key === "legal.providers.colModels"), locale).toEqual([]);
    });
  }
});

describe("Perplexity, the models' web search provider, is always listed (owner, 2026-10-27)", () => {
  it("is the last row of the AI Provider Register in every case, exactly once", () => {
    for (const [label, companies] of CASES) {
      const entries = providerRegister(companies);
      expect(entries.at(-1), label).toBe(PERPLEXITY_PROVIDER);
      expect(keysOf(entries).filter((key) => key === "perplexity"), label).toHaveLength(1);
    }
  });

  it("names the company and the search job, and says what its search terms allow, checked and dated", () => {
    // docs/legal/2026-11-17-provider-contract-facts.md: the Search Addendum lets Perplexity keep search questions and
    // results and use them to improve its products, and takes search out of the API Terms' zero-retention promise.
    // docs/legal/2026-11-16-deepinfra-perplexity-facts.md: where it processes, the transfer basis and the contact.
    expect(PERPLEXITY_PROVIDER).toMatchObject({
      provider: "Perplexity",
      entity: "Perplexity AI, Inc.",
      homeCountryKey: "legal.providers.unitedStates",
      kind: "search",
      locationKey: "legal.providers.locationPerplexity",
      retentionKey: "legal.providers.retentionPerplexity",
      zeroRetention: "no",
      training: "yes",
      basisKey: "legal.providers.sccBasis",
      contact: "legal-notices@perplexity.ai",
      checkedOn: "2026-11-17"
    });
    for (const catalog of [en, ro]) {
      const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale="en" entries={providerRegister(null)} />);
      const section = html.slice(html.indexOf('id="legal-provider-perplexity"'), html.indexOf('id="legal-provider-changes"'));
      expect(section).toContain(">Perplexity</span></h3>");
      expect(section).toContain(escaped(catalog["legal.providers.purpose.search"]));
      expect(section).toContain(escaped(catalog["legal.providers.retentionPerplexity"]));
      expect(section).toContain('href="mailto:legal-notices@perplexity.ai"');
      expect(section).toContain("2026-11-17");
      expect(section).not.toContain("[");
    }
  });
});

describe("the AI jobs stand once, in the box above the list, and beside no company", () => {
  const boxOf = (html: string) => html.slice(html.indexOf('class="lg-jobs"'), html.indexOf("data-provider-kind"));

  it("each AI job has one line, and each line is one job's", () => {
    expect(new Set(AI_JOBS).size).toBe(AI_JOBS.length);
    for (const locale of locales) {
      const catalog = catalogOf(locale);
      const lines = AI_JOBS.map((job) => catalog[`legal.providers.purpose.${job}`]);
      expect(lines.every((line) => (line ?? "").trim() !== ""), locale).toBe(true);
      expect(new Set(lines).size, locale).toBe(AI_JOBS.length);
    }
  });

  for (const [label, companies] of CASES) {
    it(`${label}: every job once on the page, in the box, in every language`, () => {
      for (const locale of locales) {
        const catalog = catalogOf(locale);
        const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale="en" entries={legalRegister(companies)} />);
        const box = boxOf(html);
        expect(box.match(/<li/gu), locale).toHaveLength(AI_JOBS.length);
        const rest = html.replace(box, "");
        for (const job of AI_JOBS) {
          const line = escaped(catalog[`legal.providers.purpose.${job}`]!);
          expect(box.split(`<li data-ai-job="${job}">${line}</li>`), `${locale} ${job}`).toHaveLength(2);
          expect(rest, `${locale} ${job}`).not.toContain(line);
        }
      }
    });
  }

  it("the entries carry no job, in the data either: only the web search and the payment provider have a job of their own", () => {
    for (const entry of [...MODEL_PROVIDERS, ...legalRegister(null), ...legalRegister(["amazon", "nanogpt", "openai", ACME])]) {
      expect(Object.keys(entry).filter((key) => /purpose|job/iu.test(key)), entry.key).toEqual([]);
      expect(entry.kind, entry.key).toBe(entry.key === "perplexity" ? "search" : entry.key === "netopia" ? "payments" : "ai");
    }
  });

  it("each kind of company stands under its title, in one order, and a kind with no company has no title", () => {
    for (const catalog of [en, ro]) {
      const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale="en" entries={legalRegister(null)} />);
      expect([...html.matchAll(/data-provider-kind="([^"]+)"/gu)].map((match) => match[1])).toEqual([...PROVIDER_KINDS]);
      const [ai, search, payments] = html.split("data-provider-kind=").slice(1);
      const rows = (part: string | undefined) => [...(part ?? "").matchAll(/data-provider="([^"]+)"/gu)].map((match) => match[1]);
      expect([rows(ai), rows(search), rows(payments)]).toEqual([["claude", "deepinfra", "openai"], ["perplexity"], ["netopia"]]);
      for (const [part, key] of [[ai, "legal.providers.groupAi"], [search, "legal.providers.groupSearch"], [payments, "legal.providers.groupPayments"]] as const) {
        expect(part!.slice(0, part!.indexOf("</h2>")), key).toContain(escaped(catalog[key]));
      }
      expect(renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalog} locale="en" entries={[PERPLEXITY_PROVIDER]} />).match(/data-provider-kind/gu)).toHaveLength(1);
    }
  });
});

describe("a company is named in its own entry only, and in the dated list of changes", () => {
  // The entries the page draws. NanoGPT's and Amazon's are left out: the site asks neither (COMPANIES_NOT_SERVING_US), so nobody sees theirs.
  const COMPANIES = legalRegister(null);

  it.each(locales)("%s: the words around the entries name none, and no entry names another company or a model", (locale) => {
    const html = renderToStaticMarkup(<LegalProvidersBody legalCatalog={catalogOf(locale)} locale="en" entries={COMPANIES} />);
    const page = html.slice(0, html.indexOf('class="lg-changes"'));
    const sections = page.split('class="lg-prov"');
    expect(sections).toHaveLength(COMPANIES.length + 1);
    const around = [sections[0]!, ...[...page.matchAll(/<h2[^>]*>[\s\S]*?<\/h2>/gu)].map(([title]) => title)].join(" ");
    for (const { key, kind, provider } of COMPANIES) {
      // The introduction says who handles the payments, so the payment provider may be named there.
      if (kind !== "payments") expect(around, provider).not.toContain(provider);
      for (const section of sections.slice(1)) {
        if (!section.includes(`data-provider="${key}"`)) expect(section, provider).not.toContain(provider);
      }
    }
    for (const model of [...MODEL_NAMES, "GPT", "Haiku"]) expect(page, model).not.toContain(model);
  });
});

describe("the words of the box, the titles and the dated list are in every language", () => {
  const LINES = Object.keys(en).filter((key) => /^legal\.providers\.(?:jobs|changes)\.|^legal\.providers\.group/u.test(key))
    .concat(AI_JOBS.map((job) => `legal.providers.purpose.${job}`)) as Array<keyof typeof en>;

  it.each(locales.filter((locale) => locale !== "en"))("%s: none of them still stands in English", (locale) => {
    expect(LINES.length).toBeGreaterThan(AI_JOBS.length);
    const catalog = catalogOf(locale);
    expect(LINES.filter((key) => catalog[key] === en[key])).toEqual([]);
  });
});
