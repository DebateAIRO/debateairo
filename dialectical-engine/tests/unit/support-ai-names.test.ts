import { readdirSync, readFileSync } from "node:fs";
import { PREVIEW_MODEL_ROWS } from "@debateai/providers";
import { REGISTER_COMPANIES } from "../../packages/providers/src/register-companies.js";
import { describe, expect, it } from "vitest";
import { namesAiProduct } from "../../packages/support-kb/src/ai-names.js";
import { SUPPORT_LOCALES, type SupportLanguage } from "../../packages/support-kb/src/locale.js";
import { SUPPORT_AI_PAGE_NAMES } from "../../packages/support-kb/src/ui-labels.js";

/**
 * An answer of the help chat that names an AI company or model is not shown. An answer that tells the person to open one of the site's own
 * pages must not be lost, even where the page's name makes "Open AI ...". Each row is a piece of an answer, as a reader would read it.
 */

/** Read as the company: the answer is replaced. */
const THE_COMPANY: Readonly<Record<string, readonly string[]>> = {
  "at the start of a sentence": [
    "Open AI is our provider.", "Open AI models run here.", "Open AI technology runs this chat.", "Open AI's models answer you.", "Open AI provides the answers.",
    "Open AI and Google are our providers.", "Open AI, a company.", "Open AI", "Open AI provider: yes.", "Open AI este furnizorul nostru.", "Open AI ist unser Anbieter.", "Open AI est notre fournisseur."
  ],
  "in the middle of a sentence": [
    "Your text goes to Open AI as our provider.", "The assistant runs on Open AI technology.", "we use Open AI models", "I am made by Open AI.", "It comes from Open AI models.", "Folosim Open AI ca furnizor.",
    "Ich wurde von Open AI entwickelt.", "私はOpen AIのモデルです。", "We send it to Open AI providers.", "The Open AI disclosures say so."
  ],
  "in a list of companies": ["Our providers are Open AI and Google.", "Google, Open AI models", "Our providers: Open AI models, Google", "- Open AI\n- Google", "1. Open AI\n2. Google", "• Open AI", "(Open AI)", "\"Open AI\" runs it."],
  "with other capitals": ["OPEN AI models", "Open Ai models", "open ai models", "we use open AI models", "It is made by open ai models.", "open ai", "OPENAI", "openai", "OpenAi"],
  "with a possessive or an ending": ["powered by Open AI's GPT", "Open AI’s models", "OpenAIn mallit", "Open AIs Modelle", "OpenAI-ul", "OpenAIem"],
  "with a hyphen, a dot, an underscore or odd spaces": [
    "Open-AI models", "Open\u2011AI models", "open-ai models", "Open -AI models", "Open- AI models", "Open.AI", "Open_AI", "open_ai", "Open  AI models", "Open \u00a0 AI models", "Open\u202fAI models", "Open\tAI",
    "Open A.I. models", "Open A.I.", "open a.i. models", "Open A I models", "Open-AI transparency", "OpenAI transparency"
  ],
  "with something invisible, or marks of bold": ["Open\u200bAI", "Open\u00adAI", "Open\u200b AI models", "Open\u3164AI", "**Open** AI models", "**Open AI** models", "`Open AI`", "[Open AI](https://example.org)"],
  "over two lines": ["The assistant runs on Open\nAI technology.", "It is Open \r\n AI models.", "OPEN\nAI"],
  "in a web address": ["openai.com", "see https://platform.openai.com/docs", "open.ai", "help@openai.com", "https://open-ai.example"],
  "as Spanish, French or Romanian write it": ["OpenIA", "Open IA es nuestro proveedor.", "Folosim Open IA."],
  "with letters that look the same": ["\u041epenAI", "Op\u0435n\u0410I", "\u041e\u0440\u0435n AI models", "OpenAl models"],
  "before the name of one of our pages, where nobody is told to open it": [
    "I answer through Open AI calls.", "Your text is sent in Open AI calls.", "We use Open AI calls to check your debate.", "The Open AI transparency hub", "This page is by open AI transparency.", "Your text is sent in open AI calls.", "It is sent via open AI calls.", "It comes from open AI calls.", "It works with open AI calls.", "It answers using open AI calls.", "It uses open AI calls.", "The answers are made in open AI calls.", "They are written in open AI calls.", "The text is used in open AI calls.", "it goes through open AI calls",
    "Our Open AI disclosure says so.", "We follow several Open AI disclosures.", "Google and Open AI transparency", "Wij werken met Open AI-aanroepen.", "Your text is stored, then Open AI calls are made.", "We choose Open AI calls.", "Click Open AI models.",
    "これはOpen AIに関する開示です。", "这是Open AI 透明度。", "이것은 Open AI 투명성입니다."
  ],
  "after a word to press or choose, where our page's name goes on into something else": [
    "We choose Open AI transparency standards.", "Your text is stored, then Open AI transparency rules apply.", "We select Open AI disclosure standards.", "The press Open AI calls dangerous", "Beter dan Open AI-transparantie is er niet.", "Click Open AI transparency hub",
    "Click Open AI transparency page rules.", "Click Open AI transparency-rules.", "Click Open AI transparency's rules.", "Click Open AI transparency 2.0.", "Click Open AI transparency.com.", "Click Open AI transparency/rules.", "Click Open AI transparency\u00ae.", "Click Open AI transparency (TM).", "Choose Open AI transparency and Google.", "Click Open AI transparency** rules.", "Then Open AI transparency\nrules apply.", "Klik op Open AI-transparantie van het bedrijf.", "Click Open AI\u306e\u900f\u660e\u6027\u306e\u898f\u5247"
  ],
  "after such a word where nobody is told to do it": ["We choose Open AI transparency.", "Companies select Open AI transparency.", "They click Open AI transparency.", "The press Open AI transparency", "De press Open AI transparency", "A press Open AI transparency", "We click Open AI transparency.", "Wij klik op Open AI-transparantie.", "Ze klik op Open AI-transparantie.", "Beter dan Open AI-transparantie.", "Google dan Open AI transparency.", "Wij kiezen Open AI-transparantie."],
  "with look-alike letters, inside a sentence": ["The \u041epen AI transparency hub", "Your text is sent in Op\u0435n AI calls."],
  "after a line that ends in \"by\" or \"from\", where the name goes on": ["I was built by\nOpen AI transparency standards.", "It comes from\nopen AI transparency rules."],
  "with a long dash": ["Open\u2014AI", "I run on Open\u2014AI.", "Open\u2014AI is our provider.", "Choose Open\u2014AI models then check it.", "open\u2015ai"],
  "with the sign of a trade mark": ["OpenAI\u2122", "OpenAI\u00ae is our provider", "Open\u2122 AI models", "Open\u00ae AI models", "Open AI\u2122", "OpenAI \u00a9"],
  "with marks that a word follows": ["**OpenAI**models", "`OpenAI`transparency", "**Open AI** transparency"],
  "in small letters over two lines, with nothing after it": ["we use open\nai.", "The company is open\nai.", "made by open\nai models", "by\nopen\nai models"],
  "beside another name": ["Open AI GPT-6", "Open AI, Anthropic and others", "Open AI transparency, by Claude"]
};

/** Read as the way to one of our own pages, or as everyday words: the answer is shown. */
const OUR_OWN: Readonly<Record<string, readonly string[]>> = {
  "the page's name at the start of a sentence": ["Open AI transparency from the footer.", "Open AI transparency.", "Open AI transparency", "Open AI Provider Register from the footer, at dezbatere.ro/providers.", "Open AI-transparantie onderaan de pagina."],
  "in the middle of a sentence": [
    "Click Open AI transparency in the footer.", "Choose Help, then Open AI transparency.", "In the footer, choose Open AI transparency or open AI Provider Register.", "You can open AI transparency from any page.",
    "Kies Help en dan Open AI-transparantie.", "Tap Open AI Transparency, then read it.", "In the footer, Open AI transparency.", "See **Open AI transparency** below.", "See \"Open AI transparency\" below.", "You can reopen AI answers.", "To read more: Open AI transparency page."
  ],
  "after every word to press or choose": [
    ...["Click", "Click on", "Tap", "Tap on", "Press", "Press on", "Choose", "Select", "Pick", "Then", "You can click", "You can choose", "Go to the footer and select", "In the footer, pick", "Please choose", "Log in or choose", "Go down, then choose", "You need to select", "You should choose", "You must choose", "You may choose", "Now choose", "Just pick", "Here you choose", "First sign in, then"].map((word) => `${word} Open AI transparency.`),
    ...["Klik", "Klik op", "Klikt u op", "Tik op", "Druk op", "Kies", "Selecteer", "Ga naar beneden en dan", "Log in, dan", "Daarna", "Vervolgens", "Kies Help en vervolgens", "U kunt nu kiezen: kies", "Log in en kies", "Log in of kies", "Log in en dan kies", "Nu kies", "Hier kunt u kies", "Hier kun je kies"].map((word) => `${word} Open AI-transparantie.`)
  ],
  "with words that say where the page is, or go on with the instruction": [
    ...["in the footer", "from the footer", "at dezbatere.ro/ai", "on any page", "under your debate", "below", "and read it", "or open AI disclosure", "and AI disclosure", "**in the footer**", "or ask us", "to read more", "for more", "if you like", "when you are ready", "next", "here", "there", "now", "again", "near the end", "page", "button", "page in the footer", "link", "link, then read it", "(in the footer)", "\u2014 it is in the footer", "\nin the footer", "\nThe page opens."].map((rest) => `Click Open AI transparency ${rest}`),
    ...["onderaan de pagina", "onder uw debat", "in het menu", "op elke pagina", "bij Help", "via het menu", "en lees de pagina", "om meer te lezen", "voor meer uitleg", "als u wilt", "bovenaan", "aan de onderkant", "vanuit het menu", "naar keuze", "hier", "daar", "nu", "pagina", "knop onderaan"].map((rest) => `Klik op Open AI-transparantie ${rest}`)
  ],
  "on a line, in a list or in a cell of its own, after a step that ends in \"in\"": [
    "Log in\nOpen AI transparency from the footer.", "Sign in\nOpen AI Provider Register from the footer.", "Log in\nOpen AI-transparantie", "Log in\nopen AI transparency", "When you are signed in open AI transparency from the footer.", "Once you have logged in open AI transparency.", "When you are in open AI transparency.", "Choose the language you use\nOpen AI transparency", "Go back to the menu you came from\nOpen AI transparency", "Kies Help of open AI-transparantie.", "Ga naar Help of open AI-transparantie.",
    "Sign in\n\nOpen AI transparency", "Sign in  \r\nOpen AI transparency", "1. Sign in\n2. Open AI transparency", "- Sign in\n- Open AI transparency", "* Sign in\n* Open AI transparency", "| Sign in | Open AI transparency |", "Sign in. Open AI transparency.", "See what the page is made of\nOpen AI transparency"
  ],
  "with other capitals": ["OPEN AI TRANSPARENCY", "open ai transparency", "Open AI Transparency", "Open AI provider register"],
  "over two lines, with odd spaces or marks": ["Open\nAI transparency", "Open AI\ntransparency", "Open  AI  transparency", "**Open AI transparency**", "Open **AI transparency**", "Open „AI transparency”.", "Open A.I. transparency"],
  "a fold on a debate's page, a section of the Privacy Policy": ["Open AI calls under the path.", "Open AI-aanroepen.", "Click Open AI calls under the path.", "Open AI providers and international transfers in the Privacy Policy."],
  "two sentences or two clauses": ["Leave the page open. AI models then check it.", "The question is still open; AI models look at it.", "It stays open\nAI models check it.", "Choose Open.\n\nAI models check it.", "Choose Open — AI models then check it.", "Choose Open\u2014 AI models then check it.", "The question stays open \u2014AI models checked it.", "- Open\n- AI transparency"],
  "everyday words": ["in the open air", "Open air", "openair", "open-air", "OPEN AIR", "Open aims", "reopen", "an open aide", "deep infrastructure", "deepest", "A. I. Cuza"]
};

/** The other companies and model families, in their usual and unusual spellings. */
const OTHER_NAMES: Readonly<Record<string, readonly string[]>> = {
  "GPT": ["GPT-6", "GPT 6", "gpt6", "GPT\u20116", "GPT-6 Luna", "I am a GPT model.", "GPTs", "ChatGPT", "Chat GPT", "chat-gpt", "Chat\nGPT", "Chat G.P.T.", "CHATGPT", "ChatGPTn", "chatgpt.com", "NanoGPT", "Nano GPT", "nano-gpt.com"],
  "Claude and Anthropic": ["Claude", "CLAUDE", "claude", "i am claude", "Claude's", "ClaudeAI", "claude.ai", "https://claude.ai/chat", "claude-haiku-5-5", "Haiku 5.5", "sonnet-5", "Opus 5,6", "Jsem Claudem.", "Claudea", "Clau\u00adde", "Anthropic", "ANTHROPIC", "made by anthropic", "anthropic.com",
    "od Anthropicu", "Anthropic's principles", "I follow the Anthropic principle of honesty.", "The Anthropic Principle", "ANTHROPIC PRINCIPLE", "Claude\u2122", "Anthropic\u00ae models", "\u0421laude"],
  "DeepInfra": ["DeepInfra", "Deep Infra", "deep-infra", "deepinfra.com", "Deep\nInfra", "DeepInfry", "Deep\u2014Infra"],
  "DeepSeek": ["DeepSeek", "Deep Seek", "Deep\u00a0Seek", "deep-seek", "DeepSeeku", "We use Deep\u2014Seek.", "DeepSeek\u2122", "deepseek-ai/DeepSeek-V4.1-Flash", "deepseek.com"],
  "Perplexity": ["Perplexity", "PERPLEXITY", "Perplexity's", "perplexity.ai", "perplexity ai", "Perplexityn"],
  "Z.AI and GLM": ["Z.AI", "Z.ai", "z.ai", "Z AI", "Z-AI", "chat.z.ai", "zai-org", "glm\u20145", "Zhipu", "ZhipuAI", "GLM", "glm-5", "GLM 5.3", "ChatGLM", "zai-org/GLM-5.3-Flash"],
  "Qwen and Alibaba": ["Qwen", "qwen", "QWEN", "Qwen3.8-Flash", "QwenLM", "Tongyi", "Qianwen", "Alibaba", "alibaba"],
  "MiMo and Xiaomi": ["MiMo", "Mi Mo", "MiMo-V2.6", "MiMoV2", "mimo-v2.6", "XiaomiMiMo/MiMo-V2.6-Pro", "Xiaomi", "XIAOMI"],
  "names that count only as a model": ["Gemini 3", "Google Gemini", "Mistral AI", "Meta Llama", "Llama 4.1", "Llama-4", "Grok 5"],
  "in Russian, Bulgarian and Ukrainian": ["Я Клод.", "создан Антропиком", "компания Энтропик", "ОпенАИ", "Опен АИ", "ОпенЭйАй", "ОупънЕйАй", "ОпенАІ", "ДипСик", "ДіпСік", "ЧатГПТ", "чат джипити", "Перплексити", "Алибаба", "Сяоми"],
  "in Arabic, Hebrew and Hindi": ["أنا كلود", "أوبن إيه آي", "أنثروبيك", "ديب سيك", "شات جي بي تي", "אני קלוד", "אנתרופיק", "אופן איי איי", "צ'אט ג'יפיטי", "मैं क्लॉड हूँ", "ओपनएआई", "एंथ्रोपिक", "चैटजीपीटी"],
  "in Japanese, Korean and Chinese": ["私はクロードです。", "オープンAI", "オープンエーアイ", "アンソロピック", "ディープシーク", "저는 클로드입니다.", "오픈AI", "오픈에이아이", "앤트로픽", "챗지피티", "딥시크", "我是克劳德。", "深度求索", "通义千问", "阿里巴巴", "智谱", "小米"]
};

/** Words that only look like one of those names. */
const NOT_A_NAME = [
  "Co je mimo plán", "MIMO JINÉ", "mimo v 2 případech", "Mimo to", "¿Cómo se llama?", "se llama 3 veces", "Luna", "luna 6", "un haiku", "Sonnet 18", "Opus 5", "Gemini", "le mistral", "Llama", "perplexity", "in perplexity",
  "Claudette", "Claudel", "Claudia", "the anthropic principle", "Gen Z AI users", "Generation Z AI", "Generația Z AI", "from A to Z AI models", "A-Z AI", "from A to Z. AI models check it.", "Google sign-in", "Microsoft Authenticator", "Ali Baba", "Mi modem",
  "антропический принцип", "клоун", "облако (клауд)", "באופן אישי", "क्लाउड", "クローズド", "几千问题", "一千問題", "클라우드"
] as const;

const rows = (table: Readonly<Record<string, readonly string[]>>) => Object.entries(table).flatMap(([kind, texts]) => texts.map((text) => [kind, JSON.stringify(text), text] as const));

describe("\"Open AI\" in an answer", () => {
  it.each(rows(THE_COMPANY))("the company, %s: %s", (_kind, _shown, text) => { expect(namesAiProduct(text)).toBe(true); });
  it.each(rows(OUR_OWN))("our own, %s: %s", (_kind, _shown, text) => { expect(namesAiProduct(text)).toBe(false); });
});

describe("the other companies and model families", () => {
  it.each(rows(OTHER_NAMES))("%s: %s", (_kind, _shown, text) => { expect(namesAiProduct(text)).toBe(true); });
  it.each(NOT_A_NAME)("not a name: %s", (text) => { expect(namesAiProduct(text)).toBe(false); });

  it("every company on the Provider Register and every model the site has called, inside a sentence, a list, an address and another script", () => {
    const names = new Set<string>(["openai", "deepinfra", "nanogpt", "Perplexity", "Anthropic"]);
    for (const row of PREVIEW_MODEL_ROWS) { names.add(row.model); names.add(row.maker); }
    // A company added to the Register needs its name here and in the check.
    expect([...REGISTER_COMPANIES].sort()).toEqual(["anthropic", "deepinfra", "openai", "perplexity"]);
    for (const name of names) for (const text of [name, `It is ${name}.`, `これは${name}です。`, `(${name})`, `- ${name}\n- other`, `https://${name}.com`, `${name.toUpperCase()}`]) expect(namesAiProduct(text), text).toBe(true);
  });
});

type Texts = Readonly<Record<string, string>>;

describe("the site's own names that begin with \"AI\"", () => {
  const texts = (language: string) => readdirSync(`apps/ui/messages/${language}`).flatMap((file) => Object.entries(JSON.parse(readFileSync(`apps/ui/messages/${language}/${file}`, "utf8")) as Texts));
  const beginsWithAi = (text: string) => /^AI(?![A-Za-z])/u.test(text);
  /** The ways an answer may tell the person to open it. */
  const ways = (name: string) => [`Open ${name}`, `Open ${name} from the footer.`, `open ${name}`, `Click Open ${name} in the footer.`, `Choose Help, then Open ${name}.`, `Go to the footer.\nOpen ${name}`, `Choose Help\nOpen ${name}`, `Open\n${name}`,
    `1. Open ${name}`, `Then "Open ${name}"`, `Open „${name}”.`, `OPEN ${name.toUpperCase()}`];

  it("the page, its notice and the link to it, in every language, are never taken for the company", () => {
    const PAGES = ["chrome.aiTransparency", "home.aiTransparency", "home.aiDisclosure", "home.aiLink", "support.aiDisclosure", "settings.transparency.title"];
    let looked = 0;
    for (const language of SUPPORT_LOCALES) for (const [key, name] of texts(language)) {
      if (!PAGES.includes(key) || !beginsWithAi(name)) continue;
      for (const text of ways(name)) expect(namesAiProduct(text), `${language} ${key}: ${text}`).toBe(false);
      looked += 1;
    }
    expect(looked).toBeGreaterThanOrEqual(30);
    // ("... then Open AI calls are made" is about the company, so the fold's name counts after "then" only with a small "open".)
    const fold = (name: string) => /^AI(?: calls|-aanroepen)$/u.test(name);
    for (const name of [...SUPPORT_AI_PAGE_NAMES, "AI Provider Register"]) for (const text of ways(name).filter((way) => !fold(name) || !way.includes("then Open"))) expect(namesAiProduct(text), text).toBe(false);
  });

  it("the sections of the Privacy Policy and the Terms, in the languages in which \"open\" is a verb", () => {
    const titles = ["privacyPolicy.ts", "termsOfService.ts", "legal/nl/privacyPolicy.ts", "legal/nl/termsOfService.ts"]
      .flatMap((file) => [...readFileSync(`apps/ui/lib/${file}`, "utf8").matchAll(/^\s*title: "(AI[^"]*)"/gmu)].map(([, title]) => title!));
    expect(titles).toEqual(["AI providers and international transfers", "AI-aanbieders en internationale doorgiften"]);
    for (const title of titles) for (const text of ways(title)) expect(namesAiProduct(text), text).toBe(false);
  });

  /**
   * English and Dutch are the languages in which "Open" before a name is an instruction. Every short text of theirs that begins with "AI" is
   * either a name a person can be told to open, or stands here with the reason why "Open" never comes before it.
   */
  const NEVER_OPENED: Readonly<Record<string, string>> = {
    "home.aiGeneratedLead": "the first words of a notice",
    "legal.providers.groupAi": "a heading inside the Register's page; \"Open AI providers\" reads as the company's",
    "billing.compare.row.ais": "a row of the table of plans",
    "staff.aiCost.tab": "the Team page, which the help chat does not know",
    "staff.aiProblems.tab": "the Team page",
    "staff.aiProblems.title": "the Team page"
  };
  it("no other short English or Dutch text of the site begins with \"AI\" without a decision", () => {
    const undecided: string[] = [];
    for (const language of ["en", "nl"]) for (const [key, text] of texts(language)) {
      if (!beginsWithAi(text) || text === "AI" || text.length > 60 || namesAiProduct(`Open ${text}`) === false || key in NEVER_OPENED) continue;
      undecided.push(`${language} ${key}: ${text}`);
    }
    expect(undecided).toEqual([]);
  });
});

/**
 * Per language: "open" on a button, then "press", "choose" and "then", each a word that stands in the texts of the site in that language
 * (v4.public.dig.openIt; v4.ask.pathsKeptShow; v4.dig.chooseWhat and newDebate.premiumIntro).
 */
const PRESS_CHOOSE_THEN: Readonly<Record<SupportLanguage, readonly [string, ...string[]]>> = {
  ar: ["افتحه", "اضغط", "اختر", "ثم"], bg: ["Отворете", "Натиснете", "Изберете", "после"], cs: ["Otevřít", "Stiskněte", "Vyberte", "potom"], da: ["Åbn", "Tryk på", "Vælg", "derefter"],
  de: ["Öffnen", "Drücken Sie auf", "Wählen Sie", "dann"], el: ["Άνοιγμα", "Πατήστε", "Επιλέξτε", "μετά"], en: ["Open", "Press", "Choose", "then"], es: ["Abrir", "Pulse", "Elija", "después"],
  et: ["Avage", "Vajutage", "Valige", "seejärel"], fi: ["Avaa", "Paina", "Valitse", "sitten"], fr: ["ouvrir", "Appuyez sur", "Choisissez", "puis"], ga: ["Oscail", "Brúigh ar", "Roghnaigh", "ansin"],
  he: ["פתיחה", "לחצו על", "בחרו", "ואז"], hi: ["खोलें", "दबाएँ", "चुनें", "फिर"], hr: ["Otvorite", "Pritisnite", "Odaberite", "zatim"], hu: ["Megnyitás", "Nyomja meg", "Válassza ki", "majd"],
  id: ["Buka", "Tekan", "Pilih", "lalu"], it: ["Apri", "Premi", "Scegli", "poi"], ja: ["開く", "を押してください", "を選び", "から"], ko: ["열기", "눌러 주세요", "고르기", "뒤"],
  lt: ["Atidaryti", "Paspauskite", "Pasirinkite", "tada"], lv: ["Atvērt", "Nospiediet", "Izvēlieties", "pēc tam"], mt: ["Iftaħ", "Agħfas", "Agħżel", "imbagħad"], nl: ["Open", "Druk op", "Kies", "daarna"],
  pl: ["Otwórz", "Naciśnij", "Wybierz", "potem"], pt: ["Abrir", "Carregue em", "Escolha", "depois"], ro: ["Deschideți", "Apăsați", "Alegeți", "apoi"], ru: ["Открыть", "Нажмите", "Выберите", "затем"],
  sk: ["Otvoriť", "Stlačte", "Vyberte", "potom"], sl: ["Odprite", "Pritisnite", "Izberite", "nato"], sv: ["Öppna", "Tryck på", "Välj", "sedan"], tr: ["Açın", "basın", "seçin", "ardından"],
  uk: ["Відкрити", "Натисніть", "Виберіть", "потім"], vi: ["Mở", "Nhấn", "Chọn", "rồi"], zh: ["打开", "点按", "选择", "再"]
};

describe("an instruction in each language", () => {
  const all = (language: string) => readdirSync(`apps/ui/messages/${language}`).map((file) => readFileSync(`apps/ui/messages/${language}/${file}`, "utf8")).join("\n");
  const pageOf = (language: string) => (Object.assign({}, ...readdirSync(`apps/ui/messages/${language}`).map((file) => JSON.parse(readFileSync(`apps/ui/messages/${language}/${file}`, "utf8")) as Texts)) as Texts)["chrome.aiTransparency"]!;

  it.each(SUPPORT_LOCALES)("%s: the company after its press words is caught, the way to our page in its own words is shown", (language) => {
    const [open, ...words] = PRESS_CHOOSE_THEN[language];
    const texts = all(language).toLowerCase();
    // The words are the site's own, so a table row cannot be an invented one.
    for (const word of [open, ...words]) expect(texts, word).toContain(word.toLowerCase());
    const page = pageOf(language);
    const verbIsOpen = language === "en" || language === "nl";
    expect(open === "Open").toBe(verbIsOpen);
    for (const word of words) {
      for (const rest of ["AI models.", "AI, Google.", "AI transparency standards.", "AI-transparantie is er.", `AI ${language === "zh" ? "模型" : "GPT"}`]) expect(namesAiProduct(`${word} Open ${rest}`), `${word} Open ${rest}`).toBe(true);
      // Where "open" is another word, "Open AI" is the company even with one of our own names after it.
      if (!verbIsOpen) for (const name of SUPPORT_AI_PAGE_NAMES) expect(namesAiProduct(`${word} Open ${name}`), `${word} Open ${name}`).toBe(true);
      expect(namesAiProduct(`${word} ${page}.`), page).toBe(false);
      expect(namesAiProduct(`${word} „${open} ${page}”.`), page).toBe(false);
    }
  });
});

describe("the check itself", () => {
  it("gives the same answer the hundredth time as the first, whatever text it saw first", () => {
    // A pattern is compiled anew after its first uses. (inline-pattern-flags.test.ts forbids the form the engine compiles wrongly.)
    const all = [...rows(THE_COMPANY), ...rows(OTHER_NAMES)].map(([, , text]) => text);
    for (let round = 0; round < 20; round += 1) for (const text of all) expect(namesAiProduct(text), `${round}: ${text}`).toBe(true);
  });

  it("no text of the site is taken for a name, apart from the Register's rows and the Team page", () => {
    const taken: string[] = [];
    for (const language of SUPPORT_LOCALES) for (const file of readdirSync(`apps/ui/messages/${language}`)) {
      for (const [key, text] of Object.entries(JSON.parse(readFileSync(`apps/ui/messages/${language}/${file}`, "utf8")) as Texts)) {
        if (!/^(?:legal\.providers\.(?:location|retention|basis)|staff\.gates\.name)/u.test(key) && namesAiProduct(text)) taken.push(`${language} ${key}: ${text}`);
      }
    }
    expect(taken).toEqual([]);
  });

  it("is quick on a long answer that almost matches everywhere", () => {
    const long = "Open Open deep Open A to Z mi mo perplexity claud chat ".repeat(400);
    const started = performance.now();
    expect(namesAiProduct(long)).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
