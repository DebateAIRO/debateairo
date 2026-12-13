// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { V4RewriteCardNote } from "../../apps/ui/components/v4/V4PathRewrite.js";
import { t } from "../../apps/ui/lib/i18n/translate.js";
import { PrivateCopyProvider, type PrivateCopyLane } from "../../apps/ui/lib/v4/privateCopy.js";
import type { V4Path } from "../../apps/ui/lib/v4/types.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/*
 * The line under a path a dig added, on a public page's map and on the person's private copy of it: the person's own private dig's path is
 * said as theirs on the copy; every other added path, and the public page itself, keep today's "Added on the public page" sentences.
 */
const CATALOG = v4English as Record<string, string>;
const OWN_REF = "a1b2c3d4-0000-4000-8000-000000000001";
const OTHER_REF = "a1b2c3d4-0000-4000-8000-000000000002";
const DATE = "3 May 2026";

function addedPath(added: NonNullable<V4Path["added"]>): V4Path {
  return { id: added.ref ?? "pos", fate: null, line: "A second pier", points: [], counts: { CONFIRMED: 0, DISPUTED: 0, UNVERIFIED: 0, DIDNT_HOLD: 0 },
    unchecked: 0, open: [], trust: null, added } as unknown as V4Path;
}
const lane = (ownRefs: readonly string[]): PrivateCopyLane => ({ publicRef: "pub", open: true, digs: [], homes: new Map(), ownRefs: new Set(ownRefs),
  runOfDigRef: () => null, retry: async () => "RETRIED" as never, onStarted: () => undefined });
const line = (path: V4Path, copy: PrivateCopyLane | null): string => {
  const note = <V4RewriteCardNote path={path} catalog={CATALOG} locale="en" />;
  const html = renderToStaticMarkup(copy === null ? note : <PrivateCopyProvider value={copy}>{note}</PrivateCopyProvider>);
  return new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
};

describe("the line under an added path", () => {
  const own = addedPath({ place: "w", on: "2026-05-03", by: "Ferry Fan", summary: "", ref: OWN_REF, from: "wouldChange" });
  const ownNoKind = addedPath({ place: "w", on: "2026-05-03", by: null, summary: "", ref: OWN_REF });
  const other = addedPath({ place: "o:1", on: "2026-05-03", by: "Ferry Fan", summary: "", ref: OTHER_REF, from: "objection" });

  it("on the copy, the person's own private dig's path says it is theirs, by the card it was dug from", () => {
    expect(line(own, lane([OWN_REF]))).toBe(t(CATALOG, "v4.privateCopy.addedPath.wouldChange", { date: DATE }));
    expect(line(ownNoKind, lane([OWN_REF]))).toBe(t(CATALOG, "v4.privateCopy.addedBy", { date: DATE }));
    expect(line(own, lane([OWN_REF]))).not.toContain("public page");
  });

  it("on the copy, a path someone else added keeps today's sentence", () => {
    expect(line(other, lane([OWN_REF]))).toBe(t(CATALOG, "v4.map.addedOnPublicPageBy", { name: "Ferry Fan", date: DATE }));
  });

  it("off the copy (the public page, the owner's map), every added path keeps today's sentence", () => {
    expect(line(own, null)).toBe(t(CATALOG, "v4.map.addedOnPublicPageBy", { name: "Ferry Fan", date: DATE }));
    expect(line(ownNoKind, null)).toBe(t(CATALOG, "v4.map.addedOnPublicPage", { date: DATE }));
  });
});
