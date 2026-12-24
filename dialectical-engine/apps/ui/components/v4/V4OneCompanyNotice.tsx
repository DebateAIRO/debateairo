"use client";

import type { ReactNode } from "react";
import { I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * The notice an ask or a dig gets when only one company's AIs can be reached right now (the API held it with 409
 * ASK_ONE_COMPANY_NOTICE_REQUIRED, lib/v4/oneCompany.ts): what starting now means, then "Start with one company", which sends the same
 * ask again with the notice's sign, and "Wait for the others", which sends it to wait until another company's AIs can be reached. It says
 * nothing else: its own sentence already says that nothing started and nothing was used. The ask page draws it above its buttons, where a refusal would stand;
 * a dig's note (V4DigUndo.tsx) draws it in its place of the outcome, in its own small type, so it is made of spans there.
 */
export function V4OneCompanyNotice({ kind, several = false, about = null, busy = false, afterReading = false, onStart, onWait, catalog }: Readonly<{
  kind: "ask" | "dig";
  /** A dig's notice that holds for more than one dig of a press: its sentence speaks of all of them. */
  several?: boolean;
  /** Under a dig's notice, before its buttons: the cards it speaks of, where one notice holds for several digs of one press. */
  about?: ReactNode;
  /**
   * The ask comes after the reading step (its question was read, whichever button sends it): reading the question was already counted,
   * so the body says only that the debate has not started yet, nothing about the quota. Absent or false: a first ask's body, as before.
   * Ignored for a dig.
   */
  afterReading?: boolean;
  /** What was pressed here is on its way: neither button does anything. */
  busy?: boolean;
  onStart: () => void;
  onWait: () => void;
  catalog: MessageCatalog;
}>) {
  const title = t(catalog, "v4.oneCompany.ask.title");
  const body = t(catalog, kind === "dig" ? several ? "v4.oneCompany.digs.body" : "v4.oneCompany.dig.body" : afterReading ? "v4.oneCompany.ask.bodyAtStart" : "v4.oneCompany.ask.body");
  const start = () => { if (!busy) onStart(); };
  const wait = () => { if (!busy) onWait(); };
  if (kind === "dig") {
    return (
      <span className="stack g8 m4OneCompany" data-one-company-notice="dig">
        {/* The note's own ink: the kit's bold (.b) sets the page's, which cannot be read on the note's ground. */}
        <b>{title}</b>
        <span>{body}</span>
        {about}
        <span className="row g8">
          <button type="button" className="m4UndoBtn" data-one-company-start="" aria-busy={busy ? "true" : undefined}
            aria-disabled={busy ? "true" : undefined} onClick={start}>{t(catalog, "v4.oneCompany.ask.start")}</button>
          <button type="button" className="m4UndoBtn" data-one-company-wait="" aria-disabled={busy ? "true" : undefined}
            onClick={wait}>{t(catalog, "v4.oneCompany.ask.wait")}</button>
        </span>
      </span>
    );
  }
  // The kit's note (an icon, then one column), as the month pause's note on the map holds its sentence, its line and its button: the
  // title in bold and the body under it (the Free notice's two lines), then the two buttons in one row that wraps.
  return (
    <div className="note tell a4AskOneCompany" data-one-company-notice="ask">
      <I.info />
      <div className="stack g8">
        <div role="alert">
          <p className="b">{title}</p>
          <p className="t2">{body}</p>
        </div>
        <div className="row g8">
          <button type="button" className="btn sm m4Btn m4BtnPrimary" data-one-company-start="" aria-busy={busy ? "true" : undefined}
            aria-disabled={busy ? "true" : undefined} onClick={start}>{t(catalog, "v4.oneCompany.ask.start")}</button>
          <button type="button" className="btn out sm m4Btn" data-one-company-wait="" aria-disabled={busy ? "true" : undefined}
            onClick={wait}>{t(catalog, "v4.oneCompany.ask.wait")}</button>
        </div>
      </div>
    </div>
  );
}
