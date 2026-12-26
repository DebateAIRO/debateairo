/**
 * THE COMPANIES THE SITE MAY SEND TEXT TO: the ones the public Provider Register lists with no fact left to confirm.
 *
 * The Privacy Policy and the Terms promise that a company is listed on the Register before it receives any text. This list makes that
 * true in code: a call to a company that is not here is refused before anything is reserved or leaves the server, whatever settings
 * version a debate runs on (`createPreviewGuardedFetch`, `createRegisterOnlyFetch`). tests/unit/register-companies.test.ts holds the
 * list equal to the website's rows (apps/ui/lib/legal/pages.ts), so a company is added in both places at once, its facts checked first.
 */
import { PREVIEW_MODEL_ROWS, previewModelRow, type PreviewModelRow, type PreviewProviderName } from "./preview-models.js";

/** The companies by the keys the API and the website know them by. Perplexity is the web search; the others run models. */
export const REGISTER_COMPANIES: readonly (PreviewProviderName | "perplexity")[] = Object.freeze(["anthropic", "deepinfra", "openai", "perplexity"]);

export function companyOnRegister(company: string): boolean {
  return (REGISTER_COMPANIES as readonly string[]).includes(company);
}

/**
 * Whether a reviewed model may be asked: its company is on the Register and runs the model itself. A model its company passes on to
 * another one it does not name (`partnerServed`) would send text to a company nobody can look up. A model that a newer one replaced
 * (`replaced`) may be asked: its company is listed all the same.
 */
export function previewRowMayBeAsked(row: PreviewModelRow): boolean {
  return companyOnRegister(row.provider) && row.partnerServed !== true;
}

/**
 * Whether a gate serves anything that may be asked: its company is listed, and not every model of its own is kept from text. A gate that
 * serves nothing of the kind is never waited for, whatever state it is in. The web search's gate serves no model of its own.
 */
export function gateMayBeAsked(gate: string): boolean {
  const rows = PREVIEW_MODEL_ROWS.filter((row) => row.provider === gate);
  return companyOnRegister(gate) && (rows.length === 0 || rows.some(previewRowMayBeAsked));
}

/** Whether a model may never be asked for the reason above. False for a model that is no reviewed row: a local one. */
export function modelKeptFromText(model: unknown): boolean {
  const row = previewModelRow(model);
  return row !== undefined && !previewRowMayBeAsked(row);
}

/**
 * The reviewed connections' hosts and the company each one is (lower case, no trailing dot). They stand here because the guard before the
 * gates reads them, and an upload loads the line-up rules, guard included, without the package's index.
 */
export const PROVIDER_COMPANY_HOSTS: Readonly<Record<string, "anthropic" | "deepinfra" | "nanogpt" | "openai">> = Object.freeze({
  "api.anthropic.com": "anthropic",
  "api.deepinfra.com": "deepinfra",
  // NanoGPT receives the text and passes it to a company that runs the model; its Register row says what is known of that.
  "api.nano-gpt.com": "nanogpt",
  // OpenAI runs its own model: the text goes to OpenAI and to no company in between.
  "api.openai.com": "openai"
});

/** Case, one trailing dot and an IPv6 literal's brackets, normalised away (the hosted host rule's own spelling). */
export function companyHostOf(baseUrl: string): string {
  const hostname = new URL(baseUrl).hostname;
  const bare = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  return bare.toLowerCase().replace(/\.$/u, "");
}

/** The reviewed company at an address, or undefined for a host nobody reviewed. */
export function reviewedCompanyAt(url: string): string | undefined {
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
