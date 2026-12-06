import { cookies, headers } from "next/headers";
import type { ContractClient } from "@debateai/contract";
import type { ServerSessionChecks } from "@/components/AuthGate";
import { SupportWidget } from "@/components/support/SupportWidget";
import { V4DebateClient } from "@/components/v4/V4DebateClient";
import { readCrisisCountryHint } from "@/lib/crisisLines";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { createServerContractClient, readSessionChecks, readSessionCookie, readTrustedClientIp, settled } from "@/lib/serverApi";
import { loadV4, type V4Load } from "@/lib/v4/load";
import { parseReadingLevel } from "@/lib/v4/storage";

export const dynamic = "force-dynamic";

/*
 * V4 initial (2026-10-28), D3/D4/D6/D7: the map page. Every read is asker-scoped, so the server only picks the
 * locale, the catalogues and the reading level from the address (fix wave 1, Decision A: `?level=`, nothing stored in
 * the browser); the client loads the debate behind AuthGate (as the classic page does). W4-6: `?path=` (a link back
 * from a dig, or a part of a dig's trail) names the path the panel opens at first. With the session cookie the server
 * also answers the gates' checks and reads a finished debate, so the map shows without the browser waiting on them.
 */

/** A path id as the map names it (a story position, "#2" on a repeat); anything else opens the question itself. */
const PATH_PARAM = /^[A-Za-z0-9_.:#-]{1,160}$/u;

function parsePath(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && PATH_PARAM.test(raw) ? raw : null;
}

/**
 * The browser's own word that it is a phone: the client hint where it sends one, else "Mobi" in its description (what
 * phone browsers put there; a tablet does not). Only a first guess for the page the server draws: the page reads the real
 * width once it runs.
 */
function saysItIsAPhone(headerStore: Headers): boolean {
  const hint = headerStore.get("sec-ch-ua-mobile");
  if (hint !== null) return hint.trim() === "?1";
  return /Mobi/u.test(headerStore.get("user-agent") ?? "");
}

type FirstScreen = Readonly<{ checks: ServerSessionChecks | null; load: V4Load | null }>;

/**
 * What the browser would otherwise ask first, one request after another: the page gates' checks (session, age, legal) and
 * the debate's first read (its run, its answer and the answer's story, as the map's own first read does). Read here with
 * the session cookie, side by side, the answer beside the run. Only a finished debate's read is handed over: a running one is followed by the page's
 * own polling, as before. Nothing here can fail the page: a failed read hands over nothing and the browser asks itself.
 */
async function readFirstScreen(id: string, token: string | null, locale: string, headerStore: Headers): Promise<FirstScreen> {
  if (token === null) return { checks: null, load: null };
  let client: ContractClient;
  try {
    client = createServerContractClient(fetch, token, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore));
  } catch {
    return { checks: null, load: null };
  }
  const [checks, load] = await Promise.all([readSessionChecks(client, locale), settled(() => loadV4(id, client, { answerBeside: true }))]);
  return { checks, load: load.ok && load.value.kind === "SERVED" && load.value.runId === id ? load.value : null };
}

export default async function V4DebatePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const initialLevel = parseReadingLevel(query.level);
  const initialPath = parsePath(query.path);
  const cookieStore = await cookies();
  const requestedLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const headerStore = await headers();
  // public: the head's byline, in the words the debate's public page uses.
  const [catalog, homeCatalog, newDebateCatalog, billingCatalog, publicCatalog, firstScreen] = await Promise.all([
    loadNamespace(locale, "v4"),
    loadNamespace(locale, "home"),
    loadNamespace(locale, "newDebate"),
    loadNamespace(locale, "billing"),
    loadNamespace(locale, "public"),
    readFirstScreen(id, readSessionCookie(cookieStore), locale, headerStore)
  ]);
  // The help widget (95-help-widget.js) floats in the corner of the map.
  return (
    <>
      <V4DebateClient
        id={id}
        initialPath={initialPath}
        initialLevel={initialLevel}
        catalog={catalog}
        homeCatalog={homeCatalog}
        newDebateCatalog={newDebateCatalog}
        billingCatalog={billingCatalog}
        publicCatalog={publicCatalog}
        locale={locale}
        crisisCountryHint={readCrisisCountryHint(headerStore)}
        serverChecks={firstScreen.checks}
        initialLoad={firstScreen.load}
        phoneFirst={saysItIsAPhone(headerStore)}
      />
      <SupportWidget />
    </>
  );
}
