import { Fragment } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { answerSureKey, howSureKeys, sameCompanyCountKey } from "@/lib/v4/mapLooks";
import { TRUST_WORDS, type TrustCounts, type TrustWord } from "@/lib/v4/types";

/*
 * V4 initial (2026-10-28): the four-shade bar (row D decision 2). Sure = solid ink, Sure for the case named = a softer
 * ink, Still argued = gold hatching, Didn't hold = an outline only. Points no second AI checked stay out of the bar
 * (decision 6); they are only named in words. Points only an AI of the writer's own company agreed with are a grey part of their own, there
 * only when there are any: without it a path with one argued point would look argued through and through, and an all-grey one empty.
 * V4 screen review (3 Nov): map-f28 drops the number captions ("3 sure · 6 sure for the case named · …"): the bar's words
 * are map-f8's "How sure" sentence, built only from the trust words. dig-d4 B: every word keeps its slot (an empty one
 * has no width), so when a dig moves the shares the bar on a map card slides to the new ones (app/design/screens/12-map.css).
 * V4 start step, Task 61: a chosen path's bar also says its one trust word ("How sure: Sure"), worked out from its points.
 */

/** The design's four shades (kit.mix): each word's class, beside its hook. */
const SEGMENT_CLASS: Readonly<Record<TrustWord, string>> = {
  SURE: "sh-sure m4BarSure",
  SURE_FOR_CASE: "sh-case m4BarCase",
  STILL_ARGUED: "sh-argued m4BarArgued",
  DIDNT_HOLD: "sh-fell m4BarFell"
};

/** "2 sure · 4 sure for the case named": only the words that have points; the "nothing checked" line when none do. */
export function trustCountWords(counts: TrustCounts, catalog: MessageCatalog): readonly string[] {
  const words = TRUST_WORDS.filter((word) => counts[word] > 0).map((word) =>
    t(catalog, `v4.trustCount.${word}`, { count: counts[word] })
  );
  return words.length > 0 ? words : [t(catalog, "v4.trustCount.none")];
}

/**
 * map-f8: the "How sure" sentence for these counts (a number only for the points with the grey mark), with the unchecked line when some
 * were not checked. `oneCompany`: one company's AIs wrote what it speaks of, so it never says that it is sure; "" when nothing is left to
 * say (howSureKeys).
 */
export function howSureSentence(counts: TrustCounts, catalog: MessageCatalog, unchecked = 0, oneCompany = false, sameCompanyAgreed = 0): string {
  return howSureKeys(counts, unchecked, oneCompany, sameCompanyAgreed).map((key) => t(catalog, key, { count: sameCompanyAgreed })).join(" ");
}

/** An answer's sentence from its own trust word, then the number of points with the grey mark when there are any: no word speaks for them. */
export function answerSureSentence(word: TrustWord, catalog: MessageCatalog, sameCompanyAgreed = 0): string {
  const said = t(catalog, answerSureKey(word));
  return sameCompanyAgreed === 0 ? said : `${said} ${t(catalog, sameCompanyCountKey(sameCompanyAgreed), { count: sameCompanyAgreed })}`;
}

export function V4TrustBar(props: Readonly<{
  counts: TrustCounts;
  unchecked?: number;
  /** How many of the points carry the grey mark: the bar's grey part, never one of the four shades, and named in the sentence. Absent: none. */
  sameCompanyAgreed?: number | undefined;
  catalog: MessageCatalog;
  size?: "small" | "large";
  /** Shows the bar's words under it: "How sure: …" (map-f8; never a count, map-f28). */
  showCounts?: boolean;
  /** Task 61: a chosen path's one trust word, said with the bar ("How sure: Sure"); absent or null: none. */
  word?: TrustWord | null;
  /**
   * The answer's own trust word (a path debate's main trust): when given, the bar's sentence is that word, not the count of the
   * points, so the answer card never says "Mostly sure" over an answer that is still argued.
   */
  answerWord?: TrustWord | null;
  /** One company's AIs wrote what the bar is of (the map's, the path's or the dig's `oneCompany`): never said as sure. Absent: as always. */
  oneCompany?: boolean;
  /**
   * The bar is the answer's, and the answer as it stands is one company's while the points are several companies' (the map's
   * `answerOneCompany`): with no answer word, the count of the points never speaks for that answer (it could say "Sure."), so the bar
   * says no sentence and is drawn as shades only. Absent: as always.
   */
  answerOneCompany?: boolean;
}>) {
  const { counts, catalog } = props;
  const unchecked = props.unchecked ?? 0;
  const size = props.size ?? "small";
  const grey = props.sameCompanyAgreed ?? 0;
  const total = TRUST_WORDS.reduce((sum, word) => sum + counts[word], grey);
  const answerWord = props.answerWord ?? null;
  const sentence = answerWord === null ? howSureSentence(counts, catalog, unchecked, props.oneCompany === true, props.sameCompanyAgreed)
    : answerSureSentence(answerWord, catalog, props.sameCompanyAgreed);
  // Nothing true to say of how sure it is: the shades alone.
  const quiet = sentence.length === 0 || (answerWord === null && props.answerOneCompany === true);
  const word = props.word ?? null;
  const said = t(catalog, "v4.bar.label", { counts: sentence });
  const label = word === null ? said : `${said} ${t(catalog, "v4.paths.trustWord", { word: t(catalog, `v4.trust.${word}`) })}`;
  // The shades only: no sentence for a screen reader either.
  const named = quiet ? { "aria-hidden": true as const } : { role: "img", "aria-label": label };
  // The redesign (build/app/kit.js mix and howSure): the bar is the design's `.mix`; a word with no point keeps its slot in the
  // markup (dig-d4 B) but takes no room. The large bar with its words is the design's `.howSure`: "How sure:" muted, the
  // sentence in ink, the bar under it.
  const bar = (
    <span className={`mix m4BarTrack${total === 0 ? " mp-mixEmpty m4BarEmpty" : ""}`} {...named}>
      {TRUST_WORDS.map((word) => (
        <Fragment key={word}>
          {word === "STILL_ARGUED" && grey > 0 ? <span className="sh-same m4BarSame m4BarSeg" style={{ flexGrow: grey }} /> : null}
          <span
            className={counts[word] > 0 ? `${SEGMENT_CLASS[word]} m4BarSeg` : "m4BarSlot"}
            style={{ flexGrow: counts[word] }}
          />
        </Fragment>
      ))}
    </span>
  );
  if (props.showCounts === true || size === "large") {
    return (
      <span className="howSure m4Bar m4BarLarge">
        {props.showCounts === true && !quiet ? (
          <span className="sm m4BarCounts" aria-hidden="true">
            <span className="mut">{t(catalog, "v4.panel.confidence")}</span> <span className="b">{sentence}</span>
          </span>
        ) : null}
        {bar}
      </span>
    );
  }
  return <span className="mp-shades m4Bar m4BarSmall">{bar}</span>;
}
