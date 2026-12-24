import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { legalText, sectionBody, WORD_FOR_WORD, type WordForWord } from "../support/legalText.js";

/**
 * The Privacy Policy names no company for an AI job: one paragraph in section 5 says what every AI provider in the Register
 * may do and what it receives, and the Register names the companies. It stands directly before the paragraph on web search,
 * whose provider works under other terms. Amazon stays only where it sends account emails (Amazon Simple Email Service).
 *
 * English and Romanian are pinned word for word; every one of the 35 languages has the paragraph at the same place.
 */

const draft = (code: string): string => legalText("PRIVACY", code);
const paragraphs = (body: string): string[] => body.split("\n").filter((line) => line.trim() !== "");
/** Each sentence of a text: a full stop, question or exclamation mark, then a capital letter or a bold run. */
const sentences = (text: string): string[] => text.split("\n").flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z*])/u));

/** Section 5's paragraph on the AI providers and the one on web search, word for word. */
const AI_PROVIDERS: Readonly<Record<WordForWord, string>> = {
  en: "**Our AI providers.** The AI providers in our Register run the AI models that do the AI work on this site: they write and judge a debate, and write its answer, its verdict story and its reports; before a debate starts, they may work out the language of your question and suggest questions that make yours clearer and points worth looking into; in debates that search the web, they write the short phrases for a web search and read the pages a search found; they may suggest what to dig into, and what a dig should settle; they run the checks described above; and, when a check refuses a debate, they may prepare a version without what was refused; they may offer you a wording without personal details; they may write short working notes for one another, such as what the answer must contain or what a dig should look into; and they answer you in the support chat. Any of these providers may do any of these jobs, and which one does a job may change at any time. When a provider reads web pages, it receives your question, the answer being examined, the text of those pages and, if the debate was asked for a particular thing, a line saying what that is. If a provider does not answer, we may send the same text to another provider in the Register. Under their terms, our AI providers do not train models on the text. Some do not store it; the others keep it for the periods stated under \"What is sent\" above and in the Register. We never send them your email address, your account or session identifiers, your IP address or your payment details; if you write such details yourself in a question or a message, they go with the rest of your text. A company is listed in the Register before it receives any text, and the transfer rules below apply to every one of them. The web search provider is different; the next paragraph describes it.",
  ro: "**Furnizorii noștri de IA.** Furnizorii de IA din Registrul nostru operează modelele de IA care îndeplinesc sarcinile de IA de pe acest site: scriu și evaluează o dezbatere și îi scriu răspunsul, povestea verdictului și rapoartele; înainte de începerea unei dezbateri, pot stabili în ce limbă este întrebarea dumneavoastră și pot sugera întrebări care o fac mai clară, precum și aspecte care merită analizate; în dezbaterile care caută pe web, redactează expresiile scurte pentru o căutare pe web și citesc paginile găsite de o căutare; pot sugera ce merită aprofundat și ce ar trebui să lămurească o aprofundare; efectuează verificările descrise mai sus; iar când o verificare refuză o dezbatere, pot pregăti o versiune fără ceea ce a fost refuzat; vă pot propune o formulare fără detalii personale; pot scrie unii pentru alții note scurte de lucru, de exemplu ce trebuie să cuprindă răspunsul sau ce ar trebui să cerceteze o aprofundare; și vă răspund în chatul de asistență. Oricare dintre acești furnizori poate îndeplini oricare dintre aceste sarcini, iar furnizorul care îndeplinește o sarcină se poate schimba oricând. Când un furnizor citește pagini web, primește întrebarea dumneavoastră, răspunsul examinat, textul acelor pagini și, dacă dezbaterii i s-a cerut ceva anume, un rând care spune ce s-a cerut. Dacă un furnizor nu răspunde, putem trimite același text altui furnizor din Registru. În baza condițiilor lor, furnizorii noștri de IA nu antrenează modele pe baza textului. Unii nu îl stochează; ceilalți îl păstrează pe perioadele indicate mai sus la „Ce se trimite” și în Registru. Nu le trimitem niciodată adresa dumneavoastră de e-mail, identificatorii contului sau ai sesiunii, adresa IP ori datele de plată; dacă scrieți chiar dumneavoastră astfel de detalii într-o întrebare sau într-un mesaj, ele ajung la furnizori împreună cu restul textului. O companie este inclusă în Registru înainte de a primi vreun text, iar regulile privind transferurile de mai jos se aplică fiecăreia. Furnizorul de căutare pe web este diferit; paragraful următor îl descrie."
};
const WEB_SEARCH: Readonly<Record<WordForWord, string>> = {
  en: "**Web search.** To find evidence for a debate, the models may search the web through a web search provider, which has an entry of its own in the Register. It receives the short search phrases the models write from the debate, much like the few words you would type into a search engine; they can contain words from your question. We never send it your email address, your account or session identifiers, your IP address or your payment details. Its terms let it keep these search phrases and the results, and use them for its own business, such as improving its search. The transfer rules below apply to it.",
  ro: "**Căutarea pe web.** Pentru a găsi dovezi pentru o dezbatere, modelele pot căuta pe web printr-un furnizor de căutare pe web, care are o intrare proprie în Registru. Acesta primește expresiile scurte de căutare pe care modelele le scriu pornind de la dezbatere, asemănătoare celor câteva cuvinte pe care le-ați tasta într-un motor de căutare; acestea pot conține cuvinte din întrebarea dumneavoastră. Nu îi trimitem niciodată adresa dumneavoastră de e-mail, identificatorii contului sau ai sesiunii, adresa IP ori datele de plată. Condițiile sale îi permit să păstreze aceste expresii de căutare și rezultatele și să le folosească în scopurile propriei activități, de exemplu pentru a-și îmbunătăți căutarea. Regulile privind transferurile de mai jos se aplică și în cazul său."
};
/** The other places that speak of the AI providers together, word for word. */
const SUMMARY: Readonly<Record<WordForWord, string>> = {
  en: "Your questions go to one or more of the AI providers listed in our Register, which process them mostly in the United States. Their terms do not allow them to train models on what you write.",
  ro: "Întrebările dumneavoastră sunt transmise unuia sau mai multora dintre furnizorii de IA enumerați în Registrul furnizorilor de IA, care le prelucrează în principal în Statele Unite. Condițiile lor nu le permit să antreneze modele pe ceea ce scrieți."
};
const SECTION_4: Readonly<Record<WordForWord, string>> = {
  en: "We do not use your content to train models, and the terms of our AI providers do not allow them to; section 5 says what the web search provider may do with the search phrases the models write.",
  ro: "Nu folosim conținutul dumneavoastră pentru antrenarea modelelor, iar condițiile furnizorilor noștri de IA nu le permit să o facă; secțiunea 5 arată ce poate face furnizorul de căutare pe web cu expresiile de căutare pe care le scriu modelele."
};
const REGISTER: Readonly<Record<WordForWord, string>> = {
  en: "What our AI providers receive, and for what purpose, it says once for all of them, because any of them may do any of these jobs: writing the debate's arguments and its answer, judging and checking them, writing the verdict story and the reports, suggesting what to dig into and what a dig should settle, writing the short phrases for a web search, reading the web pages a search found, working out the language of a question, suggesting clarifying questions and what to look into before a debate starts, checking a question before a debate starts, checking the synthesis of a finished debate, checking a debate's public text before it goes public, checking a report made with the Report button, preparing a version of a debate without what a check refused, offering a wording without personal details, writing short working notes for the other AIs, or answering you in the support chat. The web search provider, which searches the web for evidence, has an entry of its own. For each provider it states its legal entity and country of establishment; the countries or regions where it processes;",
  ro: "Ce primesc furnizorii noștri de IA și în ce scop, Registrul arată o singură dată pentru toți, deoarece oricare dintre ei poate îndeplini oricare dintre aceste sarcini: redactarea argumentelor dezbaterii și a răspunsului ei, evaluarea și verificarea acestora, redactarea poveștii verdictului și a rapoartelor, sugerarea a ceea ce merită aprofundat și a ceea ce ar trebui să lămurească o aprofundare, redactarea expresiilor scurte pentru o căutare pe web, citirea paginilor web găsite de o căutare, stabilirea limbii în care este scrisă o întrebare, sugerarea de întrebări de clarificare și a ceea ce merită cercetat înainte de începerea unei dezbateri, verificarea unei întrebări înainte de începerea unei dezbateri, verificarea sintezei unei dezbateri încheiate, verificarea textului public al unei dezbateri înainte ca aceasta să devină publică, verificarea unei raportări făcute cu butonul Raportare, pregătirea unei versiuni a dezbaterii fără ceea ce a refuzat o verificare, propunerea unei formulări fără detalii personale, redactarea unor note scurte de lucru pentru celelalte sisteme de IA sau răspunsul la mesajele dumneavoastră în chatul de asistență. Furnizorul de căutare pe web, care caută dovezi pe web, are o intrare proprie. Pentru fiecare furnizor, Registrul precizează entitatea juridică și țara de stabilire; țările sau regiunile în care prelucrează;"
};
const TRAINING: Readonly<Record<WordForWord, string>> = {
  en: "The terms of our AI providers do not allow them to use your content to train or improve their models. We have checked this in the terms each of them publishes for its customers; the Register shows the result for each provider, and when we checked. Web search is different, and the paragraph on web search above says how.",
  ro: "Condițiile furnizorilor noștri de IA nu le permit să utilizeze conținutul dumneavoastră pentru antrenarea sau îmbunătățirea modelelor lor. Am verificat acest lucru în condițiile pe care fiecare dintre ei le publică pentru clienții săi; Registrul arată rezultatul pentru fiecare furnizor și când am verificat. Căutarea pe web este diferită, iar paragraful despre căutarea pe web de mai sus arată în ce fel."
};
const TRANSFERS: Readonly<Record<WordForWord, string>> = {
  en: "The Register names the mechanism for each provider: for most of them it is the standard contractual clauses, which are part of their terms. Where our contract is with a provider's company in the European Union and that company sends the text to another company of its group outside the European Union, it relies on the European Commission's standard contractual clauses or an adequacy decision. We send no text to a provider whose mechanism we have not confirmed.",
  ro: "Registrul indică mecanismul fiecărui furnizor: pentru cei mai mulți, acesta constă în clauzele contractuale standard, care fac parte din condițiile lor. Atunci când contractul nostru este încheiat cu o companie a furnizorului din Uniunea Europeană, iar aceasta trimite textul unei alte companii din grupul său aflate în afara Uniunii Europene, ea se bazează pe clauzele contractuale standard ale Comisiei Europene sau pe o decizie privind caracterul adecvat. Nu trimitem text unui furnizor al cărui mecanism nu l-am confirmat."
};
/**
 * Every English sentence that names Amazon: the ones on emails, which Amazon Simple Email Service sends (account emails,
 * and the report when the person asks for it by email), and nothing else since both texts started again at 1.0 (owner's
 * decision of 4 December 2026), when the change summaries that named it left.
 */
const AMAZON_SENTENCES = [
  "Amazon Simple Email Service, under our contract with Amazon Web Services EMEA SARL in Luxembourg, sends account emails, including the 6-digit codes for signing in or confirming an action, the notice of a sign-in made with such a code, and the emails that tell you of a moderation decision or answer a report you made: they say what was done, when, the rule we relied on and how to challenge it, with a link, and the facts and the words stay in your account; where Amazon handles that data in the United States, the transfer relies on the EU standard contractual clauses in Amazon's data-processing terms.",
  "When you ask for your report by email, Amazon Simple Email Service also carries the report itself, as a PDF attached to the email, to your account's address.",
  "Cloudflare runs the bot check on its own network, and Amazon may handle account emails in the United States.",
];

/** Promises that stand alone: what never goes to a provider, the dates in the Register, where a text is processed, the saved help chats, what the AIs read for a dig. */
const PROMISES: Readonly<Record<WordForWord, readonly string[]>> = {
  en: [
    "We never send a provider your email address, your account or session identifiers, your IP address or your payment details; if you write such details yourself in a question or a message, they go with the rest of your text.",
    "The Register notes each company added or removed, with the date, so you can always see who may receive your text.",
    "Each AI provider processes the text it receives in the countries or regions the Register names for it, mostly the United States; some may also process it in Europe, Asia, Australia or other places where they work.",
    "What the AI provider may keep is in section 5",
    "When someone digs into a public debate, the AIs read the public debate, with the notes our AIs made about it, which are stored with the page but not shown on it; what that person wrote; what the AIs found in that person's earlier digs into it, and in this dig so far; and, when the dig searches the web, the web pages it found."
  ],
  ro: [
    "Nu trimitem niciodată unui furnizor adresa dumneavoastră de e-mail, identificatorii contului sau ai sesiunii, adresa IP ori datele de plată; dacă scrieți chiar dumneavoastră astfel de detalii într-o întrebare sau într-un mesaj, ele ajung la furnizor împreună cu restul textului.",
    "Registrul consemnează fiecare companie adăugată sau eliminată, împreună cu data, astfel încât puteți vedea întotdeauna cine poate primi textul dumneavoastră.",
    "Fiecare furnizor de IA prelucrează textul primit în țările sau regiunile pe care Registrul le indică pentru el, în principal Statele Unite; unii îl pot prelucra și în Europa, Asia, Australia sau în alte locuri în care lucrează.",
    "Ce poate păstra furnizorul de IA se află în secțiunea 5",
    "Când cineva aprofundează o dezbatere publică, sistemele de IA citesc dezbaterea publică, împreună cu notele pe care le-au făcut despre ea sistemele noastre de IA, care sunt păstrate odată cu pagina, dar nu sunt afișate pe ea; ce a scris acea persoană; ce au găsit sistemele de IA în aprofundările ei anterioare ale acestei dezbateri și, până în acel moment, în aprofundarea de acum; iar când aprofundarea caută pe web, paginile web găsite."
  ]
};
/** Annex B, the parts for Australia and Japan: where the providers are, and that some may also process a text elsewhere. */
const ELSEWHERE: Readonly<Record<WordForWord, readonly string[]>> = {
  en: ["and the Register names each AI provider's countries; some AI providers may also process it elsewhere, as section 5 says;", "located in the United States, EU countries and the United Kingdom (some AI providers may also process it elsewhere, as section 5 says)"],
  ro: ["iar Registrul indică țările fiecărui furnizor de IA; unii furnizori de IA le pot prelucra și în alte locuri, așa cum arată secțiunea 5;", "situați în Statele Unite, în țări din UE și în Regatul Unit (unii furnizori de IA le pot prelucra și în alte locuri, așa cum arată secțiunea 5)"]
};

describe("Privacy Policy: the AI providers are described once, for all of them", () => {
  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: in the approved words, at the approved places", (code) => {
    const text = draft(code);
    for (const words of [AI_PROVIDERS, WEB_SEARCH, SUMMARY, SECTION_4, REGISTER, TRAINING, TRANSFERS].map((entry) => entry[code])) {
      expect(text.split(words), words.slice(0, 60)).toHaveLength(2);
    }
    expect(paragraphs(text).find((line) => line.startsWith("**In short.**")), "the summary").toContain(SUMMARY[code]);
    expect(sectionBody(text, 4), "section 4").toContain(SECTION_4[code]);
    const five = paragraphs(sectionBody(text, 5));
    const at = five.indexOf(AI_PROVIDERS[code]);
    expect(at, "a paragraph of its own, right after what is sent").toBe(1);
    expect(five[at + 1], "directly before web search").toBe(WEB_SEARCH[code]);
    expect(five[at + 2], "then what the Register says of every provider").toContain(REGISTER[code]);
    expect(five[at + 3]!.startsWith("**"), "the training paragraph").toBe(true);
    expect(five[at + 3], "the training paragraph").toContain(TRAINING[code]);
    expect(five[at + 4], "the transfers paragraph").toContain(TRANSFERS[code]);
  });

  it("English section 14 ends on the last-updated sentence alone", () => {
    expect(paragraphs(sectionBody(draft("en"), 14)).at(-1)!.startsWith("This policy was last updated on "), "section 14's last paragraph").toBe(true);
    expect(paragraphs(sectionBody(draft("en"), 14)).at(-1), "and nothing after it").not.toContain("replaced version");
  });

  it("English names Amazon only where it sends account emails, never as serving a model or as an AI provider", () => {
    expect(sentences(draft("en")).filter((sentence) => sentence.includes("Amazon"))).toEqual(AMAZON_SENTENCES);
  });

  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: the parts for Australia and Japan say, as section 5 does, that a text may be processed elsewhere", (code) => {
    const text = draft(code);
    for (const words of ELSEWHERE[code]) expect(text.split(words), words.slice(0, 60)).toHaveLength(2);
  });

  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: each promise that stands alone, word for word, once", (code) => {
    const text = draft(code);
    for (const words of PROMISES[code]) expect(text.split(words), words.slice(0, 60)).toHaveLength(2);
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: the same paragraphs in section 5 as English, and Amazon named as in English", (code) => {
    const text = draft(code);
    const five = paragraphs(sectionBody(text, 5));
    expect(five, `${code}: one paragraph for all AI providers, none for a single one`).toHaveLength(paragraphs(sectionBody(draft("en"), 5)).length);
    for (const at of [0, 1, 2, 3, 4, 5]) expect(five[at]!.startsWith("**"), `${code}: paragraph ${at} opens with a bold lead-in`).toBe(true);
    // Company names are not translated, so each language names Amazon as often as English: the e-mail sentences.
    expect(text, `${code}: no Amazon Bedrock`).not.toContain("Amazon Bedrock");
    expect(text.match(/Amazon/gu), `${code}: Amazon, 6 times`).toHaveLength(6);
  });
});
