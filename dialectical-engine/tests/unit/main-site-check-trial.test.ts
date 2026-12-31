// CHECKTRIALLOOK and CHECKTRIAL, the owner's runbook's steps for the trial of the two AI checks right after an upload
// (deploy/preview-auth-dev/v1/MAIN-SITE.md, part 2.3, step 33). The steps live only in the runbook, so they run here in bash
// against a throwaway operator folder, with the upload's names file's own `lc` line and the server's node stood in for by a
// script that records how it was called and answers as the launcher would. Data is made up.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CASES, REPEATS } from '../../acceptance/question-check-personal-details-cases.js';
import { plannedCalls, readPublicationTrialCases, selectTrialCases, parseTrialArguments } from '../../tools/check-trial/trial.js';

const ROOT = resolve(import.meta.dirname, '../..');
const runbook = readFileSync(resolve(ROOT, 'deploy/preview-auth-dev/v1/MAIN-SITE.md'), 'utf8');
const releaseGuide = readFileSync(resolve(ROOT, 'deploy/preview-release/v1/README.md'), 'utf8');
const flat = runbook.replace(/\s+/g, ' ');
const LOOKED = "CHECK TRIAL: NOT STARTED: nothing was called; run it again with --confirm, after the owner's yes";
const LABEL = 'abc123def-r42-v1';
const SERVER_NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
/** The names file's own `lc` line (SB1 writes it), word for word. */
const LC_LINE = releaseGuide.split('\n').find(line => line.startsWith('lc() { '))!;

/** The one fenced block with a line `# <step>: …`, its two-space indent taken off (the runbook indents it under its step). */
function script(step: string): string {
  const blocks: string[][] = [];
  let open: string[] | null = null;
  for (const line of runbook.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      if (open === null) open = [];
      else { blocks.push(open); open = null; }
    } else if (open !== null) open.push(line);
  }
  const found = blocks.filter(lines => lines.some(line => line.trimStart().startsWith(`# ${step}: `)));
  if (found.length !== 1) throw new Error(`${found.length} blocks name ${step}`);
  return found[0]!.map(line => line.replace(/^ {2}/u, '')).join('\n');
}

/** A throwaway operator folder with the launcher's file, and a stand-in node that records its arguments and environment. */
function run(step: 'CHECKTRIAL' | 'CHECKTRIALLOOK', trial: Readonly<{ lines: readonly string[]; exit: number }>, options: Readonly<{ launcher?: boolean; sel?: string }> = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'main-site-check-trial-')));
  try {
    const operator = join(dir, 'operator/deploy/preview-lifecycle/v1');
    mkdirSync(operator, { recursive: true });
    if (options.launcher !== false) writeFileSync(join(operator, 'check-trial.mjs'), '// stand-in\n');
    writeFileSync(join(dir, 'out'), trial.lines.map(line => `${line}\n`).join(''));
    const node = join(dir, 'node');
    writeFileSync(node, [`#!/bin/bash`, `printf '%s\\n' "$@" > '${dir}/args'`, `env > '${dir}/env'`, `cat '${dir}/out'`, `exit ${trial.exit}`, ''].join('\n'));
    chmodSync(node, 0o755);
    expect(LC_LINE).toContain(SERVER_NODE);
    const names = [`L='${operator}'; LABEL='${LABEL}'`, LC_LINE.replace(SERVER_NODE, node)].join('\n');
    let text = script(step);
    expect(text).toContain('. /root/preview-archive/rNN-names.sh');
    text = text.replace('. /root/preview-archive/rNN-names.sh', names);
    if (options.sel !== undefined) {
      expect(text).toContain("SEL=''");
      text = text.replace("SEL=''", `SEL='${options.sel}'`);
    }
    const result = spawnSync('bash', ['-c', text], { encoding: 'utf8' });
    const read = (name: string) => { try { return readFileSync(join(dir, name), 'utf8'); } catch { return null; } };
    const env = read('env')?.split('\n').filter(line => line !== '' && !/^(PWD|SHLVL|_|OLDPWD)=/u.test(line)) ?? null;
    return { status: result.status, lines: result.stdout.trim().split('\n'), last: result.stdout.trim().split('\n').at(-1),
      args: read('args')?.trim().split('\n') ?? null, env, launcher: join(operator, 'check-trial.mjs') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PLAN = ['CHECK TRIAL: the publication check and the question check, judged through the Anthropic gate as the site\'s API judges them',
  'calls: publication check 16 (one per case); question check 42 questions x 2 packets x 3 = 252; 268 in all, one at a time'];

describe('CHECKTRIALLOOK asks the trial to look only, through lc from the operator folder, and needs its own "nothing was called" line', () => {
  it('looks: lc runs the operator folder\'s launcher with the release\'s label, no --confirm, and nothing of root\'s environment but PATH', () => {
    const result = run('CHECKTRIALLOOK', { lines: [...PLAN, LOOKED], exit: 21 });
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([...PLAN, LOOKED, 'CHECKTRIALLOOK_DONE']);
    expect(result.args).toEqual([result.launcher, LABEL]);
    expect(result.env).toEqual(['PATH=/usr/sbin:/usr/bin:/sbin:/bin']);
  });

  it('a continued run: the flag in SEL reaches the launcher', () => {
    const result = run('CHECKTRIALLOOK', { lines: [...PLAN, LOOKED], exit: 21 }, { sel: '--from=question:3-ro' });
    expect(result.status).toBe(0);
    expect(result.args).toEqual([result.launcher, LABEL, '--from=question:3-ro']);
  });

  it.each([
    ['a gate that is not ready', { lines: [...PLAN, 'CHECK TRIAL: NOT STARTED: the gate is not active with its window open; nothing was called'], exit: 21 }],
    ['a launcher that refused', { lines: ['CHECK TRIAL: NOT STARTED: the release\'s files are not the ones pinned and checked: nothing of it was run; nothing was called'], exit: 21 }],
    ['the look line with another exit', { lines: [...PLAN, LOOKED], exit: 0 }],
    ['a trial that ended without its last line', { lines: ['CHECK TRIAL: ENDED WITHOUT ITS LAST LINE: … (TRIAL_IMPORT_FAILED)'], exit: 23 }]
  ])('stops with %s', (_name, trial) => {
    const result = run('CHECKTRIALLOOK', trial);
    expect(result.status).toBe(1);
    expect(result.last).toBe('CHECKTRIALLOOK_NOT_DONE: the trial will not start now (its last line above says why; nothing was called): ask');
  });

  it('stops on an operator folder without the trial, and runs nothing', () => {
    const result = run('CHECKTRIALLOOK', { lines: [], exit: 0 }, { launcher: false });
    expect(result.status).toBe(1);
    expect(result.last).toBe("CHECKTRIALLOOK_NOT_DONE: the operator tools folder does not carry the trial (the upload's SWAP first): ask");
    expect(result.args).toBeNull();
  });
});

describe('CHECKTRIAL runs the trial with --confirm and reads the launcher\'s exit code', () => {
  it.each([
    [0, 0, 'CHECKTRIAL_DONE'],
    [20, 1, 'CHECKTRIAL_NOT_DONE: the AI did not answer every case as the rule wants (the rows marked NO and the VERDICT lines above); nothing is undone: ask'],
    [22, 1, 'CHECKTRIAL_NOT_DONE: the trial stopped, or some calls got no answer (its last line above says why and names the flag that continues); nothing is undone: ask'],
    [21, 1, 'CHECKTRIAL_NOT_DONE: the trial did not start (its last line above says why); nothing was called: ask'],
    [23, 1, 'CHECKTRIAL_NOT_DONE: the trial ended without its own last line (the line above names how far it got); nothing is undone: ask'],
    [1, 1, 'CHECKTRIAL_NOT_DONE: the launcher itself failed, with no line of its own (exit 1); whether the trial made calls is unknown: ask']
  ])('exit %i of the launcher: the step ends %i with its line', (exit, status, last) => {
    const result = run('CHECKTRIAL', { lines: [...PLAN, 'VERDICT'], exit });
    expect(result.status).toBe(status);
    expect(result.last).toBe(last);
    expect(result.args).toEqual([result.launcher, LABEL, '--confirm']);
    expect(result.env).toEqual(['PATH=/usr/sbin:/usr/bin:/sbin:/bin']);
  });

  it('a continued run passes its flag before --confirm', () => {
    const result = run('CHECKTRIAL', { lines: ['CHECK TRIAL: PASS'], exit: 0 }, { sel: '--cases=publication:49-en,question:2-ro' });
    expect(result.args).toEqual([result.launcher, LABEL, '--cases=publication:49-en,question:2-ro', '--confirm']);
  });

  it('stops on an operator folder without the trial, and runs nothing', () => {
    const result = run('CHECKTRIAL', { lines: [], exit: 0 }, { launcher: false });
    expect(result.status).toBe(1);
    expect(result.last).toBe("CHECKTRIAL_NOT_DONE: the operator tools folder does not carry the trial (the upload's SWAP first): ask");
    expect(result.args).toBeNull();
  });
});

describe('the step in the runbook', () => {
  it('comes right after the new release serves (2.3), before the upload is called done, and says what it spends and how to go on', () => {
    const part = runbook.slice(runbook.indexOf('### 2.3 After DR6'), runbook.indexOf('## 3. After the upload'));
    const at = part.indexOf('**33. CHECKTRIALLOOK, then your yes, then CHECKTRIAL');
    expect(at).toBeGreaterThan(part.indexOf('**32. The older address, once.**'));
    expect(part.indexOf('**34. The step is proven on.** The upload is done.')).toBeGreaterThan(at);
    // The 268 calls it names are the trial's own count, and a continued run's are what the look prints.
    const publication = readPublicationTrialCases();
    expect(plannedCalls(selectTrialCases(parseTrialArguments([]), publication, CASES), REPEATS)).toEqual({ publication: 16, question: 252, total: 268 });
    expect(plannedCalls(selectTrialCases(parseTrialArguments(['--cases=publication:49-en,question:2-ro']), publication, CASES), REPEATS).total).toBe(7);
    expect(flat).toContain('What it spends: 268 calls to Claude Haiku 5.5 through the Anthropic gate, one at a time (16 for the publication check, one per case; 252 for the question check: 42 questions, each asked three times');
    expect(flat).toContain("the Anthropic gate's calls left today (`remaining_calls`) at least 268, and what is left of its pot (`remaining_usd`) at least 268 times its largest hold (`largest_reservation_usd`)");
    expect(flat).toContain('Of the API file it takes two lines: the gates\' addresses and the register version, never a key.');
    expect(flat).toContain('Root runs it from the operator tools folder (`lc check-trial.mjs`), which the upload\'s tools-folder swap (SWAP, step 21) made this release\'s');
    expect(flat).toContain('**Stopping it.** As a detached run: `systemctl stop <the unit\'s name>`');
    expect(flat).toContain('Never `kill -9` it');
    expect(flat).toContain('**When a call gets no answer.**');
    expect(flat).toContain('the line ends `to continue: --from=<part>:<n>-<lang>`');
    expect(flat).toContain('the new run\'s table holds only its own cases (the first run\'s log holds the rest)');
    expect(flat).toContain('**On a fail (`CHECK TRIAL: FAIL`).** Nothing is rolled back: the site stays on the new release, the rule\'s wording is fixed in a following release');
    expect(flat).toContain('the help numbers. This one is serious');
    expect(flat).toContain('**When it ends without its last line (`CHECK TRIAL: ENDED WITHOUT ITS LAST LINE`).**');
    expect(flat).toContain('(part 2, step 34)');
    expect(flat).not.toContain('for the part not yet judged');
  });

  it('the look\'s line is the trial\'s own, the look never confirms, the codes are the launcher\'s, and neither step changes anything', async () => {
    expect(readFileSync(resolve(ROOT, 'tools/check-trial/trial.ts'), 'utf8')).toContain(`"${LOOKED}"`);
    expect(script('CHECKTRIALLOOK').split('\n').filter(line => line.includes('lc check-trial.mjs'))).toEqual(['CX=0; OUT=$(lc check-trial.mjs "$LABEL" $SEL 2>&1) || CX=$?']);
    const launcher = await import('../../deploy/' + 'preview-lifecycle/v1/check-trial.mjs');
    for (const code of Object.values(launcher.CHECK_TRIAL_LAUNCH_EXIT) as number[]) expect(script('CHECKTRIAL')).toContain(`\n  ${code}) `);
    for (const step of ['CHECKTRIALLOOK', 'CHECKTRIAL'] as const) {
      expect(script(step).split('\n')[0]).toBe('set -euo pipefail');
      expect(script(step), step).not.toMatch(/\b(rm|mv|cp|install|chown|chmod|systemctl|psql|psqlq)\b/u);
      expect(script(step), step).toContain('lc check-trial.mjs "$LABEL" $SEL');
    }
  });
});
