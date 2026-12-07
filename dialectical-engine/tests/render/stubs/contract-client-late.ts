import { createContractClient } from "@debateai/contract";

/*
 * The tests' stand-in for apps/ui/lib/contractClientLate.ts (vitest.config.ts). On the site the typed API client's maker
 * is a script fetched apart from the page, and a call made before it arrives waits for it. A test cannot say when a
 * fetched script arrives, so here the maker is there from the start: `createBrowserContractClient` hands back the real
 * client, and every call goes out at once, as before the script was split off.
 *
 * The fetching itself is tested on the real file, and what a call does while the script is on its way, or cannot be
 * fetched, in tests/unit/late-contract-client.test.ts.
 */
export type ClientPart = Readonly<{ createContractClient: typeof createContractClient }>;

const part: ClientPart = Object.freeze({ createContractClient });

export function clientPartNow(): ClientPart | null {
  return part;
}

export function fetchClientPart(): Promise<ClientPart> {
  return Promise.resolve(part);
}

export function fetchClientPartForPage(): void {}
