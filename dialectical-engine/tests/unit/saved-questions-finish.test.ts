/**
 * What the AIs give goes into the copy the account keeps of that question (SavedQuestionService.finish):
 * the right person's, the right reading's, the reading's half only; never a new copy. Every question and path is made up.
 */
import { describe, expect, it } from "vitest";
import type { AskClarifyResponse, SavedQuestionDoc } from "@debateai/contract";
import { MemorySavedQuestionKeyStore, generateDek } from "../../packages/crypto/src/index.js";
import { INTERRUPTED_READING, createSavedQuestionService, type SavedQuestionBinding, type SavedQuestionFinished } from "../../apps/api/src/saved-questions/service.js";
import { newStartTryRef, signStartMenu } from "../../apps/api/src/start-step/signing.js";
import {
  FakeSavedQuestionStore, MemoryUserDekStore, SAVED_ACTIVE, SAVED_OTHER_Q, SAVED_Q, newSavedPerson, newStartStepKey, savedDocOf, savedScopeOf, savedSigner,
  type SavedPerson
} from "../support/saved-questions.js";
import { NUCLEAR_MENU } from "../support/v4-start-menu.js";

const KEY = newStartStepKey();
const TRY = newStartTryRef();
const OTHER_TRY = newStartTryRef();
const CLARIFY: AskClarifyResponse = {
  source: "AI", questions: [{ text: "Until when?", answers: ["Until 2030", "Until 2050"], sentences: ["I mean until 2030.", "I mean until 2050."] }],
  purpose: { text: "What do you want the answer for?", answers: ["To vote on it", "To write about it"] }
};

async function world() {
  const store = new FakeSavedQuestionStore(() => new Date());
  const users = new MemoryUserDekStore();
  const reported: string[] = [];
  const service = createSavedQuestionService({ store, keys: new MemorySavedQuestionKeyStore(users), key: KEY, report: (code) => { reported.push(code); } });
  const person = async () => {
    const who: SavedPerson = newSavedPerson();
    await users.store(who.userId, generateDek());
    const binding: SavedQuestionBinding = { ownerScope: savedScopeOf(who), planKey: "premium" };
    const gate = { teamAdmits: true, consentGiven: async () => true, bindingOf: async () => binding };
    const signs = savedSigner(KEY, who);
    return {
      who, binding, gate, signs,
      /** A copy as the page's first save makes it: the check has passed, and the AIs still write. */
      keep: async (over: Partial<SavedQuestionDoc["reading"]> = {}, tryRef = TRY) => {
        const made = savedDocOf(signs, { check: { tryRef }, menu: null, late: [] });
        return (await service.create(who, { doc: { ...made, reading: { ...made.reading, end: "LEFT_EARLY", ...over } } }, gate)).id;
      },
      read: async (id: string) => (await service.read(who, id, gate))!,
      lists: (nos: readonly number[], tryRef = TRY): SavedQuestionFinished => ({ kind: "LISTS", readLine: SAVED_Q, readingLevel: "plain", checkRef: signs.check({ tryRef }),
        lists: nos.map((no) => signs.late(no)), angles: [], ended: true, noneReason: null })
    };
  };
  return { store, service, reported, person };
}
const ANGLES = [{ angleId: "g1", kind: "OPPOSITE_CASE" as const, label: "The case against", focus: "Why it could be a mistake." }];
const readingOf = (read: Readonly<{ doc: unknown }>): SavedQuestionDoc["reading"] => (read.doc as SavedQuestionDoc).reading;

describe("the lists the AIs finished", () => {
  it("land in the copy beside the ones it has, once each; the person's own half stays byte for byte", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep({ late_lists: [ana.signs.late(1)] });
    const page = JSON.stringify((((await ana.read(id)).doc) as SavedQuestionDoc).page);
    expect(await w.service.finish(ana.who, ana.binding, ana.lists([1, 2, 3]))).toBe("KEPT");
    const read = await ana.read(id);
    expect(read.revision).toBe(2);
    expect(read.state).toBe("READY");
    expect(readingOf(read).late_lists.map((one) => one.list.list_no)).toEqual([1, 2, 3]);
    expect(readingOf(read).end).toBe("LEFT_EARLY");
    expect(JSON.stringify((read.doc as SavedQuestionDoc).page)).toBe(page);
    // Told again, it has nothing to add.
    expect(await w.service.finish(ana.who, ana.binding, ana.lists([1, 2, 3]))).toBe("NOTHING");
    expect((await ana.read(id)).revision).toBe(2);
    expect(w.reported).toEqual([]);
  });

  it("another person, another reading of the same words, another level, other words, or no copy at all: nothing is written and nothing is made", async () => {
    const w = await world();
    const ana = await w.person();
    const ben = await w.person();
    const anas = await ana.keep();
    const bens = await ben.keep();
    for (const [who, binding, finished] of [
      [ben.who, ben.binding, ana.lists([1])], [ben.who, ana.binding, ana.lists([1])], [ana.who, ben.binding, ben.lists([1])],
      [ana.who, ana.binding, ana.lists([1], newStartTryRef())],
      [ana.who, ana.binding, { ...ana.lists([1]), readingLevel: "expert" }],
      [ana.who, ana.binding, { ...ana.lists([1]), readLine: SAVED_OTHER_Q }]
    ] as const) expect(await w.service.finish(who, binding, finished as SavedQuestionFinished)).toBe("NOTHING");
    expect((await ana.read(anas)).revision).toBe(1);
    expect((await ben.read(bens)).revision).toBe(1);
    await w.service.remove(ana.who, anas);
    expect(await w.service.finish(ana.who, ana.binding, ana.lists([1]))).toBe("NOTHING");
    expect(w.store.ownedBy(ana.who.ownerRef)).toEqual([]);
  });

  it("a copy whose check carries no try (kept by an older server) is left alone", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep({ check: { ref: ana.signs.check() } });
    expect(await w.service.finish(ana.who, ana.binding, { ...ana.lists([1]), checkRef: ana.signs.check() } as SavedQuestionFinished)).toBe("NOTHING");
    expect((await ana.read(id)).revision).toBe(1);
  });

  it("a page that saves at the same moment loses nothing: its own half and the lists are both there", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    const now = (await ana.read(id)).doc as SavedQuestionDoc;
    const save = w.store.save.bind(w.store);
    let first = true;
    w.store.save = async (...given) => {
      if (first) {
        first = false;
        await w.service.save(ana.who, id, { revision: 1, doc: { ...now, page: { ...now.page, width: 3 } } }, ana.gate);
      }
      return save(...given);
    };
    expect(await w.service.finish(ana.who, ana.binding, ana.lists([1]))).toBe("KEPT");
    const read = await ana.read(id);
    expect(read.revision).toBe(3);
    expect((read.doc as SavedQuestionDoc).page.width).toBe(3);
    expect(readingOf(read).late_lists).toHaveLength(1);
  });

  it("none came: the copy says why, and only while it has nothing else", async () => {
    const w = await world();
    const ana = await w.person();
    const none = { ...ana.lists([]), angles: [], ended: true, noneReason: "NO_LISTS" } as SavedQuestionFinished;
    const empty = await ana.keep();
    expect(await w.service.finish(ana.who, ana.binding, none)).toBe("KEPT");
    expect(readingOf(await ana.read(empty))).toMatchObject({ end: "NONE", none_reason: "NO_LISTS" });
    await w.service.remove(ana.who, empty);
    const some = await ana.keep({ late_lists: [ana.signs.late(1)] });
    expect(await w.service.finish(ana.who, ana.binding, none)).toBe("KEPT");
    const { none_reason: reason, ...held } = readingOf(await ana.read(some));
    expect(reason).toBeUndefined();
    expect(held).toMatchObject({ end: "LEFT_EARLY", late_lists: [{ list: { list_no: 1 } }], unfinished: { lists_ended: true } });
    expect(await w.service.finish(ana.who, ana.binding, none)).toBe("NOTHING");
    expect((await ana.read(some)).revision).toBe(2);
  });
});

describe("a page's own save beside what the server keeps", () => {
  it("never loses the lists, the questions or the paths the copy holds of the same reading; another reading replaces it whole", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    const page = (await ana.read(id)).doc as SavedQuestionDoc;
    await w.service.finish(ana.who, ana.binding, { ...ana.lists([1, 2]), angles: ANGLES, ended: false } as SavedQuestionFinished);
    await w.service.finish(ana.who, ana.binding, { kind: "CLARIFY", readLine: SAVED_Q, clarify: CLARIFY });
    const moved = { ...page, reading: { ...page.reading, end: "NONE" as const, none_reason: "TRANSPORT" as const }, page: { ...page.page, width: 3 } };
    await w.service.save(ana.who, id, { revision: 3, doc: moved }, ana.gate);
    const after = (await ana.read(id)).doc as SavedQuestionDoc;
    expect(after.page.width).toBe(3);
    expect(after.reading).toMatchObject({ end: "LEFT_EARLY", clarify: { source: "AI" }, unfinished: { lists_ended: false } });
    expect(after.reading.none_reason).toBeUndefined();
    expect(after.reading.late_lists.map((one) => one.list.list_no)).toEqual([1, 2]);

    const anew = savedDocOf(ana.signs, { check: { tryRef: OTHER_TRY }, menu: null, late: [] });
    await w.service.save(ana.who, id, { revision: 4, doc: { ...anew, reading: { ...anew.reading, end: "LEFT_EARLY" } } }, ana.gate);
    expect(readingOf(await ana.read(id)).late_lists).toEqual([]);
  });

  it("what only the server writes is never taken from a page", async () => {
    const w = await world();
    const ana = await w.person();
    const unfinished = { angles: [{ angle_id: "g1", kind: "GENERAL" as const, label: "Made up", focus: "Made up." }], lists_ended: false, at: new Date().toISOString() };
    const id = await ana.keep({ unfinished });
    expect(readingOf(await ana.read(id)).unfinished).toBeUndefined();
    const { doc } = await ana.read(id) as { doc: SavedQuestionDoc };
    await w.service.save(ana.who, id, { revision: 1, doc: { ...doc, reading: { ...doc.reading, unfinished } } }, ana.gate);
    expect(readingOf(await ana.read(id)).unfinished).toBeUndefined();
  });
});

describe("a reading that stopped with its server", () => {
  it("is told by the time it was last heard of, taken up by one server and once ever, and never for another person", async () => {
    const w = await world();
    const ana = await w.person();
    const bo = await w.person();
    const id = await ana.keep();
    const now = Date.now();
    const at = (ms: number): Date => new Date(now + ms);
    // A copy kept before the server wrote how far a reading is, is nobody's to take up.
    expect(await w.service.interrupted(ana.who, at(INTERRUPTED_READING.quietMs + 1_000))).toEqual([]);
    await w.service.finish(ana.who, ana.binding, { ...ana.lists([1]), angles: ANGLES, ended: false } as SavedQuestionFinished);
    expect(await w.service.interrupted(ana.who, at(1_000))).toEqual([]);
    const later = at(INTERRUPTED_READING.quietMs + 5_000);
    expect(await w.service.interrupted(ana.who, later)).toEqual([id]);
    expect(await w.service.interrupted(ana.who, at(INTERRUPTED_READING.withinMs + 5_000))).toEqual([]);
    expect(await w.service.interrupted(bo.who, later)).toEqual([]);
    expect(await w.service.takeUp(bo.who, bo.binding, id, later)).toBeNull();
    const both = await Promise.all([w.service.takeUp(ana.who, ana.binding, id, later), w.service.takeUp(ana.who, ana.binding, id, later)]);
    expect(both.filter((one) => one !== null)).toEqual([{ readLine: SAVED_Q, readingLevel: "plain", choice: null, clarifyMissing: true }]);
    expect(await w.service.interrupted(ana.who, at(3 * INTERRUPTED_READING.quietMs))).toEqual([]);
    // Heard of again after that, it is still never taken up a second time.
    await w.service.finish(ana.who, ana.binding, { ...ana.lists([1, 2]), angles: ANGLES, ended: false } as SavedQuestionFinished);
    expect(await w.service.interrupted(ana.who, at(3 * INTERRUPTED_READING.quietMs))).toEqual([]);
  });
});

describe("the lists put together, and the clarifying questions", () => {
  it("a menu is taken when there is none, or as a later one of the same; never an earlier one", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep({ late_lists: [ana.signs.late(1), ana.signs.late(3)] });
    const menu = (revision: number) => {
      const made = { ...NUCLEAR_MENU, revision };
      return { menu: made, ref: signStartMenu(KEY, { ownerScope: ana.binding.ownerScope, questionLine: SAVED_Q, planKey: "premium", settingsVersion: SAVED_ACTIVE, menu: made }) };
    };
    const finished = (revision: number): SavedQuestionFinished => ({ kind: "MENU", readLine: SAVED_Q, readingLevel: "plain", checkRef: ana.signs.check({ tryRef: TRY }), menu: menu(revision) });
    expect(await w.service.finish(ana.who, ana.binding, finished(1))).toBe("KEPT");
    const read = readingOf(await ana.read(id));
    expect(read.menu).toEqual(menu(1));
    // The lists it was made of are in it; the third waits beside it.
    expect(read.late_lists.map((one) => one.list.list_no)).toEqual([3]);
    expect(read.end).toBe("LEFT_EARLY");
    expect(await w.service.finish(ana.who, ana.binding, finished(2))).toBe("KEPT");
    expect(readingOf(await ana.read(id)).menu?.menu.revision).toBe(2);
    expect(await w.service.finish(ana.who, ana.binding, finished(1))).toBe("NOTHING");
    expect(readingOf(await ana.read(id)).menu?.menu.revision).toBe(2);
  });

  it("the clarifying questions go in while there are none, and never over the ones the person has", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    const finished: SavedQuestionFinished = { kind: "CLARIFY", readLine: SAVED_Q, clarify: CLARIFY };
    expect(await w.service.finish(ana.who, ana.binding, finished)).toBe("KEPT");
    expect(readingOf(await ana.read(id)).clarify).toMatchObject({ source: "AI" });
    expect(await w.service.finish(ana.who, ana.binding, finished)).toBe("NOTHING");
    expect((await ana.read(id)).revision).toBe(2);
  });
});
