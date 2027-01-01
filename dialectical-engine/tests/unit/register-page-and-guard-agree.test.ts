/**
 * The Provider Register page and the guard on the calls hold one list. The page shows the companies the API answers (`aiCompaniesOfSite`),
 * or its own list when the API is silent; the guard lets a call go only to `REGISTER_COMPANIES`. A company on the page that the guard
 * refuses would be a false statement, and one the guard lets through that the page leaves out would receive text unannounced.
 */
import { describe, expect, it } from "vitest";
import {
  PREVIEW_REVIEWED_PROVIDER_REFS, PROVIDER_COMPANY_HOSTS, REGISTER_COMPANIES, companyOnRegister, createRegisterOnlyFetch,
  parseProviderDiscoveryTargets, previewModelRow, previewModelRowForRef, previewRowMayBeAsked, previewTargetJsonRow, textMayGoTo
} from "@debateai/providers";
import { aiCompaniesOfSite } from "../../apps/api/src/public-ai-providers.js";
import { CHECK_BACKUP_AIS_CHOSEN, CONTENT_CHECK_GATE_PROVIDER_REF } from "../../apps/api/src/publication-check/gate-transport.js";
import { parseSupportModelTargetJson } from "../../apps/api/src/support/model.js";
import { legalRegister, type ProviderRegisterEntry } from "../../apps/ui/lib/legal/pages.js";
import { REGISTER_CHANGES } from "../../apps/ui/lib/legal/registerChanges.js";

/** The companies the page draws for an answer of the API, by the guard's own keys: an entry is headed by its company's name. */
const KEYS = [...new Set([...Object.values(PROVIDER_COMPANY_HOSTS), "amazon", "perplexity"])];
const keyOf = (entry: ProviderRegisterEntry): string => KEYS.find((key) => entry.provider.toLowerCase().startsWith(key)) ?? entry.provider;
const onThePage = (answer: readonly string[] | null): readonly string[] =>
  legalRegister(answer).filter((entry) => entry.kind !== "payments").map(keyOf).sort();

const targetsOf = (refs: readonly string[]) => parseProviderDiscoveryTargets(JSON.stringify(refs.map(previewTargetJsonRow)), refs.map((providerRef) => {
  const row = previewModelRowForRef(providerRef)!;
  return { providerRef, maker: row.maker, adapterKind: row.adapterKind };
}));
const supportAt = (base_url: string, model: string) => parseSupportModelTargetJson(
  JSON.stringify({ provider_ref: "vendor:support", base_url, model, authorization_file: "/run/secrets/support-key" }), { mode: "hosted", nodeEnv: "production" });
const GATE = { company: CONTENT_CHECK_GATE_PROVIDER_REF, backups: CHECK_BACKUP_AIS_CHOSEN };

describe("the Register page and the guard agree in both directions", () => {
  it("with no answer from the API, the page lists exactly the companies the guard lets through, and so does the dated list", () => {
    expect(onThePage(null)).toEqual([...REGISTER_COMPANIES].sort());
    const dated = new Set<string>();
    for (const { kind, companies } of REGISTER_CHANGES) for (const company of companies) if (kind === "removed") dated.delete(company); else dated.add(company);
    expect([...dated].sort()).toEqual(legalRegister(null).map((entry) => entry.provider).sort());
  });

  it("with the server's declared addresses, NanoGPT's included, the page lists exactly the companies some call may go to", () => {
    expect(PREVIEW_REVIEWED_PROVIDER_REFS).toContain("preview:gpt-6-luna-nanogpt");
    const targets = targetsOf(PREVIEW_REVIEWED_PROVIDER_REFS);
    const page = onThePage(aiCompaniesOfSite({ declared: targets, support: undefined, gate: GATE }));
    const askable = targets.filter((target) => previewRowMayBeAsked(previewModelRow(target.model)!)).map((target) => previewModelRow(target.model)!.provider);
    expect(page).toEqual([...new Set([...askable, GATE.company, ...GATE.backups.map((backup) => backup.provider), "perplexity"])].sort());
    for (const company of page) expect(companyOnRegister(company), company).toBe(true);
  });

  it("each declared address alone: its company is on the page exactly when the guard lets a call to it leave", async () => {
    for (const ref of PREVIEW_REVIEWED_PROVIDER_REFS) {
      const [target] = targetsOf([ref]);
      const row = previewModelRowForRef(ref)!;
      const sent: string[] = [];
      const guarded = createRegisterOnlyFetch(async (url) => { sent.push(String(url)); return new Response("{}"); });
      await guarded(target!.baseUrl, { method: "POST", body: JSON.stringify({ model: target!.model }) }).catch(() => undefined);
      // A model its company passes on is refused, so alone it brings no company to the page.
      const listed = aiCompaniesOfSite({ declared: [target!], support: undefined, gate: null });
      expect(listed, ref).toEqual(sent.length === 1 ? [row.provider] : []);
    }
  });

  it("the support chat's own address: a company the guard refuses is not put on the page by it", () => {
    for (const [url, model] of [["https://api.anthropic.com/v1", "claude-haiku-5-5"], ["https://api.openai.com/v1", "gpt-6-luna"],
      ["https://api.nano-gpt.com/v1", "openai/gpt-6-luna"], ["https://api.nano-gpt.com/v1", "a-model"], ["https://api.acme.example/v1", "a-model"],
      ["https://api.deepinfra.com/v1/openai", "Qwen/Qwen3.8-Flash"]] as const) {
      const answer = aiCompaniesOfSite({ declared: [], support: supportAt(url, model), gate: null });
      expect(answer.length === 1, `${url} ${model}`).toBe(textMayGoTo(url, model));
    }
  });
});
