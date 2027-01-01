// tests/unit/pickup-look.test.ts
// WHO IS PRESENT AT A PICKUP, AND WHAT FOLLOWS WHEN TOO FEW ARE (apps/runner/src/pickup-look.ts), and the question the runner asks at the
// moments when a debate may lack companies (apps/runner/src/companies-away.ts): each AI is asked once, in the panel's order; the rules read
// the debate's record no more often than they need; the question comes before anything is written down, and going on costs no turn.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DiscoveredPanelMember } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { COMPANIES_AWAY_MOMENTS, companiesAwayOfDebate, type CompaniesAwayMoment } from "../../apps/runner/src/companies-away.js";
import { askedAtPickupOf, lookAtPanel, tooFewCompaniesAtPickup, type CompaniesAtPickup } from "../../apps/runner/src/pickup-look.js";
import { withoutComments } from "../support/source-text.js";

const member = (ref: string, maker: string): DiscoveredPanelMember =>
  Object.freeze({ provider_ref: ref, maker, model_id: `${ref}-model`, probe_evidence_ref: `probe:${ref}`, probed_at: "2026-01-01T00:00:00.000Z" }) as DiscoveredPanelMember;
const A = member("a", "Company A");
const A2 = member("a2", "Company A");
const B = member("b", "Company B");
const C = member("c", "Company C");

function look(input: Readonly<{ panel: readonly DiscoveredPanelMember[]; gone?: readonly string[]; answers?: Readonly<Record<string, "AWAY" | "THROWS" | "OTHER_MODEL">>;
  probe?: false; checks?: Parameters<typeof lookAtPanel>[0]["settings"]["pickupChecks"]; stays?: () => Promise<boolean> }>) {
  const told: string[] = [];
  const stays = input.stays ?? (async () => true);
  return { told, seen: () => lookAtPanel({ panel: input.panel, hasGateway: (ref) => input.gone?.includes(ref) !== true, stays, askedAtPickup: askedAtPickupOf(stays),
    probes: { record: async (row) => { told.push(`record ${row.providerRef} ${row.state} ${row.failureCode ?? "-"}`); } },
    settings: { ...(input.checks === undefined ? {} : { pickupChecks: input.checks }), ...(input.probe === false ? {} : { claimTimeProbe: async (asked) => {
      told.push(`ask ${asked.provider_ref}`);
      const how = input.answers?.[asked.provider_ref];
      if (how === "THROWS") throw new Error("no answer");
      return how === "AWAY" ? { state: "ABSENT", modelId: null, failureCode: "AWAY" }
        : { state: "HEALTHY", modelId: how === "OTHER_MODEL" ? "another-model" : asked.model_id, failureCode: null };
    } }) } }) };
}
const refs = (members: readonly DiscoveredPanelMember[]) => members.map((one) => one.provider_ref);

describe("the look at the panel", () => {
  it("asks each AI once, in the panel's order, and records each answer before the next is asked", async () => {
    const { seen, told } = look({ panel: [A, B, C], answers: { b: "AWAY" } });
    const { present, absent } = await seen();
    expect(refs(present)).toEqual(["a", "c"]);
    expect(absent).toEqual([{ member: B, failureCode: "AWAY" }]);
    expect(told).toEqual(["ask a", "record a HEALTHY -", "ask b", "record b ABSENT AWAY", "ask c", "record c HEALTHY -"]);
  });

  it("an AI this release has no address for is out without being asked; another model at its address, or no answer at all, is out too", async () => {
    const { seen, told } = look({ panel: [A, B, C], gone: ["a"], answers: { b: "OTHER_MODEL", c: "THROWS" } });
    const { present, absent } = await seen();
    expect(refs(present)).toEqual([]);
    expect(absent.map(({ failureCode }) => failureCode)).toEqual(["CLAIM_GATEWAY_UNRESOLVED", "CLAIM_MODEL_IDENTITY_CHANGED", "CLAIM_PROVIDER_PROBE_FAILED"]);
    expect(told.filter((line) => line.startsWith("ask"))).toEqual(["ask b", "ask c"]);
  });

  it("the panel's checks stand in for the single questions: nobody is asked twice, and an AI that was not asked leaves no record", async () => {
    const asked: string[][] = [];
    const { seen, told } = look({ panel: [A, B, C], gone: ["c"], checks: { panel: async (wanted) => {
      asked.push([...wanted]);
      return new Map([["a", { state: "HEALTHY", modelId: "a-model", failureCode: null }], ["b", { state: "ABSENT", modelId: null, failureCode: "NOT_SENT", notAsked: true }]]);
    } } });
    expect(refs((await seen()).present)).toEqual(["a"]);
    expect(asked).toEqual([["a", "b"]]);
    expect(told).toEqual(["record a HEALTHY -", "record c ABSENT CLAIM_GATEWAY_UNRESOLVED"]);
  });

  it("without a check everybody with an address is there, and nothing is recorded", async () => {
    const { seen, told } = look({ panel: [A, B], probe: false });
    expect(refs((await seen()).present)).toEqual(["a", "b"]);
    expect(told).toEqual([]);
  });

  it("a debate that is deleted while its AIs are asked ends the look: the next one is not asked", async () => {
    const world: ReturnType<typeof look> = look({ panel: [A, B], stays: async () => world.told.length === 0 });
    await expect(world.seen()).rejects.toMatchObject({ code: "PRIVATE_CONTENT_ERASED" });
    expect(world.told).toEqual(["ask a"]);
  });
});

function pickup(over: Partial<Omit<CompaniesAtPickup, "companiesAway">> & Readonly<{ asked?: boolean; line?: boolean; wait?: CompaniesAwayMoment }>) {
  const told: string[] = [];
  const { asked, line, wait, ...rest } = over;
  const outcome = tooFewCompaniesAtPickup({ panel: [A, B, C], present: [A], absent: [{ member: B, failureCode: "AWAY" }, { member: C, failureCode: "AWAY" }],
    assignedSeats: null, oneCompany: false, anyAiAsked: async () => { told.push("read the record"); return asked === true; },
    recordNobodyThere: async () => { told.push("record failed"); },
    ...(line === undefined ? {} : { returnToLine: async () => { told.push("back in line"); return line; } }),
    companiesAway: { ensureEnough: (moment) => {
      told.push(moment);
      return moment === wait ? Promise.reject(new TypedDomainError("RUN_WAITS", "x")) : null;
    } }, ...rest });
  return { told, outcome };
}
const RETIRED = "PROVIDER_PROBE_NOT_ON_REGISTER";
const ended = async (over: Parameters<typeof pickup>[0]) => {
  const { told, outcome } = pickup(over);
  return [await outcome!.then(() => null, (error: TypedDomainError) => error.code), told] as const;
};

describe("too few companies at a pickup", () => {
  it("enough companies: the pickup goes on at once, with nothing read and nothing to wait for", () => {
    for (const over of [{ present: [A, B] }, { oneCompany: true, panel: [A, A2] }, { panel: [A, A2], absent: [{ member: A2, failureCode: "AWAY" }] },
      { assignedSeats: 1 }, { assignedSeats: 3, present: [A, B] }]) {
      const { told, outcome } = pickup(over);
      expect(outcome).toBeNull();
      expect(told).toEqual([]);
    }
  });

  it("one company left: the first pickup and a later one end apart, each asked about before it ends", async () => {
    expect(await ended({})).toEqual(["ONE_COMPANY_AT_PICKUP", ["read the record", "FIRST_PICKUP"]]);
    expect(await ended({ asked: true })).toEqual(["ONE_COMPANY_LEFT_LATER", ["read the record", "LATER_PICKUP"]]);
    expect(await ended({ present: [A, A2], assignedSeats: null })).toEqual(["ONE_COMPANY_AT_PICKUP", ["read the record", "FIRST_PICKUP"]]);
    expect(await ended({ assignedSeats: 3 })).toEqual(["ONE_COMPANY_AT_PICKUP", ["read the record", "FIRST_PICKUP"]]);
  });

  it("back in line comes first, only for a debate no AI was asked for, and only when enough companies may come back", async () => {
    expect(await ended({ line: true })).toEqual(["RUN_BACK_IN_LINE", ["read the record", "back in line"]]);
    expect(await ended({ line: false })).toEqual(["ONE_COMPANY_AT_PICKUP", ["read the record", "back in line", "read the record", "FIRST_PICKUP"]]);
    expect(await ended({ line: true, asked: true })).toEqual(["ONE_COMPANY_LEFT_LATER", ["read the record", "read the record", "LATER_PICKUP"]]);
    expect(await ended({ line: true, panel: [A, B], absent: [{ member: B, failureCode: "CLAIM_MODEL_IDENTITY_CHANGED" }] }))
      .toEqual(["ONE_COMPANY_AT_PICKUP", ["read the record", "FIRST_PICKUP"]]);
  });

  it("companies gone for good: ended for good, but for a first pickup with one company left", async () => {
    const absent = [{ member: B, failureCode: RETIRED }, { member: C, failureCode: RETIRED }];
    expect(await ended({ absent, asked: true })).toEqual(["COMPANY_NO_LONGER_ASKED", ["read the record", "LATER_PICKUP"]]);
    expect(await ended({ absent })).toEqual(["ONE_COMPANY_AT_PICKUP", ["read the record", "read the record", "FIRST_PICKUP"]]);
    expect(await ended({ present: [], absent })).toEqual(["COMPANY_NO_LONGER_ASKED", ["PICKUP_NOBODY"]]);
  });

  it("nobody there: recorded as failed, also in a one-company debate", async () => {
    expect(await ended({ present: [] })).toEqual(["RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM", ["PICKUP_NOBODY", "record failed"]]);
    expect(await ended({ present: [], oneCompany: true })).toEqual(["RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM", ["PICKUP_NOBODY", "record failed"]]);
  });

  it("a copy that has to wait ends by that stop, before anything is written down", async () => {
    expect(await ended({ present: [], wait: "PICKUP_NOBODY" })).toEqual(["RUN_WAITS", ["PICKUP_NOBODY"]]);
    expect(await ended({ wait: "FIRST_PICKUP" })).toEqual(["RUN_WAITS", ["read the record", "FIRST_PICKUP"]]);
    expect(await ended({ asked: true, wait: "LATER_PICKUP" })).toEqual(["RUN_WAITS", ["read the record", "LATER_PICKUP"]]);
  });
});

describe("the question itself", () => {
  const read = (file: string): string => withoutComments(readFileSync(join(process.cwd(), "apps/runner/src", file), "utf8"));
  const FILES = ["index.ts", "path-outcomes.ts", "end-game.ts", "pickup-look.ts"];

  it("answers 'go on' at every moment, with nothing to wait for", () => {
    const away = companiesAwayOfDebate();
    for (const moment of COMPANIES_AWAY_MOMENTS) expect(away.ensureEnough(moment), moment).toBeNull();
  });

  it("is asked at each moment, and waited for only when there is something to wait for", () => {
    const asked = FILES.flatMap((file) => [...read(file).matchAll(/(?:ensureEnough|enough)\((?:companiesLeft === 0 \? "([A-Z_]+)" : )?"([A-Z_]+)"\)/gu)]
      .flatMap((match) => [match[1], match[2]]).filter((moment) => moment !== undefined).map((moment) => `${file} ${moment!}`)).sort();
    expect(asked).toEqual([
      "end-game.ts RESULT", "index.ts ARGUING", "index.ts ARGUING", "index.ts MAIN_ANSWER", "index.ts OPENING", "index.ts OPENING", "index.ts OPENING",
      "index.ts PATH_ANSWER", "index.ts RESULT", "path-outcomes.ts PATH_ANSWER", "pickup-look.ts FIRST_PICKUP", "pickup-look.ts LATER_PICKUP",
      "pickup-look.ts LATER_PICKUP", "pickup-look.ts PICKUP_NOBODY", "pickup-look.ts PICKUP_NOBODY"
    ]);
    expect(new Set(asked.map((line) => line.split(" ")[1]))).toEqual(new Set(COMPANIES_AWAY_MOMENTS));
    // An `await` of nothing still gives the debate's other paths a turn, so none stands without its check.
    for (const file of FILES) {
      const source = read(file);
      const questions = [...source.matchAll(/const (\w+) = [^;\n]*ensureEnough\([^;]*;\s*if \((\w+) !== null\) await (\w+);/gu)];
      expect(questions.every((match) => match[1] === match[2] && match[2] === match[3]), file).toBe(true);
      expect(questions, file).toHaveLength((source.match(/ensureEnough\(/gu) ?? []).length);
    }
  });

  it("at a pickup the run asks who is there before it lays anything over the debate's AIs, and waits only when too few are", () => {
    const runner = read("index.ts");
    const at = (text: string): number => {
      expect(runner.split(text), text).toHaveLength(2);
      return runner.indexOf(text);
    };
    const order = ["const panelLook = await lookAtPanel(", "const ownChecks = ", "const configuredByProviderRef = new Map(", "const sitOut: RunSitOutBook | null = ",
      "returning = settings.returningCompanies?.pickup(", "const tooFewCompanies = tooFewCompaniesAtPickup(", "if (tooFewCompanies !== null) await tooFewCompanies;"].map(at);
    expect(order).toEqual([...order].sort((left, right) => left - right));
  });
});
