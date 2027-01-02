// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { asksForMapAtFirst, firstAddressOf, MAP_AT_FIRST_SCRIPT } from "../../apps/ui/app/public/debate/[id]/mapAtFirst.js";

/*
 * A public debate's page opened at its map (flicker check, 1 Jan 2027): the page was drawn from its top and jumped to the map once its
 * scripts ran. The server now hands the page the place the address names, and sends one small script that brings the map into view
 * before the first paint.
 */
type Marked = Window & { __debateaiMapAtFirst?: boolean };
const run = (): void => { new Function(MAP_AT_FIRST_SCRIPT)(); };
const settle = async (): Promise<void> => { await new Promise((done) => setTimeout(done, 0)); };

afterEach(() => {
  document.body.innerHTML = "";
  delete (window as Marked).__debateaiMapAtFirst;
  vi.restoreAllMocks();
});

describe("the address's part the page is first drawn with", () => {
  it("keeps the place and the map's word, and nothing else", () => {
    expect(firstAddressOf({ at: "path:p-fares", utm_source: "mail" })).toBe("?at=path%3Ap-fares");
    expect(firstAddressOf({ dig: "o:0", under: "u-1", view: "map" })).toBe("?dig=o%3A0&under=u-1&view=map");
    expect(firstAddressOf({ path: ["p-a", "p-b"] })).toBe("?path=p-a");
    expect(firstAddressOf({ utm_source: "mail" })).toBe("");
    expect(firstAddressOf({})).toBe("");
  });

  it("asks for the map when it says so or names a place", () => {
    expect(asksForMapAtFirst({ view: "map" })).toBe(true);
    expect(asksForMapAtFirst({ at: "root" })).toBe(true);
    expect(asksForMapAtFirst({ path: "p-a" })).toBe(true);
    expect(asksForMapAtFirst({ dig: "o:0" })).toBe(true);
    expect(asksForMapAtFirst({ view: "list" })).toBe(false);
    expect(asksForMapAtFirst({ under: "u-1" })).toBe(false);
    expect(asksForMapAtFirst({})).toBe(false);
  });
});

describe("the script", () => {
  /** The map's section, on the page or not yet (`shown`: whether it takes room, as the page does once it is put in its place). */
  function mapSection(shown: { now: boolean }): HTMLElement & { scrolled: ReturnType<typeof vi.fn> } {
    const section = Object.assign(document.createElement("section"), { id: "public-map", scrolled: vi.fn() });
    section.scrollIntoView = section.scrolled;
    section.getClientRects = () => (shown.now ? [{}] : []) as unknown as DOMRectList;
    return section;
  }

  it("brings the map into view at once when it is on the page, and tells the page so", () => {
    const section = mapSection({ now: true });
    document.body.append(section);
    run();
    expect(section.scrolled).toHaveBeenCalledTimes(1);
    expect(section.scrolled).toHaveBeenCalledWith({ block: "start" });
    expect((window as Marked).__debateaiMapAtFirst).toBe(true);
  });

  it("waits for a page that arrives out of sight, and brings the map into view once, when it is put in its place", async () => {
    const shown = { now: false };
    const section = mapSection(shown);
    const kept = document.createElement("div");
    kept.hidden = true;
    kept.append(section);
    document.body.append(kept);
    run();
    expect(section.scrolled).not.toHaveBeenCalled();
    expect((window as Marked).__debateaiMapAtFirst).toBeUndefined();
    shown.now = true;
    document.body.append(section);
    await settle();
    expect(section.scrolled).toHaveBeenCalledTimes(1);
    expect((window as Marked).__debateaiMapAtFirst).toBe(true);
    document.body.append(document.createElement("p"));
    await settle();
    expect(section.scrolled).toHaveBeenCalledTimes(1);
  });

  it.each(["wheel", "touchmove", "keydown"])("leaves a reader who has moved (%s) where they are", async (moved) => {
    const shown = { now: false };
    const section = mapSection(shown);
    document.body.append(section);
    run();
    window.dispatchEvent(new Event(moved));
    shown.now = true;
    document.body.append(document.createElement("p"));
    await settle();
    expect(section.scrolled).not.toHaveBeenCalled();
    expect((window as Marked).__debateaiMapAtFirst).toBeUndefined();
  });
});
