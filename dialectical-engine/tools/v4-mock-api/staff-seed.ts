/**
 * The Team page's reads (/admin/team), so the page can be looked at against the mock: the Owner's enrollment, the
 * security-key check that unlocks the team tools, the members and the audit (from the render tests' Owner scenario,
 * tests/render/fixtures/staff-team-ui.json), and the Owner's own groups (the team's limit, the quotas, who may buy, the
 * requests to get back into an account) in the shapes the render tests use, the Owner's AI cost (ai-cost-seed.ts), the Owner's
 * AI problems (ai-problems-seed.ts), every AI call of one debate (ai-calls-seed.ts), the Owner's spending gates (gates-seed.ts),
 * what is going on right now (right-now-seed.ts) and the help chat's saved conversations (made up below).
 *
 * Reads only. Every change the page can ask for is refused (403), so nothing here pretends a change was made. The
 * security key itself is the browser's business: a browser with no key cannot pass the check, so whoever looks at the
 * page stands in a pretend key in the page first (see the README, "The Team page").
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { aiCallsPage } from "./ai-calls-seed.js";
import { aiCostDebate, aiCostExpected, aiCostPage } from "./ai-cost-seed.js";
import { aiProblemsPage } from "./ai-problems-seed.js";
import { gatesPage } from "./gates-seed.js";
import { rightNowAnswer, type RightNowScene } from "./right-now-seed.js";

const here = dirname(fileURLToPath(import.meta.url));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fixture: any = JSON.parse(readFileSync(join(here, "../../tests/render/fixtures/staff-team-ui.json"), "utf8"));
const owner = fixture.scenarios.owner;

const OWNER = "11111111-1111-4111-8111-111111111111";
const MEMBER = "33333333-3333-4333-8333-333333333333";
const HOLDER = "44444444-4444-4444-8444-444444444444";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const at = (offset: number) => new Date(Date.now() + offset).toISOString();
/** Who may read AI work (0235), for the mock's life: the holder may since two days ago, the member may not. */
const aiWorkReaderSince = new Map<string, string | null>([[MEMBER, null], [HOLDER, at(-2 * DAY)]]);
const aiWorkReaders = () => [...aiWorkReaderSince].map(([staffId, since]) => ({ staff_id: staffId, pseudonym: `staff-${staffId.replaceAll("-", "")}`, since }));
/** Who may read help chats (0252), for the mock's life: nobody but the Owner at first. */
const helpChatReaderSince = new Map<string, string | null>([[MEMBER, null], [HOLDER, null]]);
const helpChatReaders = () => [...helpChatReaderSince].map(([staffId, since]) => ({ staff_id: staffId, pseudonym: `staff-${staffId.replaceAll("-", "")}`, since }));
/**
 * Sixty made-up saved help chats, one an hour back from now, so the list has a second page. The second shares the first one's
 * reference (A0000000), so a search for it shows the line that more than one conversation has this reference.
 */
const HELP_CHAT_LANGUAGES = ["en", "ro", "de", "ar"] as const;
const helpChats = Array.from({ length: 60 }, (_, index) => {
  const id = `${(0xa0000000 + (index === 1 ? 0 : index) * 0x10001).toString(16)}-${index === 1 ? "1111" : "0000"}-4000-8000-${String(index).padStart(12, "0")}`;
  return { id, reference: id.slice(0, 8).toUpperCase(), started_at: at(-(index + 1) * HOUR - 300_000), last_message_at: at(-(index + 1) * HOUR),
    language: HELP_CHAT_LANGUAGES[index % HELP_CHAT_LANGUAGES.length]!, signed_in: index % 3 === 0, turns: 2 + 2 * (index % 4) };
});

/** The "Right now" tab's scene, for the mock's life (/__mock/set?rightnow=). */
let rightNowScene: RightNowScene = "LINE";
export function setRightNowScene(scene: RightNowScene): void { rightNowScene = scene; }

/** The staff cookies in the exact forms the website's proxy passes (app/api/[...path]/route.ts lawfulSetCookie). */
function staffCookies(): string[] {
  const token = () => randomBytes(32).toString("base64url");
  return [
    `__Host-debateai-staff=${token()}; Path=/; Max-Age=28800; HttpOnly; Secure; SameSite=Strict`,
    `__Host-debateai-staff-csrf=${token()}; Path=/; Max-Age=28800; Secure; SameSite=Strict`
  ];
}

function teamLimit() {
  const now = new Date();
  return {
    amount_micros: 40_000_000, revision: 3, spent_micros: 12_500_000, committed_micros: 2_250_000,
    month_starts_at: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString(),
    month_ends_at: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(),
    is_owner: true, partner: null, log: []
  };
}
function allowances() {
  const name = (id: string) => `staff-${id.replaceAll("-", "")}`;
  return {
    limits: { maximum_grant_micros: 50_000_000, maximum_day_micros: 5_000_000, maximum_week_micros: 20_000_000, maximum_lifetime_ms: 2_592_000_000 },
    members: [
      { staff_id: OWNER, pseudonym: name(OWNER), is_owner: true, revision: 0, allowance: null },
      { staff_id: MEMBER, pseudonym: name(MEMBER), is_owner: false, revision: 2, allowance: null },
      { staff_id: HOLDER, pseudonym: name(HOLDER), is_owner: false, revision: 4,
        allowance: { grant_id: "55555555-5555-4555-8555-555555555555", amount_micros: 30_000_000, day_micros: 3_000_000, week_micros: 10_000_000, starts_at: at(-5 * DAY), expires_at: at(15 * DAY), spent_micros: 1_250_000 } }
    ],
    log: [{ kind: "GIVEN", subject_staff_id: HOLDER, actor_staff_id: OWNER, amount_micros: 30_000_000, day_micros: 3_000_000, week_micros: 10_000_000, expires_at: at(15 * DAY), at: at(-5 * DAY), notice: "SENT" }]
  };
}
function buyers() {
  return {
    applies: true, environment: "sandbox", team_count: 2, cap: 20, revision: 4,
    buyers: [{ ref: "11111111-1111-4111-8111-111111111111", masked_address: "a•••@example.com", since: at(-3 * DAY) },
      { ref: "22222222-2222-4222-8222-222222222222", masked_address: null, since: at(-7 * DAY) }]
  };
}
function recovery() {
  const ask = (ref: string, masked: string | null, changes: Record<string, unknown> = {}) => ({
    ref, revision: 3, stage: "REQUESTED", masked_address: masked, requested_at: at(-DAY), request_expires_at: at(2 * DAY),
    approved_at: null, not_before: null, finish_expires_at: null, account_created_at: at(-400 * DAY), last_sign_in_at: at(-20 * DAY),
    passkeys: 2, authenticator_app: true, saved_codes_left: false, security_hold: false, risk_mark: false, ever_paid: true, earlier_requests: 1, ...changes
  });
  return {
    daily_cap: 3, approved_today: 1,
    requests: [ask("11111111-1111-4111-8111-111111111111", "a•••@example.com"),
      ask("22222222-2222-4222-8222-222222222222", null, { passkeys: 0, authenticator_app: false, saved_codes_left: true, ever_paid: null, earlier_requests: 0, revision: 7 }),
      ask("33333333-3333-4333-8333-333333333333", "c•••@example.com", { stage: "WAITING", approved_at: at(-DAY), not_before: at(2 * DAY), finish_expires_at: at(9 * DAY), revision: 5 })]
  };
}

export type StaffSend = (status: number, body: unknown, schema?: string, headers?: Record<string, string | string[]>) => void;

/** Answers the Team page's reads; false for a path that is not one of them. `parts` is the path without "/v1". */
export function routeStaff(req: IncomingMessage, parts: readonly string[], method: string, send: StaffSend): boolean {
  if (parts[0] !== "admin") return false;
  const path = `/${parts.slice(1).join("/")}`;
  const route = `${method} ${path}`;
  const holdsStaff = (req.headers.cookie ?? "").includes("__Host-debateai-staff-csrf=");
  // Plain ifs and a table, no switch: the source audit asks every switch for an exhaustive fall-through, which open strings have none of.
  if (route === "GET /enrollment") { send(200, owner.enrollment, "SelectedStaffEnrollmentResponseSchema"); return true; }
  if (route === "POST /webauthn/elevation/options") {
    // The fixture's handle is fine for the render tests' stand-in browser; the real one decodes it, and 43 "A"s are 32 whole bytes.
    const handle = "A".repeat(43);
    send(200, { ...fixture.webauthnOptions, challenge_handle: handle, options: { ...fixture.webauthnOptions.options, challenge: handle } }, "StaffAuthenticationOptionsResponseSchema");
    return true;
  }
  if (route === "POST /webauthn/elevation/verify") {
    send(200, { ...owner.elevation, capabilities: [...owner.elevation.capabilities, "PUBLICATION_REVIEW"], expires_at: at(DAY / 3) }, "StaffElevationResponseSchema", { "set-cookie": staffCookies() });
    return true;
  }
  // "Read this reply" on the AI problems tab (0235): a made-up reply and its facts for any stored reply id.
  if (method === "POST" && parts.length === 4 && parts[1] === "ai-work" && parts[3] === "read") {
    if (!holdsStaff) { send(401, { error: "STAFF_AUTHORITY_INVALID" }); return true; }
    send(200, { reply: "{\"satisfied\": false, \"problem\": \"A practice reply, made up for the mock.\", \"part\": \"answer\"}",
      refusal_detail: "A practice refusal: problem must be at most 4000 characters.", basis: "PAID",
      facts: { site: "PATH_CHECK:CHECK_ANSWER:1", model: "practice-model", outcome: "REFUSED", level: "low", started_at: at(-HOUR), finished_at: at(-HOUR + 40_000),
        parse_status: "SCHEMA_FAILED", failure_class: null, finish_reason: "stop", limit: 4000, thinking_tokens: 812, issues: ["TOO_LONG@problem"] } },
      "AiWorkReadResponseSchema");
    return true;
  }
  // A saved help chat opened (0252): two made-up exchanges for any listed conversation.
  if (method === "POST" && parts.length === 4 && parts[1] === "help-chats" && parts[3] === "read") {
    if (!holdsStaff) { send(401, { error: "STAFF_AUTHORITY_INVALID" }); return true; }
    const chat = helpChats.find((item) => item.id === parts[2]);
    if (chat === undefined) { send(404, { error: "HELP_CHAT_READ_NOT_FOUND" }); return true; }
    const turn = (seq: number, role: "person" | "helper", outcome: string, text: string, more: Record<string, unknown> = {}) =>
      ({ seq, role, at: chat.started_at, outcome, text, sources: [], actions: [], link: null, ...more });
    const { turns: _turns, ...facts } = chat;
    send(200, { ...facts, turns: [
      turn(1, "person", "ANSWER_GROUNDED", "How do I make my debate public? (made up for the mock)"),
      turn(2, "helper", "ANSWER_GROUNDED", "Open the debate and press Publish. A practice answer, made up for the mock.",
        { sources: ["publish-a-debate"], actions: ["open-debates"], link: "/help" }),
      turn(3, "person", "OFF_TOPIC", "What is the weather like today?"),
      turn(4, "helper", "OFF_TOPIC", "I can only help with this site. A practice answer, made up for the mock.")
    ] }, "HelpChatReadResponseSchema");
    return true;
  }
  // Who may read help chats (0252): the Owner's list, and a gift or a taking back after the pretend key, for the mock's life.
  if (parts[1] === "help-chats" && parts[2] === "readers") {
    if (!holdsStaff) { send(401, { error: "STAFF_AUTHORITY_INVALID" }); return true; }
    if (method === "GET" && parts.length === 3) { send(200, { members: helpChatReaders() }, "HelpChatReadersPageSchema"); return true; }
    const member = parts.length === 4 ? helpChatReaderSince.has(parts[3]!) : false;
    if (!member || (method !== "POST" && method !== "DELETE")) { send(404, { error: "HELP_CHAT_READER_NOT_A_MEMBER" }); return true; }
    const given = helpChatReaderSince.get(parts[3]!) !== null;
    if (method === "POST" && given) { send(409, { error: "HELP_CHAT_READER_ALREADY" }); return true; }
    if (method === "DELETE" && !given) { send(409, { error: "HELP_CHAT_READER_NOT_GIVEN" }); return true; }
    helpChatReaderSince.set(parts[3]!, method === "POST" ? new Date().toISOString() : null);
    send(200, { operation_id: randomUUID(), outcome: "COMPLETED", recorded_at: new Date().toISOString() }, "SecurityReceiptSchema");
    return true;
  }
  // Who may read AI work (0235): the Owner's list, and a gift or a taking back after the pretend key, for the mock's life.
  if (parts[1] === "ai-work" && parts[2] === "readers") {
    if (!holdsStaff) { send(401, { error: "STAFF_AUTHORITY_INVALID" }); return true; }
    if (method === "GET" && parts.length === 3) { send(200, { members: aiWorkReaders() }, "AiWorkReadersPageSchema"); return true; }
    const member = parts.length === 4 ? aiWorkReaderSince.has(parts[3]!) : false;
    if (!member || (method !== "POST" && method !== "DELETE")) { send(404, { error: "AI_WORK_READER_NOT_A_MEMBER" }); return true; }
    const given = aiWorkReaderSince.get(parts[3]!) !== null;
    if (method === "POST" && given) { send(409, { error: "AI_WORK_READER_ALREADY" }); return true; }
    if (method === "DELETE" && !given) { send(409, { error: "AI_WORK_READER_NOT_GIVEN" }); return true; }
    aiWorkReaderSince.set(parts[3]!, method === "POST" ? new Date().toISOString() : null);
    send(200, { operation_id: randomUUID(), outcome: "COMPLETED", recorded_at: new Date().toISOString() }, "SecurityReceiptSchema");
    return true;
  }
  if (method !== "GET") { send(403, { error: "STAFF_REQUEST_REFUSED" }); return true; }
  // The team reads need the team sign-in, as the API's do.
  if (!holdsStaff) { send(401, { error: "STAFF_AUTHORITY_INVALID" }); return true; }
  // The Owner's AI cost (ai-cost-seed.ts): the span the page asks for (7 days when it names none), and one debate by any of its ids.
  if (path === "/ai-cost") {
    const days = Number(new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("days") ?? "7");
    if (!Number.isInteger(days) || days < 1 || days > 90) { send(400, { error: "STAFF_INPUT_INVALID" }); return true; }
    send(200, aiCostPage(days), "AiCostPageSchema");
    return true;
  }
  // The saved help chats (0252): 50 at a time, newest last message first, before the page's cursor and by reference.
  if (path === "/help-chats") {
    const query = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
    const before = query.get("before");
    const reference = (query.get("reference") ?? "").toUpperCase();
    if (reference !== "" && !/^[0-9A-F]{1,8}$/u.test(reference)) { send(422, { error: "STAFF_INPUT_INVALID" }); return true; }
    const shown = helpChats.filter((chat) => (before === null || chat.last_message_at < before) && chat.reference.startsWith(reference)).slice(0, 50);
    send(200, { conversations: shown, next_before: shown.length === 50 ? shown.at(-1)!.last_message_at : null }, "HelpChatsPageSchema");
    return true;
  }
  // The Owner's AI problems (ai-problems-seed.ts): today, the last 7 or the last 30 days (7 when the page names none).
  if (path === "/ai-problems") {
    const days = Number(new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("days") ?? "7");
    if (days !== 1 && days !== 7 && days !== 30) { send(422, { error: "STAFF_INPUT_INVALID" }); return true; }
    send(200, aiProblemsPage(days), "AiProblemsTabSchema");
    return true;
  }
  // What is going on right now (right-now-seed.ts), in the scene set with /__mock/set?rightnow=.
  if (path === "/right-now") {
    const answer = rightNowAnswer(rightNowScene);
    send(answer.status, answer.body, answer.status === 200 ? "RightNowPageSchema" : undefined);
    return true;
  }
  // What the debates of the last 30 days were expected to take beside what they took (0243); it takes no question.
  if (path === "/ai-cost/expected") {
    if (new URL(req.url ?? "/", "http://127.0.0.1").search !== "") { send(422, { error: "STAFF_INPUT_INVALID" }); return true; }
    send(200, aiCostExpected(), "AiCostExpectedSchema");
    return true;
  }
  if (parts.length === 4 && parts[1] === "ai-cost" && parts[2] === "debate") {
    const debate = aiCostDebate(parts[3]!.toLowerCase());
    if (debate === null) send(404, { error: "NOT_FOUND" }); else send(200, debate, "AiCostDebateSchema");
    return true;
  }
  // Every AI call of one debate (ai-calls-seed.ts): a page of 500 after `after`, or the calls with a problem alone.
  if (parts.length === 3 && parts[1] === "ai-calls") {
    const asked = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
    const after = asked.get("after");
    const only = asked.get("only");
    if ((after !== null && !/^[1-9][0-9]{0,15}$/u.test(after)) || (only !== null && only !== "problems")) { send(422, { error: "STAFF_INPUT_INVALID" }); return true; }
    const calls = aiCallsPage(parts[2]!.toLowerCase(), after === null ? null : Number(after), only === "problems");
    if (calls === null) send(404, { error: "NOT_FOUND" }); else send(200, calls, "AiCallsTabSchema");
    return true;
  }
  const reads: Readonly<Record<string, () => readonly [unknown, string]>> = {
    "/team": () => [{ ...owner.team, next_cursor: null }, "StaffTeamPageSchema"],
    "/audit": () => [{ ...owner.audit, next_cursor: null }, "StaffAuditPageSchema"],
    "/team-limit": () => [teamLimit(), "TeamLimitPageSchema"],
    "/team-allowances": () => [allowances(), "TeamAllowancePageSchema"],
    "/preview-buyers": () => [buyers(), "PreviewBuyersPageSchema"],
    "/recovery-permits": () => [recovery(), "RecoveryPermitsPageSchema"],
    "/gates": () => [gatesPage(), "GatesPageSchema"]
  };
  const read = Object.hasOwn(reads, path) ? reads[path] : undefined;
  if (read === undefined) return false;
  const [body, schema] = read();
  send(200, body, schema);
  return true;
}
