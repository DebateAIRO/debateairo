import type { ReactNode } from "react";
import { CookiePreferencesButton } from "@/components/legal/CookiePreferencesButton";
import { CardGo, cx, Facts, Tile, type IconName, type TileKind } from "@/components/ui/kit";
import type { LocaleCode } from "@/lib/i18n/locales";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import type { LegalDocument } from "@/lib/legalDocument";
import {
  ADR_URL,
  AI_JOBS,
  COMPANY,
  HOSTING_PROVIDER,
  isUnverified,
  LEGAL_BROWSER_STORAGE,
  LEGAL_COOKIES,
  LEGAL_PAGES,
  PROVIDER_KINDS,
  TERMS_VERSIONS,
  type AiJob,
  type LegalInventoryItem,
  type LegalPageKey,
  type ProviderKind,
  type ProviderRegisterEntry
} from "@/lib/legal/pages";
import { REGISTER_CHANGES, type RegisterChange } from "@/lib/legal/registerChanges";
import { InventoryTable, KvTable, LegalDocBlocks, TellLine, TileHeading } from "./LegalDocBlocks";

export { LegalParagraphText, withNames } from "./LegalDocBlocks";

/**
 * The bodies of the legal pages (build/app/screens/50-legal.js). Server components with no state: each one turns data —
 * a generated legal document, or the facts in `lib/legal/pages.ts` — into the design's numbered sections, tables and
 * cards. The words are the catalogues' and the documents' own; only how they are drawn follows the design.
 */

/** A numbered section (kit `sec`): the number in the margin, as the text is cited by it, and its anchor. */
function LegalSection({ no, title, className, children }: { no: string; title: string; className?: string; children: ReactNode }) {
  return (
    <section className={cx("sec", className)} id={`legal-section-${no}`} aria-labelledby={`legal-section-${no}-title`}>
      <span className="secNo" aria-hidden="true">
        {no}
      </span>
      <div>
        <h2 id={`legal-section-${no}-title`}>{title}</h2>
        {children}
      </div>
    </section>
  );
}

/**
 * An email address: a link once it is verified, plain bracketed text until then (R4). Facts are
 * isolated in `<bdi>` (the language switcher's precedent) so a left-to-right value keeps its order
 * on a right-to-left page instead of becoming `[…/…/J40]`.
 */
function Email({ address }: { address: string }) {
  return <bdi>{isUnverified(address) ? address : <a href={`mailto:${address}`}>{address}</a>}</bdi>;
}

/** A catalogue sentence whose placeholders are facts, each fact isolated in `<bdi>`. */
function withFacts(template: string, facts: Readonly<Record<string, string>>): ReactNode[] {
  const parts = template.split(/(\{[A-Za-z][A-Za-z0-9_]*\})/);
  const factOf = (part: string | undefined): string | undefined => {
    const name = /^\{(.+)\}$/.exec(part ?? "")?.[1];
    return name !== undefined && Object.hasOwn(facts, name) ? facts[name] : undefined;
  };
  return parts.map((part, index) => {
    const fact = factOf(part);
    if (fact !== undefined) return <bdi key={index}>{fact}</bdi>;
    // A fact that ends in its own full stop ("… S.R.L.") also ends the sentence: no second stop after it.
    return factOf(parts[index - 1])?.endsWith(".") === true && part.startsWith(".") ? part.slice(1) : part;
  });
}

/** "Romanian and English", in the reader's language, from the locale codes in `COMPANY`. */
function languageList(locale: LocaleCode): string {
  const names = new Intl.DisplayNames([locale], { type: "language" });
  const list = new Intl.ListFormat([locale], { type: "conjunction" }).format(
    COMPANY.languages.map((code) => names.of(code) ?? code)
  );
  return list.charAt(0).toLocaleUpperCase(locale) + list.slice(1);
}

/** "Where to read more": four small cards, each the way into a page, with the tile of that page. */
const READ_MORE: ReadonlyArray<readonly [LegalPageKey, IconName]> = [
  ["terms", "doc"],
  ["privacy", "lock"],
  ["cookies", "key"],
  ["providers", "send"]
];

/**
 * The legal notice (`/legal`): the company and seller details every user is shown. Every fact —
 * names, numbers, addresses, languages — comes from `COMPANY`; the catalogues carry only the
 * labels and the sentences around them.
 */
export function LegalNoticeBody({
  legalCatalog,
  chromeCatalog,
  locale,
  billingOn = false
}: {
  legalCatalog: MessageCatalog;
  chromeCatalog: MessageCatalog;
  locale: LocaleCode;
  /** Paid plans (P21, R3-4): §01 names the seller, §04 and §05 describe the paid plans. Off: the free-product text. */
  billingOn?: boolean;
}) {
  const [product = COMPANY.legalName] = COMPANY.tradingNames;
  const vat =
    COMPANY.vat.kind === "registered"
      ? COMPANY.vat.number
      : t(legalCatalog, COMPANY.vat.kind === "not-registered" ? "legal.notice.company.vatNone" : "legal.notice.company.vatUnconfirmed");
  const companyRows: ReadonlyArray<readonly [string, string]> = [
    ["legal.notice.company.name", COMPANY.legalName],
    ["legal.notice.company.tradingNames", COMPANY.tradingNames.join(" · ")],
    ["legal.notice.company.office", COMPANY.registeredOffice],
    ["legal.notice.company.register", COMPANY.tradeRegisterNo],
    ["legal.notice.company.cui", COMPANY.cui],
    ["legal.notice.company.vat", vat],
    ["legal.notice.company.capital", COMPANY.shareCapital],
    ["legal.notice.company.representative", COMPANY.representative],
    ["legal.notice.company.hosting", t(legalCatalog, "legal.notice.company.hostingValue", { name: HOSTING_PROVIDER })]
  ];
  const contactRows: ReadonlyArray<readonly [string, string, string]> = [
    ["legal.notice.contact.authorities", "legal.notice.contact.authoritiesFor", COMPANY.emails.authorities],
    ["legal.notice.contact.users", "legal.notice.contact.usersFor", COMPANY.emails.general],
    ["legal.notice.contact.legal", "legal.notice.contact.legalFor", COMPANY.emails.legal],
    ["legal.notice.contact.privacy", "legal.notice.contact.privacyFor", COMPANY.emails.privacy],
    ["legal.notice.contact.reports", "legal.notice.contact.reportsFor", COMPANY.emails.reports]
  ];

  return (
    <>
      <LegalSection no="01" title={t(legalCatalog, "legal.notice.s01.title")}>
        <p>
          {withFacts(t(legalCatalog, "legal.notice.s01.body"), {
            product,
            company: COMPANY.legalName
          })}
        </p>
        {billingOn ? <p>{withFacts(t(legalCatalog, "legal.notice.s01.seller"), { company: COMPANY.legalName })}</p> : null}
        <KvTable rows={companyRows.map(([labelKey, value]) => [t(legalCatalog, labelKey), <bdi>{value}</bdi>, labelKey] as const)} />
      </LegalSection>

      <LegalSection no="02" title={t(legalCatalog, "legal.notice.s02.title")}>
        <TellLine>{t(legalCatalog, "legal.notice.s02.body")}</TellLine>
        <KvTable
          rows={[
            ...contactRows.map(
              ([labelKey, forKey, address]) =>
                [
                  t(legalCatalog, labelKey),
                  <>
                    <Email address={address} />
                    <span className="lg-sub">{t(legalCatalog, forKey)}</span>
                  </>,
                  labelKey
                ] as const
            ),
            [
              t(legalCatalog, "legal.notice.contact.phone"),
              <bdi>{isUnverified(COMPANY.phone) ? COMPANY.phone : <a href={`tel:${COMPANY.phone.replace(/\s/g, "")}`}>{COMPANY.phone}</a>}</bdi>,
              "legal.notice.contact.phone"
            ] as const,
            [t(legalCatalog, "legal.notice.contact.phoneHours"), t(legalCatalog, "legal.notice.contact.phoneHoursValue"), "legal.notice.contact.phoneHours"] as const,
            [t(legalCatalog, "legal.notice.contact.languages"), languageList(locale), "legal.notice.contact.languages"] as const
          ]}
        />
      </LegalSection>

      <LegalSection no="03" title={t(legalCatalog, "legal.notice.s03.title")}>
        <p>{withFacts(t(legalCatalog, "legal.notice.s03.body"), { product })}</p>
        <p>
          <a href="/ai-transparency">{t(chromeCatalog, "chrome.aiTransparency")}</a>
        </p>
      </LegalSection>

      <LegalSection no="04" title={t(legalCatalog, "legal.notice.s04.title")}>
        {billingOn ? (
          <>
            <p>{t(legalCatalog, "legal.notice.s04.bodyPaid")}</p>
            <p>{t(legalCatalog, "legal.notice.s04.payments")}</p>
            <p className="lg-links">
              <a href="/pricing">{t(legalCatalog, "legal.notice.s04.pricingLink")}</a>
              <a href="/cancel">{t(legalCatalog, "legal.notice.s04.cancelLink")}</a>
            </p>
          </>
        ) : (
          <p>{withFacts(t(legalCatalog, "legal.notice.s04.body"), { product })}</p>
        )}
      </LegalSection>

      <LegalSection no="05" title={t(legalCatalog, "legal.notice.s05.title")}>
        <p>{t(legalCatalog, billingOn ? "legal.notice.s05.bodyPaid" : "legal.notice.s05.body")}</p>
        <p className="lg-links">
          {billingOn ? <a href="/withdraw">{t(legalCatalog, "legal.notice.s05.withdrawLink")}</a> : null}
          <a href="/terms#legal-section-13">{t(legalCatalog, "legal.notice.s05.link")}</a>
        </p>
      </LegalSection>

      <LegalSection no="06" title={t(legalCatalog, "legal.notice.s06.title")}>
        <p>{withFacts(t(legalCatalog, "legal.notice.s06.body"), { reports: COMPANY.emails.reports, legal: COMPANY.emails.legal })}</p>
        <p>
          {t(legalCatalog, "legal.notice.s06.adr")}{" "}
          {/* A plain link, as the design draws it: an isolating <bdi> stops the paragraph's balanced wrap (text-wrap: pretty).
              The host is letters and dots, so it keeps its order on a right-to-left page without one. */}
          <a href={ADR_URL}>{new URL(ADR_URL).host}</a>
        </p>
        <p>{t(legalCatalog, "legal.notice.s06.courts")}</p>
        <p>
          <a href="/terms#legal-section-18">{t(legalCatalog, "legal.notice.s06.courtsLink")}</a>
        </p>
      </LegalSection>

      <LegalSection no="07" title={t(legalCatalog, "legal.notice.s07.title")}>
        <ul className="cards two lg-more">
          {READ_MORE.map(([key, icon]) => {
            const page = LEGAL_PAGES.find((candidate) => candidate.key === key);
            if (page === undefined) return null;
            return (
              <li className="card tight" key={key}>
                <span className="row nowrap g12">
                  <Tile icon={icon} kind="tell" size="sm" />
                  <a className="cardLink grow" href={page.href}>
                    {t(chromeCatalog, page.labelKey)}
                  </a>
                  <CardGo />
                </span>
              </li>
            );
          })}
        </ul>
      </LegalSection>
    </>
  );
}

/**
 * The terms of service and the privacy policy: the SAME generated document the sign-up dialogs
 * show, in the reader's locale, so the page and the dialog cannot say different things. Section
 * ids are page-owned (`legal-section-*`), never the dialog's `policy-section-*`. "In short" sits on
 * the blue tint (the one passage a page most wants read).
 */
export function LegalDocumentBody({ document }: { document: LegalDocument }) {
  return (
    <>
      {document.sections.map(({ no, title, blocks }) => (
        <LegalSection no={no} title={title} key={no} className={no === "00" ? "lg-short" : undefined}>
          <LegalDocBlocks docKey={document.key} sectionNo={no} blocks={blocks} />
        </LegalSection>
      ))}
    </>
  );
}

/**
 * One version in a list of versions (kit `versions`): a living card, the whole card one link to that text. The version
 * in force has the blue tile and the "Current" tag; an earlier one a grey clock. A version never published on its own
 * has no link, so it is a still card with no "Read".
 */
function VersionCard({ href, version, current, note, read }: { href: string | null; version: string; current: string | null; note: ReactNode; read: string }) {
  const body = (
    <>
      <Tile icon={current === null ? "clock" : "doc"} kind={current === null ? "" : "tell"} />
      <span className="grow lg-verT">
        <span className="row g12 nowrap">
          <span className="q lg-ver">{version}</span>
          {current === null ? null : <span className="tag tell">{current}</span>}
        </span>
        {note ? <span className="sm t2">{note}</span> : null}
      </span>
    </>
  );
  if (href === null) return <div className="card tight lg-verC">{body}</div>;
  return (
    <a className="card tight lg-verC" href={href}>
      {body}
      <span className="cardMore sm b lg-read">{read}</span>
      <CardGo />
    </a>
  );
}

export { VersionCard as LegalVersionCard };

export function LegalVersionsBody({ legalCatalog }: { legalCatalog: MessageCatalog }) {
  return (
    <>
      <ol className="cards lg-vers">
        {TERMS_VERSIONS.map(({ version, noteKey, current, href }) => (
          <li key={version}>
            <VersionCard
              href={href}
              version={version}
              current={current ? t(legalCatalog, "legal.versions.current") : null}
              note={t(legalCatalog, noteKey)}
              read={t(legalCatalog, "legal.versions.read")}
            />
          </li>
        ))}
      </ol>
      {TERMS_VERSIONS.length === 1 ? <p className="lg-none">{t(legalCatalog, "legal.versions.none")}</p> : null}
    </>
  );
}

/** One /cookies row: the name as the code writes it, then kind, purpose, who receives it, and lifetime. */
function inventoryRows(items: readonly LegalInventoryItem[], legalCatalog: MessageCatalog) {
  return items.map((item) => ({
    name: item.name,
    kind: t(legalCatalog, item.kindKey),
    purpose: t(legalCatalog, item.purposeKey),
    facts: [
      [t(legalCatalog, "legal.cookies.colRecipient"), t(legalCatalog, item.recipientKey)],
      [t(legalCatalog, "legal.cookies.colLasts"), t(legalCatalog, item.lifeKey)]
    ] as const
  }));
}

/**
 * The cookie policy (`/cookies`): the stored items of record, the cookies (`LEGAL_COOKIES`) in one list and
 * the browser-storage keys (`LEGAL_BROWSER_STORAGE`) in another, then how to refuse them and what then stops working.
 * It ends with the bot check: Cloudflare's code is the one thing on our pages that another company runs in the
 * browser. It stores none of the listed items, so it has a paragraph of its own and no row in the tables.
 */
export function LegalCookiesBody({ legalCatalog }: { legalCatalog: MessageCatalog }) {
  // Real tables with their roles written out: each row is laid out as blocks, and Safari then drops a table's meaning;
  // the roles keep each cell named by its column for screen readers (WCAG 1.3.1). The column names are out of sight.
  const head = [
    t(legalCatalog, "legal.cookies.colName"),
    t(legalCatalog, "legal.cookies.colType"),
    t(legalCatalog, "legal.cookies.colPurpose"),
    t(legalCatalog, "legal.cookies.colRecipient"),
    t(legalCatalog, "legal.cookies.colLasts")
  ];
  return (
    <>
      <TellLine>{t(legalCatalog, "legal.cookies.intro")}</TellLine>
      <InventoryTable head={head} rows={inventoryRows(LEGAL_COOKIES, legalCatalog)} />
      <TileHeading icon="download">{t(legalCatalog, "legal.cookies.storageTitle")}</TileHeading>
      <p>{t(legalCatalog, "legal.cookies.storageIntro")}</p>
      <InventoryTable head={head} rows={inventoryRows(LEGAL_BROWSER_STORAGE, legalCatalog)} />
      <p className="lg-end">{t(legalCatalog, "legal.cookies.refuse")}</p>
      <p>{t(legalCatalog, "legal.cookies.refuseEffect")}</p>
      <div className="row lg-acts">
        <CookiePreferencesButton className="btn out" label={t(legalCatalog, "legal.cookies.change")} />
      </div>
      <TileHeading icon="shield">{t(legalCatalog, "legal.cookies.botCheckTitle")}</TileHeading>
      <p>{t(legalCatalog, "legal.cookies.botCheck")}</p>
    </>
  );
}

/** The line each AI job shows in the box above the list. */
const AI_JOB_KEYS: Readonly<Record<AiJob, string>> = {
  questionLanguage: "legal.providers.purpose.questionLanguage",
  clarifyQuestions: "legal.providers.purpose.clarifyQuestions",
  suggestPaths: "legal.providers.purpose.suggestPaths",
  questionCheck: "legal.providers.purpose.questionCheck",
  safeWording: "legal.providers.purpose.safeWording",
  arguments: "legal.providers.purpose.arguments",
  judging: "legal.providers.purpose.judging",
  searchPhrases: "legal.providers.purpose.searchPhrases",
  readPages: "legal.providers.purpose.readPages",
  workingNotes: "legal.providers.purpose.workingNotes",
  story: "legal.providers.purpose.story",
  reports: "legal.providers.purpose.reports",
  digSuggestions: "legal.providers.purpose.digSuggestions",
  synthesisCheck: "legal.providers.purpose.synthesisCheck",
  publicationCheck: "legal.providers.purpose.publicationCheck",
  cleanedVersion: "legal.providers.purpose.cleanedVersion",
  reportCheck: "legal.providers.purpose.reportCheck",
  support: "legal.providers.purpose.support"
};

/** The one job of a company that is not an AI provider, by its kind: the line its entry shows. An AI provider's jobs stand above the list. */
const FIXED_JOB_KEYS: Readonly<Record<Exclude<ProviderKind, "ai">, string>> = {
  search: "legal.providers.purpose.search",
  payments: "legal.providers.purpose.payments"
};

/** The title each kind of company stands under. */
const KIND_KEYS: Readonly<Record<ProviderKind, string>> = {
  ai: "legal.providers.groupAi",
  search: "legal.providers.groupSearch",
  payments: "legal.providers.groupPayments"
};

/** The tile at the head of a company's entry: a model provider talks, search searches, the payment provider is grey. */
const KIND_TILES: Readonly<Record<ProviderKind, readonly [IconName, TileKind]>> = {
  ai: ["chat", "tell"],
  search: ["search", "tell"],
  payments: ["card", ""]
};

const CHANGE_KEYS: Readonly<Record<RegisterChange["kind"], string>> = {
  started: "legal.providers.changes.started",
  added: "legal.providers.changes.added",
  removed: "legal.providers.changes.removed"
};

const FLAG_KEYS: Readonly<Record<ProviderRegisterEntry["zeroRetention"] | ProviderRegisterEntry["training"], string>> = {
  yes: "legal.providers.yes",
  no: "legal.providers.no",
  unconfirmed: "legal.providers.unconfirmed",
  notNeeded: "legal.providers.zeroNotNeeded",
  notApplicable: "legal.providers.notApplicable"
};

/** One company's entry: its name, then a label and a value for each fact Privacy Policy §5 promises, so it stays readable on a phone. */
function ProviderEntry({ legalCatalog, entry }: { legalCatalog: MessageCatalog; entry: ProviderRegisterEntry }) {
  const [icon, tile] = KIND_TILES[entry.kind];
  const rows: ReadonlyArray<readonly [string, ReactNode]> = [
    ["legal.providers.colEntity", <bdi>{entry.entity}</bdi>],
    ["legal.providers.colCountry", t(legalCatalog, entry.homeCountryKey)],
    ...(entry.kind === "ai" ? [] : [["legal.providers.colPurpose", t(legalCatalog, FIXED_JOB_KEYS[entry.kind])] as const]),
    ["legal.providers.colLocation", t(legalCatalog, entry.locationKey)],
    ["legal.providers.colRetention", t(legalCatalog, entry.retentionKey)],
    ["legal.providers.colZeroRetention", t(legalCatalog, FLAG_KEYS[entry.zeroRetention])],
    ["legal.providers.colTraining", t(legalCatalog, FLAG_KEYS[entry.training])],
    ["legal.providers.colBasis", t(legalCatalog, entry.basisKey)],
    ["legal.providers.colContact", <Email address={entry.contact} />],
    ["legal.providers.colChecked", entry.checkedOn === null ? t(legalCatalog, "legal.providers.notChecked") : <bdi>{entry.checkedOn}</bdi>]
  ];
  return (
    <section className="lg-prov" data-provider={entry.key} aria-labelledby={`legal-provider-${entry.key}`}>
      <TileHeading icon={icon} kind={tile} id={`legal-provider-${entry.key}`} level="h3">
        {entry.provider}
      </TileHeading>
      <KvTable rows={rows.map(([labelKey, value]) => [t(legalCatalog, labelKey), value, labelKey] as const)} />
    </section>
  );
}

/**
 * What stands between two company names. Not `Intl.ListFormat`: its lists put nothing between names in Chinese, a bare space in Japanese,
 * Korean, Lithuanian, Russian and Turkish, and an "and" glued to each brand name in Arabic, so two companies would read as one. A comma, as
 * the script writes it, is a list in every language and touches no name.
 */
const NAME_SEPARATORS: Readonly<Partial<Record<LocaleCode, string>>> = { ar: "، ", ja: "、", zh: "、" };

/** The companies added to and removed from the Register, the latest change first, each with the day it went live. */
function RegisterChanges({ legalCatalog, locale, changes }: { legalCatalog: MessageCatalog; locale: LocaleCode; changes: readonly RegisterChange[] }) {
  const separator = NAME_SEPARATORS[locale] ?? ", ";
  /** The change's sentence, each company's name isolated, so that a right-to-left page keeps the names and the commas in order. */
  const words = (kind: RegisterChange["kind"], companies: readonly string[]): ReactNode[] =>
    t(legalCatalog, CHANGE_KEYS[kind]).split(/(\{companies\})/u).flatMap((part): ReactNode[] =>
      part === "{companies}" ? companies.flatMap((name, index) => [...(index === 0 ? [] : [separator]), <bdi key={name}>{name}</bdi>]) : [part]);
  return (
    <section className="lg-changes" aria-labelledby="legal-provider-changes">
      <h2 className="h-sec lg-h" id="legal-provider-changes">{t(legalCatalog, "legal.providers.changes.title")}</h2>
      <KvTable
        rows={[...changes].reverse().map(({ date, kind, companies }, index) => [
          <time dateTime={date} key="date">{formatDate(locale, date, { dateStyle: "long", timeZone: "UTC" })}</time>,
          words(kind, companies),
          `${date}-${kind}-${index}`
        ] as const)}
      />
    </section>
  );
}

/**
 * The Provider Register (`/providers`), which Privacy Policy §5 makes part of the policy. The jobs the AI providers do stand once, in a
 * box above the list, because any of them may do any of these jobs: no AI provider's entry names one. Under it the companies stand by what
 * they are (AI, web search, payments), and the web search and payment providers, which do one job each, say what they receive. It renders
 * exactly the `entries` it is given (the page passes `legalRegister` of the API's companies); a kind with no company has no title. Addition
 * D24 (owner 2026-10-22: providers only, not the models): no row names a model, so a model change never changes the page.
 */
export function LegalProvidersBody({ legalCatalog, locale, entries, changes = REGISTER_CHANGES }: {
  legalCatalog: MessageCatalog;
  locale: LocaleCode;
  entries: readonly ProviderRegisterEntry[];
  changes?: readonly RegisterChange[];
}) {
  return (
    <>
      {/* The intro is one catalogue value whose paragraphs are parted by a blank line: the design sets it as paragraphs. */}
      {t(legalCatalog, "legal.providers.intro").split(/\n\n+/u).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      <section className="lg-jobs" aria-labelledby="legal-provider-jobs">
        <h2 className="h-sec" id="legal-provider-jobs">{t(legalCatalog, "legal.providers.jobs.title")}</h2>
        <p>{t(legalCatalog, "legal.providers.jobs.lead")}</p>
        <ul className="list">
          {AI_JOBS.map((job) => <li key={job} data-ai-job={job}>{t(legalCatalog, AI_JOB_KEYS[job])}</li>)}
        </ul>
      </section>
      {PROVIDER_KINDS.map((kind) => {
        const ofKind = entries.filter((entry) => entry.kind === kind);
        return ofKind.length === 0 ? null : (
          <section className="lg-kind" key={kind} data-provider-kind={kind} aria-labelledby={`legal-provider-kind-${kind}`}>
            <h2 className="h-sec lg-kindH" id={`legal-provider-kind-${kind}`}>{t(legalCatalog, KIND_KEYS[kind])}</h2>
            {ofKind.map((entry) => <ProviderEntry key={entry.key} legalCatalog={legalCatalog} entry={entry} />)}
          </section>
        );
      })}
      <RegisterChanges legalCatalog={legalCatalog} locale={locale} changes={changes} />
    </>
  );
}

const HEALTH_SECTIONS = ["01", "02", "03", "04", "05", "06"] as const;
const HEALTH_RIGHTS: ReadonlyArray<readonly [string, IconName]> = [
  ["legal.health.s05.item1", "eye"],
  ["legal.health.s05.item2", "users"],
  ["legal.health.s05.item3", "trash"]
];

/**
 * The US consumer health data policy (`/privacy/us-health-data`): six short sections. The one sentence the page most
 * wants read (we do not ask for health data) sits on the blue tint; the three rights are three fact cards.
 */
export function LegalHealthBody({ legalCatalog }: { legalCatalog: MessageCatalog }) {
  return (
    <>
      {HEALTH_SECTIONS.map((no) => {
        const body = t(legalCatalog, `legal.health.s${no}.body`);
        return (
          <LegalSection no={no} title={t(legalCatalog, `legal.health.s${no}.title`)} key={no}>
            {no === "02" ? <TellLine>{body}</TellLine> : <p>{body}</p>}
            {no === "05" ? (
              <Facts items={HEALTH_RIGHTS.map(([key, icon]) => ({ key, icon, text: t(legalCatalog, key) }))} />
            ) : null}
          </LegalSection>
        );
      })}
    </>
  );
}
