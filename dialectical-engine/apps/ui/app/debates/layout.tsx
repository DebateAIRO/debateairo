import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { V4DigUndoHost } from "@/components/v4/V4DigUndo";
import { isLocale, LOCALE_COOKIE } from "@/lib/i18n/locales";
import { loadNamespace } from "@/lib/i18n/server";

/*
 * V4 initial (2026-10-28): the V4 pages live under /v4. Since the redesign (28 Nov 2026) they draw the design's parts only,
 * styled by the app's one set of sheets (app/design, loaded by app/layout.tsx); their old app/v4/*.css sheets are gone. The
 * root keeps its `v4Root` class as a hook (the design's sheets and the motion tokens of app/design/base.css name it).
 */

/**
 * The words the site-wide dig note uses: the catalogue's "undo", "dig" and "digMode" groups only (v4.<group>.…), so the
 * layout does not send the whole catalogue a second time; and "privateCopy", for a dig kept private whose note offers the
 * way to the person's copy.
 */
const HOST_GROUPS: ReadonlySet<string> = new Set(["undo", "dig", "digMode", "privateCopy"]);

/*
 * V4 UX fixes (owner pick dig-d3, 3 Nov): the layout stays mounted while the person moves between V4 pages, so it holds
 * the site-wide dig note: a dig pressed on the map keeps its Undo window and its Undo on the report or the ask page. A page
 * that draws the notes in its own bottom stack (the map) claims them, and this holder steps back.
 */
export default async function V4Layout({ children }: { children: ReactNode }) {
  const requestedLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(requestedLocale) ? requestedLocale : "en";
  const catalog = await loadNamespace(locale, "v4");
  const words = Object.fromEntries(Object.entries(catalog).filter(([key]) => HOST_GROUPS.has(key.split(".")[1] ?? "")));
  return (
    <div className="v4Root">
      {children}
      <V4DigUndoHost catalog={words} locale={locale} />
    </div>
  );
}
