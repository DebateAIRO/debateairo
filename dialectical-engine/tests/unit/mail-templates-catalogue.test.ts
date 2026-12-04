import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAIL_LOCALES, MAIL_TEMPLATES, RESERVED_MAIL_PARAMS, type MailParamCondition, type MailSentence, type MailTemplateDefinition
} from "@debateai/mail-templates";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { assertLocalizedCatalog, assertTranslationSample } from "../support/mailCatalogueContract.js";
import { MAIL_KEYS_AWAITING_TRANSLATION, MAIL_KEYS_TRANSLATED_AHEAD } from "../support/mailKeysAwaitingTranslation.js";

const MESSAGES = resolve("packages/mail-templates/messages");
const read = (path: string): Record<string, string> =>
  JSON.parse(readFileSync(join(MESSAGES, path), "utf8")) as Record<string, string>;
/** Every param a sentence names: `{name}`, and the url behind worded link text, `[words]({name})`. */
const placeholders = (value: string): string[] =>
  [...value.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((match) => match[1]!);
/** The params a sentence shows behind words, `[words]({name})`: each must be a url param. */
const wordedLinks = (value: string): string[] =>
  [...value.matchAll(/\[[^\]\n]+\]\(\{([A-Za-z][A-Za-z0-9_]*)\}\)/g)].map((match) => match[1]!);

/** A param test on the way to a sentence, and which side of it the sentence is on. */
type Guard = Readonly<{ ifParam: string; test: MailParamCondition["test"]; holds: boolean }>;
/** One catalogue key a mail may show, with the tests that must turn out as `guards` say for it to be shown. */
type Leaf = Readonly<{ key: string; guards: readonly Guard[]; attachment: "attached" | "missing" | null }>;
/** One param condition met on the walk; `missingSide` is true when it chooses why an attachment is not there. */
type Condition = Readonly<{ ifParam: string; test: MailParamCondition["test"]; missingSide: boolean }>;
type Walk = { leaves: Leaf[]; conditions: Condition[]; /** A branch that shows nothing at all. */ empty: boolean };

/** Every sentence a condition may show, following a nested condition on either side. */
function walkCondition(condition: MailParamCondition, guards: readonly Guard[], attachment: Leaf["attachment"], into: Walk): void {
  into.conditions.push({ ifParam: condition.ifParam, test: condition.test, missingSide: attachment === "missing" });
  for (const [side, holds] of [[condition.then, true], [condition.otherwise, false]] as const) {
    const inner = [...guards, { ifParam: condition.ifParam, test: condition.test, holds }];
    if (side === null) into.empty = true;
    else if (typeof side === "string") into.leaves.push({ key: side, guards: inner, attachment });
    else walkCondition(side, inner, attachment, into);
  }
}

/** Every sentence a `MailSentence` may show: a key, both sides of an attachment, and every side of a condition. */
function walkSentence(sentence: MailSentence, into: Walk): void {
  if (typeof sentence === "string") {
    into.leaves.push({ key: sentence, guards: [], attachment: null });
  } else if ("ifAttached" in sentence) {
    if (sentence.attached === null) into.empty = true;
    else into.leaves.push({ key: sentence.attached, guards: [], attachment: "attached" });
    if (sentence.missing === null) into.empty = true;
    else if (typeof sentence.missing === "string") into.leaves.push({ key: sentence.missing, guards: [], attachment: "missing" });
    else walkCondition(sentence.missing, [], "missing", into);
  } else {
    walkCondition(sentence, [], null, into);
  }
}

const walkOf = (sentence: MailSentence): Walk => {
  const walk: Walk = { leaves: [], conditions: [], empty: false };
  walkSentence(sentence, walk);
  return walk;
};

/** A param a block of the mail shows by itself, not through a sentence: a button's or link's url, a code, a block. */
type Shown = Readonly<{ param: string; kind: "url" | "text" | "block"; where: string }>;
/** Where a mail's sentences sit: the subject, the headline, the preheader, and each block's sentences and labels. */
type Place = Readonly<{ where: string; walk: Walk }>;

/** The template's every sentence and every param it shows by itself, wherever it sits in the mail. */
function partsOf(template: MailTemplateDefinition): Readonly<{ places: Place[]; shown: Shown[] }> {
  const places: Place[] = [{ where: "subject", walk: walkOf(template.subject) }];
  if (template.headline !== undefined) places.push({ where: "headline", walk: walkOf(template.headline) });
  if (template.preheader !== undefined) places.push({ where: "preheader", walk: walkOf(template.preheader) });
  const shown: Shown[] = [];
  template.paragraphs.forEach((paragraph, index) => {
    const where = `paragraph ${index}`;
    if (typeof paragraph === "string" || "ifAttached" in paragraph || "ifParam" in paragraph) places.push({ where, walk: walkOf(paragraph) });
    else if ("block" in paragraph) shown.push({ param: paragraph.block, kind: "block", where });
    else if ("button" in paragraph) {
      shown.push({ param: paragraph.button, kind: "url", where });
      places.push({ where: `${where} button label`, walk: walkOf(paragraph.label) });
    } else if ("link" in paragraph) {
      shown.push({ param: paragraph.link, kind: "url", where });
      places.push({ where: `${where} link label`, walk: walkOf(paragraph.label) });
    } else if ("code" in paragraph) shown.push({ param: paragraph.code, kind: "text", where });
    else if ("small" in paragraph) places.push({ where, walk: walkOf(paragraph.small) });
    else if ("sign" in paragraph) places.push({ where, walk: walkOf(paragraph.sign) });
    else if ("aside" in paragraph) {
      places.push({ where: `${where} aside title`, walk: walkOf(paragraph.aside) });
      places.push({ where: `${where} aside body`, walk: walkOf(paragraph.body) });
    } else {
      paragraph.facts.forEach((row, at) => {
        places.push({ where: `${where} row ${at} label`, walk: walkOf(row.label) });
        places.push({ where: `${where} row ${at} value`, walk: walkOf(row.value) });
      });
    }
  });
  return { places, shown };
}

describe("P17 mail catalogues", () => {
  it("names exactly the interface's 35 locales, one directory each", () => {
    expect([...MAIL_LOCALES].sort()).toEqual(LOCALES.map(({ code }) => code).sort());
    const directories = readdirSync(MESSAGES, { withFileTypes: true })
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    expect(directories).toEqual([...MAIL_LOCALES].sort());
  });

  it("keeps every locale's mail.json in key and placeholder parity with English", () => {
    const english = read("en/mail.json");
    const catalogs = new Map<string, Record<string, string>>();
    for (const locale of MAIL_LOCALES) {
      const localized = read(`${locale}/mail.json`);
      assertLocalizedCatalog({ english, localized, locale, namespace: "mail" });
      catalogs.set(locale, localized);
    }
    assertTranslationSample({ catalogs, english, namespace: "mail" });
  });

  it("uses in each template only the params it declares, and declares none it never uses", () => {
    const english = { ...read("en/mail.json"), ...read("en/owner.json") };
    const reserved = new Set<string>(RESERVED_MAIL_PARAMS);
    for (const [id, template] of Object.entries(MAIL_TEMPLATES)) {
      const declared: Record<string, string> = { ...template.params, ...(template.optional ?? {}) };
      // Every sentence the mail may show counts, wherever it sits (subject, headline, preheader, a block, a button's
      // label, a row of facts): both sides of an attachment and every side of a condition, nested ones too.
      const { places, shown } = partsOf(template);
      const used = new Set<string>();
      for (const part of shown) {
        used.add(part.param);
        // A button or a link needs an address, a code is a short text, and preformatted lines are a block param.
        expect(declared[part.param], `${id} ${part.where} shows ${part.param}`).toBe(part.kind);
      }
      for (const { where, walk } of places) {
        for (const condition of walk.conditions) used.add(condition.ifParam);
        for (const { key } of walk.leaves) {
          expect(english[key], `${id} ${where}: ${key}`).toBeDefined();
          for (const name of placeholders(english[key]!)) {
            used.add(name);
            // A flag only chooses a sentence; no sentence prints it.
            expect(declared[name], `${id} ${key} prints {${name}}`).not.toBe("flag");
          }
          // Only an address can stand behind words.
          for (const name of wordedLinks(english[key]!)) expect(declared[name], `${id} ${key} links [..]({${name}})`).toBe("url");
        }
      }
      for (const name of used) {
        expect(Object.hasOwn(declared, name) || reserved.has(name), `${id} uses {${name}}`).toBe(true);
      }
      for (const name of Object.keys(declared)) expect(used.has(name), `${id} declares ${name}`).toBe(true);
      for (const { where, walk } of places) {
        // Both sides of an attachment need the same params, so a mail reads whole whichever one the attachments pick.
        const attached = walk.leaves.filter((leaf) => leaf.attachment === "attached");
        const missing = walk.leaves.filter((leaf) => leaf.attachment === "missing");
        for (const one of attached) {
          for (const other of missing) {
            expect(placeholders(english[one.key]!).filter((name) => !reserved.has(name)).sort(), `${id} ${where} ${one.key}`)
              .toEqual(placeholders(english[other.key]!).filter((name) => !reserved.has(name)).sort());
          }
        }
      }
    }
  });

  it("the walk above sees every kind of block, a nested condition on either side, and an empty side", () => {
    // A guard on the walker itself: a template shape it skipped would let a param go unchecked.
    const { places, shown } = partsOf(MAIL_TEMPLATES.M5A);
    expect(shown).toEqual([{ param: "cardPageUrl", kind: "url", where: "paragraph 3" }]);
    const keys = places.flatMap(({ walk }) => walk.leaves.map((leaf) => leaf.key));
    // The `then` side of M5's first sentence is a condition of its own, and the button's label is one too.
    expect(keys).toEqual(expect.arrayContaining([
      "mail.M5.subject", "mail.M5.preheader", "mail.M5.notTakenNoRetryAmount", "mail.M5.notTakenNoRetry", "mail.M5.notTakenAmount",
      "mail.M5.notTaken", "mail.M5.bankRefused", "mail.M5.addCardButton", "mail.M5.otherCardButton"
    ]));
    const amount = places.flatMap(({ walk }) => walk.leaves).find((leaf) => leaf.key === "mail.M5.notTakenNoRetryAmount")!;
    expect(amount.guards).toEqual([
      { ifParam: "endDate", test: "present", holds: true }, { ifParam: "totalAmount", test: "present", holds: true }
    ]);
    const report = partsOf(MAIL_TEMPLATES.REPORT_READY).places;
    expect(report.some(({ walk }) => walk.empty && walk.leaves.some((leaf) => leaf.attachment === "missing"))).toBe(true);
    const kinds = new Set(Object.values(MAIL_TEMPLATES).flatMap((template) => template.paragraphs.map((paragraph) =>
      typeof paragraph === "string" ? "sentence" : Object.keys(paragraph).find((name) =>
        ["block", "button", "link", "code", "small", "sign", "aside", "facts", "ifAttached", "ifParam"].includes(name)) ?? "unknown")));
    expect([...kinds].sort()).toEqual(["aside", "block", "button", "code", "facts", "ifAttached", "ifParam", "sentence", "sign", "small"]);
  });

  it("reads an optional param only where it is present, and tests each param as its kind allows", () => {
    // The owner templates too: O2 has param conditions of its own (P2-I5's notRequested flag).
    const english = { ...read("en/mail.json"), ...read("en/owner.json") };
    for (const [id, template] of Object.entries(MAIL_TEMPLATES)) {
      const optional = new Set(Object.keys(template.optional ?? {}));
      const declared: Record<string, string> = { ...template.params, ...(template.optional ?? {}) };
      for (const name of optional) expect(Object.hasOwn(template.params, name), `${id} ${name} twice`).toBe(false);
      const { places, shown } = partsOf(template);
      // A button or link on an optional address is left out with it; a code or a block has no such way out.
      for (const part of shown) {
        if (part.kind !== "url") expect(optional.has(part.param), `${id} ${part.where} needs ${part.param}`).toBe(false);
      }
      for (const { where, walk } of places) {
        // A subject always says something, and never what a caller may leave out.
        if (where === "subject") {
          expect(walk.empty, `${id} subject may choose nothing`).toBe(false);
          for (const { key } of walk.leaves) {
            for (const name of placeholders(english[key] ?? "")) expect(optional.has(name), `${id} subject ${key} reads optional {${name}}`).toBe(false);
          }
        }
        for (const leaf of walk.leaves) {
          for (const name of placeholders(english[leaf.key]!).filter((candidate) => optional.has(candidate))) {
            // Only a sentence on the side of a test that holds only when that very param is present may read an
            // optional param: a `present` test, or a `nonzero` test (an amount left out is never nonzero). The test
            // may sit anywhere on the way to the sentence, as in a nested condition.
            const guarded = leaf.guards.some((guard) => guard.holds && guard.ifParam === name
              && (guard.test === "present" || guard.test === "nonzero"));
            expect(guarded, `${id} ${where} ${leaf.key} reads {${name}}`).toBe(true);
          }
        }
        for (const condition of walk.conditions) {
          // Why an attachment is missing is told by flags alone.
          if (condition.missingSide) {
            expect(condition.test === "true" && declared[condition.ifParam] === "flag", `${id} ${where}: ${condition.ifParam}`).toBe(true);
          }
          const kind = declared[condition.ifParam];
          const fits = condition.test === "present" ? optional.has(condition.ifParam)
            : condition.test === "true" ? kind === "flag" : kind === "amount";
          expect(fits, `${id} ${where}: ${condition.test} on ${condition.ifParam} (${String(kind)})`).toBe(true);
        }
      }
    }
  });

  it("keeps every mail sentence awaiting translation as the English sentence in all 35 catalogues", () => {
    // Rewritten sentences are English everywhere until they are translated before a release. A catalogue that
    // translates one, or a key renamed or removed, fails here, so tests/support/mailKeysAwaitingTranslation.ts is
    // never stale.
    const english = read("en/mail.json");
    const awaiting = [...MAIL_KEYS_AWAITING_TRANSLATION];
    // The list names the templated mails' sentences (mail.*) and the account, password-reset and recovery mails'
    // (auth.*), and nothing else.
    expect(awaiting.filter((key) => !key.startsWith("mail.") && !key.startsWith("auth.")), "a key of another family").toEqual([]);
    // Every auth sentence was rewritten for the shared frame except the two the rewrite kept, which stay translated.
    const authKeys = Object.keys(english).filter((key) => key.startsWith("auth."));
    expect(authKeys.filter((key) => !MAIL_KEYS_AWAITING_TRANSLATION.has(key)).sort(), "the auth sentences already translated")
      .toEqual(["auth.acc.button", "auth.acc.email-change-confirm-v1.action"]);
    expect(awaiting.filter((key) => key.startsWith("auth.")), "the rewritten auth sentences: 193 auth keys less the two kept").toHaveLength(191);
    const differ: string[] = [];
    for (const locale of MAIL_LOCALES) {
      const catalogue = read(`${locale}/mail.json`);
      for (const key of awaiting) {
        if (english[key] === undefined) differ.push(`en:${key} missing`);
        // A language recorded as ahead holds its own sentence; every other one holds the English.
        else if ((MAIL_KEYS_TRANSLATED_AHEAD[key] ?? []).includes(locale) ? catalogue[key] === english[key] : catalogue[key] !== english[key]) differ.push(`${locale}:${key}`);
      }
    }
    expect(differ).toEqual([]);
    expect(MAIL_LOCALES).toHaveLength(35);
  });

  it("keeps the three order and invoice sentences exact in English and in parity in every locale", () => {
    const english = read("en/order.json");
    // D6a's englishOrderText says the same three sentences; tests/unit/mail-order-text.test.ts compares them.
    expect(english).toEqual({
      "order.planDescription": "Dialectical Engine {plan} monthly plan",
      "order.cardCheck": "Dialectical Engine card check",
      "invoice.line": "Dialectical Engine {plan} plan, {from} to {to}"
    });
    const catalogs = new Map<string, Record<string, string>>();
    for (const locale of MAIL_LOCALES) {
      const localized = read(`${locale}/order.json`);
      assertLocalizedCatalog({ english, localized, locale, namespace: "order" });
      // The product and plan names stay as they are in every language (contract §10).
      expect(localized["order.cardCheck"], `${locale} names Dialectical Engine`).toContain("Dialectical Engine");
      catalogs.set(locale, localized);
    }
    assertTranslationSample({ catalogs, english, namespace: "order" });
  });

  it("tracks the UI's parity rules: the copy is re-read whenever the original changes", () => {
    const original = readFileSync(resolve("apps/ui/lib/i18n/catalogContractAssertions.mjs"));
    expect(createHash("sha256").update(original).digest("hex"),
      "apps/ui/lib/i18n/catalogContractAssertions.mjs changed: update tests/support/mailCatalogueContract.ts to match, then this pin")
      .toBe("0dee2a311e3671b57167d46ba8f2ab882f2aff82ddf0774f3af243aad9ff654c");
  });

  it("the copied rules refuse a missing key and a lost placeholder", () => {
    const english = { "mail.x": "Hello {name}", "mail.y": "Bye" };
    expect(() => assertLocalizedCatalog({ english, localized: { "mail.x": "Salut {name}" }, locale: "ro", namespace: "mail" }))
      .toThrow(/keys/);
    expect(() => assertLocalizedCatalog({ english, localized: { "mail.x": "Salut", "mail.y": "Pa" }, locale: "ro", namespace: "mail" }))
      .toThrow(/placeholders/);
  });

  it("keeps no company-facts file of its own: no _company.json and no _merchant.json (ruling R3-4, one mirror)", () => {
    // The emails read P6a's SELLER_COMPANY; a JSON file beside the locale directories would be a second mirror.
    expect(readdirSync(MESSAGES).filter((name) => name.endsWith(".json"))).toEqual([]);
  });

  it("names the Free plan with the UI's word in every locale (B10a's newDebate.plan.current.FREE)", () => {
    for (const locale of MAIL_LOCALES) {
      const ui = JSON.parse(readFileSync(resolve("apps/ui/messages", locale, "newDebate.json"), "utf8")) as Record<string, string>;
      const shown = ui["newDebate.plan.current.FREE"];
      expect(shown, `${locale}: newDebate.plan.current.FREE`).toBeDefined();
      expect(shown, `${locale}: mail.plan.FREE`).toContain(read(`${locale}/mail.json`)["mail.plan.FREE"]);
    }
  });
});
