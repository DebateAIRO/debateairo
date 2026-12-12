import type { JSX } from "react";
import { BAND, COUNTS, LEAVES, ORDER, PATHS, POINTS, TRUST_CLASS, TRUST_KEY, countStrips, markPool, pathPoints, type Trust } from "./cards";
import { LandingReplay } from "./LandingReplay";
import { replayCopy } from "./replayCopy";
import { LandingCta } from "./LandingCta";
import { ReportProblemLink } from "@/components/BetaNotice";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * The hero (build/landing/gen.js): the headline, one letter at a time; the map of an example question, which builds
 * itself (the question, the four paths the AIs looked into with each one's points and trust word, what is still open,
 * and the answer); the sorting field, where every point the AIs argued is sorted into the four-part trust bar; the lede
 * and the two ways on. The markup is the finished map, as it reads without scripts and for people who asked for less
 * motion; motion.mjs startHero plays it. The example is written by hand and says so ("Example").
 * `catalog` holds the home, chrome and v4 words (the map's own words are v4's).
 */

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

const RING = (
  <span className="ring" aria-hidden="true">
    <svg viewBox="0 0 16 16"><circle className="rTrack" cx="8" cy="8" r="6" /><circle className="rFill" cx="8" cy="8" r="6" /></svg>
  </span>
);

/** "How sure the answer is, from what the AIs found: {word}" as the line before the word and the word. */
function splitAt(sentence: string): [string, string] {
  const at = sentence.indexOf("\u0000");
  return at < 0 ? [sentence, ""] : [sentence.slice(0, at), sentence.slice(at + 1)];
}

export function LandingHero({ catalog, locale = "en", plansHref }: { catalog: MessageCatalog; locale?: string; plansHref?: string }): JSX.Element {
  const copy = replayCopy(locale);
  const headline = copy?.title ?? t(catalog, "home.closingTitle");
  const words = headlineWords(headline, locale);
  const word = (trust: Trust): string => t(catalog, TRUST_KEY[trust]);
  const answer = t(catalog, "home.landing.answer");
  const [sureBefore, sureAfter] = splitAt(t(catalog, "v4.paths.mainTrust", { word: "\u0000" }));
  const steps = ["v4.paths.step.FINDING_SOURCES", "v4.paths.step.ARGUING", "v4.paths.step.CHECKING", "v4.paths.writingAnswer"]
    .map((key) => t(catalog, key));
  const { pool } = markPool();
  const stance = (side: "pro" | "con"): string => t(catalog, side === "pro" ? "v4.public.side.for" : "v4.public.side.against");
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
          {copy ? <>
            <LandingReplay signup={<LandingCta id="cta" catalog={catalog} label={copy.signup} />} copy={copy} locale={locale} plansHref={plansHref ?? ""} practice={plansHref ? {
              question: t(catalog, "billing.twice.question"), free: t(catalog, "billing.twice.free.answer"),
              objection: t(catalog, "billing.twice.free.point"), paid: t(catalog, "billing.twice.paid.answer"),
              point: t(catalog, "billing.twice.paid.point"), paidLabel: t(catalog, "billing.twice.paid.name")
            } : null}>{pitch}</LandingReplay>
            <div className="replayMap"><h2>{copy.map}</h2><p>{copy.mapNote}</p></div>
          </> : pitch}
          <div className="strip" id="map" data-landing-example data-steps={JSON.stringify(steps)}>
            <div className="sTop">
              <span className="mapT">{t(catalog, "home.method3Title")}</span>
              <span className="ex">{t(catalog, "home.exampleLabel")}</span>
              <span className="step" id="step" aria-hidden="true"><span className="st gone" /><span className="st gone" /></span>
            </div>
            <div className="mapBody" id="mapBody">
              <svg id="wires" aria-hidden="true">{Array.from({ length: PATHS.length + LEAVES.length }, (_, i) => <path key={i} />)}</svg>
              <div className="col colQ">
                <span className="colLbl">{t(catalog, "v4.map.colQuestion")}</span>
                <div className="qCard" id="qCard"><p className="q">{t(catalog, "home.landing.question")}</p></div>
              </div>
              <div className="col colP">
                <span className="colLbl">{t(catalog, "v4.map.colPaths")}</span>
                <ol className="paths">
                  {PATHS.map((path) => {
                    const { dots, segs } = pathPoints(path.bar);
                    return (
                      <li key={path.key} className="pc settled" data-trust={path.trust} data-word={word(path.trust)} data-cls={TRUST_CLASS[path.trust]}>
                        <div className="pcTop"><p className="pcTitle">{t(catalog, path.key)}</p>{RING}</div>
                        <div className="pcRow">
                          <span className="pcMid" aria-hidden="true">
                            <span className="dots">
                              {dots.map((dot, i) => <span key={i} className={`${dot.side} s-${dot.shade}`} style={{ transitionDelay: `${dot.delay}ms` }} />)}
                            </span>
                            <span className="bar">
                              {segs.map((seg) => <span key={seg.shade} className={`sh-${seg.shade}`} style={{ flexGrow: seg.grow, transitionDelay: `${seg.delay}ms` }} />)}
                            </span>
                          </span>
                          <span className="trustBox">
                            <span className="tw t-check gone">{t(catalog, "v4.paths.looking")}</span>
                            <span className={`tw ${TRUST_CLASS[path.trust]}`}>{word(path.trust)}</span>
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
              <div className="col colO">
                <span className="colLbl">{t(catalog, "v4.map.colOpen")}</span>
                <div className="ground">
                  <span className="groundLbl">{t(catalog, "v4.ground.open")}</span>
                  {LEAVES.map((leaf) => (
                    <div key={leaf.key} className={`leaf${leaf.low ? " low" : ""}`} data-path={leaf.path}>
                      <span className="lk">{t(catalog, leaf.kind)}</span>
                      <p>{t(catalog, leaf.key)}</p>
                      {leaf.low ? <span className="star" role="img" aria-label={t(catalog, "v4.map.starHint")}>★</span> : null}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="ans">
              <span className="aLbl">{t(catalog, "home.exampleAnswerLabel")}</span>
              <span className="legend"><b aria-hidden="true">★</b><span>{t(catalog, "v4.map.legendStar")}</span></span>
              <p className="aTxt">
                <span className="ghost" aria-hidden="true">{answer}</span>
                <span id="ansTyped"><span id="ansText">{answer}</span><span className="caret gone" /></span>
              </p>
              <p className="sureLine" id="sure">
                <i className="sw sh-case" aria-hidden="true" />{sureBefore}<b>{word("case")}</b>{sureAfter}
              </p>
            </div>
          </div>
          <section className="sorter" id="sorter" aria-label={t(catalog, "home.landing.sorterLabel")}>
            <p className="sfCap">{t(catalog, "home.landing.marksCaption")}</p>
            <div className="sfField" id="sfField" />
            <ul className="sfBar" id="sfBar" aria-label={t(catalog, "home.landing.barLabel")} data-points={t(catalog, "home.landing.points")}>
              {ORDER.map((trust) => {
                const n = COUNTS[trust], { tens, ones } = countStrips(n);
                return (
                  <li key={trust} className="sfSeg" data-b={trust} style={{ flexGrow: n }}>
                    <div className="sfGrid" />
                    <div className={`sfBand ${BAND[trust]}`} />
                    <div className="sfMeta">
                      <span className={`tw ${TRUST_CLASS[trust]}`}>{word(trust)}</span>
                      <span className="sfCount">
                        <span className="sfNum" aria-hidden="true">
                          <span className="sfCol"><span className="sfStrip" style={{ transform: `translateY(${(-tens * 1.2).toFixed(1)}em)` }}>
                            {[" ", ..."0123456789"].map((ch) => <span key={ch}>{ch}</span>)}
                          </span></span>
                          <span className="sfCol"><span className="sfStrip" style={{ transform: `translateY(${(-ones * 1.2).toFixed(1)}em)` }}>
                            {[..."0123456789"].map((ch) => <span key={ch}>{ch}</span>)}
                          </span></span>
                        </span>
                        <span className="sr">{t(catalog, "home.landing.points", { count: n })}</span>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="sfMarks off" id="sfMarks">
              {POINTS.map((point, i) => {
                const text = t(catalog, point.key);
                return (
                  <button
                    key={point.key} type="button" className="sfm x" aria-describedby="sfTip"
                    aria-label={t(catalog, "home.landing.pointLabel", { n: i + 1, stance: stance(point.stance), text })}
                    data-trust={point.trust} data-at={point.at.join(",")} data-text={text} data-stance={point.stance}
                    data-stance-word={stance(point.stance)} data-word={word(point.trust)} data-cls={TRUST_CLASS[point.trust]}
                  >
                    <span className={`sfc k-${point.trust}`}><span className="sfn" /></span>
                  </button>
                );
              })}
              {pool.map((trust, i) => (
                <span key={i} className="sfm" aria-hidden="true" data-trust={trust}><span className={`sfc k-${trust}`}><span className="sfn" /></span></span>
              ))}
            </div>
            <div className="sfTip gone" id="sfTip" role="tooltip">
              <p id="sfTipText" />
              <p className="sfTipMeta">
                <span className="sfStance" id="sfTipStance" />
                <span className="sfRoll" id="sfTipRoll"><span className="tw t-check gone">{t(catalog, "v4.digLive.step.CHECKING")}</span><span className="tw gone" /></span>
              </p>
            </div>
          </section>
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

