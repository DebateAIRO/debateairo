"use client";

import type { AnswerMainAnswer, MainAnswerVersion } from "@debateai/contract";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { useViewerZone } from "@/lib/i18n/viewerZone";
import type { TrustWord } from "@/lib/v4/types";
import { Fold } from "@/components/ui/live";

/** The owner's answer to question 4 (5 Nov 2026, A): "Updated on …" and each earlier version's date, long with the year. */
const longDate = (locale: string, at: string, zone: "UTC" | undefined): string => formatDate(locale, at, { dateStyle: "long", timeZone: zone });

/**
 * Decision 3 of 31 Oct: when a first-debate path changes, the main answer is rewritten and checked. The latest version stands at the top
 * of the debate, with why it changed, and the earlier ones stay readable under it. Nothing here until a path has changed the answer (the
 * first answer is on the map as before). Never a score, a price or who paid.
 * V4 start step, Task 61: on a path debate the main answer's one trust word, worked out by code from its paths' words
 * (`Answer.branches.main_trust`), says how sure it is: "How sure the answer is, from what the AIs found: Sure".
 */
function Segments({ version }: Readonly<{ version: MainAnswerVersion }>) {
  return (
    <div className="stack g8 m4MainAnswerText" data-ai-generated="true">
      {version.segments.map((segment, at) => <p key={at} className="t2">{segment.text}</p>)}
    </div>
  );
}

export function V4MainAnswer(props: Readonly<{
  mainAnswer: AnswerMainAnswer | null | undefined;
  catalog: MessageCatalog;
  locale: string;
  /** Task 61: the main answer's trust word on a path debate (absent or null: none, as on every R22 debate). */
  mainTrust?: TrustWord | null;
}>) {
  const { mainAnswer, catalog, locale } = props;
  const mainTrust = props.mainTrust ?? null;
  const zone = useViewerZone();
  // With no version to show, the answer card above already says how sure the answer is (V4TrustBar's answerWord): a second line here
  // would say it twice.
  if (mainAnswer === null || mainAnswer === undefined) return null;
  const current = mainAnswer?.current ?? null;
  const earlier = (mainAnswer?.history ?? []).slice(0, -1).reverse();
  const trustLine = mainTrust === null ? null : (
    <p className="sm t2 m4MainAnswerNote m4MainAnswerTrust">{t(catalog, "v4.paths.mainTrust", { word: t(catalog, `v4.trust.${mainTrust}`) })}</p>
  );
  return (
    <section className="stack g8 m4MainAnswer" aria-label={t(catalog, "v4.mainAnswer.title")}>
      {current === null ? null : (
        <>
          <h2 className="h-sec m4MainAnswerTitle">{t(catalog, "v4.mainAnswer.title")}</h2>
          <Segments version={current} />
          {trustLine}
          <p className="sm mut m4MainAnswerNote">
            {t(catalog, `v4.mainAnswer.trigger.${current.trigger}`)} {t(catalog, "v4.mainAnswer.updated", { date: longDate(locale, current.updated_at, zone) })}
          </p>
          {current.with_reservation === true ? <p className="sm mut m4MainAnswerNote">{t(catalog, "v4.mainAnswer.reservation")}</p> : null}
        </>
      )}
      {mainAnswer?.writing === true ? <p className="sm mut m4MainAnswerNote" role="status">{t(catalog, "v4.mainAnswer.writing")}</p> : null}
      {earlier.length === 0 ? null : (
        <div className="mp-inl sm m4MainAnswerEarlier">
          <Fold head={t(catalog, "v4.mainAnswer.earlier")}>
            <div className="mp-inB">
              {earlier.map((version) => (
                <article key={version.version} className="stack g8 m4MainAnswerVersion">
                  <h3 className="b m4MainAnswerVersionTitle">{t(catalog, "v4.mainAnswer.version", { version: version.version, date: longDate(locale, version.updated_at, zone) })}</h3>
                  <Segments version={version} />
                </article>
              ))}
            </div>
          </Fold>
        </div>
      )}
    </section>
  );
}
