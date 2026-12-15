// tests/architecture/vps-deployment-baseline.test.ts
// Pins the VPS deployment baseline (PLAN §8 C3, §9.1 C3 amendments, audit corrections
// L2-F3, L5-F6/F7/F8/F11, L7-F2/F3/F7). Every assertion is a floor on a file under
// deploy/; the files are configuration, so the pins are textual and deliberately exact.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTH_DB_BATCH_MIGRATION } from "../../packages/db/src/migration-forward-auth-db-batch.js";

const engineRoot = resolve(import.meta.dirname, "../..");
const read = (relative: string): string => readFileSync(resolve(engineRoot, relative), "utf8");
const exists = (relative: string): boolean => existsSync(resolve(engineRoot, relative));
/** README §4 bring-up step 1, verbatim: the Hatchet password reaches psql on stdin, never in argv. */
const BOOTSTRAP_STEP =
  "test -r deploy/postgres/bootstrap.sql && { printf '\\\\set hatchet_password %s\\n' \"$(cat /etc/debateai/hatchet.pgpass)\"; cat deploy/postgres/bootstrap.sql; } | sudo -u postgres psql -v ON_ERROR_STOP=1";
/** README §4, rotating the Hatchet password: the same stdin channel, one ALTER ROLE. */
const ROTATE_STEP =
  "{ printf '\\\\set hatchet_password %s\\n' \"$(cat /etc/debateai/hatchet.pgpass)\"; printf '%s\\n' \"ALTER ROLE debateai_prod_hatchet PASSWORD :'hatchet_password';\"; } | sudo -u postgres psql -v ON_ERROR_STOP=1";

/** The direct-key publishing kit's package scripts and command-line files, all removed. */
const REMOVED_PUBLISH_SCRIPTS = Object.freeze(["register:publish-hosted", "hosted:publish-provider-set", "pes:accept-publish-set"]);
const REMOVED_PUBLISH_FILES = Object.freeze([
  "apps/runner/src/hosted-register-publish-cli.ts", "apps/runner/src/hosted-register-publish.ts",
  "apps/runner/src/hosted-provider-set-publish-cli.ts", "apps/runner/src/hosted-provider-set.ts",
  "acceptance/pes-accept-publish-set.ts"
]);
const REMOVED_PUBLISH_NAMES = new RegExp(
  [...REMOVED_PUBLISH_SCRIPTS, ...REMOVED_PUBLISH_FILES.map((file) => file.replace(/\.ts$/u, ""))]
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|"), "u");

/**
 * Every line inside a fenced block (``` or ~~~, any language, any indent) that names a removed publish script or
 * command-line file: `recorded` counts the commented-out ones, `runnable` lists every other one.
 */
function removedPublishLines(text: string): { recorded: number; runnable: string[] } {
  const result = { recorded: 0, runnable: [] as string[] };
  let open: string | null = null;
  for (const line of text.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/u.exec(line)?.[1];
    if (marker !== undefined && (open === null || (marker[0] === open[0] && marker.length >= open.length))) {
      open = open === null ? marker : null;
      continue;
    }
    if (open === null || !REMOVED_PUBLISH_NAMES.test(line)) continue;
    if (line.trimStart().startsWith("#")) result.recorded += 1;
    else result.runnable.push(line.trim());
  }
  return result;
}

const manifest = JSON.parse(
  read("docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json")
) as { principals: ReadonlyArray<{ id: string; roleName: string; database: string; login: boolean }> };
const loginPrincipals = manifest.principals.filter((principal) => principal.login);

function configLines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
}

/** Executable SQL only: the `--` prose in these files legitimately names statements they must never run. */
function sqlStatements(text: string): string {
  return text.split("\n").map((line) => line.replace(/--.*$/, "")).join("\n");
}

/** pg_hba.conf is column-aligned for humans; every field comparison here is on collapsed whitespace. */
function hbaLines(text: string): string[] {
  return configLines(text).map((line) => line.replace(/\s+/g, " "));
}

/** The auth DB batch step's password-less staff readiness writer. Preview-only peer login; production names it nowhere. */
const READINESS_WRITER = "debateai_staff_readiness_writer";

/** hardening.sql with every `DO $$ ... $$;` block cut out: what runs unconditionally on any database. */
function unguardedSql(sql: string): string {
  return sqlStatements(sql).replace(/DO\s+\$\$[\s\S]*?\$\$;/g, "");
}

/** Each `DO $$ ... $$;` block of hardening.sql: the role its existence guard names, and what it runs when that role exists. */
function guardedBlocks(sql: string): Array<{ role: string | null; body: string; block: string }> {
  return [...sqlStatements(sql).matchAll(/DO\s+\$\$([\s\S]*?)\$\$;/g)].map((match) => {
    const block = match[1] ?? "";
    const guard = /^\s*BEGIN\s+IF\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_catalog\.pg_roles\s+WHERE\s+rolname\s*=\s*'([a-z_]+)'\s*\)\s+THEN\s+([\s\S]*?)\s+END\s+IF;\s*END\s*$/i.exec(block);
    return { role: guard?.[1] ?? null, body: guard?.[2] ?? "", block };
  });
}

function publishedPorts(compose: string): string[] {
  const ports: string[] = [];
  let inPorts = false;
  for (const line of compose.split("\n")) {
    if (/^\s{4}ports:\s*$/.test(line)) { inPorts = true; continue; }
    if (inPorts && /^\s{6}-\s*"?[^"]+"?\s*$/.test(line)) { ports.push(line.replace(/^\s*-\s*"?/, "").replace(/"?\s*$/, "")); continue; }
    if (inPorts && !/^\s{6}/.test(line)) inPorts = false;
  }
  return ports;
}

/** The items of a 4-space key's 6-space list under the one service (comment lines at 6 spaces are skipped). */
function serviceList(compose: string, key: string): string[] {
  const items: string[] = [];
  let inList = false;
  for (const line of compose.split("\n")) {
    if (new RegExp(`^\\s{4}${key}:\\s*$`).test(line)) { inList = true; continue; }
    if (inList && /^\s{6}-\s*/.test(line)) { items.push(line.replace(/^\s*-\s*"?/, "").replace(/"?\s*$/, "")); continue; }
    if (inList && !/^\s{6}/.test(line)) inList = false;
  }
  return items;
}

/** The top-level `volumes:` block's lines (named-volume declarations), up to the next column-0 key. */
function topLevelVolumeLines(compose: string): string[] {
  const lines = compose.split("\n");
  const start = lines.findIndex((line) => /^volumes:\s*$/.test(line));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^\S/.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
}

function composeServices(compose: string): string[] {
  const names: string[] = [];
  let inServices = false;
  for (const line of compose.split("\n")) {
    if (/^services:\s*$/.test(line)) { inServices = true; continue; }
    if (inServices && /^\S/.test(line)) inServices = false;
    const match = inServices ? /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line) : null;
    if (match?.[1] !== undefined) names.push(match[1]);
  }
  return names;
}

function envKeys(text: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const line of configLines(text)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match?.[1] !== undefined) entries.set(match[1], match[2] ?? "");
  }
  return entries;
}

const POSTGRES_FILES = [
  "deploy/postgres/pg_hba.conf.template",
  "deploy/postgres/pg_ident.conf.template",
  "deploy/postgres/postgresql.hardening.conf",
  "deploy/postgres/bootstrap.sql",
  "deploy/postgres/hardening.sql"
] as const;
const EDGE_FILES = [
  "deploy/vps/Caddyfile",
  "deploy/vps/compose.prod.yaml",
  // Side-by-side spec §10: one instance per service per release (`%i` = the release label).
  "deploy/vps/systemd/debateai-api@.service",
  "deploy/vps/systemd/debateai-ui@.service",
  "deploy/vps/systemd/debateai-runner@.service",
  "deploy/vps/systemd/debateai-runner-retire@.timer",
  "deploy/vps/systemd/debateai-runner-retire@.service",
  "deploy/vps/systemd/debateai-runner-retire-check@.timer",
  "deploy/vps/systemd/debateai-runner-retire-check@.service",
  "deploy/vps/systemd/debateai-hatchet.service",
  // NV-56: the raw-table drops Docker requires, before it starts.
  "deploy/vps/systemd/debateai-ingress-guard.service",
  "deploy/vps/systemd/debateai-observation-agent.service",
  "deploy/vps/systemd/debateai-geoip-refresh.service",
  "deploy/vps/systemd/debateai-geoip-refresh.timer",
  // NV-55: the pin that keeps the slot ports reserved.
  "deploy/vps/sysctl.d/99-zz-debateai-reserved-ports.conf"
] as const;
const BACKUP_FILES = [
  "deploy/vps/backup.sh",
  "deploy/vps/restore-drill.sh",
  "deploy/vps/drill-decrypt-sample.ts",
  "deploy/vps/backup.conf.example",
  "deploy/vps/systemd/debateai-backup.service",
  "deploy/vps/systemd/debateai-backup.timer"
] as const;
const RUNBOOK_FILES = [
  "deploy/vps/README.md",
  "deploy/vps/env/api.env.example",
  "deploy/vps/env/runner.env.example",
  "deploy/vps/env/ui.env.example",
  "deploy/vps/env/observation-agent.env.example"
] as const;

describe("VPS baseline: native hardened Postgres (L5-F6, L5-F7, L5-F11)", () => {
  it("ships every Postgres file", () => {
    for (const file of POSTGRES_FILES) expect(exists(file), file).toBe(true);
  });

  it("pg_hba: socket SCRAM for every LOGIN principal, TLS-only loopback, reject last (L5-F7)", () => {
    const lines = hbaLines(read("deploy/postgres/pg_hba.conf.template"));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line, line).toMatch(/^(local|hostssl|host)\s+\S+\s+\S+(\s+\S+)?\s+(scram-sha-256|peer|reject)$/);
      expect(line, line).not.toMatch(/\b(trust|md5|password|ident|hostnossl)\b/);
    }
    const local = lines.filter((line) => line.startsWith("local"));
    const hostssl = lines.filter((line) => line.startsWith("hostssl"));
    const host = lines.filter((line) => /^host\s/.test(line));
    for (const principal of loginPrincipals) {
      const socketLine = local.find((line) => new RegExp(`^local\\s+${principal.database}\\s+${principal.roleName}\\s+scram-sha-256$`).test(line));
      expect(socketLine, `${principal.roleName} needs a local scram-sha-256 line on ${principal.database}`).toBeDefined();
    }
    for (const line of local) {
      if (!/\s+postgres\s+peer$/.test(line)) expect(line, line).toMatch(/scram-sha-256$/);
    }
    for (const line of hostssl) {
      expect(line, line).toMatch(/\s(127\.0\.0\.1\/32|::1\/128)\s+scram-sha-256$/);
      expect(line, line).not.toMatch(/^hostssl\s+all\s/);
    }
    // Every API login api.env.example names (nine since row-level security added api-system and
    // api-authorization-system, D29) also has its TLS loopback line, on both address families.
    const apiLogins = [...envKeys(read("deploy/vps/env/api.env.example")).entries()]
      .filter(([key]) => key.endsWith("DATABASE_URL"))
      .map(([, url]) => /^postgresql:\/\/([a-z_]+):/.exec(url)?.[1] ?? url);
    expect(apiLogins).toHaveLength(9);
    for (const address of ["127.0.0.1/32", "::1/128"]) {
      const line = hostssl.find((entry) => entry.startsWith("hostssl debateai ") && entry.includes(` ${address} `));
      const users = new Set((line?.split(" ")[2] ?? "").split(","));
      for (const login of apiLogins) expect(users.has(login), `${login} on hostssl ${address}`).toBe(true);
    }
    expect(hostssl.some((line) => /\s127\.0\.0\.1\/32\s/.test(line))).toBe(true);
    expect(hostssl.some((line) => /\s::1\/128\s/.test(line))).toBe(true);
    expect(host).toEqual(["host all all 0.0.0.0/0 reject", "host all all ::/0 reject"]);
    expect(lines.slice(-2)).toEqual(host);
    for (const line of lines) {
      if (/\shatchet\s/.test(line)) expect(line, line).toMatch(/\shatchet\s+debateai_prod_hatchet\s/);
      if (/debateai_prod_hatchet/.test(line)) expect(line, line).toMatch(/\shatchet\s+debateai_prod_hatchet\s/);
    }
  });

  /**
   * The staff readiness writer (the auth DB batch step) has PASSWORD NULL and is reached by peer
   * authentication only on the PREVIEW, from one dedicated no-login OS user, through lines that
   * live only in deploy/preview-lifecycle/v1/README.md. Production has no team-unlock helper, so
   * its templates admit that login nowhere and map no OS user to any role: a peer map from root
   * would let any process the kernel reports as uid 0 that reaches the socket (a root container
   * through the compose bind mount, say) log in as it.
   */
  it("pg_hba + pg_ident (production): no line admits the staff readiness writer, no OS user is mapped to any role", () => {
    const lines = hbaLines(read("deploy/postgres/pg_hba.conf.template"));
    expect(lines.filter((line) => line.includes(READINESS_WRITER))).toEqual([]);
    expect(lines.filter((line) => /\speer(\s|$)/.test(line))).toEqual(["local all postgres peer"]);
    expect(lines.filter((line) => line.includes("map="))).toEqual([]);
    expect(lines.filter((line) => /^local\s+\S+\s+all\s/.test(line))).toEqual([]);
    expect(hbaLines(read("deploy/postgres/pg_ident.conf.template"))).toEqual([]);
    for (const file of ["deploy/postgres/pg_hba.conf.template", "deploy/postgres/pg_ident.conf.template"]) {
      expect(read(file), file).toContain("deploy/preview-lifecycle/v1/README.md");
    }
    // The bring-up still installs the (map-less) ident file, so no stale map survives on the VPS.
    const readme = read("deploy/vps/README.md");
    expect(readme).toContain("install -m 0640 -o postgres -g postgres deploy/postgres/pg_ident.conf.template \\\n  /etc/postgresql/18/main/pg_ident.conf");
    expect(readme.indexOf("deploy/postgres/pg_ident.conf.template")).toBeLessThan(readme.indexOf("systemctl restart postgresql"));
    expect(readme).not.toMatch(/maps only root|peer map=readiness/);
  });

  it("postgresql.hardening.conf: loopback listen, TLS 1.3, SCRAM, connection logs, no statement text (L5-F11)", () => {
    const conf = read("deploy/postgres/postgresql.hardening.conf");
    for (const needle of [
      "listen_addresses = '127.0.0.1, ::1'",
      "ssl = on",
      "ssl_cert_file = '/etc/debateai/postgres-tls/server.crt'",
      "ssl_key_file = '/etc/debateai/postgres-tls/server.key'",
      "ssl_min_protocol_version = 'TLSv1.3'",
      "password_encryption = scram-sha-256",
      "log_connections = on",
      "log_disconnections = on",
      "log_statement = 'none'",
      "log_min_error_statement = 'panic'",
      "log_min_duration_statement = -1",
      "log_parameter_max_length = 0",
      "log_parameter_max_length_on_error = 0",
      "unix_socket_directories = '/var/run/postgresql'"
    ]) expect(conf, needle).toContain(needle);
    expect(conf).not.toMatch(/log_statement\s*=\s*'(all|ddl|mod)'/);
    expect(conf).not.toMatch(/listen_addresses\s*=\s*'\*'/);
  });

  it("bootstrap.sql: migrator + hatchet roles and databases, no literal passwords", () => {
    const sql = read("deploy/postgres/bootstrap.sql");
    expect(sql).toMatch(/CREATE ROLE debateai_prod_migrator[^;]*\bSUPERUSER\b[^;]*\bLOGIN\b/s);
    expect(sql).toMatch(/CREATE ROLE debateai_prod_hatchet[^;]*\bLOGIN\b[^;]*\bNOSUPERUSER\b/s);
    expect(sql).toContain("CREATE DATABASE debateai OWNER debateai_prod_migrator");
    expect(sql).toContain("CREATE DATABASE hatchet OWNER debateai_prod_hatchet");
    for (const match of sql.matchAll(/PASSWORD\s+(\S+)/g)) expect(match[1], match[0]).toMatch(/^(:'|NULL|%L)/);
    expect(sql).toContain(":'hatchet_password'");
  });

  it("hardening.sql: DATABASE-level search_path + timeout, CONNECT closed to PUBLIC, never per-role settings (L5-F6)", () => {
    const sql = read("deploy/postgres/hardening.sql");
    for (const needle of [
      "REVOKE CREATE ON SCHEMA public FROM PUBLIC;",
      "ALTER DATABASE debateai SET search_path = pg_catalog;",
      "ALTER DATABASE debateai SET statement_timeout = '30s';",
      "REVOKE CONNECT ON DATABASE debateai FROM PUBLIC;",
      "REVOKE TEMPORARY ON DATABASE debateai FROM PUBLIC;",
      "REVOKE CONNECT ON DATABASE hatchet FROM PUBLIC;",
      "GRANT CONNECT ON DATABASE hatchet TO debateai_prod_hatchet;"
    ]) expect(sql, needle).toContain(needle);
    for (const file of ["deploy/postgres/hardening.sql", "deploy/postgres/bootstrap.sql"]) {
      expect(sqlStatements(read(file)), file).not.toMatch(/ALTER\s+ROLE\s+\S+\s+(IN\s+DATABASE\s+\S+\s+)?(SET|RESET)\b/i);
    }
  });
});

/**
 * DL5-F7. hardening.sql closes CONNECT to PUBLIC and re-opens it by name, so a role missing from
 * its list cannot connect at all: the support data plane and the support-config operator were
 * missing, and on the VPS the support chat failed closed at boot. The list is checked against the
 * manifest rather than restated: every capability role the managed principals inherit CONNECT
 * through, and every principal a migration mints with its own LOGIN.
 */
describe("VPS baseline: hardening.sql re-opens CONNECT for every manifest role (DL5-F7)", () => {
  const fullManifest = JSON.parse(
    read("docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json")
  ) as {
    capabilityRoles: ReadonlyArray<{ roleName: string }>;
    principals: ReadonlyArray<{ id: string; roleName: string; database: string }>;
    principalProvisioning: ReadonlyArray<{ principalId: string; state: string }>;
  };

  function connectGrantees(sql: string): ReadonlySet<string> {
    const grantees = new Set<string>();
    for (const match of sqlStatements(sql).matchAll(/GRANT\s+CONNECT\s+ON\s+DATABASE\s+debateai\s+TO\s+([^;]+);/giu)) {
      for (const role of (match[1] ?? "").split(",")) grantees.add(role.trim());
    }
    return grantees;
  }

  /** Every capability role and migration-minted principal hardening.sql must open CONNECT for. */
  const migrationMinted = new Set(fullManifest.principalProvisioning
    .filter(({ state }) => state === "MIGRATION_PROVISIONED_UNMANAGED_CREDENTIAL")
    .map(({ principalId }) => principalId));
  const expected = [
    ...fullManifest.capabilityRoles.map(({ roleName }) => roleName),
    ...fullManifest.principals
      .filter(({ id, database }) => database === "debateai" && migrationMinted.has(id))
      .map(({ roleName }) => roleName)
  ];
  /** The numbered migrations, executable SQL only, in name order. */
  const migrations = readdirSync(resolve(engineRoot, "migrations"))
    .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(name)).sort()
    .map((name) => ({ name, sql: sqlStatements(read(`migrations/${name}`)) }));
  /** The first migration whose SQL has a literal CREATE ROLE for `role` (undefined for 0034's format() loop). */
  const creatingMigration = (role: string): string | undefined =>
    migrations.find(({ sql }) => new RegExp(`\\bCREATE\\s+ROLE\\s+${role}\\b`, "iu").test(sql))?.name;
  /**
   * The roles a migration after the auth DB batch step creates: hardening.sql is re-run on databases that predate
   * that step (and so the role), so their grant must sit behind an existence check, derived from the creating
   * migration, never from a role name (Ruling R-17).
   */
  const minted = (role: string): boolean => (creatingMigration(role) ?? "") > AUTH_DB_BATCH_MIGRATION;
  const later = expected.filter(minted);
  /** What the census refuses: a role older than the step not granted unguarded, a later one granted unguarded or not guarded. */
  function connectCensus(sql: string): string[] {
    const unguarded = connectGrantees(unguardedSql(sql));
    const guarded = new Map(guardedBlocks(sql).map(({ role, body }) => [role, body.replace(/\s+/g, " ").trim()] as const));
    return expected.flatMap((role) => {
      if (!minted(role)) return unguarded.has(role) ? [] : [`MISSING ${role}`];
      return [
        ...(unguarded.has(role) ? [`UNGUARDED ${role}`] : []),
        ...(guarded.get(role) === `GRANT CONNECT ON DATABASE debateai TO ${role};` ? [] : [`MISSING ${role}`])
      ];
    });
  }

  it("grants CONNECT on debateai to every capability role and every migration-minted principal, unconditionally", () => {
    // Unguarded: these roles predate the auth DB batch step, so a missing one must stop the file, not be skipped.
    const sql = read("deploy/postgres/hardening.sql");
    const grantees = connectGrantees(unguardedSql(sql));
    expect(expected).toContain("debateai_support");
    expect(expected).toContain("debateai_support_config_operator");
    expect(expected.filter((role) => !grantees.has(role) && !minted(role))).toEqual([]);
    // A role a later migration creates (row-level security's marker of 0126, the data export's worker of 0115) is
    // granted only behind its existence check; the census refuses its grant unguarded or missing.
    expect(later.length).toBeGreaterThan(0);
    expect(connectCensus(sql)).toEqual([]);
    const statements = sqlStatements(sql);
    for (const role of later) {
      const block = [...statements.matchAll(/DO\s+\$\$[\s\S]*?\$\$;/g)].map(([text]) => text)
        .find((text) => guardedBlocks(text)[0]?.role === role)!;
      expect(block, role).toBeDefined();
      expect(connectCensus(statements.replace(block, `GRANT CONNECT ON DATABASE debateai TO ${role};`)), role).toContain(`UNGUARDED ${role}`);
      expect(connectCensus(statements.replace(block, "")), role).toContain(`MISSING ${role}`);
    }
  });

  /**
   * hardening.sql is re-run on databases that predate the auth DB batch step. Its role does not
   * exist there, and an unguarded GRANT would stop the file (ON_ERROR_STOP) before the database
   * defaults and `REVOKE CREATE ON SCHEMA public`. So that grant runs only inside a DO block whose
   * guard names exactly the role it grants to, and nothing outside such a block names the role.
   */
  it("restates CONNECT for the staff readiness writer only behind an existence check, so older databases run the whole file", () => {
    const sql = read("deploy/postgres/hardening.sql");
    expect(connectGrantees(sql).has(READINESS_WRITER)).toBe(true);
    expect(unguardedSql(sql)).not.toContain(READINESS_WRITER);
    const blocks = guardedBlocks(sql);
    // Besides the readiness writer: each capability role a migration after the auth DB batch step creates.
    expect(blocks.map(({ role }) => role)).toEqual([READINESS_WRITER, ...later]);
    for (const { role, body } of blocks) {
      expect(body.replace(/\s+/g, " ").trim()).toBe(`GRANT CONNECT ON DATABASE debateai TO ${role};`);
    }
    // The defaults and the schema lock come after it, and the file still reaches them.
    const at = sql.indexOf("DO $$");
    for (const needle of ["ALTER DATABASE debateai SET search_path = pg_catalog;", "REVOKE CREATE ON SCHEMA public FROM PUBLIC;"]) {
      expect(sql.indexOf(needle), needle).toBeGreaterThan(at);
    }
  });
});

describe("VPS baseline: Caddy edge, loopback-only compose, hardened systemd units (L7-F2, L7-F3, L7-F7)", () => {
  it("ships every edge file", () => {
    for (const file of EDGE_FILES) expect(exists(file), file).toBe(true);
  });

  it("Caddyfile: TLS edge to the UI with the edge secret, no proxy trust, no API compression", () => {
    const caddy = read("deploy/vps/Caddyfile");
    for (const needle of [
      "reverse_proxy 127.0.0.1:481",
      "header_up X-Forwarded-For {remote_host}",
      "header_up X-Forwarded-Proto https",
      // Caddy's own 0640 root:caddy copy: the UI refuses a secret file with any group bit.
      "header_up X-Debateai-Edge-Secret {file./etc/debateai/ui-edge.caddy.secret}",
      'Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"',
      "-Server",
      "protocols tls1.2 tls1.3",
      "@compressible not path /api/*",
      "encode @compressible gzip"
    ]) expect(caddy, needle).toContain(needle);
    expect(caddy).toMatch(/request_body\s*\{\s*max_size 1MB\s*\}/);
    expect(caddy).not.toContain("trusted_proxies");
    expect(caddy).not.toContain("log_credentials");
    expect(caddy).not.toMatch(/^\s*encode\s+gzip/m);
    expect(caddy).not.toMatch(/^\s*(http:\/\/|:80\b)/m);
  });

  /**
   * Side-by-side spec §6 and §10 (plan D area constants): one fixed config with both slots' websites as upstreams,
   * an active health check on the website's /readyz that carries no secret (NV-55), and a short hold while no slot is
   * ready. Caddy keeps `admin off`, so it is restarted, never reloaded (README §6). The loopback :3090 site is the
   * same front for root's switch checks; it answers on 127.0.0.1 only.
   */
  it("Caddyfile: both slots behind one health-checked front, shared by the public site and the loopback :3090", () => {
    const caddy = read("deploy/vps/Caddyfile");
    expect(caddy).toMatch(/^\s*admin off$/m);
    const snippet = /^\(debateai_slots\) \{\n([\s\S]*?)^\}$/m.exec(caddy)?.[1] ?? "";
    expect(snippet).not.toBe("");
    for (const needle of [
      "reverse_proxy 127.0.0.1:481 127.0.0.1:482 {",
      "lb_policy first", "lb_try_duration 12s", "lb_try_interval 250ms",
      "health_uri /readyz", "health_status 200", "health_interval 1s", "health_timeout 3s", "health_passes 1", "health_fails 2",
      "header_up X-Forwarded-For {remote_host}",
      "header_up X-Forwarded-Proto https",
      "header_up X-Debateai-Edge-Secret {file./etc/debateai/ui-edge.caddy.secret}"
    ]) expect(snippet, needle).toContain(needle);
    // NV-55: the health check carries no secret; server.mjs answers /readyz to any peer (slot-port-reservation.test.ts).
    expect(snippet).not.toContain("health_headers");
    // Every proxy goes through the snippet: one reverse_proxy in the whole file, imported by exactly two sites.
    expect(caddy.match(/^\s*reverse_proxy\b/gm)).toHaveLength(1);
    expect(caddy.match(/^\s*import debateai_slots$/gm)).toHaveLength(2);
    const loopback = /^:3090 \{\n([\s\S]*?)^\}$/m.exec(caddy)?.[1] ?? "";
    expect(loopback).toMatch(/^\s*bind 127\.0\.0\.1$/m);
    expect(loopback).toMatch(/^\s*import debateai_slots$/m);
    expect(loopback).toMatch(/request_body\s*\{\s*max_size 1MB\s*\}/);
    // The public site refuses /readyz itself (final fix wave W2: visitors never read a slot's readiness);
    // the health checks ask the slots directly and root asks the loopback site, which still serves it.
    const site = /^\{\$DEBATEAI_PUBLIC_HOSTNAME\} \{\n([\s\S]*?)^\}$/m.exec(caddy)?.[1] ?? "";
    expect(site).toMatch(/^\s*respond \/readyz 404$/m);
    expect(site.search(/^\s*respond \/readyz 404$/m)).toBeLessThan(site.search(/^\s*import debateai_slots$/m));
    expect(caddy.match(/^\s*respond \/readyz\b.*$/gm)).toHaveLength(1);
    expect(loopback).not.toMatch(/respond/);
  });

  /**
   * The payment marks (README §14.7): the brands' artwork may not be redistributed, so it is never in the repository
   * or a release folder. Root keeps the files in /etc/debateai/payment-marks/ and the public site serves exactly the
   * three names from there before any request reaches the website; anything else under /payment-marks/ goes on to
   * the website as before. Only the public site has the rule, never the loopback :3090.
   */
  it("Caddyfile: the payment marks come from root's folder, exactly three names, before the website", () => {
    const caddy = read("deploy/vps/Caddyfile");
    const site = /^\{\$DEBATEAI_PUBLIC_HOSTNAME\} \{\n([\s\S]*?)^\}$/m.exec(caddy)?.[1] ?? "";
    const matchers = site.match(/^\s*@paymentMarks\b.*$/gm) ?? [];
    expect(matchers).toHaveLength(1);
    const [name, kind, ...paths] = (matchers[0] ?? "").trim().split(/\s+/);
    expect([name, kind]).toEqual(["@paymentMarks", "path"]);
    expect(paths).toEqual(["/payment-marks/netopia.svg", "/payment-marks/visa.svg", "/payment-marks/mastercard.svg"]);
    const rule = /^\thandle @paymentMarks \{\n([\s\S]*?)^\t\}$/m.exec(site)?.[1] ?? "";
    expect(rule.split("\n").map((line) => line.trim()).filter((line) => line !== "")).toEqual([
      "root * /etc/debateai/payment-marks",
      "uri strip_prefix /payment-marks",
      "header Content-Type image/svg+xml",
      `header Content-Security-Policy "default-src 'none'; style-src 'unsafe-inline'; sandbox"`,
      "header X-Content-Type-Options nosniff",
      "file_server"
    ]);
    // One file_server in the whole file, never a folder listing.
    expect(caddy.match(/^\s*file_server\b.*$/gm)).toEqual(["\t\tfile_server"]);
    expect(caddy).not.toMatch(/\bbrowse\b/);
    // Written before the website's proxy and the /readyz refusal; the proxy and the imports stay as they were.
    expect(site.search(/^\s*handle @paymentMarks \{$/m)).toBeGreaterThan(-1);
    expect(site.search(/^\s*handle @paymentMarks \{$/m)).toBeLessThan(site.search(/^\s*respond \/readyz 404$/m));
    expect(site.search(/^\s*handle @paymentMarks \{$/m)).toBeLessThan(site.search(/^\s*import debateai_slots$/m));
    expect(caddy.match(/^\s*reverse_proxy\b/gm)).toHaveLength(1);
    expect(caddy.match(/^\s*import debateai_slots$/gm)).toHaveLength(2);
    const loopback = /^:3090 \{\n([\s\S]*?)^\}$/m.exec(caddy)?.[1] ?? "";
    expect(loopback).not.toBe("");
    expect(loopback).not.toContain("payment-marks");
    const snippet = /^\(debateai_slots\) \{\n([\s\S]*?)^\}$/m.exec(caddy)?.[1] ?? "";
    expect(snippet).not.toContain("payment-marks");
  });

  it("README: the payment marks folder in §3 and the check in §6", () => {
    const readme = read("deploy/vps/README.md");
    const layout = readme.slice(readme.indexOf("## 3. `/etc/debateai` layout"), readme.indexOf("### The database principals each file names"));
    expect(layout).toMatch(/^\| `\/etc\/debateai\/payment-marks\/` \| `0755` \| `root:root` \|[^\n]*`netopia\.svg`, `visa\.svg`, `mastercard\.svg`[^\n]*`0644`[^\n]*§14\.7[^\n]*never in the repository[^\n]*\|$/mu);
    const caddySection = readme.slice(readme.indexOf("## 6. Caddy"), readme.indexOf("## 7. Mail"));
    expect(caddySection).toContain("/payment-marks/visa.svg");
    expect(caddySection).toContain("(set -a && . /etc/default/caddy && curl -s -o /dev/null -w '%{http_code} %{content_type}\\n' \"https://$DEBATEAI_PUBLIC_HOSTNAME/payment-marks/visa.svg\")");
    expect(caddySection).toMatch(/^- \*\*Payment marks/mu);
  });

  it("the Caddy upstreams are exactly the two slots' website ports, and each slot's website talks to its own API", () => {
    const caddy = read("deploy/vps/Caddyfile");
    const upstreams = /reverse_proxy ((?:127\.0\.0\.1:\d+ ?)+)\{/.exec(caddy)?.[1]?.trim().split(" ") ?? [];
    expect(upstreams).toEqual(["127.0.0.1:481", "127.0.0.1:482"]);
    // The per-release overlays carry the slot (NV-55: public server A = 481 / 491, B = 482 / 492); the
    // examples show slot A and say what slot B uses.
    const ui = envKeys(read("deploy/vps/env/releases/ui.env.example"));
    const api = envKeys(read("deploy/vps/env/releases/api.env.example"));
    expect(ui.get("PORT")).toBe("481");
    expect(api.get("API_PORT")).toBe("491");
    expect(ui.get("DIALECTICAL_API_BASE")).toBe(`http://127.0.0.1:${api.get("API_PORT")}`);
    // The examples are comment-free (the overlay reader refuses comments, final fix wave S6): README §5 step 3 says
    // what slot B uses.
    expect(read("deploy/vps/README.md")).toContain("The examples show slot A; slot B uses `API_PORT=492`, `PORT=482` and\n`DIALECTICAL_API_BASE=http://127.0.0.1:492`.");
    for (const file of ["ui", "api", "runner"]) expect(read(`deploy/vps/env/releases/${file}.env.example`), file).not.toMatch(/^\s*#/mu);
  });

  it("compose.prod.yaml: hatchet-lite only, loopback published, TLS on, no insecure flags, secrets from env_file (L7-F2, L7-F3)", () => {
    const compose = read("deploy/vps/compose.prod.yaml");
    expect(composeServices(compose)).toEqual(["hatchet-lite"]);
    const ports = publishedPorts(compose);
    expect(ports.length).toBeGreaterThanOrEqual(2);
    expect(ports.filter((port) => !port.startsWith("127.0.0.1:"))).toEqual([]);
    for (const forbidden of ["SERVER_AUTH_COOKIE_INSECURE", "SERVER_GRPC_INSECURE", "Admin123", "network_mode", "vllm", "postgres:"]) {
      expect(compose, forbidden).not.toContain(forbidden);
    }
    expect(compose).not.toMatch(/ADMIN_PASSWORD:\s*\S/);
    expect(compose).not.toMatch(/DATABASE_URL:\s*\S/);
    expect(compose).toContain("env_file:");
    expect(compose).toContain("/etc/debateai/hatchet.env");
    expect(compose).toContain("SERVER_TLS_STRATEGY: tls");
    expect(compose).toContain("SERVER_TLS_CERT_FILE:");
    expect(compose).toContain("SERVER_TLS_KEY_FILE:");
    expect(compose).toContain(":/config");
    // The socket bind mount: PostgreSQL's peer check sees the container process's host uid, so the
    // comment may not claim the uid is irrelevant; it names which uids peer admits.
    expect(compose).not.toMatch(/uid is irrelevant/);
    expect(compose).toMatch(/host uid/);
    const pins = read("deploy/IMAGE-PINS.md");
    const digest = /hatchet-lite:latest@(sha256:[0-9a-f]{64})/.exec(pins)?.[1];
    expect(digest).toBeDefined();
    expect(compose).toContain(`hatchet-lite:latest@${digest}`);
  });

  /**
   * NV-57: the host's only PostgreSQL socket directory is bind-mounted into a third-party container, and every
   * DebateAI principal (the just-in-time superuser among them) looks its socket up there. Read-only, nothing in the
   * container can plant a socket in its place. Peer auth admits the host `postgres` uid as a superuser, so the
   * container can neither change to that uid (no SETUID/SETGID, no new privileges) nor start as it (any pinned `user:`
   * is numeric and 10000 or more; the owner checks the running uids, README §4 bring-up step 1).
   */
  it("NV-57: the Hatchet container sees host paths read-only, the PostgreSQL socket directory above all, and can neither start as nor become the host postgres uid", () => {
    const compose = read("deploy/vps/compose.prod.yaml");
    const volumes = serviceList(compose, "volumes");
    expect(volumes.length).toBeGreaterThanOrEqual(3);
    const bind = /^\/[^:\s]+:\/[^:\s]+:ro$/u;
    const named = /^[A-Za-z0-9][A-Za-z0-9_.-]*:\/[^:\s]+$/u;
    expect(volumes.filter((entry) => !bind.test(entry) && !named.test(entry))).toEqual([]);
    expect(volumes).toContain("/var/run/postgresql:/var/run/postgresql:ro");
    // A named volume carries no options, so a driver_opts bind cannot hide behind a name.
    const declared = topLevelVolumeLines(compose);
    expect(declared.filter((line) => !/^ {2}[A-Za-z0-9][A-Za-z0-9_.-]*:\s*$/u.test(line))).toEqual([]);
    const declaredNames = declared.map((line) => line.trim().replace(/:$/u, ""));
    for (const entry of volumes.filter((item) => named.test(item))) expect(declaredNames).toContain(entry.split(":")[0]);
    expect(serviceList(compose, "cap_drop")).toEqual(expect.arrayContaining(["SETUID", "SETGID"]));
    expect(serviceList(compose, "security_opt")).toEqual(["no-new-privileges=true"]);
    expect(compose).not.toMatch(/^\s{4}(privileged|cap_add|pid|userns_mode|ipc):/mu);
    expect(compose).not.toContain("unconfined");
    // A pinned user, if one is ever added: numeric, every number 10000 or more (outside the system range).
    for (const match of compose.matchAll(/^\s{4}user:\s*"?([^"\s]+)"?\s*$/gmu)) {
      const value = match[1] ?? "";
      expect(value).toMatch(/^[0-9]+(:[0-9]+)?$/u);
      for (const number of value.split(":")) expect(Number(number), value).toBeGreaterThanOrEqual(10000);
    }
    // The rule survives in the compose comment, whatever its wrapping.
    const composeProse = compose.split("\n").map((line) => line.replace(/^\s*#\s?/u, "")).join(" ").replace(/\s+/gu, " ");
    expect(composeProse).toContain("must never run as the host uid of the `postgres` user");
    const flat = read("deploy/vps/README.md").replace(/\s+/gu, " ");
    for (const needle of [
      "read-only: it can connect, but cannot create, rename or remove anything in that directory",
      "it must never start as that uid either",
      "So the Hatchet container must never start as that uid",
      "p=$(id -u postgres) && u=$(docker top debateai-prod-hatchet-lite-1 -eo pid,uid | awk 'NR > 1 { print $2 }') && test -n \"$u\" && ! printf '%s\\n' \"$u\" | grep -qx \"$p\" && echo 'postgres uid not used'"
    ]) expect(flat, needle).toContain(needle);
    expect(read("deploy/postgres/pg_hba.conf.template").replace(/\s+/gu, " ")).toContain("must never start as that uid");
  });

  /**
   * NV-51 (L7-F3): every Hatchet container is created by the unit's `compose up`, so the unit checks hatchet.env's
   * admin pair first (deploy/vps/hatchet-check-env.mjs, installed beside the compose file). Nothing in compose may set
   * either admin key over the checked file, and the runbook generates the pair instead of asking for an editor.
   */
  it("debateai-hatchet.service refuses a hatchet.env without its own admin pair before compose up (NV-51, L7-F3)", () => {
    const unit = configLines(read("deploy/vps/systemd/debateai-hatchet.service"));
    const pre = unit.indexOf("ExecStartPre=/usr/bin/node /etc/debateai/hatchet/check-env.mjs /etc/debateai/hatchet.env");
    expect(pre).toBeGreaterThanOrEqual(0);
    expect(pre).toBeLessThan(unit.findIndex((line) => line.startsWith("ExecStart=")));
    const lines = configLines(read("deploy/vps/compose.prod.yaml"));
    expect(lines.filter((line) => /\bADMIN_(EMAIL|PASSWORD)\b/.test(line))).toEqual([]);
    expect(lines.filter((line) => /^(env_file|extends|include)\s*:/.test(line))).toEqual(["env_file:"]);
    const at = lines.indexOf("env_file:");
    expect(lines.slice(at + 1, at + 3)).toEqual(["- /etc/debateai/hatchet.env", "environment:"]);
    const readme = read("deploy/vps/README.md");
    const compose = readme.slice(readme.indexOf("**Hatchet's compose file, once.**"), readme.indexOf("**1. The release folder.**"));
    expect(compose).toContain(
      "test ! -e /etc/debateai/hatchet/check-env.mjs && install -D -m 0644 deploy/vps/hatchet-check-env.mjs /etc/debateai/hatchet/check-env.mjs"
    );
    const bring = readme.slice(readme.indexOf("### Bring-up order"), readme.indexOf("## 5. Application units"));
    const databaseUrl = bring.indexOf("> /etc/debateai/hatchet.env)");
    expect(databaseUrl).toBeGreaterThanOrEqual(0);
    expect(bring.indexOf(
      "test -e /etc/debateai/hatchet.env && ! grep -Eq '^[[:space:]]*(export[[:space:]]+)?ADMIN_(EMAIL|PASSWORD)[[:space:]]*=' /etc/debateai/hatchet.env && printf 'ADMIN_EMAIL=debateai-hatchet-%s@localhost.invalid\\nADMIN_PASSWORD=%s\\n' \"$(openssl rand -hex 6)\" \"$(openssl rand -base64 24 | tr '+/' '-_')\" >> /etc/debateai/hatchet.env"
    )).toBeGreaterThan(databaseUrl);
    // The editor step for the pair is gone (compared with whitespace normalised, so a rewrap cannot hide it).
    expect(bring.replace(/\s+/gu, " ")).not.toContain("`ADMIN_PASSWORD`, `SERVER_ENCRYPTION_*`) are Hatchet's own: add them with an");
  });

  /**
   * NV-56: on engines where Docker does not filter by input interface, another host on the same network reaches a
   * 127.0.0.1 publish (Docker's DNAT runs before routing) or the container's own bridge address. The raw table drops
   * both before Docker sees them: rule L for 127.0.0.0/8, rule P for TCP to every port compose publishes, whatever the
   * destination. Docker requires the guard, and the Hatchet unit checks both rules before it creates the container.
   */
  it("NV-56: off-host packets for 127.0.0.0/8 and for Hatchet's published ports are dropped before Docker, and Hatchet does not start without both drops", () => {
    const published = publishedPorts(read("deploy/vps/compose.prod.yaml")).flatMap((port) => port.split(":").slice(1));
    const ports = [...new Set(published)].map(Number).sort((a, b) => a - b).join(",");
    expect(ports).toBe("7077,8888");
    const LOOPBACK_RULE = "! -i lo -d 127.0.0.0/8 -m comment --comment debateai-loopback-guard -j DROP";
    const PORTS_RULE = `! -i lo -p tcp -m multiport --dports ${ports} -m comment --comment debateai-hatchet-ports-guard -j DROP`;
    const ensure = (rule: string): string =>
      `/bin/sh -c '/usr/sbin/iptables -w -t raw -C PREROUTING ${rule} 2>/dev/null || /usr/sbin/iptables -w -t raw -I PREROUTING 1 ${rule}'`;
    const sections = (text: string): Map<string, string[]> => {
      const map = new Map<string, string[]>();
      let current = "";
      for (const line of configLines(text)) {
        const header = /^\[([A-Za-z]+)\]$/u.exec(line)?.[1];
        if (header !== undefined) { current = header; map.set(current, []); continue; }
        map.get(current)?.push(line);
      }
      return map;
    };
    expect(exists("deploy/vps/systemd/debateai-ingress-guard.service")).toBe(true);
    const guard = sections(read("deploy/vps/systemd/debateai-ingress-guard.service"));
    const unitSection = guard.get("Unit") ?? [];
    expect(unitSection).toContain("Before=docker.service");
    expect(unitSection.filter((line) => line.startsWith("After=") && line.includes("nftables.service") && line.includes("ufw.service"))).toHaveLength(1);
    const serviceSection = guard.get("Service") ?? [];
    expect(serviceSection).toContain("Type=oneshot");
    expect(serviceSection).toContain("RemainAfterExit=true");
    expect(serviceSection.filter((line) => line.startsWith("ExecStart="))).toEqual([`ExecStart=${ensure(LOOPBACK_RULE)}`, `ExecStart=${ensure(PORTS_RULE)}`]);
    expect(serviceSection.filter((line) => /^(User|ExecStop|ExecStopPost)=/u.test(line))).toEqual([]);
    const installSection = guard.get("Install") ?? [];
    expect(installSection).toContain("WantedBy=multi-user.target");
    expect(installSection).toContain("RequiredBy=docker.service");
    const hatchetText = read("deploy/vps/systemd/debateai-hatchet.service");
    expect(hatchetText).toMatch(/^Requires=.*\bdebateai-ingress-guard\.service\b/mu);
    expect(hatchetText).toMatch(/^After=.*\bdebateai-ingress-guard\.service\b/mu);
    const hatchet = configLines(hatchetText);
    const start = hatchet.findIndex((line) => line.startsWith("ExecStart="));
    for (const rule of [LOOPBACK_RULE, PORTS_RULE]) {
      const check = hatchet.indexOf(`ExecStartPre=/usr/sbin/iptables -w -t raw -C PREROUTING ${rule}`);
      expect(check, rule).toBeGreaterThanOrEqual(0);
      expect(check, rule).toBeLessThan(start);
    }
    const readme = read("deploy/vps/README.md");
    const enable = /systemctl enable --now ([^\n\\]*(?:\\\n[^\n\\]*)*)/u.exec(readme)?.[1] ?? "";
    expect(enable).toContain("debateai-ingress-guard.service");
    const slice = (from: string, to: string): string => {
      const at = readme.indexOf(from);
      expect(at, from).toBeGreaterThanOrEqual(0);
      return readme.slice(at, readme.indexOf(to, at + from.length));
    };
    expect(slice("## 1. Topology", "## 2. Host preparation")).toContain("debateai-ingress-guard.service");
    const units = slice("## 5. Application units", "## 6. Caddy");
    for (const rule of [LOOPBACK_RULE, PORTS_RULE]) {
      expect(units, rule).toContain(`/usr/sbin/iptables -w -t raw -C PREROUTING ${rule} 2>/dev/null || /usr/sbin/iptables -w -t raw -I PREROUTING 1 ${rule}`);
    }
    expect(readme).not.toContain("closes that gap");
    expect(read("deploy/vps/compose.prod.yaml")).toContain("debateai-ingress-guard");
  });

  const HARDENING = [
    "NoNewPrivileges=true", "ProtectSystem=strict", "ProtectHome=true", "PrivateTmp=true",
    "ProtectProc=invisible", "ProcSubset=pid", "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6",
    "Environment=NODE_ENV=production", "TimeoutStopSec=30", "Restart=on-failure", "RestartSec=5",
    "ProtectKernelTunables=true", "ProtectKernelModules=true", "ProtectControlGroups=true",
    "RestrictSUIDSGID=true", "LockPersonality=true", "CapabilityBoundingSet=", "UMask=0077"
  ] as const;

  it.each(["api", "ui", "runner"] as const)("debateai-%s@.service: own user, hardening floor, root-read env file", (service) => {
    const unit = read(`deploy/vps/systemd/debateai-${service}@.service`);
    expect(unit).toContain(`User=debateai-${service}`);
    expect(unit).toContain(`EnvironmentFile=/etc/debateai/${service}.env`);
    for (const needle of HARDENING) expect(unit, `${service}: ${needle}`).toContain(needle);
    expect(unit).not.toContain("MemoryDenyWriteExecute=true");
    expect(unit).not.toMatch(/^User=debateai$/m);
  });

  /**
   * Side-by-side spec §10: each release runs from its own root-owned folder, never from the operator checkout, so
   * updating code can never change it under a live older runner. The base env file comes first and the release's own
   * overlay second (systemd: the later file wins), and the overlay is required (no `-`): a release without its own
   * file does not start. Root's start check runs before every start and its stop record after every API and runner
   * stop (release.mjs, side-by-side plan D16b). Only the current release's instances are enabled at boot, which
   * `systemctl enable <unit>@<label>` does through this [Install] section.
   */
  it.each(["api", "ui", "runner"] as const)("debateai-%s@.service: one instance per release, from its own folder", (service) => {
    const unit = read(`deploy/vps/systemd/debateai-${service}@.service`);
    const lines = configLines(unit);
    const envFiles = lines.filter((line) => line.startsWith("EnvironmentFile="));
    expect(envFiles).toEqual([`EnvironmentFile=/etc/debateai/${service}.env`, `EnvironmentFile=/etc/debateai/releases/%i/${service}.env`]);
    const tree = "/opt/debateai/releases/%i/dialectical-engine";
    expect(lines).toContain(service === "ui" ? `WorkingDirectory=${tree}/apps/ui` : `WorkingDirectory=${tree}`);
    const execs = lines.filter((line) => /^(Exec[A-Za-z]*|WorkingDirectory)=/.test(line));
    // Nothing the service runs comes from the operator checkout except root's own release.mjs.
    expect(execs.filter((line) => line.includes("/opt/debateai/dialectical-engine/") && !line.includes("/opt/debateai/dialectical-engine/deploy/vps/release.mjs "))).toEqual([]);
    expect(unit).not.toContain("%I");
    // Root's hooks get PATH only; loader and libc start-up variables are unset by UnsetEnvironment= and the base env file
    // is root's (NV-52).
    const root = "+/usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /usr/bin/node /opt/debateai/dialectical-engine/deploy/vps/release.mjs";
    expect(lines.filter((line) => /^Exec[A-Za-z]*=\+/.test(line) && !line.includes(`=${root} `))).toEqual([]);
    expect(lines).toContain(`ExecStartPre=${root} may-start --service ${service} --label %i`);
    const stopPost = `ExecStopPost=${root} stopped --service ${service} --label %i`;
    if (service === "ui") expect(unit).not.toContain("ExecStopPost=");
    else expect(lines).toContain(stopPost);
    expect(lines).toContain("Restart=on-failure");
    // A refused start (ExecStartPre=) does not retry every 5 s for ever: the start limit ends it.
    expect(unit).toMatch(/^\[Unit\][\s\S]*^StartLimitIntervalSec=600$[\s\S]*^\[Service\]/m);
    expect(unit).toMatch(/^\[Unit\][\s\S]*^StartLimitBurst=20$[\s\S]*^\[Service\]/m);
    // Once the limit is hit systemd refuses even a start by hand until the interval passes: the runbook clears it first.
    expect(read("deploy/vps/README.md")).toContain("`systemctl reset-failed debateai-<service>@<label>`, then `systemctl start debateai-<service>@<label>`");
    expect(unit).toMatch(/^\[Install\]\nWantedBy=multi-user\.target$/m);
  });

  /**
   * NV-52: a root (`+`) hook runs with the environment systemd builds for the unit, and ld.so and libc act on some of
   * it for /usr/bin/env itself, before `env -i` runs. So every unit with such a hook unsets those variables, and the
   * base env file it reads is root's, installed and migrated as a new root-owned file (never chowned in place).
   */
  it("NV-52: every unit with a root (+) hook unsets the loader and start-up variables, and its base env file is root's", () => {
    const LOADER_VARIABLES = ["LD_PRELOAD", "LD_LIBRARY_PATH", "LD_AUDIT", "LD_DEBUG_OUTPUT", "LD_PROFILE", "LD_PROFILE_OUTPUT", "LD_TRACE_LOADED_OBJECTS", "GLIBC_TUNABLES", "GCONV_PATH", "LOCPATH", "NODE_OPTIONS", "NODE_PATH"];
    const rooted = readdirSync(resolve(engineRoot, "deploy/vps/systemd")).filter((name) => name.endsWith(".service"))
      .filter((name) => configLines(read(`deploy/vps/systemd/${name}`)).some((line) => /^Exec[A-Za-z]*=[-@:!]*\+/.test(line)));
    for (const name of ["debateai-api@.service", "debateai-runner@.service", "debateai-ui@.service"]) expect(rooted).toContain(name);
    for (const name of rooted) {
      const unit = read(`deploy/vps/systemd/${name}`);
      const serviceSection = unit.slice(unit.indexOf("\n[Service]\n"), unit.indexOf("\n[Install]\n"));
      const unset = configLines(serviceSection).filter((line) => line.startsWith("UnsetEnvironment="));
      expect(unset, name).toHaveLength(1);
      const names = new Set((unset[0] ?? "").slice("UnsetEnvironment=".length).split(/\s+/u));
      expect(LOADER_VARIABLES.filter((variable) => !names.has(variable)), name).toEqual([]);
    }
    const readme = read("deploy/vps/README.md");
    const from = readme.indexOf("## 3. `/etc/debateai` layout");
    expect(from).toBeGreaterThanOrEqual(0);
    const layout = readme.slice(from, readme.indexOf("### The database principals each file names", from));
    for (const service of ["api", "ui", "runner"]) {
      expect(layout, service).toMatch(new RegExp(`^\\| \`/etc/debateai/${service}\\.env\` \\| \`0640\` \\| \`root:debateai-${service}\` \\| `, "mu"));
      expect(read(`deploy/vps/env/${service}.env.example`).split("\n")[0])
        .toBe(`# deploy/vps/env/${service}.env.example -> /etc/debateai/${service}.env (0640 root:debateai-${service})`);
    }
    expect(layout).not.toMatch(/^\| `\/etc\/debateai\/(api|ui|runner)\.env` \| `0600` /mu);
    // Installed once by root, and an older host's files replaced by new root-owned copies, then checked.
    expect(layout).toContain(
      "for service in api ui runner; do test -e \"/etc/debateai/$service.env\" || install -m 0640 -o root -g \"debateai-$service\" \"deploy/vps/env/$service.env.example\" \"/etc/debateai/$service.env\"; done"
    );
    expect(layout).toContain(
      "for service in api ui runner; do install -m 0640 -o root -g \"debateai-$service\" \"/etc/debateai/$service.env\" \"/etc/debateai/.$service.env.nv52\" && mv -f \"/etc/debateai/.$service.env.nv52\" \"/etc/debateai/$service.env\"; done && stat -c '%a %U:%G %n' /etc/debateai/api.env /etc/debateai/ui.env /etc/debateai/runner.env && test \"$(stat -c '%U:%a' /etc/debateai/api.env /etc/debateai/ui.env /etc/debateai/runner.env | sort -u)\" = root:640 && ! grep -nE '^[[:space:]]*(export[[:space:]]+)?(LD_[A-Z_]+|GLIBC_TUNABLES|GCONV_PATH|LOCPATH|NODE_OPTIONS|NODE_PATH)[[:space:]]*=' /etc/debateai/api.env /etc/debateai/ui.env /etc/debateai/runner.env"
    );
    // A chown in place would leave a write handle the service user already holds working.
    expect(layout).not.toContain("chown \"root:debateai-$service\"");
  });

  /**
   * Side-by-side plan D (area constants) and D16b: two releases run at once during a drain, so each instance has its
   * own memory ceiling, the preview's values: runner 3G (deploy/preview-auth-dev/v1/debateai-preview-runner@.service),
   * API 2G and website 1G (deploy/preview-lifecycle/v1/systemd/debateai-preview-<service>@.service.d/50-lifecycle.conf).
   */
  it.each([["api", "2G"], ["ui", "1G"], ["runner", "3G"]] as const)("debateai-%s@.service: its own memory ceiling, the preview's %s", (service, size) => {
    const unit = read(`deploy/vps/systemd/debateai-${service}@.service`);
    const serviceSection = unit.slice(unit.indexOf("\n[Service]\n"), unit.indexOf("\n[Install]\n"));
    expect(configLines(unit).filter((line) => line.startsWith("MemoryMax="))).toEqual([`MemoryMax=${size}`]);
    expect(configLines(serviceSection)).toContain(`MemoryMax=${size}`);
    const preview = service === "runner"
      ? read("deploy/preview-auth-dev/v1/debateai-preview-runner@.service")
      : read(`deploy/preview-lifecycle/v1/systemd/debateai-preview-${service}@.service.d/50-lifecycle.conf`);
    expect(configLines(preview).filter((line) => line.startsWith("MemoryMax="))).toEqual([`MemoryMax=${size}`]);
  });

  it("the website of a slot is bound to its own release's API and takes its port from the release overlay", () => {
    const ui = read("deploy/vps/systemd/debateai-ui@.service");
    expect(ui).toMatch(/^BindsTo=debateai-api@%i\.service$/m);
    expect(ui).toMatch(/^After=.*\bdebateai-api@%i\.service\b/m);
    expect(ui).not.toMatch(/^Requires=/m);
    expect(ui).not.toMatch(/^Environment=PORT=/m);
    expect(envKeys(read("deploy/vps/env/releases/ui.env.example")).has("PORT")).toBe(true);
    // A crash restart of the API must not pass through inactive, or BindsTo= would stop the website for good.
    expect(read("deploy/vps/systemd/debateai-api@.service")).toMatch(/^RestartMode=direct$/m);
  });

  /**
   * Side-by-side spec §4: root's backstop asks a draining release to retire 7.5 hours after the switch and checks 25
   * minutes after the request. The timers name NO time (the switch and the request write each instance's 50-at.conf
   * drop-in), so nothing fires by accident; Persistent= keeps an armed time across a reboot.
   */
  it("the backstop request and the 25-minute check are root timers per release, with no time of their own", () => {
    for (const [name, command] of [["runner-retire", "retire-request"], ["runner-retire-check", "retire-check"]] as const) {
      const timer = read(`deploy/vps/systemd/debateai-${name}@.timer`);
      expect(timer).toMatch(new RegExp(`^Unit=debateai-${name}@%i\\.service$`, "m"));
      expect(timer).toMatch(/^Persistent=true$/m);
      expect(timer).not.toMatch(/^On[A-Za-z]+=/m);
      expect(timer).toMatch(/^\[Install\]\nWantedBy=timers\.target$/m);
      const service = read(`deploy/vps/systemd/debateai-${name}@.service`);
      expect(service).toMatch(/^Type=oneshot$/m);
      expect(service).toMatch(new RegExp(`^ExecStart=/usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /usr/bin/node /opt/debateai/dialectical-engine/deploy/vps/release\\.mjs ${command} --label %i$`, "m"));
      expect(service).not.toMatch(/^User=/m);
    }
    expect(read("deploy/vps/systemd/debateai-runner-retire-check@.timer")).toMatch(/^RemainAfterElapse=false$/m);
  });

  /**
   * Task 14: the observation agent's unit. Same hardening floor as the three application units,
   * its own OS user, no custody group, no writable path but its state directory — and it is NOT
   * switched on by the runbook's enable line, because the agent has never run on Linux (§12).
   */
  it("debateai-observation-agent.service: own user, hardening floor, no custody, not enabled by §5", () => {
    const unit = read("deploy/vps/systemd/debateai-observation-agent.service");
    expect(unit).toContain("User=debateai-observer");
    expect(unit).toContain("EnvironmentFile=/etc/debateai/observation-agent.env");
    for (const needle of HARDENING) expect(unit, `observation-agent: ${needle}`).toContain(needle);
    expect(unit).not.toContain("MemoryDenyWriteExecute=true");
    expect(unit).not.toMatch(/^ReadWritePaths=/m);
    expect(unit).not.toContain("debateai-custody");
    expect(unit).toContain("StateDirectory=debateai-observation-agent");
    expect(unit).toContain("ExecStart=/usr/bin/pnpm --dir /opt/debateai/dialectical-engine exec tsx apps/observation-agent/src/main.ts");
    expect(unit).toMatch(/^After=.*\bpostgresql\.service\b/m);
    const readme = read("deploy/vps/README.md");
    const enable = /systemctl enable --now ([^\n\\]*(?:\\\n[^\n\\]*)*)/u.exec(readme)?.[1] ?? "";
    expect(enable).toContain("debateai-api");
    expect(enable).not.toContain("debateai-observation-agent");
  });

  it("ReadWritePaths are exactly the custody trees each service writes (L2 out-of-scope, C3 amendment)", () => {
    const api = read("deploy/vps/systemd/debateai-api@.service");
    // B3a: the optional billing notice spool, "-"-prefixed so the unit starts while that folder does not exist.
    expect(api).toMatch(/^ReadWritePaths=\/var\/lib\/debateai\/api\/user-deks \/var\/lib\/debateai\/api\/publication-keys \/var\/lib\/debateai\/api\/audit-keys -\/var\/lib\/debateai\/api\/restore-fence \/var\/lib\/debateai\/data-exports -\/var\/lib\/debateai\/api\/billing-notice-spool$/m);
    expect(api).toContain("ExecStart=/usr/bin/pnpm --dir /opt/debateai/releases/%i/dialectical-engine exec tsx apps/api/src/main.ts");
    const runner = read("deploy/vps/systemd/debateai-runner@.service");
    expect(runner).not.toMatch(/^ReadWritePaths=/m);
    expect(runner).toMatch(/^ReadOnlyPaths=\/var\/lib\/debateai\/api\/user-deks$/m);
    expect(runner).toContain("ExecStart=/usr/bin/pnpm --dir /opt/debateai/releases/%i/dialectical-engine exec tsx apps/runner/src/main.ts");
    const ui = read("deploy/vps/systemd/debateai-ui@.service");
    expect(ui).not.toMatch(/^ReadWritePaths=/m);
    expect(ui).toContain("Environment=DIALECTICAL_UI_TRUSTED_PROXIES=127.0.0.1,::1");
    expect(ui).toContain("Environment=DIALECTICAL_UI_EDGE_SECRET_PATH=/etc/debateai/ui-edge.secret");
    // NV-03: the UI-to-API proof the website sends with every forwarded address.
    expect(ui).toContain("Environment=DIALECTICAL_UI_API_PROOF_PATH=/etc/debateai/ui-api-proof.secret");
    expect(ui).toContain("Environment=DIALECTICAL_UI_HOST=127.0.0.1");
    // The slot's port comes from the release's own overlay (side-by-side spec §6), never from the template.
    expect(ui).not.toMatch(/^Environment=PORT=/m);
    expect(ui).toContain("ExecStart=/usr/bin/node /opt/debateai/releases/%i/dialectical-engine/apps/ui/server.mjs");
    for (const unit of [api, runner]) expect(unit).toContain("Environment=NODE_EXTRA_CA_CERTS=/etc/debateai/hatchet-tls/ca.crt");
  });

  it("boot order: hatchet after postgres, api after both, ui after its own api", () => {
    const hatchet = read("deploy/vps/systemd/debateai-hatchet.service");
    expect(hatchet).toMatch(/^After=.*\bpostgresql\.service\b.*\bdocker\.service\b/m);
    expect(hatchet).toContain("/etc/debateai/hatchet/compose.prod.yaml");
    for (const service of ["api", "runner"]) {
      const unit = read(`deploy/vps/systemd/debateai-${service}@.service`);
      expect(unit).toMatch(/^After=.*\bpostgresql\.service\b.*\bdebateai-hatchet\.service\b/m);
      // Side-by-side spec §4: a Hatchet restart must not stop a draining runner mid-call, so Hatchet is wanted,
      // never required.
      expect(unit).toMatch(/^Wants=.*\bdebateai-hatchet\.service\b/m);
      expect(unit).not.toMatch(/^(Requires|BindsTo|PartOf)=.*\bdebateai-hatchet\b/m);
    }
    expect(read("deploy/vps/systemd/debateai-ui@.service")).toMatch(/^After=.*\bdebateai-api@%i\.service\b/m);
  });
});

describe("VPS baseline: encrypted DB + custody backups with separate escrow, restore drill (L2-F3, L5-F8)", () => {
  it("ships every backup file", () => {
    for (const file of BACKUP_FILES) expect(exists(file), file).toBe(true);
  });

  it("backup.sh: root over the socket as postgres, DB first then custody, two distinct age recipients, receipt", () => {
    const script = read("deploy/vps/backup.sh");
    expect(script.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    for (const needle of [
      "set -euo pipefail", "umask 077",
      "sudo -u postgres pg_dumpall --globals-only",
      "sudo -u postgres pg_dump --format=custom",
      "USER_DEK_STORE_PATH", "PUBLICATION_KEY_STORE_PATH", "AUDIT_KEY_STORE_PATH",
      "KEK_PATH", "CORPUS_KEK_PATH", "BLIND_INDEX_KEY_PATH", "AUDIT_SOURCE_IP_SALT_PATH",
      "sha256sum", "rclone copy", "BACKUP_OK", "KEEP_DAILY=14", "KEEP_WEEKLY=8"
    ]) expect(script, needle).toContain(needle);
    const recipients = [...script.matchAll(/age -r "\$\{?([A-Z_]+)\}?"/g)].map((match) => match[1]);
    expect(new Set(recipients)).toEqual(new Set(["BACKUP_DATA_RECIPIENT", "BACKUP_ESCROW_RECIPIENT"]));
    expect(script.indexOf("pg_dump --format=custom")).toBeLessThan(script.indexOf("custody.tar"));
    expect(script).toMatch(/printf 'BACKUP_OK %s %s %s\\n'/);
    expect(script).not.toMatch(/age -r "\$\{?BACKUP_DATA_RECIPIENT\}?"[^\n]*(kek|secrets)/);
    // Security review 2026-10-04: no destination (or two) is refused before any work, and the
    // receipt comes only after the off-host copy has been looked up (tests/unit/backup-script.test.ts
    // runs the script; these pins keep the order visible in the file).
    expect(script).not.toContain("BACKUP_WARNING");
    const refusedNone = script.indexOf("BACKUP_REFUSED no off-host destination");
    expect(refusedNone).toBeGreaterThan(0);
    expect(refusedNone).toBeLessThan(script.indexOf("sudo -u postgres pg_dumpall"));
    expect(script.indexOf("BACKUP_REFUSED both BACKUP_RCLONE_REMOTE and BACKUP_SCP_TARGET")).toBeGreaterThan(0);
    const receipt = script.indexOf("printf 'BACKUP_OK");
    for (const verify of ["rclone check", "cmp -s"]) {
      expect(script.indexOf(verify), verify).toBeGreaterThan(0);
      expect(script.indexOf(verify), verify).toBeLessThan(receipt);
    }
  });

  /**
   * DL2-F5. The support session and case keys live in Postgres, wrapped by the support KEK, so
   * the nightly dump carries them — and without the support KEK in escrow a restore from that
   * dump can never open a single support conversation. It is the fifth escrowed secret, beside
   * the four the C3 baseline named, and the drill proves it came back.
   */
  it("backup.sh escrows the support KEK as the fifth secret, and the drill proves it came back (DL2-F5)", () => {
    const script = read("deploy/vps/backup.sh");
    expect(script).toContain(': "${SUPPORT_KEK_PATH:?}"');
    // Paid plans L1 (ruling Q-12): the records key is the sixth escrowed secret.
    expect(script).toContain(': "${RECORDS_KEY_PATH:?}"');
    const escrow = script.slice(script.indexOf('tar -cf "$WORK/keys.tar"'), script.indexOf("KEY_DIGEST="));
    for (const key of ["KEK_PATH", "CORPUS_KEK_PATH", "BLIND_INDEX_KEY_PATH", "AUDIT_SOURCE_IP_SALT_PATH", "SUPPORT_KEK_PATH", "RECORDS_KEY_PATH"]) {
      expect(escrow, key).toContain(`"$(basename "$${key}")"`);
    }
    // The support KEK never rides in the data envelope with the dump it unlocks.
    const dataEnvelope = script.slice(script.indexOf("# --- 3. the custody tree"), script.indexOf("# --- 5."));
    expect(dataEnvelope).not.toContain("SUPPORT_KEK_PATH");
    // The records key never rides with the dump it unlocks either.
    expect(dataEnvelope).not.toContain("RECORDS_KEY_PATH");
    const conf = envKeys(read("deploy/vps/backup.conf.example"));
    expect(conf.get("SUPPORT_KEK_PATH")).toBe("/etc/debateai/api/support-kek.bin");
    expect(envKeys(read("deploy/vps/env/api.env.example")).get("SUPPORT_KEK_PATH")).toBe(conf.get("SUPPORT_KEK_PATH"));
    expect(conf.get("RECORDS_KEY_PATH")).toBe("/etc/debateai/api/records-key.bin");
    expect(envKeys(read("deploy/vps/env/api.env.example")).get("RECORDS_KEY_PATH")).toBe(conf.get("RECORDS_KEY_PATH"));
    const drill = read("deploy/vps/restore-drill.sh");
    expect(drill).toContain(': "${SUPPORT_KEK_PATH:?}"');
    expect(drill).toContain("RESTORE_DRILL_REFUSED no restored support KEK");
    expect(drill.indexOf("RESTORE_DRILL_REFUSED no restored support KEK"))
      .toBeLessThan(drill.indexOf("RESTORE_DRILL_OK"));
    expect(drill).toContain("RESTORE_DRILL_REFUSED no restored records key");
    expect(drill.indexOf("RESTORE_DRILL_REFUSED no restored records key"))
      .toBeLessThan(drill.indexOf("RESTORE_DRILL_OK"));
    for (const needle of [
      "the six raw 32-byte secrets",
      "RESTORE_DRILL_RECORDS_KEY bytes=32",
      "Owner confirmation — the records key in escrow (paid plans ruling Q-12)"
    ]) expect(read("deploy/vps/README.md"), needle).toContain(needle);
  });

  it("restore-drill.sh: scratch DB + scratch custody, core.run count, chain SQL, sample decrypt, RESTORE_DRILL_OK, cleanup", () => {
    const script = read("deploy/vps/restore-drill.sh");
    expect(script.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    for (const needle of [
      "set -euo pipefail", "umask 077", "debateai_drill", "pg_restore",
      "SELECT count(*) FROM core.run", "audit_crypto_internal.digest", "identity.audit_canonical_jsonb",
      "drill-decrypt-sample.ts", "RESTORE_DRILL_OK", "DROP DATABASE IF EXISTS debateai_drill"
    ]) expect(script, needle).toContain(needle);
    expect(script).not.toContain("core.runs");
    expect(script.indexOf("RESTORE_DRILL_OK")).toBeGreaterThan(script.indexOf("drill-decrypt-sample.ts"));
    // V-19: tar restores the live tree's own modes and group, so a host running
    // the custody group hands the drill 2750/0640 material owned by a group the
    // postgres user is not in. The drill normalises the WHOLE tree, not just its
    // top directories, and proves the backup opens under the strictest contract.
    expect(script).toMatch(/find "\$WORK\/custody" "\$WORK\/keys" -type d -exec chmod 0700 \{\} \+/);
    expect(script).toMatch(/find "\$WORK\/custody" "\$WORK\/keys" -type f -exec chmod 0600 \{\} \+/);
  });

  /**
   * Task 39f, owner answer S8 A (5 Nov 2026): the keys of questions not started yet (the user-DEK store's own
   * saved-questions/ folder) stay out of every backup that copies the custody tree, so a question deleted or started
   * after a backup can never be read from it (tests/unit/backup-script.test.ts runs the script on a real tree). The
   * drill reads no question key and stays as it was.
   */
  it("backup.sh and §9 leave the keys of questions not started yet out of the custody tree (S8 A)", () => {
    const script = read("deploy/vps/backup.sh");
    const custody = script.split("\n").filter((line) => /^tar -[cr]f "\$WORK\/custody\.tar"/u.test(line));
    expect(custody).toHaveLength(3);
    // Only the user-DEK store's own tar leaves the folder out; the publication and audit stores keep theirs.
    expect(custody[0]).toBe('tar -cf "$WORK/custody.tar" --exclude="$dek_name/saved-questions" -C "$(dirname "$USER_DEK_STORE_PATH")" "$dek_name"');
    expect(custody.slice(1).filter((line) => line.includes("--exclude"))).toEqual([]);
    expect(script.slice(0, script.indexOf("set -euo pipefail"))).toContain("saved-questions/");
    const readme = read("deploy/vps/README.md");
    const section = readme.slice(readme.indexOf("## 9. Backups and the restore drill"), readme.indexOf("## 10. What is deliberately absent"));
    const dataRecipient = section.slice(section.indexOf("1. **Data recipient**"), section.indexOf("2. **Escrow recipient**"));
    expect(dataRecipient).toContain("`saved-questions/`");
    expect(dataRecipient).toContain("S8 A");
    expect(section.slice(section.indexOf("### Restore drill")).replace(/\s+/gu, " ")).toContain("brings back no question not started yet");
    expect(read("deploy/vps/restore-drill.sh")).not.toContain("saved-questions");
  });

  it("drill-decrypt-sample.ts proves one run row decrypts with the restored keys and never prints plaintext", () => {
    const script = read("deploy/vps/drill-decrypt-sample.ts");
    for (const needle of ["@debateai/crypto", "ContentCipher", "FileRunContentKeyStore", "FileUserDekStore", "loadKek", "RESTORE_DRILL_DECRYPT_OK", "content_encryption_version = 1"]) {
      expect(script, needle).toContain(needle);
    }
    expect(script).not.toContain("questionLine");
  });

  it("backup timer runs the script as root daily", () => {
    expect(read("deploy/vps/systemd/debateai-backup.service")).toContain("ExecStart=/opt/debateai/dialectical-engine/deploy/vps/backup.sh");
    const timer = read("deploy/vps/systemd/debateai-backup.timer");
    expect(timer).toMatch(/^OnCalendar=/m);
    expect(timer).toContain("Persistent=true");
  });
});

describe("VPS baseline: runbook and environment templates", () => {
  it("ships the README and env templates", () => {
    for (const file of RUNBOOK_FILES) expect(exists(file), file).toBe(true);
  });

  it("README covers topology, firewall, custody contract, provisioning, backups, drill, absences", () => {
    const readme = read("deploy/vps/README.md");
    for (const needle of [
      "127.0.0.1:481", "127.0.0.1:491", "ufw default deny incoming", "ufw allow 22,80,443/tcp",
      "unattended-upgrades", "/etc/debateai", "head -c 32 /dev/urandom", "0600", "0700",
      "pnpm db:provision-principals", "log_statement", "sslmode=verify-full", "CONTENT_ENCRYPTION_ENABLED=true",
      "NODE_EXTRA_CA_CERTS", "X-Debateai-Edge-Secret", "backup.sh", "restore-drill.sh", "quarterly",
      "SystemMaxUse", "Phase 2", "no compiled artefact", "dev:auth:up", "DEBATEAI_DEV_", "postgresql.service",
      "hatchet.env", "escrow"
    ]) expect(readme, needle).toContain(needle);
  });

  /**
   * V-9, ruled 2026-09-22. The kit used to say the production maker path was
   * undefined and that the relays were dev-only code. Both halves are superseded:
   * the relays are the LOCAL deployment, a supported product path, and this host
   * is the hosted one, which refuses them in code.
   */
  it("README rules the provider path and no longer calls the relays dev-only", () => {
    const readme = read("deploy/vps/README.md");
    expect(readme).not.toMatch(/relays[^.]*are dev-only code/u);
    expect(readme).not.toContain("The production maker path is not defined here");
    for (const needle of [
      "DEBATEAI_DEPLOYMENT_MODE=hosted",
      "DEPLOYMENT_MODE_UNRESOLVED",
      "PROVIDER_TARGET_LOOPBACK_REFUSED",
      "PROVIDER_INLINE_CREDENTIAL_REFUSED",
      "COST_ENVELOPES_NOT_SEALED",
      "authorization_file",
      "/etc/debateai/runner/providers",
      "/etc/debateai/api/providers",
      "systemd-ask-password",
      "PROVIDER_VENDOR_NOT_VETTED",
      "buildConfiguredProviderSetDeploymentRow",
      "superseded, never edited"
    ]) expect(readme, needle).toContain(needle);
    // The vetting step V approved, named as the first step of the procedure.
    expect(readme).toMatch(/data-use and retention terms/u);
    expect(readme).toMatch(/privacy notice/u);
  });

  /**
   * Constraint 10: a fenced block in a document the owner may read holds only
   * commands that are safe to paste as-is. §11 is new prose, so its blocks are
   * checked here rather than trusted.
   */
  it("README §11's shell blocks carry no angle-bracket placeholder", () => {
    const readme = read("deploy/vps/README.md");
    const section = readme.slice(readme.indexOf("## 11. Providers and vendors"));
    expect(section).not.toBe("");
    for (const block of section.matchAll(/```sh\n([\s\S]*?)```/gu)) {
      expect(block[1], block[1]).not.toMatch(/<[a-z-]+>/u);
    }
  });

  it("api.env.example names every production key with socket URLs, distinct principals and no dev tooling", () => {
    const env = envKeys(read("deploy/vps/env/api.env.example"));
    for (const key of [
      "NODE_ENV", "KEK_PATH", "BLIND_INDEX_KEY_PATH", "AUDIT_KEY_STORE_PATH", "AUDIT_SOURCE_IP_SALT_PATH",
      "USER_DEK_STORE_PATH", "CONTENT_ENCRYPTION_ENABLED", "CONTENT_PROVISION_DATABASE_URL", "PUBLICATION_ENABLED",
      "CORPUS_KEK_PATH", "PUBLICATION_KEY_STORE_PATH", "RESTORE_FENCE_PATH", "AUTHORIZATION_DATABASE_URL", "PUBLICATION_CLEANUP_DATABASE_URL",
      "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "ACCOUNT_ERASURE_GRACE_MS", "MAIL_SENDMAIL_PATH", "MAIL_FROM", "PUBLIC_APP_URL",
      "DATABASE_URL", "API_HOST", "API_PORT", "STRANGER_SAMPLE_RATE", "REGISTER_VERSION", "BATTERY_VERSION",
      "SETTLEMENT_WATCH_HANDLE", "PROVIDER_DISCOVERY_TARGETS_JSON", "HATCHET_CLIENT_TOKEN", "HATCHET_HOST_PORT",
      "HATCHET_API_URL", "HATCHET_TENANT_ID", "HATCHET_WORKFLOW_NAME", "HATCHET_TLS_STRATEGY",
      "DEBATEAI_DEPLOYMENT_MODE",
      // E-I2: both are REQUIRED by apiEnvironmentShape and by the rotation's
      // own shape, and both were absent — an api.env built from this example
      // refused at boot with KEK_UNRESOLVED, and the runbook's rotation command
      // (which loads this same file) refused before touching a record.
      "SUPPORT_KEK_PATH", "SUPPORT_DATABASE_URL",
      // Paid plans L1: required in every mode (apiEnvironmentShape).
      "RECORDS_KEY_PATH",
      // NV-03: required by the hosted API at its composition root (UI_API_PROOF_REQUIRED).
      "UI_API_PROOF_PATH"
    ]) expect(env.has(key), key).toBe(true);
    expect(env.get("NODE_ENV")).toBe("production");
    // V-9(c): both services answer the same question with the same word, or the
    // API would admit a relay target the runner refuses.
    expect(env.get("DEBATEAI_DEPLOYMENT_MODE")).toBe("hosted");
    expect(envKeys(read("deploy/vps/env/runner.env.example")).get("DEBATEAI_DEPLOYMENT_MODE"))
      .toBe("hosted");
    expect(env.get("API_HOST")).toBe("127.0.0.1");
    expect(env.get("API_PORT")).toBe("491");
    expect(env.get("CONTENT_ENCRYPTION_ENABLED")).toBe("true");
    expect(env.get("HATCHET_TLS_STRATEGY")).toBe("tls");
    expect(env.get("HATCHET_HOST_PORT")).toBe("127.0.0.1:7077");
    expect(env.get("ACCOUNT_ERASURE_GRACE_MS")).toBe("604800000");
    // Nine API principals, one URL each (P3-01: api-runtime, content-provision, authorization,
    // publication-cleanup, erasure, api-support, data-export, api-system, api-authorization-system).
    // SUPPORT_DATABASE_URL was the sixth; DATA_EXPORT_DATABASE_URL the seventh; row-level security
    // (SPEC-v4 S2.5, D29) adds the two cross-account system logins as the eighth and ninth. There is
    // no tenth: MIGRATION_DATABASE_URL is the just-in-time superuser credential and the manifest
    // invariant NO_LONG_LIVED_SUPERUSER_CREDENTIAL forbids parking it in an EnvironmentFile.
    const urls = [...env.entries()].filter(([key]) => key.endsWith("DATABASE_URL"));
    expect(urls.length).toBe(9);
    expect(env.get("API_SYSTEM_DATABASE_URL")).toMatch(/^postgresql:\/\/debateai_prod_api_system:/);
    expect(env.get("API_AUTHORIZATION_SYSTEM_DATABASE_URL")).toMatch(/^postgresql:\/\/debateai_prod_api_authorization_system:/);
    expect(env.has("MIGRATION_DATABASE_URL")).toBe(false);
    const roles = urls.map(([key, url]) => {
      expect(url, key).toMatch(/^postgresql:\/\/debateai_prod_[a-z_]+:<[a-z-]+>@localhost\/debateai\?host=\/var\/run\/postgresql$/);
      return /^postgresql:\/\/([a-z_]+):/.exec(url)?.[1];
    });
    expect(new Set(roles).size).toBe(9);
    for (const [key] of env) expect(key).not.toMatch(/^DEBATEAI_DEV_|^EVALUATOR_DEV_MENU/);
  });

  it("units declare the custody group, so it does not depend on a lookup systemd may skip", () => {
    // Both units set User= AND Group= explicitly, which is exactly the case
    // where systemd does not consult the group database for the user's other
    // groups. `usermod -a -G` alone would leave the runner outside the group at
    // runtime, and every key read would refuse.
    for (const unit of ["debateai-api@", "debateai-runner@"]) {
      expect(read(`deploy/vps/systemd/${unit}.service`), unit)
        .toMatch(/^SupplementaryGroups=.*\bdebateai-custody\b/m);
    }
    // The UI touches no key material and must not be in the group.
    expect(read("deploy/vps/systemd/debateai-ui@.service")).not.toContain("debateai-custody");
  });

  it("README provisions the tree the runner must traverse, with an explicit mode", () => {
    const readme = read("deploy/vps/README.md");
    // The runner has to walk /var/lib/debateai and /var/lib/debateai/api to
    // reach the store. Today they exist only as a by-product of `install -d` on
    // the leaf, so nothing pins what they are.
    expect(readme).toMatch(
      /install -d -m 0755 -o root -g root \/var\/lib\/debateai \/var\/lib\/debateai\/api/
    );
    expect(readme).toContain("| `/var/lib/debateai/api` |");
  });

  it("README's custody check tests the group, not only the mode", () => {
    // A 2750 directory whose group is debateai-api passes a mode-only check and
    // is refused at runtime, which is the worst kind of green.
    expect(read("deploy/vps/README.md")).toMatch(/! -group debateai-custody -print/);
  });

  it("README provisions the V-19 custody group and no longer leaves the question open", () => {
    const readme = read("deploy/vps/README.md");
    for (const needle of [
      "DEBATEAI_CUSTODY_GROUP", "debateai-custody", "0750", "0640",
      // The group is created and BOTH principals that read the user-DEK store join it.
      "groupadd --system debateai-custody",
      "usermod -a -G debateai-custody debateai-api",
      "usermod -a -G debateai-custody debateai-runner"
    ]) expect(readme, needle).toContain(needle);
    // V-19 is ruled: the runbook must no longer present the two-principal custody
    // problem as an open question for the owner.
    expect(readme).not.toContain("Custody and the three service users — **OPEN, needs V**");
    // The relaxation is opt-in and bounded: the key files that only the API reads
    // stay 0600 in a 0700 directory.
    for (const needle of ["0600", "0700"]) expect(readme, needle).toContain(needle);
  });

  it("README documents the V-3 master-key rotation and its retirement rule", () => {
    const readme = read("deploy/vps/README.md");
    for (const needle of [
      "rotate-kek-cli.ts", "KEK_PREVIOUS_PATH", "CORPUS_KEK_PREVIOUS_PATH",
      "SUPPORT_KEK_PREVIOUS_PATH", "KEYS_ROTATE_KEK_OK", "KEYS_ROTATE_KEK_FAILED"
    ]) expect(readme, needle).toContain(needle);
    // The rule the whole design turns on: the old key is retired only AFTER a
    // clean verification pass, never before.
    expect(readme).toMatch(/only after .*KEYS_ROTATE_KEK_OK/i);
    // Content is never re-encrypted — an operator must not expect a content pass.
    expect(readme).toContain("never re-encrypt");
  });

  /**
   * FIX WAVE A-I4 / E-I1 / E-I3. The procedure used to describe a changeover
   * the code could not perform and a key replacement it left half-done: the
   * runner's own copy of the KEK was never refreshed, its previous path named a
   * file `debateai-runner` cannot open, and the paste-as-is block would
   * overwrite the only copy of the previous key on a second paste.
   */
  it("README's rotation procedure covers the runner's copy, both previous paths and a re-run guard", () => {
    const readme = read("deploy/vps/README.md");
    const section = readme.slice(
      readme.indexOf("### Changing a master key (V-3)"),
      readme.indexOf("## 4. PostgreSQL")
    );
    expect(section).not.toBe("");
    // The runner's own two files: the new key, and a previous key inside a
    // directory its own user owns.
    expect(section).toContain("/etc/debateai/runner/kek.bin.new");
    expect(section).toContain("KEK_PREVIOUS_PATH=/etc/debateai/runner-previous/kek.bin");
    expect(section).toContain(
      "install -d -m 0700 -o debateai-runner -g debateai-runner /etc/debateai/runner-previous"
    );
    // The re-run guard: a second paste must stop before it can overwrite the
    // only remaining copy of the previous key.
    expect(section).toContain("test ! -e /etc/debateai/api-previous/kek.bin");
    // The restart comes BEFORE the rotation command, which is the order that
    // makes the changeover work at all.
    const restart = section.indexOf("systemctl restart debateai-api@$label debateai-runner@$label");
    const rotate = section.indexOf("rotate-kek-cli.ts");
    expect(restart).toBeGreaterThan(-1);
    expect(rotate).toBeGreaterThan(restart);
    // And the confirmation step: the verified count against the store itself.
    expect(section).toContain("find /var/lib/debateai/api/user-deks/users -mindepth 1 -maxdepth 1 -type d | wc -l");
    // Every fenced block in this section is a real command, not a result or a
    // placeholder to fill in (constraint 10).
    for (const block of section.matchAll(/```sh\n([\s\S]*?)```/gu)) {
      expect(block[1], block[1]).not.toMatch(/<[a-z-]+>/u);
    }
  });

  it("api.env.example and runner.env.example both opt into the custody group (V-19)", () => {
    const api = envKeys(read("deploy/vps/env/api.env.example"));
    const runner = envKeys(read("deploy/vps/env/runner.env.example"));
    expect(api.get("DEBATEAI_CUSTODY_GROUP")).toBe("debateai-custody");
    expect(runner.get("DEBATEAI_CUSTODY_GROUP")).toBe("debateai-custody");
    const ui = envKeys(read("deploy/vps/env/ui.env.example"));
    expect(ui.has("DEBATEAI_CUSTODY_GROUP")).toBe(false);
  });

  it("runner.env.example and ui.env.example carry only what those services need", () => {
    const runner = envKeys(read("deploy/vps/env/runner.env.example"));
    // V-20: the three VLLM_* keys are gone from this file on purpose — they
    // described a primary provider this host does not have, and their
    // `<unused-on-vps>` placeholders passed the shape check and then failed the
    // drift cross-check, so the runner could not have started as the kit stood.
    for (const key of ["NODE_ENV", "KEK_PATH", "DATABASE_URL", "RUNNER_WORKER_ID", "REGISTER_VERSION", "CONTENT_ENCRYPTION_ENABLED", "USER_DEK_STORE_PATH", "HATCHET_CLIENT_TOKEN", "HATCHET_TLS_STRATEGY", "DEBATEAI_DEPLOYMENT_MODE", "PROVIDER_REF", "PROVIDER_DISCOVERY_TARGETS_JSON"]) {
      expect(runner.has(key), key).toBe(true);
    }
    for (const key of ["VLLM_BASE_URL", "VLLM_MODEL", "VLLM_MAKER", "VLLM_AUTHORIZATION"]) {
      expect(runner.has(key), key).toBe(false);
    }
    expect(runner.get("DEBATEAI_DEPLOYMENT_MODE")).toBe("hosted");
    expect(runner.get("DATABASE_URL")).toMatch(/^postgresql:\/\/debateai_prod_runner_runtime:<[a-z-]+>@localhost\/debateai\?host=\/var\/run\/postgresql$/);
    expect(runner.get("KEK_PATH")).toBe("/etc/debateai/runner/kek.bin");
    expect(runner.has("BLIND_INDEX_KEY_PATH")).toBe(false);
    const ui = envKeys(read("deploy/vps/env/ui.env.example"));
    expect(ui.get("DIALECTICAL_API_BASE")).toBe("http://127.0.0.1:491");
    expect(ui.get("NEXT_PUBLIC_API_BASE")).toBe("/api");
    for (const [key] of ui) expect(key).not.toMatch(/KEK|DATABASE_URL|HATCHET|SECRET$/);
    // The payment marks list is shown, commented out, until root has put each file in /etc/debateai/payment-marks/.
    expect(read("deploy/vps/env/ui.env.example")).toMatch(/^# PAYMENT_MARKS_AVAILABLE=netopia,visa,mastercard$/m);
    expect(ui.has("PAYMENT_MARKS_AVAILABLE")).toBe(false);
  });

  /**
   * Task 14 (DEPLOY1). The kit carried a "Known-stale sections" banner listing what a first
   * provision would trip over. Each item is pinned here as fixed, and the banner is gone.
   */
  it("README: the Task 14 refresh — banner removed, every item it listed fixed", () => {
    const readme = read("deploy/vps/README.md");
    expect(readme).not.toContain("Known-stale sections");
    const providers = readme.slice(readme.indexOf("## 11. Providers and vendors"));
    for (const code of [
      "PROVIDER_TARGET_PRICE_REQUIRED", "PROVIDER_TARGET_PRICE_ZERO",
      "PROVIDER_DISCOVERY_TARGET_PRICE_INVALID", "COST_ENVELOPE_POLICY_UNRESOLVED",
      "COST_ENVELOPE_POLICY_INVALID", "SUPPORT_ADMISSION_SCOPES_NOT_SEALED"
    ]) expect(providers, code).toMatch(new RegExp(`\\| \`${code}`, "u"));
    expect(providers).toContain('"input_price_micros_per_million":3000000');
    expect(providers).toContain('"output_price_micros_per_million":15000000');
    expect(readme).not.toMatch(/daily\s+call\s+cap\s+is\s+the\s+only\s+ceiling\s+until/u);
    expect(readme).not.toMatch(/KEK rotation\*\* is not implemented/u);
    expect(readme).toContain("pnpm keys:rotate-kek");
    const layout = readme.slice(readme.indexOf("## 3. `/etc/debateai` layout"), readme.indexOf("### The key-file contract"));
    expect(layout).toMatch(/\| `\/etc\/debateai\/api\/` \|[^\n]*`support-kek\.bin`/u);
    expect(layout).toMatch(/SUPPORT_DATABASE_URL[^\n]*debateai_prod_api_support/u);
  });

  it("NV-07: §9 'After any restore' revokes the restored sessions before any API starts and marks the restore fence; §5 points to it", () => {
    const readme = read("deploy/vps/README.md");
    /** The blank-line-delimited paragraph around the first `needle`. */
    const paragraph = (needle: string): string => {
      const at = readme.indexOf(needle);
      expect(at, needle).toBeGreaterThan(-1);
      return readme.slice(readme.lastIndexOf("\n\n", at) + 2, readme.indexOf("\n\n", at));
    };
    const heading = "\n### After any restore — before any API starts\n";
    const at = readme.indexOf(heading);
    expect(at).toBeGreaterThan(readme.indexOf("\n#### The restore rehearsal — before go-live\n"));
    expect(at).toBeLessThan(readme.indexOf("\n## 10. "));
    expect(readme.indexOf(heading, at + 1)).toBe(-1);
    const section = readme.slice(at, readme.indexOf("\n## 10. ", at));
    const open = section.indexOf("```sh\n");
    const lines = section.slice(open, section.indexOf("\n```", open + 1)).split("\n");
    const block = lines.join("\n");
    for (const needle of [
      'UPDATE identity.session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL',
      'UPDATE staff.privilege_session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL',
      "RESTORE_SESSIONS_REVOKED", "HAS=$(", "to_regclass('identity.restore_fence')",
      "install -m 0600 -o debateai-api -g debateai-api /dev/null", "RESTORE_FENCE_MARKED", "RESTORE_FENCE_CLEARED",
      "RESTORE_FENCE_NOT_DONE", "RUNNING=$(systemctl list-units --plain --no-legend --state=active", '[ -z "$RUNNING" ] ||'
    ]) expect(block, needle).toContain(needle);
    // The revocation first, then the running-instance guard, then the api.env check, then the marker.
    const first = (needle: string): number => lines.findIndex((line) => line.includes(needle));
    const order = [first("UPDATE identity.session"), first("RUNNING=$("), first('grep -qx "RESTORE_FENCE_PATH='), first("install -m 0600")];
    expect(order.every((index) => index > -1), JSON.stringify(order)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const folder = lines.find((line) => line.includes('[ -d "${F%/*}" ] ||'));
    expect(folder).toMatch(/RESTORE_FENCE_NOT_DONE[^\n]*exit 1/u);
    for (const line of lines.filter((candidate) => candidate.includes("RESTORE_FENCE_NOT_DONE"))) expect(line, line).toMatch(/exit 1/u);
    for (const needle of ["restore_fence_release_public_hold_v1", "before migration 0178", "a removed passkey", "an unlinked social sign-in"]) {
      expect(section, needle).toContain(needle);
    }
    // §5: both ways back point to it.
    expect(paragraph("**Going back.** Before the switch:")).toContain("After any restore");
    expect(paragraph("Going back: before D3's migrations")).toContain("After any restore");
    // §5: the upgrade note for a host installed before NV-07, in §14.5's order (sliced, since §2 and others repeat lines).
    const upgrade = paragraph("Like the ingress guard's note above, for the restore fence:");
    const steps = [
      "install -d -m 0700 -o debateai-api -g debateai-api /var/lib/debateai/api/restore-fence",
      "install -m 0644 deploy/vps/systemd/debateai-api@.service /etc/systemd/system/",
      "systemctl daemon-reload",
      "grep -q '^RESTORE_FENCE_PATH=' /etc/debateai/api.env || printf '\\nRESTORE_FENCE_PATH=%s\\n' /var/lib/debateai/api/restore-fence/fence >> /etc/debateai/api.env"
    ].map((step) => upgrade.indexOf(step));
    expect(steps.every((index) => index > -1), JSON.stringify(steps)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    // §9: the online backup's globals are applied only where the roles do not exist yet.
    const online = paragraph("`restore-drill.sh` does not take this layout");
    expect(online).toContain("ON_ERROR_STOP=1");
    expect(online).toContain("skip it");
    expect(online).toContain('"After any restore"');
  });

  it("README: cost envelopes, register publication, rehearsals, V-9(a)(b), known limitations", () => {
    const readme = read("deploy/vps/README.md");
    for (const needle of [
      // V-28: the temporary values for the owner's first paid run, and how they are superseded.
      "`440000`", "`5500000`", "0.44 USD", "5.50 USD", "provisional: true", "provisional: false",
      // The settings register on this host, and the rows a hosted start-up refuses without.
      "### Publishing the settings register on this host", "costEnvelopePolicy", "admissionPolicy",
      "configuredProviderSet",
      // Task 14b: the hosted publish command, which ran inside the migrator window, and its not-ready line, kept as a
      // record: the command is removed, so its lines are commented out.
      "# Removed, see the notice at the top of this guide: pnpm register:publish-hosted --dry-run --file /etc/debateai/register/hosted-register.json",
      "# Removed, see the notice at the top of this guide: pnpm register:publish-hosted --file /etc/debateai/register/hosted-register.json",
      "HOSTED_REGISTER_NOT_BOOT_READY", "HOSTED_REGISTER_MAKER_CAPABILITY_INSUFFICIENT",
      "development-source-refs",
      // Rehearsals as runbook steps.
      "#### Rehearsing the rotation", "tests/unit/rotate-kek.test.ts", "#### The restore rehearsal",
      // V-9(a)(b).
      "V-9(a) and (b)", "ssh -L 8888:127.0.0.1:8888",
      // Honest limitations for what the owner ruled out of this round.
      // (V-26's limitation left the runbook with synthesis-flag S05: the support chat keeps nothing, V-111.)
      "ASK_PLAN_TIER_MODEL_UNAVAILABLE", "Task 16", "V-17", "B28", "Task 13",
      // The provisioner's real command line, and the six principals provisioned expired.
      "pnpm db:provision-principals --support-config-credential-file", "VALID UNTIL '-infinity'",
      // The observation agent's database access, consistent with V-29.
      "a narrow statistics window (V-29)"
    ]) expect(readme, needle).toContain(needle);
    // Task 14b landed: the runbook must no longer say publishing is impossible.
    for (const stale of ["No hosted register-publication command", "A hosted publish command lands in a companion change", "which, today, is not\npossible",
      "Account deletion does not erase the account's support conversations"]) {
      expect(readme, stale).not.toContain(stale);
    }
    // The first publication ran inside the migrator window: after the principals, before it closes.
    const publish = readme.indexOf("# Removed, see the notice at the top of this guide: pnpm register:publish-hosted --file /etc/debateai/register/hosted-register.json");
    expect(publish).toBeGreaterThan(readme.indexOf("pnpm db:provision-principals"));
    expect(publish).toBeLessThan(readme.indexOf("ALTER ROLE debateai_prod_migrator PASSWORD NULL"));
  });

  /**
   * The direct-key publishing kit is removed: its package scripts and its command-line files no longer exist. The guides
   * keep the steps that ran them as a record, so a person who pastes a block must never run one, and the guides must say
   * why before the first such step. Every fenced block counts, whatever its language and however far it is indented.
   */
  it("README and the register README never offer a removed publish command as a command to run", () => {
    const packageJson = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    for (const script of REMOVED_PUBLISH_SCRIPTS) expect(packageJson.scripts, script).not.toHaveProperty(script);
    for (const file of REMOVED_PUBLISH_FILES) expect(exists(file), file).toBe(false);
    for (const path of ["deploy/vps/README.md", "deploy/vps/register/README.md"]) {
      const lines = removedPublishLines(read(path));
      expect(lines.recorded, path).toBeGreaterThan(0);
      expect(lines.runnable, path).toEqual([]);
    }
    const readme = read("deploy/vps/README.md");
    const notice = readme.indexOf("**The settings publication commands of this guide are removed.**");
    expect(notice).toBeGreaterThan(0);
    expect(notice).toBeLessThan(readme.indexOf("register:publish-hosted --dry-run"));
    expect(readme).toContain("the live site publishes its settings with publish kit v3");
    expect(read("deploy/vps/register/README.md")).toContain("**That command is removed**");
  });

  it("the removed-command check reads every fence and refuses a script or a command-line file, commented lines aside", () => {
    const fence = (language: string, body: string, indent = "") => `${indent}\`\`\`${language}\n${body}\n${indent}\`\`\`\n`;
    // A block fenced as bash, not sh, running the removed script.
    expect(removedPublishLines(fence("bash", "pnpm register:publish-hosted --file /etc/debateai/register/hosted-register.json")).runnable)
      .toEqual(["pnpm register:publish-hosted --file /etc/debateai/register/hosted-register.json"]);
    // An sh line running the removed command-line file directly, with no package script named.
    expect(removedPublishLines(fence("sh", "tsx apps/runner/src/hosted-register-publish-cli.ts --file /tmp/x.json")).runnable)
      .toEqual(["tsx apps/runner/src/hosted-register-publish-cli.ts --file /tmp/x.json"]);
    // An indented fence inside a list item, a tilde fence and a fence with no language.
    expect(removedPublishLines(fence("sh", "   pnpm hosted:publish-provider-set", "   ")).runnable).toHaveLength(1);
    expect(removedPublishLines("~~~\nnode --import tsx apps/runner/src/hosted-provider-set-publish-cli.ts\n~~~\n").runnable).toHaveLength(1);
    expect(removedPublishLines(fence("", "pnpm pes:accept-publish-set")).runnable).toHaveLength(1);
    // A commented-out line is a record, and prose outside a fence is not a command.
    const record = removedPublishLines(fence("sh", "# Removed, see the notice at the top of this guide: pnpm register:publish-hosted --file x")
      + "Run `pnpm register:publish-hosted` no more.\n");
    expect(record).toEqual({ recorded: 1, runnable: [] });
  });

  /** Constraint 10, over the whole runbook now rather than one section. */
  it("README: every fenced block is a paste-safe sh block or an explicit text block", () => {
    const readme = read("deploy/vps/README.md");
    const fences = [...readme.matchAll(/^```(\S*)$/gmu)].map((match) => match[1]);
    expect(fences.length % 2).toBe(0);
    for (let index = 0; index < fences.length; index += 2) {
      expect(["sh", "text"], `opening fence #${index / 2}`).toContain(fences[index]);
      expect(fences[index + 1], `closing fence #${index / 2}`).toBe("");
    }
    for (const block of readme.matchAll(/```sh\n([\s\S]*?)```/gu)) {
      expect(block[1], block[1]).not.toMatch(/<[A-Za-z][A-Za-z0-9_-]*>/u);
      expect(block[1], block[1]).not.toContain("→");
    }
  });

  /**
   * V-29 (migration 0068, merged). The kit's wording — "a narrow statistics window" — is true only
   * while (1) a migration really revokes pg_monitor from the agent and hands it the definer
   * function, (2) no LATER migration grants it a pg_* role again, and (3) nothing in deploy/
   * grants any pg_* role to anyone.
   */
  it("V-29: the window exists in the migrations, nothing re-grants a pg_* role, and deploy/ grants none", () => {
    const migrationsDirectory = resolve(engineRoot, "migrations");
    const migrations = readdirSync(migrationsDirectory).filter((name) => name.endsWith(".sql")).sort();
    const window = migrations.find((name) => name.startsWith("0068_"));
    expect(window).toBeDefined();
    const windowSql = sqlStatements(read(`migrations/${window!}`));
    expect(windowSql).toMatch(/REVOKE\s+pg_monitor\s+FROM\s+debateai_observation_agent\s*;/u);
    expect(windowSql).toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+obs\.postgres_capacity\([^)]*\)\s+TO\s+debateai_observation_agent\s*;/u);
    expect(windowSql).toContain("OBS_AGENT_PREDEFINED_ROLE_MEMBERSHIP");
    for (const name of migrations.filter((candidate) => candidate > window!)) {
      expect(sqlStatements(read(`migrations/${name}`)), name)
        .not.toMatch(/GRANT\s+pg_[a-z_]+\s+TO\s+[^;]*debateai_observation_agent/iu);
    }
    for (const file of POSTGRES_FILES) {
      if (!file.endsWith(".sql")) continue;
      expect(sqlStatements(read(file)), file).not.toMatch(/GRANT\s+pg_[a-z_]+\s+TO/iu);
      expect(sqlStatements(read(file)), file).not.toMatch(/\bpg_(monitor|read_all_stats)\b/iu);
    }
  });

  /**
   * Task 14 review, items 1, 5, 6 and 7. A runbook block is pasted, and pasted again. A bare
   * `>` onto a key or credential file on a live host replaces the only copy of that secret —
   * every record it wraps is then lost. So every redirect that writes a secret must be guarded
   * (a `test ! -e` / `test -e … ||` check in the same command, or noclobber), and every
   * `shred -u` must run only after the command before it SUCCEEDED (`&&`), so a failed step
   * never destroys the evidence or the envelope it needed.
   */
  it("README: every secret-writing redirect is guarded and every shred -u is chained with &&", () => {
    const readme = read("deploy/vps/README.md");
    const unguarded: string[] = [];
    const unchainedShreds: string[] = [];
    for (const block of readme.matchAll(/```sh\n([\s\S]*?)```/gu)) {
      const commands = (block[1] ?? "").replace(/\\\n\s*/gu, " ").split("\n")
        .map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
      for (const command of commands) {
        for (const redirect of command.matchAll(/(?<![0-9&])>\s*(\S+)/gu)) {
          const target = redirect[1] ?? "";
          if (!/(secret|key|pgpass|\.bin|\.header|\.json|token|password)/iu.test(target)) continue;
          if (/\btest\s+(!\s+)?-e\s/u.test(command) || /\bset\s+(-C|-o\s+noclobber)\b/u.test(command)) continue;
          unguarded.push(command);
        }
        if (/\bshred\s+-u\b/u.test(command) && !/&&\s*shred\s+-u\b/u.test(command)) {
          unchainedShreds.push(command);
        }
      }
    }
    expect(unguarded).toEqual([]);
    expect(unchainedShreds).toEqual([]);
  });

  /**
   * Re-review item 4. A terminal without bracketed paste feeds a pasted block line by line, and a
   * `read` that waits for input swallows the NEXT pasted line as its answer — a password prompt
   * would take a command as the password. So every `read` begins a single-line `&&` chain that
   * uses its answer, and no line follows it inside its block.
   */
  it("README: every read begins a single-line chain and is the last line of its block", () => {
    const readme = read("deploy/vps/README.md");
    const offending: string[] = [];
    for (const block of readme.matchAll(/```sh\n([\s\S]*?)```/gu)) {
      const lines = (block[1] ?? "").split("\n").map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("#"));
      lines.forEach((line, index) => {
        if (!/(^|&&\s*|;\s*)read\s/u.test(line)) return;
        if (!/^read\s[^&]*&&\s*\S/u.test(line) || line.endsWith("\\") || index !== lines.length - 1) {
          offending.push(line);
        }
      });
    }
    expect(offending).toEqual([]);
  });

  it("README: the previous master keys are shredded only after a machine check that no service names them", () => {
    const readme = read("deploy/vps/README.md");
    const shred = /[^\n]*shred -u \/etc\/debateai\/api-previous\/kek\.bin[^\n]*/u.exec(
      readme.replace(/\\\n\s*/gu, " ")
    )?.[0] ?? "";
    expect(shred).toMatch(/!\s*grep -q '_KEK_PREVIOUS_PATH=' \/etc\/debateai\/api\.env \/etc\/debateai\/runner\.env\s*&&/u);
  });

  it("README: the edge secret is created unreadable to others, owned by the UI, with the Caddy copy", () => {
    const readme = read("deploy/vps/README.md").replace(/\\\n\s*/gu, " ");
    expect(readme).toMatch(/umask 0277[^\n]*> \/etc\/debateai\/ui-edge\.secret/u);
    expect(readme).toMatch(/chown debateai-ui:debateai-ui \/etc\/debateai\/ui-edge\.secret/u);
    expect(readme).toMatch(/install -m 0640 -o root -g caddy \/etc\/debateai\/ui-edge\.secret/u);
  });

  it("README: the UI-to-API proof is written under temporary names with noclobber, moved in, compared and length-checked (NV-03)", () => {
    const readme = read("deploy/vps/README.md").replace(/\\\n\s*/gu, " ");
    expect(readme).toMatch(/\( set -C; umask 0277[^\n]*> \/etc\/debateai\/ui-api-proof\.secret\.new/u);
    expect(readme).toContain("install -m 0600 -o debateai-api -g debateai-api /etc/debateai/ui-api-proof.secret.new /etc/debateai/api/ui-api-proof.secret.new");
    expect(readme).toContain("mv /etc/debateai/api/ui-api-proof.secret.new /etc/debateai/api/ui-api-proof.secret");
    expect(readme).toContain("mv /etc/debateai/ui-api-proof.secret.new /etc/debateai/ui-api-proof.secret");
    expect(readme).toContain("cmp -s /etc/debateai/ui-api-proof.secret /etc/debateai/api/ui-api-proof.secret || echo UI_API_PROOF_COPIES_DIFFER");
    expect(readme).toContain('test "$(wc -c < /etc/debateai/ui-api-proof.secret)" -ge 43 || echo UI_API_PROOF_TOO_SHORT');
    expect(readme).toContain("sudoedit /etc/debateai/api.env");
  });

  /**
   * Security review 2026-10-04 (finding 5). The bootstrap step used to pass the Hatchet password as
   * `psql -v hatchet_password="$(cat …)"`, which puts it in sudo's and psql's argv — readable in
   * `ps` and kept in the sudo log. It now reaches psql on stdin as a `\set` line written by the
   * shell's builtin printf. The line is run here (psql replaced by cat) to prove the exact stream
   * psql receives: the `\set` line, then the SQL file unchanged, which reads `:'hatchet_password'`.
   */
  it("README: bootstrap.sql gets the Hatchet password on stdin, never on a command line", () => {
    const readme = read("deploy/vps/README.md");
    const bootstrapHeader = read("deploy/postgres/bootstrap.sql").split("\n").slice(0, 8).join("\n");
    for (const [name, text] of [["README.md", readme], ["bootstrap.sql", bootstrapHeader]] as const) {
      expect(text, name).toContain(BOOTSTRAP_STEP);
      for (const line of text.split("\n").filter((row) => row.includes("hatchet.pgpass") && row.includes("psql"))) {
        expect(line, `${name}: ${line}`).not.toMatch(/-v\s+hatchet_password\s*=/u);
      }
    }
    const scratch = mkdtempSync(join(tmpdir(), "bootstrap-stdin-"));
    try {
      // Shaped like `openssl rand -hex 32` (64 hex digits), deliberately low-entropy: a fixture.
      const generated = "ab".repeat(32);
      writeFileSync(join(scratch, "hatchet.pgpass"), `${generated}\n`, { mode: 0o600 });
      const runnable = BOOTSTRAP_STEP
        .replace("/etc/debateai/hatchet.pgpass", join(scratch, "hatchet.pgpass"))
        .replace("sudo -u postgres psql -v ON_ERROR_STOP=1", "cat");
      const stream = execFileSync("bash", ["-c", runnable], { cwd: engineRoot, encoding: "utf8" });
      expect(stream).toBe(`\\set hatchet_password ${generated}\n${read("deploy/postgres/bootstrap.sql")}`);
      expect(read("deploy/postgres/bootstrap.sql")).toContain(":'hatchet_password'");
      // Run from the wrong directory, psql must get nothing at all (not a lone \set line) and the
      // step must fail: `test -r` stands in for the "file not found" that -f used to give.
      const wrongDirectory = spawnSync("bash", ["-c", runnable], { cwd: scratch, encoding: "utf8" });
      expect(wrongDirectory.status).not.toBe(0);
      expect(wrongDirectory.stdout).toBe("");
      // The rotation step sends exactly the \set line and one ALTER ROLE that reads the variable.
      expect(readme).toContain(ROTATE_STEP);
      const rotation = ROTATE_STEP
        .replace("/etc/debateai/hatchet.pgpass", join(scratch, "hatchet.pgpass"))
        .replace("sudo -u postgres psql -v ON_ERROR_STOP=1", "cat");
      expect(execFileSync("bash", ["-c", rotation], { cwd: scratch, encoding: "utf8" }))
        .toBe(`\\set hatchet_password ${generated}\nALTER ROLE debateai_prod_hatchet PASSWORD :'hatchet_password';\n`);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  /**
   * Re-review item 6. hatchet.env's DATABASE_URL must carry the same password bootstrap.sql gave
   * debateai_prod_hatchet, which lives only in hatchet.pgpass. The step derives it from that file
   * without the secret ever reaching a terminal or an argv: the builtin printf formats it, the
   * redirect writes it, and the line is guarded so a second paste cannot rewrite the file.
   */
  it("README: hatchet.env's DATABASE_URL is derived from hatchet.pgpass, guarded, never echoed", () => {
    const readme = read("deploy/vps/README.md");
    expect(readme).toContain(
      "test ! -e /etc/debateai/hatchet.env && (umask 0177 && printf 'DATABASE_URL=postgresql://debateai_prod_hatchet:%s@localhost/hatchet?host=/var/run/postgresql\\n' \"$(cat /etc/debateai/hatchet.pgpass)\" > /etc/debateai/hatchet.env)"
    );
    const bring = readme.slice(readme.indexOf("### Bring-up order"), readme.indexOf("## 5. Application units"));
    // The bootstrap step must be found, or the ordering below compares against -1 and proves nothing.
    expect(bring.indexOf(BOOTSTRAP_STEP)).toBeGreaterThanOrEqual(0);
    expect(bring.indexOf("> /etc/debateai/hatchet.env")).toBeGreaterThan(bring.indexOf(BOOTSTRAP_STEP));
    for (const block of readme.matchAll(/```sh\n([\s\S]*?)```/gu)) {
      expect(block[1], block[1]).not.toMatch(/\becho\b[^\n]*(pgpass|password|secret)/iu);
      expect(block[1], block[1]).not.toMatch(/^\s*cat\s+\/etc\/debateai\/hatchet\.pgpass\s*$/mu);
    }
  });
});

/**
 * Side-by-side spec §10, Phase 3 (plan D17): the public server's runbook for releases that run side by side. Each
 * release lives in its own folder and runs as `<unit>@<label>`; an upgrade never changes code under a running
 * release, never stops a busy runner, and switches the front break-before-make through Caddy.
 */
describe("VPS baseline: side-by-side upgrades on the public server (side-by-side spec §10)", () => {
  const readme = read("deploy/vps/README.md");
  const between = (from: string, to: string): string => {
    const start = readme.indexOf(from);
    expect(start, from).toBeGreaterThan(-1);
    const end = readme.indexOf(to, start + from.length);
    expect(end, to).toBeGreaterThan(start);
    return readme.slice(start, end);
  };
  const shBlocks = (text: string): string[] => [...text.matchAll(/```sh\n([\s\S]*?)```/gu)].map((match) => match[1] ?? "");
  const ORDER_LINE = "> Order: §5 \"Side-by-side upgrades\": the new checkout is the new release's folder, and this section's pin and "
    + "restart lines mean that order's steps 3 and 9 to 12 (§5 \"A new register version is a new release\"). This section adds only what this release needs.";

  it("§5 has the side-by-side section, in its order, before every per-release upgrade section", () => {
    const section = between("### Side-by-side upgrades", "\n### Upgrading to ");
    const steps = [
      "install -D -m 0644 deploy/vps/compose.prod.yaml /etc/debateai/hatchet/compose.prod.yaml",
      "git -c tar.umask=0022 -C /opt/debateai/dialectical-engine archive --format=tar",
      "install --frozen-lockfile --offline",
      "/etc/debateai/releases/$new/api.env",
      "/etc/debateai/releases/$new/runner.env",
      "/etc/debateai/releases/$new/ui.env",
      "release.mjs check",
      "fresh yes",
      "§9 \"The online backup before side-by-side migrations\"",
      "db:migrate",
      "register:publish-hosted --file /etc/debateai/register/hosted-register.json",
      "release.mjs stage --label $new",
      "systemctl start debateai-runner@$new",
      "systemctl start debateai-api@$new debateai-ui@$new",
      "release.mjs switch --to $new --from $label",
      "RETIRE_REQUESTED",
      "receipt",
      "mv /opt/debateai/releases/$old /opt/debateai/archive/"
    ];
    let previous = -1;
    for (const step of steps) {
      const at = section.indexOf(step, previous + 1);
      expect(at, step).toBeGreaterThan(previous);
      previous = at;
    }
    expect(readme.indexOf("### Side-by-side upgrades")).toBeGreaterThan(readme.indexOf("## 5. Application units"));
    expect(readme.indexOf("### Side-by-side upgrades")).toBeLessThan(readme.indexOf("### Upgrading to"));
    // The release tool is built (side-by-side plan D16b): no step says it is still to come.
    expect(readme).not.toContain("follow-up task D16b");
    // The release folder is root's and never edited in place; the archive is a move, never a delete.
    expect(section).toContain("never edited in place");
    for (const block of shBlocks(section)) expect(block, block).not.toMatch(/\brm\s|\bunlink\b|shred/u);
  });

  it("the section never stops a busy runner by hand and names the backstop's 25 minutes", () => {
    const section = between("### Side-by-side upgrades", "\n### Upgrading to ");
    expect(section).toContain("Never `systemctl stop` a busy `debateai-runner@`");
    expect(section).toMatch(/25 minutes/u);
    expect(section).toContain("7.5 hours");
    // The one exception is the drained upgrade's D2 (final fix wave S2): a runner with nothing open or waiting, the
    // zero-work test on the same line, before the stop (as the preview guide's DR2). Nowhere else, and never restart/kill.
    const drained = section.slice(section.indexOf("**A drained upgrade**"));
    expect(drained.length).toBeLessThan(section.length);
    for (const block of shBlocks(section.slice(0, section.indexOf("**A drained upgrade**")))) {
      expect(block, block).not.toMatch(/systemctl (stop|restart|kill)[^\n]*debateai-runner/u);
    }
    const stops = shBlocks(drained).flatMap((block) => block.split("\n")).filter((line) => /systemctl (stop|restart|kill)[^\n]*debateai-runner/u.test(line));
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatch(/test "\$\(sudo -u postgres psql -d debateai -XAt -c "SELECT \(SELECT count\(\*\) FROM core\.work_item WHERE state IN \('READY', 'CLAIMED'\)\) \+ \(SELECT count\(\*\) FROM core\.run_waiting_v\)"\)" = 0 && systemctl stop debateai-runner@\$label /u);
  });

  it("every per-release upgrade section points to the side-by-side order in its first line", () => {
    const headings = [...readme.matchAll(/^(#{3,4}) (Upgrading [^\n]+)$/gmu)];
    expect(headings.length).toBeGreaterThanOrEqual(15);
    for (const heading of headings) {
      const after = readme.slice((heading.index ?? 0) + heading[0].length).replace(/^\n+/u, "");
      expect(after.split("\n")[0], heading[2]).toBe(
        ORDER_LINE
      );
    }
  });

  /**
   * Fix round 1: REGISTER_VERSION and RELEASE_KEY are per release (the overlay wins, and the key carries the version),
   * so "pin the new version in both files and restart" would silently change nothing. The runbook names the rule once
   * and every pin instruction sits in a section that points to it.
   */
  it("a new register version is a new release: the rule is stated once and every pin instruction points to it", () => {
    const current = between("### The current release (`$label`)", "### The first release");
    const rule = /\*\*A new register version is a new release\.\*\*([\s\S]*?)\n\n/u.exec(current)?.[1] ?? "";
    for (const needle of ["`REGISTER_VERSION`", "`RELEASE_KEY`", "win", "a new label and a new key on the same commit", "steps 3 and 9 to 12"]) {
      expect(rule, needle).toContain(needle);
    }
    // The base files follow the switch: nothing is pinned in them before it, and step 12 sets them after it.
    const order = between("### Side-by-side upgrades", "\n### Upgrading to ");
    expect(order).toContain("nothing is pinned in the base files before the switch (step 12)");
    expect(order).toMatch(/`\$label` is now the new release, then set\s+`REGISTER_VERSION` in both base files to the new version/u);
    const pins = /REGISTER_VERSION=` line into|[Pp]in (?:it|that version|the version|the newest version|the gated version)[^.]*\b(?:both|REGISTER_VERSION)\b|`REGISTER_VERSION` in both|REGISTER_VERSION` to that version/u;
    const sections = readme.split(/^(?=#{2,4} )/mu);
    const unpointed = sections.filter((section) => pins.test(section))
      .filter((section) => !section.includes(ORDER_LINE) && !section.includes("§5 \"A new register version is a new release\"")
        && !section.startsWith("### The current release"))
      .map((section) => section.split("\n")[0]);
    expect(unpointed).toEqual([]);
  });

  it("every runner restart in place waits for `unfinished` at 0", () => {
    const restarts = [...readme.matchAll(/systemctl restart[^\n`]*debateai-runner@\$label/gu)];
    expect(restarts.length).toBeGreaterThanOrEqual(6);
    for (const restart of restarts) {
      const at = restart.index ?? 0;
      expect(readme.slice(Math.max(0, at - 700), at + restart[0].length + 200), readme.slice(at - 120, at + 80)).toContain("`unfinished`");
    }
    // `unfinished` is defined where `$label` is: the open work of every release, from the work items themselves.
    expect(between("### The current release (`$label`)", "### The first release")).toContain("AS unfinished");
  });

  it("a mistyped name never reaches a path: each read unsets on refusal and each path block checks again", () => {
    const section = between("### Side-by-side upgrades", "\n### Upgrading to ");
    const LABEL = "grep -Eqx '[a-z0-9]([a-z0-9-]{0,70}[a-z0-9])?'";
    const reads = section.split("\n").filter((line) => line.startsWith("read -r "));
    expect(reads).toHaveLength(2);
    expect(reads[0]).toMatch(/ \|\| unset new key$/u);
    expect(reads[1]).toMatch(/ \|\| unset old$/u);
    for (const block of shBlocks(section)) {
      if (block.startsWith("read -r ")) continue;
      for (const name of ["new", "old", "label"]) {
        if (!new RegExp(`\\$${name}\\b`, "u").test(block)) continue;
        for (const line of block.split("\n").filter((entry) => new RegExp(`\\$${name}\\b`, "u").test(entry) && !entry.startsWith("  "))) {
          expect(line, line).toContain(`printf '%s\\n' "$${name}" | ${LABEL}`);
        }
      }
      if (/\$\{?key\b/u.test(block)) expect(block, block).toContain(`printf '%s\\n' "$key" | grep -Eqx 'r[1-9][0-9]*-[0-9a-f]{12}'`);
    }
    // The archive refuses a name already in the archive, for the folder and for the overlays.
    expect(section).toContain('test ! -e "/opt/debateai/archive/$old"');
    expect(section).toContain('test ! -e "/opt/debateai/archive/etc/$old"');
  });

  it("the first release is staged, started and only then switched (the switch waits for Caddy to route to it)", () => {
    const first = between("### The first release", "### Side-by-side upgrades");
    // release.mjs's own shapes (side-by-side plan D16b): the first switch names no --from.
    const stage = first.indexOf("release.mjs stage --label $label");
    const enable = first.indexOf("systemctl enable --now");
    const switched = first.lastIndexOf("release.mjs switch --to $label");
    expect(first).not.toMatch(/release\.mjs switch --to \$label --from/u);
    expect(stage).toBeGreaterThan(-1);
    expect(enable).toBeGreaterThan(stage);
    expect(switched).toBeGreaterThan(enable);
  });

  it("the operator checkout moves forward only to a reviewed commit and only while no release drains", () => {
    const units = between("## 5. Application units", "### The current release");
    expect(units).toMatch(/operator checkout[^.]*forward[^.]*reviewed commit[^.]*no release is draining/u);
  });

  it("every command on an application unit names a release instance", () => {
    const bare = /(systemctl|journalctl)[^`\n]*?\bdebateai-(api|ui|runner)\b(?![@\w-])/gu;
    expect([...readme.matchAll(bare)].map((match) => match[0])).toEqual([]);
    // The current release's label is found, not typed: the enabled API instance, exactly one.
    expect(readme).toContain(
      "set -- /etc/systemd/system/multi-user.target.wants/debateai-api@*.service && test \"$#\" -eq 1 && test -e \"$1\" && label=${1##*/debateai-api@} && label=${label%.service} && echo \"current release: $label\""
    );
  });

  it("§1 states the one-API rule and the boot order without a hard Hatchet dependency", () => {
    const topology = between("## 1. Topology", "## 2. Host preparation");
    expect(topology).toContain("One API serves at a time");
    expect(topology).toContain("break-before-make");
    expect(topology).toContain("`Wants=`");
    expect(topology).not.toContain("`Requires=`");
    expect(topology).toContain("`debateai-api@<label>.service`");
    expect(between("## 2. Host preparation", "## 3.")).toContain("systemd 254 or later");
  });

  it("§6 restarts Caddy and never reloads it (admin off)", () => {
    const caddy = between("## 6. Caddy", "## 7. Mail");
    expect(shBlocks(caddy).join("\n")).toContain("systemctl restart caddy");
    expect(readme).not.toMatch(/systemctl reload caddy|reload Caddy/u);
    expect(caddy).toContain("`admin off`");
    expect(caddy).toContain("127.0.0.1:3090");
  });

  it("§9's online backup dumps, archives the custody tree and sums it, encrypted, without the off-host copy", () => {
    const section = between("### The online backup before side-by-side migrations", "### Restore drill");
    const block = shBlocks(section).join("\n");
    for (const needle of [
      "set -euo pipefail", ". /etc/debateai/backup.conf", "pg_dumpall --globals-only", "pg_dump --format=custom",
      "tar -cf -", "age -r \"$BACKUP_DATA_RECIPIENT\"", "sha256sum", "ONLINE_BACKUP_OK"
    ]) expect(block, needle).toContain(needle);
    expect(block.indexOf("pg_dump --format=custom")).toBeLessThan(block.indexOf("tar -cf -"));
    // Task 39f (S8 A): the online backup leaves out the user-DEK store's saved-questions/ too, before any store is named.
    expect(block).toContain('tar -cf - --exclude="$(basename "$USER_DEK_STORE_PATH")/saved-questions" -C "$(dirname "$USER_DEK_STORE_PATH")"');
    for (const forbidden of ["rclone", "scp", "BACKUP_ESCROW_RECIPIENT"]) expect(block, forbidden).not.toContain(forbidden);
    expect(section).toContain("`backup.sh`");
    // restore-drill.sh takes one *.tar.age; these three parts are restored by hand, in order.
    expect(section).toContain("`restore-drill.sh` does not take this layout");
    const restore = section.slice(section.indexOf("does not take this layout"));
    expect(restore).toContain("age -d");
    let previous = -1;
    for (const file of ["globals.sql.age", "debateai.dump.age", "custody.tar.age"]) {
      const at = restore.indexOf(file, previous + 1);
      expect(at, file).toBeGreaterThan(previous);
      previous = at;
    }
  });
});

describe("VPS baseline: the country data refresh (paid plans G4)", () => {
  it("ships the script, the unit and the timer", () => {
    for (const file of ["deploy/vps/geoip-refresh.sh", "deploy/vps/systemd/debateai-geoip-refresh.service",
      "deploy/vps/systemd/debateai-geoip-refresh.timer"]) expect(exists(file), file).toBe(true);
    // The unit runs the file directly (ExecStart=), so git must keep its executable bit; the
    // behaviour tests run it through bash and would stay green without it.
    expect(execFileSync("git", ["ls-files", "-s", "--", "deploy/vps/geoip-refresh.sh"],
      { cwd: engineRoot, encoding: "utf8" })).toMatch(/^100755 /u);
  });

  it("geoip-refresh.sh: strict bash, its own state directory, https only, checked before an atomic rename", () => {
    const script = read("deploy/vps/geoip-refresh.sh");
    expect(script.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    for (const needle of [
      "set -euo pipefail", "umask 022", ': "${STATE_DIRECTORY:?',
      "https://download.db-ip.com/free/dbip-country-lite-", "https://check.torproject.org/torbulkexitlist",
      "--proto '=https'", "--tlsv1.2", "MaxMind.com", 'mktemp -d "$DIR/.refresh.XXXXXXXX"', "mv -f",
      "GEOIP_REFRESH_OK", "GEOIP_REFRESH_SKIPPED", "GEOIP_REFRESH_REFUSED"
    ]) expect(script, needle).toContain(needle);
    expect(script).not.toMatch(/\bsudo\b|\bchmod\b|\bchown\b|\/etc\/debateai/u);
  });

  it("debateai-geoip-refresh.service: its own user, no custody, hardened, writes only its state directory", () => {
    const unit = read("deploy/vps/systemd/debateai-geoip-refresh.service");
    for (const needle of [
      "Type=oneshot", "User=debateai-geoip", "Group=debateai-geoip", "StateDirectory=debateai-geoip",
      "StateDirectoryMode=0755", "UMask=0022", "ExecStart=/opt/debateai/dialectical-engine/deploy/vps/geoip-refresh.sh",
      "NoNewPrivileges=true", "ProtectSystem=strict", "ProtectHome=true", "PrivateTmp=true", "PrivateDevices=true",
      "CapabilityBoundingSet=", "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6", "SystemCallFilter=@system-service"
    ]) expect(unit, needle).toContain(needle);
    for (const forbidden of ["EnvironmentFile=", "ReadWritePaths=", "debateai-custody", "DynamicUser=yes"]) {
      expect(unit, forbidden).not.toContain(forbidden);
    }
    const timer = read("deploy/vps/systemd/debateai-geoip-refresh.timer");
    expect(timer).toMatch(/^OnCalendar=\*-\*-\* \d{2}:\d{2}:\d{2}$/mu);
    expect(timer).toContain("Persistent=true");
    expect(timer).toContain("Unit=debateai-geoip-refresh.service");
  });

  it("the API reads the files the timer writes, and the runbook starts it before the API", () => {
    const env = envKeys(read("deploy/vps/env/api.env.example"));
    expect(env.get("GEOIP_COUNTRY_DB_PATH")).toBe("/var/lib/debateai-geoip/dbip-country-lite.mmdb");
    expect(env.get("TOR_EXIT_LIST_PATH")).toBe("/var/lib/debateai-geoip/tor-exit-list.txt");
    const readme = read("deploy/vps/README.md");
    for (const needle of [
      "### Country data — the GeoIP and Tor refresh", "adduser --system --group --no-create-home --home /nonexistent debateai-geoip",
      "IP Geolocation by DB-IP", "https://db-ip.com", "CC BY 4.0", "GEOIP_PATHS_REQUIRED", "GEOIP_COUNTRY_DB_UNAVAILABLE",
      "journalctl -u debateai-geoip-refresh.service"
    ]) expect(readme, needle).toContain(needle);
    const enable = /systemctl enable --now ([^\n\\]*(?:\\\n[^\n\\]*)*)/u.exec(readme)?.[1] ?? "";
    expect(enable).toContain("debateai-geoip-refresh.timer");
    expect(readme.indexOf("systemctl start debateai-geoip-refresh.service"))
      .toBeLessThan(readme.indexOf("systemctl enable --now debateai-hatchet debateai-api@$label"));
    expect(readme.indexOf("systemctl start debateai-geoip-refresh.service")).toBeGreaterThan(-1);
  });
});

/**
 * Found while judging paid plans G4: backup.sh and restore-drill.sh were committed 100644 from
 * d38b7511 on. systemd runs a unit's Exec*= program directly, a shell runs a path the same way, and
 * Linux refuses a file without the execute bit even to root — the nightly backup failed 203/EXEC
 * before it wrote anything, and the drill with "Permission denied". The pins above read the
 * scripts' text and no test runs them, so only the mode git commits catches this. It is read for
 * every kit file the units or the runbook run by its path, not for a fixed list.
 */
describe("VPS baseline: every kit file run by its path is committed executable", () => {
  const ENGINE_ON_HOST = "/opt/debateai/dialectical-engine/";

  /** The engine-relative paths (`deploy/…`) of the programs that name a file in the kit. */
  function kitFiles(programs: ReadonlyArray<string>): string[] {
    return [...new Set(programs.filter((program) => program.startsWith(`${ENGINE_ON_HOST}deploy/`))
      .map((program) => program.slice(ENGINE_ON_HOST.length)))].sort();
  }

  /** `<git mode> <path>` for each path not committed 100755; a path git does not track reads `untracked`. */
  function notExecutable(paths: ReadonlyArray<string>): string[] {
    return paths.map((path) => {
      const mode = execFileSync("git", ["ls-files", "-s", "--", path], { cwd: engineRoot, encoding: "utf8" }).split(" ")[0];
      return `${mode || "untracked"} ${path}`;
    }).filter((line) => !line.startsWith("100755 "));
  }

  it("a unit's Exec*= program in the kit is committed 100755", () => {
    const units = readdirSync(resolve(engineRoot, "deploy/vps/systemd")).filter((name) => name.endsWith(".service"));
    // The program is the first word of the command line, after systemd's prefixes (-, @, :, +, !).
    const programs = kitFiles(units.flatMap((unit) => [...read(`deploy/vps/systemd/${unit}`)
      .matchAll(/^\s*Exec[A-Za-z]*\s*=\s*[-@:+!]*(\S+)/gmu)].map((match) => match[1] ?? "")));
    for (const known of ["deploy/vps/backup.sh", "deploy/vps/geoip-refresh.sh"]) expect(programs).toContain(known);
    expect(notExecutable(programs)).toEqual([]);
  });

  it("a script the README runs by its /opt path is committed 100755", () => {
    const programs: string[] = [];
    for (const block of read("deploy/vps/README.md").matchAll(/```sh\n([\s\S]*?)```/gu)) {
      const lines = (block[1] ?? "").replace(/\\\n\s*/gu, " ").split("\n").filter((line) => !line.trim().startsWith("#"));
      for (const command of lines.flatMap((line) => line.split(/&&|\|\||[;|]/u))) {
        // The program is the first word after any leading NAME=value assignments.
        const program = /^[\s(]*(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s"'])*\s+)*(\S+)/u.exec(command)?.[1];
        if (program !== undefined) programs.push(program);
      }
    }
    const scripts = kitFiles(programs);
    expect(scripts).toContain("deploy/vps/restore-drill.sh");
    expect(notExecutable(scripts)).toEqual([]);
  });
});
