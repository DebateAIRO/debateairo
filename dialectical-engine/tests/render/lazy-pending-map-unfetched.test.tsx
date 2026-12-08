import type { ReactElement } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

/*
 * Phone loading (7 Dec 2026). The ask page's map after Start is fetched late (apps/ui/components/v4/V4PendingMapLazy.tsx).
 * Here its script cannot be fetched at all, as after a release has replaced the site's scripts under an open page. Start
 * must not fail with it: the frame with the lines under the question (the Undo note above all) is what stays.
 *
 * In a file of its own: the stand-in below refuses the script for every test of the file.
 */
vi.mock("@/components/v4/V4PendingMap", () => {
  throw new Error("the script is not there");
});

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

describe("the ask page's map after Start, when its script cannot be fetched", () => {
  it("keeps the frame with the lines under the question, and fails nothing", async () => {
    const { V4PendingMap } = await import("../../apps/ui/components/v4/V4PendingMapLazy.js");
    type Handed = Parameters<typeof V4PendingMap>[0];
    const handed = { map: {}, catalog: {}, locale: "en", rootExtra: <button id="undo">Undo</button> } as unknown as Handed;
    const html = await drawnWaiting(<V4PendingMap {...handed} />);
    expect(html).toContain("m4PendingMap");
    expect(html).toContain('id="undo"');
  });
});
