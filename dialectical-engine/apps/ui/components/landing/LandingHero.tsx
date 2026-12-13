import type { JSX } from "react";
import { ArgumentMap } from "./ArgumentMap";
import { mapCopy } from "./mapCopy";
import { LandingReplay } from "./LandingReplay";
import { replayCopy } from "./replayCopy";
import { LandingCta } from "./LandingCta";
import { ReportProblemLink } from "@/components/BetaNotice";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/** Scripts whose letters join up or stack: a word moves as one piece there, never letter by letter. */
const WHOLE_WORDS = /[؀-ۿݐ-ݿऀ-ॿ฀-๿]/u;
/** Writing with no spaces between words: its words are found by the browser's word breaker and sit with no gap. */
const NO_SPACES = new Set(["zh", "ja"]);

type Word = Readonly<{ glyphs: readonly string[]; joined: boolean }>;

/** The headline's words, each with its letters (gen.js headHtml), in the reader's language. */
export function headlineWords(text: string, locale: string): readonly Word[] {
  const graphemes = (word: string): string[] =>
    WHOLE_WORDS.test(word) ? [word] : [...new Intl.Segmenter(locale, { granularity: "grapheme" }).segment(word)].map((s) => s.segment);
  if (NO_SPACES.has(locale.slice(0, 2))) {
    const words: Word[] = [];
    for (const { segment, isWordLike } of new Intl.Segmenter(locale, { granularity: "word" }).segment(text)) {
      if (segment.trim() === "") continue;
      // punctuation stays with the word before it
      if (!isWordLike && words.length > 0) { const last = words.pop()!; words.push({ glyphs: [...last.glyphs, ...graphemes(segment)], joined: true }); continue; }
      words.push({ glyphs: graphemes(segment), joined: true });
    }
    return words;
  }
  return text.split(/\s+/u).filter(Boolean).map((word) => ({ glyphs: graphemes(word), joined: false }));
}

function Headline({ words }: { words: readonly Word[] }): JSX.Element {
  return (
    <span className="hv" aria-hidden="true">
      {words.map((word, w) => (
        <span key={w} className={`w${word.joined ? " wj" : ""}`}>
          {word.glyphs.map((glyph, g) => <span key={g} className="c">{glyph}</span>)}
        </span>
      ))}
    </span>
  );
}

export function LandingHero({ catalog, locale = "en", plansHref }: { catalog: MessageCatalog; locale?: string; plansHref?: string }): JSX.Element {
  const copy = replayCopy(locale);
  const headline = copy?.title ?? t(catalog, "home.closingTitle");
  const words = headlineWords(headline, locale);
  const pitch = (
    <>
      <h1 id="headline">
        <span className="sr">{headline}</span>
        <Headline words={words} />
        <span className="shine gone" aria-hidden="true"><span className="sb"><span className="sCopy"><Headline words={words} /></span></span></span>
      </h1>
      <div className="row">
        <p className="lede">{copy?.intro ?? t(catalog, "home.heroLede")}</p>
        {!copy && <div className="actions">
          <LandingCta id="cta" catalog={catalog} />
          <a className="how" href="#method">{t(catalog, "chrome.howItWorks")}</a>
        </div>}
      </div>
    </>
  );
  return (
    <section
      className="hero"
      data-landing-section="hero"
      aria-labelledby="headline"
      // Keyboard audit 2026-11-12 (CHR1-4): the content starts here, after LandingChrome; the skip link comes here.
      id="page-content" tabIndex={-1}
    >
      <canvas id="flow" aria-hidden="true" />
      <div className="fband">
        <div className="wrap top">
          {copy ? <LandingReplay signup={<LandingCta id="cta" catalog={catalog} label={copy.signup} />} copy={copy} locale={locale} plansHref={plansHref ?? ""} practice={plansHref ? {
              question: t(catalog, "billing.twice.question"), free: t(catalog, "billing.twice.free.answer"),
              objection: t(catalog, "billing.twice.free.point"), paid: t(catalog, "billing.twice.paid.answer"),
              point: t(catalog, "billing.twice.paid.point"), paidLabel: t(catalog, "billing.twice.paid.name")
            } : null}>{pitch}</LandingReplay> : pitch}
          <ArgumentMap key={locale} locale={locale} copy={mapCopy(catalog, locale)}/>
        </div>
      </div>
    </section>
  );
}

/** The slim band under the hero: the content is AI-made, and the site is in Beta, with the link that starts a report. */
export function LandingNotice({ catalog }: { catalog: MessageCatalog }): JSX.Element {
  return (
    <aside className="notice" aria-label={t(catalog, "home.landing.aboutSite")}>
      <div className="wrap">
        <p>{t(catalog, "home.aiGeneratedLead")} {t(catalog, "home.aiGeneratedHero")}</p>
        <p>{t(catalog, "chrome.beta.note")} <ReportProblemLink /></p>
      </div>
    </aside>
  );
}

