"use client";

import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * V4 screen review, 3 Nov (dig-f23): the page's own question before a link would lose words the person typed and has
 * not added yet: "Leave this page? Your view isn't added yet." [Stay] [Leave]. Stay is the first choice and has the
 * focus; Escape stays. A real modal: Tab stays on its two buttons. It appears at once (no motion).
 * V4 start step, Task 76c (read-f2, choose-f2): the ask page's logo asks the same way with its own sentence (`question`).
 */
export function V4LeaveQuestion(props: Readonly<{ onStay: () => void; onLeave: () => void; catalog: MessageCatalog; question?: string }>) {
  const { onStay, onLeave, catalog, question } = props;
  const titleId = useId();
  const stayRef = useRef<HTMLButtonElement | null>(null);
  const leaveRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    stayRef.current?.focus();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onStay();
      return;
    }
    if (event.key !== "Tab") return;
    event.preventDefault();
    (document.activeElement === stayRef.current ? leaveRef.current : stayRef.current)?.focus();
  };
  // The redesign's small dialog (app.css .scrim .dlg): the question, Stay (ink, focused) and Leave (outlined).
  return (
    <div className="scrim ak-leave a4LeaveBackdrop">
      <div className="dlg stack g24 a4Leave" role="alertdialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <p className="h-sec a4LeaveTitle" id={titleId}>{question ?? t(catalog, "v4.suggest.leaveQuestion")}</p>
        <div className="row g8 a4LeaveActions">
          <button ref={stayRef} type="button" className="btn" onClick={onStay}>{t(catalog, "v4.suggest.leaveStay")}</button>
          <button ref={leaveRef} type="button" className="btn out" onClick={onLeave}>{t(catalog, "v4.suggest.leaveGo")}</button>
        </div>
      </div>
    </div>
  );
}
