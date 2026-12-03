// Quotas for team members (team funding) in the owner's runbook (deploy/preview-auth-dev/v1/MAIN-SITE.md, 1.7 and 5.7b).
// FUNDFILE writes the limits into the numbers file, SITEINPUTS compares them with the live version's, and FUNDCHOICE,
// FUNDCHECK and FUNDOFF read or write the database's choice. The steps live only in the runbook, so they run here in
// bash against throwaway files, with the server's commands stood in for (tests/integration/main-site-team-funding-
// queries.test.ts runs their SQL on PostgreSQL). Every amount is made up and small.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const runbook = readFileSync(resolve(ROOT, 'deploy/preview-auth-dev/v1/MAIN-SITE.md'), 'utf8');
const flat = runbook.replace(/\s+/g, ' ');
const operator = await import('../../deploy/' + 'preview-auth-dev/v1/native-operator.mjs');
const jq = spawnSync('jq', ['--version']).status === 0;

/** Every fenced block of the runbook, in order. */
function fencedBlocks(text: string): string[] {
  const out: string[] = [];
  let open: string[] | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) {
      if (open === null) open = [];
      else { out.push(open.join('\n')); open = null; }
    } else if (open !== null) open.push(line);
  }
  return out;
}
/** The one block with a line `# <step>: …`. */
function script(step: string): string {
  const found = fencedBlocks(runbook).filter(block => block.split('\n').some(line => line.startsWith(`# ${step}: `)));
  if (found.length !== 1) throw new Error(`${found.length} blocks name ${step}`);
  return found[0]!;
}
function swapped(text: string, swaps: Readonly<Record<string, string>>): string {
  let out = text;
  for (const [from, to] of Object.entries(swaps)) {
    expect(out, from).toContain(from);
    out = out.replace(from, to);
  }
  return out;
}
function bash(text: string) {
  const out = spawnSync('bash', ['-c', text], { encoding: 'utf8' });
  return { status: out.status, lines: out.stdout.trim().split('\n'), last: out.stdout.trim().split('\n').at(-1) };
}
/** Made-up limits: a quota of at most 7 dollars, 2 a day, 5 a week, for at most 7 days. */
const DOLLARS = { TOTAL: '7', DAY: '2', WEEK: '5', DAYS: '7' };
const FUNDING = { maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000, maximumLifetimeMs: 604_800_000 };
const NUMBERS = { billing: 'anything', perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000, askRoomReads: { limit: 66, windowMs: 66_000, capacity: 65_536 },
  billingPlans: { kind: 'BILLING_PLANS', plans: [{ plan_id: 'FREE', monthly_credit_micros: 440_000 }] }, abuseLimits: { kind: 'ABUSE_LIMITS', clarify_per_hour: 11 } };
/** The made-up limits as the file and the database hold them: none may be printed. */
const amount = /\b(7000000|2000000|5000000|604800000|9000000|2678400000)\b/;

describe('5.7b: where it stands in the runbook', () => {
  it('comes right after 5.7 and before 5.8, in the order table too, with its four steps in the order the text gives', () => {
    expect(runbook.indexOf('\n### 5.7b Quotas for team members (team funding)\n')).toBeGreaterThan(runbook.indexOf('\n### 5.7 The staff screens on dezbatere.ro'));
    expect(runbook.indexOf('\n### 5.7b ')).toBeLessThan(runbook.indexOf('\n### 5.8 '));
    const table = runbook.split('\n');
    expect(table.findIndex(line => line.startsWith('| 5.7b |'))).toBe(table.findIndex(line => line.startsWith('| 5.8 |')) - 1);
    const order = ['# FUNDFILE: ', '# FUNDCHECK: ', '# FUNDCHOICE: ', '# FUNDOFF: '].map(name => runbook.indexOf(name));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const words of [
      'The staff screens must be on (STAFFCHECK, 1.6, says `staff tools are on`): SB5e refuses team funding without them.',
      'The practice (SB2) builds the new version with the three rows, but it does not exercise team funding',
      'No automated test runs a funded debate through the real AI gates, so the first one is watched by hand.',
      'No team limit is set, so the team has no room this month. New team questions wait until one is set.',
      'A quota already given keeps the version it was given under, whatever the choice names later.'
    ]) expect(flat, words).toContain(words);
    // The Team page's words the steps quote are the website's own.
    const staff = JSON.parse(readFileSync(resolve(ROOT, 'apps/ui/messages/en/staff.json'), 'utf8')) as Record<string, string>;
    for (const key of ['staff.tabs.spending', 'staff.teamLimit.title', 'staff.teamLimit.newAmount', 'staff.teamLimit.set', 'staff.teamAllowance.title', 'staff.teamAllowance.give',
      'staff.teamAllowance.amount', 'staff.teamAllowance.day', 'staff.teamAllowance.week', 'staff.teamAllowance.days', 'staff.invite', 'staff.target', 'staff.accept', 'staff.accountDetails']) {
      expect(flat, key).toContain(`**${staff[key]}**`);
    }
    expect(flat).toContain(`"${staff['staff.teamLimit.noLimit']}"`);
  });

  it('the refusal table names the two start-up refusals where the API prints them, and STAFFCHECK and STAFFOFF point to 5.7b', async () => {
    const rows = runbook.split('\n').filter(line => line.startsWith('| `PRODUCT_ROLE_POLICY_INVALID` |') || line.startsWith('| `STAFF_ACCESS_POLICY_VARIANT_MISMATCH` |'));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('API start, stage `product-role-policy`; the next line is `PREVIEW_API_STARTUP_REFUSED` alone (this code is not printed)');
    expect(rows[1]).toContain('API start, stage `staff-activation`');
    for (const row of rows) { expect(row.split(' | ')).toHaveLength(4); expect(row).toContain('FUNDCHECK (5.7b)'); }
    // The stage names are the API's own (apps/api/src/main.ts), and the launcher names neither code.
    const main = readFileSync(resolve(ROOT, 'apps/api/src/main.ts'), 'utf8');
    expect(main).toContain('boot.run("product-role-policy", () => readProductRolePolicyAsConfigured(');
    expect(main).toContain('boot.run("staff-activation", () => createStaffRuntime(');
    const refusals = await import('../../deploy/' + 'preview-auth-dev/v1/startup-refusals.mjs');
    expect(refusals.isNamedRefusal('PRODUCT_ROLE_POLICY_INVALID')).toBe(false);
    expect(refusals.isNamedRefusal('STAFF_ACCESS_POLICY_VARIANT_MISMATCH')).toBe(false);
    expect(script('STAFFCHECK')).toContain('the file has team allowance lines (team funding is on, 5.7b)');
    expect(script('STAFFOFF')).toContain('team funding is on, and it goes off at an upload (5.7b)');
  });
});

describe('FUNDFILE writes team funding\'s limits into the numbers file, or takes them out', () => {
  /** One run on a throwaway numbers file; `values` fills the four numbers and OFF. */
  function run(values: Readonly<Record<string, string>>, file: unknown = NUMBERS) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'main-site-fundfile-')));
    try {
      const path = join(dir, 'hosted-billing-v1.json');
      const text = JSON.stringify(file);
      writeFileSync(path, text, { mode: 0o600 });
      let block = swapped(script('FUNDFILE'), { 'F=/etc/debateai-v3-preview/hosted-billing-v1.json': `F='${path}'` });
      for (const name of ['TOTAL', 'DAY', 'WEEK', 'DAYS', 'OFF']) {
        if (values[name] !== undefined) block = swapped(block, { [`${name}=''`]: `${name}='${values[name]}'` });
      }
      const result = bash(['stat() { echo \'600 root 1\'; }', 'chown() { :; }', block].join('\n'));
      const kept = readdirSync(dir).filter(name => name.startsWith('hosted-billing-v1.json.before-fundfile-'));
      return { ...result, now: JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>, kept: kept.map(name => readFileSync(join(dir, name), 'utf8')),
        leftover: existsSync(`${path}.new`) };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  it('on: the four numbers in micro-dollars and milliseconds, the rules the kit checks, the file before kept, no amount printed', () => {
    if (!jq) return;
    const on = run(DOLLARS);
    expect(on.last).toBe('FUNDFILE_DONE');
    expect(on.now).toEqual({ ...NUMBERS, teamFunding: FUNDING });
    expect(on.kept).toEqual([JSON.stringify(NUMBERS)]);
    expect(on.leftover).toBe(false);
    for (const line of on.lines) expect(line).not.toMatch(amount);
    // What it writes is what the native operator and the API file's lines take.
    expect(operator.validateHostedBillingChoice({ ...(on.now as object), billing: 'on', billingPlans: {}, abuseLimits: {} }).teamFunding).toEqual(FUNDING);
    // The most the rules allow: 31 days, all three amounts equal.
    expect(run({ TOTAL: '9', DAY: '9', WEEK: '9', DAYS: '31' }).now.teamFunding).toEqual({ maximumGrantMicros: 9_000_000, maximumDayMicros: 9_000_000, maximumWeekMicros: 9_000_000, maximumLifetimeMs: 2_678_400_000 });
  });

  it('the same again changes nothing; other limits replace the old ones; OFF=yes takes them out and keeps every other input', () => {
    if (!jq) return;
    const again = run(DOLLARS, { ...NUMBERS, teamFunding: FUNDING });
    expect(again.lines).toEqual(['the file says this already; nothing changed', 'FUNDFILE_DONE']);
    expect(again.kept).toEqual([]);
    expect(run({ ...DOLLARS, DAY: '1' }, { ...NUMBERS, teamFunding: FUNDING }).now.teamFunding).toEqual({ ...FUNDING, maximumDayMicros: 1_000_000 });
    const off = run({ OFF: 'yes' }, { ...NUMBERS, teamFunding: FUNDING });
    expect(off.last).toBe('FUNDFILE_DONE');
    expect(off.now).toEqual(NUMBERS);
    expect(off.kept.map(text => JSON.parse(text))).toEqual([{ ...NUMBERS, teamFunding: FUNDING }]);
    expect(run({ OFF: 'yes' }).lines).toEqual(['the file says this already; nothing changed', 'FUNDFILE_DONE']);
  });

  it.each([
    ['an empty value', { ...DOLLARS, WEEK: '' }, 'must each be a whole number from 1'],
    ['cents', { ...DOLLARS, TOTAL: '7.50' }, 'must each be a whole number from 1'],
    ['a zero', { ...DOLLARS, DAY: '0' }, 'must each be a whole number from 1'],
    ['a leading space', { ...DOLLARS, DAYS: ' 7' }, 'must each be a whole number from 1'],
    ['a day above the week', { ...DOLLARS, DAY: '6' }, "a day can't be more than a week"],
    ['a week above the total', { ...DOLLARS, WEEK: '8' }, "a week can't be more than the total"],
    ['more than 31 days', { ...DOLLARS, DAYS: '32' }, 'DAYS is at most 31'],
    ['OFF with numbers', { ...DOLLARS, OFF: 'yes' }, 'with OFF=yes, leave TOTAL, DAY, WEEK and DAYS empty'],
    ['OFF misspelt', { OFF: 'no' }, 'OFF is yes or empty']
  ])('refuses %s before anything is written', (_name, values, words) => {
    if (!jq) return;
    const result = run(values);
    expect(result.last).toMatch(/^FUNDFILE_NOT_DONE: /);
    expect(result.last).toContain(words);
    expect(result.now).toEqual(NUMBERS);
    expect(result.kept).toEqual([]);
  });

  it('refuses a file that is not the numbers file, and leaves it as it was', () => {
    if (!jq) return;
    const { abuseLimits: _gone, ...five } = NUMBERS;
    for (const file of [five, { ...NUMBERS, extra: 1 }]) {
      const result = run(DOLLARS, file);
      expect(result.last).toMatch(/^FUNDFILE_NOT_DONE: .* does not read as the numbers file/);
      expect(result.now).toEqual(file);
    }
  });
});

describe('SITEINPUTS says nothing about team funding while neither side has it', () => {
  function run(live: unknown, file: unknown) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'main-site-siteinputs-')));
    try {
      writeFileSync(join(dir, 'from.json'), JSON.stringify({ operation: 'verify', hostedBilling: live }));
      const block = swapped(script('SITEINPUTS'), {
        '. /root/preview-archive/rNN-names.sh': `S='${dir}'; OKEY=r12-abc; HB_ON='${JSON.stringify({ ...(file as object), billing: 'on' })}'; echo 12 > "$S/active-before"`,
        'FROM=$S/native-plan.before.json': `FROM='${dir}/from.json'`
      });
      return bash(block).lines;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  it('no line with neither, SAME with the same limits, DIFFERENT when one side has it or the limits differ', () => {
    if (!jq) return;
    const live = { ...NUMBERS, billing: 'on' };
    const none = run(live, NUMBERS);
    expect(none.filter(line => line.includes('teamFunding'))).toEqual([]);
    expect(none.at(-1)).toBe('SITEINPUTS_DONE');
    expect(run({ ...live, teamFunding: FUNDING }, { ...NUMBERS, teamFunding: FUNDING })).toContain('SAME teamFunding');
    expect(run(live, { ...NUMBERS, teamFunding: FUNDING })).toContain('DIFFERENT teamFunding');
    expect(run({ ...live, teamFunding: FUNDING }, NUMBERS)).toContain('DIFFERENT teamFunding');
    expect(run({ ...live, teamFunding: FUNDING }, { ...NUMBERS, teamFunding: { ...FUNDING, maximumDayMicros: 1_000_000 } })).toContain('DIFFERENT teamFunding');
  });
});

/**
 * FUNDCHOICE on a throwaway server: the release table, the current API file and the database stood in for. `sealed` is
 * what the database says is sealed at the file's version (a JSON text, or '' for none); `choice` the current choice.
 */
function fundchoice(state: Readonly<{ file: readonly string[]; sealed: string; choice?: string; txAnswer?: string }>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'main-site-fundchoice-')));
  try {
    writeFileSync(join(dir, 'api-cur.env'), `${state.file.join('\n')}\n`);
    writeFileSync(join(dir, 'a1'), state.sealed);
    writeFileSync(join(dir, 'a2'), state.choice ?? 'none');
    writeFileSync(join(dir, 'tx-answer'), state.txAnswer ?? '5');
    const block = swapped(script('FUNDCHOICE'), {
      'lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }': `lc() { echo '{"releases":[{"label":"cur","state":"CURRENT"},{"label":"old","state":"RETIRED"}]}'; }`,
      'psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }':
        `D='${dir}'; psqlq() { local n; n=$(( $(cat "$D/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$D/n"; printf '%s' "$1" > "$D/q$n"; cat "$D/a$n"; }`,
      'psqltx() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -qXAt -c "$1"; }':
        'psqltx() { printf \'%s\' "$1" > "$D/tx"; cat "$D/tx-answer"; }',
      'E=/etc/debateai-v3-preview/auth-dev-v1': `E='${dir}'`
    });
    const result = bash(block);
    return { ...result, tx: existsSync(join(dir, 'tx')) ? readFileSync(join(dir, 'tx'), 'utf8') : null, sealedQuery: existsSync(join(dir, 'q1')) ? readFileSync(join(dir, 'q1'), 'utf8') : null };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('FUNDCHOICE writes nothing unless the sealed limits are the API file\'s lines, then one transaction as the owning role', () => {
  const FILE = ['PUBLIC_APP_URL=https://dezbatere.ro', 'REGISTER_VERSION=5', 'STAFF_ACCESS_POLICY_VERSION=2', ...operator.teamFundingEnvironmentLines(FUNDING) as string[]];
  const SEALED = JSON.stringify({ registerVersion: 5, sourceRef: operator.TEAM_FUNDING_SOURCE_REF, policy: { enabled: true, funding_policy_version: 1, currency: 'USD',
    maximum_grant_micros: 7_000_000, maximum_day_micros: 2_000_000, maximum_week_micros: 5_000_000, maximum_lifetime_ms: 604_800_000, finish_allowance_bp: 10_000 } });

  it('the same limits: the transaction sets the owning role, writes the version, reads it back and commits; no amount printed', () => {
    if (!jq) return;
    const done = fundchoice({ file: FILE, sealed: SEALED });
    expect(done.lines).toEqual(['the database\'s funding choice names settings version 5 (before: none); new quotas can be given (5.7b, on the site)', 'FUNDCHOICE_DONE']);
    expect(done.sealedQuery).toBe("SELECT coalesce(staff.read_internal_funding_policy_at(5)::text, '')");
    expect(done.tx).toMatch(/^BEGIN; SET LOCAL ROLE debateai_staff_security_owner; INSERT INTO staff\.funding_policy_selection\(singleton, register_version\) VALUES \(true, 5\) ON CONFLICT \(singleton\) DO UPDATE /);
    expect(done.tx).toContain("DO $fund$ BEGIN IF (staff.read_internal_funding_policy()) ->> 'registerVersion' IS DISTINCT FROM '5' THEN RAISE EXCEPTION 'FUNDCHOICE_READ_BACK_REFUSED'; END IF; END $fund$;");
    expect(done.tx!.endsWith(' COMMIT;')).toBe(true);
    for (const line of done.lines) expect(line).not.toMatch(amount);
    // A read-back that does not name the version stops by name.
    expect(fundchoice({ file: FILE, sealed: SEALED, txAnswer: '4' }).last).toBe('FUNDCHOICE_NOT_DONE: the database\'s choice did not read back as settings version 5: ask');
  });

  it.each([
    ['other limits in the file than sealed', { file: [...FILE.filter(line => !line.startsWith('INTERNAL_ALLOWANCE_')), ...operator.teamFundingEnvironmentLines({ ...FUNDING, maximumDayMicros: 1_000_000 }) as string[]], sealed: SEALED },
      'the limits sealed in settings version 5 are not the API file\'s eight lines'],
    ['another source reference in the file', { file: FILE.map(line => line.startsWith('INTERNAL_ALLOWANCE_POLICY_SOURCE_REF=') ? 'INTERNAL_ALLOWANCE_POLICY_SOURCE_REF=test:other' : line), sealed: SEALED },
      'the limits sealed in settings version 5 are not the API file\'s eight lines'],
    ['a version with no team funding sealed', { file: FILE, sealed: '' }, 'settings version 5 has no team funding sealed'],
    ['a file without the lines', { file: FILE.filter(line => !line.startsWith('INTERNAL_ALLOWANCE_')), sealed: SEALED }, 'does not hold INTERNAL_ALLOWANCE_POLICY_VERSION exactly once'],
    ['a doubled line', { file: [...FILE, FILE.at(-1)!], sealed: SEALED }, 'does not hold INTERNAL_ALLOWANCE_POLICY_SOURCE_REF exactly once'],
    ['a choice that does not read', { file: FILE, sealed: SEALED, choice: 'five' }, 'the database\'s choice does not read']
  ])('refuses %s, and never opens the transaction', (_name, state, words) => {
    if (!jq) return;
    const result = fundchoice(state);
    expect(result.last).toMatch(/^FUNDCHOICE_NOT_DONE: /);
    expect(result.last).toContain(words);
    expect(result.tx).toBeNull();
  });
});

describe('FUNDOFF and FUNDCHECK', () => {
  it('FUNDOFF deletes the choice in one transaction as the owning role and reads back none; with no choice it changes nothing', () => {
    const block = script('FUNDOFF');
    const tx = block.split('\n').find(line => line.startsWith('OUT=$(psqltx '))!;
    expect(tx).toContain('BEGIN; SET LOCAL ROLE debateai_staff_security_owner; DELETE FROM staff.funding_policy_selection WHERE singleton;');
    expect(tx).toContain("IF staff.read_internal_funding_policy() IS NOT NULL THEN RAISE EXCEPTION 'FUNDOFF_READ_BACK_REFUSED'");
    expect(block.indexOf('if [ "$CH" = none ]; then')).toBeLessThan(block.indexOf('OUT=$(psqltx '));
  });

  it('FUNDCHECK only reads: no psqltx, no file written, and its verdict lines name the first missing step', () => {
    const block = script('FUNDCHECK');
    expect(block).not.toContain('psqltx');
    for (const line of block.split('\n').filter(line => !line.startsWith('#'))) {
      expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|mv|install|chown|chmod|tee|rm)\s/);
      // A redirect writes a file; a quoted query's comparison (for example `amount_micros > 0`) does not.
      expect(line.replace(/"[^"]*"/g, '""').replace(/2?>\s*\/dev\/null/g, ''), line).not.toMatch(/[^<2&]>{1,2}\s*["$/\w]/);
    }
    for (const words of ['no funding choice (FUNDCHOICE)', 'the funding choice is not this release', 'the team\'s month limit is not set above zero', 'on and usable'])
      expect(block, words).toContain(words);
  });
});
