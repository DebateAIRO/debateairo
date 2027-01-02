// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnswerStory } from "@debateai/contract";
import { debateDetailFromAnswer } from "../../apps/ui/lib/v3/adapter.js";
import { STORY_FIXTURE_ANSWER, STORY_FIXTURE_DEBATE_ID, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";
import debateChromeEnglish from "../../apps/ui/messages/en/debateChrome.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import { readRedirects, resetRedirects } from "./stubs/next-navigation.js";

/**
 * Flicker check, 1 Jan 2027 (debate-classic-1, -2, -4, -5, -6): the classic debate page's first look is the page
 * itself. Before, a finished debate was drawn three times (a card saying a debate "is being started", the composed
 * answer, then the story over it), Export came after its neighbours and pushed them, a new debate showed a
 * "One moment…" line before its waiting card, and a signed-out browser painted two screens on its way to sign in.
 * jsdom draws nothing, so these pin what the server sends and what the first render holds.
 */

const SESSION = "t".repeat(43);

const mocks = vi.hoisted(() => ({
  getDebateServer: vi.fn(),
  readSessionChecks: vi.fn(),
  readAnswerStory: vi.fn(),
  session: "" as string | null
}));

vi.mock("@/lib/serverApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/serverApi.js")>()),
  getDebateServer: mocks.getDebateServer,
  readSessionChecks: mocks.readSessionChecks,
  createServerContractClient: () => ({ readAnswerStory: mocks.readAnswerStory })
}));
vi.mock("@/components/AuthGate", () => ({
  AuthGate: ({ children }: { children: (token: string) => ReactNode }) => children("t".repeat(43))
}));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "__Host-debateai-session" ? (mocks.session === null ? undefined : { value: mocks.session }) : undefined)
  }),
  headers: async () => new Headers({ "user-agent": "vitest-render-browser" })
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => <a {...props}>{children}</a>
}));

import DebateLayout from "../../apps/ui/app/debate/[id]/layout.js";
import LoadingDebate from "../../apps/ui/app/debate/[id]/loading.js";
import DebatePage from "../../apps/ui/app/debate/[id]/page.js";
import DebatePageClient from "../../apps/ui/app/debate/[id]/DebatePageClient.js";

type PageProps = Readonly<{ initialStory?: AnswerStory | null; serverChecks?: { legalClear: boolean } | undefined; starting?: boolean }>;

const served = {
  ok: true as const,
  debate: debateDetailFromAnswer(STORY_FIXTURE_ANSWER),
  answer: STORY_FIXTURE_ANSWER,
  questionLanguage: { tag: "en", name: "English" },
  floor: null,
  mapView: null
};

function client(initialStory: AnswerStory | null): ReactElement {
  return (
    <DebatePageClient
      id={STORY_FIXTURE_DEBATE_ID}
      initialDebate={debateDetailFromAnswer(STORY_FIXTURE_ANSWER)}
      initialAnswer={STORY_FIXTURE_ANSWER}
      initialStory={initialStory}
      timeCatalog={{}}
      questionLocale="en"
      storyLocale="en"
      storyCatalog={publicEnglish}
    />
  );
}

beforeEach(() => {
  mocks.session = SESSION;
  mocks.getDebateServer.mockReset().mockResolvedValue(served);
  mocks.readSessionChecks.mockReset().mockResolvedValue({ legalClear: true });
  mocks.readAnswerStory.mockReset().mockResolvedValue(storyFixture("READY"));
  resetRedirects();
  window.history.replaceState(null, "", "/");
});

describe("debate-classic-1: the answer slab is drawn once, as the story", () => {
  it("the server reads the story beside the answer and hands it to the page", async () => {
    const page = await DebatePage({ params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }) }) as ReactElement<PageProps>;
    expect(mocks.readAnswerStory).toHaveBeenCalledTimes(1);
    expect(mocks.readAnswerStory).toHaveBeenCalledWith(STORY_FIXTURE_ANSWER.answer_id);
    expect(page.props.initialStory).toMatchObject({ status: "READY", answer_id: STORY_FIXTURE_ANSWER.answer_id });
  });

  it("a failed story read fails nothing: the page gets no story and the browser reads it, as before", async () => {
    mocks.readAnswerStory.mockRejectedValue(new Error("the story route is down"));
    const page = await DebatePage({ params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }) }) as ReactElement<PageProps>;
    expect(page.props.initialStory).toBeNull();
  });

  it("a debate with no served answer adds no story read", async () => {
    mocks.getDebateServer.mockResolvedValue({
      ok: false, kind: "loading",
      run: { run_ref: "run:queued", question_line: "Should we move?", state: "QUEUED", terminal_reason: null, hold_until: null }
    });
    const page = await DebatePage({ params: Promise.resolve({ id: "run:queued" }) }) as ReactElement<PageProps>;
    expect(mocks.readAnswerStory).not.toHaveBeenCalled();
    expect(page.props.initialStory).toBeNull();
  });

  it("the page's first render is the story, not the composed answer", () => {
    const html = renderToStaticMarkup(client(storyFixture("READY")));
    expect(html).toContain('data-story-status="READY"');
    expect(html).toContain(storyFixture("READY").story!.short.headline);
    expect(html).not.toContain("data-synthesis-panel");
    // The page arrives once, rising; this is that arrival.
    expect(html).toContain('class="rise cl-arrive"');
  });

  it("with no story from the server the composed answer stands, and the story that replaces it does not rise again", () => {
    const html = renderToStaticMarkup(client(null));
    expect(html).toContain("data-synthesis-panel");
    expect(html).not.toContain("data-story-status");
    expect(html).toContain('class="rise cl-arrive cl-late"');
    const sheet = readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/15-classic.css"), "utf8");
    expect(sheet).toContain(".cl-arrive.cl-late > .cl-story{animation:none}");
  });
});

describe("debate-classic-2: the loading view says a debate is being started only right after Start", () => {
  const STARTING = [
    debateChromeEnglish["debateChrome.loading.accepted"],
    debateChromeEnglish["debateChrome.loading.starting"],
    debateChromeEnglish["debateChrome.loading.connecting"]
  ];

  it("any other arrival gets the page's grey outline, with no words at all", async () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(await LoadingDebate());
    expect(host.textContent).toBe("");
    expect(host.querySelector(".main.wide.cl-page[aria-busy='true'] .tray .cl-ans.cl-skAns")).not.toBeNull();
    // No dark slab: the page's own fades in from nothing, so one here would blink dark, light, dark.
    expect(host.querySelector(".slab")).toBeNull();
    expect(host.querySelector("h1")).toBeNull();
  });

  it("the arrival from Start (?starting=1) keeps its card", async () => {
    window.history.replaceState(null, "", `/debate/${STORY_FIXTURE_DEBATE_ID}?starting=1`);
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(await LoadingDebate());
    for (const words of STARTING) expect(host.textContent).toContain(words);
    expect(host.querySelector("h1")?.textContent).toBe(debateChromeEnglish["debateChrome.loading.starting"]);
  });
});

describe("debate-classic-4: Export's room is kept while its ledger digest is read", () => {
  it("the first render holds Export's own box, unseen and out of reach, and no download before the digest is in", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(client(storyFixture("READY")));
    const tools = [...host.querySelectorAll(".cl-tools > *")];
    const hold = host.querySelector(".cl-tools > span.btn.out.sm.cl-hold");
    expect(hold?.getAttribute("aria-hidden")).toBe("true");
    expect(hold?.textContent).toBe("Export");
    // Where Export will be: after Honesty, before "?".
    expect(tools.indexOf(hold!)).toBe(tools.length - 2);
    expect(host.querySelector(".cl-tools a[download]")).toBeNull();
    const sheet = readFileSync(resolve(process.cwd(), "apps/ui/app/design/screens/15-classic.css"), "utf8");
    expect(sheet).toContain(".cl-tools > .cl-hold{visibility:hidden}");
  });

  it("a public page, whose Export is the server's, holds no room", () => {
    const html = renderToStaticMarkup(
      <DebatePageClient id={STORY_FIXTURE_DEBATE_ID} initialDebate={debateDetailFromAnswer(STORY_FIXTURE_ANSWER)} timeCatalog={{}}
        publicMode storyLocale="en" storyCatalog={publicEnglish} />
    );
    expect(html).not.toContain("cl-hold");
  });
});

describe("debate-classic-5: a signed-out browser is sent to sign in by the server", () => {
  it("with no session cookie the folder's layout answers with the way to sign in, before anything is drawn", async () => {
    mocks.session = null;
    await expect(DebateLayout({ children: <p>the page</p>, params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }) })).rejects.toThrow("NEXT_REDIRECT");
    // Sign-in does not return to a classic debate's page (lib/returnPath.ts): the plain sign-in page, as the gate sends.
    expect(readRedirects()).toEqual(["/login"]);
    expect(mocks.getDebateServer).not.toHaveBeenCalled();
  });

  it("with a session cookie the layout is the page, unchanged", async () => {
    const page = <p>the page</p>;
    expect(await DebateLayout({ children: page, params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }) })).toBe(page);
    expect(readRedirects()).toEqual([]);
  });

  it("a cookie whose session has ended: the page's own read says so, and the server sends the browser on", async () => {
    mocks.getDebateServer.mockResolvedValue({ ok: false, kind: "pending", message: "SESSION_REQUIRED", status: 401 });
    await expect(DebatePage({ params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }) })).rejects.toThrow("NEXT_REDIRECT");
    expect(readRedirects()).toEqual(["/login"]);
  });

  it("any other failed read is still a page that waits and tries again, never a redirect", async () => {
    mocks.getDebateServer.mockResolvedValue({ ok: false, kind: "pending", message: "SERVER_FAILURE", status: 500 });
    await expect(DebatePage({ params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }) })).resolves.toBeTruthy();
    expect(readRedirects()).toEqual([]);
  });
});

describe("debate-classic-6: a new debate's waiting card is the first look", () => {
  it("the starting page gets the server's answer to the gates' checks, and still reads nothing of the run", async () => {
    const page = await DebatePage({
      params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }), searchParams: Promise.resolve({ starting: "1" })
    }) as ReactElement<PageProps>;
    expect(page.props.serverChecks).toEqual({ legalClear: true });
    expect(mocks.readSessionChecks).toHaveBeenCalledTimes(1);
    expect(mocks.getDebateServer).not.toHaveBeenCalled();
    expect(mocks.readAnswerStory).not.toHaveBeenCalled();
  });

  it("the page keeps the loading view's own card until the debate has a stage to name", async () => {
    window.history.replaceState(null, "", `/debate/${STORY_FIXTURE_DEBATE_ID}?starting=1`);
    const words = (html: string): string => {
      const host = document.createElement("div");
      host.innerHTML = html;
      return host.querySelector(".cl-nf > .says")?.textContent ?? "";
    };
    const waiting = (starting: boolean) => (
      <DebatePageClient id={STORY_FIXTURE_DEBATE_ID} initialDebate={null} initialPending starting={starting} timeCatalog={{}}
        storyLocale="en" storyCatalog={publicEnglish} />
    );
    const loading = words(renderToStaticMarkup(await LoadingDebate()));
    expect(loading).toContain(debateChromeEnglish["debateChrome.loading.starting"]);
    expect(words(renderToStaticMarkup(waiting(true)))).toBe(loading);
    // Any other debate that has not arrived yet says what it always said.
    expect(words(renderToStaticMarkup(waiting(false)))).toBe(debateChromeEnglish["debateChrome.progress.connecting"]);
    const page = await DebatePage({
      params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }), searchParams: Promise.resolve({ starting: "1" })
    }) as ReactElement<PageProps>;
    expect(page.props.starting).toBe(true);
  });

  it("checks the server could not answer are left to the gate, as before", async () => {
    mocks.readSessionChecks.mockResolvedValue(null);
    const unsure = await DebatePage({
      params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }), searchParams: Promise.resolve({ starting: "1" })
    }) as ReactElement<PageProps>;
    expect(unsure.props.serverChecks).toBeUndefined();
    mocks.readSessionChecks.mockRejectedValue(new Error("the API is down"));
    const failed = await DebatePage({
      params: Promise.resolve({ id: STORY_FIXTURE_DEBATE_ID }), searchParams: Promise.resolve({ starting: "1" })
    }) as ReactElement<PageProps>;
    expect(failed.props.serverChecks).toBeUndefined();
  });
});
