"use client";

import { useId } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import debateDrawersEnglish from "@/messages/en/debateDrawers.json";
import { useDialogSurface } from "@/components/dialogSurface";
import { Facts, Tile, type FactItem } from "@/components/ui/kit";

/**
 * The guide's rows (design 15-classic `guide`) as fact cards: blue where it tells, both colours where it speaks of the
 * two sides, orange where it says what a person can do. The out-of-date fourth row (an Outline view, Markdown export
 * and a version compare the page does not have) is gone with the redesign.
 */
const GUIDE_ITEMS: readonly { icon: FactItem["icon"]; kind?: FactItem["kind"]; titleKey: string; bodyKey: string }[] = [
  { icon: "pencil", titleKey: "debateDrawers.guide.liveGenerationTitle", bodyKey: "debateDrawers.guide.liveGenerationBody" },
  { icon: "users", kind: "pair", titleKey: "debateDrawers.guide.attributionTitle", bodyKey: "debateDrawers.guide.attributionBody" },
  { icon: "search", kind: "ask", titleKey: "debateDrawers.guide.challengeTitle", bodyKey: "debateDrawers.guide.challengeBody" }
];

/**
 * "How it works": the engine explaining itself, so the dialog takes the crest and the two lights. It closes with
 * "Got it", Escape, or a press on the dim around it, and returns focus to the control that opened it.
 */
export function GuideModal({
  onClose,
  catalog = debateDrawersEnglish
}: {
  onClose: () => void;
  catalog?: MessageCatalog;
}) {
  const dialogRef = useDialogSurface<HTMLDivElement>(onClose);
  const titleId = useId();
  return (
    <div className="scrim cl-over cl-guide" onClick={onClose}>
      <div ref={dialogRef} tabIndex={-1} className="dlg wide crest lit" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal aria-labelledby={titleId}>
        <div className="stack g24">
          <div className="row g16 nowrap top">
            <Tile icon="help" kind="tell" size="lg" />
            <h2 id={titleId} className="q big grow">{t(catalog, "debateDrawers.guide.title")}</h2>
          </div>
          <Facts items={GUIDE_ITEMS.map((item) => ({
            key: item.titleKey,
            icon: item.icon,
            kind: item.kind,
            title: t(catalog, item.titleKey),
            text: t(catalog, item.bodyKey)
          }))} />
          <div className="row end">
            <button type="button" className="btn" onClick={onClose}>
              {t(catalog, "debateDrawers.guide.gotIt")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
