import { cookies, headers } from "next/headers";
import { ExportDownloadClient } from "@/components/ExportDownloadClient";
import { exportArrivalCode } from "@/lib/exportArrival";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { NONCE_REQUEST_HEADER } from "../../content-security-policy.mjs";

export default async function ExportPage() {
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const catalog = await loadNamespace(locale, "settings");
  const nonce = (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined;
  return (
    <>
      {/* Ahead of the card it may have to hold back (lib/exportArrival.ts). */}
      {nonce === undefined ? null
        : <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: exportArrivalCode("__Host-debateai-csrf") }} />}
      <ExportDownloadClient catalog={catalog} />
    </>
  );
}
