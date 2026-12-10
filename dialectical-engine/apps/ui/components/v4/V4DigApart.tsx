"use client";

import Link from "next/link";
import { Note } from "@/components/ui/kit";
import { V4ContributionNote } from "@/components/v4/V4ContributionNote";
import { V4DeletePrivate } from "@/components/v4/V4DeletePrivate";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { allMapsHref, type DeletedNews } from "@/lib/v4/allMaps";
import { ownWords, parseDigDetail } from "@/lib/v4/askText";
import type { DigApart } from "@/lib/v4/digApart";

/*
 * The head of a dig that keeps an address of its own (lib/v4/digApart.ts), drawn by the debate page in place of a debate's head. It says
 * it is a dig, with the words it was asked with; then, for a dig made on a public debate, which debate (a link to its public page) and what
 * became of the dig (V4ContributionNote: its state, the check's reason, and its rewrite of the path when there is one); for a dig whose own
 * debate is gone, that it is gone. Then Delete where lib/v4/digApart.ts offers it (the debate page's own V4DeletePrivate in its dig
 * words), else one line that says what the person can do. What the dig found stays on the page under this head: its short answer, under
 * "What this dig found", then its paths with their points and sources; the page leaves out what only a debate of its own has: its
 * report, Make public and public buttons, and any dig from here.
 */

/** What a person can do to have a dig deleted that has no Delete here, by what became of it (null: nothing to add). */
function noDeleteLineKey(apart: Exclude<DigApart, { kind: "NONE" }>): string | null {
  if (apart.deletable) return null;
  if (apart.kind === "GONE") return "v4.digApart.hasDigs";
  // Still checked: a refusal makes it deletable here; an allowed dig never is, so the line says "if".
  const state = apart.contribution.state;
  if (state === "CHECKING" || state === "DELAYED") return "v4.digApart.deleteAfterCheck";
  return "v4.digApart.deleteByRequest";
}

export function V4DigApart({ apart, runId, questionLine, catalog, publicCatalog, stillApart, onDeleted }: Readonly<{
  apart: Exclude<DigApart, { kind: "NONE" }>;
  runId: string;
  /** The dig's whole question line: its own words, and (on a public debate) the debate's question in its first added line. */
  questionLine: string;
  catalog: MessageCatalog;
  /** The `public` catalogue in the page's language (the Delete dialog's Cancel). */
  publicCatalog: MessageCatalog;
  /** The page's own word, read again, that the dig may still be deleted (V4DeletePrivate's `dig`). */
  stillApart: () => Promise<boolean | null>;
  onDeleted: (news: DeletedNews) => void;
}>) {
  const words = ownWords(questionLine);
  const debateQuestion = parseDigDetail(questionLine, catalog)?.parentQuestion.trim() ?? "";
  const noDelete = noDeleteLineKey(apart);
  return (
    <header className="stack g16" data-dig-apart={apart.kind}>
      <div className="stack g8">
        <h1 className="h-page" tabIndex={-1}>{t(catalog, "v4.digApart.title")}</h1>
        {/* Who wrote the dig's words is not known here, so they keep the AI mark, as a dig's line in "My questions" does. */}
        {words.length === 0 ? null : <p className="q" dir="auto" data-ai-generated="true" data-dig-apart-words="">{words}</p>}
      </div>
      {apart.kind === "PUBLIC" ? (
        <p className="t2" data-dig-apart-made-on="">
          {t(catalog, "v4.digApart.madeOn")}{" "}
          <Link className="link" dir="auto" href={`/public/debate/${encodeURIComponent(apart.contribution.public_ref)}`} data-dig-apart-debate="">
            {debateQuestion.length > 0 ? debateQuestion : t(catalog, "v4.digApart.openDebate")}
          </Link>
        </p>
      ) : (
        <div data-dig-apart-gone=""><Note kind="tell">{t(catalog, "v4.digApart.gone")}</Note></div>
      )}
      {apart.kind === "PUBLIC" ? <V4ContributionNote contribution={apart.contribution} catalog={catalog} /> : null}
      {noDelete === null ? null : <p className="sm t2" data-dig-apart-no-delete={noDelete}>{t(catalog, noDelete)}</p>}
      {apart.deletable ? (
        <V4DeletePrivate runId={runId} catalog={catalog} publicCatalog={publicCatalog} dig={{ stillApart }} onDeleted={onDeleted} />
      ) : null}
      <p className="sm"><Link className="link" href={allMapsHref()}>{t(catalog, "v4.digApart.toList")}</Link></p>
    </header>
  );
}
