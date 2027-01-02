import { cookies, headers } from "next/headers";
import type { ContractClient, RunProjection, RunTotals } from "@debateai/contract";
import type { ServerSessionChecks } from "@/components/AuthGate";
import { SupportWidget } from "@/components/support/SupportWidget";
import { V4DebateClient } from "@/components/v4/V4DebateClient";
import { readCrisisCountryHint } from "@/lib/crisisLines";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";
import { createServerContractClient, readSessionChecks, readSessionCookie, readTrustedClientIp, settled } from "@/lib/serverApi";
import { readV4FirstReads, type V4FirstReads } from "@/lib/v4/firstReads";
import { loadV4, type V4Load } from "@/lib/v4/load";
import { parseReadingLevel } from "@/lib/v4/storage";
import { selectionFromQuery } from "@/lib/v4/questionAddress";
import { privateCopyOnInWebsite } from "@/lib/v4/privateCopySwitch";

export const dynamic = "force-dynamic";

/*
 * V4 initial (2026-10-28), D3/D4/D6/D7: the map page. Every read is asker-scoped, so the server only picks the
 * locale, the catalogues and the reading level from the address (fix wave 1, Decision A: `?level=`, nothing stored in
 * the browser); the client loads the debate behind AuthGate (as the classic page does). W4-6: `?path=` (a link back
 * from a dig, or a part of a dig's trail), `?open=` and `?dig=` name the question the panel opens at first. With the session cookie the server
 * also answers the gates' checks and reads a finished debate, so the map shows without the browser waiting on them.
 */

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

/**
 * The browser asked for the page again (Reload): it says so by asking for a fresh copy (`Cache-Control: max-age=0`, or `no-cache` for a
 * forced one), which a link, a typed address or Back never does. The page then stands as it was left, without its entrance.
 */
function isReload(headerStore: Headers): boolean {
  return /(?:^|,)\s*(?:max-age=0|no-cache)\s*(?:,|$)/iu.test(headerStore.get("cache-control") ?? "");
}

type FirstScreen = Readonly<{
  checks: ServerSessionChecks | null; load: V4Load | null; totals: RunTotals | null; firstReads: V4FirstReads | null;
  /** The debate is there and not finished (it waits, runs, is paused or failed): the page's outline is then not a finished map's. */
  unfinished: boolean;
}>;

const NOTHING_READ: FirstScreen = { checks: null, load: null, totals: null, firstReads: null, unfinished: false };

/**
 * How long the page waits for the totals line's read (ms). The line is an extra: the debate itself is never held for it, and
 * the page reads it again in the browser either way.
 */
const TOTALS_WAIT_MS = 400;

/**
 * The debate's totals line ("5 AIs · 278 AI calls · …"), read beside the debate so the line is in the page the server sends
 * and does not arrive later and push the answer down (phone loading, 6 Dec 2026). Null when the read fails or takes longer
 * than TOTALS_WAIT_MS: the page then shows the line once its own read answers, as before.
 */
async function readTotals(id: string, client: ContractClient): Promise<RunTotals | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), TOTALS_WAIT_MS); });
  try {
    return await Promise.race([Promise.resolve().then(() => client.readRunCalls(id)).then((calls) => calls.totals ?? null, () => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How long the page waits for the map's other first reads (lib/v4/firstReads.ts), counted as the totals' wait is, from the start of
 * the page's reads (ms). They are extras as the totals line is: what has not answered by then is asked in the browser, as before.
 */
const FIRST_READS_WAIT_MS = TOTALS_WAIT_MS;

/**
 * What the browser would otherwise ask first, one request after another: the page gates' checks (session, age, legal) and
 * the debate's first read (its run, its answer and the answer's story, as the map's own first read does). Read here with
 * the session cookie, side by side, the answer beside the run. Only a finished debate's read is handed over: a running one is followed by the page's
 * own polling, as before. Nothing here can fail the page: a failed read hands over nothing and the browser asks itself.
 *
 * With a finished debate go the reads whose answers used to add parts above the map after the first paint (its visibility, what it
 * used, its report's versions, its digs: lib/v4/firstReads.ts), so the page the server sends has its final arrangement. They are
 * asked only once the run read says the debate is finished (a running debate's page asks none of them here), and that run read is the
 * debate's own, made once.
 */
async function readFirstScreen(id: string, token: string | null, locale: string, headerStore: Headers): Promise<FirstScreen> {
  if (token === null) return NOTHING_READ;
  let client: ContractClient;
  try {
    const own = createServerContractClient(fetch, token, headerStore.get("user-agent") ?? undefined, readTrustedClientIp(headerStore));
    // The debate's run is read once here, whoever asks for it (the debate's own read, and the first reads' share of the month).
    const runReads = new Map<string, Promise<RunProjection>>();
    client = {
      ...own,
      readRun: (runId) => {
        const known = runReads.get(runId);
        if (known !== undefined) return known;
        const read = Promise.resolve().then(() => own.readRun(runId));
        runReads.set(runId, read);
        return read;
      }
    };
  } catch {
    return NOTHING_READ;
  }
  const startedAt = Date.now();
  const run = Promise.resolve().then(() => client.readRun(id)).then((read) => read, () => null);
  const firstReads = run
    .then((read) => (read !== null && read.state === "SETTLED"
      ? readV4FirstReads(id, client, Math.max(0, FIRST_READS_WAIT_MS - (Date.now() - startedAt))) : null))
    .then((read) => read, () => null);
  const [checks, load, totals, first, runRead] = await Promise.all([
    readSessionChecks(client, locale), settled(() => loadV4(id, client, { answerBeside: true })), readTotals(id, client), firstReads, run
  ]);
  const served = load.ok && load.value.kind === "SERVED" && load.value.runId === id ? load.value : null;
  // The totals and the other first reads go only with a finished debate's read: while a debate runs its count still grows, and the page shows none.
  return { checks, load: served, totals: served === null ? null : totals, firstReads: served === null ? null : first,
    unfinished: served === null && runRead !== null && runRead.state !== "SETTLED" };
}

export default async function V4DebatePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const initialLevel = parseReadingLevel(query.level);
  // The question the address names, read as the browser reads it, so the page drawn here opens the one the browser opens first.
  const initialSelection = selectionFromQuery(query);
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
        initialSelection={initialSelection}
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
        initialTotals={firstScreen.totals}
        firstReads={firstScreen.firstReads}
        unfinished={firstScreen.unfinished}
        arrives={!isReload(headerStore)}
        privateCopyOn={privateCopyOnInWebsite()}
      />
      <SupportWidget />
    </>
  );
}
