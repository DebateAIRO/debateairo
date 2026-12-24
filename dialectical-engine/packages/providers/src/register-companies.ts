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
