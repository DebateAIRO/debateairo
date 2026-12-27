import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildLegalDocument,
  inlineText,
  LEGAL_DOCUMENT_SOURCES,
  parseBlocks,
  renderLegalModule
} from "../../apps/ui/scripts/generate-legal-data.mjs";
import { POLICY_JUMP, POLICY_SECTIONS, PRIVACY_POLICY } from "../../apps/ui/lib/privacyPolicy.js";
import { TERMS_JUMP, TERMS_OF_SERVICE, TERMS_SECTIONS } from "../../apps/ui/lib/termsOfService.js";
import type { LegalDocument, LegalSection } from "../../apps/ui/lib/legalDocument.js";
import { legalEffectiveDay, legalLines } from "../support/legalText.js";

/**
 * The two legal documents the sign-up gate shows are DATA generated from the drafts under
 * `apps/ui/legal/` by `apps/ui/scripts/generate-legal-data.mjs`. These cases pin the contract of
 * that generation: the committed modules are exactly what the generator emits (so a hand edit or
 * a stale module fails here), the document chrome the modals show, the section numbering, how
 * markdown tables and lists arrive, and that no markdown syntax leaks into a string a reader
 * sees. Square-bracket placeholders are DELIBERATELY preserved: they are the drafts' own marks
 * for what counsel still has to fill in, and rendering them verbatim keeps the product honest
 * about that.
 */

const ACCENT_CYCLE = ["--ok-dot", "--gold", "--reasoning", "--con", "--ink", "--muted"] as const;

/** Any of these in a rendered string means markdown syntax leaked through the converter. */
const MARKDOWN_RESIDUE = /\*\*|\\\[|\\\]|&#9[13];|\]\(|`|^#|\| ---|^\|/m;

function texts(section: LegalSection): string[] {
  return section.blocks.flatMap((block) => (block.kind === "p" ? [block.text] : [...block.items]));
}

function allTexts(document: LegalDocument): string[] {
  return document.sections.flatMap(texts);
}

function section(document: LegalDocument, no: string): LegalSection {
  const found = document.sections.find((candidate) => candidate.no === no);
  expect(found, `missing section ${no}`).toBeDefined();
  return found!;
}

function twoDigit(count: number): string[] {
  return Array.from({ length: count }, (_, index) => String(index + 1).padStart(2, "0"));
}

describe("legal documents — generated data", () => {
  it("commits exactly what the generator emits from the in-repo drafts", () => {
    expect(LEGAL_DOCUMENT_SOURCES.map((entry) => entry.key)).toEqual(["privacy", "terms"]);
    expect(LEGAL_DOCUMENT_SOURCES.map((entry) => entry.source)).toEqual([
      "apps/ui/legal/en/privacy-policy.md",
      "apps/ui/legal/en/terms-of-service.md"
    ]);
    for (const entry of LEGAL_DOCUMENT_SOURCES) {
      const markdown = readFileSync(resolve(process.cwd(), entry.source), "utf8");
      const committed = readFileSync(resolve(process.cwd(), entry.output), "utf8");
      expect(renderLegalModule(markdown, entry.key), `${entry.output} is stale`).toBe(committed);
    }
  });

  it("rejects a leading zero that changes a frozen numbered heading", () => {
    const markdown = readFileSync(
      resolve(process.cwd(), "apps/ui/legal/en/privacy-policy.md"),
      "utf8"
    ).replace("## 1. Who is responsible", "## 01. Who is responsible");
    expect(() => buildLegalDocument(markdown, "privacy")).toThrow(/numbered headings/);
  });

  it("gives a paragraph a lead only for its opening bold run, plain, and always the start of its text", () => {
    for (const document of [TERMS_OF_SERVICE, PRIVACY_POLICY]) {
      const leads = document.sections.flatMap((entry) => entry.blocks.flatMap((block) => (block.kind === "p" && block.lead !== undefined ? [block] : [])));
      expect(leads.length, document.key).toBeGreaterThan(10);
      for (const block of leads) {
        expect(block.lead!.length, block.text.slice(0, 40)).toBeGreaterThan(0);
        expect(block.text.startsWith(block.lead!), block.lead).toBe(true);
        expect(MARKDOWN_RESIDUE.test(block.lead!), block.lead).toBe(false);
      }
    }
    // A bold run in the middle of a paragraph is not a lead, and an opening one becomes one.
    expect(parseBlocks(["Cancel from **Settings → Subscription** at any time."])).toEqual([
      { kind: "p", text: "Cancel from Settings → Subscription at any time." }
    ]);
    expect(parseBlocks(["**Delivery.** Nothing is shipped."])).toEqual([{ kind: "p", lead: "Delivery.", text: "Delivery. Nothing is shipped." }]);
  });

  describe("Terms of Service", () => {
    it("carries the modal chrome derived from the draft's version line", () => {
      expect(TERMS_OF_SERVICE.key).toBe("terms");
      expect(TERMS_OF_SERVICE.eyebrow).toBe(`TERMS OF SERVICE · v1.0 · EFFECTIVE ${legalEffectiveDay("TERMS").toUpperCase()}`);
      expect(TERMS_OF_SERVICE.title).toBe("What you agree to");
      expect(TERMS_OF_SERVICE.lede).toBe(
        "The contract between you and DMS Merchandise Shop S.R.L., in plain language. Nineteen sections and Annex A — scroll to the end."
      );
      expect(TERMS_OF_SERVICE.endMarker).toBe("END OF TERMS · v1.0");
      expect(TERMS_OF_SERVICE.contact).toBe("support@dezbatere.ro");
      expect(TERMS_OF_SERVICE.bodyLabel).toBe("Terms of Service text");
      expect(TERMS_OF_SERVICE.sectionIdPrefix).toBe("terms-section-");
      expect(TERMS_OF_SERVICE.titleId).toBe("terms-modal-title");
      expect(TERMS_OF_SERVICE.gateHintId).toBe("terms-modal-gate-hint");
      expect(TERMS_OF_SERVICE.jumps).toBe(TERMS_JUMP);
      expect(TERMS_OF_SERVICE.sections).toBe(TERMS_SECTIONS);
    });

    it("numbers the summary 00, the nineteen sections 01–19, the annex A and its parts A.1–A.6", () => {
      expect(TERMS_SECTIONS.map((entry) => entry.no)).toEqual([
        "00",
        ...twoDigit(19),
        "A",
        ...Array.from({ length: 6 }, (_, index) => `A.${index + 1}`)
      ]);
      const titles = TERMS_SECTIONS.map((entry) => entry.title);
      expect(titles[0]).toBe("In short");
      expect(titles[1]).toBe("Who we are and how to reach us");
      expect(titles[19]).toBe("Other terms");
      expect(titles[20]).toBe("Annex A — Regional terms");
      expect(titles[21]).toBe("European Union and European Economic Area");
      expect(titles[22]).toBe("United States");
      // Switzerland's part left on 14 November 2026 (not offered for now); Moldova and Asia-Pacific moved up one.
      expect(titles[25]).toBe("Moldova");
      expect(titles[26]).toBe("Asia-Pacific");
      expect(titles).not.toContain("Switzerland");
    });

    it("keeps the summary paragraph without its bold lead-in", () => {
      const summary = section(TERMS_OF_SERVICE, "00");
      expect(summary.blocks).toHaveLength(1);
      expect(summary.blocks[0]!.kind).toBe("p");
      expect(texts(summary)[0]!.startsWith("You must be 18 or over.")).toBe(true);
    });

    it("turns the contact table into a list block, in document order", () => {
      const who = section(TERMS_OF_SERVICE, "01");
      expect(who.blocks.map((block) => block.kind)).toEqual(["p", "list", "p"]);
      const table = who.blocks[1]!;
      if (table.kind !== "list") throw new Error("unreachable");
      expect(table.items).toHaveLength(12);
      expect(table.items[0]).toBe("Registered office — Str. 1 Decembrie 1918 nr. 80A, Piatra Neamț, Romania");
      expect(table.items[5]).toBe("Telephone — +40 748 793 490");
      expect(table.items[7]).toBe("Privacy and data protection — privacy@dezbatere.ro");
      expect(table.items[10]).toBe(
        "Removal orders for terrorist content (EU Regulation 2021/784) — office@dezbatere.ro — our contact point for these orders; Romanian and English; see section 10"
      );
      const closing = who.blocks[2]!;
      if (closing.kind !== "p") throw new Error("unreachable");
      expect(closing.text.startsWith("These details are also shown permanently")).toBe(true);
    });

    it("turns the two moderation bullets into a list block", () => {
      const reporting = section(TERMS_OF_SERVICE, "10");
      const lists = reporting.blocks.filter((block) => block.kind === "list");
      expect(lists).toHaveLength(1);
      const list = lists[0]!;
      if (list.kind !== "list") throw new Error("unreachable");
      expect(list.items).toHaveLength(2);
      expect(list.items[0]!.startsWith("Decisions inside the engine.")).toBe(true);
      expect(list.items[1]!.startsWith("Moderation decisions about content and accounts.")).toBe(true);
    });

    // FIX-SF-S03-p1 (t_89b5eedb): the statement-of-reasons paragraph promises exactly what S04-R11's refusal screens and
    // S01-R39's deletion notice give, and ends with the help-screen sentence (the end anchor `includes` above does not keep).
    it("pins the statement of reasons for a refused question and for a debate our check deletes, and its last sentence", () => {
      const reasons = texts(section(TERMS_OF_SERVICE, "10")).find((text) => text.startsWith("Statement of reasons.")) ?? "";
      expect(reasons).toContain(
        "the screen that tells you is our statement of reasons for it: it says that the debate did not start, that our automatic check refused the question with no person involved, which rule of these Terms the question falls under, and how to complain through the route below. For a refused question we promise nothing more."
      );
      expect(reasons).toContain(
        "When our check deletes a debate (section 9), the notice you see is our statement of reasons for it: it says what we did and how far it reaches, the facts we relied on, that no person was involved, which rule of these Terms applies, and how to complain through the route below; the other two routes this paragraph names stay open to you."
      );
      expect(reasons.endsWith("gets is help, not a statement of reasons.")).toBe(true);
    });

    // FIX-SF-S03-p2 (t_e324a1d9, V-95's default): POST /v1/asks runs the crisis phrase check before the sensitive-data
    // consent rule (apps/api/src/index.ts:3542 before :3548; S04-R1), so every sentence saying question contents are used
    // only with or after that consent states that one exception, in the same words. FIX-SF-S03-p3 (t_52ef891f N3): the
    // filter is the class regex of the correctness lens's consent-sweep.py, over BOTH English documents.
    const CRISIS_EXCEPTION = "our list of crisis phrases reads every question first, before that consent, only to show help numbers instead of a debate, and keeps nothing of it and sends it to no model";
    it("states the crisis-phrase exception in every sentence, in either document, that uses question contents only with or after the consent", () => {
      const absolute = /only with (?:your|that|the|such)|only after|only once|only if you (?:agree|consent)|until you (?:agree|consent)|not without (?:your|that) consent|only on (?:your|the) consent|with your (?:prior |separate |opt-in |explicit )?consent/i;
      const claims = [...allTexts(PRIVACY_POLICY), ...allTexts(TERMS_OF_SERVICE)]
        .flatMap((text) => text.split(/(?<=[.;])\s+/))
        .filter((sentence) => /consent/i.test(sentence) && absolute.test(sentence) && /question/i.test(sentence));
      expect(claims).toHaveLength(4);
      for (const claim of claims) expect(claim, claim.slice(0, 90)).toContain(`, except that ${CRISIS_EXCEPTION}`);
    });

    // FIX-SF-S03-p3 (t_52ef891f N3): the same four members carry ONE rendering of the exception in every locale. The four
    // member clauses are located in English by the exception (PP :269 is cut at its italic country markers); in each locale
    // the longest span they share, as a share of the line, must stay near English's (measured 0.99-1.28 of English at
    // FIX-SF-S03-p3; one member without it measures 0.08, one changed word 0.49).
    it("renders the crisis-phrase exception in the same words in the four members, in every locale", () => {
      const marker = /(?<!\*)\*[^*\n]{1,40}?[:：]\*(?!\*)/u;
      // A line is named by the heading above it and its place under that heading, which every language shares; a
      // paragraph that only some languages have yet, under another heading, moves nothing.
      const read = (locale: string) => {
        const lines = legalLines("PRIVACY", locale);
        const headings = lines.flatMap((line, index) => (/^#{2,3} /u.test(line) ? [index] : []));
        return { lines, headings };
      };
      const englishText = read("en");
      const english = englishText.lines;
      const rows = english.flatMap((line, index) => (line.includes(CRISIS_EXCEPTION) ? [index] : []));
      /** An English line's heading (by its count from the top) and how far under it the line stands. */
      const place = (index: number): readonly [number, number] => {
        const heading = englishText.headings.findLastIndex((at) => at <= index);
        return [heading, index - englishText.headings[heading]!];
      };
      const members = rows.flatMap((index) => english[index]!.split(marker).flatMap((part, segment) => (part.includes(CRISIS_EXCEPTION) ? [[index, segment] as const] : [])));
      expect(members).toHaveLength(4);
      const shared = (parts: readonly string[]) => {
        const shortest = parts.reduce((a, b) => (b.length < a.length ? b : a));
        let best = "";
        for (let i = 0; i < shortest.length; i += 1) {
          let j = i + best.length + 1;
          while (j <= shortest.length && parts.every((part) => part.includes(shortest.slice(i, j)))) { best = shortest.slice(i, j); j += 1; }
        }
        return best;
      };
      const base = CRISIS_EXCEPTION.length / english[rows[0]!]!.length;
      const locales = readdirSync(resolve(process.cwd(), "apps/ui/legal")).filter((name) => /^[a-z]{2}$/.test(name) && name !== "en");
      expect(locales).toHaveLength(34);
      for (const locale of locales) {
        const { lines, headings } = read(locale);
        expect(headings, `${locale}: the headings`).toHaveLength(englishText.headings.length);
        const at = (index: number): string => {
          const [heading, below] = place(index);
          return lines[headings[heading]! + below] ?? "";
        };
        const parts = members.map(([index, segment]) => at(index).split(marker)[segment] ?? "");
        const k = (shared(parts).length / at(rows[0]!).length) / base;
        expect(k, `${locale} k=${k.toFixed(2)}`).toBeGreaterThan(0.75);
      }
    });

    // TEXT-SF-S03-p4 (V-111, S05 SPEC-v10 S05-L2, S05-L9, S05-L13, S05-L14): the support chat opens no case. Since the
    // help chat saves its conversations again, the Policy's §3 and Annex B.2 say a crisis message is never saved and every
    // other conversation is saved for 12 months. PROPERTY: no sentence of either document says the support chat or its
    // rules open a case, the Terms' "Contacting a human" gives the support address and the "Talk to a human" button and
    // says the conversation is saved, and no sentence still says the chat keeps nothing.
    it("says the support chat saves conversations, never a crisis message, opens no case, and that a person is reached at the support address", () => {
      const all = [...allTexts(PRIVACY_POLICY), ...allTexts(TERMS_OF_SERVICE)].flatMap((text) => text.split(/(?<=[.;])\s+/));
      const opensCase = all.filter((sentence) => /support chat|support assistant|our rules/i.test(sentence) && /\bopens? (?:a|one) case|case opens|cases? (?:opened|that a member)/i.test(sentence));
      expect(opensCase).toEqual([]);
      const human = texts(section(TERMS_OF_SERVICE, "10")).find((text) => text.startsWith("Contacting a human.")) ?? "";
      expect(human).toContain("You can write to a person at our support address, support@dezbatere.ro, at any time; the support assistant's \"Talk to a human\" button shows that address, and the chat itself passes nothing to a person. The chat saves each conversation, so our team can read it if you need help (Privacy Policy, section 7).");
      const risk = texts(section(TERMS_OF_SERVICE, "10")).find((text) => text.startsWith("Serious risk to life or safety.")) ?? "";
      // V, 2026-10-28: the question check keeps nothing, so no automatic check leads a person to read what you wrote.
      expect(risk.endsWith("What a reviewer reads in a debate whose owner asked for our approval is covered by this paragraph.")).toBe(true);
      expect(risk).not.toMatch(/keeps the question|question check in section 8/u);
      const health = allTexts(PRIVACY_POLICY).find((text) => text.startsWith("Health information.")) ?? "";
      expect(health).toContain("then shows help numbers instead of an answer; we save nothing of that message or of the reply, not even that it happened, and the chat opens no case.");
      expect(health.endsWith("Every other message to the support chat is saved with its conversation for 12 months (section 7), with any details about your health you chose to write in it.")).toBe(true);
      const b2 = allTexts(PRIVACY_POLICY).find((text) => text.startsWith("Notice at collection.")) ?? "";
      expect(b2).toContain("and to save the conversation for 12 months so our team can read it if you need help (section 7). We save nothing of a message the chat answered with help numbers, and no case is opened.");
      // The filter masks what it recognises, and the texts never promise more than that.
      const support = allTexts(PRIVACY_POLICY).find((text) => text.startsWith("Support — What you write to the support assistant")) ?? "";
      expect(support).toContain("after a filter masks the passwords, codes and keys it recognises. The filter does not catch every one, so do not write them in the chat.");
      expect(support).toContain("When the chat recognises a message as reading like the words of a person in crisis and shows help numbers (section 3), we save nothing of it");
      const sends = texts(section(TERMS_OF_SERVICE, "08")).find((text) => text.startsWith("What the support chat sends.")) ?? "";
      expect(sends).toContain("Before sending and before saving, a filter masks the passwords, one-time codes and keys it recognises; it does not catch every one.");
      for (const text of [...allTexts(PRIVACY_POLICY), ...allTexts(TERMS_OF_SERVICE)]) {
        expect(text, text.slice(0, 60)).not.toMatch(/anything that looks like a password|never save a message that reads like/u);
      }
      const keepsNothing = all.filter((sentence) => /support (?:chat|assistant)|help chat/i.test(sentence)
        && /keeps? nothing|keep none|do not retain|store nothing|not kept by us/i.test(sentence));
      // Of us the texts never say it; of the AI providers they say it once, and of some of them only.
      expect(keepsNothing).toEqual(["An AI provider may keep what we send it, from the support chat or from a debate, for the period our Register states for it: some keep nothing;"]);
    });

    // TEXT-SF-S03-p4 (V-118; S05-L4, S05-L15): the Policy gives one ceiling for how long an AI provider keeps a text.
    // PROPERTY: every period of every listed AI provider's retention text in the Register fits inside the ceiling the Policy
    // states for its case (kept as a rule, flagged as misuse, the results of the safety checks), a provider with no period
    // stores nothing, and the Policy says zero data retention is not active at every provider exactly when the Register's
    // row of some listed provider says "no". Since the help chat saves its conversations again, it says we save them.
    it("states a ceiling that every listed AI provider's retention in the Register fits inside, and says we save the conversation ourselves", async () => {
      const { GOOGLE_PREVIEW_PROVIDER, PERPLEXITY_PROVIDER, providerRegister } = await import("../../apps/ui/lib/legal/pages.js");
      const legal = JSON.parse(readFileSync(resolve(process.cwd(), "apps/ui/messages/en/legal.json"), "utf8")) as Record<string, string>;
      const sent = allTexts(PRIVACY_POLICY).find((text) => text.startsWith("What is sent.")) ?? "";
      const support = sent.slice(sent.indexOf("If you use the support chat"), sent.indexOf("We never send a provider"));
      expect(support).toContain("goes to one of the AI providers in our Register, so that its AI model can answer you. We save the conversation ourselves (section 7). An AI provider may keep what we send it, from the support chat or from a debate, for the period our Register states for it: some keep nothing;");
      const days = (text: string): number[] => [...text.matchAll(/(\d+) (day|month|year)s?\b/gu)]
        .map(([, count, unit]) => Number(count) * (unit === "day" ? 1 : unit === "month" ? 30 : 365));
      const ceiling = /keep it for (up to 30 days), (up to 2 years if their safety checks flag a request as misuse), and longer only when the law requires it, and may (keep the results of those safety checks up to 7 years)/u.exec(support);
      expect(ceiling, "the ceiling's three cases").not.toBeNull();
      const [asARule, misuse, results] = ceiling!.slice(1).map((words) => days(words)[0]!) as [number, number, number];
      /** The parts of a retention text, cut at each comma, whose period is longer than the Policy says for that case. */
      const beyond = (retention: string): string[] => retention.split(/(?<=[.,;])\s+/u).filter((part) => {
        const most = /results of those safety checks/iu.test(part) ? results : /flag/iu.test(part) ? misuse : asARule;
        return days(part).some((period) => period > most);
      });
      const listed = providerRegister(null).filter((entry) => entry.key !== PERPLEXITY_PROVIDER.key);
      expect(listed.length).toBeGreaterThanOrEqual(3);
      for (const entry of listed) {
        const retention = legal[entry.retentionKey] ?? "";
        expect(beyond(retention), entry.key).toEqual([]);
        if (days(retention).length === 0) expect(retention, `${entry.key}: no period, so nothing is stored`).toMatch(/^Not stored\./u);
        else expect(entry.zeroRetention, `${entry.key}: a period, so not zero retention`).toBe("no");
      }
      expect(listed.some((entry) => days(legal[entry.retentionKey] ?? "").length === 0), "\"some keep nothing\" is true of a listed provider").toBe(true);
      // The controls: a provider that keeps texts for longer, which the site does not use, would not fit; nor would a longer
      // ordinary period that shares its sentence with a flagged one.
      expect(beyond("Deleted within 60 days, kept up to 2 years if a check flags a request.")).toEqual(["Deleted within 60 days,"]);
      expect(beyond(legal[GOOGLE_PREVIEW_PROVIDER.retentionKey]!)).not.toEqual([]);
      expect(support.includes("because zero data retention is not active at every provider we use")).toBe(listed.some((entry) => entry.zeroRetention === "no"));
      for (const text of [...allTexts(PRIVACY_POLICY), ...allTexts(TERMS_OF_SERVICE)]) {
        if (/support (?:chat|assistant)/i.test(text)) expect(text, text.slice(0, 60)).not.toMatch(/unretained|not retained/i);
      }
    });

    it("names the EU redress routes, the terrorist-content contact point, the contract language and how the contract ends", () => {
      const reporting = texts(section(TERMS_OF_SERVICE, "10"));
      expect(reporting.some((text) => text.startsWith("Statement of reasons.") && text.includes(
        "through our complaints route below, through an out-of-court dispute settlement body certified under the EU Digital Services Act, or in court."
      ))).toBe(true);
      const outOfCourt = reporting.find((text) => text.startsWith("Out-of-court dispute settlement."));
      expect(outOfCourt).toContain("Article 21 of the EU Digital Services Act (Regulation (EU) 2022/2065)");
      expect(outOfCourt).toContain("digital-strategy.ec.europa.eu/en/policies/dsa-out-court-dispute-settlement");
      const terrorist = reporting.find((text) => text.startsWith("Terrorist content."));
      expect(terrorist).toContain("Regulation (EU) 2021/784");
      expect(terrorist).toContain("within one hour");
      expect(texts(section(TERMS_OF_SERVICE, "11"))[0]).toContain("Closing your account ends these Terms.");
      expect(texts(section(TERMS_OF_SERVICE, "19")).find((text) => text.startsWith("Language."))).toContain(
        "The contract is in the language you signed up in"
      );
    });

    it("keeps Tennessee and Mississippi out: section 2 lists the United States without them, and Annex A.2 says so first", () => {
      expect(texts(section(TERMS_OF_SERVICE, "02"))[0]).toContain("Moldova, the United States (except Tennessee and Mississippi), Canada,");
      expect(texts(section(TERMS_OF_SERVICE, "A.2"))[0]).toBe("Tennessee. We do not offer Dialectical Engine to people who live in Tennessee.");
      expect(texts(section(TERMS_OF_SERVICE, "A.2"))[1]).toBe("Mississippi. We do not offer Dialectical Engine to people who live in Mississippi.");
    });

    it("lists the countries served in plain prose, and names none it does not serve (owner's ruling of 9 October 2026)", () => {
      expect(texts(section(TERMS_OF_SERVICE, "02"))[0]).toBe(
        "We offer Dialectical Engine to people who live in the European Union (27 countries), Norway, Iceland,"
          + " Moldova, the United States (except Tennessee and Mississippi), Canada,"
          + " Australia, New Zealand, Singapore, Japan and South Korea. We do not offer it elsewhere."
          + " If you live outside those countries you may be able to reach the site, but we do not direct the service to you,"
          + " we do not accept payment from you, and these Terms and our Privacy Policy are not adapted to the law of your"
          + " country. Annex A sets out what applies in each region we serve."
      );
      for (const document of [TERMS_OF_SERVICE, PRIVACY_POLICY]) {
        const all = [...document.sections.map((entry) => entry.title), ...allTexts(document)].join("\n");
        expect(all).not.toMatch(/\bUK\b|Ukrain|Israel|Taiwan|Switzerland|Swiss|Liechtenstein|Thailand|Philippines|only if listed|Reserved/u);
      }
      // The United Kingdom is not served (owner's ruling of 9 October 2026), but since the owner's answer of
      // 10 October 2026 the service is hosted there (OVHcloud, London). The Terms never name it; the Privacy
      // Policy names it only where it says where data is held or goes (since 12 October 2026 also in the summary,
      // section 5 and Annex B.4, all naming London). Annex B.6 names it once, in Japan's part, among the countries the
      // AI providers and hosts are in (Taiwan's part, which named it too, left on 12 November 2026).
      expect(allTexts(TERMS_OF_SERVICE).filter((text) => text.includes("United Kingdom"))).toEqual([]);
      const ukMentions = allTexts(PRIVACY_POLICY).filter((text) => text.includes("United Kingdom"));
      expect(ukMentions.length).toBeGreaterThan(0);
      for (const text of ukMentions) expect(text).toMatch(/OVHcloud|London|EU countries, the United Kingdom|other EU countries, the United Kingdom|located in the United States, EU countries and the United Kingdom/u);
    });

    it("says the support chat sends text to a model too, right after the debate paragraph", () => {
      const content = texts(section(TERMS_OF_SERVICE, "08"));
      expect(content[2]!.startsWith("How your content reaches AI providers. To run a debate")).toBe(true);
      const support = content[3]!;
      expect(support.startsWith("What the support chat sends. The support assistant is also an AI model.")).toBe(true);
      expect(support).toContain("we send your message to one of the AI providers in our Provider Register, so that its AI model can answer");
      // TEXT-SF-S03-p4 (V-118, S05-L12): no case summary any more. We save the conversation for 12 months, the AI provider may keep it.
      expect(support).toContain("We save the conversation, encrypted, for 12 months so our team can read it if you need help (see our Privacy Policy), and that provider may keep what you write for the period stated in our AI Provider Register (below).");
      expect(support).not.toMatch(/summary|a case opens/i);
      expect(support).toContain("the model receives anything else you type in the chat");
    });

    it("opens section 12 with the free plan and the three paid plans, no drafting note", () => {
      expect(texts(section(TERMS_OF_SERVICE, "12"))[0]).toBe(
        "Dialectical Engine offers a free plan. Three paid plans, Plus, Pro and Max, are available; each unlocks the full model roster and lets you set the debate gauges yourself."
      );
      expect(allTexts(TERMS_OF_SERVICE).some((text) => text.includes("we refund the share of that period's price you have not used, measured by the plan's credit, however many days have passed"))).toBe(true);
    });

    it("carries section 12's bold lead-ins as leads, each the start of its paragraph's text", () => {
      const leads = section(TERMS_OF_SERVICE, "12").blocks.flatMap((block) => (block.kind === "p" && block.lead !== undefined ? [block.lead] : []));
      expect(leads).toEqual(expect.arrayContaining(["Cancelling.", "Delivery.", "Statutory rights first."]));
      const delivery = section(TERMS_OF_SERVICE, "12").blocks.find((block) => block.kind === "p" && block.lead === "Delivery.");
      expect(delivery).toEqual({ kind: "p", lead: "Delivery.", text: expect.stringMatching(/^Delivery\. Dialectical Engine is an online service/u) });
      // The free-plan paragraph opens with no bold run, so it carries no lead key at all.
      expect(Object.keys(section(TERMS_OF_SERVICE, "12").blocks[0]!)).toEqual(["kind", "text"]);
    });

    it("gives everyone the 14-day withdrawal in section 13, refunded by the plan's credit not used (owner's decision of 16 November 2026)", () => {
      // One rule for everyone, the EU included: the refund is the price paid times the share of the plan's credit
      // not used. Days elapsed do not count: nothing used gives the full price back.
      expect(texts(section(TERMS_OF_SERVICE, "13"))).toEqual([
        "Wherever you live, you may withdraw from a paid subscription within 14 days of subscribing, without giving a reason."
          + " Once signed in, open Settings → Subscription, press “Withdraw from contract here” and then “Confirm withdrawal”."
          + " You can also send the model form attached to your confirmation email, or any clear statement that you withdraw,"
          + " to support@dezbatere.ro. The Withdraw from contract page at dezbatere.ro/withdraw explains both ways."
          + " A withdrawal sent before the 14 days end is in time, and we confirm receipt on a durable medium.",
        "If you asked us to start the service immediately — by ticking the box at checkout — and then withdraw,"
          + " you pay only for the share of the plan's credit you have used by then, however many days have passed,"
          + " and we refund the rest of the price: if you have used 30% of the credit, we refund 70% of the price;"
          + " if you have used none of it, we refund the full price."
          + " You do not lose the right of withdrawal by using the service during the 14 days.",
        "Annex A states any further withdrawal or cooling-off right that the law of your region gives you."
          + " Statutory rights in your country always come first."
      ]);
      // The earlier text kept the right for the EU and the EEA and charged the days share, pro rata.
      const withdrawal = texts(section(TERMS_OF_SERVICE, "13")).join("\n");
      expect(withdrawal).not.toMatch(/pro[ -]rata|If you live in the EU or the EEA|If you live elsewhere|up to the day you withdraw|our refund policy otherwise/iu);
      // Section 12 measures a cancellation refund the same way, so it no longer chooses between two refunds.
      const refunds = texts(section(TERMS_OF_SERVICE, "12")).find((text) => text.startsWith("Statutory rights first."));
      expect(refunds).toContain("Ask at support@dezbatere.ro; once we refund, the plan ends. A withdrawal under section 13 is refunded by the same measure. Usage limits on every plan");
      const all = allTexts(TERMS_OF_SERVICE).join("\n");
      expect(all).not.toContain("whichever refund is larger");
      expect(all).not.toContain("measured by the plan's usage");
    });

    it("lets no part of Annex A take the 14-day withdrawal away (owner's decision of 16 November 2026)", () => {
      const all = allTexts(TERMS_OF_SERVICE).join("\n");
      for (const retired of ["No cooling-off right applies", "no statutory cooling-off", "no general cooling-off", "within 7 days"]) {
        expect(all, retired).not.toContain(retired);
      }
      const applies = "the 14-day withdrawal right in section 13 applies to the paid plan";
      // A.4, Australia and New Zealand.
      expect(texts(section(TERMS_OF_SERVICE, "A.4"))[0]).toContain(
        "The 14-day withdrawal right in section 13 applies to the paid plan; refund requests are handled at support@dezbatere.ro."
      );
      // A.5, Moldova, already named the right.
      expect(texts(section(TERMS_OF_SERVICE, "A.5"))[0]).toContain("including the 14-day withdrawal right in section 13");
      // A.6, Asia-Pacific: one paragraph, a part for each country.
      const asiaPacific = texts(section(TERMS_OF_SERVICE, "A.6"));
      expect(asiaPacific).toHaveLength(1);
      const [singapore, japan, southKorea, ...rest] = asiaPacific[0]!.split(/ (?=Japan: |South Korea: )/u);
      expect(rest).toEqual([]);
      expect(singapore!.startsWith("Singapore: ")).toBe(true);
      expect(singapore).toContain(`${applies}, and refund requests are handled at support@dezbatere.ro.`);
      expect(japan!.startsWith("Japan: ")).toBe(true);
      expect(japan).toContain(`${applies}, and refund requests are handled at support@dezbatere.ro;`);
      expect(southKorea!.startsWith("South Korea: ")).toBe(true);
      expect(southKorea).toContain(
        "you may withdraw from a paid plan within 14 days of subscribing, as section 13 says, and the E-Commerce Act's withdrawal rules also apply;"
      );
    });

    it("decodes the HTML-entity bracket of a placeholder verbatim", () => {
      expect(inlineText("&#91;x\\]")).toBe("[x]");
    });

    it("carries the credit example in section 13 and no 7-day window in Annex A.6, in every locale's draft (owner's decision of 16 November 2026)", () => {
      // No translated wording is read, only figures: the rule in force gives the example "30 % used, 70 % back", which
      // the text it replaced had in no language, and that text gave South Korea 7 days where every country now has 14.
      // Every draft writes these figures in Western digits (the Arabic, Hebrew, Hindi, Japanese, Korean and Chinese
      // ones too), and a figure is read as a whole number, so the sign after it (%, a space of any kind, 日, 일) and a
      // longer number that holds its digits (17, 2030) play no part. The paragraphs are not counted: a language that
      // lags the English text keeps its own structure until the release check ("English first",
      // legal-documents-locale-complete).
      const locales = readdirSync(resolve(process.cwd(), "apps/ui/legal")).filter((name) => /^[a-z]{2}$/.test(name));
      expect(locales).toHaveLength(35);
      const wholeNumbers = (text: string): string[] => text.match(/\d+/gu) ?? [];
      for (const locale of locales) {
        const draft = readFileSync(resolve(process.cwd(), "apps/ui/legal", locale, "terms-of-service.md"), "utf8");
        const withdrawal = /^## 13\.[^\n]*\n([\s\S]*?)^## 14\./mu.exec(draft)?.[1] ?? "";
        for (const figure of ["14", "30", "70"]) {
          expect(wholeNumbers(withdrawal), `${locale}: section 13 names ${figure}`).toContain(figure);
        }
        // Annex A.6 alone: up to the next heading, or to the end of the draft.
        const asiaPacific = /^### A\.6[^\n]*\n([\s\S]*?)(?=^#{2,3} |(?![\s\S]))/mu.exec(draft)?.[1] ?? "";
        expect(
          wholeNumbers(asiaPacific).filter((figure) => figure === "14"),
          `${locale}: A.6 names the 14 days for Singapore, Japan and South Korea`
        ).toHaveLength(3);
        expect(wholeNumbers(asiaPacific), `${locale}: A.6 keeps a 7-day window`).not.toContain("7");
      }
    });

    it("carries no bracketed drafting note in any locale's current draft", () => {
      // Locale folders only: the sealed files under archive/ keep the notes they were published with.
      const locales = readdirSync(resolve(process.cwd(), "apps/ui/legal")).filter((name) => /^[a-z]{2}$/.test(name));
      expect(locales).toContain("en");
      for (const locale of locales) {
        const draft = readFileSync(resolve(process.cwd(), "apps/ui/legal", locale, "terms-of-service.md"), "utf8");
        for (const mark of ["&#91;", "&#93;", "\\["]) expect(draft.includes(mark), `${locale}: ${mark}`).toBe(false);
      }
    });

    it("leaves no markdown syntax in any string a reader sees", () => {
      const leaks = allTexts(TERMS_OF_SERVICE).filter((text) => MARKDOWN_RESIDUE.test(text));
      expect(leaks).toEqual([]);
      expect(TERMS_SECTIONS.map((entry) => entry.title).filter((title) => MARKDOWN_RESIDUE.test(title))).toEqual([]);
    });

    it("offers ten jump pills that each resolve to exactly one section", () => {
      expect(TERMS_JUMP.map((jump) => jump.label)).toEqual([
        "WHO WE ARE",
        "ACCEPTING",
        "WHAT IT IS",
        "YOUR ACCOUNT",
        "ACCEPTABLE USE",
        "YOUR CONTENT",
        "PUBLISHING",
        "REPORTING",
        "LIABILITY",
        "GOVERNING LAW"
      ]);
      expect(TERMS_JUMP.map((jump) => jump.target)).toEqual([
        "terms-section-01",
        "terms-section-03",
        "terms-section-05",
        "terms-section-06",
        "terms-section-07",
        "terms-section-08",
        "terms-section-09",
        "terms-section-10",
        "terms-section-15",
        "terms-section-18"
      ]);
      for (const jump of TERMS_JUMP) {
        const matches = TERMS_SECTIONS.filter((entry) => `terms-section-${entry.no}` === jump.target);
        expect(matches, `${jump.label} → ${jump.target}`).toHaveLength(1);
      }
    });
  });

  describe("Privacy Policy", () => {
    it("carries the modal chrome derived from the draft's version line", () => {
      expect(PRIVACY_POLICY.key).toBe("privacy");
      expect(PRIVACY_POLICY.eyebrow).toBe(`PRIVACY POLICY · v1.0 · EFFECTIVE ${legalEffectiveDay("PRIVACY").toUpperCase()}`);
      expect(PRIVACY_POLICY.title).toBe("What we store, and why");
      expect(PRIVACY_POLICY.lede).toBe(
        "Your rights and our obligations under the GDPR (EU) 2016/679, in plain language. Fourteen sections and Annex B — scroll to the end."
      );
      expect(PRIVACY_POLICY.endMarker).toBe("END OF POLICY · GDPR (EU) 2016/679 · v1.0");
      expect(PRIVACY_POLICY.contact).toBe("privacy@dezbatere.ro");
      expect(PRIVACY_POLICY.bodyLabel).toBe("Privacy Policy text");
      expect(PRIVACY_POLICY.sectionIdPrefix).toBe("policy-section-");
      expect(PRIVACY_POLICY.titleId).toBe("policy-modal-title");
      expect(PRIVACY_POLICY.gateHintId).toBe("policy-modal-gate-hint");
      expect(PRIVACY_POLICY.jumps).toBe(POLICY_JUMP);
      expect(PRIVACY_POLICY.sections).toBe(POLICY_SECTIONS);
    });

    it("numbers the summary 00, the fourteen sections 01–14, the annex B and its parts B.1–B.6", () => {
      expect(POLICY_SECTIONS.map((entry) => entry.no)).toEqual([
        "00",
        ...twoDigit(14),
        "B",
        ...Array.from({ length: 6 }, (_, index) => `B.${index + 1}`)
      ]);
      const titles = POLICY_SECTIONS.map((entry) => entry.title);
      expect(titles[0]).toBe("In short");
      expect(titles[1]).toBe("Who is responsible for your data");
      expect(titles[14]).toBe("Changes to this policy");
      expect(titles[15]).toBe("Annex B — Regional privacy terms");
      expect(titles[16]).toBe("European Union and European Economic Area");
      expect(titles[20]).toBe("Moldova");
      expect(titles[21]).toBe("Asia-Pacific");
      expect(titles).not.toContain("Switzerland");
      expect(texts(section(PRIVACY_POLICY, "00"))[0]!.startsWith("We collect what an account needs")).toBe(true);
    });

    // V, 2026-10-28: the "Refused questions we keep" row went with the keeping, leaving thirteen; R22 item 15
    // (2026-10-29) adds "Page settings and visits" after "Debate content": fourteen. Privacy 3.12 (plan Task 83c) adds
    // "Questions not started yet" after "Page settings and visits": sixteen. The moderation notices make seventeen, and
    // the requests for help getting back into an account, after the security audit trail, eighteen.
    it("turns the collection table into twenty-five rows joined with em dashes", () => {
      const collect = section(PRIVACY_POLICY, "02");
      expect(collect.blocks.map((block) => block.kind)).toEqual(["p", "list", "p", "p", "p"]);
      const table = collect.blocks[1]!;
      if (table.kind !== "list") throw new Error("unreachable");
      // 0157: the moderation notices row. Privacy 1.5: the reports by email row. Then the row on emails when a debate
      // finishes, after it, the row on debates we could not continue, after that one, and the row on AI calls and the
      // allowance, after that. The row on emails about a private copy follows the row on emails when a debate finishes.
      // The row on requests to make a debate public follows the one on the end-of-debate check.
      expect(table.items).toHaveLength(25);
      expect(table.items.some((item) => item.startsWith("Emails when a debate finishes — When a debate or a dig waits for the AIs, or stops on our side, and you tick"))).toBe(true);
      expect(table.items.some((item) => item.startsWith("Debates we could not continue — When a debate or a dig of yours stops on our side and cannot be continued"))).toBe(true);
      expect(table.items.some((item) => item.startsWith("AI calls and your allowance — For each AI call and each web search made for a debate or dig of yours"))).toBe(true);
      expect(table.items.some((item) => item.startsWith("Reports by email — When you tick \"Email me the report as a PDF when it's ready\", we keep which report you asked for"))).toBe(true);
      expect(table.items[6]!.startsWith("Requests for help getting back into your account — If you lose your passkey or authenticator app")).toBe(true);
      expect(table.items[10]!.startsWith("Questions not started yet — When you press Next, agree that the AIs may read your question")).toBe(true);
      expect(table.items.some((item) => item.startsWith("Moderation notices — "))).toBe(true);
      expect(table.items.some((item) => /refused questions/i.test(item))).toBe(false);
      expect(table.items[9]!.startsWith("Page settings and visits — The reading level you choose on the debate pages;")).toBe(true);
      expect(table.items[0]!.startsWith("Account — Email address and recovery email address")).toBe(true);
      expect(table.items[0]!.endsWith("— You, at registration and in Settings; Google, if you sign in with it")).toBe(true);
    });

    it("reduces links and autolinks to their visible text", () => {
      const rights = texts(section(PRIVACY_POLICY, "10")).join("\n");
      expect(rights).toContain("anspdcp@dataprotection.ro");
      expect(rights).not.toContain("<anspdcp");
      // The policy's one markdown link was in Switzerland's part, which left on 14 November 2026; none may leak.
      expect(allTexts(PRIVACY_POLICY).join("\n")).not.toContain("](https://");
    });

    it("leaves no markdown syntax in any string a reader sees", () => {
      const leaks = allTexts(PRIVACY_POLICY).filter((text) => MARKDOWN_RESIDUE.test(text));
      expect(leaks).toEqual([]);
      expect(POLICY_SECTIONS.map((entry) => entry.title).filter((title) => MARKDOWN_RESIDUE.test(title))).toEqual([]);
    });

    it("offers eight jump pills that each resolve to exactly one section", () => {
      expect(POLICY_JUMP).toEqual([
        { label: "CONTROLLER", target: "policy-section-01" },
        { label: "WHAT WE COLLECT", target: "policy-section-02" },
        { label: "LAWFUL BASIS", target: "policy-section-04" },
        { label: "MODELS & TRANSFERS", target: "policy-section-05" },
        { label: "PUBLISHING", target: "policy-section-06" },
        { label: "RETENTION", target: "policy-section-07" },
        { label: "YOUR GDPR RIGHTS", target: "policy-section-10" },
        { label: "COOKIES", target: "policy-section-13" }
      ]);
      for (const jump of POLICY_JUMP) {
        const matches = POLICY_SECTIONS.filter((entry) => `policy-section-${entry.no}` === jump.target);
        expect(matches, `${jump.label} → ${jump.target}`).toHaveLength(1);
      }
    });
  });

  it("cycles every section accent through the six design tokens, in order", () => {
    for (const document of [TERMS_OF_SERVICE, PRIVACY_POLICY]) {
      document.sections.forEach((entry: LegalSection, index: number) => {
        expect(entry.accent, `${document.key} ${entry.no}`).toBe(ACCENT_CYCLE[index % ACCENT_CYCLE.length]);
      });
    }
  });

  it("gives the two modals distinct DOM ids and id prefixes", () => {
    expect(TERMS_OF_SERVICE.titleId).not.toBe(PRIVACY_POLICY.titleId);
    expect(TERMS_OF_SERVICE.gateHintId).not.toBe(PRIVACY_POLICY.gateHintId);
    expect(TERMS_OF_SERVICE.sectionIdPrefix).not.toBe(PRIVACY_POLICY.sectionIdPrefix);
  });
});
