"use client";

import { useId, useState, type JSX, type ReactNode } from "react";
import { FloorAnswer } from "@/components/FloorAnswer";
import { localeDirection } from "@/lib/i18n/questionLocale";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { floorAnswerView } from "@/lib/v3/floorAnswer";
import type { StoryView } from "@/lib/v3/storyView";
import { morePathsWords, storyFateWords, storyLabelWords, type StoryFateValue } from "@/lib/v3/storyWords";

/** Every line a model wrote carries the machine-readable mark (its language is the strip's own). */
const AI = { "data-ai-generated": "true" } as const;

/**
 * What became of a position, as a mark and a word (build/app/screens/15-classic.js `fate`): whole ink held up, half
 * ink partly held, hatched fell, the open ring set aside. The word keeps its meaning without the mark.
 */
const FATE_MARK: Record<StoryFateValue, string> = {
  HELD_UP: "sh-sure",
  PARTLY_HELD: "part",
  FELL: "sh-fell",
  SET_ASIDE: "open"
};

/** Today's composed answer, as the model wrote it: plain paragraphs, never HTML. */
function ComposedAnswer({ text }: { text: string | null }): JSX.Element | null {
  if (text === null) return null;
  return (
    <div className="stack g12" {...AI} data-story-fallback="true">
      {text.split("\n\n").map((paragraph, index) => <p key={index}>{paragraph}</p>)}
    </div>
  );
}

/**
 * The answer shown while there is no story: today's composed answer, or for a floor answer (spec §14.4.4) "Our best
 * answer:" and the leading position's statement, in the strip's language. The label above already says the label.
 */
function InterimAnswer({ view, catalog, locale }: { view: StoryView; catalog: MessageCatalog; locale: string }): JSX.Element | null {
  if (view.floor !== null) return <FloorAnswer view={floorAnswerView(view.floor, catalog, locale, locale)} showLabel={false} />;
  return <ComposedAnswer text={view.fallbackText} />;
}

/** The answer on the slab (design `.slab.cl-ans`): what was found on the left, what would change it on the right. */
function StoryAnswer({ view, catalog, locale }: { view: StoryView; catalog: MessageCatalog; locale: string }): JSX.Element {
  // While the story is written, and when it cannot be, the reader still gets today's answer beside the status line
  // (spec §14.2: always an answer).
  if (view.status === "WRITING" || view.status === "UNAVAILABLE") {
    const interim = <InterimAnswer view={view} catalog={catalog} locale={locale} />;
    const status = view.status === "WRITING" ? (
      <div className="stack g8">
        <p className="lead t2" role="status" data-writing="true">{t(catalog, "public.story.writing")}</p>
        <p className="sm mut">{t(catalog, "public.story.writingNote")}</p>
      </div>
    ) : (
      <p className="lead t2" data-story-unavailable="true">
        {view.fallbackText === null && view.floor === null
          ? t(catalog, "public.story.unavailableEmpty")
          : t(catalog, "public.story.unavailable")}
      </p>
    );
    return (
      <div className="slab cl-ans">
        <div className="stack g16">{status}</div>
        <div className="stack g16">{interim}</div>
      </div>
    );
  }
  return (
    <div className="slab cl-ans">
      <div className="stack g16">
        {view.headline === null ? null : <h3 className="q big" {...AI} data-story-headline="true">{view.headline}</h3>}
        {view.confidence === null ? null : <p className="lead t2" {...AI} data-story-confidence="true">{view.confidence}</p>}
        {view.summary === null ? null : <p {...AI} data-story-summary="true">{view.summary}</p>}
      </div>
      <div className="stack g16">
        {view.change === null ? null : (
          <div className="stack g4" data-story-change="true">
            <h4 className="b">{t(catalog, "public.story.changeLead")}</h4>
            <p className="t2" {...AI}>{view.change}</p>
          </div>
        )}
        {view.reviewerNote === null ? null : (
          <div className="cl-know stack g4" data-box="note">
            <h4 className="b">{t(catalog, "public.story.noteTitle")}</h4>
            <p className="t2" {...AI}>{view.reviewerNote}</p>
          </div>
        )}
        {view.reservation ? <p className="sm mut" data-box="reservation">{view.notChecked === true ? t(catalog, "public.story.notChecked") : t(catalog, "public.story.reservation")}</p> : null}
      </div>
    </div>
  );
}

/** The list of the positions the debate explored: one row a position, its fate as a mark and a word, then its line. */
function StoryPositions({ view, catalog, locale }: { view: StoryView; catalog: MessageCatalog; locale: string }): JSX.Element | null {
  if (view.status !== "READY" && view.status !== "READY_WITH_RESERVATION") return null;
  if (view.paths.length === 0) return null;
  const more = morePathsWords(view.morePaths, catalog, locale);
  const title = t(catalog, "public.story.pathsListName");
  return (
    <div className="panel">
      <h3 className="h-sec">{title}</h3>
      <ul className="rows cl-scan" aria-label={title}>
        {view.paths.map((path, index) => (
          <li key={`${index}:${path.positionRef}`} className="cl-fate">
            <span className={path.fate === "FELL" ? "cl-fw fell" : "cl-fw"} data-fate={path.fate}>
              <i className={`cl-mk ${FATE_MARK[path.fate]}`} aria-hidden="true" />{storyFateWords(path.fate, catalog)}
            </span>
            <p className="t2" {...AI}>{path.line}</p>
          </li>
        ))}
        {more === null ? null : <li className="cl-also"><span /><p className="sm mut">{more}</p></li>}
      </ul>
    </div>
  );
}

/**
 * The owner page's verdict story (spec 2026-09-26 §10, §14), drawn as the design's story tray
 * (build/app/screens/15-classic.js `story`): a fold whose head holds the title, the label, the PDF download and
 * Hide / Show; the answer on the slab; under it the positions and what was also raised. Everything in it, the fixed
 * words included, is in the QUESTION's language: `catalog` is the `public` catalogue of `locale`, and the tray
 * carries that locale's `lang` and `dir`. The label is the arithmetic label in human words; the confidence line is
 * the storyteller's own sentence. Every model-written string is a React text child: never HTML, Markdown or a link.
 * The download is a plain link to the PDF route, which answers with an attachment; it is not a Next Link, so nothing
 * prefetches a PDF render. `alsoRaised` is the "Also raised, not debated" panel the page hands in.
 */
export function StoryPanel({
  view,
  catalog,
  locale,
  alsoRaised = null
}: {
  view: StoryView;
  catalog: MessageCatalog;
  locale: string;
  alsoRaised?: ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(true);
  const titleId = useId();
  const bodyId = useId();
  const title = t(catalog, "public.story.panelTitle");
  const positions = <StoryPositions view={view} catalog={catalog} locale={locale} />;
  const ready = view.status === "READY" || view.status === "READY_WITH_RESERVATION";
  const subParts = [ready && view.paths.length > 0, alsoRaised !== null && alsoRaised !== undefined].filter(Boolean).length;
  return (
    <section
      className={`tray fold cl-story${open ? " open" : ""}`}
      aria-labelledby={titleId}
      lang={locale}
      dir={localeDirection(locale)}
      data-story-status={view.status}
    >
      <div className="trayTop">
        <div className="row g12">
          <h2 className="b" id={titleId}>{title}</h2>
          {view.label === null ? null : (
            <span className="tag line" data-verdict={view.verdictState ?? "none"}>{storyLabelWords(view.label, catalog)}</span>
          )}
        </div>
        <div className="row g16">
          {view.pdfHref !== null ? (
            <a className="link sm cl-dl" href={view.pdfHref}>{t(catalog, "public.story.download")}</a>
          ) : view.reportUnsupported ? (
            <p className="sm mut cl-dl">{t(catalog, "public.story.reportUnsupported")}</p>
          ) : null}
          <button type="button" className="btn quiet sm" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((now) => !now)}>
            <span className="cl-whenOpen">{t(catalog, "public.story.hide")}</span>
            <span className="cl-whenShut">{t(catalog, "public.story.show")}</span>
          </button>
        </div>
      </div>
      <div className="foldB" id={bodyId}>
        <div>
          <div className="cl-storyIn">
            <StoryAnswer view={view} catalog={catalog} locale={locale} />
            {subParts === 0 ? null : (
              <div className={subParts === 1 ? "cl-sub one" : "cl-sub"}>
                {positions}
                {alsoRaised}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
