export {
  SUPPORT_LOCALES,
  isSupportLanguage,
  supportLocaleNames,
  type SupportLanguage,
} from "./locale.js";
export type SupportCorpusLanguage = "en" | "ro";
export type SupportAudience = "any" | "anonymous" | "member" | "owner" | "operator";
export type SupportAvailability =
  | "public"
  | "signed-out"
  | "signed-in"
  | "owner"
  | "public-reference"
  | "unresolved"
  | "excluded";
export type SupportRouteDisposition = "action" | "trusted-context-only" | "excluded";

export const SUPPORT_ACTION_IDS = Object.freeze([
  "home",
  "start-debate",
  "sign-in",
  "sign-up",
  "help",
  "support-status",
  "method",
  "sample-transcript",
  "settings",
  "active-sessions",
  "security",
  "privacy-preferences",
  "delete-account",
  "public-catalog",
  "your-debates",
  "owner-debate",
  "public-debate",
  "forgot-password",
] as const);

export type SupportActionId = (typeof SUPPORT_ACTION_IDS)[number];

export type SupportAction = Readonly<{
  id: SupportActionId;
  label: string;
  href: string;
}>;

export type SupportActionDefinition = Readonly<{
  id: SupportActionId;
  labels: Readonly<Record<SupportCorpusLanguage, string>>;
  availability: SupportAvailability;
  href: string | null;
}>;

export type SupportCapability = Readonly<{
  id: string;
  route: string;
  labels: Readonly<Record<SupportCorpusLanguage, string>>;
  audience: SupportAudience;
  availability: SupportAvailability;
  disposition: SupportRouteDisposition;
  actionIds: readonly SupportActionId[];
  articleIds: readonly string[];
  searchTerms: Readonly<Record<SupportCorpusLanguage, readonly string[]>>;
}>;

export type SupportGuideLabel = Readonly<{
  articleId: string;
  actionId: SupportActionId | null;
  sourceBinding: boolean;
  capabilityBinding: boolean;
  requiresNavigationIntent: boolean;
  labels: Readonly<Record<SupportCorpusLanguage, readonly string[]>>;
}>;

export type SupportSourcePolicy = Readonly<{
  id: string;
  requiredSourceIds: readonly string[];
  allowedSourceIds: readonly string[];
  recoverySourceIds: readonly string[];
}>;

export type SupportSourcePolicyDefinition = SupportSourcePolicy & Readonly<{
  requiredActionIds: readonly SupportActionId[];
}>;

function labels(en: string, ro: string): Readonly<Record<SupportCorpusLanguage, string>> {
  return Object.freeze({ en, ro });
}

function terms(en: readonly string[], ro: readonly string[]): Readonly<Record<SupportCorpusLanguage, readonly string[]>> {
  return Object.freeze({ en: Object.freeze([...en]), ro: Object.freeze([...ro]) });
}

function capability(value: SupportCapability): SupportCapability {
  return Object.freeze({
    ...value,
    labels: Object.freeze({ ...value.labels }),
    actionIds: Object.freeze([...value.actionIds]),
    articleIds: Object.freeze([...value.articleIds]),
    searchTerms: Object.freeze({
      en: Object.freeze([...value.searchTerms.en]),
      ro: Object.freeze([...value.searchTerms.ro]),
    }),
  });
}

function action(value: SupportActionDefinition): SupportActionDefinition {
  return Object.freeze({ ...value, labels: Object.freeze({ ...value.labels }) });
}

function guideLabel(
  articleId: string,actionId: SupportActionId | null,
  en: readonly string[],ro: readonly string[],sourceBinding = true,
  capabilityBinding = sourceBinding,requiresNavigationIntent = false
): SupportGuideLabel {
  return Object.freeze({
    articleId,actionId,sourceBinding,capabilityBinding,requiresNavigationIntent,labels:terms(en,ro)
  });
}

export const SUPPORT_ACTION_CATALOG: readonly SupportActionDefinition[] = Object.freeze([
  action({ id: "home", labels: labels("Home", "Acasă"), availability: "public", href: "/" }),
  action({ id: "start-debate", labels: labels("Start a debate", "Pornește o dezbatere"), availability: "public", href: null }),
  action({ id: "sign-in", labels: labels("Log in", "Autentificați-vă"), availability: "signed-out", href: "/login" }),
  action({ id: "sign-up", labels: labels("Create account", "Creați un cont"), availability: "signed-out", href: "/sign-up" }),
  action({ id: "help", labels: labels("Help", "Ajutor"), availability: "public", href: "/help" }),
  action({ id: "support-status", labels: labels("Service status", "Starea serviciului"), availability: "public", href: "/help#service-status" }),
  action({ id: "method", labels: labels("Method", "Metodă"), availability: "signed-out", href: "/#method" }),
  action({ id: "sample-transcript", labels: labels("Transcripts", "Transcrieri"), availability: "signed-out", href: "/#transcripts" }),
  action({ id: "settings", labels: labels("Settings", "Setări"), availability: "signed-in", href: "/settings" }),
  action({ id: "active-sessions", labels: labels("Active sessions", "Sesiuni active"), availability: "signed-in", href: "/settings#active-sessions-heading" }),
  action({ id: "security", labels: labels("Security", "Securitate"), availability: "signed-in", href: "/settings/security" }),
  action({ id: "privacy-preferences", labels: labels("Privacy", "Confidențialitate"), availability: "signed-in", href: "/settings#consent-privacy-heading" }),
  action({ id: "delete-account", labels: labels("Delete account", "Ștergeți contul"), availability: "signed-in", href: "/settings#account-deletion-heading" }),
  action({ id: "public-catalog", labels: labels("Public debates", "Dezbateri publice"), availability: "signed-in", href: "/?tab=public" }),
  action({ id: "your-debates", labels: labels("Your debates", "Dezbaterile dvs."), availability: "signed-in", href: "/?tab=yours" }),
  action({ id: "owner-debate", labels: labels("Open your debate", "Deschideți dezbaterea dumneavoastră"), availability: "owner", href: null }),
  action({ id: "public-debate", labels: labels("Open public debate", "Deschideți dezbaterea publică"), availability: "public-reference", href: null }),
  action({ id: "forgot-password", labels: labels("Recovery access", "Acces de recuperare"), availability: "signed-out", href: "/recover" }),
]);

/** Closed visitor-visible labels copied from the reviewed public menu inventory. */
export const SUPPORT_GUIDE_LABELS: readonly SupportGuideLabel[] = Object.freeze([
  guideLabel("app-navigation","home",["Home","Library"],["Acasă","Bibliotecă"]),
  guideLabel("app-navigation","start-debate",["Start a debate","New debate","Ask a question","Start a round"],["Pornește o dezbatere","Dezbatere nouă","Puneți o întrebare","Pornește o rundă"]),
  guideLabel("settings-help-menus","settings",["Settings","Account","Account settings"],["Setări","Cont","Account","Setările contului"]),
  guideLabel("app-navigation","help",["Help","Help conversation"],["Ajutor","Conversație de ajutor"]),
  guideLabel("support-status-limits","support-status",["Support status","Service status"],["Starea serviciului de asistență","Starea serviciului","Starea publică a serviciului"]),
  guideLabel("app-navigation","method",["How it works","Method"],["Cum funcționează","Metodă"]),
  guideLabel("app-navigation","sample-transcript",["Sample debate","Transcript","Transcripts"],["Exemplu de dezbatere","Transcriere","Transcrieri"]),
  guideLabel("settings-help-menus","active-sessions",["Active sessions"],["Sesiuni active","Sesiunile active"]),
  guideLabel("settings-help-menus","security",["Security"],["Securitate"]),
  guideLabel("settings-help-menus","privacy-preferences",["Privacy preferences","Privacy"],["Preferințe de confidențialitate","Preferințele de confidențialitate","Confidențialitate"]),
  guideLabel("settings-help-menus","delete-account",["Delete account","Account deletion","Account deletion controls"],["Șterge contul","Ștergere a contului","Opțiunile de ștergere a contului"]),
  guideLabel("app-navigation","public-catalog",["Public debates","Public debate library","Browse public debates"],["Dezbateri publice","Biblioteca publică","Biblioteca de dezbateri publice"]),
  guideLabel("app-navigation","your-debates",["Your debates","My debates"],["Dezbaterile tale","Dezbaterile mele"],true,true,true),
  guideLabel("account-access","sign-in",["Sign in","Login"],["Autentificare"]),
  guideLabel("account-access","sign-up",["Create account","Sign up","Register"],["Creează un cont","Înregistrare"]),
  guideLabel("guide-how-it-works","owner-debate",["Open your debate","Owner debate"],["Deschide dezbaterea ta","Dezbaterea proprietarului"]),
  guideLabel("view-public-debate","public-debate",["Open public debate"],["Deschide dezbaterea publică"]),
  guideLabel("account-access","forgot-password",["Forgot password", "Recovery access"],["Am uitat parola", "Acces de recuperare"]),
  guideLabel("getting-started-debate","start-debate",["Create a debate"],["Creez o dezbatere","Creează o dezbatere"],false),
  guideLabel("getting-started-debate","start-debate",["New debate"],["Dezbatere nouă"],false,true),
  guideLabel("app-navigation",null,["Pricing","Theme","Identity chip","Compact Help","Topic primers","Cookie preferences"],["Prețuri","Temă","Indicator de identitate","Ajutor compact","Sugestii de subiect","Preferințe cookie"]),
  guideLabel("debate-topic-and-description",null,["Topic"],["Subiect"]),
  guideLabel("getting-started-debate",null,["Free or Premium plan","Depth","Steering"],["Plan Gratuit sau Premium","Adâncime","Dirijare"]),
  guideLabel("risk-tier-choice",null,["Risk tier"],["Nivel de risc"]),
  guideLabel("budget-tier-choice",null,["Budget tier"],["Nivel de buget"]),
  guideLabel("debate-workspace-menus",null,["Thread","Split","Tree","Map","Scoring diagnostics","Replay","Workspace","Honesty"],["Fir","Împărțit","Arbore","Hartă","Diagnostic de evaluare","Repetă generarea","Spațiu de lucru","Transparență"]),
  guideLabel("export-json",null,["Export"],["Exportă"]),
  guideLabel(
    "guide-how-it-works",null,
    ["How it works","How a debate works"],
    ["Cum funcționează","Cum funcționează o dezbatere"]
  ),
  guideLabel("support-cases",null,["Report a bug","Email support"],["Raportează o eroare","Asistență prin email"]),
  guideLabel("account-access",null,["Verify email","Enroll MFA"],["Verifică emailul","Configurează MFA"]),
]);

/** Source-set rules for requests whose reviewed meaning spans more than one menu destination. */
export const SUPPORT_SOURCE_POLICIES: readonly SupportSourcePolicyDefinition[] = Object.freeze([
  Object.freeze({
    id:"your-and-public-debates",
    requiredActionIds:Object.freeze(["your-debates","public-catalog"] as const),
    requiredSourceIds:Object.freeze(["app-navigation"]),
    allowedSourceIds:Object.freeze(["app-navigation","browse-public-debates"]),
    recoverySourceIds:Object.freeze(["app-navigation"])
  })
]);

export const SUPPORT_CAPABILITIES: readonly SupportCapability[] = Object.freeze([
  capability({
    id: "product-identity",
    route: "/",
    labels: labels("About Dialectical Engine", "Despre Dialectical Engine"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["product-identity"],
    searchTerms: terms(
      ["product", "identity", "overview", "purpose"],
      ["produs", "identitate", "prezentare", "scop"]
    ),
  }),
  capability({
    id: "home-library",
    route: "/",
    labels: labels("Home and debate library", "Acasă și biblioteca de dezbateri"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: ["home", "public-catalog", "your-debates", "method", "sample-transcript"],
    articleIds: ["app-navigation", "browse-public-debates", "getting-started-debate"],
    searchTerms: terms(["home", "library", "browse", "public", "debates"], ["acasă", "bibliotecă", "răsfoire", "public", "dezbateri"]),
  }),
  capability({
    id: "new-debate",
    route: "/new",
    labels: labels("Create a debate with plan controls", "Creează o dezbatere cu opțiunile planului"),
    audience: "member",
    availability: "signed-in",
    disposition: "action",
    actionIds: ["start-debate"],
    articleIds: ["getting-started-debate", "debate-topic-and-description", "risk-tier-choice", "budget-tier-choice"],
    searchTerms: terms(["create", "start", "topic", "risk", "budget", "depth", "plan"], ["creează", "pornește", "subiect", "risc", "buget", "adâncime", "plan"]),
  }),
  capability({
    id: "owner-debate",
    route: "/debate/[id]",
    labels: labels("Owner debate workspace", "Spațiul de lucru al proprietarului"),
    audience: "owner",
    availability: "owner",
    disposition: "trusted-context-only",
    actionIds: ["owner-debate"],
    articleIds: ["guide-how-it-works", "export-json", "publish-a-debate", "debate-workspace-menus", "unpublish-a-debate", "delete-a-private-debate", "unsupported-capabilities"],
    searchTerms: terms(["workspace", "tree", "thread", "split", "map", "export", "publish", "delete"], ["spațiu", "arbore", "fir", "hartă", "export", "publicare", "ștergere"]),
  }),
  capability({
    id: "public-debate",
    route: "/public/debate/[id]",
    labels: labels("Published debate", "Dezbatere publicată"),
    audience: "any",
    availability: "public-reference",
    disposition: "trusted-context-only",
    actionIds: ["public-debate"],
    articleIds: ["view-public-debate", "public-answer-disclosure", "export-json"],
    searchTerms: terms(["public", "published", "shared", "link", "snapshot"], ["public", "publicată", "distribuit", "link", "copie"]),
  }),
  capability({
    id: "help-desk",
    route: "/help",
    labels: labels("Support conversations and the support email address", "Conversații de asistență și adresa de email de asistență"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: ["help", "support-status"],
    articleIds: ["app-navigation", "settings-help-menus", "support-cases", "support-status-limits"],
    searchTerms: terms(["help", "support", "email", "human", "status"], ["ajutor", "asistență", "email", "persoană", "stare"]),
  }),
  capability({
    id: "ai-transparency",
    route: "/ai-transparency",
    labels: labels("AI transparency", "Transparență privind IA"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["ai-transparency"],
    searchTerms: terms(
      ["transparency", "label", "AI-generated", "machine-readable", "marking", "watermark", "disclosure"],
      ["transparență", "etichetă", "generat de AI", "citibil automat", "marcaj", "filigran", "declarație"]
    ),
  }),
  capability({
    id: "legal-notice",
    route: "/legal",
    labels: labels("Legal notice and company details", "Informații legale și datele companiei"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(
      ["legal notice", "company details", "imprint", "contact", "trade register", "complaints"],
      ["informații legale", "datele companiei", "contact", "registrul comerțului", "reclamații"]
    ),
  }),
  capability({
    id: "legal-terms",
    route: "/terms",
    labels: labels("Terms of service", "Termenii serviciului"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(["terms", "terms of service", "contract", "agreement"], ["termeni", "termeni și condiții", "contract", "acord"]),
  }),
  capability({
    id: "legal-terms-versions",
    route: "/terms/versions",
    labels: labels("Terms versions", "Versiunile termenilor"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(["terms versions", "previous terms", "changes to the terms"], ["versiuni termeni", "termeni anteriori", "modificări ale termenilor"]),
  }),
  capability({
    id: "legal-privacy",
    route: "/privacy",
    labels: labels("Privacy policy", "Politica de confidențialitate"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(["privacy policy", "personal data", "GDPR"], ["politica de confidențialitate", "date personale", "GDPR"]),
  }),
  capability({
    id: "legal-health-data",
    route: "/privacy/us-health-data",
    labels: labels("US health data privacy", "Datele de sănătate (SUA)"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(["health data", "Washington", "My Health My Data"], ["date de sănătate", "Washington", "My Health My Data"]),
  }),
  capability({
    id: "legal-cookies",
    route: "/cookies",
    labels: labels("Cookie policy", "Politica privind modulele cookie"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(["cookies", "cookie policy", "local storage"], ["cookie-uri", "politica privind cookie-urile", "stocare locală"]),
  }),
  capability({
    id: "legal-providers",
    route: "/providers",
    labels: labels("Model providers", "Furnizori de modele"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(["model providers", "sub-processors", "AI providers", "transfers"], ["furnizori de modele", "subprocesatori", "furnizori AI", "transferuri"]),
  }),
  capability({
    id: "sign-in",
    route: "/login",
    labels: labels("Log in and saved MFA recovery", "Autentificați-vă și recuperare MFA salvată"),
    audience: "anonymous",
    availability: "signed-out",
    disposition: "action",
    actionIds: ["sign-in", "forgot-password"],
    articleIds: ["account-access"],
    searchTerms: terms(["login", "sign in", "authenticator", "recovery code", "forgot password"], ["autentificare", "autentificator", "cod de recuperare", "am uitat parola"]),
  }),
  capability({
    id: "sign-up",
    route: "/sign-up",
    labels: labels("Create account", "Creați un cont"),
    audience: "anonymous",
    availability: "signed-out",
    disposition: "action",
    actionIds: ["sign-up"],
    articleIds: ["account-access"],
    searchTerms: terms(["register", "sign up", "account", "email verification"], ["înregistrare", "cont", "verificare email"]),
  }),
  capability({
    id: "settings",
    route: "/settings",
    labels: labels("Settings", "Setări"),
    audience: "member",
    availability: "signed-in",
    disposition: "action",
    actionIds: ["settings", "security", "active-sessions", "privacy-preferences", "delete-account"],
    articleIds: ["settings-help-menus", "account-settings", "privacy-consent"],
    searchTerms: terms(["settings", "sessions", "privacy", "consent", "security", "delete account"], ["setări", "sesiuni", "confidențialitate", "consimțământ", "securitate", "ștergere cont"]),
  }),
  capability({
    id: "verify-email",
    route: "/verify-email",
    labels: labels("Email verification state", "Starea verificării emailului"),
    audience: "anonymous",
    availability: "excluded",
    disposition: "excluded",
    actionIds: [],
    articleIds: ["account-access"],
    searchTerms: terms(["verify email", "verification link"], ["verificare email", "link de verificare"]),
  }),
  capability({
    id: "enroll-mfa",
    route: "/enroll-mfa",
    labels: labels("MFA enrollment state", "Starea înscrierii MFA"),
    audience: "anonymous",
    availability: "excluded",
    disposition: "excluded",
    actionIds: [],
    articleIds: ["account-access"],
    searchTerms: terms(["MFA", "authenticator", "enrollment"], ["MFA", "autentificator", "înscriere"]),
  }),
  capability({
    id: "operator-workers",
    route: "/admin/workers",
    labels: labels("Operator-only worker view", "Vizualizare a lucrătorilor doar pentru operatori"),
    audience: "operator",
    availability: "excluded",
    disposition: "excluded",
    actionIds: [],
    articleIds: ["unsupported-capabilities"],
    searchTerms: terms(["workers", "operator", "deployment"], ["lucrători", "operator", "implementare"]),
  }),
  capability({
    id: "billing-pricing",
    route: "/pricing",
    labels: labels("Pricing", "Prețuri"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["account-settings"],
    searchTerms: terms(
      ["pricing", "monthly price", "subscription", "Plus", "Pro", "Max"],
      ["prețuri", "preț lunar", "abonament", "Plus", "Pro", "Max"]
    ),
  }),
  capability({
    id: "billing-checkout",
    route: "/checkout",
    labels: labels("Subscription card form", "Formularul de card pentru abonament"),
    audience: "member",
    availability: "excluded",
    disposition: "excluded",
    actionIds: [],
    articleIds: ["account-settings"],
    searchTerms: terms(["card form", "subscribe", "card details"], ["formular de card", "abonare", "datele cardului"]),
  }),
  capability({
    id: "billing-checkout-return",
    route: "/checkout/return",
    labels: labels("Subscription confirmation", "Confirmarea abonamentului"),
    audience: "member",
    availability: "excluded",
    disposition: "excluded",
    actionIds: [],
    articleIds: ["account-settings"],
    searchTerms: terms(
      ["bank check", "card result", "waiting for the bank"],
      ["verificarea băncii", "rezultatul cardului", "așteptarea băncii"]
    ),
  }),
  capability({
    id: "billing-card-change",
    route: "/settings/card",
    labels: labels("Update card", "Actualizați cardul"),
    audience: "member",
    availability: "excluded",
    disposition: "excluded",
    actionIds: [],
    articleIds: ["account-settings"],
    searchTerms: terms(["card change", "update card", "another card"], ["schimbare card", "actualizare card", "alt card"]),
  }),
  capability({
    id: "billing-cancel",
    route: "/cancel",
    labels: labels("Cancel a plan", "Anularea unui abonament"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["account-settings"],
    searchTerms: terms(["cancel", "stop renewal", "end subscription"], ["anulare", "oprire reînnoire", "încheiere abonament"]),
  }),
  capability({
    id: "billing-withdraw",
    route: "/withdraw",
    labels: labels("Withdraw from a plan", "Retragerea dintr-un abonament"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["account-settings"],
    searchTerms: terms(["withdraw", "right of withdrawal", "14 days"], ["retragere", "dreptul de retragere", "14 zile"]),
  }),
  capability({
    id: "legal-privacy-versions",
    route: "/privacy/versions",
    labels: labels("All versions of this policy", "Toate versiunile acestei politici"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(
      ["privacy policy versions", "previous privacy policy", "changes to the privacy policy"],
      ["versiuni ale politicii de confidențialitate", "politica de confidențialitate anterioară", "modificări ale politicii de confidențialitate"]
    ),
  }),
  capability({
    id: "legal-terms-version-text",
    route: "/terms/versions/[sha256]",
    labels: labels("One earlier version of the terms", "O versiune anterioară a termenilor"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(["archived terms", "terms text", "terms version"], ["termeni arhivați", "textul termenilor", "versiune a termenilor"]),
  }),
  capability({
    id: "legal-privacy-version-text",
    route: "/privacy/versions/[sha256]",
    labels: labels("One earlier version of the privacy policy", "O versiune anterioară a politicii de confidențialitate"),
    audience: "any",
    availability: "public",
    disposition: "action",
    actionIds: [],
    articleIds: ["privacy-consent"],
    searchTerms: terms(
      ["archived privacy policy", "privacy policy text", "privacy policy version"],
      ["politica de confidențialitate arhivată", "textul politicii de confidențialitate", "versiune a politicii de confidențialitate"]
    ),
  }),
]);

export const SUPPORT_PAGE_ROUTES: readonly string[] = Object.freeze(
  // Knowing these stateful routes grants no model-selectable action or private account authority.
  // V4 initial (2026-10-28): the V4 pages (at /debates since 6 Dec 2026, /v4 before) are known here too, with no support action yet.
  // 0157 (D1): the statements of reasons page, with no support action.
  // Owner, 29 Nov 2026: /contact, the company's facts and mailboxes, known here with no support action. A capability for
  // it would change the reviewed catalogue digest (reviews/manifest.json), which only a new catalogue review may do.
  // Owner, 3 Dec 2026: /about, who we are, known here the same way, with no support action.
  [...new Set([...SUPPORT_CAPABILITIES.map(({ route }) => route),
    "/contact", "/about",
    "/admin/invitation", "/admin/reviews", "/admin/team", "/social/complete", "/recover", "/settings/security", "/verify-recovery-email", "/reset-password", "/recover-authenticator", "/recover/help", "/verify-backup-email", "/export", "/settings/notices",
    "/debates", "/debates/[id]", "/debates/[id]/report",
    // A public debate's full report, for every visitor: known here with no support action.
    "/public/debate/[id]/report",
    // A person's private copy of a public debate, their own only: known here with no support action.
    "/public/debate/[id]/private-copy"
  ])].sort(),
);

export const SUPPORT_PROXY_ROUTES: readonly string[] = Object.freeze(["/api/[...path]"]);

export const SUPPORT_CATALOG_CANONICAL = JSON.stringify({
  schemaVersion: 1,
  actions: SUPPORT_ACTION_CATALOG,
  capabilities: SUPPORT_CAPABILITIES,
  proxies: SUPPORT_PROXY_ROUTES,
});
