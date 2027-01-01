// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicAnswerDisclosure } from "../../apps/ui/components/PublicAnswerDisclosure.js";
import { V4MainAnswer } from "../../apps/ui/components/v4/V4MainAnswer.js";
import { I18nProvider } from "../../apps/ui/lib/i18n/I18nProvider.js";
import { languageBookFor } from "../../apps/ui/lib/i18n/languageBookMaker.js";

/*
 * A page the server draws with its dates is the same text in the browser's first draw, whatever the reader's time zone and whatever
 * languages the browser knows; right after it the date is the reader's own. A page that differs there is thrown away and drawn again
 * (React error 418).
 */

const serverZone = process.env["TZ"];
let root: Root | null = null;

afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (serverZone === undefined) delete process.env["TZ"]; else process.env["TZ"] = serverZone;
});

/** The server draws in UTC with every language; the reader's browser is in `zone` and knows no Irish or Maltese: it writes them in German. */
async function open(element: ReactElement, zone: string): Promise<{ first: string; now: string; complaints: string[] }> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  process.env["TZ"] = "UTC";
  const host = document.createElement("div");
  document.body.append(host);
  host.innerHTML = renderToString(element);
  const first = host.textContent!;
  process.env["TZ"] = zone;
  const Real = Intl.DateTimeFormat;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (tag?: string, options?: Intl.DateTimeFormatOptions) {
    return new Real(tag === undefined || /^(?:ga|mt)/u.test(String(tag)) ? "de" : tag, options);
  } as never);
  const complaints: string[] = [];
  await act(async () => { root = hydrateRoot(host, element, { onRecoverableError: (error) => complaints.push(String(error)) }); });
  return { first, now: host.textContent!, complaints };
}

const AS_OF = "2026-10-20T22:30:00.000Z";
const answer = { terminal: "DOWNGRADED", verdict: "CONTESTED", verdict_available: false, confidence_band: "bounded", summary_segments: [], badges: [],
  residual_objections: [], reversal_point: null, as_of: AS_OF } as never;
const disclosure = { "public.disclosure.evidenceAsOf": "Evidence as of {date}." };
const page = (locale: "en" | "ga" | "mt", child: ReactElement): ReactElement =>
  <I18nProvider locale={locale} catalog={{}} book={languageBookFor(locale)}>{child}</I18nProvider>;

describe("a date on a page the server draws", () => {
  it.each([
    ["en", "20 October 2026, 22:30", "21 October 2026, 12:30"],
    ["ga", "20 Deireadh Fómhair 2026 ag 22:30", "21 Deireadh Fómhair 2026 ag 12:30"],
    ["mt", "20 ta’ Ottubru 2026", "21 ta’ Ottubru 2026"]
  ] as const)("in %s is drawn alike by both, then stands in the reader's own zone", async (locale, server, reader) => {
    const seen = await open(page(locale, <PublicAnswerDisclosure answer={answer} catalog={disclosure} locale={locale} engineLines={false} />),
      "Pacific/Kiritimati");
    expect(seen.complaints).toEqual([]);
    expect(seen.first).toContain(server);
    expect(seen.now).toContain(reader);
    expect(seen.now).not.toMatch(/Oktober/u);
  });

  it("a debate's answer, a day only, does the same", async () => {
    const catalog = JSON.parse(readFileSync(resolve("apps/ui/messages/ga/v4.json"), "utf8")) as Record<string, string>;
    const mainAnswer = { writing: false, history: [], current: { version: 1, updated_at: AS_OF, trigger: "DIG", segments: [{ text: "Words." }] } } as never;
    const drawn = page("ga", <V4MainAnswer mainAnswer={mainAnswer} catalog={catalog} locale="ga" />);
    const seen = await open(drawn, "Pacific/Kiritimati");
    expect(seen.complaints).toEqual([]);
    expect(seen.first).toContain("20 Deireadh Fómhair 2026");
    expect(seen.now).toContain("21 Deireadh Fómhair 2026");
  });

  it("every date of the parts the server draws with a debate names its zone", () => {
    for (const name of ["v4/V4DebateHead", "v4/V4AnswerCard", "v4/V4MainAnswer", "v4/V4Panel", "v4/V4PathRewrite", "v4/V4PublicPanel", "v4/V4PublicReportPage",
      "v4/V4ReportClient", "PublicAnswerDisclosure", "../app/public/debate/[id]/private-copy/PrivateCopyPageClient"]) {
      const source = readFileSync(resolve("apps/ui/components", `${name}.tsx`), "utf8");
      expect(source, name).toContain("useViewerZone()");
      const dates = [...source.matchAll(/formatDate(?:AndTime)?\([^\n]*/gu)].map(([line]) => line);
      expect(dates.length, name).toBeGreaterThan(0);
      for (const line of dates) expect(line, name).toMatch(/timeZone: (?:zone|"UTC")|, zone\)/u);
    }
  });
});
