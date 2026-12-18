// The help chat on the test server: switched on (SUPPORTON) or off (SUPPORTOFF), MAIN-SITE.md 5.11.
//
// Plain words: the help chat answers only while the support configuration says `support_enabled: true` and names a model
// the API has composed. On this server the API composes one: Claude Haiku 5.5 through the Anthropic gate, under the gate's
// ref `anthropic` (apps/api/src/support/gate-model.ts). This file writes NOTHING itself and opens no database: it reads the
// support configuration's current status (one psql line on stdin, empty when the configuration was never set up), and
// prints the SQL of the one publication that makes the wanted state, for the step to run as the postgres administrator
// in the support-config operator's role. The publication is the register's own: register.publish_support_configuration
// with the request digest the shipped port computes (computeSupportPublicationRequestSha256), so the database checks it
// exactly as it checks `pnpm support:switch`. Each publication is a new support version; none is ever edited.
//
// Usage: node --import tsx support-switch.ts on|off <deployed REGISTER_VERSION>   < status line
// The status line is `support_register_version<TAB>base_register_version<TAB>configuration_text` (SUPPORT_STATUS_SQL).
// stdout: the SQL, or nothing when nothing needs to change. stderr: one plain line saying what it does.
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SUPPORT_CONFIGURATION_KEYS, canonicalDecimal, canonicalRegisterJson, computeSupportPublicationRequestSha256,
  parseRegisterVersionText, type CanonicalRegisterJson, type RegisterVersionText, type SupportConfigurationKey, type SupportConfigurationPublication
} from '../../../packages/register/src/index.js';
import { SUPPORT_GATE_MODEL_REF } from '../../../apps/api/src/support/gate-model.js';

/**
 * The first support configuration of this server: the production initializer's numbers
 * (docs/missions/2026-08-17-accounts-privacy-security/P3-02-…, "Support configuration rollout"), switched on, naming the gate.
 * The daily call cap counts the help chat's calls only; the gate's own daily pot bounds its money.
 * One help-chat call at a time (production: 2): the gate has few slots, an owner's Publish check waits for none
 * (publication-check/gate-transport.ts), and one answer may hold a slot for its whole time, so the chat keeps to one.
 */
export const PREVIEW_SUPPORT_CONFIGURATION = Object.freeze({
  support_enabled: true,
  support_model_ref: SUPPORT_GATE_MODEL_REF,
  support_relay_concurrency: 1,
  support_daily_call_cap: 500,
  support_limit_anon_msgs_10m: 20,
  support_limit_anon_msgs_24h: 100,
  support_limit_anon_sessions_1h: 5,
  support_limit_session_msgs: 40,
  support_limit_msg_chars: 2000,
  support_limit_account_msgs_10m: 60,
  support_limit_account_msgs_24h: 300,
  support_queue_depth: 10,
  support_lock_after_injections: 3,
  support_ip_cooldown_minutes: 60,
  // The two retention settings must still hold valid values, but nothing acts on them: saved help-chat conversations
  // are deleted 12 months after their last message, a period fixed by database step 0252, whatever these say.
  support_retention_policy: 'keep',
  support_retention_ratified_by: null
} satisfies Readonly<Record<SupportConfigurationKey, unknown>>);

const SOURCE_REF = Object.freeze({ on: 'main-site:supporton#help-chat-on-the-anthropic-gate', off: 'main-site:supportoff#help-chat-off' });

/** The status query the step runs first, as the support-config operator: the line parseStatusLine reads, none when never set up. */
export const SUPPORT_STATUS_SQL = "SET ROLE debateai_support_config_operator; SELECT support_register_version || E'\\t' || base_register_version || E'\\t' || configuration::text FROM register.read_support_configuration_status();";

/**
 * SUPPORTON's last check: the read the API makes, in the API's database role and inside the API's own limit. The API reads the
 * help chat's settings on a pool that stops a statement after 700 ms (createSupportControlPlanePool) and then counts the help
 * chat as off, so a read that is sound but slower fails here as it fails there. Read-only; one psql `-c` each, in this order.
 * Its one line is `schema_version<TAB>integrity_valid<TAB>support_enabled`, `1<TAB>true<TAB>true` when the API reads the help chat as on.
 */
export const SUPPORT_API_READ_STATEMENTS = Object.freeze([
  'BEGIN TRANSACTION READ ONLY',
  'SET LOCAL ROLE debateai_runtime',
  'SET LOCAL statement_timeout = 700',
  "SELECT schema_version::text || E'\\t' || integrity_valid::text || E'\\t' || coalesce((SELECT item ->> 'value_json_text' FROM jsonb_array_elements(configuration) AS item WHERE item ->> 'row_key' = 'support_enabled'), '') FROM register.read_support_configuration_status()",
  'COMMIT'
] as const);

/** The line SUPPORT_API_READ_STATEMENTS prints when the API reads the help chat's settings as sound and on. */
export const SUPPORT_API_READ_ON = '1\ttrue\ttrue';

export class SupportSwitchError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'SupportSwitchError'; }
}

function encoded(value: unknown): CanonicalRegisterJson {
  return canonicalRegisterJson((typeof value === 'number' ? canonicalDecimal(String(value)) : value) as never);
}

export type SupportStatus = Readonly<{ supportRegisterVersion: RegisterVersionText; baseRegisterVersion: RegisterVersionText; rows: ReadonlyMap<string, string> }> | null;

export function parseStatusLine(line: string): SupportStatus {
  const text = line.replace(/\n$/u, '');
  if (text === '') return null;
  const [version, base, configuration, ...rest] = text.split('\t');
  if (version === undefined || base === undefined || configuration === undefined || rest.length > 0) throw new SupportSwitchError('SUPPORT_STATUS_UNREADABLE');
  let decoded: unknown;
  try { decoded = JSON.parse(configuration); } catch { throw new SupportSwitchError('SUPPORT_STATUS_UNREADABLE'); }
  if (!Array.isArray(decoded)) throw new SupportSwitchError('SUPPORT_STATUS_UNREADABLE');
  const rows = new Map<string, string>();
  for (const item of decoded) {
    const row = item as Readonly<Record<string, unknown>> | null;
    if (row === null || typeof row !== 'object' || typeof row.row_key !== 'string' || typeof row.value_json_text !== 'string' || rows.has(row.row_key)) {
      throw new SupportSwitchError('SUPPORT_STATUS_UNREADABLE');
    }
    rows.set(row.row_key, row.value_json_text);
  }
  return Object.freeze({ supportRegisterVersion: parseRegisterVersionText(version), baseRegisterVersion: parseRegisterVersionText(base), rows });
}

export type SupportSwitchPlan = Readonly<{ say: string; publication: SupportConfigurationPublication | null }>;

/** The one publication that makes the wanted state from the current one, or none. */
export function planSupportSwitch(want: 'on' | 'off', status: SupportStatus, deployedRegisterVersion: string, publicationId: string = randomUUID()): SupportSwitchPlan {
  const deployed = parseRegisterVersionText(deployedRegisterVersion);
  const value = (key: SupportConfigurationKey): CanonicalRegisterJson => encoded(PREVIEW_SUPPORT_CONFIGURATION[key]);
  if (status === null) {
    if (want === 'off') return { say: 'the help chat was never set up on this server: it is off already; nothing changed', publication: null };
    return {
      say: `the help chat's settings are set up for the first time, switched on, naming Claude Haiku 5.5 through the Anthropic gate (base settings version ${deployed})`,
      publication: { publicationId, baseRegisterVersion: deployed, expectedSupportRegisterVersion: null, schemaVersion: 1,
        patch: SUPPORT_CONFIGURATION_KEYS.map((key) => ({ key, valueJsonText: value(key) })), sourceRef: SOURCE_REF.on }
    };
  }
  const enabled = status.rows.get('support_enabled');
  const modelRef = status.rows.get('support_model_ref');
  if (enabled === undefined || modelRef === undefined) throw new SupportSwitchError('SUPPORT_STATUS_UNREADABLE');
  const patch = want === 'on'
    ? [
      ...(enabled === value('support_enabled') ? [] : [{ key: 'support_enabled' as const, valueJsonText: value('support_enabled') }]),
      ...(modelRef === value('support_model_ref') ? [] : [{ key: 'support_model_ref' as const, valueJsonText: value('support_model_ref') }])
    ]
    : enabled === encoded(false) ? [] : [{ key: 'support_enabled' as const, valueJsonText: encoded(false) }];
  if (patch.length === 0) {
    return { say: want === 'on' ? 'the help chat is on already, naming the Anthropic gate; nothing changed' : 'the help chat is off already; nothing changed', publication: null };
  }
  return {
    say: want === 'on'
      ? `the help chat is switched on${patch.some((row) => row.key === 'support_model_ref') ? ', and named Claude Haiku 5.5 through the Anthropic gate' : ''} (support settings version ${status.supportRegisterVersion} before)`
      : `the help chat is switched off (support settings version ${status.supportRegisterVersion} before)`,
    // A change of a few keys is based on the current support version itself: any other base is a rebase, which the
    // database admits only with all sixteen keys (SUPPORT_CONFIG_PATCH_INVALID: rebase requires full catalogue).
    publication: { publicationId, baseRegisterVersion: status.supportRegisterVersion, expectedSupportRegisterVersion: status.supportRegisterVersion,
      schemaVersion: 1, patch, sourceRef: SOURCE_REF[want] }
  };
}

/**
 * A dollar-quoted literal whose tag the text can neither contain nor complete: a text ending in `$v` would close a
 * `$v$` literal early with the closing tag's own first `$`, so that `$` is searched with the text.
 */
function quoted(text: string): string {
  let tag = 'v';
  while (`${text}$`.includes(`$${tag}$`)) tag += 'v';
  return `$${tag}$${text}$${tag}$`;
}

/** The SQL of one publication, in one READ COMMITTED transaction, in the support-config operator's role. */
export function publicationSql(publication: SupportConfigurationPublication): string {
  const digest = computeSupportPublicationRequestSha256(publication);
  const patch = canonicalRegisterJson(publication.patch.map((row) => ({ key: row.key, value_json_text: row.valueJsonText })) as never);
  return [
    'BEGIN ISOLATION LEVEL READ COMMITTED;',
    'SET LOCAL ROLE debateai_support_config_operator;',
    "SELECT register_version, pg_catalog.array_to_string(changed_keys, ',') FROM register.publish_support_configuration(",
    `  ${quoted(publication.publicationId)}::uuid, ${quoted(digest)}::char(64),`,
    `  ${publication.expectedSupportRegisterVersion === null ? 'NULL' : `${quoted(publication.expectedSupportRegisterVersion)}::bigint`},`,
    `  ${quoted(publication.baseRegisterVersion)}::bigint, 1, ${quoted(patch)}::jsonb, ${quoted(publication.sourceRef)}::text);`,
    'COMMIT;',
    ''
  ].join('\n');
}

async function main(): Promise<void> {
  const [want, deployed, ...rest] = process.argv.slice(2);
  if ((want !== 'on' && want !== 'off') || deployed === undefined || rest.length > 0) throw new SupportSwitchError('SUPPORT_SWITCH_ARGUMENTS');
  let line = '';
  for await (const chunk of process.stdin) line += String(chunk);
  const plan = planSupportSwitch(want, parseStatusLine(line), deployed);
  process.stderr.write(`${plan.say}\n`);
  if (plan.publication !== null) process.stdout.write(publicationSql(plan.publication));
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof SupportSwitchError ? error.code : 'SUPPORT_SWITCH_FAILED'}\n`);
    process.exitCode = 1;
  });
}
