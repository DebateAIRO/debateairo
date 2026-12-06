import type { Metadata } from "next";
import { Fragment } from "react";
import { cookies } from "next/headers";
import { SiteFooter } from "@/components/SiteFooter";
import { Icon, Says, Tile } from "@/components/ui/kit";
import { ABOUT_PLACEHOLDER as SLOT } from "@/lib/about/placeholder";
import { siteFooterBilling } from "@/lib/billing/footerBilling";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { COMPANY } from "@/lib/legal/pages";

const PRODUCT_NAME = "Dialectical Engine";

async function pageCatalogs(): Promise<{ chrome: MessageCatalog; legal: MessageCatalog; home: MessageCatalog }> {
  const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requested) ? requested : "en";
  const [chrome, legal, home] = await Promise.all([loadNamespace(locale, "chrome"), loadNamespace(locale, "legal"), loadNamespace(locale, "home")]);
  return { chrome, legal, home };
}

export async function generateMetadata(): Promise<Metadata> {
  const { legal } = await pageCatalogs();
  return {
    title: t(legal, "legal.metaTitle", { page: t(legal, "legal.about.title"), product: PRODUCT_NAME }),
    // While the page still holds words that are not written (lib/about/placeholder.ts), no search engine lists it.
    robots: { index: false, follow: false }
  };
}

/**
 * A slot that is not written yet (lib/about/placeholder.ts): English on a page of any language, and a mark a test
 * counts. The words stand in a <bdi>, so on a right-to-left page their own punctuation stays at their end while the
 * line still starts on the page's side.
 */
function slot(words: string) {
  return <bdi lang="en" data-placeholder="true">{words}</bdi>;
}

/** A person's picture until there is one: a round stand-in on the engine's two tints. */
function Portrait() {
  return <span className="ab-av" aria-hidden="true"><Icon name="user" /></span>;
}

/**
 * /about (owner, 3 Dec 2026: "present our business, our team and overall us in order to gain more user trust"). The
 * design is build/app/screens/53-about.js, its screen AboutLetter: the owner's choice of four drafts, a letter from
 * the founders with the company's facts beside it, then the "How we got here" story, the team as a quiet list and the
 * way on. The closing card is the page's one lit surface with the crest.
 *
 * The headings are written and translated (legal.about.*); the company's facts are COMPANY's, under the legal notice's
 * own labels, as on /contact; the closing card says the brand's own sentence (home.closingTitle). Everything else is a
 * slot still to be written (lib/about/placeholder.ts), drawn in English and marked as one. The full footer links the
 * page (owner, 4 Dec 2026: "Link it now", with the slots still in it); until the slots are written, search engines are
 * asked not to list it.
 */
export default async function AboutPage() {
  const [{ chrome, legal, home }, billing] = await Promise.all([pageCatalogs(), siteFooterBilling()]);
  const facts: ReadonlyArray<readonly [string, string, boolean]> = [
    ["legal.notice.company.name", COMPANY.legalName, false],
    ["legal.notice.company.tradingNames", COMPANY.tradingNames.join(", "), false],
    ["legal.notice.company.office", COMPANY.registeredOffice, false],
    ["legal.notice.company.cui", COMPANY.cui, true]
  ];
  return (
    <>
      <div className="main">
        <header className="ab-aHead">
          <h1 className="h-big">{t(legal, "legal.about.title")}</h1>
          <p className="lead">{slot(SLOT.lead)}</p>
        </header>

        <div className="ab-aGrid">
          <article className="ab-letter" aria-labelledby="ab-letter">
            <h2 className="ab-h2" id="ab-letter">{t(legal, "legal.about.letter")}</h2>
            <p>{slot(SLOT.letter.opening)}</p>
            <p>{slot(SLOT.letter.idea)}</p>
            <blockquote className="ab-quote q big">{slot(SLOT.letter.quote)}</blockquote>
            <p>{slot(SLOT.letter.people)}</p>
            <p>{slot(SLOT.letter.promise)}</p>
            <div className="ab-sign">
              <span className="ab-signAv"><Portrait /><Portrait /></span>
              <div><p className="b">{slot(SLOT.letter.signedBy)}</p><p className="sm t2">{slot(SLOT.letter.signedAs)}</p></div>
            </div>
          </article>

          <aside className="ab-aSide" aria-labelledby="ab-company">
            <section className="panel ab-short">
              <div className="ab-coHead"><Tile icon="users" size="sm" /><h2 className="h-sec" id="ab-company">{t(legal, "legal.contact.company")}</h2></div>
              <dl className="ab-facts">
                {facts.map(([labelKey, value, ltr]) => (
                  <Fragment key={labelKey}>
                    <dt>{t(legal, labelKey)}</dt>
                    <dd className={labelKey === "legal.notice.company.name" ? "ab-strong" : undefined} dir={ltr ? "ltr" : undefined}><bdi>{value}</bdi></dd>
                  </Fragment>
                ))}
                <dt>{slot(SLOT.founded.label)}</dt>
                <dd>{slot(SLOT.founded.value)}</dd>
              </dl>
              <p className="ab-links">
                <a href="/contact">{t(chrome, "chrome.footer.contact")}</a>
                <a href="/legal">{t(legal, "legal.contact.legalNotice")}</a>
                <a href="/privacy">{t(chrome, "chrome.legal.privacy")}</a>
              </p>
            </section>
            <div className="say tell">
              <p className="b">{slot(SLOT.promise.title)}</p>
              <p>{slot(SLOT.promise.text)}</p>
            </div>
          </aside>
        </div>

        <section className="ab-sec" aria-labelledby="ab-story">
          <header className="ab-secHead">
            <h2 className="ab-h2" id="ab-story">{t(legal, "legal.about.story")}</h2>
            <p className="t2">{slot(SLOT.storyLead)}</p>
          </header>
          <ol className="ab-line">
            {SLOT.story.map((step) => (
              <li key={step.title}>
                <p className="sm mut">{slot(step.when)}</p>
                <p className="b">{slot(step.title)}</p>
                <p className="sm t2">{slot(step.text)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="ab-sec" aria-labelledby="ab-team">
          <header className="ab-secHead">
            <h2 className="ab-h2" id="ab-team">{t(legal, "legal.about.team")}</h2>
            <p className="t2">{slot(SLOT.teamLead)}</p>
          </header>
          <ul className="ab-people">
            {SLOT.team.map((member, index) => (
              <li className="ab-person" key={index}>
                <Portrait />
                <div><p className="b">{slot(member.name)}</p><p className="sm t2">{slot(member.role)}</p><p className="sm t2">{slot(member.line)}</p></div>
              </li>
            ))}
          </ul>
        </section>

        <div className="ab-end">
          <Says
            icon="chat" kind="ask" cls="mid" title={t(home, "home.closingTitle")} text={t(home, "home.closingLede")}
            acts={(
              <>
                <a className="btn cta lg" href="/login?next=%2Fdebates">{t(chrome, "chrome.startRound")}</a>
                <a className="btn out lg" href="/contact">{t(chrome, "chrome.footer.contact")}</a>
              </>
            )}
          />
        </div>
      </div>
      <SiteFooter variant="full" billing={billing} />
    </>
  );
}
