import type { ReactElement } from "react";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

/*
 * Phone loading (6 Dec 2026). Two parts of the site are fetched late, each through a small file that waits for the part's
 * script: the home page's question box (LibraryComposerLazy.tsx) and a signed-in reader's presses on a public debate's
 * page (V4PublicLaneSignedInLazy.tsx). Every other test is handed the part itself in the waiting file's place
 * (vitest.config.ts), so the waiting files are checked here, named by path so that nothing stands in for them.
 *
 * What is checked: a draw that waits, as the site's server does, holds the part with everything it was handed; a draw
 * that does not wait holds nothing in its place (no stand-in text, no error).
 */
vi.mock("@/components/LibraryComposer", () => ({
  LibraryComposer: (props: Record<string, unknown>) => <section id="start-a-debate" data-handed={Object.keys(props).sort().join(",")} />
}));
vi.mock("@/components/v4/V4PublicLaneSignedIn", () => ({
  SignedInActions: (props: Record<string, unknown>) => <div id="signed-in-presses" data-handed={Object.keys(props).sort().join(",")} />
}));

/** The page as a server that waits for every part sends it. */
function drawnWaiting(node: ReactElement): Promise<string> {
  return new Promise((done, failed) => {
    let html = "";
    const into = new Writable({
      write(chunk: Buffer, _encoding, next) { html += chunk.toString("utf8"); next(); },
      final(next) { done(html); next(); }
    });
    const stream = renderToPipeableStream(node, { onAllReady: () => stream.pipe(into), onShellError: failed, onError: failed });
  });
}

describe("the parts of the site that are fetched late", () => {
  it("the home page's question box is drawn, with what it was handed, once its script has arrived", async () => {
    const { LibraryComposer } = await import("../../apps/ui/components/LibraryComposerLazy.js");
    const box = <LibraryComposer catalog={{}} newDebateCatalog={{}} roomCatalog={{}} locale="en" crisisCountryHint={null} />;
    // In one pass, before the script: nothing in its place.
    expect(renderToStaticMarkup(box)).not.toContain("start-a-debate");
    const html = await drawnWaiting(box);
    expect(html).toContain('id="start-a-debate"');
    expect(html).toContain('data-handed="catalog,crisisCountryHint,locale,newDebateCatalog,roomCatalog"');
  });

  it("a signed-in reader's presses are drawn, with what they were handed, once their script has arrived", async () => {
    const { SignedInActions } = await import("../../apps/ui/components/v4/V4PublicLaneSignedInLazy.js");
    type Handed = Parameters<typeof SignedInActions>[0];
    const handed = { debate: {}, lane: {}, returnPath: () => "/", onActions: () => {} } as unknown as Handed;
    const part = <SignedInActions {...handed} />;
    expect(renderToStaticMarkup(part)).toBe("");
    const html = await drawnWaiting(part);
    expect(html).toContain('id="signed-in-presses"');
    expect(html).toContain('data-handed="debate,lane,onActions,returnPath"');
  });
});
