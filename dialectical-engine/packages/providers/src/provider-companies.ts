/**
 * Side-by-side spec §13, ADDITION D24 (owner's answer to Q-L6, 2026-10-22: "providers only, not the models, listed
 * automatically"): which serving COMPANIES the API's declared provider targets reach, so the "AI providers" legal page
 * lists exactly the companies that receive text, and a company added with an upload appears there by itself.
 *
 * Plain words: every declared target names a base URL; its host says which company serves it. The reviewed
 * connections' hosts (`PREVIEW_DEEPINFRA_BASE_URL`, `PREVIEW_ANTHROPIC_BASE_URL`, `PREVIEW_NANOGPT_BASE_URL`, `OPENAI_BASE_URL`) map to
 * the company keys the website's reviewed catalogue knows (`apps/ui/lib/legal/pages.ts`).
 * A loopback or private host (local mode only; hosted refuses them, `assertHostedProviderTargets`) sends nothing to an
 * outside company and is left out, and so is a reviewed target of a company that is not on the Register
 * (`REGISTER_COMPANIES`), which is never asked. Any other public host is `host:<hostname>` (ruling R20): the page still shows it, as an unchecked
 * row headed by its host name, so a company that receives text is never hidden. No model id, no URL path, no price
 * leaves this function.
 */
import { isRefusedHostedProviderHost, type ProviderDiscoveryTarget } from "./index.js";
import { previewModelRow, previewModelRowForEndpoint } from "./preview-models.js";
import { PreviewModelNotServed } from "./preview-test.js";
import { companyOnRegister, previewRowMayBeAsked } from "./register-companies.js";

/** Addition D24: the reviewed connections' hosts and the company each one is (lower case, no trailing dot). */
export const PROVIDER_COMPANY_HOSTS: Readonly<Record<string, "anthropic" | "deepinfra" | "nanogpt" | "openai">> = Object.freeze({
  "api.anthropic.com": "anthropic",
  "api.deepinfra.com": "deepinfra",
  // NanoGPT receives the text and passes it to a company that runs the model; its Register row says what is known of that.
  "api.nano-gpt.com": "nanogpt",
  // OpenAI runs its own model: the text goes to OpenAI and to no company in between.
  "api.openai.com": "openai"
});

/** The prefix of a company the table does not know, followed by its host name (ruling R20). */
const PROVIDER_COMPANY_HOST_PREFIX = "host:" as const;

/** Case, one trailing dot and an IPv6 literal's brackets, normalised away (the hosted host rule's own spelling). */
function companyHostOf(baseUrl: string): string {
  const hostname = new URL(baseUrl).hostname;
  const bare = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  return bare.toLowerCase().replace(/\.$/u, "");
}

/** The reviewed company at an address, or undefined for a host nobody reviewed. */
function reviewedCompanyAt(url: string): string | undefined {
  const host = companyHostOf(url);
  return Object.hasOwn(PROVIDER_COMPANY_HOSTS, host) ? PROVIDER_COMPANY_HOSTS[host] : undefined;
}

/**
 * Whether text for this model may go to this address: the address is a company's on the Register, and that company runs the model
 * itself. DeepInfra passes some models on to companies it does not name, so one of its models that nobody reviewed may not be asked either.
 */
export function textMayGoTo(url: string, model: unknown): boolean {
  const company = reviewedCompanyAt(url);
  if (company === undefined || !companyOnRegister(company)) return false;
  const row = previewModelRow(model);
  return row?.provider === company ? previewRowMayBeAsked(row) : company !== "deepinfra";
}

/**
 * A hosted site's debate addresses are of companies somebody reviewed. An address of any other company is a mistake in the server's
 * list, and it is refused at start-up, by its ref. A reviewed company that is not on the Register is no reason to stay down: its
 * address may stand in the list, and every call to it is refused (`createPreviewGuardedFetch`, `createRegisterOnlyFetch`).
 */
export function assertReviewedProviderCompanies(targets: readonly ProviderDiscoveryTarget[], mode: "hosted" | "local"): void {
  if (mode !== "hosted") return;
  for (const target of targets) {
    if (reviewedCompanyAt(target.baseUrl) === undefined) throw new TypeError(`PROVIDER_COMPANY_NOT_REVIEWED:${target.providerRef}`);
  }
}

/**
 * The fetch of a hosted site without the budget gates, whose guard would refuse these calls: nothing is sent to a company that is not
 * on the Register, nor a model its company passes on. The refusal is the guard's own, so the AI is left out just the same.
 */
export function createRegisterOnlyFetch(next: typeof fetch): typeof fetch {
  return async (input, init) => {
    let model: unknown;
    try { model = (JSON.parse(String(init?.body)) as { model?: unknown }).model; } catch { /* No model named: decided by the address alone. */ }
    if (!textMayGoTo(input instanceof Request ? input.url : String(input), model)) throw new PreviewModelNotServed("COMPANY_NOT_ON_REGISTER");
    return next(input, init);
  };
}

/**
 * Addition D24 item 2: the sorted, unique company keys the targets reach — `anthropic`, `deepinfra`, `nanogpt`, `openai`, or
 * `host:<hostname>` for a public host the table does not know; a loopback or private host is omitted (it
 * names no outside company). The API computes it once at boot from its declared targets (`apps/api/src/main.ts`) and
 * answers it on `GET /v1/public/ai-providers`. Never throws for a parsed target (`parseProviderDiscoveryTargets` admits
 * only an absolute http(s) URL).
 *
 * A target that is exactly a reviewed row of a company that is not on the Register (NanoGPT's GPT-6 Luna) does not count: no
 * text goes there, since every call to it is refused (`previewRowMayBeAsked`). A partner-served row (`partnerServed`), refused
 * too, still counts: its company serves the site's other models.
 */
export function providerCompaniesOfTargets(targets: readonly ProviderDiscoveryTarget[]): readonly string[] {
  const companies = new Set<string>();
  for (const target of targets) {
    const host = companyHostOf(target.baseUrl);
    if (isRefusedHostedProviderHost(host)) continue;
    const reviewed = previewModelRowForEndpoint(target.baseUrl, target.model);
    if (reviewed !== undefined && !companyOnRegister(reviewed.provider)) continue;
    companies.add(Object.hasOwn(PROVIDER_COMPANY_HOSTS, host) ? PROVIDER_COMPANY_HOSTS[host]! : `${PROVIDER_COMPANY_HOST_PREFIX}${host}`);
  }
  return Object.freeze([...companies].sort());
}
