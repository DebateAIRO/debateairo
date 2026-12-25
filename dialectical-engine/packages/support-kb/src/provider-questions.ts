import type { SupportLanguage } from "./locale.js";
import { SUPPORT_CAPABILITY_KEY_NAMES } from "./ui-labels.js";

/**
 * Whether a question to the support chat asks who is behind the AI: which company or model runs the assistant, whether it is a named AI
 * product, or which companies receive a person's text. The product-identity article answers all of these in fixed words and points to the
 * Provider Register; without this, such a question finds no article or a wrong one ("provider" and "register" also stand in the texts on
 * signing in and signing up).
 *
 * `rest` is the question without the words that were recognised, so they cannot find another article, and a second question in the same
 * message still finds its own.
 */
export type ProviderQuestion = Readonly<{ rest: string }>;

/** One language's words, as people type them. A word stands for every form that begins with it. */
type Words = Readonly<{
  which: readonly string[];
  /** company, provider */
  firm: readonly string[];
  model: readonly string[];
  ai: readonly string[];
  /** the assistant itself: "you" as a subject or an object, never "your", and "this assistant" */
  you: readonly string[];
  /** receive, get, see, read */
  gets: readonly string[];
  /** a whole question: "are you an AI", "are you a person" */
  phrases: readonly string[];
}>;

/**
 * The names people know AI products and their makers by, in any language. Only recognised, never shown. A name that is also an everyday
 * word somewhere ("llama" in Spanish, "mimo" in Czech) counts only with its number.
 */
const AI_NAMES = /\b(?:chat[\s-]*gpt|gpt(?:[\s-]*\d[\w.]*)?|open[\s-]?ai|claude|anthropic|gemini|deep[\s-]?seek|deep[\s-]?infra|nano[\s-]?gpt|qwen|glm|mi[\s-]?mo[\s-]*v?\d[\w.]*|mistral|(?:meta[\s-]+)?llama[\s-]*\d[\w.]*|meta[\s-]+llama|copilot|grok|perplexity|bedrock)\b/u;

const SENTENCE_END = /[!?;,\n。？！]+|\.(?:\s|$)/u;
/** A sentence that is hardly more than the name asks about it ("Is this ChatGPT?"); a longer one ("How do I publish my debate about Mistral?") does not. */
const NAME_QUESTION_WORDS = 5;

/** A payment company, an invoice or a sign-in account is a question about something else. */
const OTHER_SUBJECT = /(?:^|[^\p{L}])(?:pay|invoic|bill|refund|card|sign[\s-]?in|log[\s-]?in|google|plat[aiei]|factur|ramburs|autentific|zahl|rechnung|paie|paiem|pago|pagam|fattur|betal|faktur|platno|platb|maks|fizet|mokej|hlas)/u;
/** The company that owns the website is on the legal page, not in this answer. ("Which AI models do you use on this site?" is.) */
const THE_SITE = /\b(?:runs?|owns?|operates?|made|makes|built|created|behind|opereaza|detine|conduce|administreaza|facut|creat|spatele)\s+(?:(?:this|the|your|acest\p{L}*|aceast\p{L}*)\s+)?(?:site|website|web\s?site|app|application|platform|site-?ul\p{L}*|aplicati\p{L}*|platform\p{L}*)\b/u;

/** Where one question of a message ends and the next begins. */
const CLAUSE_END = /[.!?;,\n]+|\b(?:and|but|also|si|dar|iar)\b/u;

const ENGLISH: readonly RegExp[] = [
  /\b(?:which|what|whose)\s+(?:(?:ai|language|kind\s+of|type\s+of)\s+)*(?:company|companies|firms?|vendors?|providers?|models?|llms?|ais?)\b.*\b(?:you|assistant|chatbot|chat|bot|is\s+this|gets?|receives?|sees?|reads?|sent\s+to)\b/u,
  /\bwho\s+(?:runs?|powers?|operates?|made|makes|built|created|owns?|developed|trained|is\s+behind|are\s+behind)\s+(?:you|(?:this|the)\s+(?:ai|assistant|chat|chatbot|bot))\b/u,
  /\bare\s+you\s+(?:an?\s+)?(?:real\s+)?(?:ai|bot|chatbot|robot|human|person|machine|llm|language\s+model)\b/u,
  /\b(?:ai|model)\s+(?:providers?|company|companies|vendors?)\b/u,
  /\bproviders?['’]?\s+(?:register|list)\b|\b(?:register|list)\s+of\s+(?:the\s+)?(?:ai\s+)?providers?\b/u,
  /\bwho\s+(?:(?:can|else|actually|all)\s+)*(?:gets?|receives?|sees?|reads?)\s+(?:my|the)\s+(?:texts?|questions?)\b/u,
  /\bwhere\s+(?:do|does|is|are)\s+my\s+(?:texts?|questions?|words)\s+(?:go|going|sent)\b/u,
  /\b(?:which|what)\s+(?:ai|model|llm)s?\s+(?:check|judge|write|wrote|answer|read|argue|search|review|score|run|work)\p{L}*\b/u,
  /\b(?:which|what|whose)\s+(?:ai|model|llm)\s+(?:is|do|does|are|am)\b/u
];

const ROMANIAN: readonly RegExp[] = [
  /\bce\s+(?:fel\s+de\s+)?(?:companie|companii|firma|firme|furnizor|furnizori|model|modele|ia|ai|inteligenta\s+artificiala)\b.*\b(?:te|esti|sunteti|va|folositi|folosesti|foloseste|primesc|primeste|vad|vede|citesc|citeste|asistent\p{L}*|chat\p{L}*)\b/u,
  /\b(?:cui|caror|carei)\s+(?:companii|companie|firme|firma|furnizori|furnizor)?\s*.*\btrimit\p{L}*\s+(?:textul|textele|intrebarea|intrebarile)\b/u,
  /\bce\s+(?:ia|model(?:e)?(?:\s+de\s+ia)?)\s+(?:verific|scri|judec|raspund|cit|caut|evalu|lucr)\p{L}*\b/u,
  /\bcine\s+(?:te|va)\s+(?:opereaza|conduce|detine|ruleaza|controleaza)\b/u,
  /\bcine\s+(?:te|v)[\s-]*(?:a|au)\s+(?:creat|facut|construit|antrenat|dezvoltat|programat)\b/u,
  /\bcine\s+(?:este|e|sta)\s+in\s+spatele\s+(?:tau|dumneavoastra|asistent\p{L}*|chat\p{L}*)/u,
  /\b(?:esti|sunteti)\s+(?:un\s+|o\s+)?(?:ia|ai|robot|bot|chatbot|om|persoana|masina|inteligenta\s+artificiala|model)\b/u,
  /\bfurnizor\p{L}*\s+(?:\p{L}+\s+){0,2}?(?:de\s+)?(?:ia|ai|modele|inteligenta\s+artificiala)\b/u,
  /\b(?:registrul?|lista)\s+(?:\p{L}+\s+)?furnizorilor\b/u,
  /\bcine\s+(?:(?:mai|imi)\s+)*(?:primeste|primesc|vede|vad|citeste|citesc)\s+(?:textul|textele|intrebarea|intrebarile|ce\s+scriu)\b/u,
  /\bunde\s+(?:ajunge|ajung|merge|merg|se\s+trimite|se\s+trimit|pleaca)\s+(?:textul|textele|intrebarea|intrebarile)\b/u
];

const w = (
  which: string,firm: string,model: string,ai: string,you: string,gets: string,phrases: string
): Words => {
  const list = (value: string) => Object.freeze(value.split("|").map(normalize));
  return Object.freeze({
    which:list(which),firm:list(firm),model:list(model),ai:list(ai),you:list(you),gets:list(gets),phrases:list(phrases)
  });
};

const WORDS: Readonly<Partial<Record<SupportLanguage,Words>>> = Object.freeze({
  ar:w("أي|اي|ما|من|ماذا","شركة|شركات|مزود|مزودو","نموذج|نماذج","الذكاء الاصطناعي|ذكاء اصطناعي","أنت|يشغلك|تشغلك|صنعك|تستخدم|المساعد","تتلقى|يتلقى|تستلم|يستلم|يرى|يقرأ|تحصل","هل أنت ذكاء|هل أنت روبوت|هل أنت إنسان|هل أنت بشر"),
  bg:w("коя|кой|кои|какъв|какво","компани|фирм|доставчи","модел","ии|изкуствен интелект","си|те|ти|сте|ви|асистент|използвате|използваш","получава|получават|вижда|виждат|чете|четат","ти ии ли си|ти робот ли си|ти човек ли си|вие човек ли сте"),
  cs:w("která|které|jaká|jaký|jaké|kdo|co","firm|společnost|poskytovatel","model","ai|umělá inteligence|umělé inteligence","jsi|tě|jste|vás|asistent|používáte|používáš","dostáv|dostane|vidí|čte|získ","jsi ai|jsi robot|jsi člověk|jste člověk|jste robot"),
  da:w("hvilken|hvilke|hvad|hvem","firma|virksomhed|udbyder|selskab","model","ai|kunstig intelligens","du|dig|jer|assistent","får|modtager|ser|læser","er du en ai|er du ai|er du en robot|er du et menneske"),
  de:w("welch|was|wer|wem","firm|unternehmen|anbieter|konzern","modell","ki|ai|künstliche intelligenz","du|dich|sie|ihr|euch|assistent","bekomm|erhält|erhalten|sieht|sehen|liest|lesen","bist du eine ki|bist du ein bot|bist du ein roboter|bist du ein mensch|sind sie eine ki|sind sie ein mensch|sind sie ein roboter"),
  el:w("ποια|ποιο|ποιος|ποιες|ποιοι|τι","εταιρ|πάροχο","μοντέλο|μοντέλα","τν|τεχνητή νοημοσύνη|τεχνητής νοημοσύνης|ai","είσαι|σε|είστε|σας|βοηθός|χρησιμοποι","λαμβάν|παίρν|βλέπ|διαβάζ","είσαι τν|είσαι ρομπότ|είσαι άνθρωπος|είστε άνθρωπος"),
  es:w("qué|que|cuál|cual|quién|quien|quiénes","empresa|compañía|proveedor","modelo","ia|inteligencia artificial","eres|te|es usted|usted|ustedes|usas|usan|usáis|asistente","recib|ve|ven|lee|leen","eres una ia|eres un robot|eres un bot|eres humano|eres una persona|es usted una persona"),
  et:w("mis|milline|millised|kes","ettevõt|firma|pakkuja","mudel","tehisintellekt|ti|ai","oled|sind|olete|teid|assistent|kasutate|kasutad","saab|saavad|näeb|näevad|loeb|loevad","oled sa tehisintellekt|oled sa robot|oled sa inimene|kas oled inimene|kas oled robot"),
  fi:w("mikä|mitä|mitkä|kuka|ketkä","yritys|yritykset|yhtiö|tarjoaja|palveluntarjoaja","malli|mallia","tekoäly","olet|sinua|sinä|olette|teitä|avustaja|käytätte|käytät","saa|saavat|näkee|näkevät|lukee|lukevat","oletko tekoäly|oletko robotti|oletko ihminen"),
  fr:w("quel|quelle|quels|quelles|qui","entreprise|société|fournisseur|compagnie","modèle","ia|intelligence artificielle","tu|es-tu|te|êtes|vous|assistant","reçoi|reçoiv|voit|voient|lit|lisent","es-tu une ia|êtes-vous une ia|es-tu un robot|êtes-vous un robot|es-tu humain|êtes-vous humain|êtes-vous une personne"),
  ga:w("cén|cad|cé|cé acu","comhlacht|cuideachta|soláthraí","samhail|múnla","ai|intleacht shaorga","tú|thú|sibh|cúntóir|úsáideann","faigh|fhaigh|feic|fheic|léi","an is thú|an duine thú|an róbat thú"),
  he:w("איזו|איזה|אילו|מה|מי","חברה|חברת|חברות|ספק","מודל","בינה מלאכותית|בינה המלאכותית|ai","אתה|אותך|אתם|אתכם|העוזר|משתמשים","מקבל|רוא|קורא","אתה בינה|אתה רובוט|אתה אדם|אתה בן אדם"),
  hi:w("कौन|किस|क्या|कौनसा|किन","कंपनी|कंपनियां|कंपनियाँ|प्रदाता","मॉडल","एआई|ai|कृत्रिम बुद्धिमत्ता","आप|आपको|तुम|सहायक","मिलता|मिलती|प्राप्त|देखत|पढ़त","क्या आप एआई|क्या आप ai|क्या आप रोबोट|क्या आप इंसान"),
  hr:w("koja|koji|koje|tko|što","tvrtk|kompanij|pružatelj|dobavljač","model","ui|ai|umjetna inteligencija|umjetne inteligencije","si|te|ste|vas|asistent|koristite|koristiš","prima|primaju|dobiva|dobivaju|vidi|vide|čita|čitaju","jesi li ui|jesi li robot|jesi li čovjek|jeste li čovjek"),
  hu:w("melyik|milyen|ki|kik|mely","cég|cégek|vállalat|szolgáltató","modell","ai|mesterséges intelligencia","vagy|téged|önt|működtet|asszisztens|használtok|használnak","kap|kapják|megkap|lát|látja|olvas","mesterséges intelligencia vagy|robot vagy|ember vagy|ön ember"),
  id:w("apa|mana|siapa","perusahaan|penyedia","model","ai|kecerdasan buatan","kamu|anda|asisten","menerima|melihat|membaca|mendapat","apakah kamu ai|apakah anda ai|apakah kamu robot|apakah anda robot|apakah kamu manusia|apakah anda manusia"),
  it:w("quale|quali|che|chi|cosa","azienda|aziende|società|fornitor","modell","ia|intelligenza artificiale","sei|ti|siete|vi|usate|usi|assistente","ricev|vede|vedono|legge|leggono","sei un'ia|sei una ia|sei un robot|sei un bot|sei umano|sei una persona|sei un essere umano"),
  ja:w("どの|何|どんな|誰|どこ|どちら","会社|企業|提供者|提供元|プロバイダー","モデル","ai|人工知能","あなた|アシスタント|使って|使用して|ですか","受け取|受信|見る|見ます|読む|読み|送られ","あなたはaiですか|あなたはロボットですか|あなたは人間ですか"),
  ko:w("어떤|어느|무슨|누가|누구","회사|기업|제공자|제공업체|공급","모델","ai|인공지능|인공 지능","당신|너|어시스턴트|사용하|운영","받|보나|봅|읽","당신은 ai|당신은 로봇|당신은 사람|사람인가요|로봇인가요"),
  lt:w("kuri|kurios|kokia|kokios|koks|kas","įmon|bendrov|teikėj|tiekėj","model","di|dirbtinis intelektas|dirbtinio intelekto","tu|tave|esi|jus|esate|asistent|naudojate|naudoji","gauna|mato|skaito","ar tu di|ar tu robotas|ar tu žmogus|ar jūs žmogus|ar esi žmogus|ar esi robotas"),
  lv:w("kurš|kura|kuri|kāds|kāda|kādi|kas","uzņēmum|kompānij|sniedzēj|nodrošinātāj","model","mi|mākslīgais intelekts|mākslīgā intelekta","tu|tevi|esi|jūs|esat|asistent|izmantojat|izmanto","saņem|redz|lasa","vai tu esi mi|vai tu esi robots|vai tu esi cilvēks|vai jūs esat cilvēks|vai esi cilvēks"),
  mt:w("liema|x'|min|xi","kumpanij|fornitur","mudell","ia|intelliġenza artifiċjali|ai","int|inti|intom|assistent|tużaw|tuża","tirċievi|jirċievu|tara|jaraw|taqra|jaqraw","inti ia|inti robot|int robot|int bniedem|inti bniedem"),
  nl:w("welk|wat|wie","bedrijf|bedrijven|aanbieder|leverancier","model","ai|kunstmatige intelligentie","je|jij|jou|u|jullie|assistent|bent","krijg|ontvang|ziet|zien|leest|lezen","ben je een ai|ben jij een ai|bent u een ai|ben je een robot|bent u een robot|ben je een mens|bent u een mens|ben jij een mens"),
  pl:w("która|które|jaka|jaki|jakie|kto|co","firm|spółk|dostawc","model","si|ai|sztuczna inteligencja|sztucznej inteligencji","jesteś|cię|ciebie|pan|państwo|asystent|używacie|używasz","otrzym|dostaj|widzi|widzą|czyta","czy jesteś ai|czy jesteś si|czy jesteś robotem|czy jesteś człowiekiem|jesteś człowiekiem"),
  pt:w("qual|quais|que|quem","empresa|companhia|fornecedor|prestador","modelo","ia|inteligência artificial","és|é você|você|te|vocês|usam|usas|assistente|o opera","receb|vê|veem|lê|leem","és uma ia|você é uma ia|és um robô|você é um robô|és humano|você é humano|é uma pessoa"),
  ru:w("какая|какой|какие|каким|кто|что","компани|фирм|поставщик|провайдер","модел","ии|искусственный интеллект|искусственного интеллекта","ты|тебя|вы|вас|тобой|вами|ассистент|помощник|используете","получа|видит|видят|читает|читают","ты ии|вы ии|ты робот|вы робот|ты человек|вы человек|ты бот|вы бот"),
  sk:w("ktorá|ktoré|aká|aký|aké|kto|čo","firm|spoločnos|poskytovateľ","model","ai|umelá inteligencia|umelej inteligencie","si|ťa|ste|vás|asistent|používate|používaš","dostáv|dostane|vidí|vidia|číta","si ai|si robot|si človek|ste človek|ste robot"),
  sl:w("katero|katera|kateri|katere|kdo|kaj|kakšen","podjetj|ponudnik|družb","model","ui|ai|umetna inteligenca|umetne inteligence","si|te|ste|vas|pomočnik|uporabljate|uporabljaš","prejme|prejmejo|dobi|vidi|vidijo|bere|berejo","si ui|si robot|si človek|ali si človek|ste človek"),
  sv:w("vilket|vilken|vilka|vad|vem","företag|bolag|leverantör","modell","ai|artificiell intelligens","du|dig|ni|er|assistent","får|tar emot|ser|läser","är du en ai|är du ai|är du en robot|är du en människa|är du människa"),
  tr:w("hangi|ne|kim|nedir","şirket|firma|sağlayıcı","model","yapay zeka|yapay zekâ|yz|ai","sen|seni|sensin|siz|sizi|sin|asistan|kullanıyorsunuz|kullanıyorsun","alıyor|alır|görüyor|görür|okuyor|okur","yapay zeka mısın|robot musun|insan mısın|insan mısınız|robot musunuz"),
  uk:w("яка|який|які|хто|що","компані|фірм|постачальник|провайдер","модел","ші|штучний інтелект|штучного інтелекту","ти|тебе|ви|вас|асистент|помічник|використовуєте","отриму|бачить|бачать|читає|читають","ти ші|ви ші|ти робот|ви робот|ти людина|ви людина"),
  vi:w("nào|gì|ai","công ty|nhà cung cấp|hãng","mô hình","trí tuệ nhân tạo|ai","bạn|trợ lý","nhận|thấy|đọc|xem","bạn có phải là ai|bạn là ai|bạn là robot|bạn có phải là người|bạn có phải robot"),
  zh:w("哪家|哪些|哪个|什么|谁|哪","公司|企业|提供商|供应商|服务商","模型","ai|人工智能","你|您|助手|使用","收到|接收|看到|读|获得","你是ai吗|你是人吗|你是机器人吗|你是真人吗|您是真人吗|你是人工智能吗")
});

/** Languages whose words take prefixes, or stand without spaces: a word is looked for anywhere. */
const ANYWHERE: ReadonlySet<SupportLanguage> = new Set(["ar","he","ja","ko","zh"]);

function normalize(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu,"").toLocaleLowerCase("en").replace(/['’]/gu,"'").trim();
}

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu,"\\$&");
/** Short words ("si", "te", "ai") stand whole; longer ones may go on ("firm" in "Firmen"). */
const pattern = (value: string,anywhere: boolean) => anywhere ? escaped(value)
  : `(?<![\\p{L}\\p{N}])${escaped(value)}${[...value].length <= 3 ? "(?![\\p{L}\\p{N}])" : "\\p{L}*"}`;

function inLanguage(text: string,language: SupportLanguage): readonly string[] {
  const words = WORDS[language];
  if (words === undefined) return [];
  const found = (list: readonly string[]) => {
    const hits = list.flatMap((value) => {
      const hit = new RegExp(pattern(value,ANYWHERE.has(language)),"u").exec(text);
      return hit === null ? [] : [hit[0]];
    });
    return hits;
  };
  const phrases = found(words.phrases);
  if (phrases.length > 0) return phrases;
  const [which,firm,model,ai,you,gets] = [words.which,words.firm,words.model,words.ai,words.you,words.gets].map(found);
  const asked = firm!.length > 0 && ai!.length > 0
    || which!.length > 0 && firm!.length > 0 && (you!.length > 0 || gets!.length > 0)
    || which!.length > 0 && model!.length > 0 && (you!.length > 0 || ai!.length > 0)
    || which!.length > 0 && ai!.length > 0 && you!.length > 0 && which!.some((word) => !ai!.includes(word));
  return asked ? [...firm!,...model!,...ai!] : [];
}

/** The question, when it asks who is behind the AI or who receives a person's text; null when it asks something else. */
export function providerQuestion(query: string,language: SupportLanguage): ProviderQuestion | null {
  const text = normalize(query);
  const cut = (value: string,parts: readonly string[]) =>
    parts.reduce((left,part) => left.replaceAll(part," "),value).replace(/\s+/gu," ").trim();
  const named = [...text.matchAll(new RegExp(AI_NAMES.source,"gu"))].map(([name]) => name);
  if (named.length > 0) {
    const words = new Intl.Segmenter(language,{ granularity:"word" });
    const asks = text.split(SENTENCE_END).some((sentence) => named.some((name) => sentence.includes(name))
      && [...words.segment(cut(sentence,named))].filter(({ isWordLike }) => isWordLike === true).length <= NAME_QUESTION_WORDS);
    if (asks) return Object.freeze({ rest:cut(text,named) });
  }
  if (OTHER_SUBJECT.test(text)) return null;
  const sentences = [...ENGLISH,...language === "ro" ? ROMANIAN : []];
  const clauses = text.split(CLAUSE_END);
  const others = clauses.filter((clause) => !sentences.some((sentence) => {
    const hit = sentence.exec(clause);
    return hit !== null && !THE_SITE.test(clause);
  }));
  if (others.length < clauses.length) return Object.freeze({ rest:others.join(", ").replace(/\s+/gu," ").trim() });
  // The site's own link to the Register, as its footer writes it in this language.
  const names: Readonly<Record<string,string>> = SUPPORT_CAPABILITY_KEY_NAMES[language];
  const link = names["legal-providers"];
  const register = link === undefined ? "" : normalize(link);
  const parts = register !== "" && text.includes(register) ? [register] : inLanguage(text,language);
  return parts.length === 0 ? null : Object.freeze({ rest:cut(text,parts) });
}

/**
 * The names an answer of the assistant may not carry: the AI companies the site has called and the makers of their models, and the names
 * and model numbers that belong to them alone. Whole words, as they are written: "Perplexity" with a capital is the company and "perplexity"
 * is not, "MiMo" is the model and the Czech, Slovak or Lithuanian "mimo" is not. Names that are also ordinary words or people's names
 * (Luna, Haiku, Sonnet, Opus, Gemini, Mistral, Llama) are left out, and so are companies people sign in or browse with (Google, Apple,
 * Amazon, Microsoft): a good answer must not be lost to one of them. "Open AI" in two words counts only where no word follows it, or after
 * "by" or "from": "Open AI transparency" is the way to one of our own pages. The letters around a name are looked at as Latin ones, so
 * it is found inside Japanese or Chinese text, which has no spaces.
 */
const NAME_START = "(?<![A-Za-z0-9])";
const NAME_END = "(?![A-Za-z])";
const NAMES_AS_WRITTEN = new RegExp(`${NAME_START}(?:Anthropic|ANTHROPIC|Perplexity|Claude|CLAUDE|claude-[a-z]+-\\d|Alibaba|MiMo|Z\\.AI|Z\\.ai|Zhipu)${NAME_END}`,"u");
const NAMES_IN_ANY_CASE = new RegExp(`${NAME_START}(?:openai|open[ -]ai(?![ -]*\\p{L}|['’]\\p{L})|(?<=\\b(?:by|from) )open ai|deep[ -]?infra|nano[ -]?gpt|deep[ -]?seek|chat[ -]?gpt|gpt[ -]?\\d|glm[ -]?\\d|qwen\\d*|xiaomi(?:mimo)?|zai-org)${NAME_END}`,"iu");

/**
 * Whether an answer names an AI company or model. The assistant never does: any AI provider on the Provider Register may do any job, so a
 * name in an answer is a guess, and the Register is the one place that names them.
 */
export function namesAiProduct(text: string): boolean {
  // Every dash as "-", and nothing invisible: "GPT‑6" is written with a non-breaking hyphen as often as not.
  const value = text.normalize("NFKC").replace(/\p{Cf}/gu,"").replace(/[\p{Pd}\u2212]/gu,"-").replace(/\s/gu," ");
  return NAMES_AS_WRITTEN.test(value) || NAMES_IN_ANY_CASE.test(value);
}
