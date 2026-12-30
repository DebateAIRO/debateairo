import { describe, expect, it } from "vitest";
import {
  authorizationPolicyInventory,
  buildApi,
  type AskApplication
} from "@debateai/api";
import { contractInventory, staffContractInventory } from "@debateai/contract";
import {
  RETIRED_DEV_HEADER,TEST_APP_ORIGIN,testHttpIdentity,
  testSessionApplication,testSessionHeaders
} from "../support/httpSession.js";
import { questionCheckPass } from "../support/questionCheckPass.js";
import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from "../../apps/api/src/ai-generated.js";
import type { AnswerStoryApplication } from "../../apps/api/src/stories.js";
import type { AnswerDisclosureApplication } from "../../apps/api/src/disclosures.js";
import type { AnswerMapViewApplication } from "../../apps/api/src/map-views.js";
import { storedStoryRecord } from "../support/storyApiFixtures.js";

const OWNED_RUN_ID = "11111111-1111-4111-8111-111111111111";
const ANSWER_ID = "22222222-2222-4222-8222-222222222222";
const NODE_ID = "33333333-3333-4333-8333-333333333333";

const EXPECTED_AUTHORIZATION_MATRIX = Object.freeze([
  { route: "POST /v1/auth/password-reset/start", auth: "public", origin: "trusted", resource: "identity", action: "start-password-reset" },
  { route: "POST /v1/auth/password-reset/exchange", auth: "public", origin: "trusted", resource: "identity", action: "exchange-password-reset" },
  { route: "GET /v1/auth/password-reset/status", auth: "public", resource: "identity", action: "read-password-reset" },
  { route: "POST /v1/auth/password-reset/complete", auth: "public", origin: "trusted", resource: "identity", action: "complete-password-reset" },
  { route: "POST /v1/auth/password-reset/cancel", auth: "public", origin: "trusted", resource: "identity", action: "cancel-password-reset" },
  { route: "POST /v1/auth/password-reset/cancel-current", auth: "public", origin: "trusted", resource: "identity", action: "cancel-current-password-reset" },
  { route: "GET /v1/account/backup-email", auth: "user", resource: "identity", action: "read-backup-email" },
  { route: "POST /v1/account/backup-email/verify/start", auth: "user", origin: "trusted", resource: "identity", action: "start-backup-email-verification" },
  { route: "POST /v1/account/backup-email/verify/confirm", auth: "public", origin: "trusted", resource: "identity", action: "confirm-backup-email-verification" },
  { route: "POST /v1/auth/mfa-recovery/start", auth: "public", origin: "trusted", resource: "identity", action: "start-mfa-recovery" },
  { route: "POST /v1/auth/mfa-recovery/exchange", auth: "public", origin: "trusted", resource: "identity", action: "exchange-mfa-recovery" },
  { route: "GET /v1/auth/mfa-recovery/status", auth: "public", resource: "identity", action: "read-mfa-recovery" },
  { route: "POST /v1/auth/mfa-recovery/totp/begin", auth: "public", origin: "trusted", resource: "identity", action: "bind-mfa-recovery-factor" },
  { route: "POST /v1/auth/mfa-recovery/totp/verify", auth: "public", origin: "trusted", resource: "identity", action: "verify-mfa-recovery-factor" },
  { route: "POST /v1/auth/mfa-recovery/codes/generate", auth: "public", origin: "trusted", resource: "identity", action: "generate-mfa-recovery-codes" },
  { route: "POST /v1/auth/mfa-recovery/codes/confirm", auth: "public", origin: "trusted", resource: "identity", action: "confirm-mfa-recovery-codes" },
  { route: "POST /v1/auth/mfa-recovery/complete", auth: "public", origin: "trusted", resource: "identity", action: "complete-mfa-recovery" },
  { route: "POST /v1/auth/mfa-recovery/cancel", auth: "public", origin: "trusted", resource: "identity", action: "cancel-mfa-recovery" },
  { route: "POST /v1/auth/mfa-recovery/cancel-current", auth: "public", origin: "trusted", resource: "identity", action: "cancel-current-mfa-recovery" },
  // Owner ruling 2026-10-09: the emailed finish link after the 24-hour wait.
  { route: "POST /v1/auth/mfa-recovery/finish/status", auth: "public", origin: "trusted", resource: "identity", action: "read-mfa-recovery-finish" },
  { route: "POST /v1/auth/mfa-recovery/finish", auth: "public", origin: "trusted", resource: "identity", action: "finish-mfa-recovery" },
  // 0188: the person's side of the Owner's permit for a locked-out account; each call carries its own emailed link.
  { route: "POST /v1/auth/recovery-permit/start", auth: "public", origin: "trusted", resource: "identity", action: "start-recovery-permit" },
  { route: "POST /v1/auth/recovery-permit/request", auth: "public", origin: "trusted", resource: "identity", action: "request-recovery-permit" },
  { route: "POST /v1/auth/recovery-permit/cancel", auth: "public", origin: "trusted", resource: "identity", action: "cancel-recovery-permit" },
  { route: "POST /v1/auth/recovery-permit/finish/status", auth: "public", origin: "trusted", resource: "identity", action: "read-recovery-permit-finish" },
  { route: "POST /v1/auth/recovery-permit/finish", auth: "public", origin: "trusted", resource: "identity", action: "finish-recovery-permit" },

  // Approved account-flow capabilities: exact authority and Origin classes, independent of declaration order.
  ...['begin','status','passkey-options','complete'].map((step,index)=>({route:index===0?'POST /v1/account/social/{provider}/step-up/begin':`POST /v1/account/social/step-up/${step}`,auth:'user',origin:'trusted',resource:'identity',action:'social-step-up'})),
  {route:'GET /v1/auth/providers',auth:'public',resource:'identity',action:'social-providers'},
  {route:'POST /v1/auth/social/{provider}/begin',auth:'public',origin:'trusted',resource:'identity',action:'social-begin'},
  {route:'GET /v1/auth/social/{provider}/callback',auth:'public',resource:'identity',action:'social-callback'},
  {route:'POST /v1/auth/social/login/status',auth:'public',origin:'trusted',resource:'identity',action:'social-signup'},
  ...['status','complete'].map(step=>({route:`POST /v1/auth/social/signup/${step}`,auth:'public',origin:'trusted',resource:'identity',action:'social-signup'})),
  {route:'GET /v1/account/social-providers',auth:'user',resource:'identity',action:'social-links'},
  {route:'POST /v1/account/social/{provider}/link',auth:'user',origin:'trusted',resource:'identity',action:'social-link'},
  {route:'POST /v1/account/social/unlink',auth:'user',origin:'trusted',resource:'identity',action:'social-unlink'},
  ...['recovery/prove','recovery/enrollment/options','recovery/enrollment/complete','recovery/enrollment/status','recovery/enrollment/complete-evidence','onboarding/status','onboarding/complete'].map(path=>({route:`POST /v1/auth/${path}`,auth:'public',origin:'trusted',resource:'identity',action:'restricted-onboarding'})),
  ...['options','complete'].map(step=>({route:`POST /v1/auth/passkeys/enrollment/${step}`,auth:'public',origin:'trusted',session:'optional',resource:'identity',action:`passkey-enrollment-${step}`})),
  ...['options','complete'].map(step=>({route:`POST /v1/auth/passkeys/login/${step}`,auth:'public',origin:'trusted',resource:'identity',action:`passkey-login-${step}`})),
  ...['GET /v1/account/auth-methods','POST /v1/account/auth-methods/remove','POST /v1/account/recovery-codes/regenerate','GET /v1/account/mfa-recovery','POST /v1/account/mfa-recovery/cancel','POST /v1/auth/passkeys/step-up/options','POST /v1/auth/passkeys/step-up/complete','POST /v1/auth/passkeys/after-sign-in','POST /v1/account/email-codes/off','POST /v1/account/email-codes/on','GET /v1/account/new-passkeys','POST /v1/account/new-passkeys/trust','POST /v1/account/new-passkeys/remove'].map(route=>({route,auth:'user',resource:'session-self',action:'consumer-security'})),
  { route: "POST /v1/auth/register", auth: "public", origin: "trusted", resource: "identity", action: "register" },
  { route: "POST /v1/auth/verify-email", auth: "public", origin: "trusted", resource: "identity", action: "verify-email" },
  { route: "POST /v1/auth/verify-email/password", auth: "public", origin: "trusted", resource: "identity", action: "verify-email" },
  { route: "POST /v1/auth/resend-verification", auth: "public", origin: "trusted", resource: "identity", action: "resend-verification" },
  { route: "POST /v1/auth/recovery/start", auth: "public", origin: "trusted", resource: "identity", action: "start-recovery" },
  { route: "POST /v1/auth/mfa/totp/begin", auth: "public", origin:"trusted", session:"optional", resource: "identity", action: "begin-totp" },
  { route: "POST /v1/auth/mfa/totp/verify", auth: "public", origin:"trusted", session:"optional", resource: "identity", action: "verify-totp" },
  { route: "POST /v1/auth/mfa/recovery-codes/generate", auth: "public", resource: "identity", action: "generate-recovery-codes" },
  { route: "POST /v1/auth/mfa/recovery-codes/confirm", auth: "public", resource: "identity", action: "confirm-recovery-code" },
  { route: "POST /v1/auth/login", auth: "public", origin: "trusted", resource: "identity", action: "login" },
  { route: "POST /v1/auth/login/email-code/send", auth: "public", origin: "trusted", resource: "identity", action: "login" },
  { route: "POST /v1/auth/login/email-code/complete", auth: "public", origin: "trusted", resource: "identity", action: "login" },
  { route: "POST /v1/auth/logout", auth: "user", resource: "session-self", action: "logout" },
  { route: "GET /v1/auth/sessions", auth: "user", resource: "session-owner", action: "list" },
  { route: "DELETE /v1/auth/sessions/{id}", auth: "user", resource: "session-owner", action: "revoke" },
  { route: "DELETE /v1/auth/sessions", auth: "user", resource: "session-owner", action: "revoke-all" },
  // Remember this device (0208): the signed-in account's count, and forget them all.
  { route: "GET /v1/auth/remembered-devices", auth: "user", resource: "session-self", action: "consumer-security" },
  { route: "DELETE /v1/auth/remembered-devices", auth: "user", resource: "session-self", action: "consumer-security" },
  { route: "POST /v1/auth/step-up", auth: "user", resource: "session-self", action: "step-up" },
  { route: "POST /v1/auth/step-up/email-code/send", auth: "user", resource: "session-self", action: "step-up" },
  { route: "POST /v1/auth/step-up/email-code/complete", auth: "user", resource: "session-self", action: "step-up" },
  { route: "GET /v1/auth/age-confirmation", auth: "user", resource: "session-self", action: "read-age-confirmation" },
  { route: "POST /v1/auth/age-confirmation", auth: "user", resource: "session-self", action: "confirm-age" },
  { route: "GET /v1/account/sensitive-data-consent", auth: "user", resource: "session-self", action: "read-sensitive-data-consent" },
  { route: "POST /v1/account/sensitive-data-consent", auth: "user", resource: "session-self", action: "give-sensitive-data-consent" },
  // Settings' "Help us improve" (0235): the signed-in person's own switch.
  { route: "GET /v1/account/help-improve", auth: "user", resource: "session-self", action: "read-improve-setting" },
  { route: "POST /v1/account/help-improve/off", auth: "user", resource: "session-self", action: "improve-setting-off" },
  { route: "POST /v1/account/help-improve/on", auth: "user", resource: "session-self", action: "improve-setting-on" },
  { route: "DELETE /v1/account", auth: "user", resource: "identity", action: "schedule-erasure" },
  { route: "GET /v1/account/erasure", auth: "user", resource: "identity", action: "read-erasure" },
  { route: "POST /v1/account/erasure/cancel", auth: "user", resource: "identity", action: "cancel-erasure" },
  { route: "GET /v1/account/export", auth: "user", resource: "identity", action: "read-data-export" },
  { route: "POST /v1/account/export", auth: "user", resource: "identity", action: "request-data-export" },
  { route: "POST /v1/account/export/download", auth: "user", resource: "identity", action: "download-data-export" },
  { route: "POST /v1/account/removal-notice/take", auth: "user", resource: "identity", action: "take-removal-notice" },
  { route: "GET /v1/account/reading-level", auth: "user", resource: "identity", action: "read-reading-level" },
  { route: "POST /v1/account/reading-level", auth: "user", resource: "identity", action: "save-reading-level" },
  // V4 start step, Task 39e: the questions not started yet (saved questions spec 2026-11-04 §3.14).
  { route: "GET /v1/account/saved-questions", auth: "user", resource: "identity", action: "list-saved-questions" },
  { route: "POST /v1/account/saved-questions", auth: "user", resource: "identity", action: "create-saved-question" },
  { route: "PUT /v1/account/saved-questions/{id}", auth: "user", resource: "identity", action: "save-saved-question" },
  { route: "GET /v1/account/saved-questions/{id}", auth: "user", resource: "identity", action: "read-saved-question" },
  { route: "DELETE /v1/account/saved-questions/{id}", auth: "user", resource: "identity", action: "delete-saved-question" },
  { route: "POST /v1/account/saved-questions/{id}/keep", auth: "user", resource: "identity", action: "keep-saved-question" },
  { route: "GET /v1/account/legal-status", auth: "user", resource: "identity", action: "read-legal-status" },
  { route: "GET /v1/account/moderation-statements", auth: "user", resource: "identity", action: "read-moderation-statements" },
  { route: "POST /v1/account/legal-accept", auth: "user", resource: "identity", action: "accept-legal" },
  { route: "GET /v1/account/profile", auth: "user", resource: "identity", action: "profile-self" },
  { route: "POST /v1/account/profile/reveal", auth: "user", resource: "identity", action: "profile-self" },
  { route: "POST /v1/account/profile", auth: "user", resource: "identity", action: "profile-self" },
  { route: "GET /v1/account/recovery-email", auth: "user", resource: "identity", action: "profile-self" },
  { route: "POST /v1/account/recovery-email", auth: "user", resource: "identity", action: "profile-self" },
  { route: "POST /v1/account/recovery-email/confirm", auth: "public", origin: "trusted", resource: "identity", action: "confirm-recovery-email" },
  { route: "DELETE /v1/account/recovery-email", auth: "user", resource: "identity", action: "profile-self" },
  { route: "GET /v1/account/email", auth: "user", resource: "identity", action: "read-email" },
  { route: "POST /v1/account/email/change", auth: "user", resource: "identity", action: "request-email-change" },
  { route: "POST /v1/account/email/change/resend", auth: "user", resource: "identity", action: "resend-email-change" },
  { route: "DELETE /v1/account/email/change", auth: "user", resource: "identity", action: "cancel-email-change" },
  { route: "POST /v1/account/email/change/confirm", auth: "public", origin: "trusted", resource: "identity", action: "confirm-email-change" },
  { route: "POST /v1/account/email/change/cancel", auth: "public", origin: "trusted", resource: "identity", action: "cancel-email-change-link" },
  { route: "DELETE /v1/debates/{id}", auth: "user", resource: "run-owner", action: "erase-private" },
  { route: "GET /v1/debates/{id}/deletion", auth: "user", resource: "run-owner", action: "read-deletion" },
  { route: "GET /v1/public/debates", auth: "public", resource: "public-debate", action: "list" },
  { route: "GET /v1/public/debates/{id}", auth: "public", resource: "public-debate", action: "read" },
  { route: "GET /v1/public/debates/{id}/live", auth: "public", resource: "public-debate", action: "watch" },
  { route: "GET /v1/live", auth: "user", session: "unextended", resource: "session-self", action: "watch" },
  // Side-by-side §13 addition D24 (owner 2026-10-22): the companies the declared provider targets reach, public.
  { route: "GET /v1/public/ai-providers", auth: "public", resource: "deployment", action: "read-ai-providers" },
  { route: "POST /v1/public/debates/{id}/report", auth: "user", resource: "public-debate", action: "write-report" },
  { route: "GET /v1/public/debates/{id}/flag/team", auth: "user", resource: "public-debate", action: "read-flags-left" },
  { route: "POST /v1/public/debates/{id}/flag/team", auth: "user", resource: "public-debate", action: "flag-to-team" },
  { route: "POST /v1/public/debates/{id}/flag", auth: "user", resource: "public-debate", action: "flag" },
  // Upvotes on public debates: the signed-in account's own vote, and its own votes among a page's debates.
  { route: "PUT /v1/public/debates/{id}/vote", auth: "user", resource: "public-debate", action: "vote" },
  { route: "DELETE /v1/public/debates/{id}/vote", auth: "user", resource: "public-debate", action: "withdraw-vote" },
  { route: "GET /v1/account/public-debate-votes", auth: "user", resource: "public-debate", action: "read-own-votes" },
  { route: "GET /v1/account/own-public-debates/{id}", auth: "user", resource: "public-debate", action: "read-own-debate" },
  // A private copy of a public debate, for its owner only (./private-copy.ts).
  { route: "GET /v1/account/private-copies/{id}", auth: "user", resource: "public-debate", action: "read-private-copy" },
  { route: "GET /v1/account/private-copies/{id}/debate", auth: "user", resource: "public-debate", action: "read-private-copy" },
  { route: "GET /v1/account/private-copy-offer", auth: "user", resource: "public-debate", action: "read-private-copy-offer" },
  { route: "DELETE /v1/account/private-copies/{id}", auth: "user", resource: "run-owner", action: "erase-private-copy" },
  { route: "POST /v1/account/private-copies/{id}/digs/{run_id}/retry", auth: "user", resource: "run-owner", action: "retry-private-copy-dig" },
  { route: "GET /v1/account/private-copies", auth: "user", resource: "public-debate", action: "list-private-copies" },
  { route: "GET /v1/geo/availability", auth: "public", resource: "geo", action: "read-availability" },
  // One stateless message door. The removed session and case doors have no policy.
  { route: "POST /v1/support/messages", auth: "public", origin: "trusted", session: "optional", resource: "support-message", action: "create" },
  { route: "GET /v1/support/status", auth: "public", session: "optional", resource: "support-status", action: "read" },
  { route: "POST /v1/asks", auth: "user", resource: "run-owner", action: "create" },
  { route: "GET /v1/asks/room", auth: "user", resource: "run-owner", action: "read-room" },
  { route: "GET /v1/session", auth: "user", resource: "session-self", action: "read" },
  { route: "GET /v1/deployment", auth: "operator", resource: "deployment", action: "read" },
  // Side-by-side C5 (spec §6): the process probes, public and session-free.
  { route: "GET /livez", auth: "public", resource: "deployment", action: "liveness" },
  { route: "GET /readyz", auth: "public", resource: "deployment", action: "readiness" },
  { route: "GET /v1/dev/evaluator", auth: "operator", resource: "evaluator", action: "read" },
  { route: "POST /v1/dev/evaluator/consumer-selection", auth: "operator", resource: "evaluator", action: "select-consumer" },
  { route: "GET /v1/answers", auth: "user", resource: "run-owner", action: "list" },
  { route: "GET /v1/answers/{id}", auth: "user", resource: "run-owner", action: "read-answer" },
  { route: "GET /v1/answers/{id}/inspection", auth: "user", resource: "run-owner", action: "read-inspection" },
  { route: "GET /v1/answers/{id}/nodes/{nodeId}", auth: "user", resource: "run-owner", action: "read-node" },
  { route: "GET /v1/answers/{id}/ledger-digest", auth: "user", resource: "run-owner", action: "read-ledger-digest" },
  { route: "GET /v1/answers/{id}/story", auth: "user", resource: "run-owner", action: "read-story" },
  { route: "GET /v1/answers/{id}/disclosure", auth: "user", resource: "run-owner", action: "read-disclosure" },
  { route: "GET /v1/answers/{id}/map", auth: "user", resource: "run-owner", action: "read-map-view" },
  { route: "POST /v1/answers/{id}/investigations/{gapRef}", auth: "user", resource: "run-owner", action: "investigate" },
  { route: "POST /v1/answers/{id}/memory-link/unlink", auth: "user", resource: "run-owner", action: "unlink-memory" },
  { route: "GET /v1/runs/{id}", auth: "user", resource: "run-owner", action: "read-run" },
  { route: "GET /v1/runs/{id}/visibility", auth: "user", resource: "run-owner", action: "read-visibility" },
  { route: "GET /v1/runs/{id}/public-changes", auth: "user", resource: "run-owner", action: "read-public-changes" },
  { route: "GET /v1/runs/{id}/events", auth: "user", resource: "run-owner", action: "read-events" },
  { route: "GET /v1/runs/{id}/answer", auth: "user", resource: "run-owner", action: "read-run-answer" },
  { route: "POST /v1/runs/{id}/publish", auth: "user", resource: "run-owner", action: "publish" },
  { route: "POST /v1/runs/{id}/publish-wait/cancel", auth: "user", resource: "run-owner", action: "cancel-publish-wait" },
  { route: "GET /v1/runs/{id}/publish-request", auth: "user", resource: "run-owner", action: "read-publish-request" },
  { route: "GET /v1/runs/{id}/cleaned-version", auth: "user", resource: "run-owner", action: "read-cleaned-version" },
  { route: "POST /v1/runs/{id}/cleaned-version/answer", auth: "user", resource: "run-owner", action: "answer-cleaned-version" },
  { route: "GET /v1/runs/{id}/dig-check", auth: "user", resource: "run-owner", action: "read-dig-check" },
  { route: "POST /v1/runs/{id}/dig-check", auth: "user", resource: "run-owner", action: "send-dig-version" },
  { route: "POST /v1/runs/{id}/publication-review", auth: "user", resource: "run-owner", action: "request-review" },
  { route: "GET /v1/runs/{id}/publication-review", auth: "user", resource: "run-owner", action: "read-review" },
  { route: "GET /v1/runs/{id}/last-visit", auth: "user", resource: "run-owner", action: "read-last-visit" },
  { route: "POST /v1/runs/{id}/last-visit", auth: "user", resource: "run-owner", action: "record-last-visit" },
  { route: "GET /v1/runs/{id}/dig-links", auth: "user", resource: "run-owner", action: "read-dig-links" },
  { route: "POST /v1/runs/{id}/dig-links", auth: "user", resource: "run-owner", action: "record-dig-link" },
  { route: "GET /v1/runs/{id}/calls", auth: "user", resource: "run-owner", action: "read-calls" },
  { route: "POST /v1/runs/{id}/continue", auth: "user", resource: "run-owner", action: "continue-run" },
  { route: "POST /v1/runs/{id}/cancel", auth: "user", resource: "run-owner", action: "cancel-waiting-run" },
  { route: "POST /v1/runs/{id}/finished-mail", auth: "user", resource: "run-owner", action: "finished-mail" },
  { route: "GET /v1/runs/{id}/investigation", auth: "user", resource: "run-owner", action: "read-investigation" },
  { route: "POST /v1/runs/{id}/report", auth: "user", resource: "run-owner", action: "write-report" },
  { route: "POST /v1/runs/{id}/reopen", auth: "user", resource: "run-owner", action: "reopen-investigation" },
  { route: "POST /v1/runs/{id}/researched", auth: "user", resource: "run-owner", action: "add-researched" },
  { route: "POST /v1/asks/clarify", auth: "user", resource: "run-owner", action: "read-clarifying-questions" },
  { route: "POST /v1/asks/dig-brief", auth: "user", resource: "run-owner", action: "read-dig-brief" },
  // V4 start step, Task 30: the four calls before Start; intent first (plan 2026-12-21, Task 5): and the check at Next, its own call.
  { route: "POST /v1/asks/paths/check", auth: "user", resource: "run-owner", action: "read-start-check" },
  { route: "POST /v1/asks/paths/lists", auth: "user", resource: "run-owner", action: "read-start-lists" },
  { route: "POST /v1/asks/paths/merge", auth: "user", resource: "run-owner", action: "read-start-menu" },
  { route: "POST /v1/asks/paths/combine", auth: "user", resource: "run-owner", action: "read-start-combine" },
  { route: "POST /v1/asks/paths/fit", auth: "user", resource: "run-owner", action: "read-start-fit" },
  { route: "GET /v1/billing/usage", auth: "user", resource: "billing", action: "read-usage" },
  { route: "GET /v1/billing/plans", auth: "public", session: "best-effort", resource: "billing", action: "read-plans" },
  { route: "POST /v1/billing/quote", auth: "user", resource: "billing", action: "quote" },
  { route: "POST /v1/billing/checkout", auth: "user", resource: "billing", action: "checkout" },
  { route: "GET /v1/billing/charges/{chargeRef}", auth: "user", resource: "billing", action: "read-charge" },
  { route: "POST /v1/billing/netopia/notify", auth: "public", resource: "billing", action: "notify" },
  { route: "GET /v1/billing/subscription", auth: "user", resource: "billing", action: "read-subscription" },
  { route: "GET /v1/billing/invoices", auth: "user", resource: "billing", action: "list-invoices" },
  { route: "POST /v1/billing/subscription/downgrade", auth: "user", resource: "billing", action: "downgrade" },
  { route: "POST /v1/billing/subscription/cancel", auth: "user", resource: "billing", action: "cancel" },
  { route: "POST /v1/billing/subscription/cancel-revoke", auth: "user", resource: "billing", action: "cancel-revoke" },
  { route: "POST /v1/billing/subscription/upgrade-quote", auth: "user", resource: "billing", action: "quote-upgrade" },
  { route: "POST /v1/billing/subscription/upgrade", auth: "user", resource: "billing", action: "upgrade" },
  { route: "POST /v1/billing/subscription/withdraw", auth: "user", resource: "billing", action: "withdraw" },
  { route: "GET /v1/billing/subscription/card", auth: "user", resource: "billing", action: "read-card-details" },
  { route: "POST /v1/billing/subscription/card", auth: "user", resource: "billing", action: "change-card" },
  // P13: first-party pages only, like the support mutations (DL1-F7), and never a session.
  { route: "POST /v1/billing/cancel-link", auth: "public", origin: "trusted", resource: "billing", action: "request-cancel-link" },
  { route: "POST /v1/billing/cancel-by-token", auth: "public", origin: "trusted", resource: "billing", action: "cancel-by-token" },
  // Staff/admin routes (apps/api/src/staff/routes.ts), pinned row for row: auth kind, the exact staff capability each one
  // demands, resource and action. Restored after 25369039b filtered every /v1/admin/* row out of this exact comparison.
  { route: "GET /v1/admin/enrollment", auth: "user", resource: "staff-self", action: "enrollment" },
  { route: "POST /v1/admin/prerequisites/step-up", auth: "user", resource: "staff-self", action: "prerequisite" },
  { route: "POST /v1/admin/webauthn/registration/options", auth: "user", resource: "staff-self", action: "registration-options" },
  { route: "POST /v1/admin/webauthn/registration/verify", auth: "user", resource: "staff-self", action: "registration-verify" },
  { route: "POST /v1/admin/webauthn/elevation/options", auth: "user", resource: "staff-self", action: "elevation-options" },
  { route: "POST /v1/admin/webauthn/elevation/verify", auth: "user", resource: "staff-self", action: "elevation-verify" },
  { route: "POST /v1/admin/webauthn/action/options", auth: "staff", resource: "staff-self", action: "action-options" },
  { route: "POST /v1/admin/webauthn/action/verify", auth: "staff", resource: "staff-self", action: "action-verify" },
  { route: "GET /v1/admin/team", auth: "staff", staffCapability: "TEAM_READ", resource: "staff-team", action: "list" },
  { route: "POST /v1/admin/team/invitations", auth: "staff", staffCapability: "TEAM_INVITE", resource: "staff-team", action: "invite" },
  // The look-up of the account an address names, for an invitation: the capability the invitation itself needs.
  { route: "POST /v1/admin/team/invitations/find", auth: "staff", staffCapability: "TEAM_INVITE", resource: "staff-team", action: "invite-find" },
  { route: "POST /v1/admin/team/invitations/accept/options", auth: "user", resource: "staff-invitation", action: "accept-options" },
  { route: "POST /v1/admin/team/invitations/accept/verify", auth: "user", resource: "staff-invitation", action: "accept-verify" },
  { route: "POST /v1/admin/team/invitations/accept", auth: "user", resource: "staff-invitation", action: "accept" },
  { route: "POST /v1/admin/owner-possession/options", auth: "user", resource: "owner-possession", action: "options" },
  { route: "POST /v1/admin/owner-possession/verify", auth: "user", resource: "owner-possession", action: "verify" },
  { route: "PATCH /v1/admin/team/{staffId}/grants", auth: "staff", staffCapability: "TEAM_GRANT", resource: "staff-team", action: "grant" },
  // No static capability: the handler selects TEAM_DISABLE or EMERGENCY_DISABLE from the strict mode.
  { route: "POST /v1/admin/team/{staffId}/disable", auth: "staff", resource: "staff-team", action: "disable" },
  { route: "GET /v1/admin/audit", auth: "staff", staffCapability: "AUDIT_READ", resource: "staff-audit", action: "list" },
  { route: "GET /v1/admin/publication-reviews", auth: "staff", staffCapability: "PUBLICATION_REVIEW", resource: "staff-publication-review", action: "list" },
  { route: "GET /v1/admin/publication-reviews/{reviewRef}", auth: "staff", staffCapability: "PUBLICATION_REVIEW", resource: "staff-publication-review", action: "read" },
  { route: "POST /v1/admin/publication-reviews/{reviewRef}/approve", auth: "staff", staffCapability: "PUBLICATION_REVIEW", resource: "staff-publication-review", action: "approve" },
  { route: "POST /v1/admin/publication-reviews/{reviewRef}/refuse", auth: "staff", staffCapability: "PUBLICATION_REVIEW", resource: "staff-publication-review", action: "refuse" },
  { route: "POST /v1/admin/internal-allowances", auth: "staff", staffCapability: "ALLOWANCE_WRITE", resource: "staff-self", action: "allowance-configure" },
  { route: "DELETE /v1/admin/internal-allowances/{grantId}", auth: "staff", staffCapability: "ALLOWANCE_WRITE", resource: "staff-self", action: "allowance-revoke" },
  // R22 decision 24 (0142): the team-limit authority is no static capability; each handler asks the database itself.
  { route: "GET /v1/admin/team-limit", auth: "staff", resource: "staff-team", action: "read" },
  { route: "POST /v1/admin/team-limit", auth: "staff", resource: "staff-team", action: "set" },
  { route: "POST /v1/admin/team-limit/partner/{staffId}", auth: "staff", resource: "staff-team", action: "partner-grant" },
  { route: "DELETE /v1/admin/team-limit/partner/{staffId}", auth: "staff", resource: "staff-team", action: "partner-revoke" },
  { route: "POST /v1/admin/team-limit/practice", auth: "staff", resource: "staff-team", action: "practice-record" },
  // R22 decision 33 (0150): the same two accounts; each handler asks the database itself.
  { route: "GET /v1/admin/public-review", auth: "staff", resource: "staff-team", action: "public-review-list" },
  { route: "GET /v1/admin/public-review/{id}", auth: "staff", resource: "staff-team", action: "public-review-read" },
  { route: "POST /v1/admin/public-review/{id}/hide", auth: "staff", resource: "staff-team", action: "public-review-hide" },
  { route: "POST /v1/admin/public-review/{id}/step", auth: "staff", resource: "staff-team", action: "public-review-step" },
  { route: "GET /v1/admin/public-reports", auth: "staff", resource: "staff-team", action: "public-report-queue" },
  { route: "POST /v1/admin/public-reports/{id}/dismiss", auth: "staff", resource: "staff-team", action: "public-report-dismiss" },
  // 0186: the preview's approved buyers, the Owner's alone; each handler asks TEAM_GRANT and the owner designation itself.
  { route: "GET /v1/admin/preview-buyers", auth: "staff", resource: "staff-team", action: "preview-buyers-read" },
  { route: "POST /v1/admin/preview-buyers/find", auth: "staff", resource: "staff-team", action: "preview-buyers-find" },
  { route: "POST /v1/admin/preview-buyers", auth: "staff", resource: "staff-team", action: "preview-buyers-add" },
  { route: "DELETE /v1/admin/preview-buyers/{ref}", auth: "staff", resource: "staff-team", action: "preview-buyers-remove" },
  // 0188: the Owner's permit for a locked-out account, the Owner's alone; each handler asks TEAM_GRANT and the owner designation itself.
  { route: "GET /v1/admin/recovery-permits", auth: "staff", resource: "staff-team", action: "recovery-permits-read" },
  { route: "POST /v1/admin/recovery-permits/{ref}/approve", auth: "staff", resource: "staff-team", action: "recovery-permits-approve" },
  { route: "POST /v1/admin/recovery-permits/{ref}/refuse", auth: "staff", resource: "staff-team", action: "recovery-permits-refuse" },
  { route: "GET /v1/admin/failed-steps", auth: "staff", resource: "staff-team", action: "failed-steps-read" },
  { route: "POST /v1/admin/failed-steps/{dig}/retry", auth: "staff", resource: "staff-team", action: "failed-steps-retry" },
  { route: "GET /v1/admin/ai-cost", auth: "staff", resource: "staff-team", action: "ai-cost-read" },
  { route: "GET /v1/admin/ai-cost/debate/{ref}", auth: "staff", resource: "staff-team", action: "ai-cost-debate-read" },
  { route: "GET /v1/admin/ai-cost/expected", auth: "staff", resource: "staff-team", action: "ai-cost-expected-read" },
  { route: "GET /v1/admin/ai-problems", auth: "staff", resource: "staff-team", action: "ai-problems-read" },
  { route: "GET /v1/admin/ai-calls/{ref}", auth: "staff", resource: "staff-team", action: "ai-calls-read" },
  // "Read this reply" (0235): the database's door asks whether this is the Owner or a member the Owner allowed.
  { route: "POST /v1/admin/ai-work/{ref}/read", auth: "staff", resource: "staff-team", action: "ai-work-read" },
  // Who may read AI work (0235): each handler asks TEAM_GRANT and the owner designation itself.
  { route: "GET /v1/admin/ai-work/readers", auth: "staff", resource: "staff-team", action: "ai-work-readers-read" },
  { route: "POST /v1/admin/ai-work/readers/{staffId}", auth: "staff", resource: "staff-team", action: "ai-work-reader-give" },
  { route: "DELETE /v1/admin/ai-work/readers/{staffId}", auth: "staff", resource: "staff-team", action: "ai-work-reader-take-back" },
  // The help chat's saved conversations (0252): the list and an opening; the database's door asks whether this is the Owner or a
  // member the Owner allowed to read help chats.
  { route: "GET /v1/admin/help-chats", auth: "staff", resource: "staff-team", action: "help-chats-read" },
  { route: "POST /v1/admin/help-chats/{id}/read", auth: "staff", resource: "staff-team", action: "help-chat-read" },
  // Who may read help chats (0252): each handler asks TEAM_GRANT and the owner designation itself.
  { route: "GET /v1/admin/help-chats/readers", auth: "staff", resource: "staff-team", action: "help-chat-readers-read" },
  { route: "POST /v1/admin/help-chats/readers/{staffId}", auth: "staff", resource: "staff-team", action: "help-chat-reader-give" },
  { route: "DELETE /v1/admin/help-chats/readers/{staffId}", auth: "staff", resource: "staff-team", action: "help-chat-reader-take-back" },
  // The Owner's spending gates: every gate's state, and a re-open with the key; each handler asks TEAM_GRANT and the owner designation itself.
  { route: "GET /v1/admin/gates", auth: "staff", resource: "staff-team", action: "gates-read" },
  { route: "POST /v1/admin/gates/{gate}/reopen", auth: "staff", resource: "staff-team", action: "gates-reopen" },
  // Late, not lost (0242): the list, behind the database's AI problems door; "Try again", whose handler asks TEAM_GRANT and the owner
  // designation itself.
  { route: "GET /v1/admin/late-work", auth: "staff", resource: "staff-team", action: "late-work-read" },
  { route: "POST /v1/admin/late-work/{kind}/{item}/retry", auth: "staff", resource: "staff-team", action: "late-work-retry" },
  { route: "GET /v1/admin/failed-tasks", auth: "staff", resource: "staff-team", action: "failed-tasks-read" },
  { route: "POST /v1/admin/failed-tasks/{run}/reopen", auth: "staff", resource: "staff-team", action: "failed-task-reopen" },
  { route: "POST /v1/admin/failed-tasks/reopen-code", auth: "staff", resource: "staff-team", action: "failed-tasks-reopen-code" },
  // 0261: "End: cannot be continued", behind the same door as Reopen.
  { route: "POST /v1/admin/failed-tasks/{run}/end", auth: "staff", resource: "staff-team", action: "failed-task-end" },
  // The team tools' lock (0245): any active member with a current staff session reads it and asks for the hour; the database decides.
  { route: "GET /v1/admin/tools-unlock", auth: "staff", resource: "staff-self", action: "tools-unlock-read" },
  { route: "POST /v1/admin/tools-unlock", auth: "staff", resource: "staff-self", action: "tools-unlock-request" },
  // The door to a failed task's content (0256): what it holds and one opening, for the Owner or a member who may read AI work, asked
  // inside the database; and the team alarms' list, under the late-work list's rule.
  { route: "GET /v1/admin/failed-task-content/{run}", auth: "staff", resource: "staff-team", action: "failed-task-content-read" },
  { route: "POST /v1/admin/failed-task-content/{run}/{kind}/{item}/open", auth: "staff", resource: "staff-team", action: "failed-task-content-open" },
  { route: "GET /v1/admin/team-alarms", auth: "staff", resource: "staff-team", action: "team-alarms-read" },
  // What is going on right now (0282): counts, shares and company names, for any current member of the team.
  { route: "GET /v1/admin/right-now", auth: "staff", resource: "staff-team", action: "right-now-read" },
  // R22 decision 32 (0146): the Owner's allowance for a member.
  { route: "GET /v1/admin/team-allowances", auth: "staff", staffCapability: "ALLOWANCE_WRITE", resource: "staff-team", action: "allowance-read" },
  { route: "POST /v1/admin/team-allowances/{staffId}", auth: "staff", staffCapability: "ALLOWANCE_WRITE", resource: "staff-team", action: "allowance-give" },
  { route: "DELETE /v1/admin/team-allowances/{staffId}/{grantId}", auth: "staff", staffCapability: "ALLOWANCE_WRITE", resource: "staff-team", action: "allowance-take-back" },
] as const);

const validAskPayload = () => ({
  question_line: "Can an asker promote itself?",
  risk_tier: "casual",
  tier_source: "ASKER",
  tier_provenance_ref: "asker:test",
  composition_budget_tier: "low",
  depth_params: { depth: 1 },
  decision_scope: "test",
  as_of: "2026-08-07T00:00:00.000Z",
  steering_presets: [],
  plan_tier: "free",
  steering_annotations: []
});

const evaluatorView = () => ({
  catalog: { state: "UNAVAILABLE" as const, probeId: null, failureCode: "TEST", models: [] },
  selectedConsumer: null,
  dispatchBinding: {
    state: "UNBOUND" as const, reason: "ROW_ABSENT" as const,
    registerVersion: 1, sourceRef: null
  },
  harvestedRows: 0,
  domains: [],
  profiles: [],
  parkedRuns: []
});

function fixtureApplication(): AskApplication {
  return {
    withContentLease: async (_runId,use) => use(),
    submit: async () => ({ run_ref: "run:test", status: "QUEUED" }),
    readAnswer: async () => null,
    readRunAnswer: async () => null,
    readRun: async () => null,
    readAnswerIndex: async (_session, limit, offset) => ({
      items: [], open_runs: [], limit, offset, total: 0
    }),
    readInspection: async () => null,
    readLedgerDigest: async () => null,
    readNode: async () => null,
    recordInvestigation: async () => null,
    unlinkMemoryLink: async () => ({ memory_link_id: "memory:test", state: "UNLINKED" }),
    readDeployment: async () => ({
      register: { register_version: 1, rows: [] }, scorecards: [], model_ledger: [],
      fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" }
    }),
    events: async function* () {
      yield {
        event_id: "event:test", event_type: "run.accepted", run_ref: OWNED_RUN_ID,
        at_sequence: 1, payload: {}
      };
    }
  };
}

function buildRoleApi(application: AskApplication = fixtureApplication()) {
  return buildApi({
    application,
    sessions:testSessionApplication([USER_IDENTITY]),allowedOrigin:TEST_APP_ORIGIN
  });
}

const USER_IDENTITY=testHttpIdentity("s7-user");

/**
 * Verdict story: a composed reader that WOULD serve a READY story. The denied
 * and malformed rows below then reach the route's own gates instead of its
 * "not composed" 404, and any read past those gates turns them red.
 */
function servingStories(reads: unknown[]): AnswerStoryApplication {
  return {
    readStory: async (input) => {
      reads.push(input);
      return storedStoryRecord();
    },
    readStoryAnchor: async (input) => {
      reads.push(input);
      return { answerVersion: 1, storedAt: new Date() };
    }
  };
}
/**
 * Engine money rule, Task M5: a composed disclosure reader that WOULD serve a
 * record, for the same reason as `servingStories`: every read past the route's
 * own gates turns the denied and malformed rows red.
 */
function servingDisclosures(reads: unknown[]): AnswerDisclosureApplication {
  return {
    readDisclosure: async (input) => {
      reads.push(input);
      return {
        answer_id: ANSWER_ID, answer_version: 1,
        floor: { verdict_state: "CONTESTED", leading_node_id: NODE_ID, basis_incomplete: false },
        floor_reason: "ENVELOPE_EXHAUSTED",
        writer: null, checker: null, checker_same_as_writer: false,
        digest: { compacted: false, points_left_out: 0 },
        cut_short: { arguing: null, answer_writing: "MONEY" }
      };
    },
    readFloor: async (input) => {
      reads.push(input);
      return { verdict_state: "CONTESTED", leading_node_id: NODE_ID, basis_incomplete: false };
    }
  };
}
/**
 * Debate shape P2c (pre-flight PF-C15): a composed map view reader that WOULD serve a view,
 * for the same reason as `servingStories`: every read past the map route's own gates turns
 * the denied and malformed rows red.
 */
function servingMapViews(reads: unknown[]): AnswerMapViewApplication {
  return {
    // Ruling C-MAPREAD: the pre-check would find a map, so only the route's own gates can stop the read.
    findMapRun: async () => OWNED_RUN_ID,
    readMapView: async (input) => {
      reads.push(input);
      return { positions: [], also_raised: ["A point that was raised."] };
    }
  };
}
const USER_HEADERS=testSessionHeaders(USER_IDENTITY);
const USER_MUTATION_HEADERS=testSessionHeaders(USER_IDENTITY,true);

function buildUserApi(application:AskApplication=fixtureApplication()) {
  return buildApi({
    application,questionCheck:questionCheckPass,sessions:testSessionApplication([USER_IDENTITY]),allowedOrigin:TEST_APP_ORIGIN
  });
}

describe("S7 deny-by-default authorization", () => {
  it("governs the entire canonical inventory and mounts every route in explicit v2", async () => {
    const governed = authorizationPolicyInventory.map(policy => policy.route);
    expect(new Set(contractInventory.routes).size).toBe(contractInventory.routes.length);
    expect(new Set(governed).size).toBe(governed.length);
    expect(new Set(governed)).toEqual(new Set(contractInventory.routes));
    const api = buildApi({application: fixtureApplication(), sessions: testSessionApplication([USER_IDENTITY]), allowedOrigin: TEST_APP_ORIGIN, staffPolicyVersion: 2, passwordReset:{} as never,backupEmail:{} as never,mfaRecovery:{} as never,recoveryPermit:{} as never,consumerRecovery:{} as never,onboardingEvidence:{} as never,consumerSecurity:{} as never,consumerWebAuthn:{} as never, registration: {} as never, recovery: {} as never, mfa: {} as never, support: {} as never, evaluatorDevMenu: {} as never, evaluatorDevMenuRegisterVersion: 1,
      // The private copy's five routes exist only while the site offers private copies.
      privateCopy: { offered: true } as never});
    await api.ready();
    for (const route of contractInventory.routes) {
      const [method, path] = route.split(" ");
      expect(api.hasRoute({method: method as "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: path!.replace(/\{([^}]+)\}/g, ":$1")}), route).toBe(true);
    }
    await api.close();
    // The WHOLE inventory, staff rows included, row for row (no route family is filtered out).
    const order=(a:{route:string},b:{route:string})=>a.route<b.route?-1:a.route>b.route?1:0;
    expect([...authorizationPolicyInventory].sort(order)).toEqual([...EXPECTED_AUTHORIZATION_MATRIX].sort(order));
    // 71 staff contract routes (one of them the look-up of an invitation's account by its address, five the team limit's, four decision 33's public review, two decision 35's report queue, four
    // 0186's approved buyers of the preview, three 0188's asks to get back into an account, two 0196's failed steps, three of the Owner's
    // AI cost (0243's expected figures among them), the AI problems, 0236's every AI call of one debate, 0235's four (its "Read this reply" and the Owner's list of who may
    // read AI work, a gift and a taking back), two of the Owner's spending gates, and 0242's two (the stories and reports that did not
    // finish, and the Owner's "Try again"), 0245's two (the team tools' lock and the hour asked by a key touch), and 0252's five (the
    // help chats' list and an opening, and the Owner's list of who may read help chats, a gift and a taking back); the four
    // threat-report routes went with the threat reports) + the two internal-allowance routes + decision 32's three (the Owner's
    // allowance for a member), 0257's three (the debates and digs that did not finish, Reopen, and "Reopen all with this code"), and 0258's
    // three (what a failed task holds, one opening, and the team alarms), and 0261's one ("End: cannot be continued"),
    // and 0282's one (what is going on right now).
    expect(EXPECTED_AUTHORIZATION_MATRIX.filter(policy => policy.route.includes(" /v1/admin/"))).toHaveLength(76);
    expect(staffContractInventory.routes).toHaveLength(71);
    // The merged closed inventory adds the twenty-one external recovery routes to the current ordinary inventory and 20 staff/internal
    // allowance routes; set equality and Fastify mounting above check each one. NETOPIA's card page (N13) adds
    // GET /v1/billing/subscription/card, the auth DB batch's four MFA-recovery wait routes, beside dev's 158, and
    // data-export S01's 3 routes.
    // Debate shape P2c adds GET /v1/answers/{id}/map. Side-by-side C5 adds GET /livez and GET /readyz. Side-by-side §13
    // addition D24 adds GET /v1/public/ai-providers.
    // The synthesis check adds the once-only removal notice route. The V4 account memory (0131) adds six: the reading level
    // (read, save), a debate's last visit (read, record) and its dig links (read, record). R22 W3-8 adds Continue on a
    // month-paused debate (POST /v1/runs/{id}/continue). R22 W5-1 adds the final report's three: its versions
    // (GET /v1/runs/{id}/investigation), "Write my report" (POST /v1/runs/{id}/report) and "Keep digging" (POST /v1/runs/{id}/reopen).
    // R22 owner decision 13 removed the Unpublish route (POST /v1/runs/{id}/unpublish): 183. Decision 24 adds the team limit's five.
    // W4-4: "Add to researched" (POST /v1/runs/{id}/researched), and decision 29's step 2 (POST /v1/asks/clarify).
    // R22 decision 32 adds the three of the Owner's allowance for a member: 193.
    // Decision 13: a report on a public debate (POST /v1/public/debates/{id}/report).
    // Decision 33 adds the four staff routes of a public debate under review. Decision 35 adds the Report button's three.
    // V4 start step, Task 30 adds the four calls before Start (POST /v1/asks/paths/lists, …/merge, …/combine and …/fit): 205.
    // V4 start step, Task 39e adds the five of the questions not started yet (GET and POST /v1/account/saved-questions, PUT, GET and
    // DELETE …/{id}): 210.
    // 0157 adds the statements of reasons (GET /v1/account/moderation-statements): 211 with the union.
    // The verify that also sets the password (POST /v1/auth/verify-email/password) adds one: 212.
    // The threat reports' four staff routes were removed (2026-11-19): 208.
    // 0186 adds the four staff routes of the preview's approved buyers (GET, POST and POST …/find on /v1/admin/preview-buyers,
    // DELETE …/{ref}): 212. 0188 adds the five person routes of the Owner's permit for a locked-out account and the Owner's three: 220.
    // Upvotes on public debates add three (PUT and DELETE /v1/public/debates/{id}/vote, GET /v1/account/public-debate-votes): 223.
    // 0196 adds the Owner's two of a public dig's failed last step (GET /v1/admin/failed-steps, POST …/{dig}/retry): 225.
    // The count of a debate's AI calls (GET /v1/runs/{id}/calls): 226.
    // 0199 adds the passkey added right after a sign-in (POST /v1/auth/passkeys/after-sign-in): 227.
    // 0200 adds sign in with an emailed code (two sign-in routes) and its switch in Settings (two routes): 231.
    // 0201 adds a new passkey's three (GET /v1/account/new-passkeys, POST …/trust and …/remove) and the emailed code that
    // confirms an everyday action (POST /v1/auth/step-up/email-code/send and …/complete): 236.
    // The owner's map of a public debate reads what its page added (GET /v1/runs/{id}/public-changes): 237.
    // The dig brief (POST /v1/asks/dig-brief): 238.
    // Whether a public debate is the signed-in person's own (GET /v1/account/own-public-debates/{id}): 239.
    // The Owner's AI cost (GET /v1/admin/ai-cost, GET /v1/admin/ai-cost/debate/{ref}): 241.
    // Remember this device (0208): how many are remembered, and forget them all: 243.
    // The Owner's spending gates (GET /v1/admin/gates, POST /v1/admin/gates/{gate}/reopen): 245.
    // Sign-up asks the age with one "I am 18 or over." box, so the date-of-birth pre-check (POST /v1/auth/age-check) goes: 244.
    // The Owner's AI problems (GET /v1/admin/ai-problems): 245.
    // Reading the AIs' work (0235): the person's three (GET /v1/account/help-improve, POST …/off, POST …/on), the team's
    // POST /v1/admin/ai-work/{ref}/read and the Owner's three of who may read AI work (GET /v1/admin/ai-work/readers, POST and
    // DELETE …/{staffId}): 252.
    // Every AI call of one debate (0236, GET /v1/admin/ai-calls/{ref}): 253.
    // Publishing waits for its checks (0237): the person stops a waiting Publish (POST /v1/runs/{id}/publish-wait/cancel): 254.
    // Late, not lost (0242): the team's list (GET /v1/admin/late-work) and the Owner's "Try again" (POST …/{kind}/{item}/retry): 256.
    // The key touch unlocks the team tools (0245): the lock (GET /v1/admin/tools-unlock) and the hour asked for (POST): 258.
    // What the debates were expected to take beside what they took (0243, the Owner's GET /v1/admin/ai-cost/expected): 259.
    // The unused legacy claim (POST /v1/account/legacy-runs/claim) removed; its database claim stays: 258.
    // The one check on a dig of a public debate (0250): its read and the person's version (GET and POST /v1/runs/{id}/dig-check): 260.
    // The help chat's saved conversations on the Team page (0252): the list (GET /v1/admin/help-chats), an opening (POST …/{id}/read)
    // and the Owner's three of who may read help chats (GET …/readers, POST and DELETE …/readers/{staffId}): 265.
    // Failed debates and digs, and Reopen (0257): the team's list (GET /v1/admin/failed-tasks), Reopen (POST …/{run}/reopen) and
    // "Reopen all with this code" (POST …/reopen-code), and the person's "Email me when it has finished" (POST /v1/runs/{id}/finished-mail): 269.
    // The failed task's door (0258): what it holds (GET /v1/admin/failed-task-content/{run}) and one opening (POST …/{kind}/{item}/open),
    // and the team alarms (GET /v1/admin/team-alarms): 272.
    // The end of a debate that cannot continue (0261): "End: cannot be continued" (POST /v1/admin/failed-tasks/{run}/end): 273.
    // A private copy of a public debate (0262), for its owner: what they keep private on a debate, the copy as a debate, whether they may
    // keep a dig private, the copy's one Delete and a dig's "try again" (GET /v1/account/private-copies/{id}, GET …/debate,
    // GET /v1/account/private-copy-offer, DELETE /v1/account/private-copies/{id}, POST …/digs/{run_id}/retry): 278.
    // The list of a person's private copies (0264), for "My questions" (GET /v1/account/private-copies): 279.
    // Apple's form-post return (POST /v1/auth/social/apple/callback) left with Apple sign-in; Google is the one company: 278.
    // Intent first (plan 2026-12-21, Task 5): the check at Next as its own call (POST /v1/asks/paths/check): 279.
    // The line an open page keeps (GET /v1/public/debates/{id}/live, GET /v1/live): 281.
    // What is going on right now (0282): the counts of each minute, for the team (GET /v1/admin/right-now): 282.
    // The person takes back a debate or a dig that waits (0293, POST /v1/runs/{id}/cancel): 283.
    // Make public as a request the site keeps (0296): where it stands, GET /v1/runs/{id}/publish-request: 284.
    // How far a person's Delete is, and Undo of a kept question's Delete (GET /v1/debates/{id}/deletion, POST /v1/account/saved-questions/{id}/keep): 286.
    // The version of a debate that can go public (0301): GET /v1/runs/{id}/cleaned-version, POST …/cleaned-version/answer: 288.
    // An invitation may name its person by their address: the look-up of the account it names, POST /v1/admin/team/invitations/find: 289.
    // A stopped report straight to the team (0304): GET and POST /v1/public/debates/{id}/flag/team: 291.
    expect(contractInventory.routes).toHaveLength(291);
    expect(contractInventory.routes.filter(route => route.includes("/v1/admin/internal-allowances"))).toHaveLength(2);
  });

  it("registers the full optional composition and rejects anonymous access to every governed private route", async () => {
    const api = buildApi({
      application: fixtureApplication(),
      consumerRecovery:{} as never,onboardingEvidence:{} as never,consumerSecurity:{} as never,consumerWebAuthn:{} as never,
      registration: {} as never,
      passwordReset: {} as never,
      backupEmail: {} as never,
      mfaRecovery: {} as never,
      recoveryPermit: {} as never,
      recovery: {} as never,
      mfa: {} as never,
      sessions: {} as never,
      evaluatorDevMenu: {} as never,
      evaluatorDevMenuRegisterVersion: 1,
      support: {} as never,
      // The private copy's five routes exist only while the site offers private copies.
      privateCopy: { offered: true } as never,
      // Mount the staff routes too, so every /v1/admin/* row is checked for anonymous refusal below.
      staffPolicyVersion: 2
    });
    for (const policy of EXPECTED_AUTHORIZATION_MATRIX) {
      const [method, template] = policy.route.split(" ") as [string, string];
      // V4 start step, Task 39e: the API's first PUT routes (a later save of a question not started yet).
      const httpMethod = method as "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      const registeredUrl = template.replace(/\{([^}]+)\}/g, ":$1");
      expect(api.hasRoute({ method: httpMethod, url: registeredUrl }), policy.route).toBe(true);
      if (policy.auth === "public") continue;
      const requestUrl = template
        .replace("{nodeId}", NODE_ID)
        .replace("{gapRef}", "gap:test")
        .replace("{chargeRef}", "0".repeat(32))
        .replace("{staffId}", "44444444-4444-4444-8444-444444444444")
        .replace("{grantId}", "55555555-5555-4555-8555-555555555555")
        .replace("{id}", policy.route.includes("/runs/") ? OWNED_RUN_ID : ANSWER_ID);
      const response = await api.inject({ method: httpMethod, url: requestUrl });
      expect(response.statusCode, policy.route).toBe(401);
      expect(response.json(), policy.route).toEqual({ error: "SESSION_REQUIRED" });
    }
    await api.close();
  });

  it("reads a session best-effort on the plans list only, and only on a GET", () => {
    expect(authorizationPolicyInventory.filter((policy) => "session" in policy && policy.session === "best-effort")
      .map((policy) => policy.route)).toEqual(["GET /v1/billing/plans"]);
  });

  it("rejects registration of a route outside the canonical policy table", async () => {
    const api = buildRoleApi();
    expect(() => api.get("/test/undeclared-auth-policy", async () => ({ exposed: true })))
      .toThrow("AUTHORIZATION_POLICY_UNDECLARED:GET /test/undeclared-auth-policy");
    await api.close();
  });

  it("retires the transitional operator credential and keeps cookie askers out", async () => {
    const api = buildRoleApi();
    const ordinary = await api.inject({
      method: "GET", url: "/v1/deployment",
      headers: USER_HEADERS
    });
    const retired = await api.inject({
      method: "GET", url: "/v1/deployment",
      headers: { [RETIRED_DEV_HEADER]: "exact-operator-token" }
    });
    expect(ordinary.statusCode).toBe(403);
    expect(retired.statusCode).toBe(401);
    await api.close();
  });

  it("operator-gates both evaluator routes", async () => {
    const selectedBy: string[] = [];
    const api = buildApi({
      application: fixtureApplication(),
      sessions:testSessionApplication([USER_IDENTITY]),allowedOrigin:TEST_APP_ORIGIN,
      evaluatorDevMenuRegisterVersion: 1,
      evaluatorDevMenu: {
        readView: async () => evaluatorView(),
        selectConsumerModel: async (input) => {
          selectedBy.push(input.selectedBy);
          return { consumerSelectionId: "selection:test", modelId: input.modelId, selectedAt: input.selectedAt };
        }
      }
    });
    for (const route of [
      { method: "GET" as const, url: "/v1/dev/evaluator" },
      {
        method: "POST" as const, url: "/v1/dev/evaluator/consumer-selection",
        payload: { model_id: "model:test" }
      }
    ]) {
      expect((await api.inject({
        ...route, headers: route.method==="POST" ? USER_MUTATION_HEADERS : USER_HEADERS
      })).statusCode).toBe(403);
    }
    expect((await api.inject({
      method: "GET", url: "/v1/dev/evaluator",
      headers: { [RETIRED_DEV_HEADER]: "exact-operator-token" }
    })).statusCode).toBe(401);
    expect((await api.inject({
      method: "POST", url: "/v1/dev/evaluator/consumer-selection",
      headers: USER_MUTATION_HEADERS,
      payload: { model_id: "model:test" }
    })).statusCode).toBe(403);
    expect(selectedBy).toHaveLength(0);
    await api.close();
  });

  it("derives caller scope from the authenticated principal for a valid ask", async () => {
    let submittedScope: string | undefined;
    const application = fixtureApplication();
    application.submit = async (_ask, session) => {
      submittedScope = session.caller_scope;
      return { run_ref: "run:test", status: "QUEUED" };
    };
    const api = buildUserApi(application);
    const response = await api.inject({
      method: "POST", url: "/v1/asks",
      headers: USER_MUTATION_HEADERS,
      payload: validAskPayload()
    });
    expect(response.statusCode).toBe(202);
    expect(submittedScope).toBe("ASKER");
    await api.close();
  });

  it.each(["caller_scope", "decision_owner", "action_owner", "role"] as const)(
    "rejects the forbidden %s claim by itself",
    async (field) => {
    let submitted = false;
    const application = fixtureApplication();
    application.submit = async () => {
      submitted = true;
      return { run_ref: "run:test", status: "QUEUED" };
    };
    const api = buildRoleApi(application);
    const response = await api.inject({
      method: "POST",
      url: "/v1/asks",
      headers: USER_MUTATION_HEADERS,
      payload: {
        ...validAskPayload(),
        [field]: field === "caller_scope" ? "OPERATOR" : "attacker"
      }
    });
    expect(response.statusCode).toBe(400);
    expect(submitted).toBe(false);
    await api.close();
    }
  );

  it("preauthorizes an owned SSE stream before committing status 200", async () => {
    let streamed = false;
    let ownershipReads = 0;
    const application = fixtureApplication();
    application.readRun = async () => {
      ownershipReads += 1;
      return null;
    };
    application.events = async function* () {
      streamed = true;
      yield {
        event_id: "event:foreign", event_type: "run.accepted", run_ref: OWNED_RUN_ID,
        at_sequence: 1, payload: {}
      };
    };
    const api = buildRoleApi(application);
    const response = await api.inject({
      method: "GET", url: `/v1/runs/${OWNED_RUN_ID}/events`,
      headers: USER_HEADERS
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "RUN_NOT_FOUND" });
    expect(response.headers[AI_GENERATED_HEADER]).toBeUndefined();
    expect(ownershipReads).toBe(1);
    expect(streamed).toBe(false);
    await api.close();
  });

  it("streams only after a successful owned-run preflight", async () => {
    let streamed = false;
    const application = fixtureApplication();
    application.readRun = async (runId) => ({
      run_ref: runId, question_line: "Owned stream", state: "QUEUED",
      terminal_reason: null, hold_until: null
    });
    application.events = async function* (runId) {
      streamed = true;
      yield {
        event_id: "event:owned", event_type: "run.accepted", run_ref: runId,
        at_sequence: 1, payload: {}
      };
    };
    const api = buildRoleApi(application);
    const response = await api.inject({
      method: "GET", url: `/v1/runs/${OWNED_RUN_ID}/events`,
      headers: USER_HEADERS
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("event: run.accepted");
    expect(streamed).toBe(true);
    // EU AI Act Art. 50(2): the stream carries the AIs' work; writeHead bypasses onSend, so it names the mark itself.
    expect(response.headers[AI_GENERATED_HEADER]).toBe(AI_GENERATED_HEADER_VALUE);
    await api.close();
  });

  it.each([
    { method: "GET" as const, url: `/v1/answers/${ANSWER_ID}`, error: "ANSWER_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/answers/${ANSWER_ID}/inspection`, error: "INSPECTION_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/answers/${ANSWER_ID}/ledger-digest`, error: "LEDGER_DIGEST_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/answers/${ANSWER_ID}/story`, error: "STORY_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/answers/${ANSWER_ID}/disclosure`, error: "DISCLOSURE_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/answers/${ANSWER_ID}/map`, error: "MAP_VIEW_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/answers/${ANSWER_ID}/nodes/${NODE_ID}`, error: "NODE_NOT_FOUND" },
    {
      method: "POST" as const, url: `/v1/answers/${ANSWER_ID}/investigations/gap:test`,
      payload: { user_input: null, human_steer_input: true }, error: "INVESTIGATION_GAP_NOT_FOUND"
    },
    { method: "POST" as const, url: `/v1/answers/${ANSWER_ID}/memory-link/unlink`, error: "MEMORY_LINK_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/runs/${OWNED_RUN_ID}`, error: "RUN_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/runs/${OWNED_RUN_ID}/answer`, error: "ANSWER_NOT_SERVED" },
    { method: "GET" as const, url: `/v1/runs/${OWNED_RUN_ID}/events`, error: "RUN_NOT_FOUND" }
  ])("maps denied owned route $method $url to its closed 404 face", async (route) => {
    const application = fixtureApplication();
    application.unlinkMemoryLink = async () => null;
    const foreignIdentity=testHttpIdentity("s7-foreign");
    const storyReads: unknown[] = [];
    const disclosureReads: unknown[] = [];
    const mapReads: unknown[] = [];
    const api = buildApi({
      application,sessions:testSessionApplication([foreignIdentity]),allowedOrigin:TEST_APP_ORIGIN,
      stories: servingStories(storyReads),
      disclosures: servingDisclosures(disclosureReads),
      mapViews: servingMapViews(mapReads)
    });
    const foreign = await api.inject({
      ...route, headers:testSessionHeaders(foreignIdentity,route.method==="POST")
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: route.error });
    expect(foreign.headers[AI_GENERATED_HEADER]).toBeUndefined();
    expect(storyReads).toEqual([]);
    expect(disclosureReads).toEqual([]);
    expect(mapReads).toEqual([]);
    await api.close();
  });

  it.each([
    { method: "GET" as const, url: "/v1/answers/not-a-uuid", error: "ANSWER_NOT_FOUND" },
    { method: "GET" as const, url: "/v1/answers/not-a-uuid/inspection", error: "INSPECTION_NOT_FOUND" },
    { method: "GET" as const, url: "/v1/answers/not-a-uuid/ledger-digest", error: "LEDGER_DIGEST_NOT_FOUND" },
    { method: "GET" as const, url: "/v1/answers/not-a-uuid/story", error: "STORY_NOT_FOUND" },
    { method: "GET" as const, url: "/v1/answers/not-a-uuid/disclosure", error: "DISCLOSURE_NOT_FOUND" },
    { method: "GET" as const, url: "/v1/answers/not-a-uuid/map", error: "MAP_VIEW_NOT_FOUND" },
    { method: "GET" as const, url: `/v1/answers/${ANSWER_ID}/nodes/not-a-uuid`, error: "NODE_NOT_FOUND" },
    {
      method: "POST" as const, url: "/v1/answers/not-a-uuid/investigations/gap:test",
      payload: { user_input: null, human_steer_input: true }, error: "INVESTIGATION_GAP_NOT_FOUND"
    },
    { method: "POST" as const, url: "/v1/answers/not-a-uuid/memory-link/unlink", error: "MEMORY_LINK_NOT_FOUND" },
    { method: "GET" as const, url: "/v1/runs/not-a-uuid", error: "RUN_NOT_FOUND" },
    { method: "GET" as const, url: "/v1/runs/not-a-uuid/answer", error: "ANSWER_NOT_SERVED" },
    { method: "GET" as const, url: "/v1/runs/not-a-uuid/events", error: "RUN_NOT_FOUND" }
  ])("maps malformed resource IDs on $method $url to the closed 404 face", async (route) => {
    const storyReads: unknown[] = [];
    const disclosureReads: unknown[] = [];
    const mapReads: unknown[] = [];
    const api = buildApi({
      application: fixtureApplication(),
      sessions:testSessionApplication([USER_IDENTITY]),allowedOrigin:TEST_APP_ORIGIN,
      stories: servingStories(storyReads),
      disclosures: servingDisclosures(disclosureReads),
      mapViews: servingMapViews(mapReads)
    });
    const response = await api.inject({
      ...route, headers: route.method==="POST" ? USER_MUTATION_HEADERS : USER_HEADERS
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: route.error });
    expect(response.headers[AI_GENERATED_HEADER]).toBeUndefined();
    expect(storyReads).toEqual([]);
    expect(disclosureReads).toEqual([]);
    expect(mapReads).toEqual([]);
    await api.close();
  });

  it("does not expose implicit HEAD carriers for any governed GET route", async () => {
    const api = buildApi({
      application: fixtureApplication(),
      sessions:testSessionApplication([USER_IDENTITY]),allowedOrigin:TEST_APP_ORIGIN,
      evaluatorDevMenuRegisterVersion: 1,
      evaluatorDevMenu: {
        readView: async () => evaluatorView(),
        selectConsumerModel: async (input) => ({
          consumerSelectionId: "selection:test", modelId: input.modelId, selectedAt: input.selectedAt
        })
      }
    });
    for (const policy of authorizationPolicyInventory.filter(({ route }) => route.startsWith("GET "))) {
      const url = policy.route.slice(4)
        .replace("{id}", OWNED_RUN_ID)
        .replace("{nodeId}", "22222222-2222-4222-8222-222222222222")
        .replace("{chargeRef}", "0".repeat(32));
      expect((await api.inject({
        method: "HEAD", url,
        headers: USER_HEADERS
      })).statusCode, policy.route).toBe(404);
    }
    await api.close();
  });
});
