import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { currentDocument, documentVersionAtLeast, reacceptanceFloor } from "@debateai/legal-manifest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { TERMS_VERSIONS } from "../../apps/ui/lib/legal/pages.js";
import { PRIVACY_POLICY } from "../../apps/ui/lib/privacyPolicy.js";
import { TERMS_OF_SERVICE } from "../../apps/ui/lib/termsOfService.js";
import { RELEASE_LEGAL_LOCALES } from "../../apps/ui/scripts/generate-legal-data.mjs";
import { englishVersionAndDay, legalDayIso, legalDayText } from "../../apps/ui/scripts/legal-redate.mjs";
import { legalEffectiveDay, legalText, type LegalKind as ResetKind } from "../support/legalText.js";

/**
 * Launch started both legal texts at 1.0, in English, French and Romanian: the pre-launch drafts were never offered, so
 * neither text carried a change history and both re-acceptance floors are 1.0, which every acceptance of a draft written
 * before launch clears. The first change after launch was 1.1 of both documents (DeepInfra runs on its own servers every
 * model a debate is given through it). Since 24 November 2026 the release offers all 35 catalogue languages, each
 * translated from the English 1.1 texts and archived at 1.1 (the other 32 languages were first released at 1.1). The
 * Privacy Policy's 1.2 added help getting back into an account and what the AI checks of public text receive and decide,
 * and was released in all 35 languages. The Privacy Policy 1.3 and the Terms 1.2, written in English first, add upvotes on
 * public debates. The Privacy Policy 1.4 says, as NETOPIA confirmed in writing, that NETOPIA remembers the card for the
 * renewals and stores no full card details. The Privacy Policy 1.5 and the Terms 1.3 say that the model made by OpenAI
 * is served through NanoGPT, which passes the text to another company, and no longer that Amazon serves it. The Privacy
 * Policy 1.6 and the Terms 1.4 add the emailed 6-digit sign-in code, the change of AI providers without notice in advance,
 * page reading by the model served through NanoGPT, and no longer name X as a way to sign in. The Privacy Policy 1.7
 * says that the keyed hash of the browser's user-agent string checks that the steps of one sign-in or one confirmation
 * come from the same browser, and that a later change of that string does not sign anyone out. The Terms 1.5 and the
 * Privacy Policy 1.8 say what the checks before anything goes public refuse, details that could identify a private person
 * among them, how a paid debate is made public, and that the message telling a person of such a refusal is the statement
 * of reasons. Every
 * language's text says its current number and day in the eyebrow, end marker and version line, and every translation is
 * recorded as made from the current English text. Each document's number and day change for all
 * its languages together, the day with legal-redate.mjs; a released version keeps its own day. Each document carries its
 * change summaries, newest first, in each language's own words (the launch languages word for word); the floors stay 1.0,
 * so nobody who accepted an earlier version is asked again; the archive holds 1.0 (English, French, Romanian), 1.1 (all
 * 35), the Privacy Policy's 1.2 to 1.7 and the Terms' 1.2, 1.3 and 1.4 (all 35 each), and one copy of each current
 * text (35 each), which the release step made from the final texts; /terms/versions lists 1.5, in force, and 1.4, 1.3,
 * 1.2, 1.1 and 1.0, each linked to its archived English text.
 */

const root = process.cwd();
const KINDS = ["PRIVACY", "TERMS"] as const;
const CODES = LOCALES.map(({ code }) => code).sort();
const OFFERED: readonly string[] = RELEASE_LEGAL_LOCALES;
const TRANSLATED = CODES.filter((code) => code !== "en");
/** Each document's current version. */
const CURRENT: Readonly<Record<ResetKind, string>> = { PRIVACY: "1.8", TERMS: "1.5" };
const draft = (kind: ResetKind, code: string): string => legalText(kind, code);
const sha = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const section14 = (text: string): string[] =>
  text.split(/^## 14\./mu)[1]!.split(/^## /mu)[0]!.trim().split("\n\n");
const manifest = (): {
  reacceptance: Record<string, string | null>;
  documents: Record<string, Record<string, { version: string; sha256: string }>>;
  archive: Record<string, Record<string, Record<string, { version: string; path: string }>>>;
} => JSON.parse(readFileSync(resolve(root, "packages/legal-manifest/src/manifest.json"), "utf8"));
const translations = (): Record<string, Record<string, { version: string; sha256: string }>> =>
  JSON.parse(readFileSync(resolve(root, "apps/ui/legal/translated-from.json"), "utf8"));
/**
 * The launch languages' earlier texts the archive keeps, by kind, language and version: their hashes, which an archived
 * text keeps for good. The other 32 languages hold the Terms at 1.1 to 1.4 and the Privacy Policy at 1.1 to 1.7.
 */
const RELEASED: Readonly<Record<ResetKind, Readonly<Record<string, Readonly<Record<string, string>>>>>> = {
  PRIVACY: {
    en: { "1.0": "d02ca4bac99f4a3a84a0f6e00726717e67f9290f61739d15f4ebd2ef27137bcf", "1.1": "df5db9a4008f978be02b4245fad90e779178c8c2daf32136eb57ef5ccf287515", "1.2": "ff1a970f8705e03f43aeb4aeaa3e36a835fb5005a43f4911b2ca7d7ccfcc9f77", "1.3": "eca5495cf627889e9438682470431477b5901c36dde10bd2e2203cceefe03490", "1.4": "7ade03c4c8643702ab9f36c502fd12a4d517daea556278a272fcc5e92dacc513", "1.5": "418599bffb3e9de8eed7149a409b615a33941c1a54bb627fcf0c5c518b7c1375", "1.6": "ac8b95102d47e9d8f5ad1ab38979a845e50d6b0fc7c70036356ff6d73e1d8254", "1.7": "ab2a250a58ea08aa396251a35c79e2d5c436a5f8341bbc2839fb7a9cc2537442" },
    fr: { "1.0": "404cce26d246f87be9a1f567e6065771f636afe671e1b85a2da75ca6ff4ea9fd", "1.1": "2c639718616db98b874948e323503ddb1f5ff23e2cd1edf12f22fe42b9f741a0", "1.2": "3e45f14e7720e57bc1e656eb4cefe95eabf9238f41142fd922183df7e1d26cca", "1.3": "b9ae94aa278374c415019e44928c2cde58dd1592c7955928fe9e5b9c351ae551", "1.4": "e4f25e3a33e2ef0e1a8d8bdaa799036b7db92b8c3b40611bf07d97ca4aac823e", "1.5": "b679efd7d84e56cee56aa1ff8bcc210a0d01b0b7f9082e5c04ba1b3a196244c4", "1.6": "6b7fd80d4236b278ea8a0822edb13332fbae5892dba450d9f7b9d3e9bef9e29f", "1.7": "93c6e50c3fa35a510218b48f03e8064cd989ec9db01e7c0db31d99b9fd6e0df4" },
    ro: { "1.0": "4eb06805885d1e22aee7e26537c682d15eb3448c0c7a3781389a5aee44988497", "1.1": "e23b9600b4afff3ed81bba87c655cdcefd4f61f3f28bbbdd2a86d605e3ff6fe5", "1.2": "4ff71c09879dbc8591ecdf92f4f985e99749f9229ad1c6c24efbf758e5246b3a", "1.3": "9e2ea549315b6a2b071d5cdeec68b41d7a4197e64a7bc205b731a236dcb4f51d", "1.4": "9bb8c7f6a9a0d3933f2f2bb71ba7db1abc8827051fc01f027ffe64ae4f56b6c7", "1.5": "fdb4bd8a08a5785bcf654d2b7b7f8d34d2768c883bf8f76b1e722f05ce259b17", "1.6": "3b4bb164bbee74e8b5508ed7b2d2f6ee56903194547b5c777356807e7ec2eadd", "1.7": "35a050f9972ba76f4889be86ee1f595ca67f0d585964f5cb8cce19b3a24e8522" }
  },
  TERMS: {
    en: { "1.0": "737971b09f371ef4c0266610b58c563df067caf3a4ddf52ae55204aa689610d2", "1.1": "49412a20009903fb70679a9fe0451fa27dd92aa2643af4566cee6064575ee8c8", "1.2": "d63614a6fd2fd15bbd86a41054a452139b64459413a89f7f52f0b4787f0ea99a", "1.3": "aeb4e326ca8209167726c67407d50a3fe2e68e3851aa41062bd298dda5ed1aa2", "1.4": "fe707f209409e56808a902a726ff32ce2e8bcaeb27db7ad24514fc64e3200c47" },
    fr: { "1.0": "f0133b6afb710ddd0f7ef14f79c0f1a4315e4481d8c63ecc9394c03dcdb93120", "1.1": "bba229d43d001cce40f2853f4cd13cafa59472f39756d741fb7f4b00b47aa0f3", "1.2": "fd69111fa16508413d60a9ab498bad1c9f98c1ac8d90235613a9c35c332c1a3c", "1.3": "810f6ccfaeda19ec467cc76869e658882bccc7dc25f5c3e743c22b8889881fc1", "1.4": "65dc52cb834044dd781ba1be74366b97cad16d45682966613342803424246ace" },
    ro: { "1.0": "f5f5e9aae947daa2d85b6908e4fc96fa769bd642b4d0c557d5db3f99e3da8109", "1.1": "d76a33bb28fb28234e6ec172ce16b1c21bc10fe9033102ecd7aa1dd2eea19141", "1.2": "505d8e057c92099d60c02942ae1a61869acad57b169cfa7e1bf2449029bdd6e2", "1.3": "ab48a7d8f346361e0df24e311735b69d23cd7709fab092a0265df0168505c0c2", "1.4": "07af8b3f5eb4b64cf6b8cad2bf788647eb227501ecc0b90aebac122990f79f9c" }
  }
};
const archivedEnglish = (kind: ResetKind, version: string): string =>
  readFileSync(resolve(root, "apps/ui/legal/archive/en", `${RELEASED[kind].en![version]}.md`), "utf8");
/** How each change summary opens, by the version it introduced, in the languages that carry it. */
const REPLACED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "1.1": {
    en: "Version 1.1 replaced version 1.0: ",
    fr: "La version 1.1 a remplacé la version 1.0 : ",
    ro: "Versiunea 1.1 a înlocuit versiunea 1.0: "
  },
  "1.2": {
    en: "Version 1.2 replaced version 1.1: ",
    fr: "La version 1.2 a remplacé la version 1.1 : ",
    ro: "Versiunea 1.2 a înlocuit versiunea 1.1: "
  },
  "1.3": { en: "Version 1.3 replaced version 1.2: ", fr: "La version 1.3 a remplacé la version 1.2 : ", ro: "Versiunea 1.3 a înlocuit versiunea 1.2: " },
  "1.4": { en: "Version 1.4 replaced version 1.3: ", fr: "La version 1.4 a remplacé la version 1.3 : ", ro: "Versiunea 1.4 a înlocuit versiunea 1.3: " },
  "1.5": { en: "Version 1.5 replaced version 1.4: ", fr: "La version 1.5 a remplacé la version 1.4 : ", ro: "Versiunea 1.5 a înlocuit versiunea 1.4: " },
  "1.6": { en: "Version 1.6 replaced version 1.5: ", fr: "La version 1.6 a remplacé la version 1.5 : ", ro: "Versiunea 1.6 a înlocuit versiunea 1.5: " },
  "1.7": { en: "Version 1.7 replaced version 1.6: ", fr: "La version 1.7 a remplacé la version 1.6 : ", ro: "Versiunea 1.7 a înlocuit versiunea 1.6: " },
  "1.8": { en: "Version 1.8 replaced version 1.7: ", fr: "La version 1.8 a remplacé la version 1.7 : ", ro: "Versiunea 1.8 a înlocuit versiunea 1.7: " }
};
/** How many times `text` names version `version`, never as part of a longer number. */
const named = (text: string, version: string): number =>
  text.match(new RegExp(`(?<![\\d.])${version.replace(".", "\\.")}(?!\\d)`, "gu"))?.length ?? 0;

describe("the Terms of Service and the Privacy Policy: 1.0 at launch, Terms 1.5 and Privacy Policy 1.8 now", () => {
  it.each(KINDS.flatMap((kind) => CODES.map((code) => [kind, code] as const)))("%s %s: the draft says its current version, and the manifest holds it", (kind, code) => {
    const text = draft(kind, code);
    const lines = text.split("\n");
    const version = CURRENT[kind].replace(".", "\\.");
    expect(lines.find((line) => line.startsWith("eyebrow: ")), "the eyebrow").toMatch(new RegExp(` · v${version} · `, "u"));
    expect(lines.find((line) => line.startsWith("endMarker: ")), "the end marker").toMatch(new RegExp(` · v${version}$`, "u"));
    expect(lines.find((line) => line.startsWith("**Version ")), "the version line").toMatch(new RegExp(`^\\*\\*Version ${version} · Effective `, "u"));
    expect(text, "no line names a pre-launch number as current").not.toMatch(/ v(3|2)\.\d+( ·|$)|\*\*Version (3|2)\.\d+ · /mu);
    expect(manifest().documents[kind]![code]).toEqual({ version: CURRENT[kind], sha256: sha(text) });
    expect(currentDocument(kind, code)).toEqual({ version: CURRENT[kind], sha256: sha(text) });
  });

  it("the release offers every catalogue language, and every translation follows the same English text", () => {
    expect([...OFFERED].sort()).toEqual(CODES);
    expect(Object.keys(REPLACED["1.1"]!).sort()).toEqual(Object.keys(RELEASED.TERMS).sort());
    for (const kind of KINDS) {
      for (const code of TRANSLATED) expect(translations()[kind]![code], `${kind} ${code}`).toEqual(translations()[kind]!.fr);
    }
  });

  it.each(CODES.map((code) => [code]))("%s: the change summaries of the English text it follows, in its own words, word for word in the launch languages", (code) => {
    // The Terms' section 14: its three paragraphs on changes, the last pointing to the versions page, then the summary.
    const terms = section14(draft("TERMS", code));
    expect(terms[3], "the Terms point to their versions page").toContain("dezbatere.ro/terms/versions");
    expect(terms, "the Terms' section 14 and its summary").toHaveLength(5);
    // The Privacy Policy's section 14: the paragraph on changes, then the "last updated" paragraph.
    const privacy = section14(draft("PRIVACY", code));
    expect(privacy, "the Privacy Policy's section 14").toHaveLength(3);
    expect(privacy[1], "the paragraph on changes points to the versions page").toContain("dezbatere.ro/privacy/versions");
    expect(privacy[2], "the last-updated sentence names the year").toContain("2026");
    expect(OFFERED, "the release offers it").toContain(code);
    // The Terms' five summaries, newest first, which every language carries: 1.5's (the checks before anything goes
    // public; sections 7, 8, 9 and 10), 1.4's (the emailed code, NanoGPT reading pages, the promise of an email, X;
    // sections 6, 8 and 14), 1.3's (NanoGPT, section 8), 1.2's (upvotes, section 9), then 1.1's (DeepInfra, section 8).
    expect(named(terms[4]!, "1.5"), "1.5 is named in its own summary only").toBe(1);
    expect(named(terms[4]!, "1.4"), "1.4 is named by 1.5's summary and its own").toBe(2);
    expect(named(terms[4]!, "1.3"), "1.3 is named by 1.4's summary and its own").toBe(2);
    expect(named(terms[4]!, "1.2"), "1.2 is named by 1.3's summary and its own").toBe(2);
    expect(named(terms[4]!, "1.1"), "1.1 is named by 1.2's summary and its own").toBe(2);
    expect(named(terms[4]!, "1.0"), "the Terms' summaries name 1.0 once").toBe(1);
    expect(terms[4], "and no other version").not.toMatch(/(?<![\d.])(?!1\.[012345](?!\d))\d\.\d+(?!\d)/u);
    expect(terms[4], "1.1's names the company its change is about").toContain("DeepInfra");
    // 1.5's also names section 9, so 1.2's is the first 9 after the summaries that name NanoGPT.
    const nanoAt = terms[4]!.indexOf("NanoGPT");
    const nine = nanoAt + terms[4]!.slice(nanoAt).search(/(?<![\d.])9(?!\d|\.\d)/u);
    expect(nine, "1.2's names the section it changed").toBeGreaterThan(nanoAt);
    expect(nine, "and comes before 1.1's").toBeLessThan(terms[4]!.indexOf("DeepInfra"));
    expect(terms[4]!.indexOf("NanoGPT"), "1.4's and 1.3's name the company NanoGPT, before 1.2's").toBeGreaterThanOrEqual(0);
    expect(terms[4]!.indexOf("NanoGPT"), "and come first").toBeLessThan(nine);
    expect(terms[4]!.match(/NanoGPT/gu)?.length, "1.4's and 1.3's each name NanoGPT").toBeGreaterThanOrEqual(2);
    expect(terms[4], "1.4's names section 14, whose promise it changed").toMatch(/(?<![\d.])14(?!\d|\.\d)/u);
    // A section number, standing alone or as an ordinal ("8." in Croatian, Hungarian, Latvian, Turkish), never part of a version or a date.
    expect(terms[4], "it names the section it changed").toMatch(/(?<![\d.])8(?!\d|\.\d)/u);
    // The Privacy Policy's summaries, newest first. Since 1.8 they name no AI model, so no model's number stands among the
    // versions; 1.2's names the company whose model checks a debate's public text, and is the only one that names it.
    const summaries = privacy[2]!;
    expect(summaries, "no model named").not.toMatch(/Claude|Haiku|クロード|Клод|클로드|كلود|קלוד|क्लॉड/iu);
    expect(named(summaries, "1.8"), "1.8 is named in its own summary only").toBe(1);
    expect(named(summaries, "1.7"), "1.7 is named by 1.8's summary and its own").toBe(2);
    expect(named(summaries, "1.6"), "1.6 is named by 1.7's summary and its own").toBe(2);
    expect(named(summaries, "1.5"), "1.5 is named by 1.6's summary and its own").toBe(2);
    expect(named(summaries, "1.4"), "1.4 is named by 1.5's summary and its own").toBe(2);
    expect(named(summaries, "1.3"), "1.3 is named by 1.4's summary and its own").toBe(2);
    expect(named(summaries, "1.2"), "1.2 is named by 1.3's summary, 1.8's (which says what changed in it) and its own").toBe(3);
    expect(named(summaries, "1.1"), "1.1 is named by 1.2's summary and its own").toBe(2);
    expect(named(summaries, "1.0"), "1.0 is named once").toBe(1);
    expect(summaries, "and no other version").not.toMatch(/(?<![\d.])(?!1\.[012345678](?!\d))\d\.\d+(?!\d)/u);
    // 1.6's summary (providers, NanoGPT reading pages, the emailed code, X) and 1.5's (NanoGPT) come before 1.4's (NETOPIA).
    expect(privacy[2]!.match(/NanoGPT/gu)?.length, "1.6's and 1.5's each name NanoGPT").toBeGreaterThanOrEqual(2);
    expect(privacy[2]!.indexOf("NanoGPT"), "1.5's names the company its change is about").toBeGreaterThanOrEqual(0);
    expect(privacy[2]!.indexOf("NanoGPT"), "and comes before 1.4's").toBeLessThan(privacy[2]!.indexOf("NETOPIA"));
    // 1.3's summary (upvotes) comes before 1.2's, which names Anthropic, and names section 10 (what the export holds).
    expect(privacy[2]!.slice(0, privacy[2]!.indexOf("Anthropic")), "1.3's names section 10").toMatch(/(?<![\d.])10(?!\d|\.\d)/u);
    expect(summaries, "1.1's names the company its change is about").toContain("DeepInfra");
    expect(privacy[2], "the sections 1.1 changed").toMatch(/(?<![\d.])5(?!\d|\.\d).*(?<![\d.])4(?!\d|\.\d)/u);
    // 1.2's names the company whose model checks the public text: after 1.3's summary, and no earlier summary names it.
    expect(privacy[2]!.indexOf("Anthropic"), "1.2's names the company whose model checks the public text").toBeGreaterThan(privacy[2]!.lastIndexOf("NETOPIA"));
    if (code in REPLACED["1.1"]!) {
      // The launch languages' wording, word for word.
      expect(terms[4]!.startsWith(REPLACED["1.5"]![code]!), "the Terms' 1.5 summary comes first").toBe(true);
      expect(terms[4]!.split(REPLACED["1.4"]![code]!), "the Terms' 1.4 summary, once").toHaveLength(2);
      const fourteenAt = terms[4]!.indexOf(REPLACED["1.4"]![code]!);
      expect(terms[4]!.slice(0, fourteenAt), "1.5's names the sections it changed").toMatch(/ 7 .* 8 .* 9 .* 10 /u);
      expect(terms[4]!.split(REPLACED["1.3"]![code]!), "the Terms' 1.3 summary, once").toHaveLength(2);
      expect(terms[4]!.split(REPLACED["1.2"]![code]!), "the Terms' 1.2 summary, once").toHaveLength(2);
      expect(terms[4]!.split(REPLACED["1.1"]![code]!), "the Terms' 1.1 summary, once").toHaveLength(2);
      const thirteenAt = terms[4]!.indexOf(REPLACED["1.3"]![code]!);
      const twelveAt = terms[4]!.indexOf(REPLACED["1.2"]![code]!);
      expect(terms[4]!.slice(fourteenAt, thirteenAt), "1.4's names the sections it changed").toMatch(/ 6 .* 8 .* 14 /u);
      expect(terms[4]!.slice(thirteenAt, twelveAt), "1.3's names the section it changed and NanoGPT").toMatch(/ 8 .*NanoGPT/u);
      expect(terms[4]!.slice(twelveAt, terms[4]!.indexOf(REPLACED["1.1"]![code]!)), "1.2's names the section it changed").toMatch(/ 9 /u);
      expect(terms[4]!.slice(terms[4]!.indexOf(REPLACED["1.1"]![code]!)), "1.1's names the section it changed").toMatch(/ 8 /u);
      const last = privacy[2]!;
      expect(last.split(REPLACED["1.1"]![code]!), "the Privacy Policy's 1.1 summary, once").toHaveLength(2);
      const eleven = last.slice(last.indexOf(REPLACED["1.1"]![code]!));
      expect(eleven, "1.1's names the sections it changed").toMatch(/ 5 .* 4 /u);
      expect(last.split(REPLACED["1.2"]![code]!), "the Privacy Policy's 1.2 summary, once").toHaveLength(2);
      const at = last.indexOf(REPLACED["1.2"]![code]!);
      expect(at, "1.2's comes before 1.1's").toBeLessThan(last.indexOf(REPLACED["1.1"]![code]!));
      expect(last.split(REPLACED["1.3"]![code]!), "the Privacy Policy's 1.3 summary, once").toHaveLength(2);
      const thirteen = last.indexOf(REPLACED["1.3"]![code]!);
      expect(thirteen, "1.3's comes before 1.2's").toBeLessThan(at);
      expect(last.split(REPLACED["1.4"]![code]!), "the Privacy Policy's 1.4 summary, once").toHaveLength(2);
      const fourteen = last.indexOf(REPLACED["1.4"]![code]!);
      expect(fourteen, "1.4's comes before 1.3's").toBeLessThan(thirteen);
      expect(last.split(REPLACED["1.5"]![code]!), "the Privacy Policy's 1.5 summary, once").toHaveLength(2);
      const fifteen = last.indexOf(REPLACED["1.5"]![code]!);
      expect(fifteen, "1.5's comes before 1.4's").toBeLessThan(fourteen);
      expect(last.split(REPLACED["1.6"]![code]!), "the Privacy Policy's 1.6 summary, once").toHaveLength(2);
      const sixteen = last.indexOf(REPLACED["1.6"]![code]!);
      expect(sixteen, "1.6's comes before 1.5's").toBeLessThan(fifteen);
      expect(last.split(REPLACED["1.7"]![code]!), "the Privacy Policy's 1.7 summary, once").toHaveLength(2);
      const seventeen = last.indexOf(REPLACED["1.7"]![code]!);
      expect(seventeen, "1.7's comes before 1.6's").toBeLessThan(sixteen);
      expect(last.split(REPLACED["1.8"]![code]!), "the Privacy Policy's 1.8 summary, once").toHaveLength(2);
      const eighteen = last.indexOf(REPLACED["1.8"]![code]!);
      expect(eighteen, "1.8's comes first").toBeLessThan(seventeen);
      // The checks before anything goes public, in sections 5, 8 and 6, Annex B.6, and the question check in sections 4 and 5.
      expect(last.slice(eighteen, seventeen), "1.8's names the parts it changed").toMatch(/ 5 .* 8 .* B\.6 .* 6 .* 4 /u);
      // The browser line's hash, in section 2.
      expect(last.slice(seventeen, sixteen), "1.7's names the section it changed").toMatch(/ 2 /u);
      expect(last.slice(seventeen, sixteen).replace(/\d+\.\d+/gu, "").match(/\d+/gu), "and no other").toEqual(["2"]);
      // Sections 5 and 14 (providers), the emailed code in sections 2, 4, 5, 7, 9 and 10, X out of sections 2 and 9.
      expect(last.slice(sixteen, fifteen), "1.6's names the parts it changed").toMatch(/ 5 \S+ 14 .*NanoGPT.* 2, 4, 5, 7, 9 \S+ 10 .* 2 \S+ 9 /u);
      // NanoGPT, in section 5.
      expect(last.slice(fifteen, fourteen), "1.5's names the section it changed").toMatch(/ 5 .*NanoGPT/u);
      // NETOPIA and the card, in section 5.
      expect(last.slice(fourteen, thirteen), "1.4's names the section it changed").toMatch(/ 5 .*NETOPIA/u);
      // The upvote rows in sections 2, 4 and 7, then what the export holds in section 10.
      expect(last.slice(thirteen, at), "1.3's names the parts it changed").toMatch(/ 2, 4 \S+ 7 .* 10 /u);
      // Both changes: the rows on help getting back into an account, then the AI checks in sections 5 and 8 and Annex B.
      expect(last.slice(at, last.indexOf(REPLACED["1.1"]![code]!)), "1.2's names the parts it changed")
        .toMatch(/ 2, 4 \S+ 7 .* 5 .* 8 .* B\.4 .* B\.6 /u);
    }
  });

  it("the English pages say their current versions, each in force from its own effective day", () => {
    expect([TERMS_OF_SERVICE.version, PRIVACY_POLICY.version]).toEqual([CURRENT.TERMS, CURRENT.PRIVACY]);
    expect(TERMS_OF_SERVICE.eyebrow).toBe(`TERMS OF SERVICE · v1.5 · EFFECTIVE ${legalEffectiveDay("TERMS").toUpperCase()}`);
    expect(PRIVACY_POLICY.eyebrow).toBe(`PRIVACY POLICY · v1.8 · EFFECTIVE ${legalEffectiveDay("PRIVACY").toUpperCase()}`);
    expect(TERMS_OF_SERVICE.endMarker).toBe("END OF TERMS · v1.5");
    expect(PRIVACY_POLICY.endMarker).toBe("END OF POLICY · GDPR (EU) 2016/679 · v1.8");
  });

  it.each(KINDS.map((kind) => [kind]))("%s: every draft takes effect on the same day, in its own words, after each earlier version's day", (kind) => {
    const day = englishVersionAndDay(draft(kind, "en")).day;
    expect(legalDayText("en", day, "line")).toBe(legalEffectiveDay(kind));
    // A later version takes effect after the day each earlier one did (read from its archived English text), never on it or before.
    for (const version of Object.keys(RELEASED[kind].en!).filter((version) => version !== CURRENT[kind])) {
      const earlier = englishVersionAndDay(archivedEnglish(kind, version));
      expect(earlier.version).toBe(version);
      expect(legalDayIso(day) > legalDayIso(earlier.day), `${legalDayIso(day)} after ${version}'s ${legalDayIso(earlier.day)}`).toBe(true);
    }
    for (const code of CODES) {
      const lines = draft(kind, code).split("\n");
      expect(lines.find((line) => line.startsWith("eyebrow: ")), `${kind} ${code}: the eyebrow`).toContain(legalDayText(code, day, "eyebrow"));
      expect(lines.find((line) => line.startsWith("**Version ")), `${kind} ${code}: the version line`)
        .toContain(`**Version ${CURRENT[kind]} · Effective ${legalDayText(code, day, "line")} · `);
    }
    if (kind !== "PRIVACY") return;
    // Every language's Privacy Policy says it was last updated on the day it takes effect.
    for (const code of CODES) expect(section14(draft(kind, code))[2], code).toContain(legalDayText(code, day, "line"));
  });

  it("keeps both re-acceptance floors at 1.0: an acceptance of 1.0, 1.1, or of any pre-launch draft, owes nothing", () => {
    expect(manifest().reacceptance).toEqual({ PRIVACY: "1.0", TERMS: "1.0" });
    expect([reacceptanceFloor("TERMS"), reacceptanceFloor("PRIVACY")]).toEqual(["1.0", "1.0"]);
    for (const accepted of ["1.0", "1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "1.7", "1.8", "2.0", "2.19", "3.2", "3.16"]) {
      expect(documentVersionAtLeast(accepted, "1.0"), accepted).toBe(true);
    }
  });

  it("the archive holds exactly the earlier texts (1.0 in English, French and Romanian, 1.1 in all 35, the Privacy Policy's 1.2 to 1.7 and the Terms' 1.2 to 1.4 in all 35) and one copy of each current text in all 35", () => {
    const { archive } = manifest();
    const files = readdirSync(resolve(root, "apps/ui/legal/archive"), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(resolve(root).length + 1))
      .sort();
    const listed: string[] = [];
    let current = 0;
    for (const kind of KINDS) {
      expect(Object.keys(archive[kind]!).sort(), kind).toEqual(CODES);
      expect(Object.keys(RELEASED[kind]).sort(), kind).toEqual(["en", "fr", "ro"]);
      for (const code of CODES) {
        const entries = Object.entries(archive[kind]![code]!);
        // The earlier texts: the launch languages' pinned ones, the others' 1.1, the Privacy Policy's 1.2 to 1.7 and the
        // Terms' 1.2 to 1.4. The release step archived the current versions from the final texts.
        const released = entries.filter(([, entry]) => entry.version !== CURRENT[kind]);
        const pinned = RELEASED[kind][code];
        if (pinned !== undefined) {
          expect(Object.fromEntries(released), `${kind} ${code}`).toEqual(Object.fromEntries(Object.entries(pinned)
            .map(([version, hash]) => [hash, { version, path: `apps/ui/legal/archive/${code}/${hash}.md` }])));
        } else {
          expect(released.map(([, entry]) => entry.version).sort(), `${kind} ${code}`).toEqual(kind === "PRIVACY" ? ["1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "1.7"] : ["1.1", "1.2", "1.3", "1.4"]);
        }
        for (const [hash, { version, path }] of entries) {
          expect(path, `${kind} ${code}`).toBe(`apps/ui/legal/archive/${code}/${hash}.md`);
          const text = readFileSync(resolve(root, path), "utf8");
          expect(sha(text), `${kind} ${code} ${version}: byte for byte`).toBe(hash);
          expect(text, `${kind} ${code}: ${version} says ${version}`).toMatch(new RegExp(`^\\*\\*Version ${version.replace(".", "\\.")} · Effective `, "mu"));
          listed.push(path);
        }
        // Each document's current version is archived once per language, and that copy is the current text.
        const atCurrent = entries.filter(([, entry]) => entry.version === CURRENT[kind]).map(([hash]) => hash);
        expect(atCurrent, `${kind} ${code}: the current text is the archived one`).toEqual([sha(draft(kind, code))]);
        current += atCurrent.length;
      }
    }
    // The release step archives every language the release offers at once: the Privacy Policy's 1.8 and the Terms' 1.5 in all 35.
    expect(current, "the current copies: the Privacy Policy's 1.8 and the Terms' 1.5").toBe(2 * CODES.length);
    expect(listed).toHaveLength(11 * CODES.length + 2 * 3 + current);
    expect(files).toEqual(listed.sort());
  });

  it("records every translation, all 34 languages besides English, as translated from the current English text of each document", () => {
    const record = translations();
    expect(TRANSLATED).toHaveLength(34);
    for (const kind of KINDS) expect(Object.keys(record[kind]!).sort(), kind).toEqual(TRANSLATED);
    for (const code of TRANSLATED) {
      for (const kind of KINDS) expect(record[kind]![code], `${kind} ${code}`).toEqual({ version: CURRENT[kind], sha256: sha(draft(kind, "en")) });
    }
  });

  it("lists the Terms' 1.5, in force, and 1.4, 1.3, 1.2, 1.1 and 1.0, each linked to its archived English text", () => {
    expect(TERMS_VERSIONS).toEqual([
      { version: "1.5", noteKey: "legal.versions.v2.note", current: true, href: "/terms" },
      { version: "1.4", noteKey: "legal.archive.meta", current: false, href: `/terms/versions/${RELEASED.TERMS.en!["1.4"]}` },
      { version: "1.3", noteKey: "legal.archive.meta", current: false, href: `/terms/versions/${RELEASED.TERMS.en!["1.3"]}` },
      { version: "1.2", noteKey: "legal.archive.meta", current: false, href: `/terms/versions/${RELEASED.TERMS.en!["1.2"]}` },
      { version: "1.1", noteKey: "legal.archive.meta", current: false, href: `/terms/versions/${RELEASED.TERMS.en!["1.1"]}` },
      { version: "1.0", noteKey: "legal.archive.meta", current: false, href: `/terms/versions/${RELEASED.TERMS.en!["1.0"]}` }
    ]);
  });
});
