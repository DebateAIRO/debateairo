// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { usePublicOwnRead } from "../../apps/ui/lib/v4/publicOwner.js";
import { useHasPrivateCopy, usePrivateCopyOfferRead } from "../../apps/ui/lib/v4/privateCopy.js";

/*
 * What a page read for one signed-in person is not what it shows the next one while their own reads are on the way: each of these reads
 * gives nothing until the server has answered for whoever is signed in now.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const REF = "f1000000-0000-4000-8000-000000000001";
const never = (): Promise<never> => new Promise(() => undefined);
let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; });

async function drawn(draw: (signedIn: boolean | null) => unknown): Promise<(signedIn: boolean | null) => Promise<unknown>> {
  root = createRoot(document.createElement("div"));
  let given: unknown;
  function Reads({ signedIn }: Readonly<{ signedIn: boolean | null }>) {
    given = draw(signedIn);
    return null;
  }
  return async (signedIn) => {
    await act(async () => { root!.render(<Reads signedIn={signedIn} />); });
    await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
    return given;
  };
}

it("whose public debate it is", async () => {
  const readOwnPublicDebate = vi.fn().mockResolvedValueOnce({ run_id: "run-of-ana" }).mockImplementation(never);
  const client = { readOwnPublicDebate } as never;
  const as = await drawn((signedIn) => usePublicOwnRead(REF, signedIn, client));
  expect(JSON.stringify(await as(true))).toContain("run-of-ana");
  expect(JSON.stringify(await as(null)) ?? "").not.toContain("run-of-ana");
  expect(JSON.stringify(await as(true)) ?? "").not.toContain("run-of-ana");
  expect(readOwnPublicDebate).toHaveBeenCalledTimes(2);
});

it("whether a private copy is offered to them", async () => {
  const readPrivateCopyOffer = vi.fn().mockResolvedValueOnce({ offered: true }).mockImplementation(never);
  const client = { readPrivateCopyOffer } as never;
  const as = await drawn((signedIn) => usePrivateCopyOfferRead(true, signedIn, client));
  expect(await as(true)).toMatchObject({ kind: "ANSWERED" });
  expect(await as(null)).toBeNull();
  expect(await as(true)).toBeNull();
  expect(readPrivateCopyOffer).toHaveBeenCalledTimes(2);
});

it("whether they have a private copy", async () => {
  const readPrivateCopy = vi.fn().mockResolvedValueOnce({}).mockImplementation(never);
  const client = { readPrivateCopy } as never;
  const offer = { kind: "ANSWERED" } as never;
  const as = await drawn((signedIn) => useHasPrivateCopy(REF, signedIn === true ? offer : null, 0, client));
  expect(await as(true)).toBe(true);
  expect(await as(null)).toBe(false);
  expect(await as(true)).toBe(false);
  expect(readPrivateCopy).toHaveBeenCalledTimes(2);
});
