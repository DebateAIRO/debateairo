/*
 * Signing in on a second device, and adding a passkey there, for the click-test.
 *
 * The mock's account is a passkey-only one: on /login, any email and password, then any recovery code ("Use a recovery
 * code"), signs in. For the next 10 minutes the site lets that session add a passkey without confirming again, which is
 * what the sign-in page's "Add a passkey on this device" and Settings → Security's quicker "Create a passkey" use. The
 * account's sign-in methods read one passkey kept in a password manager (synced) and one on a single device, plus every
 * passkey added here (said to be on this device). Everything lives in memory until the mock stops; no code, password,
 * passkey or CSRF pair is checked.
 */
import { randomBytes, randomUUID } from "node:crypto";

/** The contract's own window (PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS), copied so this file needs no contract import. */
const WINDOW_MS = 600_000;
/** How long a permission to add a passkey lasts once given, as the real one. */
const GRANT_MS = 300_000;
const handle = () => randomBytes(32).toString("base64url");

type Passkey = { factor_id: string; label: string | null; created_at: string; synced: boolean };
let signedInAt: number | null = null;
const added: Passkey[] = [];
const seeded: readonly Passkey[] = Object.freeze([
  { factor_id: "a1a1a1a1-1111-4111-8111-111111111111", label: null, created_at: "2026-10-01T10:00:00.000Z", synced: true },
  { factor_id: "b2b2b2b2-2222-4222-8222-222222222222", label: null, created_at: "2026-11-02T09:30:00.000Z", synced: false }
]);

/** A full sign-in just happened (the login's second step, or /__mock/sign-in): the 10 minutes start again. */
export function markSignedIn(now = Date.now()): void {
  signedInAt = now;
}

/** The bodies this file sends, for the mock's start-up check against the contract. */
export function passkeyAfterSignInSamples(now = Date.now()) {
  return {
    continuation: { status: "mfa_required", challenge_token: handle(), available_methods: ["passkey", "recovery_code"] },
    grant: { status: "step_up_complete", csrf_token: handle(), step_up_grant: { action: "ADD_PASSKEY", token: handle(), expires_at: new Date(now + GRANT_MS).toISOString() } },
    options: registrationOptions(),
    methods: authMethods(),
    sessions: sessionList(now)
  };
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

function authMethods() {
  const at = (value: Passkey) => ({ factor_id: value.factor_id, type: "passkey", label: value.label, created_at: value.created_at, last_used_at: null, removable: true, synced: value.synced });
  return { methods: [...seeded, ...added].map(at), recovery_codes_remaining: 9, available_step_up_methods: ["passkey"], step_up_providers: [] };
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

/**
 * Answers the routes above; false for any other. `body` is the request's JSON (null when it had none), read only for
 * the login's two steps, which share one path. `signedIn` gives the session cookies a completed sign-in sets.
 */
export function routePasskeyAfterSignIn(route: string, body: unknown, send: PasskeySend, signedIn: () => { cookies: string[]; session: unknown }): boolean {
  if (route === "POST /v1/auth/login") {
    const second = typeof body === "object" && body !== null && "challenge_token" in body;
    if (!second) { send(200, passkeyAfterSignInSamples().continuation, "LoginContinuationResponseSchema"); return true; }
    markSignedIn();
    const { cookies, session } = signedIn();
    send(200, { status: "authenticated", csrf_token: handle(), session }, "AuthenticationResponseSchema", { "set-cookie": cookies });
    return true;
  }
  if (route === "POST /v1/auth/passkeys/after-sign-in") {
    // Every refusal is the same answer as the real one, the 10 minutes being over included.
    if (signedInAt === null || Date.now() - signedInAt >= WINDOW_MS) { send(401, { error: "AUTH_CREDENTIALS_INVALID", message: "AUTH_CREDENTIALS_INVALID" }); return true; }
    send(200, passkeyAfterSignInSamples().grant, "StepUpResponseSchema");
    return true;
  }
  if (route === "POST /v1/auth/passkeys/enrollment/options") { send(200, registrationOptions(), "PasskeyRegistrationOptionsResponseSchema"); return true; }
  if (route === "POST /v1/auth/passkeys/enrollment/complete") {
    added.push({ factor_id: randomUUID(), label: null, created_at: new Date().toISOString(), synced: false });
    send(200, { status: "enrolled" }, "PasskeyEnrollmentResponseSchema");
    return true;
  }
  if (route === "GET /v1/account/auth-methods") { send(200, authMethods(), "AuthMethodsResponseSchema"); return true; }
  if (route === "GET /v1/auth/sessions") { send(200, sessionList(), "SessionListSchema"); return true; }
  return false;
}
