// @vitest-environment jsdom
// The quiet reading after a change that worked: at once, then with growing pauses, until it comes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QUIET_REREAD_PAUSES_MS, useQuietReread } from '../../apps/ui/lib/useQuietReread.js';
import { holdSessionCookies } from '../support/sessionCookie.js';

let root: Root, cookies: { drop(): void } | null, visibility: DocumentVisibilityState, quiet: ReturnType<typeof useQuietReread>;
function Probe({ read }: Readonly<{ read: () => Promise<void> }>) { quiet = useQuietReread(read); return null; }
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = (read: () => Promise<void>) => act(async () => root.render(<Probe read={read}/>));
const failing = () => vi.fn<() => Promise<void>>().mockRejectedValue(new Error('offline'));
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.useFakeTimers(); cookies = holdSessionCookies(); visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => { await act(async () => root.unmount()); cookies?.drop(); cookies = null; Reflect.deleteProperty(document, 'visibilityState'); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('reads nothing until it is asked to', async () => {
  const read = failing(); await mount(read); await later(600_000);
  expect(read).not.toHaveBeenCalled();
});

it('reads at once, waits longer after each failure, and stops at the first good reading', async () => {
  const read = failing(); await mount(read); await act(async () => quiet.again());
  expect(read).toHaveBeenCalledTimes(1);
  expect([...QUIET_REREAD_PAUSES_MS].sort((a, b) => a - b)).toEqual([...QUIET_REREAD_PAUSES_MS]);
  let calls = 1;
  for (const pause of QUIET_REREAD_PAUSES_MS) {
    await later(pause - 1); expect(read).toHaveBeenCalledTimes(calls);
    await later(1); calls += 1; expect(read).toHaveBeenCalledTimes(calls);
  }
  read.mockResolvedValue(undefined);
  await later(QUIET_REREAD_PAUSES_MS.at(-1)!); calls += 1;
  await later(600_000);
  expect(read).toHaveBeenCalledTimes(calls);
});

it('asked again after a good reading, or right after a stop, it begins afresh', async () => {
  const read = vi.fn<() => Promise<void>>().mockResolvedValue(undefined); await mount(read);
  await act(async () => quiet.again());
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => { quiet.stop(); quiet.again(); });
  expect(read).toHaveBeenCalledTimes(2);
});

it('a stop ends it', async () => {
  const read = failing(); await mount(read); await act(async () => quiet.again());
  await act(async () => quiet.stop()); await later(600_000);
  expect(read).toHaveBeenCalledTimes(1);
});

it('reads rarely while the tab is hidden, and at once when it is shown again', async () => {
  const read = failing(); await mount(read); visibility = 'hidden';
  await act(async () => quiet.again()); expect(read).toHaveBeenCalledTimes(1);
  await later(59_999); expect(read).toHaveBeenCalledTimes(1);
  visibility = 'visible'; await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(read).toHaveBeenCalledTimes(2);
});

it('says that it is trying, then that nobody is signed in, and goes on by itself after a sign-in', async () => {
  const read = failing(); await mount(read);
  expect(quiet.state).toBe('IDLE');
  await act(async () => quiet.again()); expect(quiet.state).toBe('TRYING');
  cookies!.drop(); cookies = null; await later(600_000);
  expect(quiet.state).toBe('SIGNED_OUT');
  // Not one more reading than the one that was already due: each would only be refused.
  const calls = read.mock.calls.length; expect(calls).toBe(1);
  read.mockResolvedValue(undefined); cookies = holdSessionCookies(); await later(2_000);
  expect(read).toHaveBeenCalledTimes(calls + 1); expect(quiet.state).toBe('IDLE');
});

it('gives up a reading that never answers, and reads again', async () => {
  const read = vi.fn<() => Promise<void>>().mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValue(undefined);
  await mount(read); await act(async () => quiet.again());
  await later(19_999); expect(read).toHaveBeenCalledTimes(1);
  await later(1 + QUIET_REREAD_PAUSES_MS[0]!); expect(read).toHaveBeenCalledTimes(2); expect(quiet.state).toBe('IDLE');
});

it('asks nothing when nobody is signed in as it begins', async () => {
  const read = failing(); await mount(read); cookies!.drop(); cookies = null;
  await act(async () => quiet.again()); await later(600_000);
  expect(read).not.toHaveBeenCalled(); expect(quiet.state).toBe('SIGNED_OUT');
});
