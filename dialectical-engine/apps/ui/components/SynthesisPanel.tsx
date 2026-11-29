"use client";

import { useId, type ReactNode } from "react";
import { FloorAnswer } from "@/components/FloorAnswer";
import { useDebateTextLang } from "@/components/debateTextLang";
import type { Synthesis } from "@/lib/types";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { FloorAnswerView } from "@/lib/v3/floorAnswer";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";

export type SynthesisView = {
  ready: boolean;
  pending: boolean;
  streaming: boolean;
  /** V2 structured synthesis: lead with the verdict + sections, no pro/con cards. */
  structured: boolean;
  proClaim: string;
  conClaim: string;
  verdict: string;
  verdictGate?: Synthesis["verdict_gate"];
  meta: string;
  lean?: { pct: number; label: string; source: "dialectical" | "structural" } | null;
  sections?: { title: string; items: string[] }[];
  /**
   * A components-only answer whose label the engine kept (spec 2026-09-26
   * §14.4.4): the verdict card shows the floor answer in place of the
   * "Components-only…" line. Null or absent for every other answer.
   */
  floor?: FloorAnswerView | null;
};

/**
 * The answer while the debate has no story to show (build/app/screens/15-classic.js `answerRunning`): the tray of the
 * answer with its slab. While the tree is still being argued the slab holds grey bars and "Synthesis runs once the tree
 * completes…"; while the answer is being written it shows the words as they arrive; once it is served (and before its
 * story, or with none) it shows the composed answer, the floor answer, or the line that says why it is withheld, and the
 * lists the answer carries (agreements, tensions, evidence gaps, key takeaways). The design shows no numbers about a
 * debate, so the old "Leans" bar is gone, and the empty "strongest pro / con" cards of the older two-sided format with it.
 * `title` is the tray's heading (the page passes the story's title, in the question's language, `titleLang`);
 * `after` is what the page puts under the slab (the "Also raised, not debated" panel).
 */
export function SynthesisPanel({
  catalog = debateDrawersEnglish,
  title,
  titleLang,
  after = null,
  ...view
}: SynthesisView & { catalog?: MessageCatalog; title?: string; titleLang?: string; after?: ReactNode }) {
  const titleId = useId();
  const verdictWithheld = view.verdictGate?.state === "suppressed_no_evidence";
  // The debate's own words take its language; the panel's fallbacks are interface copy.
  const textLang = useDebateTextLang();
  const waiting = view.pending && !view.streaming;
  const verdictBody = verdictWithheld
    ? <p className="t2">{t(catalog, "debateDrawers.synthesis.verdictWithheld")}</p>
    : view.floor
      ? <FloorAnswer view={view.floor} showLabel />
      : view.verdict
        ? (
          <div className="stack g12" data-ai-generated="true" data-synthesis-verdict="true" {...textLang}>
            {view.verdict.split("\n\n").map((paragraph, index, all) => (
              <p key={index}>{paragraph}{view.streaming && index === all.length - 1 ? <span className="cl-cur" aria-hidden="true" /> : null}</p>
            ))}
          </div>
        )
        : <p className="t2">{t(catalog, "debateDrawers.common.pending")}</p>;
  const sections = view.sections ?? [];
  return (
    <section className="tray" aria-labelledby={titleId} data-synthesis-panel={waiting ? "pending" : view.streaming ? "streaming" : "ready"}>
      <div className="trayTop">
        <h2 className="b" id={titleId} lang={titleLang}>{title ?? t(catalog, "debateDrawers.synthesis.title")}</h2>
      </div>
      <div className="slab cl-ans">
        {waiting ? (
          <>
            <div className="stack g12" aria-hidden="true">
              <span className="cl-slk" style={{ width: "82%", height: 22 }} />
              <span className="cl-slk" style={{ width: "58%", height: 22 }} />
            </div>
            <div className="stack g12">
              <p className="t2">{t(catalog, "debateDrawers.synthesis.pendingNote")}</p>
              <span className="cl-slk" style={{ width: "90%" }} aria-hidden="true" />
              <span className="cl-slk" style={{ width: "74%" }} aria-hidden="true" />
              <span className="cl-slk" style={{ width: "46%" }} aria-hidden="true" />
            </div>
          </>
        ) : (
          <>
            <div className="stack g16" data-verdict-body>{verdictBody}</div>
            <div className="stack g16">
              {sections.map((section) => (
                <div key={section.title} className="stack g4">
                  <h3 className="b">{section.title}</h3>
                  <ul className="stack g4" data-ai-generated="true">
                    {section.items.map((item) => <li key={item} className="t2" {...textLang}>{item}</li>)}
                  </ul>
                </div>
              ))}
              {view.meta ? <p className="sm mut">{view.meta}</p> : null}
            </div>
          </>
        )}
      </div>
      {after}
    </section>
  );
}
