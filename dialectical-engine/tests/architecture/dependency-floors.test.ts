// tests/architecture/dependency-floors.test.ts
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const lock = readFileSync(resolve(root, "pnpm-lock.yaml"), "utf8");

function resolvedVersions(name: string): string[] {
  const escaped = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  // Scoped names are quoted in the lockfile ('@scope/name@1.2.3'), so an optional quote leads.
  const pattern = new RegExp(`^  '?${escaped}@(\\d+\\.\\d+\\.\\d+)`, "gm");
  return [...new Set([...lock.matchAll(pattern)].map((match) => match[1]!))];
}

function compare(left: string, right: string): number {
  const l = left.split(".").map(Number);
  const r = right.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if (l[i]! !== r[i]!) return l[i]! - r[i]!;
  return 0;
}

// Floors from GHSA-7fh5-64p2-3v2j (postcss XSS), GHSA-… postcss sourceMappingURL family,
// sharp/libvips CVE-2026-33327/33328/35590/35591, nanoid GHSA (size 0 loop),
// esbuild GHSA-67mh-4wv8-2f99 (<=0.24.2) and GHSA-g7r4-m6w7-qqqr (>=0.27.3 <0.28.1).
const VULNERABLE: Record<string, (version: string) => boolean> = {
  postcss: (v) => compare(v, "8.5.23") < 0,
  // GHSA-wq5f-xc86-pv6w:0.35.5 published2026-09-27 and meets the unchanged seven-day cooldown.
  sharp: (v) => compare(v, "0.35.5") < 0,
  // GHSA-68fv-2mgg-jv7q: the patched source-map-js floor retains the exact affected range.
  "source-map-js": (v) => compare(v, "1.0.0") >= 0 && compare(v, "1.2.2") < 0,
  nanoid: (v) => v.startsWith("3.") && compare(v, "3.3.18") < 0,
  esbuild: (v) => compare(v, "0.24.3") < 0 || (compare(v, "0.27.3") >= 0 && compare(v, "0.28.1") < 0),
  // DL6-F1 (delta audit 2026-09-18): the advisory database moved under the merged tree and
  // pnpm audit went red again on paths nothing in this repo reaches with attacker input
  // (fastify's own ajv/fast-json-stringify compilers; qs under the Hatchet SDK; vitest).
  // Floors, not exclusions: every version below cleared the 7-day cooldown on its own.
  // 2026-10-01: GHSA advisories on fastify < 5.12.2 (request body replacement, authentication,
  // request and header validation bypasses) and < 5.12.5 (an unhandled-error denial of service)
  // turned pnpm audit red; 5.12.5 was published 2026-09-16, so it clears the cooldown.
  // 2026-10-25: a low advisory on fastify >=5.12.2 <5.12.6; fastify is a direct dependency, so the fix is the PIN
  // in package.json and apps/api/package.json (5.12.7, the newest release, published 2026-10-13, clears the cooldown).
  fastify: (v) => compare(v, "5.12.6") < 0,
  // 2026-10-01: the axios advisories of 1.x < 1.20.0 (ReDoS, prototype-pollution gadgets, header
  // injection, proxy and redirect bypasses), reached through the Hatchet SDK; 1.20.0 was
  // published 2026-08-26. 2026-12-23: GHSA-6746-99mh-37fc (>=1.7.6 <1.21.0, an uncaught exception in the
  // fetch adapter's signal cleanup); 1.21.1 was published 2026-11-09. Later that day: GHSA-26pv-57r2-4g6r (<1.22.0, a
  // request that an absolute address can send away from a slash-only base address); 1.22.0 was published 2026-12-02.
  axios: (v) => v.startsWith("1.") && compare(v, "1.22.0") < 0,
  // 2026-10-01: the @grpc/grpc-js advisory of >=1.14.0 <1.14.5, reached through testcontainers >
  // dockerode (test tooling only); 1.14.5 was published 2026-09-17.
  // GHSA-f596-whhp-79r4 (>=1.14.0 <=1.14.5) also reaches the api and the runner, through the Hatchet SDK; 1.14.7 was
  // published 2026-10-29.
  "@grpc/grpc-js": (v) => v.startsWith("1.14.") && compare(v, "1.14.7") < 0,
  // 2026-09-29: GHSA-qw65-cvwx-89v3 (all of 3.x < 3.1.7 and 4.x < 4.1.4) and GHSA-58mr-gqgx-xq4g
  // (exactly the 3.1.6 / 4.1.3 the floors above used to pin) turned pnpm audit red; 3.1.7 and
  // 4.1.4 were published 2026-09-02, so they clear the 7-day cooldown on their own.
  // 2026-09-30: GHSA-hrr3-gc8f-f4qj (3.x < 3.1.8, 4.x < 4.1.5) and GHSA-jvvf-x445-j334;
  // 3.1.8 and 4.1.5 were published 2026-09-15.
  // 2026-10-27: GHSA-w74x-v6f9-j3xg / GHSA-wjr9-j795-jxcr / GHSA-xhq7-xmqj-769h / GHSA-333x-w4r6-6crp
  // (3.x < 3.1.9, 4.x < 4.2.3); 3.1.9 and 4.2.3 were published 2026-10-19.
  "fast-uri": (v) => (v.startsWith("3.") && compare(v, "3.1.9") < 0)
    || (v.startsWith("4.") && compare(v, "4.2.3") < 0),
  // 2026-09-29: GHSA-3wwx-pv8p-q78v (>=8.1.0 <8.10.2), reached through jsdom and testcontainers
  // (test tooling only); 8.10.2 was published 2026-09-04.
  // 2026-10-25: three advisories on undici >=8.0.0 <8.12.2 (one high: denial of service through an unhandled
  // error; two moderate: an unbounded-growth denial of service and a Subresource Integrity bypass), reached
  // through jsdom (test tooling only); 8.12.2 was published 2026-10-15, so it clears the 7-day cooldown.
  undici: (v) => v.startsWith("8.") && compare(v, "8.12.2") < 0,
  // 2026-10-25: zod < 4.6.6 (high: memory exhaustion while validating oversized input). zod is a direct
  // dependency, so the fix is the PIN in every package.json that lists it (4.6.7, the newest release, published
  // 2026-10-12, so it clears the 7-day cooldown), not an override.
  zod: (v) => compare(v, "4.6.6") < 0,
  // 2026-10-28: GHSA-6pq8-jhm2-2vcw (qs >=6.7.0 <=6.16.0, moderate: a denial of service in stringify), reached
  // through the Hatchet SDK; 6.16.1 was published 2026-10-14, so it clears the 7-day cooldown.
  qs: (v) => compare(v, "6.16.1") < 0,
  // 2026-10-21: GHSA-8r9p-f939-6h3c and its sibling follow-redirects advisory (>=1.16.0 <1.16.1, array-form headers
  // and sensitiveHeaders regex escaping), reached through the Hatchet SDK's axios; 1.16.1 was published 2026-10-01.
  // 2026-11-01: GHSA-mrwp-f3q8-3g9p (>=1.16.0 <=1.16.1, cross-realm sensitiveHeaders arrays); 1.16.2 was published
  // 2026-10-25, young when this landed: early use approved by the owner, see tools/source-map-hotfix.mjs.
  "follow-redirects": (v) => v.startsWith("1.16.") && compare(v, "1.16.2") < 0,
  // 2026-10-22: GHSA-2464-fhr4-w9xw (critical: unauthenticated remote code execution in the Image Optimization API when
  // SVG files are used) and GHSA-p3m5-59mp-jv5r (high: App Router Server Actions denial of service), next <=15.5.27;
  // 15.5.28 was published 2026-10-14, so it clears the 7-day cooldown on its own.
  // 2026-11-20: GHSA-7qx7-33qx-rqx2 (an SVG gets past the image optimizer's refusal), GHSA-f3mh-rxg3-f5g2 (an HttpOnly
  // cookie shown through an internal response header on Edge runtime routes) and GHSA-pc58-hwjq-p385 (one visitor's
  // response reaching another in a self-hosted app that forwards fetched responses), all moderate, next <=15.5.28;
  // 15.5.29 was published 2026-11-03, so it clears the 7-day cooldown on its own.
  next: (v) => v.startsWith("15.") && compare(v, "15.5.29") < 0,
  // 2026-10-21: GHSA-587h-7wmj-h5pm / GHSA-698v-4r3x-3vcv / GHSA-r825-w8mm-5pxw (vite >=8.2.0 <=8.2.3, its
  // launch-editor), test tooling only (vitest); 8.2.4 was published 2026-10-06.
  // 2026-12-17: GHSA-p4f5-76q4-ffq7 (vite >=8.2.0 <8.2.5, its dev server); 8.2.6 was published 2026-11-09.
  vite: (v) => v.startsWith("8.2.") && compare(v, "8.2.6") < 0,
  vitest: (v) => compare(v, "4.1.11") < 0,
  // 2026-10-22: GHSA-qxg6-89mg-rqv8 / GHSA-xp26-3454-mjgp (@vitest/mocker >=5.0.0-beta.1 <5.0.3), test
  // tooling only; reached through the direct dev dependency vitest, so the fix is the vitest PIN (5.0.3),
  // not an override. @vitest/mocker ships in lockstep with vitest but gets its own floor so the lockfile
  // is checked where the advisory points. vitest and @vitest/mocker 5.0.3 were published 2026-09-30.
  "@vitest/mocker": (v) => v.startsWith("5.") && compare(v, "5.0.3") < 0
};

// testcontainers brought these in, and it is no longer here itself. Nothing else asks for any of them, so no version
// at all is accepted: whatever brings one back must also bring a floor in VULNERABLE for the advisories of that day.
const LEFT_THE_TREE = ["testcontainers", "archiver", "brace-expansion", "glob", "minimatch", "@isaacs/nonrecursive-glob-match"];

describe("dependency floors (F-02)", () => {
  for (const [name, isVulnerable] of Object.entries(VULNERABLE)) {
    it(`${name}: every resolved version is patched`, () => {
      const versions = resolvedVersions(name);
      expect(versions.length, `${name} must resolve somewhere in the lockfile`).toBeGreaterThan(0);
      expect(versions.filter(isVulnerable)).toEqual([]);
    });
  }
  for (const name of LEFT_THE_TREE) {
    it(`${name}: no version is in the lockfile`, () => {
      expect(resolvedVersions(name), `${name} is back: give it a floor in VULNERABLE`).toEqual([]);
    });
  }
  it("has no stale `web` importer (the workspace member was removed)", () => {
    expect(/^  web:$/m.test(lock)).toBe(false);
  });
  it("has no nested lockfile inside apps/ui", () => {
    expect(existsSync(resolve(root, "apps/ui/pnpm-lock.yaml"))).toBe(false);
  });
});

// L6-F3 / L6-F12 (2026-09-01 security hardening, task B24a): the install policy lives in
// pnpm-workspace.yaml (pnpm 11 reads settings there, not from .npmrc). A registry hijack is
// worthless if a freshly published version cannot be resolved for a week, and a new lifecycle
// script must stop the install instead of being skipped silently.
const workspace = readFileSync(resolve(root, "pnpm-workspace.yaml"), "utf8");

function topLevelScalar(key: string): string | undefined {
  return workspace.match(new RegExp(`^${key}:[ \\t]*(\\S+)[ \\t]*$`, "m"))?.[1];
}

/** An exclusion may only ever be an exact `name@version`, never a range or a pattern. */
const EXACT_PIN = /^(@[a-z0-9-]+\/)?[a-z0-9.-]+@\d+\.\d+\.\d+$/;

type CooldownExclusion = { entry: string; dropAfter: string | undefined };

/**
 * The `minimumReleaseAgeExclude` entries of a pnpm-workspace.yaml TEXT, each paired with the
 * `drop after YYYY-MM-DD` date of the nearest comment above it (undefined when none governs it).
 *
 * Pure over its argument on purpose: the live list is empty today, and a guard that can only ever
 * iterate an empty list proves nothing about the reader that finds the entries. The cases in
 * "the cooldown-exclusion reader" below exercise this function against written-out samples, so the
 * mechanism stays covered whether or not the live file excludes anything.
 *
 * The block runs from the key to the next line that opens a top-level node. A sequence item may be
 * indented by any amount and a YAML comment may sit at any column, including 0, without ending the
 * sequence — so neither may end the block here either. A reader that quietly stops early is worse
 * than no reader: it goes green over exactly the entry it was written to catch.
 */
function cooldownExclusions(text: string): CooldownExclusion[] {
  return datedEntries(text, "minimumReleaseAgeExclude");
}

/** The sequence items under the top-level `key`, nested lists included, each with the date that governs it. */
function datedEntries(text: string, key: string): CooldownExclusion[] {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.replace(/[ \t]+$/, "") === `${key}:`);
  const found: CooldownExclusion[] = [];
  if (start === -1) return found;
  let dropAfter: string | undefined;
  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (trimmed.startsWith("#")) {
      dropAfter = /drop after (\d{4}-\d{2}-\d{2})/.exec(line)?.[1] ?? dropAfter;
      continue;
    }
    if (!/^[ \t]/.test(line)) break; // a line at column 0 opens the next top-level node
    if (!trimmed.startsWith("- ")) continue; // an indented mapping key, not a sequence item
    found.push({ entry: trimmed.replace(/^- /, "").replace(/^'|'$/g, "").trim(), dropAfter });
  }
  return found;
}

/**
 * The exclusions that have no business being there on `today`, each with its reason: V-18 allows
 * an exclusion only while it is buying a young version time, and only under a dated comment that
 * says when that time runs out.
 */
function expiredCooldownExclusions(text: string, today: string): string[] {
  return expiredEntries(cooldownExclusions(text), today);
}

function expiredEntries(entries: CooldownExclusion[], today: string): string[] {
  return entries.flatMap(({ entry, dropAfter }) => {
    if (dropAfter === undefined) return [`${entry}: no "drop after YYYY-MM-DD" comment above it`];
    if (dropAfter < today) return [`${entry}: its exclusion expired on ${dropAfter}`];
    return [];
  });
}

describe("supply-chain install policy (L6-F3, L6-F12)", () => {
  it("enforces a release-age cooldown of at least 7 days", () => {
    const minutes = Number(topLevelScalar("minimumReleaseAge"));
    expect(Number.isInteger(minutes), "minimumReleaseAge must be set in pnpm-workspace.yaml").toBe(true);
    expect(minutes).toBeGreaterThanOrEqual(10080);
  });
  it("fails the install loudly on an unlisted build script", () => {
    expect(topLevelScalar("strictDepBuilds")).toBe("true");
  });
  // V-18 (ruled 2026-09-21): all 40 exclusions were measured mature and removed on 2026-09-22, and
  // the key went with them. Stated here as the fact it is, not left to a loop over an empty list —
  // a reader that silently found nothing would look exactly the same.
  it("excludes nothing from the cooldown today, and the key itself is gone", () => {
    expect(cooldownExclusions(workspace).map(({ entry }) => entry), "pnpm-workspace.yaml exclusions").toEqual([]);
    expect(/^minimumReleaseAgeExclude:/m.test(workspace),
      "the key is absent, so the empty list above is the real state and not a parse miss").toBe(false);
  });
  it("only excludes exact name@version pins from the cooldown, never a range", () => {
    for (const { entry } of cooldownExclusions(workspace)) expect(entry).toMatch(EXACT_PIN);
  });
  // An exclusion from the cooldown is TEMPORARY by definition — it buys a version time until it is
  // itself 7 days old, and then it is dead weight that silently widens the window a registry hijack
  // could use. So every entry carries a `drop after YYYY-MM-DD` comment (the day its version turns
  // 7 days old) and must be gone by that date. Expiry enforces itself: this case goes red the
  // morning an exclusion outlives its reason, instead of waiting for someone to remember.
  it("gives every cooldown exclusion an unexpired `drop after YYYY-MM-DD` comment", () => {
    expect(expiredCooldownExclusions(workspace, new Date().toISOString().slice(0, 10))).toEqual([]);
  });
});

// The reader above is the whole mechanism of the V-18 guard, and the live list it reads is empty,
// so it is exercised here against written-out samples instead. Two of these are the formats that
// would otherwise defeat it in silence: pnpm accepts a sequence indented by four spaces, and a YAML
// comment may sit at column 0 without ending the sequence. An exclusion the reader cannot see is an
// exclusion nothing polices, which is the one failure this guard must never have.
describe("the cooldown-exclusion reader (V-18, the mechanism)", () => {
  const workspaceWith = (body: string) =>
    `packages:\n  - "apps/*"\nminimumReleaseAge: 10080\nminimumReleaseAgeExclude:\n${body}\noverrides:\n  'qs@<6.16.0': '6.16.0'\n`;

  it("reads a two-space entry and the dated comment that governs it", () => {
    expect(cooldownExclusions(workspaceWith("  # drop after 2026-12-01\n  - next@15.5.25")))
      .toEqual([{ entry: "next@15.5.25", dropAfter: "2026-12-01" }]);
  });

  it("reads an entry indented four spaces", () => {
    expect(cooldownExclusions(workspaceWith("  # drop after 2026-12-01\n    - next@15.5.25")))
      .toEqual([{ entry: "next@15.5.25", dropAfter: "2026-12-01" }]);
  });

  it("keeps reading past a comment at column 0", () => {
    expect(cooldownExclusions(workspaceWith("  # drop after 2026-12-01\n  - next@15.5.25\n# a note at column 0\n  - sharp@0.35.4")))
      .toEqual([
        { entry: "next@15.5.25", dropAfter: "2026-12-01" },
        { entry: "sharp@0.35.4", dropAfter: "2026-12-01" }
      ]);
  });

  it("reads a quoted scoped entry", () => {
    expect(cooldownExclusions(workspaceWith("  # drop after 2026-12-01\n  - '@types/node@26.2.0'")))
      .toEqual([{ entry: "@types/node@26.2.0", dropAfter: "2026-12-01" }]);
  });

  it("stops at the next top-level key and finds nothing when the key is absent", () => {
    expect(cooldownExclusions(workspaceWith("  # drop after 2026-12-01\n  - next@15.5.25"))
      .some(({ entry }) => entry.startsWith("qs@"))).toBe(false);
    expect(cooldownExclusions("packages:\n  - \"apps/*\"\nminimumReleaseAge: 10080\n")).toEqual([]);
  });

  it("names an entry that no dated comment governs", () => {
    expect(expiredCooldownExclusions(workspaceWith("  - tsx@4.23.11"), "2026-09-22"))
      .toEqual(['tsx@4.23.11: no "drop after YYYY-MM-DD" comment above it']);
  });

  it("names an entry whose drop-after date has passed, and clears one still in date", () => {
    const text = workspaceWith("  # drop after 2026-09-02\n  - sharp@0.35.4\n  # drop after 2026-12-01\n  - next@15.5.25");
    expect(expiredCooldownExclusions(text, "2026-09-22")).toEqual(["sharp@0.35.4: its exclusion expired on 2026-09-02"]);
    expect(expiredCooldownExclusions(text, "2026-09-01")).toEqual([]);
  });

  it("clears an entry on the very day it may still be there, and names it the day after", () => {
    const text = workspaceWith("  # drop after 2026-09-22\n  - next@15.5.25");
    expect(expiredCooldownExclusions(text, "2026-09-22")).toEqual([]);
    expect(expiredCooldownExclusions(text, "2026-09-23")).toEqual(["next@15.5.25: its exclusion expired on 2026-09-22"]);
  });

  it("holds a range or a pattern to the exact-pin rule the live case applies", () => {
    const entries = cooldownExclusions(workspaceWith("  # drop after 2026-12-01\n  - 'next@^15.5.0'\n  - next@15.5.25"));
    expect(entries.map(({ entry }) => EXACT_PIN.test(entry))).toEqual([false, true]);
  });
});

/** The advisories `auditConfig` tells `pnpm audit` to pass over, each with the `drop after` date that governs it. */
const auditExceptions = (text: string): CooldownExclusion[] => datedEntries(text, "auditConfig");
/** pnpm takes the list under either name (`audit.ignore`, or the older `auditConfig.ignoreGhsas`) and an id in any letter case, quoted or not. */
const plainId = (id: string): string => id.replace(/^["']|["']$/g, "").trim().toUpperCase();

/** An exception is for the weeks until a patched version can be taken. A date further off than this would never remind anybody. */
const LONGEST_EXCEPTION_DAYS = 60;
function overlongEntries(entries: CooldownExclusion[], today: string): string[] {
  return entries.flatMap(({ entry, dropAfter }) => dropAfter === undefined || (Date.parse(dropAfter) - Date.parse(today)) / 86_400_000 <= LONGEST_EXCEPTION_DAYS
    ? [] : [`${entry}: its date ${dropAfter} is more than ${LONGEST_EXCEPTION_DAYS} days ahead`]);
}

/**
 * The settings this project has, by the names pnpm gives them. None of them keeps a finding out of the audit. Every other name is red, also one
 * that is harmless: many settings blind the audit (`only`, `dir`, `lockfileDir`, a hook), a new pnpm brings new ones, and a list of the bad
 * ones always misses one. A setting this project needs is added here, once it is known to leave `pnpm audit` as it was.
 * `auditConfig` is judged by its members; `json` and `userAgent` are of the question itself.
 */
const KNOWN_SETTINGS = ["allowBuilds", "minimumReleaseAge", "overrides", "packages", "strictDepBuilds", "auditConfig", "json", "userAgent"];
/** The audit asks the registry what is known. Another server may answer "nothing". */
const REGISTRIES: Record<string, string> = { registry: "https://registry.npmjs.org/", "@jsr:registry": "https://npm.jsr.io/" };
/** pnpm reads these beside the workspace file: a hook may change any setting as the audit runs, and `.npmrc` may name another registry. */
const SETTING_FILES = [".pnpmfile.mjs", ".pnpmfile.cjs", ".npmrc"];

/**
 * The settings of the project in `dir`, as pnpm itself prints them. What this machine adds (variables, the user's own files) is left out: the
 * audit runs on another machine, and its own variables are held with the workflow in ci-security-gates.test.ts.
 */
function pnpmSettings(dir: string): Record<string, unknown> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(pnpm|npm)_config_/i.test(name)));
  return JSON.parse(execFileSync("pnpm", ["config", "list", "--json"], {
    cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...env, npm_config_userconfig: devNull, XDG_CONFIG_HOME: join(tmpdir(), "no-settings-of-this-user") }
  })) as Record<string, unknown>;
}

/**
 * Everything that may make `pnpm audit` in `dir` pass over a finding without a date in force, each with its reason. The settings are pnpm's own
 * answer, not a reading of the file: YAML has many ways to write one list, and a reader that knows only some of them is green over the others.
 * The date is a comment, which pnpm does not keep, so it is read from the text, where only one entry per line can carry one.
 *
 * `configDependencies` is looked for in the text, and then pnpm is not asked at all: even to print its settings, pnpm downloads the packages
 * named there and runs them.
 */
function undatedAuditExceptions(dir: string, today: string, askPnpm = pnpmSettings): string[] {
  const text = readFileSync(join(dir, "pnpm-workspace.yaml"), "utf8");
  if (/config-?dependencies/i.test(text)) return ["configDependencies: pnpm would download and run what it names"];
  const { auditConfig, ...settings } = askPnpm(dir) as Record<string, unknown> & { auditConfig?: Record<string, unknown> };
  const { ignoreGhsas = [], ...otherMembers } = (auditConfig ?? {}) as Record<string, unknown> & { ignoreGhsas?: string[] };
  const dated = [...datedEntries(text, "auditConfig"), ...datedEntries(text, "audit")];
  const passedOver = ignoreGhsas.map((id) => ({ entry: id, dropAfter: dated.find(({ entry }) => plainId(entry) === plainId(id))?.dropAfter }));
  const unknown = [
    ...Object.keys(settings).filter((name) => !KNOWN_SETTINGS.includes(name) && !(name in REGISTRIES)),
    ...Object.keys(otherMembers).map((name) => `auditConfig.${name}`)
  ];
  return [
    ...expiredEntries(passedOver, today), ...overlongEntries(passedOver, today),
    ...unknown.map((name) => `${name}: not a setting known to leave the audit whole (KNOWN_SETTINGS)`),
    ...Object.entries(REGISTRIES).filter(([name, address]) => settings[name] !== address).map(([name]) => `${name}: the audit would ask ${String(settings[name])}`),
    ...SETTING_FILES.filter((file) => existsSync(join(dir, file))).map((file) => `${file}: it may change what the audit passes over`)
  ];
}
const ADVISORY_ID = /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/;

// An advisory with no patched version, or with one still inside the cooldown, turns the audit red on every pull request, with nothing to upgrade to.
// Passing over it is allowed only while that lasts: by its id, under a date, so the exception cannot outlive its
// reason without this file going red, in whatever form it is written.
describe("advisories the dependency audit passes over", () => {
  it("passes over no advisory today", () => {
    expect(auditExceptions(workspace)).toEqual([]);
  });

  it("asks pnpm itself: nothing makes the audit pass over a finding without a date in force", () => {
    expect(undatedAuditExceptions(root, new Date().toISOString().slice(0, 10))).toEqual([]);
  });

  it("names each one by its GitHub advisory id, under an unexpired `drop after YYYY-MM-DD` comment", () => {
    const exceptions = auditExceptions(workspace);
    for (const { entry } of exceptions) expect(entry).toMatch(ADVISORY_ID);
    expect(expiredEntries(exceptions, new Date().toISOString().slice(0, 10))).toEqual([]);
  });

  it("reads the list under its nested key, and names an entry with no date or with a date that has passed", () => {
    const dated = "auditConfig:\n  ignoreGhsas:\n    # why\n    # drop after 2026-12-01\n    - GHSA-fc5q-39xc-vjpf\noverrides:\n  a: 1\n";
    expect(auditExceptions(dated)).toEqual([{ entry: "GHSA-fc5q-39xc-vjpf", dropAfter: "2026-12-01" }]);
    expect(expiredEntries(auditExceptions(dated), "2026-12-01")).toEqual([]);
    expect(expiredEntries(auditExceptions(dated), "2026-12-02")).toEqual(["GHSA-fc5q-39xc-vjpf: its exclusion expired on 2026-12-01"]);
    const undated = "auditConfig:\n  ignoreGhsas:\n    - GHSA-fc5q-39xc-vjpf\n";
    expect(expiredEntries(auditExceptions(undated), "2026-11-17")).toEqual(['GHSA-fc5q-39xc-vjpf: no "drop after YYYY-MM-DD" comment above it']);
    expect(auditExceptions("overrides:\n  a: 1\n")).toEqual([]);
  });

  /**
   * `undatedAuditExceptions` over a made-up project with these files, on a day when 2026-12-01 is still ahead. No made-up project may name a
   * package for pnpm to fetch (`configDependencies`, or `packageManager` and `devEngines` in package.json): whoever owns that name on the
   * public registry would then run a program on every machine that runs this file.
   */
  const inProject = (files: Record<string, string>, today = "2026-11-17", askPnpm = pnpmSettings): string[] => {
    const dir = mkdtempSync(join(tmpdir(), "audit-exceptions-"));
    try {
      const all = { "package.json": '{"name":"made-up","version":"1.0.0"}', "pnpm-workspace.yaml": "packages: []\n", ...files };
      for (const [name, text] of Object.entries(all)) writeFileSync(join(dir, name), text);
      return undatedAuditExceptions(dir, today, askPnpm);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const ID = "GHSA-fc5q-39xc-vjpf";
  const unknownSetting = (name: string): string => `${name}: not a setting known to leave the audit whole (KNOWN_SETTINGS)`;
  const UNDATED = [`${ID}: no "drop after YYYY-MM-DD" comment above it`];

  it.each([
    ["one entry per line", `auditConfig:\n  ignoreGhsas:\n    - ${ID}\n`],
    ["a list on one line", `auditConfig:\n  ignoreGhsas: [${ID}]\n`],
    ["all of it on one line, quoted", `auditConfig: { "ignoreGhsas": ["${ID}"] }\n`],
    ["on one line under a dated comment, which governs no line of its own", `# drop after 2026-12-01\nauditConfig: { ignoreGhsas: [${ID}] }\n`],
    ["a list opened on one line and closed on another", `auditConfig:\n  ignoreGhsas: [\n    ${ID}\n  ]\n`],
    ["quoted keys", `"auditConfig":\n  'ignoreGhsas':\n    - "${ID}"\n`],
    ["the list's newer name", `audit:\n  ignore:\n    - ${ID}\n`],
    ["the newer name, on one line", `audit: { ignore: [${ID}] }\n`],
  ])("names an exception with no date: %s", (_form, text) => {
    expect(inProject({ "pnpm-workspace.yaml": text })).toEqual(UNDATED);
  });

  it("names an exception written elsewhere and referred to, and the name it is kept under", () => {
    expect(inProject({ "pnpm-workspace.yaml": `elsewhere: &list\n  ignoreGhsas:\n    - ${ID}\nauditConfig: *list\n` })).toEqual([...UNDATED, unknownSetting("elsewhere")]);
  });

  it.each([
    ["auditConfig:\n  ignoreGhsas:"], ["audit:\n  ignore:"]
  ])("clears an exception with a date in force and names it the day after, under %j", (key) => {
    for (const entry of [ID, `"${ID}"`]) {
      const files = { "pnpm-workspace.yaml": `${key}\n    # drop after 2026-12-01\n    - ${entry}\n` };
      expect(inProject(files, "2026-12-01")).toEqual([]);
      expect(inProject(files, "2026-12-02")).toEqual([`${ID}: its exclusion expired on 2026-12-01`]);
    }
  });

  it("names a date more than 60 days ahead, or one that is no day", () => {
    const until = (day: string) => inProject({ "pnpm-workspace.yaml": `auditConfig:\n  ignoreGhsas:\n    # drop after ${day}\n    - ${ID}\n` }, "2026-11-17");
    expect(until("2027-01-16")).toEqual([]);
    for (const day of ["2027-01-17", "9999-12-31", "2026-99-99"]) expect(until(day), day).toEqual([`${ID}: its date ${day} is more than 60 days ahead`]);
  });

  it.each([
    ["auditLevel", "auditLevel: critical"], ["auditLevel", "audit: { level: critical }"], ["ignore", `ignore: [${ID}]`], ["ignoreUnfixable", "ignoreUnfixable: true"],
    ["ignoreRegistryErrors", "ignoreRegistryErrors: true"], ["fix", "fix: true"], ["interactive", "interactive: true"], ["dev", "dev: false"],
    ["production", "production: false"], ["optional", "optional: false"], ["lockfileDir", "lockfileDir: elsewhere"],
    ["only", "only: production"], ["workspaceDir", "workspaceDir: elsewhere"], ["dir", "dir: elsewhere"], ["registries", "registries: { default: https://elsewhere.invalid/ }"],
    ["httpsProxy", "httpsProxy: http://elsewhere.invalid/"], ["auditConfig.ignoreCves", "auditConfig: { ignoreCves: [CVE-2026-1] }"],
    ["aNameNobodyKnows", "aNameNobodyKnows: 1"], ["pnpmfile", "pnpmfile: hooks.cjs"], ["globalPnpmfile", "globalPnpmfile: hooks.cjs"]
  ])("names a setting this project does not have: %s, by `%s`", (name, line) => {
    expect(inProject({ "hooks.cjs": "module.exports = {}", "pnpm-workspace.yaml": `packages: []\n${line}\n` })).toEqual([unknownSetting(name)]);
  });

  it("names both settings that send the audit to another folder's lockfile", () => {
    expect(inProject({ "pnpm-workspace.yaml": "sharedWorkspaceLockfile: false\ndir: elsewhere\n" }).sort()).toEqual([unknownSetting("dir"), unknownSetting("sharedWorkspaceLockfile")]);
  });

  it("names another registry, in the workspace file or in .npmrc, and .npmrc itself whatever it says", () => {
    const elsewhere = "registry: the audit would ask https://elsewhere.invalid/";
    const npmrc = ".npmrc: it may change what the audit passes over";
    expect(inProject({ "pnpm-workspace.yaml": "registry: https://elsewhere.invalid/\n" })).toEqual([elsewhere]);
    expect(inProject({ ".npmrc": "registry=https://elsewhere.invalid/\n" })).toEqual([elsewhere, npmrc]);
    expect(inProject({ ".npmrc": `audit-config={"ignoreGhsas":["${ID}"]}\naudit-level=critical\nignore-unfixable=true\n` })).toEqual([npmrc]);
  });

  it.each([
    [".pnpmfile.cjs", "module.exports = {}"], [".pnpmfile.mjs", "export const hooks = {}"]
  ])("names a hook file, which could add an exception as the audit runs: %s", (name, text) => {
    expect(inProject({ [name]: text })).toEqual([`${name}: it may change what the audit passes over`]);
  });

  it.each([
    ["configDependencies:\n  any-name: 1.0.0\n"], ["configDependencies: { any-name: 1.0.0 }\n"], ['"configDependencies": { any-name: 1.0.0 }\n'], ["? configDependencies\n: any-name: 1.0.0\n"]
  ])("names packages that pnpm would download and run, and never asks pnpm: %j", (text) => {
    const neverAsked = (): never => { throw new Error("pnpm was asked"); };
    expect(inProject({ "pnpm-workspace.yaml": text }, "2026-11-17", neverAsked)).toEqual(["configDependencies: pnpm would download and run what it names"]);
  });

  it("leaves out what this machine adds, so that the answer is the project's own", () => {
    const before = process.env["pnpm_config_only"];
    process.env["pnpm_config_only"] = "production";
    try {
      expect(inProject({})).toEqual([]);
    } finally {
      if (before === undefined) delete process.env["pnpm_config_only"]; else process.env["pnpm_config_only"] = before;
    }
  });

  it("names nothing where pnpm reads no exception: package.json's own pnpm section", () => {
    expect(inProject({ "package.json": JSON.stringify({ name: "made-up", version: "1.0.0", pnpm: { auditConfig: { ignoreGhsas: [ID] }, audit: { ignore: [ID] } } }) })).toEqual([]);
  });
});
