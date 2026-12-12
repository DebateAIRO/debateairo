"use client";

import Link from "next/link";
import type { AnswerContribution } from "@debateai/contract";
import { I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { refusalWhyKey } from "@/lib/v4/refusalWords";
import { V4RefusalFacts } from "@/components/v4/V4RefusalFacts";

/*
 * Decision 13: a dig made on a public debate says what became of it, to the digger only (the API serves `contribution` to no one else). 0157 (D1): after a
 * review step, it links to the person's statement of reasons, which gives the ground and the routes. DELAYED (finishing it failed on our side and the runner
 * tries it again) and NOT_FINISHED (it could finally not be finished) say so in plain words, with no reason and no link. Migration 0206: kept private by the
 * check, it says why when the server says it (`refusal`), and what an allowed dig changed above itself that the check kept off the page (`kept_off`), each
 * with the facts every refusal gives: an automated check, and how to ask a person to review it.
 */
const REVIEWED: ReadonlySet<AnswerContribution["state"]> = new Set(["REMOVED_AFTER_REVIEW", "KEPT_PRIVATE_BY_REVIEW", "OFF_THE_PAGE_FOR_REVIEW"]);

export function V4ContributionNote({ contribution, catalog }: Readonly<{ contribution: AnswerContribution | undefined; catalog: MessageCatalog }>) {
  if (contribution === undefined) return null;
  const rewrite = contribution.rewrite ?? null;
  return (
    // The redesign: a notice (kit.note) with the globe, as the public page is what it speaks of.
    <div className="note mp-pContrib">
      <I.globe />
      <div className="stack g8">
        <p className="m4ContributionNote" role="status" data-state={contribution.state}
          data-refusal-why={contribution.state === "KEPT_PRIVATE" ? refusalWhyKey(contribution.refusal) : undefined}>
          {contribution.state === "KEPT_PRIVATE" && contribution.refusal !== undefined
            ? t(catalog, "v4.contribution.KEPT_PRIVATE_WHY", { why: t(catalog, refusalWhyKey(contribution.refusal)) })
            : t(catalog, `v4.contribution.${contribution.state}`)}
          {contribution.state === "ON_THE_PAGE" ? (
            <>
              {" "}
              <Link className="link m4Link" href={`/public/debate/${encodeURIComponent(contribution.public_ref)}`}>{t(catalog, "v4.contribution.seePage")}</Link>
            </>
          ) : REVIEWED.has(contribution.state) ? (
            <>
              {" "}
              <Link className="link m4Link" href="/settings/notices">{t(catalog, "v4.contribution.statement")}</Link>
            </>
          ) : null}
        </p>
        {(contribution.kept_off ?? []).map((entry) => (
          <p key={entry.part} className="sm" data-contribution-kept-off={entry.part} data-refusal-why={refusalWhyKey(entry.refusal)}>
            {t(catalog, `v4.contribution.keptOff.${entry.part}`, { why: t(catalog, refusalWhyKey(entry.refusal)) })}
          </p>
        ))}
        {contribution.state === "KEPT_PRIVATE" || (contribution.kept_off ?? []).length > 0 ? <V4RefusalFacts catalog={catalog} /> : null}
        {rewrite === null ? (
          contribution.state === "CHECKING" ? <p className="sm t2" data-contribution-rewrite="WRITING">{t(catalog, "v4.contribution.rewriteWriting")}</p> : null
        ) : (
          <section className="stack g8 m4ContributionRewrite" data-contribution-rewrite="READY">
            <h3 className="sm b">{t(catalog, "v4.contribution.rewriteTitle")}</h3>
            {/* EU AI Act Art. 50(2): the rewrite is the AIs' (marked as in V4PathRewrite); the heading above is the site's. */}
            <p data-ai-generated="true"><strong className="b">{rewrite.line}</strong></p>
            <p className="t2" data-ai-generated="true">{rewrite.summary}</p>
            {/* Migration 0258: served with no check, its second AI never asked; our own words, so not marked as AI text. */}
            {rewrite.not_checked === true ? <p className="sm t2" data-rewrite-not-checked="">{t(catalog, "v4.answer.notChecked")}</p> : null}
            {rewrite.what_changed.length === 0 ? null : <ul className="mp-pList sm t2" data-ai-generated="true">{rewrite.what_changed.map((sentence) => <li key={sentence}>{sentence}</li>)}</ul>}
          </section>
        )}
      </div>
    </div>
  );
}
