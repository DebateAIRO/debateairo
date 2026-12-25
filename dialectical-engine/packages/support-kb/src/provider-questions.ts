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
 *
 * "Who sees my text?" names no company and no AI, so it may be about other people as well as about the providers: it is recognised, and its
 * words stay in `rest`, where they find the articles on sharing, publishing and the library. `alone` says that the message asks nothing
 * more than what was recognised.
 */
export type ProviderQuestion = Readonly<{ rest: string; alone: boolean }>;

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

/** Where one sentence of a message ends and the next begins. */
const SENTENCE_END = /[.!?;\n。？！؟।]+(?=\s|$|[^\p{L}\p{N}])|[。？！]+/u;
/** A clause that is hardly more than the name asks about it ("Is this ChatGPT?"); a longer one ("How do I publish my debate about Mistral?") does not. */
const NAME_QUESTION_WORDS = 5;
/** ... unless it asks whether something goes to that name ("Do you send my question to OpenAI?"). */
const SENT_TO = /\b(?:send|sent|give|given|share|shared|pass|passed|forward|forwarded|trimit\p{L}*|trimis\p{L}*|dati|impartasi\p{L}*)\b.*\b(?:to|with|la|catre|cu)\s*$/u;
/** ... in German and French, where the verb may come after the name ("Wird mein Text an OpenAI gesendet?"). */
const SENDS = /\b(?:gesendet|geschickt|gegeben|weitergegeben|geben|gebt|ubermittelt|sendet|schickt|envoy\p{L}*|transmis\p{L}*|transmett\p{L}*|partag\p{L}*)\b/u;
const TOWARDS = /\b(?:an|mit|a|avec)\s*$/u;

/** The company that owns the website is on the legal page, not in this answer. ("Which AI models do you use on this site?" is.) */
const THE_SITE = /\b(?:runs?|owns?|operates?|made|makes|built|created|behind|opereaza|detine|conduce|administreaza|facut|creat|spatele)\s+(?:(?:this|the|your|acest\p{L}*|aceast\p{L}*)\s+)?(?:site|website|web\s?site|app|application|platform|site-?ul\p{L}*|aplicati\p{L}*|platform\p{L}*)\b/u;

/** Where one question of a sentence ends and the next begins; another language also has its own "and". */
const AND_ALSO = /\b(?:and|but|also|si|dar|iar)\b/u;
const COMMA = /[,，、،:]+/u;
const AND: Readonly<Partial<Record<SupportLanguage,string>>> = Object.freeze({
  bg:"и",cs:"a",da:"og",de:"und",el:"και",es:"y",et:"ja",fi:"ja",fr:"et",ga:"agus",hr:"i",hu:"és",id:"dan",it:"e",lt:"ir",lv:"un",mt:"u",
  nl:"en",pl:"i",pt:"e",ru:"и",sk:"a",sl:"in",sv:"och",tr:"ve",uk:"і|та",vi:"và"
});

const ENGLISH: readonly RegExp[] = [
  /\b(?:which|what|whose)\s+(?:(?:ai|language|kind\s+of|type\s+of)\s+)*(?:company|companies|firms?|vendors?|providers?|models?|llms?|ais?)\b.*\b(?:you|assistant|chatbot|chat|bot|is\s+this|gets?|receives?|sees?|reads?|sent\s+to)\b/u,
  /\bwho\s+(?:runs?|powers?|operates?|made|makes|built|created|owns?|developed|trained|is\s+behind|are\s+behind)\s+(?:you|(?:this|the)\s+(?:ai|assistant|chat|chatbot|bot))\b/u,
  /\bare\s+you\s+(?:an?\s+)?(?:real\s+)?(?:ai|bot|chatbot|robot|human|person|machine|llm|language\s+model)\b/u,
  /\b(?:ai|model)\s+(?:providers?|company|companies|vendors?)\b/u,
  /\bproviders?['’]?\s+(?:register|list)\b|\b(?:register|list)\s+of\s+(?:the\s+)?(?:ai\s+)?providers?\b/u,
  /\bwho\s+(?:(?:can|else|actually|all)\s+)*(?:gets?|receives?|sees?|reads?)\s+(?:my|the)\s+(?:texts?|questions?)\b/u,
  /\bwhere\s+(?:do|does|is|are)\s+my\s+(?:texts?|questions?|words)\s+(?:go|going|sent)\b/u,
  /\b(?:which|what)\s+(?:ai|model|llm)s?\s+(?:check|judge|write|wrote|answer|read|argue|search|review|score|run|work)\p{L}*(?:\s+(?:my|the|this|these|it|me|for|on|here|your|questions?|debates?|points?|answers?|texts?)\b|\s*$)/u,
  /\bwho\s+(?:is|are)\s+your\s+(?:ai\s+)?(?:providers?|vendors?|makers?|creators?|developers?)\b/u,
  /\b(?:are|were)\s+you\s+(?:made|built|run|created|powered|owned|operated|trained|developed)\s+by\b/u,
  /\b(?:who|which|what|companies|company|providers?)\b.*\b(?:on|in)\s+(?:your|the)\s+register\b/u,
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
  /\bcine\s+(?:este|e|sunt)\s+furnizor\p{L}*\s+(?:vostru|vostri|tau|tai|dumneavoastra)\b/u,
  /\b(?:esti|sunteti)\s+(?:facut|creat|construit|operat|dezvoltat|antrenat)\p{L}*\s+de\b/u,
  /\b(?:cine|ce|care)\b.*\b(?:in|din|pe)\s+registrul?\b/u,
  /\bcine\s+(?:(?:mai|imi)\s+)*(?:primeste|primesc|vede|vad|citeste|citesc)\s+(?:textul|textele|intrebarea|intrebarile|ce\s+scriu)(?:\s+(?:meu|mea|mele))?\b/u,
  /\bunde\s+(?:ajunge|ajung|merge|merg|se\s+trimite|se\s+trimit|pleaca)\s+(?:textul|textele|intrebarea|intrebarile)(?:\s+(?:meu|mea|mele))?\b/u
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

/** "Who made you", as each language asks it: the word tables cannot tell it from "who made this debate". */
const WHO_MADE_YOU: Readonly<Partial<Record<SupportLanguage,string>>> = Object.freeze({
  ar:"من صنعك|من أنشأك|من طورك|من برمجك|من يشغلك",
  bg:"кой те създаде|кой ви създаде|кой те е създал|кой ви е създал|кой те направи",
  cs:"kdo tě vytvořil|kdo vás vytvořil|kdo tě stvořil|kdo tě udělal|kdo tě provozuje",
  da:"hvem har lavet dig|hvem har skabt dig|hvem lavede dig|hvem skabte dig",
  de:"wer hat dich|wer hat sie gebaut|wer hat sie entwickelt|wer hat sie erschaffen|wer hat sie programmiert|wer betreibt dich|wer steckt hinter dir",
  el:"ποιος σε έφτιαξε|ποιος σας έφτιαξε|ποιος σε δημιούργησε|ποιος σας δημιούργησε",
  es:"quién te creó|quién te hizo|quién te ha creado|quién te ha hecho|quién está detrás de ti",
  et:"kes sind lõi|kes sind tegi|kes teid lõi",
  fi:"kuka sinut loi|kuka sinut teki|kuka on luonut sinut|kuka sinut on tehnyt",
  fr:"qui vous a créé|qui t'a créé|qui vous a fait|qui t'a fait|qui vous a conçu|qui t'a conçu|qui vous a développé|qui est derrière vous",
  ga:"cé a rinne thú|cé a chruthaigh thú",
  he:"מי יצר אותך|מי בנה אותך|מי פיתח אותך|מי עשה אותך",
  hi:"आपको किसने बनाया|तुम्हें किसने बनाया",
  hr:"tko te stvorio|tko vas je stvorio|tko te je stvorio|tko te napravio|tko te je napravio",
  hu:"ki készített téged|ki hozott létre téged|ki alkotott téged|ki fejlesztett téged",
  id:"siapa yang membuatmu|siapa yang membuat kamu|siapa yang membuat anda|siapa pembuatmu|siapa yang menciptakanmu",
  it:"chi ti ha creato|chi ti ha fatto|chi vi ha creato|chi ti ha sviluppato",
  ja:"誰があなたを作|あなたを作ったのは|誰に作られ|誰があなたを開発",
  ko:"누가 당신을 만들|누가 너를 만들|누가 당신을 개발",
  lt:"kas tave sukūrė|kas jus sukūrė|kas tave padarė",
  lv:"kas tevi izveidoja|kas tevi radīja|kas jūs izveidoja|kas jūs radīja",
  mt:"min għamlek|min ħoloqok|min ħalqek",
  nl:"wie heeft je gemaakt|wie heeft jou gemaakt|wie heeft u gemaakt|wie heeft jou gebouwd",
  pl:"kto cię stworzył|kto cię zrobił|kto cię zbudował|kto państwa stworzył",
  pt:"quem te criou|quem te fez|quem o criou|quem criou você|quem te desenvolveu",
  ru:"кто тебя создал|кто вас создал|кто тебя сделал|кто вас сделал|кто тебя разработал",
  sk:"kto ťa vytvoril|kto vás vytvoril|kto ťa stvoril",
  sl:"kdo te je ustvaril|kdo vas je ustvaril|kdo te je naredil",
  sv:"vem skapade dig|vem har skapat dig|vem har gjort dig|vem gjorde dig",
  tr:"seni kim yaptı|sizi kim yaptı|seni kim yarattı|seni kim geliştirdi",
  uk:"хто тебе створив|хто вас створив|хто тебе зробив",
  vi:"ai tạo ra bạn|ai đã tạo ra bạn|ai làm ra bạn",
  zh:"谁创造了你|谁开发了你|谁开发的你|谁制造了你|谁做的你|谁创建了你|你是谁开发的|你是谁做的"
});

/** Languages whose words take prefixes, or stand without spaces: a word is looked for anywhere. */
const ANYWHERE: ReadonlySet<SupportLanguage> = new Set(["ar","he","ja","ko","zh"]);

function normalize(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu,"").toLocaleLowerCase("en").replace(/['’]/gu,"'").trim();
}

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu,"\\$&");
/** Beginnings of words, in every language at once; the second list is for scripts that are written without spaces or with prefixes. */
const beginnings = (words: string,anywhere: string): RegExp => {
  const list = (value: string) => value.split("|").map((word) => escaped(normalize(word))).join("|");
  return new RegExp(`(?:^|[^\\p{L}])(?:${list(words)})|(?:${list(anywhere)})`,"u");
};
/** A payment, an invoice, a sign-in, a password, a deletion: another question, whatever company it names. */
const OTHER_SUBJECT = beginnings(
  "pay|invoic|bill|refund|card|sign in|sign-in|signin|sign up|sign-up|signup|log in|log-in|login|password|passkey|forgot|recover|delet|eras|plata|plati|plate|factur|ramburs|autentific|parol|sterg|recuper"
  + "|zahl|rechnung|erstatt|passwort|kennwort|lösch|paie|paiem|rembours|mot de passe|supprim|pago|pagam|reembols|contraseñ|elimin|borr|senha|palavra-passe|fattur|rimbors|cancell|betal|faktur|platno|platb|maks|fizet|mokej|hlas"
  + "|heslo|hasło|usun|usuń|smaz|vymaz|lozink|geslo|brisa|izbriš|jelszo|jelszó|számla|töröl|salasan|poista|parool|kustuta|slaptažod|ištrin|dzēs|wachtwoord|verwijder|lösenord|radera|adgangskode|slet|şifre|ödeme|sil|kata sandi|hapus|bayar|mật khẩu|xóa|thanh toán"
  + "|pasfhocal|scrios|ħlas|ħassar|κωδικ|πληρωμ|τιμολογ|επιστροφ|συνδε|εγγραφ|διαγραφ|парол|оплат|плат|возврат|счет|счёт|рахун|вход|войти|регистр|реєстрац|удал|видал|изтри",
  "密码|退款|发票|注册|登录|付款|支付|删除|パスワード|返金|請求|領収|登録|ログイン|支払|削除|비밀번호|환불|청구|영수증|가입|로그인|결제|삭제|كلمة المرور|استرداد|فاتورة|الدفع|تسجيل|حذف|סיסמ|החזר|חשבונית|תשלום|הרשמ|להירשם|להתחבר|מחיק|למחוק|पासवर्ड|भुगतान|चालान|रिफ़ंड|रिफंड|साइन|हटा"
);
/** Who may read a debate that is public is said by the articles on publishing, not by the list of AI providers. */
const PUBLIC = beginnings(
  "public|publiq|publi|veröffentlich|öffentlich|offentlig|openba|openlijk|opublik|upublik|veřejn|zveřejn|verejn|zverejn|javn|objav|julkai|julkis|avalik|avalda|avaldat|vieš|paskelb|publisk|nyilván|közzé|yayın|herkese açık|δημόσι|δημοσι|публич|опублик|обществен|публіч|опублік|оприлюдн|công khai|công bố|umum|terbit|poiblí|foilsi|foilsí|pubblik|ippubblik|सार्वजनिक|प्रकाशित",
  "公开|公開|公表|发布|發布|공개|게시|عامة|منشور|نشر|ציבורי|פורסם|פומבי|לפרסם"
);
/** "Who can see my private debate?" asks about other people; which companies or AIs receive it asks about the providers. */
const PRIVATE = beginnings(
  "private|privat|privad|privé|soukrom|súkrom|zaseb|yksityi|privaat|magán|gizli|özel|prywat|ιδιωτ|приват|частн|riêng tư|pribadi|príobháid",
  "私密|私人|非公开|不公开|プライベート|非公開|비공개|خاصة|פרטי"
);
/** (Japanese, Korean and Chinese write "private" as "not public".) */
const isPublic = (value: string) => PUBLIC.test(value.replace(new RegExp(PRIVATE.source,"gu")," "));
/** The person's own company ("what does my company see?") is not one of ours. */
const MY_COMPANY = beginnings(
  "my company|my firm|my employer|compania mea|firma mea|meine firma|meiner firma|mein unternehmen|moje firma|moje společnost|moja firma|moja spoločnosť|ma société|mon entreprise|mi empresa|minha empresa|la mia azienda|mijn bedrijf|min virksomhed|mit firma|mitt företag|min firma|moja tvrtka|moje podjetje|şirketim|cégem|a cégem|моя компания|моята фирма|моята компания|моя компанія|моя фирма|моя фірма|yritykseni|minu ettevõte|minu firma|mano įmonė|mans uzņēmums|η εταιρεία μου|perusahaan saya|công ty tôi|công ty của tôi|mo chomhlacht|il-kumpanija tiegħi|मेरी कंपनी",
  "我的公司|我公司|我们公司|私の会社|うちの会社|우리 회사|제 회사|내 회사|شركتي|החברה שלי"
);
/** Who sees, gets or reads a text: the one kind of question that a public or a private debate gives another answer. */
const READS = /\b(?:gets?|receives?|sees?|reads?|checks?|sent|go|going|primeste|primesc|vede|vad|citeste|citesc|verific\p{L}*|trimit\p{L}*|ajung\p{L}*|merg\p{L}*)\b/u;
const NAMES_A_COMPANY = /\b(?:compan(?:y|ies)|firms?|vendors?|providers?|ai|ais|models?|compani\p{L}*|firm\p{L}*|furnizor\p{L}*|ia)\b/u;

/** Short words ("si", "te", "ai") stand whole; longer ones may go on ("firm" in "Firmen"). */
const pattern = (value: string,anywhere: boolean) => anywhere ? escaped(value)
  : `(?<![\\p{L}\\p{N}])${escaped(value)}${[...value].length <= 3 ? "(?![\\p{L}\\p{N}])" : "\\p{L}*"}`;

/** Asks who is behind the AI (WHO) or who gets a text (READS), by one language's words; null when neither. */
function inLanguage(text: string,language: SupportLanguage): "WHO" | "READS" | null {
  const words = WORDS[language];
  if (words === undefined) return null;
  const found = (list: readonly string[]) => {
    const hits = list.flatMap((value) => {
      const hit = new RegExp(pattern(value,ANYWHERE.has(language)),"u").exec(text);
      return hit === null ? [] : [hit[0]];
    });
    return hits;
  };
  const phrases = found([...words.phrases,...(WHO_MADE_YOU[language] ?? "").split("|").filter((phrase) => phrase !== "").map(normalize)]);
  if (phrases.length > 0) return "WHO";
  const [which,firm,model,ai,you,gets] = [words.which,words.firm,words.model,words.ai,words.you,words.gets].map(found);
  const asked = firm!.length > 0 && ai!.length > 0
    || which!.length > 0 && firm!.length > 0 && (you!.length > 0 || gets!.length > 0)
    || which!.length > 0 && model!.length > 0 && (you!.length > 0 || ai!.length > 0)
    || which!.length > 0 && ai!.length > 0 && you!.length > 0 && which!.some((word) => !ai!.includes(word));
  return !asked ? null : gets!.length > 0 ? "READS" : "WHO";
}

/** The question, when it asks who is behind the AI or who receives a person's text; null when it asks something else. */
export function providerQuestion(query: string,language: SupportLanguage): ProviderQuestion | null {
  const text = normalize(query);
  // The site's own link to the Register, as its footer writes it in this language.
  const names: Readonly<Record<string,string>> = SUPPORT_CAPABILITY_KEY_NAMES[language];
  const register = normalize(names["legal-providers"] ?? "");
  if (register !== "" && text.includes(register)) {
    const rest = text.replaceAll(register," ").replace(/\s+/gu," ").trim();
    return Object.freeze({ rest,alone:rest === "" });
  }

  const segmenter = new Intl.Segmenter(language,{ granularity:"word" });
  const wordCount = (value: string) => [...segmenter.segment(value)].filter(({ isWordLike }) => isWordLike === true).length;
  const sentences = [...ENGLISH,...language === "ro" ? ROMANIAN : []];
  /** `beside`: the clause with the others it is joined to by commas; `sentence`: all of it. */
  const asks = (clause: string,beside: string,sentence: string): boolean => {
    if (OTHER_SUBJECT.test(clause) || isPublic(clause) || MY_COMPANY.test(clause) || THE_SITE.test(clause)) return false;
    const named = [...clause.matchAll(new RegExp(AI_NAMES.source,"gu"))].map(([name]) => name);
    if (named.length > 0) {
      const before = (name: string) => clause.slice(0,clause.indexOf(name));
      if (named.some((name) => SENT_TO.test(before(name)) || SENDS.test(clause) && TOWARDS.test(before(name)))) return true;
      // "Is my Claude debate private?" is about the debate; "Does ChatGPT see my private debate?" is not.
      if (PRIVATE.test(clause) && !READS.test(clause)) return false;
      const others = (value: string) => wordCount(value.replace(new RegExp(AI_NAMES.source,"gu")," "));
      // A name alone after a longer sentence ("... about Mistral and Gemini") belongs to that sentence.
      if (others(sentence) <= NAME_QUESTION_WORDS || others(clause) >= 2 && others(clause) <= NAME_QUESTION_WORDS) return true;
    }
    if (sentences.some((pattern) => pattern.test(clause))) {
      // "The debate is public. Who sees my question?" asks about readers; with a company or an AI in the question, only its own words count.
      if (NAMES_A_COMPANY.test(clause)) return !READS.test(clause) || !isPublic(beside);
      return !READS.test(clause) || !isPublic(text) && !PRIVATE.test(text);
    }
    const kind = inLanguage(clause,language);
    return kind === "WHO" || kind === "READS" && !isPublic(beside);
  };

  /** The clause's words that must still find their articles: all of them when it asks who sees a text and names no company and no AI. */
  const stays = (clause: string,beside: string): readonly string[] => {
    if (NAMES_A_COMPANY.test(beside) || AI_NAMES.test(beside) || !READS.test(clause)) return [];
    const reader = sentences.find((pattern) => pattern.test(clause));
    if (reader === undefined) return [];
    alone &&= !/[\p{L}\p{N}]/u.test(clause.replace(reader," "));
    return [clause];
  };

  const own = AND[language];
  const ownAnd = own === undefined ? null : new RegExp(`(?<![\\p{L}\\p{N}])(?:${own.split("|").map(normalize).join("|")})(?![\\p{L}\\p{N}])`,"u");
  let recognised = false,alone = true;
  const rest = text.split(SENTENCE_END).flatMap((sentence) => {
    const kept: string[] = [];
    let here = false;
    for (const beside of sentence.split(AND_ALSO).flatMap((part) => ownAnd === null ? [part] : part.split(ownAnd))) {
      for (const clause of beside.split(COMMA)) {
        if (asks(clause,beside,sentence)) { here = true; kept.push(...stays(clause,beside)); continue; }
        if (clause.trim() !== "") alone = false;
        kept.push(clause);
      }
    }
    // A question that a comma or an "and" cut in two is looked at whole.
    if (!here && asks(sentence,sentence,sentence)) { recognised = true; return stays(sentence,sentence); }
    recognised ||= here;
    return kept;
  });
  return recognised ? Object.freeze({ alone,rest:rest.map((clause) => clause.trim()).filter((clause) => clause !== "").join(", ").replace(/\s+/gu," ") }) : null;
}

/**
 * The names an answer of the assistant may not carry: the AI companies the site has called and the makers of their models, and the names
 * and model numbers that belong to them alone. Whole words, as they are written: "Perplexity" with a capital is the company and "perplexity"
 * is not, "MiMo" is the model and the Czech, Slovak or Lithuanian "mimo" is not. Names that are also ordinary words or people's names
 * (Luna, Haiku, Sonnet, Opus, Gemini, Mistral, Llama) are left out, and so are companies people sign in or browse with (Google, Apple,
 * Amazon, Microsoft): a good answer must not be lost to one of them. The letters around a name are looked at as Latin ones, so it is found inside
 * Japanese or Chinese text, which has no spaces.
 *
 * "Open AI transparency" at the start of a sentence is the way to one of our own pages. So "Open AI" in two words counts only where the
 * capital follows another word ("we use Open AI models"), where no word comes after it, or where a word comes after it that begins no name
 * of a page ("Open AI is ..."). "Open AI models are good" cannot be told from a page and passes.
 */
const NAME_START = "(?<![A-Za-z0-9])";
const NAME_END = "(?![A-Za-z])";
const OPEN_AI = "(?<=\\p{L} ?)Open AI|Open AI(?= (?:is|was|are|were|has|and|or|runs|made|makes|provides|built|trained|developed|este|sunt|si|și|sau|ne|a|ist|und|est|et|es|y)(?!\\p{L}))";
const NAMES_AS_WRITTEN = new RegExp(`${NAME_START}(?:Anthropic|ANTHROPIC|Perplexity|Claude|CLAUDE|claude-[a-z]+-\\d|Alibaba|MiMo|Z\\.AI|Z\\.ai|Zhipu|${OPEN_AI})${NAME_END}`,"u");
const NAMES_IN_ANY_CASE = new RegExp(`${NAME_START}(?:openai|open-ai|open ai(?![ -]*\\p{L}|['’]\\p{L})|(?<=\\b(?:by|from) )open ai|deep[ -]?infra|nano[ -]?gpt|deep[ -]?seek|chat[ -]?gpt|gpt[ -]?\\d|glm[ -]?\\d|qwen\\d*|xiaomi(?:mimo)?|zai-org)${NAME_END}`,"iu");

/**
 * Whether an answer names an AI company or model. The assistant never does: any AI provider on the Provider Register may do any job, so a
 * name in an answer is a guess, and the Register is the one place that names them.
 */
export function namesAiProduct(text: string): boolean {
  // Every dash as "-", and nothing invisible: "GPT‑6" is written with a non-breaking hyphen as often as not.
  // A line's end stays: "Open" at the start of the next line begins a sentence.
  const value = text.normalize("NFKC").replace(/\p{Cf}/gu,"").replace(/[\p{Pd}\u2212]/gu,"-").replace(/[^\S\n]/gu," ");
  return NAMES_AS_WRITTEN.test(value) || NAMES_IN_ANY_CASE.test(value.replace(/\n/gu," "));
}
