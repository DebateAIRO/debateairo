// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NEW_CODE, OLD_CODE, websiteServing } from "../support/new-version.js";
import { setPathname } from "./stubs/next-navigation.js";
import chromeEnglish from "../../apps/ui/messages/en/chrome.json" with { type: "json" };

/**
 * A page opened under another release says nothing about it: it loads the version now serving by itself (new-version-by-itself.test.tsx).
 * Something a newer release made says so in a plain sentence instead of "not found".
 */
const mocks = vi.hoisted(() => ({ readPublicDebate: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => {
  const router = { push: () => undefined, refresh: mocks.refresh };
  return { ...(await importOriginal<Record<string, unknown>>()), useRouter: () => router };
});
vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  createServerContractClient: () => ({ readPublicDebate: mocks.readPublicDebate })
}));

type ReleaseWatch = typeof import("../../apps/ui/lib/v3/releaseWatch.js");
type NoteModule = typeof import("../../apps/ui/components/NewVersionNote.js");

const MADE_BY_NEWER = chromeEnglish["chrome.release.madeByNewer"];

let root: Root | null = null;
let container: HTMLElement;

/** A fresh page: the reason is page-wide state, so each case loads the watch and the note anew. */
async function freshPage(): Promise<{ watch: ReleaseWatch; NewVersionNote: NoteModule["NewVersionNote"] }> {
  vi.resetModules();
  const watch = await import("../../apps/ui/lib/v3/releaseWatch.js");
  const { NewVersionNote } = await import("../../apps/ui/components/NewVersionNote.js");
  return { watch, NewVersionNote };
}

async function mount(element: ReactElement): Promise<void> {
  root = createRoot(container);
  await act(async () => { root!.render(element); });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
});
afterEach(async () => {
  if (root !== null) await act(async () => { root!.unmount(); });
  root = null;
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("NewVersionNote", () => {
  it("English strings say it plainly", () => {
    expect(MADE_BY_NEWER).toBe("This was made by a newer version of the site. It appears here as soon as that version is back.");
  });

  it("renders nothing while no newer version is known", async () => {
    const { NewVersionNote } = await freshPage();
    await mount(<NewVersionNote />);
    expect(container.innerHTML).toBe("");
  });

  it("another build, or an answer this page cannot read: not a word, and no button asking for a reload", async () => {
    for (const reason of ["NEWER_BUILD", "UNREADABLE"] as const) {
      const { watch, NewVersionNote } = await freshPage();
      await mount(<NewVersionNote />);
      await act(async () => { watch.announceNewerVersion(reason); });
      expect(container.innerHTML, reason).toBe("");
      await act(async () => { root!.unmount(); });
      root = null;
    }
  });

  it("says a newer version made it when that is the reason", async () => {
    const { watch, NewVersionNote } = await freshPage();
    watch.announceNewerVersion("MADE_BY_NEWER");
    await mount(<NewVersionNote />);
    // The sentence alone: nothing is asked of the person.
    expect(container.textContent).toBe(MADE_BY_NEWER);
    expect(container.querySelector("button, a")).toBeNull();
    // The newer version serves again: the page is about to load it, and the line has nothing more to say.
    await act(async () => { watch.announceNewerVersion("NEWER_BUILD"); });
    expect(container.innerHTML).toBe("");
  });

  it("the sentence above a page comes true by itself: long after, the page still looks, and loads the newer version once it is back", async () => {
    vi.useFakeTimers();
    try {
      const { watch, NewVersionNote } = await freshPage();
      const site = { code: OLD_CODE };
      const web = websiteServing(site);
      await mount(<NewVersionNote />);
      await act(async () => { watch.announceNewerVersion("MADE_BY_NEWER"); });
      const wait = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      await wait(20 * 60_000);
      expect(container.textContent).toBe(MADE_BY_NEWER);
      expect(web.loads()).toBe(0);
      site.code = NEW_CODE;
      for (let second = 0; second < 80; second += 1) await wait(1_000);
      expect(web.loads()).toBe(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("the sentence stays with the page it speaks of: gone on the next page of the site, there again when that one is refused too", async () => {
    const goTo = async (path: string): Promise<void> => {
      window.history.replaceState(null, "", path);
      setPathname(path);
      await act(async () => { root!.render(<NewVersionNote />); });
    };
    const { watch, NewVersionNote } = await freshPage();
    try {
      window.history.replaceState(null, "", "/debate/one");
      setPathname("/debate/one");
      await mount(<NewVersionNote />);
      await act(async () => { watch.announceNewerVersion("MADE_BY_NEWER"); });
      expect(container.textContent).toBe(MADE_BY_NEWER);
      await goTo("/settings");
      expect(container.innerHTML).toBe("");
      await goTo("/debate/two");
      await act(async () => { watch.announceNewerVersion("MADE_BY_NEWER"); });
      expect(container.textContent).toBe(MADE_BY_NEWER);
    } finally {
      window.history.replaceState(null, "", "/");
      setPathname("/");
    }
  });

  it("renders nothing on the server, so the first paint matches every page", async () => {
    const { watch, NewVersionNote } = await freshPage();
    watch.announceNewerVersion("NEWER_BUILD");
    expect(renderToStaticMarkup(<NewVersionNote />)).toBe("");
  });
});

describe("the public debate page", () => {
  /** The page's own module graph; `failure` is built from that graph's error class (instanceof holds within one). */
  async function publicPage(failure: (contract: typeof import("@debateai/contract")) => unknown): Promise<string> {
    vi.resetModules();
    mocks.readPublicDebate.mockReset();
    mocks.readPublicDebate.mockRejectedValue(failure(await import("@debateai/contract")));
    const { default: PublicDebatePage } = await import("../../apps/ui/app/public/debate/[id]/page.js");
    const element = await PublicDebatePage({ params: Promise.resolve({ id: "22222222-2222-4222-8222-222222222222" }) });
    return renderToStaticMarkup(element as ReactElement);
  }

  it("says plainly that a newer version made a debate this page cannot read, instead of 'not found'", async () => {
    for (const failure of [
      ({ ContractHttpError }: typeof import("@debateai/contract")) =>
        new ContractHttpError("NOT_FOUND", 409, "x", "MADE_BY_NEWER_RELEASE"),
      ({ ContractHttpError }: typeof import("@debateai/contract")) => new ContractHttpError("INVALID_RESPONSE", 200, "x")
    ]) {
      // The render stub's notFound() throws NEXT_NOT_FOUND, so reaching the markup proves it was not called.
      const html = await publicPage(failure);
      expect(html).toContain(MADE_BY_NEWER);
      expect(html).toContain('role="status"');
    }
  });

  it("the statement is said once, and the page looks again by itself: every minute and when its tab is shown, never in a hidden tab", async () => {
    vi.useFakeTimers();
    try {
      vi.resetModules();
      mocks.refresh.mockReset();
      const web = websiteServing({ code: OLD_CODE });
      const { NewVersionNote } = await import("../../apps/ui/components/NewVersionNote.js");
      const { MadeByNewerRelease } = await import("../../apps/ui/app/public/debate/[id]/MadeByNewerRelease.js");
      const v4 = (await import("../../apps/ui/messages/en/v4.json", { with: { type: "json" } })).default;
      await mount(<><NewVersionNote /><MadeByNewerRelease catalog={chromeEnglish} v4Catalog={v4} signedIn={false} /></>);
      expect(container.textContent!.split(MADE_BY_NEWER)).toHaveLength(2);
      const wait = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      await wait(59_000);
      expect(mocks.refresh).not.toHaveBeenCalled();
      await wait(1_100);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      const seen = (state: string): Promise<void> => act(async () => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await seen("hidden");
      await wait(10 * 60_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await seen("visible");
      await wait(1);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
      expect(web.loads()).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("the newer version is back: the page loads it, and is not merely read again", async () => {
    vi.useFakeTimers();
    try {
      vi.resetModules();
      mocks.refresh.mockReset();
      const site = { code: OLD_CODE };
      const web = websiteServing(site);
      const { NewVersionNote } = await import("../../apps/ui/components/NewVersionNote.js");
      const { MadeByNewerRelease } = await import("../../apps/ui/app/public/debate/[id]/MadeByNewerRelease.js");
      await mount(<><NewVersionNote /><MadeByNewerRelease catalog={chromeEnglish} v4Catalog={{}} signedIn={false} /></>);
      const wait = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      // Long after the first quick looks, it still looks about every minute.
      await wait(20 * 60_000);
      expect(web.loads()).toBe(0);
      const read = mocks.refresh.mock.calls.length;
      site.code = NEW_CODE;
      for (let second = 0; second < 80; second += 1) await wait(1_000);
      expect(web.loads()).toBe(1);
      expect(mocks.refresh.mock.calls.length).toBe(read);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("keeps 'not found' for a debate that does not exist; a lost connection is not 'not found' (public-f7)", async () => {
    await expect(publicPage(({ ContractHttpError }) => new ContractHttpError("NOT_FOUND", 404, "x"))).rejects.toThrow("NEXT_NOT_FOUND");
    const html = await publicPage(() => new Error("network"));
    expect(html).toContain("We couldn&#x27;t load this debate just now.");
    expect(html).not.toContain(MADE_BY_NEWER);
  });
});
