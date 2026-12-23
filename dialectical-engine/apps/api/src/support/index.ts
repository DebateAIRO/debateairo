import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { SupportConfigurationPort, SupportConfigurationState } from "@debateai/register";
import type { LoadedHelpCorpus } from "@debateai/support-kb";
import { isSupportLanguage, type SupportLanguage } from "@debateai/support-kb/catalog";
import { clientIpNetworkScope, normalizeClientIp } from "../client-ip.js";
import { SupportC3AdmissionWindow } from "./c3-admission.js";
import type { SupportAnswerPort } from "./answer.js";
import { classifySupportMessage } from "./classify.js";
import { recognisedSupportCrisis } from "./crisis-first.js";
import { classifyPublicGuideBoundary, privateRecordRefusal } from "./public-guide-boundary.js";
import { formatIncidentAnswer, type SupportIncidentRepositoryPort } from "./incidents.js";
import { SupportMessageLimiter, supportMessageLimitsFrom } from "./memory-limits.js";
import type { SupportDegradedPort } from "./degraded.js";
import { supportTemplate } from "./templates.js";
import { recoverySecurityGuidance, type SupportSecurityRecoveryKind } from "./security-guidance.js";
import type { HelpChatConversationPort, HelpChatSaved, HelpChatSavedOutcome } from "./conversations.js";

export const SUPPORT_ROUTE_PATHS = Object.freeze([
  "POST /v1/support/messages",
  "GET /v1/support/status"
] as const);
export type SupportRoutePath = typeof SUPPORT_ROUTE_PATHS[number];

export interface SupportKnowledgeStatusPort {
  status(): Promise<Readonly<{ kbVersion: string; shipped: number; ignored: number }>>;
  snapshot?(version: string): LoadedHelpCorpus | undefined;
}

/**
 * No case or message repository of the old support store is composed for the chat. Since 0252 each admitted exchange is saved,
 * encrypted, through `conversations` (absent: nothing is saved), and a failed save is reported by code alone through `report`.
 */
export interface SupportApplication {
  readonly configuration: Pick<SupportConfigurationPort, "current">;
  readonly limiter: SupportMessageLimiter;
  readonly degraded: Pick<SupportDegradedPort, "isDegraded">;
  readonly answer?: SupportAnswerPort;
  readonly incidents?: Pick<SupportIncidentRepositoryPort, "readActiveIncidents">;
  readonly knowledge: SupportKnowledgeStatusPort;
  readonly sourcePseudonym: (network: string) => string;
  readonly clock?: () => Date;
  readonly conversations?: HelpChatConversationPort;
  /** One code, never a word of the conversation: `support.conversation.write_failed`. */
  readonly report?: (code: string) => void;
}

export type SupportAdmissionScope = "supportReads" | "supportSessions" | "supportModelCalls";
export type SupportAdmission = Readonly<{
  gate(reply: FastifyReply, scope: SupportAdmissionScope, route: SupportRoutePath, key: string): boolean;
  charge(scope: SupportAdmissionScope, route: SupportRoutePath, key: string): boolean;
}>;
export type SupportRoutePolicy = (route: SupportRoutePath) => Readonly<{
  config: Readonly<{
    auth: "public" | "user" | "operator";
    origin?: "trusted";
    // The shared policy table's session member; the support routes are "optional" ones.
    session?: "optional" | "best-effort" | "unextended";
  }>;
}>;

const SUPPORT_MESSAGE_BYTE_CEILING = 16 * 1_024;
/** How long the route waits for a save before it answers without one. */
const CONVERSATION_SAVE_BOUND_MS = 2_000;
/** The conversation token the browser sends back: 32 random bytes, base64url (the contract's SupportConversationTokenSchema). */
const CONVERSATION_TOKEN = /^[A-Za-z0-9_-]{43}$/u;
const SUPPORT_STATUS_CACHE_MS = 1_000;
const POST_MESSAGE = "POST /v1/support/messages" as const;
const GET_STATUS = "GET /v1/support/status" as const;

function languageFrom(value: unknown): SupportLanguage | null {
  return isSupportLanguage(value) ? value : null;
}
function unavailable(reply: FastifyReply) {
  return reply.status(503).send({ error: "SUPPORT_NOT_COMPOSED" });
}
function disabledCode(state: SupportConfigurationState): string | null {
  if (state.kind === "DISABLED") return state.code;
  return state.snapshot.values.supportEnabled ? null : "SUPPORT_DISABLED";
}
function clientIp(request: FastifyRequest): string {
  return normalizeClientIp(request.ip)
    ?? normalizeClientIp(request.raw.socket.remoteAddress)
    ?? "unknown";
}
function sourceOf(application: SupportApplication, request: FastifyRequest): string {
  return application.sourcePseudonym(clientIpNetworkScope(clientIp(request)));
}
function rateLimited(reply: FastifyReply, language: SupportLanguage) {
  return reply.status(429).send({
    outcome: "RATE_LIMITED", text: supportTemplate("RATE_LIMITED", language)
  });
}
function countryClosed(reply: FastifyReply, language: SupportLanguage) {
  return reply.status(403).send({
    outcome: "DISABLED", code: "COUNTRY_SERVICE_UNAVAILABLE",
    text: supportTemplate("COUNTRY_UNAVAILABLE", language)
  });
}
function tooLong(reply: FastifyReply, language: SupportLanguage) {
  return reply.send({ outcome: "TOO_LONG", text: supportTemplate("TOO_LONG", language) });
}

/** The exchange the route saves: the person's message, as it came, and what is shown back. */
type SupportExchange = Readonly<{ text: string; language: SupportLanguage; token: string | null }>;
type SupportReplyBody = Readonly<Record<string, unknown>> & Readonly<{ outcome: HelpChatSavedOutcome; text: string }>;

function idsOf(list: unknown): readonly string[] {
  return Array.isArray(list) ? list.flatMap((item: unknown) => typeof item === "object" && item !== null
    && typeof (item as { id?: unknown }).id === "string" ? [(item as { id: string }).id] : []) : [];
}

/**
 * Saves one exchange within CONVERSATION_SAVE_BOUND_MS. Null when nothing is composed, when the save fails, or when it takes
 * longer: the person is answered anyway, without a token, and the failure is reported by its code alone.
 */
async function saveExchange(
  application: SupportApplication, request: FastifyRequest, exchange: SupportExchange, body: SupportReplyBody
): Promise<HelpChatSaved | null> {
  const conversations = application.conversations;
  if (conversations === undefined) return null;
  const link = typeof body.link === "string" ? body.link : typeof body.refusal_link === "string" ? body.refusal_link : undefined;
  const saving = conversations.record({
    token: exchange.token, ownerRef: request.authenticatedSession?.ownerRef ?? null, language: exchange.language,
    personText: exchange.text,
    shown: { outcome: body.outcome, text: body.text, sources: idsOf(body.sources), actions: idsOf(body.actions),
      ...(link === undefined ? {} : { link }) }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"LATE">((resolve) => {
    timer = setTimeout(() => resolve("LATE"), CONVERSATION_SAVE_BOUND_MS);
    timer.unref?.();
  });
  try {
    const saved = await Promise.race([saving, late]);
    if (saved !== "LATE") return saved;
    saving.catch(() => undefined);
  } catch {
    // Reported below; the person's text never leaves this function.
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  application.report?.("support.conversation.write_failed");
  return null;
}

export function installSupportRoutes(
  api: FastifyInstance,
  application: SupportApplication | undefined,
  policy: SupportRoutePolicy,
  admit: SupportAdmission,
  countryClosedFor?: (request: FastifyRequest) => boolean
): void {
  const admission = new SupportC3AdmissionWindow();
  const closedHere = (request: FastifyRequest): boolean => countryClosedFor?.(request) === true;
  const modelShare = (sourceKey: string): boolean =>
    admit.charge("supportModelCalls", POST_MESSAGE, sourceKey);
  let statusCache: Readonly<{ at: number; body: Readonly<Record<string, unknown>> }> | null = null;
  /**
   * Every reply after the limiter admitted the message goes through here: saved, then sent. The one exception is the help-numbers
   * reply to a message read as a crisis (CRISIS), from the recogniser or the answer service, which is sent and never saved.
   */
  const answered = async (
    request: FastifyRequest, reply: FastifyReply, exchange: SupportExchange, body: SupportReplyBody, status = 200
  ) => {
    const saved = application === undefined ? null : await saveExchange(application, request, exchange, body);
    return reply.status(status).send(saved === null ? body : { ...body, ...saved });
  };

  api.post("/v1/support/messages", policy(POST_MESSAGE), async (request, reply) => {
    const body = typeof request.body === "object" && request.body !== null
      && !Array.isArray(request.body) ? request.body as Readonly<Record<string, unknown>> : {};
    const candidateLanguage = languageFrom(body.language) ?? "en";
    if (closedHere(request)) return countryClosed(reply, candidateLanguage);
    if (typeof body.text === "string"
      && Buffer.byteLength(body.text, "utf8") > SUPPORT_MESSAGE_BYTE_CEILING) {
      return tooLong(reply, candidateLanguage);
    }
    const language = languageFrom(body.language);
    const keys = Object.keys(body).sort().join(",");
    if ((keys !== "language,text" && keys !== "conversation,language,text")
      || typeof body.text !== "string" || language === null
      || (keys === "conversation,language,text"
        && (typeof body.conversation !== "string" || !CONVERSATION_TOKEN.test(body.conversation)))) {
      return reply.status(400).send({ error: "SUPPORT_MESSAGE_INVALID" });
    }
    if (recognisedSupportCrisis(body.text) !== null) {
      return reply.send({ outcome: "CRISIS", text: supportTemplate("CRISIS_SUPPORT", language),
        can_escalate: true, sources: [], actions: [] });
    }
    if (application === undefined) return unavailable(reply);
    const state = await application.configuration.current();
    const code = disabledCode(state);
    if (code !== null) {
      return reply.send({ outcome: "DISABLED", code, text: supportTemplate("DISABLED", language) });
    }
    if (state.kind !== "AVAILABLE") {
      return reply.send({ outcome: "DISABLED", code: state.code,
        text: supportTemplate("DISABLED", language) });
    }
    const now = (application.clock ?? (() => new Date()))();
    const timeDecision = admission.observeTime(now.getTime());
    if (!timeDecision.admitted) return rateLimited(reply, language);
    if ([...body.text].length > state.snapshot.values.supportLimitMessageCharacters) {
      return tooLong(reply, language);
    }
    const classification = classifySupportMessage(body.text);
    const publicGuideBoundary = classifyPublicGuideBoundary(body.text, language);
    const source = sourceOf(application, request);
    const admitted = application.limiter.admit({
      source, ownerRef: request.authenticatedSession?.ownerRef ?? null,
      injection: classification.outcome === "REFUSE_INJECTION", atMs: now.getTime(),
      limits: supportMessageLimitsFrom(state.snapshot.values)
    });
    if (admitted === "RATE_LIMITED") return rateLimited(reply, language);
    // From here every reply is saved with the person's message, but a CRISIS reply (below), which leaves no trace.
    const exchange: SupportExchange = Object.freeze({ text: body.text, language,
      token: typeof body.conversation === "string" ? body.conversation : null });

    if (publicGuideBoundary.kind === "PRIVATE_RECORD_REQUEST"
      && classification.outcome !== "REFUSE_INJECTION"
      && classification.outcome !== "REFUSE_SAFETY") {
      return answered(request, reply, exchange, { outcome: "REFUSE_ZONE", text: privateRecordRefusal(language),
        sources: [], actions: [] });
    }
    if (classification.securityNavigation === "FORGOT_PASSWORD"
      || classification.securityOperation === "CREDENTIAL_OPERATION") {
      const recoveryKind: SupportSecurityRecoveryKind =
        classification.securityNavigation === "FORGOT_PASSWORD"
        && classification.securityOperation === "CREDENTIAL_OPERATION"
          ? "CREDENTIAL_OPERATION_AND_FORGOT_PASSWORD"
          : classification.securityNavigation === "FORGOT_PASSWORD"
            ? "FORGOT_PASSWORD" : "CREDENTIAL_OPERATION";
      return answered(request, reply, exchange, { outcome: "REFUSE_ZONE",
        text: recoverySecurityGuidance(recoveryKind, language),
        sources: [], actions: [],
        ...(classification.securityNavigation === "FORGOT_PASSWORD"
          ? { refusal_link: "/recover" } : {}) });
    }
    if (classification.outcome === "INCIDENT") {
      if (application.incidents === undefined) return unavailable(reply);
      return answered(request, reply, exchange, formatIncidentAnswer(
        await application.incidents.readActiveIncidents(), language
      ));
    }
    if (classification.outcome === "REFUSE_ZONE"
      || classification.outcome === "REFUSE_INJECTION"
      || classification.outcome === "REFUSE_SAFETY") {
      const text = classification.outcome === "REFUSE_ZONE" && classification.link !== null
        ? supportTemplate("REFUSE_ZONE", language).replace("{link}", classification.link)
        : supportTemplate(classification.outcome, language);
      return answered(request, reply, exchange, { outcome: classification.outcome, text,
        ...(classification.outcome === "REFUSE_ZONE" && classification.link !== null
          ? { link: classification.link } : {}) });
    }
    if (!modelShare(source)) {
      return answered(request, reply, exchange, {
        outcome: "RATE_LIMITED", text: supportTemplate("RATE_LIMITED", language)
      }, 429);
    }
    const knowledge = await application.knowledge.status();
    const snapshot = application.knowledge.snapshot?.(knowledge.kbVersion);
    if (snapshot === undefined) {
      return answered(request, reply, exchange, { outcome: "DEGRADED",
        code: "SUPPORT_KB_SNAPSHOT_UNAVAILABLE", text: supportTemplate("DEGRADED", language) }, 503);
    }
    if (application.answer !== undefined) {
      const result = await application.answer.respond({
        text: body.text, language, detectedLanguage: classification.language,
        overrideLanguage: null, modelRef: state.snapshot.values.supportModelRef,
        kbVersion: knowledge.kbVersion, snapshot,
        signedIn: request.authenticatedSession !== undefined, receivedAt: now
      });
      const shown = { text: result.text, can_escalate: result.canEscalate,
        sources: result.sources ?? [], actions: result.actions ?? [] };
      // A CRISIS reply from the answer service (help numbers) leaves no trace either: neither text nor that it happened.
      if (result.outcome === "CRISIS") return reply.send({ outcome: result.outcome, ...shown });
      return answered(request, reply, exchange, { outcome: result.outcome, ...shown });
    }
    return answered(request, reply, exchange, { outcome: "DEGRADED", code: "SUPPORT_RELAY_NOT_COMPOSED",
      text: supportTemplate("DEGRADED", language) }, 503);
  });

  api.get("/v1/support/status", policy(GET_STATUS), async (request, reply) => {
    if (closedHere(request)) return countryClosed(reply, "en");
    if (application === undefined) return unavailable(reply);
    if (!admit.gate(reply, "supportReads", GET_STATUS, sourceOf(application, request))) return reply;
    const now = (application.clock ?? (() => new Date()))().getTime();
    if (statusCache !== null && now >= statusCache.at
      && now - statusCache.at < SUPPORT_STATUS_CACHE_MS) return reply.send(statusCache.body);
    const [configuration, knowledge] = await Promise.all([
      application.configuration.current(), application.knowledge.status()
    ]);
    const degraded = application.degraded.isDegraded();
    const body = Object.freeze({
      configuration: { kind: configuration.kind },
      relay_state: degraded.degraded && degraded.reason === "relay" ? "UNAVAILABLE" : "AVAILABLE",
      kb_version: knowledge.kbVersion,
      kb_loaded: { shipped: knowledge.shipped }
    });
    statusCache = Object.freeze({ at: now, body });
    return reply.send(body);
  });
}
