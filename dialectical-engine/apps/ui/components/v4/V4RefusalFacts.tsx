import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * Migration 0206: what every refusal on this site says beside its reason, in the very lines the "Make public" refusal uses
 * (v4.makePublic.*): that an automated check decided with no person involved, where it stays (said by the line above it, or here for a
 * Free debate) and how to ask a person to review it.
 */
export function V4RefusalFacts({ catalog, stillPrivate = false }: Readonly<{
  catalog: MessageCatalog;
  /** A Free debate's own line: the debate stays private and only its owner sees it. */
  stillPrivate?: boolean;
}>) {
  return (
    <div className="stack g4" data-refusal-facts="">
      <p className="sm t2">{t(catalog, "v4.makePublic.refused.automated")}</p>
      {stillPrivate ? <p className="sm t2">{t(catalog, "v4.makePublic.stillPrivate")}</p> : null}
      <p className="sm t2">{t(catalog, "v4.makePublic.refused.appeal")}</p>
    </div>
  );
}
