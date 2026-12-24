import { providerCompaniesOfTargets, type ProviderDiscoveryTarget } from "@debateai/providers";
import type { CheckBackupAi } from "./publication-check/gate-transport.js";

/** The support chat's target as a target of the debates': only the address and the model decide the company, so its maker is not asked for. */
const supportTarget = ({ providerRef, baseUrl, model }: Pick<ProviderDiscoveryTarget, "providerRef" | "baseUrl" | "model">): ProviderDiscoveryTarget =>
  ({ providerRef, maker: "", baseUrl, model });

/**
 * The AI companies this site may send text to, for GET /v1/public/ai-providers and so for the Provider Register's entries. The debates'
 * own targets are not all of them: the support chat, the checks and the steps before a debate starts ask an AI of their own.
 *
 * - `declared`: the debates' targets.
 * - `support`: the support chat's own target, which the checks ask too on a site without the gates. Its company follows from its address,
 *   so pointing the support chat at another company changes the page with no change here.
 * - `gate`: on a site with the gates, the company behind the gate those calls take instead, and the backups the checks can reach.
 *
 * Sorted, each once. A loopback address is no company (`providerCompaniesOfTargets`), and a public host nobody reviewed is named by its host.
 */
export function aiCompaniesOfSite(site: Readonly<{
  declared: readonly ProviderDiscoveryTarget[];
  support: Pick<ProviderDiscoveryTarget, "providerRef" | "baseUrl" | "model"> | undefined;
  gate: Readonly<{ company: string; backups: readonly CheckBackupAi[] }> | null;
}>): readonly string[] {
  return Object.freeze([...new Set([
    ...providerCompaniesOfTargets([...site.declared, ...(site.support === undefined ? [] : [supportTarget(site.support)])]),
    ...(site.gate === null ? [] : [site.gate.company, ...site.gate.backups.map((backup) => backup.provider)])
  ])].sort());
}
