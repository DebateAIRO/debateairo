"use client";

import type { CleanedVersionShown } from "@debateai/contract";
import { Note } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * The version of a debate that can go public (migration 0301), inside the dialog of Make public (V4MakePublic.tsx): each part that changes, as
 * it is and as it would be, why, and the web pages left out, with the person's two answers. The texts are the debate's own, so they keep
 * their language and their direction.
 */

export type ReadyVersion = Extract<CleanedVersionShown, { state: "OFFERED" | "ACCEPTED" }>;
export const readyVersionOf = (cleaned: CleanedVersionShown | null): ReadyVersion | null =>
  cleaned?.state === "OFFERED" || cleaned?.state === "ACCEPTED" ? cleaned : null;

export function V4CleanedVersion({ version, sending, lost, catalog, onPublish, onKeepPrivate }: Readonly<{
  version: ReadyVersion; catalog: MessageCatalog; sending: boolean;
  /** The answer could not be sent: the site was not reached. */
  lost: boolean;
  onPublish: () => void; onKeepPrivate: () => void;
}>) {
  return (
    <div className="stack g16" data-cleaned-version={version.state}>
      <p className="t2">{t(catalog, "v4.cleaned.intro")}</p>
      <ul className="stack g12 v4CleanedList">
        {version.changes.map((change, index) => (
          <li key={index} className="card stack g4" data-cleaned-change={change.after === null ? "OUT" : "REWRITTEN"}>
            <p className="sm b" data-cleaned-why={change.reason}>{t(catalog, `v4.cleaned.reason.${change.reason}`)}</p>
            <p className="sm mut">{t(catalog, "v4.digCheck.now")}</p>
            <p className="t2" dir="auto" data-cleaned-before="">{change.before}</p>
            {change.after === null ? <p className="sm" data-cleaned-after="OUT">{t(catalog, "v4.cleaned.takenOut")}</p> : (
              <>
                <p className="sm mut">{t(catalog, "v4.digCheck.proposed")}</p>
                <p dir="auto" data-ai-generated="true" data-cleaned-after="">{change.after}</p>
              </>
            )}
          </li>
        ))}
        {version.dropped_sources.map((source, index) => (
          <li key={`source-${String(index)}`} className="card stack g4" data-cleaned-source="">
            <p dir="auto">{[source.title, source.site].filter((part) => part !== null && part !== "").join(" · ") || source.link}</p>
            <p className="sm">{t(catalog, "v4.cleaned.source")}</p>
          </li>
        ))}
      </ul>
      {lost ? <Note kind="bad" role="alert">{t(catalog, "v4.publishRequest.lost")}</Note> : null}
      <div className="row end g8 wrap">
        <button type="button" className="btn out" disabled={sending} onClick={onKeepPrivate} data-cleaned-keep="">{t(catalog, "v4.cleaned.keepPrivate")}</button>
        <button type="button" className="btn" disabled={sending} onClick={onPublish} data-cleaned-publish="">{t(catalog, "v4.cleaned.publish")}</button>
      </div>
    </div>
  );
}
