import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";
import { ContractHttpError, type ContractClient } from "../../packages/contract/src/client.js";
import { createDebate } from "../../apps/ui/lib/api.js";
import {
  contributorName, ownMapPublicDigRefusalWords, pressPublicReport, publicAddedFromOf, publicCardPathOf, publicCardView, publicDigAsk, publicDigRefusalWords, publicPathViews, reportsNewestFirst
} from "../../apps/ui/lib/v4/publicPage.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import { digPageChangeOf, openPlacesOf, redrawnDigCauseKey } from "../../apps/ui/lib/v4/digPageChange.js";
import { ownViewPick } from "../../apps/ui/lib/v4/suggestions.js";
import { readDigBrief } from "../../apps/ui/lib/v4/digBrief.js";
import { PUBLIC_DUG_POINT_TEXT, PUBLIC_POINT_PATH_REF, seedOpenPointPage, seedPublicDebates, PUBLIC_REF, PUBLIC_UPDATE_REF } from "../../tools/v4-mock-api/public-seed.js";
import { publicOpenPointPlaceOf } from "../../packages/serve/src/open-point-place.js";

/*
 * Decisions 13, 16 and 22: what a public page reads of its contributions, what its dig and report presses send and how refusals read, and the Free notice's
 * legal-weight sentence in all 35 catalogues.
 */
const messages = resolve(import.meta.dirname, "../../apps/ui/messages");
const read = (locale: string, name: string) => JSON.parse(readFileSync(resolve(messages, `${locale}/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = read("en", "v4");
const debate = (at = 0): PublicDebate => PublicDebateSchema.parse(seedPublicDebates()[at]);

describe("the Free notice in every language", () => {
  const KEY = "newDebate.freePublicNotice";
  const locales = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  it("the owner's exact English, and a translator's note", () => {
    expect(read("en", "newDebate")[KEY]).toBe("On the Free plan your question and its debate are public. Don't include personal details.");
    expect(read("en", "_notes")[KEY]).toContain("legal-weight");
  });
  it("35 languages, each its own real sentence pair, no English left, no placeholder", () => {
    expect(locales).toHaveLength(35);
    const english = read("en", "newDebate")[KEY]!;
    const seen = new Set<string>();
    for (const locale of locales.filter((code) => code !== "en")) {
      const words = read(locale, "newDebate")[KEY];
      expect(words, locale).toBeTruthy();
      expect(words, locale).not.toBe(english);
      expect(words, locale).not.toMatch(/\{|\bpublic\b.*\bpersonal\b/u);
      seen.add(words!);
    }
    // Two languages may never have been handed one sentence by a slip of the table.
    expect(seen.size).toBe(34);
  });
  it("each language names its own plan word as its catalogue has it", () => {
    // The plan's name, as the same catalogue's own label writes it, or its stem where the sentence inflects it (the owner's note: the catalogue's own name).
    const stems: Readonly<Record<string, string>> = { ar: "المجانية", cs: "Zdarma", da: "Gratis", de: "kostenlos", es: "Gratuito", et: "Tasuta", fi: "Maksuttom", fr: "Gratuite", he: "החינמית",
      hi: "निःशुल्क", hr: "besplatn", id: "Gratis", it: "Gratuito", ja: "無料", ko: "무료", lt: "Nemokam", lv: "Bezmaksas", mt: "B’xejn", pl: "Bezpłatn", pt: "Gratuito", ro: "Gratuit", ru: "бесплатн", sk: "bezplatn",
      sl: "brezplačn", sv: "kostnadsfri", tr: "Ücretsiz", uk: "безкоштовн", vi: "Miễn phí", zh: "免费", bg: "Безплатен", el: "δωρεάν", ga: "saor in aisce", hu: "ingyenes", nl: "gratis" };
    for (const [locale, stem] of Object.entries(stems)) expect(read(locale, "newDebate")["newDebate.freePublicNotice"], locale).toContain(stem);
    expect(Object.keys(stems)).toHaveLength(34);
  });
  it("Romanian is formal", () => expect(read("ro", "newDebate")[KEY]).toContain("dvs."));
});

describe("the public page's words", () => {
  const OWNER_WORDS: Readonly<Record<string, string>> = {
    "v4.contribution.CHECKING": "An AI is checking this before it can change the public page.",
    "v4.contribution.ON_THE_PAGE": "This changed the public page.",
    "v4.contribution.KEPT_PRIVATE": "This stayed private: it did not pass the check, so the public page is unchanged. Only you can see it.",
    "v4.public.report.ongoing": "Something is still being added to this debate. Try again when it is finished.",
    "v4.public.report.write": "Write a report",
    // journey-f13 (owner's screen review, 3 Nov): "Dig here" on every page, own and public, in place of decision 22's "Dig into this";
    // the box's Start reads as the map's picks button ("Dig into this · up to 3%" for one pick, lib/v4/digQuota.ts).
    "v4.public.dig.open": "Dig here",
    // Round 2, r2-17 (owner, 3 Nov): a whole sentence, "Quiet Heron added to this on 2 November".
    "v4.public.addedBy": "{name} added to this on {date}",
    "v4.public.addedByGone": "A contributor added to this on {date}",
    // A path a dig added from a card under the main question: who, when, and from which kind of card, in the credit line's own voice.
    "v4.public.addedPath.wouldChange": "{name} added this path on {date}, by digging into what would change the answer",
    "v4.public.addedPath.objection": "{name} added this path on {date}, by digging into an objection to the answer",
    "v4.public.addedPath.leftOut": "{name} added this path on {date}, by digging into a path that was left out at the start",
    "v4.public.addedPathGone.wouldChange": "A contributor added this path on {date}, by digging into what would change the answer",
    // The owner, 24 December 2026 (question B1): a path that came from an open point of the answer.
    "v4.public.addedPath.openPoint": "{name} added this path on {date}, by digging into a point the answer left open",
    "v4.public.addedPathGone.openPoint": "A contributor added this path on {date}, by digging into a point the answer left open",
    "v4.privateCopy.addedPath.openPoint": "Your private dig added this path on {date}, by digging into a point the answer left open",
    "v4.public.report.older": "This report is older than the debate: it was written before later digs changed the debate.",
    // r2-14, r2-15, r2-16 and r2-21 (owner, 3 Nov), word for word.
    "v4.public.report": "Report a problem",
    // r2-15's line was untrue for a report stopped before any check (the DSA notices, D5 of 6 Nov): one line, true for every refusal.
    "v4.public.flag.NOT_FOUND": "We have not acted on this report: it was stopped automatically, and no person has read it. If you think that is wrong, write to support@dezbatere.ro and a person will read it, or complain to office@dezbatere.ro within six months; you can also go to a certified out-of-court body or to court.",
    // A dig with nothing typed and no web page read goes public with no check, so the line names that case.
    "v4.public.dig.terms": "This uses your own quota. An AI checks it before it can change this public page. In one case there may be no check: when you typed nothing of your own and it read no web pages.",
    "v4.public.dig.howItWorks": "How this works",
    "v4.public.signedOut.createAccount": "Create a free account",
    "v4.public.signedOut.signIn": "Sign in",
    "v4.public.report.writtenBy": "Report written by {name}",
    "v4.public.aContributor": "a contributor",
    // The owner's screen review of 3 Nov (public-d2 A, journey-f20, public-f26): the record's own words, word for word.
    "v4.public.dig.writeOwn": "Or write your own",
    "v4.public.dig.dugNear": "Someone dug near here on {date}",
    "v4.public.digCard.stopDone": "Dig done",
    "v4.public.digCard.stopChecked": "Checked",
    // The second stop of a dig that went public with nothing new to check, word for word.
    "v4.public.digCard.stopNoCheck": "No check needed",
    "v4.public.digCard.onPage": "On the public page",
    "v4.public.digCard.seeOnPage": "See it on the page",
    "v4.public.digCard.keptPrivate": "Kept with you: the public page is unchanged.",
    // journey-f10: the public dig's win sentence is the map's own "What your digs did" line, one key (WHOLE-8).
    "v4.digsDid.holds": "Confirmed: the answer holds.",
    "v4.publicMark.public": "Public",
    "v4.publicMark.seePage": "See its page",
    "v4.publicMark.copyLink": "Copy link",
    "v4.publicMark.willBePublic": "This will be public."
  };
  it("the briefed sentences, word for word", () => {
    for (const [key, words] of Object.entries(OWNER_WORDS)) expect(CATALOG[key], key).toBe(words);
  });
  // Owner, 24 December 2026: "Approve both pairs". The other languages show the approved English until it is translated.
  it("the dig box's check line is the approved one in every language", () => {
    const locales = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(locales).toHaveLength(35);
    const romanian = "Aprofundarea consumă din propria dumneavoastră cotă. Un model de IA o verifică înainte ca ea să poată modifica această pagină publică. Într-un singur caz se poate să nu existe verificare: atunci când nu ați scris nimic de la dumneavoastră și aprofundarea nu a citit nicio pagină web.";
    for (const locale of locales) {
      expect(read(locale, "v4")["v4.public.dig.terms"], locale).toBe(locale === "ro" ? romanian : OWNER_WORDS["v4.public.dig.terms"]);
    }
  });
  it.each(["en", "ro"])("no refusal and no line of the lane says a number, a price or an engine word (%s)", (locale) => {
    const lane = Object.entries(read(locale, "v4")).filter(([key]) => key.startsWith("v4.public.") || key.startsWith("v4.contribution."));
    expect(lane.length).toBeGreaterThan(20);
    for (const [key, line] of lane) {
      expect(line.replace(/\{[a-zA-Z]+\}/gu, ""), key).not.toMatch(/\d|[$€£]|\bscore|\bthreshold|\bcredit|\bpublic_|\b[A-Z_]{4,}\b/u);
    }
  });
  it("every language has its own v4 catalogue (the other 33 since 24 November 2026)", () => {
    const locales = readdirSync(messages, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    const withV4 = locales.filter((locale) => readdirSync(resolve(messages, locale)).includes("v4.json"));
    expect(withV4.sort()).toEqual([...locales].sort());
    expect(withV4).toHaveLength(35);
  });
});

describe("a path at its newest text", () => {
  it("the contribution's text replaces the first, with who and when, and its dig's own paths under it", () => {
    const [fares, service] = publicPathViews(debate());
    expect(fares!.line).toContain("also in small towns");
    expect(fares!.summary).toContain("A dig looked at small towns");
    expect(fares!.additions).toEqual([{ contributor: "Quiet Heron", on: "2026-10-28", whatChanged: expect.any(Array), ref: PUBLIC_UPDATE_REF }]);
    expect(fares!.digs[0]!.paths[0]).toMatchObject({ ref: "p-towns", digRef: PUBLIC_UPDATE_REF, canDig: true });
    // A path nobody touched keeps its first text and no name.
    expect(service!.summary).toBeNull();
    expect(service!.additions).toEqual([]);
    expect(service!.digRef).toBeNull();
  });

  it("two contributions: the newest text wins, both names stay, newest first; a row that only moved a higher path opens no dig", () => {
    const base = debate();
    const first = base.contributions![0]!;
    const views = publicPathViews({ ...base, contributions: [first, {
      position_ref: "p-fares", contributor: null, contributed_on: "2026-10-30", line: "The newest line.", summary: "The newest summary.", fate: "FELL", what_changed: [], own_rewrite: false,
      update_ref: "f2000000-0000-4000-8000-000000000002", on_ref: PUBLIC_UPDATE_REF
    }] });
    expect(views[0]).toMatchObject({ line: "The newest line.", fate: "FELL", summary: "The newest summary." });
    expect(views[0]!.additions.map((added) => added.contributor)).toEqual([null, "Quiet Heron"]);
    expect(views[0]!.digs).toHaveLength(1);
  });

  it("a dig on a dig's path lands under that dig's path, and its text moves that path", () => {
    const base = debate();
    const views = publicPathViews({ ...base, contributions: [base.contributions![0]!, {
      position_ref: "p-towns", contributor: "Second", contributed_on: "2026-10-30", line: "Towns, newer.", summary: "Newer.", fate: "HELD_UP", what_changed: [], own_rewrite: true,
      update_ref: "f2000000-0000-4000-8000-000000000003", on_ref: PUBLIC_UPDATE_REF, dig_paths: [{ position_ref: "p-deep", line: "Deeper.", fate: "HELD_UP", points: [] }]
    }] });
    const towns = views[0]!.digs[0]!.paths[0]!;
    expect(towns.line).toBe("Towns, newer.");
    expect(towns.additions[0]!.contributor).toBe("Second");
    expect(towns.digs[0]!.paths[0]).toMatchObject({ ref: "p-deep", digRef: "f2000000-0000-4000-8000-000000000003" });
    // The first path above it is untouched by that row.
    expect(views[0]!.additions).toHaveLength(1);
  });

  it("a path a dig added from a card under the main question opens beside the debate's own: who, when, which card, its dig under it, and it can be dug", () => {
    const base = debate();
    const added = { position_ref: "added:o:0", contributor: "Gentle Finch", contributed_on: "2026-11-04", line: "Small towns, studied at last: partly held.",
      summary: "A dig took up the objection.", fate: "PARTLY_HELD" as const, what_changed: ["A new path."], own_rewrite: true, on_ref: null, added_path: true as const,
      update_ref: "f2000000-0000-4000-8000-000000000004", dig_paths: [{ position_ref: "p-fares", line: "A dig's own path, named like the debate's.", fate: "HELD_UP" as const, points: [] }] };
    const views = publicPathViews({ ...base, contributions: [base.contributions![0]!, added, {
      // A later dig under the added path's dig, on its own path that shares a name with the debate's first path.
      position_ref: "p-fares", contributor: null, contributed_on: "2026-11-05", line: "Deeper.", summary: "Deeper still.", fate: "FELL", what_changed: [], own_rewrite: true,
      update_ref: "f2000000-0000-4000-8000-000000000005", on_ref: "f2000000-0000-4000-8000-000000000004"
    }] });
    expect(views.map((view) => view.ref)).toEqual(["p-fares", "p-service", "p-targeted", "added:o:0"]);
    const path = views[3]!;
    expect(path).toMatchObject({ digRef: null, canDig: true, line: "Small towns, studied at last: partly held.", fate: "PARTLY_HELD", summary: "A dig took up the objection.", title: null, ownWords: [] });
    expect(path.additions).toEqual([{ contributor: "Gentle Finch", on: "2026-11-04", whatChanged: ["A new path."], from: "objection",
      ref: "f2000000-0000-4000-8000-000000000004" }]);
    expect(path.digs[0]!.paths[0]).toMatchObject({ ref: "p-fares", digRef: "f2000000-0000-4000-8000-000000000004", line: "Deeper.", fate: "FELL" });
    // The debate's own path of that name keeps the first contribution only.
    expect(views[0]!.additions).toHaveLength(1);
    expect(views[0]!.fate).toBe("PARTLY_HELD");
    // A dig on it names the added path, as a dig on any of the debate's paths names its own.
    expect(publicDigAsk({ publicRef: PUBLIC_REF, question: base.question, path, views: ["My view."], catalog: CATALOG, locale: "en" })!.parent)
      .toMatchObject({ public_ref: PUBLIC_REF, places: ["path:added:o:0"] });
  });

  it("an added path's reference says which of the four kinds it was dug from; any other reference none", () => {
    expect(publicAddedFromOf(`added:op:${"0a".repeat(16)}`)).toBe("openPoint");
    expect(["added:w", "added:o:1", "added:more-kp07", "b1", "added:op:0a", `op:${"0a".repeat(16)}`].map(publicAddedFromOf))
      .toEqual(["wouldChange", "objection", "leftOut", null, null, null]);
  });

  it("a path that came from an open point of the answer is a path like the other added ones: its own place, its text, its dig under it, and it can be dug", () => {
    const page = PublicDebateSchema.parse(seedOpenPointPage());
    // The mock's page names the path as the server would, by the point's own words.
    expect(PUBLIC_POINT_PATH_REF).toBe(`added:${publicOpenPointPlaceOf(PUBLIC_DUG_POINT_TEXT)}`);
    const views = publicPathViews(page);
    expect(views.map((view) => view.ref)).toEqual(["p-dough", "p-baking", PUBLIC_POINT_PATH_REF]);
    const path = views[2]!;
    const row = page.contributions![0]!;
    expect(path).toMatchObject({ digRef: null, canDig: true, line: row.line, summary: row.summary, fate: row.fate });
    expect(path.additions).toEqual([{ contributor: "Maria", on: "2026-12-24", whatChanged: row.what_changed, from: "openPoint", ref: row.update_ref }]);
    expect(path.result?.settled).toBe(row.settled);
    expect(path.digs[0]!.paths[0]).toMatchObject({ digRef: row.update_ref, canDig: true });
    expect(publicDigAsk({ publicRef: page.public_ref, question: page.question, path, views: ["My view."], catalog: CATALOG, locale: "en" })!.parent)
      .toMatchObject({ public_ref: page.public_ref, places: [`path:${PUBLIC_POINT_PATH_REF}`] });
  });

  it("a later contribution on an added path changes it as on any path; the line of who added it stays on the first", () => {
    const base = debate();
    const first = { position_ref: "added:w", contributor: "Gentle Finch", contributed_on: "2026-11-04", line: "A new path.", summary: "Added.", fate: "HELD_UP" as const,
      what_changed: [], own_rewrite: true, on_ref: null, added_path: true as const, update_ref: "f2000000-0000-4000-8000-000000000004" };
    const { added_path: _mark, ...unmarked } = first;
    const views = publicPathViews({ ...base, contributions: [first, { ...unmarked, contributor: "Second", contributed_on: "2026-11-06", line: "The new path, dug again.", fate: "FELL",
      update_ref: "f2000000-0000-4000-8000-000000000006" }] });
    expect(views.filter((view) => view.ref === "added:w")).toHaveLength(1);
    const path = views.find((view) => view.ref === "added:w")!;
    expect(path).toMatchObject({ line: "The new path, dug again.", fate: "FELL" });
    expect(path.additions.map((one) => [one.contributor, one.from ?? null])).toEqual([["Second", null], ["Gentle Finch", "wouldChange"]]);
    expect(path.digs).toHaveLength(2);
  });

  it("a contribution on a path the page does not have is still left out, also on a reference that only looks added or was never marked as one", () => {
    const base = debate();
    const stray = (positionRef: string, extra: Record<string, unknown> = {}) => ({ position_ref: positionRef, contributor: "Stray", contributed_on: "2026-11-04", line: "Nowhere.",
      summary: "Nowhere.", fate: "FELL" as const, what_changed: [], own_rewrite: true, on_ref: null, ...extra });
    const views = publicPathViews({ ...base, contributions: [base.contributions![0]!, stray("p-elsewhere"), stray("added:w"), stray("added:nowhere", { added_path: true }),
      stray("p-elsewhere", { added_path: true })] });
    expect(views.map((view) => view.ref)).toEqual(["p-fares", "p-service", "p-targeted"]);
    expect(JSON.stringify(views)).not.toContain("Stray");
  });

  it("no story: no paths, nothing invented", () => {
    const { story_short: _gone, ...rest } = debate();
    expect(publicPathViews({ ...rest, contributions: [] })).toEqual([]);
  });

  it("reports read newest first; a gone name reads a contributor", () => {
    const report = debate().reports![0]!;
    expect(reportsNewestFirst([report, { ...report, report_version: 3 }, { ...report, report_version: 2 }]).map((one) => one.report_version)).toEqual([3, 2, 1]);
    expect(contributorName(null, CATALOG)).toBe("a contributor");
    expect(contributorName("Quiet Heron", CATALOG)).toBe("Quiet Heron");
  });
});

describe("what a dig on a public page sends", () => {
  const path = { ref: "p-fares", digRef: null, line: "Free fares for everyone.", fate: "PARTLY_HELD" as const };
  it("a path of the debate: places, quick, own views, no dig_ref; the question as a dig's question is on the map", () => {
    const sent = publicDigAsk({ publicRef: PUBLIC_REF, question: "Should cities make public transport free?", path, views: ["  Small towns differ.  ", "", "Rural buses too."], catalog: CATALOG, locale: "en" })!;
    expect(sent.parent).toEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick", picks: [
      { kind: "OWN_VIEW", suggestion_id: null, place: "path:p-fares", text: "Small towns differ." },
      { kind: "OWN_VIEW", suggestion_id: null, place: "path:p-fares", text: "Rural buses too." }
    ] });
    const expected = digQuestion({ kind: "picks", path: { id: "p-fares", fate: "PARTLY_HELD", line: path.line, points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, unchecked: 0, open: [] },
      picks: [ownViewPick("p-fares", "Small towns differ.", 0), ownViewPick("p-fares", "Rural buses too.", 1)] }, "Should cities make public transport free?", CATALOG, "en");
    expect(sent.questionLine).toBe(expected);
    expect(sent.questionLine).toContain("Free fares for everyone.");
    expect(sent.questionLine).toContain("Small towns differ.");
    expect(sent.questionLine).toContain("Should cities make public transport free?");
  });
  it("a dig's own path names the contribution it hangs under", () => {
    const sent = publicDigAsk({ publicRef: PUBLIC_REF, question: "Q?", path: { ...path, ref: "p-towns", digRef: PUBLIC_UPDATE_REF }, views: ["Mine."], catalog: CATALOG, locale: "en" })!;
    expect(sent.parent).toMatchObject({ dig_ref: PUBLIC_UPDATE_REF, places: ["path:p-towns"] });
  });
  it("an empty box sends nothing", () => {
    expect(publicDigAsk({ publicRef: PUBLIC_REF, question: "Q?", path, views: ["  "], catalog: CATALOG, locale: "en" })).toBeNull();
  });
  it("owner screen review (public-f11, public-d2 A): Thorough when chosen, and the path's own suggestions the person tapped, first", () => {
    const chip = { suggestion_id: "pub-fares-drivers", kind: "CONTRADICTING" as const, side: null, text: "Did any city see many drivers switch?", places: ["path:p-fares"] };
    const sent = publicDigAsk({ publicRef: PUBLIC_REF, question: "Q?", path, views: ["Mine."], chips: [chip], mode: "thorough", catalog: CATALOG, locale: "en" })!;
    expect(sent.parent).toEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "thorough", picks: [
      { kind: "CONTRADICTING", suggestion_id: "pub-fares-drivers", place: "path:p-fares", text: "Did any city see many drivers switch?" },
      { kind: "OWN_VIEW", suggestion_id: null, place: "path:p-fares", text: "Mine." }
    ] });
    // The dig as the site's one Undo list keeps it: the path's picks, under the path.
    expect(sent.target).toMatchObject({ kind: "picks", path: { id: "p-fares", line: path.line } });
    expect(sent.questionLine).toContain("Did any city see many drivers switch?");
    // Tapped chips alone are a dig too; with no mode named it is a quick look.
    expect(publicDigAsk({ publicRef: PUBLIC_REF, question: "Q?", path, views: [], chips: [chip], catalog: CATALOG, locale: "en" })!.parent.mode).toBe("quick");
  });
});

describe("a dig on a card under the main question", () => {
  const card = (id: string, kind: "WOULD_CHANGE" | "OBJECTION" | "STILL_ARGUED", pathId: string | null = null) => ({ id, kind, text: "A card's text.", star: false, pathId });
  it("what would change the answer and an objection are cards the box digs; a still-argued point and a question under a path are not", () => {
    expect(publicCardView(card("w", "WOULD_CHANGE"))).toMatchObject({ ref: "w", digRef: null, line: "A card's text.", card: { place: "w", kind: "WOULD_CHANGE" } });
    expect(publicCardView(card("o:2", "OBJECTION"))).toMatchObject({ ref: "o:2", card: { place: "o:2", kind: "OBJECTION" } });
    expect(publicCardView(card("p:n-1", "STILL_ARGUED"))).toBeNull();
    expect(publicCardView(card("w", "WOULD_CHANGE", "p-fares"))).toBeNull();
  });
  it("sends the card's place alone, and the person's own views at that same place; with none, the card alone", () => {
    const view = publicCardView(card("o:2", "OBJECTION"))!;
    const sent = publicDigAsk({ publicRef: PUBLIC_REF, question: "Should cities make public transport free?", path: view, views: ["  Buses are full.  ", ""], catalog: CATALOG, locale: "en" })!;
    expect(sent.parent).toEqual({ public_ref: PUBLIC_REF, places: ["o:2"], mode: "quick", picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "o:2", text: "Buses are full." }] });
    expect(sent.questionLine).toContain("A card's text.");
    expect(sent.questionLine).toContain("Buses are full.");
    // Its place in the site's one Undo list is the card's own.
    expect(sent.target).toMatchObject({ kind: "picks", path: { id: "o:2" } });
    const alone = publicDigAsk({ publicRef: PUBLIC_REF, question: "Q?", path: publicCardView(card("w", "WOULD_CHANGE"))!, views: [], mode: "thorough", catalog: CATALOG, locale: "en" })!;
    expect(alone.parent).toEqual({ public_ref: PUBLIC_REF, places: ["w"], mode: "thorough" });
  });
  it("a card whose dig landed leads to the path it added; a card dug nowhere, or a later dig on that path, leads nowhere new", () => {
    const base = PublicDebateSchema.parse(seedPublicDebates()[0]);
    const added = { position_ref: "added:w", contributor: "Gentle Finch", contributed_on: "2026-11-04", line: "A new path.", summary: "In short.", fate: "HELD_UP" as const,
      what_changed: [], update_ref: "f4100000-0000-4000-8000-000000000009", own_rewrite: true, on_ref: null, dig_paths: [], added_path: true as const };
    expect(publicCardPathOf({ ...base, contributions: [added] }, "w")).toBe("added:w");
    expect(publicCardPathOf({ ...base, contributions: [added] }, "o:0")).toBeNull();
    const { added_path: _mark, ...later } = added;
    expect(publicCardPathOf({ ...base, contributions: [later] }, "w")).toBeNull();
  });
});

describe("a public dig's framing follows the debate's language, not the page's", () => {
  const RO = read("ro", "v4");
  const RO_QUESTION = "Ar trebui transportul public să fie gratuit?";
  const EN_QUESTION = "Should cities make public transport free?";
  const cardView = (id: string, kind: "WOULD_CHANGE" | "OBJECTION", text: string) =>
    publicCardView({ id, kind, text, star: false, pathId: null })!;
  const chip = (text: string) => ({ suggestion_id: "pub-fares-drivers", kind: "CONTRADICTING" as const, side: null, text, places: ["path:p-fares"] });
  const pathView = (line: string) => ({ ref: "p-fares", digRef: null, line, fate: "PARTLY_HELD" as const });
  const ask = (path: Parameters<typeof publicDigAsk>[0]["path"], question: string, page: "en" | "ro", language: string | null | undefined, chips: readonly ReturnType<typeof chip>[] = []) =>
    publicDigAsk({ publicRef: PUBLIC_REF, question, path, views: [], chips, catalog: page === "ro" ? RO : CATALOG, locale: page,
      ...(language === undefined ? {} : { language }) })!.questionLine;

  for (const page of ["ro", "en"] as const) {
    it(`a Romanian debate on ${page === "ro" ? "a Romanian" : "an English"} page: a card's or a path's dig carries no English`, () => {
      expect(ask(cardView("w", "WOULD_CHANGE", "Dacă biletele ar fi scumpe."), RO_QUESTION, page, "ro")).toBe(`Dacă biletele ar fi scumpe.\n\n“${RO_QUESTION}”`);
      expect(ask(cardView("o:0", "OBJECTION", "Autobuzele sunt pline."), RO_QUESTION, page, "ro")).toBe(`Autobuzele sunt pline.\n\n“${RO_QUESTION}”`);
      expect(ask(pathView("Bilete gratuite pentru toți."), RO_QUESTION, page, "ro", [chip("Au trecut șoferii la autobuz?")]))
        .toBe(`1. Bilete gratuite pentru toți.\n2. Au trecut șoferii la autobuz?\n\n“${RO_QUESTION}”`);
    });
  }

  it("an English debate on a Romanian page keeps its English framing", () => {
    const context = `\n\nThis follows from an earlier question: “${EN_QUESTION}”`;
    expect(ask(cardView("w", "WOULD_CHANGE", "If fares were dear."), EN_QUESTION, "ro", "en")).toBe(`Would this change the answer? If fares were dear.${context}`);
    expect(ask(cardView("o:0", "OBJECTION", "Buses are full."), EN_QUESTION, "ro", "en-GB"))
      .toBe(`How strong is this objection, and does it change the answer? Buses are full.${context}`);
    expect(ask(pathView("Free fares for everyone."), EN_QUESTION, "ro", "en", [chip("Did drivers switch?")])).toBe([
      "Please look into these questions together:",
      "1. Look deeper into this part of the answer: Free fares for everyone.",
      "2. Look into this: Did drivers switch?"
    ].join("\n") + context);
  });

  it("a debate whose language is not known gets no framing; a caller that names none still has the page's locale stand in", () => {
    const card = cardView("w", "WOULD_CHANGE", "If fares were dear.");
    expect(ask(card, EN_QUESTION, "en", null)).toBe(`If fares were dear.\n\n“${EN_QUESTION}”`);
    expect(ask(card, EN_QUESTION, "en", undefined)).toBe(`Would this change the answer? If fares were dear.\n\nThis follows from an earlier question: “${EN_QUESTION}”`);
  });
});

describe("refusals in plain words", () => {
  const refusal = (status: number, code: string) => new ContractHttpError(status === 404 ? "NOT_FOUND" : status === 400 ? "MALFORMED_REQUEST" : "SERVER_FAILURE", status, code, code);
  const words = (status: number, code: string, room: never | null = null) => publicDigRefusalWords(refusal(status, code), CATALOG, room, "en");
  it("each of the dig's refusals has its own sentence", () => {
    expect(words(404, "RUN_NOT_FOUND")).toBe(CATALOG["v4.public.refusal.notFound"]);
    expect(words(400, "PUBLIC_DIG_NEEDS_A_PATH")).toBe(CATALOG["v4.public.refusal.needsAPath"]);
    expect(words(400, "DIG_FREE_PICKS_MAX")).toBe(CATALOG["v4.public.refusal.freeMax"]);
    expect(words(409, "DIG_TOO_DEEP")).toBe(CATALOG["v4.public.refusal.tooDeep"]);
    expect(words(409, "PUBLIC_DEBATE_REPORT_WRITING")).toBe(CATALOG["v4.public.refusal.reportWriting"]);
    expect(words(409, "PUBLIC_DEBATE_WAITS_FOR_RESET")).toBe(CATALOG["v4.public.refusal.waitsForReset"]);
    // One card under the main question adds one path: someone is digging it, or its path is on the page to dig instead; neither names anyone.
    expect(words(409, "PUBLIC_DIG_CARD_DIGGING")).toBe(CATALOG["v4.public.refusal.cardDigging"]);
    expect(words(409, "PUBLIC_DIG_CARD_DUG")).toBe(CATALOG["v4.public.refusal.cardDug"]);
    expect(CATALOG["v4.public.refusal.cardDigging"]).toBe("Someone is already digging into this card, so this dig wasn't started. Once their dig is on this page, you can dig into the path it adds.");
    expect(CATALOG["v4.public.refusal.cardDug"]).toBe("This card was already dug, and its path is on this page, so this dig wasn't started. Dig into that path instead.");
  });
  it("the cause a server names is the reason said, on the public page and on the owner's own map alike", () => {
    const named = (status: number, code: string, cause: string) => new ContractHttpError(status === 404 ? "NOT_FOUND" : "MALFORMED_REQUEST", status, `${code}: ${cause}`, code);
    for (const [status, code, cause, key] of [
      [404, "RUN_NOT_FOUND", "PUBLIC_DIG_UNDER_REVIEW", "underReview"],
      [404, "RUN_NOT_FOUND", "PUBLIC_DIG_NOT_PUBLIC", "notPublic"],
      [404, "RUN_NOT_FOUND", "PUBLIC_DIG_PARENT_GONE", "digGone"],
      [400, "PUBLIC_DIG_NEEDS_A_PATH", "PUBLIC_DIG_PLACE_GONE", "placeGone"],
      [400, "PUBLIC_DIG_NEEDS_A_PATH", "PUBLIC_DIG_QUESTION_CHANGED", "questionChanged"]
    ] as const) {
      const sentence = CATALOG[`v4.public.refusal.${key}`]!;
      expect(publicDigRefusalWords(named(status, code, cause), CATALOG, null, "en"), cause).toBe(sentence);
      expect(ownMapPublicDigRefusalWords(named(status, code, cause), CATALOG, null, "en"), cause).toBe(sentence);
      expect(sentence).not.toMatch(/quota|reload|refresh/iu);
      expect(digPageChangeOf(named(status, code, cause), "PUBLIC")).toEqual({ cause });
      expect(digPageChangeOf(named(status, code, cause), "MAP")).toEqual({ cause });
    }
    // A message that is no cause this page knows (a newer server's) falls to the general sentence of its code.
    expect(publicDigRefusalWords(named(404, "RUN_NOT_FOUND", "SOMETHING_NEWER"), CATALOG, null, "en")).toBe(CATALOG["v4.public.refusal.notFound"]);
  });
  it("what the page shows now is said only once it was read and drawn, and a new open question only when there is one at that place", () => {
    const open = { kind: "DRAWN" as const, openPlaces: openPlacesOf([{ kind: "STILL_OPEN", text: "A newer point.", would_settle: "A count.", under: "p-1", place: "open:p-1" }]) };
    const none = { kind: "DRAWN" as const, openPlaces: [] };
    const held = { kind: "HELD" as const, showNow: () => undefined };
    const place = { cause: "PUBLIC_DIG_PLACE_GONE" } as const;
    const question = { cause: "PUBLIC_DIG_QUESTION_CHANGED" } as const;
    expect(redrawnDigCauseKey(place, none, ["path:p-1"])).toBe("v4.public.refusal.placeGoneRedrawn");
    for (const read of [held, { kind: "GONE" }, { kind: "NOT_DRAWN" }] as const) expect(redrawnDigCauseKey(place, read, ["path:p-1"])).toBeNull();
    expect(redrawnDigCauseKey(question, open, ["open:p-1"])).toBe("v4.public.refusal.questionChangedRedrawn");
    // The point was settled and nothing narrower is open there: there is no new one to show.
    expect(redrawnDigCauseKey(question, none, ["open:p-1"])).toBeNull();
    expect(redrawnDigCauseKey(question, open, ["open:p-2"])).toBeNull();
    expect(redrawnDigCauseKey(question, held, ["open:p-1"])).toBeNull();
    for (const cause of ["PUBLIC_DIG_UNDER_REVIEW", "PUBLIC_DIG_NOT_PUBLIC", "PUBLIC_DIG_PARENT_GONE", null] as const) expect(redrawnDigCauseKey({ cause }, open, ["open:p-1"])).toBeNull();
  });
  it("which refusals say that the page is out of date: on the owner's map only what is sure", () => {
    expect(digPageChangeOf(refusal(404, "RUN_NOT_FOUND"), "PUBLIC")).toEqual({ cause: null });
    expect(digPageChangeOf(refusal(400, "PUBLIC_DIG_NEEDS_A_PATH"), "PUBLIC")).toEqual({ cause: null });
    expect(digPageChangeOf(refusal(404, "RUN_NOT_FOUND"), "MAP")).toBeNull();
    expect(digPageChangeOf(refusal(400, "PUBLIC_DIG_NEEDS_A_PATH"), "MAP")).toBeNull();
    for (const where of ["PUBLIC", "MAP"] as const) {
      expect(digPageChangeOf(refusal(409, "PUBLIC_DIG_CARD_DUG"), where)).toEqual({ cause: null });
      expect(digPageChangeOf(refusal(409, "PUBLIC_DIG_CARD_DIGGING"), where)).toEqual({ cause: null });
      expect(digPageChangeOf(refusal(409, "DIG_TOO_DEEP"), where)).toBeNull();
      expect(digPageChangeOf(new Error("offline"), where)).toBeNull();
    }
  });
  it("question 46 A (owner, 8 Nov): a report press on a debate that holds nothing yet says so, and no longer sends the reader to dig first", () => {
    // Drafted (v4-catalog-keys.test.ts DRAFTED_UNTIL_CLICK_TEST): the owner approves the words at the click-test.
    expect(CATALOG["v4.public.report.noCarrier"]).toBe("There's nothing in this debate yet to write a report from.");
  });
  it("a used-up month: the dig's refusal drops 'You can still write your report.' only while this debate's report waits too", () => {
    const month = { room: "FULL", scope: "PERSON_MONTH", resets_at: "2026-12-01T00:00:00.000Z", waiting_run_ref: null, plan_id: "FREE", new_starts: "BLOCKED_UNTIL_RESET" } as never;
    const day = { room: "FULL", scope: "PERSON_DAY", resets_at: "2026-11-02T00:00:00.000Z", waiting_run_ref: null, plan_id: "PRO", new_starts: "BLOCKED_UNTIL_RESET" } as never;
    const usedUp = refusal(409, "PUBLIC_DEBATE_WAITS_FOR_RESET");
    // No report shows yet: the next press may be the debate's first report, which goes ahead (owner Q20 B), so the line stays whole.
    expect(publicDigRefusalWords(usedUp, CATALOG, month, "en")).toContain("You can still write your report.");
    expect(publicDigRefusalWords(usedUp, CATALOG, month, "en", false)).toContain("You can still write your report.");
    // A report already shows, so a further one waits for the reset as well: the month's line goes without that sentence, with the same date.
    const waits = publicDigRefusalWords(usedUp, CATALOG, month, "en", true)!;
    expect(waits).not.toContain("You can still write your report.");
    expect(waits).toContain("New questions and digs can start on");
    // A day's line says nothing of the report, so it is the same either way.
    expect(publicDigRefusalWords(usedUp, CATALOG, day, "en", true)).toBe(publicDigRefusalWords(usedUp, CATALOG, day, "en", false));
  });
  it("a used-up limit says when, when the room read knows; anything else goes on to the ask's own handling", () => {
    const room = { room: "FULL", scope: "PERSON_DAY", resets_at: "2026-11-02T00:00:00.000Z", waiting_run_ref: null, plan_id: "FREE", new_starts: "BLOCKED_UNTIL_RESET" } as never;
    expect(publicDigRefusalWords(refusal(409, "PUBLIC_DEBATE_WAITS_FOR_RESET"), CATALOG, room, "en")).toContain("New questions and digs can start after");
    expect(words(500, "ANYTHING")).toBeNull();
    expect(publicDigRefusalWords(new Error("x"), CATALOG, null, "en")).toBeNull();
  });
  it("a dig the person starts on their own map of a public debate: the server's plain reason, never the coordinator sentence", () => {
    const own = (failure: unknown, room: never | null = null) => ownMapPublicDigRefusalWords(failure, CATALOG, room, "en");
    expect(CATALOG["v4.nest.publicQuestionNotYet"]).toBe(
      "On a public debate, a dig under the main question takes one card, or up to four that you link, and only cards the page shows, so this dig wasn't started.");
    expect(own(refusal(400, "PUBLIC_DIG_NEEDS_A_PATH"))).toBe(CATALOG["v4.nest.publicQuestionNotYet"]);
    // A card someone is digging, or one already dug: the owner's map does not show the path it added, the public page does.
    expect(own(refusal(409, "PUBLIC_DIG_CARD_DIGGING"))).toBe(CATALOG["v4.nest.publicCardDigging"]);
    expect(own(refusal(409, "PUBLIC_DIG_CARD_DUG"))).toBe(CATALOG["v4.nest.publicCardDug"]);
    expect(CATALOG["v4.nest.publicCardDug"]).toBe("This card was already dug, and the path it added is on the debate's public page: dig into that path there.");
    // A used-up quota reads as the public page reads it, with its time when the room read knows it.
    expect(own(refusal(409, "PUBLIC_DEBATE_WAITS_FOR_RESET"))).toBe(CATALOG["v4.public.refusal.waitsForReset"]);
    const room = { room: "FULL", scope: "PERSON_DAY", resets_at: "2026-11-02T00:00:00.000Z", waiting_run_ref: null, plan_id: "FREE", new_starts: "BLOCKED_UNTIL_RESET" } as never;
    expect(own(refusal(409, "PUBLIC_DEBATE_WAITS_FOR_RESET"), room)).toBe(publicDigRefusalWords(refusal(409, "PUBLIC_DEBATE_WAITS_FOR_RESET"), CATALOG, room, "en"));
    // On a private dig a 404 means something else, so the ask's own handling says it; so does any other code or failure.
    expect(own(refusal(404, "RUN_NOT_FOUND"))).toBeNull();
    expect(own(refusal(400, "MALFORMED_REQUEST"))).toBeNull();
    expect(own(new Error("x"))).toBeNull();
  });
  it("a report's press: 202, and every refusal the API has", async () => {
    const press = (answer: unknown) => pressPublicReport(PUBLIC_REF, { catalog: CATALOG, room: null, locale: "en" }, { writePublicReport: async () => answer } as never);
    expect(await press({ state: "WRITING", report_version: 2 })).toEqual({ kind: "WRITING", version: 2 });
    expect(await press({ error: "PUBLIC_DEBATE_ONGOING", message: "x" })).toEqual({ kind: "REFUSED", message: CATALOG["v4.public.report.ongoing"] });
    expect(await press({ error: "PUBLIC_DEBATE_NO_CARRIER", message: "x" })).toEqual({ kind: "REFUSED", message: CATALOG["v4.public.report.noCarrier"] });
    expect(await press({ error: "PUBLIC_DEBATE_WAITS_FOR_RESET", message: "x" })).toEqual({ kind: "REFUSED", message: CATALOG["v4.public.refusal.waitsForReset"] });
    const failing = await pressPublicReport(PUBLIC_REF, { catalog: CATALOG, room: null, locale: "en" }, { writePublicReport: async () => { throw new Error("404"); } } as never);
    expect(failing).toEqual({ kind: "REFUSED", message: CATALOG["v4.public.report.failed"] });
  });
});

describe("the ask on the wire", () => {
  const config = { risk_tier: "standard", plan_tier: "free", tier_source: "ASKER", tier_provenance_ref: "wire", composition_budget_tier: "low", as_of: "2026-11-01T10:00:00.000Z", depth: 1, decision_scope: "public lane wire" } as never;
  const client = () => {
    const submitAsk = vi.fn(async (_ask: Record<string, unknown>) => ({ run_ref: "run:wire" }));
    return { submitAsk, client: { submitAsk } as unknown as ContractClient };
  };
  it("no notice, no flag: an ask stays as it was", async () => {
    const wire = client();
    await createDebate("Should the city fund the tram?", config, "test-token", wire.client);
    expect(wire.submitAsk.mock.calls[0]![0]).not.toHaveProperty("free_public_notice");
    expect(wire.submitAsk.mock.calls[0]![0]).not.toHaveProperty("public_parent");
  });
  it("the notice shown goes with the ask", async () => {
    const wire = client();
    await createDebate("Should the city fund the tram?", config, "test-token", wire.client, undefined, undefined, undefined, { freePublicNotice: true });
    expect(wire.submitAsk.mock.calls[0]![0].free_public_notice).toBe(true);
  });
  it("a public dig goes as public_parent, never as parent", async () => {
    const wire = client();
    const publicParent = { public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick" as const, picks: [{ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:p-fares", text: "Mine." }] };
    await createDebate("Look deeper.", config, "test-token", wire.client, undefined, undefined, undefined, { publicParent });
    expect(wire.submitAsk.mock.calls[0]![0].public_parent).toEqual(publicParent);
    expect(wire.submitAsk.mock.calls[0]![0]).not.toHaveProperty("parent");
  });

  describe("what a dig says it reads, and a server of the release before", () => {
    const publicParent = { public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick" as const };
    const ownParent = { parent_run_id: "11111111-1111-4111-8111-111111111111", places: ["path:p-fares"], mode: "quick" as const };
    const malformed = () => new ContractHttpError("MALFORMED_REQUEST", 400, "MALFORMED_REQUEST", "MALFORMED_REQUEST");
    const dig = (wire: ReturnType<typeof client>, lane: Parameters<typeof createDebate>[7], parent?: typeof ownParent, start?: Parameters<typeof createDebate>[8]) =>
      createDebate("Look deeper.", config, "test-token", wire.client, undefined, parent, undefined, lane, start);

    it("a dig on a public page, or on the person's own debate once public, says it reads a refusal named text by text; a private debate's dig does not", async () => {
      const wire = client();
      await dig(wire, { publicParent });
      await dig(wire, undefined, ownParent, { digOnPublic: true });
      await dig(wire, undefined, ownParent);
      expect(wire.submitAsk.mock.calls.map(([ask]) => ask.reads_typed_texts)).toEqual([true, true, undefined]);
    });

    it("refused as malformed (a server of the release before): sent once more without the new members, which it then takes", async () => {
      const wire = client();
      wire.submitAsk.mockRejectedValueOnce(malformed());
      const ref = "c2lnbmVk.bGluZXM";
      await expect(dig(wire, { publicParent }, undefined, { digBriefRef: ref })).resolves.toMatchObject({ id: "run:wire" });
      expect(wire.submitAsk.mock.calls.map(([ask]) => [ask.reads_typed_texts, ask.dig_brief_ref])).toEqual([[true, ref], [undefined, undefined]]);
    });

    it("a dig that must stay private is never sent again without saying so", async () => {
      const wire = client();
      const staying = { ...ownParent, stays_private: true as const };
      wire.submitAsk.mockRejectedValueOnce(malformed()).mockRejectedValueOnce(malformed());
      await expect(dig(wire, undefined, staying, { digBriefRef: "c2lnbmVk.bGluZXM" })).rejects.toMatchObject({ status: 400 });
      expect(wire.submitAsk.mock.calls.map(([ask]) => ask.parent)).toEqual([staying, staying]);
      // With nothing else to leave out there is no second send at all.
      const plain = client();
      plain.submitAsk.mockRejectedValueOnce(malformed());
      await expect(dig(plain, undefined, staying)).rejects.toMatchObject({ status: 400 });
      expect(plain.submitAsk).toHaveBeenCalledTimes(1);
    });

    it("refused as malformed with nothing new in it, or refused for another reason: no second send", async () => {
      for (const [lane, failure] of [[undefined, malformed()], [{ publicParent }, new ContractHttpError("SERVER_FAILURE", 409, "X", "PUBLIC_DIG_CARD_DUG")]] as const) {
        const wire = client();
        wire.submitAsk.mockRejectedValueOnce(failure);
        await expect(dig(wire, lane)).rejects.toBe(failure);
        expect(wire.submitAsk).toHaveBeenCalledTimes(1);
      }
    });

    it("the author's map's kept-private dig refused with its own code (KEEP_PRIVATE_PLACE_INVALID, 400): sent once, never again as to an older server", async () => {
      const wire = client();
      const failure = new ContractHttpError("MALFORMED_REQUEST", 400, "KEEP_PRIVATE_PLACE_INVALID", "KEEP_PRIVATE_PLACE_INVALID");
      wire.submitAsk.mockRejectedValueOnce(failure);
      await expect(dig(wire, undefined, { ...ownParent, keep_private: true } as typeof ownParent, { digOnPublic: true })).rejects.toBe(failure);
      expect(wire.submitAsk).toHaveBeenCalledTimes(1);
    });

    it("the brief: asked with its signed lines; refused as malformed, asked once more without, in the older shape", async () => {
      const read = vi.fn(async (asked: Record<string, unknown>) => {
        if (asked.reads_words_ref === true) throw malformed();
        return { source: "NONE" as const };
      });
      expect(await readDigBrief({ public_ref: PUBLIC_REF, place: "w", reads_words_ref: true }, new AbortController().signal, read as never)).toEqual({ kind: "NONE" });
      expect(read.mock.calls.map(([asked]) => asked)).toEqual([{ public_ref: PUBLIC_REF, place: "w", reads_words_ref: true }, { public_ref: PUBLIC_REF, place: "w" }]);
    });
  });
});
