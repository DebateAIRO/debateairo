import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SELLER_COMPANY, type SellerCompany } from "@debateai/billing-core";
import type { PriceCurrency } from "@debateai/billing-core";
import { escapeMailHtml, renderMailFrame, type FrameBlock, type FrameWords } from "./frame.js";
import { noticeBlocksOf } from "./notice.js";
import { MAIL_LOCALES, mailDirectionOf, mailLocaleOf, type MailLocale } from "./locales.js";
import {
  MAIL_TEMPLATES,
  type MailAttachmentFact,
  type MailParamCondition,
  type MailParamKind,
  type MailParamTest,
  type MailSentence,
  type MailTemplateDefinition,
  type MailTemplateId
} from "./templates.js";

/** A refusal with a code; `detail` names a param or a catalogue key, never a value. */
export class MailTemplateError extends Error {
  readonly code: string;
  constructor(code: string, detail?: string) {
    super(detail === undefined ? code : `${code}:${detail}`);
    this.name = "MailTemplateError";
    this.code = code;
  }
}

export type RenderedMail = Readonly<{ subject: string; text: string; html: string }>;

/**
 * The three company facts the emails print (Terms §1). Their one source is `COMPANY` (apps/ui/lib/legal/pages.ts,
 * ruling R3-4), which a package cannot import; the API and the mail read its one mirror, P6a's `SELLER_COMPANY`
 * (`@debateai/billing-core`), held equal to it by tests/unit/billing-seller-company.test.tsx.
 */
export type CompanyFacts = Readonly<{
  legalName: string; registeredOffice: string; emailGeneral: string;
  /** The name the product goes by, printed at the top of every mail. */
  tradingName: string;
  /** Where a question about a moderation decision goes; those mails are answered there too. */
  emailAuthorities: string;
}>;

export function companyFactsOf(company: SellerCompany): CompanyFacts {
  return Object.freeze({
    legalName: company.legalName,
    registeredOffice: company.registeredOffice,
    emailGeneral: company.emails.general,
    tradingName: company.tradingNames[0] ?? company.legalName,
    emailAuthorities: company.emails.authorities
  });
}

type Catalogue = Readonly<Record<string, string>>;
/** A piece of a sentence. A link's `label` is the words it is shown as; without one the address itself is shown. */
type Segment = Readonly<{ kind: "text" | "link" | "block"; value: string; label?: string }>;

const PLAN_IDS: ReadonlySet<string> = new Set(["FREE", "PLUS", "PRO", "MAX"]);
/**
 * What a catalogue sentence may hold besides words: `{name}`, a param's value, and `[words]({name})`, the same words
 * as a link to a url param. The second form keeps a long address out of the sentence.
 */
const PLACEHOLDER = /\[([^\]\n]+)\]\(\{([A-Za-z][A-Za-z0-9_]*)\}\)|\{([A-Za-z][A-Za-z0-9_]*)\}/g;

export function mailMessagesDirectory(): string {
  const url = new URL("../messages/", import.meta.url);
  // C12: a jsdom test environment rewrites import.meta.url to a non-file URL (TOOLING-TRAPS, 2026-09-01); the account copy
  // (copyOf) then reads the catalogue from the lane root. Node ESM always carries a file URL, so production never takes this.
  return url.protocol === "file:" ? fileURLToPath(url) : join(process.cwd(), "packages/mail-templates/messages/");
}

/** One flat string table of this package's `messages/` (also read by order-text.ts); refuses anything else. */
export function readStringTable(directory: string, relativePath: string): Catalogue {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(directory, relativePath), "utf8"));
  } catch {
    throw new MailTemplateError("MAIL_TEMPLATE_CATALOGUE_INVALID", relativePath);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)
    || Object.values(parsed).some((value) => typeof value !== "string" || value.trim() === "")) {
    throw new MailTemplateError("MAIL_TEMPLATE_CATALOGUE_INVALID", relativePath);
  }
  return Object.freeze({ ...(parsed as Record<string, string>) });
}

export function loadMailCatalogues(directory: string = mailMessagesDirectory()): Readonly<Record<MailLocale, Catalogue>> {
  return Object.freeze(Object.fromEntries(
    MAIL_LOCALES.map((locale) => [locale, readStringTable(directory, `${locale}/mail.json`)])
  )) as Readonly<Record<MailLocale, Catalogue>>;
}

type LoadedCatalogues = Readonly<{
  mail: Readonly<Record<MailLocale, Catalogue>>;
  owner: Catalogue;
}>;

let loaded: LoadedCatalogues | null = null;

/**
 * The catalogues, read on the FIRST render and then kept. Never at import: apps/api imports this package in every
 * mode, and a malformed catalogue must only ever stop a billing email (the EMAIL job retries it), never the API's boot
 * in local mode or with billing off. A failed read is not kept, so the next render tries again once the file is fixed.
 */
function catalogues(): LoadedCatalogues {
  if (loaded === null) {
    const directory = mailMessagesDirectory();
    loaded = Object.freeze({
      mail: loadMailCatalogues(directory),
      owner: readStringTable(directory, "en/owner.json")
    });
  }
  return loaded;
}

/** The company facts the emails print (Terms §1), from SELLER_COMPANY, the one mirror of COMPANY (ruling R3-4). */
export function companyFacts(): CompanyFacts {
  return companyFactsOf(SELLER_COMPANY);
}

export type MailRenderOptions = Readonly<{
  /** What the message really carries (`mailAttachmentFactsOf`). Absent: nothing, so no sentence claims an attachment. */
  attached?: ReadonlySet<MailAttachmentFact>;
}>;

function invalid(name: string): MailTemplateError {
  return new MailTemplateError("MAIL_TEMPLATE_PARAM_INVALID", name);
}

/**
 * Spec 2026-10-05 §2.16.5: an email's amounts are in its charge's currency, `params.currency`, which any template with
 * an amount accepts without declaring it (one that prints the code, as O2_REFUND_DUE does, declares it too). An email
 * queued before Part C names none: it was in US dollars.
 */
const AMOUNT_CURRENCY_PARAM = "currency";
const PRICE_CURRENCIES: ReadonlySet<string> = new Set<PriceCurrency>(["USD", "EUR", "RON"]);

function amountCurrencyOf(params: Readonly<Record<string, string>>): PriceCurrency {
  const value = params[AMOUNT_CURRENCY_PARAM];
  if (value === undefined) return "USD";
  if (!PRICE_CURRENCIES.has(value)) throw invalid(AMOUNT_CURRENCY_PARAM);
  return value as PriceCurrency;
}

/**
 * The zone an email prints its dates and times in, `params.timeZone`, which any template with a datetime param accepts
 * without declaring it, as it accepts the currency. A withdrawal's acknowledgement names the buyer's zone, so the time
 * of the statement reads as the buyer's clock read it. Absent: UTC, with no label, as before (the data-export email's
 * sentence names UTC itself).
 */
const TIME_ZONE_PARAM = "timeZone";
const TIME_ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/u;

function timeZoneOf(params: Readonly<Record<string, string>>): string | null {
  const value = params[TIME_ZONE_PARAM];
  if (value === undefined) return null;
  if (value.length > 64 || !TIME_ZONE_SHAPE.test(value)) throw invalid(TIME_ZONE_PARAM);
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
  } catch {
    throw invalid(TIME_ZONE_PARAM);
  }
  return value;
}

/**
 * The offset of `zone` at `at`, named the same way in every language so the reader can always work out the instant:
 * "GMT+2", "GMT+3", "GMT" for a zone on Greenwich time, and "UTC" for UTC itself.
 */
function offsetName(at: Date, zone: string): string {
  if (zone === "UTC" || zone === "Etc/UTC") return "UTC";
  const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
    .formatToParts(at).find((entry) => entry.type === "timeZoneName");
  return part?.value ?? zone;
}

/**
 * The one url rule of the emails: an https link with no user or password, in its canonical form (`URL#toString`), at
 * most 2,048 characters. Returns that canonical form, or null when the value is not such a link. A url param renders
 * only when it already equals its canonical form, so a caller holding a foreign link passes it through this first.
 */
export function mailLinkOf(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  const canonical = url.toString();
  return canonical.length <= 2_048 ? canonical : null;
}

/**
 * The tag a mail writes its dates in. Owner's answer to question 5 (5 Nov 2026) and its follow-up: dates the server
 * writes follow the pages, so English is day first on the 24-hour clock ("29 October 2026, 14:30"); every other
 * language keeps its own order.
 */
function dateTagOf(locale: MailLocale): string {
  return locale === "en" ? "en-GB" : locale;
}

/** The shown segment of a param, or null for a flag (checked, never printed). */
function formatParam(
  kind: MailParamKind, name: string, value: string, locale: MailLocale, catalogue: Catalogue, currency: PriceCurrency,
  timeZone: string | null
): Segment | null {
  switch (kind) {
    case "plan": {
      const label = PLAN_IDS.has(value) ? catalogue[`mail.plan.${value}`] : undefined;
      if (label === undefined) throw invalid(name);
      return { kind: "text", value: label };
    }
    case "amount":
      if (!/^\d{1,9}\.\d{2}$/.test(value)) throw invalid(name);
      return { kind: "text", value: new Intl.NumberFormat(locale, { style: "currency", currency }).format(Number(value)) };
    case "date": {
      const at = new Date(value);
      if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(value) || !Number.isFinite(at.getTime())) throw invalid(name);
      return { kind: "text", value: new Intl.DateTimeFormat(dateTagOf(locale), { dateStyle: "long", timeZone: "UTC" }).format(at) };
    }
    case "datetime": {
      const at = new Date(value);
      if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(value) || !Number.isFinite(at.getTime())) throw invalid(name);
      const zone = timeZone ?? "UTC";
      // A named zone is printed with its offset, so the instant can be read back from the email alone.
      const label = timeZone === null ? "" : ` (${offsetName(at, timeZone)})`;
      if (locale !== "en" && locale !== "ro") {
        // CLDR supplies the join and any words around the time (for example Arabic "في" and Hindi "बजे").
        return { kind: "text", value: new Intl.DateTimeFormat(locale, {
          dateStyle: "long", timeStyle: "short", hourCycle: "h23", timeZone: zone
        }).format(at) + label };
      }
      // Q5 pins the English comma; the existing Romanian export mail contract also pins that form.
      const date = new Intl.DateTimeFormat(dateTagOf(locale), { dateStyle: "long", timeZone: zone }).format(at);
      const time = new Intl.DateTimeFormat(dateTagOf(locale), { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone }).format(at);
      return { kind: "text", value: `${date}, ${time}${label}` };
    }
    case "url":
      // A canonical serialisation holds no whitespace, so this is the rule's whole check.
      if (mailLinkOf(value) !== value) throw invalid(name);
      return { kind: "link", value };
    case "count":
      if (!/^\d{1,4}$/.test(value)) throw invalid(name);
      return { kind: "text", value: new Intl.NumberFormat(locale).format(Number(value)) };
    case "text":
      if (value.length === 0 || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) throw invalid(name);
      return { kind: "text", value };
    case "block":
      if (value.length === 0 || value.length > 65_536 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value)) throw invalid(name);
      return { kind: "block", value };
    case "notice":
      // Read where it is drawn: its blocks are no words a sentence could print, so a sentence naming it fails as CATALOGUE_INVALID.
      return null;
    case "flag":
      if (value !== "true" && value !== "false") throw invalid(name);
      // Left out of the values on purpose: a catalogue sentence that printed {flag} fails as CATALOGUE_INVALID.
      return null;
    default:
      return exhaustive(kind);
  }
}

function exhaustive(value: never): never {
  throw new MailTemplateError("MAIL_TEMPLATE_PARAM_INVALID", String(value));
}

/** A param condition. The params were already checked, so an amount's only zero spelling is 0.00. */
function paramHolds(test: MailParamTest, raw: string | undefined): boolean {
  switch (test) {
    case "present":
      return raw !== undefined;
    case "true":
      return raw === "true";
    case "nonzero":
      return raw !== undefined && !/^0+\.00$/.test(raw);
    default:
      return exhaustive(test);
  }
}

/** The sentence a param condition picks, following a nested condition on either side; null shows nothing. */
function conditionKey(condition: MailParamCondition, params: Readonly<Record<string, string>>): string | null {
  const picked = paramHolds(condition.test, params[condition.ifParam]) ? condition.then : condition.otherwise;
  return picked === null || typeof picked === "string" ? picked : conditionKey(picked, params);
}

function interpolate(template: string, values: ReadonlyMap<string, Segment>, where: string): Segment[] {
  const segments: Segment[] = [];
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    const name = (match[2] ?? match[3])!;
    const segment = values.get(name);
    if (segment === undefined) throw new MailTemplateError("MAIL_TEMPLATE_CATALOGUE_INVALID", `${where}:${name}`);
    // Only a url param can stand behind words.
    if (match[1] !== undefined && segment.kind !== "link") throw new MailTemplateError("MAIL_TEMPLATE_CATALOGUE_INVALID", `${where}:${name}`);
    segments.push(
      { kind: "text", value: template.slice(last, match.index) },
      match[1] === undefined ? segment : { kind: "link", value: segment.value, label: match[1] }
    );
    last = match.index + match[0].length;
  }
  segments.push({ kind: "text", value: template.slice(last) });
  return segments;
}

const escapeHtml = escapeMailHtml;

/** The plain part writes a worded link as its words and then the address in brackets. */
const asText = (segments: readonly Segment[]): string => segments.map((segment) =>
  segment.kind === "link" && segment.label !== undefined ? `${segment.label} (${segment.value})` : segment.value
).join("");
const asHtml = (segments: readonly Segment[]): string => segments.map((segment) =>
  segment.kind === "link"
    ? `<a href="${escapeHtml(segment.value)}">${escapeHtml(segment.label ?? segment.value)}</a>`
    : escapeHtml(segment.value)
).join("");

function merchantValues(company: CompanyFacts): Array<[string, Segment]> {
  return [
    ["merchantName", { kind: "text", value: company.legalName }],
    ["merchantAddress", { kind: "text", value: company.registeredOffice }],
    ["merchantEmail", { kind: "text", value: company.emailGeneral }],
    ["merchantOfficeEmail", { kind: "text", value: company.emailAuthorities }],
    ["brandName", { kind: "text", value: company.tradingName }]
  ];
}

export function renderMail(
  id: MailTemplateId,
  locale: string,
  params: Readonly<Record<string, string>>,
  options: MailRenderOptions = {}
): RenderedMail {
  const template = (MAIL_TEMPLATES as Readonly<Record<string, MailTemplateDefinition | undefined>>)[id];
  if (template === undefined) throw new MailTemplateError("MAIL_TEMPLATE_UNKNOWN");
  const { mail: mailCatalogues, owner } = catalogues();
  const company = companyFacts();
  const attached: ReadonlySet<MailAttachmentFact> = options.attached ?? new Set();
  const mailLocale: MailLocale = template.catalogue === "owner" ? "en" : mailLocaleOf(locale);
  const catalogue: Catalogue = template.catalogue === "owner"
    ? Object.freeze({ ...mailCatalogues.en, ...owner })
    : mailCatalogues[mailLocale];
  const optional: Readonly<Record<string, MailParamKind>> = template.optional ?? {};
  const showsAmount = Object.values({ ...template.params, ...optional }).includes("amount");
  const showsDateTime = Object.values({ ...template.params, ...optional }).includes("datetime");
  for (const name of Object.keys(params)) {
    if (showsAmount && name === AMOUNT_CURRENCY_PARAM) continue;
    if (showsDateTime && name === TIME_ZONE_PARAM) continue;
    if (!Object.hasOwn(template.params, name) && !Object.hasOwn(optional, name)) {
      throw new MailTemplateError("MAIL_TEMPLATE_PARAM_UNKNOWN", name);
    }
  }
  const currency = amountCurrencyOf(params);
  const timeZone = timeZoneOf(params);
  const values = new Map<string, Segment>(merchantValues(company));
  for (const [name, kind] of Object.entries(template.params)) {
    const raw = params[name];
    if (raw === undefined) throw new MailTemplateError("MAIL_TEMPLATE_PARAM_MISSING", name);
    const segment = formatParam(kind, name, raw, mailLocale, catalogue, currency, timeZone);
    if (segment !== null) values.set(name, segment);
  }
  // An optional param left out has no value, so only a sentence shown when it is present may name it.
  for (const [name, kind] of Object.entries(optional)) {
    const raw = params[name];
    if (raw === undefined) continue;
    const segment = formatParam(kind, name, raw, mailLocale, catalogue, currency, timeZone);
    if (segment !== null) values.set(name, segment);
  }
  const lookup = (key: string): string => {
    const value = catalogue[key] ?? mailCatalogues.en[key];
    if (value === undefined) throw new MailTemplateError("MAIL_TEMPLATE_CATALOGUE_INVALID", key);
    return value;
  };
  const sentence = (key: string): Segment[] => interpolate(lookup(key), values, key);
  const plain = (key: string): string => asText(sentence(key));
  /** The key a sentence resolves to for this mail, or null when it shows nothing. */
  const keyOf = (choice: MailSentence): string | null => {
    if (typeof choice === "string") return choice;
    if ("ifAttached" in choice) {
      // A sentence may say "attached" only when the message carries the file. A missing file's sentence may itself
      // depend on a param (why the file is not there).
      if (attached.has(choice.ifAttached)) return choice.attached;
      return choice.missing === null || typeof choice.missing === "string" ? choice.missing : conditionKey(choice.missing, params);
    }
    return conditionKey(choice, params);
  };
  const wordsOf = (choice: MailSentence): FrameWords | null => {
    const key = keyOf(choice);
    if (key === null) return null;
    const segments = sentence(key);
    return { html: asHtml(segments), text: asText(segments) };
  };
  /** The address of a url param, or null when an optional one was left out: its button is then not shown. */
  const addressOf = (name: string): string | null => {
    const segment = values.get(name);
    if (segment === undefined) return null;
    if (segment.kind !== "link") throw new MailTemplateError("MAIL_TEMPLATE_PARAM_INVALID", name);
    return segment.value;
  };
  const headed = (choice: MailSentence | undefined, fallback: string | null): string | null => {
    if (choice === undefined) return fallback;
    const key = keyOf(choice);
    return key === null ? fallback : plain(key);
  };
  const subjectKey = keyOf(template.subject);
  if (subjectKey === null) throw new MailTemplateError("MAIL_TEMPLATE_CATALOGUE_INVALID", id);
  const subject = plain(subjectKey);
  if (/[\r\n]/.test(subject)) throw new MailTemplateError("MAIL_TEMPLATE_SUBJECT_INVALID");
  const blocks = template.paragraphs.flatMap((paragraph): FrameBlock[] => {
    if (typeof paragraph === "string" || "ifAttached" in paragraph || "ifParam" in paragraph) {
      const words = wordsOf(paragraph);
      return words === null ? [] : [{ kind: "paragraph", ...words }];
    }
    if ("block" in paragraph) {
      const block = values.get(paragraph.block);
      if (block === undefined) throw new MailTemplateError("MAIL_TEMPLATE_PARAM_MISSING", paragraph.block);
      return [{ kind: "pre", value: block.value }];
    }
    if ("notice" in paragraph) {
      try {
        return noticeBlocksOf(params[paragraph.notice] ?? "", { linkOf: mailLinkOf, fallback: plain("mail.common.buttonFallback") });
      } catch {
        throw invalid(paragraph.notice);
      }
    }
    if ("button" in paragraph) {
      const url = addressOf(paragraph.button);
      const label = keyOf(paragraph.label);
      return url === null || label === null ? []
        : [{ kind: "button", label: plain(label), url, fallback: paragraph.bare === true ? null : plain("mail.common.buttonFallback") }];
    }
    if ("link" in paragraph) {
      const url = addressOf(paragraph.link);
      return url === null ? [] : [{ kind: "link", label: plain(paragraph.label), url }];
    }
    if ("code" in paragraph) {
      const code = values.get(paragraph.code);
      if (code === undefined) throw new MailTemplateError("MAIL_TEMPLATE_PARAM_MISSING", paragraph.code);
      return [{ kind: "code", value: code.value }];
    }
    if ("small" in paragraph) {
      const words = wordsOf(paragraph.small);
      return words === null ? [] : [{ kind: "small", ...words }];
    }
    if ("sign" in paragraph) {
      const words = wordsOf(paragraph.sign);
      return words === null ? [] : [{ kind: "sign", ...words }];
    }
    if ("aside" in paragraph) {
      const words = wordsOf(paragraph.body);
      return words === null ? [] : [{ kind: "aside", title: plain(paragraph.aside), ...words }];
    }
    const rows = paragraph.facts.flatMap((row) => {
      const words = wordsOf(row.value);
      return words === null ? [] : [{ label: plain(row.label), ...words }];
    });
    return rows.length === 0 ? [] : [{ kind: "facts", rows }];
  });
  // A mail to the team needs no line on where to ask; a moderation mail is answered by the complaints address.
  const footer = [
    ...(template.catalogue === "owner" ? [] : [plain(template.replyTo === "authorities" ? "mail.common.footerDecision" : "mail.common.footerHelp")]),
    plain("mail.common.footerCompany")
  ];
  const { html, text } = renderMailFrame({
    language: mailLocale,
    direction: mailDirectionOf(mailLocale),
    subject,
    preheader: headed(template.preheader, null),
    brand: company.tradingName,
    headline: headed(template.headline, subject)!,
    blocks,
    footer
  });
  return Object.freeze({ subject, text, html });
}

/**
 * One catalogue value of one locale for the account mail copy (C12.1, D-62): the same loader and the same `en`
 * fallback as `lookup` in `renderMail`. A key missing from the locale and from `en` is refused.
 */
export function copyOf(locale: string, key: string): string {
  const { mail: mailCatalogues } = catalogues();
  const value = mailCatalogues[mailLocaleOf(locale)][key] ?? mailCatalogues.en[key];
  if (value === undefined) throw new MailTemplateError("MAIL_TEMPLATE_CATALOGUE_INVALID", key);
  return value;
}

/** The EU model withdrawal form (Directive 2011/83/EU Annex I(B)) as plain text, attached to M1. */
export function renderWithdrawalForm(locale: string): string {
  const { mail: mailCatalogues } = catalogues();
  const catalogue = mailCatalogues[mailLocaleOf(locale)];
  const values = new Map<string, Segment>(merchantValues(companyFacts()));
  const line = (key: string): string => asText(interpolate(catalogue[key] ?? mailCatalogues.en[key] ?? "", values, key));
  return [
    line("mail.withdrawalForm.title"), "",
    line("mail.withdrawalForm.instruction"), "",
    line("mail.withdrawalForm.to"), "",
    line("mail.withdrawalForm.notice"), "",
    line("mail.withdrawalForm.orderedOn"),
    line("mail.withdrawalForm.name"),
    line("mail.withdrawalForm.address"),
    line("mail.withdrawalForm.signature"),
    line("mail.withdrawalForm.date"),
    ""
  ].join("\n");
}
