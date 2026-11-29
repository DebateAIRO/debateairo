// @vitest-environment jsdom
import { act } from "react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModerationStatement } from "@debateai/contract";
import { ModerationNotices } from "../../apps/ui/components/ModerationNotices.js";
import pub from "../../apps/ui/messages/en/public.json" with { type: "json" };
import ro from "../../apps/ui/messages/ro/public.json" with { type: "json" };

/*
 * 0157 (DSA Art 17; D1): the signed-in page of statements of reasons. It alone shows the facts, the quote and the places; each statement says what was
 * done, the source, the automated means, the ground and office@ with the three routes.
 */
let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

const REF = "f1000000-0000-4000-8000-000000000001";
const statement = (over: Partial<ModerationStatement> = {}): ModerationStatement => ({
  statement_id: "57a7e000-0000-4000-8000-000000000001", kind: "DEBATE_HIDDEN", public_ref: REF, happened_at: "2026-11-05T10:00:00.000Z", piece_kind: null, hidden_now: true,
  ground: { recorded: true, interim: true, grounds: ["REVIEW_HOLD"], suspected: ["HATE_SPEECH"], sources: ["REPORT_BUTTON"], automated_detection: true, automated_decision: false, law: null },
  facts: [], facts_deleted: false, quote: null, places: [], ...over
});
async function mount(statements: readonly ModerationStatement[] | Error, catalog: Record<string, string> = pub) {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const client = { readModerationStatements: vi.fn(async () => { if (statements instanceof Error) throw statements; return { statements: [...statements] }; }) };
  await act(async () => { root!.render(<ModerationNotices catalog={catalog} locale={catalog === ro ? "ro" : "en"} client={client} />); });
  await act(async () => { await Promise.resolve(); });
  return host;
}

describe("the moderation notices page", () => {
  it("a staff hide on a report: what was done, the source, the AI's part, the hold as the ground, what the review is about, and the routes", async () => {
    const page = await mount([statement()]);
    const card = page.querySelector<HTMLElement>("[data-statement-kind=DEBATE_HIDDEN]")!;
    expect(card.id).toBe("57a7e000-0000-4000-8000-000000000001");
    const text = card.textContent!;
    for (const key of ["kind.DEBATE_HIDDEN", "what.DEBATE_HIDDEN", "nowHidden", "source.REPORT_BUTTON", "automatedDetection", "groundIntro", "ground.REVIEW_HOLD", "suspectedIntro", "ground.HATE_SPEECH", "routes"]) {
      expect(text, key).toContain((pub as Record<string, string>)[`public.moderation.${key}`]);
    }
    expect(text).toContain("office@dezbatere.ro");
    expect(text).toContain("six months");
    expect(card.querySelector("a")!.getAttribute("href")).toBe(`/public/debate/${REF}`);
  });

  it("the automatic hide names the rule it found as relied on, and shows the words it found, on this page only", async () => {
    const page = await mount([statement({ ground: { recorded: true, interim: true, grounds: ["REVIEW_HOLD"], suspected: ["HATE_SPEECH"], sources: ["REPORT_BUTTON"], automated_detection: true, automated_decision: true, law: null },
      quote: "the words the check found" })]);
    const text = page.textContent!;
    expect(text).toContain(pub["public.moderation.automatedDecision"]);
    expect(text).not.toContain(pub["public.moderation.suspectedIntro"]);
    expect(text).toContain(pub["public.moderation.ground.HATE_SPEECH"]);
    expect(page.querySelector("blockquote")!.textContent).toBe("the words the check found");
    // EU AI Act Art. 50(2): the quote is the AI check's copy of the published (AI-written) page; the intro is the site's own.
    expect(page.querySelector("blockquote")!.getAttribute("data-ai-generated")).toBe("true");
    expect(page.querySelector("blockquote")!.previousElementSibling!.closest('[data-ai-generated="true"]')).toBeNull();
  });

  it("a removal shows the facts staff typed; a correction lists its places; facts past twelve months say they were deleted; a step with no ground says so", async () => {
    const page = await mount([
      statement({ statement_id: "57a7e000-0000-4000-8000-000000000002", kind: "CONTRIBUTION_REMOVED", piece_kind: "DIG", hidden_now: false,
        ground: { recorded: true, interim: false, grounds: ["PERSONAL_DATA"], suspected: [], sources: ["OWN_INITIATIVE"], automated_detection: false, automated_decision: false, law: null }, facts: ["It names a private person's address."] }),
      statement({ statement_id: "57a7e000-0000-4000-8000-000000000003", kind: "CORRECTED", hidden_now: false, places: [{ piece_kind: "UPDATE", pointer: "/paths/2/line" }] }),
      statement({ statement_id: "57a7e000-0000-4000-8000-000000000004", facts_deleted: true }),
      statement({ statement_id: "57a7e000-0000-4000-8000-000000000005", ground: { recorded: false, interim: false, grounds: [], suspected: [], sources: [], automated_detection: false, automated_decision: false, law: null } })
    ]);
    const [removed, corrected, deleted, none] = [...page.querySelectorAll<HTMLElement>(".st-nt")];
    expect(removed!.textContent).toContain("It names a private person's address.");
    expect(removed!.textContent).toContain(pub["public.moderation.noAutomation"]);
    expect(removed!.textContent).toContain(pub["public.moderation.source.OWN_INITIATIVE"]);
    expect(removed!.textContent).toContain(pub["public.moderation.nowPublic"]);
    expect(corrected!.textContent).toContain("In a contribution, at /paths/2/line");
    expect(deleted!.textContent).toContain(pub["public.moderation.factsDeleted"]);
    expect(none!.textContent).toContain(pub["public.moderation.groundNone"]);
    for (const card of [removed, corrected, deleted, none]) expect(card!.textContent).toContain(pub["public.moderation.routes"]);
  });

  it("the final decision to a contributor and to a reporter is listed, with its own title and sentence, in en and ro", async () => {
    for (const catalog of [pub, ro]) {
      const page = await mount([
        statement({ statement_id: "57a7e000-0000-4000-8000-000000000006", kind: "CONTRIBUTION_DECIDED", piece_kind: null }),
        statement({ statement_id: "57a7e000-0000-4000-8000-000000000007", kind: "REPORT_DECIDED", piece_kind: null })], catalog);
      for (const kind of ["CONTRIBUTION_DECIDED", "REPORT_DECIDED"]) {
        const card = page.querySelector<HTMLElement>(`[data-statement-kind=${kind}]`)!;
        expect(card.textContent).toContain(catalog[`public.moderation.kind.${kind}`]);
        expect(card.textContent).toContain(catalog[`public.moderation.what.${kind}`]);
      }
      expect(catalog["public.moderation.what.CONTRIBUTION_DECIDED"]).not.toBe(catalog["public.moderation.what.REPORT_DECIDED"]);
      act(() => root?.unmount()); host?.remove();
    }
    expect(ro["public.moderation.what.REPORT_DECIDED"]).not.toBe(pub["public.moderation.what.REPORT_DECIDED"]);
  });

  it("0176: a notice told because content left with other content names the other content's rule as such; a BACK notice gives no rule, source or routes", async () => {
    for (const catalog of [pub, ro]) {
      const removal = { recorded: true, interim: false, grounds: ["HATE_SPEECH" as const], suspected: [], sources: ["OWN_INITIATIVE" as const], automated_detection: false, automated_decision: false, law: null };
      const page = await mount([
        statement({ statement_id: "57a7e000-0000-4000-8000-000000000008", kind: "CONTRIBUTION_KEPT_OFF", piece_kind: null, hidden_now: false, ground: removal }),
        statement({ statement_id: "57a7e000-0000-4000-8000-000000000009", kind: "REPORT_DECIDED", piece_kind: null, ground: removal }),
        statement({ statement_id: "57a7e000-0000-4000-8000-00000000000a", kind: "CONTRIBUTION_BACK", piece_kind: null, hidden_now: false, ground: removal }),
        statement({ statement_id: "57a7e000-0000-4000-8000-00000000000b", kind: "REPORT_BACK", piece_kind: null, hidden_now: false, ground: removal })], catalog);
      for (const kind of ["CONTRIBUTION_KEPT_OFF", "REPORT_DECIDED"]) {
        const card = page.querySelector<HTMLElement>(`[data-statement-kind=${kind}]`)!;
        expect(card.textContent).toContain(catalog[`public.moderation.what.${kind}`]);
        expect(card.textContent).toContain(catalog["public.moderation.groundIntroOther"]);
        expect(card.textContent).not.toContain(catalog["public.moderation.groundIntro"]);
        expect(card.textContent).toContain(catalog["public.moderation.ground.HATE_SPEECH"]);
        expect(card.textContent).toContain(catalog["public.moderation.routes"]);
      }
      for (const kind of ["CONTRIBUTION_BACK", "REPORT_BACK"]) {
        const card = page.querySelector<HTMLElement>(`[data-statement-kind=${kind}]`)!;
        expect(card.textContent).toContain(catalog[`public.moderation.kind.${kind}`]);
        expect(card.textContent).toContain(catalog[`public.moderation.what.${kind}`]);
        expect(card.textContent).not.toContain(catalog["public.moderation.ground.HATE_SPEECH"]);
        expect(card.textContent).not.toContain(catalog["public.moderation.source.OWN_INITIATIVE"]);
        expect(card.textContent).not.toContain(catalog["public.moderation.routes"]);
      }
      act(() => root?.unmount()); host?.remove();
    }
  });

  it("0172 (M7): an illegal ground names the law we relied on, in its own words; a ground with none says nothing of a law", async () => {
    const LAW = "Legea nr. 8/1996, art. 139";
    const page = await mount([
      statement({ statement_id: "57a7e000-0000-4000-8000-000000000006", kind: "CONTRIBUTION_REMOVED", piece_kind: "DIG", hidden_now: false,
        ground: { recorded: true, interim: false, grounds: ["ILLEGAL"], suspected: [], sources: ["AUTHORITY_ORDER"], automated_detection: false, automated_decision: false, law: LAW } }),
      statement({ statement_id: "57a7e000-0000-4000-8000-000000000007" })
    ]);
    const [removed, hidden] = [...page.querySelectorAll<HTMLElement>(".st-nt")];
    expect(pub["public.moderation.law"]).toBe("The law we relied on: {law}");
    const line = removed!.querySelector<HTMLElement>("[data-statement-law]")!;
    expect(line.textContent).toBe(`The law we relied on: ${LAW}`);
    expect(line.getAttribute("dir")).toBe("auto");
    expect(hidden!.querySelector("[data-statement-law]")).toBeNull();
    // Final review: the ILLEGAL line names no facts (the law has its own line, and some readers see no facts at all).
    expect(pub["public.moderation.ground.ILLEGAL"]).toBe("The law: the content is illegal.");
    expect([...removed!.querySelectorAll(".st-list li")].map((item) => item.textContent)).toEqual(["The law: the content is illegal."]);
  });

  it("final review: a hide that names ILLEGAL as suspected lists it under what the review is about, with no law and no facts promised", async () => {
    const page = await mount([statement({ ground: { recorded: true, interim: true, grounds: ["REVIEW_HOLD"], suspected: ["ILLEGAL"], sources: ["EMAIL_NOTICE"], automated_detection: false, automated_decision: false, law: null } })]);
    const card = page.querySelector(".st-nt")!;
    const lists = [...card.querySelectorAll("ul.st-list")].map((list) => [...list.querySelectorAll("li")].map((item) => item.textContent));
    expect(lists).toEqual([[pub["public.moderation.ground.REVIEW_HOLD"]], ["The law: the content is illegal."]]);
    expect(card.textContent).toContain(pub["public.moderation.suspectedIntro"]);
    expect(card.querySelector("[data-statement-law]")).toBeNull();
    expect(card.textContent).not.toContain("facts below");
  });

  it("the design's folds: the first statement is open, the others closed, and each row says so and opens on a press", async () => {
    const page = await mount([statement(), statement({ statement_id: "57a7e000-0000-4000-8000-00000000000c", kind: "CORRECTED", hidden_now: false })]);
    const rows = [...page.querySelectorAll<HTMLButtonElement>(".st-nt .foldH")];
    expect(rows.map((row) => row.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    // A real heading holds each row, so the statements can be found by heading.
    expect(rows.map((row) => row.parentElement!.tagName)).toEqual(["H2", "H2"]);
    expect(rows[1]!.getAttribute("aria-controls")).toBe("57a7e000-0000-4000-8000-00000000000c-body");
    await act(async () => { rows[1]!.click(); });
    expect(rows[1]!.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById("57a7e000-0000-4000-8000-00000000000c")!.querySelector(":scope > .fold")!.classList.contains("open")).toBe(true);
    await act(async () => { rows[0]!.click(); });
    expect(rows[0]!.getAttribute("aria-expanded")).toBe("false");
  });

  it("the statement an email links to (#id) is the one open, and it is brought into view", async () => {
    const scrolled = vi.fn();
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { scrolled(this.id); };
    window.history.replaceState(null, "", "#57a7e000-0000-4000-8000-00000000000d");
    try {
      const page = await mount([statement(), statement({ statement_id: "57a7e000-0000-4000-8000-00000000000d", kind: "CONTRIBUTION_REMOVED", piece_kind: "DIG" })]);
      const rows = [...page.querySelectorAll<HTMLButtonElement>(".st-nt .foldH")];
      expect(rows.map((row) => row.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
      expect(scrolled).toHaveBeenCalledWith("57a7e000-0000-4000-8000-00000000000d");
    } finally {
      window.history.replaceState(null, "", window.location.pathname);
      Element.prototype.scrollIntoView = before;
    }
  });

  it("says when there are none, and when they could not be read", async () => {
    expect((await mount([])).textContent).toContain(pub["public.moderation.empty"]);
    act(() => root?.unmount()); host?.remove();
    expect((await mount(new Error("down"))).querySelector("[role=alert]")!.textContent).toBe(pub["public.moderation.unavailable"]);
  });

  it("reads in Romanian, and every UI locale has every line", async () => {
    const page = await mount([statement()], ro);
    expect(page.textContent).toContain(ro["public.moderation.routes"]);
    expect(ro["public.moderation.routes"]).not.toBe(pub["public.moderation.routes"]);
    const keys = Object.keys(pub).filter((key) => key.startsWith("public.moderation."));
    const messages = join(process.cwd(), "apps/ui/messages");
    for (const locale of readdirSync(messages).filter((name) => /^[a-z]{2}$/u.test(name))) {
      const catalog = JSON.parse(readFileSync(join(messages, locale, "public.json"), "utf8")) as Record<string, string>;
      for (const key of keys) expect(catalog[key], `${locale} ${key}`).toBeTruthy();
    }
  });
});
