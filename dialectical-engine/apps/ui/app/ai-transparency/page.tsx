import type { Metadata } from "next";
import { cookies } from "next/headers";
import { LegalHead, TileHeading } from "@/components/legal/LegalDocBlocks";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/translate";
import { WhenSupportOffered } from "@/components/support/WhenSupportOffered";

const AI_GENERATED_MARKING = 'data-ai-generated="true"';
const AUTOMATED_ORIGIN_MARKING = 'data-content-origin="automated"';
const AI_DISCLOSURE_FIELD = "ai_disclosure";
const DEBATEAI_BRAND = "Dialectical Engine";
const PRODUCT_NAME = "Dialectical Engine";

async function pageLocale() {
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(requestedLocale) ? requestedLocale : "en";
}

async function settingsCatalog() {
  return loadNamespace(await pageLocale(), "settings");
}

export async function generateMetadata(): Promise<Metadata> {
  const catalog = await settingsCatalog();
  return {
    title: t(catalog, "settings.transparency.metadataTitle", { product: PRODUCT_NAME }),
    description: t(catalog, "settings.transparency.metadataDescription", { brand: DEBATEAI_BRAND })
  };
}

/** A name the product writes into its pages and downloads: shown as code, always left to right. */
function Marking({ children }: { children: string }) {
  return (
    <code className="lg-code" dir="ltr">
      {children}
    </code>
  );
}

/**
 * How AI content is labelled (the design's AiTransparency: the `out` shell, the narrow column). Not one of the seven
 * legal pages, so no legal menu and no full footer: the head is the legal pages' surface with an info tile, the three
 * (four where the help chat is offered) headings each carry a small blue tile, and the way back is an outlined button.
 */
export default async function AiTransparencyPage() {
  const locale = await pageLocale();
  const [catalog, chrome] = await Promise.all([loadNamespace(locale, "settings"), loadNamespace(locale, "chrome")]);
  return (
    <div className="main narrow">
      <article className="doc lg-ai">
        <LegalHead icon="info" eyebrow={t(chrome, "chrome.aiTransparency")} title={t(catalog, "settings.transparency.title")} />
        <p className="lead">{t(catalog, "settings.transparency.notice", { brand: DEBATEAI_BRAND })}</p>
        <TileHeading icon="search">{t(catalog, "settings.transparency.readCriticallyTitle")}</TileHeading>
        <p>{t(catalog, "settings.transparency.readCriticallyText")}</p>
        <TileHeading icon="eye">{t(catalog, "settings.transparency.visibleLabelsTitle")}</TileHeading>
        <p>{t(catalog, "settings.transparency.visibleLabelsBody")}</p>
        <TileHeading icon="link">{t(catalog, "settings.transparency.machineReadableTitle")}</TileHeading>
        <p>
          {t(catalog, "settings.transparency.machineReadableLead")} <Marking>{AI_GENERATED_MARKING}</Marking>.{" "}
          {t(catalog, "settings.transparency.machineReadableMiddle")} <Marking>{AUTOMATED_ORIGIN_MARKING}</Marking>{" "}
          {t(catalog, "settings.transparency.machineReadableTail")}
        </p>
        <p>
          {t(catalog, "settings.transparency.downloadsLead")} <Marking>{AI_DISCLOSURE_FIELD}</Marking>{" "}
          {t(catalog, "settings.transparency.downloadsTail")}
        </p>
        <p>{t(catalog, "settings.transparency.markingsLimit")}</p>
        <WhenSupportOffered>
          <TileHeading icon="users">{t(catalog, "settings.transparency.supportTitle")}</TileHeading>
          <p>
            {t(catalog, "settings.transparency.supportLead")}{" "}
            <a href="/help">{t(catalog, "settings.transparency.help")}</a>{" "}
            {t(catalog, "settings.transparency.supportTail")}
          </p>
        </WhenSupportOffered>
        <a className="btn out" href="/">
          {t(catalog, "settings.transparency.back", { brand: DEBATEAI_BRAND })}
        </a>
      </article>
    </div>
  );
}
