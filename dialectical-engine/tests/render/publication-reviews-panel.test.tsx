// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { StaffAccessPanel } from "../../apps/ui/components/StaffAccessPanel.js";
import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { createStaffApiClient, type StaffApiClient } from "../../apps/ui/lib/staffApi.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import enStaff from "../../apps/ui/messages/en/staff.json";
import roStaff from "../../apps/ui/messages/ro/staff.json";
import enPublic from "../../apps/ui/messages/en/public.json";
import roPublic from "../../apps/ui/messages/ro/public.json";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

// The team panels read once the team sign-in is done: each test starts in a browser that holds its cookies.
beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);

const routerReplace = vi.hoisted(() => vi.fn());
let cookieLocale: string | undefined;
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: routerReplace }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => cookieLocale === undefined ? undefined : { value: cookieLocale } }) }));

const reviewRef = "11111111-1111-4111-8111-111111111111";
const older = { review_ref: reviewRef, asked_at: "2026-10-20T08:00:00.000Z", ask_ordinal: 1 as const, categories: ["HATE_SPEECH" as const] };
const newer = { review_ref: "22222222-2222-4222-8222-222222222222", asked_at: "2026-10-20T09:00:00.000Z", ask_ordinal: 2 as const, categories: ["WEAPONS_OR_DRUGS" as const] };
const snapshot = {
  ...older,
  question: "Should this debate be published?",
  answer: {
    terminal: "SERVED", verdict: "PRO", verdict_available: true,
    confidence_band: null, summary_segments: [{ text: "The synthesis to review." }],
    badges: [], residual_objections: [], reversal_point: "A new argument", as_of: older.asked_at,
    nodes: [], edges: [], tree_included: true
  }
};

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
async function mount(element: ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => { root.render(element); });
  return host;
}
async function click(button: Element | null) {
  expect(button, "expected button to exist").not.toBeNull();
  await act(async () => { (button as HTMLElement).click(); });
}
function button(host: HTMLElement, label: string) {
  return Array.from(host.querySelectorAll("button")).find(node => node.textContent?.includes(label)) ?? null;
}
// The redesign (60-staff.js): a request in the queue is a card whose one button opens it beside the queue.
const openFirst = (host: HTMLElement) => host.querySelector<HTMLElement>("[data-review-open]");
// Details and Read open as a fold under the overview; its own heading closes it.
const detailHead = (host: HTMLElement) => host.querySelector("[data-review-detail]")?.closest(".fold")?.querySelector<HTMLElement>(".foldH") ?? null;
function accessClient(capabilities: string[], auditEvents: unknown[] = []): StaffApiClient {
  const client = {
    withFundingPolicyVersion: () => client,
    cancel: vi.fn(),
    enrollment: async () => ({ user_id: "33333333-3333-4333-8333-333333333333", readiness: {
      account_active: true, email_verified: true, totp_active: true, security_hold: false,
      verified_credential_count: 2, owner_credential_requirement_met: true, delegated_credential_requirement_met: true
    } }),
    elevate: async () => ({ staff_id: "44444444-4444-4444-8444-444444444444", capabilities, expires_at: "2099-01-01T00:00:00.000Z" }),
    team: async () => ({ members: [], next_cursor: null }),
    audit: async () => ({ events: auditEvents, next_cursor: null })
  };
  return client as unknown as StaffApiClient;
}
function panelClient(overrides: Record<string, unknown> = {}): StaffApiClient {
  return {
    publicationReviews: async () => ({ items: [older], order: "ASKED_AT_ASC" }),
    publicationReview: async () => snapshot,
    proveAction: async () => ({ proof_handle: "p".repeat(43) }),
    approvePublicationReview: async () => ({ review_ref: reviewRef, outcome: "APPROVE", decided_at: older.asked_at }),
    refusePublicationReview: async () => ({ review_ref: reviewRef, outcome: "REFUSE", decided_at: older.asked_at }),
    cancel: vi.fn(),
    ...overrides
  } as unknown as StaffApiClient;
}
async function reviews(client: StaffApiClient) {
  const panelPath = "../../apps/ui/components/PublicationReviewsPanel.js";
  const { PublicationReviewsPanel } = await import(/* @vite-ignore */ panelPath);
  return mount(createElement(PublicationReviewsPanel, { client, catalog: enStaff, publicCatalog: enPublic, locale: "en" }));
}
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => { root.unmount(); });
    host.remove();
  }
  routerReplace.mockReset();
  cookieLocale = undefined;
});

describe("publication reviews staff surface", () => {
  it("the console shows the Publication reviews link only to a self holding PUBLICATION_REVIEW, an OWNER self and a DELEGATED self alike", async () => {
    const without = await mount(createElement(StaffAccessPanel, { client: accessClient([]) }));
    await click(button(without, enStaff["staff.elevate"]));
    expect(without.querySelector('a[href="/admin/reviews"]')).toBeNull();
    for (const role of ["OWNER", "DELEGATED"]) {
      const capabilities = role === "OWNER"
        ? ["TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "EMERGENCY_DISABLE", "AUDIT_READ", "PUBLICATION_REVIEW"]
        : ["PUBLICATION_REVIEW"];
      const host = await mount(createElement(StaffAccessPanel, { client: accessClient(capabilities) }));
      await click(button(host, enStaff["staff.elevate"]));
      const links = [...host.querySelectorAll('a[href="/admin/reviews"]')];
      // In the access card, as before, and listed under the tabs too, beside every tab.
      expect(links.find((link) => link.closest("#sf-access") !== null)?.textContent).toBe("Publication reviews");
      expect(links.find((link) => link.closest(".sf-nav") !== null)?.textContent).toBe("Publication reviews");
    }
  });

  it("opening a request and going back keep the page's width and the very same queue, which rises into place only once", async () => {
    const host = await reviews(panelClient());
    const main = host.querySelector<HTMLElement>(".main")!;
    const queue = host.querySelector<HTMLElement>(".rv-list")!;
    expect(main.classList.contains("narrow")).toBe(false);
    expect(queue.closest(".rise")).not.toBeNull();
    await click(openFirst(host));
    expect(host.querySelector("#rv-q")).not.toBeNull();
    expect(host.querySelector(".rise .rv-list")).toBeNull();
    await click(button(host, enStaff["staff.reviews.back"]));
    expect(host.querySelector("#rv-q")).toBeNull();
    expect(host.querySelector(".main")).toBe(main);
    expect(host.querySelector(".rv-list")).toBe(queue);
    expect(main.className).toBe("main");
    expect(host.querySelector(".rise .rv-list")).toBeNull();
  });

  it("the grant form offers PUBLICATION_REVIEW", async () => {
    const host = await mount(createElement(StaffAccessPanel, { client: accessClient(["TEAM_INVITE"]) }));
    await click(button(host, enStaff["staff.elevate"]));
    await click(button(host, enStaff["staff.action.invite"]));
    expect(host.querySelector('input[name="capabilities"][value="PUBLICATION_REVIEW"]')).not.toBeNull();
  });

  it("the queue lists items oldest first with time and category words, and the empty state", async () => {
    const host = await reviews(panelClient({ publicationReviews: async () => ({ items: [newer, older], order: "ASKED_AT_ASC" }) }));
    expect(host.textContent?.indexOf(enStaff["staff.reviews.category.HATE_SPEECH"])).toBeLessThan(host.textContent!.indexOf(enStaff["staff.reviews.category.WEAPONS_OR_DRUGS"]));
    expect(host.textContent).toContain(enStaff["staff.reviews.secondRequest"]);
    expect(host.querySelectorAll("time")).toHaveLength(2);
    expect(host.querySelector(".pageHead h1")?.textContent).toBe(enStaff["staff.reviews.heading"]);
    expect(host.querySelectorAll(".rv-list > li")).toHaveLength(2);
    expect(host.querySelector(".tag.ask")?.textContent).toBe(enStaff["staff.reviews.secondRequest"]);
    expect(host.querySelector(".rv-list > li button.cardLink")).not.toBeNull();
    const empty = await reviews(panelClient({ publicationReviews: async () => ({ items: [], order: "ASKED_AT_ASC" }) }));
    expect(empty.textContent).toContain(enStaff["staff.reviews.empty"]);
    expect(empty.querySelector(".pageHead h1")?.textContent).toBe(enStaff["staff.reviews.heading"]);
  });

  it("shows the more-requests line only when the queue reports an overflow", async () => {
    const full = await reviews(panelClient({ publicationReviews: async () => ({ items: [older], order: "ASKED_AT_ASC", has_more: false }) }));
    expect(full.textContent).not.toContain("More requests are waiting");
    const overflow = await reviews(panelClient({ publicationReviews: async () => ({ items: [older], order: "ASKED_AT_ASC", has_more: true }) }));
    expect(overflow.textContent).toContain("More requests are waiting");
  });

  it("an open item renders through PublicDebateOverview without the public note and with no owner identity; Back returns to the queue and posts nothing", async () => {
    const post = vi.fn();
    const host = await reviews(panelClient({ approvePublicationReview: post, refusePublicationReview: post }));
    await click(openFirst(host));
    expect(host.textContent).toContain(snapshot.question);
    expect(host.querySelector("h2#rv-q")?.textContent).toBe(snapshot.question);
    expect(host.textContent).toContain("The synthesis to review.");
    expect(host.querySelector(".publicUnlockNote")).toBeNull();
    expect(host.textContent).not.toContain("author_pseudonym");
    expect([...host.querySelectorAll(".rv-acts button")].map(item => item.textContent)).toEqual([
      enStaff["staff.reviews.approve"], enStaff["staff.reviews.refuse"], enStaff["staff.reviews.back"]
    ]);
    await click(button(host, enStaff["staff.reviews.back"]));
    expect(host.textContent).not.toContain(snapshot.question);
    expect(routerReplace).toHaveBeenCalledWith("/admin/reviews");
    expect(post).not.toHaveBeenCalled();
  });

  it("Details and Read open review-local content from the pending snapshot", async () => {
    const fair = buildFairShapedAnswer({ answer_id: reviewRef, run_ref: newer.review_ref,
      question_line: snapshot.question, verdict_state: "CONTESTED" });
    const readable = { ...snapshot, answer: { ...snapshot.answer, verdict: "SUPPORTED", nodes: fair.nodes ?? [], edges: fair.edges ?? [] } };
    const host = await reviews(panelClient({ publicationReview: async () => readable }));
    await click(openFirst(host));
    expect(host.querySelector("[data-review-detail]")).toBeNull();
    await click(host.querySelector(".publicDetailsAction"));
    // REV-S02-p3 product N2: the panel sits in the page flow and traps nothing, so it is a labelled section, not a dialog.
    expect(host.querySelector("[role=dialog]")).toBeNull();
    expect(host.querySelector('section[data-review-detail="verdict"]')?.getAttribute("aria-label")).toBe(enPublic["public.overview.details"]);
    expect(host.querySelector('section[data-review-detail="verdict"]')?.textContent).toContain("The synthesis to review.");
    expect(host.querySelector('[data-review-detail="verdict"]')?.textContent).toContain("Clear answer");
    expect(host.querySelector('[data-review-detail="verdict"]')?.textContent).not.toContain("SUPPORTED");
    // Art. 50(2): the AIs' summary, verdict word and reversal point are marked; the site's label and buttons are not.
    const verdict = host.querySelector('section[data-review-detail="verdict"]')!;
    const line = (text: string) => [...verdict.querySelectorAll("p")].find((node) => node.textContent?.includes(text));
    expect(line("The synthesis to review.")?.closest('[data-ai-generated="true"]')).not.toBeNull();
    expect(line("A new argument")?.closest('[data-ai-generated="true"]')).not.toBeNull();
    const verdictLine = line("Clear answer")!;
    expect(verdictLine.closest("[data-ai-generated]")).toBeNull();
    expect(verdictLine.querySelector('[data-ai-generated="true"]')?.textContent).toBe("Clear answer");
    expect(detailHead(host)?.closest("[data-ai-generated]")).toBeNull();
    // The person's question heading the review is theirs.
    expect(host.querySelector("#rv-q")?.closest("[data-ai-generated]")).toBeNull();
    await click(detailHead(host));
    await click(host.querySelector(".publicReadAction"));
    expect(host.querySelector("[role=dialog]")).toBeNull();
    expect(host.querySelector('section[data-review-detail="argument"]')?.getAttribute("aria-label")).toBe(enPublic["public.overview.read"]);
    expect(host.querySelector('section[data-review-detail="argument"]')?.textContent).toContain("The defeater claim attacking the position.");
    const claim = [...host.querySelectorAll('section[data-review-detail="argument"] p')].find((node) => node.textContent === "The defeater claim attacking the position.");
    expect(claim?.closest('[data-ai-generated="true"]')).not.toBeNull();
  });

  it("a snapshot with no verdict shows the unavailable badge alone in Details (REV-S02-p3 translation N4)", async () => {
    // Property: the label is not repeated inside its own value ("Verdict: VERDICT UNAVAILABLE").
    const unavailable = { ...snapshot, answer: { ...snapshot.answer, verdict: null, verdict_available: false } };
    const host = await reviews(panelClient({ publicationReview: async () => unavailable }));
    await click(openFirst(host));
    await click(host.querySelector(".publicDetailsAction"));
    const lines = [...host.querySelectorAll('section[data-review-detail="verdict"] p')].map((line) => line.textContent);
    expect(lines).toContain(enPublic["public.overview.verdictUnavailable"]);
    expect(lines.some((line) => line?.startsWith(`${enPublic["public.honesty.verdict"]}:`))).toBe(false);
  });

  it("Refuse needs 1..500 trimmed characters before the ceremony starts", async () => {
    const prove = vi.fn().mockResolvedValue({ proof_handle: "p".repeat(43) });
    const refuse = vi.fn().mockResolvedValue({ review_ref: reviewRef, outcome: "REFUSE", decided_at: older.asked_at });
    const host = await reviews(panelClient({ proveAction: prove, refusePublicationReview: refuse }));
    await click(openFirst(host));
    await click(button(host, enStaff["staff.reviews.refuse"]));
    const reason = host.querySelector("textarea") as HTMLTextAreaElement;
    expect(host.querySelectorAll(".rv-acts button")).toHaveLength(2);
    expect(button(host, enStaff["staff.reviews.approve"])).toBeNull();
    expect(reason.closest(".field")).not.toBeNull();
    expect(host.querySelector(".rv-count")?.textContent).toContain("0");
    expect(reason.maxLength).toBe(500);
    expect(reason.labels?.[0]?.textContent).toContain(enStaff["staff.reviews.reasonLabel"]);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(reason, "   ");
    await act(async () => { reason.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(prove).not.toHaveBeenCalled();
    expect(button(host, enStaff["staff.reviews.refuse"])?.hasAttribute("disabled")).toBe(true);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(reason, " Test refusal reason ");
    await act(async () => { reason.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(button(host, enStaff["staff.reviews.refuse"]));
    expect(prove).toHaveBeenCalledWith(expect.objectContaining({ action: "PUBLICATION_REVIEW_REFUSE", reason: "Test refusal reason" }));
    expect(refuse).toHaveBeenCalledWith(reviewRef, expect.objectContaining({ reason: "Test refusal reason" }));
  });

  it("Approve runs proveAction with the review intent, posts the decision, clears the content and replaces the route with /admin/reviews", async () => {
    const order: string[] = [];
    const client = panelClient({
      proveAction: async (intent: { action: string }) => { order.push(intent.action); return { proof_handle: "p".repeat(43) }; },
      approvePublicationReview: async () => { order.push("POST"); return { review_ref: reviewRef, outcome: "APPROVE", decided_at: older.asked_at }; }
    });
    const host = await reviews(client);
    await click(openFirst(host));
    await click(button(host, enStaff["staff.reviews.approve"]));
    expect(order).toEqual(["PUBLICATION_REVIEW_APPROVE", "POST"]);
    expect(host.textContent).not.toContain(snapshot.question);
    expect(host.textContent).toContain(enStaff["staff.reviews.approved"]);
    expect(host.querySelector("[role=status] .facts")?.textContent).toBe(enStaff["staff.reviews.approved"]);
    expect(routerReplace).toHaveBeenCalledWith("/admin/reviews");
    const fetchCalls: Array<{ method: string; path: string; body: unknown }> = [];
    const api = createStaffApiClient({ fetchImplementation: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      fetchCalls.push({ method: init?.method ?? "GET", path, body: init?.body === undefined ? null : JSON.parse(String(init.body)) });
      const value = path.endsWith("/approve") ? { review_ref: reviewRef, outcome: "APPROVE", decided_at: older.asked_at }
        : path.endsWith("/refuse") ? { review_ref: reviewRef, outcome: "REFUSE", decided_at: older.asked_at }
          : path.endsWith(`/${reviewRef}`) ? { ...snapshot, answer: { ...snapshot.answer, verdict: null, verdict_available: false } }
            : { items: [], order: "ASKED_AT_ASC" };
      return new Response(JSON.stringify(value), { status: 200 });
    }) as typeof fetch });
    await api.publicationReviews();
    await api.publicationReview(reviewRef);
    await api.approvePublicationReview(reviewRef, { proof_handle: "p".repeat(43), operation_id: reviewRef });
    await api.refusePublicationReview(reviewRef, { proof_handle: "p".repeat(43), operation_id: reviewRef, reason: "Checked reason" });
    expect(fetchCalls.map(call => `${call.method} ${call.path.replace(/^.*\/v1/u, "/v1")}`)).toEqual([
      "GET /v1/admin/publication-reviews",
      `GET /v1/admin/publication-reviews/${reviewRef}`,
      `POST /v1/admin/publication-reviews/${reviewRef}/approve`,
      `POST /v1/admin/publication-reviews/${reviewRef}/refuse`
    ]);
    expect(fetchCalls[3]?.body).toEqual({ proof_handle: "p".repeat(43), operation_id: reviewRef, reason: "Checked reason" });
  });

  it("404, own-debate, same-reviewer, decided and 503 STAFF_ALERT_UNAVAILABLE answers each show their message and no content", async () => {
    for (const [status, code, message] of [
      [404, "PUBLICATION_REVIEW_NOT_FOUND", "staff.reviews.error.notFound"],
      [403, "PUBLICATION_REVIEW_OWN_DEBATE", "staff.reviews.error.ownDebate"],
      [403, "PUBLICATION_REVIEW_SAME_REVIEWER", "staff.reviews.error.sameReviewer"],
      [409, "PUBLICATION_REVIEW_DECIDED", "staff.reviews.error.decided"],
      [503, "STAFF_ALERT_UNAVAILABLE", "staff.reviews.error.locked"]
    ] as const) {
      const host = await reviews(panelClient({ publicationReview: async () => { throw new ContractHttpError("SERVER_FAILURE", status, "STAFF_REQUEST_FAILED", code); } }));
      await click(openFirst(host));
      expect(host.textContent).toContain(enStaff[message]);
      expect(host.textContent).not.toContain(snapshot.question);
      expect(host.querySelector(".says [role=status]")?.textContent).toBe(enStaff[message]);
      expect(button(host, enStaff["staff.reviews.back"])?.classList.contains("quiet")).toBe(true);
      expect(button(host, enStaff["staff.reviews.back"])).not.toBeNull();
      expect(host.querySelector(".rv-list")).toBeNull();
    }
    const locked = await reviews(panelClient({ proveAction: async () => { throw new ContractHttpError("SERVER_FAILURE", 503, "STAFF_REQUEST_FAILED", "STAFF_ALERT_UNAVAILABLE"); } }));
    await click(openFirst(locked));
    await click(button(locked, enStaff["staff.reviews.approve"]));
    expect(locked.textContent).toContain(enStaff["staff.reviews.error.locked"]);
    expect(locked.textContent).not.toContain(snapshot.question);
    expect(button(locked, enStaff["staff.reviews.back"])).not.toBeNull();
    const denied = await reviews(panelClient({ publicationReviews: async () => { throw new ContractHttpError("FORBIDDEN", 403, "STAFF_REQUEST_FAILED"); } }));
    expect(denied.textContent).toContain("Your account does not have the Publication reviews permission.");
    expect(denied.querySelector('a[href="/admin/team"]')?.closest(".saysA")).not.toBeNull();
    const signedOut = await reviews(panelClient({ publicationReviews: async () => { throw new ContractHttpError("SESSION_REQUIRED", 401, "STAFF_REQUEST_FAILED"); } }));
    expect(signedOut.textContent).toContain(enStaff["staff.reviews.notElevated"]);
    expect(signedOut.textContent).not.toContain(enStaff["staff.failed"]);
    expect(signedOut.querySelector(".pageHead h1")?.textContent).toBe(enStaff["staff.reviews.heading"]);
    expect(signedOut.querySelector('a[href="/admin/team"]')?.textContent).toBe(enStaff["staff.title"]);
    expect(signedOut.querySelector('a[href="/admin/team"]')?.closest(".saysA")).not.toBeNull();
  });

  it("the audit list renders review events without a delivery state", async () => {
    const host = await mount(createElement(StaffAccessPanel, { client: accessClient(["AUDIT_READ"], [{ event_id: reviewRef, event: "PUBLICATION_REVIEW_READ", review_ref: reviewRef, recorded_at: older.asked_at }]) }));
    await click(button(host, enStaff["staff.elevate"]));
    const row = Array.from(host.querySelectorAll(".sf-audit tbody tr")).find(node => node.textContent?.includes(enStaff["staff.event.PUBLICATION_REVIEW_READ"]));
    expect(row).toBeDefined();
    expect(row?.querySelector("[data-staff-delivery]")).toBeNull();
  });

  it("the page module picks ro catalogues for the ro cookie and en otherwise (team pages know only en and ro), and renders no main element", async () => {
    const pagePath = "../../apps/ui/app/admin/reviews/page.js";
    const { default: Page } = await import(/* @vite-ignore */ pagePath);
    cookieLocale = "ro";
    const romanianPage = await Page();
    const romanian = renderToStaticMarkup(romanianPage);
    expect(romanian).toContain(roStaff["staff.reviews.heading"]);
    expect(romanian).not.toContain("<main");
    // The redesign: the panel lays out its own column, so it is the page's element.
    expect((romanianPage as any).props.publicCatalog).toBe(roPublic);
    expect((romanianPage as any).props.catalog).toMatchObject(roStaff);
    cookieLocale = "fr";
    const englishPage = await Page();
    const english = renderToStaticMarkup(englishPage);
    expect(english).toContain(enStaff["staff.reviews.heading"]);
    expect((englishPage as any).props.publicCatalog).toBe(enPublic);
    // French is offered (all 35 languages since 24 November 2026), so the page keeps the reader's locale; the team-only
    // pages still know only English and Romanian catalogues (owner's decision), so its words stay English.
    expect((englishPage as any).props.locale).toBe("fr");
    expect((englishPage as any).props.catalog).toMatchObject(enStaff);
    // A cookie naming no offered language is read as English.
    cookieLocale = "xx";
    const unknownPage = await Page();
    expect(renderToStaticMarkup(unknownPage)).toContain(enStaff["staff.reviews.heading"]);
    expect((unknownPage as any).props.locale).toBe("en");
    expect((unknownPage as any).props.publicCatalog).toBe(enPublic);
  });

  it("staff.json en and ro hold the same keys", () => {
    expect(Object.keys(roStaff).sort()).toEqual(Object.keys(enStaff).sort());
    expect(Object.keys(enStaff).filter(key => key.startsWith("staff.reviews."))).toHaveLength(25);
    expect(enStaff["staff.reviews.category.TERRORISM"]).not.toBe(roStaff["staff.reviews.category.TERRORISM"]);
  });

  // Owner's screen review, 3 Nov 2026 (public-f3): V4 has no Challenge and no Regenerate, so no page says "sign in to challenge, regenerate…" any more.
  it("PublicDebateOverview renders no unlock note and no locked Challenge, with or without viewingNote", () => {
    const debate = { ...snapshot, public_ref: reviewRef, author_pseudonym: "Someone", published_at: older.asked_at };
    for (const viewingNote of [undefined, "PUBLIC", "NONE"] as const) {
      const html = renderToStaticMarkup(createElement(PublicDebateOverview, {
        debate: debate as never, catalog: enPublic, storyCatalog: enPublic, storyLocale: "en", onDetails: () => {}, onRead: () => {},
        ...(viewingNote === undefined ? {} : { viewingNote })
      }));
      expect(html).not.toContain("publicUnlockNote");
      // The retired English words (their keys left the catalogue with the old page).
      expect(html).not.toContain("sign in to challenge, regenerate, or flag claims");
      expect(html).not.toContain("Unlock actions");
      expect(html).not.toContain("publicLockedAction");
      expect(html).not.toContain("Challenge");
      expect(enPublic).not.toHaveProperty(["public.overview.unlockActions"]);
      expect(enPublic).not.toHaveProperty(["public.overview.challenge"]);
    }
  });
});
