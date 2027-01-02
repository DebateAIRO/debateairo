import { createRequire } from "node:module";
import { resolve } from "node:path";

type Redirect = Readonly<{ source: string; destination: string; permanent: boolean }>;

// The matcher Next itself compiles the redirects' sources with, so an address is matched here as the website matches it.
const next = createRequire(resolve(import.meta.dirname, "../../apps/ui/package.json"));
const { pathToRegexp, compile } = next("next/dist/compiled/path-to-regexp") as {
  pathToRegexp: (source: string, keys: { name: string | number }[], options: { strict: boolean; sensitive: boolean; delimiter: string }) => RegExp;
  compile: (destination: string, options: { validate: boolean; encode?: (value: string) => string }) => (params: Record<string, string | string[]>) => string;
};

/** The website's own list of redirects (apps/ui/next.config.mjs). */
export async function websiteRedirects(): Promise<readonly Redirect[]> {
  // @ts-expect-error -- next.config.mjs has no declaration file
  const config = (await import("../../apps/ui/next.config.mjs")).default as { redirects(): Promise<Redirect[]> };
  return config.redirects();
}

/** Where the website sends an address, with its query kept as Next keeps it; null: nowhere, the address opens as it is. */
export async function sentTo(address: string): Promise<Readonly<{ address: string; permanent: boolean }> | null> {
  const [path, query] = address.split("?", 2) as [string, string | undefined];
  for (const { source, destination, permanent } of await websiteRedirects()) {
    const keys: { name: string | number }[] = [];
    const found = pathToRegexp(source, keys, { strict: true, sensitive: false, delimiter: "/" }).exec(path);
    if (found === null) continue;
    const params = Object.fromEntries(keys.flatMap(({ name }, at) => {
      const value = found[at + 1];
      return value === undefined ? [] : [[String(name), source.includes(`:${String(name)}*`) ? value.split("/") : value]];
    }));
    return { address: `${compile(destination, { validate: false })(params)}${query === undefined ? "" : `?${query}`}`, permanent };
  }
  return null;
}

/** Follows the website from one address to the page a person ends on; throws when it would send them round and round. */
export async function endsOn(address: string): Promise<string> {
  let here = address;
  for (let step = 0; step < 5; step += 1) {
    const there = await sentTo(here);
    if (there === null) return here;
    here = there.address;
  }
  throw new Error(`REDIRECT_LOOP: ${address}`);
}
