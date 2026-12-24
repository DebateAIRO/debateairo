/**
 * The Turn 15 legal pages as DATA (design 15a): the seven pages the side navigation and both
 * footers link to, and the facts the legal notice, cookie, provider and versions pages state.
 *
 * Every fact here describes the running product, and `tests/render/legal-pages.test.tsx` pins
 * each one to the code that makes it true — the lifetimes to the Max-Age the API, the contract
 * and the locale switcher set, the model families to `lib/models.ts`, the terms version to the
 * terms document. The complete current cookie and browser-storage inventory is the
 * inventory of record: `tests/unit/cookie-inventory-drift.test.ts` scans the source for every
 * cookie and storage write and fails when the product stores a name not listed here, or this
 * file lists a name nothing stores. The design's own
 * tables (`de_session`, an analytics cookie, five terms versions) were illustrations of a
 * product that does not exist yet, so they are not reproduced.
 *
 * Square brackets follow the legal drafts' convention: what only the owner or counsel can
 * confirm is shown bracketed, so the page never claims a fact nobody has verified.
 */

import { CONSENT_KEY } from "../consent.js";
import { DEBATE_LANGUAGES_COOKIE } from "../i18n/debateLanguages.js";
import { LANGUAGE_OFFER_DISMISSED_KEY } from "../i18n/localeChoice.js";
import { LOCALE_COOKIE, type LocaleCode } from "../i18n/locales.js";
import type { MessageCatalog } from "../i18n/translate.js";

export type LegalPageKey = "notice" | "terms" | "versions" | "privacy" | "cookies" | "providers" | "health";

export type LegalPageLink = Readonly<{ key: LegalPageKey; href: string; labelKey: string }>;

/**
 * The design's order (15a side navigation, footer LEGAL column, 15b line, 15c grid), with the
 * legal notice first: who we are comes before the documents.
 */
export const LEGAL_PAGES: readonly LegalPageLink[] = Object.freeze([
  { key: "notice", href: "/legal", labelKey: "chrome.legal.notice" },
  { key: "terms", href: "/terms", labelKey: "chrome.legal.terms" },
  { key: "versions", href: "/terms/versions", labelKey: "chrome.legal.versions" },
  { key: "privacy", href: "/privacy", labelKey: "chrome.legal.privacy" },
  { key: "cookies", href: "/cookies", labelKey: "chrome.legal.cookies" },
  { key: "providers", href: "/providers", labelKey: "chrome.legal.providers" },
  { key: "health", href: "/privacy/us-health-data", labelKey: "chrome.legal.health" }
]);

export type VatStatus = Readonly<
  { kind: "unconfirmed" } | { kind: "registered"; number: string } | { kind: "not-registered" }
>;

export type Company = Readonly<{
  legalName: string;
  /** The names the product is sold under, the main one first. */
  tradingNames: readonly string[];
  registeredOffice: string;
  tradeRegisterNo: string;
  /** Codul unic de înregistrare, the Romanian tax identification code. */
  cui: string;
  vat: VatStatus;
  shareCapital: string;
  /** The person responsible for the company (its administrator). */
  representative: string;
  phone: string;
  emails: Readonly<{ general: string; legal: string; privacy: string; reports: string; authorities: string }>;
  /** The languages a person answers the mailboxes in, in the order the page names them. */
  languages: readonly LocaleCode[];
}>;

/**
 * The company and seller details the legal notice (`/legal`) states, required by Romanian Law
 * 365/2002 Art. 5, the EU Digital Services Act Arts. 11–12, the Consumer Rights Directive Art. 6
 * and Japan's Specified Commercial Transactions Act Art. 11. Facts live here and never in the
 * message catalogues, so filling a value once updates all 35 locales.
 *
 * A bracketed value is one nobody has verified yet (R4) and renders exactly as written, brackets
 * included; a bracketed email is shown as text, never as a link. Only the privacy address is
 * confirmed by the legal documents; the other addresses and the office come from the terms'
 * draft company table (`apps/ui/legal/en/terms-of-service.md` §1).
 */
export const COMPANY: Company = Object.freeze({
  legalName: "DMS Merchandise Shop S.R.L.",
  tradingNames: Object.freeze(["Dialectical Engine"]),
  registeredOffice: "Str. 1 Decembrie 1918 nr. 80A, Piatra Neamț, județul Neamț, România",
  tradeRegisterNo: "J2022000426271",
  cui: "45935221",
  // The company is VAT-registered (owner, 29 September 2026; ANAF: VAT-registered since 1 February 2023).
  vat: Object.freeze({ kind: "registered", number: "RO45935221" }),
  shareCapital: "5.000 RON",
  representative: "Dedita Ionut Ciprian",
  phone: "+40 748 793 490",
  emails: Object.freeze({
    general: "support@dezbatere.ro",
    legal: "support@dezbatere.ro",
    privacy: "privacy@dezbatere.ro",
    reports: "support@dezbatere.ro",
    authorities: "office@dezbatere.ro"
  }),
  languages: Object.freeze<LocaleCode[]>(["ro", "en"])
});

/**
 * The company whose servers store and run the service, as the Privacy Policy names it (section 5). The company details
 * page shows it, so a reader finds who hosts the site without opening the policy.
 */
export const HOSTING_PROVIDER = "OVHcloud";

/** True for a fact still waiting for the owner or counsel (it carries the R4 brackets). */
export const isUnverified = (value: string): boolean => value.includes("[");

/**
 * The alternative dispute resolution route Terms section 18 and Annex A.1 name: ANPC's SAL, the
 * consumer-protection body (Terms 2.14), the same link as the footer's SAL badge. The EU online
 * dispute resolution platform closed on 20 July 2025 and is deliberately not linked.
 */
export const ADR_URL = "https://reclamatiisal.anpc.ro/";

/**
 * One stored item /cookies and the storage card list: its name as the code writes it, and the
 * `legal.json` keys of its kind, purpose and lifetime (each item has its own), plus who receives it.
 */
export type LegalInventoryItem = Readonly<{
  name: string;
  kindKey: string;
  purposeKey: string;
  lifeKey: string;
  recipientKey: "legal.cookies.recipient.server" | "legal.cookies.recipient.browser";
}>;

/**
 * The cookies the product sets, all strictly necessary. The session and CSRF names are the
 * API's (`apps/api/src/index.ts`, 14-day idle Max-Age), and the locale cookie is written by the language switcher
 * (`lib/i18n/localeChoice.ts`, Max-Age one year).
 */
export const LEGAL_COOKIES: readonly LegalInventoryItem[] = Object.freeze([
  { name: "__Host-debateai-session", kindKey: "legal.cookies.session.kind", purposeKey: "legal.cookies.session.purpose", lifeKey: "legal.cookies.session.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-csrf", kindKey: "legal.cookies.csrf.kind", purposeKey: "legal.cookies.csrf.purpose", lifeKey: "legal.cookies.csrf.life", recipientKey: "legal.cookies.recipient.server" },
  { name: LOCALE_COOKIE, kindKey: "legal.cookies.locale.kind", purposeKey: "legal.cookies.locale.purpose", lifeKey: "legal.cookies.locale.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-staff", kindKey: "legal.cookies.session.kind", purposeKey: "legal.cookies.staff.purpose", lifeKey: "legal.cookies.staff.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-staff-csrf", kindKey: "legal.cookies.csrf.kind", purposeKey: "legal.cookies.csrf.purpose", lifeKey: "legal.cookies.staff.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-password-reset", kindKey: "legal.cookies.session.kind", purposeKey: "legal.cookies.passwordReset.purpose", lifeKey: "legal.cookies.passwordReset.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-password-reset-csrf", kindKey: "legal.cookies.csrf.kind", purposeKey: "legal.cookies.csrf.purpose", lifeKey: "legal.cookies.passwordReset.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-mfa-recovery", kindKey: "legal.cookies.session.kind", purposeKey: "legal.cookies.mfaRecovery.purpose", lifeKey: "legal.cookies.mfaRecovery.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-mfa-recovery-csrf", kindKey: "legal.cookies.csrf.kind", purposeKey: "legal.cookies.csrf.purpose", lifeKey: "legal.cookies.mfaRecovery.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-social-flow", kindKey: "legal.cookies.session.kind", purposeKey: "legal.cookies.social.purpose", lifeKey: "legal.cookies.social.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "__Host-debateai-social-browser", kindKey: "legal.cookies.session.kind", purposeKey: "legal.cookies.social.purpose", lifeKey: "legal.cookies.social.life", recipientKey: "legal.cookies.recipient.server" },
  // Remember this device (0205): only after the person ticks the box at sign-in; the server keeps only the token's keyed hash.
  { name: "__Host-debateai-device", kindKey: "legal.cookies.session.kind", purposeKey: "legal.cookies.rememberedDevice.purpose", lifeKey: "legal.cookies.rememberedDevice.life", recipientKey: "legal.cookies.recipient.server" },
  // The Debates library's languages (11 Dec 2026): only after the person adds a language to the public debates; written by the
  // browser (lib/i18n/debateLanguages.ts, Max-Age one year) and read by the server to list the debates in those languages.
  { name: DEBATE_LANGUAGES_COOKIE, kindKey: "legal.cookies.locale.kind", purposeKey: "legal.cookies.debateLanguages.purpose", lifeKey: "legal.cookies.locale.life", recipientKey: "legal.cookies.recipient.server" }
]);

/**
 * Browser-storage keys the UI writes: two in local storage and six in session storage. The
 * export link token is sent to the Dialectical Engine server when redeemed; the link outcome stays in the
 * browser. The help-chat name is literal so this page does not pull in the support widget.
 */
export const LEGAL_BROWSER_STORAGE: readonly LegalInventoryItem[] = Object.freeze([
  { name: CONSENT_KEY, kindKey: "legal.cookies.consent.kind", purposeKey: "legal.cookies.consent.purpose", lifeKey: "legal.cookies.consent.life", recipientKey: "legal.cookies.recipient.browser" },
  { name: "debateai.mode", kindKey: "legal.cookies.mode.kind", purposeKey: "legal.cookies.mode.purpose", lifeKey: "legal.cookies.mode.life", recipientKey: "legal.cookies.recipient.browser" },
  { name: LANGUAGE_OFFER_DISMISSED_KEY, kindKey: "legal.cookies.languageOffer.kind", purposeKey: "legal.cookies.languageOffer.purpose", lifeKey: "legal.cookies.languageOffer.life", recipientKey: "legal.cookies.recipient.browser" },
  { name: "debateai.support.conversation.v2", kindKey: "legal.cookies.supportConversation.kind", purposeKey: "legal.cookies.supportConversation.purpose", lifeKey: "legal.cookies.supportConversation.life", recipientKey: "legal.cookies.recipient.browser" },
  { name: "debateai.support.offered.v1", kindKey: "legal.cookies.supportConversation.kind", purposeKey: "legal.cookies.supportOffered.purpose", lifeKey: "legal.cookies.supportConversation.life", recipientKey: "legal.cookies.recipient.browser" },
  { name: "debateai.phone-completion-draft.v1", kindKey: "legal.cookies.supportConversation.kind", purposeKey: "legal.cookies.phoneDraft.purpose", lifeKey: "legal.cookies.phoneDraft.life", recipientKey: "legal.cookies.recipient.browser" },
  { name: "debateai.exportPending", kindKey: "legal.cookies.languageOffer.kind", purposeKey: "legal.cookies.exportPending.purpose", lifeKey: "legal.cookies.exportPending.life", recipientKey: "legal.cookies.recipient.server" },
  { name: "debateai.exportLinkOutcome", kindKey: "legal.cookies.languageOffer.kind", purposeKey: "legal.cookies.exportLinkOutcome.purpose", lifeKey: "legal.cookies.exportLinkOutcome.life", recipientKey: "legal.cookies.recipient.browser" },
  { name: "debateai.v4.kept", kindKey: "legal.cookies.languageOffer.kind", purposeKey: "legal.cookies.v4Kept.purpose", lifeKey: "legal.cookies.v4Kept.life", recipientKey: "legal.cookies.recipient.browser" }
]);

/** All current stored items, cookies first, in the order /cookies and the storage card list them. */
export const LEGAL_INVENTORY: readonly LegalInventoryItem[] = Object.freeze([...LEGAL_COOKIES, ...LEGAL_BROWSER_STORAGE]);

/** The kind/purpose/life strings of LEGAL_INVENTORY picked out of a legal catalogue (missing keys are left out). */
export function inventoryCopy(legal: MessageCatalog): MessageCatalog {
  const copy: Record<string, string> = {};
  for (const { kindKey, purposeKey, lifeKey } of LEGAL_INVENTORY) {
    for (const key of [kindKey, purposeKey, lifeKey]) {
      if (Object.hasOwn(legal, key)) copy[key] = legal[key]!;
    }
  }
  return Object.freeze(copy);
}

/**
 * The jobs a provider can be given, and so why it receives text (PP §5 "what it receives and for what purpose").
 * Privacy 3.12 (V4 start step, owner 3 Nov 2026): `clarifyQuestions` and `suggestPaths` are the two calls made when
 * the person presses Next, before a debate starts.
 */
export type ProviderPurpose = "arguments" | "judging" | "story" | "search" | "readPages" | "synthesisCheck" | "publicationCheck" | "questionCheck" | "reportCheck" | "clarifyQuestions" | "suggestPaths" | "support" | "payments";

/** Privacy 3.15: `payments` is the payment provider's one job (NETOPIA_PROVIDER), the only row that is not an AI provider. */
export const PROVIDER_PURPOSES: readonly ProviderPurpose[] = Object.freeze(["arguments", "judging", "story", "search", "readPages", "synthesisCheck", "publicationCheck", "questionCheck", "reportCheck", "clarifyQuestions", "suggestPaths", "support", "payments"]);

/**
 * A yes/no fact from the provider's contract, or "unconfirmed" until someone has read that contract. "notApplicable"
 * (Privacy 3.15) is for a fact about AI that does not apply to a row that is not an AI provider (NETOPIA_PROVIDER).
 */
export type ContractFlag = "yes" | "no" | "unconfirmed" | "notApplicable";

/**
 * One row of the AI Provider Register, which the Privacy Policy (§5) makes part of the policy and
 * which Japan (APPI Art. 28) and South Korea (PIPA Art. 28-8) require for overseas transfers. It is
 * shown to every user, not only in those two countries.
 *
 * Bracketed facts and "unconfirmed" flags are placeholders (R4): the production roster and the
 * contracts are settled when the product is hosted, and a row is only filled in, and given a
 * `checkedOn` date, once someone has checked it against the provider's current terms.
 */
export type ProviderRegisterEntry = Readonly<{
  /** The family key in `lib/models.ts`, "support" for the support chat's model, or an unchecked company's key (`host:<hostname>`, ruling R20). */
  key: string;
  /** The row heading: a brand name, or null when `nameKey` names the row. */
  provider: string | null;
  nameKey: string | null;
  /** The models this company serves us: a reviewed fact the page no longer shows (addition D24: providers, not models). */
  models: string;
  /** A message key when the value is prose, or null when the models fact is a brand name. */
  modelsKey: string | null;
  /** The legal entity we contract with — a fact, bracketed until the contract names it. */
  entity: string;
  homeCountryKey: string;
  /** Every job this provider can be given; `purposesConfirmed` is false until the roster is fixed. */
  purposes: readonly ProviderPurpose[];
  purposesConfirmed: boolean;
  locationKey: string;
  retentionKey: string;
  /** Zero data retention for the endpoint and features we use; "notNeeded" when the text never leaves our servers. */
  zeroRetention: ContractFlag | "notNeeded";
  training: ContractFlag;
  basisKey: string;
  /** Where to write to the provider about your data (Korea) — a fact, bracketed until confirmed. */
  contact: string;
  /** The ISO date (YYYY-MM-DD) the row was last checked against the provider's terms, or null. */
  checkedOn: string | null;
}>;

/**
 * The checks DeepInfra and OpenAI run when Anthropic's model gives no answer that can be used: of a finished debate's synthesis, of
 * the text that would be public, and of a question before its debate starts (apps/api CHECK_BACKUP_AIS_CHOSEN). The check behind
 * the Report button asks Anthropic's model alone.
 */
const BACKUP_CHECKS = Object.freeze<ProviderPurpose[]>(["synthesisCheck", "publicationCheck", "questionCheck"]);

/** The fields a cloud model provider shares until its contract has been checked. */
const UNCHECKED_CLOUD = Object.freeze({
  nameKey: null,
  modelsKey: null,
  homeCountryKey: "legal.providers.unitedStates",
  purposes: Object.freeze<ProviderPurpose[]>(["arguments", "judging", "story"]),
  purposesConfirmed: false,
  /** Set by the endpoint and region chosen at hosting time, so unconfirmed until then. */
  locationKey: "legal.providers.unconfirmed",
  retentionKey: "legal.providers.unconfirmed",
  zeroRetention: "unconfirmed",
  training: "unconfirmed",
  basisKey: "legal.providers.usBasis",
  contact: "[…]",
  checkedOn: null
} as const);

/**
 * One row per model family the product runs, in the registry's order. `entity` is the contracting party the
 * provider's published API terms name for a business customer in the EEA (looked up 10 October 2026: Anthropic
 * Commercial Terms; OpenAI Services Agreement/DPA; Google Cloud contracting-entity table; xAI enterprise terms).
 * A `contact` is filled only where the provider's own privacy policy confirms it; the others stay bracketed.
 * The owner confirmed on 10 October 2026 that each family runs on the provider's direct API under those terms, so the
 * entities lost their brackets and `checkedOn` records that date. Location, retention, zero retention and training stay
 * "unconfirmed" until the production endpoints and account settings are fixed. Since addition D24 (owner 2026-10-22)
 * none of these hosted rows reaches `/providers`: the page lists the companies the API's declared targets reach
 * (`providerRegister`), and no declared target is one of these rows.
 */
export const MODEL_PROVIDERS: readonly ProviderRegisterEntry[] = Object.freeze([
  { ...UNCHECKED_CLOUD, key: "claude", provider: "Anthropic", models: "Claude", entity: "Anthropic Ireland, Limited", homeCountryKey: "legal.providers.ireland", contact: "privacy@anthropic.com", checkedOn: "2026-10-10" },
  { ...UNCHECKED_CLOUD, key: "gpt", provider: "OpenAI", models: "GPT", entity: "OpenAI Ireland Limited", homeCountryKey: "legal.providers.ireland", checkedOn: "2026-10-10" },
  { ...UNCHECKED_CLOUD, key: "gemini", provider: "Google", models: "Gemini", entity: "Google Cloud EMEA Limited", homeCountryKey: "legal.providers.ireland", checkedOn: "2026-10-10" },
  { ...UNCHECKED_CLOUD, key: "grok", provider: "xAI", models: "Grok", entity: "X.AI LLC", checkedOn: "2026-10-10" },
  {
    key: "qwen",
    provider: "Qwen",
    nameKey: null,
    models: "Qwen",
    modelsKey: "legal.providers.ownServers",
    entity: COMPANY.legalName,
    homeCountryKey: "legal.providers.romania",
    purposes: Object.freeze<ProviderPurpose[]>(["arguments", "judging", "story"]),
    purposesConfirmed: false,
    locationKey: "legal.providers.ownLocation",
    retentionKey: "legal.providers.retentionAsDebate",
    zeroRetention: "notNeeded",
    training: "no",
    basisKey: "legal.providers.ukAdequacy",
    contact: COMPANY.emails.privacy,
    checkedOn: null
  }
]);

/**
 * The support chat calls one model of its own (`apps/api/src/support/model.ts`): Claude Haiku 5.5
 * on Anthropic's API (owner, 12 October 2026). Its facts are the ones checked against Anthropic's
 * published terms on 10 October 2026 for the preview's Anthropic row (`ANTHROPIC_PREVIEW_PROVIDER`
 * below; `docs/legal/2026-10-10-preview-provider-facts.md`): a customer in the EEA contracts with
 * Anthropic Ireland, Limited; API inputs and outputs are deleted within 30 days unless flagged for
 * misuse or the law requires more; zero data retention needs Anthropic's approval, which we do not
 * have; no training on customer content; transfers under standard contractual clauses.
 */
export const SUPPORT_PROVIDER: ProviderRegisterEntry = Object.freeze({
  key: "support",
  provider: null,
  nameKey: "legal.providers.supportName",
  models: "Claude Haiku 5.5",
  modelsKey: null,
  entity: "Anthropic Ireland, Limited",
  homeCountryKey: "legal.providers.ireland",
  purposes: Object.freeze<ProviderPurpose[]>(["support"]),
  purposesConfirmed: true,
  locationKey: "legal.providers.locationAnthropic",
  retentionKey: "legal.providers.retentionAnthropic",
  zeroRetention: "no",
  training: "no",
  basisKey: "legal.providers.sccBasis",
  contact: "privacy@anthropic.com",
  checkedOn: "2026-10-10"
});

/**
 * The open-weight models a debate may be given through DeepInfra, each made by another company (named in brackets),
 * all run on DeepInfra's own servers. Kept as the DeepInfra row's `models` fact; the page shows providers, not models.
 * Qwen3.8-Flash is not here: DeepInfra forwards its requests to a partner company it does not name, so no new settings
 * version may seat it (its preview row's `partnerServed` mark). tests/unit/partner-served-line-up.test.ts holds this
 * list to the DeepInfra models a new version may seat.
 */
export const PREVIEW_DEEPINFRA_MODELS: ReadonlyArray<readonly [id: string, label: string]> = Object.freeze([
  ["zai-org/GLM-5.3-Flash", "GLM-5.3-Flash (Z.AI)"],
  ["deepseek-ai/DeepSeek-V4.1-Flash-1017", "DeepSeek-V4.1-Flash-1017 (DeepSeek)"],
  ["XiaomiMiMo/MiMo-V2.6-Pro", "MiMo-V2.6-Pro (Xiaomi)"]
] as const);

/**
 * Serving company for the private preview's open-weight models, the main recipient of debate text. Listed whenever
 * the API's declared targets reach `api.deepinfra.com` (company `deepinfra`, addition D24), and when the API gives
 * no answer. Its jobs are confirmed: every panel member writes and judges arguments, GLM writes the answer and the
 * verdict story, DeepSeek checks both (the first preview's GLM alone does all three).
 *
 * Checked against DeepInfra's Terms of Service (last modified 15 October 2026) and its trust centre on 16 November
 * 2026 (`docs/legal/2026-11-16-deepinfra-perplexity-facts.md`), and against the text of its Data Processing
 * Agreement on 17 November 2026 (`docs/legal/2026-11-17-provider-contract-facts.md`): all inference runs in data centres in the United States,
 * with no other region; prompts and outputs are held in memory only while a request is processed, then deleted, and
 * the logs hold request metadata, never the text (Terms 7(b), every account); no training on customer data (Terms
 * 7(b)); the data processing agreement is part of the Terms (section 5) and carries the EU standard contractual
 * clauses; DeepInfra is not certified under the EU–US Data Privacy Framework. These facts cover the models DeepInfra
 * runs itself, which are the only ones a debate may be given through it (`PREVIEW_DEEPINFRA_MODELS`): a model DeepInfra
 * forwards to a partner company is never seated, so no partner of DeepInfra receives debate text and the Register has
 * no entry for one. The preview sends no batch request and asks for no longer prompt cache, the two features DeepInfra
 * stores text for.
 */
export const DEEPINFRA_PROVIDER: ProviderRegisterEntry = Object.freeze({
  ...UNCHECKED_CLOUD,
  key: "deepinfra",
  provider: "DeepInfra",
  models: PREVIEW_DEEPINFRA_MODELS.map(([, label]) => label).join(", "),
  entity: "Deep Infra Inc.",
  // Privacy 3.12: its models are among the several companies' AIs that write the lists of what to look into when
  // the person presses Next, before a debate starts. Privacy 1.6: DeepSeek and GLM read the web pages a search found
  // (apps/runner/src/web-step.ts, WEB_TOP_READER_MODEL_ORDER). It is the first backup of the checks.
  purposes: Object.freeze<ProviderPurpose[]>([...UNCHECKED_CLOUD.purposes, ...BACKUP_CHECKS, "suggestPaths", "readPages"]),
  purposesConfirmed: true,
  locationKey: "legal.providers.locationDeepInfra",
  retentionKey: "legal.providers.retentionDeepInfra",
  zeroRetention: "yes",
  training: "no",
  // DeepInfra is not on the EU–US Data Privacy Framework list, so the clauses in its agreement are the only basis.
  basisKey: "legal.providers.sccBasis",
  contact: "policy@deepinfra.com",
  checkedOn: "2026-11-17"
});

/**
 * Anthropic's API as the private preview uses it (Claude Haiku 5.5), checked 10 October 2026: a
 * customer in the EEA contracts with Anthropic Ireland, Limited (Commercial Terms); API inputs and
 * outputs are deleted within 30 days unless flagged for misuse or the law requires more (privacy
 * center); zero data retention needs Anthropic's approval, which the preview does not have; no
 * training on customer content (Commercial Terms B); transfers under standard contractual clauses
 * (Data Processing Addendum). Listed whenever the API's declared targets reach `api.anthropic.com`
 * (company `anthropic`, addition D24), and when the API gives no answer; the hosted-site placeholder
 * row for Claude never shows, so the page never shows Anthropic twice.
 */
export const ANTHROPIC_PREVIEW_PROVIDER: ProviderRegisterEntry = Object.freeze({
  ...UNCHECKED_CLOUD,
  key: "claude",
  provider: "Anthropic",
  models: "Claude Haiku 5.5",
  entity: "Anthropic Ireland, Limited",
  homeCountryKey: "legal.providers.ireland",
  // One of the five launch models (owner, 12 October 2026): role rotation gives it every debate job.
  // It is also the model of the end-of-debate check of each synthesis (synthesis-flag S01-R9; PP §5)
  // and of the question check before a debate starts (synthesis-flag S04-R5; PP §5). Privacy 3.12: when the person
  // presses Next it suggests the clarifying questions (ask.clarify) and merges the lists of what to look into (the
  // start step's one Haiku merge). It is also the model of the publication check, which reads a debate's public text
  // before it goes public and what is added to a public debate (PP §5), and of the Report button's check. Privacy 1.6:
  // it is the first reader of the web pages a search found (apps/runner/src/web-step.ts, WEB_READER_ONE_MODEL).
  purposes: Object.freeze<ProviderPurpose[]>(["arguments", "judging", "story", "synthesisCheck", "publicationCheck", "questionCheck", "reportCheck", "clarifyQuestions", "suggestPaths", "readPages"]),
  purposesConfirmed: true,
  locationKey: "legal.providers.locationAnthropic",
  retentionKey: "legal.providers.retentionAnthropic",
  zeroRetention: "no",
  training: "no",
  basisKey: "legal.providers.sccBasis",
  contact: "privacy@anthropic.com",
  checkedOn: "2026-10-10"
});

/**
 * Amazon Bedrock, for OpenAI's GPT-6 Luna (`docs/legal/2026-11-17-provider-contract-facts.md`, read 17 November 2026;
 * the model card and the data pages read again on 20 November 2026). A customer in Romania contracts with Amazon Web
 * Services EMEA SARL, Luxembourg. The gate calls the model through Amazon's United States route only, so it is processed
 * in the United States. OpenAI does not receive the text, and neither company may train on it (Bedrock's terms).
 * Amazon keeps nothing but the requests its abuse filter flags, for up to 30 days; zero data retention exists only on
 * request, which we have not made. Amazon Web Services, Inc. is certified under the EU–US Data Privacy Framework, and
 * the data processing addendum carries the standard contractual clauses. The wording of the row is the owner's
 * (approved 20 November 2026). Listed when the API names company `amazon`. Amazon refuses OpenAI's models for our
 * account, so the API no longer names it for this model and the no-answer list leaves it out
 * (`COMPANIES_NOT_SERVING_US`); the entry and its words stay for the day Amazon serves the model to us.
 */
export const AMAZON_BEDROCK_PROVIDER: ProviderRegisterEntry = Object.freeze({
  ...UNCHECKED_CLOUD,
  key: "amazon",
  // The owner's heading: the company, and whose models it serves us. The page names no model.
  provider: "Amazon (OpenAI models)",
  models: "GPT-6 Luna (OpenAI)",
  entity: "Amazon Web Services EMEA SARL",
  homeCountryKey: "legal.providers.luxembourg",
  // A line-up model like DeepInfra's: role rotation gives it every debate job, and it is among the AIs that write the
  // lists of what to look into before a debate starts.
  purposes: Object.freeze<ProviderPurpose[]>([...UNCHECKED_CLOUD.purposes, "suggestPaths"]),
  purposesConfirmed: true,
  locationKey: "legal.providers.unitedStates",
  retentionKey: "legal.providers.retentionAmazon",
  zeroRetention: "no",
  training: "no",
  basisKey: "legal.providers.basisAmazon",
  contact: "aws-EU-privacy@amazon.com",
  checkedOn: "2026-11-20"
});

/**
 * NanoGPT, for OpenAI's GPT-6 Luna under NanoGPT's own model id. NanoGPT LLC, a company in the United States, receives
 * the text and passes it to another company that runs the model, without naming that company or its country (the row
 * says we have written to NanoGPT to ask); the model cannot be kept inside the European Union. NanoGPT says it keeps no
 * prompts or answers, and our key lets a request go only to a route whose provider declares the same; NanoGPT calls
 * that best effort, since it cannot inspect that provider. So zero retention and training are what NanoGPT declares,
 * not what we could confirm: both read "to confirm". Its published terms name no transfer mechanism, and a data
 * processing agreement exists only on request (the row says we have asked for it). Listed when the API's declared
 * targets reach NanoGPT's address (company `nanogpt`). The site now calls the same model at OpenAI itself
 * (`OPENAI_PROVIDER`), so the API no longer names NanoGPT and the no-answer list leaves it out (`COMPANIES_NOT_SERVING_US`);
 * the entry and its words stay until the NanoGPT route is removed.
 */
export const NANOGPT_PROVIDER: ProviderRegisterEntry = Object.freeze({
  ...UNCHECKED_CLOUD,
  key: "nanogpt",
  // The company, and whose models it serves us. The page names no model.
  provider: "NanoGPT (OpenAI models)",
  models: "GPT-6 Luna (OpenAI)",
  entity: "NanoGPT LLC",
  homeCountryKey: "legal.providers.unitedStates",
  // A line-up model like Amazon's: the same jobs. Privacy 1.6: it is also one of the models that read the web pages a
  // search found (apps/runner/src/web-step.ts, WEB_TOP_READER_MODEL_ORDER), wherever its NanoGPT address is set.
  purposes: Object.freeze<ProviderPurpose[]>([...AMAZON_BEDROCK_PROVIDER.purposes, "readPages"]),
  purposesConfirmed: true,
  locationKey: "legal.providers.locationNanoGpt",
  retentionKey: "legal.providers.retentionNanoGpt",
  zeroRetention: "unconfirmed",
  training: "unconfirmed",
  basisKey: "legal.providers.basisNanoGpt",
  contact: "support@nano-gpt.com",
  checkedOn: "2026-11-28"
});

/**
 * OpenAI, for its own GPT-6 Luna, called at OpenAI's API (`docs/legal/2026-11-17-provider-contract-facts.md`, read 15 December
 * 2026). A customer in the European Economic Area contracts with OpenAI Ireland Ltd, Ireland (OpenAI's data processing addendum).
 * The text is processed in the United States and wherever OpenAI and its subprocessors work: no routing that keeps it inside the
 * European Union is in use. OpenAI keeps API requests and answers for up to 30 days to detect abuse, longer only where the law
 * requires; zero data retention is not switched on. It does not train on them (Services Agreement 4.2; data sharing is off in our
 * account). What OpenAI Ireland passes to other OpenAI companies rests on the EU standard contractual clauses or an adequacy
 * decision (the addendum, section 4.1). The contact is the address OpenAI's privacy policy for Europe and the addendum give.
 * The same jobs as the NanoGPT row it replaces, and second backup of the checks. Listed when the API's declared targets reach OpenAI's address
 * (company `openai`).
 */
export const OPENAI_PROVIDER: ProviderRegisterEntry = Object.freeze({
  ...UNCHECKED_CLOUD,
  key: "openai",
  provider: "OpenAI",
  models: "GPT-6 Luna",
  entity: "OpenAI Ireland Ltd",
  homeCountryKey: "legal.providers.ireland",
  purposes: Object.freeze<ProviderPurpose[]>([...UNCHECKED_CLOUD.purposes, ...BACKUP_CHECKS, "suggestPaths", "readPages"]),
  purposesConfirmed: true,
  locationKey: "legal.providers.locationOpenAi",
  retentionKey: "legal.providers.retentionOpenAi",
  zeroRetention: "no",
  training: "no",
  basisKey: "legal.providers.basisOpenAi",
  contact: "privacy@openai.com",
  checkedOn: "2026-12-15"
});

/**
 * Google's Gemini API, paid tier only, as the private preview uses it (Gemini 3.8 Flash), checked
 * 10 October 2026: for a billing address in Romania the contracting entity is Google Cloud EMEA
 * Limited (Google Contracting Entity page, "Gemini API Paid Services"); paid prompts and responses
 * are not used to improve Google's products and are logged 55 days for abuse monitoring, in any
 * country where Google or its agents have facilities (Gemini API terms and usage policies); zero
 * data retention is guaranteed only on Vertex AI, not on this API. Google's EU–US Data Privacy
 * Framework listing could not be read, so the transfer basis stays bracketed. Kept for later: no
 * company the API answers maps to it (addition D24), so it shows nowhere today.
 */
export const GOOGLE_PREVIEW_PROVIDER: ProviderRegisterEntry = Object.freeze({
  ...UNCHECKED_CLOUD,
  key: "gemini",
  provider: "Google",
  models: "Gemini 3.8 Flash",
  entity: "Google Cloud EMEA Limited",
  homeCountryKey: "legal.providers.ireland",
  locationKey: "legal.providers.locationGoogle",
  retentionKey: "legal.providers.retentionGoogle",
  zeroRetention: "no",
  training: "no",
  basisKey: "legal.providers.usBasis",
  contact: "legal-notices@google.com",
  checkedOn: "2026-10-10"
});

/**
 * The web search provider the debate models ask questions through (owner, 2026-10-26: "our models will ask
 * questions via Perplexity"; Terms §8, Privacy Policy §5). Not one of the API's declared targets yet, so it is
 * listed on every answer rather than when the API names it (owner, 2026-10-27: always listed). Perplexity AI, Inc.
 * is the US company behind the API. The runner calls its Search API (`POST https://api.perplexity.ai/search`,
 * `packages/providers/src/perplexity-search.ts`).
 *
 * Perplexity's Search Addendum overrides its API Terms for that endpoint
 * (`docs/legal/2026-11-17-provider-contract-facts.md`, read 17 November 2026): Perplexity may keep the search
 * questions and results and use them for its own business, including to improve and develop its products, and the
 * API Terms' promises of no training and of zero retention do not cover search. So this row says "Yes" to training
 * and "No" to zero retention, unlike every model provider's row.
 *
 * The rest is from its Data Processing Addendum (last updated 13 August 2026), its API Terms and its trust centre
 * (`docs/legal/2026-11-16-deepinfra-perplexity-facts.md`, read 16 November 2026): no processing region is named,
 * and every subprocessor the trust centre lists is in the United States; transfers under the EU standard
 * contractual clauses (addendum section 11, Modules 2 and 3), with no mention of the EU–US Data Privacy Framework.
 * The contact is the address the API Terms give for notices.
 */
export const PERPLEXITY_PROVIDER: ProviderRegisterEntry = Object.freeze({
  ...UNCHECKED_CLOUD,
  key: "perplexity",
  provider: "Perplexity",
  models: "",
  entity: "Perplexity AI, Inc.",
  purposes: Object.freeze<ProviderPurpose[]>(["search"]),
  purposesConfirmed: true,
  locationKey: "legal.providers.locationPerplexity",
  retentionKey: "legal.providers.retentionPerplexity",
  zeroRetention: "no",
  training: "yes",
  basisKey: "legal.providers.sccBasis",
  contact: "legal-notices@perplexity.ai",
  checkedOn: "2026-11-17"
});

/**
 * Privacy 3.15: the Register also lists the payment provider, NETOPIA Payments, the one row
 * that is not an AI provider. What it receives with each payment is
 * `buildHostedStartBody` / `buildSavedCardChargeBody` (packages/payments-netopia/src/requests.ts), the same list as
 * Privacy Policy §5. Where it keeps data (in data centres in the EU, one of them in Romania, none outside the EU) and
 * how long (5 years from each payment, then deleted automatically, and that it does not store full card details) come
 * from NETOPIA's written answer to the company and from its notice for payers
 * (netopia-payments.com/nota-de-informare-gdpr-platitori, "Stocarea datelor" and "Ce date personale prelucrăm"). The
 * privacy contact is from that notice and its privacy policy (netopia-payments.com/politica-de-confidentialitate).
 * Both pages name NETOPIA Financial Services S.A. in Romania and say it acts as a controller when it processes a
 * payment; the name has not been compared with the contract. Romania is in the EU, so no transfer basis is needed.
 * Zero data retention and training are facts about AI providers: "not applicable". Listed on every answer, after the
 * AI rows (`legalRegister`).
 */
export const NETOPIA_PROVIDER: ProviderRegisterEntry = Object.freeze({
  key: "netopia",
  provider: "NETOPIA Payments",
  nameKey: null,
  models: "",
  modelsKey: null,
  entity: "NETOPIA Financial Services S.A.",
  homeCountryKey: "legal.providers.romania",
  purposes: Object.freeze<ProviderPurpose[]>(["payments"]),
  purposesConfirmed: true,
  locationKey: "legal.providers.locationNetopia",
  retentionKey: "legal.providers.retentionNetopia",
  zeroRetention: "notApplicable",
  training: "notApplicable",
  basisKey: "legal.providers.euBasis",
  contact: "gdpr@netopia.ro",
  checkedOn: "2026-11-28"
});

/**
 * Addition D24 (owner's answer to Q-L6, 2026-10-22: providers only, not the models, listed automatically): the
 * reviewed catalogue, keyed by the company keys the API answers on `GET /v1/public/ai-providers`
 * (`providerCompaniesOfTargets`, `PROVIDER_COMPANY_HOSTS` in `@debateai/providers`), in the order the page shows
 * them. A person checks each row's facts; only the choice of rows is automatic.
 */
const REVIEWED_PROVIDER_COMPANIES = Object.freeze([
  ["anthropic", ANTHROPIC_PREVIEW_PROVIDER],
  ["deepinfra", DEEPINFRA_PROVIDER],
  ["amazon", AMAZON_BEDROCK_PROVIDER],
  ["nanogpt", NANOGPT_PROVIDER],
  ["openai", OPENAI_PROVIDER]
] as const);
const REVIEWED_COMPANY_KEYS: ReadonlySet<string> = new Set(REVIEWED_PROVIDER_COMPANIES.map(([company]) => company));
/**
 * The reviewed companies the site uses for none of its models: Amazon, whose one reviewed model (OpenAI's GPT-6 Luna) it
 * refuses for the account, and NanoGPT, whose one (the same model) the site now calls at OpenAI itself. The website's own copy
 * of the providers' mark (`notServedToUs` on the model's row in `@debateai/providers`; this bundle does not import that
 * package, and tests/render/preview-provider-register.test.tsx keeps the two equal). No new settings version can seat such a
 * company's model: the API leaves it out of its answer, and the no-answer list leaves it out too. Named by the API, it still
 * gets its checked row.
 */
const COMPANIES_NOT_SERVING_US: ReadonlySet<string> = new Set(["amazon", "nanogpt"]);
/** The prefix the API gives a public host no catalogue row knows yet (ruling R20). */
const HOST_COMPANY_PREFIX = "host:";

/**
 * Ruling R20: a company the catalogue does not know yet (a hosted vendor nobody has reviewed) is still shown, headed
 * by its host name, with every fact "[to confirm]" and "[not checked yet]" (existing keys only), so the page never
 * hides a company that receives text. Ruling R35: its transfer basis is "[to confirm]" too, never the bracketed US
 * wording — nobody knows where an unchecked company is.
 */
function uncheckedCompanyEntry(company: string): ProviderRegisterEntry {
  const name = company.startsWith(HOST_COMPANY_PREFIX) ? company.slice(HOST_COMPANY_PREFIX.length) : company;
  return Object.freeze({
    ...UNCHECKED_CLOUD,
    key: company,
    provider: name,
    models: "",
    entity: "[…]",
    homeCountryKey: "legal.providers.unconfirmed",
    basisKey: "legal.providers.unconfirmed",
    purposesConfirmed: false
  });
}

/**
 * The AI Provider Register, in the order `/providers` shows it (addition D24, owner 2026-10-22: "providers only,
 * not the models, listed automatically"). `companies` is the API's answer (`readAiProviderCompanies`): the
 * companies its declared provider targets reach. Each reviewed company it names gets its checked row, Anthropic
 * then DeepInfra then Amazon then NanoGPT then OpenAI; each other company (`host:<hostname>`) one unchecked row headed by its host
 * name, sorted; the support chat's model always last. No answer (`null`) or an empty list lists the whole reviewed
 * catalogue but the companies that serve none of the site's models to us (`COMPANIES_NOT_SERVING_US`): a legal page
 * discloses rather than hides, and no text goes to those. No row names a model, so a model or line-up change never
 * changes the page, and the hosted cloud rows (`MODEL_PROVIDERS`: OpenAI, xAI, Google, the own-servers Qwen) never
 * show, since no declared target reaches them. Perplexity (`PERPLEXITY_PROVIDER`) is always listed, just before the
 * support chat's model, and never twice. Never throws.
 */
export function providerRegister(companies: readonly string[] | null): readonly ProviderRegisterEntry[] {
  const named = companies === null || companies.length === 0
    ? null
    : new Set(companies.filter((company) => typeof company === "string" && company.length > 0));
  const reviewed = REVIEWED_PROVIDER_COMPANIES
    .filter(([company]) => named === null || named.size === 0 ? !COMPANIES_NOT_SERVING_US.has(company) : named.has(company))
    .map(([, entry]) => entry);
  const unchecked = named === null ? [] : [...named]
    .filter((company) => !REVIEWED_COMPANY_KEYS.has(company) && company !== PERPLEXITY_PROVIDER.key).sort()
    .map(uncheckedCompanyEntry);
  // The checks (of a synthesis, of a debate's public text before it goes public, of a question and of a report) first
  // call Claude Haiku 5.5 on Anthropic's API, the model and contract the support chat uses. When the Anthropic row is
  // not shown, the support chat's row names every check, so the Register still names their recipient. The same holds
  // for the two jobs before a debate starts that run on Claude Haiku 5.5, and for reading the web pages a search found.
  const support = reviewed.includes(ANTHROPIC_PREVIEW_PROVIDER)
    ? SUPPORT_PROVIDER
    : Object.freeze({ ...SUPPORT_PROVIDER, purposes: Object.freeze<ProviderPurpose[]>(["synthesisCheck", "publicationCheck", "questionCheck", "reportCheck", "clarifyQuestions", "suggestPaths", "readPages", "support"]) });
  return Object.freeze([...reviewed, ...unchecked, PERPLEXITY_PROVIDER, support]);
}

/**
 * What `/providers` shows (Privacy 3.15): the AI Provider Register (`providerRegister`), then the payment provider,
 * which is not an AI provider and is listed on every answer. Never throws.
 */
export function legalRegister(companies: readonly string[] | null): readonly ProviderRegisterEntry[] {
  return Object.freeze([...providerRegister(companies), NETOPIA_PROVIDER]);
}

export type TermsVersion = Readonly<{
  version: string;
  noteKey: string;
  current: boolean;
  /** The text's page, or null for a version that was never published as a text of its own. */
  href: string | null;
}>;

/**
 * Every version of the terms, newest first. Version 1.0 is the first published text: the drafts before launch, numbered
 * up to 1.5, were never offered to the public, so the count starts again at launch (owner's decision of 4 December 2026)
 * and keeps no archive of them. When the terms change, the version they replace gets a row that links to its archived
 * English text, by that text's sha256.
 */
export const TERMS_VERSIONS: readonly TermsVersion[] = Object.freeze([
  { version: "1.0", noteKey: "legal.versions.v2.note", current: true, href: "/terms" }
]);
