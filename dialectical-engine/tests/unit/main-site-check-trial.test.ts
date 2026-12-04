// CHECKTRIALLOOK and CHECKTRIAL, the owner's runbook's steps for the trial of the two AI checks right after an upload
// (deploy/preview-auth-dev/v1/MAIN-SITE.md, part 2.3, step 33). The steps live only in the runbook, so they run here in bash
// against a throwaway release folder, with the server's node stood in for by a script that records how it was called and
// answers as the trial would. Data is made up.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CASES, REPEATS } from '../../acceptance/question-check-personal-details-cases.js';
import { plannedCalls, readPublicationTrialCases } from '../../tools/check-trial/trial.js';

const ROOT = resolve(import.meta.dirname, '../..');
const runbook = readFileSync(resolve(ROOT, 'deploy/preview-auth-dev/v1/MAIN-SITE.md'), 'utf8');
const flat = runbook.replace(/\s+/g, ' ');
const LOOKED = "CHECK TRIAL: NOT STARTED: nothing was called; run it again with --confirm, after the owner's yes";
const LAUNCHER = 'deploy/preview-lifecycle/v1/check-trial.mjs';
const LABEL = 'abc123def-r42-v1';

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

/** A throwaway release with the launcher's file, and a stand-in node that records its arguments and environment. */
function run(step: 'CHECKTRIAL' | 'CHECKTRIALLOOK', trial: Readonly<{ lines: readonly string[]; exit: number }>, options: Readonly<{ launcher?: boolean }> = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'main-site-check-trial-')));
  try {
    const capi = join(dir, 'rels/api');
    if (options.launcher !== false) {
      mkdirSync(join(capi, 'dialectical-engine', dirname(LAUNCHER)), { recursive: true });
      writeFileSync(join(capi, 'dialectical-engine', LAUNCHER), '// stand-in\n');
    }
    writeFileSync(join(dir, 'out'), trial.lines.map(line => `${line}\n`).join(''));
    const node = join(dir, 'node');
    writeFileSync(node, [`#!/bin/bash`, `printf '%s\\n' "$@" > '${dir}/args'`, `env > '${dir}/env'`, `cat '${dir}/out'`, `exit ${trial.exit}`, ''].join('\n'));
    chmodSync(node, 0o755);
    const names = [`CAPI='${capi}'; LABEL='${LABEL}'; N='${node}'`].join('\n');
    const text = script(step);
    expect(text).toContain('. /root/preview-archive/rNN-names.sh');
    const result = spawnSync('bash', ['-c', text.replace('. /root/preview-archive/rNN-names.sh', names)], { encoding: 'utf8' });
    const read = (name: string) => { try { return readFileSync(join(dir, name), 'utf8'); } catch { return null; } };
    const env = read('env')?.split('\n').filter(line => line !== '' && !/^(PWD|SHLVL|_|OLDPWD)=/u.test(line)) ?? null;
    return { status: result.status, lines: result.stdout.trim().split('\n'), last: result.stdout.trim().split('\n').at(-1),
      args: read('args')?.trim().split('\n') ?? null, env, launcher: join(capi, 'dialectical-engine', LAUNCHER) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PLAN = ['CHECK TRIAL: the publication check and the question check, judged through the Anthropic gate as the site\'s API judges them',
  'calls: publication check 16 (one per case); question check 42 questions x 2 packets x 3 = 252; 268 in all, one at a time'];

describe('CHECKTRIALLOOK asks the trial to look only, from the new release, and needs its own "nothing was called" line', () => {
  it('looks: the launcher of the new release, the release\'s label, no --confirm, and nothing of root\'s environment but PATH', () => {
    const result = run('CHECKTRIALLOOK', { lines: [...PLAN, LOOKED], exit: 2 });
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([...PLAN, LOOKED, 'CHECKTRIALLOOK_DONE']);
    expect(result.args).toEqual([result.launcher, LABEL]);
    expect(result.env).toEqual(['PATH=/usr/sbin:/usr/bin:/sbin:/bin']);
  });

  it.each([
    ['a gate that is not ready', { lines: [...PLAN, 'CHECK TRIAL: NOT STARTED: the gate is not active with its window open; nothing was called'], exit: 2 }],
    ['a launcher that refused', { lines: ['CHECK TRIAL: NOT STARTED: the release\'s files are not the ones pinned and checked: nothing of it was run; nothing was called'], exit: 2 }],
    ['an exit other than "not started"', { lines: [...PLAN, LOOKED], exit: 0 }]
  ])('stops with %s', (_name, trial) => {
    const result = run('CHECKTRIALLOOK', trial);
    expect(result.status).toBe(1);
    expect(result.last).toBe('CHECKTRIALLOOK_NOT_DONE: the gate or the release is not ready for the trial (the NOT STARTED line above says why): nothing was called; ask');
  });

  it('stops on a release without the trial, and runs nothing', () => {
    const result = run('CHECKTRIALLOOK', { lines: [], exit: 0 }, { launcher: false });
    expect(result.status).toBe(1);
    expect(result.last).toMatch(/^CHECKTRIALLOOK_NOT_DONE: this release has no trial \(.*check-trial\.mjs\): ask$/u);
    expect(result.args).toBeNull();
  });
});

describe('CHECKTRIAL runs the trial with --confirm and reads its exit code', () => {
  it.each([
    [0, 0, 'CHECKTRIAL_DONE'],
    [1, 1, 'CHECKTRIAL_NOT_DONE: the AI did not answer every case as the rule wants (the rows marked NO and the VERDICT lines above); nothing is undone: ask'],
    [3, 1, 'CHECKTRIAL_NOT_DONE: the trial stopped part-way (its STOPPED line above says why); nothing is undone: ask'],
    [2, 1, 'CHECKTRIAL_NOT_DONE: the trial did not start (its NOT STARTED line above says why); nothing was called: ask']
  ])('exit %i of the trial: the step ends %i with its line', (exit, status, last) => {
    const result = run('CHECKTRIAL', { lines: [...PLAN, 'VERDICT'], exit });
    expect(result.status).toBe(status);
    expect(result.lines.slice(0, 3)).toEqual([...PLAN, 'VERDICT']);
    expect(result.last).toBe(last);
    expect(result.args).toEqual([result.launcher, LABEL, '--confirm']);
    expect(result.env).toEqual(['PATH=/usr/sbin:/usr/bin:/sbin:/bin']);
  });

  it('stops on a release without the trial, and runs nothing', () => {
    const result = run('CHECKTRIAL', { lines: [], exit: 0 }, { launcher: false });
    expect(result.status).toBe(1);
    expect(result.last).toMatch(/^CHECKTRIAL_NOT_DONE: this release has no trial \(.*check-trial\.mjs\): ask$/u);
    expect(result.args).toBeNull();
  });
});

describe('the step in the runbook', () => {
  it('comes right after the new release serves (2.3), before the upload is called done, and says what it spends', () => {
    const part = runbook.slice(runbook.indexOf('### 2.3 After DR6'), runbook.indexOf('## 3. After the upload'));
    const at = part.indexOf('**33. CHECKTRIALLOOK, then your yes, then CHECKTRIAL');
    expect(at).toBeGreaterThan(part.indexOf('**32. One classic PDF report.**'));
    expect(part.indexOf('**34. The step is proven on.** The upload is done.')).toBeGreaterThan(at);
    expect(part).toContain('# CHECKTRIALLOOK: ');
    expect(part).toContain('# CHECKTRIAL: ');
    // The 268 calls it names are the trial's own count.
    const planned = plannedCalls(['publication', 'question'], readPublicationTrialCases(), CASES, REPEATS);
    expect(planned).toEqual({ publication: 16, question: 252, total: 268 });
    expect(flat).toContain('What it spends: 268 calls to Claude Haiku 5.5 through the Anthropic gate, one at a time (16 for the publication check, one per case; 252 for the question check: 42 questions, each asked three times');
    expect(flat).toContain("the Anthropic gate's calls left today (`remaining_calls`) at least 268, and, to be sure the trial can finish, what is left of its pot (`remaining_usd`) at least 268 times its largest hold (`largest_reservation_usd`)");
    // What a fail means for a person, and that nothing is rolled back.
    expect(flat).toContain('**On a fail (`CHECK TRIAL: FAIL`).** Nothing is rolled back: the site stays on the new release, the rule\'s wording is fixed in a following release');
    expect(flat).toContain('the help numbers. This one is serious');
    expect(flat).toContain('(part 2, step 34)');
  });

  it('the look\'s line is the trial\'s own, the look never confirms, and neither step changes anything on the server', () => {
    expect(readFileSync(resolve(ROOT, 'tools/check-trial/trial.ts'), 'utf8')).toContain(`"${LOOKED}"`);
    expect(script('CHECKTRIALLOOK')).not.toContain('--confirm"');
    expect(script('CHECKTRIALLOOK').split('\n').filter(line => line.includes('"$N" "$T"'))).toEqual(['CX=0; OUT=$(/usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin "$N" "$T" "$LABEL" 2>&1) || CX=$?']);
    for (const step of ['CHECKTRIALLOOK', 'CHECKTRIAL'] as const) {
      expect(script(step).split('\n')[0]).toBe('set -euo pipefail');
      expect(script(step), step).not.toMatch(/\b(rm|mv|cp|install|chown|chmod|systemctl|psql|psqlq|lc)\b/u);
    }
  });
});
