import { cookies, headers } from "next/headers";
import type { ContractClient } from "@debateai/contract";
import type { ServerSessionChecks } from "@/components/AuthGate";
import { SupportWidget } from "@/components/support/SupportWidget";
import { V4ReportClient } from "@/components/v4/V4ReportClient";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import type { MessageCatalog } from "@/lib/i18n/translate";
import { createServerContractClient, readSessionChecks, readSessionCookie, readTrustedClientIp } from "@/lib/serverApi";
import { lateIsNull } from "@/lib/lateIsNull";
import { readReportFirst, type ReportFirstRead } from "@/lib/v4/reportFirstRead";

export const dynamic = "force-dynamic";

type FirstScreen = Readonly<{ checks: ServerSessionChecks | null; first: ReportFirstRead | null }>;

/**
 * How long the page waits for the report's first read (ms). Past it the page is sent without one, and the browser reads behind
 * the waiting view: an account with a long question list, or a slow server, never leaves the reader on an empty screen.
 */
const FIRST_READ_WAIT_MS = 2_500;

/**
 * What the browser would otherwise ask first, one request after another, behind four waiting views in a row (screen flicker check,
 * 1 Jan 2027): the page gates' checks (session, age, legal) and the report's first read (the debate, its report versions, its digs;
 * lib/v4/reportFirstRead.ts). Read here with the session cookie, side by side, as the map page reads its own first screen
 * (app/debates/[id]/page.tsx). Nothing here can fail the page: a failed read hands over nothing and the browser asks itself.
 *
 * Every read goes to the same owner-only routes as the browser's, with this request's own session cookie and no cache, so the server
 * can hand over only what that person's browser could read. And it is handed over only when both gates are answered (a valid session,
 * no age check owed, nothing to accept): the browser reads the report only behind them, so none of it is in a page they still hold.
 */
async function readFirstScreen(id: string, token: string | null, locale: string, catalog: Promise<MessageCatalog>, headerStore: Headers): Promise<FirstScreen> {
  if (token === null) return { checks: null, first: null };
  let client: ContractClient;
  try {
    client = createServerContractClient(fetch, token, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore));
  } catch {
    return { checks: null, first: null };
  }
  const [checks, first] = await Promise.all([
    readSessionChecks(client, locale),
    // The digs' question lines are read with the reader's own catalogue, as the browser reads them.
    lateIsNull(catalog.then((words) => readReportFirst(id, client, words), () => null), FIRST_READ_WAIT_MS)
  ]);
  return { checks, first: checks?.legalClear === true ? first : null };
}

/**
 * V4 initial (2026-10-28), D5: the report of one debate; `id` is a run id or an answer id, as on the map page. The level
 * ruling (owner, 5 Nov; links since 9 Nov): the report shows the debate's own level, read from the server, never one from
 * the address (`?level=`) or the browser. With the session cookie the server also answers the gates' checks and makes the
 * report's first read, so the report shows without the browser waiting on them.
 */
export default async function V4ReportPage({ params }: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const headerStore = await headers();
  const v4Catalog = loadNamespace(locale, "v4");
  // newDebate: AuthGate and its legal-accept screen read newDebate.* keys.
  const [catalog, newDebateCatalog, firstScreen] = await Promise.all([
    v4Catalog,
    loadNamespace(locale, "newDebate"),
    readFirstScreen(id, readSessionCookie(cookieStore), locale, v4Catalog, headerStore)
  ]);
  // The help widget (95-help-widget.js) floats in the corner of the report; its print view leaves it out (95-help-widget.css).
  return (
    <>
      <V4ReportClient
        id={id}
        locale={locale}
        catalog={catalog}
        newDebateCatalog={newDebateCatalog}
        serverChecks={firstScreen.checks}
        firstRead={firstScreen.first}
      />
      <SupportWidget />
    </>
  );
}
