import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
/**
 * unittest's summary line, exactly: "OK" alone, or "OK (skipped=N)" only where a test file has a
 * known, environment-dependent skip. Plain toContain('OK') would also pass a run that skipped tests.
 */
function summaryLine(stderr: string): string | undefined {
  return stderr.split('\n').map(line => line.trim()).filter(line => /^(OK|FAILED)\b/.test(line)).pop();
}
/** The only skips the v2 file may take: running as root, and a file system that cannot hard-link a socket. */
const V2_KNOWN_SKIPS = ['needs a non-root owner', 'this file system cannot hard-link a socket'];
function runPython(file: string, timeout: number) {
  return spawnSync('/usr/bin/python3', [resolve(file), '-v'], {
    encoding: 'utf8', timeout, env: { PATH: '/usr/bin:/bin', PYTHONDONTWRITEBYTECODE: '1' }
  });
}
describe('production preview spending guard optional JSON mode', () => {
  it('runs strict validation and budget preservation behaviors without real credentials or dispatch', () => {
    const result = runPython('tests/unit/preview_budget_authority_json_mode_test.py', 10000);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('Ran 8 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('runs the v2 team daily pot, concurrency, halt and custody behaviors offline', () => {
    // About 4 s locally (2026-10-09): the margin covers a loaded CI runner. On failure, show the
    // END of the output (the failing test and its traceback) and any spawn error or signal.
    const result = runPython('tests/unit/preview_budget_authority_v2_test.py', 90000);
    // The CI gate prints only the first lines of a failure message, so the end of the output (the
    // last test that ran, a traceback, the summary) comes first, on one line.
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 114 tests');
    const summary = summaryLine(result.stderr);
    const skips = [...result.stderr.matchAll(/ skipped '([^']*)'/g)].map(match => match[1]);
    expect(summary === 'OK' || summary === `OK (skipped=${skips.length})`, String(summary)).toBe(true);
    expect(skips.every(reason => V2_KNOWN_SKIPS.includes(reason!)), skips.join('; ')).toBe(true);
  });
  it('checks the reviewed gate v2 systemd files and the DeepInfra address check offline', () => {
    const result = runPython('tests/unit/preview_gate_v2_unit_test.py', 10000);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('Ran 55 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('runs the v3 model table, /remaining and probe behaviors offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_v3_test.py', 30000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 234 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('keeps the day\'s record in parts: sums, limits, duplicates, recovery, many calls at once and the load check offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_day_parts_test.py', 60000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 21 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('keeps an answer the caller did not take for one hour and hands it to the same bytes once, offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_kept_answers_test.py', 30000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 22 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('opens a gate again by its own trial call, only after a halt where its company could not be reached, and says why it turned a call away, offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_trial_call_test.py', 60000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 56 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('checks the reviewed gate v3 systemd files and the enabled-model start check offline', () => {
    const result = runPython('tests/unit/preview_gate_v3_unit_test.py', 10000);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('Ran 17 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('runs the Anthropic profile: parity, both price steps, usage shapes, unbilled errors and probe offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_anthropic_test.py', 30000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 78 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('checks the Anthropic gate systemd files and its address check offline', () => {
    const result = runPython('tests/unit/preview_gate_v3_anthropic_unit_test.py', 10000);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('Ran 20 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('checks the guided key command shared by all provider gates offline (fake terminal, no real key)', () => {
    const result = runPython('tests/unit/preview_key_test.py', 20000);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('Ran 21 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('runs the Perplexity search profile: parity, the per-search price, closed request and reply fields, refusals and probe offline', () => {
    // Plan 2026-10-30, task W1-1: the web search gate ($0.001 a search, its own pot, the team total).
    const result = runPython('tests/unit/preview_budget_authority_perplexity_test.py', 30000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 36 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('checks the Perplexity gate systemd files, its address check, its README and the relay offline', () => {
    const result = runPython('tests/unit/preview_gate_v3_perplexity_unit_test.py', 10000);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('Ran 19 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  // The gate program keeps its Amazon Bedrock profile (its bytes must match the installed gates', and NanoGPT's profile
  // builds on it), so its own tests stay, though the app no longer sends that gate anything.
  it('runs the Amazon Bedrock profile: parity, both price steps, cache counts, closed request and reply fields, refusals and probe offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_bedrock_test.py', 30000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 20 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('runs the NanoGPT profile: parity, both price steps, the five real answers at NanoGPT\'s own cost, closed request and reply fields, refusals, no credit and probe offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_nanogpt_test.py', 30000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 37 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('takes the prompt-cache members only in their exact shapes: the parity bodies, every near miss, today\'s bodies and the sent members offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_prompt_cache_test.py', 30000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 8 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('checks the NanoGPT gate systemd files, its address check, its key shape and its README offline', () => {
    const result = runPython('tests/unit/preview_gate_v3_nanogpt_unit_test.py', 10000);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('Ran 25 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('runs the OpenAI profile: parity, both price steps, the two required members, closed request and reply fields, refusals, months without credit and probe offline', () => {
    const result = runPython('tests/unit/preview_budget_authority_openai_test.py', 30000);
    const last = result.stderr.split('\n').filter(line => line.trim()).slice(-12).join(' | ');
    expect(result.status, `status=${result.status} signal=${result.signal} ${String(result.error ?? '')} LAST: ${last}\n${result.stderr.slice(-6000)}`).toBe(0);
    expect(result.stderr).toContain('Ran 32 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
  it('checks the OpenAI gate systemd files, its address check, its key shape and its README offline', () => {
    const result = runPython('tests/unit/preview_gate_v3_openai_unit_test.py', 10000);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain('Ran 25 tests');
    expect(summaryLine(result.stderr)).toBe('OK');
  });
});
