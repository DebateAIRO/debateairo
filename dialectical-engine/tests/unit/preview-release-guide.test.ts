// Side-by-side spec §12 and "The transition": the preview release guide (deploy/preview-release/v1/README.md) is what the
// operator runs on the live preview server, so its new sections are checked as code here. Each step is one fenced `sh`
// script: `set -euo pipefail`, the release's names file, guards that stop with `<STEP>_NOT_DONE` and `exit 1`, and
// `<STEP>_DONE` as the last line. Every call of a release tool in those sections is handed to that tool's own argument
// parser (with the platform refused, so nothing runs): a flag or a subcommand the tool does not know fails here, not on
// the server. Only the new sections are read; the R19 recipe above them stays as it ran.
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { whatTheCheckReads } from '../support/legalText.js';
import { languagesOwed, PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH } from '../support/pageSentencesOlderThanEnglish.js';
import { LEFTOVER_SEALED_CONTRACTS, PATH_REWRITE_END_GAME_V2_SEALED_CONTRACTS } from '@debateai/story';
import { ENGINE_SEALED_CONTRACT_IDS, engineContractHash } from '../../apps/runner/src/engine-contracts.js';

const read = (path: string) => readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8');
const guide = read('deploy/preview-release/v1/README.md');

const TRANSITION = '## Transition release T (one last drained upload)';
const SIDE_BY_SIDE = '## Side-by-side release (from T+1)';
const WAY_BACK = '### The way back, side by side';
const DRAINED = '### Drained upload on the template layout';
const MAINTENANCE = '### Infrastructure maintenance';
const PAYMENT_MARKS = '### Payment marks: the files and Caddy\'s rule';
const NAMES_LINE = '. /root/preview-archive/rNN-names.sh';

type Block = Readonly<{ lines: readonly string[]; heading: string; start: number }>;

/** The text from `heading` (a whole line) to the next heading of the same or a higher level, fences respected. */
function sectionOf(text: string, heading: string): string {
  const lines = text.split('\n');
  const level = /^#+/.exec(heading)![0].length;
  const at = lines.indexOf(heading);
  if (at < 0) throw new Error(`missing heading: ${heading}`);
  let fenced = false;
  for (let index = at + 1; index < lines.length; index++) {
    if (lines[index]!.startsWith('```')) fenced = !fenced;
    const match = fenced ? null : /^(#+) /.exec(lines[index]!);
    if (match && match[1]!.length <= level) return lines.slice(at, index).join('\n');
  }
  return lines.slice(at).join('\n');
}

/** Every fenced block, with the nearest heading above it (fences respected: a `# comment` inside a block is no heading). */
function blocksOf(text: string): Block[] {
  const lines = text.split('\n');
  const blocks: Block[] = [];
  let heading = '', open: { start: number; body: string[] } | null = null;
  for (const [index, line] of lines.entries()) {
    if (open) {
      if (line.startsWith('```')) { blocks.push(Object.freeze({ lines: Object.freeze(open.body), heading, start: open.start })); open = null; } else open.body.push(line);
      continue;
    }
    if (line.startsWith('```')) { open = { start: index, body: [] }; continue; }
    if (/^#+ /.test(line)) heading = line;
  }
  if (open) throw new Error(`an open fence at line ${open.start + 1}`);
  return blocks;
}

const newSections = guide.slice(Math.max(0, guide.indexOf(`\n${TRANSITION}\n`) + 1));
const sideBySide = sectionOf(guide, SIDE_BY_SIDE);
const drained = sectionOf(guide, DRAINED);
const allBlocks = blocksOf(newSections);
/** A script is a block that stops with `<STEP>_NOT_DONE` or ends with `<STEP>_DONE`. */
const scripts = allBlocks.filter(block => block.lines.some(line => /_NOT_DONE|_DONE\b/.test(line)));
const stepOf = (block: Block) => /^echo ([A-Z][A-Z0-9_]*)_DONE$/.exec(block.lines.at(-1) ?? '')?.[1] ?? null;
const scriptOf = (step: string) => {
  const found = scripts.filter(block => stepOf(block) === step);
  expect(found, step).toHaveLength(1);
  return found[0]!;
};
const code = (line: string) => !line.trimStart().startsWith('#');

/** The steps, in the order the guide runs them. */
const STEPS = Object.freeze([
  'TA0', 'TA1', 'TA8', 'TA_UNITS', 'TA_CADDY', 'TA_ENV', 'TA_OP', 'TB0', 'TB1', 'TB2', 'TB3', 'TB4', 'TB5', 'TB6', 'TB7', 'TB8', 'TB9', 'RBA_T', 'RBB_T',
  'SB1', 'SB1B', 'SB3', 'SB3B', 'SB3C', 'SB4', 'SB5', 'SB5B', 'SB5C', 'SB5D', 'SB5E', 'SB7', 'SB8', 'SB9', 'SB10', 'SB11', 'SB12', 'SB13', 'SB13B', 'LOGOCHECK', 'SB14', 'SB14B', 'SB15', 'CLEARLOOK', 'CLEAR1',
  'WB1', 'WBCOUNT', 'WB2', 'WB3', 'WB4', 'DR1', 'PRECHECK', 'DR2', 'DR3', 'DBBACK', 'DR4', 'DR4AGAIN', 'SWAP', 'DR5', 'DR5RESUME', 'DR6', 'DR6TAIL',
  'AFTERDR6', 'LATELINES', 'DR6AGAIN', 'RBD_A', 'RBD_B', 'AGAINSAME', 'MT1', 'MT2', 'PM1', 'PM2'
  // Run twice at every upload: before the owner's yes, and once more after the switch.
  , 'LINELOOK'
]);
/** The scripts that make the names file (they cannot read it yet). */
const MAKES_NAMES = Object.freeze(['TA0', 'TA1', 'SB1']);

describe('the preview release guide: transition T, side by side, the way back, the drained path (side-by-side spec §11, §12)', () => {
  it('the guide has the transition, side-by-side, way-back and drained-on-templates sections', () => {
    for (const heading of [TRANSITION, SIDE_BY_SIDE, WAY_BACK, DRAINED, MAINTENANCE, PAYMENT_MARKS]) expect(guide.split('\n'), heading).toContain(heading);
    // The new sections come after the R19 recipe's way back, and its intro points to them.
    expect(guide.indexOf(TRANSITION)).toBeGreaterThan(guide.indexOf('### The way back\n'));
    const old = sectionOf(guide, '## A normal release on a hosted base (since R19, 21 October 2026)');
    expect(old).toContain('drained recipe of the old layout');
    for (const name of ['Transition release T (one last drained upload)', 'Side-by-side release (from T+1)', 'Drained upload on the template layout']) expect(old).toContain(name);
    // Spec §12 steps 1 to 15 each have their own heading in the side-by-side section.
    for (let step = 1; step <= 15; step++) expect(sideBySide, `SB${step}`).toMatch(new RegExp(`\\n### SB${step}\\. `));
    // Every step of the order has exactly one script, in the guide's order.
    expect(scripts.map(stepOf)).toEqual([...STEPS]);
  });

  it('every script in them starts with set -euo pipefail and ends with its _DONE line', () => {
    expect(scripts.length).toBe(STEPS.length);
    for (const block of scripts) {
      const step = stepOf(block);
      expect(step, `block at line ${block.start + 1}`).not.toBeNull();
      expect(block.lines[0], `${step}`).toBe('set -euo pipefail');
      if (!MAKES_NAMES.includes(step!)) expect(block.lines[1], `${step}`).toBe(NAMES_LINE);
      for (const line of block.lines) {
        // Every stop names its own step and leaves the script on the same line.
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${step}: ${line}`).toBe(step);
        if (line.includes('_NOT_DONE')) expect(line, `${step}: ${line}`).toMatch(/exit 1/);
        for (const match of line.matchAll(/\becho "?([A-Z][A-Z0-9_]*)_(DONE|SKIPPED)\b/g)) if (!match[1]!.endsWith('_NOT')) expect(match[1], `${step}: ${line}`).toBe(step);
      }
    }
  });

  it('every nat call is captured and tested, never chained', () => {
    let calls = 0;
    for (const block of allBlocks) {
      for (const [index, line] of block.lines.entries()) {
        if (!code(line) || !/(^|[^\w-])nat\s/.test(line)) continue;
        calls += 1;
        expect(line, line).toMatch(/^\s*OUT=\$\(nat "[^"]+"\); echo "nat: \$OUT"$/);
        expect(line).not.toMatch(/nat [^\n]*&&/);
        expect(block.lines.slice(index + 1).some(later => later.includes('[ "$OUT" = "exit 0" ]')), line).toBe(true);
      }
    }
    // T and side by side each run the plan, the migrations, the publish and the first proof; the drained path too.
    expect(calls).toBeGreaterThanOrEqual(11);
  });

  it('R21: SB4 and SB7 refuse, before anything is written, when the postgres administrator cannot reach the hatchet database; TA0 prints it', () => {
    const admin = `runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d hatchet -XAt -c 'SELECT 1' >/dev/null`;
    const fix = "'local postgres,debateai postgres peer map=preview_root' becomes 'local postgres,debateai,hatchet postgres peer map=preview_root'";
    for (const step of ['SB4', 'SB7']) {
      const lines = scriptOf(step).lines;
      const count = lines.findIndex(line => line.startsWith('HC=$(psqlq "SELECT count(*) FROM pg_database WHERE datname = \'hatchet\'")') && line.includes(`${step}_NOT_DONE`));
      const check = lines.findIndex(line => line.startsWith(`if [ "$HC" = 1 ]; then ${admin} || { echo "${step}_NOT_DONE: the postgres administrator cannot connect to the hatchet database`));
      // The count, then the check on the next line (after the names line and the step's own settings).
      expect(count, step).toBeGreaterThan(1);
      expect(check, step).toBe(count + 1);
      // The refusal names the pg_hba change R21 made, and the owner's yes it needs.
      expect(lines[check], step).toContain(fix);
      expect(lines[check], step).toContain('pg_hba_file_rules');
      expect(lines[check], step).toContain("the owner's yes first");
    }
    // SB7 checks before it makes its folder; SB4 before the release check.
    const sb7 = scriptOf('SB7').lines;
    expect(sb7.findIndex(line => line.startsWith('if [ "$HC" = 1 ]'))).toBeLessThan(sb7.indexOf('install -d -o root -g root -m 0700 "$OB"'));
    const sb4 = scriptOf('SB4').lines;
    expect(sb4.findIndex(line => line.startsWith('if [ "$HC" = 1 ]'))).toBeLessThan(sb4.findIndex(line => line.includes('lc release-check.mjs check')));
    // TA0 (read-only) prints whether the administrator gets in, right after where Hatchet's database lives.
    const ta0 = scriptOf('TA0').lines;
    const where = ta0.findIndex(line => line.includes('HATCHET_DATABASE_IN_THIS_CLUSTER yes'));
    expect(ta0[where + 1]).toBe(`if grep -qx hatchet "$P/pg-databases"; then if ${admin} 2>&1; then echo "HATCHET_DATABASE_ADMIN_CONNECT yes"; else echo "HATCHET_DATABASE_ADMIN_CONNECT no"; fi; fi`);
    expect(sectionOf(guide, '### TA0. Preflight and captures').replace(/\s+/g, ' ')).toContain('`HATCHET_DATABASE_ADMIN_CONNECT no` means');
    // SB7 records what R21 needed: both server fixes, and that the tool now takes the empty postgres database.
    const sb7Section = sectionOf(guide, '### SB7. The online backup').replace(/\s+/g, ' ');
    expect(sb7Section).toContain('**What R21 needed (23 October 2026).**');
    expect(sb7Section).toContain('`local postgres,debateai,hatchet postgres peer map=preview_root`');
    expect(sb7Section).toContain('COMMENT ON SCHEMA public');
    expect(sb7Section).toContain('`listingValid`');
  });

  it('the transition\'s drain guard counts waiting debates', () => {
    const tb1 = scriptOf('TB1').lines;
    const guard = '[ "$(psqlq "SELECT count(*) FROM core.run_waiting_v")" = 0 ] || { echo "TB1_NOT_DONE: a debate is waiting in line (nothing was stopped): ask"; exit 1; }';
    expect(tb1).toContain(guard);
    // The guard comes before the first stop.
    expect(tb1.indexOf(guard)).toBeLessThan(tb1.findIndex(line => line.includes('systemctl stop')));
    expect(scriptOf('TA0').lines.join('\n')).toContain('core.run_waiting_v');
  });

  it('the online backup comes before the migrations, and side by side never makes a cold copy', () => {
    const sb7 = scriptOf('SB7').lines.join('\n'), sb8 = scriptOf('SB8').lines.join('\n');
    expect(sb7).toContain('lc backup.mjs --online "$OB" --env "$E/api-$OLABEL.env" --env "$E/runner-$OLABEL.env"');
    expect(sb8).toContain('--operation apply-and-plan');
    // SB8 refuses unless the online backup's sums check out.
    expect(sb8.indexOf('sha256sum -c --quiet online.sha256')).toBeGreaterThan(-1);
    expect(sb8.indexOf('sha256sum -c --quiet online.sha256')).toBeLessThan(sb8.indexOf('--operation apply-and-plan'));
    expect(sideBySide.indexOf('lc backup.mjs --online')).toBeLessThan(sideBySide.indexOf('--operation apply-and-plan'));
    const withoutDrained = sideBySide.replace(drained, '');
    for (const cold of ['pg18-v3-preview-cold.tgz', 'systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql', 'tar -C "$PGP"']) expect(withoutDrained, cold).not.toContain(cold);
  });

  it('caddy is restarted, never reloaded, and its env file is loaded with systemd-run', () => {
    const cad = 'cad() { systemd-run --quiet --pipe --wait --collect -p EnvironmentFile=/etc/debateai-v3-preview/public/caddy.env /usr/bin/caddy "$@"; }';
    for (const step of ['TA1', 'SB1']) expect(scriptOf(step).lines, step).toContain(cad);
    let restarts = 0, validations = 0;
    for (const block of allBlocks) {
      for (const line of block.lines.filter(code)) {
        expect(line, line).not.toMatch(/reload caddy|caddy reload|systemctl reload/);
        expect(line, line).not.toMatch(/\bcaddy (validate|adapt|run|start)\b/);
        expect(line, line).not.toMatch(/(^|[\s;&|])(\.|source) \S*caddy\.env/);
        if (/systemctl restart caddy/.test(line)) restarts += 1;
        if (/\bcad (validate|adapt) /.test(line)) validations += 1;
      }
    }
    expect(restarts).toBeGreaterThanOrEqual(2);
    expect(validations).toBeGreaterThanOrEqual(2);
  });

  it('the public route refuses /readyz: TA-caddy checks the adapted route and TB7 the live answer (final fix wave W2)', () => {
    const ta = scriptOf('TA_CADDY').lines.join('\n'), tb7 = scriptOf('TB7').lines;
    expect(ta).toContain('[ "$PR" = "static_response 404" ] || { echo "TA_CADDY_NOT_DONE:');
    // The handler order check leaves out only that one route; everything else must still match the live file.
    expect(ta).toContain('select([.match[]?.path[]?] != ["/readyz"])');
    const rp = tb7.findIndex(line => line.startsWith("RP=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://v3-preview.dezbatere.ro/readyz"));
    expect(rp).toBeGreaterThan(-1);
    expect(tb7[rp + 1]).toMatch(/^\[ "\$RP" = 404 \] \|\| back /);
  });

  it('after a reboot or a runner crash during a drain: status stops the steps, and SB14b starts the draining runner, then the current one (final fix wave X1)', () => {
    const sb14b = scriptOf('SB14B').lines;
    const gates = sb14b.findIndex(line => line.includes('jq -r .state)" = active ]') && line.includes('SB14B_NOT_DONE'));
    const loop = sb14b.indexOf('for RL in "$OLABEL" "$LABEL"; do');
    expect(gates).toBeGreaterThan(-1);
    expect(gates).toBeLessThan(loop);
    expect(sb14b).toContain('  systemctl start "$RU" || echo "systemctl start $RU returned non-zero"');
    expect(sb14b.join('\n')).not.toContain('systemctl stop');
    expect(sb14b.at(-2)).toMatch(/^\[ "\$SX" = 0 \] \|\| \{ echo "\$ST"; echo "SB14B_NOT_DONE: /);
    expect(sideBySide).toContain('\n### SB14b. After a reboot or a runner crash during a drain\n');
    // Every status read stops on a bad list (exit 2), except the two rollbacks that start that very runner first, SB14b
    // itself, and TB9 and DR2 (which only read a field and go on).
    const allowed = new Map([['WB2', '"$OLABEL"'], ['WB3', '"$LABEL"']]);
    for (const block of scripts) {
      const step = stepOf(block)!;
      for (const line of block.lines.filter(code)) {
        if (!line.includes('lc release-check.mjs status')) continue;
        if (step === 'TB9' || step === 'DR2') continue;
        if (allowed.has(step) || step === 'SB14B') {
          expect(line, step).toBe('SX=0; ST=$(lc release-check.mjs status 2>&1) || SX=$?');
          if (allowed.has(step)) expect(block.lines.join('\n'), step).toContain(`[.bad[].label] | unique | join(" ")' <<<"$ST" 2>/dev/null)" = ${allowed.get(step)} ]; }`);
          continue;
        }
        expect(line.startsWith(`ST=$(lc release-check.mjs status 2>&1) || { echo "$ST"; echo "${step}_NOT_DONE: release-check.mjs status refused, or its bad list names a draining runner stopped with open work`), `${step}: ${line}`).toBe(true);
      }
    }
  });

  it('the drain names the runner lines: a call in flight waits for the forced stop, a standing request claims nothing (integration M4)', () => {
    const paragraphOf = (text: string, needle: string) => text.split('\n\n').find(paragraph => paragraph.includes(needle)) ?? '';
    const sb14 = sectionOf(guide, '### SB14. Later: the old release retired, and its receipt');
    const sb14b = sectionOf(guide, '### SB14b. After a reboot or a runner crash during a drain');
    // R1: after the 20-minute settle a model call may still run; the runner then does not retire, and root's forced stop
    // (25 minutes after the backstop's request) ends it and re-opens a gate it halted.
    for (const [name, section] of [['SB14', sb14], ['SB14b', sb14b]] as const) {
      const inFlight = paragraphOf(section, '`RUNNER_BACKSTOP_CALL_IN_FLIGHT`');
      expect(inFlight, name).toMatch(/25\s+minutes/);
      expect(inFlight, name).toMatch(/forced\s+stop/);
    }
    // X2: a runner started under a standing retire request claims nothing and goes straight to the backstop.
    expect(paragraphOf(sb14b, '`RETIRE_REQUEST_STANDING`')).toMatch(/claims\s+nothing/);
  });

  it('the N-1 baseline names the live release after TB9 and after SB13b, and SB4 checks it (final fix wave A2)', () => {
    for (const [heading, before, after] of [['### TB10. ', '### TB9. ', '### The way back from T'], ['### SB13c. ', '### SB13b. ', '### SB14. ']] as const) {
      const at = newSections.indexOf(`\n${heading}`);
      expect(at, heading).toBeGreaterThan(newSections.indexOf(`\n${before}`));
      expect(at, heading).toBeLessThan(newSections.indexOf(`\n${after}`));
      const section = sectionOf(guide, guide.split('\n').find(line => line.startsWith(heading))!);
      expect(section).toContain(`jq --arg c "$REV" --arg r "$LABEL" '.commit = $c | .reason = $r | .knownRed = []' dialectical-engine/tests/n1-baseline.json`);
      expect(section).toContain('[ "$(node dialectical-engine/tools/n1-baseline.mjs commit)" = "$REV" ]');
      expect(section).toContain('git push -u origin "chore/n1-baseline-$NN" && gh pr create --base dev');
      // On the Mac: not a server script (no names file, no step guards).
      expect(section).not.toMatch(/_NOT_DONE|_DONE\b|rNN-names\.sh/);
      // Integration M10: a failed read-back never commits (the commit is chained to it, never on a line of its own).
      expect(section).toContain('[ "$(node dialectical-engine/tools/n1-baseline.mjs commit)" = "$REV" ] && git diff --stat'
        + ' && git add dialectical-engine/tests/n1-baseline.json && git commit -m "chore(n1): the N-1 baseline names $LABEL ($NN)"');
      expect(section.split('\n').filter(line => line.startsWith('git add '))).toEqual([]);
    }
    const sb4 = sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB4. '))!);
    expect(sb4).toContain('`N1_BASELINE`');
    expect(sb4).toContain('`N1_BASELINE` fails with `set the N-1 baseline first`');
  });

  it('SB8 accepts the old ledger plus the database-ahead file\'s steps it did not hold yet: the abort-then-fix sequence (final fix wave A1)', () => {
    const sb8 = scriptOf('SB8').lines;
    const pick = (prefix: string) => { const found = sb8.filter(line => line.startsWith(prefix)); expect(found, prefix).toHaveLength(1); return found[0]!; };
    const steps = pick('NEWSTEPS=$(for M in $(jq -r \'.steps[].name\' "$DA")'), top = pick('TOP=$('), check = pick('[ "$LEDGER" = "$(( ${LEDGER0%%|*} + ');
    expect(sb8.indexOf(steps)).toBeLessThan(sb8.findIndex(line => line.startsWith('OUT=$(nat ')));
    expect(sb8.join('\n')).not.toContain('grep -c . "$S/new-migrations.txt"');
    // The three lines, run by bash with the database as a list of names (psqlq answers the one count they ask).
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb8-'));
    try {
      const ledger = (before: string[], newer: string[], after: string[]) => {
        writeFileSync(join(dir, 'before'), `${before.join('\n')}\n`);
        writeFileSync(join(dir, 'da.json'), JSON.stringify({ steps: newer.map(name => ({ name })) }));
        const summary = (names: string[]) => `${names.length}|${[...names].sort().at(-1)}`;
        const script = ['set -euo pipefail', `D='${dir}'; DA="$D/da.json"; LEDGER0='${summary(before)}'; LEDGER='${summary(after)}'`,
          `psqlq() { N=$(printf '%s' "$1" | sed -n "s/.*name = '\\(.*\\)'.*/\\1/p"); if grep -qxF "$N" "$D/before"; then echo 1; else echo 0; fi; }`,
          steps, top, check, 'echo LEDGER_OK'].join('\n');
        try { return execFileSync('bash', ['-c', script], { encoding: 'utf8' }).trim(); } catch (error) { return String((error as { stdout?: string }).stdout ?? '').trim(); }
      };
      const OLD = ['0121_engine_verdict.sql', '0122_engine_map_check.sql', '0123_side_by_side_releases.sql'];
      // A plain upload: one new step.
      expect(ledger(OLD, ['0124_a.sql'], [...OLD, '0124_a.sql'])).toBe('LEDGER_OK');
      // T+1 applied 0124 and was rolled back; the fix release keeps 0124 and adds 0125: only 0125 is new to the ledger.
      expect(ledger([...OLD, '0124_a.sql'], ['0124_a.sql', '0125_b.sql'], [...OLD, '0124_a.sql', '0125_b.sql'])).toBe('LEDGER_OK');
      // A step that did not land, or one the file does not name, still stops SB8.
      expect(ledger(OLD, ['0124_a.sql', '0125_b.sql'], [...OLD, '0124_a.sql'])).toMatch(/^SB8_NOT_DONE: the ledger is not the old one plus exactly/);
      expect(ledger(OLD, ['0124_a.sql'], [...OLD, '0124_a.sql', '0125_b.sql'])).toMatch(/^SB8_NOT_DONE: /);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('TA-units counts the multi-valued properties and stops on a one-value property printed twice, before the downtime (final fix wave S5)', async () => {
    const templates = await import('../../deploy/' + 'preview-lifecycle/v1/unit-templates.mjs');
    const lines = scriptOf('TA_UNITS').lines;
    const one = /^ONE='([A-Za-z ]+)'$/.exec(lines.find(line => line.startsWith('ONE=')) ?? '')?.[1]?.split(' ');
    // Exactly what compare reads with one value each: Id, LoadState and the compared properties minus the five lists.
    expect(one).toEqual(['Id', 'LoadState', ...templates.COMPARED_PROPERTIES.filter((name: string) => !templates.MULTI_VALUED_PROPERTIES.includes(name))]);
    expect(lines.join('\n')).toContain(`for K in ${templates.MULTI_VALUED_PROPERTIES.join(' ')}; do`);
    const guard = lines.findIndex(line => line.includes('TA_UNITS_NOT_DONE: $SVC.show holds a one-value property twice'));
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(lines.findIndex(line => line.startsWith('install -d -o root -g root -m 0700 "$S/templates"')));
  });

  it('the stale-lock line\'s pgrep cannot match its own shell (final fix wave S7)', () => {
    const lines = allBlocks.flatMap(block => block.lines).filter(line => code(line) && line.includes('pgrep'));
    // DR2's look for a running system upgrade is the one other pgrep, in the same bracket form, and it names the upgrade
    // program's own path, so the always-running shutdown helper (/usr/share/unattended-upgrades/...) does not match.
    const upgrade = scriptOf('DR2').lines.find(line => line.includes('pgrep'))!;
    expect(upgrade).toBe("! pgrep -f '[/]usr/bin/unattended-upgrade' > /dev/null || { echo \"DR2_NOT_DONE: an unattended upgrade of the system runs now (nothing was stopped): wait until it has finished, then DR2 again\"; exit 1; }");
    const upgradePattern = new RegExp(/'([^']+)'/.exec(upgrade)![1]!);
    expect(upgradePattern.test('/usr/bin/python3 /usr/bin/unattended-upgrade')).toBe(true);
    expect(upgradePattern.test('/usr/bin/python3 /usr/share/unattended-upgrades/unattended-upgrade-shutdown --wait-for-signal')).toBe(false);
    expect(upgradePattern.test(`bash -c ${upgrade}`)).toBe(false);
    expect(lines.filter(line => line !== upgrade)).toEqual(["pgrep -f '[r]elease-switch.mjs' || mv /etc/debateai-v3-preview/lifecycle/release-switch.lock \"/root/preview-archive/release-switch.lock.stale-$(date -u +%Y%m%dT%H%M%SZ)\""]);
    // pgrep -f matches its pattern (an extended regex) against every process's whole command line: the bracket form
    // finds a running switch, but not the shell that runs this line (`bash -c "<line>"`); the plain name found both.
    const switchProcess = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node /opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1/release-switch.mjs switch --finish --to a-v1 --from b-v1';
    const pattern = /^pgrep -f '([^']+)'/.exec(lines[0]!)![1]!;
    expect(new RegExp(pattern).test(switchProcess)).toBe(true);
    expect(new RegExp(pattern).test(`bash -c ${lines[0]}`)).toBe(false);
    expect(new RegExp('release-switch.mjs').test('bash -c pgrep -f release-switch.mjs || mv …')).toBe(true);
  });

  it('the caddy step restores the old file on a failed check', () => {
    const tb7 = scriptOf('TB7').lines;
    const restoreLine = 'install -o root -g root -m 0644 "$S/Caddyfile.before-two-slot" "$C.new"';
    const back = tb7.findIndex(line => line.startsWith('back() {'));
    expect(back).toBeGreaterThan(-1);
    // The one way out after the new file is in: the old file back, Caddy restarted, and only then the stop line.
    expect(tb7[back]!.indexOf(restoreLine)).toBeGreaterThan(-1);
    expect(tb7[back]!.indexOf(restoreLine)).toBeLessThan(tb7[back]!.indexOf('systemctl restart caddy'));
    expect(tb7[back]!.indexOf('systemctl restart caddy')).toBeLessThan(tb7[back]!.indexOf('TB7_NOT_DONE'));
    // The old file is kept before the new one goes in, and every check after that goes through the restore.
    const install = tb7.findIndex(line => line.startsWith('install -o root -g root -m 0644 "$S/Caddyfile.two-slot" "$C.new"'));
    expect(tb7.findIndex(line => line.startsWith('cp -p "$C" "$S/Caddyfile.before-two-slot"'))).toBeLessThan(install);
    expect(back).toBeLessThan(install);
    const afterInstall = tb7.slice(install, -1);
    expect(afterInstall.filter(line => / \|\| back /.test(line)).length).toBeGreaterThanOrEqual(8);
    for (const line of afterInstall) {
      expect(line, line).not.toContain('_NOT_DONE');
      if (/\] \|\||cmp -s [^|]*\|\|/.test(line)) expect(line, line).toMatch(/\|\| back /);
    }
  });

  it('the payment marks: PM2 runs the marks command inside the maintenance flag and restores the old file on a failed check', async () => {
    const { PAYMENT_MARKS: MARKS } = await import('../../deploy/' + 'preview-release/v1/caddy-slots.mjs');
    // SB1's names file defines cslots exactly as TA1's does: the new release's own tool (it knows add-payment-marks).
    const cslots = 'cslots() { /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$CAPI/dialectical-engine/deploy/preview-release/v1/caddy-slots.mjs" "$@"; }';
    for (const step of ['TA1', 'SB1']) expect(scriptOf(step).lines, step).toContain(cslots);
    expect(read('deploy/preview-release/v1/caddy-slots.mjs')).toContain('add-payment-marks');
    // The section comes right after the maintenance scripts, and PM1 and PM2 use the folder the tool's rule serves.
    expect(guide.indexOf(`\n${PAYMENT_MARKS}\n`)).toBeGreaterThan(guide.indexOf(`\n${MAINTENANCE}\n`));
    for (const step of ['PM1', 'PM2']) expect(scriptOf(step).lines, step).toContain(`PMD=${MARKS.folder}`);
    const pm2 = scriptOf('PM2').lines;
    const flag = pm2.findIndex(line => line.startsWith('[ -e /etc/debateai-v3-preview/lifecycle/maintenance-pending ] ||') && line.includes('PM2_NOT_DONE'));
    const knows = pm2.findIndex(line => line.startsWith('grep -q \'add-payment-marks\' "$CAPI/dialectical-engine/deploy/preview-release/v1/caddy-slots.mjs" ||') && line.includes('PM2_NOT_DONE'));
    const run = pm2.findIndex(line => line.startsWith('TR=$(cslots add-payment-marks --in "$C" --out "$S/Caddyfile.payment-marks" 2>&1) || {'));
    expect(flag).toBeGreaterThan(-1);
    expect(knows).toBeGreaterThan(flag);
    expect(run).toBeGreaterThan(knows);
    // Before anything changes, the site answers 200 at the edge.
    const healthy = pm2.findIndex(line => line.startsWith('[ "${EK%% *}" = 200 ] || {') && line.includes('PM2_NOT_DONE: the site is not healthy before PM2'));
    expect(pm2[healthy - 1]).toMatch(/^EK=\$\(edgekey\); /);
    expect(healthy).toBeGreaterThan(knows);
    // The copy of the live file is taken before the tool reads it, after the guard that no earlier copy exists.
    const fresh = pm2.findIndex(line => line.startsWith('[ ! -e "$S/Caddyfile.payment-marks" ] && [ ! -e "$S/Caddyfile.before-payment-marks" ] ||'));
    const copy = pm2.findIndex(line => line.startsWith('cp -p "$C" "$S/Caddyfile.before-payment-marks"'));
    expect(healthy).toBeLessThan(fresh);
    expect(fresh).toBeLessThan(copy);
    expect(copy).toBeLessThan(run);
    // The refusal never claims the rule is in place: the live file merely mentions payment-marks.
    expect(pm2[run]).toContain('CADDY_ALREADY_PAYMENT_MARKS: the live file mentions payment-marks already');
    // The handler order leaves out exactly the marks route, with TA-caddy's filter; one route serves the three paths.
    const text = pm2.join('\n');
    expect(text).toContain(`PMJ='${JSON.stringify(MARKS.files.map((file: string) => `/payment-marks/${file}`))}'`);
    expect(text).toContain('select([.match[]?.path[]?] != $m)');
    const restoreLine = 'install -o root -g root -m 0644 "$S/Caddyfile.before-payment-marks" "$C.new"';
    const back = pm2.findIndex(line => line.startsWith('back() {'));
    expect(back).toBeGreaterThan(-1);
    // The one way out after the new file is in: the old file back, Caddy restarted, and only then the stop line.
    expect(pm2[back]!.indexOf(restoreLine)).toBeGreaterThan(-1);
    expect(pm2[back]!.indexOf(restoreLine)).toBeLessThan(pm2[back]!.indexOf('systemctl restart caddy'));
    expect(pm2[back]!.indexOf('systemctl restart caddy')).toBeLessThan(pm2[back]!.indexOf('PM2_NOT_DONE'));
    const install = pm2.findIndex(line => line.startsWith('install -o root -g root -m 0644 "$S/Caddyfile.payment-marks" "$C.new"'));
    expect(copy).toBeLessThan(install);
    expect(run).toBeLessThan(install);
    // Right before the install: the live file is still the copy back() restores, or nothing is installed.
    expect(pm2[install - 1]).toBe('cmp -s "$C" "$S/Caddyfile.before-payment-marks" || { echo "PM2_NOT_DONE: the live Caddyfile changed during PM2 (nothing changed): ask"; exit 1; }');
    expect(back).toBeLessThan(install);
    const afterInstall = pm2.slice(install, -1);
    expect(afterInstall.filter(line => / \|\| back /.test(line)).length).toBeGreaterThanOrEqual(7);
    for (const line of afterInstall) {
      expect(line, line).not.toContain('_NOT_DONE');
      if (/\] \|\||cmp -s [^|]*\|\|/.test(line)) expect(line, line).toMatch(/\|\| back /);
    }
    // The marks sit behind the password: without it, visa.svg answers 401 like the site.
    const vc = pm2.findIndex(line => line.startsWith("VC=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://v3-preview.dezbatere.ro/payment-marks/visa.svg"));
    expect(vc).toBeGreaterThan(install);
    expect(pm2[vc + 1]).toMatch(/^\[ "\$VC" = 401 \] \|\| back /);
    // The owner's yes names PM2, and the first time runs it between MT1 and MT2.
    expect(sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB6. '))!)).toContain('- the Caddy payment-marks rule (PM2), when this upload adds it.');
    expect(sectionOf(guide, PAYMENT_MARKS)).toMatch(/MT1, PM2, MT2/);
    // The order table has the marks window after the yes, and a stopped PM2 never lets the list reach SB7.
    const row = '| MT1, PM2, MT2 | only the first upload that lists the marks: Caddy\'s rule (see "Payment marks: the files and Caddy\'s rule") | up (one Caddy restart, about a second) | PM2 puts the old Caddyfile back itself |';
    const table = sideBySide.split('\n');
    expect(table.indexOf(row)).toBe(table.findIndex(line => line.startsWith('| SB6 |')) + 1);
    expect(sectionOf(guide, PAYMENT_MARKS).replace(/\s+/g, ' ')).toContain('If PM2 stops, do not go on to SB7 (or DR2) with the list in place: run PM2 again once the cause is fixed');
    expect(sectionOf(guide, PAYMENT_MARKS).replace(/\s+/g, ' ')).toContain('If it does not show, stop here, before SB7 (or DR2), and ask.');
  });

  it('SB10 and DR5 make no launch plan while the ui file names marks that Caddy does not serve', async () => {
    const { PAYMENT_MARKS: MARKS } = await import('../../deploy/' + 'preview-release/v1/caddy-slots.mjs');
    const matcher = `@paymentMarks path ${MARKS.files.map((file: string) => `/payment-marks/${file}`).join(' ')}`;
    expect(read('deploy/preview-release/v1/caddy-slots.mjs')).toContain('`@paymentMarks path ${');
    for (const step of ['SB10', 'DR5']) {
      const lines = scriptOf(step).lines;
      const guard = `if grep -q '^PAYMENT_MARKS_AVAILABLE=' "$E/ui-$LABEL.env"; then grep -qF '${matcher}' "$C" || { echo "${step}_NOT_DONE: ui-$LABEL.env names payment marks but Caddy does not serve them (PM2 first, or put $S/ui-$LABEL.env.before-marks back); nothing changed"; exit 1; }; fi`;
      const at = lines.indexOf(guard);
      expect(at, step).toBeGreaterThan(-1);
      const firstPlan = lines.findIndex(line => line.startsWith('rel launch-plan '));
      expect(firstPlan, step).toBeGreaterThan(at);
      // Before anything changes: no put, publish, pin or stage comes before it.
      for (const line of lines.slice(0, at).filter(code)) expect(line, `${step}: ${line}`).not.toMatch(/^(rel |put |OUT=|PIN=|SG=)/);
    }
    // The guard reads the line through bash: a ui file with the list and a Caddyfile without the rule stops, and
    // either a Caddyfile with the rule or a ui file without the list goes on.
    const guard = scriptOf('SB10').lines.find(line => line.startsWith("if grep -q '^PAYMENT_MARKS_AVAILABLE='"))!;
    const dir = mkdtempSync(join(tmpdir(), 'guide-marks-guard-'));
    try {
      const run = (ui: string, caddy: string) => {
        writeFileSync(join(dir, 'ui-rX.env'), ui); writeFileSync(join(dir, 'Caddyfile'), caddy);
        try { return execFileSync('bash', ['-c', ['set -euo pipefail', `E='${dir}'; C='${dir}/Caddyfile'; S='${dir}'; LABEL=rX`, guard, 'echo GUARD_OK'].join('\n')], { encoding: 'utf8' }).trim(); } catch (error) { return String((error as { stdout?: string }).stdout ?? '').trim(); }
      };
      expect(run('PORT=3200\nPAYMENT_MARKS_AVAILABLE=visa\n', 'v3-preview.dezbatere.ro {\n}\n')).toMatch(/^SB10_NOT_DONE: /);
      expect(run('PORT=3200\nPAYMENT_MARKS_AVAILABLE=visa\n', `v3-preview.dezbatere.ro {\n\t${matcher}\n}\n`)).toBe('GUARD_OK');
      expect(run('PORT=3200\n', 'v3-preview.dezbatere.ro {\n}\n')).toBe('GUARD_OK');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('PM1 copies only an SVG with no script in it, and its marks list is built without ending the script', () => {
    const pm1 = scriptOf('PM1').lines;
    const unsafe = pm1.find(line => line.trimStart().startsWith("if grep -qiE '<script|javascript:|<foreignObject|[[:space:]]on[a-z]+[[:space:]]*=' \"$F\"; then echo \"PM1_NOT_DONE: "))!;
    expect(unsafe).toBeDefined();
    // `[ … ] && printf` inside $(…) ends a set -e script when the test is false: the list is built with an if.
    for (const line of pm1.filter(code)) expect(line, line).not.toMatch(/\$\([^)]*\] && printf/);
    expect(pm1.join('\n')).toContain('524288');
    const dir = mkdtempSync(join(tmpdir(), 'guide-pm1-'));
    try {
      const check = (svg: string) => {
        writeFileSync(join(dir, 'mark.svg'), svg);
        try { return execFileSync('bash', ['-c', ['set -euo pipefail', `F='${join(dir, 'mark.svg')}'`, unsafe.trim(), 'echo SVG_OK'].join('\n')], { encoding: 'utf8' }).trim(); } catch (error) { return String((error as { stdout?: string }).stdout ?? '').trim(); }
      };
      expect(check('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe('SVG_OK');
      for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
        // XML allows spaces around `=`: the handler is still refused.
        '<svg xmlns="http://www.w3.org/2000/svg" onload = "alert(1)"/>',
        '<svg xmlns="http://www.w3.org/2000/svg"><a href="JavaScript:alert(1)"/></svg>', '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject/></svg>']) expect(check(bad), bad).toMatch(/^PM1_NOT_DONE: /);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('SB5b adds the list only to a release whose website knows it, before its launch plans, with the files in place', () => {
    const sb5b = scriptOf('SB5B').lines;
    expect(sideBySide.indexOf('\n### SB5b. ')).toBeGreaterThan(sideBySide.indexOf('\n### SB5. '));
    expect(sideBySide.indexOf('\n### SB5b. ')).toBeLessThan(sideBySide.indexOf('\n### SB6. '));
    const at = (needle: string) => { const found = sb5b.findIndex(line => line.includes(needle) && line.includes('SB5B_NOT_DONE')); expect(found, needle).toBeGreaterThan(-1); return found; };
    // The website of a release starts from its own UI folder: that folder's environment.mjs must admit the setting.
    const knows = at('grep -q "\'PAYMENT_MARKS_AVAILABLE\'" "$CUI/dialectical-engine/deploy/preview-auth-dev/v1/environment.mjs"');
    expect(read('deploy/preview-auth-dev/v1/environment.mjs')).toContain("'PAYMENT_MARKS_AVAILABLE'");
    const plans = at('[ ! -e "$ART/ui-launch.json" ]');
    const files = at('[ -f "$PMD/$M.svg" ]');
    const form = at("grep -qxE '(netopia|visa|mastercard)(,(netopia|visa|mastercard)){0,2}'");
    const repeat = at('uniq -d');
    const edit = sb5b.findIndex(line => line.startsWith('cp -p "$U" "$S/ui-$LABEL.env.before-marks"'));
    const moved = sb5b.findIndex(line => line.startsWith('mv "$U.new" "$U"'));
    const same = sb5b.findIndex(line => line.startsWith('lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" ||'));
    for (const guard of [knows, plans, files, form, repeat]) expect(guard).toBeLessThan(edit);
    expect(edit).toBeLessThan(moved);
    expect(moved).toBeLessThan(same);
    // The list's form, run by bash: what the test site's check (UI_PAYMENT_MARKS_AVAILABLE) calls OK, and nothing else.
    const marks = (value: string) => {
      try { return execFileSync('bash', ['-c', ['set -euo pipefail', `MARKS='${value}'`, sb5b[form], sb5b[repeat], 'echo MARKS_OK'].join('\n')], { encoding: 'utf8' }).trim(); } catch (error) { return String((error as { stdout?: string }).stdout ?? '').trim(); }
    };
    for (const good of ['visa', 'visa,mastercard', 'mastercard,netopia,visa']) expect(marks(good), good).toBe('MARKS_OK');
    for (const bad of ['', 'visa,visa', 'amex', 'visa,', 'Visa', 'visa, mastercard', 'netopia,visa,mastercard,visa']) expect(marks(bad), bad).toMatch(/^SB5B_NOT_DONE: /);
    // An empty value is refused by the settings reader: no marks means no line. The drained path edits after DR1.
    expect(sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB5b. '))!)).toMatch(/leave the\s+line out/);
    expect(drained).toContain('To change the payment marks on this path, run SB5b right after DR1.');
  });

  it('SB5d adds NETOPIA\'s logo id only to a release whose website knows it, before its launch plans, in the id\'s form', () => {
    const sb5d = scriptOf('SB5D').lines;
    expect(sideBySide.indexOf('\n### SB5d. ')).toBeGreaterThan(sideBySide.indexOf('\n### SB5c. '));
    expect(sideBySide.indexOf('\n### SB5d. ')).toBeLessThan(sideBySide.indexOf('\n### SB6. '));
    const at = (needle: string) => { const found = sb5d.findIndex(line => line.includes(needle) && line.includes('SB5D_NOT_DONE')); expect(found, needle).toBeGreaterThan(-1); return found; };
    // The website of a release starts from its own UI folder: that folder's environment.mjs must admit the setting.
    const knows = at('grep -q "\'NETOPIA_LOGO_ID\'" "$CUI/dialectical-engine/deploy/preview-auth-dev/v1/environment.mjs"');
    expect(read('deploy/preview-auth-dev/v1/environment.mjs')).toContain("'NETOPIA_LOGO_ID'");
    const plans = at('[ ! -e "$ART/ui-launch.json" ]');
    const form = at("grep -qxE '[0-9]{1,12}'");
    const before = at('[ ! -e "$S/ui-$LABEL.env.before-logo" ]');
    const edit = sb5d.findIndex(line => line.startsWith('cp -p "$U" "$S/ui-$LABEL.env.before-logo"'));
    const moved = sb5d.findIndex(line => line.startsWith('mv "$U.new" "$U"'));
    const same = sb5d.findIndex(line => line.startsWith('lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" ||'));
    for (const guard of [knows, plans, form, before]) expect(guard).toBeLessThan(edit);
    expect(edit).toBeLessThan(moved);
    expect(moved).toBeLessThan(same);
    // Only the new release's own ui file: never the live one an older release reads.
    for (const line of sb5d.filter(code)) expect(line, line).not.toMatch(/\$E\/ui\.env\b/);
    // The id's form, run by bash: what the website and the test site's check (UI_NETOPIA_LOGO_ID) accept, and nothing else.
    const id = (value: string) => {
      try { return execFileSync('bash', ['-c', ['set -euo pipefail', `ID='${value}'`, sb5d[form], 'echo ID_OK'].join('\n')], { encoding: 'utf8' }).trim(); } catch (error) { return String((error as { stdout?: string }).stdout ?? '').trim(); }
    };
    for (const good of ['1', '123456', '000000000001']) expect(id(good), good).toBe('ID_OK');
    for (const bad of ['', '12a', '1234567890123', ' 1', '1 ', '-1', '１２']) expect(id(bad), bad).toMatch(/^SB5D_NOT_DONE: /);
    // The drained path edits after DR1; the marks' steps are skipped while the logo id is set.
    expect(drained.replace(/\s+/g, ' ')).toContain("To set or change NETOPIA's logo id on this path, run SB5d right after DR1.");
    expect(sectionOf(guide, PAYMENT_MARKS).replace(/\s+/g, ' ')).toContain('With it, PM1, SB5b, MT1, PM2 and MT2 are not needed.');
    expect(sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB5b. '))!).replace(/\s+/g, ' '))
      .toContain('With NETOPIA\'s logo id set (SB5d), the website draws none of these marks: skip this step.');
    const table = sideBySide.split('\n');
    expect(table.findIndex(line => line.startsWith('| SB5d |'))).toBe(table.findIndex(line => line.startsWith('| SB5c |')) + 1);
  });

  it('LOGOCHECK only reads, after SB13b: the ui file\'s line, the page\'s policy, each theme\'s logo once while billing is on, NETOPIA\'s two answers', async () => {
    const check = scriptOf('LOGOCHECK').lines;
    expect(sideBySide.indexOf('\n### LOGOCHECK. ')).toBeGreaterThan(sideBySide.indexOf('\n### SB13b. '));
    expect(sideBySide.indexOf('\n### LOGOCHECK. ')).toBeLessThan(sideBySide.indexOf('\n### SB13c. '));
    const table = sideBySide.split('\n');
    expect(table.findIndex(line => line.startsWith('| LOGOCHECK |'))).toBe(table.findIndex(line => line.startsWith('| SB13b |')) + 1);
    expect(drained.replace(/\s+/g, ' ')).toContain('Then SB13b (the team member\'s test debate), LOGOCHECK when this upload ran SB5d, and, later, SB15 as usual.');
    // It changes nothing: no file is written, moved or copied, no service or tool runs.
    for (const line of check.filter(code)) {
      expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|mv|install|chown|chmod|systemctl|lc|rel|pre|cslots|tee)\s/);
      expect(line.replace(/2?>\s*\/dev\/null/g, ''), line).not.toMatch(/[^<2&]>{1,2}\s*["$\/\w]/);
    }
    // The address it looks for is the website's own (paymentMarks.ts netopiaLogoAddress), and the policy line is the CSP's.
    const { netopiaLogoAddress, netopiaLogoOnDark } = await import('../../apps/ui/lib/billing/paymentMarks.js');
    expect(check).toContain('LOGO="https://mny.ro/np-black-0.svg?id=$ID"');
    expect(netopiaLogoAddress({ NETOPIA_LOGO_ID: '42' })).toBe('https://mny.ro/np-black-0.svg?id=42');
    // The dark theme's picture is the website's own swap of the light one (SiteFooter.tsx draws both).
    expect(check).toContain('DARK=${LOGO/np-black-0/np-white-0}');
    expect(netopiaLogoOnDark(netopiaLogoAddress({ NETOPIA_LOGO_ID: '42' })!)).toBe('https://mny.ro/np-white-0.svg?id=42');
    expect(check).toContain('for A in "$LOGO" "$DARK"; do');
    const { FALLBACK_CONTENT_SECURITY_POLICY } = await import('../../apps/ui/' + 'content-security-policy.mjs') as { FALLBACK_CONTENT_SECURITY_POLICY: string };
    expect(check.join('\n')).toContain('grep -qF "img-src \'self\' data: https://mny.ro;" <<<"$P"');
    expect(FALLBACK_CONTENT_SECURITY_POLICY).toContain("img-src 'self' data: https://mny.ro;");
    // Billing is read from the home page's own /pricing link, which shows only while billing is on.
    expect(check).toContain('if grep -qF \'href="/pricing"\' <<<"$H"; then');
    // The home page and NETOPIA's answer, run by bash with curl answered from files: what passes and what stops.
    const dir = mkdtempSync(join(tmpdir(), 'guide-logocheck-'));
    try {
      writeFileSync(join(dir, 'headers.txt'), "HTTP/1.1 200 OK\r\ncontent-security-policy: default-src 'self'; img-src 'self' data: https://mny.ro; font-src 'self'\r\n\r\n");
      const run = (home: string, answer: string, ui = 'PORT=3200\nNETOPIA_LOGO_ID=42\n', dark = answer) => {
        writeFileSync(join(dir, 'ui-rX.env'), ui);
        writeFileSync(join(dir, 'home.html'), home);
        writeFileSync(join(dir, 'answer.txt'), answer);
        writeFileSync(join(dir, 'dark.txt'), dark);
        // curl answered from files: each picture's headers (-sI), the home page's headers (-D -), or the home page.
        const curl = `curl() { case "$*" in *-sI*np-white-0*) cat '${dir}/dark.txt';; *-sI*) cat '${dir}/answer.txt';; *-D*) cat '${dir}/headers.txt';; *) cat '${dir}/home.html';; esac; }`;
        const body = check.slice(2).filter(line => !line.startsWith('ID='));
        try { return execFileSync('bash', ['-c', ['set -euo pipefail', `E='${dir}'; LABEL=rX; UIP=3200; ID='42'`, curl, ...body].join('\n')], { encoding: 'utf8' }).trim().split('\n').at(-1); } catch (error) { return String((error as { stdout?: string }).stdout ?? '').trim().split('\n').at(-1); }
      };
      const OK = 'HTTP/2 200\r\ncontent-type: image/svg+xml\r\ncontent-length: 8592\r\ncache-control: public, max-age=3600\r\n\r\n';
      const light = '<img src="https://mny.ro/np-black-0.svg?id=42" alt="NETOPIA Payments, Visa, Mastercard"/>';
      const logo = `${light}<img src="https://mny.ro/np-white-0.svg?id=42" alt="NETOPIA Payments, Visa, Mastercard"/>`;
      expect(run(`<a href="/pricing">Pricing</a>${logo}`, OK)).toBe('LOGOCHECK_DONE');
      // The dark theme's picture missing from the page, or NETOPIA answering it badly, stops it too.
      expect(run(`<a href="/pricing">Pricing</a>${light}`, OK)).toMatch(/^LOGOCHECK_NOT_DONE: billing is on but the home page does not show the logo exactly once/);
      expect(run(`<a href="/pricing">Pricing</a>${logo}`, OK, undefined, 'HTTP/2 404\r\ncontent-type: text/html\r\n\r\n')).toMatch(/^LOGOCHECK_NOT_DONE: NETOPIA's server did not answer 200 with an SVG for https:\/\/mny\.ro\/np-white-0\.svg\?id=42/);
      expect(run(`<a href="/pricing">Pricing</a>${logo}`, OK, undefined, `${OK.trimEnd()}\r\nlocation: https://example.invalid/\r\n\r\n`)).toMatch(/^LOGOCHECK_NOT_DONE: NETOPIA's server set a cookie or redirected for https:\/\/mny\.ro\/np-white-0/);
      // Billing off: no logo is expected, and the check still ends.
      expect(run('<a href="/legal">Legal</a>', OK)).toBe('LOGOCHECK_DONE');
      expect(run('<a href="/pricing">Pricing</a>', OK)).toMatch(/^LOGOCHECK_NOT_DONE: billing is on but the home page does not show the logo exactly once/);
      expect(run(`<a href="/pricing">Pricing</a>${logo}<img src="/payment-marks/visa.svg"/>`, OK)).toMatch(/^LOGOCHECK_NOT_DONE: the home page still draws the old mark files/);
      expect(run(`<a href="/pricing">Pricing</a>${logo}`, 'HTTP/2 404\r\ncontent-type: text/html\r\n\r\n')).toMatch(/^LOGOCHECK_NOT_DONE: NETOPIA's server did not answer 200 with an SVG/);
      expect(run(`<a href="/pricing">Pricing</a>${logo}`, `${OK.trimEnd()}\r\nset-cookie: a=b\r\n\r\n`)).toMatch(/^LOGOCHECK_NOT_DONE: NETOPIA's server set a cookie or redirected/);
      expect(run(`<a href="/pricing">Pricing</a>${logo}`, OK, 'PORT=3200\n')).toMatch(/^LOGOCHECK_NOT_DONE: ui-rX\.env does not hold the line/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('SB5c adds the proof lines only to a release that knows them, before its launch plans, with matching copies', () => {
    const sb5c = scriptOf('SB5C').lines;
    expect(sideBySide.indexOf('\n### SB5c. ')).toBeGreaterThan(sideBySide.indexOf('\n### SB5b. '));
    expect(sideBySide.indexOf('\n### SB5c. ')).toBeLessThan(sideBySide.indexOf('\n### SB6. '));
    const at = (needle: string) => { const found = sb5c.findIndex(line => line.includes(needle) && line.includes('SB5C_NOT_DONE')); expect(found, needle).toBeGreaterThan(-1); return found; };
    // Each release starts its website from its own UI folder and its API from its own API folder: both must know the key.
    const uiKnows = at('grep -q "\'DIALECTICAL_UI_API_PROOF_PATH\'" "$CUI/dialectical-engine/deploy/preview-auth-dev/v1/environment.mjs"');
    expect(read('deploy/preview-auth-dev/v1/environment.mjs')).toContain("'DIALECTICAL_UI_API_PROOF_PATH'");
    const apiKnows = at('grep -q \'UI_API_PROOF_PATH: z\\.\' "$CAPI/dialectical-engine/packages/register/src/runtime-environment.ts"');
    expect(read('packages/register/src/runtime-environment.ts')).toContain('UI_API_PROOF_PATH: z.');
    const apiPlan = at('[ ! -e "$ART/api-launch.json" ]');
    const uiPlan = at('[ ! -e "$ART/ui-launch.json" ]');
    const users = at('[ -n "$AU" ] && [ "$AU" != root ] && [ -n "$AGRP" ] && [ -n "$UU" ] && [ "$UU" != root ] && [ "$AU" != "$UU" ]');
    const copies = at('cmp -s "$PRF/ui.secret" "$PRF/api/proof.secret"');
    const edit = sb5c.findIndex(line => line.startsWith('cp -p '));
    const moved = sb5c.map((line, index) => line.startsWith('mv "$F.new" "$F"') ? index : -1).filter(index => index >= 0);
    const same = sb5c.findIndex(line => line.startsWith('lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" ||'));
    for (const guard of [uiKnows, apiKnows, apiPlan, uiPlan, users, copies]) expect(guard).toBeLessThan(edit);
    expect(moved.length).toBeGreaterThan(0);
    for (const index of moved) { expect(edit).toBeLessThan(index); expect(index).toBeLessThan(same); }
    // Only the new release's own files: never the live ones an older release reads.
    for (const line of sb5c.filter(code)) expect(line, line).not.toMatch(/\$E\/(api|ui)\.env\b/);
    // The users come from the instances (TB5 moved the fixed units aside); AU and AGRP are the names file's.
    expect(sb5c).toContain('UU=$(systemctl show -p User --value "debateai-preview-ui@$OLABEL")');
    expect(sb5c.filter(code).some(line => /(^|[\s;])(AU|AGRP)=/.test(line))).toBe(false);
    for (const line of sb5c.filter(code)) expect(line, line).not.toMatch(/debateai-preview-(api|ui)(?!@)/);
    // The proof folder has its own name; the names file's PD (the DeepInfra authority) is left alone.
    expect(sb5c.some(line => line.startsWith('PRF='))).toBe(true);
    expect(sb5c.filter(code).some(line => /(^|[\s;])PD=/.test(line))).toBe(false);
    const redirect = sb5c.find(line => line.includes('> "$PRF/ui.secret.new"'));
    expect(redirect).toBeDefined();
    expect(redirect).toMatch(/\bset -C\b/);
    expect(drained).toContain('run SB5c right after DR1');
  });

  it('no script stops a runner instance outside the drained and before-switch blocks', () => {
    const rbbT = scriptOf('RBB_T');
    for (const block of allBlocks) {
      for (const [index, line] of block.lines.entries()) {
        if (!code(line) || !/systemctl stop/.test(line) || !/runner/.test(line)) continue;
        if (/runner@/.test(line)) {
          // Only on the drained path (and T's own way back, which is drained too), and only after a zero-open-work guard.
          expect(drained.includes(line) || block === rbbT, line).toBe(true);
          expect(block.lines.slice(0, index).some(earlier => earlier.includes("state IN ('READY', 'CLAIMED')")), line).toBe(true);
        } else {
          // R19's fixed runner, stopped by TB1 after its drain guards.
          expect(block, line).toBe(scriptOf('TB1'));
        }
      }
    }
    // The before-switch way back stops nothing itself: the switch tool stops the new release (zero open work only).
    expect(scriptOf('WB1').lines.join('\n')).toContain('lc release-switch.mjs rollback --before-switch --label "$LABEL"');
    expect(scriptOf('WB1').lines.join('\n')).not.toContain('systemctl stop');
  });

  it('nothing is removed: no rm, no unlink, no shred in the new sections, but for CLEAR1\'s one guarded rm (SB15b)', () => {
    const clear1 = scriptOf('CLEAR1');
    for (const block of allBlocks) {
      for (const line of block.lines.filter(code)) {
        expect(line, line).not.toMatch(/\s-delete(\s|$)/);
        if (block === clear1 && line === '  rm -rf --one-file-system --preserve-root=all -- "$X" || GONE=no') continue;
        expect(line, line).not.toMatch(/(^|[\s;&|(`])(rm|rmdir|unlink|shred|truncate)(\s|$)/);
      }
    }
    // The one rm is CLEAR1's, on the owner's yes, and its tests run it on scratch folders (release-clear-out.test.ts).
    expect(clear1.lines.filter(line => line.includes('rm -rf'))).toEqual(['  rm -rf --one-file-system --preserve-root=all -- "$X" || GONE=no']);
  });

  it('nothing is overwritten: a unit file or the boot target goes in only after the one in its place moved into S', () => {
    const tb5 = scriptOf('TB5').lines;
    const inst = tb5.find(line => line.startsWith('inst() {'))!;
    expect(inst).toBeDefined();
    // inst(): the file in the way moves aside first, and a failed move ends inst before anything is installed.
    const exists = inst.indexOf('[ -e "$UD/$2" ] || [ -L "$UD/$2" ]');
    const aside = inst.indexOf('mv "$UD/$2" "$S/systemd-old/$2" || return 1;');
    const install = inst.indexOf('install -o root -g root -m 0644 "$1" "$UD/$2"');
    expect(exists).toBeGreaterThan(-1);
    expect(exists).toBeLessThan(aside);
    expect(aside).toBeLessThan(install);
    expect(inst).toMatch(/printf '%s\\n' "\$2" >> "\$S\/systemd-old\.txt" \|\| return 1;/);
    // Every file TB5 installs at the top of /etc/systemd/system goes through inst (drop-ins go into folders TB5 made).
    expect(tb5.filter(code).filter(line => line !== inst && /install -o root -g root -m 0644 \S+ "\$UD\/[^"/]+"/.test(line))).toEqual([]);
    // rbD-B: SB1's boot target drop-in goes back only after the current one moved into S.
    const rbd = scriptOf('RBD_B').lines;
    const moved = rbd.findIndex(line => line.includes('mv "$TG" "$S/60-current-release.conf.after-$TS"'));
    const restored = rbd.findIndex(line => line.includes('"$TG" || { echo "RBD_B_NOT_DONE'));
    expect(moved).toBeGreaterThan(-1);
    expect(moved).toBeLessThan(restored);
  });

  it('the R19 traps are carried: no runner prepare-only, the all-models build, migrations before any start', () => {
    for (const block of allBlocks) for (const line of block.lines.filter(code)) if (/launch-runner\.mjs/.test(line)) expect(line).toMatch(/--start/);
    expect(scriptOf('SB1B').lines.join('\n')).toContain('rel build-env --models all-models --release-key "$KEY"');
    // A release's migrations go in before its first start, in T and side by side.
    expect(newSections.indexOf('### TB3. ')).toBeLessThan(newSections.indexOf('### TB6. '));
    expect(sideBySide.indexOf('### SB8. ')).toBeLessThan(sideBySide.indexOf('### SB11. '));
    // T is recorded current before its API starts (a hosted API with no current release treats itself as draining).
    const tb6 = scriptOf('TB6').lines;
    expect(tb6.findIndex(line => line.includes('lc release-switch.mjs seed --label "$LABEL"'))).toBeLessThan(tb6.findIndex(line => line.includes('systemctl start "debateai-preview-api@$LABEL"')));
  });

  it('names the switch\'s take-traffic delay as the tool sets it (final fix wave P6), and its early way back (X4)', async () => {
    const { TAKE_TRAFFIC_AFTER_S } = await import('../../deploy/' + 'preview-lifecycle/v1/release-switch.mjs');
    expect(TAKE_TRAFFIC_AFTER_S).toBe(8);
    const sb13 = sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB13. '))!);
    expect(sb13).toContain(`take traffic from the database clock + ${TAKE_TRAFFIC_AFTER_S} s`);
    expect(guide).not.toMatch(/database clock \+ 5 s/);
    expect(sb13).toContain('`SWITCH_REVERTED` with reason `WEBSITE_NOT_READY`');
  });

  it('names both owner-yes points and what each yes must say', () => {
    const t = sectionOf(guide, TRANSITION);
    // The gate redeploy (TB0g) runs right before the downtime on the same yes (final fix wave S4).
    expect(t).toMatch(/fresh in the live chat right before TB0g \(or TB1 when TA10 listed no gate file\)/);
    for (const word of ['downtime', 'cold copy', 'max_connections', 'migrations', 'delta', 'release key', 'layout']) expect(t, word).toContain(word);
    const sb6 = sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB6. '))!);
    for (const word of ['side by side', 'online backup', 'migrations', 'delta', 'release key', 'switch']) expect(sb6, word).toContain(word);
  });
});

describe('the boot target\'s drop-in folder is shared with the Anthropic gate (final fix wave S1, S3, S4)', () => {
  const TD = '/etc/systemd/system/debateai-preview.target.d';
  const FILE = 'debateai-preview.target.d/60-current-release.conf';

  it('no script stops on the folder, lists it for the way back, or moves it whole: only the switch\'s own file', () => {
    for (const block of allBlocks) {
      for (const line of block.lines.filter(code)) {
        // The live preview already has the folder (README-anthropic.md "Switch it on": 50-anthropic-gate.conf).
        expect(line, line).not.toMatch(/\[ ! -e [^\]]*debateai-preview\.target\.d \]/);
        expect(line, line).not.toMatch(/debateai-preview\.target\.d >> "\$S\/systemd-T\.list"/);
        expect(line, line).not.toMatch(/\bmv [^|]*debateai-preview\.target\.d["\s]/);
      }
    }
    expect(scriptOf('TA0').lines).toContain(`[ ! -e ${TD}/60-current-release.conf ] || { echo "TA0_NOT_DONE: debateai-preview.target.d/60-current-release.conf exists already (look first)"; exit 1; }`);
    expect(scriptOf('TB0').lines.join('\n')).toContain(`[ ! -e ${TD}/60-current-release.conf ]`);
    expect(scriptOf('TB5').lines.find(line => line.startsWith('for N in debateai-preview-api@.service '))).toContain(` ${FILE}; do [ ! -e "$UD/$N" ]`);
    // TB6 lists the file it lets the seed write, never the folder; the seed comes after the listing.
    const tb6 = scriptOf('TB6').lines;
    const listed = tb6.indexOf(`printf '%s\\n' ${FILE} >> "$S/systemd-T.list"`);
    expect(listed).toBeGreaterThan(-1);
    expect(listed).toBeLessThan(tb6.findIndex(line => line.includes('lc release-switch.mjs seed --label "$LABEL"')));
  });

  it('TA1 copies the boot target and its folder; TA0 stops on a live boot target line R19\'s copy lacks, and TB0 on any change since', () => {
    expect(scriptOf('TA1').lines.join('\n')).toContain('tar -czf "$S/systemd-before.tgz" debateai-preview-* debateai-preview.target debateai-preview.target.d ) || { echo "TA1_NOT_DONE:');
    const ta0 = scriptOf('TA0').lines;
    const rt = ta0.findIndex(line => line.includes('RT=$RAPI/dialectical-engine/deploy/preview-lifecycle/v1/systemd/debateai-preview.target'));
    const extra = ta0.findIndex(line => line.startsWith('XT=$(LC_ALL=C comm -13 <(unitlines "$RT") <(unitlines "$LT"))'));
    const stop = ta0.findIndex(line => line.startsWith('[ -z "$XT" ] ||') && /TA0_NOT_DONE: .*ask \(\$P exists: move it aside\)"; exit 1; }$/.test(line));
    expect(ta0.findIndex(line => line.startsWith('RAPI=$(jq -r .services.api.sourceRoot "$LOCK")'))).toBeLessThan(rt);
    expect(rt).toBeLessThan(extra);
    expect(extra).toBeLessThan(stop);
    expect(ta0).toContain('cp -p "$LT" "$P/debateai-preview.target.live"');
    expect(scriptOf('TA1').lines.join('\n')).toContain('[ -s "$P/debateai-preview.target.live" ]');
    expect(scriptOf('TB0').lines.join('\n')).toContain('cmp -s /etc/systemd/system/debateai-preview.target "$S/preflight/debateai-preview.target.live" || { echo "TB0_NOT_DONE:');
  });

  it('TA0 stops, before its capture folder exists, on a drop-in folder the switch\'s writer would refuse (integration M8)', () => {
    const ta0 = scriptOf('TA0').lines;
    const folder = ta0.indexOf(`[ "$(stat -c '%F %U %a' ${TD})" = "directory root 755" ] && [ "$(realpath ${TD})" = ${TD} ]`
      + ` || { echo "TA0_NOT_DONE: the boot target's drop-in folder is not root 0755 (the switch's writer refuses it): ask"; exit 1; }`);
    expect(folder).toBeGreaterThan(-1);
    expect(folder).toBeLessThan(ta0.indexOf('install -d -o root -g root -m 0700 "$P"'));
  });

  it('a stop after a folder was made says to move it aside before the step runs again (integration M9)', () => {
    const ta0 = scriptOf('TA0').lines;
    const made = ta0.indexOf('install -d -o root -g root -m 0700 "$P"');
    for (const start of ['[ -f "$LT" ] && [ -f "$RT" ] ||', '[ -z "$XT" ] ||']) {
      const at = ta0.findIndex(line => line.startsWith(start));
      expect(at, start).toBeGreaterThan(made);
      expect(ta0[at], start).toMatch(/TA0_NOT_DONE: [^"]*\(\$P exists: move it aside\)"; exit 1; }$/);
    }
    const tar = scriptOf('TA1').lines.find(line => line.includes('tar -czf "$S/systemd-before.tgz"'))!;
    expect(tar).toContain('(the names file and S exist: move them aside before running TA1 again)"; exit 1; }');
  });

  it('rbB-T makes the folder in S before its move loop, reads the links list only when TB5 wrote it, and names the state at every failed move', () => {
    const rbb = scriptOf('RBB_T').lines;
    const made = rbb.indexOf('  install -d -o root -g root -m 0700 "$S/systemd-T" "$S/systemd-T/debateai-preview.target.d"');
    const loop = rbb.findIndex(line => line.includes('done < "$S/systemd-T.list"'));
    expect(made).toBeGreaterThan(-1);
    expect(made).toBeLessThan(loop);
    const wants = rbb.findIndex(line => line.includes('done < "$S/systemd-old-wants.txt"'));
    expect(rbb[wants - 1]).toBe('  if [ -e "$S/systemd-old-wants.txt" ]; then');
    // Every mv in rbB-T has its own stop line (set -e alone would end the script without saying what is left where).
    for (const line of rbb.filter(code)) {
      const moves = line.match(/(^|[\s;&|])mv /g)?.length ?? 0;
      if (moves) expect(line.match(/\|\| \{ echo "RBB_T_NOT_DONE: /g)?.length ?? 0, line).toBeGreaterThanOrEqual(moves);
    }
  });

  it('T\'s operator folder is built and compared before the downtime; the gate redeploy runs right before it (S4)', () => {
    const op = scriptOf('TA_OP').lines.join('\n'), tb5 = scriptOf('TB5').lines.join('\n');
    expect(op).toContain('git -C "$ART/source-reference" archive --format=tar "$REV" dialectical-engine/deploy/preview-lifecycle dialectical-engine/deploy/preview-auth-dev dialectical-engine/deploy/preview-release | tar -x -C "$NEWOP"');
    expect(op).toContain('diff -r "$NEWOP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D"');
    // TB5 (inside the downtime) builds nothing: it compares again and swaps.
    expect(tb5).not.toContain('git -C "$ART/source-reference" archive');
    expect(tb5).toContain('diff -r "$NEWOP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D"');
    expect(tb5.indexOf('diff -r "$NEWOP')).toBeLessThan(tb5.indexOf('mv "$OP" "$S/operator-lifecycle-v1.before"'));
    expect(scriptOf('TB0').lines.join('\n')).toContain('diff -r "$NEWOP/dialectical-engine/deploy/$D"');
    const t = sectionOf(guide, TRANSITION);
    expect(t.indexOf('\n### TA-op. ')).toBeLessThan(t.indexOf('\n### TB0. '));
    expect(t.indexOf('\n### TB0. ')).toBeLessThan(t.indexOf('\n### TB0g. '));
    expect(t.indexOf('\n### TB0g. ')).toBeLessThan(t.indexOf('\n### TB1. '));
    expect(t).not.toContain('TB1g');
    expect(scriptOf('TB1').lines.join('\n')).toContain('jq -r .state)" = active ]');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The tools' own parsers. Each invocation's words are expanded with the sample values below (a variable this map lacks
// fails the test, so a misspelled name is caught too) and handed to the tool with the platform refused: a call the tool
// accepts answers ACTOR_REFUSED, a call it does not understand answers ARGUMENTS_REFUSED.

const LABEL = 'd50e33165-r20-v1', OLABEL = '0f1e2d3c4-r19-v1';
const ART = `/opt/debateai-v3-preview/artifacts/auth-dev-${LABEL}`, OART = `/opt/debateai-v3-preview/artifacts/auth-dev-${OLABEL}`;
const RELS = '/opt/debateai-v3-preview/releases';
const S = '/root/preview-archive/r20-20261022T000000Z';
const VARS: Readonly<Record<string, string>> = Object.freeze({
  LABEL, OLABEL, PREV: '9a8b7c6d5-r18-v1', ART, OART, S, OB: `${S}/online`,
  KEY: ['r18', 'd50e33165a1b'].join('-'), SLOT: 'B', OSLOT: 'A', SVC: 'api',
  E: '/etc/debateai-v3-preview/auth-dev-v1', C: '/etc/debateai-v3-preview/public/Caddyfile',
  CAPI: `${RELS}/auth-dev-candidate-${LABEL}-api`, CUI: `${RELS}/auth-dev-candidate-${LABEL}-ui`, CRUN: `${RELS}/auth-dev-candidate-${LABEL}-runner`,
  OLDA: `${OART}/api-launch.json`, OLDU: `${OART}/ui-launch.json`, OLDR: `${OART}/runner-launch.json`, PLAN: `${ART}/api-launch.json`,
  HB_ON: '{"billing":"on","perRunCeilingMicros":3300000,"dailyCeilingMicros":11000000,"askRoomReads":{"limit":60,"windowMs":60000,"capacity":65536}}',
  YES: 'ab'.repeat(32), GRR: '01'.repeat(32), LIFE: 'yes',
  // Side-by-side spec §13 (Task S18): the switch's settings version, and the settings-activation section's names.
  ACT: '18', V: '19', OLDV: '18', BY: 'Stefan Nour', WHY: 'shorter answers for the test team',
  // Final fix wave S10: the active version SB13 and DR6 read, passed to the switch as --expect-active.
  AVN: '17',
  FROM: '/opt/debateai-v3-preview/artifacts/settings-v18/native-plan-verify.json',
  SART: '/opt/debateai-v3-preview/artifacts/settings-20261023t120000z', VART: '/opt/debateai-v3-preview/artifacts/settings-v19',
  HB: '{"billing":"on","perRunCeilingMicros":2200000,"dailyCeilingMicros":11000000,"askRoomReads":{"limit":60,"windowMs":60000,"capacity":65536}}',
  LINEUP: '/opt/debateai-v3-preview/artifacts/settings-20261023t120000z/line-up.json',
  CC: '{"perDebate":12,"perModelPerDebate":3,"perModelPerRunner":{"default":50}}',
  LG: '{"kind":"LENGTH_GUIDANCE_POLICY"}', SHAPE: 'off',
  // S18 fix round 1: the choices a plan does not take from its base, read from the active version's publish plan.
  DS: 'yes', SEATS: '{"writer":"preview:claude-haiku-5-5","checker":"preview:fixture-b"}', ROT: 'off', PANEL: 'per-path', ENDGAME: 'on',
  CLARIFY: '{"kind":"ASK_CLARIFY_POLICY","version":1,"call_limit_ms":120000,"go_on_ms":15000}',
  // SB3's two lists: the inputs the upload takes from the owner's file, and the plans whose limits change, up or down.
  NEWNUM: 'billingPlans dailyCeilingMicros', LIMITS: 'PLUS PRO',
  // A4's to A7's loops over the six release folders.
  RELS, KIND: 'candidate', ROLE: 'api',
  // SB1b: the name the old release answers as, read from its ui file.
  ORIGIN: 'https://dezbatere.ro'
});

type Invocation = Readonly<{ tool: string; script: string; argv: readonly string[]; line: string }>;
const FUNCTIONS: Readonly<Record<string, string>> = Object.freeze({ lc: 'lifecycle', tl: 'lifecycle', pre: 'prestart', rel: 'release-artifacts', cslots: 'caddy-slots' });

function expand(text: string, line: string): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_whole, braced: string | undefined, bare: string | undefined) => {
    const name = (braced ?? bare)!;
    if (!Object.hasOwn(VARS, name)) throw new Error(`no sample value for $${name} in: ${line}`);
    return VARS[name]!;
  });
}

/**
 * The words of one shell command starting at `text` (after the function name), up to `)`, `|`, `;`, `&`, `<`, `>`, a
 * `2>` or an unquoted `#`. "…" expands variables, '…' is literal, and an unquoted `${NAME:+words}` yields two variants
 * (without and with its words), as the shell does for an empty and a set NAME.
 */
function commandWords(text: string, line: string): string[][] {
  let variants: string[][] = [[]];
  let index = 0;
  const push = (words: string[][]) => { variants = variants.flatMap(variant => words.map(extra => [...variant, ...extra])); };
  while (index < text.length) {
    while (text[index] === ' ') index++;
    if (index >= text.length || ')|;&<>#'.includes(text[index]!) || /^[0-9]>/.test(text.slice(index))) break;
    if (text.startsWith('${', index) && /^\$\{[A-Za-z_][A-Za-z0-9_]*:\+/.test(text.slice(index))) {
      const close = text.indexOf('}', text.indexOf(':+', index));
      const inner = text.slice(text.indexOf(':+', index) + 2, close);
      push([[], ...commandWords(inner, line)]);
      index = close + 1;
      continue;
    }
    let word = '';
    while (index < text.length && text[index] !== ' ' && !')|;&<>'.includes(text[index]!)) {
      if (text[index] === '"') { const end = text.indexOf('"', index + 1); word += expand(text.slice(index + 1, end), line); index = end + 1; } else if (text[index] === "'") { const end = text.indexOf("'", index + 1); word += text.slice(index + 1, end); index = end + 1; } else {
        const run = /^[^\s"')|;&<>]+/.exec(text.slice(index))![0];
        word += expand(run, line); index += run.length;
      }
    }
    push([[word]]);
  }
  return variants;
}

function invocations(blocks: readonly Block[] = allBlocks): Invocation[] {
  const found: Invocation[] = [];
  for (const block of blocks) {
    const script = stepOf(block) ?? `block at line ${block.start + 1}`;
    for (const line of block.lines.filter(code)) {
      for (const match of line.matchAll(/(?:^|[\s;&|(`])(lc|tl|pre|rel|cslots) (?=\S)/g)) {
        const name = match[1]!;
        const rest = line.slice(match.index! + match[0].length);
        for (const argv of commandWords(rest, line)) {
          const first = name === 'lc' || name === 'tl' ? argv.shift()! : name;
          found.push(Object.freeze({ tool: FUNCTIONS[name] === 'lifecycle' ? first : FUNCTIONS[name]!, script, argv: Object.freeze(argv), line }));
        }
      }
    }
  }
  return found;
}

const sink = () => { const out: string[] = []; return { out, stream: { write: (chunk: string) => { out.push(String(chunk)); return true; } } }; };
const reasonOf = (lines: string[]) => { try { return JSON.parse(lines.join('').trim().split('\n').at(-1)!).reason as string; } catch { return 'NO_JSON_LINE'; } };

/** The reason the tool gives when the platform is refused; ACTOR_REFUSED means every word passed its parser. */
async function parserReason(call: Invocation): Promise<string> {
  const { stream: stdout } = sink(), err = sink();
  if (call.tool === 'release-artifacts') {
    const tool = await import('../../deploy/' + 'preview-release/v1/release-artifacts.mjs');
    // D5 is merged here: `database-ahead` goes through the tool's own parser like every other command.
    try { tool.parseArguments([...call.argv]); } catch (error) { return (error as { code: string }).code; }
    const slot = call.argv[call.argv.indexOf('--slot') + 1];
    if (call.argv[0] === 'launch-plan' && slot !== 'A' && slot !== 'B') return 'SLOT_REFUSED';
    // D5: the database-ahead file is written under the older release's own name (release-artifacts.mjs refuses any other).
    if (call.argv[0] === 'database-ahead' && !call.argv[call.argv.indexOf('--out') + 1]!.endsWith(`/database-ahead-${OLABEL}.json`)) return 'OUTPUT_PATH_REFUSED';
    return 'ACTOR_REFUSED';
  }
  if (call.tool === 'caddy-slots') {
    const tool = await import('../../deploy/' + 'preview-release/v1/caddy-slots.mjs');
    await tool.main([...call.argv], { actor: { platform: 'darwin' }, stdout, stderr: err.stream });
    return reasonOf(err.out);
  }
  if (call.tool === 'prestart') {
    const tool = await import('../../deploy/' + 'preview-lifecycle/v1/prestart.mjs');
    try { await tool.main([...call.argv], { platform: 'darwin', uid: 0 }); } catch (error) { return (error as { code: string }).code; }
    return 'NOT_REFUSED';
  }
  if (!/^[a-z-]+\.mjs$/.test(call.tool)) return `UNKNOWN_TOOL ${call.tool}`;
  const tool = await import('../../deploy/' + `preview-lifecycle/v1/${call.tool}`);
  await tool.main([...call.argv], { platform: 'darwin', uid: 0, stdout, stderr: err.stream });
  return reasonOf(err.out);
}

describe('the guide\'s commands are the tools\' real command lines (D1-D13)', () => {
  const calls = invocations();

  it('finds the calls of every tool family in the new sections', () => {
    const tools = new Set(calls.map(call => call.tool));
    for (const tool of ['release-artifacts', 'prestart', 'caddy-slots', 'release-switch.mjs', 'release-check.mjs', 'release-env.mjs', 'release-retire.mjs',
      'release-archive.mjs', 'unit-templates.mjs', 'backup.mjs']) expect(tools, tool).toContain(tool);
    expect(calls.length).toBeGreaterThanOrEqual(60);
  });

  it('every call passes the tool\'s own argument parser', async () => {
    const wrong: string[] = [];
    for (const call of calls) {
      const reason = await parserReason(call);
      if (reason !== 'ACTOR_REFUSED') wrong.push(`${call.script}: ${reason}: ${call.line.trim()}`);
    }
    expect(wrong).toEqual([]);
  });

  it('the database-ahead file is made for the older release, installed as its own file and pinned on it before the migrations (D5)', () => {
    const sb5 = scriptOf('SB5').lines.join('\n'), sb8 = scriptOf('SB8').lines;
    expect(sb5).toContain('rel database-ahead --older-source-manifest "$OART/candidate-api-source.json" --newer-source-manifest "$ART/candidate-api-source.json" --out "$ART/database-ahead-$OLABEL.json"');
    const install = sb8.findIndex(line => line.includes('install -o root -g root -m 0644 "$ART/database-ahead-$OLABEL.json" "$E/database-ahead-$OLABEL.json"'));
    const pin = sb8.findIndex(line => line.includes('pre accept-ahead --label "$OLABEL" --from "$E/database-ahead-$OLABEL.json"'));
    const apply = sb8.findIndex(line => line.includes('--operation apply-and-plan'));
    expect(install).toBeGreaterThan(-1);
    expect(install).toBeLessThan(pin);
    expect(pin).toBeLessThan(apply);
    // The newer manifest the file names is checked before the pin (accept-ahead verifies it: the new release is pinned
    // only in SB10, after the migrations).
    const check = sb8.findIndex(line => line.includes('.newerSourceManifest.sha256') && line.includes('sha256sum "$NM"'));
    expect(check).toBeGreaterThan(install);
    expect(check).toBeLessThan(pin);
    expect(sb8.findIndex(line => line.includes('"api $CAPI $REV 0"'))).toBeLessThan(pin);
    // D5 is in T's commit (the integration branch carries it): one plain line says so, and no step is marked as waiting for it.
    expect(sectionOf(guide, TRANSITION)).toContain("**T's commit must contain D5**");
    expect(newSections).not.toContain('needs D5');
  });

  it('the drained switch must end with nothing in bad before the old release is marked retired, and its way back undoes what the switch armed', () => {
    const dr6 = scriptOf('DR6').lines;
    const sw = dr6.findIndex(line => line.includes('lc release-switch.mjs switch --to "$LABEL" --from "$OLABEL" --old-pair-stopped'));
    const bad = dr6.findIndex(line => line.includes('(.bad | length)') && line.includes('"PREVIEW_RELEASE_SWITCHED $KEY $OKEY 0"'));
    const retired = dr6.findIndex(line => line.includes('lc release-retire.mjs mark-retired --label "$OLABEL"'));
    expect(sw).toBeGreaterThan(-1);
    expect(sw).toBeLessThan(bad);
    expect(bad).toBeLessThan(retired);
    // After SWITCH_OUTCOME_UNKNOWN the finish carries the same flag (WB4 with `drained`).
    expect(dr6.join('\n')).toContain('after SWITCH_OUTCOME_UNKNOWN: WB4 with bash -s -- drained');
    expect(scriptOf('WB4').lines.join('\n')).toContain('lc release-switch.mjs switch --finish --to "$LABEL" --from "$OLABEL" ${DRAINED:+--old-pair-stopped}');
    const rbd = scriptOf('RBD_B').lines;
    const timers = rbd.findIndex(line => line.includes('"debateai-preview-runner-retire@$OLABEL.timer" "debateai-preview-runner-retire-check@$OLABEL.timer"') && line.includes('systemctl disable --now "$TM"'));
    const target = rbd.findIndex(line => line.includes('tar -C "$TGC" -xzf "$S/systemd-before.tgz" debateai-preview.target.d/60-current-release.conf'));
    const reload = rbd.findIndex(line => line === 'systemctl daemon-reload');
    expect(timers).toBeGreaterThan(-1);
    expect(target).toBeGreaterThan(-1);
    expect(Math.max(timers, target)).toBeLessThan(reload);
    // SB1's copy holds the boot target and its drop-in (the debateai-preview-* glob does not match debateai-preview.target).
    expect(scriptOf('SB1').lines.join('\n')).toContain('tar -czf "$S/systemd-before.tgz" debateai-preview-* debateai-preview.target debateai-preview.target.d');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Side-by-side spec §13 (Task S18): settings activation replaces the re-pin and restart. Its section sits before the
// transition (so the step order above is unchanged); its scripts follow the same rules and its calls the same parsers.

const SETTINGS = '## Changing debate settings without an upload (settings activation)';
/** QWENOUT, the read-only check before the upload that first carries the partner rule, sits in "Taking Qwen out of the live line-up". */
const SETTINGS_STEPS = Object.freeze(['SV0', 'SV1', 'SV2', 'SV3', 'SV4', 'SV5', 'SV6', 'QWENOUT']);

describe('settings activation: the guide (side-by-side spec §13)', async () => {
  const section = sectionOf(guide, SETTINGS);
  const blocks = blocksOf(section);
  const steps = blocks.filter(block => stepOf(block) !== null);
  const { BASE_NOT_ACTIVE } = await import('../../deploy/' + 'preview-auth-dev/v1/publish-register-base.ts');

  it('sits before the transition, after the hosted-base recipe, and its steps run in order with their own guards', () => {
    expect(guide.indexOf(`\n${SETTINGS}\n`)).toBeGreaterThan(guide.indexOf('### The way back\n'));
    expect(guide.indexOf(`\n${SETTINGS}\n`)).toBeLessThan(guide.indexOf(`\n${TRANSITION}\n`));
    expect(steps.map(stepOf)).toEqual([...SETTINGS_STEPS]);
    for (const block of steps) {
      const step = stepOf(block)!;
      expect(block.lines[0], step).toBe('set -euo pipefail');
      // SV0 makes the names file; SV6 and QWENOUT run on their own, outside a settings change.
      if (step !== 'SV0' && step !== 'SV6' && step !== 'QWENOUT') expect(block.lines[1], step).toBe('. /root/preview-archive/settings-names.sh');
      for (const line of block.lines) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${step}: ${line}`).toBe(step);
        if (line.includes('_NOT_DONE')) expect(line, `${step}: ${line}`).toMatch(/exit 1/);
      }
    }
  });

  it('every settings-version.mjs, release-check.mjs and release-artifacts.mjs call passes its tool\'s own parser', async () => {
    const calls = invocations(blocks);
    expect(new Set(calls.map(call => call.tool))).toEqual(new Set(['release-check.mjs', 'settings-version.mjs', 'release-artifacts']));
    const wrong: string[] = [];
    for (const call of calls) {
      const reason = await parserReason(call);
      if (reason !== 'ACTOR_REFUSED') wrong.push(`${call.script}: ${reason}: ${call.line.trim()}`);
    }
    expect(wrong).toEqual([]);
    const lines = blocks.flatMap(block => block.lines);
    for (const command of ['lc settings-version.mjs check "$LABEL" "$V"', 'lc settings-version.mjs activate "$V" --by "$BY" --reason "$WHY"',
      'lc settings-version.mjs activate "$OLDV" --by "$BY" --reason "$WHY"', 'lc settings-version.mjs status']) {
      expect(lines.some(line => line.includes(command)), command).toBe(true);
    }
  });

  it('plans from the active version, puts the verify plan back at once, and keeps each published version\'s verify plan', () => {
    const sv0 = steps.find(block => stepOf(block) === 'SV0')!.lines.join('\n');
    expect(sv0).toContain("jq -r '.effectiveActive // empty'");
    expect(sv0).toContain('FROM=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-verify.json');
    for (const step of ['SV1', 'SV2']) {
      const lines = steps.find(block => stepOf(block) === step)!.lines;
      const nat = lines.findIndex(line => line.startsWith('OUT=$(nat '));
      // The very next line puts the release's own verify plan back, before the result is even read.
      expect(lines[nat + 1], step).toMatch(/^put "\$S\/native-plan\.before\.json" \|\| /);
    }
    const sv2 = steps.find(block => stepOf(block) === 'SV2')!.lines.join('\n');
    expect(sv2).toContain('VART=/opt/debateai-v3-preview/artifacts/settings-v$V');
    expect(sv2).toContain('--out "$VART/native-plan-verify.json"');
    expect(section).toContain(BASE_NOT_ACTIVE);
  });

  it('names the owner\'s fresh yes, what cannot change by activation, and every settings journal line', () => {
    expect(section).toMatch(/fresh in\s+the live chat/);
    // Prose may wrap anywhere: the owner's words are read with the line breaks folded.
    const prose = section.replace(/\s+/g, ' ');
    expect(prose).toContain('A settings-only change of a site rule (logins, rate limits, countries, plan prices, the daily budget, funding) is refused and needs an upload.');
    expect(prose).toContain('already carries the call-concurrency row, so the per-debate lane limits can change by activation');
    for (const line of ['DEBATEAI_SETTINGS_CHECK', 'DEBATEAI_SETTINGS_VERDICT', 'DEBATEAI_SETTINGS_ACTIVATED', 'DEBATEAI_RUNNER_SETTINGS {',
      '{"kind":"DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED","version"', '{"kind":"DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED","runId"', 'ADMISSION_SETTINGS_UNSUPPORTED',
      'ADMISSION_ESTIMATOR_FALLBACK', 'ADMISSION_SETTINGS_NOT_PASSED', 'SETTINGS_GATE_UNANSWERED', '--seatable-env']) expect(section, line).toContain(line);
    // The line-up file: root 0644 under umask 022, printed by the release's own checker into the artifacts folder.
    expect(section).toContain('( umask 022; cd "$CAPI/dialectical-engine" && ');
    expect(section).toContain('tools/preview-practice/check-thinking-levels.ts --print-line-up --settings "$E/api-$LABEL.env" > "$TMP" )');
    expect(section).toContain('TMP=$SART/line-up.json.printing');
    // The line-up task (SA11) appends to this section: the examples, the T+1 env migration and the providers page.
    for (const heading of ['### The line-up, the thinking levels and the answer seats (side-by-side spec §13 addition)',
      '### The first upload with this change (T+1)', '### The providers page']) expect(section.split('\n'), heading).toContain(heading);
  });

  it('taking Qwen out: an activation first, then the upload (QWENOUT before SB1), then the gate; the refusals and the way back named', () => {
    const qwen = sectionOf(guide, '### Taking Qwen out of the live line-up');
    const prose = qwen.replace(/\s+/g, ' ');
    for (const text of ['First, with the release that runs now, an activation without Qwen', 'Then the upload', 'Last, the gate',
      'PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:partner_served', 'PREVIEW_REGISTER_SNAPSHOT_REFUSED: answer-seat-partner-served',
      'SETTINGS_GATE_PARTNER_SERVED:Qwen/Qwen3.8-Flash', 'start the upload again from SB1', 'Bringing Qwen back',
      'enabled_models:["zai-org/GLM-5.3-Flash","deepseek-ai/DeepSeek-V4.1-Flash-1017","XiaomiMiMo/MiMo-V2.6-Pro"]']) expect(prose, text).toContain(text);
    const blocks = blocksOf(qwen);
    // The jq line takes Qwen out of both lists, and its table entry (an empty table becomes null).
    const file = blocks.find(block => block.lines.some(line => line.includes('line-up-no-qwen.json')))!.lines.join('\n');
    expect(file).toContain(`jq -c '.lineUp.free_model_ids -= ["Qwen/Qwen3.8-Flash"] | .lineUp.premium_model_ids -= ["Qwen/Qwen3.8-Flash"]`);
    expect(file).toContain('if . == {} then null else . end');
    expect(file).toContain('"preview:qwen-3-8-flash"');
    // QWENOUT reads only: no write, no activation, and it reads both the lists and the four seats of the active version.
    const check = blocks.find(block => stepOf(block) === 'QWENOUT')!.lines.join('\n');
    expect(check).not.toMatch(/\bactivate\b|INSERT|UPDATE|DELETE|> "\$/u);
    expect(check).toContain("row_key = 'previewLineUpPolicy'");
    expect(check).toContain("row_key IN ('synthesizerRoleRef', 'evaluatorRoleRef', 'storytellerRoleRef', 'storyCheckerRoleRef')");
    // It also reads SV5's open debates by version, and stops while one runs on a version that names Qwen.
    expect(check).toContain("FROM core.run r JOIN core.work_item w ON w.run_id = r.run_id");
    expect(check).toContain("WHERE w.state IN ('READY', 'CLAIMED')");
    expect(check).toContain("(l.value_json->'free_model_ids') ? 'Qwen/Qwen3.8-Flash' OR (l.value_json->'premium_model_ids') ? 'Qwen/Qwen3.8-Flash'");
    expect(check).toContain("s.value_json->>'providerRef' = 'preview:qwen-3-8-flash'");
    // A debate paused at the monthly limit is told apart by the runners' own parked test, and listed apart.
    expect(check).toContain('PAUSED=$(psqlq "$QV AND identity.run_work_is_parked(w.run_id, w.state, w.claim_deadline)');
    expect(check).toContain('OPEN=$(psqlq "$QV AND NOT identity.run_work_is_parked(w.run_id, w.state, w.claim_deadline)');
    expect(prose).toContain('do not press Continue on a debate from before the activation');
    // The guide reads for a server where the activation is done: the steps are the record, QWENOUT is the upload's.
    expect(prose).toContain('On the live server this is done');
    expect(prose).toContain('QWENOUT (below) is what that upload runs first, before its SB1');
    // The refusal the owner reads is the native operator's own line above `nat: exit 1` (it prints that code in full).
    expect(prose).toContain('the line the native operator printed just above `nat: exit 1` names the cause, `PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:partner_served`');
    expect(prose).toContain('a version that keeps Qwen\'s entry in the thinking table while neither list names Qwen is harmless as well');
    // SB3 names the refusal and its remedy, and the side-by-side section points to QWENOUT before SB1.
    expect(scriptOf('SB3').lines.join('\n')).toContain('the active settings version still seats Qwen; the site is unchanged: SB3b, then Taking Qwen out of the live line-up, then this upload again from SB1');
    expect(sectionOf(guide, '## Side-by-side release (from T+1)').replace(/\s+/g, ' ')).toContain('QWENOUT ("Taking Qwen out of the live line-up") must print `QWENOUT_DONE`');
  });

  it('QWENOUT, run by bash with the server answered: done only when neither the active version nor an open debate can call Qwen', () => {
    const block = blocksOf(sectionOf(guide, '### Taking Qwen out of the live line-up')).find(block => stepOf(block) === 'QWENOUT')!;
    // The block as written, with its two server helpers stood in for: the status line names version 27, and psqlq
    // answers the four queries from ROW, SEATED, PAUSED and OPEN (PAUSED and OPEN as psql -XAt prints rows: one per line).
    const body = block.lines.filter(line => !line.startsWith('lc() {') && !line.startsWith('psqlq() {'));
    expect(body).toHaveLength(block.lines.length - 2);
    const run = (row: string, seated: string, open: string, paused = '') => {
      const stubs = ['lc() { echo \'DEBATEAI_SETTINGS_STATUS {"effectiveActive":"27"}\'; }',
        'psqlq() { case "$1" in *"AND identity.run_work_is_parked"*) printf \'%s\' "$PAUSED";; *"AND NOT identity.run_work_is_parked"*) printf \'%s\' "$OPEN";; *"SELECT value_json::text"*) printf \'%s\\n\' "$ROW";; *"SELECT count(*)"*) echo "$SEATED";; *) echo "unexpected query"; return 1;; esac; }'];
      const result = spawnSync('bash', ['-c', [body[0]!, ...stubs, ...body.slice(1)].join('\n')], { encoding: 'utf8', env: { ...process.env, ROW: row, SEATED: seated, OPEN: open, PAUSED: paused } });
      return { status: result.status, out: result.stdout.trim().split('\n') };
    };
    const value = (premium: readonly string[], table: unknown = null) => JSON.stringify({ kind: 'PREVIEW_LINE_UP_POLICY',
      free_model_ids: ['zai-org/GLM-5.3-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1017', 'claude-haiku-5-5'], premium_model_ids: premium, thinking_levels: table });
    // The live shape: no Qwen in the lists, its thinking-table entry kept, no seat on it, no open debate that can call it.
    const live = value(['zai-org/GLM-5.3-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1017', 'claude-haiku-5-5', 'XiaomiMiMo/MiMo-V2.6-Pro'], { 'Qwen/Qwen3.8-Flash': { level: 'medium' } });
    expect(run(live, '0', '')).toEqual({ status: 0, out: ['active settings version 27: Qwen in the lists 0 time(s), in the answer seats 0 time(s)',
      'open debates on a version that seats Qwen: none', 'QWENOUT_DONE'] });
    // Debates still open on a version that seats Qwen: wait for them.
    expect(run(live, '0', '25 1 (no line-up row: ask)\n26 2')).toEqual({ status: 1, out: ['active settings version 27: Qwen in the lists 0 time(s), in the answer seats 0 time(s)',
      'open debates that can still call Qwen, on version: 25 1 (no line-up row: ask)', 'open debates that can still call Qwen, on version: 26 2',
      'QWENOUT_NOT_DONE: debates on a version that seats Qwen are still open: wait for them to finish, then run QWENOUT again'] });
    // Debates paused at the monthly limit are listed on their own line and do not stop it: a Continue after the upload
    // moves them to the active version.
    expect(run(live, '0', '', '26 3')).toEqual({ status: 0, out: ['active settings version 27: Qwen in the lists 0 time(s), in the answer seats 0 time(s)',
      'paused at the monthly limit, on version: 26 3', 'open debates on a version that seats Qwen: none', 'QWENOUT_DONE'] });
    // A paused debate next to an open one: the open one still stops it.
    expect(run(live, '0', '26 1', '26 2')).toEqual({ status: 1, out: ['active settings version 27: Qwen in the lists 0 time(s), in the answer seats 0 time(s)',
      'paused at the monthly limit, on version: 26 2', 'open debates that can still call Qwen, on version: 26 1',
      'QWENOUT_NOT_DONE: debates on a version that seats Qwen are still open: wait for them to finish, then run QWENOUT again'] });
    // The active version still seats it, in a list or in a seat: take it out first.
    for (const [row, seated] of [[value(['zai-org/GLM-5.3-Flash', 'Qwen/Qwen3.8-Flash']), '0'], [live, '1']] as const) {
      expect(run(row, seated, '').out.at(-1)).toBe('QWENOUT_NOT_DONE: the active version still seats Qwen: take it out first (the steps above)');
    }
    expect(run('', '0', '').out.at(-1)).toBe('QWENOUT_NOT_DONE: the active version 27 has no line-up row: ask');
  });

  it('the legal texts\' day: one command next to the staging steps, and it is the package script', () => {
    const prose = sectionOf(guide, '## Side-by-side release (from T+1)').replace(/\s+/g, ' ');
    expect(prose).toContain('pnpm run legal:redate --date YYYY-MM-DD --dry-run');
    expect(prose).toContain('pnpm run legal:redate --date YYYY-MM-DD # sets the day everywhere');
    expect(prose).toContain('A day before the upload would read as a change made retroactive, which the Terms promise never to do.');
    // The day reaches the upload through dev (SB1's REV) and is re-set when the switch slips.
    expect(prose).toContain('Commit what it wrote, open a pull request into dev, and merge it. 4. Only then SB1: its `REV` is that merge.');
    expect(prose).toContain('run the command again with the new day, through the same four steps, before SB1');
    expect(prose).toContain('that answer is recorded in the note before SB1');
    expect(prose).toContain('after an upload, do not re-date the version that upload carried');
    // A released document keeps its day and the other takes the new one; the command never refuses for that alone.
    expect(prose).toContain('the command leaves it at the day it has, and prints `<document>: released, keeps <day>`');
    expect(prose).toContain('a day when both documents are released and carry another day');
    expect(prose).not.toContain('Nothing else checks the day');
    // The day given is a document's own day: nothing changes, and the command prints that day twice, released or not.
    expect(prose).toContain('A document that already carries the day given changes nothing, released or not, and the command prints `<document>: from <day> to <day>; translations recorded again: none` for it, the same day twice.');
    expect(prose).toContain('When no document changes, it prints `no text to re-date to <day>: nothing to change` and still runs `legal:release-check`.');
    // Every refusal the command makes before it writes anything.
    expect(prose).toContain('an English version line it cannot read (`**Version N.M · Effective <day> <Month> <year> · …`)');
    expect(prose).toContain('a `tests/n1-baseline.json` that names no commit');
    expect(prose).toContain('a clone that does not hold the commit `tests/n1-baseline.json` names (fetch it first)');
    expect(prose).toContain('any change while a translation of either document, in a language the release offers, follows an older English text');
    // The main-site runbook follows the same rule in both places it checks the day, and the guide names them.
    expect(prose).toContain('The main-site runbook (`deploy/preview-auth-dev/v1/MAIN-SITE.md`) follows the same rule in both places it checks the day: 1.8 step 3, in the preparation, and 2.1 step 1, on the upload day before the downtime.');
    expect(prose).not.toContain('it does not follow this rule yet');
    const runbook = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
    const preparation = sectionOf(runbook, '### 1.8 The preparation: the day before, or earlier on the upload day').replace(/\s+/g, ' ');
    const beforeDowntime = sectionOf(runbook, '### 2.1 Before the downtime (the site is up)').replace(/\s+/g, ' ');
    expect(runbook.replace(/\s+/g, ' ')).not.toContain('It must print the same line twice, `Effective <the upload day>`');
    expect(preparation).toContain('**3. The legal texts, on the Mac.**');
    expect(preparation).toContain('The day follows a rule for each text on its own (the release guide\'s section "The legal texts\' day"');
    expect(beforeDowntime).toContain('**1. The texts\' days are still right** (Mac, the upload folder). Run the date line of 1.8, step 3, again. A version the live site already carries must show its live day');
    expect(prose).not.toContain('it is not changed here');
    // What else reads the day: no check on the side-by-side path; PRECHECK on the drained path, by the same rule.
    expect(prose).toContain('`legal:release-check` does not: it passes with any day the command accepts. On the side-by-side path nothing else does either, so this step is the check.');
    expect(prose).toContain('On the drained path PRECHECK reads both English texts of the new release by the same rule');
    // The words the guide quotes are the ones the command prints.
    const redate = read('apps/ui/scripts/legal-redate.mjs');
    expect(redate).toContain('`${name}: released, keeps ${before}\\n`');
    expect(redate).toContain('; translations recorded again: ');
    expect(redate).toContain('`no text to re-date to ${day}: nothing to change\\n`');
    expect(redate).toContain('follows an older English text: translate it and record it (generate-legal-data.mjs --translated) first');
    expect(redate).toContain('the English version line gives no version and day in the form `Version N.M · Effective <day> <Month> <year>`');
    expect(redate).toContain('tests/n1-baseline.json names no commit');
    const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['legal:redate']).toBe('node apps/ui/scripts/legal-redate.mjs');
  });

  it('the legal texts\' day in the owner\'s runbook: a version the live site carries keeps its day, a new version takes the upload day', () => {
    const runbook = read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ');
    // The old rule, that both texts show the upload day, is gone from all four places.
    for (const gone of ['The legal texts\' date is the upload day in every case', 'that day is the upload day: they go live on the site at DR6',
      '`Legal texts: ready for release.` with the upload day twice', 'It must print `Effective <today>` twice.']) expect(runbook, gone).not.toContain(gone);
    expect(runbook).toContain('Each legal text\'s day follows its own rule in every case (step 3, and the release guide\'s section "The legal texts\' day"): one the live site already carries keeps its day, and a new version takes the upload day.');
    expect(runbook).toContain('The day follows a rule for each text on its own (the release guide\'s section "The legal texts\' day", `deploy/preview-release/v1/README.md`): a text whose current version the live site already carries keeps its day, and a new version takes the upload day, because it goes live on the site at DR6. Today the live site carries the Terms 1.0, effective 8 December 2026, and the Privacy Policy 1.0, effective 7 December 2026. This upload carries both still numbered 1.0, with changed texts: each has a new archive copy, which the live release does not hold, so by the rule each counts as new and takes the upload day. So before SB1, `legal:redate` with the upload day, in the release guide\'s four steps (a pull request into dev, merged), and REV is that merge.');
    // Both English texts this upload carries are still numbered 1.0, as the runbook says.
    for (const text of ['terms-of-service', 'privacy-policy']) expect(read(`apps/ui/legal/en/${text}.md`), text).toMatch(/^\*\*Version 1\.0 · Effective /mu);
    expect(runbook).not.toContain('a new Privacy Policy version takes the upload day');
    expect(runbook).toContain("grep -Ho 'Version [0-9.]* · Effective [0-9]* [A-Za-z]* 20[0-9]*' apps/ui/legal/en/terms-of-service.md apps/ui/legal/en/privacy-policy.md");
    expect(runbook).toContain('The same version must show the same day. A newer version must show the upload day.');
    expect(runbook).toContain('`Legal texts: ready for release.` with each text\'s day right (its live day for a version the site carries, the upload day for a new one: the release guide\'s section "The legal texts\' day")');
    expect(runbook).toContain('**1. The texts\' days are still right** (Mac, the upload folder). Run the date line of 1.8, step 3, again. A version the live site already carries must show its live day, and a new version must show today (the release guide\'s section "The legal texts\' day", `deploy/preview-release/v1/README.md`).');
    // PRECHECK reads each text by its own rule, and the runbook says which line it prints for each kind of version.
    const precheck = scriptOf('PRECHECK').lines;
    expect(precheck).toContain('for KT in TERMS:terms-of-service PRIVACY:privacy-policy; do');
    expect(precheck.join('\n')).toContain('echo "legal day: $T ${V:-unread}, in the live release, keeps ${WANT:-unread}"');
    expect(precheck.join('\n')).toContain('echo "legal day: $T ${V:-unread}, new in this release, takes $DAY"');
    expect(guide).not.toContain('for T in terms-of-service privacy-policy; do grep -qF "Effective $DAY "');
    expect(runbook).toContain('PRECHECK (step 14) reads both texts by the same rule. It prints one `legal day:` line per text: `new in this release, takes <today>` for a version this upload adds, and the live day for one the site already carries. Its `legal-date` subject stops it only when a text does not carry that day; a new day then needs a new commit (the release guide\'s section says how).');
    for (const gone of ['still asks both texts to take effect today', 'Ask before the upload day how that is settled', 'as both do today']) expect(runbook, gone).not.toContain(gone);
    // The versions the runbook names for this upload are the ones in the texts.
    expect(read('apps/ui/legal/en/terms-of-service.md')).toMatch(/Version 1\.0 · Effective /u);
    expect(read('apps/ui/legal/en/privacy-policy.md')).toMatch(/Version 1\.0 · Effective /u);
    // The section the runbook points to is there, and the line it greps is in both texts.
    expect(guide).toContain('**The legal texts\' day.** An upload that carries a new version');
    for (const text of ['terms-of-service', 'privacy-policy']) expect(read(`apps/ui/legal/en/${text}.md`), text).toMatch(/Version [0-9.]+ · Effective [0-9]{1,2} [A-Z][a-z]+ 20[0-9]{2}/u);
  });

  it('the line-up and thinking changes are activations; T+1 moves the line-up out of the env (SA11, addition D15, D23, D24)', () => {
    const prose = section.replace(/\s+/g, ' ');
    // The two plan members, the reviewed menus, and the order for a model the gate has not switched on yet.
    for (const text of ['`lineUp`: exactly `free_model_ids`, `premium_model_ids` and `thinking_levels`', '`answerSeats`: `writer` and `checker`',
      'GLM `high`, `low`; DeepSeek `high`, `low`, `none`; MiMo `default`, `none`; Claude Haiku `high`, `medium`, `low` (Qwen\'s menu, `default`, `low`, `medium`, `none`, stays for the debates recorded with it).',
      'Root switches it on at its spending gate', 'This stays root\'s step, and it comes first.']) expect(prose, text).toContain(text);
    const t1 = sectionOf(guide, '### The first upload with this change (T+1)');
    const t1Blocks = blocksOf(t1);
    // Step 1, before SB3: today's line-up printed by the new release's checker from the OLD release's API env file.
    expect(t1Blocks[0]!.lines.join('\n')).toContain('tools/preview-practice/check-thinking-levels.ts --print-line-up --settings "$E/api-$OLABEL.env" > "$TMP" )');
    expect(t1Blocks[0]!.lines).toContain('mv "$TMP" "$ART/line-up.json"');
    // Step 2: SB3 takes it (and only then: empty by default).
    const sb3 = scriptOf('SB3').lines;
    expect(sb3).toContain('LINEUP=\'\'                                                 # "$ART/line-up.json" when LINEUP1017 wrote it (a seated model moved to its newer build), or on the first upload with the line-up row (T+1); else empty');
    expect(sb3.find(line => line.startsWith('rel native-plan --operation plan --from "$FROM" '))).toContain('--hosted-billing "$HB" ${LINEUP:+--line-up "$LINEUP"} --out');
    // Step 3, after SB5: the new release's two env files keep only the gate part, checked, and no other line changes.
    const sockets = t1Blocks[1]!.lines.join('\n');
    expect(sockets).toContain('jq -ce \'{budget_socket, deployment, requested_thinking_level, scope_id} + (if has("anthropic_budget_socket") then {anthropic_budget_socket} else {} end)');
    expect(sockets).toContain('diff <(grep -v "^$K=" "$D") <(grep -v "^$K=" "$F.sockets") > /dev/null');
    expect(sockets).toContain("grep -q 'No line-up in this setting'");
    expect(prose).toContain('PREVIEW_LINE_UP_ENV_CONFLICT');
    // Step 4, before SB11: both halves check the new release's own site version.
    expect(t1Blocks[2]!.lines).toContain('RC=0; OUT=$(lc settings-version.mjs check "$LABEL" "$V" 2>&1) || RC=$?');
    // Owner 2026-10-23 (R79, R81): that same check is named as the dry check of the stricter one-call rule, before the
    // switch; a PASS tightens the boot in the upload after T+1, a FAIL stops for the owner.
    const t1Prose = t1.replace(/\s+/g, ' ');
    for (const text of ['This is also the dry check of the stricter "run ceiling covers one call" rule',
      '`settings-version.mjs check <label> <site version>` (the block below, before the switch)', 'fails `RUN_CEILING_BELOW_ONE_CALL` if not.',
      'If the check passes, the boot is made just as strict in the upload after T+1 (a follow-up code change, not part of this upload).',
      'If it fails with that code, nothing has started: stop and ask the owner before WB1 or anything else.']) expect(t1Prose, text).toContain(text);
    expect(t1Prose.indexOf('This is also the dry check')).toBeLessThan(t1Prose.indexOf('RC=0; OUT=$(lc settings-version.mjs check "$LABEL" "$V" 2>&1) || RC=$?'));
    // None of these blocks is a step of its own (the settings steps stay SV0-SV6, the upload's stay as STEPS).
    for (const block of t1Blocks) expect(stepOf(block)).toBeNull();
    // The providers page: automatic, one release later to drop a company; the page itself is never edited for a new
    // company (owner 2026-10-23 reworded its promise, superseding R21).
    const providers = sectionOf(guide, '### The providers page').replace(/\s+/g, ' ');
    for (const text of ['A line-up or model change never needs a website upload.', 'Adding a company is an upload',
      'The page itself needs no edit for this: it lists the company by itself, from the new release\'s declared targets, once that release is current',
      'its intro keeps saying "This list is kept up to date automatically. It always shows the companies we currently send data to." (owner, 2026-10-23)',
      'A company leaves the targets one release later.', 'never in that same upload', 'now only sets the new-debate page\'s fallback list']) expect(providers, text).toContain(text);
    // Owner 2026-10-23 (OA2): Privacy Policy 3.5 §14 and §5 stay, so an upload that adds a new AI company tells people
    // first and notes the change in the Register, before its switch; every other upload skips the step.
    for (const text of ['**A new AI company: tell people first, and note it in the Register (only an upload that adds one).**',
      'The Privacy Policy (its sections 14 and 5) makes two promises the owner keeps (2026-10-23), so before that upload\'s switch:',
      '**Privacy Policy §14: tell people before.** Before a new recipient starts receiving data, people are told by email and in the product, and given time to object.',
      'the switch (SB13; on the drained path, the downtime at DR2) waits until the notice has gone out and that time has passed.',
      'There is no tool for this in the release kit: the owner sends the notice.',
      '**Privacy Policy §5: note the change in the Register.** The Register is the `/providers` page; its facts are the reviewed catalogue in `apps/ui/lib/legal/pages.ts`',
      'with its facts checked by a person and its `checkedOn` date (the page shows it as "Last checked")', '`docs/missions/provider-register/FILL-IN.md` lists the fields.',
      'The Register has no version number or change list of its own today, so that dated row is the note',
      'No legal text changes for this step, and no Privacy Policy version.',
      'An upload that adds no new company skips this step: so does every activation (a line-up or model change) and a new model of a company the page already names.'])
      expect(providers, text).toContain(text);
    // The step names no shell block of its own (STEPS unchanged) and sits right after the "adding a company" bullet.
    expect(blocksOf(sectionOf(guide, '### The providers page'))).toHaveLength(0);
    expect(providers.indexOf('Adding a company is an upload')).toBeLessThan(providers.indexOf('A new AI company: tell people first'));
    expect(providers.indexOf('A new AI company: tell people first')).toBeLessThan(providers.indexOf('A company leaves the targets one release later.'));
    // The owner's yes before the switch names it, on both paths (SB6; the drained path's yes before DR2).
    const sb6 = sectionOf(guide, guide.split('\n').find(line => line.startsWith('### SB6. '))!).replace(/\s+/g, ' ');
    expect(sb6).toContain('- only when this upload adds a new AI company: that the Privacy Policy §14 notice went out (by email and in the product, on which date) and its time to object has passed, and that the company\'s dated Register row (§5) is in this release ("The providers page");');
    expect(sb6.indexOf('a new AI company')).toBeLessThan(sb6.indexOf('- the Caddy payment-marks rule (PM2), when this upload adds it.'));
    expect(sectionOf(guide, DRAINED).replace(/\s+/g, ' ')).toContain('When this upload adds a new AI company, the yes before DR2 also names the Privacy Policy §14 notice and the dated Register row (§5), as in SB6.');
    // A company the page lists while no line-up seats its models receives nothing yet: no
    // notice at that upload while only the team's accounts exist, and the notice before the activation that seats it.
    for (const text of ['**A company listed before it receives anything.** A company is added when it starts receiving data.',
      'When only the owner\'s and the team\'s accounts exist at such an upload, it owes no §14 notice: the company receives nothing at it.',
      'The notice is then owed before the activation that first seats one of its models, when any account outside the team exists by then, and that activation waits until the time to object has passed.',
      'When accounts outside the team exist already at such an upload, ask before its yes.',
      'An account outside the team is an account of anyone other than the owner and the team: the owner\'s own test sign-ups (MAIN-SITE.md 4.3) do not count; a friend\'s or NETOPIA\'s tester\'s do.']) expect(providers, text).toContain(text);
    // Every yes that says no notice is owed also says to ask when someone outside the team already has an account.
    expect(sb6).toContain('when someone outside the team already has an account, ask before this yes');
    expect(sectionOf(guide, DRAINED).replace(/\s+/g, ' ')).toContain('When someone outside the team already has an account then, ask before that yes ("The providers page").');
    expect(read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ')).toContain('No Privacy Policy section 14 notice is owed for the Amazon gate\'s removal: Amazon never received anything from the site');
    expect(providers.indexOf('A company listed before it receives anything')).toBeLessThan(providers.indexOf('A company leaves the targets one release later.'));
    expect(sb6).toContain('- only when this upload lists a company that no line-up seats yet: that no §14 notice is owed now, and why,');
    expect(sectionOf(guide, DRAINED).replace(/\s+/g, ' ')).toContain('the yes before DR2 says instead that no notice is owed, and why, and comes after the same six lines, `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`.');
    // The page's old promise and the step that said no notice goes out stay gone.
    for (const gone of ['Advance notice first', 'We tell you before a new provider receives any data', 'No notice goes out first'])
      expect(guide.replace(/\s+/g, ' '), gone).not.toContain(gone);
  });

  it('the switch activates the new release\'s own site version (SB13, DR6), and the old re-pin sections point to the activation', () => {
    for (const step of ['SB13', 'DR6']) {
      const lines = scriptOf(step).lines;
      const act = lines.indexOf(lines.find(line => line.startsWith('ACT=${KEY%%-*}; ACT=${ACT#r}'))!);
      const sw = lines.findIndex(line => line.includes('lc release-switch.mjs switch --to "$LABEL" --from "$OLABEL"'));
      expect(act, step).toBeGreaterThan(-1);
      expect(sw, step).toBeGreaterThan(act);
      // Final fix wave S10: the switch also refuses if the active version moved after the step's own read (AVN).
      expect(lines[sw], step).toContain('--activate "$ACT" --expect-active "$AVN" 2>&1) || SC=$?');
    }
    const kitV2 = sectionOf(guide, '## Publishing a new register version on the preview (publish kit v2)');
    expect(kitV2.indexOf('steps 5 and 6 are not how a settings change')).toBeLessThan(kitV2.indexOf('5. **Point both environment files at the new version.**'));
    const b5 = sectionOf(guide, '### B5. The two env edits');
    expect(b5.indexOf('B5 to B7 are not how a settings change')).toBeLessThan(b5.indexOf('```sh'));
    expect(sectionOf(guide, WAY_BACK)).toContain('**The settings each way back activates (side-by-side spec §11, §13).**');
  });

  it('an upload follows the active version: SB1 records it, SB3 plans from it, SB9 and DR5 publish only on it (ruling R69 fix round)', () => {
    const sb1 = scriptOf('SB1').lines;
    const activev = sb1.find(line => line.startsWith('activev() { '))!;
    expect(activev).toContain('if [ -f "$L/settings-version.mjs" ] && [ -f "$OCAPI/dialectical-engine/tools/settings-version/cli.ts" ]; then lc settings-version.mjs status');
    expect(activev).toContain('else printf \'%s\\n\' "${o#r}"; fi; }');
    expect(sb1.findIndex(line => line.startsWith('activev > "$S/active-before" || '))).toBeGreaterThan(sb1.indexOf('. "$NAMES"'));
    const sb3 = scriptOf('SB3').lines;
    const from = sb3.findIndex(line => line.startsWith('if [ "$AV" = "$OSITE" ]; then FROM=$S/native-plan.before.json; CP=$OART/native-plan-publish.json; else FROM=/opt/debateai-v3-preview/artifacts/settings-v$AV/native-plan-verify.json;'));
    const plan = sb3.findIndex(line => line.startsWith('rel native-plan --operation plan --from "$FROM" '));
    expect(from).toBeGreaterThan(-1);
    expect(plan).toBeGreaterThan(from);
    expect(sb3[plan]).toContain('${DS:+--checker deepseek --deepseek-enabled-on-gate yes} ${SEATS:+--answer-seats "$SEATS"} ${ROT:+--role-rotation "$ROT"} ${PANEL:+--panel-scoring "$PANEL"} ${CLARIFY:+--ask-clarify-policy "$CLARIFY"} ${ENDGAME:+--end-game "$ENDGAME"} --hosted-billing "$HB"');
    // A site rule (the clarifying call's two waits): empty unless the operator sets it, and the operator's page says it takes an upload.
    expect(sb3.filter(line => line.startsWith("CLARIFY=''"))).toHaveLength(1);
    expect(read('deploy/preview-auth-dev/v1/README.md')).toContain('It is a site rule: a new value needs an upload whose plan names it (`CLARIFY` in the release guide\'s SB3)');
    // The hosted inputs are the active version's, except where the owner's file is named (the site-inputs tests below).
    expect(sb3.some(line => line.startsWith('  HB=$(jq -c .hostedBilling "$ART/site-inputs.json") && NAMED=$(jq -c .change "$ART/site-inputs.json") && '))).toBe(true);
    expect(sb3).toContain('  HB=$(jq -c .hostedBilling "$FROM"); NAMED=\'[]\'');
    expect(sb3.join('\n')).toContain('[ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$AV" ] && cmp -s "$S/native-plan.before.json" "$ONP"');
    expect(scriptOf('SB9').lines.join('\n')).toContain('[ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$AV" ]');
    expect(scriptOf('SB9').lines.join('\n')).toContain('PREVIEW_REGISTER_BASE_NOT_ACTIVE');
    expect(scriptOf('DR5').lines.join('\n')).toContain('[ "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" = "$(cat "$S/active-before")" ]');
    // REG0 still names the key and guards that nothing was published meanwhile.
    expect(scriptOf('SB9').lines.join('\n')).toContain('the newest register is not $REG0');
  });

  it('SB13 and DR6 stop when settings were activated since SB3, before the switch (ruling R70)', () => {
    for (const step of ['SB13', 'DR6']) {
      const lines = scriptOf(step).lines;
      const read = lines.findIndex(line => line.startsWith('AVN=$(activev) || '));
      const guard = lines.findIndex(line => line.startsWith('[ "$AVN" = "$(cat "$S/active-before")" ] && [ "$AVN" = "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" ] || '));
      const sw = lines.findIndex(line => line.includes('lc release-switch.mjs switch --to "$LABEL" --from "$OLABEL"'));
      expect(read, step).toBeGreaterThan(-1);
      expect(guard, step).toBe(read + 1);
      expect(lines[guard], step).toContain(`${step}_NOT_DONE: settings were activated since SB3`);
      expect(sw, step).toBeGreaterThan(guard);
    }
    expect(section.replace(/\s+/g, ' ')).toContain('Never activate while an upload is between its SB3 and its SB13');
  });

  it('final fix wave S7: the drained path reads the active version before DR2 starts the downtime; DR6\'s guard names the downtime and rbD-B', () => {
    const dr2 = scriptOf('DR2').lines;
    const read = dr2.findIndex(line => line.startsWith('AVN=$(activev) || '));
    const guard = dr2.findIndex(line => line.startsWith('[ "$AVN" = "$(cat "$S/active-before")" ] && [ "$AVN" = "$(jq -r .baseRegisterVersion "$ART/register-proposal.json")" ] || '));
    const downtime = dr2.findIndex(line => line.startsWith('date -u +%s >> "$S/downtime-start-epoch"'));
    expect(read).toBeGreaterThan(-1);
    expect(guard).toBe(read + 1);
    expect(guard).toBeLessThan(downtime);
    expect(dr2[guard]).toContain('DR2_NOT_DONE: settings were activated since SB3 (active $AVN; nothing was stopped)');
    const dr6 = scriptOf('DR6').lines;
    const dr6Guard = dr6.find(line => line.startsWith('[ "$AVN" = "$(cat "$S/active-before")" ] && '))!;
    expect(dr6Guard).toContain('the site is DOWN since DR2');
    expect(dr6Guard).toContain('rbD-B');
  });

  it('SV1 keeps the active version\'s hosted inputs and choices; SV2 keeps the publish plan; the line-up draft never blocks a re-run', () => {
    const sv1 = steps.find(block => stepOf(block) === 'SV1')!.lines;
    expect(sv1).toContain('HB=$(jq -c .hostedBilling "$FROM")                         # the active version\'s hosted inputs; only perRunCeilingMicros may change');
    expect(sv1.join('\n')).toContain('.hostedBilling | {billing,dailyCeilingMicros,askRoomReads,teamFunding}');
    expect(sv1.find(line => line.startsWith('rel native-plan --operation plan --from "$FROM" '))).toContain('${DS:+--checker deepseek --deepseek-enabled-on-gate yes} ${SEATS:+--answer-seats "$SEATS"} ${ROT:+--role-rotation "$ROT"} ${PANEL:+--panel-scoring "$PANEL"} ${CLARIFY:+--ask-clarify-policy "$CLARIFY"} ${ENDGAME:+--end-game "$ENDGAME"} --hosted-billing "$HB"');
    expect(sv1.filter(line => line.startsWith("CLARIFY=''") && line.includes('SETTINGS_SITE_MEMBER_DIFFERS'))).toHaveLength(1);
    // Final fix wave S7: each install line of SV2 carries its own SV2_NOT_DONE marker.
    const sv2 = steps.find(block => stepOf(block) === 'SV2')!.lines;
    const copy = sv2.find(line => line.startsWith('install -o root -g root -m 0644 "$SART/native-plan-publish.json" "$VART/native-plan-publish.json" || '));
    expect(copy).toContain('SV2_NOT_DONE: ');
    expect(sv2.find(line => line.startsWith('install -d -o root -g root -m 0755 "$VART" || '))).toContain('SV2_NOT_DONE: ');
    const lineUp = blocks.find(block => block.lines.some(line => line.includes('--print-line-up')))!.lines;
    expect(lineUp.find(line => line.includes('--print-line-up'))).toContain('> "$TMP" )');
    expect(lineUp.at(-2)).toBe('mv "$TMP" "$SART/line-up.json"');
  });

  it('final fix wave: the guide says what F2, F7, F8, S15 and S16 changed, in plain words', () => {
    const prose = section.replace(/\s+/g, ' ');
    // F2d (ruling R77): re-checking the active version can only record PASS; how to recover when new debates wait.
    const sv3 = sectionOf(guide, '### SV3. The check (the dry boot) and its verdict').replace(/\s+/g, ' ');
    expect(sv3).toContain('Re-checking the active version can only record PASS.');
    expect(sv3).toContain('SETTINGS_VERDICT_ACTIVE_PAIR');
    const uploads = sectionOf(guide, '### Settings and uploads').replace(/\s+/g, ' ');
    expect(uploads).toContain('**If new debates wait ("switching") and do not start.**');
    expect(uploads).toContain('activate a passed version');
    expect(prose).toContain('ADMISSION_ACTIVE_VERSION_UNAVAILABLE');
    // F1, F2c: the page read's fallback line and the boot look's unfinished line are documented beside the alarm.
    for (const code of ['ADMISSION_ACTIVE_VERSION_UNCHECKED', 'ADMISSION_VIEW_FALLBACK']) expect(prose).toContain(code);
    // F7 (ruling R78): the rollback's order, in both places that describe it.
    for (const text of [uploads, sectionOf(guide, WAY_BACK).replace(/\s+/g, ' ')]) {
      expect(text).toContain('keeps the active version when');
      expect(text).toContain('never a version it only checked');
    }
    // F8 (ruling R80): the switch's live gate check also covers the new release's own site version.
    expect(uploads).toContain('whenever the version the switch activates differs from the active one');
    // S15: two API processes may disagree for about a second.
    expect(prose).toContain('for about a second after an activation two processes may disagree on the active version');
    // S16 (ruling R28, built in this wave): the storyteller as its own story checker is refused, seats left out included.
    expect(prose).toContain('answer-seats-storyteller-is-story-checker');
    expect(prose).toContain('counting a seat left out as the seat it follows');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// NV-07: the restore fence. H11 sits before the transition section (so the step order above is unchanged); every restore
// in the guide (rbB, rbB-T, rbD-B) and the lifecycle guide's nightly-dump restore revoke the restored sessions and mark
// the fence before any API starts, and H11 step 4 is the owner's way to release the public hold.
describe('NV-07: the restore fence in the guides', () => {
  const H11 = '### H11. The restore fence (from the release that carries NV-07)';
  const REVOKE = 'psqlq "UPDATE identity.session SET revoked_at = GREATEST(clock_timestamp(), created_at) WHERE revoked_at IS NULL"';
  const FENCE_QUESTION = 'FH=$(psqlq "SELECT to_regclass(\'identity.restore_fence\')';

  it('keeps H10 the NETOPIA alarm and puts H11 after it, before the hosted-base recipe', () => {
    const lines = guide.split('\n');
    expect(lines.filter(line => line.startsWith('### H10. '))).toEqual(['### H10. The alarm on NETOPIA\'s notify address']);
    expect(lines.filter(line => line.startsWith('### H11. The restore fence'))).toEqual([H11]);
    const at = guide.indexOf(`\n${H11}\n`);
    expect(at).toBeGreaterThan(guide.indexOf('\n### H10. '));
    expect(at).toBeLessThan(guide.indexOf('\n## A normal release on a hosted base'));
    expect(at).toBeLessThan(guide.indexOf(`\n${TRANSITION}\n`));
  });

  it('H11: the folder and drop-in, the SB5b-shaped setting, the INITIALISED check, and the read, reconcile and release', () => {
    const h11 = sectionOf(guide, H11);
    // H11's blocks sit inside its numbered steps (three spaces in), as H9's do.
    const blocks = blocksOf(h11.split('\n').map(line => line.replace(/^ {3}/, '')).join('\n'));
    // Step 1 is FENCEDIR, a script of the runbook's form; step 2 is still the one block that ends H11_DONE.
    expect(blocks[0]!.lines.slice(0, 2)).toEqual(['set -euo pipefail', NAMES_LINE]);
    expect(blocks[0]!.lines.at(-1)).toBe('echo FENCEDIR_DONE');
    for (const needle of ['install -d -m 0700 -o "$AU" -g "$AGRP" "$FD"', '/etc/systemd/system/debateai-preview-api@.service.d/zzzzzzzzzz-fence-restore.conf']) {
      expect(blocks[0]!.lines.join('\n'), needle).toContain(needle);
    }
    const step2 = blocks.filter(block => block.lines.at(-1) === 'echo H11_DONE');
    expect(step2).toHaveLength(1);
    const script = step2[0]!.lines;
    expect(script[0]).toBe('set -euo pipefail');
    expect(script[1]).toBe(NAMES_LINE);
    for (const needle of ['A=$E/api-$LABEL.env', '$ART/api-launch.json', "printf 'RESTORE_FENCE_PATH=%s\\n'", 'uniq -d', 'release-env.mjs same']) {
      expect(script.join('\n'), needle).toContain(needle);
    }
    expect(script.find(line => line.includes('H11_NOT_DONE'))).toContain('(SB5 or DR1 first)');
    for (const line of script.filter(code)) if (line.includes('_NOT_DONE')) expect(line, line).toMatch(/exit 1/);
    expect(h11).toContain('after DR1, before DR5');
    expect(h11).toContain('SELECT public_hold_since, last_revoked_at, last_revoked_counts FROM identity.restore_fence');
    expect(h11.split('\n').find(line => line.includes('restore_fence_release_public_hold_v1('))).toContain('# must print t');
    for (const words of ['fresh yes', 'next 60 s settle', 'rbD-B always sets the hold', 'SB7', '"outcome":"INITIALISED"']) expect(h11, words).toContain(words);
  });

  it('rbB-T and rbD-B revoke the restored sessions after the ledger check and before any API starts, then mark the fence', () => {
    for (const step of ['RBB_T', 'RBD_B']) {
      const lines = scriptOf(step).lines;
      const ledger = lines.findIndex(line => line.includes('public.debateai_schema_migration') && line.includes('= "$LEDGER0" ]') && line.includes(`${step}_NOT_DONE: the restored database`));
      const revoke = lines.findIndex(line => line.startsWith(REVOKE));
      const start = lines.findIndex(line => /^systemctl start "?debateai-preview-api/.test(line));
      expect(ledger, step).toBeGreaterThan(-1);
      expect(revoke, step).toBe(ledger + 1);
      expect(lines[revoke + 1]!.startsWith(`FENCE=/var/lib/debateai-v3-preview/api/restore-fence/fence; ${FENCE_QUESTION}`), step).toBe(true);
      expect(lines[revoke + 2], step).toContain('install -m 0600');
      expect(start, step).toBeGreaterThan(revoke + 2);
    }
    // rbB (the drained recipe of the old layout, before the transition) carries the same lines.
    const rbb = guide.slice(guide.indexOf('**rbB: from B3 on'), guide.indexOf('echo RBB_DONE'));
    const lines = rbb.split('\n');
    const revoke = lines.findIndex(line => line.startsWith(REVOKE));
    expect(revoke).toBeGreaterThan(lines.findIndex(line => line.includes('RBB_NOT_DONE: the restored database is not ledger')));
    expect(revoke).toBeLessThan(lines.findIndex(line => line.startsWith('systemctl start debateai-preview-api')));
    for (const line of lines.slice(revoke, revoke + 3)) {
      for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], line).toBe('RBB');
      expect(line, line).toMatch(/exit 1/);
    }
  });

  it('the prose of every restore and of SB5 and DR1 points to H11', () => {
    const paragraph = (start: string, end: string) => guide.slice(guide.indexOf(start), guide.indexOf(end, guide.indexOf(start)));
    expect(paragraph('**rbB: from B3 on', '```sh')).toContain('H11 step 4');
    expect(paragraph('**rbB-T: from TB3 on, at any later point.**', '```sh')).toContain('H11 step 4');
    expect(paragraph('**rbD-B: from DR4 on.**', '```sh')).toContain('H11 step 4');
    expect(sectionOf(guide, '### SB5. The three env files, and the database-ahead file')).toContain('H11 step 2');
    expect(sectionOf(guide, '#### DR1. The three env files')).toContain('H11 step 2');
  });

  it("the lifecycle guide's nightly-dump restore runs the same lines with its own archive, stamp and psqlq", () => {
    const lifecycle = read('deploy/preview-lifecycle/v1/README.md');
    const section = sectionOf(lifecycle, '## Restore a nightly dump');
    expect(section).toContain('H11 step 4');
    expect(section).toContain('rbD-B');
    const block = blocksOf(section).find(candidate => candidate.lines.some(line => line.includes('RESTORE_DONE')));
    expect(block).toBeDefined();
    const text = block!.lines.join('\n');
    for (const needle of ['S=/root/preview-archive/restore-$TS',
      'psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }',
      REVOKE, FENCE_QUESTION, 'RESTORE_DONE']) expect(text, needle).toContain(needle);
    for (const line of block!.lines.filter(line => line.includes('RESTORE_NOT_DONE'))) expect(line, line).toMatch(/exit 1/);
    // psqlq is the names file's definition byte for byte.
    expect(guide).toContain(text.split('\n').find(line => line.trimStart().startsWith('psqlq() {'))!.trimStart());
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// SB3's numbers: the owner's server file against the live settings version (site-inputs.mjs). The tool's own rules are
// tested in preview-site-inputs.test.ts and preview-release-artifacts.test.ts; here the guide's lines around them. Every
// number is made up (a multiple of eleven).

describe('SB3 publishes a changed number only where the owner names it, and prints no amount', async () => {
  const sb1 = scriptOf('SB1').lines, sb3 = scriptOf('SB3').lines, sb3b = scriptOf('SB3B').lines, sb3c = scriptOf('SB3C').lines;
  const section = sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB3. '))!);
  const flat = section.replace(/\s+/g, ' ');
  const jq = spawnSync('jq', ['--version']).status === 0;
  const bash = (script: string[]) => { try { return execFileSync('bash', ['-c', script.join('\n')], { encoding: 'utf8' }).trim(); } catch (error) { return String((error as { stdout?: string }).stdout ?? '').trim(); } };
  const INPUTS = ['perRunCeilingMicros', 'dailyCeilingMicros', 'askRoomReads', 'billingPlans', 'abuseLimits'];
  const numbers = (patch: Record<string, unknown> = {}) => ({ billing: 'on', perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000, askRoomReads: { limit: 66, windowMs: 66_000, capacity: 65_536 },
    billingPlans: { kind: 'BILLING_PLANS', plans: [{ plan_id: 'FREE', monthly_credit_micros: 440_000 }, { plan_id: 'PLUS', monthly_credit_micros: 7_700_000 }] }, abuseLimits: { kind: 'ABUSE_LIMITS', clarify_per_hour: 11 }, ...patch });
  const check = sb3.findIndex(line => line.startsWith('jq -e --argjson n "$NAMED" '));
  const NORM = 'def norm: if type == "number" then . + 0 elif type == "array" then map(norm) elif type == "object" then map_values(norm) else . end; ';

  it('CI has jq (the lines below are run, not only read)', () => {
    if (process.env.CI) expect(jq).toBe(true);
  });

  it('the two lists are empty unless the owner fills them in, and both reach the tool', () => {
    expect(sb3.find(line => line.startsWith('NEWNUM='))).toMatch(/^NEWNUM=''\s+# the numbers this upload takes from hosted-billing-v1\.json, on purpose: any of perRunCeilingMicros dailyCeilingMicros askRoomReads billingPlans abuseLimits teamFunding, one space between; empty = the live numbers stay$/);
    expect(sb3.find(line => line.startsWith('LIMITS='))).toMatch(/^LIMITS=''\s+# only with billingPlans in NEWNUM: /);
    const tool = sb3.indexOf('TOOL=$CAPI/dialectical-engine/deploy/preview-release/v1/release-artifacts.mjs');
    const detect = sb3.indexOf('if grep -qF "\'site-inputs\':" "$TOOL"; then');
    const report = sb3.findIndex(line => line.startsWith('  SI=$(rel site-inputs --operation report --from "$FROM" --site "$HB_ON") || { echo "SB3_NOT_DONE: '));
    const compose = sb3.findIndex(line => line.startsWith('  rel site-inputs --operation compose --from "$FROM" --site "$HB_ON" ${NEWNUM:+--change "$NEWNUM"} ${LIMITS:+--limits "$LIMITS"} --out "$ART/site-inputs.json" > /dev/null || { echo "SB3_NOT_DONE: '));
    const plan = sb3.findIndex(line => line.startsWith('rel native-plan --operation plan --from "$FROM" '));
    expect(tool).toBeGreaterThan(sb3.findIndex(line => line.startsWith('if [ "$AV" = "$OSITE" ]; then FROM=')));
    // A release that is not staged yet stops; it is never taken for an older tool.
    expect(sb3[tool + 1]).toMatch(/^\[ -f "\$TOOL" \] \|\| \{ echo "SB3_NOT_DONE: /);
    expect(detect).toBe(tool + 2);
    expect(report).toBe(detect + 1);
    // The lines are printed before anything is decided, so a stop still shows what differs.
    expect(sb3[report + 1]).toBe('  jq -r \'.lines[]\' <<<"$SI"');
    expect(compose).toBe(report + 2);
    expect(plan).toBeGreaterThan(compose);
    // Each refusal the tool can give is explained on a stop line, with what to do.
    for (const code of ['SITE_INPUTS_REFUSED', 'SITE_PLAN_LIST_DIFFERS', 'INPUT_REFUSED', 'FROM_PLAN_INVALID', 'NATIVE_APPROVAL_REQUIRED']) expect(sb3[report], code).toContain(code);
    for (const code of ['ARGUMENTS_REFUSED', 'SITE_CHANGE_NOT_NAMED', 'SITE_CHANGE_NAMED_BUT_SAME', 'SITE_LIMITS_NOT_NAMED', 'SITE_LIMITS_NAMED_BUT_SAME', 'SITE_INPUTS_REFUSED', 'SITE_BILLING_SWITCH_DIFFERS']) expect(sb3[compose], code).toContain(code);
    expect(sb3[compose]).toContain('nothing was written');
    // Nothing of the step exists yet when the numbers are compared: a stop leaves no file behind.
    expect(compose).toBeLessThan(sb3.findIndex(line => line.startsWith('put "$ART/native-plan-plan.json"')));
    expect(sb3.findIndex(line => line.includes('[ ! -e "$ART/site-inputs.json" ]') && line.includes('SB3_NOT_DONE'))).toBeLessThan(detect);
    // The words SB3 looks for are the tool's own: a change of spelling there would send every upload down the old path.
    expect(read('deploy/preview-release/v1/release-artifacts.mjs')).toContain("\n  'site-inputs': { required: ");
    // A file that does not read as JSON must not stop the way back: the names line gives an empty value, and SB3 stops on it.
    expect(sb1).toContain('HB_ON="$(jq -c \'.billing="on"\' /etc/debateai-v3-preview/hosted-billing-v1.json 2>/dev/null || true)"');
    expect(sb3.some(line => line.startsWith('[ "$(jq -r .billing <<<"$HB_ON")" = on ] || { echo "SB3_NOT_DONE: '))).toBe(true);
  });

  it('for a plan named in LIMITS, SB3 says whether an open subscription holds it, and prints no count', () => {
    const read = sb3.findIndex(line => line.startsWith('  HOLD=$(psqlq "SELECT DISTINCT e.plan_id FROM billing.subscription_event e JOIN billing.subscription_latest_v s ON s.subscription_id = e.subscription_id WHERE s.kind NOT IN (\'ENDED\',\'WITHDRAWN\',\'ERASURE_STOPPED\')") || { echo "SB3_NOT_DONE: '));
    expect(sb3[read - 1]).toBe('if [ -n "$LIMITS" ]; then');
    expect(sb3[read + 2]).toBe('fi');
    // Before the tool is asked, so the lines are there when the step then stops, and nothing is written yet.
    expect(read).toBeLessThan(sb3.indexOf('TOOL=$CAPI/dialectical-engine/deploy/preview-release/v1/release-artifacts.mjs'));
    const lines = (limits: string, held: string[], fail = false) => bash(['set -euo pipefail', `LIMITS='${limits}'`,
      `psqlq() { ${fail ? 'return 1' : `printf '%s\\n' ${held.map(plan => `'${plan}'`).join(' ') || "''"}`}; }`, ...sb3.slice(read - 1, read + 3), 'echo READ']).split('\n');
    expect(lines('PLUS PRO FREE', ['PLUS', 'MAX'])).toEqual(['PLUS: HELD by at least one open subscription', 'PRO: nobody holds it now', 'FREE: HELD by everyone without a paid plan', 'READ']);
    expect(lines('MAX', [])).toEqual(['MAX: nobody holds it now', 'READ']);
    // Nothing named: the database is not read at all.
    expect(lines('', [], true)).toEqual(['READ']);
    // A read that fails stops the step by name.
    expect(lines('PLUS', [], true)[0]).toMatch(/^SB3_NOT_DONE: the open subscriptions could not be read/);
  });

  it('no line of SB3, SB3b or SB3c prints a number of the file or of the plan', () => {
    for (const [step, lines] of [['SB3', sb3], ['SB3B', sb3b], ['SB3C', sb3c]] as const) {
      for (const line of lines.filter(code)) {
        // The hosted inputs are only ever handed to a tool or compared; they never reach echo, printf or a bare jq print.
        for (const echoed of line.matchAll(/echo "((?:[^"\\]|\\.)*)"/g)) expect(echoed[1], `${step}: ${line}`).not.toMatch(/\$\{?(HB|HB_ON|NUM|SI)\b|hostedBilling/);
        // The watched-rows line prints member names and counts only; its own test below hands it changed numbers and finds none printed.
        if (/^\s*jq /.test(line) && !/>\s*("\$N"|\/dev\/null)/.test(line)) expect(line, `${step}: ${line}`).toMatch(/^\s*jq -r '\.lines\[\]' <<<"\$SI"$|^jq -c '\{baseRegisterVersion,addedKeys,changedKeys,removedKeys,deltaSha256\}' |^jq -r '\["billingPolicy","costEnvelopePolicy","admissionPolicy",[^|]*\] as \$w \| \.delta\[\] \| .*"watched row /);
      }
    }
    // The one other print reads the record's lines, which hold names only (preview-site-inputs.test.ts).
    expect(sb3.filter(line => /jq -r /.test(line) && line.includes('site-inputs.json')).map(line => /jq -r [^|]*'([^']*)' "\$ART\/site-inputs\.json"/.exec(line)?.[1])).toEqual(['(.lines - $seen)[]']);
    expect(sb3.join('\n')).not.toContain("jq -c '{perRunCeilingMicros}'");
  });

  it('a release older than the site-inputs command publishes no changed number: the file must be the live numbers, whole', () => {
    const start = sb3.indexOf('else'), end = sb3.indexOf('fi', start);
    expect(start).toBeGreaterThan(-1);
    const branch = sb3.slice(start + 1, end).filter(code);
    expect(branch).toHaveLength(2);
    expect(branch[1]!.startsWith(`  [ -z "$NEWNUM$LIMITS" ] && [ "$(jq -cS '${NORM}norm' <<<"$HB")" = "$(jq -cS '${NORM}norm' <<<"$HB_ON")" ] || { echo "SB3_NOT_DONE: this release's tool has no site-inputs command`)).toBe(true);
    if (!jq) return;
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3-'));
    try {
      const run = (file: string, lists: string[] = ['', '']) => {
        writeFileSync(join(dir, 'from.json'), JSON.stringify({ operation: 'verify', hostedBilling: numbers() }));
        return bash(['set -euo pipefail', `FROM='${dir}/from.json'; HB_ON='${file}'; NEWNUM='${lists[0]}'; LIMITS='${lists[1]}'`, ...branch, 'echo "OLD_TOOL_OK $NAMED"']);
      };
      const text = (value: unknown) => JSON.stringify(value);
      // The same numbers, typed in another key order, and with a number spelled another way (jq 1.7 keeps a spelling).
      expect(run(text(Object.fromEntries(Object.entries(numbers()).reverse())))).toBe('OLD_TOOL_OK []');
      expect(run(text(numbers()).replace('11000000', '1.1e7').replace('3300000', '3300000.0'))).toBe('OLD_TOOL_OK []');
      for (const input of INPUTS) expect(run(text(numbers({ [input]: input.endsWith('Micros') ? 2_200_000 : { changed: 11 } }))), input).toMatch(/^SB3_NOT_DONE: /);
      expect(run(text(numbers()), ['billingPlans', ''])).toMatch(/^SB3_NOT_DONE: /);
      expect(run(text(numbers()), ['', 'PLUS'])).toMatch(/^SB3_NOT_DONE: /);
      // An unreadable file (the names line gave nothing) stops too.
      expect(run('')).toMatch(/^SB3_NOT_DONE: /);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the proposal must change exactly the numbers named, member by member', () => {
    expect(check).toBeGreaterThan(sb3.findIndex(line => line.startsWith('OUT=$(nat "$ART/register-proposal.json")')));
    expect(check).toBeLessThan(sb3.findIndex(line => line.startsWith('sha256sum "$ART/native-plan-plan.json" "$ART/register-proposal.json" > "$S/plan-proposal.sha256"')));
    expect(sb3[check]).toContain('SB3_NOT_DONE: the numbers the proposal changes are not exactly the inputs NEWNUM names');
    if (!jq) return;
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3-rows-'));
    try {
      const cost = { per_run_ceiling_micros: 3_300_000, daily_ceiling_micros: 11_000_000, band: { close_basis_points: 9900 } };
      const admission = { ask_room_reads: { key: 'owner', limit: 66, window_ms: 66_000, capacity: 65_536 }, sign_in: { limit: 11 } };
      const entry = (rowKey: string, before: unknown, after: unknown, sourceRef = false) => ({ rowKey, change: before === null ? 'added' : 'changed',
        oldValueJsonText: before === null ? null : JSON.stringify(before), newValueJsonText: JSON.stringify(after), oldSourceRef: before === null ? null : 'x', newSourceRef: sourceRef ? 'y' : 'x' });
      const verdict = (named: string[], delta: unknown[]) => {
        writeFileSync(join(dir, 'register-proposal.json'), JSON.stringify({ delta }));
        return bash(['set -euo pipefail', `ART='${dir}'; NAMED='${JSON.stringify(named)}'`, sb3[check]!, 'echo NUMBERS_OK']);
      };
      const code = [entry('nodeRuntimeVersion', { v: 'v26' }, { v: 'v26' }, true), entry('judgeContractHash', { sha256: 'a' }, { sha256: 'b' })];
      expect(verdict([], code)).toBe('NUMBERS_OK');
      // Each input alone, named: passes; the same delta with nothing named, or with another input named, stops.
      const one: Record<string, unknown> = {
        perRunCeilingMicros: entry('costEnvelopePolicy', cost, { ...cost, per_run_ceiling_micros: 2_200_000 }),
        dailyCeilingMicros: entry('costEnvelopePolicy', cost, { ...cost, daily_ceiling_micros: 22_000_000 }),
        askRoomReads: entry('admissionPolicy', admission, { ...admission, ask_room_reads: { ...admission.ask_room_reads, limit: 77 } }),
        billingPlans: entry('billingPlans', numbers().billingPlans, { kind: 'BILLING_PLANS', plans: [] }),
        abuseLimits: entry('abuseLimits', numbers().abuseLimits, { kind: 'ABUSE_LIMITS', clarify_per_hour: 22 })
      };
      for (const input of INPUTS) {
        expect(verdict([input], [...code, one[input]]), input).toBe('NUMBERS_OK');
        expect(verdict([], [...code, one[input]]), input).toMatch(/^SB3_NOT_DONE: /);
        expect(verdict([INPUTS[(INPUTS.indexOf(input) + 1) % INPUTS.length]!], [...code, one[input]]), input).toMatch(/^SB3_NOT_DONE: /);
        // Named, and the proposal does not change it: the change did not take.
        expect(verdict([input], code), input).toMatch(/^SB3_NOT_DONE: /);
      }
      // A code-owned member of the ceilings row or of the admission row may move with nothing named, and beside a named number.
      const band = entry('costEnvelopePolicy', cost, { ...cost, band: { close_basis_points: 9800 } }), scope = entry('admissionPolicy', admission, { ...admission, sign_in: { limit: 22 } });
      expect(verdict([], [...code, band, scope])).toBe('NUMBERS_OK');
      expect(verdict(['costEnvelopePolicy'], [...code, band])).toMatch(/^SB3_NOT_DONE: /);
      // Both ceilings moved and only one is named: stops. Both named: passes.
      const both = entry('costEnvelopePolicy', cost, { ...cost, per_run_ceiling_micros: 2_200_000, daily_ceiling_micros: 22_000_000 });
      expect(verdict(['perRunCeilingMicros'], [...code, both])).toMatch(/^SB3_NOT_DONE: /);
      expect(verdict(['dailyCeilingMicros', 'perRunCeilingMicros'], [...code, both])).toBe('NUMBERS_OK');
      // Only a source reference moved: no number changed. A row added whole counts as its numbers changing.
      expect(verdict([], [...code, entry('billingPlans', numbers().billingPlans, numbers().billingPlans, true)])).toBe('NUMBERS_OK');
      expect(verdict(['abuseLimits'], [...code, entry('abuseLimits', null, numbers().abuseLimits)])).toBe('NUMBERS_OK');
      expect(verdict([], [...code, entry('abuseLimits', null, numbers().abuseLimits)])).toMatch(/^SB3_NOT_DONE: /);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // The whole path once, with the real pieces: the tool's choice, the register kit's own delta over a base sealed from
  // the live numbers, and the guide's check line on that delta.
  const kit = await import('../../deploy/' + 'preview-auth-dev/v1/publish-register-v3.ts');
  const kitV2 = await import('../../deploy/' + 'preview-auth-dev/v1/publish-register-v2.ts');
  const registerModule = await import('@debateai/register');
  const owned = await import('../../packages/register/src/staff-access-policy.js');
  const operator = await import('../../deploy/' + 'preview-auth-dev/v1/native-operator.mjs');
  const siteInputs = await import('../../deploy/' + 'preview-release/v1/site-inputs.mjs');
  const { TEST_OWNER_LIMIT_ROWS } = await import('../support/hostedRegisterRows.js');

  it('end to end: what the tool chooses is what the register kit changes, and the check line agrees', async () => {
    if (!jq) return;
    const live = { billing: 'on', perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000, askRoomReads: { limit: 60, windowMs: 60_000, capacity: 65_536 }, ...TEST_OWNER_LIMIT_ROWS };
    const runtime = (observedAt: string) => ({ nodeVersion: 'v26.8.2', pnpmVersion: '11.20.0', sourceRevision: 'c'.repeat(40), sourceTree: 'd'.repeat(40), operatorSha256: 'e'.repeat(64), observedAt });
    const bootstrap = await registerModule.loadBootstrapRegister();
    const sorted = (rows: any[]) => [...rows].sort((a, b) => a.rowKey.localeCompare(b.rowKey, 'en'));
    // The local base also carries the engine row in force and its length row, as every live version from 20 to 50 does:
    // the kits refuse to compose a version without the engine row (engine-row-required).
    const local = sorted([...await kitV2.buildPreviewSourceRowsV2(bootstrap, runtime('2026-10-12T09:00:00.000Z')),
      ...[owned.STAFF_ACCESS_POLICY_REGISTER_ROW, owned.INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW].map((row: any) => ({ rowKey: row.rowKey, valueJsonText: registerModule.canonicalRegisterJson(row.valueAst), sourceRef: row.sourceRef })),
      ...[registerModule.engineVersionPolicyRow(registerModule.engineVersionPolicyStartValues(), 'live versions 20 to 50: the engine row in force (test fixture)'),
        registerModule.lengthGuidancePolicyRow(registerModule.lengthGuidancePolicyStartValues(), 'live versions 20 to 50: the length row (test fixture)')]
        .map((row: any) => ({ rowKey: row.rowKey, valueJsonText: row.valueJsonText, sourceRef: row.sourceRef }))]);
    /** A version sealed with `hosted` over `base`: its rows are what the database then holds. */
    const seal = async (hosted: unknown, base: any[], observedAt: string) => kit.composePreviewSnapshotV3({ sourceRows: await kit.buildPreviewSourceRowsV3(bootstrap, runtime(observedAt), hosted),
      baseRows: base, baseRegisterVersion: '12', baseSnapshotSha256: registerModule.computeRegisterSnapshotSha256(base) });
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3-e2e-'));
    try {
      const verdict = (named: readonly string[], delta: unknown) => {
        writeFileSync(join(dir, 'register-proposal.json'), JSON.stringify({ delta }));
        return bash(['set -euo pipefail', `ART='${dir}'; NAMED='${JSON.stringify(named)}'`, sb3[check]!, 'echo NUMBERS_OK']);
      };
      const database = sorted([...(await seal(live, local, '2026-10-13T12:00:00.000Z')).rows]);
      /** SB3 for one owner's file: the tool's choice, then the kit's proposal over the database's rows. */
      const upload = async (file: any, lists: { change?: string; limits?: string } = {}, rows = database) => {
        const chosen = siteInputs.composeSiteInputs(live, file, lists);
        const proposal = await seal(operator.validateHostedBillingChoice(chosen.hostedBilling), rows, '2026-10-20T12:00:00.000Z');
        return { chosen, proposal, verdict: verdict(chosen.change, proposal.delta) };
      };
      // Nothing named, nothing different: only code rows move (the runtime row's time), and the check passes.
      const same = await upload(JSON.parse(JSON.stringify(live)));
      expect(same.proposal.changedKeys).toEqual(['nodeRuntimeVersion']);
      expect(same.verdict).toBe('NUMBERS_OK');
      // A higher day's ceiling, more Plus credit and a higher abuse limit, all three named; Plus is named too, since a
      // raised limit cannot be taken back for a month.
      const file = JSON.parse(JSON.stringify(live));
      file.dailyCeilingMicros += 11_000_000;
      file.billingPlans.plans[1].monthly_credit_micros += 1_100_000;
      file.abuseLimits.flag_per_site_day += 11;
      await expect(upload(file, { change: 'abuseLimits billingPlans dailyCeilingMicros' })).rejects.toMatchObject({ code: 'SITE_LIMITS_NOT_NAMED', fields: ['PLUS'] });
      const changed = await upload(file, { change: 'abuseLimits billingPlans dailyCeilingMicros', limits: 'PLUS' });
      expect([...changed.proposal.changedKeys].sort()).toEqual(['abuseLimits', 'billingPlans', 'costEnvelopePolicy', 'nodeRuntimeVersion']);
      expect(changed.verdict).toBe('NUMBERS_OK');
      // The very same proposal against another list of names stops.
      expect(verdict([], changed.proposal.delta)).toMatch(/^SB3_NOT_DONE: /);
      expect(verdict(['billingPlans', 'dailyCeilingMicros'], changed.proposal.delta)).toMatch(/^SB3_NOT_DONE: /);
      expect(verdict(['abuseLimits', 'billingPlans', 'dailyCeilingMicros', 'perRunCeilingMicros'], changed.proposal.delta)).toMatch(/^SB3_NOT_DONE: /);
      // The kept plan says the live numbers, but the database's version was sealed with another per-debate ceiling:
      // the tool sees nothing to name, the kit's delta moves that ceiling, and the check stops the step.
      const drifted = sorted([...(await seal({ ...live, perRunCeilingMicros: 2_200_000 }, local, '2026-10-13T12:00:00.000Z')).rows]);
      const stale = await upload(JSON.parse(JSON.stringify(live)), {}, drifted);
      expect(stale.chosen.change).toEqual([]);
      expect(stale.proposal.changedKeys).toContain('costEnvelopePolicy');
      expect(stale.verdict).toMatch(/^SB3_NOT_DONE: the numbers the proposal changes are not exactly the inputs NEWNUM names \(\[\]\)/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the delta line for a number change names the members that differ and prints none of their values', () => {
    const block = blocksOf(section).find(candidate => candidate.lines.some(line => line.includes('members that differ (values not printed)')))!;
    expect(block.lines).toHaveLength(1);
    expect(flat).toContain('With `NEWNUM` not empty, use this line instead of A9\'s first one');
    if (!jq) return;
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3-delta-'));
    try {
      const row = (rowKey: string, before: unknown, after: unknown, reason = 'owner-hosted-billing-input') => ({ rowKey, change: before === null ? 'added' : 'changed', reason,
        oldValueJsonText: before === null ? null : JSON.stringify(before), newValueJsonText: JSON.stringify(after) });
      writeFileSync(join(dir, 'register-proposal.json'), JSON.stringify({ delta: [
        row('billingPlans', numbers().billingPlans, { kind: 'BILLING_PLANS', plans: [{ plan_id: 'FREE', monthly_credit_micros: 550_000 }] }),
        row('costEnvelopePolicy', { per_run_ceiling_micros: 3_300_000, daily_ceiling_micros: 11_000_000, currency: 'USD' }, { per_run_ceiling_micros: 3_300_000, daily_ceiling_micros: 22_000_000, currency: 'USD' }),
        row('abuseLimits', null, { kind: 'ABUSE_LIMITS', clarify_per_hour: 11 }),
        row('judgeContractHash', { sha256: '77777' }, { sha256: '88888' }, 'reviewed-current-source-facet')
      ] }));
      const printed = bash(['set -euo pipefail', `ART='${dir}'`, ...block.lines]).split('\n');
      expect(printed).toEqual([
        'changed billingPlans (owner-hosted-billing-input)', '  members that differ (values not printed): plans',
        'changed costEnvelopePolicy (owner-hosted-billing-input)', '  members that differ (values not printed): daily_ceiling_micros',
        'added abuseLimits (owner-hosted-billing-input)', '  members that differ (values not printed): clarify_per_hour kind',
        'changed judgeContractHash (reviewed-current-source-facet)', '  old: {"sha256":"77777"}', '  new: {"sha256":"88888"}'
      ]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('SB3b sets SB3\'s files aside only while nothing was applied or published from them', () => {
    const guard = sb3b.findIndex(line => line.startsWith('for F in native-plan-apply-and-plan.json native-apply-and-plan.json native-plan-publish.json register-published.json; do [ ! -e "$ART/$F" ] || { echo "SB3B_NOT_DONE: '));
    const move = sb3b.findIndex(line => line.startsWith('for F in "$NP" "$ART/native-plan-plan.json" "$ART/register-proposal.json" "$ART/site-inputs.json" "$S/plan-proposal.sha256"; do [ ! -e "$F" ] || mv "$F" "$D/" || { echo "SB3B_NOT_DONE: '));
    expect(guard).toBeGreaterThan(-1);
    expect(move).toBeGreaterThan(guard);
    // Moved into a new folder of the upload's own archive; nothing is deleted, and a second run in the same second stops.
    const folder = sb3b.indexOf('D=$S/sb3-$(date -u +%Y%m%dT%H%M%SZ)');
    expect(sb3b[folder + 1]).toMatch(/^\[ ! -e "\$D" \] \|\| \{ echo "SB3B_NOT_DONE: /);
    expect(sb3b.join('\n')).not.toMatch(/\brm\b/);
    // Every file SB3 refuses to find again is among the ones SB3b moves.
    for (const file of ['"$NP"', '"$ART/native-plan-plan.json"', '"$ART/register-proposal.json"', '"$ART/site-inputs.json"']) expect(sb3.some(line => line.includes(`[ ! -e ${file} ]`) && line.includes('SB3_NOT_DONE')), file).toBe(true);
    if (!jq) return;
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3b-'));
    try {
      const art = join(dir, 'art'), archive = join(dir, 's');
      const run = (extra: string[] = []) => {
        for (const folderPath of [art, archive]) execFileSync('mkdir', ['-p', folderPath]);
        for (const name of ['native-plan-plan.json', 'register-proposal.json', 'site-inputs.json', ...extra]) writeFileSync(join(art, name), '{"p":1}');
        writeFileSync(join(dir, 'np.json'), '{"p":1}'); writeFileSync(join(archive, 'plan-proposal.sha256'), 'x');
        return bash(['set -euo pipefail', `ART='${art}'; S='${archive}'; NP='${dir}/np.json'`, 'install() { mkdir -p "${@: -1}"; }', ...sb3b.slice(2)]).split('\n');
      };
      expect(run().at(-1)).toBe('SB3B_DONE');
      for (const moved of [join(dir, 'np.json'), join(art, 'native-plan-plan.json'), join(art, 'site-inputs.json')]) expect(existsSync(moved), moved).toBe(false);
      // After SB8 or SB9 wrote from the plan, nothing moves.
      expect(run(['native-plan-publish.json'])[0]).toMatch(/^SB3B_NOT_DONE: .*native-plan-publish\.json exists/);
      expect(readFileSync(join(art, 'native-plan-plan.json'), 'utf8')).toBe('{"p":1}');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('SB3c writes only the named inputs into the owner\'s file, keeps the file before, and prints names only', () => {
    expect(sb3c.find(line => line.startsWith('KEEP='))).toMatch(/^KEEP=''\s+# the inputs to write: /);
    const names = sb3c.findIndex(line => line.startsWith('printf \'%s\\n\' "$KEEP" | grep -qxE '));
    const free = sb3c.findIndex(line => line.startsWith('[ ! -e "$B" ] && [ ! -e "$N" ] || { echo "SB3C_NOT_DONE: '));
    const copyLine = sb3c.findIndex(line => line.startsWith('cp -p "$F" "$B" && cmp -s "$F" "$B" || { echo "SB3C_NOT_DONE: '));
    const write = sb3c.findIndex(line => line.startsWith('jq -s --arg keep "$KEEP" '));
    const keys = sb3c.findIndex(line => line.startsWith('[ "$(jq -r \'keys - ["teamFunding"] | join(",")\' "$N")" = '));
    const place = sb3c.findIndex(line => line.startsWith('install -o root -g root -m 0600 "$N" "$F.new" && mv "$F.new" "$F" && cmp -s "$N" "$F" || { echo "SB3C_NOT_DONE: '));
    const loop = sb3c.indexOf('for K in perRunCeilingMicros dailyCeilingMicros askRoomReads billingPlans abuseLimits; do');
    expect(names).toBeGreaterThan(-1);
    expect(free).toBeGreaterThan(sb3c.indexOf('umask 077'));
    // The copy of the file before is never written over: a second run in the same second stops first.
    expect([copyLine, write, keys, place, loop]).toEqual([free + 1, free + 2, free + 3, free + 4, free + 6]);
    expect(sb3c).toContain('[ ! -L "$F" ] && [ "$(stat -c \'%a %U %h\' "$F")" = "600 root 1" ] || { echo "SB3C_NOT_DONE: $F is not root\'s own 0600 file: ask"; exit 1; }');
    // The live version by default, read as SB3 reads it, and only while it is still the live one.
    expect(sb3c.join('\n')).toContain('[ "$(jq -r .approval.publication.registerVersion "$SRC")" = "$AV" ] && [ "$(activev)" = "$AV" ] || { echo "SB3C_NOT_DONE: ');
    // The last line says which settings version the numbers came from (a version, never an amount).
    expect(sb3c.at(-2)).toMatch(/^echo "written from settings version \$\(jq -r \.approval\.publication\.registerVersion "\$SRC"\) /);
    if (!jq) return;
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3c-'));
    try {
      const file = numbers({ billing: 'anything', perRunCeilingMicros: 2_200_000, abuseLimits: { kind: 'ABUSE_LIMITS', clarify_per_hour: 22 }, dailyCeilingMicros: 22_000_000 });
      const run = (keep: string, fileText = JSON.stringify(file)) => {
        writeFileSync(join(dir, 'file.json'), fileText);
        writeFileSync(join(dir, 'plan.json'), JSON.stringify({ operation: 'verify', hostedBilling: numbers() }));
        const out = bash(['set -euo pipefail', `F='${dir}/file.json'; N='${dir}/new.json'; SRC='${dir}/plan.json'; KEEP='${keep}'`, sb3c[names]!, sb3c[write]!, sb3c[keys]!, 'mv "$N" "$F"', ...sb3c.slice(loop, loop + 3), 'echo WRITTEN']);
        return { out: out.split('\n'), now: JSON.parse(readFileSync(join(dir, 'file.json'), 'utf8')) };
      };
      const kept = run('perRunCeilingMicros abuseLimits');
      // The two named inputs are the live ones now; the day's ceiling stays the file's own, and so does its billing word.
      expect(kept.now).toEqual({ ...file, perRunCeilingMicros: 3_300_000, abuseLimits: numbers().abuseLimits });
      expect(kept.out).toEqual(['SAME perRunCeilingMicros', 'DIFFERENT dailyCeilingMicros', 'SAME askRoomReads', 'SAME billingPlans', 'SAME abuseLimits', 'WRITTEN']);
      expect(run(INPUTS.join(' ')).now).toEqual({ ...numbers(), billing: 'anything' });
      // A number the file spells another way is still the same number.
      expect(run('abuseLimits', JSON.stringify({ ...numbers(), dailyCeilingMicros: 0 }).replace('"dailyCeilingMicros":0', '"dailyCeilingMicros":1.1e7')).out).toContain('SAME dailyCeilingMicros');
      // A list with two spaces, a tab, a comma or an unknown name stops before anything is written.
      for (const bad of ['perRunCeilingMicros  abuseLimits', ' abuseLimits', 'abuseLimits,askRoomReads', 'billing', '', 'abuseLimits\tbillingPlans']) {
        const stopped = run(bad);
        expect(stopped.out, bad).toEqual(['SB3C_NOT_DONE: KEEP is not input names with one space between']);
        expect(stopped.now, bad).toEqual(file);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the text says what the owner does, what reaches the people who already have a plan, and how to go back', () => {
    for (const text of [
      '**Nothing changes (most uploads).** Leave `NEWNUM` and `LIMITS` empty.',
      'It never prints an amount',
      'A subscriber\'s renewals keep charging the price recorded for that subscriber when they bought (Terms section 12), after a rise and after a cut alike.',
      '**An upgrade shown before the switch and paid after it.** The person pays the amount they were shown. What the plan is renewed at depends on the release that showed it.',
      '**an upload whose old release is such an older one must not change a plan\'s prices**: no `prices` line may print.',
      'The reading errs to one side only: `HELD` is printed when an open subscription names the plan anywhere in its history',
      '**If the file changes after SB2, by hand or by SB3c, run SB2 again before SB3**',
      'For each plan named there SB3 prints `HELD` or `nobody holds it now`',
      'Each person\'s month keeps the numbers it started with.',
      '**A lower limit** reaches each person when their own next month starts, never before.',
      'No day already used is counted again, nobody is stopped in a month they already started, and no running debate pauses.',
      '**A higher limit** reaches everyone on the plan at the switch.',
      '**A higher limit cannot be taken back inside a month.**',
      'A credit lowered later never makes a refund smaller',
      'A raised reserve does not make new questions stop earlier in a month already started.',
      'The product sends no notice and has no acceptance step for limits.',
      '**a plan whose limits change, up or down, is named in `LIMITS`.**',
      'Naming a plan whose limit goes **lower**, or whose line says `changed`, is the owner\'s statement that the people on that plan were told first (Terms section 12), or that nobody holds it',
      'a paid plan named only because the smallest paid reserve moved is one of these',
      'Naming a plan whose limit goes **higher** is the owner\'s statement that the number was checked twice, because it cannot be taken back for a month.',
      'A day or week cap added where the plan had none is a lower limit',
      'every such line ends "at the switch"',
      'when that smallest one moves, every paid plan must be named',
      'Do not name it (that would publish the old value again). Run SB3c with `KEEP=\'perRunCeilingMicros\'`',
      '**Editing the owner\'s file.**',
      '**A release older than this step.**'
    ]) expect(flat, text).toContain(text);
    const back = sectionOf(guide, WAY_BACK).replace(/\s+/g, ' ');
    expect(back).toContain('A way back that makes the old release current again (WB2) also brings the numbers before back');
    expect(back).toContain('**When the upload had raised a plan\'s limits, WB2 does not take the raise back from the people whose month saw it**');
    expect(back).toContain('When the upload had lowered a limit, WB2 brings the higher number back for everyone at once.');
    // The line that tells whether the old release keeps a month on its own numbers looks for a name the API's composition really has.
    expect(back).toContain('`grep -c createBillingPlansInForce "$OCAPI/dialectical-engine/apps/api/src/main.ts"`');
    expect(read('apps/api/src/main.ts')).toContain('createBillingPlansInForce({');
    // The guide no longer says a lower limit reaches a month already started, or that a way back lowers a raise again.
    for (const gone of ['hit everyone', 'counted again over the days already used', 'WB2 lowers them again', 'do not lower a plan\'s limits while anyone holds']) {
      expect(flat, gone).not.toContain(gone);
      expect(read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' '), gone).not.toContain(gone);
    }
    expect(back).toContain('put the numbers before into the owner\'s file with SB3c');
    // The yes names a number change and, for a named plan, that nobody holds it or when its people were told.
    expect(sectionOf(guide, '### SB6. The owner\'s fresh yes').replace(/\s+/g, ' ')).toContain('only when SB3\'s `NEWNUM` is not empty: the inputs it names; and, with plans in `LIMITS`, those plans, and for each one whose limit goes lower or is said to have changed either that nobody holds it or the date the people on it were told, and for each one whose limit goes higher that the number was checked twice');
    // The line that tells whether the old release saves an upgrade's shown price looks for a name the upgrade code really has.
    expect(flat).toContain('`grep -c monthlyQuoteIdOf "$OCAPI/dialectical-engine/apps/api/src/billing/upgrade.ts"`');
    expect(read('apps/api/src/billing/upgrade.ts')).toContain('export function monthlyQuoteIdOf(');
    // The drained path never runs SB6: its own yes names the same, and its numbers have their own way back (no WB2 after DR6).
    const drainedFlat = drained.replace(/\s+/g, ' ');
    expect(drainedFlat).toContain('When SB3\'s `NEWNUM` is not empty, the yes before DR2 names the inputs it names; and, with plans in `LIMITS`, those plans, and for each one whose limit goes lower or is said to have changed either that nobody holds it or the date the people on it were told, and for each one whose limit goes higher that the number was checked twice, as in SB6.');
    // The runbook the owner follows on upload day says the same two statements for its own yes before DR2.
    expect(read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ')).toContain('your yes before DR2 names the inputs in it, and for each plan in `LIMITS`: when its limit goes lower or is said to have changed, either that nobody holds it or the date its people were told; when its limit goes higher, that you checked the number twice.');
    expect(drainedFlat).toContain('**The numbers on the drained path (SB3\'s `NEWNUM`).** DR6 marks the old release retired, so there is no switch back to it (no WB2) once the upload is done.');
    // Both places that send the reader there quote the paragraph's own first words.
    expect(back).toContain('After a drained upload there is no WB2: see "The numbers on the drained path"');
    expect(read('deploy/preview-auth-dev/v1/MAIN-SITE.md')).toContain('The release guide says both under "The numbers on the drained path".');
    // The order table names the two new steps between SB3 and SB4.
    expect(sideBySide).toMatch(/\n\| SB3 \|[^\n]*\n\| SB3b \|[^\n]*\n\| SB3c \|[^\n]*\n\| ENDGAMEPOLICY \|[^\n]*\n\| SB4 \|/);
  });

  it('the file is edited as a checked copy, never in place', () => {
    const block = blocksOf(section).find(candidate => candidate.lines.some(line => line.includes('COPY_READS')))!;
    expect(block.lines).toHaveLength(4);
    expect(block.lines[3]).toBe('install -o root -g root -m 0600 /root/hosted-billing-v1.edit.json /etc/debateai-v3-preview/hosted-billing-v1.json.new && mv /etc/debateai-v3-preview/hosted-billing-v1.json.new /etc/debateai-v3-preview/hosted-billing-v1.json');
    if (!jq) return;
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3-edit-'));
    try {
      const reads = (text: string) => { writeFileSync(join(dir, 'edit.json'), text); return bash(['set -uo pipefail', block.lines[1]!.replaceAll('/root/hosted-billing-v1.edit.json', join(dir, 'edit.json'))]); };
      expect(reads(JSON.stringify(numbers()))).toBe('COPY_READS');
      // A trailing comma, a missing input and an extra one all fail the check.
      expect(reads(JSON.stringify(numbers()).replace(/\}$/, ',}'))).toBe('');
      const { abuseLimits: _dropped, ...five } = numbers();
      expect(reads(JSON.stringify(five))).toBe('');
      expect(reads(JSON.stringify({ ...numbers(), extra: 11 }))).toBe('');
      // Team funding's limits are the one optional input, as an object.
      expect(reads(JSON.stringify({ ...numbers(), teamFunding: FUNDING }))).toBe('COPY_READS');
      expect(reads(JSON.stringify({ ...numbers(), teamFunding: 7 }))).toBe('');
      expect(reads(JSON.stringify({ ...numbers(), teamFunding: null }))).toBe('');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  /** Made-up team funding limits: a quota of at most 7 dollars, 2 a day, 5 a week, for at most 7 days. */
  const FUNDING = { maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000, maximumLifetimeMs: 604_800_000 };
  it('team funding: NEWNUM may name teamFunding, which stands for the three rows the proposal changes as the owner\'s team funding input', () => {
    if (!jq) return;
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3-funding-'));
    try {
      const entry = (rowKey: string, reason: string) => ({ rowKey, change: 'changed', reason, oldValueJsonText: '{"a":1}', newValueJsonText: '{"a":2}' });
      const verdict = (named: string[], delta: unknown[]) => {
        writeFileSync(join(dir, 'register-proposal.json'), JSON.stringify({ delta }));
        return bash(['set -euo pipefail', `ART='${dir}'; NAMED='${JSON.stringify(named)}'`, sb3[check]!, 'echo NUMBERS_OK']);
      };
      const on = ['productRolePolicy', 'staffAccessPolicy', 'internalAllowancePolicy'].map(key => entry(key, 'owner-team-funding-input'));
      // On or off: the three rows; other limits: the allowance row alone. Named, each passes; not named, each stops.
      for (const delta of [on, [on[2]!]]) {
        expect(verdict(['teamFunding'], delta)).toBe('NUMBERS_OK');
        expect(verdict([], delta)).toMatch(/^SB3_NOT_DONE: /);
        expect(verdict(['abuseLimits'], delta)).toMatch(/^SB3_NOT_DONE: /);
      }
      // Named and nothing changed for that reason: the change did not take.
      expect(verdict(['teamFunding'], [])).toMatch(/^SB3_NOT_DONE: /);
      // The release's own code moving one of the three (another reason) is no number change.
      expect(verdict([], [entry('productRolePolicy', 'reviewed-current-source-facet')])).toBe('NUMBERS_OK');
      // The site's number lines and team funding together.
      expect(verdict(['abuseLimits', 'teamFunding'], [...on, { rowKey: 'abuseLimits', change: 'changed', reason: 'owner-hosted-billing-input',
        oldValueJsonText: JSON.stringify(numbers().abuseLimits), newValueJsonText: JSON.stringify({ kind: 'ABUSE_LIMITS', clarify_per_hour: 22 }) }])).toBe('NUMBERS_OK');
    } finally { rmSync(dir, { recursive: true, force: true }); }
    // The delta line the owner reads with NEWNUM not empty names the allowance row's members, never its limits.
    const block = blocksOf(section).find(candidate => candidate.lines.some(line => line.includes('members that differ (values not printed)')))!;
    expect(block.lines[0]).toContain('["abuseLimits","admissionPolicy","billingPlans","costEnvelopePolicy","internalAllowancePolicy"] as $own');
  });

  it('team funding: SB3c writes the live limits into the file, or takes them out when the live version has none, and says SAME', () => {
    const names = sb3c.findIndex(line => line.startsWith('printf \'%s\\n\' "$KEEP" | grep -qxE '));
    const write = sb3c.findIndex(line => line.startsWith('jq -s --arg keep "$KEEP" '));
    const keys = sb3c.findIndex(line => line.startsWith('[ "$(jq -r \'keys - ["teamFunding"] | join(",")\' "$N")" = '));
    const source = sb3c.findIndex(line => line.startsWith('[ "$(jq -r \'.operation + " " + (.hostedBilling | keys - ["teamFunding"] | join(","))\' "$SRC")" = '));
    const loop = sb3c.indexOf('for K in perRunCeilingMicros dailyCeilingMicros askRoomReads billingPlans abuseLimits; do');
    const funding = sb3c.findIndex(line => line.startsWith('if [ "$(jq -r \'.hostedBilling | has("teamFunding")\' "$SRC")/$(jq -r \'has("teamFunding")\' "$F")" != false/false ]; then '));
    expect(funding).toBe(loop + 3);
    if (!jq) return;
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3c-funding-'));
    try {
      const run = (keep: string, file: unknown, live: unknown) => {
        writeFileSync(join(dir, 'file.json'), JSON.stringify(file));
        writeFileSync(join(dir, 'plan.json'), JSON.stringify({ operation: 'verify', hostedBilling: live }));
        const out = bash(['set -euo pipefail', `F='${dir}/file.json'; N='${dir}/new.json'; SRC='${dir}/plan.json'; KEEP='${keep}'`, sb3c[names]!, sb3c[source]!, sb3c[write]!, sb3c[keys]!,
          'mv "$N" "$F"', ...sb3c.slice(loop, loop + 4), 'echo WRITTEN']);
        return { out: out.split('\n'), now: JSON.parse(readFileSync(join(dir, 'file.json'), 'utf8')) };
      };
      const funded = numbers({ teamFunding: FUNDING });
      // The live version has team funding, the file not: KEEP writes it in.
      const into = run('teamFunding', numbers(), funded);
      expect(into.now).toEqual(funded);
      expect(into.out.slice(-2)).toEqual(['SAME teamFunding', 'WRITTEN']);
      // The file has team funding, the live version not: KEEP takes it out, and no line is printed for it.
      const out = run('teamFunding', funded, numbers());
      expect(out.now).toEqual(numbers());
      expect(out.out.filter(line => line.includes('teamFunding'))).toEqual([]);
      // Other limits in the file, not kept: the line says DIFFERENT, and the file keeps its own.
      const other = numbers({ teamFunding: { ...FUNDING, maximumDayMicros: 1_000_000 } });
      const kept = run('abuseLimits', other, funded);
      expect(kept.now).toEqual(other);
      expect(kept.out).toContain('DIFFERENT teamFunding');
      // Neither side has it: no line; and every line prints names only.
      expect(run('abuseLimits', numbers(), numbers()).out.filter(line => line.includes('teamFunding'))).toEqual([]);
      for (const line of [...into.out, ...out.out, ...kept.out]) expect(line).not.toMatch(/\d{3,}/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('the Amazon gate removed: the steps every upload keeps ask for the four other gates, and the gate comes off the server after the upload', async () => {
  const ROOT = resolve(import.meta.dirname, '../..');
  const amazon = sectionOf(guide, '## The Amazon Bedrock gate: removed, and the steps every upload keeps');
  const flat = amazon.replace(/\s+/g, ' ');
  const whole = blocksOf(guide);
  /** The one block of the whole guide whose lines name `step` as `# <step>: …`. */
  const named = (step: string) => {
    const found = whole.filter(block => block.lines.some(line => line.startsWith(`# ${step}: `)));
    expect(found, step).toHaveLength(1);
    return [...found[0]!.lines];
  };
  /** The one block of the OpenAI section whose lines name `step` as `# <step>: …`. */
  const openAiSection = sectionOf(guide, '## The OpenAI gate: the upload that brings it');
  const openAi = (step: string) => {
    const found = blocksOf(openAiSection).filter(block => block.lines.some(line => line.startsWith(`# ${step}: `)));
    expect(found, step).toHaveLength(1);
    return [...found[0]!.lines];
  };
  const NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
  const { PREVIEW_LATER_PROVIDER_REFS, PREVIEW_REVIEWED_PROVIDER_REFS, previewTargetJsonRow } = await import('../../packages/providers/src/preview-models.js');
  // The addresses this code publishes, without the later ref (PREVIEW_LATER_PROVIDER_REFS) a server may still lack.
  const ROWS = PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => !PREVIEW_LATER_PROVIDER_REFS.includes(ref)).map(ref => previewTargetJsonRow(ref));
  const NANO_REF = 'preview:gpt-6-luna-nanogpt';
  /** Luna's OpenAI address, a later ref: OPENAIROW and OPENAI_ENV add it last, right after NanoGPT's. */
  const OPENAI_REF = 'preview:gpt-6-luna-openai';
  const OPENAI_ROW = previewTargetJsonRow(OPENAI_REF);
  const OPENAI_SOCKET = '/run/debateai-v3-preview/openai-budget-v1.sock';
  /** The files as they are once OPENAI_ENV ran: OpenAI's row last, its socket named. */
  const FULL = [...ROWS, OPENAI_ROW];
  /** Luna's Amazon address where the old release's files hold it, right before NanoGPT's (made-up figures: the steps drop it by its reference). */
  const AMAZON_ROW = { provider_ref: 'preview:gpt-6-luna', base_url: 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1', model: 'us.openai.gpt-6-luna',
    input_price_micros_per_million: 110_000, output_price_micros_per_million: 440_000, thinking_parameter: 'reasoning_effort', thinking_levels: ['high'], context_window_tokens: 110_000 };
  const OLD_ROWS = [...ROWS.slice(0, -1), AMAZON_ROW, ROWS.at(-1)!];
  const OPS = join(ROOT, 'packages/providers/ops');
  const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
  const GATES = [
    ['deepinfra', 'deepinfra-budget-v3', 'provider-deepinfra-authority-v3', 'provider-deepinfra-go-v3'],
    ['anthropic', 'anthropic-budget-v1', 'provider-anthropic-authority-v1', 'provider-anthropic-go-v1'],
    ['perplexity', 'perplexity-budget-v1', 'provider-perplexity-authority-v1', 'provider-perplexity-go-v1'],
    ['nanogpt', 'nanogpt-budget-v1', 'provider-nanogpt-authority-v1', 'provider-nanogpt-go-v1'],
    ['openai', 'openai-budget-v1', 'provider-openai-authority-v1', 'provider-openai-go-v1']
  ] as const;
  const SOCKETS = { budget_socket: '/run/debateai-v3-preview/budget-v3.sock', deployment: 'v3-preview', requested_thinking_level: 'high', scope_id: 'preview-deepinfra-v3-20261010', anthropic_budget_socket: '/run/debateai-v3-preview/anthropic-budget-v1.sock' };
  const NANO_SOCKET = '/run/debateai-v3-preview/nanogpt-budget-v1.sock';
  const AMAZON_SOCKET = '/run/debateai-v3-preview/bedrock-budget-v1.sock';
  type State = 'all right' | 'one gate on old code' | 'the NanoGPT gate missing' | 'the NanoGPT window closed' | 'the OpenAI gate missing'
    | 'the NanoGPT gate off by its own switch' | 'the OpenAI gate off by its own switch'
    | 'no OpenAI address or socket yet' | 'the OpenAI address without its socket' | 'the old release\'s files'
    | 'the Amazon gate in the cache list' | 'the Amazon gate alone in the cache list' | 'six addresses' | 'a row the code refuses'
    | 'a configuration the code refuses';
  const configOf = (value: string) => JSON.parse(/^PREVIEW_PROVIDER_TEST_CONFIG_JSON=(.*)$/m.exec(value)![1]!) as Record<string, unknown>;
  const targetsOf = (value: string) => JSON.parse(/^PROVIDER_DISCOVERY_TARGETS_JSON=(.*)$/m.exec(value)![1]!) as Array<{ provider_ref: string }>;

  /** A made-up server in a new folder: the four gates, their GOs and states, the gates' services and the two env files. */
  function server(state: State) {
    const dir = mkdtempSync(join(tmpdir(), 'guide-amazon-off-'));
    mkdirSync(join(dir, 'capi'));
    symlinkSync(ROOT, join(dir, 'capi', 'dialectical-engine'));
    mkdirSync(join(dir, 'etc', 'auth-dev-v1'), { recursive: true });
    mkdirSync(join(dir, 'S'));
    for (const [name, folder, privateDir, go] of GATES) {
      if (state === 'the NanoGPT gate missing' && name === 'nanogpt') continue;
      if (state === 'the OpenAI gate missing' && name === 'openai') continue;
      mkdirSync(join(dir, 'operator', folder), { recursive: true });
      mkdirSync(join(dir, 'var', privateDir), { recursive: true });
      for (const file of ['preview_budget_authority.py', 'preview_budget_helper.py']) copyFileSync(join(OPS, file), join(dir, 'operator', folder, file));
      // An older gate's files and GO agree with each other, never with the release.
      if (state === 'one gate on old code' && name === 'anthropic') writeFileSync(join(dir, 'operator', folder, 'preview_budget_helper.py'), `${readFileSync(join(OPS, 'preview_budget_helper.py'), 'utf8')}\n# an older copy\n`);
      writeFileSync(join(dir, 'etc', `${go}.json`), JSON.stringify({ provider: name, bridge_sha256: sha(join(dir, 'operator', folder, 'preview_budget_authority.py')), helper_sha256: sha(join(dir, 'operator', folder, 'preview_budget_helper.py')) }));
      writeFileSync(join(dir, 'var', privateDir, 'state.json'), JSON.stringify({ state: 'active', window_open: !(state === 'the NanoGPT window closed' && name === 'nanogpt') }));
    }
    // The two own-switch gates' boot drop-ins, each in place unless its switch is off (its gate then halted).
    mkdirSync(join(dir, 'units', 'debateai-preview.target.d'), { recursive: true });
    for (const gate of ['nanogpt', 'openai']) {
      if (state === `the ${gate === 'nanogpt' ? 'NanoGPT' : 'OpenAI'} gate off by its own switch`) {
        const privateDir = GATES.find(([name]) => name === gate)![2];
        writeFileSync(join(dir, 'var', privateDir, 'state.json'), JSON.stringify({ state: 'halted', window_open: true }));
      } else writeFileSync(join(dir, 'units', 'debateai-preview.target.d', `50-${gate}-gate.conf`), '[Unit]\n');
    }
    // The units that do not run, one name a line (systemctl is-active answers inactive for them alone).
    writeFileSync(join(dir, 'down'), state === 'the NanoGPT gate missing' ? 'debateai-preview-nanogpt-budget\n' : state === 'the OpenAI gate missing' ? 'debateai-preview-openai-budget\n' : '');
    // The two env files as BEDROCK_ENV leaves them; as SB5 copies them from the old release (the Amazon socket and
    // address in them); or as a release from before the NanoGPT gate left them (six addresses, no Luna socket).
    const old = state === 'the old release\'s files' || state.startsWith('the Amazon gate');
    // Before OPENAI_ENV (the old release's files, and BEDROCK_ENV's own cases): no OpenAI row or socket yet.
    const before = old || state === 'six addresses' || state === 'no OpenAI address or socket yet' || state === 'the OpenAI gate off by its own switch';
    const rows = state === 'six addresses' ? ROWS.slice(0, -1) : old ? OLD_ROWS : before ? ROWS
      : state === 'a row the code refuses' ? FULL.map((row, index) => index === 2 ? { ...row, context_window_tokens: 1000 } : row) : FULL;
    const config = state === 'six addresses' ? SOCKETS : { ...SOCKETS, ...(old ? { bedrock_budget_socket: AMAZON_SOCKET } : {}), nanogpt_budget_socket: NANO_SOCKET,
      ...(before || state === 'the OpenAI address without its socket' ? {} : { openai_budget_socket: OPENAI_SOCKET }),
      ...(state === 'the Amazon gate in the cache list' ? { cache_member_gates: ['deepinfra', 'bedrock'] } : state === 'the Amazon gate alone in the cache list' ? { cache_member_gates: ['bedrock'] } : {}),
      ...(state === 'a configuration the code refuses' ? { requested_thinking_level: 'low' } : {}) };
    for (const service of ['api', 'runner']) writeFileSync(join(dir, 'etc', 'auth-dev-v1', `${service}-rX.env`), `REGISTER_VERSION=20\nPREVIEW_PROVIDER_TEST_CONFIG_JSON=${JSON.stringify(config)}\nPROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(rows)}\nNODE_ENV=production\n`, { mode: 0o600 });
    return dir;
  }
  /** A server step run by bash on that made-up server: its own lines after the names file, the paths moved into it, python, systemctl and stat answered from it; `bin` puts stand-in commands first on PATH. */
  function step(dir: string, lines: readonly string[], bin?: string) {
    const body = lines.slice(2).map(line => line
      .replaceAll('/opt/debateai-v3-preview/operator/', `${dir}/operator/`).replaceAll('/var/lib/debateai-v3-preview/', `${dir}/var/`)
      .replaceAll('/etc/debateai-v3-preview/', `${dir}/etc/`).replaceAll('/etc/systemd/system', `${dir}/units`).replaceAll('/usr/bin/python3 -I', 'stubpy').replaceAll(NODE, process.execPath));
    const setup = ['set -euo pipefail', `E='${dir}/etc/auth-dev-v1'; LABEL=rX; CAPI='${dir}/capi'; S='${dir}/S'; ART='${dir}/art'`,
      'stubpy() { [ -f "$1" ] && cat "$4/state.json"; }',
      `systemctl() { if grep -qxF "$2" '${dir}/down'; then echo inactive; return 3; else echo active; fi; }`,
      "stat() { echo '600 root:root'; }"];
    const env = bin === undefined ? process.env : { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` };
    const out = spawnSync('bash', ['-c', [...setup, ...body].join('\n')], { encoding: 'utf8', env });
    return out.stdout.trim().split('\n');
  }

  it('the section says the route is removed, when each kept step runs, and nothing in either guide installs, keys or switches on the Amazon gate', () => {
    const rows = amazon.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| When') && !line.startsWith('|---') && !line.startsWith('| Gate')
      && !['| DeepInfra', '| Anthropic', '| Perplexity', '| NanoGPT', '| OpenAI'].some(gate => line.startsWith(gate)));
    expect(rows.map(row => row.split('|')[1]!.trim())).toEqual([
      'before SB2, on the Mac', 'right before piece 1, when A2 lists `alert.mjs` among the lifecycle files', 'after SB2 (in any case after SB1), before SB3, only when A2 listed a changed gate file', 'SB4',
      'right after the env files (SB5; on the drained path, DR1)', 'right before the owner\'s yes (SB6; on the drained path, the yes before DR2)',
      'once the old release is retired (right after DR6 on the drained path; SB14\'s receipt side by side), on the owner\'s yes, once'
    ]);
    expect(rows.map(row => row.split('|')[3]!.trim())).toEqual(['LUNAROW', 'ALERTLIVE', 'GATESBEFORE first, then GATES4', 'SB4', 'BEDROCK_ENV (then RETIRED_ENV, next section, and OPENAI_ENV on the upload that brings the OpenAI gate)',
      'GATEREADY, then GATELIVE, then AMAZONROWS (then REMOVALSCHECK, next section, and LINELOOK, at the end)', 'AMAZON_OFF_UNITS, then AMAZON_OFF_FOLDERS']);
    expect(named('GATES4').join('\n')).not.toContain('InaccessiblePaths');
    // The e-mail texts are in place before a gate's new watcher can send its first e-mail: before piece 1, in both guides.
    const mailsFirst = ['**ALERTLIVE first, right before piece 1, when A2 lists `alert.mjs` among the lifecycle files', 'start piece 1 only after `ALERTLIVE_DONE`', '**Piece 1, before SB3'];
    for (const text of mailsFirst) expect(flat, text).toContain(text);
    expect(mailsFirst.map(text => flat.indexOf(text))).toEqual(mailsFirst.map(text => flat.indexOf(text)).sort((one, other) => one - other));
    const runbookPiece1 = read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ').split('**3. Piece 1: the gates\' new code**')[1]!;
    expect(runbookPiece1).toContain('When A2 lists `alert.mjs` among the lifecycle files, run ALERTLIVE before anything else of this step');
    expect(runbookPiece1.indexOf('run ALERTLIVE before anything else')).toBeLessThan(runbookPiece1.indexOf('Then run GATESTAND'));
    for (const text of ['**Removed.** From the release that carries this change on, the app has no route to Amazon Bedrock',
      'the new API and runner refuse to start while their files name the socket or the address',
      'The old release\'s files stay as they are: the running code still needs Luna\'s Amazon address while its register version lists it, and refuses to start without it (`PROVIDER_DISCOVERY_TARGET_SET_MISMATCH`)',
      'Piece 1 restarts gates and runs `activate`, so it never runs inside an upload\'s window from SB3 to the end of the switch',
      'The gate README\'s paragraph right after its step 6 ("Restart the runner only after BOTH gates are `active`") does not apply here',
      '`deploy/preview-lifecycle/v1/common.mjs` (the tools\' list of gates no longer holds the Amazon gate)',
      'That is why the Amazon gate stays on the server until the old release is retired'])
      expect(flat, text).toContain(text);
    // S-5's terminal keeps its ssh -N running, so LUNAROW runs in S-6's second terminal, where P is set again; an scp of
    // S-5 brings the server's settings back.
    const practice = read('tools/preview-practice/README.md').replace(/\s+/g, ' ');
    expect(practice).toContain('Leave the `ssh -N` running in its own terminal.');
    expect(practice).toContain('In a second terminal, from the worktree\'s `dialectical-engine` folder (set `D` and `P` to the same folders as in S-5)');
    for (const text of ['Run it in S-6\'s second terminal, where you set `P` to S-5\'s folder (S-5\'s own terminal is busy with its `ssh -N`): after S-5\'s `scp`, and before S-6\'s `formats`.',
      'or S-5\'s `scp` run again, brings the server\'s six-row `settings.env` back: run LUNAROW, then DS1017ROW, again after it.'])
      expect(flat, text).toContain(text);
    // GATEREADY runs inside the window from SB3 to the switch: only piece 3 is done there; a gate is never redeployed,
    // restarted or activated then. The one exception, which changes no gate: the NanoGPT gate's service after a reboot.
    for (const text of ['- `piece 3` (BEDROCK_ENV not run, or not done): run BEDROCK_ENV, then GATEREADY again.',
      'no yes and no downtime. Do not redeploy, restart or `activate` a gate now: stop and ask.',
      '`MISSING (piece 1): the NanoGPT gate\'s service is not running` after a reboot (`systemctl show -p Result,NRestarts debateai-preview-nanogpt-budget` shows `success` and `0`): run `systemctl start debateai-preview-nanogpt-budget`, then GATEREADY again; any other case, stop and ask.'])
      expect(flat, text).toContain(text);
    expect(flat).toContain('Give the yes only after `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`.');
    expect(drained.replace(/\s+/g, ' ')).toContain('Run BEDROCK_ENV (piece 3) right after DR1 too, and GATEREADY right before the yes before DR2');
    // Neither guide sends the owner to the removed gate's guide, installs its units, puts its key in or switches it on.
    const site = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
    for (const [name, text] of [['release guide', guide], ['MAIN-SITE.md', site]] as const) {
      expect(text, name).not.toContain('README-bedrock');
      for (const gone of ['piece 4', 'the Amazon gate\'s "Switch it on"', 'the Amazon key', 'Amazon gate installed', 'bedrock_budget_socket: $s', 'previewTargetJsonRow("preview:gpt-6-luna")', 'previewTargetJsonRow(\\"preview:gpt-6-luna\\")'])
        expect(text.replace(/\s+/g, ' '), `${name}: ${gone}`).not.toContain(gone);
    }
  });

  it('LUNAROW, GATES2, GATES4, GATESBEFORE, BEDROCK_ENV, GATEREADY and GATELIVE are scripts of the runbook\'s form, and parse', () => {
    for (const name of ['GATES2', 'GATES4', 'GATESBEFORE', 'BEDROCK_ENV', 'GATEREADY', 'GATELIVE']) {
      const lines = named(name);
      expect(lines[0], name).toBe('set -euo pipefail');
      expect(lines[1], name).toBe(NAMES_LINE);
      expect(lines.filter(line => line !== 'exit 0').at(-1), name).toBe(`echo ${name}_DONE`);
      for (const line of lines) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${name}: ${line}`).toBe(name);
        if (line.includes('_NOT_DONE')) expect(line, `${name}: ${line}`).toMatch(/exit 1/);
      }
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, name).toBe(0);
    }
    const luna = named('LUNAROW');
    expect(luna.slice(0, 3)).toEqual(['#!/usr/bin/env bash', expect.stringMatching(/^# LUNAROW: /), 'set -euo pipefail']);
    expect(luna.at(-1)).toBe('echo LUNAROW_DONE');
    expect(spawnSync('bash', ['-n'], { input: luna.join('\n') }).status).toBe(0);
    // The practice's row and the server's are printed by the same call of the release's own code: NanoGPT's only.
    expect(luna.join('\n')).toContain(`previewTargetJsonRow(\\"${NANO_REF}\\")`);
    expect(named('BEDROCK_ENV').join('\n')).toContain(`previewTargetJsonRow("${NANO_REF}")`);
    // GATES4 and GATEREADY ask for the five gates, the Perplexity gate the tools do not list among them, and never the Amazon gate.
    for (const name of ['GATES4', 'GATEREADY']) {
      for (const [, folder, privateDir, go] of GATES) for (const part of [folder, privateDir, go]) expect(named(name).join('\n'), `${name} ${part}`).toContain(part);
      expect(named(name).join('\n'), name).not.toMatch(/bedrock-budget|provider-bedrock|bedrock:/);
    }
  });

  it('GATESBEFORE reads the three older gates before piece 1 and changes nothing; GATELIVE asks every gate the new api file names, through the release\'s own reader', async () => {
    const before = named('GATESBEFORE'), live = named('GATELIVE');
    expect(flat.indexOf('# GATESBEFORE: ')).toBeLessThan(flat.indexOf('**Piece 1, before SB3'));
    // Piece 1's last step opens a gate: which gates are on is read and written down before its first step, and no guide sends the steps to a gate that is off.
    expect(flat).toContain('**Before any step of piece 1: which gates are on.**');
    expect(flat.indexOf('**Before any step of piece 1: which gates are on.**')).toBeLessThan(flat.indexOf('**Piece 1, before SB3'));
    for (const file of ['deploy/preview-release/v1/README.md', 'deploy/preview-auth-dev/v1/MAIN-SITE.md', 'deploy/preview-gate/v3/README.md', 'deploy/preview-gate/v3/README-nanogpt.md'])
      expect(read(file).replace(/\s+/g, ' '), file).not.toMatch(/(?:every|each|all) (?:other |the )?installed gates?/iu);
    // The brakes' block that opens the gates again never holds the line of the gate that was taken out of use; that line stands alone.
    const reopen = read('deploy/preview-auth-dev/v1/MAIN-SITE.md').split('### 6.5 ')[1]!.split('(b) **Close the site')[0]!.split('```sh\n').slice(1).map(block => block.split('```')[0]!.trim().split('\n'))
      .filter(lines => lines.some(line => line.includes(' activate ')));
    expect(reopen.map(lines => lines.map(line => /operator\/([a-z]+)-budget/u.exec(line)![1]))).toEqual([['anthropic', 'deepinfra', 'perplexity', 'openai'], ['nanogpt']]);
    expect(flat.indexOf('# GATELIVE: ')).toBeGreaterThan(flat.indexOf('# GATEREADY: '));
    // GATESBEFORE runs each gate's own start checks as its unit does (the release's unit files name the same commands).
    for (const [unit, check] of [['debateai-preview-provider-budget.service', 'deepinfra_addresses.py" check --dropin /etc/systemd/system/debateai-preview-provider-budget.service.d/50-deepinfra-addresses.conf'],
      ['debateai-preview-provider-budget.service', 'deepinfra_models.py" check --go /etc/debateai-v3-preview/provider-deepinfra-go-v3.json'], ['debateai-preview-anthropic-budget.service', 'anthropic_addresses.py" check'],
      ['debateai-preview-perplexity-budget.service', 'perplexity_addresses.py" check --dropin /etc/systemd/system/debateai-preview-perplexity-budget.service.d/50-perplexity-addresses.conf']] as const) {
      expect(before.join('\n'), check).toContain(check);
      expect(readFileSync(join(ROOT, 'deploy/preview-gate/v3/systemd', unit), 'utf8'), unit).toContain(check.replace('" ', ' '));
    }
    // Both read only: nothing is copied, moved, written, stopped, started or activated.
    for (const lines of [before, live]) for (const line of lines.filter(code)) {
      expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|mv|install|chown|chmod|tee)\s|systemctl (start|stop|restart|reset-failed)|\b(activate|stop) --private/);
      expect(line.replace(/2?>\s*\/dev\/null/g, ''), line).not.toMatch(/[^<2&]>{1,2}\s*["$\/\w]/);
    }
    // GATELIVE asks with the release's own reader and socket map, which the staged folder loads without any package.
    const reader = await import('../../deploy/' + 'preview-lifecycle/v1/settings-version.mjs');
    expect(typeof reader.readRemaining).toBe('function');
    // The module is named in the environment, not as an argument: as process.argv[1] it would run the tool's own main().
    expect(live.join('\n')).toContain('const { gateSockets, readRemaining } = await import(pathToFileURL(process.env.SV).href); const gates = ["deepinfra", "anthropic", "perplexity", "nanogpt", "openai"]');
    expect(live.join('\n')).not.toContain('process.argv[1]');
    const config = { ...SOCKETS, perplexity_budget_socket: '/run/debateai-v3-preview/perplexity-budget-v1.sock', nanogpt_budget_socket: NANO_SOCKET };
    const mapped = reader.gateSockets(JSON.stringify(config), ['deepinfra', 'anthropic', 'perplexity', 'nanogpt', 'openai'].map(name => ({ name })));
    expect(mapped).toEqual({ scopeId: SOCKETS.scope_id, sockets: { deepinfra: SOCKETS.budget_socket, anthropic: SOCKETS.anthropic_budget_socket, perplexity: config.perplexity_budget_socket, nanogpt: config.nanogpt_budget_socket } });
    // The OpenAI gate is asked once the file names its socket.
    expect(reader.gateSockets(JSON.stringify({ ...config, openai_budget_socket: OPENAI_SOCKET }), [{ name: 'openai' }]).sockets).toEqual({ openai: OPENAI_SOCKET });
    // A gate with its own switch whose boot drop-in is out is left out, whatever it answers.
    expect(live.join('\n')).toContain('  case "$NAME" in nanogpt|openai) [ -e "/etc/systemd/system/debateai-preview.target.d/50-$NAME-gate.conf" ] || { echo "$NAME: skipped by its own switch (its boot drop-in is not in place)"; continue; };; esac');
    // It prints no money member of the answer, and it stops unless all five gates were read.
    expect(live.join('\n')).not.toMatch(/remaining_usd|daily_pot|largest_reservation|today_spend/);
    expect(live.join('\n')).toContain('[ "$(grep -cE \'^(deepinfra|anthropic|perplexity|nanogpt|openai) \' <<<"$OUT" || true)" = 5 ] || {');
  });

  it('GATES4 and GATEREADY say which piece is missing in each state the server can be in, before the downtime; BEDROCK_ENV takes the Amazon gate out of the new files only', () => {
    const last = (lines: string[]) => lines.at(-1);
    const cases: ReadonlyArray<readonly [State, string, RegExp]> = [
      ['all right', 'GATES4_DONE', /^GATEREADY_DONE$/],
      ['one gate on old code', 'GATES4_NOT_DONE: not on this release\'s gate code, or not active: anthropic', /^GATEREADY_NOT_DONE: not ready for the downtime: piece 1 \(/],
      ['the NanoGPT gate missing', 'GATES4_NOT_DONE: not on this release\'s gate code, or not active: nanogpt', /^GATEREADY_NOT_DONE: not ready for the downtime: piece 1 \(/],
      ['the NanoGPT window closed', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: piece 1 \(/],
      ['the OpenAI gate missing', 'GATES4_NOT_DONE: not on this release\'s gate code, or not active: openai', /^GATEREADY_NOT_DONE: not ready for the downtime: openai \(/],
      ['the NanoGPT gate off by its own switch', 'GATES4_DONE', /^GATEREADY_DONE$/],
      ['the OpenAI gate off by its own switch', 'GATES4_DONE', /^GATEREADY_DONE$/],
      ['no OpenAI address or socket yet', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: openai \(/],
      ['the OpenAI address without its socket', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: openai \(/],
      ['the old release\'s files', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: piece 3, openai \(/],
      ['the Amazon gate in the cache list', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: piece 3, openai \(/],
      ['the Amazon gate alone in the cache list', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: piece 3, openai \(/],
      ['six addresses', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: piece 3, openai \(/],
      ['a row the code refuses', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: ask \(/],
      ['a configuration the code refuses', 'GATES4_DONE', /^GATEREADY_NOT_DONE: not ready for the downtime: ask \(/]
    ];
    const n = ROWS.length;
    for (const [state, gates4, ready] of cases) {
      const dir = server(state);
      try {
        expect(last(step(dir, named('GATES4'))), state).toBe(gates4);
        const out = step(dir, named('GATEREADY'));
        expect(last(out), `${state}: ${out.join('\n')}`).toMatch(ready);
        expect(out.join('\n'), state).not.toMatch(/^bedrock/m);
        if (state === 'all right') {
          expect(out).toContain('nanogpt gate: code this release; state active; window open true');
          expect(out).toContain('openai gate: code this release; state active; window open true');
          expect(out).toContain(`api-rX.env: ${n + 1} model addresses; Luna's Amazon address out; the Amazon socket out; NanoGPT's Luna address there; the NanoGPT socket named; OpenAI's Luna address there; the OpenAI socket named; this release's start check of the addresses: accepted ${n + 1}; of the configuration: accepted`);
          expect(last(step(dir, named('GATES2')))).toBe('GATES2_DONE');
        }
        if (state === 'one gate on old code') {
          expect(out).toContain('MISSING (piece 1): the anthropic gate does not run this release\'s gate code');
          expect(last(step(dir, named('GATES2')))).toBe('GATES2_NOT_DONE: not on this release\'s gate code, or not active: anthropic');
        }
        if (state === 'the NanoGPT gate missing') expect(out).toContain('MISSING (piece 1): the NanoGPT gate\'s service is not running');
        // A gate whose own switch is off (its boot drop-in out, the gate halted) is left out by both, and so are its lines.
        if (state === 'the NanoGPT gate off by its own switch') {
          expect(step(dir, named('GATES4'))).toContain('nanogpt: skipped by its own switch (its boot drop-in is not in place)');
          expect(out).toContain('nanogpt gate: skipped by its own switch (its boot drop-in is not in place)');
        }
        if (state === 'the OpenAI gate off by its own switch') {
          expect(step(dir, named('GATES4'))).toContain('openai: skipped by its own switch (its boot drop-in is not in place)');
          expect(out).toContain('openai gate: skipped by its own switch (its boot drop-in is not in place)');
          expect(out).toContain(`api-rX.env: ${n} model addresses; Luna's Amazon address out; the Amazon socket out; NanoGPT's Luna address there; the NanoGPT socket named; OpenAI's Luna address MISSING; the OpenAI socket MISSING; this release's start check of the addresses: accepted ${n}; of the configuration: accepted`);
        }
        if (state === 'the OpenAI gate missing') {
          expect(out).toContain('MISSING (openai): the OpenAI gate\'s service is not running');
          expect(out).toContain('MISSING (openai): the openai gate does not run this release\'s gate code');
        }
        if (state === 'no OpenAI address or socket yet') expect(out).toContain(`api-rX.env: ${n} model addresses; Luna's Amazon address out; the Amazon socket out; NanoGPT's Luna address there; the NanoGPT socket named; OpenAI's Luna address MISSING; the OpenAI socket MISSING; this release's start check of the addresses: accepted ${n}; of the configuration: accepted`);
        if (state === 'no OpenAI address or socket yet' || state === 'the OpenAI address without its socket')
          expect(out).toContain('MISSING (openai): api-rX.env lacks OpenAI\'s Luna address (last) or its socket, or names another OpenAI socket (OPENAI_ENV)');
        if (state === 'the NanoGPT window closed') expect(out).toContain('MISSING (piece 1): the nanogpt gate is not active with its window open (its status says why)');
        if (state === 'a row the code refuses') expect(out.join('\n')).toContain('the new api would refuse these addresses at its start (refused PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID)');
        // A configuration line the new release would refuse at its start shows before the yes, with the code's own refusal.
        if (state === 'a configuration the code refuses') {
          expect(out.join('\n')).toContain('of the configuration: refused PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID');
          expect(out).toContain('MISSING (ask): the new api would refuse its configuration line at its start (refused PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID)');
        }
        if (state === 'the old release\'s files') {
          // SB5's copies of the old release's files: the new code refuses the Amazon address at its start.
          expect(out).toContain(`api-rX.env: ${n + 1} model addresses; Luna's Amazon address STILL THERE; the Amazon socket STILL THERE; NanoGPT's Luna address there; the NanoGPT socket named; OpenAI's Luna address MISSING; the OpenAI socket MISSING; this release's start check of the addresses: refused PROVIDER_DISCOVERY_TARGET_SET_MISMATCH; of the configuration: refused PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID`);
        }
        if (state === 'the old release\'s files' || state.startsWith('the Amazon gate') || state === 'six addresses') {
          // Piece 3: BEDROCK_ENV takes out what names the Amazon gate, adds what is missing of NanoGPT's, and GATEREADY passes.
          const before = readFileSync(join(dir, 'etc', 'auth-dev-v1', 'api-rX.env'), 'utf8');
          const env = step(dir, named('BEDROCK_ENV'));
          expect(env.slice(-3), `${state}: ${env.join('\n')}`).toEqual([`api-rX.env: ${n} model addresses, the Amazon socket out, Luna's Amazon address out, the NanoGPT socket named`,
            `runner-rX.env: ${n} model addresses, the Amazon socket out, Luna's Amazon address out, the NanoGPT socket named`, 'BEDROCK_ENV_DONE']);
          const after = readFileSync(join(dir, 'etc', 'auth-dev-v1', 'api-rX.env'), 'utf8');
          expect(targetsOf(after)).toEqual(ROWS);
          const config = configOf(after);
          expect(config).not.toHaveProperty('bedrock_budget_socket');
          expect(config.nanogpt_budget_socket).toBe(NANO_SOCKET);
          // `cache_member_gates` loses the Amazon gate; a list that would be empty goes (the parser refuses an empty one).
          if (state === 'the Amazon gate in the cache list') expect(config.cache_member_gates).toEqual(['deepinfra']);
          else expect(config).not.toHaveProperty('cache_member_gates');
          // Only the two lines change; the copy before is kept.
          expect(after.replace(/^(PREVIEW_PROVIDER_TEST_CONFIG_JSON|PROVIDER_DISCOVERY_TARGETS_JSON)=.*$/gm, '')).toBe(before.replace(/^(PREVIEW_PROVIDER_TEST_CONFIG_JSON|PROVIDER_DISCOVERY_TARGETS_JSON)=.*$/gm, ''));
          expect(readFileSync(join(dir, 'S', 'api-rX.env.before-bedrock'), 'utf8')).toBe(before);
          // GATEREADY now names only the OpenAI gate's two lines: OPENAI_ENV's piece.
          expect(last(step(dir, named('GATEREADY')))).toMatch(/^GATEREADY_NOT_DONE: not ready for the downtime: openai \(/);
          // A second run changes nothing in the files.
          expect(last(step(dir, named('BEDROCK_ENV')))).toBe('BEDROCK_ENV_DONE');
          expect(readFileSync(join(dir, 'etc', 'auth-dev-v1', 'api-rX.env'), 'utf8')).toBe(after);
          // OPENAI_ENV adds OpenAI's socket and row, last; then GATEREADY passes, and BEDROCK_ENV run again keeps them.
          const opened = step(dir, openAi('OPENAI_ENV'));
          expect(opened.slice(-3), opened.join('\n')).toEqual([`api-rX.env: ${n + 1} model addresses, OpenAI's row for Luna last, the OpenAI socket named`,
            `runner-rX.env: ${n + 1} model addresses, OpenAI's row for Luna last, the OpenAI socket named`, 'OPENAI_ENV_DONE']);
          const withOpenAi = readFileSync(join(dir, 'etc', 'auth-dev-v1', 'api-rX.env'), 'utf8');
          expect(targetsOf(withOpenAi)).toEqual(FULL);
          expect(configOf(withOpenAi).openai_budget_socket).toBe(OPENAI_SOCKET);
          expect(withOpenAi.replace(/^(PREVIEW_PROVIDER_TEST_CONFIG_JSON|PROVIDER_DISCOVERY_TARGETS_JSON)=.*$/gm, '')).toBe(after.replace(/^(PREVIEW_PROVIDER_TEST_CONFIG_JSON|PROVIDER_DISCOVERY_TARGETS_JSON)=.*$/gm, ''));
          expect(last(step(dir, named('GATEREADY')))).toBe('GATEREADY_DONE');
          for (const name of readdirSync(join(dir, 'S'))) rmSync(join(dir, 'S', name));
          const again = step(dir, named('BEDROCK_ENV'));
          expect(again.slice(-3), again.join('\n')).toEqual([`api-rX.env: ${n + 1} model addresses, the Amazon socket out, Luna's Amazon address out, the NanoGPT socket named`,
            `runner-rX.env: ${n + 1} model addresses, the Amazon socket out, Luna's Amazon address out, the NanoGPT socket named`, 'BEDROCK_ENV_DONE']);
          expect(readFileSync(join(dir, 'etc', 'auth-dev-v1', 'api-rX.env'), 'utf8')).toBe(withOpenAi);
          expect(last(step(dir, openAi('OPENAI_ENV')))).toBe('OPENAI_ENV_DONE');
          expect(readFileSync(join(dir, 'etc', 'auth-dev-v1', 'api-rX.env'), 'utf8')).toBe(withOpenAi);
        }
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }, 120_000);

  it('BEDROCK_ENV stops, changing nothing, on a NanoGPT row that is not last or another NanoGPT socket', () => {
    for (const [change, reason] of [
      [(rows: unknown[]) => [rows.at(-1), ...rows.slice(0, -1)], /holds another row for Luna, or NanoGPT's row for Luna is not last: ask$/],
      [(rows: unknown[]) => rows, /names another NanoGPT socket: ask$/]
    ] as const) {
      const dir = server('all right');
      try {
        const file = join(dir, 'etc', 'auth-dev-v1', 'api-rX.env');
        const text = readFileSync(file, 'utf8');
        const config = reason.source.includes('socket') ? { ...configOf(text), nanogpt_budget_socket: '/run/debateai-v3-preview/other.sock' } : configOf(text);
        const bad = `REGISTER_VERSION=20\nPREVIEW_PROVIDER_TEST_CONFIG_JSON=${JSON.stringify(config)}\nPROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(change(targetsOf(text)))}\nNODE_ENV=production\n`;
        writeFileSync(file, bad, { mode: 0o600 });
        expect(step(dir, named('BEDROCK_ENV')).at(-1)).toMatch(reason);
        expect(readFileSync(file, 'utf8')).toBe(bad);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }, 60_000);

  it('BEDROCK_ENV stops, changing nothing, when its draft cannot be written or is cut short, and never ends done on it', () => {
    const real = spawnSync('bash', ['-c', 'command -v awk'], { encoding: 'utf8' }).stdout.trim();
    // A stand-in awk for BEDROCK_ENV's one awk call: it writes its output 9 bytes short, then exits as told (2 as on a full disk; 0 as a silent short write).
    const shortAwk = (dir: string, exit: number) => {
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      writeFileSync(join(bin, 'awk'), `#!/bin/bash\nif [ "$1" = -v ]; then out=$('${real}' "$@"; printf x); out=\${out%x}; printf '%s' "\${out%?????????}"; exit ${exit}; fi\nexec '${real}' "$@"\n`, { mode: 0o755 });
      return bin;
    };
    const files = (dir: string) => ['api', 'runner'].map(service => readFileSync(join(dir, 'etc', 'auth-dev-v1', `${service}-rX.env`), 'utf8'));
    for (const [exit, lastLine, reason] of [
      [2, false, /^BEDROCK_ENV_NOT_DONE: the draft could not be written \(.*api-rX\.env\.bedrock is only a draft; api-rX\.env did not change\): ask$/u],
      [0, false, /^BEDROCK_ENV_NOT_DONE: another line of api-rX\.env would change \(.*api-rX\.env\.bedrock is only a draft\)$/u],
      // The address line last: a cut inside it changes no other line, so only the read-back of the two lines sees it.
      [0, true, /^BEDROCK_ENV_NOT_DONE: the draft's two lines are not the ones meant \(.*api-rX\.env\.bedrock is only a draft; api-rX\.env did not change\): ask$/u]
    ] as const) {
      const dir = server('the old release\'s files');
      try {
        if (lastLine) for (const service of ['api', 'runner']) {
          const file = join(dir, 'etc', 'auth-dev-v1', `${service}-rX.env`);
          const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
          writeFileSync(file, `${[...lines.filter(line => !line.startsWith('PROVIDER_DISCOVERY_TARGETS_JSON=')), ...lines.filter(line => line.startsWith('PROVIDER_DISCOVERY_TARGETS_JSON='))].join('\n')}\n`, { mode: 0o600 });
        }
        const before = files(dir);
        const out = step(dir, named('BEDROCK_ENV'), shortAwk(dir, exit));
        expect(out.at(-1), `${exit} ${lastLine}: ${out.join('\n')}`).toMatch(reason);
        expect(out).not.toContain('BEDROCK_ENV_DONE');
        expect(files(dir)).toEqual(before);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }, 60_000);

  it('LUNAROW adds the release\'s own row for Luna through NanoGPT, last, to the practice\'s copy of the settings, once, and takes Amazon\'s out', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guide-lunarow-'));
    try {
      // zsh is the Mac's login shell (node comes from it there); here bash stands in, with this test's node first on PATH.
      const lines = named('LUNAROW');
      writeFileSync(join(dir, 'luna-row.sh'), [...lines.slice(0, 3), 'zsh() { shift; bash -c "$1"; }', ...lines.slice(3)].join('\n'));
      const env = { ...process.env, PATH: `${resolve(process.execPath, '..')}:${process.env.PATH ?? ''}` };
      const run = (file: string) => spawnSync('bash', [join(dir, 'luna-row.sh'), ROOT, file], { encoding: 'utf8', env }).stdout.trim().split('\n');
      const settings = join(dir, 'settings.env');
      const done = [`settings.env: ${ROWS.length} model addresses, NanoGPT's row for Luna last, the Amazon row out`, 'LUNAROW_DONE'];
      // S-2's copy ends without a newline.
      const before = `PREVIEW_PROVIDER_TEST_CONFIG_JSON=${JSON.stringify(SOCKETS)}\nPROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(ROWS.slice(0, -1))}\nREGISTER_VERSION=20\nDEBATEAI_DEPLOYMENT_MODE=hosted`;
      writeFileSync(settings, before, { mode: 0o600 });
      expect(run(settings).slice(-2)).toEqual(done);
      expect(targetsOf(readFileSync(settings, 'utf8'))).toEqual(ROWS);
      expect(readFileSync(`${settings}.before-luna`, 'utf8')).toBe(before);
      expect(readFileSync(settings, 'utf8').replace(/^PROVIDER_DISCOVERY_TARGETS_JSON=.*$/m, '')).toBe(`${before.replace(/^PROVIDER_DISCOVERY_TARGETS_JSON=.*$/m, '')}\n`);
      // A second run changes nothing.
      const once = readFileSync(settings, 'utf8');
      expect(run(settings).at(-1)).toBe('LUNAROW_DONE');
      expect(readFileSync(settings, 'utf8')).toBe(once);
      // A copy that still holds Amazon's row (made before this change) loses it, and keeps NanoGPT's last.
      const older = join(dir, 'older.env');
      writeFileSync(older, `PROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(OLD_ROWS)}\n`);
      expect(run(older).slice(-2)).toEqual(done);
      expect(targetsOf(readFileSync(older, 'utf8'))).toEqual(ROWS);
      // A copy that holds OpenAI's row after NanoGPT's (OPENAIROW ran) keeps it, unchanged.
      const withOpenAi = join(dir, 'with-openai.env');
      writeFileSync(withOpenAi, `PROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(FULL)}\n`);
      expect(run(withOpenAi).slice(-2)).toEqual([`settings.env: ${FULL.length} model addresses, NanoGPT's row for Luna last, the Amazon row out`, 'LUNAROW_DONE']);
      expect(targetsOf(readFileSync(withOpenAi, 'utf8'))).toEqual(FULL);
      // NanoGPT's row anywhere but last, or the line twice: it stops and changes nothing.
      const moved = join(dir, 'moved.env');
      writeFileSync(moved, `PROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify([ROWS.at(-1), ...ROWS.slice(0, -1)])}\n`);
      expect(run(moved).at(-1)).toMatch(/^LUNAROW_NOT_DONE: .* holds another row for Luna, or NanoGPT's row for Luna is not last: ask$/);
      writeFileSync(moved, 'PROVIDER_DISCOVERY_TARGETS_JSON=[]\nPROVIDER_DISCOVERY_TARGETS_JSON=[]\n');
      expect(run(moved).at(-1)).toMatch(/^LUNAROW_NOT_DONE: PROVIDER_DISCOVERY_TARGETS_JSON is not in .* exactly once: ask$/);
      expect(existsSync(`${moved}.before-luna`)).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('"Taking the Amazon gate off the server": in order, once the old release is retired, two scripts, everything moved aside and nothing deleted, and the key deleted at AWS', () => {
    const off = sectionOf(guide, '### Taking the Amazon gate off the server');
    const text = off.replace(/\s+/g, ' ');
    const order = ['1. **Before the upload: nothing.**', '2. **During the upload:**', '3. **Wait until the old release is retired.**', '4. **Stop the gate and move its units away: AMAZON_OFF_UNITS**',
      '5. **Move the gate\'s folders into the same archive folder: AMAZON_OFF_FOLDERS**', '6. **At AWS (the owner, in the AWS console):**', '**If an Amazon unit fails before step 4.**'].map(step => text.indexOf(step));
    expect(Math.min(...order), text).toBeGreaterThan(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // When the wait ends, on each path, and why.
    for (const part of ['On the drained path (the one MAIN-SITE.md part 2 prescribes for this upload) that is right after DR6, which marks the old release RETIRED',
      'but rbD-B asks only for its start line, and that runner starts without the Amazon gate', 'Side by side, wait for SB14\'s receipt',
      'SB14b, after a reboot in that time, refuses any `GATE_CAPACITY_UNREAD` line', 'delete the Bedrock API key in IAM',
      'the notice unit prints `NOTICE_OF_A_REMOVED_GATE` (as root) and mails nothing', 'The health watch then mails once about that unit and stays "announced"',
      '`systemctl reset-failed <that unit>`, or steps 4 and 5 now'])
      expect(text, part).toContain(part);
    expect(off).not.toMatch(/(^|[\s;&|(])rm\s/m);
    expect(read('packages/providers/ops/preview_budget_authority.py')).toContain('A missing file counts 0 (that gate is not installed).');
    // Both are scripts of the runbook's form, and the failed state is cleared for the Amazon units alone.
    for (const name of ['AMAZON_OFF_UNITS', 'AMAZON_OFF_FOLDERS']) {
      const lines = named(name);
      expect(lines.slice(0, 2), name).toEqual(['set -euo pipefail', NAMES_LINE]);
      expect(lines.filter(line => line !== 'exit 0').at(-1), name).toBe(`echo ${name}_DONE`);
      for (const line of lines) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${name}: ${line}`).toBe(name);
        if (line.includes('_NOT_DONE')) expect(line, `${name}: ${line}`).toMatch(/exit 1/);
        expect(line, line).not.toMatch(/systemctl reset-failed\s*($|[;&|])/);
      }
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, name).toBe(0);
    }
    expect(named('AMAZON_OFF_UNITS')).toContain("systemctl reset-failed 'debateai-preview-bedrock-*' 2>/dev/null || true");
  });

  it('the practice copy: seven addresses after LUNAROW pass formats\' parse and the debate mode\'s resolver; DS1017ROW makes eight, and OPENAIROW, after it and twice, nine with Luna\'s two rows last', async () => {
    const { parseProviderDiscoveryTargets, previewModelRowForRef } = await import('../../packages/providers/src/index.js');
    const { createProviderDiscoveryResolver } = await import('../../apps/api/src/provider-discovery.js');
    const configured = PREVIEW_REVIEWED_PROVIDER_REFS.map(providerRef => ({ providerRef, maker: previewModelRowForRef(providerRef)!.maker,
      adapterKind: previewModelRowForRef(providerRef)!.adapterKind }));
    const resolver = (text: string) => {
      try {
        const targets = parseProviderDiscoveryTargets(JSON.stringify(targetsOf(text)), configured);
        createProviderDiscoveryResolver({ configuredProviders: configured, targets, probes: { readLatest: async () => [], record: async () => undefined } as never,
          probeFreshnessMs: 60_000, probeTimeoutMs: 1_000 });
        return 'accepted';
      } catch (error) { return error instanceof Error ? error.message : 'unread'; }
    };
    const parses = (text: string) => { try { parseProviderDiscoveryTargets(JSON.stringify(targetsOf(text)), configured); return true; } catch { return false; } };
    const dir = mkdtempSync(join(tmpdir(), 'guide-practice-copy-'));
    try {
      const env = { ...process.env, PATH: `${resolve(process.execPath, '..')}:${process.env.PATH ?? ''}` };
      for (const [name, file] of [['LUNAROW', 'luna-row.sh'], ['DS1017ROW', 'ds1017-row.sh'], ['OPENAIROW', 'openai-row.sh']] as const) {
        const lines = name === 'OPENAIROW' ? openAi(name) : named(name);
        writeFileSync(join(dir, file), [...lines.slice(0, 3), 'zsh() { shift; bash -c "$1"; }', ...lines.slice(3)].join('\n'));
      }
      const run = (file: string, settings: string) => spawnSync('bash', [join(dir, file), ROOT, settings], { encoding: 'utf8', env }).stdout.trim().split('\n');
      const settings = join(dir, 'settings.env');
      // S-2's copy from today's shared files: the six older rows with Amazon's Luna in place of NanoGPT's, no -1017.
      writeFileSync(settings, `PREVIEW_PROVIDER_TEST_CONFIG_JSON=${JSON.stringify(SOCKETS)}\nPROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify([...ROWS.slice(0, -1), AMAZON_ROW])}\nREGISTER_VERSION=20`, { mode: 0o600 });
      expect(run('luna-row.sh', settings).at(-1)).toBe('LUNAROW_DONE');
      const seven = readFileSync(settings, 'utf8');
      expect(targetsOf(seven)).toHaveLength(7);
      expect(parses(seven)).toBe(true);
      // A later reference (the -1017 build, OpenAI's Luna) may miss in the debate mode's resolver too; any other may not.
      expect(resolver(seven)).toBe('accepted');
      expect(resolver(`PROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(targetsOf(seven).filter(row => row.provider_ref !== NANO_REF))}`)).toBe('PROVIDER_DISCOVERY_TARGET_SET_MISMATCH');
      expect(run('ds1017-row.sh', settings).slice(-2)).toEqual(['settings.env: 8 model addresses, the newer build\'s right after the older one', 'DS1017ROW_DONE']);
      const eight = readFileSync(settings, 'utf8');
      expect(run('ds1017-row.sh', settings).at(-1)).toBe('DS1017ROW_DONE');
      expect(readFileSync(settings, 'utf8')).toBe(eight);
      expect(targetsOf(eight).map(row => row.provider_ref)).toEqual(PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => ref !== OPENAI_REF));
      expect(targetsOf(eight).at(-1)!.provider_ref).toBe('preview:gpt-6-luna-nanogpt');
      expect(resolver(eight)).toBe('accepted');
      // Without OPENAIROW, a practice whose line-up seats OpenAI's Luna is refused: the copy names no OpenAI socket.
      const { practiceRunGates } = await import('../../tools/preview-practice/practice-gates.js');
      const gatesOf = (text: string) => { try { return practiceRunGates(configOf(text) as never, ['gpt-6-luna']).join(' '); } catch (error) { return (error as { code?: string }).code ?? 'unread'; } };
      expect(gatesOf(eight)).toBe('PRACTICE_GATE_NOT_IN_SETTINGS');
      // OPENAIROW: OpenAI's row last, once, and the OpenAI gate's socket; then every reviewed ref, which the resolver takes.
      expect(run('openai-row.sh', settings).slice(-2)).toEqual(['settings.env: 9 model addresses, OpenAI\'s row for Luna last, the OpenAI socket named', 'OPENAIROW_DONE']);
      const nine = readFileSync(settings, 'utf8');
      expect(configOf(nine)).toEqual({ ...configOf(eight), openai_budget_socket: OPENAI_SOCKET });
      expect(gatesOf(nine)).toBe('deepinfra anthropic openai');
      expect(run('openai-row.sh', settings).at(-1)).toBe('OPENAIROW_DONE');
      expect(readFileSync(settings, 'utf8')).toBe(nine);
      expect(targetsOf(nine).map(row => row.provider_ref)).toEqual([...PREVIEW_REVIEWED_PROVIDER_REFS]);
      expect(targetsOf(nine).slice(-2).map(row => row.provider_ref)).toEqual([NANO_REF, OPENAI_REF]);
      expect(resolver(nine)).toBe('accepted');
      // LUNAROW and DS1017ROW run again on the nine-row copy change nothing either.
      expect(run('luna-row.sh', settings).at(-1)).toBe('LUNAROW_DONE');
      expect(run('ds1017-row.sh', settings).at(-1)).toBe('DS1017ROW_DONE');
      expect(readFileSync(settings, 'utf8')).toBe(nine);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    for (const text of ['`formats` accepts that (it parses the list, and a later reference may be missing), and so do the runner\'s start check and the practice\'s debate mode',
      'DS1017ROW then adds the -1017 row to the practice\'s copy, so the practice runs on the addresses the server\'s files hold',
      'That block is in "A newer build of a seated model: the upload that brings it (DeepSeek\'s -1017)", under "The practice (DS1017ROW, on the Mac)"'])
      expect(flat, text).toContain(text);
    expect(read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ')).toContain('With it, `formats` and the debate runs below pass on those 7 addresses; DS1017ROW');
  }, 60_000);

  it('A10 says what a changed gate file is: the Amazon removal adds none, the OpenAI gate\'s arrival does, so that upload has piece 1 and step 3a', () => {
    const a10 = sectionOf(guide, '### A10. Gate files').replace(/\s+/g, ' ');
    for (const part of ['A gate file is any file under `deploy/preview-gate/` (v2 and v3: the gates\' checks, watchers, unit files, timers and drop-ins) except a guide (`*.md`) and the removed Amazon gate\'s own files',
      'and the two gate files `packages/providers/ops/preview_budget_authority.py` and `preview_budget_helper.py` (each GO binds their hashes)',
      'that line, not the longer "gate and lifecycle files changed (A10)", decides piece 1',
      'None of them is a file the gates run. **On the upload that brings the OpenAI gate** ("The OpenAI gate: the upload that brings it") the line is not empty',
      'So that upload has piece 1 (every gate that is on takes the new gate files) and README-openai.md\'s install step 3a (the older units again); GATES4 prints five `this release` lines once the OpenAI gate is installed.'])
      expect(a10, part).toContain(part);
    // A2's line, run by bash on made-up lists of changed files: what it prints is what decides piece 1.
    const line = named('A2').find(text => text.startsWith('echo "gate files changed (A10: piece 1 when any):'))!;
    expect(line).toBeDefined();
    const gateFiles = (changed: readonly string[]) => spawnSync('bash', ['-c', ['set -euo pipefail', 'ART=/a; OREV=o; REV=r',
      `git() { printf '%s\\n' ${changed.map(file => `'dialectical-engine/${file}'`).join(' ') || "''"} | grep . || true; }`, line].join('\n')], { encoding: 'utf8' }).stdout.trim()
      .replace('gate files changed (A10: piece 1 when any):', '').trim();
    // This upload's ten lines under deploy/preview-gate: none counts.
    const thisUpload = ['deploy/preview-gate/v3/README-bedrock.md', 'deploy/preview-gate/v3/README-nanogpt.md', 'deploy/preview-gate/v3/README.md',
      'deploy/preview-gate/v3/bedrock_addresses.py', ...['addresses.service', 'addresses.timer', 'budget.service', 'halt-watch.service', 'halt-watch.timer']
        .map(unit => `deploy/preview-gate/v3/systemd/debateai-preview-bedrock-${unit}`), 'deploy/preview-gate/v3/systemd/debateai-preview.target.d/50-bedrock-gate.conf'];
    expect(gateFiles(thisUpload)).toBe('');
    // A changed v2 file counts (the DeepInfra gate's address check, its timers, its drop-in), and so do v3 checks, units and the two gate files.
    for (const file of ['deploy/preview-gate/v2/deepinfra_addresses.py', 'deploy/preview-gate/v2/gate_watch.py', 'deploy/preview-gate/v2/systemd/debateai-preview-gate-addresses.timer',
      'deploy/preview-gate/v2/systemd/debateai-preview-gate-halt-watch.timer', 'deploy/preview-gate/v2/systemd/debateai-preview-provider-budget.service.d/50-deepinfra-addresses.conf',
      'deploy/preview-gate/v3/nanogpt_addresses.py', 'deploy/preview-gate/v3/systemd/debateai-preview-nanogpt-budget.service',
      'packages/providers/ops/preview_budget_authority.py', 'packages/providers/ops/preview_budget_helper.py'])
      expect(gateFiles([...thisUpload, file]), file).toBe(`dialectical-engine/${file}`);
    // A guide does not, in v2 or v3.
    expect(gateFiles(['deploy/preview-gate/v2/README.md', 'deploy/preview-gate/v3/README-perplexity.md'])).toBe('');
    // The OpenAI gate's own files and the two gate files count: its upload has piece 1.
    const openAiFiles = ['deploy/preview-gate/v3/openai_addresses.py', 'deploy/preview-gate/v3/README-openai.md', ...['addresses.service', 'addresses.timer', 'budget.service', 'halt-watch.service', 'halt-watch.timer']
      .map(unit => `deploy/preview-gate/v3/systemd/debateai-preview-openai-${unit}`), 'deploy/preview-gate/v3/systemd/debateai-preview.target.d/50-openai-gate.conf',
      'packages/providers/ops/preview_budget_authority.py', 'packages/providers/ops/preview_budget_helper.py'];
    expect(gateFiles([...thisUpload, ...openAiFiles]).split(/\s+/u).sort()).toEqual(openAiFiles.filter(file => !file.endsWith('.md')).map(file => `dialectical-engine/${file}`).sort());
    // Each file named as the Amazon removal's under deploy/preview-gate is a guide or a file of the removed gate.
    const amazonPart = a10.slice(a10.indexOf('**On the upload that removes the Amazon route**'), a10.indexOf('**On the upload that brings the OpenAI gate**'));
    expect(amazonPart.length).toBeGreaterThan(0);
    const listed = [...amazonPart.matchAll(/`([^`]+)`/gu)].map(match => match[1]!)
      .filter(name => name.endsWith('.md') || name.endsWith('.py') || name.includes('bedrock'));
    expect(listed.length).toBeGreaterThanOrEqual(5);
    for (const name of listed) expect(name.endsWith('.md') || /bedrock/u.test(name), name).toBe(true);
    for (const name of ['bedrock_addresses.py', 'debateai-preview.target.d/50-bedrock-gate.conf'])
      expect(existsSync(resolve(import.meta.dirname, '../../deploy/preview-gate/v3', name.includes('/') ? `systemd/${name}` : name)), name).toBe(false);
    // The piece-1 rule points at the definition, here and in the owner's guide.
    expect(flat).toContain('only when A2 listed a changed gate file (its line "gate files changed (A10: piece 1 when any)": A10, "What a changed gate file is"; always on the upload that brings the OpenAI gate)');
    expect(read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ')).toContain('on this upload the OpenAI gate comes in too, and its files are gate files (the two under `packages/providers/ops` among them), so the line is not empty and piece 1 applies. It ran before the practice, with README-openai.md\'s step 3a (1.8b)');
  });

  it('SB4 names every lifecycle file this change touches, and the owner\'s guide has the cure of each start refusal a skipped BEDROCK_ENV leaves', () => {
    for (const file of ['`deploy/preview-lifecycle/v1/common.mjs`', '`alert.mjs`', '`runner-after-restart.mjs`', '`settings-version.mjs`', 'the lifecycle `README.md`', '`release-env.mjs`'])
      expect(flat, file).toContain(file);
    const site = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
    for (const code of ['PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID', 'PROVIDER_DISCOVERY_TARGET_SET_MISMATCH']) {
      const row = site.split('\n').find(line => line.startsWith(`| \`${code}\` |`));
      expect(row, code).toBeDefined();
      expect(row, code).toMatch(/BEDROCK_ENV did not run \|/u);
    }
    expect(site).toContain('| in an upload: DR6AGAIN, then BEDROCK_ENV, then GATEREADY (it must end `GATEREADY_DONE`), then DR6; otherwise put back the file you changed; ask |');
    // The way back: without piece 1 the release before keeps its settings activations; the OpenAI gate's upload has one.
    const flatSite = site.replace(/\s+/g, ' ');
    expect(flatSite).toContain('on an upload without piece 1 they work as before, but this upload has one (the OpenAI gate comes in), so they are refused from piece 1 on');
    expect(flatSite).toContain('On an upload without piece 1 they work as before: the tools in place ask only the gates the release before still has. The upload that brings the OpenAI gate runs piece 1, so after it they are refused.');
    expect(flat).toContain('its settings activations work as before when the upload ran no piece 1; after a piece 1 (the upload that brings the OpenAI gate runs one) they are refused (`SETTINGS_GATE_HELPER_DIFFERS`)');
  });

  it('AMAZONROWS, before the yes: read-only, done only when no sealed row but configuredProviderSet and providerFamilyMap names Amazon\'s Luna', () => {
    const lines = named('AMAZONROWS');
    expect(lines.slice(0, 2)).toEqual(['set -euo pipefail', NAMES_LINE]);
    expect(lines.filter(line => line !== 'exit 0').at(-1)).toBe('echo AMAZONROWS_DONE');
    for (const line of lines) {
      for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], line).toBe('AMAZONROWS');
      if (line.includes('_NOT_DONE')) expect(line, line).toMatch(/exit 1/);
    }
    // The query: one read-only transaction over the register's rows, by version and row key, the reference with its quotes.
    const query = lines.find(line => line.startsWith('Q=')) ?? '';
    expect(query).toContain('START TRANSACTION READ ONLY; SELECT \'row \' || register_version || \' \' || row_key FROM register.register_row WHERE value_json::text LIKE \'%us.openai.gpt-6-luna%\' OR value_json::text LIKE \'%\\"preview:gpt-6-luna\\"%\' ORDER BY register_version, row_key; COMMIT;');
    expect(query).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)\b/u);
    // The table and its columns are the ones the code reads.
    expect(read('packages/register/src/preview-line-up-policy.ts')).toContain('SELECT value_json FROM register.register_row WHERE register_version=$1 AND row_key=$2');
    expect(guide.replace(/\s+/g, ' ')).toContain('On 15 December 2026 the live server was read once, read-only: only those two row keys name it, each in 26 sealed versions (24 to 49).');
    // Run by bash with psqlq answering as psql does with -XAt: the command tags, then the rows.
    const run = (rows: readonly string[], fails = false) => {
      const out = spawnSync('bash', ['-c', ['set -euo pipefail',
        `psqlq() { ${fails ? 'echo "psql: error: connection refused"; return 2' : `printf '%s\\n' 'START TRANSACTION' ${rows.map(row => `'${row}'`).join(' ')} COMMIT`}; }`,
        ...lines.slice(2)].join('\n')], { encoding: 'utf8' });
      return { status: out.status, lines: out.stdout.trim().split('\n') };
    };
    const today = Array.from({ length: 26 }, (_, index) => [`row ${24 + index} configuredProviderSet`, `row ${24 + index} providerFamilyMap`]).flat();
    const ok = run(today);
    expect(ok.lines).toEqual(['sealed rows that name Amazon\'s Luna: 52, in versions 24 to 49', 'row keys: configuredProviderSet (26) providerFamilyMap (26) ',
      'only configuredProviderSet and providerFamilyMap rows name Amazon\'s Luna', 'AMAZONROWS_DONE']);
    const seat = run([...today, 'row 31 previewLineUpPolicy', 'row 33 thinkingTable']);
    expect(seat.status).toBe(1);
    expect(seat.lines).toContain('names Amazon\'s Luna: version 31, row key previewLineUpPolicy');
    expect(seat.lines).toContain('names Amazon\'s Luna: version 33, row key thinkingTable');
    expect(seat.lines.at(-1)).toBe('AMAZONROWS_NOT_DONE: version 31, row key previewLineUpPolicy names Amazon\'s Luna outside configuredProviderSet and providerFamilyMap (all such rows above): no yes; ask');
    // A row key of any shape is counted: one holding '.' or '-' is another row, never dropped.
    for (const odd of ['row 31 answer.seats', 'row 31 line-up', 'row 31 a b', 'row x configuredProviderSet']) {
      const out = run([...today, odd]);
      expect([out.status, out.lines.at(-1)?.startsWith('AMAZONROWS_NOT_DONE: version '), out.lines.some(line => line.startsWith('names Amazon\'s Luna: version '))], odd).toEqual([1, true, true]);
    }
    expect(run([...today, 'row 31 answer.seats']).lines.at(-1)).toBe('AMAZONROWS_NOT_DONE: version 31, row key answer.seats names Amazon\'s Luna outside configuredProviderSet and providerFamilyMap (all such rows above): no yes; ask');
    // More sealed versions of the old release: more rows, still done (no count is pinned).
    const later = run([...today, 'row 50 configuredProviderSet', 'row 50 providerFamilyMap']);
    expect(later.lines.slice(0, 1).concat(later.lines.slice(-1))).toEqual(['sealed rows that name Amazon\'s Luna: 54, in versions 24 to 50', 'AMAZONROWS_DONE']);
    for (const text of [guide.replace(/\s+/g, ' '), read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ')])
      expect(text).toContain('the number grows by two with each settings version the old release seals'.replace(/^t/u, text === guide.replace(/\s+/g, ' ') ? 'T' : 't'));
    expect(run([]).lines.at(-1)).toBe('AMAZONROWS_NOT_DONE: no sealed row names Amazon\'s Luna at all: the read did not find what the running release\'s versions hold: ask');
    expect(run([], true).lines.at(-1)).toBe('AMAZONROWS_NOT_DONE: the register could not be read (above): ask');
    // The owner's guide runs it before the yes, after GATELIVE.
    const site = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
    expect(site.indexOf('**16a. AMAZONROWS**')).toBeGreaterThan(site.indexOf('**16. GATELIVE**'));
  });

  describe('AMAZON_OFF_UNITS and AMAZON_OFF_FOLDERS, run by bash on a made-up server', () => {
    const UNITS = ['debateai-preview-bedrock-budget.service', 'debateai-preview-bedrock-halt-watch.service', 'debateai-preview-bedrock-addresses.service',
      'debateai-preview-bedrock-halt-watch.timer', 'debateai-preview-bedrock-addresses.timer'];
    /** A made-up server: the Amazon gate's units, drop-ins and folders, and the NanoGPT gate's, which must stay. */
    function offServer(options: Readonly<{ stopRefused?: boolean }> = {}) {
      const dir = mkdtempSync(join(tmpdir(), 'guide-amazon-off-'));
      for (const folder of ['etc-systemd/debateai-preview-bedrock-budget.service.d', 'etc-systemd/debateai-preview.target.d', 'opt/bedrock-budget-v1', 'opt/nanogpt-budget-v1',
        'var/lib/debateai-v3-preview/provider-bedrock-authority-v1', 'var/lib/debateai-v3-preview/provider-nanogpt-authority-v1', 'var/lib/private/debateai-preview-bedrock-addresses',
        'var/lib/debateai-preview-bedrock-halt-watch', 'etc', 'root/preview-archive']) mkdirSync(join(dir, folder), { recursive: true });
      for (const unit of [...UNITS, 'debateai-preview-nanogpt-budget.service']) writeFileSync(join(dir, 'etc-systemd', unit), '[Unit]\n');
      writeFileSync(join(dir, 'etc-systemd/debateai-preview-bedrock-budget.service.d/50-bedrock-addresses.conf'), '[Service]\n');
      writeFileSync(join(dir, 'etc-systemd/debateai-preview.target.d/50-bedrock-gate.conf'), '[Unit]\n');
      writeFileSync(join(dir, 'etc-systemd/debateai-preview.target.d/50-nanogpt-gate.conf'), '[Unit]\n');
      writeFileSync(join(dir, 'opt/bedrock-budget-v1/preview_budget_authority.py'), '# made up\n');
      writeFileSync(join(dir, 'var/lib/debateai-v3-preview/provider-bedrock-authority-v1/api-key.txt'), 'made-up\n');
      writeFileSync(join(dir, 'etc/provider-bedrock-go-v1.json'), '{}\n');
      writeFileSync(join(dir, 'etc/provider-nanogpt-go-v1.json'), '{}\n');
      symlinkSync(join(dir, 'var/lib/private/debateai-preview-bedrock-addresses'), join(dir, 'var/lib/debateai-preview-bedrock-addresses'));
      if (options.stopRefused === true) writeFileSync(join(dir, 'stop-refused'), '');
      return dir;
    }
    /** A block on that server: its paths moved into it; python, install and systemctl answered from it, systemctl's calls kept. */
    function offRun(dir: string, name: string) {
      const body = named(name).slice(2).map(line => line
        .replaceAll('/etc/systemd/system', `${dir}/etc-systemd`).replaceAll('/root/preview-archive/', `${dir}/root/preview-archive/`)
        .replaceAll('/opt/debateai-v3-preview/operator/', `${dir}/opt/`).replaceAll('/var/lib/', `${dir}/var/lib/`)
        .replaceAll('/etc/debateai-v3-preview/', `${dir}/etc/`).replaceAll('/usr/bin/python3 -I', 'stubpy'));
      const setup = ['set -euo pipefail',
        `stubpy() { if [ -e '${dir}/stop-refused' ]; then echo '{"status": "refused", "error_class": "SafetyError", "error": "MADE_UP"}'; return 2; fi; echo '{"status": "ok", "state": "halted"}'; }`,
        'install() { local d; for d; do :; done; mkdir -p "$d"; chmod 700 "$d"; }',
        `systemctl() { echo "$*" >> '${dir}/systemctl.log'; case "$1" in
          show) if [ -e '${dir}/etc-systemd/'"$5" ]; then echo loaded; else echo not-found; fi;;
          list-unit-files) ls '${dir}/etc-systemd' | grep '^debateai-preview-bedrock-' || true;;
          list-units) ;;
          *) ;; esac; }`];
      const out = spawnSync('bash', ['-c', [...setup, ...body].join('\n')], { encoding: 'utf8' });
      return { status: out.status, lines: out.stdout.trim().split('\n') };
    }
    const archive = (dir: string) => readdirSync(join(dir, 'root/preview-archive/amazon-gate-off')).sort();
    const calls = (dir: string) => (existsSync(join(dir, 'systemctl.log')) ? readFileSync(join(dir, 'systemctl.log'), 'utf8') : '').trim().split('\n').filter(Boolean);

    it('step 4 brakes the gate, stops and moves away its units and drop-ins alone, clears only their failed state, and runs twice', () => {
      const dir = offServer();
      try {
        const first = offRun(dir, 'AMAZON_OFF_UNITS');
        expect(first.lines[0]).toBe('the gate\'s stop: state halted');
        expect(first.lines.slice(-2)).toEqual(['Amazon units still installed: 0; still running: 0', 'AMAZON_OFF_UNITS_DONE']);
        expect(archive(dir)).toEqual([...UNITS, 'debateai-preview-bedrock-budget.service.d', '50-bedrock-gate.conf'].sort());
        expect(existsSync(join(dir, 'etc-systemd/debateai-preview-nanogpt-budget.service'))).toBe(true);
        expect(existsSync(join(dir, 'etc-systemd/debateai-preview.target.d/50-nanogpt-gate.conf'))).toBe(true);
        const made = calls(dir);
        expect(made).toContain('disable --now debateai-preview-bedrock-halt-watch.timer');
        expect(made).toContain('stop debateai-preview-bedrock-budget.service');
        expect(made).toContain('daemon-reload');
        expect(made.filter(call => call.startsWith('reset-failed'))).toEqual(['reset-failed debateai-preview-bedrock-*']);
        // The second run: nothing left to move, and the gate is still braked.
        const again = offRun(dir, 'AMAZON_OFF_UNITS');
        expect(again.lines.at(-1)).toBe('AMAZON_OFF_UNITS_DONE');
        expect(again.lines.some(line => line.startsWith('moved into the archive:'))).toBe(false);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('a refused stop ends step 4 with nothing else changed', () => {
      const dir = offServer({ stopRefused: true });
      try {
        const out = offRun(dir, 'AMAZON_OFF_UNITS');
        expect(out.status).toBe(1);
        expect(out.lines.at(-1)).toBe('AMAZON_OFF_UNITS_NOT_DONE: the gate\'s stop was refused (above); nothing else changed: ask');
        expect(archive(dir)).toEqual([]);
        expect(calls(dir).filter(call => !call.startsWith('show '))).toEqual([]);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('step 5 in a fresh shell before step 4 refuses and moves nothing; after it, it moves every folder, the link and its real folder, and runs twice', () => {
      const dir = offServer();
      try {
        // A fresh shell, before step 4: no archive folder yet.
        const early = offRun(dir, 'AMAZON_OFF_FOLDERS');
        expect([early.status, early.lines.at(-1)]).toEqual([1, `AMAZON_OFF_FOLDERS_NOT_DONE: the archive folder ${dir}/root/preview-archive/amazon-gate-off is not there: run AMAZON_OFF_UNITS first (nothing moved)`]);
        expect(existsSync(join(dir, 'opt/bedrock-budget-v1'))).toBe(true);
        // The archive folder there but a unit put back: refused too.
        mkdirSync(join(dir, 'root/preview-archive/amazon-gate-off'));
        expect(offRun(dir, 'AMAZON_OFF_FOLDERS').lines.at(-1)).toBe('AMAZON_OFF_FOLDERS_NOT_DONE: an Amazon unit is still installed: run AMAZON_OFF_UNITS first (nothing moved)');
        expect(offRun(dir, 'AMAZON_OFF_UNITS').lines.at(-1)).toBe('AMAZON_OFF_UNITS_DONE');
        // Step 5 in another fresh shell: it finds the archive folder itself.
        const done = offRun(dir, 'AMAZON_OFF_FOLDERS');
        expect(done.lines.at(-1), done.lines.join('\n')).toBe('AMAZON_OFF_FOLDERS_DONE');
        const prefix = `${dir}/`.slice(1).replaceAll('/', '_');
        expect(archive(dir).filter(entry => entry.startsWith(prefix)).map(entry => entry.slice(prefix.length)).sort()).toEqual([
          'etc_provider-bedrock-go-v1.json', 'opt_bedrock-budget-v1', 'var_lib_debateai-preview-bedrock-addresses', 'var_lib_debateai-preview-bedrock-halt-watch',
          'var_lib_debateai-v3-preview_provider-bedrock-authority-v1', 'var_lib_private_debateai-preview-bedrock-addresses'].sort());
        for (const left of ['opt/nanogpt-budget-v1', 'var/lib/debateai-v3-preview/provider-nanogpt-authority-v1', 'etc/provider-nanogpt-go-v1.json']) expect(existsSync(join(dir, left)), left).toBe(true);
        expect(readFileSync(join(dir, 'root/preview-archive/amazon-gate-off', `${prefix}var_lib_debateai-v3-preview_provider-bedrock-authority-v1`, 'api-key.txt'), 'utf8')).toBe('made-up\n');
        const again = offRun(dir, 'AMAZON_OFF_FOLDERS');
        expect(again.lines.at(-1)).toBe('AMAZON_OFF_FOLDERS_DONE');
        expect(again.lines.some(line => line.startsWith('moved into the archive:'))).toBe(false);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The retired steps' six limit lines leave the new release's runner file (RETIRED_ENV), and one read-only check before
// the yes (REMOVALSCHECK) holds the runner file to the new runner's own key list and reads the engine part. Both run by
// bash on a made-up server; the key rule is the real one of this code.
describe('the retired steps\' settings and the older grading: RETIRED_ENV and REMOVALSCHECK, run by bash on a made-up server', async () => {
  const ROOT = resolve(import.meta.dirname, '../..');
  const NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
  const site = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
  const section = sectionOf(guide, '## The retired steps\' settings and the older grading: RETIRED_ENV and REMOVALSCHECK');
  const whole = blocksOf(guide);
  const named = (step: string) => {
    const found = whole.filter(block => block.lines.some(line => line.startsWith(`# ${step}: `)));
    expect(found, step).toHaveLength(1);
    return [...found[0]!.lines];
  };
  const { RUNNER_ENVIRONMENT_KEYS } = await import('../../packages/register/src/runtime-environment.js');
  const RETIRED = ['COMPOSER_MAX_ATTEMPTS', 'COMPOSER_TOKEN_CEILING', 'COMPOSER_DEADLINE_MS', 'CONFORMANCE_MAX_ATTEMPTS', 'CONFORMANCE_TOKEN_CEILING', 'CONFORMANCE_DEADLINE_MS'];
  const HASHES = ['COMPOSER_CONTRACT_HASH', 'CONFORMANCE_CONTRACT_HASH'];
  // Made-up values, each one distinct, so a printed value would be seen.
  const valueOf = (key: string, index: number) => `made-up-${index * 11}-${key.length}`;
  /** A runner file as DR1 derives it from the old release's: every key this code requires, three optional ones, and the six retired lines among them. */
  const NEW_KEYS = [...RUNNER_ENVIRONMENT_KEYS.required, 'NODE_ENV', 'DEBATEAI_DEPLOYMENT_MODE', 'PROVIDER_DISCOVERY_TARGETS_JSON'];
  const OLD_KEYS = [...NEW_KEYS.slice(0, 9), ...RETIRED.slice(0, 3), ...NEW_KEYS.slice(9, 14), ...RETIRED.slice(3), ...NEW_KEYS.slice(14)];
  const fileOf = (keys: readonly string[], end = '\n') => keys.map((key, index) => `${key}=${valueOf(key, index)}`).join('\n') + end;
  const OLD_TEXT = fileOf(OLD_KEYS);
  const values = OLD_KEYS.map((key, index) => valueOf(key, index));

  type Server = Readonly<{ dir: string; file: string; old: string; copy: string }>;
  /** A made-up server: the env folder with the new and the old release's runner files, SB1's copy of the old one, and the staged runner folder (this code). */
  function server(newText: string = OLD_TEXT): Server {
    const dir = mkdtempSync(join(tmpdir(), 'guide-retired-'));
    mkdirSync(join(dir, 'etc', 'auth-dev-v1'), { recursive: true });
    mkdirSync(join(dir, 'S'));
    mkdirSync(join(dir, 'crun'));
    symlinkSync(ROOT, join(dir, 'crun', 'dialectical-engine'));
    const file = join(dir, 'etc', 'auth-dev-v1', 'runner-rX.env'), old = join(dir, 'etc', 'auth-dev-v1', 'runner-rOLD.env'), copy = join(dir, 'S', 'runner-rOLD.env.before');
    writeFileSync(file, newText, { mode: 0o640 });
    writeFileSync(old, OLD_TEXT, { mode: 0o640 });
    writeFileSync(copy, OLD_TEXT, { mode: 0o600 });
    // writeFileSync's mode passes through the umask; on the server both release files are root's 0640 files.
    for (const path of [file, old]) chmodSync(path, 0o640);
    writeFileSync(join(dir, 'runner-state'), 'inactive');
    writeFileSync(join(dir, 'active'), '48');
    writeFileSync(join(dir, 'psql'), ['START TRANSACTION', 'engine 1 unset', 'length 1', 'older 6 0 4 2', 'COMMIT'].join('\n'));
    return { dir, file, old, copy };
  }
  /** A step's own lines after the names file, run by bash on that server: stat as GNU stat answers it, systemctl, activev and psqlq answered from the server's files. */
  function run(server: Server, name: string, names: Readonly<{ LABEL?: string; OLABEL?: string }> = {}, bin?: string) {
    const { dir } = server;
    const body = named(name).slice(2).map(line => line.replaceAll(NODE, process.execPath));
    const setup = ['set -euo pipefail',
      `E='${dir}/etc/auth-dev-v1'; S='${dir}/S'; LABEL='${names.LABEL ?? 'rX'}'; OLABEL='${names.OLABEL ?? 'rOLD'}'; CRUN='${dir}/crun'`,
      // macOS's stat takes -f; the server's takes -c. The same question either way: mode, owner and group.
      `if ! command stat -c %a / >/dev/null 2>&1; then stat() { if [ "$1" = -c ]; then command stat -f '%Lp %Su:%Sg' "$3"; else command stat "$@"; fi; }; fi`,
      `systemctl() { cat '${dir}/runner-state'; }`,
      `activev() { cat '${dir}/active'; }`,
      `psqlq() { echo "$1" > '${dir}/psql-query'; if [ -e '${dir}/psql-fails' ]; then echo 'psql: error: connection to server failed'; return 2; fi; cat '${dir}/psql'; }`];
    const env = bin === undefined ? process.env : { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` };
    const out = spawnSync('bash', ['-c', [...setup, ...body].join('\n')], { encoding: 'utf8', env });
    return { status: out.status, lines: out.stdout.trim().split('\n'), all: `${out.stdout}\n${out.stderr}` };
  }
  const keysOf = (text: string) => text.split('\n').filter(Boolean).map(line => line.slice(0, line.indexOf('=')));
  const modeOf = (path: string) => statSync(path).mode & 0o777;
  const withServer = (text: string | undefined, work: (s: Server) => void) => { const s = server(text); try { work(s); } finally { rmSync(s.dir, { recursive: true, force: true }); } };
  const noValue = (out: { all: string }) => { for (const value of values) expect(out.all, value).not.toContain(value); };

  it('the section says what goes, what stays and when each step runs; the key rule is this code\'s own', () => {
    const headings = guide.split('\n').filter(line => line.startsWith('## '));
    expect(headings.indexOf('## The retired steps\' settings and the older grading: RETIRED_ENV and REMOVALSCHECK'))
      .toBe(headings.indexOf('## The Amazon Bedrock gate: removed, and the steps every upload keeps') + 1);
    const rows = section.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| When'));
    expect(rows.map(row => row.split('|')[3]!.trim())).toEqual(['RETIRED_ENV', 'REMOVALSCHECK']);
    expect(rows.map(row => row.split('|')[1]!.trim())).toEqual(['right after BEDROCK_ENV (SB5; on the drained path, after DR1 and the steps that add lines)',
      'right after AMAZONROWS, before LINELOOK and the owner\'s yes (SB6; on the drained path, the yes before DR2)']);
    const flat = section.replace(/\s+/g, ' ');
    for (const text of ['The old release\'s `runner-<OLD>.env` keeps them. Its runner requires all six, and every way back starts it from that file.',
      'It refuses with `PREVIEW_ENVIRONMENT_REFUSED`, which its journal shows as a bare `PREVIEW_RUNNER_STARTUP_REFUSED`',
      'in `acceptanceOrganCostBounds` the retired steps\' two entries leave and the judge\'s entry stays, with the same numbers',
      'The older grading (the first version of the debate engine) is removed from the code in the upload after the one that removed the retired steps\' settings.',
      'It only reads, so it runs the same on both uploads.',
      'DR6AGAIN (it stops the new units and clears their count of starts; it changes no env file), then RETIRED_ENV (it refuses while the new runner runs or still tries to start), then REMOVALSCHECK, which must end `REMOVALSCHECK_DONE`, then DR6.'])
      expect(flat, text).toContain(text);
    // The key list the check uses is the launcher's own: what narrowEnvironment refuses by, from the release's own runner folder.
    expect(read('deploy/preview-auth-dev/v1/environment.mjs')).toContain("service==='runner'?runtime.RUNNER_ENVIRONMENT_KEYS");
    expect(read('deploy/preview-auth-dev/v1/launch-runner.mjs')).toContain("tsImport(join(engine,'packages/register/src/runtime-environment.ts'),import.meta.url)");
    // This code knows none of the six, and still requires the two contract hash lines RETIRED_ENV keeps.
    const known = [...RUNNER_ENVIRONMENT_KEYS.required, ...RUNNER_ENVIRONMENT_KEYS.optional];
    for (const key of RETIRED) expect(known, key).not.toContain(key);
    for (const key of HASHES) expect(RUNNER_ENVIRONMENT_KEYS.required, key).toContain(key);
    // DR6AGAIN, the repair before RETIRED_ENV in the downtime, changes no env file: it only stops units and clears their counts.
    const again = scriptOf('DR6AGAIN').lines.filter(code);
    for (const line of again) expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|mv|install|tee|sed -i)\s|\$E\/|\.env/);
    // A launch plan holds the file's path, owner and mode, not its lines: the guide's own reason LATELINES may add a line after DR5.
    expect(guide.replace(/\s+/g, ' ')).toContain('a launch plan holds the env file\'s path, owner and mode, not its lines, so a line can still go in');
    // AGAINSAME's ENVAGAIN moves the copies RETIRED_ENV keeps (`runner-<LABEL>.env.before-retired`) with the files.
    expect(scriptOf('AGAINSAME').lines.join('\n')).toContain('for F in "$S"/*-"$LABEL".env.before-*; do');
  });

  it('both are scripts of the runbook\'s form and parse; REMOVALSCHECK only reads, in one read-only transaction', () => {
    for (const name of ['RETIRED_ENV', 'REMOVALSCHECK']) {
      const lines = named(name);
      expect(lines.slice(0, 2), name).toEqual(['set -euo pipefail', NAMES_LINE]);
      expect(lines.slice(-2), name).toEqual([`echo ${name}_DONE`, 'exit 0']);
      for (const line of lines) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${name}: ${line}`).toBe(name);
        if (line.includes('_NOT_DONE')) expect(line, `${name}: ${line}`).toMatch(/exit 1/);
      }
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, name).toBe(0);
    }
    const check = named('REMOVALSCHECK');
    for (const line of check.filter(code)) {
      expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|mv|install|chown|chmod|tee|rm)\s|systemctl (start|stop|restart|reset-failed)/);
      expect(line.replace(/2?>\s*\/dev\/null|2>&1/g, ''), line).not.toMatch(/[^<2&]>{1,2}\s*["$\/\w]/);
    }
    const query = check.find(line => line.startsWith('Q=')) ?? '';
    expect(query.startsWith('Q="START TRANSACTION READ ONLY; ')).toBe(true);
    expect(query.endsWith(' COMMIT;"')).toBe(true);
    expect(query).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE|GRANT)\b/u);
    // The rows and columns are the ones the code reads: the engine and length rows by version, the receipt's engine member.
    expect(read('packages/register/src/engine-version-policy.ts')).toContain('SELECT value_json FROM register.register_row WHERE register_version=$1 AND row_key=$2');
    expect(read('packages/register/src/engine-version-policy.ts')).toContain('export const ENGINE_VERSION_POLICY_ROW_KEY = "engineVersionPolicy" as const;');
    expect(read('packages/register/src/length-guidance-policy.ts')).toContain('export const LENGTH_GUIDANCE_POLICY_ROW_KEY = "lengthGuidancePolicy" as const;');
    expect(read('packages/register/src/engine-version-policy.ts')).toContain('return policy === null || policy.enabled === false ? null : policy;');
    expect(query).toContain('FROM core.run r WHERE NOT (r.envelope_basis ? \'engine\')');
    // The runner file's values never reach the code: only the names are given to it.
    expect(check.find(line => line.startsWith('NAMES='))).toBe('NAMES=$(grep -oE \'^[A-Z][A-Z0-9_]*=\' "$RF" | tr -d \'=\' || true)');
  });

  it('RETIRED_ENV takes exactly the six lines out of the new file, keeps every other line, its mode and owner and a copy; the old file stays byte for byte', () => {
    withServer(undefined, s => {
      const owner = statSync(s.file).uid;
      const out = run(s, 'RETIRED_ENV');
      expect([out.status, out.lines], out.all).toEqual([0, ['runner-rX.env: 6 retired line(s) taken out now, 0 left, the two contract hash lines kept; runner-rOLD.env: as SB1 copied it', 'RETIRED_ENV_DONE']]);
      const after = readFileSync(s.file, 'utf8');
      expect(after).toBe(OLD_TEXT.split('\n').filter(line => !RETIRED.some(key => line.startsWith(`${key}=`))).join('\n'));
      expect(keysOf(after)).toEqual(NEW_KEYS);
      for (const key of HASHES) expect(after.split('\n').filter(line => line.startsWith(`${key}=`))).toEqual(OLD_TEXT.split('\n').filter(line => line.startsWith(`${key}=`)));
      expect([modeOf(s.file), statSync(s.file).uid]).toEqual([0o640, owner]);
      expect(readFileSync(join(s.dir, 'S', 'runner-rX.env.before-retired'), 'utf8')).toBe(OLD_TEXT);
      expect(modeOf(join(s.dir, 'S', 'runner-rX.env.before-retired'))).toBe(0o640);
      expect(readFileSync(s.old, 'utf8')).toBe(OLD_TEXT);
      expect(existsSync(`${s.file}.retired`)).toBe(false);
      noValue(out);
      // A second run changes nothing in the file and keeps no second copy.
      const again = run(s, 'RETIRED_ENV');
      expect([again.status, again.lines]).toEqual([0, ['runner-rX.env: no retired line in it, nothing to take out (nothing changed)',
        'runner-rX.env: 0 retired line(s) taken out now, 0 left, the two contract hash lines kept; runner-rOLD.env: as SB1 copied it', 'RETIRED_ENV_DONE']]);
      expect(readFileSync(s.file, 'utf8')).toBe(after);
      expect(readdirSync(join(s.dir, 'S')).sort()).toEqual(['runner-rOLD.env.before', 'runner-rX.env.before-retired']);
      expect(readFileSync(s.old, 'utf8')).toBe(OLD_TEXT);
    });
  });

  it('RETIRED_ENV on a file whose last line is a retired one without a newline, and on a file that never held them', () => {
    const lastRetired = fileOf([...NEW_KEYS, 'CONFORMANCE_DEADLINE_MS'], '');
    withServer(lastRetired, s => {
      const out = run(s, 'RETIRED_ENV');
      expect(out.lines.at(-1), out.all).toBe('RETIRED_ENV_DONE');
      expect(out.lines[0]).toBe('runner-rX.env: 1 retired line(s) taken out now, 0 left, the two contract hash lines kept; runner-rOLD.env: as SB1 copied it');
      expect(keysOf(readFileSync(s.file, 'utf8'))).toEqual(NEW_KEYS);
    });
    // The line already gone (a later upload): done, nothing changed, no copy.
    const clean = fileOf(NEW_KEYS);
    withServer(clean, s => {
      const out = run(s, 'RETIRED_ENV');
      expect([out.status, out.lines.at(-1)]).toEqual([0, 'RETIRED_ENV_DONE']);
      expect(out.lines[0]).toBe('runner-rX.env: no retired line in it, nothing to take out (nothing changed)');
      expect(readFileSync(s.file, 'utf8')).toBe(clean);
      expect(readdirSync(join(s.dir, 'S'))).toEqual(['runner-rOLD.env.before']);
    });
  });

  it('RETIRED_ENV stops, changing nothing, in every state it must not touch', () => {
    const twice = OLD_TEXT + 'COMPOSER_TOKEN_CEILING=made-up-2\n';
    const noHash = fileOf(OLD_KEYS.filter(key => key !== 'CONFORMANCE_CONTRACT_HASH'));
    const hashTwice = OLD_TEXT + 'COMPOSER_CONTRACT_HASH=made-up-3\n';
    const cases: ReadonlyArray<readonly [string, string | undefined, (s: Server) => void, Readonly<{ LABEL?: string; OLABEL?: string }>, string]> = [
      ['the file does not exist', undefined, s => rmSync(s.file), {}, 'RETIRED_ENV_NOT_DONE: runner-rX.env does not exist, or is a link (DR1, or SB5, first; nothing changed)'],
      ['LABEL names the old release', undefined, () => {}, { LABEL: 'rOLD' }, 'RETIRED_ENV_NOT_DONE: LABEL names the old release (the names file is wrong; nothing changed): ask'],
      ['a retired key twice', twice, () => {}, {}, 'RETIRED_ENV_NOT_DONE: COMPOSER_TOKEN_CEILING is in runner-rX.env 2 times (nothing changed): ask'],
      ['a contract hash key twice', hashTwice, () => {}, {}, 'RETIRED_ENV_NOT_DONE: COMPOSER_CONTRACT_HASH is in runner-rX.env 2 times (nothing changed): ask'],
      ['a contract hash key missing', noHash, () => {}, {}, 'RETIRED_ENV_NOT_DONE: CONFORMANCE_CONTRACT_HASH is not in runner-rX.env (it stays, and the new runner requires it; nothing changed): ask'],
      ['the old file moved since SB1', undefined, s => writeFileSync(s.old, `${OLD_TEXT}PRIVATE_COPY_OFFERED=false\n`), {}, 'RETIRED_ENV_NOT_DONE: runner-rOLD.env is not SB1\'s copy, or the copy is missing (the way back starts the old release from it; nothing changed): ask'],
      ['SB1\'s copy missing', undefined, s => rmSync(s.copy), {}, 'RETIRED_ENV_NOT_DONE: runner-rOLD.env is not SB1\'s copy, or the copy is missing (the way back starts the old release from it; nothing changed): ask'],
      ['the new runner tries to start', undefined, s => writeFileSync(join(s.dir, 'runner-state'), 'activating'), {}, 'RETIRED_ENV_NOT_DONE: the new runner runs or still tries to start (on the drained path: DR6AGAIN first, then RETIRED_ENV again; nothing changed)'],
      ['the names file set no LABEL', undefined, () => {}, { LABEL: '' }, 'RETIRED_ENV_NOT_DONE: the names file did not set LABEL, OLABEL, E and S (nothing changed): ask']
    ];
    for (const [state, text, change, names, last] of cases) {
      withServer(text, s => {
        change(s);
        const before = existsSync(s.file) ? readFileSync(s.file, 'utf8') : null, old = readFileSync(s.old, 'utf8');
        const out = run(s, 'RETIRED_ENV', names);
        expect([out.status, out.lines.at(-1)], `${state}: ${out.all}`).toEqual([1, last]);
        expect(existsSync(s.file) ? readFileSync(s.file, 'utf8') : null, state).toBe(before);
        expect(readFileSync(s.old, 'utf8'), state).toBe(old);
        expect(readdirSync(join(s.dir, 'S')).filter(name => name.includes('before-retired')), state).toEqual([]);
        noValue(out);
      });
    }
    // A file grep reads as binary: the draft is not the file less six lines, so the file stays as it was.
    const binary = `${OLD_TEXT}JUDGE_NOTE=a\u0000b\n`;
    withServer(binary, s => {
      const out = run(s, 'RETIRED_ENV');
      expect(out.status, out.all).toBe(1);
      expect(out.lines.at(-1)).toMatch(/^RETIRED_ENV_NOT_DONE: (another line of runner-rX\.env would change|the draft still holds a retired line|the draft is not the file without its retired lines|the draft could not be written) \(.*runner-rX\.env\.retired is only a draft; the file did not change\): ask$/u);
      expect(readFileSync(s.file, 'utf8')).toBe(binary);
    });
  });

  it('RETIRED_ENV stops, the file as it was, when a write fails or is cut short: the copy, the draft, or the move', () => {
    const which = (tool: string) => spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
    /** A stand-in for one command, first on PATH: `when` picks the call it spoils, `body` is what it does then; any other call goes to the real command. */
    const standIn = (s: Server, tool: string, when: string, body: string) => {
      const bin = join(s.dir, 'bin');
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, tool), `#!/bin/bash\nREAL='${which(tool)}'\nif ${when}; then ${body}; fi\nexec "$REAL" "$@"\n`, { mode: 0o755 });
      return bin;
    };
    // grep -v writes the draft 9 bytes short (inside its last line), then exits 2 as on a full disk, or 0 as a silent short write.
    const shortGrep = (exit: number) => `out=$("$REAL" "$@"; printf x); out=\${out%x}; printf '%s' "\${out%?????????}"; exit ${exit}`;
    const cases: ReadonlyArray<readonly [string, string, string, string, RegExp]> = [
      ['the draft cut short, grep exits 2', 'grep', '[ "$1" = -vE ]', shortGrep(2), /^RETIRED_ENV_NOT_DONE: the draft could not be written \(.*runner-rX\.env\.retired is only a draft; the file did not change\): ask$/u],
      ['the draft cut short, grep exits 0', 'grep', '[ "$1" = -vE ]', shortGrep(0), /^RETIRED_ENV_NOT_DONE: the draft is not the file without its retired lines \(.*runner-rX\.env\.retired is only a draft; the file did not change\): ask$/u],
      ['the copy fails', 'cp', '[ "\${3%.before-retired}" != "$3" ]', 'exit 1', /^RETIRED_ENV_NOT_DONE: the copy .*runner-rX\.env\.before-retired could not be made \(the file did not change\): ask$/u],
      ['the draft cannot be made', 'cp', '[ "\${3%.retired}" != "$3" ] && [ "\${3%.before-retired}" = "$3" ]', 'exit 1', /^RETIRED_ENV_NOT_DONE: the draft .*runner-rX\.env\.retired could not be made \(the file did not change\): ask$/u],
      ['the move fails', 'mv', 'true', 'exit 1', /^RETIRED_ENV_NOT_DONE: the draft could not take the file's place \(runner-rX\.env is as before; the draft is .*runner-rX\.env\.retired\): ask$/u]
    ];
    for (const [state, tool, when, body, last] of cases) {
      withServer(undefined, s => {
        const out = run(s, 'RETIRED_ENV', {}, standIn(s, tool, when, body));
        expect([out.status, out.lines.at(-1)], `${state}: ${out.all}`).toEqual([1, expect.stringMatching(last)]);
        expect(out.lines, state).not.toContain('RETIRED_ENV_DONE');
        expect(readFileSync(s.file, 'utf8'), state).toBe(OLD_TEXT);
        expect(readFileSync(s.old, 'utf8'), state).toBe(OLD_TEXT);
        // On a healthy disk the same server then finishes.
        expect(run(s, 'RETIRED_ENV').lines.at(-1), state).toBe('RETIRED_ENV_DONE');
        expect(keysOf(readFileSync(s.file, 'utf8')), state).toEqual(NEW_KEYS);
      });
    }
  });

  it('REMOVALSCHECK, with the real key list of this code: done on the file RETIRED_ENV leaves, and on the live site as read; never a value', () => {
    withServer(undefined, s => {
      // Before RETIRED_ENV: the six lines are named (names only), and the yes waits.
      const early = run(s, 'REMOVALSCHECK');
      expect(early.status, early.all).toBe(1);
      expect(early.lines[0]).toBe(`runner-rX.env: ${OLD_KEYS.length} keys; keys this release does not know: ${OLD_KEYS.filter(key => RETIRED.includes(key)).join(' ')}; keys it requires that are missing: none; keys named twice: none; lines not of the form KEY=value: 0`);
      expect(early.lines).toContain(`BAD (retired-lines): runner-rX.env still holds retired lines (${OLD_KEYS.filter(key => RETIRED.includes(key)).join(' ')}): run RETIRED_ENV, then REMOVALSCHECK again`);
      expect(early.lines.at(-1)).toBe('REMOVALSCHECK_NOT_DONE: retired-lines (the BAD lines above say what to do); this check changed nothing: no yes');
      noValue(early);
      expect(readFileSync(s.file, 'utf8')).toBe(OLD_TEXT);
      expect(run(s, 'RETIRED_ENV').lines.at(-1)).toBe('RETIRED_ENV_DONE');
      const done = run(s, 'REMOVALSCHECK');
      expect([done.status, done.lines], done.all).toEqual([0, [
        `runner-rX.env: ${NEW_KEYS.length} keys; keys this release does not know: none; keys it requires that are missing: none; keys named twice: none; lines not of the form KEY=value: 0`,
        'settings version new debates use: 48; its engine row: in force; its length row: there',
        'debates of the older grading (no engine member in their receipt): 6; waiting or running: 0; failed: 4 and done: 2 (for the record only)',
        'REMOVALSCHECK_DONE']]);
      noValue(done);
      // The query names the version read by activev, and nothing of the file.
      expect(readFileSync(join(s.dir, 'psql-query'), 'utf8')).toContain('WHERE register_version = 48 AND row_key = \'engineVersionPolicy\'');
      // More failed debates of the older grading decide nothing.
      writeFileSync(join(s.dir, 'psql'), ['START TRANSACTION', 'engine 1 true', 'length 1', 'older 7 0 5 2', 'COMMIT'].join('\n'));
      expect(run(s, 'REMOVALSCHECK').lines.at(-1)).toBe('REMOVALSCHECK_DONE');
    });
  });

  it('REMOVALSCHECK stops on a key the launcher would refuse, a required key missing, a key twice or a line it cannot read, naming keys only', () => {
    const clean = NEW_KEYS;
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ['a leftover unknown key', fileOf([...clean, 'BEDROCK_LEFTOVER']), 'BAD (env-keys): runner-rX.env names keys this release does not know (BEDROCK_LEFTOVER): its launcher would refuse the start: ask'],
      ['a required key missing', fileOf(clean.filter(key => key !== 'JUDGE_DEADLINE_MS')), 'BAD (env-keys): runner-rX.env lacks keys this release requires (JUDGE_DEADLINE_MS): ask'],
      ['a contract hash key missing', fileOf(clean.filter(key => key !== 'COMPOSER_CONTRACT_HASH')), 'BAD (env-keys): runner-rX.env lacks keys this release requires (COMPOSER_CONTRACT_HASH): ask'],
      ['a key twice', `${fileOf(clean)}MAX_RECOMPOSE=made-up-4\n`, 'BAD (env-keys): runner-rX.env names a key twice, or holds a line not of the form KEY=value: ask'],
      ['a line it cannot read', `${fileOf(clean)}# a note\n`, 'BAD (env-keys): runner-rX.env names a key twice, or holds a line not of the form KEY=value: ask'],
      ['an empty value', `${fileOf(clean)}VLLM_MODEL=\n`, 'BAD (env-keys): runner-rX.env names a key twice, or holds a line not of the form KEY=value: ask']
    ];
    for (const [state, text, bad] of cases) {
      withServer(text, s => {
        const out = run(s, 'REMOVALSCHECK');
        expect(out.status, `${state}: ${out.all}`).toBe(1);
        expect(out.lines, state).toContain(bad);
        expect(out.lines.at(-1), state).toBe('REMOVALSCHECK_NOT_DONE: env-keys (the BAD lines above say what to do); this check changed nothing: no yes');
        expect(readFileSync(s.file, 'utf8'), state).toBe(text);
        noValue(out);
      });
    }
    withServer(`${fileOf(clean)}MAX_RECOMPOSE=made-up-4\n`, s => expect(run(s, 'REMOVALSCHECK').lines[0]).toContain('keys named twice: MAX_RECOMPOSE; lines not of the form KEY=value: 0'));
    withServer(`${fileOf(clean)}# a note\n`, s => expect(run(s, 'REMOVALSCHECK').lines[0]).toContain('keys named twice: none; lines not of the form KEY=value: 1'));
  });

  it('REMOVALSCHECK\'s engine part: no engine row in force, no length row, an open debate of the older grading, or anything unread ends NOT_DONE', () => {
    const clean = fileOf(NEW_KEYS);
    const answers: ReadonlyArray<readonly [string, readonly string[], string, string]> = [
      ['the engine row switched off', ['engine 1 false', 'length 1', 'older 6 0 4 2'], 'settings version new debates use: 48; its engine row: switched off (enabled false); its length row: there', 'BAD (engine): version 48 has no engine row in force: ask'],
      ['no engine row', ['engine 0 unset', 'length 1', 'older 6 0 4 2'], 'settings version new debates use: 48; its engine row: MISSING; its length row: there', 'BAD (engine): version 48 has no engine row in force: ask'],
      ['an engine row with another enabled value', ['engine 1 maybe', 'length 1', 'older 6 0 4 2'], 'settings version new debates use: 48; its engine row: NOT in force; its length row: there', 'BAD (engine): version 48 has no engine row in force: ask'],
      ['no length row', ['engine 1 unset', 'length 0', 'older 6 0 4 2'], 'settings version new debates use: 48; its engine row: in force; its length row: MISSING', 'BAD (engine): version 48 has no length row: ask'],
      ['an open debate of the older grading', ['engine 1 unset', 'length 1', 'older 6 1 4 1'], 'debates of the older grading (no engine member in their receipt): 6; waiting or running: 1; failed: 4 and done: 1 (for the record only)', 'BAD (older-debates): 1 debate(s) of the older grading wait or run: ask']
    ];
    for (const [state, rows, line, bad] of answers) {
      withServer(clean, s => {
        writeFileSync(join(s.dir, 'psql'), ['START TRANSACTION', ...rows, 'COMMIT'].join('\n'));
        const out = run(s, 'REMOVALSCHECK');
        expect(out.status, `${state}: ${out.all}`).toBe(1);
        expect(out.lines, state).toContain(line);
        expect(out.lines, state).toContain(bad);
        expect(out.lines.at(-1), state).toMatch(/^REMOVALSCHECK_NOT_DONE: (engine|older-debates) \(the BAD lines above say what to do\); this check changed nothing: no yes$/u);
      });
    }
    const unread: ReadonlyArray<readonly [string, (s: Server) => void, string]> = [
      ['a psql error', s => writeFileSync(join(s.dir, 'psql-fails'), ''), 'REMOVALSCHECK_NOT_DONE: the register or the debates could not be read (above): ask'],
      ['0 rows (the command tags only)', s => writeFileSync(join(s.dir, 'psql'), 'START TRANSACTION\nCOMMIT'), 'REMOVALSCHECK_NOT_DONE: the answer is not the three lines this check reads (above): ask'],
      ['a line twice', s => writeFileSync(join(s.dir, 'psql'), ['START TRANSACTION', 'engine 1 unset', 'engine 1 unset', 'length 1', 'older 6 0 4 2', 'COMMIT'].join('\n')), 'REMOVALSCHECK_NOT_DONE: the answer is not the three lines this check reads (above): ask'],
      ['a count that is not a number', s => writeFileSync(join(s.dir, 'psql'), ['START TRANSACTION', 'engine 1 unset', 'length 1', 'older 6 x 4 2', 'COMMIT'].join('\n')), 'REMOVALSCHECK_NOT_DONE: the answer is not the three lines this check reads (above): ask'],
      ['the active version unread', s => writeFileSync(join(s.dir, 'active'), ''), 'REMOVALSCHECK_NOT_DONE: the settings version new debates use is unread (settings-version.mjs status): ask'],
      ['the active version not a number', s => writeFileSync(join(s.dir, 'active'), '48; SELECT 1'), 'REMOVALSCHECK_NOT_DONE: the settings version new debates use is unread (settings-version.mjs status): ask'],
      ['the runner file missing', s => rmSync(s.file), 'REMOVALSCHECK_NOT_DONE: runner-rX.env does not exist, or is a link (DR1, or SB5, first)'],
      ['the runner folder not staged', s => { rmSync(join(s.dir, 'crun', 'dialectical-engine')); mkdirSync(join(s.dir, 'crun', 'dialectical-engine')); }, `REMOVALSCHECK_NOT_DONE: the new runner's folder ${'<dir>'}/crun is not staged: ask`],
      ['the runner\'s code does not load', s => {
        const engine = join(s.dir, 'crun', 'dialectical-engine');
        rmSync(engine); mkdirSync(join(engine, 'packages', 'register', 'src'), { recursive: true }); mkdirSync(join(engine, 'node_modules', 'tsx', 'dist'), { recursive: true });
        writeFileSync(join(engine, 'packages', 'register', 'src', 'runtime-environment.ts'), 'throw new Error("MADE_UP_LOAD_FAILURE");\n');
        writeFileSync(join(engine, 'node_modules', 'tsx', 'dist', 'loader.mjs'), '');
      }, 'REMOVALSCHECK_NOT_DONE: the new runner\'s code did not read its key list (above): ask']
    ];
    for (const [state, change, last] of unread) {
      withServer(clean, s => {
        change(s);
        const out = run(s, 'REMOVALSCHECK');
        expect([out.status, out.lines.at(-1)], `${state}: ${out.all}`).toEqual([1, last.replace('<dir>', s.dir)]);
      });
    }
    withServer(clean, s => expect(run(s, 'REMOVALSCHECK', { LABEL: 'rOLD' }).lines.at(-1)).toBe('REMOVALSCHECK_NOT_DONE: LABEL names the old release (the names file is wrong): ask'));
  });

  it('every place in both guides that lists the steps after DR1 or what the yes needs names RETIRED_ENV and REMOVALSCHECK', () => {
    const flatGuide = guide.replace(/\s+/g, ' '), flatSite = site.replace(/\s+/g, ' ');
    for (const text of ['Give the yes only after `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`.',
      'then BEDROCK_ENV, RETIRED_ENV, OPENAI_ENV (on the upload that brings the OpenAI gate), SB5d (when NETOPIA\'s logo id is first set or changes)',
      'PRECHECK (below), GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK and LINELOOK',
      'It comes after `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`, and says so.',
      'then BEDROCK_ENV, RETIRED_ENV, OPENAI_ENV on the upload that brings the OpenAI gate, and SB5d when this upload needs it, then PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK and LINELOOK',
      'It only reads, and it runs right before GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK and LINELOOK',
      'again: DR1, then FENCEDIR, SB5c, H11 step 2, BEDROCK_ENV, RETIRED_ENV, OPENAI_ENV and SB5d as this upload needs them.',
      'DR2 is given again, fresh, after `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`.'])
      expect(flatGuide, text).toContain(text);
    expect(drained).toContain('echo "then: PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK, LINELOOK, a new yes, DR2"');
    expect(drained).toContain('ENVAGAIN=\'\'                                               # yes: the three new env files are made again too (DR1, FENCEDIR, SB5c, H11 step 2, BEDROCK_ENV, RETIRED_ENV, OPENAI_ENV, SB5d); else empty');
    for (const text of ['right before DR2, and only after `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`.',
      '- `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`;',
      '| PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK, LINELOOK, a new yes, DR2 |',
      'and PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK and LINELOOK, which read the new files',
      'BEDROCK_ENV after DR1 and the proof and fence steps, then RETIRED_ENV, and GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK and LINELOOK before your yes)'])
      expect(flatSite, text).toContain(text);
    // Every order of the steps after DR1 that names BEDROCK_ENV with FENCEDIR or SB5d names RETIRED_ENV too.
    let orders = 0;
    for (const [name, text] of [['release guide', guide], ['MAIN-SITE.md', site]] as const) {
      for (const part of text.replace(/\s+/g, ' ').split(/[.;](?=\s|$)/u)) {
        if (!/\bBEDROCK_ENV\b/u.test(part) || !/\b(FENCEDIR|SB5d)\b/u.test(part)) continue;
        orders += 1;
        expect(part, `${name}: ${part}`).toMatch(/\bRETIRED_ENV\b/u);
      }
    }
    expect(orders).toBeGreaterThanOrEqual(5);
    // OPENAI_ENV comes right after RETIRED_ENV everywhere: no text puts it right after BEDROCK_ENV, and a sentence that
    // names both names RETIRED_ENV first, or says OPENAI_ENV comes after it.
    for (const [name, text] of [['release guide', guide], ['MAIN-SITE.md', site], ['README-openai.md', read('deploy/preview-gate/v3/README-openai.md')]] as const) {
      const flat = text.replace(/\s+/g, ' ');
      expect(flat, name).not.toMatch(/OPENAI_ENV\)?,? right after BEDROCK_ENV/u);
      for (const part of flat.split(/[.;](?=\s|$)/u)) {
        if (!/\bOPENAI_ENV\b/u.test(part) || !/\bRETIRED_ENV\b/u.test(part)) continue;
        const after = /\bOPENAI_ENV\b[^.;]*\bafter (BEDROCK_ENV and )?RETIRED_ENV\b/u.test(part);
        expect(after || part.indexOf('RETIRED_ENV') < part.indexOf('OPENAI_ENV'), `${name}: ${part}`).toBe(true);
      }
    }
    // The owner's steps, in order: 11 BEDROCK_ENV, 11a RETIRED_ENV, 12 SB5d; 16 GATELIVE, 16a AMAZONROWS, 16b REMOVALSCHECK, 17 the yes.
    const order = ['**11. BEDROCK_ENV**', '**11a. RETIRED_ENV**', '**11b. OPENAI_ENV**', '**12. SB5d', '**16. GATELIVE**', '**16a. AMAZONROWS**', '**16b. REMOVALSCHECK**', '**16c. LINELOOK**', '**17. Your yes before DR2.**'].map(mark => site.indexOf(mark));
    expect(order.every(at => at > 0), String(order)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The repair of a skipped RETIRED_ENV, in the owner's stage table, the repair map and the named codes, and in the release guide.
    expect(site).toContain('| a bare `PREVIEW_RUNNER_STARTUP_REFUSED`, on the upload that removes the retired steps\' settings | first the six retired lines (`COMPOSER_*`, `CONFORMANCE_*`) still in the new runner file: RETIRED_ENV did not run | DR6AGAIN, then RETIRED_ENV, then REMOVALSCHECK (it must end `REMOVALSCHECK_DONE`), then DR6; when RETIRED_ENV says `no retired line in it`, or REMOVALSCHECK names anything else: ask |');
    expect(site.indexOf('| a bare `PREVIEW_RUNNER_STARTUP_REFUSED`, on the upload that removes')).toBeLessThan(site.indexOf('| a bare `PREVIEW_API_STARTUP_REFUSED` with no stage line'));
    expect(site).toContain('| DR6, a service did not start | the three journals and the stage table (step 23) | DR6AGAIN first, then LATELINES, FENCEDIR, or RETIRED_ENV and REMOVALSCHECK, as the stage table says (or none) | DR6 |');
    const named10 = site.split('\n').find(line => line.startsWith('| bare `PREVIEW_RUNNER_STARTUP_REFUSED` |'))!;
    expect(named10).toContain('RETIRED_ENV did not run | in an upload: the stage table of part 2 (DR6): DR6AGAIN, then RETIRED_ENV, then REMOVALSCHECK (it must end `REMOVALSCHECK_DONE`), then DR6;');
    // After a refused DR6, DR6AGAIN's own last line, its prose, the order table and "When DR6 stops" name the third fix too.
    expect(scriptOf('DR6AGAIN').lines).toContain('echo "now fix the cause (LATELINES, FENCEDIR, or RETIRED_ENV then REMOVALSCHECK, as the stage table names them), then run DR6 again (the old release stays CURRENT; the site stays down)"');
    for (const text of ['Then the cause is fixed (LATELINES, FENCEDIR, or RETIRED_ENV and REMOVALSCHECK when MAIN-SITE.md\'s stage table names them), then DR6 runs again.',
      '(LATELINES for a missing proof or fence line; FENCEDIR for the fence folder; RETIRED_ENV, then REMOVALSCHECK, for the retired steps\' lines in the new runner file), then DR6 again.'])
      expect(flatGuide, text).toContain(text);
    // SB3 and the watch line: what to compare with on any upload, the 2 November rows kept as that upload's.
    for (const text of ['Set `STARTSTEP=\'yes\'` at the top of SB3 only on the upload that switches the step before Start on (your choice; SHAPEON ran for it in the preparation); otherwise leave it empty.',
      'The watch line must name exactly the rows SB3\'s `watched row …` lines named, and each must change only as the release guide\'s "The watched rows, in words" says for the upload from the running release, or as your own choices make it (`STARTSTEP`, `NEWNUM`, `LIMITS`). When neither names a watched row, the watch line is `WATCH_LIST_ABSENT`.',
      'On the upload that switched the step before Start on (from the release of 2 November), it was `STOP: admissionPolicy billingPolicy debateShapePolicy`'])
      expect(flatSite, text).toContain(text);
    expect(flatSite).not.toContain('On this upload the watch line must be');
    // The step before Start is a choice of one upload: the opening, SHAPEON, POTS, STEPCHECK, the test debate and STEPPROOF say so.
    for (const text of ['**The step before Start: only on the upload that switches it on (your choice).** SHAPEON in the preparation (1.8, step 8) tells you where it stands',
      'On any other upload leave `STARTSTEP` empty, move SHAPEON\'s `shape-on.json` aside if it ran, and read this paragraph, POTS\'s four calls and step 26\'s card as not this upload\'s. On that upload: from DR6 on,',
      'Step 6 says what the watch line must show.',
      'Only when the upload switches the step before Start on (your choice); it reads the live settings version\'s debate-shape row',
      'On another upload, skip it (`carries startStep already` is then no stop).',
      'Only on the upload that switches the step before Start on, with SHAPEON; on another upload, skip it.',
      'When the step is off and you did not switch it on in this upload, skip STEPCHECK and STEPPROOF (step 28); step 26\'s debate still serves SB13b, without the card.',
      'When the step is on, the card **What we\'ll look into** (Ce vom cerceta) must appear',
      '**28. STEPPROOF** (same section as STEPCHECK), only when the step is on (step 24 says when to skip it)',
      'with `GATE_ROWS_N1` and `LIFECYCLE_FILES` as the only names (without piece 1, only `LIFECYCLE_FILES`; then `GRR` stays empty).'])
      expect(flatSite, text).toContain(text);
    for (const gone of ['**The step before Start is switched on in this upload.**', 'This release\'s own code moves two more watched rows', 'in this upload the Terms 1.0 and the Privacy Policy 1.0'])
      expect(flatSite, gone).not.toContain(gone);
    expect(flatGuide).toContain('Those three, changed in exactly that way, were expected on that upload (from the release of 2 November).');
    expect(flatGuide).toContain('Another change in the same upload that moves a watched row names it here, with how it changes.');
    // What the env part counts is said as narrowly as it reads.
    expect(flatGuide).toContain('how many lines are not of the form `KEY=value` (a comment, a line with no key, an empty value). The launcher also refuses a few values this check does not read');
    // The runner's own guide no longer keeps nine bounds, and no file under deploy/ names a retired line but the guides that take it out.
    const runnerGuide = read('deploy/preview-auth-dev/v1/README.md');
    expect(runnerGuide).not.toContain('the nine `JUDGE_*`/`COMPOSER_*`/`CONFORMANCE_*` bounds');
    expect(runnerGuide).toContain('the three `JUDGE_*` bounds (`JUDGE_MAX_ATTEMPTS`, `JUDGE_TOKEN_CEILING`, `JUDGE_DEADLINE_MS`;');
    expect(read('deploy/vps/env/runner.env.example')).not.toMatch(/^(COMPOSER|CONFORMANCE)_(MAX_ATTEMPTS|TOKEN_CEILING|DEADLINE_MS)=/mu);
  });

  it('the expected changed rows of the upload from r48 name the organ bounds row, in words, as this code builds it', async () => {
    const flat = guide.replace(/\s+/g, ' ');
    expect(flat).toContain('changed `acceptanceOrganCostBounds` (the retired steps\' two entries, `COMPOSER` and `CONFORMANCE`, leave; the judge\'s entry, `JUDGE`, stays with the same numbers), `configuredProviderSet` and `providerFamilyMap` (Amazon\'s Luna leaves both, and OpenAI\'s Luna, `preview:gpt-6-luna-openai`, comes into both), `engineContractHash` and `serveContractHash` (new seals); added none.');
    expect(flat).toContain('With LINEUPOPENAI\'s file in `LINEUP`, which that upload needs, `previewLineUpPolicy` changes too');
    expect(flat).toContain('None of these is on A9\'s watch list, so with `NEWNUM`, `LIMITS` and `STARTSTEP` empty the watch line is `WATCH_LIST_ABSENT`.');
    // None of the seven rows is on A9's watch list, and the owner's steps 5 and 6 name the same rows and the same watch line.
    // Release guide round (E3): A9's line now first defines which debate shape change is the result policy alone.
    const watch = JSON.parse(/jq -r '(\[[^\]]*\]) as \$w \| (?:\[\.delta|def resultonly: )/u.exec(guide)![1]!) as string[];
    const rows = ['acceptanceOrganCostBounds', 'configuredProviderSet', 'engineContractHash', 'nodeRuntimeVersion', 'previewLineUpPolicy', 'providerFamilyMap', 'serveContractHash'];
    expect(watch).toContain('debateShapePolicy');
    for (const row of rows) expect(watch, row).not.toContain(row);
    const flatSite = read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ');
    expect(flatSite).toContain(`\`changedKeys\` is ${rows.slice(0, -1).map(row => `\`${row}\``).join(', ')} and \`${rows.at(-1)}\`, \`addedKeys\` is empty`);
    expect(flatSite).toContain('On the upload that brings the OpenAI gate, none of its changed rows (step 5) is on the watch list, so with `NEWNUM` and `LIMITS` empty the watch line is `WATCH_LIST_ABSENT`.');
    expect(flat).toContain('SB3\'s `changedKeys` and `addedKeys` must be the same rows, plus `nodeRuntimeVersion` among the changed ones (its source reference only)');
    // The row this code publishes holds the judge's entry alone.
    const { DEVELOPMENT_ORGAN_COST_BOUNDS } = await import('../../apps/runner/src/dev-deployment-register.js');
    expect(Object.keys(DEVELOPMENT_ORGAN_COST_BOUNDS.organs)).toEqual(['JUDGE']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The drained path's checks before the yes, its repair blocks and its ways back: each block's guards come before what it
// changes, a repair never moves what a later step compares, and the pieces that decide are run by bash on made-up files.
describe('the drained path: PRECHECK before the yes, a repair block for each stop, and the ways back', () => {
  const bash = (script: string[]) => { const out = spawnSync('bash', ['-c', script.join('\n')], { encoding: 'utf8' }); return `${out.stdout}`.trim(); };
  const at = (lines: readonly string[], needle: string) => { const found = lines.findIndex(line => line.includes(needle)); expect(found, needle).toBeGreaterThan(-1); return found; };
  const READ_ONLY_WRITES = /(^|[\s;&|(])(cp|mv|install|chown|chmod|tee|put|nat|rel|pre)\s|systemctl (start|stop|restart|reset-failed|daemon-reload)/;

  it('the order before the yes, and how the downtime steps run, are written down', () => {
    const flat = drained.replace(/\s+/g, ' ');
    for (const text of ['FENCEDIR (H11 step 1: the fence folder and its drop-in), SB5c (the proof copies and lines), H11 step 2 (the fence line)',
      'PRECHECK (below), GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK and LINELOOK', 'run as MAIN-SITE.md\'s detached run ("How to run a server step")',
      'Never paste a downtime step a second time without reading its log first.', 'It comes after `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`',
      'then PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK and LINELOOK ("The order before the yes", above)',
      'DR2 is given again, fresh, after `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`'])
      expect(flat, text).toContain(text);
    expect(drained).toContain('echo "then: PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK, LINELOOK, a new yes, DR2"');
    // Every place in either guide that lists the checks before the yes names AMAZONROWS, REMOVALSCHECK and LINELOOK too, whether
    // it writes them as `_DONE` lines or as bare names: a sentence (up to a full stop or a semicolon) that names two of
    // PRECHECK, GATEREADY, GATELIVE and AMAZONROWS, or AMAZONROWS_DONE, is such a list. The few sentences that only
    // compare two checks, or tell what one of them reads, are named here one by one.
    const NOT_LISTS = Object.freeze([
      '**Right after GATEREADY: GATELIVE.** GATEREADY reads files and each gate\'s state on disk',
      'The steps every upload keeps (LUNAROW, GATES4, BEDROCK_ENV, GATEREADY, GATELIVE) carry the NanoGPT gate as one of the gates',
      'GATES4, GATEREADY and GATELIVE read the other gates',
      // Which checks leave out a gate with a switch of its own (its boot drop-in out): no list of the checks before the yes.
      'GATES4, GATEREADY and GATELIVE then print `<gate>: skipped by its own switch',
      'the release check, a settings activation and the switch leave the OpenAI gate out',
      'GATES4, GATEREADY, GATELIVE and `gatesok` (PWOFF1, OPENCHECK) too',
      'the tools skip the NanoGPT gate (its boot drop-in is out',
      'GATELIVE** (the release guide\'s Amazon section, right after GATEREADY)',
      'AMAZONROWS** (the release guide\'s Amazon section, right after GATELIVE'
    ]);
    const CHECKS = ['PRECHECK', 'GATEREADY', 'GATELIVE', 'AMAZONROWS'];
    let lists = 0;
    for (const [name, text] of [['release guide', guide], ['MAIN-SITE.md', read('deploy/preview-auth-dev/v1/MAIN-SITE.md')]] as const) {
      for (const part of text.replace(/\s+/g, ' ').split(/[.;](?=\s|$)/u)) {
        const named = CHECKS.filter(check => new RegExp(`\\b${check}(_DONE)?\\b`, 'u').test(part));
        if (part.includes('`AMAZONROWS_DONE`') && /\byes\b|`GATELIVE_DONE`/u.test(part)) expect(part, `${name}: ${part}`).toContain('`REMOVALSCHECK_DONE`');
        // A yes given "after" one check's _DONE line, even one named alone, names the last three the yes needs.
        if (/\byes\b/u.test(part) && /\bafter\b/u.test(part) && /\b(PRECHECK|GATEREADY|GATELIVE|AMAZONROWS|REMOVALSCHECK)_DONE\b/u.test(part) && !/_NOT_DONE/u.test(part)) {
          expect(part, `${name}: ${part}`).toMatch(/\bAMAZONROWS_DONE\b/u);
          expect(part, `${name}: ${part}`).toMatch(/\bREMOVALSCHECK_DONE\b/u);
          expect(part, `${name}: ${part}`).toMatch(/\bLINELOOK_DONE\b/u);
        }
        if (named.length < 2 || /_NOT_DONE/u.test(part) || NOT_LISTS.some(text => part.includes(text))) continue;
        lists += 1;
        expect(part, `${name}: ${part}`).toMatch(/AMAZONROWS/u);
        expect(part, `${name}: ${part}`).toMatch(/REMOVALSCHECK/u);
        expect(part, `${name}: ${part}`).toMatch(/LINELOOK/u);
      }
    }
    expect(lists).toBeGreaterThanOrEqual(15);
    const site = read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ');
    for (const text of ['right before DR2, and only after `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`', '- `PRECHECK_DONE`, `GATEREADY_DONE`, `GATELIVE_DONE`, `AMAZONROWS_DONE`, `REMOVALSCHECK_DONE` and `LINELOOK_DONE`;',
      '| PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK, LINELOOK, a new yes, DR2 |'])
      expect(site, text).toContain(text);
    // The order table names the repair of each downtime step.
    const rows = drained.split('\n').filter(line => /^\| (DR[2-6]|SWAP) \|/.test(line)).map(line => line.split('|')[5]!.trim());
    expect(rows).toEqual(['–', 'DBBACK', 'DR4AGAIN (only the cases DR4 names)', 'SWAP again', 'DR5RESUME', 'DR6AGAIN first, then LATELINES, FENCEDIR, or RETIRED_ENV and REMOVALSCHECK, as MAIN-SITE.md\'s stage table names them, then DR6; after the switch wrote: WB4 with `drained`, then DR6TAIL']);
    // The long staging steps run as the detached run too: a background job ends with the ssh window.
    expect(guide.replace(/\s+/g, ' ')).toContain('Long steps (A3, A4, A6, A7) run as MAIN-SITE.md\'s detached run ("How to run a server step"), like every downtime step');
    expect(guide).not.toContain('nohup bash "$S/jobs/');
  });

  it('PRECHECK only reads, and asks for each thing DR2 to DR6 and the way back need', () => {
    const lines = scriptOf('PRECHECK').lines;
    for (const line of lines.filter(code)) {
      expect(line, line).not.toMatch(READ_ONLY_WRITES);
      expect(line.replace(/2?>\s*\/dev\/null/g, ''), line).not.toMatch(/[^<2&-]>{1,2}\s*["$\/\w]/);
    }
    const text = lines.join('\n');
    for (const needle of ["grep -qxF \"UI_API_PROOF_PATH=$PRF/api/proof.secret\" \"$A\"", "grep -qxF \"DIALECTICAL_UI_API_PROOF_PATH=$PRF/ui.secret\" \"$U\"",
      "grep -qxF \"RESTORE_FENCE_PATH=$FENCE\" \"$A\"", 'echo "OVERLAP $K"', "grep -c '^PUBLICATION_ENABLED=true$' \"$A\"",
      "to_regprocedure('core.claim_run_key_provision_cleanup(integer)')", "to_regprocedure('identity.authenticate_session_t9(text,text,timestamptz,timestamptz)')",
      "to_regnamespace('erasure_reconcile') IS NULL", 'rolconnlimit <> -1', "state LIKE 'idle in transaction%'", "LC_ALL=C TZ=Europe/Bucharest date +'%-d %B %Y'",
      'pg_tablespace', 'findmnt -n', '[ ! -e "$S/pg18-cold.sha256" ]', 'sha256sum -c --quiet "$S/plan-proposal.sha256"']) expect(text, needle).toContain(needle);
    // DR5's own marks test, word for word, so a stop comes before the yes.
    expect(text).toContain(scriptOf('DR5').lines.find(line => line.startsWith("if grep -q '^PAYMENT_MARKS_AVAILABLE='"))!.split(' || { echo ')[0]!);
    // The day line reads the texts' own form.
    expect(read('apps/ui/legal/en/terms-of-service.md')).toMatch(/\*\*Version [0-9.]+ · Effective [0-9]{1,2} [A-Z][a-z]+ 20[0-9]{2} · /);
    // The key places: a store at or above the fence folder, or a key file directly in a folder above it, is named; one beside it is not.
    const key = lines.filter(line => line.startsWith('for K in ') && line.includes('OVERLAP'));
    expect(key).toHaveLength(2);
    const dir = mkdtempSync(join(tmpdir(), 'guide-precheck-'));
    try {
      const run = (env: string) => { writeFileSync(join(dir, 'api.env'), env); return bash(['set -euo pipefail', `A='${dir}/api.env'; FENCE=/var/lib/debateai-v3-preview/api/restore-fence/fence; NO=0`, ...key, 'echo "overlaps $NO"']).split('\n'); };
      expect(run('USER_DEK_STORE_PATH=/var/lib/debateai-v3-preview/api/user-deks\nKEK_PATH=/etc/debateai-v3-preview/keys/kek\n')).toEqual(['overlaps 0']);
      expect(run('AUDIT_KEY_STORE_PATH=/var/lib/debateai-v3-preview/api/\n')).toEqual(['OVERLAP AUDIT_KEY_STORE_PATH', 'overlaps 1']);
      expect(run('RECORDS_KEY_PATH=/var/lib/debateai-v3-preview/api/records.key\nUSER_DEK_STORE_PATH=/var/lib/debateai-v3-preview/api/restore-fence\n')).toEqual(['OVERLAP USER_DEK_STORE_PATH', 'OVERLAP RECORDS_KEY_PATH', 'overlaps 2']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
    // The connection limits: only the API's, the runner's and the scheduler's logins are read. The Hatchet login, the
    // migrator and the staff readiness writer keep their limits on purpose and never stop PRECHECK; a limited API login does.
    const limit = lines.findIndex(line => line.startsWith('CL=$(psqlq '));
    expect(lines[limit]).toContain('rolcanlogin AND rolconnlimit <> -1 AND (');
    const patterns = [...lines[limit]!.matchAll(/rolname LIKE '([^']+)'/g)].map(match => new RegExp(`^${match[1]!.replaceAll('_', '.').replaceAll('%', '.*')}$`));
    expect(patterns).toHaveLength(3);
    const limits = (roles: Array<[string, number]>) => {
      const picked = roles.filter(([name, connlimit]) => connlimit !== -1 && patterns.some(pattern => pattern.test(name))).map(([name]) => name).sort().join(' ');
      return bash(['set -euo pipefail', `psqlq() { printf '%s\n' '${picked}'; }`, "BAD=''; bad() { echo \"BAD ($1): $2\"; BAD=\"$BAD $1\"; }", ...lines.slice(limit, limit + 3), 'echo "BAD=$BAD"']).split('\n');
    };
    const server: Array<[string, number]> = [['debateai_prod_hatchet', 50], ['debateai_prod_migrator', 3], ['debateai_staff_readiness_writer', 2],
      ['debateai_prod_api_runtime', -1], ['debateai_prod_api_system', -1], ['debateai_prod_runner_runtime', -1]];
    expect(limits(server)).toEqual(['connection limits of the API, runner and scheduler logins: no limit set', 'BAD=']);
    expect(limits([...server.filter(([name]) => name !== 'debateai_prod_api_system'), ['debateai_prod_api_system', 12]]).at(-1)).toBe('BAD= database-roles');
    expect(limits([...server.filter(([name]) => name !== 'debateai_prod_runner_runtime'), ['debateai_prod_runner_runtime', 4]]).at(-1)).toBe('BAD= database-roles');
    // When the system's own daily upgrade next runs: read and printed, never a stop; the text says when not to give the yes.
    expect(text).toContain("systemctl list-timers apt-daily-upgrade.timer --no-legend 2>/dev/null | awk 'NR == 1 { print $1, $2, $3, $4 }' || true");
    expect(sectionOf(guide, '#### PRECHECK. Everything that can be read with the site up, right before the yes').replace(/\s+/g, ' ')).toContain('Do not give the yes within an hour before that upgrade time');
    // The data folder's size: a failed du is a BAD line, never a silent end.
    expect(text).toContain('SIZE=$(du -sm "$PGP/v3-preview" 2>/dev/null | cut -f1 || true)');
    expect(text).toContain('[ -n "$SIZE" ] || { bad space "the data folder\'s size is unread"; SIZE=0; }');
    // It comes right after DR1 in the guide and before DR2.
    expect(drained.indexOf('\n#### PRECHECK. ')).toBeGreaterThan(drained.indexOf('\n#### DR1. '));
    expect(drained.indexOf('\n#### PRECHECK. ')).toBeLessThan(drained.indexOf('\n#### DR2. '));
  });

  it('PRECHECK\'s day check, run by bash on stand-in texts: a new version takes today, a version the live release carries keeps its day', () => {
    const hasJq = spawnSync('jq', ['--version']).status === 0;
    if (!hasJq) { expect(process.env.CI, 'CI has jq').toBeFalsy(); return; }
    const lines = scriptOf('PRECHECK').lines;
    const first = lines.findIndex(line => line.startsWith('# The legal texts\' day'));
    const last = lines.findIndex((line, index) => index > first && line === 'done');
    expect(first).toBeGreaterThan(-1);
    expect(last).toBeGreaterThan(first);
    const check = lines.slice(first, last + 1);
    const dir = mkdtempSync(join(tmpdir(), 'guide-precheck-day-'));
    const git = (...args: string[]) => execFileSync('git', ['-C', join(dir, 'source-reference'), ...args], { encoding: 'utf8' }).trim();
    const text = (title: string, version: string, day: string) => `# ${title}\n\n**Version ${version} · Effective ${day} · Previous versions at dezbatere.ro · Language: English.**\n\nBody.\n`;
    const archive = (kind: string, version: string) => `apps/ui/legal/archive/en/${kind.toLowerCase()}-${version}.md`;
    /** One folder as a release holds it: the two English texts and an archive copy of each version listed. */
    const writeRelease = (root: string, texts: { TERMS: [string, string]; PRIVACY: [string, string] }, versions: { TERMS: string[]; PRIVACY: string[] }) => {
      const engine = join(root, 'dialectical-engine');
      for (const folder of ['apps/ui/legal/en', 'apps/ui/legal/archive/en', 'packages/legal-manifest/src']) mkdirSync(join(engine, folder), { recursive: true });
      writeFileSync(join(engine, 'apps/ui/legal/en/terms-of-service.md'), text('Terms of Service', ...texts.TERMS));
      writeFileSync(join(engine, 'apps/ui/legal/en/privacy-policy.md'), text('Privacy Policy', ...texts.PRIVACY));
      const manifest: Record<string, Record<string, Record<string, { version: string; path: string }>>> = { TERMS: { en: {} }, PRIVACY: { en: {} } };
      for (const kind of ['TERMS', 'PRIVACY'] as const) {
        for (const version of versions[kind]) {
          writeFileSync(join(engine, archive(kind, version)), `${kind} ${version}\n`);
          manifest[kind]!.en![`${kind}-${version}`] = { version, path: archive(kind, version) };
        }
      }
      writeFileSync(join(engine, 'packages/legal-manifest/src/manifest.json'), JSON.stringify({ archive: manifest }));
    };
    try {
      // The reference clone: one commit for a live release with both texts at 1.0, one with both at 1.1 (24 November).
      mkdirSync(join(dir, 'source-reference'));
      git('init', '-q');
      writeRelease(join(dir, 'source-reference'), { TERMS: ['1.0', '20 November 2026'], PRIVACY: ['1.0', '20 November 2026'] }, { TERMS: ['1.0'], PRIVACY: ['1.0'] });
      git('add', '-A');
      git('-c', 'user.name=test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'release with 1.0');
      const live10 = git('rev-parse', 'HEAD');
      writeRelease(join(dir, 'source-reference'), { TERMS: ['1.1', '24 November 2026'], PRIVACY: ['1.1', '24 November 2026'] }, { TERMS: ['1.0', '1.1'], PRIVACY: ['1.0', '1.1'] });
      git('add', '-A');
      git('-c', 'user.name=test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'release with 1.1');
      const live11 = git('rev-parse', 'HEAD');
      const run = (live: string, today: string, texts: { TERMS: [string, string]; PRIVACY: [string, string] }, versions: { TERMS: string[]; PRIVACY: string[] }) => {
        rmSync(join(dir, 'cui'), { recursive: true, force: true });
        writeRelease(join(dir, 'cui'), texts, versions);
        return bash(['set -euo pipefail', `CUI='${dir}/cui'; ART='${dir}'; OREV='${live}'`, `date() { printf '%s\\n' '${today}'; }`,
          "BAD=''; bad() { echo \"BAD ($1): $2\"; case \" $BAD \" in *\" $1 \"*) ;; *) BAD=\"$BAD $1\";; esac; }", ...check, 'echo "BAD=$BAD"']).split('\n');
      };
      // Both texts new in this release: both must carry today.
      const bothNew = { TERMS: ['1.0', '1.1'], PRIVACY: ['1.0', '1.1'] };
      expect(run(live10, '25 November 2026', { TERMS: ['1.1', '25 November 2026'], PRIVACY: ['1.1', '25 November 2026'] }, bothNew)).toEqual([
        'legal day: terms-of-service 1.1, new in this release, takes 25 November 2026',
        'legal day: privacy-policy 1.1, new in this release, takes 25 November 2026', 'BAD=']);
      expect(run(live10, '26 November 2026', { TERMS: ['1.1', '25 November 2026'], PRIVACY: ['1.1', '25 November 2026'] }, bothNew)).toEqual([
        'legal day: terms-of-service 1.1, new in this release, takes 26 November 2026',
        'BAD (legal-date): the terms-of-service text 1.1 is new in this release and does not carry today\'s day (26 November 2026): it must be re-dated before SB1 (The legal texts\' day)',
        'legal day: privacy-policy 1.1, new in this release, takes 26 November 2026',
        'BAD (legal-date): the privacy-policy text 1.1 is new in this release and does not carry today\'s day (26 November 2026): it must be re-dated before SB1 (The legal texts\' day)',
        'BAD= legal-date']);
      // Terms 1.1 already live, Privacy Policy 1.2 new: the Terms keep 24 November, the Privacy Policy takes today.
      const oneNew = { TERMS: ['1.0', '1.1'], PRIVACY: ['1.0', '1.1', '1.2'] };
      expect(run(live11, '25 November 2026', { TERMS: ['1.1', '24 November 2026'], PRIVACY: ['1.2', '25 November 2026'] }, oneNew)).toEqual([
        'legal day: terms-of-service 1.1, in the live release, keeps 24 November 2026',
        'legal day: privacy-policy 1.2, new in this release, takes 25 November 2026', 'BAD=']);
      // The new text on a day that is not today: refused, and the released one is still read by its own day.
      expect(run(live11, '26 November 2026', { TERMS: ['1.1', '24 November 2026'], PRIVACY: ['1.2', '25 November 2026'] }, oneNew)).toEqual([
        'legal day: terms-of-service 1.1, in the live release, keeps 24 November 2026',
        'legal day: privacy-policy 1.2, new in this release, takes 26 November 2026',
        'BAD (legal-date): the privacy-policy text 1.2 is new in this release and does not carry today\'s day (26 November 2026): it must be re-dated before SB1 (The legal texts\' day)',
        'BAD= legal-date']);
      // A released text moved to today: refused, since a released text keeps its day.
      expect(run(live11, '25 November 2026', { TERMS: ['1.1', '25 November 2026'], PRIVACY: ['1.2', '25 November 2026'] }, oneNew)).toEqual([
        'legal day: terms-of-service 1.1, in the live release, keeps 24 November 2026',
        'BAD (legal-date): the terms-of-service text 1.1 is in the live release, and this release does not keep the day it has there (24 November 2026)',
        'legal day: privacy-policy 1.2, new in this release, takes 25 November 2026', 'BAD= legal-date']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // The fence's lines, run by bash on a scratch folder. `stat` is a stand-in (the Mac's stat has no -c): it reads the
  // real mode from `ls -ld` and names the owner `api`, or `someone` when a `<file>.foreign` marker sits beside it.
  const STAT = 'stat() { local fmt=$2 f=$3 p o=0 i c w=api; p=$(ls -ld "$f" 2>/dev/null) || return 1; p=${p:1:9}; for i in 0 1 2 3 4 5 6 7 8; do c=${p:$i:1}; o=$((o * 2)); [ "$c" = - ] || o=$((o + 1)); done; [ ! -e "$f.foreign" ] || w=someone; fmt=${fmt//%a/$(printf \'%o\' "$o")}; fmt=${fmt//%U/$w}; fmt=${fmt//%G/$w}; printf \'%s\\n\' "$fmt"; }';
  const BAD_FN = "BAD=''; bad() { echo \"BAD ($1): $2\"; case \" $BAD \" in *\" $1 \"*) ;; *) BAD=\"$BAD $1\";; esac; }";

  it('PRECHECK\'s fence, run by bash: the first upload wants the empty folder, a later one the old API\'s own file and a moving row', () => {
    const lines = scriptOf('PRECHECK').lines;
    const first = at(lines, "if grep -q '^RESTORE_FENCE_PATH=' \"$E/api-$OLABEL.env\"; then FOLD=yes;");
    const last = lines.findIndex((line, index) => index > first && line.startsWith('cmp -s "$CAPI/dialectical-engine/deploy/preview-auth-dev/v1/debateai-preview-api-restore-fence.conf"'));
    expect(last).toBeGreaterThan(first);
    const fence = lines.slice(first, last);
    // The comment above says why the file is never emptied or deleted to pass, and the row read prints yes or no only.
    const comment = lines.slice(0, first).filter(line => line.startsWith('#')).slice(-7).join(' ');
    expect(comment).toContain('Never empty, delete or rewrite that file to make this check pass: an empty file is the restore mark');
    expect(comment).toContain('(RESTORE_REVOKED)');
    expect(comment).toContain('(RESTORE_FENCE_FILE_INSECURE)');
    const row = fence.find(line => line.includes('FROM identity.restore_fence WHERE singleton'))!;
    expect(row).not.toMatch(/SELECT fence_token|\|\|\s*fence_token|fence_token\s*\|\|/);
    for (const column of ['fence_token', 'public_hold_since', 'advanced_at']) expect(read('migrations/0178_security_fixes_run3.sql')).toMatch(new RegExp(`^  ${column} (text|timestamptz)`, 'm'));
    expect(fence.join('\n')).not.toMatch(/\b(cat|head|tail|cut|xxd|od)\b[^|]*"\$FENCE"/);
    const TOKEN = 'Q'.repeat(43);
    const dir = mkdtempSync(join(tmpdir(), 'guide-precheck-fence-'));
    try {
      const folder = join(dir, 'restore-fence'), file = join(folder, 'fence');
      const run = (setup: { oldLine: boolean; file?: { content: string; mode: number; foreign?: boolean }; row?: string; api?: string }) => {
        rmSync(folder, { recursive: true, force: true });
        mkdirSync(folder); execFileSync('chmod', ['700', folder]);
        if (setup.file) {
          writeFileSync(file, setup.file.content); execFileSync('chmod', [setup.file.mode.toString(8), file]);
          if (setup.file.foreign) writeFileSync(`${file}.foreign`, '');
        }
        writeFileSync(join(dir, 'api-new.env'), `RESTORE_FENCE_PATH=${file}\n`);
        writeFileSync(join(dir, 'api-old.env'), setup.oldLine ? `RESTORE_FENCE_PATH=${file}\n` : 'OTHER=1\n');
        return bash(['set -euo pipefail', STAT, BAD_FN, `E='${dir}'; LABEL=new; OLABEL=old; A="$E/api-new.env"; FENCE='${file}'; AU=api; AGRP=api`,
          `psqlq() { printf '%s\\n' '${setup.row ?? 'yes no yes'}'; }`, `systemctl() { printf '%s\\n' '${setup.api ?? 'active'}'; }`, ...fence, 'echo "BAD=$BAD"']).split('\n');
      };
      const FIRST = "fence: the old release's api file names RESTORE_FENCE_PATH: no (the first upload with the fence: the folder is empty)";
      const LATER = "fence: the old release's api file names RESTORE_FENCE_PATH: yes (a later upload: the old API keeps the fence file)";
      const LATER_FILE = "BAD (fence): the fence folder is not the API's 0700 folder, or the fence file in it is missing, empty, not a plain file, or not the API's 0600 file: leave it as it is and ask";
      const GOOD_ROW = 'fence row: token yes; public hold no; moved on in the last three minutes yes; the old API active';
      const good = { content: `${TOKEN}\n`, mode: 0o600 };
      // The first upload with the fence: the empty folder passes; a file there (the restore mark, or anything) does not.
      expect(run({ oldLine: false })).toEqual([FIRST, 'BAD=']);
      expect(run({ oldLine: false, file: good })).toEqual([FIRST, "BAD (fence): the fence folder is not the API's empty 0700 folder (FENCEDIR)", 'BAD= fence']);
      // A later upload: the old API's own token file and a row that moved on pass, and the token is never printed.
      const passed = run({ oldLine: true, file: good });
      expect(passed).toEqual([LATER, GOOD_ROW, 'BAD=']);
      expect(passed.join('\n')).not.toContain(TOKEN);
      // A later upload with no file, an empty file, a wrong mode or another owner: stop, and never sent to FENCEDIR.
      expect(run({ oldLine: true })).toEqual([LATER, LATER_FILE, GOOD_ROW, 'BAD= fence']);
      expect(run({ oldLine: true, file: { content: '', mode: 0o600 } })).toEqual([LATER, LATER_FILE, GOOD_ROW, 'BAD= fence']);
      expect(run({ oldLine: true, file: { ...good, mode: 0o644 } })).toEqual([LATER, LATER_FILE, GOOD_ROW, 'BAD= fence']);
      expect(run({ oldLine: true, file: { ...good, foreign: true } })).toEqual([LATER, LATER_FILE, GOOD_ROW, 'BAD= fence']);
      // The row: a public hold, a row that stopped moving, no token, or the old API not running each stop it.
      const ROW_BAD = "BAD (fence): the old API is not running, or the database's fence row holds no token, holds the public library, or has not moved on in three minutes (H11 step 4 reads a hold): ask";
      expect(run({ oldLine: true, file: good, row: 'yes yes yes' })).toEqual([LATER, 'fence row: token yes; public hold yes; moved on in the last three minutes yes; the old API active', ROW_BAD, 'BAD= fence']);
      expect(run({ oldLine: true, file: good, row: 'yes no no' }).slice(-2)).toEqual([ROW_BAD, 'BAD= fence']);
      expect(run({ oldLine: true, file: good, row: 'no no yes' }).slice(-2)).toEqual([ROW_BAD, 'BAD= fence']);
      expect(run({ oldLine: true, file: good, api: 'inactive' }).slice(-2)).toEqual([ROW_BAD, 'BAD= fence']);
      expect(run({ oldLine: true, file: good, row: '' })).toEqual([LATER, 'fence row: token unread; public hold unread; moved on in the last three minutes unread; the old API active', ROW_BAD, 'BAD= fence']);
      // The env line's own message names the step that writes it only on the first upload.
      writeFileSync(join(dir, 'probe'), '');
      const missingLine = (oldLine: boolean) => bash(['set -euo pipefail', STAT, BAD_FN, `E='${dir}'; LABEL=new; OLABEL=old; A="$E/probe"; FENCE='${file}'; AU=api; AGRP=api`,
        "psqlq() { echo 'yes no yes'; }", 'systemctl() { echo active; }', ...fence]).split('\n').find(line => line.includes('RESTORE_FENCE_PATH exactly once'));
      execFileSync('chmod', ['700', folder]); rmSync(file, { force: true });
      writeFileSync(join(dir, 'api-old.env'), 'OTHER=1\n');
      expect(missingLine(false)).toBe('BAD (fence): api-new.env does not hold RESTORE_FENCE_PATH exactly once (H11 step 2)');
      writeFileSync(join(dir, 'api-old.env'), `RESTORE_FENCE_PATH=${file}\n`);
      expect(missingLine(true)).toBe('BAD (fence): api-new.env does not hold RESTORE_FENCE_PATH exactly once (DR1 copies it from the old api file: ask)');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('PRECHECK\'s 0178 reads, run by bash: before 0178 no schema erasure_reconcile; after it the schema, its owner and the fence settle\'s superuser', () => {
    const lines = scriptOf('PRECHECK').lines;
    const first = at(lines, "M178=$(psqlq \"SELECT count(*) FROM public.debateai_schema_migration WHERE name = '0178_security_fixes_run3.sql'\" || echo unread)");
    const last = lines.findIndex((line, index) => index > first && line === 'fi');
    expect(last).toBeGreaterThan(first);
    const block = lines.slice(first, last + 1);
    // The ledger names 0178 by this file name, and 0178's recorded evidence holds the schema and the two functions read after it.
    expect(existsSync(resolve(import.meta.dirname, '../../migrations/0178_security_fixes_run3.sql'))).toBe(true);
    const forward = read('packages/db/src/migration-forward0178.ts');
    expect(forward).toContain("schemas:['erasure_reconcile']");
    for (const fn of ['erasure_reconcile.claim_run_key_provision_cleanup(integer)', 'erasure_reconcile.prepare_private_run_erasure(uuid,uuid,uuid,uuid,text)', 'identity.restore_fence_settle_v1(text,text)']) {
      expect(forward, fn).toContain(`'${fn}'`);
      expect(block.join('\n'), fn).toContain(`to_regprocedure('${fn}')`);
    }
    const sql = read('migrations/0178_security_fixes_run3.sql');
    expect(sql).toContain("EXECUTE format('ALTER FUNCTION identity.restore_fence_settle_v1(text,text) OWNER TO %I',v_owner);");
    expect(sql).toContain("RAISE EXCEPTION 'RESTORE_FENCE_OWNER_NOT_SUPERUSER'");
    /** The database as a stand-in: the ledger's 0178 count, whether the schema exists, the owner lines, and which function's owner is a superuser. */
    const run = (m178: string, schema: boolean, owners: string[], superuser: string) => bash(['set -euo pipefail', BAD_FN,
      `psqlq() { case "$1" in *"debateai_schema_migration WHERE name"*) echo '${m178}';; *"IS NOT NULL"*) echo ${schema ? 't' : 'f'};; *"IS NULL"*) echo ${schema ? 'f' : 't'};; *rolsuper*'${superuser}'*) echo true;; *rolsuper*) echo false;; *) printf '%s\\n' ${owners.map(line => `'${line}'`).join(' ')};; esac; }`,
      ...block, 'echo "BAD=$BAD"']).split('\n');
    const CORE = ['core.claim_run_key_provision_cleanup(integer) same', 'core.prepare_private_run_erasure(uuid,uuid,uuid,uuid,text) same', 'core.private_erasure_run_chain(uuid) same'];
    const MADE = ['erasure_reconcile.claim_run_key_provision_cleanup(integer) same', 'erasure_reconcile.prepare_private_run_erasure(uuid,uuid,uuid,uuid,text) same', 'schema erasure_reconcile same'];
    const label = (rows: string[]) => rows.map(row => `owner against the ledger owner: ${row}`);
    // Before 0178: the three core functions, authenticate_session_t9's superuser owner, and no schema yet.
    expect(run('0', false, CORE, 'authenticate_session_t9')).toEqual(['migration 0178 in the ledger: no', ...label(CORE), 'BAD=']);
    expect(run('0', true, CORE, 'authenticate_session_t9')).toEqual(['migration 0178 in the ledger: no', ...label(CORE),
      'BAD (database-roles): a schema erasure_reconcile exists already (0178 makes it)', 'BAD= database-roles']);
    expect(run('0', false, CORE, 'restore_fence_settle_v1').slice(-2)).toEqual(["BAD (database-roles): identity.authenticate_session_t9's owner is not a superuser (0178 refuses RESTORE_FENCE_OWNER_NOT_SUPERUSER)", 'BAD= database-roles']);
    // After 0178: the schema must be there, with what 0178 made in it, and the settle's owner a superuser.
    expect(run('1', true, MADE, 'restore_fence_settle_v1')).toEqual(['migration 0178 in the ledger: yes', ...label(MADE), 'BAD=']);
    expect(run('1', false, MADE.slice(0, 2), 'restore_fence_settle_v1')).toEqual(['migration 0178 in the ledger: yes',
      "BAD (database-roles): 0178 is in the ledger and the schema erasure_reconcile is missing (0178's recorded evidence names it; every migrate, DR4 too, checks it again)",
      ...label(MADE.slice(0, 2)),
      "BAD (database-roles): the schema erasure_reconcile or a function 0178 made in it is missing, or its owner is not the ledger's owner (0178's recorded evidence names that owner; DR4 checks it again)",
      'BAD= database-roles']);
    expect(run('1', true, [...MADE.slice(0, 2), 'schema erasure_reconcile DIFFERENT'], 'restore_fence_settle_v1').at(-1)).toBe('BAD= database-roles');
    expect(run('1', true, MADE, 'authenticate_session_t9').slice(-2)).toEqual(["BAD (database-roles): identity.restore_fence_settle_v1's owner is not a superuser (a detected restore could not revoke staff sessions or close recoveries)", 'BAD= database-roles']);
    // An unread ledger is a stop, never a guess.
    expect(run('unread', true, MADE, 'restore_fence_settle_v1')).toEqual(['migration 0178 in the ledger: unread', "BAD (database-roles): the ledger's row for 0178 is unread", 'BAD= database-roles']);
  });

  it('DR2 refuses an earlier cold copy before it stops anything; DR3 records the folders\' modes before its stop and names DBBACK after it', () => {
    const dr2 = scriptOf('DR2').lines;
    const copy = at(dr2, '[ ! -e "$S/pg18-cold.sha256" ] || { echo "DR2_NOT_DONE: an earlier cold copy exists in S (nothing was stopped): AGAINSAME first"');
    expect(copy).toBeLessThan(dr2.findIndex(line => line.startsWith('AVN=$(activev) || ')));
    expect(copy).toBeLessThan(dr2.findIndex(line => line.startsWith('date -u +%s >> "$S/downtime-start-epoch"')));
    expect(at(dr2, "pgrep -f '[/]usr/bin/unattended-upgrade'")).toBeLessThan(dr2.findIndex(line => line.startsWith('date -u +%s >> "$S/downtime-start-epoch"')));
    // No step stops or starts the system's own timers: a running upgrade is waited for, never interrupted.
    for (const block of allBlocks) for (const line of block.lines.filter(code)) expect(line, line).not.toMatch(/systemctl (stop|start|disable|enable|mask) [^|;]*apt-daily/);
    const dr3 = scriptOf('DR3').lines;
    expect(dr3).toContain('[ -n "$SIZE" ] || { echo "DR3_NOT_DONE: the data folder\'s size is unread (nothing was stopped): run DR3 again; then ask"; exit 1; }');
    // The modes are recorded only when both stat calls answered, in the form rbD-B compares.
    const record = dr3.find(line => line.includes('> "$S/pg18-modes"'))!;
    const modes = (stat: string) => bash(['set -euo pipefail', `S=$(mktemp -d); PGP=/x; stat() { ${stat}; }`, record, 'cat "$S/pg18-modes"']);
    expect(modes("echo '700 postgres:postgres'")).toBe('700 postgres:postgres\n700 postgres:postgres');
    expect(modes('return 1')).toMatch(/^DR3_NOT_DONE: the two folders' modes could not be recorded/);
    expect(modes('echo')).toMatch(/^DR3_NOT_DONE: the two folders' modes could not be recorded/);
    const stop = dr3.findIndex(line => line.startsWith('systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql'));
    expect(at(dr3, '> "$S/pg18-modes"')).toBeLessThan(stop);
    for (const line of dr3.slice(stop)) if (line.includes('DR3_NOT_DONE')) expect(line, line).toMatch(/: DBBACK"; exit 1;/);
    expect(dr3.find(line => line.includes('an earlier cold copy exists in S'))).toContain('AGAINSAME');
  });

  it('DBBACK keeps a checked copy, moves a partial one aside, and starts only what is not running', () => {
    const lines = scriptOf('DBBACK').lines;
    const text = lines.join('\n');
    expect(text).toContain('if [ -e "$S/pg18-cold.sha256" ] && sha256sum -c --quiet "$S/pg18-cold.sha256"; then');
    expect(text).toContain('P=$S/cold-partial-$TS');
    expect(text).toContain('echo "cold copy: no copy yet (DR3 may run again)"');
    for (const unit of ['postgresql', 'hatchet', 'hatchet-gateway']) expect(text, unit).toContain(`if [ "$(systemctl is-active debateai-preview-${unit} || true)" != active ]; then`);
    // It never stops anything, never runs DR3's tar, and moves only the three files of the copy.
    expect(text).not.toMatch(/systemctl stop|tar -C/);
    for (const line of lines.filter(code)) if (/(^|[\s;])mv /.test(line)) expect(line).toContain('mv "$S/$F" "$P/"');
    // The witness's PASS comes before the gateway's start.
    expect(at(lines, 'gateway-route-witness.mjs check')).toBeLessThan(at(lines, 'systemctl start debateai-preview-hatchet-gateway.service'));
  });

  it('DR4 checks the database side, the copy\'s age and open transactions first, and its refusal says how to read the ledger line', () => {
    const lines = scriptOf('DR4').lines;
    const apply = lines.findIndex(line => line.startsWith('rel native-plan --operation apply-and-plan'));
    for (const needle of ['for U in postgresql hatchet hatchet-gateway; do', 'stat -c %Y "$S/pg18-cold.sha256"', "state LIKE 'idle in transaction%'"]) expect(at(lines, needle), needle).toBeLessThan(apply);
    const sanity = lines.findIndex(line => line.startsWith('[ "$(jq -r .operation "$ART/native-plan-apply-and-plan.json")" = apply-and-plan ]'));
    expect(sanity).toBe(apply + 1);
    expect(lines[sanity + 1]).toMatch(/^put "\$ART\/native-plan-apply-and-plan.json"/);
    const refusal = lines.find(line => line.startsWith('[ "$OUT" = "exit 0" ] ||'))!;
    for (const word of ['equal = nothing applied (rbD-A, or DR4AGAIN)', '[MIGRATION_LOCK_RETRY]', 'else rbD-B', 'only the check after them refused: ask']) expect(refusal, word).toContain(word);
  });

  it('DR4AGAIN never moves DR4\'s plan file, and goes on only when the ledger is SB1\'s plus the first new steps in order', () => {
    const lines = scriptOf('DR4AGAIN').lines;
    expect(lines.filter(code).some(line => /mv "\$ART\/native-plan-apply-and-plan\.json"/.test(line))).toBe(false);
    expect(at(lines, 'mv "$ART/native-apply-and-plan.json" "$S/native-apply-and-plan.try-$TS.json"')).toBeLessThan(lines.findIndex(line => line.startsWith('OUT=$(nat ')));
    expect(at(lines, 'cmp -s "$ART/native-plan-apply-and-plan.json" "$NP"')).toBeLessThan(lines.findIndex(line => line.startsWith('OUT=$(nat ')));
    // All applied and only the check after them refused: DR4 says ask, and so does DR4AGAIN.
    expect(at(lines, 'every step is applied already, so only the check after them refused (as DR4 says): ask')).toBeLessThan(lines.findIndex(line => line.startsWith('OUT=$(nat ')));
    const prefix = [lines.find(line => line.startsWith('K=0; for M in '))!, lines.find(line => line.startsWith('TOPK=$('))!, lines.find(line => line.includes('the first $K of this release\'s migrations in order'))!];
    const dir = mkdtempSync(join(tmpdir(), 'guide-dr4again-'));
    try {
      const OLD = ['0151_a.sql', '0152_b.sql', '0153_c.sql'], NEW = ['0154_d.sql', '0155_e.sql', '0156_f.sql'];
      const run = (ledger: string[]) => {
        writeFileSync(join(dir, 'ledger'), `${ledger.join('\n')}\n`); writeFileSync(join(dir, 'new-migrations.txt'), `${NEW.join('\n')}\n`);
        return bash(['set -euo pipefail', `S='${dir}'; LEDGER0='${OLD.length}|${OLD.at(-1)}'`,
          `psqlq() { case "$1" in *"WHERE name = '"*) N=$(printf '%s' "$1" | sed -n "s/.*name = '\\(.*\\)'.*/\\1/p"); if grep -qxF "$N" "$S/ledger"; then echo 1; else echo 0; fi;; *"max(name)"*) echo "$(grep -c . "$S/ledger")|$(LC_ALL=C sort "$S/ledger" | tail -n 1)";; esac; }`,
          ...prefix, 'echo "PREFIX_OK $K"']);
      };
      expect(run(OLD)).toBe('PREFIX_OK 0');
      expect(run([...OLD, ...NEW.slice(0, 2)])).toBe('PREFIX_OK 2');
      expect(run([...OLD, ...NEW])).toBe('PREFIX_OK 3');
      // A gap, or a step this release does not name: no second run.
      expect(run([...OLD, NEW[1]!])).toMatch(/^DR4AGAIN_NOT_DONE: the ledger is not SB1's plus the first 0 /);
      expect(run([...OLD, NEW[0]!, '0199_z.sql'])).toMatch(/^DR4AGAIN_NOT_DONE: /);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('SWAP checks DR4 and an earlier swap before it moves the tools folder, and does nothing when the folder already is this release\'s', () => {
    const lines = scriptOf('SWAP').lines;
    const move = lines.findIndex(line => line.startsWith('mv "$OP" "$S/operator-lifecycle-v1.before"'));
    expect(move).toBeGreaterThan(-1);
    for (const needle of ['DR4 is not done', 'no tools change in this release', 'OPERATOR_FOLDER_ALREADY_THIS_RELEASE', '[ ! -e "$S/operator-lifecycle-v1.before" ] && [ ! -e "$NEWOP" ]',
      'diff -r "$NEWOP/dialectical-engine/deploy/$D" "$CAPI/dialectical-engine/deploy/$D"']) expect(at(lines, needle), needle).toBeLessThan(move);
    // The lines that build and swap the folder are SB10's own.
    const sb10 = scriptOf('SB10').lines.join('\n');
    const built = lines.filter(line => line.startsWith('git -C "$ART/source-reference" archive') || line.startsWith('chown -R root:root "$NEWOP"') || line.startsWith('find "$NEWOP"'));
    expect(built).toHaveLength(3);
    for (const line of built) {
      for (const part of line.split(' || {')[0]!.split(' && ')) expect(sb10, part).toContain(part);
      // A failed build line stops by name, with what to do: under pipefail it would otherwise end the script without a word.
      expect(line, line).toContain('|| { echo "SWAP_NOT_DONE: the new tools folder was not built ($NEWOP is a partial copy; nothing was swapped): move $NEWOP into $S, then SWAP again"; exit 1; }');
    }
    // DR5 refuses before it writes anything when DR4 or SWAP is not done.
    const dr5 = scriptOf('DR5').lines;
    const loop = dr5.findIndex(line => line.startsWith('for F in native-plan-publish.json register-published.json native-plan-verify.json'));
    expect(at(dr5, 'DR5_NOT_DONE: DR4 is not done (the ledger is not the old one plus this release\'s migrations)')).toBeLessThan(loop);
    expect(at(dr5, 'DR5_NOT_DONE: the operator folder is not this release\'s (SWAP first; nothing changed)')).toBeLessThan(loop);
    expect(drained.replace(/\s+/g, ' ')).not.toContain('run it by hand from SB10 first');
    // A refused publish says "nothing was published" only when the newest register is still SB1's.
    const refused = dr5.find(line => line.startsWith('[ "$OUT" = "exit 0" ] || { head -c 800 "$ART/register-published.json"'))!;
    const publish = (newest: string) => bash(['set -euo pipefail', `ART=$(mktemp -d); REG0=23; OUT='exit 1'; psqlq() { echo ${newest}; }`, refused, 'echo PUBLISHED_ON']).split('\n').at(-1);
    expect(publish('23')).toBe('DR5_NOT_DONE: the publish was refused (the operator\'s line above says why); nothing was published (the newest register is still 23): ask (the way back is rbD-B)');
    expect(publish('24')).toBe('DR5_NOT_DONE: the operator refused, and the newest register is 24: something WAS published: ask (rbD-B)');
  });

  it('DR5RESUME goes on only while nothing is pinned, and never moves DR4\'s plan file', () => {
    const lines = scriptOf('DR5RESUME').lines;
    const pinned = at(lines, "'.releases | has($l)' \"$LOCK\")\" = false ]");
    for (const [index, line] of lines.entries()) if (code(line) && /^(\s*)(mv|put|rel|install|OUT=\$\(nat|PIN=|SG=)/.test(line)) expect(index, line).toBeGreaterThan(pinned);
    expect(lines.filter(code).some(line => /mv "\$ART\/native-plan-apply-and-plan\.json"/.test(line))).toBe(false);
    // Nothing published: the publish plan moves aside and DR4's plan goes back, so DR5's own first guard passes again.
    expect(lines.join('\n')).toContain('  mv "$ART/native-plan-publish.json" "$DT/" || {');
    expect(lines.join('\n')).toContain('  put "$ART/native-plan-apply-and-plan.json" || {');
    // Published: from the verify plan on, DR5's own command lines.
    const dr5 = scriptOf('DR5').lines.join('\n');
    for (const line of lines.filter(line => /^(rel |  PIN=\$\(pre pin|  pre dropin|SG=\$\(lc release-switch)/.test(line))) expect(dr5, line).toContain(line.split(' || {')[0]!);
  });

  it('DR6 says how to read a stop; LATELINES, DR6AGAIN and DR6TAIL each refuse in the state that is not theirs', () => {
    const dr6 = scriptOf('DR6').lines;
    expect(at(dr6, 'GATE_CAPACITY_UNREAD')).toBeLessThan(dr6.findIndex(line => line.startsWith('T1=$(date +%s)')));
    expect(dr6.find(line => line.startsWith('for i in $(seq 1 80); do') && line.includes('debateai-preview-api@$LABEL'))).toContain('= failed ] && break;');
    expect(at(dr6, 'new website /readyz on $UIP')).toBeLessThan(dr6.findIndex(line => line.startsWith('[ "$RC" = 503 ] ||')));
    const flat = drained.replace(/\s+/g, ' ');
    expect(flat).toContain("MAIN-SITE.md's stage table");
    // LATELINES adds lines only while the old release is CURRENT and the new one STAGED, with its stopped units.
    const late = scriptOf('LATELINES').lines;
    const state = at(late, '= CURRENT ] && [ "$(jq -r --arg l "$LABEL"');
    for (const [index, line] of late.entries()) if (code(line) && /^\s*(cp|mv|addline) /.test(line)) expect(index, line).toBeGreaterThan(state);
    expect(late).toContain('lc release-env.mjs same --labels "$LABEL" --slots "$SLOT" || { echo "LATELINES_NOT_DONE: a SAME check is BAD (above; the files before are in S): ask"; exit 1; }');
    expect(late.join('\n')).toContain('the new $SVC runs or still tries to start: run DR6AGAIN first, then LATELINES again');
    // The new line starts on a line of its own, even when the file's last line has no newline.
    expect(late.join('\n')).toContain('awk 1 "$F" > "$F.new"; printf \'%s=%s\\n\' "$K" "$V" >> "$F.new"');
    // The repair order everywhere: DR6AGAIN first, then the fix, then DR6.
    for (const line of dr6.filter(line => line.includes('DR6_NOT_DONE') && line.includes('DR6AGAIN'))) expect(line, line).toMatch(/DR6AGAIN(, then| first)/);
    expect(flat).not.toMatch(/then DR6AGAIN(,| and) (then )?DR6/);
    const fencedir = sectionOf(guide, '### H11. The restore fence (from the release that carries NV-07)').split('\n').map(line => line.replace(/^ {3}/, ''));
    const guardLine = fencedir.findIndex(line => line.includes('FENCEDIR_NOT_DONE: the new API runs or still tries to start'));
    expect(guardLine).toBeGreaterThan(-1);
    expect(guardLine).toBeLessThan(fencedir.findIndex(line => line.startsWith('install -d -m 0700 -o "$AU" -g "$AGRP" "$FD"')));
    // DR6AGAIN stops nothing when the switch wrote, and clears the start counts after its stops.
    const again = scriptOf('DR6AGAIN').lines;
    const guard = at(again, 'when the switch wrote, WB4 with bash -s -- drained, then DR6TAIL');
    expect(guard).toBeLessThan(again.findIndex(line => line.startsWith('systemctl stop ')));
    expect(at(again, 'systemctl reset-failed')).toBeGreaterThan(again.findIndex(line => line.includes('systemctl stop "debateai-preview-runner@$LABEL"')));
    // DR6TAIL is DR6's own tail, run only once the new release is current.
    const tail = scriptOf('DR6TAIL').lines;
    expect(at(tail, '= CURRENT ] || { echo "DR6TAIL_NOT_DONE')).toBeLessThan(at(tail, 'lc release-retire.mjs mark-retired --label "$OLABEL"'));
    for (const needle of ['echo "DOWNTIME END $(date -u) ($(( $(date +%s) - $(tail -n 1 "$S/downtime-start-epoch") )) s)"', 'systemctl start debateai-preview-backup.timer'])
      expect(dr6.join('\n'), needle).toContain(needle), expect(tail.join('\n'), needle).toContain(needle);
  });

  it('AFTERDR6 only reads; rbD-A and rbD-B keep their order and gain what a second run needs; AGAINSAME only moves, after its guards', () => {
    expect(scriptOf('AFTERDR6').lines.join('\n')).toContain('journalctl -u "debateai-preview-api@$LABEL" --since "@$T0" -o cat --no-pager | grep -c \'"event":"api.restore_fence","outcome":"INITIALISED"\'');
    for (const line of scriptOf('AFTERDR6').lines.filter(code)) {
      expect(line, line).not.toMatch(READ_ONLY_WRITES);
      if (/(^|[\s;(])lc /.test(line)) expect(line).toMatch(/lc release-check\.mjs status/);
    }
    const rba = scriptOf('RBD_A').lines;
    expect(at(rba, 'the old runner never stopped (DR2 stopped before its runner step): nothing to start')).toBeLessThan(rba.findIndex(line => line.startsWith('[ "$(gs "$GD" "$PD" | jq -r .state)" = active ]')));
    expect(rba.join('\n')).toContain('the old API is running already');
    const rbb = scriptOf('RBD_B').lines;
    expect(rbb).toContain('install -d -o root -g root -m 0700 "$S/systemd-new-$TS"');
    expect(rbb.find(line => line.startsWith('if [ -s "$S/pg18-modes" ]; then MODE0=$(sed -n 1p "$S/pg18-modes")'))).toBeDefined();
    const again = scriptOf('AGAINSAME').lines;
    const made = again.findIndex(line => line.startsWith('install -d -o root -g root -m 0700 "$D"'));
    for (const needle of ['= CURRENT ] && [ "$(jq -r --arg l "$LABEL"', 'cmp -s "$S/release-lock.before.json" "$LOCK"', 'sha256sum -c --quiet "$S/plan-proposal.sha256"', '[ -n "$SIZE" ] || { echo "AGAINSAME_NOT_DONE', '$((SIZE * 2 + 2048))'])
      expect(at(again, needle), needle).toBeLessThan(made);
    for (const line of again.filter(code)) expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|tar|rel|nat|lc release-switch)\s|systemctl (start|stop)/);
    expect(at(again, 'put "$ART/native-plan-plan.json"')).toBeGreaterThan(made);
    // Every file a downtime step refuses to find again is among the ones AGAINSAME moves.
    const moved = again.join('\n');
    for (const file of ['pg18-cold.sha256', 'pg18-v3-preview-cold.tgz', 'native-plan-apply-and-plan.json native-apply-and-plan.json native-plan-publish.json register-published.json native-plan-verify.json native-first-verify.json api-launch.json ui-launch.json runner-launch.json', '"$S"/systemd-new*'])
      expect(moved, file).toContain(file);
  });

  it('SB4 names every other BAD check on both paths, so its one expected stop of the day is read right, and a restart still owed is the owner\'s choice', () => {
    const sb4 = scriptOf('SB4').lines;
    // From the line that reads NO_MAINTENANCE's detail, which the stops below use, to the end of the verdict.
    const from = sb4.findIndex(line => line.startsWith('NM=')), to = sb4.indexOf('esac', sb4.findIndex(line => line.startsWith('case "$(jq -r .verdict')));
    expect(from).toBeGreaterThan(sb4.findIndex(line => line.startsWith('jq -r \'.checks[] | select(.name == "LIFECYCLE_FILES")')));
    expect(sb4[to + 1]).toBe('echo SB4_DONE');
    // The owner's choice on a restart still owed is a setting at the top, beside the two reviews.
    expect(sb4.filter(line => /^(GRR|LIFE|REBOOT)=''/.test(line)).map(line => line.split('=')[0])).toEqual(['GRR', 'LIFE', 'REBOOT']);
    const verdict = (checks: Array<[string, boolean, string?]>, name = 'DRAINED_PATH', reboot = '') => bash(['set -euo pipefail', `REBOOT='${reboot}'; LABEL=rX`,
      `OUT='${JSON.stringify({ event: 'PREVIEW_RELEASE_CHECK', verdict: name, checks: checks.map(([check, ok, detail]) => ({ name: check, ok, detail: detail ?? '' })) })}'`, ...sb4.slice(from, to + 1), 'echo SB4_DONE_REACHED']);
    const waits = 'on the first run GATE_ROWS_N1 and LIFECYCLE_FILES wait for GRR and LIFE (above); anything else: stop and ask';
    const drained = 'SB4_NOT_DONE: DRAINED_PATH (expected on a drained upload): no other check is BAD: use "Drained upload on the template layout"';
    expect(verdict([['N1_HEADERS', false], ['CURRENT_PINNED', true]])).toBe(drained);
    expect(verdict([['N1_HEADERS', false], ['GATE_ROWS_N1', false], ['LIFECYCLE_FILES', false]])).toBe(`SB4_NOT_DONE: DRAINED_PATH, and BAD too: GATE_ROWS_N1 LIFECYCLE_FILES: ${waits}`);
    expect(verdict([['N1_HEADERS', true]], 'SIDE_BY_SIDE')).toBe('SB4_DONE_REACHED');
    // NOT_READY names its BAD checks as DRAINED_PATH does; a verdict SB4 does not know is a stop of its own.
    expect(verdict([['N1_HEADERS', true], ['DISK', false], ['SLOT_FREE', false]], 'NOT_READY')).toBe(`SB4_NOT_DONE: NOT_READY, BAD: DISK SLOT_FREE: ${waits}`);
    expect(verdict([['N1_HEADERS', true]], 'NEW_VERDICT')).toBe('SB4_NOT_DONE: the release check gave no verdict (the lines above): ask');
    // A restart a system update still wants: the last line says what it is, that the owner decides, and how to go on;
    // on both paths, and only when every other BAD check waits for GRR or LIFE. Such a line no longer also says to stop
    // and ask: the owner reads only that line, and it must not say both.
    const restart = "reboot required only says a system update still wants a restart, and nothing else in the upload reads it: going on, or restarting first, is the owner's decision; to go on, run SB4 again with REBOOT='later'";
    const reviews = 'on the first run GATE_ROWS_N1 and LIFECYCLE_FILES wait for GRR and LIFE (above)';
    expect(verdict([['N1_HEADERS', false], ['NO_MAINTENANCE', false, 'reboot required']])).toBe(`SB4_NOT_DONE: DRAINED_PATH, and BAD too: NO_MAINTENANCE: ${restart}`);
    expect(verdict([['N1_HEADERS', false], ['GATE_ROWS_N1', false], ['NO_MAINTENANCE', false, 'reboot required'], ['LIFECYCLE_FILES', false]]))
      .toBe(`SB4_NOT_DONE: DRAINED_PATH, and BAD too: GATE_ROWS_N1 NO_MAINTENANCE LIFECYCLE_FILES: ${reviews}; NO_MAINTENANCE: ${restart}`);
    expect(verdict([['N1_HEADERS', true], ['NO_MAINTENANCE', false, 'reboot required']], 'NOT_READY')).toBe(`SB4_NOT_DONE: NOT_READY, BAD: NO_MAINTENANCE: ${restart}`);
    expect(verdict([['N1_HEADERS', true], ['GATE_ROWS_N1', false], ['NO_MAINTENANCE', false, 'reboot required']], 'NOT_READY')).not.toContain('stop and ask');
    // The block's own comment says which verdicts go on, REBOOT='later' included.
    expect(sb4[2]).toBe("# SB4: the release check. SIDE_BY_SIDE goes on, and so does NOT_READY whose only BAD checks are the restart flag, with REBOOT='later', and a switched-off gate this upload does without; DRAINED_PATH and every other NOT_READY stop here.");
    // Beside a real stop (DISK, MEMORY) there is no such sentence: that stop is read as a stop.
    expect(verdict([['N1_HEADERS', true], ['DISK', false], ['NO_MAINTENANCE', false, 'reboot required']], 'NOT_READY')).toBe(`SB4_NOT_DONE: NOT_READY, BAD: DISK NO_MAINTENANCE: ${waits}`);
    expect(verdict([['N1_HEADERS', false], ['MEMORY', false], ['NO_MAINTENANCE', false, 'reboot required']])).toBe(`SB4_NOT_DONE: DRAINED_PATH, and BAD too: MEMORY NO_MAINTENANCE: ${waits}`);
    // MT1's flag is not a restart: no sentence, and REBOOT=later does not pass it.
    for (const reboot of ['', 'later']) {
      expect(verdict([['N1_HEADERS', true], ['NO_MAINTENANCE', false, 'maintenance pending, reboot required']], 'NOT_READY', reboot)).toBe(`SB4_NOT_DONE: NOT_READY, BAD: NO_MAINTENANCE: ${waits}`);
      expect(verdict([['N1_HEADERS', true], ['NO_MAINTENANCE', false, 'maintenance pending']], 'NOT_READY', reboot)).toBe(`SB4_NOT_DONE: NOT_READY, BAD: NO_MAINTENANCE: ${waits}`);
    }
    // With REBOOT=later the restart flag alone is not counted, and SB4 says so: SB4_DONE on the side-by-side path, the
    // expected line on the drained path (naming what it did not count); any other BAD check still stops.
    const notCounted = 'NO_MAINTENANCE: reboot required is not counted (REBOOT=later: the owner goes on with the restart still owed)';
    expect(verdict([['N1_HEADERS', true], ['NO_MAINTENANCE', false, 'reboot required']], 'NOT_READY', 'later')).toBe(`${notCounted}\nSB4_DONE_REACHED`);
    expect(verdict([['N1_HEADERS', false], ['NO_MAINTENANCE', false, 'reboot required']], 'DRAINED_PATH', 'later'))
      .toBe(`${notCounted}\nSB4_NOT_DONE: DRAINED_PATH (expected on a drained upload): no other check is BAD but NO_MAINTENANCE (reboot required), not counted (REBOOT=later): use "Drained upload on the template layout"`);
    expect(verdict([['N1_HEADERS', true], ['DISK', false], ['NO_MAINTENANCE', false, 'reboot required']], 'NOT_READY', 'later')).toBe(`${notCounted}\nSB4_NOT_DONE: NOT_READY, BAD: DISK: ${waits}`);
    expect(verdict([['N1_HEADERS', false], ['GATE_ROWS_N1', false], ['NO_MAINTENANCE', false, 'reboot required']], 'DRAINED_PATH', 'later')).toBe(`${notCounted}\nSB4_NOT_DONE: DRAINED_PATH, and BAD too: GATE_ROWS_N1: ${waits}`);
    // Without the flag, REBOOT=later changes nothing.
    expect(verdict([['N1_HEADERS', false], ['CURRENT_PINNED', true]], 'DRAINED_PATH', 'later')).toBe(drained);
    expect(verdict([['N1_HEADERS', true], ['NO_MAINTENANCE', true, 'none']], 'SIDE_BY_SIDE')).toBe('SB4_DONE_REACHED');
    // The guide and the owner's runbook say how to go on, how to restart first, and where to read whether the server restarts by itself.
    const sb4Text = sectionOf(guide, guide.split('\n').find(line => line.startsWith('### SB4. '))!).replace(/\s+/g, ' ');
    expect(sb4Text).toContain("**To go on**, run SB4 again with `REBOOT='later'` at its top.");
    expect(sb4Text).toContain('`SB4_DONE` on the side-by-side path (then SB5)');
    expect(sb4Text).toContain('the lifecycle guide\'s "Boot sequence" (`deploy/preview-lifecycle/v1/README.md`): no runner starts by itself, during a drain SB14b starts the runners again');
    expect(sb4Text).toContain('`apt-config shell AR Unattended-Upgrade::Automatic-Reboot` (read-only)');
    // After a planned restart (this one) no runner starts by itself: the unit of point 4 starts one only after an unplanned restart.
    expect(read('deploy/preview-lifecycle/v1/README.md')).toContain('4. **The runner starts by itself only after an unplanned restart, and only when every check passes.**');
    const ms = read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ');
    expect(ms).toContain("To go on, type `later` between the quotes of `REBOOT=''` at the top of SB4 and run it again");
    expect(ms).toContain('`apt-config shell AR Unattended-Upgrade::Automatic-Reboot` (it changes nothing)');
    // The flag is read by the release check alone: the switch reads only MT1's flag.
    expect(read('deploy/preview-lifecycle/v1/release-switch.mjs')).not.toContain('reboot-required');
    expect(read('deploy/preview-lifecycle/v1/release-check.mjs')).toContain("export const REBOOT_REQUIRED_PATH = '/run/reboot-required';");
  });

  it('SB4, while a gate is switched off: the new release\'s own check is asked once more with the upload\'s proposal, and only its good answer lets SB4 go on', () => {
    const sb4 = scriptOf('SB4').lines;
    const from = sb4.findIndex(line => line.startsWith('NM=')), to = sb4.indexOf('esac', sb4.findIndex(line => line.startsWith('case "$(jq -r .verdict')));
    const first = (state = 'nanogpt: halted') => `skipped by its own switch (boot drop-in out): ${state}; pin rX first, so the check can read whether the version in force seats their AIs`;
    const good = 'the others active; skipped by its own switch (boot drop-in out): nanogpt: halted; version 50 seats none of their AIs, and the plan of rX keeps its seats';
    const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
    const answer = (gates: { ok: boolean; detail: string }) => JSON.stringify({ event: 'PREVIEW_RELEASE_CHECK', verdict: 'NOT_READY', checks: [{ name: 'GATES_ACTIVE', ...gates }] });
    /** SB4 from its reading of the check on: `detail` is the running release's GATES_ACTIVE line, `second` what the new release's copy prints. */
    const sb4After = (path: string, detail: string | null, second: string, others: Array<[string, boolean]> = [], code = 0) => bash(['set -euo pipefail',
      "REBOOT=''; LABEL=rX; CAPI=/capi; ART=/art; OART=/oart; L=/installed",
'ASKED=$(mktemp)', `lc() { echo "asked $L/$1 \${*:2}" > "$ASKED"; printf '%s\\n' ${quoted(second)}; return ${code}; }`,
      `OUT=${quoted(JSON.stringify({ event: 'PREVIEW_RELEASE_CHECK', verdict: path, checks: [{ name: 'N1_HEADERS', ok: path !== 'DRAINED_PATH', detail: '' }, { name: 'GATES_ACTIVE', ok: detail === null, detail: detail ?? 'both active' }, ...others.map(([name, ok]) => ({ name, ok, detail: '' }))] }))}`,
      ...sb4.slice(from, to + 1), 'echo SB4_DONE_REACHED', 'echo "$(cat "$ASKED") from $L"']).split('\n');
    const waits = 'on the first run GATE_ROWS_N1 and LIFECYCLE_FILES wait for GRR and LIFE (above); anything else: stop and ask';
    // Side by side: SB4_DONE. It asked the new release's folder with SB3's proposal, and the installed folder is lc's again after it.
    expect(sb4After('NOT_READY', first(), answer({ ok: true, detail: good }), [], 2)).toEqual([`OK  GATES_ACTIVE, asked with the plan of this upload: ${good}`, 'SB4_DONE_REACHED',
      'asked /capi/dialectical-engine/deploy/preview-lifecycle/v1/release-check.mjs check --label rX --older-manifest /oart/candidate-api-source.json --newer-manifest /art/candidate-api-source.json --proposal /art/register-proposal.json from /installed']);
    // Drained: the one expected stop of the day, and only when nothing else is BAD.
    expect(sb4After('DRAINED_PATH', first(), answer({ ok: true, detail: good })).at(-1)).toBe('SB4_NOT_DONE: DRAINED_PATH (expected on a drained upload): no other check is BAD: use "Drained upload on the template layout"');
    expect(sb4After('DRAINED_PATH', first(), answer({ ok: true, detail: good }), [['DISK', false]]).at(-1)).toBe(`SB4_NOT_DONE: DRAINED_PATH, and BAD too: DISK: ${waits}`);
    // The new release's check says no, refuses, prints no JSON, or answers for another release or another question: SB4 stops on GATES_ACTIVE.
    for (const second of [answer({ ok: false, detail: 'the plan changes which AIs can be seated: previewLineUpPolicy' }), JSON.stringify({ event: 'PREVIEW_RELEASE_CHECK_REFUSED', reason: 'PROPOSAL_UNREADABLE' }),
      'node: not found', '', answer({ ok: true, detail: good.replace('rX', 'rY') }), answer({ ok: true, detail: 'both active' })]) {
      const out = sb4After('NOT_READY', first(), second, [], 1);
      expect(out.at(-1), second).toBe(`SB4_NOT_DONE: NOT_READY, BAD: GATES_ACTIVE: ${waits}`);
    }
    // Any other line of the running release's check is no such case: nothing is asked, and SB4 stops as before.
    for (const detail of ['deepinfra: halted', 'nanogpt: halted', first().replace('rX', 'rY'), 'skipped by its own switch (boot drop-in out): nanogpt: halted; version 50 needs them: SETTINGS_GATE_UNANSWERED:nanogpt']) {
      expect(sb4After('NOT_READY', detail, answer({ ok: true, detail: good })), detail).toEqual([`SB4_NOT_DONE: NOT_READY, BAD: GATES_ACTIVE: ${waits}`]);
    }
    expect(sb4After('SIDE_BY_SIDE', null, answer({ ok: true, detail: good })).slice(0, 1)).toEqual(['SB4_DONE_REACHED']);
    // The words the script waits for are the check's own (release-check.mjs), and the owner's runbook names both lines.
    const tool = read('deploy/preview-lifecycle/v1/release-check.mjs');
    expect(tool).toContain('seats none of their AIs, and the plan of ${label} keeps its seats`');
    expect(tool).toContain('const left = `skipped by its own switch (boot drop-in out): ${skipped.join(\', \')}`;');
    expect(tool).toContain('; pin ${label} first, so the check can read');
    expect(read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ')).toContain('the second must be `OK GATES_ACTIVE, asked with the plan of this upload: …`');
    // An answer that could not be read is asked for once more; and the guide says what the question leaves on the server, and who can read it.
    const text = sectionOf(guide, guide.split('\n').find(line => line.startsWith('### SB4. '))!).replace(/\s+/g, ' ');
    expect(text).toContain('`SETTINGS_GATES_NEEDED_UNREAD` means that the answer could not be read, for example because the database did not answer for a moment: run SB4 once more; the same reason again: ask.');
    expect(text).toContain('`/opt/debateai-v3-preview/artifacts/lifecycle-current-<old label>/settings-rollback-<UTC>-seatable-env.json`');
    expect(text).toContain("It holds no key: the site itself does not start with anything else in that setting. It is root's, and the database account's group may read it (0640)");
    const settings = read('deploy/preview-lifecycle/v1/settings-version.mjs');
    expect(settings).toContain('const path = `${folder}/settings-rollback-${utcStamp(io.now())}-seatable-env.json`;');
    expect(settings).toContain('export const HANDOVER_MODE = 0o640;');
  });

  it('DR5 says what SB4 run again does after RELEASE_LOCK_INVALID: with the lock full it changes nothing; past the room check it is a stop', () => {
    const dr5 = sectionOf(guide, guide.split('\n').find(line => line.startsWith('#### DR5. '))!).replace(/\s+/g, ' ');
    expect(dr5).not.toContain('which only reads');
    expect(dr5).toContain('run SB4 again. With the lock full it stops before the release check, changes nothing and names the retired release to archive; if it goes past the room check instead (it then runs the release check again and rewrites its two files in `$S`), stop and ask.');
    // SB4 writes those two files only after its room check, which stops on a full lock.
    const sb4 = scriptOf('SB4').lines;
    const room = sb4.findIndex(line => line === 'echo "release lock: $NL of $MX releases, room for $LABEL"');
    expect(room).toBeGreaterThan(0);
    for (const file of ['> "$S/release-check.json"', '> "$S/lifecycle-files.txt"']) expect(sb4.findIndex(line => line.includes(file)), file).toBeGreaterThan(room);
  });
});

// The result policy comes into a version, or goes out of it, by one word at the publish step; ENDGAMEPOLICY reads back what the version does.
describe('the result policy in the upload\'s own settings version: ENDGAMEPOLICY', async () => {
  const START = '## The result policy in the upload\'s own settings version';
  const ROOT = resolve(import.meta.dirname, '../..');
  const NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
  const section = sectionOf(guide, START);
  const shape = await import('../../packages/register/src/debate-shape-policy.js');
  const BASE = shape.debateShapePolicyStartValues();
  const lines = (() => {
    const found = blocksOf(section).filter(block => block.lines.some(line => line.startsWith('# ENDGAMEPOLICY: ')));
    expect(found).toHaveLength(1);
    return [...found[0]!.lines];
  })();

  it('sits right after the step before Start and before the transition; a script of the runbook\'s form', () => {
    const headings = guide.split('\n').filter(line => line.startsWith('## '));
    expect(headings.indexOf(START)).toBe(headings.indexOf('## The step before Start, switched on in the upload') + 1);
    expect(headings.indexOf(TRANSITION)).toBe(headings.indexOf(START) + 1);
    expect(lines.slice(0, 2)).toEqual(['set -euo pipefail', NAMES_LINE]);
    expect(lines.at(-1)).toBe('echo ENDGAMEPOLICY_DONE');
    for (const line of lines) {
      for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], line).toBe('ENDGAMEPOLICY');
      if (line.includes('_NOT_DONE')) expect(line, line).toMatch(/exit 1/);
    }
    expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status).toBe(0);
  });

  it('reads the row from the proposal, else the active version\'s; on with the code\'s own values, off when it was not switched on or no shape is in force', () => {
    const run = (proposalRow: unknown, activeRow: unknown, database = true) => {
      const dir = mkdtempSync(join(tmpdir(), 'guide-resultpolicy-'));
      try {
        for (const folder of ['S', 'art', 'capi']) mkdirSync(join(dir, folder));
        symlinkSync(ROOT, join(dir, 'capi', 'dialectical-engine'));
        writeFileSync(join(dir, 'S', 'active-before'), '23\n');
        writeFileSync(join(dir, 'active-row.json'), activeRow === null ? '' : JSON.stringify(activeRow));
        writeFileSync(join(dir, 'art', 'register-proposal.json'), JSON.stringify({ delta: [{ rowKey: 'nodeRuntimeVersion', oldValueJsonText: '{}', newValueJsonText: '{}' },
          ...(proposalRow === null ? [] : [{ rowKey: 'debateShapePolicy', oldValueJsonText: JSON.stringify(BASE), newValueJsonText: JSON.stringify(proposalRow) }])] }));
        // The scratch folder and this Node reach the shell as the variables D and NODE_BIN, never as text written into the script.
        const body = lines.slice(2).map(line => line.replaceAll(NODE, '"$NODE_BIN"'));
        const out = spawnSync('bash', ['-c', ['set -euo pipefail', 'S="$D/S"; ART="$D/art"; CAPI="$D/capi"',
          database ? 'psqlq() { cat "$D/active-row.json"; }' : 'psqlq() { return 2; }', ...body].join('\n')],
        { encoding: 'utf8', env: { ...process.env, D: dir, NODE_BIN: process.execPath } });
        return out.stdout.trim().split('\n');
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const withResults = { ...BASE, endGameAttackers: shape.END_GAME_ATTACKERS_START };
    expect(run(withResults, null).at(-1)).toBe('ENDGAMEPOLICY_DONE');
    expect(run(withResults, null).at(-2)).toMatch(/^results: on under the upload's version from the switch \(SB13 or DR6; .*from the proposal\)$/);
    expect(run(null, withResults).at(-2)).toMatch(/^results: on under the upload's version from the switch \(SB13 or DR6; .*from the version 23, carried\)$/);
    expect(run(null, null).at(-2)).toMatch(/^results: off under the upload's version \(no debate shape in force/);
    expect(run(null, { ...BASE, enabled: false }).at(-1)).toBe('ENDGAMEPOLICY_DONE');
    // Not switched on: said in words, and no stop.
    expect(run(BASE, null)).toEqual(["results: off under the upload's version (not switched on: ENDGAME was not on; from the proposal)", 'ENDGAMEPOLICY_DONE']);
    expect(run(null, BASE)).toEqual(["results: off under the upload's version (not switched on: ENDGAME was not on; from the version 23, carried)", 'ENDGAMEPOLICY_DONE']);
    // Release guide round (E2, E3): the owner's own counts are printed and pass; the owner's off switch passes as off; a count out of
    // range is a stop; a database that does not answer is a NOT_DONE line, never a bare exit.
    const owned = run({ ...BASE, endGameAttackers: { ...shape.END_GAME_ATTACKERS_START, plus: 3 } }, null);
    expect(owned.at(-1)).toBe('ENDGAMEPOLICY_DONE');
    expect(owned.at(-2)).toMatch(/testers per plan Free 0, Plus 3, Pro 3, Max 3, Premium 3, the owner's own counts; from the proposal\)$/);
    expect(run(withResults, null).at(-2)).toContain("Free 0, Plus 2, Pro 3, Max 3, Premium 3, this release's start values;");
    // The line the stop list tells the operator to look for is the one this script prints.
    expect(section.replace(/\s+/gu, ' ')).toContain(`It prints \`${run(withResults, null).at(-2)}\`.`);
    for (const off of [run({ ...BASE, endGame: false }, null), run(null, { ...withResults, endGame: false })]) {
      expect(off.at(-2)).toMatch(/^results: off by the owner's setting under the upload's version/);
      expect(off.at(-1)).toBe('ENDGAMEPOLICY_DONE');
    }
    expect(run({ ...BASE, endGameAttackers: { ...shape.END_GAME_ATTACKERS_START, plus: 4 } }, null).at(-1)).toMatch(/^ENDGAMEPOLICY_NOT_DONE: .*one count per plan from 0 to 3/);
    const down = run(null, withResults, false);
    expect(down.at(-1)).toMatch(/^ENDGAMEPOLICY_NOT_DONE: the active version 23's debate shape row could not be read \(the database did not answer\)/);
  }, 120_000);

  it('stands in the table of the steps, right before SB4; and the check an upload with results on adds, right after SB10', () => {
    const table = sideBySide.split('\n').filter(line => line.startsWith('| '));
    const at = (step: string) => table.findIndex(line => line.startsWith(`| ${step} |`));
    expect(at('ENDGAMEPOLICY')).toBe(at('SB4') - 1);
    expect(at('ENDGAMEPOLICY')).toBeGreaterThan(at('SB3'));
    expect(table[at('ENDGAMEPOLICY')]).toContain('with `ENDGAME=\'on\'` it must say on ("The result policy in the upload\'s own settings version")');
    expect(at('SITECHECK')).toBe(at('SB10') + 1);
    expect(at('SITECHECK')).toBe(at('SB11') - 1);
    expect(table[at('SITECHECK')]).toContain('only with `ENDGAME=\'on\'`: the check of the upload\'s own settings version, before SB11; it must say `verdict PASS`');
    // The place the row names holds the script.
    const place = sectionOf(guide, '### The first upload with this change (T+1)');
    const point = place.indexOf('\n4. **After SB10 (the new release is pinned) and before SB11:');
    expect(point).toBeGreaterThan(0);
    expect(place.slice(point)).toContain('SITECHECK_NOT_DONE');
  });

  it('is named from SB3 and SB4, which point at it by name', () => {
    expect(sectionOf(guide, '### SB3. The register plan and its proposal, in the new release\'s own native-plan file')).toContain('ENDGAMEPOLICY');
    expect(sectionOf(guide, '### SB4. The release check (read-only)')).toContain('Run ENDGAMEPOLICY ("The result policy in the upload\'s own settings version") first, right after SB3');
  });
});

// Final review E1 (release guide round): before WB2, a printed, read-only count of the unfinished debates that build a result, since the
// release before's estimate cannot read their receipts and would refuse every new question until they end.
describe('the way back while a result debate is unfinished: WBCOUNT, before WB2', async () => {
  const { ONE_COMPANY_RECEIPT_MEMBER } = await import('../../packages/budget/src/index.js');
  const ROOT = resolve(import.meta.dirname, '../..');
  const NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
  const section = sectionOf(guide, '### The way back, side by side');
  const shapeV2 = await import('../../packages/register/src/debate-shape-v2.js');
  const estimate = await import('../../apps/api/src/preview-budget-estimate.js');
  const lines = (() => {
    const found = blocksOf(section).filter(block => block.lines.some(line => line.startsWith('# WBCOUNT: ')));
    expect(found).toHaveLength(1);
    return [...found[0]!.lines];
  })();

  it('stands before WB2, in the table and in the text; a script of the runbook\'s form with both end lines', () => {
    expect(section.indexOf('# WBCOUNT: ')).toBeGreaterThan(-1);
    expect(section.indexOf('# WBCOUNT: ')).toBeLessThan(section.indexOf('# WB2: '));
    // No new question first: before the count, a question asked meanwhile would only start the wait again.
    const row = section.split('\n').find(line => line.startsWith('| after SB13 (the new release is current) |'))!;
    const order = [row.indexOf('PWON'), row.indexOf('ASKS_CLOSE'), row.indexOf('WBCOUNT'), row.indexOf('WB2')];
    expect(order.every(at => at > 0), row).toBe(true);
    expect([...order].sort((one, other) => one - other)).toEqual(order);
    expect(section.indexOf('ASKS_CLOSE')).toBeLessThan(section.indexOf('WBCOUNT'));
    expect(lines.slice(0, 2)).toEqual(['set -euo pipefail', NAMES_LINE]);
    expect(lines.at(-1)).toBe('echo WBCOUNT_DONE');
    for (const line of lines) {
      for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], line).toBe('WBCOUNT');
      if (line.includes('_NOT_DONE')) expect(line, line).toMatch(/exit 1/);
    }
    expect(lines.some(line => line.includes('WBCOUNT_NOT_DONE: $N debate(s) that the release before may not read are still running: wait and run this step again')
      && line.includes('do not go back while one is running') && line.includes('every new question is refused until they end; nothing is lost'))).toBe(true);
    expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status).toBe(0);
  });

  it('only reads: the line, the unfinished debates and the failed ones; no write, no unit, no switch', () => {
    const body = lines.slice(2).join('\n');
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE)\b/u);
    expect(body).not.toMatch(/systemctl|release-switch|settings-version\.mjs|\brm\b|\bmv\b|\bcp\b|>\s*"?\$/u);
    expect(body.match(/psqlq "/g)).toHaveLength(3);
    // The line is read before the count: a question that starts in between is then in one of the two.
    expect(body.indexOf('core.run_waiting_v')).toBeLessThan(body.indexOf('AS held WHERE'));
  });

  it('names the receipt by this release\'s code and holds what the release before\'s estimate holds; 0 passes, else a stop', () => {
    expect(estimate.PREVIEW_UNFINISHED_RUNS_SQL).toMatch(/\s+ORDER BY late_try\s+LIMIT \d+\s*$/u);
    // The story window it types is the estimate's own (the constant is module-private: read from the source).
    const source = readFileSync(join(ROOT, 'apps/api/src/preview-budget-estimate.ts'), 'utf8');
    expect(source).toContain('const PREVIEW_STORY_HOLD_WINDOW_SECONDS = 3600;');
    expect(source).toContain('PREVIEW_UNFINISHED_RUNS_SQL, [true, PREVIEW_STORY_HOLD_WINDOW_SECONDS]');
    // `names`: the list a release's own code prints, in place of this release's.
    // `waiting`: the questions in line; `count`: the debates that still run; `paused` and `failed`: how many, and their ids.
    const run = (count: string, names?: string, waiting = '0', paused = '0 -', failed = '0 -') => {
      const dir = mkdtempSync(join(tmpdir(), 'guide-wbcount-'));
      try {
        for (const folder of ['capi', 'ocapi']) mkdirSync(join(dir, folder));
        symlinkSync(ROOT, join(dir, 'ocapi', 'dialectical-engine'));
        if (names === undefined) symlinkSync(ROOT, join(dir, 'capi', 'dialectical-engine'));
        else {
          const registerSource = join(dir, 'capi', 'dialectical-engine', 'packages', 'register', 'src');
          mkdirSync(registerSource, { recursive: true });
          symlinkSync(join(ROOT, 'node_modules'), join(dir, 'capi', 'dialectical-engine', 'node_modules'));
          writeFileSync(join(registerSource, 'debate-shape-v2.ts'), `export const FORMULAS_NEW_TO_THIS_RELEASE: readonly string[] = ${names};\n`);
        }
        // The scratch folder, this Node and the count reach the shell as variables, never as text written into the script.
        const body = lines.slice(2).map(line => line.replaceAll(NODE, '"$NODE_BIN"'));
        const out = spawnSync('bash', ['-c', ['set -euo pipefail', 'CAPI="$D/capi"; OCAPI="$D/ocapi"',
          'psqlq() { case "$1" in "SELECT count(*) FROM core.run_waiting_v") [ "$WAITING" != down ] || return 2; echo "$WAITING"; return 0;; "SELECT count(*)||"*) printf \'%s\' "$1" > "$D/failed.sql"; [ "$FAILED" != down ] || return 2; echo "$FAILED"; return 0;; esac; printf \'%s\' "$1" > "$D/query.sql"; [ "$COUNT" != down ] || return 2; echo "$COUNT $PAUSED"; }',
          ...body].join('\n')],
        { encoding: 'utf8', env: { ...process.env, D: dir, NODE_BIN: process.execPath, COUNT: count, WAITING: waiting, PAUSED: paused, FAILED: failed } });
        const queryOf = (name: string) => { try { return readFileSync(join(dir, name), 'utf8'); } catch { return ''; } };
        return { out: out.stdout.trim().split('\n'), status: out.status, query: queryOf('query.sql'), failed: queryOf('failed.sql') };
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const none = run('0');
    expect(none.status).toBe(0);
    const NONE_PAUSED = 'debates that the release before may not read and are paused at their person\'s month limit: 0';
    expect(none.out).toEqual(['questions waiting in line: 0', 'debates that the release before may not read and are still running: 0', NONE_PAUSED, 'WBCOUNT_DONE']);
    const held = estimate.PREVIEW_UNFINISHED_RUNS_SQL.replace(/\s+ORDER BY late_try\s+LIMIT \d+\s*$/u, '')
      .replaceAll('$1::boolean', 'true').replaceAll('$2::integer', '3600').replace(/\s+/gu, ' ').replace('SELECT ', 'SELECT run.run_id AS held_run, ');
    // The old release's query hands over the whole record, so the member is read there as the formula is; the debate's id is added for its pause.
    expect(held).toMatch(/^SELECT run\.run_id AS held_run, run\.envelope_basis, .* FROM core\.run AS run WHERE /u);
    const ofThem = (from: string) => `${from}.envelope_basis->>'formula_version' IN (${shapeV2.FORMULAS_NEW_TO_THIS_RELEASE.map(name => `'${name}'`).join(', ')}) OR ${from}.envelope_basis->'${ONE_COMPANY_RECEIPT_MEMBER}' = 'true'::jsonb`;
    expect(none.query).toContain(` AS paused FROM (${held}) AS held WHERE ${ofThem('held')}) AS one`);
    expect(none.failed).toContain(`(${ofThem('run')}) AND EXISTS (`);
    expect(none.query).toContain("IN ('DR-185-shape-v2-end-game')");
    // Every name in the release's list is counted, not the first alone; a list that is empty or holds anything but receipt names is a stop
    // before the database is asked.
    expect(run('0', '["DR-1-one", "DR-2-two"]').query).toMatch(/ IN \('DR-1-one', 'DR-2-two'\) OR held\.envelope_basis->'one_company' = 'true'::jsonb\) AS one$/u);
    for (const names of ['[]', '["DR-1-one", "x\') OR (\'1\'=\'1"]', '["DR-1 one"]']) {
      const refused = run('0', names);
      expect([refused.status, refused.query]).toEqual([1, '']);
      expect(refused.out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: this release's code did not print/);
    }
    const two = run('2');
    expect(two.status).toBe(1);
    expect(two.out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: 2 debate\(s\) that the release before may not read are still running: wait and run this step again/);
    // A paused debate has no end of its own: printed apart with its id, and a stop that never says to wait.
    const paused = run('0', undefined, '0', '2 aaa,bbb');
    expect(paused.status).toBe(1);
    expect(paused.out.slice(1, 3)).toEqual(['debates that the release before may not read and are still running: 0',
      'debates that the release before may not read and are paused at their person\'s month limit: 2 (aaa,bbb)']);
    expect(paused.out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: 2 debate\(s\) .* are paused at their person's month limit: waiting does not end a pause, only that person's Continue does\. Do not go back: ask the owner\./);
    // Pressed there, Continue makes the release before fail the debate: the line never invites it.
    expect(paused.out.at(-1)).toMatch(/ Gone back anyway: every new question is refused until they have ended; nobody presses Continue on them while the release before serves$/);
    expect(paused.out.at(-1)).not.toMatch(/run this step again|seven hours/u);
    // With one of each, both numbers are on the screen, and the running one is waited for first.
    const mixed = run('1', undefined, '0', '1 aaa');
    expect(mixed.out).toContain('debates that the release before may not read and are paused at their person\'s month limit: 1 (aaa)');
    expect(mixed.out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: 1 debate\(s\) .* are still running/);
    // Failed ones stop nothing; their ids are named, for nobody may press Continue on one meanwhile.
    const broken = run('0', undefined, '0', '0 -', '1 ccc');
    expect([broken.status, broken.out.at(-1)]).toEqual([0, 'WBCOUNT_DONE']);
    expect(broken.out).toContain('note: 1 failed debate(s) that the release before may not read; nobody presses Continue on one while it serves: ccc');
    expect(run('0', undefined, '0', '0 -', 'down').out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: the database did not answer/);
    expect(run('0', undefined, '0', 'x -').out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: a count is unreadable/);
    // Questions in line never stop a way back (a line can stand for weeks, and nothing in it starts when the new release is broken): a note alone.
    const inLine = run('0', undefined, '3');
    expect(inLine.status).toBe(0);
    expect(inLine.out).toEqual(['questions waiting in line: 3', 'debates that the release before may not read and are still running: 0', NONE_PAUSED,
      'note: 3 question(s) wait in line; one may start by itself while WB2 runs. If the old release cannot read it, every new question is refused until that debate ends; nothing is lost',
      'WBCOUNT_DONE']);
    // The debates alone decide: with one unfinished it is a stop, whatever the line holds.
    const both = run('2', undefined, '3');
    expect(both.status).toBe(1);
    expect(both.out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: 2 debate\(s\)/);
    // A line that cannot be read is still a stop: no answer, or an answer that is no number.
    const garbled = run('0', undefined, 'x');
    expect(garbled.status).toBe(1);
    expect(garbled.out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: a count is unreadable \(x, 0 0 -, 0 -\)/);
    const unread = run('0', undefined, 'down');
    expect(unread.status).toBe(1);
    expect(unread.out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: the database did not answer/);
    const down = run('down');
    expect(down.status).toBe(1);
    expect(down.out.at(-1)).toMatch(/^WBCOUNT_NOT_DONE: the database did not answer/);
  }, 120_000);
});

// The end game, stage 1 (Task 17): what the guide says of a way back and of the upload, held to the code and to MAIN-SITE.md.
describe('the end game in the guide: the way back, what people and the team see', async () => {
  const ROOT = resolve(import.meta.dirname, '../..');
  const wayBackSection = sectionOf(guide, '### The way back, side by side');
  const policy = sectionOf(guide, '## The result policy in the upload\'s own settings version');
  /** The script's own words, whatever its end: a stop is read, never thrown. */
  const shell = (lines: string[]) => String(spawnSync('bash', ['-c', lines.join('\n')], { encoding: 'utf8' }).stdout).trim();
  const flat = (text: string) => text.replace(/\s+/gu, ' ');
  const mainSite = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
  const shapeV2 = await import('../../packages/register/src/debate-shape-v2.js');

  it('new questions stop before the count: PWON, ASKS_CLOSE, WBCOUNT, WB2, then open again, each a real step', () => {
    const steps = sectionOf(guide, '### The way back, side by side').slice(wayBackSection.indexOf('**After SB13, in this order.**'));
    const at = ['1. **PWON', '2. **ASKS_CLOSE', '3. **WBCOUNT', '4. **WB2', '5. **Open again'].map(step => steps.indexOf(step));
    expect(at.every(place => place > 0), JSON.stringify(at)).toBe(true);
    expect([...at].sort((one, other) => one - other)).toEqual(at);
    expect(steps.indexOf('5. **Open again')).toBeLessThan(steps.indexOf('# WB1: '));
    for (const step of ['PWON', 'ASKS_CLOSE', 'ASKS_OPEN', 'PWOFF1', 'PWOFF2']) expect(mainSite, step).toContain(`\n# ${step}: `);
    // ASKS_CLOSE reads the main site's names file, which refuses while a release drains: the guide says so and what holds then.
    expect(mainSite).toContain('NAMES_NOT_DONE: a release is staged or draining');
    expect(steps).toContain('NAMES_NOT_DONE: a release is staged or draining');
    expect(flat(steps)).toContain('the team asks nothing');
    // A pause has no end of its own, and the first question after going back shows whether the site takes one.
    expect(flat(steps)).toContain('A debate that keeps running ends within seven hours; one that stops at its person\'s month limit ends only after that person presses Continue.');
    expect(flat(steps)).toContain('**When WBCOUNT stops because of a paused debate, waiting does not help.** Ask the owner');
    expect(flat(steps)).toContain('someone of the team asks one question, to see that the site takes it. If the site answers "A model this debate needs cannot be reached right now. Please try again in a minute."');
    expect(read('apps/api/src/preview-budget-estimate.ts')).toContain('"A model this debate needs cannot be reached right now. Please try again in a minute."');
    expect(guide).not.toMatch(/seven\s+hours\s+at\s+most/u);
  });

  it('WBCOUNT reads the code\'s list, and the guide names no receipt by hand', () => {
    expect(scriptOf('WBCOUNT').lines.join('\n')).toContain('FORMULAS_NEW_TO_THIS_RELEASE');
    expect(guide).not.toContain('DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION');
    for (const name of shapeV2.FORMULAS_NEW_TO_THIS_RELEASE) expect(guide).not.toContain(name);
  });

  it('says what a person sees while the release before is live', () => {
    const told = flat(wayBackSection);
    expect(told).toContain('**What people see while the release before is live.**');
    for (const words of ['shows the headline, the short summary and the paths', 'no "carry on"', 'is not shown there until the new release serves again',
      'Only when there is no summary, or when a dig has written the answer again', 'the whole text under "Read the whole answer"',
      'health, law or money', 'without the advice line',
      '**Some reports and public pages made by the new release cannot be read there,** with results off too', 'all of them are back when the new release serves again',
      '**Two kinds of private report read there as "This report could not be written. You can write it again.":** one whose PDF has a graphic',
      'The public page of a debate argued by the AIs of one company does not open at all',
      '**The public page of a debate argued by the AIs of one company cannot be opened there, and is not in the public list.**',
      '**A public report with the grey mark is missing from its page,**', 'it writes a new report, which is charged']) expect(told, words).toContain(words);
    // Both sentences it quotes are the release before's (78fcd1745), which serves the page then; the first reads otherwise in this release.
    expect(told).toContain('"This was made by a newer version of the site. Reload the page, or try again in a few minutes."');
    expect(JSON.parse(read('apps/ui/messages/en/v4.json'))['v4.investigation.failed']).toBe('This report could not be written. You can write it again.');
    // Its page draws the story's paths, so the guide never says there are none (Fix 1).
    expect(told).not.toMatch(/shows? no paths/u);
    // A question in line that that release itself starts: it cannot read any of the lines beside it (way-back-end-game.test.ts), not the wish alone.
    for (const sentence of ['A question that still waits in line and starts there starts as an ordinary debate, when it asked for a thing or is about health, law or money.',
      'That release cannot read any of the answers saved beside such a question.', 'What the person ticked or typed is still in the question\'s own words.',
      'What the AIs assumed, what the person cares about most, the wish for a thing and the health, law or money mark are dropped without a word, and they do not come back in that debate.'
    ]) expect(told, sentence).toContain(sentence);
    expect(told).not.toContain('The wish is dropped without a word');
  });

  it('says that questions not started yet and the data download go on working there (way-back-saved-questions.test.ts, saved-questions-finish.test.ts)', () => {
    const told = flat(wayBackSection);
    for (const sentence of ['The questions a person has not started yet open there with their paths and the person\'s answers, and "Download my data" works, also with a question left while its paths were still being written.',
      'Only "What should the answer give you?" is not among the questions shown there.', 'It is there again when the new release serves again, unless the person changed the question on that release meanwhile.'
    ]) expect(told, sentence).toContain(sentence);
    // The words of that question are the page's own sample of it.
    expect(read('tools/v4-mock-api/start-step.ts')).toContain('text: "What should the answer give you?"');
  });

  it('opening again: look first; the old release\'s files usually say open already, so no ASKS_OPEN and never ASKS_CLOSE', () => {
    const steps = wayBackSection.slice(wayBackSection.indexOf('**After SB13, in this order.**'));
    const open = steps.slice(steps.indexOf('5. **Open again'), steps.indexOf('**What people see while'));
    expect(open).toContain('`. /root/preview-archive/rNN-names.sh; grep -c \'^PREVIEW_ASKS_OPEN_TO=\' "$E/api-$OLABEL.env" "$E/runner-$OLABEL.env"`');
    expect(flat(open)).toContain('Then skip ASKS_OPEN, and do not run ASKS_CLOSE');
    expect(open.indexOf('Look first')).toBeLessThan(open.indexOf('Both end in 0: ASKS_OPEN'));
    expect(open).toContain('REVIEW_OPEN');
    // The new release's own files stay closed: said for the day the same release serves again, with the same look at its label.
    expect(flat(open)).toContain('If step 2 closed questions and this same new release serves again later');
    expect(open).toContain('`. /root/preview-archive/rNN-names.sh; grep -c \'^PREVIEW_ASKS_OPEN_TO=\' "$E/api-$LABEL.env" "$E/runner-$LABEL.env"`');
    expect(flat(open)).toContain('If both end in 0, run ASKS_OPEN');
    // What makes it true: ASKS_CLOSE edits the current release's two files alone, and ASKS_OPEN refuses on the line and names ASKS_CLOSE.
    expect(mainSite).toContain("Edits the current release's two files");
    expect(mainSite).toContain('! grep -q \'^PREVIEW_ASKS_OPEN_TO=\' "$A" "$RF" || { echo "ASKS_OPEN_NOT_DONE: already open: ASKS_CLOSE first"');
    expect(open).toContain('`already open: ASKS_CLOSE first`');
  });

  it('says what the steps do to questions in line, to the review window and to everyone outside, and until when a way back is possible', () => {
    const told = flat(wayBackSection);
    for (const words of ['shown as "not started"', 'starts by itself, whatever the password', 'That number does not stop you',
      'If the line is short and gets shorter, wait a few minutes', 'Otherwise go on', 'only the minutes WB2 takes are left', 'argued by the AIs of one company, because a release from before those debates cannot read their cost record',
      'that wait is not needed', 'closes the NETOPIA review window', 'everyone without the site password is shut out',
      '7.5 hours after WB2', 'Once the old release is archived (SB15) there is no switch back']) expect(told, words).toContain(words);
    expect(told).not.toContain('no outage');
    // Nothing in the guide makes an empty line a condition of going back.
    expect(told).not.toMatch(/both (?:its )?numbers|nobody (?:waits )?in line|no question (?:stands|waits) in line/u);
    expect(flat(guide)).not.toContain('Once the old release is retired there is no switch back');
    expect(mainSite).toContain('(they are recorded failed and shown as "not started")');
    // The 7.5 hours are the switch's own (27,000 s, said with SB13).
    expect(guide).toContain('switch + 27,000 s');
  });

  it('says how results come on and go off without an upload, that no gate is touched, and that the ask screen follows', async () => {
    const told = flat(policy);
    for (const sentence of ['One word at the publish step decides it, `--end-game`:',
      'So the first upload with this release comes up with results OFF unless `ENDGAME` says `on`.',
      '**Switching results on or off never needs an upload, and no gate is touched.**',
      'SV0, SV1 with `ENDGAME=\'on\'` (or `off`), the owner reads the one changed row, SV2, SV3, the owner\'s fresh yes, SV4, SV5.',
      '**The ask screen follows the settings.** With results off, the site does not ask "What should the answer give you?"',
      'While results were never on, no debate that builds a result exists, so WBCOUNT counts only the debates of one company\'s AIs.',
      'Those start with results off too,', 'it shows `PREVIEW_NATIVE_OPERATION_REFUSED`']) expect(told, sentence).toContain(sentence);
    // The refusal's own reason never reaches the screen.
    const { operatorRefusalLine } = await import('../../deploy/' + 'preview-auth-dev/v1/native-operator.mjs');
    expect(operatorRefusalLine(new Error('PREVIEW_REGISTER_SNAPSHOT_REFUSED: end-game-needs-debate-shape'))).toBe('PREVIEW_NATIVE_OPERATION_REFUSED\n');
    expect(guide).not.toContain('end-game-needs-debate-shape');
    expect(told).not.toMatch(/comes up with results on|No step of the upload can say off|does not reach the ask screen/iu);
    // What makes them true: the word alone changes the row, and the API asks the outcome question only under settings that write what it offers.
    const { endGamePolicyFor, policyWritesEndGame } = await import('../../packages/register/src/debate-shape-policy.js');
    const { debateShapePolicyStartValues } = await import('../../packages/register/src/index.js');
    const before = debateShapePolicyStartValues();
    expect(endGamePolicyFor(before, null)).toBe(before);
    expect([before, endGamePolicyFor(before, 'on'), endGamePolicyFor(endGamePolicyFor(before, 'on'), 'off')].map(policyWritesEndGame)).toEqual([false, true, false]);
    const api = read('apps/api/src/index.ts');
    const route = api.slice(api.indexOf('if (body.data.join_only === true) return reply.send(AskClarifyResponseSchema'));
    expect(route.slice(0, route.indexOf('return reply.send(answer)'))).toContain('await options.askClarify!.read(asker.ownerRef, question, pool.funding, madeFor, earlier, withOutcome, listener)');
    expect(read('apps/api/src/ask-clarify.ts')).not.toMatch(/policyWritesEndGame|endGameAttackers|debateShapePolicy/u);
    expect(api).toContain('return policyWritesEndGame((await admissionView()).debateShapePolicy);');
    expect(api).toContain('const withOutcome = body.data.with_outcome === true && await outcomeQuestionAsked();');
    expect(api).toContain('withOutcome: await outcomeQuestionAsked() });');
    // No gate file knows the new calls: neither switch needs a gate redeployed.
    const gates = readdirSync(join(ROOT, 'deploy/preview-gate'), { recursive: true, encoding: 'utf8' }).filter(name => /\.(?:ts|mjs|js|json|py)$/u.test(name));
    expect(gates.length).toBeGreaterThan(5);
    for (const name of gates) expect(read(join('deploy/preview-gate', name)), name).not.toMatch(/end.?game/iu);
  });

  it('SB3 and SV1 take the word, and SB3 stops a proposal that changes results without it', () => {
    const sb3 = scriptOf('SB3').lines, sv1 = guide.split('\n');
    expect(sb3.filter(line => line.startsWith("ENDGAME='' "))).toHaveLength(1);
    expect(sv1.filter(line => line.startsWith("ENDGAME='' "))).toHaveLength(2);
    expect(guide.split('${ENDGAME:+--end-game "$ENDGAME"}')).toHaveLength(3);
    const word = sb3.find(line => line.startsWith('case "$ENDGAME" in '))!, guard = sb3.findIndex(line => line.startsWith('[ "$ENDGAME" = on ] || jq -e '));
    expect(guard).toBeGreaterThan(sb3.findIndex(line => line.startsWith('OUT=$(nat "$ART/register-proposal.json")')));
    const pick = (value: string) => shell(['set -euo pipefail', `ENDGAME='${value}'`, word, 'echo TAKEN']);
    expect([pick(''), pick('on')]).toEqual(['TAKEN', 'TAKEN']);
    for (const bad of ['off', 'ON', 'yes']) expect(pick(bad)).toMatch(/^SB3_NOT_DONE: ENDGAME is on or empty/);
    const dir = mkdtempSync(join(tmpdir(), 'guide-end-game-'));
    try {
      const run = (value: string, oldRow: unknown, newRow: unknown) => {
        writeFileSync(join(dir, 'register-proposal.json'), JSON.stringify({ delta: [{ rowKey: 'nodeRuntimeVersion', oldValueJsonText: '{}', newValueJsonText: '{}' },
          ...(newRow === null ? [] : [{ rowKey: 'debateShapePolicy', oldValueJsonText: oldRow === null ? null : JSON.stringify(oldRow), newValueJsonText: JSON.stringify(newRow) }])] }));
        return shell(['set -euo pipefail', `ART='${dir}'; ENDGAME='${value}'`, sb3[guard]!, 'echo GUARD_PASSED']);
      };
      const TESTERS = { free: 0, plus: 2, pro: 3, max: 3, premium: 3 };
      const plain = { kind: 'DEBATE_SHAPE_POLICY' }, on = { ...plain, endGameAttackers: TESTERS };
      for (const [oldRow, newRow] of [[null, null], [plain, { ...plain, startStep: {} }], [on, { ...on, startStep: {} }], [null, plain]]) expect(run('', oldRow, newRow)).toBe('GUARD_PASSED');
      for (const [oldRow, newRow] of [[plain, on], [on, plain], [on, { ...on, endGame: false }], [null, on]]) expect(run('', oldRow, newRow)).toMatch(/^SB3_NOT_DONE: the proposal changes results although ENDGAME is empty/);
      expect(run('on', plain, on)).toBe('GUARD_PASSED');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('says what the switch does, what one company\'s debate says, and that the translations come first', () => {
    const told = flat(policy);
    for (const words of ['stops only new ones', 'writes the whole answer again', 'AIs of one company', 'until the page is loaded again',
      'are in all 35 languages of the site', 'have the owner read the Romanian lines', 'still stand in English in the other languages']) expect(told, words).toContain(words);
    const languages = readdirSync(join(ROOT, 'apps/ui/messages')).filter(name => /^[a-z]{2}(?:-[A-Za-z]+)?$/u.test(name));
    expect(languages).toHaveLength(35);
  });

  // Final review of stage 1, Important 1: releases are made from the shared branch by several sessions, so this list is what holds them back.
  const stopList = policy.slice(policy.indexOf('\n### Before the first upload with results\n') + 1, policy.indexOf('\n### What people see after the switch\n'));
  /** One point of the stop list, from its letter to the next point (or the list's end). */
  const stopPoint = (letter: string): string => stopList.split(/\n(?=- \*\*\([a-z]\) )/u).find(part => part.startsWith(`- **(${letter}) `)) ?? '';

  it('stops every upload that holds the end game until the owner\'s written yes, wherever an upload begins', () => {
    const told = flat(stopList);
    for (const sentence of ['**The first upload that carries this work (the end game: database steps 0280 and 0281) does NOT begin without the owner\'s written yes for that upload, given after every point below is done, with no exception but those named here.**',
      'An upload of anything else from the shared branch carries this work too.', 'So until that yes, no upload is made from a commit that holds it.',
      'A commit holds it when its `migrations` folder has `0280_path_result.sql`.']) expect(told, sentence).toContain(sentence);
    // The steps by their numbers: a step that takes another number at a merge takes it here too.
    expect(readdirSync(join(ROOT, 'migrations')).filter(name => /^028[01]_/u.test(name)).sort()).toEqual(['0280_path_result.sql', '0281_public_debate_result.sql']);
    // Every upload begins at the side-by-side section, whatever it carries: the stop stands there before the first step.
    const begins = flat(sideBySide.slice(0, sideBySide.indexOf('**How each step runs.**')));
    expect(begins).toContain('**First, before any step:** a commit that holds the end game (database steps 0280 and 0281) is not uploaded without the owner\'s written yes, whatever the upload is for.');
    expect(begins).toContain('"Before the first upload with results"');
  });

  it('says what step 0302 is, that it goes first and stays on the way back, and that a server takes step numbers only upwards', async () => {
    const begin = sideBySide.indexOf('**Step 0302, the state of an open point.**');
    expect(begin).toBeGreaterThan(sideBySide.indexOf('**The database-ahead pieces (D5).**'));
    const step = flat(sideBySide.slice(begin, sideBySide.indexOf('**The order, and the way back from each point.**')));
    for (const sentence of ['`identity.read_public_point_state`', 'No table and no stored row changes.', 'It goes first, with the other migrations (SB8, or DR4 in a drained upload)',
      'Step 0303\'s rule asks it; no other part of the product does.', 'because the new release does not start while one of its own steps is missing',
      'The way back: the step stays applied, and nothing is run to take it out.', 'asks step 0202\'s function, which stays',
      'Once a server has run 0302, it refuses every later release that brings a step with a lower number (`MIGRATION_FORWARD_CHAIN_ORDER`)',
      '0302 is a working number: on the day its branch joins `dev`, the step takes the next free number there']) expect(step, sentence).toContain(sentence);
    expect(step).not.toMatch(/the API asks it|the new release calls it/u);
    // Asked by one method of the repository, which nothing in the product calls.
    expect(read('packages/db/src/public-tree.ts').match(/read_public_point_state/gu)).toHaveLength(1);
    for (const folder of ['apps/api/src', 'apps/runner/src']) for (const name of readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.ts'))) {
      expect(read(`${folder}/${name}`), `${folder}/${name} asks for an open point's state now: correct "Step 0302"`).not.toMatch(/\.readCardState\(|read_public_point_state/u);
    }
    // True to the code: one function and no table; the refusal is the chain's own; 0202's function is not replaced.
    const sql = read('migrations/0302_public_open_point_dig.sql');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION identity.read_public_point_state(');
    expect(sql).not.toMatch(/^(?:CREATE TABLE|DROP|ALTER|INSERT|UPDATE|DELETE)\b/mu);
    expect(sql).not.toContain('FUNCTION identity.read_public_card_state(');
    // Step 0303, beside it: one table and five functions of its own, 0302's rule asked inside it, and its ten minutes.
    for (const sentence of ['**Step 0303, who holds an open point.**', 'adds one table, `identity.public_point_hold`, and five functions', 'No earlier table, function or stored row changes.',
      'one dig starts and the other person is told, and nothing of the dig is charged to them.',
      'The small calls that person made before pressing Start have already counted in their quota and stay counted, as for a card today: the brief, if opening the box had given them one; the check at Next, if they pressed it; and putting several points together, if they did.',
      '**A question for the owner:** should these small calls come back too, for cards and open points alike? Until the owner decides, they stay counted.', 'gives its point back after ten minutes', 'It goes first and stays on the way back, as step 0302 does',
      'The release before starts beside it and never reads the table.', '0303 is a working number too, and comes after 0302']) expect(step, sentence).toContain(sentence);
    const hold = read('migrations/0303_public_open_point_hold.sql');
    expect(hold.match(/^CREATE TABLE\b.*$/gmu)).toEqual(['CREATE TABLE IF NOT EXISTS identity.public_point_hold (']);
    expect(hold.match(/^CREATE OR REPLACE FUNCTION /gmu)).toHaveLength(5);
    expect(hold).not.toMatch(/^(?:ALTER|INSERT|UPDATE|DELETE)\b/mu);
    expect(hold).toContain("interval '10 minutes'");
    expect(hold).toContain('identity.read_public_point_state(p_publication_ref, p_position_ref)');
    const { appliedForwardSteps } = await import('../../packages/db/src/migration-forward-chain.js');
    const { loadMigrationPlan } = await import('../../packages/db/src/migration-lineage.js');
    const chain = (await loadMigrationPlan()).forwardChain;
    const at = chain.findIndex(entry => entry.name === '0302_public_open_point_dig.sql');
    const run = new Set(chain.slice(0, at + 1).map(entry => entry.name));
    const arrived = { ...chain[at]!, name: '0001_arrives_later.sql' };
    expect(() => appliedForwardSteps({ forwardChain: [...chain.slice(0, at), arrived, ...chain.slice(at)] }, run)).toThrow('MIGRATION_FORWARD_CHAIN_ORDER');
  });

  // Stage 2, Tasks 35a and 35c: half of a thorough debate's extra rounds are held for what is left open, and two AIs argue it.
  it('says what uses the rounds held back, stops a commit without it, and says why the price of such a debate lags', () => {
    expect(flat(stopPoint('k'))).toContain('*The rounds a thorough debate holds back are used.* A thorough debate that writes an answer holds back half of its extra rounds, for what it leaves open (`held_rounds` in `apps/runner/src/result-debate.ts`). Two different AIs argue those points before the answer is written, with the instructions `leftover.attack.v1` and `leftover.reply.v1`. A commit that holds rounds back and has not sealed both: do not upload it, ask.');
    expect(read('apps/runner/src/result-debate.ts')).toContain('HELD_ROUNDS_ASK_CONTRACT_MEMBER = "held_rounds"');
    const seen = flat(policy.slice(policy.indexOf('\n### What people see after the switch\n'), policy.indexOf('\n### What the team can meet: the codes\n')));
    expect(seen).toContain('**What Start shows for a thorough debate that writes an answer** can be a little too high for a while, and we do not expect it to be too low because of the held rounds: once five such debates have finished, the figure comes from finished debates, and the older ones among them argued every extra round. If results are switched off again, a thorough debate without an answer part can be shown a price a little too low for up to 60 days: some of the finished debates its figure comes from held rounds back.');
    expect(read('packages/budget/src/expected-estimate.ts')).toContain('const RUN_LOOKBACK_MS = 60 * 24 * 60 * 60 * 1_000;');
  });

  // Stage 2, Task 35c: the one limit of arguing what is left open that code cannot take away.
  it('asks the owner, before the upload, about the one way a hostile page can pass two AIs', () => {
    expect(flat(stopPoint('k'))).toContain('*A question for the owner: is this limit accepted?* Two AIs argue a complete example from a web page. One fooled AI is not enough. When the first follows an order hidden in that page and the second says that it agrees, what the first wrote is kept as argued, and it can then stand in the answer like any settled line, with no mark; what the second wrote never is. Code cannot tell that from two AIs that honestly agree. A person reads those words only when the AI that writes the answer uses them too and the AIs that check it let them pass. Ask the owner by name. No yes: do not upload.');
  });

  it('names every point to finish before that yes, (a) to (k), each true to the code', () => {
    expect([...stopList.matchAll(/^- \*\*\(([a-z])\) /gmu)].map(match => match[1])).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k']);
    const points: Record<string, readonly string[]> = {
      a: ['Check that the commit\'s privacy page says when a question is sent.', 'The owner approved the new words on 24 December 2026', 'version 1.0 and its date stay', 'do not upload that commit: ask'],
      b: ['five questions of the design\'s section 10 with real AIs', 'The owner orders this trial, because it costs money.', 'No real AI has answered any of the new instructions.',
        'The owner\'s answers of 24 December 2026 are "No trial" and "no trial before the upload": it is not ordered before the upload.',
        'Results come on only when the operator types `ENDGAME=\'on\'` at SB3 and the owner\'s yes is asked at SB6 as always; that question says by name that results go up without a trial before the upload.'],
      c: ['in a browser', 'on a phone too', 'in one right-to-left language'],
      d: ['Rehearse this upload and the way back once', 'on a copy of the site\'s database', 'with the real release before', 'one debate paused at a person\'s month limit and one failed debate'],
      e: ['Check which release is live that day.', 'The way-back proof (`tests/unit/way-back-end-game.test.ts`) holds for release r49 (`78fcd1745`), the live one on 24 December 2026',
        'Other tests name `835a6d892`: that is a later state of the shared branch, which was never live.', 'the proof is made again for that one first'],
      f: ['Lines still in English may go up; have the owner read the Romanian lines.', 'The owner decided so on 24 December 2026',
        'the privacy page (`apps/ui/legal/<language>/privacy-policy.md`), seven places'],
      g: ['the operator follows them if the site goes back:', '`final-review-stage1.md`, under "Pile 2", in the build ledger `2026-12-21-intent-first`', 'its count may not reach 0 for weeks',
        'only the debate\'s person ends the pause, by pressing Continue', 'A new month alone does not end it, and neither does the forced stop of a release that retires.',
        'What to do then is the owner\'s decision: ask before going back.', 'A failed or paused debate of the new kind, or of one company\'s AIs, must NOT be continued while the release before serves,',
        'That release may open it again, cannot read its cost record, and fails it;', 'Two such failures end its chance to continue for good', 'read its list before going back, and tell the team.',
        '"First: can people use the site?"', 'Not built yet:'],
      h: ['whole on the head that is uploaded', 'because GitHub does not run them'],
      i: ['Upload the repairs of 24 December whole, never one of their branches alone.'],
      j: ['before any upload that sends it, the privacy policy, the Terms and the providers page must say that they get "a line saying what that is"', 'in English in 33 of the languages'],
      k: ['Stage 2 of the end game goes up only when each line below is true.', 'This is stage 2 with its second wave, and the owner\'s yes for the upload names it. A yes given for its first part (`33cc8d2e17`), where nothing left open was argued, does not cover it.', '*Its seal goes up in the same upload.*',
        'Stage 2 adds 49 instructions to it, so 218 are sealed in all.', 'Two of them are for what a thorough debate leaves open.',
        'The last four are for a dig that proves an item of a path wrong: the AI may say why the item goes, and what replaces it.',
        'it is red when any sealed text, name or order changes. Run it on the commit that is uploaded. Red: do not upload, ask.',
        '*The release that serves before it is a stage 1 that holds both repairs of point (i):*', '*The estimate of the daily pots and the settings check count the reading of complete examples.* Built for every new debate and every new dig, for a dig that waits in line, and for what the site holds while a dig runs.',
          'Both count it for a new debate that asks for a thing, and for a new dig into a debate that has such an answer.',
          'For one such dig it is 3.80 cents for one path in a thorough dig at standard scrutiny. At today\'s widths it is at most 64.66 cents, for seven paths at exhaustive scrutiny.',
          'That is when the AIs are GLM, DeepSeek, MiMo and Haiku; with GPT-6 Luna beside them it is 4.70 and 79.91 cents.', 'Nobody\'s quota is wrong by it. Two things are left as they are.',
          'First: once a dig waits or runs, the site cannot tell whether its debate has such an answer, so it counts the reading for every dig that searches the web (for a running one, only when its settings write results).',
          'For a dig into a debate without such an answer that is about one percent too much, so on an almost empty day a new debate, or that dig itself while it waits, may wait longer.',
          'Second: a dig started without picking anything is known by its one path. A first debate that makes its own single path would be counted as such a dig. At today\'s widths (3, 5 and 7 paths) there is none.',
        '*A person is told when a complete example was lost.* Built in part.', 'under "Set aside, and why", as not read in full', 'It is so after a person\'s own private dig on their own debate too.',
          'Not built yet: nothing says so when the same page still has another example that was kept, or when the example was lost in a dig on a public page, in a dig on a private copy of another person\'s debate, or in a private dig on a path whose newest words a dig on the public page wrote.', '*The button "Dig into this" beside an open point waits for the rule that every dig on a public debate is checked.*',
          'Once this release is uploaded, the server already takes a dig on an open point of a public debate, from anybody signed in who sends the request by hand, button or not.',
          'That first dig is always checked before the page shows it. A later dig on the path it added (its name begins with `path:added:op:`) follows the ordinary rule: with nothing typed and no page read, it goes onto the public page without that check.',
          'Three separate things must be in before any button.',
          'First, the rule itself: EVERY dig on a public debate is checked before it goes onto the public page. It is the owner\'s decision, it is being built on the owner\'s other computer, and this code does not hold it: no task of stage 2 brings it.',
          'Second, Task 31e: the AIs are told that what was dug is an open point of the answer. It checks nothing.',
          'Third, Task 36: an open point leaves the list once a dig has settled it.',
          'With the second and the third in and the first missing, this stop still holds.']
    };
    for (const [letter, sentences] of Object.entries(points)) for (const sentence of sentences) expect(flat(stopPoint(letter)), `(${letter}) ${sentence}`).toContain(sentence);
    // What (b) promises of the owner's yes stands in the two lists the operator asks it from.
    expect(flat(sectionOf(guide, '### SB6. The owner\'s fresh yes'))).toContain('- only when SB3\'s `ENDGAME` is `on`: that results come on with this upload, and that they go up without a trial with real AIs before it;');
    expect(flat(sectionOf(guide, DRAINED))).toContain('When SB3\'s `ENDGAME` is `on`, the yes before DR2 also says that results come on with this upload, and that they go up without a trial with real AIs before it.');
    // And in the owner's own list, step 17 of the runbook.
    const runbook = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
    const step17 = runbook.slice(runbook.indexOf('**17. Your yes before DR2.**'), runbook.indexOf('\n### 2.2 The downtime'));
    expect(flat(step17)).toContain('- when SB3\'s `ENDGAME` is `on`: that results come on with this upload, and that they go up without a trial with real AIs before it;');
    // (a) The guide tells two sentences apart: the page says the new one, and the old one is gone.
    const [before, now] = ['When you press Next, several AIs, ', 'When you press Next, one AI reads your question'];
    expect(stopPoint('a')).toContain('"When you press Next, several AIs, …"');
    expect(flat(stopPoint('a'))).toContain('"When you press Next, one AI reads your question …"');
    const page = read('apps/ui/legal/en/privacy-policy.md');
    expect(page).toContain(now);
    expect(page).not.toContain(before);
    // And what the check before a debate is sent stands there in the owner's last words alone.
    expect(page.split(whatTheCheckReads('en'))).toHaveLength(2);
    expect(page).not.toContain('we send only the question');
    expect(whatTheCheckReads('en')).toMatch(/^we send the question and the text that goes with it /u);
    for (const words of ['"we send the question and the text that goes with it …"', '"we send only the question and your answers …"']) expect(flat(stopPoint('a')), words).toContain(words);
    // (e) The release the way-back proof was made for.
    expect(read('tests/fixtures/way-back-78fcd1745/strict-shapes.ts')).toContain('WAY_BACK_RELEASE = "78fcd1745"');
    expect(stopPoint('e')).toContain('`tests/unit/way-back-end-game.test.ts`');
    expect(read('tests/unit/way-back-end-game.test.ts')).toContain('import * as wayBack from "../fixtures/way-back-78fcd1745/strict-shapes.js"');
    // (g) A paused debate's work item stays open (READY, or CLAIMED with its time run out), so WBCOUNT counts it, and sets it apart by its newest pause event.
    const count = sideBySide.slice(sideBySide.indexOf('# WBCOUNT: '), sideBySide.indexOf('echo WBCOUNT_DONE'));
    expect(count).toContain('PREVIEW_UNFINISHED_RUNS_SQL');
    expect(count).toContain("SELECT event.kind = 'PAUSED' FROM identity.run_pause_event AS event WHERE event.run_id = held.held_run ORDER BY event.event_no DESC LIMIT 1");
    // Both faults hold with results off too (a debate of one company's AIs starts then as well), so an upload with results off waits for them.
    const told = flat(stopList);
    for (const sentence of ['Only two things in the list are about results alone: point (b), and in point (c) the pages of the new answer itself.',
      'Everything else is due before the upload either way: (a), the other new pages in (c) (the ask screen, a debate of one company\'s AIs, a private copy), (d), (e), (f), (g), (h), (i), (j) and (k).',
      'Both faults named in (g) hold for a debate argued by the AIs of one company, and such a debate starts with results off as well.']) expect(told, sentence).toContain(sentence);
    // An upload with results on leaves two points open at most, and only on a site nobody but the team uses; the check it adds is the one that asks the gates' daily pots before the switch.
    for (const sentence of ['**On an upload with results on (`ENDGAME=\'on\'`), every point of the list is done first,** the pages of the new answer in (c) included.',
      'There are two exceptions, only while nobody but the team uses the site:',
      '(b) may follow the upload. It is then the first thing done after it, before anybody outside the team is let in.',
      '(d) may be a rehearsal with made-up debates, on both releases, in place of a copy of the site\'s database.',
      'Once the site is open to others, (b) and (d) are both due in full before an upload with results on.',
      'The owner may leave these two open for such an upload, and only for such an upload, by name, in the same yes.',
      'It must say `verdict PASS`.']) expect(told, sentence).toContain(sentence);
    expect(guide).toContain("# T+1, and an upload with ENDGAME='on': after SB10, before SB11:");
    expect(read('apps/api/src/settings-check.ts')).toContain('BELOW: "GATE_POT_BELOW_ONE_DEBATE"');
    // What may follow such an upload, whole: a point added to the exceptions, or a word that widens one, stops here.
    const on = told.slice(told.indexOf('**On an upload with results on ('), told.indexOf('**An upload that leaves results off ('));
    expect(on.slice(0, on.indexOf('What the operator types and reads there'))).toBe(['**On an upload with results on (`ENDGAME=\'on\'`), every point of the list is done first,** the pages of the new answer in (c) included.',
      'There are two exceptions, only while nobody but the team uses the site: - (b) may follow the upload. It is then the first thing done after it, before anybody outside the team is let in.',
      '- (d) may be a rehearsal with made-up debates, on both releases, in place of a copy of the site\'s database. One debate paused at a person\'s month limit and one failed debate are still part of it.',
      'Once the site is open to others, (b) and (d) are both due in full before an upload with results on. The owner\'s yes for the upload says in words that results come on with it. '].join(' '));
    // Every word the operator is told to type there is the one that switches results on.
    expect(on).toContain('1. **SB3** with `ENDGAME=\'on\'`.');
    expect([...on.matchAll(/ENDGAME='([^']*)'/gu)].map(match => match[1])).toEqual(['on', 'on']);
    // (h) The three files are there, and no list GitHub runs names one of them.
    const chain = [...stopPoint('h').matchAll(/`(tests\/integration\/[a-z-]+\.test\.ts)`/gu)].map(match => match[1]!);
    expect(chain).toEqual(['migration-database-ahead', 'forward-chain-replay-verifiers', 'migration-per-step'].map(name => `tests/integration/${name}.test.ts`));
    const lists = readdirSync(join(ROOT, 'tests')).filter(name => /^ci-integration-.*\.txt$/u.test(name));
    expect(lists.length).toBeGreaterThan(0);
    for (const file of chain) {
      expect(existsSync(join(ROOT, file)), file).toBe(true);
      for (const list of lists) expect(read(`tests/${list}`), `${file} is in tests/${list} now: say so in the guide's point (h)`).not.toContain(file);
    }
    // (j) The words it quotes stand in the three places, and the test it names is there.
    for (const file of ['apps/ui/legal/en/privacy-policy.md', 'apps/ui/legal/en/terms-of-service.md', 'apps/ui/messages/en/legal.json']) expect(read(file), file).toContain('a line saying what that is');
    expect(stopPoint('j')).toContain('`tests/unit/page-reader-legal-words.test.ts`');
    expect(existsSync(join(ROOT, 'tests/unit/page-reader-legal-words.test.ts'))).toBe(true);
    // (k) How a commit is told to hold stage 2, and what each "not built yet" rests on: the day one of these turns red, that line leaves the guide.
    expect(stopPoint('k')).toContain('`0302_public_open_point_dig.sql`');
    expect(existsSync(join(ROOT, 'migrations/0302_public_open_point_dig.sql'))).toBe(true);
    expect(stopPoint('k')).toContain('`tests/unit/engine-contract-hash.test.ts`');
    expect(existsSync(join(ROOT, 'tests/unit/engine-contract-hash.test.ts'))).toBe(true);
    // The seal the guide names is the code's own; its last are the two for leftovers, then the four in which an item may go.
    expect(flat(guide)).toContain(`**Stage 2 of the end game moves the engine seal again.** A register version for this code carries \`engineContractHash\` \`${engineContractHash()}\` `
      + `(was \`64c08702651a7267c9d69405b2b5c23629ac21ca1a91023d01259cfde88b553e\` in stage 1, \`28d0b1cbd6a83ede052ea3de874f9a9714379e97cfaa3e98167476a3031798bd\` in stage 2 before the last six, and \`de91e3b3acb225780cc13ab999c7c32d19a443d93e4ddfb5f44a32c09b005699\` before the last four): 49 instructions of stage 2 are sealed after the 169 before them, 218 in all. `
      + 'The settings of this upload must be made from the sealed code: a runner with settings from older code refuses to start (`ENGINE_CONTRACT_HASH_MISMATCH`).');
    expect(ENGINE_SEALED_CONTRACT_IDS).toHaveLength(218);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-6), 'the last six are others now: correct point (k)').toEqual([...LEFTOVER_SEALED_CONTRACTS, ...PATH_REWRITE_END_GAME_V2_SEALED_CONTRACTS].map(contract => contract.contractId));
    for (const file of ['apps/api/src/preview-budget-estimate.ts', 'apps/api/src/settings-check.ts']) expect(read(file), `${file} does not count the examples any more: correct point (k)`).toMatch(/digReadsOwnExamples: true/u);
    expect(read('apps/api/src/index.ts'), 'a new dig is admitted without its examples: correct point (k)').toContain('digReadsOwnExamples: true');
    expect(read('apps/api/src/waiting-for-ais.ts'), 'a dig that waits is looked at without its examples: correct point (k)').toContain('previewDigMayReadOwnExamples(receipt) ? { digReadsOwnExamples: true as const }');
    expect(read('apps/api/src/preview-budget-estimate.ts'), 'a running dig is held without its examples: correct point (k)').toContain('settings.writesEndGames !== false && previewDigMayReadOwnExamples(run.basis)');
    // The cents are worked out there, from the reviewed prices, and so are the hold of a running dig with the reading and the two things left.
    const pots = read('tests/unit/own-examples-daily-pots.test.ts');
    for (const line of ['toEqual(["3.80", "64.66"])', 'toEqual(["4.70", "79.91"])', 'expect(readingOf(basis, { hold: true })).toEqual(readingOf(basis, { digReadsOwnExamples: true }));',
      'it("THE FIRST EDGE, known and kept: ', 'it("THE FIRST EDGE in line: ', 'it("THE SECOND EDGE, known and kept: ']) expect(pots, 'correct point (k)').toContain(line);
    expect(read('apps/runner/src/public-contribution.ts'), 'every public dig is checked now: correct point (k)').toContain('if (!rewriteInItems && nothingNewCameIn(');
    for (const sentence of ['What a thorough debate leaves open is argued before the answer is written: what two paths settled differently, what is missing, a fix with an amount that a path did not take, a complete example that nobody used, and an objection that belongs to another path. One AI proposes and one of another company answers it; in a debate on one company\'s AIs, another of its models does.',
      'These calls do not pause at the person\'s month limit, as the rounds they replace could: they are inside the price shown before Start, up to 60 calls in the deepest setting.', 'What it does not do yet:',
      'not everything is argued. The rounds held back leave a number of places, and fewer when the debate is very long. What finds no place, or whose two AIs could not be asked, is listed as not checked;', 'nothing left open is argued in a quick look, on the Free plan, when only one AI is left, after a dig, or in a debate that began before this upload;', 'an objection that nobody answered and that names no new amount is not argued. The page lists it as not checked;',
      'the last check reads all that the debate found, but does not report on each entry',
      'What an open point would change is shown beside it', 'no AI of the answer reads that line again before its person does']) expect(flat(stopPoint('k')), sentence).toContain(sentence);
    expect(JSON.parse(read('apps/ui/messages/en/v4.json'))).toMatchObject({ 'v4.endGame.setAside': 'Set aside, and why', 'v4.endGame.notReadInFull': 'not read in full' });
    expect(read('apps/runner/src/index.ts'), 'the leftovers are not argued any more: correct point (k)').toContain(': leftoversStepOf({');
    expect(flat(guide)).toContain('What two AIs already said about the points it left open is not used by stage 1, and stays charged to the person. '
      + 'Stage 1 also argues the round that was held back for those points, with its scores and reviews, and the person pays that too: such a debate can cost its person more than the price shown before Start (up to 60 calls more in a test with two paths). '
      + 'This happens only to a debate that stops or is paused and is continued while the older release serves, and to a question that waited in line and starts there. A debate that is running is finished by the release it began under. '
      + 'No call is charged twice, and the debate still ends in its answer: near its person\'s month limit it can pause first, loses nothing, and goes on after that person presses Continue. A way back to the first part of stage 2 (`33cc8d2e17`) costs the person the same. '
      + 'That release also cannot read the copy of the page that a dig on an open point of a path starts from: on a public page such a dig waits, on a private copy it ends for good.');
    expect(flat(guide), 'the first part is not what this commit holds').not.toMatch(/This is the FIRST PART of stage 2|this first part does not do/u);
    expect(flat(stopPoint('k')), 'the page shows it, and two paths that differ are found: both sentences left the guide').not.toMatch(/the page does not show it|differently are not found/u);
    expect(read('apps/runner/src/end-game-checks.ts'), 'what it would change is not kept any more: correct point (k)').toContain('would_change: wouldChange.get(entry.ref) ?? null');
    expect(read('apps/runner/src/notebook.ts'), 'two paths that differ are not found any more: correct point (k)').toContain('leftover: "CONFLICT"');
    expect(read('apps/api/src/publication-check/material.ts'), 'the page\'s check does not read that line any more: correct point (k)').toContain('"open[].would_change"');
    // The ledger is named by its folder's name alone: no path of one computer.
    expect(stopList).not.toMatch(/\/Users\/|\/home\/|~\//u);
  });

  it('names the owner\'s answers of 24 December beside the stop, with their limits, and says no more than was said', () => {
    // The whole paragraph, word for word: the yes is for switching results on at the next upload, and for nothing else.
    const answers = 'What the owner answered on 24 December 2026. May the shared branch go up before the owner\'s yes: "Yes, as it is". '
      + 'May this work go live without its second stage: "Yes, alone, once repaired". Is the trial with real AIs ordered: "No trial"; '
      + 'and, asked whether that means no trial at all or none before the upload: "no trial before the upload". '
      + 'Does the first answer also cover switching the new results on at the next upload: "Yes, switch on". That is for the next upload, and for no later one. '
      + 'None of it replaces the yes that is asked before each upload as always (SB6, or the one before DR2), and the stop below is the careful reading of the first answer. '
      + 'Every point (a) to (k) stands and is the operator\'s to do, except (b) before the upload: only the owner orders that trial, and has not ordered it before the upload, '
      + 'so the yes before the upload says by name that results go up without a trial before it. '
      + 'What is done after the upload is in the stop\'s own exceptions.';
    const paragraph = stopList.split('\n\n').map(flat).find(part => part.startsWith('**The stop below stands.**'));
    expect(paragraph).toBe(`**The stop below stands.** ${answers}`);
    // Said once, there, and no paper says more: not that the yes for an upload was given, not that a point fell away.
    expect(flat(guide).split('"Yes, switch on"')).toHaveLength(2);
    for (const text of [guide, mainSite, read('deploy/vps/README.md')]) {
      expect(flat(text)).not.toMatch(/gave the yes for the first upload|has the owner's yes of|None of these points waits for the owner|No trial with real AIs is asked for/u);
    }
    for (const text of [mainSite, read('deploy/vps/README.md')]) expect(flat(text)).not.toContain('"Yes, switch on"');
  });

  it('the clarifying call\'s setting waits until the release before cannot come back, and its start values are the code\'s', async () => {
    const { askClarifyPolicyStartValues } = await import('../../packages/register/src/index.js');
    expect(askClarifyPolicyStartValues()).toMatchObject({ call_limit_ms: 120_000, go_on_ms: 15_000 });
    const told = flat(stopList);
    for (const sentence of ['`askClarifyPolicy`', '120,000 ms', '15,000 ms', 'leave `CLARIFY` empty on this upload',
      'Publish the row only once the release before can no longer come back (SB15)']) expect(told, sentence).toContain(sentence);
  });

  it('the drained upload, the main site\'s upload day and the VPS paper point to what comes before the first upload with results', () => {
    const NAME = '"Before the first upload with results"';
    const vps = read('deploy/vps/README.md');
    const places: Record<string, string> = {
      'the drained upload': sectionOf(guide, DRAINED), 'the main site\'s upload day': sectionOf(mainSite, '## 2. The upload day, with every lock closed'),
      'the VPS paper\'s upgrades': sectionOf(vps, '### Side-by-side upgrades')
    };
    for (const [place, section] of Object.entries(places)) {
      const script = section.indexOf('\n```');
      expect(script, place).toBeGreaterThan(0);
      expect(flat(section.slice(0, script)), place).toContain(NAME);
    }
    // And one line at the top of each paper, before its first part.
    for (const [paper, text] of Object.entries({ guide, mainSite, vps })) expect(flat(text.slice(0, text.indexOf('\n## '))), paper).toContain(NAME);
    for (const text of [mainSite, vps]) expect(flat(text.slice(0, text.indexOf('\n## ')))).toContain('`deploy/preview-release/v1/README.md`');
  });

  it('says what follows from the changed legal texts that stay version 1.0, and promises the file to nobody who accepted an earlier one', () => {
    const told = flat(sideBySide);
    for (const sentence of ['**Changed texts that stay version 1.0.**', '"Terms should stay version 1.0, since nobody is on the website besides us for now."', 'For the Privacy Policy: "Keep 1.0, knowingly".',
      'The archive holds one 1.0 text for each language, the newest.',
      'A person who accepted an earlier 1.0 text and buys a plan afterwards gets the purchase mail (M1) without the file.',
      'That person is not asked to accept again: the site asks only below version 1.0.', 'answers "not found"',
      'Knowingly not met: section 14 of both texts', 'and section 3 of the Terms (we email the version the person accepted)', 'The date is not met either',
      'say "No earlier version has been published", which is not true', 'Before the next change of either text, ask the owner whether it takes a new version number.']) expect(told, sentence).toContain(sentence);
    expect(flat(guide)).not.toContain('an account that accepted Terms 1.0 (every account made since the launch texts went live) gets the file');
    expect(flat(guide)).toContain('an account that accepted an earlier text, also one numbered 1.0, gets M1 without a file');
    // The two other papers say the same, and none promises the file for the version number alone.
    const vps = flat(read('deploy/vps/README.md')), site = flat(mainSite);
    for (const sentence of ['M1 carries the Terms as a file only for an account that accepted the very text of the Terms that is online now',
      'as a file, when the archive holds that very text: 7.8', 'the earlier texts numbered 1.0 are no longer kept']) expect(site, sentence).toContain(sentence);
    expect(site).not.toMatch(/when they are the launch texts|no earlier version exists yet/u);
    for (const sentence of ['One exception, by the owner\'s decision of 24 December 2026: texts numbered 1.0 that a newer 1.0 text replaced are no longer there',
      'Not so when the person accepted a text numbered 1.0 that a newer 1.0 text replaced: that is expected (§14.7).']) expect(vps, sentence).toContain(sentence);
    expect((JSON.parse(read('apps/ui/messages/en/legal.json')) as Record<string, string>)['legal.versions.none']).toContain('No earlier version has been published.');
    // What makes it true: one archived text for each language, and a floor that every 1.0 meets.
    const manifest = JSON.parse(read('packages/legal-manifest/src/manifest.json')) as { archive: Record<'TERMS' | 'PRIVACY', Record<string, Record<string, { version: string }>>>; reacceptance: Record<string, string> };
    for (const kind of ['TERMS', 'PRIVACY'] as const) {
      expect(manifest.reacceptance[kind]).toBe('1.0');
      for (const [locale, texts] of Object.entries(manifest.archive[kind])) expect(Object.values(texts).filter(({ version }) => version === '1.0'), `${kind} ${locale}`).toHaveLength(1);
    }
  });

  it('the drained way says what to do when the changed legal texts stop it', () => {
    const told = flat(sectionOf(guide, DRAINED));
    for (const sentence of ['The Terms and the Privacy Policy changed and kept version 1.0 and their date', 'so they stop here with `legal-date` when the live release holds the older words',
      'Side by side nothing asks it.', 'ask the owner', '`pnpm run legal:redate --date <upload day>`']) expect(told, sentence).toContain(sentence);
  });

  it('a dig that found nothing is given back', () => {
    const told = flat(policy);
    expect(told).toContain('**A dig that found no answer on any of its paths** changes nothing: the answer before it stays.');
    for (const sentence of ['The AI calls of such a dig are given back to its person by themselves, within about half an hour after the dig has ended',
      'after failures on our side it can take up to about a day', 'What stays charged:', '`EMPTY_DIG_GIVEN_BACK`', 'Nothing on the site tells the person.']) expect(told, sentence).toContain(sentence);
    expect(told).not.toContain('The AI calls that answered are charged.');
  });

  it('says how a stopped API can end, and what a cut call costs at the gate, the same in both papers', () => {
    const told = flat(sectionOf(guide, '### SB13. The switch'));
    for (const sentence of ['*Its page is still waiting:* the API ends itself after 20 seconds (`API_SHUTDOWN_DEADLINE_EXCEEDED`, exit 1).',
      '*Its page has left:* the API lives on, up to the call limit (120 seconds; 180 at the highest setting)', '(`TimeoutStopSec=30`)', 'its stop time is not known here',
      'A person loses only that answer or brief.', 'five in a row, with no answer handed over in between, halt that gate']) expect(told, sentence).toContain(sentence);
    expect(told).not.toContain('that is harmless');
    expect(read('apps/api/src/graceful-shutdown.ts')).toContain('const SHUTDOWN_DEADLINE_MS = 20_000;');
    expect(read('deploy/vps/systemd/debateai-api@.service')).toContain('TimeoutStopSec=30');
    const gate = flat(read('deploy/preview-gate/v3/README.md'));
    expect(gate).toContain('five in a row with no answer handed over in between halt the gate');
    const switches = flat(sectionOf(mainSite, '### 5.12 Private copies of public debates: three switches, all off'));
    expect(switches).toContain('five in a row, with no answer handed over in between, halt that gate');
    expect(switches).not.toMatch(/a cut call halts a spending gate|as ASKS_CLOSE counts it/u);
  });

  it('the way back says what a private copy\'s dig and a debate published meanwhile lose', () => {
    const told = flat(wayBackSection);
    for (const sentence of ['**What going back loses.**', 'the release before cannot read what such a dig starts from, and ends it as `HELD_COPY_MATERIAL_MALFORMED`',
      'Nothing is written, and it cannot be tried again.', 'A dig on the public page itself only waits, and the new release finishes it.',
      'its page is plain text until a later dig on that page writes the answer again, also when the new release is back',
      'nothing else that is stored is lost']) expect(told, sentence).toContain(sentence);
    // What makes them true: the code of the end, and that no later try gets past it.
    expect(read('apps/runner/src/held-copy-dig.ts')).toContain('"HELD_COPY_MATERIAL_MALFORMED"');
    expect(read('migrations/0262_private_copy_way_out.sql')).toContain("p_failure_code NOT IN ('HELD_COPY_MATERIAL_MALFORMED'");
    // It depends on the old release's own switch: without the line it reads no copy, so nothing is ended and nobody can open one.
    for (const sentence of ['*It does not hold the line.*', 'The old release reads no private copy at all.', 'nobody can open or delete their private copy, or keep a new dig private',
      '*It holds the line, with `true`, and its commit has no `0280_path_result.sql`.*', 'when it waits or runs at the moment of going back, can be lost:',
      '*It holds the line, with `true`, and its commit has that file.*', 'That release reads such a dig: nothing is lost, and there is nothing to ask.',
      'A failed or paused debate that is continued there can lose its last tries']) expect(told, sentence).toContain(sentence);
    // What such a dig starts from came with that migration's work: a release that has the file reads it.
    expect(existsSync(join(ROOT, 'migrations/0280_path_result.sql'))).toBe(true);
    expect(read('packages/contract/src/public-material.ts')).toContain('end_game_base: PublicEndGameBaseSchema.optional()');
    expect(read('apps/runner/src/path-rewrite-composition.ts')).toContain('const copies = input.privateCopyOffered === true ? copyDigReader(pool) : undefined;');
    expect(flat(mainSite)).toContain('While a release whose files do not hold the lines serves, nobody can open their private copy; the copies are kept.');
    // The unlimited promise is gone.
    expect(told).not.toMatch(/serves again: nothing stored is lost|seven hours at most; nothing is lost/u);
    // Step 3 looks for them before WB2, with one line that only reads (tests/integration/private-copy-way-out-0262.test.ts runs it).
    const step3 = wayBackSection.slice(wayBackSection.indexOf('3. **WBCOUNT'), wayBackSection.indexOf('4. **WB2'));
    expect(step3).toContain('`. /root/preview-archive/rNN-names.sh; psqlq "SELECT count(*)||');
    expect(step3).toContain(' FROM held_copy.dig AS d ');
    expect(flat(step3)).toContain('while people can use the site, ask the owner before WB2; when they cannot, go on, and tell the owner straight after.');
    expect(step3).toContain('grep \'^PRIVATE_COPY_OFFERED\' "$E/runner-$OLABEL.env"');
    expect(step3).toContain('`. /root/preview-archive/rNN-names.sh; ls "$OCAPI/dialectical-engine/migrations/0280_path_result.sql"`');
    // What each answer means, in the order the operator meets them.
    const answers = ['It prints nothing, or a line that ends in `false`: the old release ends no private dig; go on.', 'It prints a line that ends in `true`: run',
      'It prints the file\'s name: the old release can read what such a dig starts from, and nothing is lost; go on.', 'It says that there is no such file: run this too, which only reads:',
      '`0 -`: go on.'].map(words => flat(step3).indexOf(words));
    expect(answers.every((place, index) => place > (index === 0 ? 0 : answers[index - 1]!)), JSON.stringify(answers)).toBe(true);
    // Stage 1 has that file, so from stage 2 the file alone says too little: the count runs in every case.
    expect(flat(step3)).toContain('run the count below even when the file is there; anything but `0 -`: ask the owner first');
    expect(flat(step3)).toContain('The quota of such a dig is normally not given back.');
    expect(flat(step3)).toContain('waits, and is kept as long as nobody presses Continue on it while the old release serves');
    expect(flat(step3)).toContain('wait for that person to continue while the new release still serves, or go back knowing');
    // From a later stage: only to a release that holds both repairs.
    expect(told).toContain('A way back from the second stage of this work goes only to a release that holds both');
  });

  it('says what a way back from stage 2 to stage 1 does, and what comes before it', async () => {
    const begin = wayBackSection.indexOf('**A way back from stage 2 to stage 1.**');
    expect(begin).toBeGreaterThan(wayBackSection.indexOf('**From a later stage.**'));
    const told = flat(wayBackSection.slice(begin, wayBackSection.indexOf('**The settings each way back activates')));
    for (const sentence of ['*A public page that stage 2 made shows its answer without its form.*', 'All of it is back when stage 2 serves again, unless somebody dug there meanwhile',
      '*What a dig changes on such a page meanwhile, stays.*', 'That answer still stands when stage 2 is back.',
      '*A corrected version of a dig may not be sendable.*', 'shows no proposal and takes no corrected version until stage 2 serves again',
      '*An unfinished debate that began under stage 2 is argued again after its openings* if stage 1 goes on with it.', 'The site pays for what is asked again, not the person.',
      '*A person\'s own debates and private copies.*', 'can be lost for good (`HELD_COPY_MATERIAL_MALFORMED`)', '*A dig on a public page that waits at the moment of going back* may wait until stage 2 serves again',
      'or an answer written after a dig whose path has a point the AIs did not agree on', 'but on a path that had complete examples they may be asked anew too',
      'what the dig itself found is kept, and the new answer is tried for 24 hours', 'It cannot at the first dig there either, when the page has a point the AIs did not agree on',
      // Task 34: an open point says where a dig from it starts, and stage 1 refuses an answer that says so (tests/unit/way-back-end-game.test.ts).
      'or an answer written after a dig that has an open point a person can dig, which is nearly every one',
      'or a first answer, published under stage 2, that has an open point of one of its paths',
      'Stage 1 cannot read an answer that has an open point a person can dig, which is nearly every finished answer that stage 2 wrote there, nor one with a line that a dig changed, nor one that says the debate was too long to be read whole.',
      'When a dig has written it again, or when the debate has no short summary, its whole text stands on the page as plain paragraphs, the open points as sentences. Otherwise the page shows the short summary, and Bogdan\'s finished recipe itself is not on it; his report shows its own text without the recipe.',
      'The text stays, as plain paragraphs: a first answer with a short summary shows the summary, with the whole text one press away under "Read the whole answer"; any other shows the whole text, long paragraphs folded.',
      'The advice line stays too.', 'The advice line stays.', 'or whose notes stage 1 cannot read (they are named below)',
      // The form goes on a page, and into a report, at one moment alone: what stage 1 publishes or writes never gets it later.
      'But what goes onto a public page while stage 1 serves keeps this plain form afterwards: a debate with such an answer that is published then, or a version that a dig wrote under stage 2 and that reaches the page only then.',
      'But a report written while stage 1 serves stays without the recipe afterwards, and so does the public page of a debate that is published then.',
      'Stage 1 cannot read most of the notes stage 2 kept either: those with a page\'s example, an objection a path refused, a point with a second option ("180 g, or 200 g"), or anything the debate left over.',
      'Nothing of the stored answer is lost and nothing is charged again.', 'An answer nobody dug into meanwhile is whole again when stage 2 serves again.',
      'While it waits, later digs on the same path can wait behind it.', '*While both releases run side by side,*', '(`page_items`), and stage 1 cannot read it', 'Stage 2 reads the copies that stage 1 made.',
      // Task 31d: what a dig into an open point is made from, and the path it adds, are stage 2's own.
      '*A dig into an open point of a public page* ("butter: 180 g or 200 g") cannot be finished by stage 1',
      'If the point belongs to a path, the dig waits until stage 2 serves again.', 'If it belongs to none, stage 1 tries for 24 hours, and then the dig ends without reaching the page.',
      'The person keeps their own debate, which ran and was paid for once; only its path on the page is missing.',
      'The same goes for a dig into an open point of a path, also when nobody dug there before: on a public page it waits for stage 2, on a private copy it ends for good.',
      'On a private copy it can be lost for good, as above.', 'So let these digs finish before you go back.',
      'A path that such a dig already added is not on the page while stage 1 serves, and is back when stage 2 is.',
      '**So, before a way back from stage 2:** let the running debates and digs end, wait until the answers of the digs on public pages are on their pages, count the unfinished ones that began under stage 2, and continue none of them while stage 1 serves',
      // The review of the whole, 25 Dec 2026 (D-I1): `endGamePieceOf` reads an answer of a form it does not know as none, and only an answer without one may skip the check.
      '*A dig that has ended is not enough: its new answer must be on its page too.* Stage 1 reads an answer in stage 2\'s form as "there is none", and it lets some answers without that form go onto a page without the page\'s check.',
      'So a dig where nothing was typed and no web page was read, on a path whose text is not a list of items, could have its new answer put on a public page that nobody checked.',
      'A dig whose answer the check refused, and a dig its person keeps private, need no such wait.',
      'The cure in the code is still owed: it goes into stage 1 on `dev`, and into this work when it is joined with `dev`.',
      // Task 35c: a thorough question in line starts under stage 1 by itself, and stage 1 argues the round its price left out.
      '*Look at the line just before WB2.* A thorough question that waits there can start by itself under stage 1 and cost its person more than the price shown. Wait until no question is in line, or tell the owner how many are before you go on.',
      'it stops nothing, names no question, and does not say which one is thorough or a dig. So take each of them for a thorough one.',
      'The number leaves out a debate that started, found too few AIs and went back in line: that one starts there by itself too.',
      'When people cannot use the site, do not wait: tell the owner straight after WB2.',
      'WBCOUNT counts the debates', 'WBCOUNT does not count digs']) expect(told, sentence).toContain(sentence);
    expect(read('apps/api/src/public-tree.ts'), 'the cure of the page\'s check is in: take "is still owed" out of the way back').toContain('unchecked = piece === null && ');
    // What the operator reads there is what the step prints, its number apart; and it counts the older list of the line, without those that went back in it.
    const count = scriptOf('WBCOUNT').lines.join('\n');
    for (const [read, printed] of [['`questions waiting in line: 2`', 'echo "questions waiting in line: $W"'],
      ['`note: 2 question(s) wait in line; one may start by itself while WB2 runs. …`', 'echo "note: $W question(s) wait in line; one may start by itself while WB2 runs. ']] as const) {
      expect(told, read).toContain(read);
      expect(count, printed).toContain(printed);
    }
    expect(count).toContain('W=$(psqlq "SELECT count(*) FROM core.run_waiting_v")');
    // The older promises beside it say that they are not the whole truth here, and so do step 3's word on the line and its look for private digs.
    expect(flat(wayBackSection)).toContain('That number does not stop you, but before a way back from stage 2 the owner is told of it ("A way back from stage 2 to stage 1", below).');
    expect(flat(wayBackSection).split('"A way back from stage 2 to stage 1"')).toHaveLength(5);
    // What makes them true: each member below is one that stage 1's strict forms do not know.
    expect(read('packages/contract/src/public-notebook.ts')).toContain('settled_items: z.record(PathIdSchema, SettledItemsSchema).optional()');
    expect(read('packages/contract/src/web.ts')).toContain('export const DIG_CHECK_POINTER = /^(?:line|summary|settled|items\\/');
    expect(read('packages/contract/src/end-game.ts')).toContain('shortened: z.literal(true).optional()');
    expect(read('packages/contract/src/public-material.ts')).toMatch(/open_point: z\.object\(\{[\s\S]*?\}\)\.strict\(\)\.optional\(\)/u);
    expect(read('packages/contract/src/web.ts')).toContain('|op:[0-9a-f]{32})$`');
    expect(read('migrations/0281_public_debate_result.sql').split('ON CONFLICT (publication_ref, piece) DO NOTHING;')).toHaveLength(3);
    for (const member of ['other', 'leftover', 'what', 'extract']) expect(read('packages/contract/src/notebook.ts')).toMatch(new RegExp(`^  ${member}: .*\\.optional\\(\\)`, 'mu'));
    expect(read('packages/contract/src/end-game.ts')).toContain('dig: z.object({ ref: NotebookEntryRefSchema.nullable(), path_id: PathIdSchema.nullable()');
    expect(read('packages/contract/src/public-material.ts')).toContain('page_items: z.record(');
    expect(read('packages/contract/src/notebook.ts')).toContain('other: wholeText.max(NOTEBOOK_LIMITS.otherMaxChars).optional()');
    expect(read('apps/runner/src/run-words.ts')).toContain('export function runWordsOf(');
    expect(read('apps/runner/src/dig-retry.ts')).toContain('giveUpMs: 24 * 60 * 60_000');
    // WBCOUNT counts every debate with a result, by the name of its cost record, and a dig has none of that name.
    const shape = await import('../../packages/register/src/debate-shape-v2.js');
    expect(shape.FORMULAS_NEW_TO_THIS_RELEASE).toContain(shape.DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION);
    expect(read('apps/api/src/index.ts')).toContain('...(start.shape.result === true && !digRun ? { result: true as const } : {})');
  });

  it('going back starts with whether people can use the site, and with a paused debate the owner is asked in every case', () => {
    const at = ['**First: can people use the site?**', '**After SB13, in this order.**'].map(words => wayBackSection.indexOf(words));
    expect(at.every(place => place > 0), JSON.stringify(at)).toBe(true);
    expect(at[0]).toBeLessThan(at[1]!);
    const first = flat(wayBackSection.slice(at[0], at[1]));
    // The owner's two cards, in their own words.
    for (const sentence of ['"May the operator go back at once?": "Only if the site is unusable".',
      '"The operator goes back at once when people cannot use the site; in every other case the wait stays."', '"After the upload no page opens."', '"A debate paused for weeks is question A6."',
      '"Repair, end it only if needed".', '"The operator repairs the new version; a paused debate is ended, with its quota given back and its person told, only when no repair is possible."',
      'until the owner answers, treat the site as usable.', 'ends in `WBCOUNT_NOT_DONE` while it counts a debate: that is expected here',
      '**A paused debate is named by WBCOUNT, whether people can use the site or not:** do not go back on your own. Ask the owner, and start to repair the new version meanwhile',
      'No step of this guide ends a paused debate: ask.',
      '**They cannot, and no paused debate is named:** go back at once, without asking first', 'list the failed debates of point (g) and tell the team', 'a paused debate now, ask', 'End no debate.',
      '(the owner has not ruled on this case; told straight after)', 'tell the owner straight after WB2, by its id, of every such dig, and that it can be lost.',
      '**They can, and no paused debate is named:** the wait of step 3 stays.', 'ask the owner before going back when the look names a private dig.',
      'a paused debate can wait for weeks', 'a paused debate is kept as long as nobody presses Continue on it while the old release serves.',
      'WBCOUNT prints numbers, and the ids of the paused and the failed debates,', 'Only paused debates that WBCOUNT counts matter here. If it prints 0, none does, whatever the line of MAIN-SITE.md 5.12 prints',
      'the look for private digs of step 3, in its order', 'run WBCOUNT once more: a paused debate now, ask.',
      'WBCOUNT\'s line about paused debates ends with the same: "nobody presses Continue on them while the release before serves".',
      'That release takes it over, cannot read its cost record, and fails it (point (g)).']) expect(first, sentence).toContain(sentence);
    expect(first.match(/without asking first/gu)).toHaveLength(1);
    expect(flat(wayBackSection)).not.toMatch(/is continued and has ended|That debate itself is not lost|A paused debate is kept;|is lost for good/u);
    // The seven hours are said of a running debate only.
    const count = flat(wayBackSection.slice(wayBackSection.indexOf('**WBCOUNT: before WB2'), wayBackSection.indexOf('# WBCOUNT: ')));
    expect(count).toContain('**A debate paused at its person\'s month limit is not running, and has no such end:** only its person\'s own Continue ends the pause; a new month alone does not');
    expect(guide).not.toMatch(/seven\s+hours\s+at\s+most/u);
  });

  it('the three switches go on runner, API, website, and off the other way', () => {
    const section = sectionOf(mainSite, '### 5.12 Private copies of public debates: three switches, all off');
    const told = flat(section);
    const steps = ['1. **The runner', '2. **The API', '3. **The website'].map(step => section.indexOf(step));
    expect(steps.every(place => place > 0), JSON.stringify(steps)).toBe(true);
    expect([...steps].sort((one, other) => one - other)).toEqual(steps);
    for (const sentence of ['The owner decided on 24 December 2026 that it goes on at the next upload.', 'After the upload is finished and checked, never during one',
      'has read the Romanian lines', 'Off: the website first, then the API, then the runner', 'take the three lines out']) expect(told, sentence).toContain(sentence);
    for (const file of ['runner-<label>.env', 'api-<label>.env', 'ui-<label>.env']) expect(section, file).toContain(file);
    expect(told).not.toContain('No step of this document turns the switches on yet');
    // No sentence of the three is a script, and the line itself is described, never written ready to paste.
    expect(section).not.toContain('```');
  });

  it('names exactly the lines that still stand in English in the other languages, and none of the end game\'s own', () => {
    const [section, older] = stopPoint('f').split('Translated, but older than their English:') as [string, string | undefined];
    const named = [...section.matchAll(/`((?:v4|public)\.[A-Za-z0-9_.]+(?:\.\*)?)`/gu)].map(match => match[1]!);
    expect(named.length).toBeGreaterThan(0);
    const names = (key: string, name: string): boolean => name.endsWith('.*') ? key.startsWith(name.slice(0, -1)) : key === name;
    const catalog = (language: string): Record<string, string> => Object.assign({},
      ...['v4', 'public'].map(file => JSON.parse(read(`apps/ui/messages/${language}/${file}.json`)) as Record<string, string>));
    const english = catalog('en');
    // Romanian is left out: it has all of these once the website's words are joined, and about half before. Kept in English by their own tests: the site's name, and the templates of an ask and a dig.
    const others = readdirSync(join(ROOT, 'apps/ui/messages')).filter(name => /^[a-z]{2}(?:-[A-Za-z]+)?$/u.test(name) && name !== 'en' && name !== 'ro').map(catalog);
    const meantToBe = (key: string): boolean => key === 'v4.header.nav.label' || /^v4\.(?:askText|digText)\./u.test(key);
    const stillEnglish = Object.keys(english).filter(key => !meantToBe(key) && /[a-z] [a-z]/iu.test(english[key]!) && others.every(texts => (texts[key] ?? english[key]) === english[key]));
    const where = 'deploy/preview-release/v1/README.md, "Before the first upload with results", point (f)';
    expect(stillEnglish.filter(key => !named.some(name => names(key, name))),
      `These lines are in English in every other language, and the guide does not say so. Translate them, or add their keys to the list in ${where}.`).toEqual([]);
    expect(named.filter(name => !stillEnglish.some(key => names(key, name))),
      `These lines are translated by now, or are gone. Take their names off the list in ${where}.`).toEqual([]);
    // Stage 2's lines wait for its Task 38, on the list's last line, by name; no other line of the end game does.
    const waiting = ['v4.endGame.changedAfterDig', 'v4.endGame.shortened', 'public.report.endGame.shortened'];
    expect(stillEnglish.filter(key => /^(?:v4|public\.report)\.(?:result|endGame)\./u.test(key)).sort(),
      'These are the end game\'s own lines, which the guide says are in every language but for those of its list\'s last line. Translate them: they do not go on the list.').toEqual([...waiting].sort());
    expect(flat(section)).toContain('are in all 35 languages of the site, but for the last line of this list.');
    const last = section.trimEnd().split(/\n {2}- /u).at(-1)!;
    for (const key of waiting) expect(last, key).toContain(`\`${key}\``);
    // They wait in the 33 other languages only: the line says that Romanian has them, and it has.
    expect(flat(last)).toContain('(all three are in Romanian)');
    const romanian = catalog('ro');
    for (const key of waiting) expect(romanian[key], `${key} in Romanian`).not.toBe(english[key]);
    // Translated once, and untrue since their English changed: the record says which words of each language are the old ones.
    expect([...(older ?? '').matchAll(/`((?:v4|public)\.[A-Za-z0-9_.]+)`/gu)].map(match => match[1]!).sort(),
      `The lines of tests/support/pageSentencesOlderThanEnglish.ts that some language still owes, named in ${where}.`)
      .toEqual(Object.keys(PAGE_SENTENCES_OLDER_THAN_THEIR_ENGLISH).filter(key => languagesOwed(key, language => catalog(language)[key]).length > 0).sort());
  });

  it('every code of the team\'s table is written by the code it names', () => {
    const rows = [...policy.matchAll(/^\| `([A-Z_]+|api\.[a-z_.]+|serve\.[a-z_.]+)`(?: with `([A-Z_]+)`)? \|/gmu)].flatMap(match => [match[1]!, ...(match[2] === undefined ? [] : [match[2]])]);
    const written: Record<string, string> = {
      MAIN_ANSWER_PAGE_REVIEWED: 'apps/runner/src/dig-retry.ts', MAIN_ANSWER_COPY_OUTDATED: 'apps/runner/src/dig-retry.ts',
      MAIN_ANSWER_INPUT_EMPTY: 'apps/runner/src/end-game-after-dig.ts', PUBLIC_DIG_PAGE_REVIEWED: 'apps/runner/src/public-contribution.ts',
      END_GAME_PART_UNREAD: 'packages/db/src/path-results.ts', DIG_MATERIAL_TOO_LARGE: 'apps/api/src/public-tree.ts',
      DIG_MATERIAL_STILL_TOO_LARGE: 'apps/api/src/public-tree.ts', INVESTIGATION_REPORT_INPUT_UNREAD: 'apps/runner/src/investigation-close.ts',
      INVESTIGATION_REPORT_END_GAME_UNREAD: 'apps/runner/src/investigation-close-sources.ts', NUMBER_EVICTED: 'apps/runner/src/investigation-close-sources.ts',
      END_GAME_PARTS_NOT_KEPT: 'packages/db/src/end-game-parts.ts', END_GAME_PART_TOO_LARGE: 'packages/db/src/end-game-parts.ts',
      END_GAME_CHECK_FAILED: 'packages/story/src/end-game.ts', END_GAME_WRITE_FAILED: 'packages/story/src/end-game.ts',
      END_GAME_NOT_RECORDED: 'apps/runner/src/end-game.ts', 'api.publication.result_not_recorded': 'apps/api/src/publications.ts',
      'api.publication.result_unread': 'apps/api/src/publications.ts', 'api.publication.end_game_not_published': 'apps/api/src/publications.ts',
      'api.dig.root_result_unread': 'apps/api/src/index.ts', 'api.private_copy.end_game_unread': 'apps/api/src/private-copy.ts',
      PUBLIC_PAGE_END_GAME_UNREAD: 'apps/api/src/public-tree.ts', PUBLIC_RESULT_NOT_PURGED: 'apps/api/src/public-flag.ts',
      'serve.end_game_unread': 'packages/serve/src/branches.ts', 'api.ask_clarify.none': 'apps/api/src/ask-clarify.ts',
      'api.ask_clarify.answered': 'apps/api/src/ask-clarify.ts', 'api.dig_brief.none': 'apps/api/src/dig-brief.ts',
      'api.dig_brief.answered': 'apps/api/src/dig-brief.ts'
    };
    expect([...rows].sort()).toEqual(Object.keys(written).sort());
    for (const [code, file] of Object.entries(written)) expect(read(file), code).toContain(`"${code}"`);
  });

  it('the times it gives are the code\'s own', async () => {
    const { DIG_RESULT_RETRY } = await import('../../apps/runner/src/dig-retry.js');
    expect(DIG_RESULT_RETRY).toEqual({ firstWaitMs: 5 * 60_000, longestWaitMs: 2 * 60 * 60_000, giveUpMs: 24 * 60 * 60_000 });
    expect(flat(policy)).toContain('after 5 minutes, then after longer and longer waits of up to 2 hours, for 24 hours');
  });

  it('the seven sentences\' table names the second cause of a choice that is gone', () => {
    const row = read('deploy/vps/README.md').split('\n').find(line => line.includes('| `CHOICE_GONE` |'))!;
    expect(row).toContain('READMISSION_END_GAME_NOT_KEPT');
    expect(row).toContain('api.wait.readmission_ask_again');
    expect(read('apps/api/src/readmission.ts')).toContain('READMISSION_END_GAME_NOT_KEPT = "READMISSION_END_GAME_NOT_KEPT"');
    expect(read('apps/api/src/index.ts')).toContain('api.wait.readmission_ask_again');
  });
});

describe('the step before Start, switched on in the upload: SHAPEON, POTS, STEPCHECK, STEPPROOF, and SB2 and SB3 with the row', async () => {
  const START = '## The step before Start, switched on in the upload';
  const ROOT = resolve(import.meta.dirname, '../..');
  const NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
  const section = sectionOf(guide, START);
  const named = (step: string) => {
    const found = blocksOf(section).filter(block => block.lines.some(line => line.startsWith(`# ${step}: `)));
    expect(found, step).toHaveLength(1);
    return [...found[0]!.lines];
  };
  const bash = (script: string[]) => { const out = spawnSync('bash', ['-c', script.join('\n')], { encoding: 'utf8' }); return `${out.stdout}`.trim(); };
  const shape = await import('../../packages/register/src/debate-shape-policy.js');
  const BASE = shape.debateShapePolicyStartValues();
  const START_VALUES = shape.debateShapeStartStepStartValues();

  it('sits between the Amazon section and the transition (the step list above is unchanged), and its four steps are scripts of the runbook\'s form', async () => {
    expect(guide.indexOf(`\n${START}\n`)).toBeGreaterThan(guide.indexOf('\n## The Amazon Bedrock gate: removed, and the steps every upload keeps\n'));
    expect(guide.indexOf(`\n${START}\n`)).toBeLessThan(guide.indexOf(`\n${TRANSITION}\n`));
    for (const name of ['SHAPEON', 'POTS', 'STEPCHECK', 'STEPPROOF']) {
      const lines = named(name);
      expect(lines.slice(0, 2), name).toEqual(['set -euo pipefail', NAMES_LINE]);
      expect(lines.at(-1), name).toBe(`echo ${name}_DONE`);
      for (const line of lines) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${name}: ${line}`).toBe(name);
        if (line.includes('_NOT_DONE')) expect(line, `${name}: ${line}`).toMatch(/exit 1/);
      }
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, name).toBe(0);
    }
    // STEPCHECK's and STEPPROOF's tool calls are the tools' real command lines.
    const wrong: string[] = [];
    for (const call of invocations(blocksOf(section))) { const reason = await parserReason(call); if (reason !== 'ACTOR_REFUSED') wrong.push(`${call.script}: ${reason}: ${call.line.trim()}`); }
    expect(wrong).toEqual([]);
    expect(named('STEPCHECK').join('\n')).toContain('lc settings-version.mjs check "$LABEL" "$ACT"');
    // STEPPROOF reads the start paths the step records (migration 0159's table and columns).
    expect(named('STEPPROOF').join('\n')).toContain("SELECT source||' width '||width||' paths '||path_count FROM core.start_path_set WHERE run_id = '$RID'");
    expect(read('migrations/0159_start_paths.sql')).toMatch(/CREATE TABLE IF NOT EXISTS core\.start_path_set \(\n  run_id uuid PRIMARY KEY,\n  source text NOT NULL[^\n]*'MENU'/);
  });

  it('POTS runs the staged gate code with -I -B and calls only what that code has; it prints no amount outside its screen-only lines', () => {
    const lines = named('POTS');
    expect(lines.join('\n')).toContain('/usr/bin/python3 -I -B - "$OPS" "$GO" <<\'PY\' || {');
    const gate = readFileSync(join(ROOT, 'packages/providers/ops/preview_budget_authority.py'), 'utf8');
    for (const name of ['load_helper', 'in_flight_worst_case', 'profile_of', 'final_writer_slots', 'read_caps', 'other_gate_budget']) {
      expect(lines.join('\n'), name).toContain(`gate.${name}(`);
      expect(gate, name).toContain(`def ${name}(`);
    }
    for (const name of ['GATE_PATHS = {', 'CAPS_OWNER_UID = ']) expect(gate, name).toContain(name);
    expect(lines.join('\n')).toContain("print('on your screen only, never pasted:')");
    expect(lines.join('\n')).toContain('four calls at once fit the Anthropic pot:');
  });

  it('SHAPEON adds only startStep, with the release\'s own start values, and refuses every row that would leave the step off', () => {
    const lines = named('SHAPEON');
    const lineUp = { kind: 'PREVIEW_LINE_UP_POLICY', free_model_ids: ['zai-org/GLM-5.3-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1017'], premium_model_ids: ['zai-org/GLM-5.3-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1017', 'claude-haiku-5-5'] };
    const good = { debateShapePolicy: BASE, engineVersionPolicy: { kind: 'ENGINE_VERSION_POLICY' }, lengthGuidancePolicy: { kind: 'LENGTH_GUIDANCE_POLICY' }, previewLineUpPolicy: lineUp } as Record<string, unknown>;
    const run = (rows: Record<string, unknown>) => {
      const dir = mkdtempSync(join(tmpdir(), 'guide-shapeon-'));
      try {
        for (const folder of ['S', 'rows', 'oart', 'capi']) mkdirSync(join(dir, folder));
        symlinkSync(ROOT, join(dir, 'capi', 'dialectical-engine'));
        writeFileSync(join(dir, 'S', 'active-before'), '23\n');
        writeFileSync(join(dir, 'S', 'native-plan.before.json'), `${JSON.stringify({ operation: 'verify', pad: 'x'.repeat(3400) })}\n`);
        writeFileSync(join(dir, 'oart', 'native-plan-publish.json'), JSON.stringify({ answerSeats: null, checkerChoice: { checker: 'deepseek' } }));
        for (const [key, value] of Object.entries(rows)) writeFileSync(join(dir, 'rows', `${key}.json`), JSON.stringify(value));
        const body = lines.slice(2).map(line => line.replaceAll(NODE, process.execPath));
        const out = spawnSync('bash', ['-c', ['set -euo pipefail', `S='${dir}/S'; OART='${dir}/oart'; CAPI='${dir}/capi'; R='${dir}/rows'; OKEY=r23-0123456789ab`,
          'activev() { echo 23; }', 'install() { echo "install $*" >> "$S/installs"; }',
          `psqlq() { case "$1" in *gpt-6-luna*) cat "$R"/*.json | grep -c gpt-6-luna || true;; *) K=$(printf '%s' "$1" | sed -n "s/.*row_key = '\\([A-Za-z]*\\)'.*/\\1/p"); if [ -f "$R/$K.json" ]; then cat "$R/$K.json"; fi;; esac; }`,
          ...body].join('\n')], { encoding: 'utf8' });
        const read = (name: string) => existsSync(join(dir, 'S', name)) ? readFileSync(join(dir, 'S', name), 'utf8') : null;
        return { last: out.stdout.trim().split('\n').at(-1), on: read('shape-on.json'), base: read('shape-base.json'), installs: read('installs') };
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const done = run(good);
    expect(done.last).toBe('SHAPEON_DONE');
    // One line each; the new row is the active one plus the release's own start values, and nothing else.
    expect(done.base!.split('\n')).toHaveLength(2);
    expect(JSON.parse(done.base!)).toEqual(BASE);
    expect(JSON.parse(done.on!)).toEqual({ ...BASE, startStep: START_VALUES });
    expect(shape.parseDebateShapePolicy(JSON.parse(done.on!)).startStep).toEqual(START_VALUES);
    expect(done.installs).toContain('/home/ubuntu/practice/shape-on.json');
    // Each row that would leave the step off stops it, and nothing is written.
    for (const [rows, reason] of [
      [{ ...good, debateShapePolicy: { ...BASE, enabled: false } }, /the debate shape row is absent or off/],
      [{ ...good, debateShapePolicy: undefined }, /the debate shape row is absent or off/],
      [{ ...good, debateShapePolicy: { ...BASE, startStep: START_VALUES } }, /carries startStep already/],
      [{ ...good, engineVersionPolicy: undefined }, /no engine row in force \(ENGINE_ROW_REQUIRED\)/],
      [{ ...good, engineVersionPolicy: { kind: 'ENGINE_VERSION_POLICY', enabled: false } }, /no engine row in force \(ENGINE_ROW_REQUIRED\)/],
      [{ ...good, lengthGuidancePolicy: undefined }, /no length row/],
      [{ ...good, modelScorecard: { kind: 'MODEL_SCORECARD' } }, /a scorecard row/],
      [{ ...good, previewLineUpPolicy: { ...lineUp, free_model_ids: ['zai-org/GLM-5.3-Flash', 'zai-org/GLM-5.3-Flash'] } }, /ONE_MAKER/],
      [{ ...good, previewLineUpPolicy: { ...lineUp, premium_model_ids: [...lineUp.premium_model_ids, 'us.openai.gpt-6-luna'] } }, /Luna/]
    ] as const) {
      const stopped = run(Object.fromEntries(Object.entries(rows).filter(([, value]) => value !== undefined)));
      expect(stopped.last, String(reason)).toMatch(/^SHAPEON_NOT_DONE: /);
      expect(stopped.last, String(reason)).toMatch(reason);
      expect(stopped.on, String(reason)).toBeNull();
    }
  }, 120_000);

  it('SB3 hands the row to the plan only with STARTSTEP=yes, and its delta may add the start step and nothing else', () => {
    const sb3 = scriptOf('SB3').lines;
    expect(sb3.find(line => line.startsWith('STARTSTEP='))).toMatch(/^STARTSTEP=''\s+# yes: this upload switches the step before Start on \(SHAPEON ran first\); else empty$/);
    const plan = sb3.find(line => line.startsWith('rel native-plan --operation plan --from "$FROM" '))!;
    expect(plan).toContain('--source-manifest "$ART/candidate-api-source.json" ${SHAPE:+--debate-shape "$SHAPE"} ${DS:+--checker deepseek');
    const choose = sb3.find(line => line.startsWith('case "$STARTSTEP" in'))!;
    const check = sb3.findIndex(line => line.startsWith('if [ -n "$SHAPE" ]; then jq -e --argjson s '));
    expect(check).toBeGreaterThan(sb3.findIndex(line => line.startsWith('jq -e --argjson n "$NAMED" ')));
    expect(check).toBeLessThan(sb3.findIndex(line => line.startsWith('sha256sum "$ART/native-plan-plan.json" "$ART/register-proposal.json" > "$S/plan-proposal.sha256"')));
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3-shape-'));
    try {
      const pick = (startstep: string, file: string | null) => {
        if (file === null) rmSync(join(dir, 'shape-on.json'), { force: true }); else writeFileSync(join(dir, 'shape-on.json'), file);
        return bash(['set -euo pipefail', `S='${dir}'; STARTSTEP='${startstep}'`, choose, 'echo "SHAPE=${SHAPE:-none}"']);
      };
      const on = `${JSON.stringify({ ...BASE, startStep: START_VALUES })}\n`;
      expect(pick('', null)).toBe('SHAPE=none');
      expect(pick('', on)).toBe(`SB3_NOT_DONE: SHAPEON's row exists but STARTSTEP is empty: set STARTSTEP=yes, or move ${dir}/shape-on.json aside first`);
      expect(pick('yes', on)).toBe(`SHAPE=${on.trim()}`);
      expect(pick('yes', null)).toMatch(/^SB3_NOT_DONE: STARTSTEP is yes but /);
      expect(pick('yes', `${on}${on}`)).toMatch(/^SB3_NOT_DONE: STARTSTEP is yes but /);
      expect(pick('maybe', on)).toBe('SB3_NOT_DONE: STARTSTEP is yes or empty');
      const delta = (oldRow: unknown, newRow: unknown, shapeRow: unknown = { ...BASE, startStep: START_VALUES }) => {
        writeFileSync(join(dir, 'register-proposal.json'), JSON.stringify({ delta: [{ rowKey: 'nodeRuntimeVersion', oldValueJsonText: '{}', newValueJsonText: '{}' },
          ...(newRow === null ? [] : [{ rowKey: 'debateShapePolicy', oldValueJsonText: JSON.stringify(oldRow), newValueJsonText: JSON.stringify(newRow) }])] }));
        return bash(['set -euo pipefail', `ART='${dir}'; SHAPE='${JSON.stringify(shapeRow)}'`, sb3[check]!, 'echo SHAPE_CHECKED']).split('\n');
      };
      expect(delta(BASE, { ...BASE, startStep: START_VALUES })).toEqual(['debate shape: only the start step added', 'SHAPE_CHECKED']);
      // The result policy may come with it (ENDGAME on); that is no other change.
      expect(delta(BASE, { ...BASE, startStep: START_VALUES, endGameAttackers: shape.END_GAME_ATTACKERS_START })).toEqual(['debate shape: only the start step added', 'SHAPE_CHECKED']);
      // A row written without mapStepBounds reads with the default one: that is no change.
      const { mapStepBounds: _bounds, ...withoutBounds } = BASE as Record<string, unknown>;
      expect(delta(withoutBounds, { ...BASE, startStep: START_VALUES })).toEqual(['debate shape: only the start step added', 'SHAPE_CHECKED']);
      const changedPlan = { ...BASE, plans: { ...BASE.plans, free: { ...BASE.plans.free, answers: BASE.plans.free.answers + 1 } }, startStep: START_VALUES };
      expect(delta(BASE, changedPlan)[0]).toMatch(/^SB3_NOT_DONE: the debate shape row changes more than the start step/);
      expect(delta(BASE, { ...BASE, enabled: false, startStep: START_VALUES })[0]).toMatch(/^SB3_NOT_DONE: /);
      expect(delta(BASE, null)[0]).toMatch(/^SB3_NOT_DONE: /);
      expect(delta(BASE, { ...BASE, startStep: { widths: { ...START_VALUES.widths, free: { options: [1], default: 1 } } } })[0]).toMatch(/^SB3_NOT_DONE: /);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('SB3 says in words how each watched row changes, with member names and counts and never a value', () => {
    const sb3 = scriptOf('SB3').lines;
    const at = sb3.findIndex(line => line.startsWith('jq -r \'["billingPolicy","costEnvelopePolicy","admissionPolicy",') && line.includes('watched row'));
    expect(at).toBeGreaterThan(sb3.findIndex(line => line.startsWith('if [ -n "$SHAPE" ]; then jq -e --argjson s ')));
    expect(at).toBeLessThan(sb3.findIndex(line => line.startsWith('sha256sum "$ART/native-plan-plan.json" "$ART/register-proposal.json" > "$S/plan-proposal.sha256"')));
    // The line reads the same watch list as A9's second line.
    const a9 = guide.split('\n').find(line => line.startsWith('jq -r \'["billingPolicy","costEnvelopePolicy"') && line.includes('WATCH_LIST_ABSENT'))!;
    expect(sb3[at]!.slice(0, sb3[at]!.indexOf(' as $w'))).toBe(a9.slice(0, a9.indexOf(' as $w')));
    const dir = mkdtempSync(join(tmpdir(), 'guide-sb3-watch-'));
    try {
      const row = (rowKey: string, change: string, oldValue: unknown, newValue: unknown) => ({ rowKey, change, oldValueJsonText: oldValue === null ? null : JSON.stringify(oldValue), newValueJsonText: JSON.stringify(newValue) });
      const run = (delta: unknown[]) => {
        writeFileSync(join(dir, 'register-proposal.json'), JSON.stringify({ delta }));
        return bash(['set -euo pipefail', `ART='${dir}'`, sb3[at]!, 'echo WATCH_READ']).split('\n');
      };
      expect(run([
        row('admissionPolicy', 'changed', { asks: { limit: 5 }, kind: 'A' }, { asks: { limit: 5 }, kind: 'A', start_step_calls: { limit: 7 } }),
        row('billingPolicy', 'changed', { enabled: true, withdrawal_countries: ['AT', 'US'], withdrawal_days: 14 }, { enabled: true, withdrawal_countries: ['AT', 'US', 'CA', 'AU'], withdrawal_days: 14 }),
        row('countryPolicy', 'changed', { countries: ['AT'] }, { countries: ['AT', 'CA'] }),
        row('debateShapePolicy', 'changed', BASE, { ...BASE, startStep: START_VALUES }),
        row('engineVersionPolicy', 'added', null, { kind: 'E' })
      ])).toEqual([
        'watched row admissionPolicy (changed): members added [start_step_calls], removed [], changed []',
        'watched row billingPolicy (changed): members added [], removed [], changed [withdrawal_countries: +2 -0]',
        'watched row debateShapePolicy (changed): members added [startStep], removed [], changed []',
        'watched row engineVersionPolicy (added): the whole value',
        'WATCH_READ'
      ]);
      // A changed number shows by its member's name only; a dropped member and a dropped country show too.
      const out = run([row('costEnvelopePolicy', 'changed', { daily_ceiling_micros: 11_000_000, kept: 1, gone: 2 }, { daily_ceiling_micros: 12_000_000, kept: 1 }),
        row('billingPolicy', 'changed', { withdrawal_countries: ['AT', 'US'] }, { withdrawal_countries: ['AT', 'CA'] })]);
      expect(out).toEqual(['watched row costEnvelopePolicy (changed): members added [], removed [gone], changed [daily_ceiling_micros]',
        'watched row billingPolicy (changed): members added [], removed [], changed [withdrawal_countries: +1 -1]', 'WATCH_READ']);
      expect(out.join(' ')).not.toMatch(/11000000|12000000/);
      expect(run([row('nodeRuntimeVersion', 'changed', {}, {})])).toEqual(['WATCH_READ']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // Final review E3 (release guide round): A9's watch line takes the result policy added alone (or the owner's results switch alone) as no
  // stop, exactly as SB3's watched-row line names it, and nothing else.
  it('A9 takes exactly the result policy added, or the owner\'s results switch, as no stop; any other change of the row stays a stop', () => {
    const a9 = guide.split('\n').find(line => line.startsWith('jq -r \'["billingPolicy","costEnvelopePolicy"') && line.includes('WATCH_LIST_ABSENT'))!;
    const dir = mkdtempSync(join(tmpdir(), 'guide-a9-result-'));
    try {
      const row = (rowKey: string, oldValue: unknown, newValue: unknown) => ({ rowKey, change: 'changed', oldValueJsonText: JSON.stringify(oldValue), newValueJsonText: JSON.stringify(newValue) });
      const run = (delta: unknown[]) => {
        writeFileSync(join(dir, 'register-proposal.json'), JSON.stringify({ delta }));
        return bash(['set -euo pipefail', `ART='${dir}'`, a9]).split('\n');
      };
      const NOTE = 'debateShapePolicy: only the result policy added (ENDGAME on, or the owner\'s results switch): no stop; ENDGAMEPOLICY reads it';
      const TESTERS = { free: 0, plus: 2, pro: 3, max: 3, premium: 3 };
      const { mapStepBounds: _bounds, ...noBounds } = BASE as Record<string, unknown>;
      void _bounds;
      expect(run([row('debateShapePolicy', BASE, { ...BASE, endGameAttackers: TESTERS })])).toEqual([NOTE, 'WATCH_LIST_ABSENT']);
      expect(run([row('debateShapePolicy', noBounds, { ...BASE, endGameAttackers: TESTERS })])).toEqual([NOTE, 'WATCH_LIST_ABSENT']);
      expect(run([row('debateShapePolicy', BASE, { ...BASE, endGame: false })])).toEqual([NOTE, 'WATCH_LIST_ABSENT']);
      expect(run([row('nodeRuntimeVersion', {}, {})])).toEqual(['WATCH_LIST_ABSENT']);
      // Anything else stays a stop: the start step beside it, another member, a changed member, results true, testers not an object.
      for (const next of [{ ...BASE, endGameAttackers: TESTERS, startStep: START_VALUES }, { ...BASE, endGameAttackers: TESTERS, enabled: false },
        { ...BASE, endGame: true }, { ...BASE, endGameAttackers: 3 }, { ...BASE, endGameAttackers: TESTERS, answerLength: {} }]) {
        expect(run([row('debateShapePolicy', BASE, next)]), JSON.stringify(Object.keys(next))).toEqual(['STOP: debateShapePolicy']);
      }
      expect(run([row('debateShapePolicy', { ...BASE, endGameAttackers: TESTERS }, { ...BASE, endGameAttackers: { ...TESTERS, plus: 1 } })])).toEqual(['STOP: debateShapePolicy']);
      expect(run([row('debateShapePolicy', BASE, { ...BASE, endGameAttackers: TESTERS }), row('billingPolicy', { a: 1 }, { a: 2 })]))
        .toEqual([NOTE, 'STOP: billingPolicy']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('SB2 and the hosted-base practice read the hosted billing from the practice folder, give formats the line-up, and practise with SHAPEON\'s row', async () => {
    const sb2 = sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB2. '))!);
    const practice = sectionOf(guide, '### The practice (on the Mac; owner rule: before every upload)');
    for (const text of [sb2, practice]) {
      expect(text).toContain('HB_ON="$(jq -c \'.billing="on"\' "$P/hosted-billing.json")"');
      expect(text).not.toContain('/etc/debateai-v3-preview/hosted-billing-v1.json');
    }
    // Three runs with the row: the debate whose rows must match SB3's, then the step on Free, then on a paid plan.
    const runs = blocksOf(sb2).flatMap(block => block.lines).filter(line => line.includes('practice.ts debate') && line.includes('--shape-policy "$P/shape-on.json"'));
    expect(runs).toHaveLength(3);
    expect(runs.filter(line => line.includes('--start-step free:3 --digs 0')).length).toBe(1);
    expect(runs.filter(line => line.includes('--start-step premium:5 --digs 0') && line.includes('PRACTICE_PERPLEXITY_SOCKET="$D/perplexity.sock"')).length).toBe(1);
    expect(sb2).not.toContain('start-step-shape.json"');
    // formats gets the line-up as a file, written from the export's newest version, kind left out.
    const formats = blocksOf(practice).flatMap(block => block.lines).find(line => line.includes('practice.ts formats'))!;
    expect(formats).toContain('--line-up "$P/line-up.json"');
    const write = blocksOf(practice).flatMap(block => block.lines).find(line => line.startsWith('jq -ce \'.versions[-1].register_version as $v'))!;
    const { parsePracticeLineUpText } = await import('../../tools/preview-practice/practice-settings.js');
    const dir = mkdtempSync(join(tmpdir(), 'guide-lineup-'));
    try {
      const lineUp = { free_model_ids: ['zai-org/GLM-5.3-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1017'], premium_model_ids: ['zai-org/GLM-5.3-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1017', 'claude-haiku-5-5'],
        thinking_levels: { 'deepseek-ai/DeepSeek-V4.1-Flash-1017': { level: 'low' } } };
      const exportOf = (newest: string) => JSON.stringify({ schema: 'x', versions: [{ register_version: '22' }, { register_version: newest }],
        rows: [{ register_version: '22', row_key: 'previewLineUpPolicy', value_json: JSON.stringify({ kind: 'PREVIEW_LINE_UP_POLICY', ...lineUp, free_model_ids: ['old'] }) },
          { register_version: '23', row_key: 'previewLineUpPolicy', value_json: JSON.stringify({ kind: 'PREVIEW_LINE_UP_POLICY', ...lineUp }) }] });
      writeFileSync(join(dir, 'register-export.json'), exportOf('23'));
      expect(bash([`P='${dir}'`, write])).toBe('LINE_UP_FILE_WRITTEN');
      expect(JSON.parse(readFileSync(join(dir, 'line-up.json'), 'utf8'))).toEqual({ lineUp });
      expect(parsePracticeLineUpText(readFileSync(join(dir, 'line-up.json'), 'utf8')).free_model_ids).toEqual(lineUp.free_model_ids);
      // No line-up row in the newest version: nothing is printed.
      writeFileSync(join(dir, 'register-export.json'), exportOf('24'));
      expect(bash([`P='${dir}'`, write])).toBe('');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

// What an upload with a full release lock, a restart still owed and an archived package store needs before the
// downtime, and the staging's A4, A6 and A7 as scripts of the runbook's form. Every label and path below is made up.
describe('before the downtime: room in the release lock, the package store, and A4 to A7 as scripts', () => {
  const ROOT = resolve(import.meta.dirname, '../..');
  const run = (script: string[]) => { const out = spawnSync('bash', ['-c', script.join('\n')], { encoding: 'utf8' }); return `${out.stdout}`.trim().split('\n').at(-1)!; };
  const between = (lines: readonly string[], first: (line: string) => boolean, last: (line: string) => boolean) => {
    const from = lines.findIndex(first), to = lines.findIndex((line, index) => index > from && last(line));
    expect(from, 'first line').toBeGreaterThan(-1);
    expect(to, 'last line').toBeGreaterThan(from);
    return lines.slice(from, to + 1);
  };

  it('SB4 reads the lock before the release check and, when it is full, names the retired release SB15 may archive', () => {
    const sb4 = scriptOf('SB4').lines;
    const room = between(sb4, line => line.startsWith('# Room in the release lock'), line => line.startsWith('echo "release lock: '));
    expect(sb4.indexOf(room[0]!)).toBeGreaterThan(sb4.findIndex(line => line.startsWith('if [ "$HC" = 1 ]')));
    expect(sb4.indexOf(room.at(-1)!)).toBeLessThan(sb4.findIndex(line => line.includes('lc release-check.mjs check')));
    for (const line of room.filter(code)) expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|mv|install|chown|chmod|tee|put|nat|rel|pre)\s|systemctl (start|stop|restart|daemon-reload)/);
    // The most the lock holds is read from the release's own prestart.mjs, the file whose pin would refuse.
    expect(read('deploy/preview-lifecycle/v1/prestart.mjs')).toMatch(/^const MAX_RELEASES = 4;/m);
    const releases = { 'old1-r20-v1': '2026-10-01', 'old2-r21-v1': '2026-10-08', 'old3-r22-v1': '2026-10-15', 'cur-r23-v1': '2026-10-22' } as Record<string, string>;
    const relayOf = (label: string) => `{ path=/usr/bin/node ; argv[]=/usr/bin/node /opt/debateai-v3-preview/releases/auth-dev-candidate-${label}-api/dialectical-engine/deploy/turnstile/siteverify-relay.mjs ; ignore_errors=no }`;
    const folderOf = (label: string) => `/opt/debateai-v3-preview/releases/auth-dev-candidate-${label}-api/dialectical-engine`;
    const lockRoom = (o: { lock?: Record<string, string>; label?: string; relay?: string; workdir?: string; ownStore?: boolean; storeOf?: string; retired?: string[] }) => {
      const dir = mkdtempSync(join(tmpdir(), 'guide-lockroom-'));
      try {
        const lock = o.lock ?? releases;
        writeFileSync(join(dir, 'lock.json'), JSON.stringify({ schema: 'preview-lifecycle-release-lock-v2', releases: Object.fromEntries(Object.entries(lock).map(([label, day]) => [label,
          { releaseKey: 'r1-000000000000', slot: 'A', databaseAhead: null, services: { api: { pinnedAt: `${day}T10:00:00.000Z` }, ui: { pinnedAt: `${day}T09:00:00.000Z` } } }])) }));
        mkdirSync(join(dir, 'capi'));
        symlinkSync(ROOT, join(dir, 'capi', 'dialectical-engine'));
        if (o.ownStore ?? true) mkdirSync(join(dir, 'store', 'v11'), { recursive: true });
        const retired = o.retired ?? ['old1-r20-v1', 'old2-r21-v1', 'old3-r22-v1'];
        const status = JSON.stringify({ releases: Object.keys(lock).map(label => ({ label, state: label === 'cur-r23-v1' ? 'CURRENT' : retired.includes(label) ? 'RETIRED' : 'DRAINING' })) });
        return run(['set -euo pipefail', `LOCK='${dir}/lock.json'; CAPI='${dir}/capi'; LABEL='${o.label ?? 'new-r24-v1'}'; OLABEL=cur-r23-v1; STORE='${dir}/store'`,
          `OSTORE='/opt/debateai-v3-preview/artifacts/auth-dev-${o.storeOf ?? 'cur-r23-v1'}/pnpm-store'`,
          `lc() { [ "$1 $2" = 'release-check.mjs status' ] && printf '%s\\n' '${status}'; }`,
          // systemctl show -p <property> --value: the relay unit's ExecStart, or its WorkingDirectory (the unit's own is the current API's folder).
          `systemctl() { case "$3" in ExecStart) printf '%s\\n' '${o.relay ?? relayOf('old3-r22-v1')}';; WorkingDirectory) printf '%s\\n' '${o.workdir ?? '/opt/debateai-v3-preview/current-api/dialectical-engine'}';; esac; }`,
          'readlink() { printf \'%s\\n\' "$2"; }', ...room]);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const archive = (label: string) => `SB4_NOT_DONE: the release lock is full (4 of 4 releases), so this release's pin would be refused (RELEASE_LOCK_INVALID): archive ${label} first with SB15 (PREV='${label}', on the owner's yes; the site stays up), then run SB4 again`;
    // Room: three releases, or this release pinned already (a run again after DR5 or SB10).
    const three = Object.fromEntries(Object.entries(releases).slice(1));
    expect(lockRoom({ lock: three })).toBe('release lock: 3 of 4 releases, room for new-r24-v1');
    expect(lockRoom({ label: 'old1-r20-v1' })).toBe('release lock: 4 of 4 releases, room for old1-r20-v1');
    // Full: the retired release pinned longest ago, never the old release, the relay's or the store's.
    expect(lockRoom({})).toBe(archive('old1-r20-v1'));
    expect(lockRoom({ relay: relayOf('old1-r20-v1') })).toBe(archive('old2-r21-v1'));
    expect(lockRoom({ relay: relayOf('old1-r20-v1'), ownStore: false, storeOf: 'old2-r21-v1' })).toBe(archive('old3-r22-v1'));
    // The store this upload started from stays even when this upload made its own: a staging again from the old release needs it.
    expect(lockRoom({ ownStore: true, storeOf: 'old1-r20-v1' })).toBe(archive('old2-r21-v1'));
    // The relay's working folder holds its release back too, written as the unit writes it or with systemd's optional mark.
    expect(lockRoom({ workdir: folderOf('old1-r20-v1') })).toBe(archive('old2-r21-v1'));
    expect(lockRoom({ workdir: `!${folderOf('old1-r20-v1')}` })).toBe(archive('old2-r21-v1'));
    expect(lockRoom({ relay: relayOf('old1-r20-v1'), workdir: folderOf('old2-r21-v1') })).toBe(archive('old3-r22-v1'));
    expect(lockRoom({ workdir: '' })).toBe(archive('old1-r20-v1'));
    expect(lockRoom({ retired: ['old2-r21-v1', 'old3-r22-v1'] })).toBe(archive('old2-r21-v1'));
    expect(lockRoom({ relay: relayOf('old1-r20-v1'), ownStore: false, storeOf: 'old2-r21-v1', retired: ['old1-r20-v1', 'old2-r21-v1'] }))
      .toBe("SB4_NOT_DONE: the release lock is full (4 of 4 releases), so this release's pin would be refused, and no retired release can be archived: the old release is the way back, and the Turnstile relay's and the package store's releases stay: ask");
    // A relay outside the release folders holds none of them back; an unread one names nothing.
    expect(lockRoom({ relay: '{ path=/usr/bin/node ; argv[]=/usr/bin/node /opt/debateai-v3-preview/turnstile/siteverify-relay.mjs ; }' })).toBe(archive('old1-r20-v1'));
    expect(lockRoom({ relay: '' })).toBe("SB4_NOT_DONE: the release lock is full (4 of 4 releases), and the Turnstile relay's program path is unread, so no release can be named for SB15: ask");
    // PRECHECK, right before the yes, reads the same room again, and a full lock is one of its BAD subjects.
    const precheck = scriptOf('PRECHECK').lines;
    const again = between(precheck, line => line.startsWith('# Room in the release lock for DR5'), line => line.includes('bad release-lock '));
    const roomAgain = (count: number, label = 'new-r24-v1') => {
      const dir = mkdtempSync(join(tmpdir(), 'guide-precheck-room-'));
      try {
        writeFileSync(join(dir, 'lock.json'), JSON.stringify({ releases: Object.fromEntries(Object.keys(releases).slice(0, count).map(name => [name, {}])) }));
        mkdirSync(join(dir, 'capi'));
        symlinkSync(ROOT, join(dir, 'capi', 'dialectical-engine'));
        return spawnSync('bash', ['-c', ['set -euo pipefail', `LOCK='${dir}/lock.json'; CAPI='${dir}/capi'; LABEL='${label}'`,
          "BAD=''; bad() { echo \"BAD ($1): $2\"; BAD=\"$BAD $1\"; }", ...again, 'echo "BAD=$BAD"'].join('\n')], { encoding: 'utf8' }).stdout.trim().split('\n');
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    expect(roomAgain(3)).toEqual(['release lock: 3 of 4 releases', 'BAD=']);
    expect(roomAgain(4, 'old1-r20-v1')).toEqual(['release lock: 4 of 4 releases', 'BAD=']);
    expect(roomAgain(4)).toEqual(['release lock: 4 of 4 releases', "BAD (release-lock): the release lock has no room for this release's pin at DR5: SB4 names the retired release SB15 may archive first", 'BAD= release-lock']);
  });

  it('SB1 takes the old release\'s own store, else the one its upload\'s names file names, and stops when that one is gone', () => {
    const sb1 = scriptOf('SB1').lines;
    expect(sb1.some(line => line.startsWith('OSTORE=\''))).toBe(false);
    const store = between(sb1, line => line.startsWith('# OSTORE, the pnpm store A3 starts from'), line => line.startsWith('echo "pnpm store for A3: '));
    expect(sb1.indexOf(store[0]!)).toBeGreaterThan(sb1.findIndex(line => line.startsWith('OLABEL=$(')));
    expect(sb1.indexOf(store.at(-1)!)).toBeLessThan(sb1.findIndex(line => line.startsWith('{ printf \'REV=%s\\nLABEL=%s\\n')));
    const pick = (o: { own?: boolean; names?: string | null; older?: boolean }) => {
      const dir = mkdtempSync(join(tmpdir(), 'guide-sb1-store-'));
      try {
        const artifacts = join(dir, 'artifacts'), archive = join(dir, 'archive');
        mkdirSync(archive);
        if (o.own) mkdirSync(join(artifacts, 'auth-dev-cur-r23-v1', 'pnpm-store', 'v11'), { recursive: true });
        if (o.older) mkdirSync(join(artifacts, 'auth-dev-old-r22-v1', 'pnpm-store', 'v11'), { recursive: true });
        if (o.names !== null) writeFileSync(join(archive, 'r23-names.sh'), `REV=x\nLABEL=cur-r23-v1\nOSTORE=${o.names ?? `${artifacts}/auth-dev-old-r22-v1/pnpm-store`}\n`);
        writeFileSync(join(archive, 'r22-names.sh'), `REV=y\nLABEL=old-r22-v1\nOSTORE=${artifacts}/auth-dev-older-r21-v1/pnpm-store\n`);
        const body = store.map(line => line.replaceAll('/opt/debateai-v3-preview/artifacts/', `${artifacts}/`).replaceAll('/root/preview-archive/', `${archive}/`));
        return run(['set -euo pipefail', 'OLABEL=cur-r23-v1', ...body]).replaceAll(dir, '<dir>');
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    expect(pick({ own: true, older: true })).toBe('pnpm store for A3: <dir>/artifacts/auth-dev-cur-r23-v1/pnpm-store');
    expect(pick({ older: true })).toBe('pnpm store for A3: <dir>/artifacts/auth-dev-old-r22-v1/pnpm-store');
    expect(pick({})).toBe('SB1_NOT_DONE: no pnpm store to start from: cur-r23-v1 has none of its own, and the one its upload\'s names file names (<dir>/artifacts/auth-dev-old-r22-v1/pnpm-store) is gone (its release archived?): ask');
    expect(pick({ names: null, older: true })).toBe('SB1_NOT_DONE: no pnpm store to start from: cur-r23-v1 has none of its own, and the one its upload\'s names file names (none) is gone (its release archived?): ask');
  });

  it('SB15 never archives the release whose folder holds the store the next upload starts from', () => {
    const sb15 = scriptOf('SB15').lines;
    const guard = sb15.find(line => line.startsWith('[ -d "$STORE/v11" ] || case "$OSTORE" in'))!;
    expect(sb15.indexOf(guard)).toBeLessThan(sb15.findIndex(line => line.startsWith('AR=$(lc release-archive.mjs archive')));
    const check = (o: { own: boolean; storeOf: string }) => {
      const dir = mkdtempSync(join(tmpdir(), 'guide-sb15-store-'));
      try {
        if (o.own) mkdirSync(join(dir, 'store', 'v11'), { recursive: true });
        return run(['set -euo pipefail', `STORE='${dir}/store'; LABEL=new-r24-v1; PREV=old1-r20-v1; OSTORE='/opt/debateai-v3-preview/artifacts/auth-dev-${o.storeOf}/pnpm-store'`, guard, 'echo ARCHIVE_GOES_ON']);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    expect(check({ own: true, storeOf: 'old1-r20-v1' })).toBe('ARCHIVE_GOES_ON');
    expect(check({ own: false, storeOf: 'old2-r21-v1' })).toBe('ARCHIVE_GOES_ON');
    expect(check({ own: false, storeOf: 'old1-r20-v1' })).toMatch(/^SB15_NOT_DONE: new-r24-v1 has no pnpm store of its own and installed from the one in old1-r20-v1's folder /);
    // SB15 takes the label SB4 named; its text and NAME2 read the relay's working folder as well as its program.
    expect(sb15).toContain("PREV='<the label SB4 named, or else the release that was current before OLABEL>'");
    const text = sectionOf(guide, '### SB15. Later, on the owner\'s yes: the archive').replace(/\s+/g, ' ');
    expect(text).toContain('`systemctl show -p WorkingDirectory --value debateai-preview-turnstile`');
    const name2 = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
    expect(name2).toContain('RW=$(systemctl show -p WorkingDirectory --value debateai-preview-turnstile || true); RWR=\'\'; if [ -n "${RW#!}" ]; then RWR=$(readlink -f "${RW#!}" 2>/dev/null || true); fi');
    // NAME2's relay lines, run with the server's readlink (uutils), which answers the folder it runs in for an empty
    // path where GNU's and BSD's fail: a unit that names no working folder must not have that folder printed as its own.
    const relayLines = between(name2.split('\n'), line => line.startsWith("# The relay's program and working folder."), line => line.startsWith('echo "the Turnstile relay runs '));
    const name2Relay = (o: { exec?: string; workdir?: string }) => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'guide-name2-relay-')));
      try {
        writeFileSync(join(dir, 'siteverify-relay.mjs'), '// relay\n');
        mkdirSync(join(dir, 'work'));
        return run(['set -euo pipefail', `cd '${dir}'`,
          `systemctl() { case "$3" in ExecStart) printf '%s\\n' '${o.exec ?? `{ path=/usr/bin/node ; argv[]=/usr/bin/node ${dir}/siteverify-relay.mjs ; ignore_errors=no }`}';; WorkingDirectory) printf '%s\\n' '${(o.workdir ?? '').replace('DIR', dir)}';; esac; }`,
          'readlink() { if [ -z "$2" ]; then pwd; else printf \'%s\\n\' "$2"; fi; }',
          'stat() { case "$2" in "%U %F") echo "root regular file";; %a) echo 644;; esac; }', ...relayLines]).replaceAll(dir, 'DIR');
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    expect(name2Relay({})).toBe('the Turnstile relay runs DIR/siteverify-relay.mjs: never archive or remove the folders that hold them');
    expect(name2Relay({ workdir: '!DIR/work' })).toBe('the Turnstile relay runs DIR/siteverify-relay.mjs, in DIR/work: never archive or remove the folders that hold them');
    expect(name2Relay({ workdir: 'DIR/gone' })).toBe('NAME2_NOT_DONE: the relay\'s working folder (DIR/gone) is missing; NAME3 and NAME5 restart the relay: ask');
    expect(name2Relay({ exec: '{ path=/usr/bin/node ; argv[]=/usr/bin/node /srv/other.mjs }' })).toMatch(/^NAME2_NOT_DONE: the relay's program \(not named in its unit\) is missing, /);
    // A full lock found at DR5 after all: the text names the way on.
    expect(sectionOf(guide, '#### DR5. Publish, verify plan, first proof, launch plans, pins, drop-ins, stage').replace(/\s+/g, ' '))
      .toContain('A pin refused with `RELEASE_LOCK_INVALID` (and nothing pinned) means the lock was full after all');
  });

  it('A4, A6 and A7 are scripts of the runbook\'s form, and their tool calls are the tool\'s real command lines', async () => {
    const section = sectionOf(guide, '### A4-A7. Manifests, build values, UI builds, verify');
    const named = (step: string) => {
      const found = blocksOf(section).filter(block => block.lines.some(line => line.startsWith(`# ${step}: `)));
      expect(found, step).toHaveLength(1);
      return found[0]!;
    };
    for (const step of ['A4', 'A5', 'A6', 'A7']) {
      const { lines } = named(step);
      expect(lines.slice(0, 2), step).toEqual(['set -euo pipefail', NAMES_LINE]);
      expect(lines.at(-1), step).toBe(`echo ${step}_DONE`);
      for (const line of lines) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${step}: ${line}`).toBe(step);
        if (line.includes('_NOT_DONE')) expect(line, `${step}: ${line}`).toMatch(/exit 1/);
      }
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, step).toBe(0);
    }
    const wrong: string[] = [];
    const calls = invocations(['A4', 'A6', 'A7'].map(named));
    expect(calls.map(call => call.argv[0])).toEqual(['source-manifest', 'ui-build', 'verify', 'verify', 'verify', 'operator-digest']);
    for (const call of calls) { const reason = await parserReason(call); if (reason !== 'ACTOR_REFUSED') wrong.push(`${call.script}: ${reason}: ${call.line.trim()}`); }
    expect(wrong).toEqual([]);
    // A6 takes the names file's key on the template layout, and works it out as A5 does on the old one.
    const key = named('A6').lines.find(line => line.startsWith('[ -n "${KEY:-}" ] || KEY='))!;
    const dir = mkdtempSync(join(tmpdir(), 'guide-a6-key-'));
    try {
      writeFileSync(join(dir, 'register-before'), '23\n');
      const rev = '0123456789ab'.padEnd(40, 'c');
      expect(run(['set -euo pipefail', `S='${dir}'; REV=${rev}`, key, 'echo "$KEY"'])).toBe('r24-0123456789ab');
      expect(run(['set -euo pipefail', `S='${dir}'; REV=${rev}; KEY=r30-0123456789ab`, key, 'echo "$KEY"'])).toBe('r30-0123456789ab');
    } finally { rmSync(dir, { recursive: true, force: true }); }
    // The order on the template layout, in the guide and in the owner's runbook.
    expect(section.replace(/\s+/g, ' ')).toContain('so the order there is A4, SB1b, A6, A7');
    expect(read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ')).toContain('A3, A4, SB1b (in place of A5), A6 and A7');
  });
});

describe('the upload that seats a model\'s newer build (DeepSeek\'s -1017): its steps, run by bash on a made-up server', async () => {
  const ROOT = resolve(import.meta.dirname, '../..');
  const section = sectionOf(guide, '## A newer build of a seated model: the upload that brings it (DeepSeek\'s -1017)');
  const flat = section.replace(/\s+/g, ' ');
  const named = (step: string) => {
    const found = blocksOf(section).filter(block => block.lines.some(line => line.startsWith(`# ${step}: `)));
    expect(found, step).toHaveLength(1);
    return [...found[0]!.lines];
  };
  const NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
  const OLDM = 'deepseek-ai/DeepSeek-V4.1-Flash', NEWM = 'deepseek-ai/DeepSeek-V4.1-Flash-1017';
  const { PREVIEW_LATER_PROVIDER_REFS, PREVIEW_REVIEWED_PROVIDER_REFS, previewModelRowForRef, previewTargetJsonRow } = await import('../../packages/providers/src/preview-models.js');
  const { assertDeploymentProviderTargets, assertPricedProviderTargets, parseProviderDiscoveryTargets } = await import('../../packages/providers/src/index.js');
  const { assertPreviewTargetSet } = await import('../../packages/providers/src/preview-test.js');
  const { assertPreviewLineUpSeatable, parsePreviewLineUp } = await import('../../packages/providers/src/preview-line-up.js');
  // The server's addresses before this upload (no later ref), and after DS1017_ENV: every reviewed ref, in register order.
  const OLD_ROWS = PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => !PREVIEW_LATER_PROVIDER_REFS.includes(ref)).map(ref => previewTargetJsonRow(ref));
  const NEW_ROWS = PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => ref !== 'preview:gpt-6-luna-openai').map(ref => previewTargetJsonRow(ref));
  const targetsOf = (text: string) => JSON.parse(/^PROVIDER_DISCOVERY_TARGETS_JSON=(.*)$/m.exec(text)![1]!) as unknown[];
  /** The start check GATEREADY runs with the release's own code: how many addresses it accepts, or why it refuses. */
  const startCheck = (rows: unknown[]) => {
    const configured = PREVIEW_REVIEWED_PROVIDER_REFS.map(providerRef => ({ providerRef, maker: previewModelRowForRef(providerRef)!.maker, adapterKind: previewModelRowForRef(providerRef)!.adapterKind }));
    try {
      const targets = parseProviderDiscoveryTargets(JSON.stringify(rows), configured);
      assertDeploymentProviderTargets(targets, { mode: 'hosted', nodeEnv: 'production' }); assertPricedProviderTargets(targets, 'hosted'); assertPreviewTargetSet(targets);
      return `accepted ${targets.length}`;
    } catch (error) { return `refused ${(error as Error).message}`; }
  };
  /** A made-up server in a new folder: the release folder (a link to this checkout), its etc, S, ART and a gate folder. */
  function server() {
    const dir = mkdtempSync(join(tmpdir(), 'guide-ds1017-'));
    mkdirSync(join(dir, 'capi'));
    symlinkSync(ROOT, join(dir, 'capi', 'dialectical-engine'));
    for (const folder of ['etc/auth-dev-v1', 'S', 'art', 'gd', 'pd']) mkdirSync(join(dir, folder), { recursive: true });
    return dir;
  }
  /** A made-up release's name for the names line: "r", a register version and twelve hex digits. */
  const MADE_UP_RELEASE = ['r39', '0123456789ab'].join('-');
  /**
   * A server step run by bash on that made-up server: its own lines after the names file, the paths moved into it. The
   * scratch folder reaches the shell as the variable `D`, never as a path written into the text: a folder name with a
   * quote in it could otherwise end the text's own quoting.
   */
  function step(dir: string, lines: readonly string[], extra: readonly string[] = []) {
    const body = lines.slice(2).map(line => line.replaceAll('/etc/debateai-v3-preview/', '$D/etc/').replaceAll(NODE, process.execPath)
      .replaceAll('/usr/bin/python3 -I', 'stubpy'));
    const setup = ['set -euo pipefail',
      `E="$D/etc/auth-dev-v1"; LABEL=rX; OLABEL=rW; SLOT=B; OSLOT=A; ${['KEY', MADE_UP_RELEASE].join('=')}; CAPI="$D/capi"; S="$D/S"; ART="$D/art"; GD="$D/gd"; PD="$D/pd"`,
      "stat() { echo '640 root'; }", ...extra];
    const out = spawnSync('bash', ['-c', [...setup, ...body].join('\n')], { encoding: 'utf8', env: { ...process.env, D: dir } });
    return out.stdout.trim().split('\n');
  }

  it('the section says where each step comes, and its scripts are of the runbook\'s form and parse', () => {
    const rows = section.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| When') && !line.startsWith('| Gate'));
    expect(rows.filter(row => !row.startsWith('| DeepInfra') && !row.startsWith('| Anthropic') && !row.startsWith('| Perplexity') && !row.startsWith('| NanoGPT') && !row.startsWith('| OpenAI'))
      .map(row => row.split('|')[1]!.trim())).toEqual(['after A7, before SB2', 'right after that, before SB2', 'before SB2, on the server', 'before SB2, on the Mac', 'SB1b', 'SB3',
      'right after SB5 (on the drained path, DR1)', 'right before the owner\'s yes', 'after SB14, on the owner\'s yes']);
    // The gate table names all four installed gates, the NanoGPT gate included, with the folders GATES4 reads, and not the removed Amazon gate.
    for (const gate of ['nanogpt-budget-v1', 'provider-nanogpt-go-v1.json', 'provider-nanogpt-authority-v1', 'debateai-preview-nanogpt-budget.service', 'deepinfra-budget-v3'])
      expect(section, gate).toContain(gate);
    expect(section).not.toContain('bedrock-budget-v1');
    for (const name of ['DS1017_GO', 'LINEUP1017', 'DS1017_ENV', 'UILIST']) {
      const lines = named(name);
      expect(lines.slice(0, 2), name).toEqual(['set -euo pipefail', NAMES_LINE]);
      expect(lines.at(-1), name).toBe(`echo ${name}_DONE`);
      for (const line of lines) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${name}: ${line}`).toBe(name);
        if (line.includes('_NOT_DONE')) expect(line, `${name}: ${line}`).toMatch(/exit 1/);
      }
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, name).toBe(0);
    }
    const mac = named('DS1017ROW');
    expect(mac.slice(0, 3)).toEqual(['#!/usr/bin/env bash', expect.stringMatching(/^# DS1017ROW: /), 'set -euo pipefail']);
    expect(mac.at(-1)).toBe('echo DS1017ROW_DONE');
    expect(spawnSync('bash', ['-n'], { input: mac.join('\n') }).status).toBe(0);
    // The practice's row and the server's are printed by the same call of the release's own code.
    expect(mac.join('\n')).toContain('previewTargetJsonRow(\\"preview:deepseek-v4-1-flash-1017\\")');
    expect(named('DS1017_ENV').join('\n')).toContain('previewTargetJsonRow("preview:deepseek-v4-1-flash-1017")');
    // The gate's GO is never written from scratch, and the older build stays switched on.
    expect(flat).toContain('never install step 4\'s `jq -n`');
    expect(flat).toContain('The older build stays switched on for the debates admitted on a version that seats it.');
    // SB3 takes the file, and the other places that read the gates and the files point here.
    expect(guide).toContain('# "$ART/line-up.json" when LINEUP1017 wrote it (a seated model moved to its newer build)');
    expect(guide.replace(/\s+/g, ' ')).toContain('this release\'s start check of the addresses: accepted 9; of the configuration: accepted`, then `GATEREADY_DONE` (8 and `accepted 8` on a server whose files do not hold DeepSeek\'s -1017 row yet');
    expect(guide.replace(/\s+/g, ' ')).toContain('is deployed before the practice (SB2), on every gate that is on, at once; a gate that is off is left as it is');
  });

  it('the old build may not be seated by the new code, the swapped line-up may, and the new addresses pass the release\'s start check', () => {
    const lineUp = { free_model_ids: ['zai-org/GLM-5.3-Flash', OLDM, 'claude-haiku-5-5'], premium_model_ids: ['zai-org/GLM-5.3-Flash', OLDM, 'XiaomiMiMo/MiMo-V2.6-Pro', 'claude-haiku-5-5'], thinking_levels: { [OLDM]: { level: 'low' } } };
    expect(() => assertPreviewLineUpSeatable(parsePreviewLineUp(lineUp))).toThrow(/replaced/);
    expect(startCheck(OLD_ROWS)).toBe(`accepted ${OLD_ROWS.length}`);
    expect(startCheck(NEW_ROWS)).toBe(`accepted ${NEW_ROWS.length}`);
    expect(NEW_ROWS.length).toBe(OLD_ROWS.length + 1);
  });

  it('LINEUP1017 writes the active line-up with the newer build in both lists and the thinking table, and nothing when it is not seated', () => {
    const dir = server();
    try {
      const row = { lineUp: { free_model_ids: ['zai-org/GLM-5.3-Flash', OLDM, 'claude-haiku-5-5'], premium_model_ids: ['zai-org/GLM-5.3-Flash', OLDM, 'XiaomiMiMo/MiMo-V2.6-Pro', 'claude-haiku-5-5'], thinking_levels: { [OLDM]: { level: 'low' }, 'claude-haiku-5-5': { level: 'medium' } } } };
      writeFileSync(join(dir, 'row.json'), JSON.stringify(row));
      writeFileSync(join(dir, 'S', 'active-before'), '38\n');
      const psqlq = 'psqlq() { cat "$D/row.json"; }';
      const out = step(dir, named('LINEUP1017'), [psqlq]);
      expect(out.at(-1), out.join('\n')).toBe('LINEUP1017_DONE');
      expect(out).toContain(`free: zai-org/GLM-5.3-Flash, ${NEWM}, claude-haiku-5-5`);
      const written = JSON.parse(readFileSync(join(dir, 'art', 'line-up.json'), 'utf8'));
      expect(written).toEqual({ lineUp: { free_model_ids: ['zai-org/GLM-5.3-Flash', NEWM, 'claude-haiku-5-5'], premium_model_ids: ['zai-org/GLM-5.3-Flash', NEWM, 'XiaomiMiMo/MiMo-V2.6-Pro', 'claude-haiku-5-5'], thinking_levels: { [NEWM]: { level: 'low' }, 'claude-haiku-5-5': { level: 'medium' } } } });
      // The file is one the new code may seal: the same parser and seat check as SB3's publish kit.
      expect(() => assertPreviewLineUpSeatable(parsePreviewLineUp(written.lineUp))).not.toThrow();
      // A second run finds the file and changes nothing.
      expect(step(dir, named('LINEUP1017'), [psqlq]).at(-1)).toMatch(/^LINEUP1017_NOT_DONE: .*line-up\.json exists \(look first\)$/);
      // A line-up without the older build: nothing written, LINEUP stays empty.
      rmSync(join(dir, 'art', 'line-up.json'));
      writeFileSync(join(dir, 'row.json'), JSON.stringify({ lineUp: { ...row.lineUp, free_model_ids: ['zai-org/GLM-5.3-Flash', 'claude-haiku-5-5'], premium_model_ids: ['zai-org/GLM-5.3-Flash', 'claude-haiku-5-5'], thinking_levels: null } }));
      const none = step(dir, named('LINEUP1017'), [psqlq]);
      expect(none).toContain('the active line-up does not seat the older build: leave SB3\'s LINEUP empty (nothing written)');
      expect(none.at(-1)).toBe('LINEUP1017_DONE');
      expect(existsSync(join(dir, 'art', 'line-up.json'))).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 30_000);

  it('DS1017_ENV adds the release\'s own row right after the older build in both files, once, and BEDROCK_ENV\'s order still holds', () => {
    const dir = server();
    try {
      const file = (service: string) => join(dir, 'etc', 'auth-dev-v1', `${service}-rX.env`);
      const before = `REGISTER_VERSION=39\nPROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(OLD_ROWS)}\nNODE_ENV=production\n`;
      for (const service of ['api', 'runner']) writeFileSync(file(service), before, { mode: 0o600 });
      const out = step(dir, named('DS1017_ENV'));
      expect(out.slice(-3), out.join('\n')).toEqual([`api-rX.env: ${NEW_ROWS.length} model addresses, the newer build's right after the older one`,
        `runner-rX.env: ${NEW_ROWS.length} model addresses, the newer build's right after the older one`, 'DS1017_ENV_DONE']);
      for (const service of ['api', 'runner']) {
        const text = readFileSync(file(service), 'utf8');
        expect(targetsOf(text)).toEqual(NEW_ROWS);
        expect(text.replace(/^PROVIDER_DISCOVERY_TARGETS_JSON=.*$/m, '')).toBe(before.replace(/^PROVIDER_DISCOVERY_TARGETS_JSON=.*$/m, ''));
        expect(readFileSync(join(dir, 'S', `${service}-rX.env.before-ds1017`), 'utf8')).toBe(before);
      }
      // NanoGPT's row for Luna stays last, as BEDROCK_ENV and LUNAROW keep it; the release's start check accepts the list.
      expect((targetsOf(readFileSync(file('api'), 'utf8')) as Array<{ provider_ref: string }>).slice(-1).map(row => row.provider_ref)).toEqual(['preview:gpt-6-luna-nanogpt']);
      expect(startCheck(targetsOf(readFileSync(file('api'), 'utf8')))).toBe(`accepted ${NEW_ROWS.length}`);
      // A second run changes nothing.
      const once = readFileSync(file('api'), 'utf8');
      expect(step(dir, named('DS1017_ENV')).at(-1)).toBe('DS1017_ENV_DONE');
      expect(readFileSync(file('api'), 'utf8')).toBe(once);
      // A file without the older build's row: it stops, nothing changes (the copies of the runs above set aside first:
      // two runs in the same second would stop on the copy's name instead).
      for (const name of readdirSync(join(dir, 'S'))) rmSync(join(dir, 'S', name));
      writeFileSync(file('api'), `PROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(OLD_ROWS.filter(row => row.provider_ref !== 'preview:deepseek-v4-1-flash'))}\n`, { mode: 0o600 });
      expect(step(dir, named('DS1017_ENV')).at(-1)).toMatch(/^DS1017_ENV_NOT_DONE: api-rX\.env holds no row for the older build/);
      // After SB10's launch plans it changes nothing.
      writeFileSync(join(dir, 'art', 'api-launch.json'), '{}');
      expect(step(dir, named('DS1017_ENV')).at(-1)).toMatch(/^DS1017_ENV_NOT_DONE: .*api-launch\.json exists/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('DS1017ROW adds the same row to the practice\'s copy of the settings on the Mac, once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guide-ds1017row-'));
    try {
      const lines = named('DS1017ROW');
      writeFileSync(join(dir, 'ds1017-row.sh'), [...lines.slice(0, 3), 'zsh() { shift; bash -c "$1"; }', ...lines.slice(3)].join('\n'));
      const env = { ...process.env, PATH: `${resolve(process.execPath, '..')}:${process.env.PATH ?? ''}` };
      const run = (file: string) => spawnSync('bash', [join(dir, 'ds1017-row.sh'), ROOT, file], { encoding: 'utf8', env }).stdout.trim().split('\n');
      const settings = join(dir, 'settings.env');
      const before = `PROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(OLD_ROWS)}\nREGISTER_VERSION=38\nDEBATEAI_DEPLOYMENT_MODE=hosted`;
      writeFileSync(settings, before, { mode: 0o600 });
      expect(run(settings).slice(-2)).toEqual([`settings.env: ${NEW_ROWS.length} model addresses, the newer build's right after the older one`, 'DS1017ROW_DONE']);
      expect(targetsOf(readFileSync(settings, 'utf8'))).toEqual(NEW_ROWS);
      expect(readFileSync(`${settings}.before-ds1017`, 'utf8')).toBe(before);
      const once = readFileSync(settings, 'utf8');
      expect(run(settings).at(-1)).toBe('DS1017ROW_DONE');
      expect(readFileSync(settings, 'utf8')).toBe(once);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('SB1b compares the values for the old release\'s own name, and lets only the build list differ, which UILIST then writes', async () => {
    const tool = await import('../../deploy/' + 'preview-release/v1/release-artifacts.mjs');
    const roster = await import('../../deploy/' + 'preview-auth-dev/v1/environment.mjs');
    const KEY = 'r39-0123456789ab', K = 'NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON';
    const report = tool.buildEnvironmentReport(KEY, 'all-models', 'https://dezbatere.ro');
    const value = (key: string) => report.values[key].value as string;
    const newList = value(K), oldList = newList.replaceAll(NEWM, OLDM);
    // The old release's list is no reviewed list of this code: a website started on it refuses; the build's list is one.
    expect(roster.isReviewedModelRosterFlag(oldList)).toBe(false);
    expect(roster.isReviewedModelRosterFlag(newList)).toBe(true);
    const dir = server();
    try {
      writeFileSync(join(dir, 'be.json'), JSON.stringify(report));
      const rel = 'rel() { cat "$D/be.json"; }';
      const ui = (list: string, site = value('TURNSTILE_SITE_KEY')) => writeFileSync(join(dir, 'etc', 'auth-dev-v1', 'ui-rW.env'),
        `NODE_ENV=production\nPUBLIC_APP_URL=https://dezbatere.ro\n${K}=${list}\nTURNSTILE_SITE_KEY=${site}\n`);
      const sb1b = scriptOf('SB1B').lines;
      expect(sb1b.join('\n')).toContain('rel build-env --models all-models --release-key "$KEY" --origin "$ORIGIN" > "$S/build-env-all-models.json"');
      ui(oldList);
      const out = step(dir, sb1b, [rel]);
      expect(out.at(-1), out.join('\n')).toBe('SB1B_DONE');
      expect(out).toContain(`${K}: this release's build list differs from the old release's: UILIST writes it into ui-rX.env after SB5`);
      expect(existsSync(join(dir, 'S', 'ui-model-list-changed'))).toBe(true);
      // Any other value that differs stops it.
      for (const name of ['build-env-all-models.json', 'ui-model-list-changed']) rmSync(join(dir, 'S', name));
      ui(newList, 'another-site-key');
      expect(step(dir, sb1b, [rel]).at(-1)).toBe('SB1B_NOT_DONE: TURNSTILE_SITE_KEY differs from ui-rW.env');
      // UILIST: the new release's ui file, as SB5 copied it from the old one, gets the build list and nothing else.
      rmSync(join(dir, 'S', 'build-env-all-models.json'));
      ui(oldList);
      expect(step(dir, sb1b, [rel]).at(-1)).toBe('SB1B_DONE');
      const uiFile = join(dir, 'etc', 'auth-dev-v1', 'ui-rX.env');
      const before = `NODE_ENV=production\nRELEASE_KEY=${KEY}\n${K}=${oldList}\nPORT=3200\n`;
      writeFileSync(uiFile, before, { mode: 0o600 });
      const lc = 'lc() { echo "same $*"; }';
      const done = step(dir, named('UILIST'), [lc]);
      expect(done.slice(-3), done.join('\n')).toEqual(['same release-env.mjs same --labels rW,rX --slots A,B', 'ui-rX.env: the build list is this release\'s', 'UILIST_DONE']);
      expect(readFileSync(uiFile, 'utf8')).toBe(before.replace(oldList, newList));
      expect(readFileSync(join(dir, 'S', 'ui-rX.env.before-list'), 'utf8')).toBe(before);
      expect(step(dir, named('UILIST'), [lc])).toContain('ui-rX.env: the build list is this release\'s already (nothing written)');
      writeFileSync(join(dir, 'art', 'ui-launch.json'), '{}');
      expect(step(dir, named('UILIST'), [lc]).at(-1)).toMatch(/^UILIST_NOT_DONE: .*ui-launch\.json exists/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('DS1017_GO adds the newer build right after the older one and changes nothing else, only on this release\'s gate code', () => {
    const dir = server();
    try {
      const go = join(dir, 'etc', 'provider-deepinfra-go-v3.json');
      const helper = createHash('sha256').update(readFileSync(join(ROOT, 'packages/providers/ops/preview_budget_helper.py'))).digest('hex');
      const GO = { schema: 'preview-provider-budget-go-v3', helper_sha256: helper, provider: 'deepinfra', enabled_models: ['zai-org/GLM-5.3-Flash', OLDM, 'XiaomiMiMo/MiMo-V2.6-Pro'], scope_id: 'preview-deepinfra-v3-20261010', max_concurrent_calls: 10 };
      writeFileSync(go, JSON.stringify(GO), { mode: 0o600 });
      const stubpy = 'stubpy() { echo \'{"state":"active","window_open":true,"today_spend_usd":"1.00"}\'; }';
      const out = step(dir, named('DS1017_GO'), [stubpy]);
      expect(out.slice(-2), out.join('\n')).toEqual([`deepinfra gate: active, window open; switched-on models zai-org/GLM-5.3-Flash, ${OLDM}, ${NEWM}, XiaomiMiMo/MiMo-V2.6-Pro`, 'DS1017_GO_DONE']);
      expect(out.join('\n')).not.toContain('1.00');
      const now = JSON.parse(readFileSync(go, 'utf8'));
      expect(now).toEqual({ ...GO, enabled_models: ['zai-org/GLM-5.3-Flash', OLDM, NEWM, 'XiaomiMiMo/MiMo-V2.6-Pro'] });
      expect(JSON.parse(readFileSync(join(dir, 'S', 'provider-deepinfra-go-v3.before-ds1017.json'), 'utf8'))).toEqual(GO);
      // Run again: the GO already has it; nothing is written.
      expect(step(dir, named('DS1017_GO'), [stubpy])).toContain('the GO switches the newer build on already (nothing written)');
      // A gate still on older code: nothing changes.
      writeFileSync(go, JSON.stringify({ ...GO, helper_sha256: '0'.repeat(64) }));
      expect(step(dir, named('DS1017_GO'), [stubpy]).at(-1)).toMatch(/^DS1017_GO_NOT_DONE: the DeepInfra gate does not run this release's gate code yet/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 30_000);

  it('the NanoGPT guide, the owner\'s runbook and the switch\'s watcher say what holds now', () => {
    const nano = read('deploy/preview-gate/v3/README-nanogpt.md').replace(/\s+/g, ' ');
    for (const text of ['**The key goes in right before the first probe, never inside an upload.**', 'on the upload day itself it may follow once SB13b passed',
      'a call that reaches a gate with no key is refused before anything is set aside, and the gate does not halt'])
      expect(nano, text).toContain(text);
    expect(nano).not.toContain('So the texts naming NanoGPT and the notice are owed before step 3');
    const main = read('deploy/preview-auth-dev/v1/MAIN-SITE.md').replace(/\s+/g, ' ');
    expect(main).toContain('**Once mail runs on plan v2 (part 4: MAIL_ALLOW, then MAIL_OPEN).** MAILPLAN checks the v1 plan on the test name only');
    expect(main).toContain('SB1b reads the name from the old release\'s own ui file and gives it to `build-env` as `--origin` by itself.');
    expect(guide.replace(/\s+/g, ' ')).toContain('**On an open site** (no site password: MAIN-SITE.md 6b or 8.1b, after PWOFF2) the watcher needs no password and no netrc file');
    expect(guide.replace(/\s+/g, ' ')).toContain('From the release that makes Luna a reader of web pages, it also receives');
  });
});

// SB5e: team funding's eight lines in the new release's own api file, from the plan SB3 made for that release, so the API
// reads the role and staff rows in the variant the version it starts on holds. Run by bash on throwaway files, with the
// release tool, the release-env check, stat, chown and chmod stood in for. Limits are made up.
describe('SB5e: team funding\'s lines in the new release\'s api file follow SB3\'s plan', async () => {
  const operator = await import('../../deploy/' + 'preview-auth-dev/v1/native-operator.mjs');
  const sb5e = scriptOf('SB5E').lines;
  const FUNDING = { maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000, maximumLifetimeMs: 604_800_000 };
  const OTHER = { ...FUNDING, maximumDayMicros: 1_000_000 };
  const BASE = ['PUBLIC_APP_URL=https://dezbatere.ro', 'DEBATEAI_DEPLOYMENT_MODE=hosted', 'REGISTER_VERSION=19', 'STAFF_ACCESS_POLICY_VERSION=2'];
  const bash = (script: string[]) => { const out = spawnSync('bash', ['-c', script.join('\n')], { encoding: 'utf8' }); return `${out.stdout}`.trim().split('\n'); };

  it('comes after SB5d and before SB6, in the order table too, and on the drained path right after DR1', () => {
    expect(sideBySide.indexOf('\n### SB5e. ')).toBeGreaterThan(sideBySide.indexOf('\n### SB5d. '));
    expect(sideBySide.indexOf('\n### SB5e. ')).toBeLessThan(sideBySide.indexOf('\n### SB6. '));
    const table = sideBySide.split('\n');
    expect(table.findIndex(line => line.startsWith('| SB5e |'))).toBe(table.findIndex(line => line.startsWith('| SB5d |')) + 1);
    expect(drained.replace(/\s+/g, ' ')).toContain('To turn team funding on or off, or change its limits, on this path, run SB5e right after DR1.');
    // Its guards all come before the copy of the file, and the release-env check after the file is in place.
    const at = (needle: string) => { const found = sb5e.findIndex(line => line.includes(needle) && line.includes('SB5E_NOT_DONE')); expect(found, needle).toBeGreaterThan(-1); return found; };
    const copy = sb5e.findIndex(line => line.startsWith('cp -p "$A" "$K"'));
    for (const guard of [at('[ ! -e "$ART/api-launch.json" ]'), at('sha256sum -c --quiet "$S/plan-proposal.sha256"'), at("grep -qx 'STAFF_ACCESS_POLICY_VERSION=2' \"$A\""),
      at('W=$(rel team-funding-env --site "$HB")')]) expect(guard).toBeLessThan(copy);
    expect(copy).toBeLessThan(sb5e.findIndex(line => line.startsWith('mv "$A.new" "$A"')));
    expect(sb5e.findIndex(line => line.startsWith('lc release-env.mjs same --labels "$OLABEL,$LABEL" --slots "$OSLOT,$SLOT" ||'))).toBeGreaterThan(sb5e.indexOf('mv "$A.new" "$A"'));
    // Only the new release's own api file: never the live one an older release reads, never the numbers file.
    for (const line of sb5e.filter(code)) { expect(line, line).not.toMatch(/\$E\/api\.env\b/); expect(line, line).not.toContain('hosted-billing-v1.json'); }
    // The text says why: the API's start-up reads, the codes, and that the old release is not touched.
    const text = sectionOf(guide, sideBySide.split('\n').find(line => line.startsWith('### SB5e. '))!).replace(/\s+/g, ' ');
    for (const words of ['`PRODUCT_ROLE_POLICY_INVALID`', '`STAFF_ACCESS_POLICY_VARIANT_MISMATCH`', '"stage":"product-role-policy"',
      'The old release keeps its own file and its own version and is not touched, so the way back to it (WB2) still starts.']) expect(text, words).toContain(words);
  });

  /** One run of SB5e on a throwaway server: the api file's lines, the plan's hosted inputs, and what the stood-in tools answer. */
  function run(state: Readonly<{ lines?: readonly string[]; plan?: Record<string, unknown> | null; planChanged?: boolean; launched?: boolean }>) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'guide-sb5e-')));
    try {
      for (const folder of ['art', 's', 'e']) mkdirSync(join(dir, folder));
      const api = join(dir, 'e', 'api-new-v1.env');
      writeFileSync(api, `${(state.lines ?? BASE).join('\n')}\n`);
      if (state.plan !== null) writeFileSync(join(dir, 'art', 'native-plan-plan.json'), JSON.stringify({ operation: 'plan', hostedBilling: { billing: 'on', ...(state.plan ?? {}) } }));
      if (state.launched) writeFileSync(join(dir, 'art', 'api-launch.json'), '{}');
      const teamFunding = (state.plan ?? {}).teamFunding;
      writeFileSync(join(dir, 'tf.json'), JSON.stringify({ event: 'PREVIEW_TEAM_FUNDING_ENV', lines: teamFunding === undefined ? [] : operator.teamFundingEnvironmentLines(teamFunding) }));
      const out = bash(['set -euo pipefail', `D='${dir}'; E='${dir}/e'; ART='${dir}/art'; S='${dir}/s'; LABEL=new-v1; OLABEL=old-v1; SLOT=B; OSLOT=A`,
        `sha256sum() { [ "$1 $2 $3" = "-c --quiet $S/plan-proposal.sha256" ] && ${state.planChanged ? 'false' : 'true'}; }`,
        'rel() { [ "$1 $2" = "team-funding-env --site" ] && jq -e --argjson p "$(jq -c .hostedBilling "$ART/native-plan-plan.json")" \'$p == $p\' <<<"$3" > /dev/null && cat "$D/tf.json"; }',
        'lc() { echo "lc $*" >> "$D/lc"; }', 'chown() { :; }', 'chmod() { :; }',
        "stat() { case \"$2\" in '%a %U') echo '640 root';; '%a %U:%G') echo '640 root:root';; esac; }",
        ...sb5e.slice(2)]);
      const backups = readdirSync(join(dir, 's')).filter(name => name.startsWith('api-new-v1.env.before-funding-'));
      return { out, file: readFileSync(api, 'utf8').trimEnd().split('\n'), backups: backups.map(name => readFileSync(join(dir, 's', name), 'utf8').trimEnd().split('\n')),
        same: existsSync(join(dir, 'lc')) ? readFileSync(join(dir, 'lc'), 'utf8').trim() : '' };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const lines = (funding: typeof FUNDING) => operator.teamFundingEnvironmentLines(funding) as string[];
  const amount = /=\d{4,}/;

  it('on: the eight lines appended once, the file before kept, every other line and the release-env check as before; names only printed', () => {
    const on = run({ plan: { teamFunding: FUNDING } });
    expect(on.out.at(-1)).toBe('SB5E_DONE');
    expect(on.file).toEqual([...BASE, ...lines(FUNDING)]);
    expect(on.backups).toEqual([BASE]);
    expect(on.same).toBe('lc release-env.mjs same --labels old-v1,new-v1 --slots A,B');
    expect(on.out.at(-2)).toMatch(/^api-new-v1\.env: 8 team funding line\(s\): INTERNAL_ALLOWANCE_POLICY_VERSION INTERNAL_ALLOWANCE_CURRENCY /);
    for (const line of on.out) expect(line).not.toMatch(amount);
  });

  it('already right: nothing is copied or rewritten; other limits: the old lines replaced; off: every line taken out', () => {
    const right = run({ lines: [...BASE, ...lines(FUNDING).reverse()], plan: { teamFunding: FUNDING } });
    expect(right.out).toEqual(['api-new-v1.env: team funding\'s lines are as the plan says already (8 lines); nothing changed', 'SB5E_DONE']);
    expect(right.backups).toEqual([]);
    const other = run({ lines: [...BASE.slice(0, 2), ...lines(OTHER), ...BASE.slice(2)], plan: { teamFunding: FUNDING } });
    expect(other.out.at(-1)).toBe('SB5E_DONE');
    expect(other.file).toEqual([...BASE, ...lines(FUNDING)]);
    const off = run({ lines: [...BASE, ...lines(FUNDING)] });
    expect(off.out.at(-1)).toBe('SB5E_DONE');
    expect(off.file).toEqual(BASE);
    expect(off.out.at(-2)).toMatch(/^api-new-v1\.env: 0 team funding line\(s\): \(the file before is /);
    // Off, with no line in the file: right already, the staff screens not even read.
    expect(run({ lines: BASE.filter(line => !line.startsWith('STAFF_')) }).out.at(-1)).toBe('SB5E_DONE');
    // A doubled line is no right file: it is written once.
    expect(run({ lines: [...BASE, ...lines(FUNDING), lines(FUNDING)[2]!], plan: { teamFunding: FUNDING } }).file).toEqual([...BASE, ...lines(FUNDING)]);
  });

  it('refuses, changing nothing: team funding without the staff screens, a plan changed since SB3, launch plans made already', () => {
    const cases: [Parameters<typeof run>[0], RegExp][] = [
      [{ lines: BASE.filter(line => !line.startsWith('STAFF_')), plan: { teamFunding: FUNDING } }, /^SB5E_NOT_DONE: .* does not hold STAFF_ACCESS_POLICY_VERSION=2 exactly once: team funding needs the staff screens on/],
      [{ lines: [...BASE, 'STAFF_ACCESS_POLICY_VERSION=1'], plan: { teamFunding: FUNDING } }, /^SB5E_NOT_DONE: .* exactly once/],
      [{ plan: { teamFunding: FUNDING }, planChanged: true }, /^SB5E_NOT_DONE: SB3's plan is missing, or it or its proposal changed since SB3/],
      [{ plan: null }, /^SB5E_NOT_DONE: SB3's plan is missing/],
      [{ plan: { teamFunding: FUNDING }, launched: true }, /^SB5E_NOT_DONE: .*api-launch\.json exists/]
    ];
    for (const [state, refusal] of cases) {
      const result = run(state);
      expect(result.out.at(-1), JSON.stringify(state)).toMatch(refusal);
      expect(result.backups, JSON.stringify(state)).toEqual([]);
      expect(result.same, JSON.stringify(state)).toBe('');
    }
  });
});

/**
 * A step prints fixed codes, counts, names and versions, never an address. The gateway witness's output may name one, so
 * no step in the three server guides prints it: each prints only whether it said PASS, and the guides tell root how to
 * read the output by hand. Every step that runs the witness is counted, so a new one is read here first.
 */
describe('the gateway witness\'s output is never printed', () => {
  const RUNS = 'gateway-route-witness.mjs check 2>&1)';
  const NOTE = '(its output stays unprinted: it may name an address)';
  const guides = {
    'deploy/preview-release/v1/README.md': 7,
    'deploy/preview-lifecycle/v1/README.md': 3,
    'deploy/preview-auth-dev/v1/MAIN-SITE.md': 0
  } as const;

  for (const [path, count] of Object.entries(guides)) {
    it(`${path}: ${count} steps run the witness, and none prints what it said`, () => {
      const lines = read(path).split('\n');
      const runs = lines.flatMap((line, index) => line.includes(RUNS) ? [index] : []);
      expect(runs).toHaveLength(count);
      for (const at of runs) {
        // The line that runs it and the line after it, which decides on PASS in some steps.
        for (const line of [lines[at]!, lines[at + 1]!]) {
          expect(line, line).not.toMatch(/echo "\$W"|printf[^;]*\$W|cut -c1-400/);
          for (const said of line.match(/"[^"]*the gateway witness (?:did not say PASS|check refused)[^"]*"/g) ?? []) expect(said, line).toContain(NOTE);
        }
      }
    });
  }

  it('both guides tell root how to read the witness\'s output by hand', () => {
    const byHand = '/usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check';
    for (const path of ['deploy/preview-release/v1/README.md', 'deploy/preview-lifecycle/v1/README.md']) {
      const prose = read(path).replace(/\s+/g, ' ');
      expect(prose, path).toContain(`Root reads ${path.includes('release') ? 'the output' : 'it'} by running the witness by hand`);
      expect(prose, path).toContain(`\`${byHand}\``);
    }
  });
});

describe('the OpenAI gate in place of NanoGPT: its upload section and the owner\'s way to take NanoGPT out of use, run by bash on a made-up server', async () => {
  const ROOT = resolve(import.meta.dirname, '../..');
  const section = sectionOf(guide, '## The OpenAI gate: the upload that brings it');
  const off = sectionOf(guide, '### Taking the NanoGPT gate out of use');
  const flat = section.replace(/\s+/g, ' ');
  const named = (step: string) => {
    const found = blocksOf(section).filter(block => block.lines.some(line => line.startsWith(`# ${step}: `)));
    expect(found, step).toHaveLength(1);
    return [...found[0]!.lines];
  };
  const NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
  const { PREVIEW_LATER_PROVIDER_REFS, PREVIEW_REVIEWED_PROVIDER_REFS, previewTargetJsonRow } = await import('../../packages/providers/src/preview-models.js');
  const { assertPreviewLineUpSeatable, parsePreviewLineUp } = await import('../../packages/providers/src/preview-line-up.js');
  const OPENAI_REF = 'preview:gpt-6-luna-openai';
  const OPENAI_SOCKET = '/run/debateai-v3-preview/openai-budget-v1.sock';
  // The new release's files after BEDROCK_ENV (no later ref), then after OPENAI_ENV.
  const BEFORE = PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => !PREVIEW_LATER_PROVIDER_REFS.includes(ref)).map(ref => previewTargetJsonRow(ref));
  const AFTER = [...BEFORE, previewTargetJsonRow(OPENAI_REF)];
  const CONFIG = { budget_socket: '/run/debateai-v3-preview/budget-v3.sock', deployment: 'v3-preview', requested_thinking_level: 'high', scope_id: 'preview-deepinfra-v3-20261010',
    anthropic_budget_socket: '/run/debateai-v3-preview/anthropic-budget-v1.sock', nanogpt_budget_socket: '/run/debateai-v3-preview/nanogpt-budget-v1.sock' };
  const configOf = (value: string) => JSON.parse(/^PREVIEW_PROVIDER_TEST_CONFIG_JSON=(.*)$/m.exec(value)![1]!) as Record<string, unknown>;
  const targetsOf = (value: string) => JSON.parse(/^PROVIDER_DISCOVERY_TARGETS_JSON=(.*)$/m.exec(value)![1]!) as Array<{ provider_ref: string }>;
  function server() {
    const dir = mkdtempSync(join(tmpdir(), 'guide-openai-'));
    mkdirSync(join(dir, 'capi'));
    symlinkSync(ROOT, join(dir, 'capi', 'dialectical-engine'));
    for (const folder of ['etc/auth-dev-v1', 'S', 'art', 'archive', 'units/debateai-preview.target.d']) mkdirSync(join(dir, folder), { recursive: true });
    return dir;
  }
  /** A server step run by bash on that server; the scratch folder reaches the shell as `D`, never written into the text. */
  function step(dir: string, lines: readonly string[], extra: readonly string[] = []) {
    const body = lines.slice(2).map(line => line.replaceAll('/etc/debateai-v3-preview/', '$D/etc/').replaceAll(NODE, process.execPath)
      .replaceAll('/root/preview-archive/nanogpt-off', '$D/archive/nanogpt-off').replaceAll('/root/preview-archive/openai-off', '$D/archive/openai-off')
      .replaceAll('/opt/debateai-v3-preview/operator/lifecycle-v1', '$D/op').replaceAll('/var/lib/debateai-v3-preview/', '$D/var/')
      .replaceAll('/etc/systemd/system', '$D/units').replaceAll('/usr/bin/python3 -I', 'stubpy'));
    const setup = ['set -euo pipefail', 'E="$D/etc/auth-dev-v1"; LABEL=rX; CAPI="$D/capi"; S="$D/S"; ART="$D/art"', "stat() { echo '640 root'; }", ...extra];
    const out = spawnSync('bash', ['-c', [...setup, ...body].join('\n')], { encoding: 'utf8', env: { ...process.env, D: dir } });
    return out.stdout.trim().split('\n');
  }

  it('is a section of its own, after the NanoGPT section, with its order, its reasons and the owner-run section for NanoGPT', () => {
    expect(guide.indexOf('\n## The OpenAI gate: the upload that brings it\n')).toBeGreaterThan(guide.indexOf('\n## The NanoGPT gate: the upload that brings it\n'));
    expect(section).toContain('### Taking the NanoGPT gate out of use');
    const rows = section.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| When'));
    expect(rows.map(row => row.split('|')[3]!.trim())).toEqual(['each gate\'s `activate`; step 3a\'s lines', 'ALERTLIVE', 'the probe\'s fields; GATES4: five `this release` lines', 'LINEUPOPENAI',
      'OPENAIROW; the practice\'s verdict', 'SB3; the owner reads the delta', 'SB4', 'OPENAI_ENV', 'PRECHECK, GATEREADY, GATELIVE, AMAZONROWS, REMOVALSCHECK, LINELOOK', 'NANOGPT_OFF; later the key at NanoGPT']);
    for (const text of ['Everything OpenAI needs is done inside the upload, before SB3 and the switch',
      'When OpenAI\'s probe cannot pass on the upload day, the upload goes on without Luna ("If OpenAI\'s probe fails", below).',
      'Skip OPENAIROW and OPENAI_ENV', 'each list keeps two makers (`previewRostersHonourMakerRule`, read by `parsePreviewLineUp`) and two models or more',
      'this release\'s check of a version flags NanoGPT\'s `openai/gpt-6-luna` (`SETTINGS_GATE_NOT_SERVED_TO_US`)',
      '(`GATE_POT_UNANSWERED:openai` when it does not answer). So the OpenAI gate, with its GO, `activate`, key and probe, comes before all of them.',
      'Step 0273 (`migrations/0273_gate_reopen_openai.sql`, `n1: drained`)', 'it amends step 0209',
      'None of it runs from SB3 to the switch except OPENAI_ENV, which changes only the new release\'s own files.'])
      expect(flat, text).toContain(text);
    expect(read('migrations/0273_gate_reopen_openai.sql')).toContain('0209');
    // GATEREADY names the OpenAI gate's gaps `openai`, and points here.
    expect(guide).toContain('- `openai`: the OpenAI gate\'s own steps ("The OpenAI gate: the upload that brings it", "When GATEREADY names\n  `openai`").');
  });

  it('its blocks are scripts of the runbook\'s form, and parse', () => {
    for (const name of ['ALERTLIVE', 'LINEUPOPENAI', 'OPENAI_ENV', 'OPENAI_OFF', 'NANOGPT_OFF']) {
      const lines = named(name);
      expect(lines.slice(0, 2), name).toEqual(['set -euo pipefail', NAMES_LINE]);
      expect(lines.at(-1), name).toBe(`echo ${name}_DONE`);
      for (const line of lines) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${name}: ${line}`).toBe(name);
        if (line.includes('_NOT_DONE')) expect(line, `${name}: ${line}`).toMatch(/exit 1/);
      }
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, name).toBe(0);
    }
    const mac = named('OPENAIROW');
    expect(mac.slice(0, 3)).toEqual(['#!/usr/bin/env bash', expect.stringMatching(/^# OPENAIROW: /), 'set -euo pipefail']);
    expect(mac.at(-1)).toBe('echo OPENAIROW_DONE');
    expect(spawnSync('bash', ['-n'], { input: mac.join('\n') }).status).toBe(0);
    // The rows are printed by the release's own code; NANOGPT_OFF moves and never deletes.
    expect(mac.join('\n')).toContain(`previewTargetJsonRow(\\"${OPENAI_REF}\\")`);
    expect(named('OPENAI_ENV').join('\n')).toContain(`previewTargetJsonRow("${OPENAI_REF}")`);
    for (const name of ['NANOGPT_OFF', 'OPENAI_OFF', 'ALERTLIVE']) expect(named(name).join('\n'), name).not.toMatch(/(^|[\s;&|(])rm\s/m);
  });

  it('LINEUPOPENAI writes the active line-up with OpenAI\'s Luna in place of NanoGPT\'s, which the new code may seal, and nothing when NanoGPT\'s is not seated', () => {
    const dir = server();
    try {
      const lineUp = { free_model_ids: ['zai-org/GLM-5.3-Flash', 'openai/gpt-6-luna', 'claude-haiku-5-5'], premium_model_ids: ['zai-org/GLM-5.3-Flash', 'openai/gpt-6-luna', 'claude-haiku-5-5'],
        thinking_levels: { 'openai/gpt-6-luna': { level: 'low' }, 'claude-haiku-5-5': { level: 'medium' } } };
      // This release's code refuses NanoGPT's Luna in a new line-up: the reason the file is needed.
      expect(() => assertPreviewLineUpSeatable(parsePreviewLineUp(lineUp))).toThrow(/not_served_to_us/);
      writeFileSync(join(dir, 'row.json'), JSON.stringify({ lineUp }));
      writeFileSync(join(dir, 'S', 'active-before'), '48\n');
      const psqlq = 'psqlq() { cat "$D/row.json"; }';
      const out = step(dir, named('LINEUPOPENAI'), [psqlq]);
      expect(out.at(-1), out.join('\n')).toBe('LINEUPOPENAI_DONE');
      expect(out).toContain('free: zai-org/GLM-5.3-Flash, gpt-6-luna, claude-haiku-5-5');
      const written = JSON.parse(readFileSync(join(dir, 'art', 'line-up.json'), 'utf8'));
      expect(written).toEqual({ lineUp: { free_model_ids: ['zai-org/GLM-5.3-Flash', 'gpt-6-luna', 'claude-haiku-5-5'], premium_model_ids: ['zai-org/GLM-5.3-Flash', 'gpt-6-luna', 'claude-haiku-5-5'],
        thinking_levels: { 'gpt-6-luna': { level: 'low' }, 'claude-haiku-5-5': { level: 'medium' } } } });
      expect(() => assertPreviewLineUpSeatable(parsePreviewLineUp(written.lineUp))).not.toThrow();
      // A second run finds the file and changes nothing.
      expect(step(dir, named('LINEUPOPENAI'), [psqlq]).at(-1)).toMatch(/^LINEUPOPENAI_NOT_DONE: .*line-up\.json exists \(look first\)$/);
      rmSync(join(dir, 'art', 'line-up.json'));
      // A list that would name OpenAI's Luna twice stops.
      writeFileSync(join(dir, 'row.json'), JSON.stringify({ lineUp: { ...lineUp, free_model_ids: [...lineUp.free_model_ids, 'gpt-6-luna'] } }));
      expect(step(dir, named('LINEUPOPENAI'), [psqlq]).at(-1)).toBe('LINEUPOPENAI_NOT_DONE: a list would name OpenAI\'s Luna twice: ask');
      // Without NanoGPT's Luna: nothing written.
      writeFileSync(join(dir, 'row.json'), JSON.stringify({ lineUp: { free_model_ids: ['zai-org/GLM-5.3-Flash', 'claude-haiku-5-5'], premium_model_ids: ['zai-org/GLM-5.3-Flash', 'claude-haiku-5-5'], thinking_levels: null } }));
      const none = step(dir, named('LINEUPOPENAI'), [psqlq]);
      expect(none).toContain('the active line-up does not seat NanoGPT\'s Luna: nothing written (this release\'s line-up rules: accepted)');
      expect(none.at(-1)).toBe('LINEUPOPENAI_DONE');
      expect(existsSync(join(dir, 'art', 'line-up.json'))).toBe(false);
      // WITHOUT_LUNA='yes' (OpenAI's probe failed): Luna taken out of both lists and the table, the rules checked.
      const without = named('LINEUPOPENAI').map(line => line.replace(/^WITHOUT_LUNA=''( |$)/u, "WITHOUT_LUNA='yes'$1"));
      const premium = ['zai-org/GLM-5.3-Flash', 'openai/gpt-6-luna', 'claude-haiku-5-5', 'XiaomiMiMo/MiMo-V2.6-Pro'];
      writeFileSync(join(dir, 'row.json'), JSON.stringify({ lineUp: { ...lineUp, premium_model_ids: premium } }));
      const out2 = step(dir, without, [psqlq]);
      expect(out2.at(-1), out2.join('\n')).toBe('LINEUPOPENAI_DONE');
      expect(out2).toContain(`line-up file: ${join(dir, 'art', 'line-up.json')} (SB3's LINEUP; this release's line-up rules: accepted)`);
      const outOf = JSON.parse(readFileSync(join(dir, 'art', 'line-up.json'), 'utf8'));
      expect(outOf).toEqual({ lineUp: { free_model_ids: ['zai-org/GLM-5.3-Flash', 'claude-haiku-5-5'], premium_model_ids: ['zai-org/GLM-5.3-Flash', 'claude-haiku-5-5', 'XiaomiMiMo/MiMo-V2.6-Pro'],
        thinking_levels: { 'claude-haiku-5-5': { level: 'medium' } } } });
      expect(() => assertPreviewLineUpSeatable(parsePreviewLineUp(outOf.lineUp))).not.toThrow();
      rmSync(join(dir, 'art', 'line-up.json'));
      // A list left with one model stops, and nothing is written.
      writeFileSync(join(dir, 'row.json'), JSON.stringify({ lineUp: { ...lineUp, free_model_ids: ['zai-org/GLM-5.3-Flash', 'openai/gpt-6-luna'] } }));
      expect(step(dir, without, [psqlq]).at(-1)).toBe('LINEUPOPENAI_NOT_DONE: a list would hold fewer than two models (the step before Start needs two): ask');
      expect(existsSync(join(dir, 'art', 'line-up.json'))).toBe(false);
      // The release's own rules refuse a line-up a new version may not seal (here NanoGPT's Luna kept, with no swap to make).
      writeFileSync(join(dir, 'row.json'), JSON.stringify({ lineUp: { ...lineUp, thinking_levels: { 'claude-haiku-5-5': { level: 'no-such-level' } } } }));
      expect(step(dir, named('LINEUPOPENAI'), [psqlq]).at(-1)).toMatch(/^LINEUPOPENAI_NOT_DONE: this release's line-up rules: refused PREVIEW_/u);
      expect(step(dir, without, ['psqlq() { echo x; }']).at(-1)).toMatch(/^LINEUPOPENAI_NOT_DONE: the line-up row does not read: ask$/u);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 30_000);

  it('OPENAI_ENV adds the socket and OpenAI\'s row last in both files, once, and stops, changing nothing, on anything out of place', () => {
    const dir = server();
    try {
      const file = (service: string) => join(dir, 'etc', 'auth-dev-v1', `${service}-rX.env`);
      const write = (config: object, rows: unknown[]) => { for (const service of ['api', 'runner']) writeFileSync(file(service), `REGISTER_VERSION=49\nPREVIEW_PROVIDER_TEST_CONFIG_JSON=${JSON.stringify(config)}\nPROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(rows)}\nNODE_ENV=production\n`, { mode: 0o600 }); };
      write(CONFIG, BEFORE);
      const before = readFileSync(file('api'), 'utf8');
      const out = step(dir, named('OPENAI_ENV'));
      expect(out.slice(-3), out.join('\n')).toEqual([`api-rX.env: ${AFTER.length} model addresses, OpenAI's row for Luna last, the OpenAI socket named`,
        `runner-rX.env: ${AFTER.length} model addresses, OpenAI's row for Luna last, the OpenAI socket named`, 'OPENAI_ENV_DONE']);
      const after = readFileSync(file('api'), 'utf8');
      expect(targetsOf(after)).toEqual(AFTER);
      expect(configOf(after)).toEqual({ ...CONFIG, openai_budget_socket: OPENAI_SOCKET });
      expect(readFileSync(join(dir, 'S', 'api-rX.env.before-openai'), 'utf8')).toBe(before);
      for (const name of readdirSync(join(dir, 'S'))) rmSync(join(dir, 'S', name));
      expect(step(dir, named('OPENAI_ENV')).at(-1)).toBe('OPENAI_ENV_DONE');
      expect(readFileSync(file('api'), 'utf8')).toBe(after);
      for (const [name, config, rows, reason] of [
        ['another OpenAI socket', { ...CONFIG, openai_budget_socket: '/run/debateai-v3-preview/other.sock' }, BEFORE, /names another OpenAI socket: ask$/],
        ['OpenAI\'s row before NanoGPT\'s', CONFIG, [...BEFORE.slice(0, -1), AFTER.at(-1), BEFORE.at(-1)], /holds OpenAI's row elsewhere than last, or NanoGPT's row is not right before it \(BEDROCK_ENV first\): ask$/],
        ['no NanoGPT row', CONFIG, BEFORE.slice(0, -1), /holds OpenAI's row elsewhere than last, or NanoGPT's row is not right before it \(BEDROCK_ENV first\): ask$/]
      ] as const) {
        for (const copy of readdirSync(join(dir, 'S'))) rmSync(join(dir, 'S', copy));
        write(config, [...rows]);
        const bad = readFileSync(file('api'), 'utf8');
        expect(step(dir, named('OPENAI_ENV')).at(-1), name).toMatch(reason);
        expect(readFileSync(file('api'), 'utf8'), name).toBe(bad);
      }
      // After SB10's launch plans it changes nothing.
      writeFileSync(join(dir, 'art', 'api-launch.json'), '{}');
      expect(step(dir, named('OPENAI_ENV')).at(-1)).toMatch(/^OPENAI_ENV_NOT_DONE: .*api-launch\.json exists/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('OPENAI_ENV stops, changing nothing, when its draft cannot be written or is cut short, and never ends done on it', () => {
    const real = spawnSync('bash', ['-c', 'command -v awk'], { encoding: 'utf8' }).stdout.trim();
    const lines = ['REGISTER_VERSION=49', `PREVIEW_PROVIDER_TEST_CONFIG_JSON=${JSON.stringify(CONFIG)}`, `PROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(BEFORE)}`, 'NODE_ENV=production'];
    for (const [exit, lastLine, reason] of [
      [2, false, /^OPENAI_ENV_NOT_DONE: the draft could not be written \(.*api-rX\.env\.openai is only a draft; api-rX\.env did not change\): ask$/u],
      [0, false, /^OPENAI_ENV_NOT_DONE: another line of api-rX\.env would change \(.*api-rX\.env\.openai is only a draft\)$/u],
      // The address line last: a cut inside it changes no other line, so only the read-back of the two lines sees it.
      [0, true, /^OPENAI_ENV_NOT_DONE: the draft's two lines are not the ones meant \(.*api-rX\.env\.openai is only a draft; api-rX\.env did not change\): ask$/u]
    ] as const) {
      const dir = server();
      try {
        // A stand-in awk for OPENAI_ENV's one awk call: it writes its output 9 bytes short, then exits as told (2 as on a full disk; 0 as a silent short write).
        const bin = join(dir, 'bin');
        mkdirSync(bin);
        writeFileSync(join(bin, 'awk'), `#!/bin/bash\nif [ "$1" = -v ]; then out=$('${real}' "$@"; printf x); out=\${out%x}; printf '%s' "\${out%?????????}"; exit ${exit}; fi\nexec '${real}' "$@"\n`, { mode: 0o755 });
        const file = (service: string) => join(dir, 'etc', 'auth-dev-v1', `${service}-rX.env`);
        for (const service of ['api', 'runner']) writeFileSync(file(service), `${(lastLine ? [lines[0], lines[1], lines[3], lines[2]] : lines).join('\n')}\n`, { mode: 0o600 });
        const before = ['api', 'runner'].map(service => readFileSync(file(service), 'utf8'));
        const out = step(dir, named('OPENAI_ENV'), [`PATH="${bin}:$PATH"`]);
        expect(out.at(-1), `${exit} ${lastLine}: ${out.join('\n')}`).toMatch(reason);
        expect(out).not.toContain('OPENAI_ENV_DONE');
        expect(['api', 'runner'].map(service => readFileSync(file(service), 'utf8'))).toEqual(before);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }, 60_000);

  it('NANOGPT_OFF stops the gate, disables its watchers, moves its boot drop-in aside, and runs twice, with no wait for debates', () => {
    const dir = server();
    try {
      writeFileSync(join(dir, 'units', 'debateai-preview.target.d', '50-nanogpt-gate.conf'), '[Unit]\nWants=debateai-preview-nanogpt-budget.service\n');
      writeFileSync(join(dir, 'work'), '0\n');
      const calls = join(dir, 'calls');
      const stubs = ['psqlq() { cat "$D/work"; }',
        `stubpy() { echo "$*" >> '${calls}'; case "$2" in stop) echo '{"state": "halted"}';; status) echo '{"state": "halted", "window_open": true}';; esac; }`,
        `systemctl() { echo "systemctl $*" >> '${calls}'; case "$1" in show) if [ -e "$D/units/debateai-preview.target.d/50-nanogpt-gate.conf" ]; then echo 'debateai-preview-nanogpt-budget.service debateai-preview-provider-budget.service'; else echo 'debateai-preview-provider-budget.service'; fi;; esac; }`,
        'install() { mkdir -p "${@: -1}"; }'];
      // A debate queued or running does not hold it: work of an older version goes on without NanoGPT's Luna.
      writeFileSync(join(dir, 'work'), '2\n');
      expect(named('NANOGPT_OFF').join('\n')).not.toContain('core.work_item');
      const out = step(dir, named('NANOGPT_OFF'), stubs);
      expect(out, out.join('\n')).toEqual(['the gate\'s stop: state halted', 'moved into the archive: debateai-preview.target.d/50-nanogpt-gate.conf',
        'the boot target still wants NanoGPT units: 0; the gate\'s state: halted', 'NANOGPT_OFF_DONE']);
      expect(existsSync(join(dir, 'archive', 'nanogpt-off', '50-nanogpt-gate.conf'))).toBe(true);
      expect(existsSync(join(dir, 'units', 'debateai-preview.target.d', '50-nanogpt-gate.conf'))).toBe(false);
      const ran = readFileSync(calls, 'utf8');
      for (const call of ['systemctl disable --now debateai-preview-nanogpt-halt-watch.timer', 'systemctl disable --now debateai-preview-nanogpt-addresses.timer', 'systemctl daemon-reload'])
        expect(ran, call).toContain(call);
      expect(ran).toMatch(/nanogpt-budget-v1\/preview_budget_authority\.py stop --private \S*\/var\/provider-nanogpt-authority-v1/);
      // A second run moves nothing more and ends the same way.
      expect(step(dir, named('NANOGPT_OFF'), stubs)).toContain('the boot drop-in is not in place (moved before)');
      expect(step(dir, named('NANOGPT_OFF'), stubs).at(-1)).toBe('NANOGPT_OFF_DONE');
      // The section says what the stop means for the tools that still list the gate, and the key goes at NanoGPT later.
      const text = off.replace(/\s+/g, ' ');
      for (const part of ['right after the switch and the owner\'s test debate', 'CLAIM_PANEL_REVISED', 'apps/runner/src/run-sit-out.ts', 'apps/runner/src/late-work.ts',
        'skipped by its own switch (boot drop-in out): nanogpt: halted; version <v> seats none of their AIs', 'do not run its `activate`',
        'delete the API key in the NanoGPT account', 'moves its boot drop-in `debateai-preview.target.d/50-nanogpt-gate.conf` into the archive folder `/root/preview-archive/nanogpt-off` (moved, never deleted)'])
        expect(text, part).toContain(part);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('OPENAI_OFF stops the gate, disables its watchers, moves its boot drop-in and its key file aside, and runs twice', () => {
    const dir = server();
    try {
      writeFileSync(join(dir, 'units', 'debateai-preview.target.d', '50-openai-gate.conf'), '[Unit]\nWants=debateai-preview-openai-budget.service\n');
      mkdirSync(join(dir, 'var', 'provider-openai-authority-v1'), { recursive: true });
      writeFileSync(join(dir, 'var', 'provider-openai-authority-v1', 'api-key.txt'), 'made-up\n');
      const calls = join(dir, 'calls');
      const stubs = [`stubpy() { echo "$*" >> '${calls}'; case "$2" in stop) echo '{"state": "halted"}';; status) echo '{"state": "halted", "window_open": true}';; esac; }`,
        `systemctl() { echo "systemctl $*" >> '${calls}'; case "$1" in show) if [ -e "$D/units/debateai-preview.target.d/50-openai-gate.conf" ]; then echo 'debateai-preview-openai-budget.service'; else echo 'debateai-preview-provider-budget.service'; fi;; esac; }`,
        'install() { mkdir -p "${@: -1}"; }'];
      const out = step(dir, named('OPENAI_OFF'), stubs);
      expect(out, out.join('\n')).toEqual(['the gate\'s stop: state halted', 'moved into the archive: debateai-preview.target.d/50-openai-gate.conf', 'moved into the archive: the gate\'s key file',
        'the boot target still wants OpenAI units: 0; the gate\'s state: halted; a key file in the gate\'s folder: no', 'OPENAI_OFF_DONE']);
      expect(readFileSync(join(dir, 'archive', 'openai-off', 'api-key.txt'), 'utf8')).toBe('made-up\n');
      expect(existsSync(join(dir, 'var', 'provider-openai-authority-v1', 'api-key.txt'))).toBe(false);
      for (const call of ['systemctl disable --now debateai-preview-openai-halt-watch.timer', 'systemctl disable --now debateai-preview-openai-addresses.timer', 'systemctl daemon-reload'])
        expect(readFileSync(calls, 'utf8'), call).toContain(call);
      const again = step(dir, named('OPENAI_OFF'), stubs);
      expect(again).toContain('the boot drop-in is not in place (moved before)');
      expect(again).toContain('the gate\'s folder holds no key file');
      expect(again.at(-1)).toBe('OPENAI_OFF_DONE');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('ALERTLIVE puts this release\'s alert.mjs in the live tools folder, keeps the one before, checks the live tools load it, and puts it back on a refusal', () => {
    const dir = server();
    try {
      // The live tools folder as SWAP built it: the lifecycle and auth-dev folders; its alert.mjs an older copy.
      const live = join(dir, 'op', 'dialectical-engine', 'deploy');
      mkdirSync(live, { recursive: true });
      for (const folder of ['preview-lifecycle', 'preview-auth-dev']) execFileSync('cp', ['-R', join(ROOT, 'deploy', folder), live]);
      const older = `${readFileSync(join(ROOT, 'deploy/preview-lifecycle/v1/alert.mjs'), 'utf8')}\n// an older copy\n`;
      const liveAlert = join(live, 'preview-lifecycle', 'v1', 'alert.mjs');
      writeFileSync(liveAlert, older);
      const stubs = ['install() { cp "${@: -2:1}" "${@: -1}"; }'];
      const out = step(dir, named('ALERTLIVE'), stubs);
      expect(out.at(-1), out.join('\n')).toBe('ALERTLIVE_DONE');
      for (const notice of ['openai-halted-provider_key_refused', 'openai-unbilled-1_2026_12_16', 'openai-addresses-mismatch', 'nanogpt-halted-provider_no_credit', 'gate-halted-provider_unreachable', 'anthropic-booked-1_2026_12_16',
        'gate-halted-provider_unreachable_retrying', 'gate-selfopened-2026_12_16_0114', 'gate-booked-11of12_2026_12_16'])
        expect(out, notice).toContain(`${notice}: taken`);
      expect(readFileSync(liveAlert, 'utf8')).toBe(readFileSync(join(ROOT, 'deploy/preview-lifecycle/v1/alert.mjs'), 'utf8'));
      const kept = readdirSync(join(live, 'preview-lifecycle', 'v1')).filter(name => name.startsWith('alert.mjs.before-openai-'));
      expect(kept).toHaveLength(1);
      expect(readFileSync(join(live, 'preview-lifecycle', 'v1', kept[0]!), 'utf8')).toBe(older);
      expect(step(dir, named('ALERTLIVE'), stubs)).toContain('the live alert.mjs is this release\'s already');
      // A live tool that cannot load beside it: the one before goes back, and it stops.
      writeFileSync(liveAlert, older);
      writeFileSync(join(live, 'preview-lifecycle', 'v1', 'health-watch.mjs'), "import { NO_SUCH_NAME } from './alert.mjs';\n");
      const refused = step(dir, named('ALERTLIVE'), stubs);
      expect(refused.at(-1)).toBe('ALERTLIVE_NOT_DONE: the live tools do not take this release\'s alert.mjs (above); the one before is back in place: ask');
      expect(readFileSync(liveAlert, 'utf8')).toBe(older);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);

  it('the runbook\'s gatesok asks a gate with its own switch only while its boot drop-in is in place', () => {
    const site = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
    const line = site.split('\n').find(text => text.startsWith('gatesok() {'))!;
    const dir = server();
    try {
      const run = (halted: string, drops: readonly string[]) => {
        for (const gate of ['nanogpt', 'openai']) {
          const file = join(dir, 'units', 'debateai-preview.target.d', `50-${gate}-gate.conf`);
          if (drops.includes(gate)) writeFileSync(file, '[Unit]\n'); else rmSync(file, { force: true });
        }
        return spawnSync('bash', ['-c', ['GD=deepinfra; PD=p; GAN=anthropic; PAN=p; GPX=perplexity; PPX=p; GNG=nanogpt; PNG=p; GOA=openai; POA=p',
          `gs() { if [ "$1" = '${halted}' ]; then echo '{"state":"halted","window_open":true}'; else echo '{"state":"active","window_open":true}'; fi; }`,
          line.replaceAll('/etc/systemd/system', '$D/units'), 'if gatesok; then echo ok; else echo not; fi'].join('\n')], { encoding: 'utf8', env: { ...process.env, D: dir } }).stdout.trim();
      };
      expect(run('none', ['nanogpt', 'openai'])).toBe('ok');
      expect(run('nanogpt', ['nanogpt', 'openai'])).toBe('not');
      expect(run('nanogpt', ['openai'])).toBe('ok');
      expect(run('openai', ['nanogpt'])).toBe('ok');
      expect(run('openai', ['nanogpt', 'openai'])).toBe('not');
      expect(run('anthropic', [])).toBe('not');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('the owner\'s runbook has the same steps in a section of its own, before the practice', () => {
    const site = read('deploy/preview-auth-dev/v1/MAIN-SITE.md');
    const own = sectionOf(site, '### 1.8b The OpenAI gate, before the practice (in place of NanoGPT)');
    const flatOwn = own.replace(/\s+/g, ' ');
    for (const step of ['GATESBEFORE, then piece 1', 'ALERTLIVE', 'The OpenAI gate', 'If OpenAI\'s probe fails', 'LINEUPOPENAI', 'OPENAIROW', 'OPENAI_ENV', 'Taking the NanoGPT gate out of use',
      'Right after the switch and your test debate', '0273'])
      expect(flatOwn, step).toContain(step);
    expect(site.indexOf('### 1.8b The OpenAI gate')).toBeLessThan(site.indexOf('## 2. The upload day'));
    expect(site.indexOf('**10b. The OpenAI gate** (1.8b, below)')).toBeLessThan(site.indexOf('**11. The practice**'));
    const auth = read('deploy/preview-auth-dev/v1/README.md');
    expect(sectionOf(auth, '### The OpenAI gate\'s socket, and Luna at OpenAI in place of NanoGPT')).toContain('`openai_budget_socket`');
  });
});
