/*
 * Signing in on a second device, adding a passkey there, the emailed sign-in code and a new passkey's wait, for the
 * click-test.
 *
 * The mock's account is a passkey-only one with a password: on /login, any email and password, then any recovery code
 * ("Use a recovery code"), or "Email me a code" and any six digits but 000000 (which is "wrong", so the refusal can be
 * seen; five wrong tries end the code). For the next 10 minutes the site lets that session add a passkey without
 * confirming again. A passkey added in a session that signed in with an emailed code is "new": its `trusted_from` is
 * 7 days ahead, and every other session is told of it (GET /v1/account/new-passkeys), the one that added it is not.
 * Sessions are told apart by their session cookie. The switch `newpasskey=` seeds a new passkey "added from another
 * device" for every session, so one browser can see the notice; `emailcodes=` sets the account's emailed codes.
 * `codes=NONE` leaves the account with no unused recovery code, so the sign-in page reminds after a sign-in that offers
 * no passkey, and so does Settings → Security; making codes there (POST /v1/account/recovery-codes/regenerate, after
 * confirming it is you) gives ten again.
 *
 * Confirming it is you: any password and any six digits but 000000 (POST /v1/auth/step-up), a passkey (the browser's
 * prompt, which a real browser on 127.0.0.1 refuses unless a pretend passkey is stood in), or, for the everyday actions
 * only, an emailed code (any six digits but 000000). A passkey confirmation of a serious action, from a session that
 * signed in with an emailed code and added a passkey that is still new, is refused with 409 PASSKEY_NOT_YET_TRUSTED, as
 * the real one refuses the new passkey itself (the mock cannot tell which passkey the browser used).
 *
 * Everything lives in memory until the mock stops; no code, password, passkey or CSRF pair is checked.
 */
import { randomBytes, randomUUID } from "node:crypto";

/** The contract's own numbers, copied so this file needs no contract import. */
const WINDOW_MS = 600_000;
const GRANT_MS = 300_000;
const CODE_MS = 600_000;
const RESEND_MS = 60_000;
const CODES_PER_SIGN_IN = 3;
const TRIES = 5;
const WAIT_MS = 7 * 86_400_000;
const EVERYDAY = ["PUBLISH", "DELETE_PRIVATE_DEBATE", "EXPORT_DATA"];
const WRONG_CODE = "000000";
const handle = () => randomBytes(32).toString("base64url");
const refused = (code = "AUTH_CREDENTIALS_INVALID") => ({ error: code, message: code });

type Passkey = { factor_id: string; label: string | null; created_at: string; synced: boolean; trusted_from: string | null; addedBy: string | null };
type Action = "now" | "after_confirmation" | "not_available";
export const NEW_PASSKEY_SCENES = ["NONE", "NOW", "CONFIRM", "ELSEWHERE"] as const;
export type NewPasskeyScene = (typeof NEW_PASSKEY_SCENES)[number];
export const EMAIL_CODES_STATES = ["ON", "OFF", "NOT_OFFERED"] as const;
export type EmailCodesSwitch = (typeof EMAIL_CODES_STATES)[number];
export const RECOVERY_CODES_STATES = ["SOME", "NONE"] as const;
export type RecoveryCodesSwitch = (typeof RECOVERY_CODES_STATES)[number];

let signedInAt: number | null = null;
const added: Passkey[] = [];
const seeded: readonly Passkey[] = Object.freeze([
  { factor_id: "a1a1a1a1-1111-4111-8111-111111111111", label: null, created_at: "2026-10-01T10:00:00.000Z", synced: true, trusted_from: null, addedBy: null },
  { factor_id: "b2b2b2b2-2222-4222-8222-222222222222", label: null, created_at: "2026-11-02T09:30:00.000Z", synced: false, trusted_from: null, addedBy: null }
]);
/** The passkey `newpasskey=` seeds: added yesterday "from another device", trusted 6 days from now. */
const SEEDED_NEW_ID = "c3c3c3c3-3333-4333-8333-333333333333";
let newPasskeyScene: NewPasskeyScene = "NONE";
let seededNew: Passkey | null = null;
let emailCodes: "on" | "off" | "not_offered" = "on";
/** How many of the account's recovery codes are unused. */
let recoveryCodesLeft = 9;
/** Sessions (by session cookie) whose sign-in was an emailed code. */
const weakSessions = new Set<string>();
/** The emailed sign-in code of each sign-in in progress (by its challenge). */
const signInCodes = new Map<string, { sent: number; lastAt: number; expiresAt: number; wrong: number; alive: boolean }>();
/** The last confirmation asked for (a passkey prompt, or an emailed code), which the answer's grant is for. */
let pendingPasskeyConfirmation: Record<string, unknown> | null = null;
let pendingEmailConfirmation: { authorization: Record<string, unknown>; wrong: number; expiresAt: number } | null = null;
/** Settings' "Export your data", so its confirmation (an emailed code among the ways) can be clicked to the end. */
let exportRequestedAt: string | null = null;

/** A full sign-in just happened (the login's second step, or /__mock/sign-in): the 10 minutes start again. */
export function markSignedIn(now = Date.now()): void {
  signedInAt = now;
}

/** `newpasskey=`: NONE, or a new passkey seeded for every session whose "It was me" and "Remove it" are NOW, CONFIRM or ELSEWHERE. */
export function setNewPasskeyScene(scene: NewPasskeyScene, now = Date.now()): void {
  newPasskeyScene = scene;
  seededNew = scene === "NONE" ? null : {
    factor_id: SEEDED_NEW_ID, label: null, created_at: new Date(now - 86_400_000).toISOString(), synced: true,
    trusted_from: new Date(now + WAIT_MS - 86_400_000).toISOString(), addedBy: null
  };
}
/** `emailcodes=`: the account's emailed sign-in codes. */
export function setEmailCodes(state: EmailCodesSwitch): void {
  emailCodes = state === "ON" ? "on" : state === "OFF" ? "off" : "not_offered";
}
/** `codes=`: SOME (nine unused recovery codes) or NONE. */
export function setRecoveryCodes(state: RecoveryCodesSwitch): void {
  recoveryCodesLeft = state === "NONE" ? 0 : 9;
}
export function passkeyScenes() {
  return { newpasskey: newPasskeyScene, emailcodes: emailCodes.toUpperCase(), codes: recoveryCodesLeft === 0 ? "NONE" : "SOME" };
}

const isNew = (value: Passkey, now = Date.now()) => value.trusted_from !== null && Date.parse(value.trusted_from) > now;
const everyPasskey = () => [...seeded, ...added, ...(seededNew ? [seededNew] : [])];

function actions(session: string | null): { trust: Action; remove: Action } {
  if (newPasskeyScene === "CONFIRM") return { trust: "after_confirmation", remove: "after_confirmation" };
  if (newPasskeyScene === "ELSEWHERE") return { trust: "not_available", remove: "not_available" };
  if (newPasskeyScene === "NOW") return { trust: "now", remove: "now" };
  // As the real one: a session that signed in with an emailed code cannot vouch for a new passkey, nor remove one.
  return session !== null && weakSessions.has(session) ? { trust: "not_available", remove: "not_available" } : { trust: "now", remove: "now" };
}

/** The bodies this file sends, for the mock's start-up check against the contract. */
export function passkeyAfterSignInSamples(now = Date.now()) {
  return {
    continuation: continuation(),
    grant: { status: "step_up_complete", csrf_token: handle(), step_up_grant: { action: "ADD_PASSKEY", token: handle(), expires_at: new Date(now + GRANT_MS).toISOString() } },
    options: registrationOptions(),
    methods: authMethods(null),
    sessions: sessionList(now),
    codeSent: { status: "code_sent", expires_at: new Date(now + CODE_MS).toISOString(), resend_after: new Date(now + RESEND_MS).toISOString() },
    newPasskeys: { passkeys: [{ factor_id: SEEDED_NEW_ID, label: null, created_at: new Date(now).toISOString(), trusted_from: new Date(now + WAIT_MS).toISOString(), synced: true }], actions: { trust: "now", remove: "now" } },
    emailCodes: { email_codes: "off" },
    authenticationOptions: authenticationOptions(),
    confirmGrant: grantFor({ action: "TRUST_PASSKEY", target_factor_id: SEEDED_NEW_ID }, now),
    notYetTrusted: { error: "PASSKEY_NOT_YET_TRUSTED", message: "PASSKEY_NOT_YET_TRUSTED", trusted_from: new Date(now + WAIT_MS).toISOString() },
    exportStatus: { status: "PREPARING", requested_at: new Date(now).toISOString() },
    recoveryCodes: newRecoveryCodes()
  };
}

function continuation() {
  return { status: "mfa_required", challenge_token: handle(), available_methods: emailCodes === "on" ? ["passkey", "recovery_code", "email_code"] : ["passkey", "recovery_code"] };
}

/** Ten made-up codes in the shape the real ones have; none of them is checked anywhere. */
function newRecoveryCodes() {
  return { codes: Array.from({ length: 10 }, (_, slot) => `${String(slot + 1).padStart(2, "0")}-${randomBytes(6).toString("hex").toUpperCase().replace(/(.{4})(?=.)/gu, "$1-")}`) };
}

function registrationOptions() {
  const challenge = handle();
  return {
    challenge_handle: handle(),
    expires_at: new Date(Date.now() + GRANT_MS).toISOString(),
    options: {
      challenge,
      rp: { id: "localhost", name: "DebateAI" },
      user: { id: "dXNlci1tb2Nr", name: "Passkey", displayName: "Passkey" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      timeout: 120_000,
      attestation: "none",
      authenticatorSelection: { userVerification: "required", residentKey: "required" }
    }
  };
}

function authenticationOptions() {
  return { challenge_handle: handle(), expires_at: new Date(Date.now() + GRANT_MS).toISOString(), options: { challenge: handle(), rpId: "localhost", timeout: 120_000, userVerification: "required" } };
}

/** Every grant the stand-in gave, by its token: what it was asked for and until when, so a route that needs one can check it. */
const issuedGrants = new Map<string, Readonly<{ authorization: Record<string, unknown>; expiresAt: number }>>();

function grantFor(authorization: Record<string, unknown>, now = Date.now()) {
  const token = handle();
  issuedGrants.set(token, { authorization: { ...authorization }, expiresAt: now + GRANT_MS });
  return { status: "step_up_complete", csrf_token: handle(), step_up_grant: { ...authorization, token, expires_at: new Date(now + GRANT_MS).toISOString() } };
}

/**
 * As the API's grant check: true only for a grant this stand-in gave for exactly this action on exactly this debate, still in time. It is
 * used up either way (a grant serves one press).
 */
export function takeGrant(token: unknown, action: string, targetRunId: string, now = Date.now()): boolean {
  if (typeof token !== "string") return false;
  const grant = issuedGrants.get(token);
  issuedGrants.delete(token);
  return grant !== undefined && grant.expiresAt > now && grant.authorization.action === action && grant.authorization.target_run_id === targetRunId;
}

function authMethods(session: string | null) {
  const now = Date.now();
  const at = (value: Passkey) => ({ factor_id: value.factor_id, type: "passkey", label: value.label, created_at: value.created_at, last_used_at: null, removable: true, synced: value.synced, trusted_from: isNew(value, now) ? value.trusted_from : null });
  // Any password and six digits confirm (the mock has no authenticator app to show), and the emailed code while it is on.
  const ways = ["passkey", "password_totp", ...(emailCodes === "on" ? ["email_code"] : [])];
  return { methods: everyPasskey().map(at), recovery_codes_remaining: recoveryCodesLeft, available_step_up_methods: ways, step_up_providers: [], email_codes: emailCodes, new_passkey_actions: actions(session) };
}

function newPasskeys(session: string | null) {
  const now = Date.now();
  const listed = everyPasskey().filter(value => isNew(value, now) && (value.addedBy === null || value.addedBy !== session));
  return { passkeys: listed.map(value => ({ factor_id: value.factor_id, label: value.label, created_at: value.created_at, trusted_from: value.trusted_from!, synced: value.synced })), actions: actions(session) };
}

function sessionList(now = Date.now()) {
  const day = 86_400_000;
  const lastProof = new Date(signedInAt ?? now - day).toISOString();
  return {
    sessions: [{
      session_id: "5e551011-7c3a-4f2b-9d1e-0a1b2c3d4e5f", created_at: lastProof, last_seen_at: new Date(now).toISOString(),
      idle_expires_at: new Date(now + day).toISOString(), absolute_expires_at: new Date(now + 14 * day).toISOString(), last_mfa_at: lastProof, current: true
    }]
  };
}

export type PasskeySend = (status: number, body: unknown, schema?: string, headers?: Record<string, string | string[]>) => void;

/** The POST routes below whose JSON body this file reads. */
const BODY_ROUTES: ReadonlySet<string> = new Set([
  "POST /v1/auth/login", "POST /v1/auth/login/email-code/send", "POST /v1/auth/login/email-code/complete",
  "POST /v1/account/new-passkeys/trust", "POST /v1/account/new-passkeys/remove", "POST /v1/auth/step-up",
  "POST /v1/auth/passkeys/step-up/options", "POST /v1/auth/step-up/email-code/send", "POST /v1/auth/step-up/email-code/complete",
  "POST /v1/account/recovery-codes/regenerate"
]);
export function passkeyRouteReadsBody(route: string): boolean {
  return BODY_ROUTES.has(route);
}

const field = (body: unknown, name: string): unknown => typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;
/** The session cookie of a request's Cookie header, or null. */
export function sessionOf(cookie: string | undefined): string | null {
  const match = /(?:^|;\s*)__Host-debateai-session=([^;]+)/u.exec(cookie ?? "");
  return match?.[1] ?? null;
}

/**
 * Answers the routes above; false for any other. `body` is the request's JSON (null when it had none), read only for
 * BODY_ROUTES. `session` is the request's session cookie. `signedIn` gives the session cookies a completed sign-in sets.
 */
export function routePasskeyAfterSignIn(route: string, body: unknown, send: PasskeySend, signedIn: () => { cookies: string[]; session: unknown }, session: string | null = null): boolean {
  const now = Date.now();
  const signIn = (byEmail: boolean) => {
    markSignedIn(now);
    const { cookies, session: answer } = signedIn();
    const fresh = sessionOf(cookies.join("; "));
    if (fresh !== null && byEmail) weakSessions.add(fresh);
    send(200, { status: "authenticated", csrf_token: handle(), session: answer }, "AuthenticationResponseSchema", { "set-cookie": cookies });
  };
  if (route === "POST /v1/auth/login") {
    const second = typeof body === "object" && body !== null && "challenge_token" in body;
    if (!second) { send(200, continuation(), "LoginContinuationResponseSchema"); return true; }
    signIn(false);
    return true;
  }
  // The emailed sign-in code: 60 seconds between codes, three per sign-in, ten minutes each; 000000 is the wrong code.
  if (route === "POST /v1/auth/login/email-code/send") {
    const challenge = String(field(body, "challenge_token") ?? "");
    const code = signInCodes.get(challenge);
    // A sign-in that is over (signed in already, or past its code's 10 minutes) may have no more codes.
    if (emailCodes !== "on" || challenge === "" || (code && (!code.alive || now >= code.expiresAt))) { send(401, refused()); return true; }
    if (code && (now - code.lastAt < RESEND_MS || code.sent >= CODES_PER_SIGN_IN)) { send(429, refused("MFA_RATE_LIMITED")); return true; }
    const next = { sent: (code?.sent ?? 0) + 1, lastAt: now, expiresAt: now + CODE_MS, wrong: 0, alive: true };
    signInCodes.set(challenge, next);
    send(200, { status: "code_sent", expires_at: new Date(next.expiresAt).toISOString(), resend_after: next.sent >= CODES_PER_SIGN_IN ? null : new Date(now + RESEND_MS).toISOString() }, "EmailSignInCodeSentResponseSchema");
    return true;
  }
  if (route === "POST /v1/auth/login/email-code/complete") {
    const challenge = String(field(body, "challenge_token") ?? "");
    const code = signInCodes.get(challenge);
    if (!code || !code.alive || now >= code.expiresAt) { send(401, refused()); return true; }
    if (code.wrong >= TRIES) { send(429, refused("MFA_RATE_LIMITED")); return true; }
    if (field(body, "code") === WRONG_CODE) {
      code.wrong += 1;
      send(code.wrong >= TRIES ? 429 : 401, code.wrong >= TRIES ? refused("MFA_RATE_LIMITED") : refused());
      return true;
    }
    code.alive = false;
    signIn(true);
    return true;
  }
  if (route === "POST /v1/auth/passkeys/after-sign-in") {
    // Every refusal is the same answer as the real one, the 10 minutes being over included.
    if (signedInAt === null || now - signedInAt >= WINDOW_MS) { send(401, refused()); return true; }
    send(200, passkeyAfterSignInSamples().grant, "StepUpResponseSchema");
    return true;
  }
  if (route === "POST /v1/auth/passkeys/enrollment/options") { send(200, registrationOptions(), "PasskeyRegistrationOptionsResponseSchema"); return true; }
  if (route === "POST /v1/auth/passkeys/enrollment/complete") {
    const weak = session !== null && weakSessions.has(session);
    added.push({ factor_id: randomUUID(), label: null, created_at: new Date(now).toISOString(), synced: false, trusted_from: weak ? new Date(now + WAIT_MS).toISOString() : null, addedBy: session });
    send(200, { status: "enrolled" }, "PasskeyEnrollmentResponseSchema");
    return true;
  }
  // New recovery codes: only with the permission that confirming it is you gives. The old ones stop counting.
  if (route === "POST /v1/account/recovery-codes/regenerate") {
    if (typeof field(body, "step_up_grant") !== "string") { send(401, refused()); return true; }
    recoveryCodesLeft = 10;
    send(200, newRecoveryCodes(), "RecoveryCodesResponseSchema");
    return true;
  }
  if (route === "GET /v1/account/auth-methods") { send(200, authMethods(session), "AuthMethodsResponseSchema"); return true; }
  if (route === "GET /v1/auth/sessions") { send(200, sessionList(), "SessionListSchema"); return true; }
  if (route === "GET /v1/account/new-passkeys") { send(200, newPasskeys(session), "NewPasskeysResponseSchema"); return true; }
  // "It was me" and "Remove it": "now" needs nothing, "after_confirmation" a grant, "not_available" is refused.
  if (route === "POST /v1/account/new-passkeys/trust" || route === "POST /v1/account/new-passkeys/remove") {
    const trust = route.endsWith("/trust");
    const id = field(body, "factor_id");
    const target = everyPasskey().find(value => value.factor_id === id && isNew(value, now));
    const allowed = actions(session)[trust ? "trust" : "remove"];
    if (!target || allowed === "not_available" || (allowed === "after_confirmation" && typeof field(body, "step_up_grant") !== "string")) { send(401, refused()); return true; }
    if (target === seededNew) {
      setNewPasskeyScene("NONE", now);
    } else if (trust) target.trusted_from = null;
    else added.splice(added.indexOf(target), 1);
    send(204, null);
    return true;
  }
  if (route === "POST /v1/account/email-codes/off" || route === "POST /v1/account/email-codes/on") {
    if (emailCodes === "not_offered") { send(401, refused()); return true; }
    emailCodes = route.endsWith("/off") ? "off" : "on";
    send(200, { email_codes: emailCodes }, "EmailCodesResponseSchema");
    return true;
  }
  // Confirming it is you.
  if (route === "POST /v1/auth/step-up") {
    const authorization = field(body, "authorization");
    if (field(body, "code") === WRONG_CODE || typeof authorization !== "object" || authorization === null) { send(401, refused()); return true; }
    send(200, grantFor(authorization as Record<string, unknown>, now), "StepUpResponseSchema");
    return true;
  }
  if (route === "POST /v1/auth/passkeys/step-up/options") {
    const authorization = field(body, "authorization");
    pendingPasskeyConfirmation = typeof authorization === "object" && authorization !== null ? authorization as Record<string, unknown> : null;
    send(200, authenticationOptions(), "PasskeyAuthenticationOptionsResponseSchema");
    return true;
  }
  if (route === "POST /v1/auth/passkeys/step-up/complete") {
    const authorization = pendingPasskeyConfirmation;
    pendingPasskeyConfirmation = null;
    if (authorization === null) { send(401, refused()); return true; }
    const newHere = added.find(value => value.addedBy !== null && value.addedBy === session && isNew(value, now));
    if (newHere && !EVERYDAY.includes(String(authorization.action))) {
      send(409, { error: "PASSKEY_NOT_YET_TRUSTED", message: "PASSKEY_NOT_YET_TRUSTED", trusted_from: newHere.trusted_from }, "PasskeyNotYetTrustedSchema");
      return true;
    }
    send(200, grantFor(authorization, now), "StepUpResponseSchema");
    return true;
  }
  if (route === "POST /v1/auth/step-up/email-code/send") {
    const authorization = field(body, "authorization");
    if (emailCodes !== "on" || typeof authorization !== "object" || authorization === null || !EVERYDAY.includes(String((authorization as Record<string, unknown>).action))) { send(401, refused()); return true; }
    pendingEmailConfirmation = { authorization: authorization as Record<string, unknown>, wrong: 0, expiresAt: now + CODE_MS };
    send(200, { status: "code_sent", expires_at: new Date(now + CODE_MS).toISOString(), resend_after: new Date(now + RESEND_MS).toISOString() }, "EmailConfirmCodeSentResponseSchema");
    return true;
  }
  if (route === "POST /v1/auth/step-up/email-code/complete") {
    const pending = pendingEmailConfirmation;
    if (pending === null || now >= pending.expiresAt) { send(401, refused()); return true; }
    if (field(body, "code") === WRONG_CODE) {
      pending.wrong += 1;
      if (pending.wrong >= TRIES) pendingEmailConfirmation = null;
      send(pending.wrong >= TRIES ? 429 : 401, pending.wrong >= TRIES ? refused("MFA_RATE_LIMITED") : refused());
      return true;
    }
    pendingEmailConfirmation = null;
    send(200, grantFor(pending.authorization, now), "StepUpResponseSchema");
    return true;
  }
  // Export your data: NONE until asked for with a grant, then PREPARING (nothing is ever sent).
  if (route === "GET /v1/account/export") { send(200, exportRequestedAt === null ? { status: "NONE" } : { status: "PREPARING", requested_at: exportRequestedAt }, "DataExportStatusSchema"); return true; }
  if (route === "POST /v1/account/export") {
    exportRequestedAt = new Date(now).toISOString();
    send(200, { status: "PREPARING", requested_at: exportRequestedAt }, "DataExportStatusSchema");
    return true;
  }
  return false;
}
