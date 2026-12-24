import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import {
  ANTHROPIC_PREVIEW_PROVIDER,
  DEEPINFRA_PROVIDER,
  PROVIDER_PURPOSES,
  providerRegister,
  SUPPORT_PROVIDER
} from "../../apps/ui/lib/legal/pages.js";
import { APPROVED_EN, approvedPlaces, cells, legalEnglishTranslatedFrom, legalLines, legalText, sectionLine, type ApprovedPlaces } from "../support/legalText.js";

/**
 * What the Privacy Policy says happens when you press Next, and about the questions not started yet: one AI reads the
 * question to ask what you mean, and when you ask for the paths several AIs, usually from several companies, read it with
 * your answers to suggest what to look into, even if you never start; those calls count in the allowance (the calls that
 * suggested a debate's paths are taken back out when it stops on our side and cannot be continued); the account keeps a question not started yet, up to 20 of them, each under a key of its own, until
 * Start, Delete or the account's closing; and the browser tab keeps the question's words only. Section 2 has a row for
 * it and a paragraph on Next, and section 7 has a row that names section 2's. English is pinned word for word; the
 * translations are checked by their structure, and the Register gives the two jobs before a debate starts to the
 * companies that do them.
 */

const root = process.cwd();

/** Section 2's paragraph on Next, its first five sentences, in English. */
const NEXT_SENTENCE =
  "When you press Next, one AI reads your question to ask what you mean. When you ask for the paths, several AIs, usually from several companies, read your question and your answers to suggest what to look into, even if you never start. These calls count in your allowance. If the debate they were for stops because of a problem on our side and cannot be continued, we take the calls that suggested its paths back out, together with the debate's own calls; a call that only asked you a clarifying question stays counted. Once our check of the question has passed, your account keeps the question and what you do before you start (the row \"Questions not started yet\" above), and our server also holds the AIs' reading in memory for 10 minutes, so that asking again with the same words and the same answers asks no AI again.";

/** The paragraph's last sentence: the tab keeps the words only. */
const TAB_SENTENCE = "Your question's words are also kept in this browser tab until you close it; we cannot read them there.";

/** English: section 2's row. */
const SAVED_ROW =
  "| **Questions not started yet** | When you press Next, agree that the AIs may read your question and our check of it passes, your account keeps the question and everything you do with it before you start, updated as you go: the paths the AIs suggested, the clarifying questions and your answers to them, the paths you combine, split, rewrite, add or remove, how many paths you want looked into, Quick look or Thorough, and whether the AIs may carry on to the report. It is stored encrypted under keys specific to your account and to that question. The ask page lists them under \"Not started yet\": you can pick one up where you left it, which asks no AI and uses none of your allowance, or delete it. We keep up to 20; while 20 are kept, a new one is not kept until you delete one. When something you write there reads like the words of a person in crisis, that change is not kept | You, and the AIs that read your question when you press Next, when you ask for the paths, and when you join paths or add one of your own |";

/** English: section 7's row. */
const SAVED_RETENTION_ROW =
  "| Questions not started yet | No time limit: until you press Start, delete it on the ask page or close your account | At Start the debate holds the question and your paths, and the rows on debate content apply. When you delete it, or start it, the key specific to that question is destroyed, so it can no longer be read, and the record is deleted. When you close your account, the key specific to your account is destroyed, so it can no longer be read, and the record is deleted with the account |";

/** Each language's old bracket, in both places: such a dig was said never to be checked. No page may say it now. */
const DIG_NEVER_CHECKED: Readonly<Record<string, string>> = {
  ar: "(باستثناء تعمّق لم يُكتب فيه شيء ولم تُقرأ فيه أي صفحة ويب)",
  bg: "(освен задълбочаване, в което не е въведено нищо и не е прочетена нито една уеб страница)",
  cs: "(kromě ponoření se do debaty, při kterém nebylo nic napsáno a nebyla přečtena žádná webová stránka)",
  da: "(undtagen en dybdegående undersøgelse, hvor intet blev skrevet, og ingen webside blev læst)",
  de: "(außer einer Vertiefung, in der nichts eingegeben und keine Webseite gelesen wurde)",
  el: "(εκτός από μια εμβάθυνση στην οποία δεν πληκτρολογήθηκε τίποτα και δεν διαβάστηκε καμία ιστοσελίδα)",
  en: "(except a dig in which nothing was typed and no web page was read)",
  es: "(salvo una profundización en la que no se escribió nada y no se leyó ninguna página web)",
  et: "(välja arvatud süvenemine, milles midagi ei kirjutatud ja ühtegi veebilehte ei loetud)",
  fi: "(paitsi perehtymistä, johon ei kirjoitettu mitään ja jossa ei luettu yhtään verkkosivua)",
  fr: "(sauf un approfondissement dans lequel rien n’a été saisi et aucune page web n’a été lue)",
  ga: "(seachas tochailt nár clóscríobhadh aon ní inti agus nár léadh aon leathanach gréasáin inti)",
  he: "(למעט התעמקות שבה לא הוקלד דבר ולא נקרא אף דף אינטרנט)",
  hi: "(उस खंगाल को छोड़कर जिसमें कुछ भी टाइप नहीं किया गया और कोई वेब पेज नहीं पढ़ा गया)",
  hr: "(osim istraživanja u kojem ništa nije upisano i nije pročitana nijedna web-stranica)",
  hu: "(kivéve az olyan vizsgálatot, amelybe semmit sem írtak be, és amely egyetlen weboldalt sem olvasott)",
  id: "(kecuali penelusuran yang di dalamnya tidak ada yang diketik dan tidak ada halaman web yang dibaca)",
  it: "(tranne un approfondimento in cui non è stato scritto nulla e non è stata letta alcuna pagina web)",
  ja: "（何も入力されず、ウェブページも読まれなかった調査を除きます）",
  ko: "(아무것도 입력되지 않고 웹페이지도 읽지 않은 깊이 살펴보기는 제외합니다)",
  lt: "(išskyrus gilinimąsi, kuriame nieko neįvesta ir neperskaityta jokio žiniatinklio puslapio)",
  lv: "(izņemot izpēti, kurā nekas netika ierakstīts un netika lasīta neviena tīmekļa lapa)",
  mt: "(ħlief esplorazzjoni li fiha ma nkiteb xejn u ma nqrat l-ebda paġna tal-web)",
  nl: "(behalve een uitdieping waarin niets werd getypt en geen webpagina werd gelezen)",
  pl: "(z wyjątkiem zagłębienia się w debatę, w którym nic nie zostało wpisane i nie przeczytano żadnej strony internetowej)",
  pt: "(exceto uma exploração em que nada foi escrito e nenhuma página web foi lida)",
  ro: "(cu excepția unei aprofundări în care nu s-a scris nimic și nu s-a citit nicio pagină web)",
  ru: "(кроме изучения, в котором ничего не было введено и не была прочитана ни одна веб-страница)",
  sk: "(okrem preskúmania, v ktorom sa nič nenapísalo a neprečítala sa žiadna webová stránka)",
  sl: "(razen raziskovanja, v katerem ni bilo nič vneseno in ni bila prebrana nobena spletna stran)",
  sv: "(utom en fördjupning där inget skrevs och ingen webbsida lästes)",
  tr: "(hiçbir şeyin yazılmadığı ve hiçbir web sayfasının okunmadığı bir inceleme hariç)",
  uk: "(крім дослідження, у якому нічого не було введено й не було прочитано жодної веб-сторінки)",
  vi: "(trừ một lượt tìm hiểu mà trong đó không có gì được nhập và không có trang web nào được đọc)",
  zh: "（未输入任何内容且未读取任何网页的深入查看除外）",
};

/** Each language's words for "after a site update": the tab sentence once said them, and no line may say them now. */
const SITE_UPDATE_CLAUSE: Readonly<Record<string, string>> = {
  ar: "وبعد تحديث الموقع",
  bg: "след обновяване на сайта",
  cs: "po aktualizaci webu",
  da: "efter en opdatering af webstedet",
  de: "nach einer Aktualisierung der Website",
  el: "μετά από ενημέρωση του ιστότοπου",
  en: "after a site update",
  es: "tras una actualización del sitio",
  et: "pärast saidi uuendamist",
  fi: "sivuston päivityksen jälkeen",
  fr: "après une mise à jour du site",
  ga: "tar éis nuashonrú ar an suíomh",
  he: "ולאחר עדכון של האתר",
  hi: "साइट के अपडेट के बाद",
  hr: "nakon ažuriranja web-mjesta",
  hu: "a webhely frissítése után",
  id: "setelah situs diperbarui",
  it: "dopo un aggiornamento del sito",
  ja: "サイトの更新後",
  ko: "사이트 업데이트 후",
  lt: "po svetainės atnaujinimo",
  lv: "pēc vietnes atjaunināšanas",
  mt: "wara aġġornament tas-sit",
  nl: "na een update van de site",
  pl: "po aktualizacji serwisu",
  pt: "após uma atualização do site",
  ro: "după o actualizare a site-ului",
  ru: "после обновления сайта",
  sk: "po aktualizácii webu",
  sl: "po posodobitvi spletnega mesta",
  sv: "efter en uppdatering av webbplatsen",
  tr: "site güncellemesinden sonra",
  uk: "після оновлення сайту",
  vi: "sau khi trang web được cập nhật",
  zh: "网站更新后"
};

/** Each language's words for "we send only the question" in that sentence, as the page had them before 24 December 2026. */
const QUESTION_ALONE: Readonly<Record<string, string>> = {
  ar: "ولا نرسل سوى السؤال،",
  bg: "изпращаме само въпроса,",
  cs: "posíláme pouze otázku,",
  da: "vi sender kun spørgsmålet",
  de: "wir senden nur die Frage,",
  el: "αποστέλλουμε μόνο την ερώτηση,",
  en: "we send only the question,",
  es: "enviamos únicamente la pregunta,",
  et: "saadame ainult küsimuse,",
  fi: "lähetämme vain kysymyksen,",
  fr: "nous n’envoyons que la question,",
  ga: "ní sheolaimid ach an cheist,",
  he: "אנו שולחים רק את השאלה,",
  hi: "हम केवल प्रश्न भेजते हैं,",
  hr: "šaljemo samo pitanje,",
  hu: "csak a kérdést küldjük el,",
  id: "kami hanya mengirim pertanyaannya,",
  it: "inviamo solo la domanda,",
  ja: "送信するのは質問のみで、",
  ko: "당사는 질문만 전송하며,",
  lt: "siunčiame tik klausimą,",
  lv: "mēs nosūtām tikai jautājumu,",
  mt: "nibagħtu biss il-mistoqsija,",
  nl: "wij sturen alleen de vraag,",
  pl: "wysyłamy wyłącznie pytanie,",
  pt: "enviamos apenas a pergunta,",
  ro: "trimitem numai întrebarea,",
  ru: "мы отправляем только вопрос,",
  sk: "odosielame iba otázku,",
  sl: "pošljemo samo vprašanje,",
  sv: "vi skickar bara frågan,",
  tr: "yalnızca soruyu göndeririz,",
  uk: "ми надсилаємо лише запитання,",
  vi: "chúng tôi chỉ gửi câu hỏi,",
  zh: "我们只发送问题，"
};

/** The two purpose labels of the Register, as approved in English. */
const LABELS = {
  suggestPaths: "Before a debate starts: suggesting what to look into",
  clarifyQuestions: "Before a debate starts: suggesting clarifying questions"
} as const;

const legalCatalog = (code: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(root, "apps/ui/messages", code, "legal.json"), "utf8"));

/**
 * Where the three lines stand: section 2's row and its paragraph on Next, and section 7's row, each at the place the
 * English line has in the English text the language follows (legalEnglishTranslatedFrom: a translation can still follow
 * the English text before a change that added rows above these lines).
 */
const placeOf = (code: string, section: number, english: (line: string) => boolean): number => {
  const lines = (code === "en" ? legalText("PRIVACY", "en") : legalEnglishTranslatedFrom("PRIVACY")).split("\n");
  const heading = lines.findIndex((line) => line.startsWith(`## ${section}. `));
  const found = lines.findIndex((line, index) => index > heading && english(line));
  if (heading === -1 || found === -1) throw new Error(`${code}: no such line in section ${section} of the English text it follows`);
  return found - heading;
};
const savedRow = (lines: readonly string[], code: string): string =>
  sectionLine(lines, 2, placeOf(code, 2, (line) => line === SAVED_ROW));
const nextParagraph = (lines: readonly string[], code: string): string =>
  sectionLine(lines, 2, placeOf(code, 2, (line) => line.startsWith(NEXT_SENTENCE)));
const allowanceRow = (lines: readonly string[], code: string): string =>
  sectionLine(lines, 2, placeOf(code, 2, (line) => line.startsWith("| **AI calls and your allowance** |")));
/** Section 5's paragraph on what is sent, which holds the sentence on the check before a debate starts. */
const whatIsSent = (lines: readonly string[], code: string): string =>
  sectionLine(lines, 5, placeOf(code, 5, (line) => line.startsWith("**What is sent.**")));
const savedRetentionRow = (lines: readonly string[], code: string): string =>
  sectionLine(lines, 7, placeOf(code, 7, (line) => line === SAVED_RETENTION_ROW));

/**
 * The languages whose paragraph on Next is still its first translation: English, and each translation that
 * apps/ui/legal/translated-from.json does not record as translated from the current English text or from an English
 * text released since launch (the archive keeps each one). A translation brought up to date for a release was written
 * again from the English, so its structure is not checked here; `legal-documents-locale-complete` holds it
 * to the English structure, and the release check (`legal-english-first`) to the current English text.
 */
const englishNow = createHash("sha256").update(legalText("PRIVACY", "en"), "utf8").digest("hex");
const translatedFrom = (JSON.parse(readFileSync(resolve(root, "apps/ui/legal/translated-from.json"), "utf8")) as {
  PRIVACY: Record<string, { version: string; sha256: string }>;
}).PRIVACY;
const releasedEnglish = new Set(Object.keys((JSON.parse(readFileSync(resolve(root, "packages/legal-manifest/src/manifest.json"), "utf8")) as {
  archive: { PRIVACY?: Record<string, Record<string, unknown>> };
}).archive.PRIVACY?.en ?? {}));
const fromEnglishSinceLaunch = (code: string): boolean =>
  translatedFrom[code]?.sha256 === englishNow || releasedEnglish.has(translatedFrom[code]?.sha256 ?? "");
const FIRST_TRANSLATION = LOCALES.map(({ code }) => code)
  .filter((code) => code === "en" || !fromEnglishSinceLaunch(code));

/** What stands between two sentences: nothing after the CJK full stop, else one space. */
const sentenceGap = (code: string): string => (code === "ja" || code === "zh" ? "" : " ");

/** A sentence end: ". " after a non-digit (so the "2. " of "2. szakasz" ends nothing), the CJK full stop, or the danda and a space. */
const SENTENCE_END = /(?<!\d)\. |。|। /gu;

/** The sentences of `text`, each without the space after it; joined by the locale's gap they give `text` back. */
const sentencesOf = (text: string): string[] => {
  const sentences: string[] = [];
  let from = 0;
  for (const end of text.matchAll(SENTENCE_END)) {
    const to = end.index! + end[0].length;
    sentences.push(text.slice(from, to).trimEnd());
    from = to;
  }
  if (from < text.length) sentences.push(text.slice(from));
  return sentences;
};

describe("Privacy Policy: what happens when you press Next, and the questions not started yet", () => {
  it("pins the site-update words of all 35 languages", () => {
    expect(LOCALES).toHaveLength(35);
    expect(Object.keys(SITE_UPDATE_CLAUSE).sort()).toEqual(LOCALES.map(({ code }) => code).sort());
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: one AI reads the question on Next, several when the paths are asked for, and one when paths are joined or added: the approved places", (code) => {
    const approved = approvedPlaces(code);
    const lines = legalLines("PRIVACY", code);
    const paragraph = nextParagraph(lines, code);
    expect(paragraph.startsWith(`${approved.firstTwoSentences} `), `${code}: the paragraph on Next opens with the approved sentences`).toBe(true);
    expect(paragraph.split(`${approved.tenMinutes} `), `${code}: the 10 minutes, once`).toHaveLength(2);
    expect(cells(savedRow(lines, code))[2], `${code}: who reads a question not started yet`).toBe(approved.whoReads);
    expect(cells(allowanceRow(lines, code))[1]!.split(approved.callsBeforeADebate), `${code}: the calls before a debate exists, once`).toHaveLength(2);
    expect(whatIsSent(lines, code).split(approved.whatTheCheckReads), `${code}: what the check before a debate starts is sent, once`).toHaveLength(2);
    // Only these places may be in English in another language: what stands around them is the page's own.
    if (code !== "en") {
      const english = legalLines("PRIVACY", "en");
      const around = (line: string, places: ApprovedPlaces): string[] =>
        Object.values(places).reduce((parts, words) => parts.flatMap((part) => part.split(words)), [line]);
      for (const lineOf of [nextParagraph, savedRow, allowanceRow, whatIsSent]) {
        const inEnglish = new Set(around(lineOf(english, "en"), APPROVED_EN).filter((part) => /[A-Za-z]{4,}/u.test(part)));
        for (const part of around(lineOf(lines, code), approved)) expect(inEnglish.has(part), `${code}: ${part}`).toBe(false);
      }
    }
  });

  it("no page leaves out any more that an AI also reads the question when paths are joined or one of your own is added", () => {
    const before = [
      "You, and the AIs that read your question when you press Next and when you ask for the paths",
      "Dumneavoastră și IA care vă citesc întrebarea când apăsați „Mai departe” și când cereți căile",
      "(when you press Next, when you ask for the paths, and when you have a report written on a public debate)",
      "(când apăsați „Mai departe”, când cereți căile și când cereți scrierea unui raport despre o dezbatere publică)"
    ];
    for (const { code } of LOCALES) for (const words of before) expect(legalText("PRIVACY", code), code).not.toContain(words);
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: a dig with nothing typed and no web page read may go unchecked, in both places that name the check, and nowhere is it said never to be checked", (code) => {
    expect(Object.keys(DIG_NEVER_CHECKED).sort()).toEqual(LOCALES.map((locale) => locale.code).sort());
    const lines = legalLines("PRIVACY", code);
    const words = approvedPlaces(code).digMayGoUnchecked;
    const holding = lines.filter((line) => line.includes(words));
    expect(legalText("PRIVACY", code).split(words), `${code}: twice on the page`).toHaveLength(3);
    expect(holding, `${code}: in two paragraphs`).toHaveLength(2);
    expect(holding[0], `${code}: first where section 5 says what is sent`).toBe(whatIsSent(lines, code));
    expect(legalText("PRIVACY", code), code).not.toContain(DIG_NEVER_CHECKED[code]!);
  });

  it("no page says any more that the check before a debate starts is sent the question alone", () => {
    expect(Object.keys(QUESTION_ALONE).sort()).toEqual(LOCALES.map(({ code }) => code).sort());
    for (const { code } of LOCALES) expect(legalText("PRIVACY", code), code).not.toContain(QUESTION_ALONE[code]!);
  });

  it("no page says any more that the check before a debate starts is sent only the question and the person's answers", () => {
    const before = ["we send only the question and your answers", "trimitem numai întrebarea și răspunsurile dumneavoastră"];
    for (const { code } of LOCALES) for (const words of before) expect(legalText("PRIVACY", code), code).not.toContain(words);
  });

  it("leaves out of the first-translation checks only the translations brought up to date from an English text released since launch", () => {
    const left = LOCALES.map(({ code }) => code).filter((code) => !FIRST_TRANSLATION.includes(code));
    // 24 November 2026: every translation was brought up to the English 1.1 text, so only English is left pinned.
    expect([...left].sort()).toEqual(LOCALES.map(({ code }) => code).filter((code) => code !== "en").sort());
    for (const code of left) expect(fromEnglishSinceLaunch(code), code).toBe(true);
  });

  it("English says the three approved rules: the tab keeps the words only, up to 20 questions, a key for each", () => {
    const text = legalText("PRIVACY", "en");
    const next = legalLines("PRIVACY", "en");
    const row = savedRow(next, "en");
    const kept = savedRetentionRow(next, "en");
    expect(row).toBe(SAVED_ROW);
    expect(kept).toBe(SAVED_RETENTION_ROW);
    expect(nextParagraph(next, "en")).toBe(`${NEXT_SENTENCE} ${TAB_SENTENCE}`);
    // The browser tab keeps the words only.
    expect(text).not.toMatch(/site update/u);
    // Up to 20, and nothing goes without you.
    expect(row).toContain("We keep up to 20");
    expect(text).not.toMatch(/\bsixth\b|\bthe oldest\b/iu);
    // A key of its own for each question, destroyed at Delete and at Start.
    expect(row).toContain("It is stored encrypted under keys specific to your account and to that question.");
    expect(cells(kept)[2]).toContain("When you delete it, or start it, the key specific to that question is destroyed, so it can no longer be read, and the record is deleted.");
    for (const line of [row, kept]) {
      expect(line).not.toContain("Deleted when you delete it.");
      expect(line).not.toContain("under a key specific to your account");
    }
  });

  it.each(FIRST_TRANSLATION.map((code) => [code]))("%s: the rows and the paragraph on Next", (code) => {
    const gap = sentenceGap(code);
    const text = legalText("PRIVACY", code);
    const next = legalLines("PRIVACY", code);

    // Section 2's row: three cells and a bold category, as its neighbours; section 7's row names it.
    const row = savedRow(next, code);
    expect(row.startsWith("| ") && row.endsWith(" |"), `${code}: section 2's row is a table row`).toBe(true);
    const category = cells(row);
    expect(category, `${code}: section 2's row shape`).toHaveLength(3);
    expect(category[0], `${code}: a bold category`).toMatch(/^\*\*[^*]+\*\*$/u);
    expect(category[1], `${code}: up to 20`).toMatch(/(^|\D)20(\D|$)/u);
    const kept = savedRetentionRow(next, code);
    expect(kept.startsWith("| ") && kept.endsWith(" |"), `${code}: section 7's row is a table row`).toBe(true);
    expect(cells(kept), `${code}: section 7's row shape`).toHaveLength(3);
    expect(cells(kept)[0], `${code}: section 7's row names section 2's`).toBe(category[0]!.slice(2, -2));

    // The paragraph on Next: as many sentences as the English, the first two as the owner approved them.
    const said = sentencesOf(nextParagraph(next, code));
    expect(said, `${code}: the paragraph's sentences`).toHaveLength(sentencesOf(`${NEXT_SENTENCE} ${TAB_SENTENCE}`).length);
    expect(said.join(gap), `${code}: one gap between the sentences`).toBe(nextParagraph(next, code));
    expect(`${said[0]!} ${said[1]!}`, `${code}: the first two sentences`).toBe(approvedPlaces(code).firstTwoSentences);
    // The fourth sentence is on a debate we could not continue; the fifth names the 10 minutes and section 2's row; the
    // tab sentence is last.
    expect(said[4], `${code}: the fifth sentence names the 10 minutes`).toMatch(/(^|\D)10(\D|$)/u);
    expect(said[4], `${code}: the fifth sentence names section 2's row`).toContain(category[0]!.slice(2, -2));
    expect(said[5], `${code}: the last sentence is the tab's, not the account's`).not.toContain(category[0]!.slice(2, -2));
    expect(text, `${code}: no line says "after a site update"`).not.toContain(SITE_UPDATE_CLAUSE[code]!);

    if (code !== "en") {
      expect(row, `${code}: section 2's row is translated`).not.toBe(SAVED_ROW);
      expect(kept, `${code}: section 7's row is translated`).not.toBe(SAVED_RETENTION_ROW);
      expect(said.slice(2).join(gap), `${code}: the sentences after the first two are translated`).not.toBe(sentencesOf(`${NEXT_SENTENCE} ${TAB_SENTENCE}`).slice(2).join(" "));
    }
  });
});

describe("the Register names the two jobs before a debate starts", () => {
  it("adds the two purposes to the purpose list", () => {
    expect(PROVIDER_PURPOSES).toContain("suggestPaths");
    expect(PROVIDER_PURPOSES).toContain("clarifyQuestions");
  });

  it("DeepInfra suggests what to look into; Anthropic does both; the support row names both when Anthropic's is not shown", () => {
    // Privacy 1.6: DeepInfra's and Anthropic's models also read the web pages a search found, and so the support row
    // names that job when Anthropic's is not shown.
    expect(DEEPINFRA_PROVIDER.purposes).toEqual(["arguments", "judging", "story", "suggestPaths", "readPages"]);
    expect(ANTHROPIC_PREVIEW_PROVIDER.purposes).toEqual(["arguments", "judging", "story", "synthesisCheck", "publicationCheck", "questionCheck", "reportCheck", "clarifyQuestions", "suggestPaths", "readPages"]);
    expect(SUPPORT_PROVIDER.purposes).toEqual(["support"]);
    expect(providerRegister(["deepinfra"]).at(-1)?.purposes).toEqual(["synthesisCheck", "publicationCheck", "questionCheck", "reportCheck", "clarifyQuestions", "suggestPaths", "readPages", "support"]);
    expect(providerRegister(["anthropic", "deepinfra"]).at(-1)).toBe(SUPPORT_PROVIDER);
  });

  // Whichever companies the API's targets reach, the clarifying questions stand on exactly one row (Anthropic's, else
  // the support chat's) and what to look into on DeepInfra's and Anthropic's rows, else the support chat's. No model
  // DeepInfra forwards to a partner company is seated, so no such company suggests anything either.
  it.each([
    // Amazon Bedrock's, NanoGPT's and OpenAI's model is a line-up model like DeepInfra's, so their rows name the same job.
    // With no answer, the list leaves out Amazon and NanoGPT, which the site uses for none of its models
    // (COMPANIES_NOT_SERVING_US); named by the API, each still gets its row.
    ["no answer from the API (the reviewed catalogue but Amazon and NanoGPT)", null, ["claude"], ["claude", "deepinfra", "openai"]],
    ["targets on Anthropic, DeepInfra and OpenAI", ["anthropic", "deepinfra", "openai"], ["claude"], ["claude", "deepinfra", "openai"]],
    ["targets on Anthropic, DeepInfra and Amazon", ["anthropic", "deepinfra", "amazon"], ["claude"], ["claude", "deepinfra", "amazon"]],
    ["targets on DeepInfra only", ["deepinfra"], ["support"], ["deepinfra", "support"]],
    ["targets on Anthropic and DeepInfra", ["anthropic", "deepinfra"], ["claude"], ["claude", "deepinfra"]],
    ["a target on a host no catalogue row knows", ["host:api.acme.example"], ["support"], ["support"]]
  ] as const)("names the rows that do each job before a debate starts: %s", (_build, companies, clarifying, suggesting) => {
    const register = providerRegister(companies);
    const rowsWith = (purpose: "clarifyQuestions" | "suggestPaths") =>
      register.filter((entry) => entry.purposes.includes(purpose)).map((entry) => entry.key);
    expect(rowsWith("clarifyQuestions")).toEqual(clarifying);
    expect(rowsWith("suggestPaths")).toEqual(suggesting);
  });

  it("English labels read exactly as the owner approved", () => {
    const en = legalCatalog("en");
    expect(en["legal.providers.purpose.suggestPaths"]).toBe(LABELS.suggestPaths);
    expect(en["legal.providers.purpose.clarifyQuestions"]).toBe(LABELS.clarifyQuestions);
  });

  it.each(LOCALES.filter(({ code }) => code !== "en").map(({ code }) => [code]))("%s: both labels are translated", (code) => {
    const catalog = legalCatalog(code);
    for (const key of ["suggestPaths", "clarifyQuestions"] as const) {
      const label = catalog[`legal.providers.purpose.${key}`];
      expect(typeof label, `${code}: ${key}`).toBe("string");
      expect(label!.trim(), `${code}: ${key}`).not.toBe("");
      expect(label, `${code}: ${key} is not the English`).not.toBe(LABELS[key]);
    }
    expect(catalog["legal.providers.purpose.suggestPaths"]).not.toBe(catalog["legal.providers.purpose.clarifyQuestions"]);
  });
});
