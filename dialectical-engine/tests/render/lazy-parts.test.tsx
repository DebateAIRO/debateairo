import type { ReactElement, ReactNode } from "react";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

/*
 * Phone loading (6 and 7 Dec 2026). Four parts of the site are fetched late, each through a small file that waits for the part's
 * script: the home page's question box (LibraryComposerLazy.tsx) and a signed-in reader's presses on a public debate's
 * page (V4PublicLaneSignedInLazy.tsx), and the ask page's map after Start (V4PendingMapLazy.tsx), and what keeps
 * a signed-in person's home page up to date (OwnHomeLiveLazy.tsx). Every other test is handed the part itself in the waiting file's place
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

vi.mock("@/components/v4/V4PendingMap", () => ({
  V4PendingMap: (props: { rootExtra: ReactElement }) => <section id="the-map">{props.rootExtra}</section>
}));

vi.mock("@/components/OwnHomeLive", () => ({
  OwnHomeSession: ({ children }: { children: ReactNode }) => <div id="own-session">{children}</div>,
  OwnHomeList: ({ children, ...props }: Record<string, unknown> & { children: ReactNode }) => <div id="own-list" data-handed={Object.keys(props).sort().join(",")}>{children}</div>,
  OwnHomeCount: ({ children }: { children: ReactNode }) => <b id="own-count">{children}</b>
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

  it("a signed-in person's home page: the page is there at once, its cards only once the script has arrived", async () => {
    const { OwnHomeCount, OwnHomeList, OwnHomeSession } = await import("../../apps/ui/components/OwnHomeLiveLazy.js");
    const page = (
      <OwnHomeSession>
        <h1>What do you want to find out?</h1>
        <OwnHomeCount>1 total</OwnHomeCount>
        <OwnHomeList list={{ mark: "m" }} signedOutText="Sign in" loadingText="Loading…"><ul><li>Should our town build a ferry pier?</li></ul></OwnHomeList>
      </OwnHomeSession>
    );
    const before = renderToStaticMarkup(page);
    expect(before).toContain("What do you want to find out?");
    expect(before).toContain("Loading…");
    expect(before).not.toContain("ferry pier");
    const html = await drawnWaiting(page);
    expect(html).toContain('id="own-session"');
    expect(html).toContain('id="own-count"');
    expect(html).toContain("ferry pier");
    expect(html).toContain('data-handed="list,loadingText,signedOutText"');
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

  it("the ask page's map after Start: the lines under the question are drawn at once, the map once its script has arrived", async () => {
    const { V4PendingMap } = await import("../../apps/ui/components/v4/V4PendingMapLazy.js");
    type Handed = Parameters<typeof V4PendingMap>[0];
    const handed = { map: {}, catalog: {}, locale: "en", rootExtra: <button id="undo">Undo</button> } as unknown as Handed;
    // In one pass, before the script: the map's frame with the Undo note, so a start is never without it.
    const before = renderToStaticMarkup(<V4PendingMap {...handed} />);
    expect(before).toContain('id="undo"');
    expect(before).toContain("m4PendingMap");
    expect(before).not.toContain('id="the-map"');
    // Once the script is here: the map, holding the same lines.
    const html = await drawnWaiting(<V4PendingMap {...handed} />);
    expect(html).toContain('id="the-map"');
    expect(html).toContain('id="undo"');
    // And from then on it is drawn directly, in one pass.
    const after = renderToStaticMarkup(<V4PendingMap {...handed} />);
    expect(after).toContain('id="the-map"');
    expect(after.match(/id="undo"/gu)).toHaveLength(1);
  });
});
