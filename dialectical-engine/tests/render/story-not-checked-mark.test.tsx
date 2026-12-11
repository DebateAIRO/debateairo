// A story served not checked (its checker could never be asked) is marked so wherever a person reads it: the owner's debate page and
// the public page say "A second AI could not check this summary." in place of the reservation line, and the debate's PDF never claims a
// second AI checked it. Everything is made up.
import { beforeAll, describe, expect, it } from "vitest";
import { STORY_NOT_CHECKED_RESERVATION } from "@debateai/contract";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import { t } from "../../apps/ui/lib/i18n/translate.js";
import { loadReportCatalogs, type ReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { buildReportModel } from "../../apps/ui/lib/report/reportModel.js";
import { STORY_FIXTURE_ANSWER, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";
import { toStoryView } from "../../apps/ui/lib/v3/storyView.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { toPublicStoryShort } from "../../packages/story/src/public.js";
import { PublicStoryShortSchema } from "../../packages/contract/src/index.js";

let ENGLISH: ReportCatalogs;
const GENERATED = new Date("2026-12-11T10:00:00.000Z");

beforeAll(async () => {
  ENGLISH = await loadReportCatalogs({ questionTag: "en", interfaceLocale: "en", load: loadNamespace });
});

const notChecked = () => ({ ...storyFixture("READY_WITH_RESERVATION"), reservation: STORY_NOT_CHECKED_RESERVATION });

describe("the debate's PDF", () => {
  it("prints the intro without the claim, and no reservation line, for a story served not checked", () => {
    const model = buildReportModel(STORY_FIXTURE_ANSWER, notChecked(), GENERATED, ENGLISH, null);
    expect(model.storyIntro).toBe(t(ENGLISH.publicCatalog, "public.report.storyIntroNotChecked"));
    expect(model.storyIntro).toBe("Written by AI models from the debate's own arguments. A second AI could not check this summary. A number such as [P3] points to that point in the list at the end of this report.");
    expect(model.storyIntro).not.toContain("and checked by a second AI model");
    expect(model.reservation).toBeNull();
  });

  it("keeps today's intro and the gentle line for a story a checker objected to, and today's intro for a checked one", () => {
    const reserved = buildReportModel(STORY_FIXTURE_ANSWER, storyFixture("READY_WITH_RESERVATION"), GENERATED, ENGLISH, null);
    expect(reserved.storyIntro).toBe(t(ENGLISH.publicCatalog, "public.report.storyIntro"));
    expect(reserved.reservation).toBe(t(ENGLISH.publicCatalog, "public.story.reservation"));
    const ready = buildReportModel(STORY_FIXTURE_ANSWER, storyFixture("READY"), GENERATED, ENGLISH, null);
    expect(ready.storyIntro).toBe(t(ENGLISH.publicCatalog, "public.report.storyIntro"));
    expect(ready.reservation).toBeNull();
  });
});

describe("the owner's pages read the mark from the stored reservation code", () => {
  it("the map and the story view are marked for a story served not checked, and only for it", () => {
    const marked = buildV4Map({ runId: "11111111-1111-4111-8111-111111111111", answer: STORY_FIXTURE_ANSWER, story: notChecked() });
    expect(marked).toMatchObject({ reservation: true, notChecked: true });
    const reserved = buildV4Map({ runId: "11111111-1111-4111-8111-111111111111", answer: STORY_FIXTURE_ANSWER, story: storyFixture("READY_WITH_RESERVATION") });
    expect(reserved.reservation).toBe(true);
    expect(reserved).not.toHaveProperty("notChecked");
    expect(toStoryView(STORY_FIXTURE_ANSWER, notChecked(), "11111111-1111-4111-8111-111111111111", "en")).toMatchObject({ reservation: true, notChecked: true });
  });
});

describe("the public snapshot", () => {
  it("keeps the shape the way-back release reads: a story served not checked crosses as any reservation, never with its code", () => {
    const fixture = notChecked();
    const short = toPublicStoryShort({ outcome: "READY_WITH_RESERVATION", body: fixture.story, reservation: STORY_NOT_CHECKED_RESERVATION } as never)!;
    expect(short).toMatchObject({ double_checked: false });
    expect(short).not.toHaveProperty("not_checked");
    expect(JSON.stringify(short)).not.toContain(STORY_NOT_CHECKED_RESERVATION);
    expect(PublicStoryShortSchema.safeParse(short).success).toBe(true);
  });
});
