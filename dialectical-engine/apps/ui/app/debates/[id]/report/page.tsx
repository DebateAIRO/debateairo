import { cookies } from "next/headers";
import { SupportWidget } from "@/components/support/SupportWidget";
import { V4ReportClient } from "@/components/v4/V4ReportClient";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

/**
 * V4 initial (2026-10-28), D5: the report of one debate; `id` is a run id or an answer id, as on the map page. The level
 * ruling (owner, 5 Nov; links since 9 Nov): the report shows the debate's own level, read from the server, never one from
 * the address (`?level=`) or the browser.
 */
export default async function V4ReportPage({ params }: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  // newDebate: AuthGate and its legal-accept screen read newDebate.* keys.
  const [catalog, newDebateCatalog] = await Promise.all([
    loadNamespace(locale, "v4"),
    loadNamespace(locale, "newDebate")
  ]);
  // The help widget (95-help-widget.js) floats in the corner of the report; its print view leaves it out (95-help-widget.css).
  return (
    <>
      <V4ReportClient
        id={id}
        locale={locale}
        catalog={catalog}
        newDebateCatalog={newDebateCatalog}
      />
      <SupportWidget />
    </>
  );
}
