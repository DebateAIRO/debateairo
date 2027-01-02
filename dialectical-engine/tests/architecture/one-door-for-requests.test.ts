import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Every request a page of the site sends goes through one door (apps/ui/lib/pageAccount.ts), so nothing of a page leaves while the browser is
 * signed in with another account: a press, a timer, a poll, or whatever is added later. Here the website's own text is read: a part that runs
 * in the browser names `fetch`, or another way to send, only where this list says why.
 */
const UI = resolve(import.meta.dirname, "../../apps/ui");
const files: string[] = [];
const walk = (dir: string): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (/\.(?:tsx?|mjs)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) files.push(path);
  }
};
for (const dir of ["app", "components", "lib"]) walk(join(UI, dir));

/** The text without comments and the words of it, so that only code counts. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//gu, " ").replace(/(^|[^:])\/\/.*$/gmu, "$1").replace(/typeof fetch\b/gu, "").replace(/sec-fetch-[a-z]+/gu, "");
const SENDS = /(?<![\w.$-])(?:(?:globalThis|window|self)\.)?fetch\b(?!\s*:)|\bsendBeacon\b|\bXMLHttpRequest\b|\bEventSource\b|\bWebSocket\s*\(/u;

/** Runs on the server only, where a request carries what the visitor's own request brought. */
const ON_THE_SERVER = (path: string, text: string): boolean =>
  /^app\/.*\/(?:page|route)\.tsx?$|^app\/page\.tsx$|^app\/layout\.tsx$/u.test(path) && !/^\s*["']use client["']/u.test(text)
  || ["lib/serverApi.ts", "lib/settingsNav.ts", "lib/billing/serverBilling.ts", "lib/legal/providerCompanies.ts",
    // What a page's server reads for its first screen, with the visitor's own session cookie (the pages' files call them).
    "lib/accountFirstScreen.ts", "lib/v4/allMapsFirstScreen.ts"].includes(path);

/** In the browser. */
const NAMED: Readonly<Record<string, string>> = {
  "lib/pageAccount.ts": "the door itself",
  "lib/contractClient.ts": "the client's sender and the recovery pages', both through the door",
  "components/support/Assistant.tsx": "asks who is signed in",
  "components/support/sessionChange.ts": "asks who is signed in",
  "lib/ageConfirmation.ts": "through the door",
  "lib/v4/liveWire.ts": "through the door",
  "lib/lateSignIn.ts": "ends a sign-in made after the person closed the dialog, whosever it is, with that sign-in's own code",
  "lib/v3/newVersionLoad.ts": "asks which version the site runs, and carries nothing of a page",
  "lib/v3/underWay.ts": "counts the requests under way, and sends none of its own"
};
/** A maker of a client that hands `fetch` to `createSameOriginFetch`, whose requests go through the door. */
const handsItToTheDoor = (code: string): boolean => {
  const rest = code.replace(/fetchImplementation(?:: typeof fetch)?\s*(?::\s*)?= fetch\b/gu, "").replace(/fetchImplementation === fetch\b/gu, "");
  return !SENDS.test(rest) && /createSameOriginFetch\(/u.test(code) && !/fetchImplementation\((?!\s*[,)])/u.test(code.replace(/createSameOriginFetch\([^)]*\)/gu, ""));
};

describe("every request of a page goes through one door", () => {
  it("no part in the browser sends in a way of its own", () => {
    const own: string[] = [];
    for (const file of files) {
      const path = relative(UI, file);
      const text = readFileSync(file, "utf8");
      const code = codeOf(text);
      if (!SENDS.test(code) || ON_THE_SERVER(path, text) || path in NAMED || handsItToTheDoor(code)) continue;
      own.push(path);
    }
    expect(files.length).toBeGreaterThan(400);
    expect(own).toEqual([]);
  });

  it("the parts named above do what the list says", () => {
    for (const path of Object.keys(NAMED)) expect(SENDS.test(codeOf(readFileSync(join(UI, path), "utf8"))), path).toBe(true);
    for (const path of ["components/support/Assistant.tsx", "components/support/sessionChange.ts"]) {
      const code = codeOf(readFileSync(join(UI, path), "utf8"));
      expect([...code.matchAll(/(?<![\w.$])fetch\(\s*([^,]+),/gu)].map(([, address]) => address), path).toEqual(['"/api/v1/session"']);
    }
    for (const path of ["lib/ageConfirmation.ts", "lib/v4/liveWire.ts"]) {
      const code = codeOf(readFileSync(join(UI, path), "utf8"));
      expect(code, path).toMatch(/await throughPageDoor\(/u);
      expect(code, path).not.toMatch(/await \(?fetch|await fetchImplementation\(/u);
    }
    const client = codeOf(readFileSync(join(UI, "lib/contractClient.ts"), "utf8"));
    expect(client).toMatch(/return sendAsThisPage\(contractUrl\.pathname/u);
    expect(client).toMatch(/throughPageDoor\(send\)\(input, init\)/u);
  });

  it("the client itself sends with nothing but the `fetch` it was given", () => {
    const code = codeOf(readFileSync(resolve(UI, "../../packages/contract/src/client.ts"), "utf8"));
    expect([...code.matchAll(new RegExp(SENDS.source, "gu"))]).toHaveLength([...code.matchAll(/fetchImplementation(?:: typeof fetch|:)?\s*= fetch,/gu)].length);
  });

  it("a client of the contract is made only where its `fetch` is known", () => {
    const makers = files.filter((file) => /\bcreate(?:ContractClient|MfaRecoveryClient|PasswordResetClient|RecoveryPermitClient|BackupEmailClient)\(/u.test(codeOf(readFileSync(file, "utf8"))))
      .map((file) => relative(UI, file)).sort();
    expect(makers).toMatchInlineSnapshot(`
      [
        "components/BackupEmailVerification.tsx",
        "components/MfaRecoveryFlow.tsx",
        "components/PasswordResetFlow.tsx",
        "components/auth/RecoveryHelpFlow.tsx",
        "lib/contractClient.ts",
        "lib/serverApi.ts",
      ]
    `);
  });
});
