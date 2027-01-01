import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { legalText, sectionBody, WORD_FOR_WORD, type WordForWord } from "../support/legalText.js";

/**
 * The Terms of Service name no company for an AI job: one paragraph in section 8 says what every AI provider in the Provider
 * Register may do and what it receives. It stands directly before the paragraph on web search. Amazon is named nowhere.
 *
 * English and Romanian are pinned word for word; every one of the 35 languages has the paragraph at the same place.
 */

const draft = (code: string): string => legalText("TERMS", code);
const paragraphs = (body: string): string[] => body.split("\n").filter((line) => line.trim() !== "");

/** Section 8's paragraph on the AI providers and the one on web search, word for word. */
const AI_PROVIDERS: Readonly<Record<WordForWord, string>> = {
  en: "**Our AI providers.** The AI providers in our Provider Register run the AI models that do the AI work on this site: they write and judge a debate, and write its answer, its verdict story and its reports; before a debate starts, they may work out the language of your question and suggest questions that make yours clearer and points worth looking into; in debates that search the web, they write the short phrases for a web search and read the pages a search found; they may suggest what to dig into, and what a dig should settle; they run the checks this section describes: of a question before a debate starts, of a finished debate's synthesis, of a text before it goes public and of a report made with the Report button on a public debate; and, when a check refuses a debate, they may prepare a version without what was refused; they may offer you a wording without personal details; they may write short working notes for one another, such as what the answer must contain or what a dig should look into; and they answer you in the support chat. Any of these providers may do any of these jobs, and which one does a job may change at any time. When a provider reads web pages, it receives your question, the answer being examined, the text of those pages and, if the debate was asked for a particular thing, a line saying what that is. If a provider does not answer, we may send the same text to another provider in the Register. Under their terms, our AI providers do not train models on the text. Some do not store it; the others keep it for the periods the Register states. We never send them your email address, your account identifiers, your session records, your IP address or your payment details; if you write such details yourself, they go with the rest of your text. The web search provider is different; the next paragraph describes it.",
  ro: "**Furnizorii noștri de IA.** Furnizorii de IA din Registrul furnizorilor de IA operează modelele de IA care îndeplinesc sarcinile de IA de pe acest site: scriu și evaluează o dezbatere și îi scriu răspunsul, povestea verdictului și rapoartele; înainte de începerea unei dezbateri, pot stabili în ce limbă este întrebarea dumneavoastră și pot sugera întrebări care o fac mai clară, precum și aspecte care merită analizate; în dezbaterile care caută pe web, redactează expresiile scurte pentru o căutare pe web și citesc paginile găsite de o căutare; pot sugera ce merită aprofundat și ce ar trebui să lămurească o aprofundare; efectuează verificările descrise în această secțiune: a întrebării înainte de începerea unei dezbateri, a sintezei unei dezbateri încheiate, a unui text înainte ca acesta să devină public și a unei raportări făcute cu butonul Raportare la o dezbatere publică; iar când o verificare refuză o dezbatere, pot pregăti o versiune fără ceea ce a fost refuzat; vă pot propune o formulare fără detalii personale; pot scrie unii pentru alții note scurte de lucru, de exemplu ce trebuie să cuprindă răspunsul sau ce ar trebui să cerceteze o aprofundare; și vă răspund în chatul de asistență. Oricare dintre acești furnizori poate îndeplini oricare dintre aceste sarcini, iar furnizorul care îndeplinește o sarcină se poate schimba oricând. Când un furnizor citește pagini web, primește întrebarea dumneavoastră, răspunsul examinat, textul acelor pagini și, dacă dezbaterii i s-a cerut ceva anume, un rând care spune ce s-a cerut. Dacă un furnizor nu răspunde, putem trimite același text altui furnizor din Registru. În baza condițiilor lor, furnizorii noștri de IA nu antrenează modele pe baza textului. Unii nu îl stochează; ceilalți îl păstrează pe perioadele indicate în Registru. Nu le trimitem niciodată adresa dumneavoastră de e-mail, identificatorii contului, înregistrările sesiunilor, adresa IP sau datele de plată; dacă scrieți chiar dumneavoastră astfel de detalii, ele ajung la furnizori împreună cu restul textului. Furnizorul de căutare pe web este diferit; paragraful următor îl descrie."
};
const WEB_SEARCH: Readonly<Record<WordForWord, string>> = {
  en: "**Web search.** To find evidence for a debate, the models may search the web through a web search provider, which has an entry of its own in the Provider Register. What it receives is the short search phrases the models write from the debate, much like the few words you would type into a search engine; they can contain words from your question. We never send it your email address, your account identifiers, your session records or your payment details. Its terms let it keep these search phrases and the results, and use them for its own business, such as improving its search.",
  ro: "**Căutarea pe web.** Pentru a găsi dovezi pentru o dezbatere, modelele pot căuta pe web printr-un furnizor de căutare pe web, care are o intrare proprie în Registrul furnizorilor de IA. Acesta primește expresiile scurte de căutare pe care modelele le scriu pornind de la dezbatere, asemănătoare celor câteva cuvinte pe care le-ați tasta într-un motor de căutare; acestea pot conține cuvinte din întrebarea dumneavoastră. Nu îi trimitem niciodată adresa dumneavoastră de e-mail, identificatorii contului, înregistrările sesiunilor sau datele de plată. Condițiile sale îi permit să păstreze aceste expresii de căutare și rezultatele și să le folosească în scopurile propriei activități, de exemplu pentru a-și îmbunătăți căutarea."
};
/** The other places that speak of the AI providers together, word for word. */
const SUMMARY: Readonly<Record<WordForWord, string>> = {
  en: "Text you submit is sent to one or more of the AI providers listed in our Provider Register, which process it mostly in the United States. Their terms do not allow them to train models on what you write.",
  ro: "Textul pe care îl transmiteți este trimis unuia sau mai multora dintre furnizorii de IA enumerați în Registrul furnizorilor de IA, care îl prelucrează în principal în Statele Unite. Condițiile lor nu le permit să antreneze modele pe ceea ce scrieți."
};
const TRAINING: Readonly<Record<WordForWord, string>> = {
  en: "The terms of our AI providers do not allow them to use your content to train or improve their models either. We have checked this in the terms each of them publishes for its customers; the Provider Register shows the result for each provider, and when we checked. Web search is different; the paragraph on it below says how.",
  ro: "Nici condițiile furnizorilor noștri de IA nu le permit acestora să utilizeze conținutul dumneavoastră pentru antrenarea sau îmbunătățirea modelelor lor. Am verificat acest lucru în condițiile pe care fiecare dintre ei le publică pentru clienții săi; Registrul furnizorilor de IA arată rezultatul pentru fiecare furnizor și când am verificat. Căutarea pe web este diferită; paragraful dedicat acesteia de mai jos arată în ce fel."
};
const REGISTER: Readonly<Record<WordForWord, string>> = {
  en: "It says once, for all our AI providers, what they receive and why, because any of them may do any of the AI jobs. It lists each provider we may use: its legal entity and country; where it processes;",
  ro: "Acesta arată o singură dată, pentru toți furnizorii noștri de IA, ce primesc și de ce, deoarece oricare dintre ei poate îndeplini oricare dintre sarcinile de IA. Enumeră fiecare furnizor pe care îl putem utiliza: entitatea juridică și țara sa; unde efectuează prelucrarea;"
};

/** Every thing the Terms promise never to send to an AI provider, and how the sentence that promises it begins. */
const NEVER_SENT: Readonly<Record<WordForWord, Readonly<{ opens: string; things: readonly string[] }>>> = {
  en: { opens: "We never send them ", things: ["your email address", "your account identifiers", "your session records", "your IP address", "your payment details"] },
  ro: { opens: "Nu le trimitem niciodată ", things: ["adresa dumneavoastră de e-mail", "identificatorii contului", "înregistrările sesiunilor", "adresa IP", "datele de plată"] }
};
/** Promises that stand alone: what never goes to a provider. */
const PROMISES: Readonly<Record<WordForWord, readonly string[]>> = {
  en: [
    "We never send it your email address, your account identifiers, your session records or your payment details; if you write such details yourself, they go with the rest of your text."
  ],
  ro: [
    "Nu îi trimitem niciodată adresa dumneavoastră de e-mail, identificatorii contului, înregistrările sesiunilor sau datele de plată; dacă scrieți chiar dumneavoastră astfel de detalii, ele ajung la furnizor împreună cu restul textului."
  ]
};
/** Annex A, the part for Japan: where the providers are, and that some may also process a text elsewhere. */
const ELSEWHERE: Readonly<Record<WordForWord, readonly string[]>> = {
  en: ["to AI providers in the United States and the European Union (some may also process it elsewhere, as our Privacy Policy says)"],
  ro: ["furnizorilor de IA din Statele Unite și din Uniunea Europeană (unii îl pot prelucra și în alte locuri, așa cum arată Politica noastră de confidențialitate)"]
};

describe("Terms of Service: the AI providers are described once, for all of them", () => {
  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: in the approved words, at the approved places", (code) => {
    const text = draft(code);
    for (const words of [AI_PROVIDERS, WEB_SEARCH, SUMMARY, TRAINING, REGISTER].map((entry) => entry[code])) {
      expect(text.split(words), words.slice(0, 60)).toHaveLength(2);
    }
    expect(paragraphs(text).find((line) => line.startsWith("**In short.**")), "the summary").toContain(SUMMARY[code]);
    const eight = paragraphs(sectionBody(text, 8));
    expect(eight.some((line) => line.includes(TRAINING[code])), "the training paragraph, in section 8").toBe(true);
    const at = eight.indexOf(AI_PROVIDERS[code]);
    expect(at, "a paragraph of its own").toBeGreaterThan(0);
    expect(eight[at + 1], "directly before web search").toBe(WEB_SEARCH[code]);
    expect(eight[at + 2], "then the Register").toContain(REGISTER[code]);
  });

  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: the part for Japan says that a text may be processed elsewhere", (code) => {
    const text = draft(code);
    for (const words of ELSEWHERE[code]) expect(text.split(words), words.slice(0, 60)).toHaveLength(2);
  });

  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: each promise that stands alone, word for word, once", (code) => {
    const text = draft(code);
    for (const words of PROMISES[code]) expect(text.split(words), words.slice(0, 60)).toHaveLength(2);
  });

  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: names each thing that never goes to an AI provider", (code) => {
    const paragraph = paragraphs(sectionBody(draft(code), 8)).find((line) => line.startsWith(AI_PROVIDERS[code].slice(0, 20)))!;
    const { opens, things } = NEVER_SENT[code];
    expect(paragraph.split(opens), "one sentence promises it").toHaveLength(2);
    const promised = paragraph.split(opens)[1]!.split(/[;.]/u)[0]!;
    for (const thing of things) expect(promised, thing).toContain(thing);
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: the same paragraphs in section 8 as English, and no Amazon", (code) => {
    const text = draft(code);
    const english = paragraphs(sectionBody(draft("en"), 8));
    const eight = paragraphs(sectionBody(text, 8));
    expect(eight, `${code}: one paragraph for all AI providers, none for a single one`).toHaveLength(english.length);
    expect(eight.map((line) => line.startsWith("**")), `${code}: the same paragraphs open with a bold lead-in`).toEqual(english.map((line) => line.startsWith("**")));
    // The paragraph on the AI providers stands where English has it; "IP" is written the same in every language.
    const at = english.findIndex((line) => line.startsWith("**Our AI providers.**"));
    expect(eight[at], `${code}: the AI providers never receive the IP address`).toContain("IP");
    // Company names are not translated, so no language names Amazon, as English does not.
    expect(text, `${code}: no Amazon`).not.toContain("Amazon");
  });
});
