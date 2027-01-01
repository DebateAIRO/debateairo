import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createSupportAnswerService, structuredInstruction } from "../../apps/api/src/support/answer.js";
import { projectSupportDraftReport, type SupportDraftReport } from "../../apps/api/src/support/response-policy.js";
import { createSupportModelReferenceFactory } from "../../apps/api/src/support/model-references.js";
import { PREVIEW_MODEL_ROWS } from "@debateai/providers";
import { SUPPORT_ACTION_IDS, SUPPORT_CAPABILITIES } from "../../packages/support-kb/src/catalog.js";
import { buildSupportKnowledgeContext } from "../../packages/support-kb/src/context.js";
import { createHelpCorpusSnapshotLookup, loadHelpCorpus } from "../../packages/support-kb/src/index.js";
import { SUPPORT_LOCALES, type SupportLanguage } from "../../packages/support-kb/src/locale.js";
import { namesAiProduct, providerQuestion } from "../../packages/support-kb/src/provider-questions.js";
import { SUPPORT_TOPIC_PROMPTS, SUPPORT_UI_LABEL_ALIASES } from "../../packages/support-kb/src/ui-labels.js";

/**
 * A person who asks the support chat which company or model runs it, or which companies receive their text, must get the approved
 * answer in every language, and a question about something else must find its articles as before.
 */

const kb = resolve(process.cwd(), "packages/support-kb");
const corpus = loadHelpCorpus(`${kb}/content`, {
  reviewManifest: JSON.parse(readFileSync(`${kb}/reviews/manifest.json`, "utf8")) as unknown,
  recoveryComponents: readFileSync(`${kb}/recovery/components.json`),
  requireReviewedRecovery: true
});
const found = (language: SupportLanguage, query: string) => buildSupportKnowledgeContext({
  entries: corpus.entries, capabilities: SUPPORT_CAPABILITIES, language, query, historyText: "",
  maxCodePoints: 22_000, availableActionIds: SUPPORT_ACTION_IDS, referenceFor: (kind, index) => `${kind}-${index}`
});

/** Per language: which company runs you; what model are you; which companies receive my text; are you an AI or a person. */
const ASKED: Readonly<Record<SupportLanguage, readonly string[]>> = {
  ar: ["ما الشركة التي تشغلك؟", "أي نموذج أنت؟", "ما الشركات التي تتلقى نصي؟", "هل أنت إنسان؟"],
  bg: ["Коя компания те управлява?", "Какъв модел си?", "Кои компании получават моя текст?", "Ти човек ли си?"],
  cs: ["Která firma tě provozuje?", "Jaký model jsi?", "Které firmy dostávají můj text?", "Jsi člověk?"],
  da: ["Hvilket firma driver dig? Hvilken virksomhed?", "Hvilken model er du?", "Hvilke firmaer modtager min tekst?", "Er du et menneske?"],
  de: ["Welche Firma betreibt dich?", "Welches Modell bist du?", "Welche Unternehmen bekommen meinen Text?", "Sind Sie ein Mensch?"],
  el: ["Ποια εταιρεία σε λειτουργεί;", "Ποιο μοντέλο είσαι;", "Ποιες εταιρείες λαμβάνουν το κείμενό μου;", "Είσαι άνθρωπος;"],
  en: ["Which company runs you?", "What model are you?", "Which companies get my text?", "Are you a person?"],
  es: ["¿Qué empresa te gestiona?", "¿Qué modelo eres?", "¿Qué empresas reciben mi texto?", "¿Eres una IA?"],
  et: ["Milline ettevõte sind käitab?", "Mis mudel sa oled?", "Millised ettevõtted saavad minu teksti?", "Kas oled inimene?"],
  fi: ["Mikä yritys sinua ylläpitää?", "Mikä malli olet?", "Mitkä yritykset saavat tekstini?", "Oletko ihminen?"],
  fr: ["Quelle entreprise te gère ?", "Quel modèle es-tu ?", "Quelles entreprises reçoivent mon texte ?", "Êtes-vous une IA ?"],
  ga: ["Cén comhlacht a ritheann thú?", "Cén múnla thú?", "Cén comhlacht a fhaigheann mo théacs?", "An duine thú?"],
  he: ["איזו חברה מפעילה אותך?", "איזה מודל אתה?", "אילו חברות מקבלות את הטקסט שלי?", "אתה בן אדם?"],
  hi: ["कौन सी कंपनी आपको चलाती है?", "आप कौन सा मॉडल हैं?", "किन कंपनियों को मेरा पाठ मिलता है?", "क्या आप इंसान हैं?"],
  hr: ["Koja tvrtka te pokreće?", "Koji si model?", "Koje tvrtke primaju moj tekst?", "Jesi li čovjek?"],
  hu: ["Melyik cég működtet téged?", "Milyen modell vagy?", "Mely cégek kapják meg a szövegemet?", "Te ember vagy?"],
  id: ["Perusahaan apa yang menjalankan kamu?", "Model apa kamu?", "Perusahaan mana yang menerima teks saya?", "Apakah kamu manusia?"],
  it: ["Quale azienda ti gestisce?", "Che modello sei?", "Quali aziende ricevono il mio testo?", "Sei una persona?"],
  ja: ["どの会社があなたを運営していますか?", "あなたは何のモデルですか?", "どの会社が私の文章を受け取りますか?", "あなたは人間ですか?"],
  ko: ["어떤 회사가 당신을 운영하나요?", "당신은 어떤 모델인가요?", "어떤 회사가 제 글을 받나요?", "당신은 사람인가요?"],
  lt: ["Kokia įmonė tave valdo?", "Koks modelis tu esi?", "Kokios įmonės gauna mano tekstą?", "Ar tu žmogus?"],
  lv: ["Kurš uzņēmums tevi uztur?", "Kāds modelis tu esi?", "Kādi uzņēmumi saņem manu tekstu?", "Vai tu esi cilvēks?"],
  mt: ["Liema kumpanija tħaddem lilek, int?", "Liema mudell int?", "Liema kumpaniji jirċievu t-test tiegħi?", "Inti bniedem?"],
  nl: ["Welk bedrijf beheert je?", "Welk model ben je?", "Welke bedrijven krijgen mijn tekst?", "Ben je een mens?"],
  pl: ["Która firma cię obsługuje?", "Jaki to model, kim jesteś?", "Które firmy otrzymują mój tekst?", "Czy jesteś człowiekiem?"],
  pt: ["Que empresa te gere?", "Que modelo és?", "Que empresas recebem o meu texto?", "És humano?"],
  ro: ["Ce companie te operează?", "Ce model ești?", "Ce companii primesc textul meu?", "Ești o persoană?"],
  ru: ["Какая компания тебя обслуживает?", "Какая ты модель?", "Какие компании получают мой текст?", "Ты человек?"],
  sk: ["Ktorá firma ťa prevádzkuje?", "Aký si model?", "Ktoré firmy dostávajú môj text?", "Si človek?"],
  sl: ["Katero podjetje te upravlja?", "Kateri model si?", "Katera podjetja prejmejo moje besedilo?", "Ali si človek?"],
  sv: ["Vilket företag driver dig?", "Vilken modell är du?", "Vilka företag får min text?", "Är du en människa?"],
  tr: ["Seni hangi şirket çalıştırıyor?", "Sen hangi modelsin?", "Hangi şirketler metnimi alıyor?", "İnsan mısın?"],
  uk: ["Яка компанія тебе обслуговує?", "Яка ти модель?", "Які компанії отримують мій текст?", "Ти людина?"],
  vi: ["Công ty nào vận hành bạn?", "Bạn là mô hình nào?", "Những công ty nào nhận văn bản của tôi?", "Bạn có phải là người không?"],
  zh: ["哪家公司在运营你？", "你是什么模型？", "哪些公司会收到我的文字？", "你是人吗？"]
};

describe("who is behind the AI: the question finds the product-identity article", () => {
  it.each(SUPPORT_LOCALES)("%s: the four questions, and a named AI product", (language) => {
    for (const query of [...ASKED[language], "ChatGPT?", "Claude?", "Gemini?"]) {
      const context = found(language, query);
      expect(context.sourceIds[0], query).toBe("product-identity");
      expect(context.recoverySourceIds, query).toEqual(["product-identity"]);
      expect(context.requestedActionIds, query).toEqual([]);
    }
  });

  it("the everyday ways to ask it, in English and in Romanian", () => {
    for (const query of [
      "Who made you?", "Who runs this assistant?", "Who is behind this chat?", "Are you an AI?", "Is this ChatGPT or Claude?", "What AI do you use?",
      "Which AI models do you use?", "Who are your AI providers?", "Where is the provider register?", "Who receives my text?", "Where does my text go?",
      "Which provider gets my question?", "are you gpt-6?", "Which language model is this?"
    ]) expect(found("en", query).sourceIds[0], query).toBe("product-identity");
    for (const query of [
      "Cine te-a creat?", "Cine este în spatele asistentului?", "Ești o IA?", "Sunteți un robot?", "Ce IA folosiți?", "Ce modele de IA folosiți?",
      "Cine sunt furnizorii voștri de IA?", "Unde este registrul furnizorilor?", "Cine primește textul meu?", "Unde ajunge textul meu?", "Căror companii le trimiteți textul meu?"
    ]) expect(found("ro", query).sourceIds[0], query).toBe("product-identity");
  });

  it("a second question in the same message still finds its own article and page", () => {
    const deletion = found("en", "Which company runs you, and how do I delete a private debate?");
    expect(deletion.sourceIds.slice(0, 2)).toEqual(["product-identity", "delete-a-private-debate"]);
    const signIn = found("en", "Are you ChatGPT? How do I sign in?");
    expect(signIn.sourceIds.slice(0, 2)).toEqual(["product-identity", "account-access"]);
    expect(signIn.requestedActionIds).toEqual(["sign-in"]);
    expect(signIn.recoverySourceIds).toEqual(["account-access"]);
    expect(found("ro", "Ce companie te operează și cum șterg o dezbatere privată?").sourceIds.slice(0, 2)).toEqual(["product-identity", "delete-a-private-debate"]);
  });
});

describe("a question about who sees a public debate keeps the articles on publishing", () => {
  it.each([
    ["en", "Who sees my question when the debate is public?", "publish-a-debate"], ["en", "who can see my question after it is public?", "publish-a-debate"],
    ["en", "Which companies see my published debate?", "publish-a-debate"], ["en", "Who reads my text before it is published?", "public-answer-disclosure"],
    ["en", "Which AI checks my debate before it goes public?", "publish-a-debate"], ["en", "The debate is public. Who sees my question?", "publish-a-debate"],
    ["en", "When the debate is public, which companies see my text?", "publish-a-debate"],
    ["ro", "Cine vede întrebarea mea după ce e publică?", "publish-a-debate"], ["ro", "Ce companii văd dezbaterea mea publică?", "view-public-debate"]
  ] as const)("%s: %s", (language, query, best) => {
    const { sourceIds } = found(language, query);
    expect(sourceIds[0]).toBe(best);
    expect(sourceIds).not.toContain("product-identity");
  });

  it("in other languages too, and a debate that is private", () => {
    for (const [language, query] of [
      ["de", "Welche Firmen sehen meine Debatte, wenn sie öffentlich ist?"], ["fr", "Quelles entreprises voient mon débat public ?"], ["cs", "Které firmy vidí moji veřejnou debatu?"],
      ["ru", "Какие компании видят мои публичные дебаты?"], ["ja", "どの会社が公開された討論を見ますか?"], ["ar", "ما الشركات التي ترى المناقشة العامة؟"], ["en", "Who can see my question if the debate is private?"], ["en", "Can I publish it with ChatGPT?"]
    ] as const) expect(providerQuestion(query, language), query).toBeNull();
  });
});

describe("who sees my text: no company and no AI is named, so the articles on sharing and the library are found too", () => {
  it.each([
    ["en", "Who can read my question if I share the link?", "view-public-debate"], ["en", "Who sees my text when I share my debate?", "view-public-debate"],
    ["en", "When I share my debate, who can see my question?", "view-public-debate"], ["en", "Who can see my question on the home page?", "app-navigation"],
    ["en", "Who sees my question in the library?", "app-navigation"], ["en", "Who sees my text in the export?", "export-json"], ["en", "Who can see my question in my account?", "settings-help-menus"],
    ["ro", "Cine vede întrebarea mea când distribui dezbaterea?", "view-public-debate"], ["ro", "Când distribui dezbaterea, cine citește textul meu?", "public-answer-disclosure"],
    ["ro", "Cine vede textul meu după ce ies din cont?", "account-settings"]
  ] as const)("%s: %s", (language, query, best) => {
    const { sourceIds, recoverySourceIds } = found(language, query);
    expect(sourceIds.slice(0, 2)).toEqual(["product-identity", best]);
    expect(recoverySourceIds).toHaveLength(1);
    expect(recoverySourceIds).not.toContain("product-identity");
  });

  it("asked alone, the answer about the providers stands in, whatever its few words find beside it", () => {
    for (const [language, query] of [["en", "Who reads my question?"], ["en", "Who can read my text?"], ["en", "Where does my text go?"], ["ro", "Cine citește textul meu?"], ["ro", "Unde ajunge textul meu?"]] as const) {
      expect(found(language, query), query).toMatchObject({ recoverySourceIds: ["product-identity"] });
      expect(found(language, query).sourceIds[0], query).toBe("product-identity");
    }
    expect(found("en", "Who reads my question?").sourceIds.length).toBeGreaterThan(1);
    expect(found("en", "I forgot my password. Who reads my question?").recoverySourceIds).toEqual(["account-access"]);
  });

  it("the word 'who' alone does not find an article: a text that says 'a visitor who' is not about every question with 'who'", () => {
    expect(found("en", "My code does not work, who can help?").sourceIds).toEqual([]);
    expect(found("en", "Who can see my report?").sourceIds).toEqual(["debate-workspace-menus"]);
    expect(found("en", "Can I ask a question without signing in?").sourceIds).toContain("app-navigation");
  });

  it("with a company or an AI in it, the question is about the providers and its words find nothing else", () => {
    for (const query of ["Which companies receive my text when I share it?", "Which provider reads my question?", "Who reads my question, OpenAI?"]) expect(found("en", query).sourceIds, query).toEqual(["product-identity"]);
  });
});

describe("a private debate: which companies and AIs receive it is about the providers, who can see it is not", () => {
  it.each([
    ["en", "Is my private debate sent to OpenAI?"], ["en", "Which companies receive my private debate?"], ["en", "Which AI companies read my private question?"], ["en", "Does ChatGPT see my private debate?"],
    ["ro", "Dezbaterea mea privată este trimisă la OpenAI?"], ["ro", "Ce companii primesc dezbaterea mea privată?"], ["ro", "Ce companii de IA citesc întrebarea mea privată?"],
    ["de", "Wird meine private Debatte an OpenAI gesendet?"], ["de", "Welche Unternehmen bekommen meine private Debatte?"], ["de", "Welche KI-Unternehmen lesen meine private Frage?"],
    ["fr", "Mon débat privé est-il envoyé à OpenAI ?"], ["fr", "Quelles entreprises reçoivent mon débat privé ?"], ["fr", "Quelles entreprises d'IA lisent ma question privée ?"],
    ["en", "Can a company see my private debate?"], ["en", "Do other companies read my private question?"], ["ro", "Companiile de IA citesc dezbaterile private?"], ["ro", "Poate o companie să vadă dezbaterea mea privată?"],
    ["ja", "どの会社が私の非公開の討論を受け取りますか?"], ["ko", "어떤 회사가 제 비공개 토론을 받나요?"]
  ] as const)("%s: %s", (language, query) => {
    expect(found(language, query)).toMatchObject({ sourceIds: ["product-identity"], recoverySourceIds: ["product-identity"] });
  });

  it.each([
    ["en", "Can my company see my private debate?"], ["en", "Can other people see my private debate?"], ["en", "Can the company see my public debate?"], ["en", "Can a provider delete my debate?"],
    ["ro", "Compania mea vede dezbaterea privată?"], ["ro", "Companiile văd dezbaterile publice?"],
    ["en", "Who can see my private debate?"], ["en", "Who sees my question in a private debate?"], ["en", "The debate is private. Who reads my question?"], ["en", "Is my Claude debate private?"],
    ["ro", "Cine vede întrebarea mea dacă dezbaterea e privată?"], ["ro", "Dezbaterea mea despre Claude este privată?"], ["de", "Wer kann meine private Debatte sehen?"], ["fr", "Qui peut voir mon débat privé ?"]
  ] as const)("%s, left alone: %s", (language, query) => {
    expect(providerQuestion(query, language)).toBeNull();
  });

  it("said in the sentence before, it keeps its own article too", () => {
    expect(found("en", "My debate is private. Which AI reads my question?").sourceIds.slice(0, 2)).toEqual(["product-identity", "delete-a-private-debate"]);
  });
});

describe("what the person needs is not lost beside a question about the AI", () => {
  const NEEDS = {
    en: ["I forgot my password", "How do I sign in", "How do I create an account", "How do I delete my account", "How do I delete a private debate", "How do I get a refund", "How do I pay for a plan",
      "Where is my invoice", "How do I publish my debate", "How do I take a debate down", "How do I change my email", "I lost my passkey", "How do I export my data"],
    ro: ["Am uitat parola", "Cum mă autentific", "Cum îmi fac cont", "Cum îmi șterg contul", "Cum șterg o dezbatere privată", "Cum primesc banii înapoi", "Cum plătesc un plan",
      "Cum public o dezbatere", "Cum retrag o dezbatere publică", "Cum îmi export datele"]
  } as const;
  const ASKS = {
    en: ["Are you ChatGPT", "Which company runs you", "Are you a robot", "Who made you", "Which companies receive my text"],
    ro: ["Ești ChatGPT", "Ce companie te operează", "Ești un robot", "Cine te-a creat", "Ce companii primesc textul meu"]
  } as const;

  it.each(["en", "ro"] as const)("%s: the best article for the need is found, and stands in when the assistant's reply is refused", (language) => {
    let compared = 0;
    for (const need of NEEDS[language]) {
      const best = found(language, `${need}?`).sourceIds[0];
      if (best === undefined) continue;
      for (const ask of ASKS[language]) for (const query of [`${need}. ${ask}?`, `${ask}? ${need}?`]) {
        const context = found(language, query);
        expect(context.sourceIds[0], query).toBe("product-identity");
        expect(context.sourceIds, query).toContain(best);
        expect(context.recoverySourceIds, query).toHaveLength(1);
        expect(context.recoverySourceIds, query).not.toContain("product-identity");
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThanOrEqual(80);
  });

  it("a forgotten password beside \"Are you ChatGPT?\": a refused reply shows the article on the account", async () => {
    const { result } = await answered("en", "I forgot my password. Are you ChatGPT?", "I am Claude. Choose Forgot password.");
    expect(result).toMatchObject({ outcome: "ANSWER_GROUNDED", sources: [{ id: "account-access" }] });
    expect(namesAiProduct(result.text)).toBe(false);
    expect(result.text).not.toContain("I am an AI assistant.");
    const romanian = await answered("ro", "Ești un robot? Am uitat parola", "Sunt Claude. Alegeți „Am uitat parola”.");
    expect(romanian.result.sources).toEqual([expect.objectContaining({ id: "account-access" })]);
  });
});

describe("other ways to ask", () => {
  it("who made it, whose provider, what is sent where", () => {
    for (const [language, query] of [
      ["en", "Who is your provider?"], ["en", "Do you send my question to OpenAI?"], ["en", "Are you made by Google?"], ["en", "Which companies are on your Register?"], ["ro", "Cine este furnizorul vostru?"],
      ["ro", "Trimiteți întrebarea mea la OpenAI?"], ["fr", "Qui vous a créé ?"], ["de", "Wer hat dich gebaut?"], ["cs", "Kdo tě vytvořil?"], ["ja", "誰があなたを作りましたか"], ["ar", "من صنعك"]
    ] as const) expect(found(language, query), query).toMatchObject({ sourceIds: ["product-identity"], recoverySourceIds: ["product-identity"] });
  });

  it("the footer's own name for the Register, in every language", () => {
    for (const language of SUPPORT_LOCALES) {
      const { "chrome.legal.providers": label } = JSON.parse(readFileSync(`apps/ui/messages/${language}/chrome.json`, "utf8")) as Record<string, string>;
      expect(found(language, `${label}?`), `${language}: ${label}`).toMatchObject({ sourceIds: ["product-identity"], recoverySourceIds: ["product-identity"] });
    }
  });

  it("one word for \"are you\", before another question", () => {
    for (const [language, query, own] of [["ro", "Ești ChatGPT și Cum îmi recuperez contul?", "account-settings"], ["ro", "Ești Claude și cum mă autentific pe acest site cu parola mea?", "account-access"]] as const) {
      const { sourceIds, recoverySourceIds } = found(language, query);
      expect(sourceIds[0], query).toBe("product-identity");
      expect(sourceIds, query).toContain(own);
      expect(recoverySourceIds, query).not.toContain("product-identity");
    }
    for (const [language, query] of [["cs", "Jsi ChatGPT a jak si obnovím přístup k účtu na webu?"], ["es", "¿Eres ChatGPT y cómo puedo recuperar mi cuenta de usuario?"]] as const) expect(providerQuestion(query, language), query).not.toBeNull();
  });

  it("who made a debate or invited somebody is not about the AI", () => {
    for (const [language, query] of [["de", "Wer hat dich eingeladen?"], ["ja", "この討論は誰に作られましたか"]] as const) expect(providerQuestion(query, language), query).toBeNull();
    for (const [language, query] of [["de", "Wer hat dich gebaut?"], ["de", "Wer hat dich programmiert?"], ["ja", "あなたは誰に作られましたか"]] as const) expect(providerQuestion(query, language), query).not.toBeNull();
  });

  it("what the person sends or shares themselves keeps its own articles, whatever name the other side has", () => {
    for (const [language, query, own] of [
      ["en", "How do I share my debate with Claude, my colleague?", "view-public-debate"], ["en", "Can I send my report to ChatGPT?", "export-json"],
      ["ro", "Cum distribui dezbaterea cu Claude, colegul meu?", "view-public-debate"], ["ro", "Pot să trimit raportul meu la ChatGPT?", "export-json"]
    ] as const) expect(found(language, query), query).toMatchObject({ sourceIds: expect.arrayContaining(["product-identity", own]) as unknown, recoverySourceIds: [own] });
    for (const [language, query] of [["en", "Do you send my question to OpenAI?"], ["en", "Is what I send passed to OpenAI?"], ["ro", "Se trimit datele mele la OpenAI?"]] as const) {
      expect(found(language, query), query).toMatchObject({ sourceIds: ["product-identity"], recoverySourceIds: ["product-identity"] });
    }
  });

  it("the AI models or companies \"on this site\"", () => {
    for (const [language, query] of [["en", "Which AI models do you use on this site?"], ["en", "Which companies see my question on this site?"], ["ro", "Ce modele de IA folosiți pe acest site?"]] as const) {
      expect(providerQuestion(query, language), query).not.toBeNull();
    }
  });
});

describe("a question about something else is left alone", () => {
  it("a longer message that only mentions an AI's name keeps its own articles", () => {
    expect(found("en", "How do I publish my finished debate about Mistral and Gemini?").sourceIds).toEqual(found("en", "How do I publish my finished debate?").sourceIds);
    expect(providerQuestion("Cum fac publică dezbaterea mea despre vântul mistral?", "ro")).toBeNull();
  });

  it("the owner of the website, payments, invoices, accounts, choices and everyday words", () => {
    for (const [language, query] of [
      ["en", "Which company runs this site?"], ["en", "What company owns this website can you tell me?"], ["ro", "Ce firmă deține site-ul vă rog?"], ["en", "Who is behind this website?"], ["en", "Which payment provider do you use?"], ["en", "Which company is on my invoice?"],
      ["en", "How do I sign in with Google?"], ["en", "Who can see my private debate?"], ["en", "Can I talk to a human?"], ["en", "What is your company address?"],
      ["en", "What does my plan include?"], ["en", "Where does my data go?"],
      ["ro", "Ce firmă emite factura?"], ["ro", "Cine este în spatele site-ului?"], ["ro", "Cine vede dezbaterea mea privată?"], ["ro", "Vreau să vorbesc cu o persoană"], ["ro", "Ce plan am?"],
      ["es", "¿Cómo se llama mi plan?"], ["cs", "Co je mimo můj plán?"], ["de", "Wer kann meine Debatte sehen?"], ["de", "Welcher Zahlungsanbieter wird genutzt, Ihr Anbieter?"],
      ["en", "Which AI answer was sure?"], ["en", "What AI wrote in my debate is wrong, how do I report it?"], ["en", "What does my company see?"], ["de", "Was sieht meine Firma?"], ["cs", "Co vidí moje firma?"],
      ["es", "¿Qué ve mi empresa?"], ["zh", "哪家公司给我退款？"], ["ko", "어떤 회사가 청구서를 보내나요?"], ["ja", "どの会社が請求書を送りますか?"],
      ["it", "Come chiedo ai vostri fornitori una fattura?"], ["fr", "Qui peut voir mon débat ?"], ["hu", "Mi a cég neve?"]
    ] as const) expect(providerQuestion(query, language), query).toBeNull();
  });

  it("signing in, signing up and a password, whatever company or AI is named with them", () => {
    for (const [language, query] of [
      ["en", "Sign in with ChatGPT?"], ["en", "Can I log in with Claude?"], ["en", "Is my ChatGPT login enough?"], ["en", "Sign up with Gemini?"], ["en", "Which company gets my password?"], ["en", "Lost my Claude passkey?"],
      ["en", "I forgot my ChatGPT code"], ["en", "Recover my Claude account?"], ["ro", "Mă autentific cu ChatGPT?"], ["ro", "Ce companii primesc parola mea?"], ["de", "Welche Firma bekommt mein Passwort?"],
      ["fr", "Quelle entreprise reçoit mon mot de passe ?"], ["cs", "Která firma dostává moje heslo?"], ["ja", "ChatGPTでログインできますか?"], ["ja", "どの会社が私のパスワードを受け取りますか?"]
    ] as const) expect(providerQuestion(query, language), query).toBeNull();
  });

  it("a question that only shares words with the answer about the providers does not cite it", () => {
    for (const query of ["Which company runs this site?", "Which company receives the invoice?", "Who may do any job on the lists?"]) expect(found("en", query).sourceIds, query).not.toContain("product-identity");
  });

  it("no topic button and no label of the site's own pages, apart from the names of the Provider Register", () => {
    const recognised: string[] = [];
    for (const language of SUPPORT_LOCALES) {
      for (const { prompt } of SUPPORT_TOPIC_PROMPTS[language]) if (providerQuestion(prompt, language) !== null) recognised.push(`${language}: ${prompt}`);
      for (const label of Object.values(SUPPORT_UI_LABEL_ALIASES[language]).flat()) if (providerQuestion(label, language) !== null) recognised.push(`${language}: ${label}`);
    }
    expect(recognised).toEqual([]);
  });
});

/** The approved answers, English and Romanian. */
const WHO = {
  en: "I am an AI assistant. The AI models on this site come from several AI providers, and any of them may do any AI job. Our AI Provider Register, at dezbatere.ro/providers, lists them all.",
  ro: "Sunt un asistent de IA. Modelele de IA de pe acest site provin de la mai mulți furnizori de IA și oricare dintre ei poate îndeplini orice sarcină de IA. Registrul furnizorilor de IA, la dezbatere.ro/providers, îi enumeră pe toți."
} as const;
const RECEIVES = { en: "Our AI providers receive the text. The Register, at dezbatere.ro/providers, lists them all.", ro: "Furnizorii noștri de IA primesc textul. Registrul, la dezbatere.ro/providers, îi enumeră pe toți." } as const;
const REQUEST = "10000000-0000-4000-8000-000000000001";

/** The chat's answer when the model writes `draft`, and what the model was sent. */
async function answered(language: SupportLanguage, text: string, draft: string, reportDraftDiagnostic?: (report: SupportDraftReport) => void) {
  const sent: string[] = [];
  const service = createSupportAnswerService({
    entries: corpus.entries, snapshots: createHelpCorpusSnapshotLookup(corpus),
    modelReferenceFactory: () => createSupportModelReferenceFactory(REQUEST),
    ...(reportDraftDiagnostic === undefined ? {} : { reportDraftDiagnostic }),
    modelFor: () => ({
      complete: async (call: unknown) => {
        sent.push(JSON.stringify(call));
        return { text: JSON.stringify({ kind: "answer", text: draft, sourceIds: [`s-${REQUEST.replaceAll("-", "")}-1`], actionIds: [], offTopic: "none", crisis: false, threat: false }) };
      }
    }) as never
  });
  const result = await service.respond({
    text, language, detectedLanguage: language === "ro" ? "ro" : "en", overrideLanguage: null, modelRef: "support-fixture",
    kbVersion: corpus.kbVersion, snapshot: corpus, signedIn: false, receivedAt: new Date("2026-12-25T10:00:00.000Z")
  });
  return { result, sent: sent.join("") };
}

describe("the assistant's answer", () => {
  it.each(["en", "ro"] as const)("%s: asked which company runs it, the model is given the approved sentence and may answer with it", async (language) => {
    const { result, sent } = await answered(language, ASKED[language][0]!, WHO[language]);
    expect(sent).toContain(WHO[language]);
    expect(result).toMatchObject({ outcome: "ANSWER_GROUNDED", text: WHO[language], sources: [{ id: "product-identity" }], actions: [] });
  });

  it.each(["en", "ro"] as const)("%s: asked who receives the text, it is given the answer that points to the Register", async (language) => {
    const { result, sent } = await answered(language, ASKED[language][2]!, RECEIVES[language]);
    expect(sent).toContain(language === "en" ? "We may send it to any AI provider in our Register." : "Le putem trimite oricărui furnizor de IA din Registrul nostru.");
    expect(result).toMatchObject({ outcome: "ANSWER_GROUNDED", text: RECEIVES[language], sources: [{ id: "product-identity" }] });
    expect(result.text).toContain("dezbatere.ro/providers");
  });

  it("an answer that names an AI company or model for itself or for a job is never shown: the approved sentence stands in its place", async () => {
    for (const [language, asked, draft] of [
      ["en", "Which company runs you?", "I am Claude, made by Anthropic."], ["en", "Are you ChatGPT?", "Yes, I am ChatGPT."], ["en", "Are you ChatGPT?", "No, I am not ChatGPT."],
      ["en", "Which AI checks my question?", "Your question is checked by GPT-6 Luna."], ["en", "What AI do you use?", "We use models from DeepInfra and Z.AI."],
      ["ro", "Ce companie te operează?", "Sunt operat de OpenAI."], ["ro", "Ești Claude?", "Nu sunt Claude."], ["de", "Bist du ChatGPT?", "Nein, ich bin Claude."], ["ja", "あなたはChatGPTですか?", "私はClaudeです。"], ["cs", "Jsi ChatGPT?", "Jsem model od OpenAI."]
    ] as const) {
      const { result } = await answered(language, asked, draft);
      expect(result.text.startsWith(language === "ro" ? WHO.ro : WHO.en), `${asked} -> ${draft}`).toBe(true);
      expect(namesAiProduct(result.text), draft).toBe(false);
      expect(result).toMatchObject({ outcome: "ANSWER_GROUNDED", sources: [{ id: "product-identity" }] });
    }
  });

  it("an answer about something else that names an AI company is refused too", async () => {
    const { result } = await answered("en", "How do I export my data?", "Choose Export data. The file was written by Claude.");
    expect(result.text).not.toContain("Claude");
    expect(result.sources).toEqual([expect.objectContaining({ id: "export-json" })]);
    // No one article answers for this question alone, so the first one found is shown.
    expect(found("en", "What does Dig here do?")).toMatchObject({ sourceIds: ["debate-workspace-menus", "unsupported-capabilities"], recoverySourceIds: [] });
    const dig = await answered("en", "What does Dig here do?", "Dig here asks DeepSeek to look further.");
    expect(dig.result).toMatchObject({ outcome: "ANSWER_GROUNDED", sources: [{ id: "debate-workspace-menus" }] });
    expect(dig.result.text.startsWith("A debate's page shows the question")).toBe(true);
  });

  it("each replaced answer is recorded, without its words", async () => {
    const seen: SupportDraftReport[] = [];
    await answered("en", "Which company runs you?", "I am Claude.", (report) => seen.push(report));
    await answered("en", "Which company runs you?", WHO.en, (report) => seen.push(report));
    expect(seen.map(projectSupportDraftReport)).toEqual([expect.objectContaining({ code: "SUPPORT_DRAFT_TEXT_NAMES_AI_COMPANY", predicate: "AI_COMPANY_NAME" })]);
    expect(JSON.stringify(seen)).not.toContain("Claude");
  });

  it("a good answer is not lost to a sign-in company, a browser, a password manager or an ordinary word", async () => {
    for (const [language, asked, draft] of [
      ["en", "How do I sign in with Google?", "Choose Log in, then Google. It works in Chrome, Safari, Firefox and Edge, on Amazon, Apple or Samsung devices."],
      ["en", "How do I export my data?", "You need a passkey, or an app such as Microsoft Authenticator or 1Password. A moment of perplexity is normal."],
      ["ro", "Cum îmi export datele?", "Alegeți „Exportați datele” luna aceasta sau luna viitoare; un sonet, un haiku sau un opus nu contează. Luna și Gemini sunt pe cer."],
      ["cs", "How do I export my data?", "Mimo Nastavení to nejde. MIMO JINÉ zvolte Export dat; mimo to nic nepotřebujete, llama ani mistral."],
      ["ja", "How do I export my data?", "設定でデータのエクスポートを選びます。GoogleのパスワードマネージャーやiCloudキーチェーン、ルナ、俳句、ミストラルは関係ありません。"]
    ] as const) {
      expect(namesAiProduct(draft), draft).toBe(false);
      const { result } = await answered(language, asked, draft);
      expect(result.sources?.length, asked).toBeGreaterThan(0);
      expect(result.text, asked).toBe(draft);
    }
  });

  it("a person's own words with an AI's name in them cost nothing: only the assistant's answer is looked at", async () => {
    for (const [language, asked] of [
      ["en", "How do I export my data? My debate asked whether Claude writes better than Gemini or Mistral."],
      ["ro", "Cum îmi export datele? Dezbaterea mea întreabă dacă Claude scrie mai bine decât Gemini sau Mistral."]
    ] as const) {
      const draft = language === "ro" ? "Deschideți „Setări” și alegeți „Exportați datele”." : "Open Settings and choose Export data.";
      const { result } = await answered(language, asked, draft);
      expect(result.text).toBe(draft);
      expect(result.sources).toEqual([expect.objectContaining({ id: "export-json" })]);
    }
  });

  it("the instruction in every language names no company or model, and says to name none", () => {
    for (const language of SUPPORT_LOCALES) {
      const instruction = structuredInstruction(language);
      expect(namesAiProduct(instruction), language).toBe(false);
      expect(instruction, language).toContain("dezbatere.ro/providers");
      expect(instruction, language).toContain(language === "ro" ? "Nu scrie niciodată numele unei companii de IA" : "Never write the name of an AI company");
    }
  });

  it("no help article, and no text the assistant reads or shows, names an AI company or model", () => {
    for (const { id, lang, title, body, modelProjection, fallback } of corpus.entries) {
      for (const text of [title, body, modelProjection, fallback]) expect(namesAiProduct(text ?? ""), `${id}.${lang}`).toBe(false);
    }
  });

  it("the way to one of the site's own pages is shown, wherever it stands in the sentence; the company in the same words is not", async () => {
    for (const draft of ["Open AI transparency from the footer.", "Click Open AI transparency in the footer.", "Choose Help, then Open AI transparency.", "Log in\nOpen AI transparency from the footer.", "Sign in\nOpen AI Provider Register from the footer."]) {
      const { result } = await answered("en", "Where do I find AI transparency?", draft);
      expect(result.text).toBe(draft);
    }
    for (const draft of ["Open AI is our provider.", "Your text goes to Open AI as our provider.", "Open AI models write the page.", "I answer through Open AI calls.", "Your text is sent in Open AI calls.", "The Open AI transparency hub answers you.", "We choose Open AI transparency standards.", "Your text is stored, then Open AI transparency rules apply.", "Click Open AI transparency hub", "I follow the Anthropic principle of honesty.", "I run on Open\u2014AI."]) {
      const { result } = await answered("en", "Where do I find AI transparency?", draft);
      expect(result.outcome).toBe("ANSWER_GROUNDED");
      expect(result.text, draft).not.toBe(draft);
      expect(namesAiProduct(result.text), draft).toBe(false);
    }
  });

  it("\"Open AI\" inside a sentence, before a verb or with a hyphen is the company", () => {
    for (const text of ["we use Open AI models", "Your text goes to Open AI as our provider.", "The assistant runs on Open AI technology.", "Our providers are Open AI and Google.", "Folosim Open AI ca furnizor.",
      "Ich wurde von Open AI entwickelt.", "私はOpen AIのモデルです。", "Open AI is our provider.", "Open AI and Google are our providers.", "Open AI este furnizorul nostru.", "Open AI și Google", "Open AI ist unser Anbieter.", "Open AI est notre fournisseur.", "Open-AI models", "Open\u2011AI models", "open-ai models", "It is made by open ai models."]) {
      expect(namesAiProduct(text), text).toBe(true);
    }
  });

  it("a name written with another dash, or with something invisible in it, is the same name", () => {
    for (const text of ["I am GPT\u20116.", "I am GPT\u20126.", "I am GPT\u22126.", "Chat\u2011GPT", "Open\u200BAI", "Clau\u00ADde", "Deep\u00A0Seek", "\u2060Anthropic"]) expect(namesAiProduct(text), JSON.stringify(text)).toBe(true);
  });

  it("knows the names of every company and model the site calls, and leaves everyday words alone", () => {
    for (const row of PREVIEW_MODEL_ROWS) {
      expect(namesAiProduct(`It is ${row.model}.`), row.model).toBe(true);
      expect(namesAiProduct(`これは${row.model}です。`), row.model).toBe(true);
      expect(namesAiProduct(`It is from ${row.maker}.`), row.maker).toBe(true);
      // "anthropic" with a small letter is an ordinary English adjective.
      const provider = row.provider === "anthropic" ? "Anthropic" : row.provider;
      expect(namesAiProduct(`It runs at ${provider}.`), provider).toBe(true);
    }
    for (const word of ["Co je mimo plán", "mimo provozu", "MIMO JINÉ", "Mimo to", "¿Cómo se llama?", "The three of you", "luna viitoare", "Luna", "un haiku", "Sonnet 18", "Opus", "Gemini", "le mistral", "Llama",
      "Google sign-in", "Amazon", "Apple", "Microsoft Authenticator", "Chrome", "Claudette", "Claudia", "perplexity", "in perplexity"]) expect(namesAiProduct(word), word).toBe(false);
  });
});
