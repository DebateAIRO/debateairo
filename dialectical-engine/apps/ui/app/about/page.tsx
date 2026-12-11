import type { Metadata } from "next";
import { Fragment } from "react";
import { cookies } from "next/headers";
import { SiteFooter } from "@/components/SiteFooter";
import { Icon, Says, Tile } from "@/components/ui/kit";
import { ABOUT_FOUNDERS, ABOUT_PEOPLE } from "@/lib/about/people";
import { siteFooterBilling } from "@/lib/billing/footerBilling";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { COMPANY } from "@/lib/legal/pages";

const PRODUCT_NAME = "Dialectical Engine";

/** How we got here, in order: each step's time, its name and its line. */
const STORY = [
  ["legal.about.step1.when", "legal.about.step1.title", "legal.about.step1.text"],
  ["legal.about.step2.when", "legal.about.step2.title", "legal.about.step2.text"],
  ["legal.about.step3.when", "legal.about.step3.title", "legal.about.step3.text"]
] as const;

async function pageCatalogs(): Promise<{ chrome: MessageCatalog; legal: MessageCatalog; home: MessageCatalog }> {
  const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requested) ? requested : "en";
  const [chrome, legal, home] = await Promise.all([loadNamespace(locale, "chrome"), loadNamespace(locale, "legal"), loadNamespace(locale, "home")]);
  return { chrome, legal, home };
}

export async function generateMetadata(): Promise<Metadata> {
  const { legal } = await pageCatalogs();
  return {
    title: t(legal, "legal.metaTitle", { page: t(legal, "legal.about.title"), product: PRODUCT_NAME })
  };
}

/**
 * A catalogue sentence with people's names put in its `{name}` places, each name in its own <bdi>, so a name keeps its
 * letter order on a right-to-left page while the sentence around it follows the page.
 */
function withNames(message: string, names: Readonly<Record<string, string>>) {
  return message.split(/\{([A-Za-z][A-Za-z0-9_]*)\}/u).map((part, index) => {
    if (index % 2 === 0) return part === "" ? null : <Fragment key={index}>{part}</Fragment>;
    return Object.hasOwn(names, part) ? <bdi key={index}>{names[part]}</bdi> : <Fragment key={index}>{`{${part}}`}</Fragment>;
  });
}

/** A person's picture until there is one: a round stand-in on the engine's two tints. */
function Portrait() {
  return <span className="ab-av" aria-hidden="true"><Icon name="user" /></span>;
}

/**
 * /about presents the business, the team and the people behind it, so a reader has more reason to trust the site. The
 * design is build/app/screens/53-about.js, its screen AboutLetter: a letter from the founders with the company's facts
 * beside it, then the "How we got here" story, the team as a quiet list and the way on. The closing card is the page's
 * one lit surface with the crest.
 *
 * Every word is catalogue text (legal.about.*), except people's names (lib/about/people.ts), which are the same in every
 * language. The company's facts are COMPANY's, under the legal notice's own labels, as on /contact; the closing card
 * says the brand's own sentence (home.closingTitle). The full footer links the page.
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
          <p className="lead">{t(legal, "legal.about.lead")}</p>
        </header>

        <div className="ab-aGrid">
          <article className="ab-letter" aria-labelledby="ab-letter">
            <h2 className="ab-h2" id="ab-letter">{t(legal, "legal.about.letter")}</h2>
            <p>{t(legal, "legal.about.letterOpening")}</p>
            <p>{t(legal, "legal.about.letterIdea")}</p>
            <blockquote className="ab-quote q big">{t(legal, "legal.about.letterQuote")}</blockquote>
            <p>{t(legal, "legal.about.letterPeople")}</p>
            <p>{t(legal, "legal.about.letterPromise")}</p>
            <div className="ab-sign">
              <span className="ab-signAv">{ABOUT_FOUNDERS.map((founder) => <Portrait key={founder.name} />)}</span>
              <div>
                <p className="b">{withNames(t(legal, "legal.about.signedBy"), { first: ABOUT_FOUNDERS[0]!.name, second: ABOUT_FOUNDERS[1]!.name })}</p>
                <p className="sm t2">{t(legal, "legal.about.signedAs", { product: PRODUCT_NAME })}</p>
              </div>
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
              </dl>
              <p className="ab-links">
                <a href="/contact">{t(chrome, "chrome.footer.contact")}</a>
                <a href="/legal">{t(legal, "legal.contact.legalNotice")}</a>
                <a href="/privacy">{t(chrome, "chrome.legal.privacy")}</a>
              </p>
            </section>
            <div className="say tell">
              <p className="b">{t(legal, "legal.about.promiseTitle")}</p>
              <p>{t(legal, "legal.about.promiseText")}</p>
            </div>
          </aside>
        </div>

        <section className="ab-sec" aria-labelledby="ab-story">
          <header className="ab-secHead">
            <h2 className="ab-h2" id="ab-story">{t(legal, "legal.about.story")}</h2>
            <p className="t2">{t(legal, "legal.about.storyLead")}</p>
          </header>
          <ol className="ab-line">
            {STORY.map(([when, title, text]) => (
              <li key={title}>
                <p className="sm mut">{t(legal, when)}</p>
                <p className="b">{t(legal, title)}</p>
                <p className="sm t2">{t(legal, text)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="ab-sec" aria-labelledby="ab-team">
          <header className="ab-secHead">
            <h2 className="ab-h2" id="ab-team">{t(legal, "legal.about.team")}</h2>
            <p className="t2">{t(legal, "legal.about.teamLead")}</p>
          </header>
          <ul className="ab-people">
            {ABOUT_PEOPLE.map((person) => (
              <li className="ab-person" key={person.name}>
                <Portrait />
                <div><p className="b"><bdi>{person.name}</bdi></p><p className="sm t2">{t(legal, person.roleKey)}</p></div>
              </li>
            ))}
          </ul>
        </section>

        <div className="ab-end">
          <Says
            icon="chat" kind="ask" cls="mid" title={t(home, "home.closingTitle")} text={t(home, "home.closingLede")}
            acts={(
              <>
                <a className="btn cta lg" href="/sign-up?next=%2Fdebates">{t(chrome, "chrome.startRound")}</a>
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
