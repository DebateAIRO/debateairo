/**
 * What the AIs give goes into the copy the account keeps of that question (SavedQuestionService.finish):
 * the right person's, the right reading's, the reading's half only; never a new copy. Every question and path is made up.
 */
import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { buildApi, type AdmissionView, type AskApplication } from "@debateai/api";
import type { AskClarifyChargeEntry, LanguageCheckSpendEntry } from "@debateai/budget";
import { personHalfOf, savedClarifyOf, savedQuestionFromStore, type AskClarifyResponse, type AskRequest, type SavedQuestionDoc } from "@debateai/contract";
import { createAskClarify } from "../../apps/api/src/ask-clarify.js";
import { MemorySavedQuestionKeyStore, decrypt, encrypt, generateDek } from "../../packages/crypto/src/index.js";
import { STOPPED_READING, SavedQuestionUnwritableError, createSavedQuestionService, savedQuestionAad, savedQuestionOpener, type SavedQuestionBinding, type SavedQuestionFinished } from "../../apps/api/src/saved-questions/service.js";
import { newStartTryRef, signStartCheck, signStartList, signStartMenu, startBoxHashOf } from "../../apps/api/src/start-step/signing.js";
import {
  FakeSavedQuestionStore, MemoryUserDekStore, SAVED_ACTIVE, SAVED_LOCK, SAVED_OTHER_Q, SAVED_Q, newSavedPerson, newStartStepKey, savedDocOf, savedScopeOf, savedSigner,
  type SavedPerson
} from "../support/saved-questions.js";
import {
  SavedQuestionDocSchema as PreviousDocSchema, exportedQuestion as previousExport
} from "../fixtures/way-back-835a6d892/saved-questions.js";
import { NUCLEAR_MENU } from "../support/v4-start-menu.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const KEY = newStartStepKey();
const TRY = newStartTryRef();
const OTHER_TRY = newStartTryRef();
const CLARIFY: AskClarifyResponse = {
  source: "AI", questions: [{ text: "Until when?", answers: ["Until 2030", "Until 2050"], sentences: ["I mean until 2030.", "I mean until 2050."] }],
  purpose: { text: "What do you want the answer for?", answers: ["To vote on it", "To write about it"] }
};
/** The same reply with the outcome question and the harm mark. */
const WITH_OUTCOME = { ...CLARIFY, outcome: { text: "What should the answer give you?", answers: ["A complete plan", "A judgement"],
  briefs: ["The plan names every step, in order.", null] }, harm: true } as AskClarifyResponse;

async function world() {
  const store = new FakeSavedQuestionStore(() => new Date());
  const users = new MemoryUserDekStore();
  const reported: string[] = [];
  const keys = new MemorySavedQuestionKeyStore(users);
  /** Each use of a question's key: a copy is opened in no other way. */
  const opens: string[] = [];
  const load = keys.load.bind(keys);
  keys.load = async (id, who) => { opens.push(id); return load(id, who); };
  const server = () => createSavedQuestionService({ store, keys, key: KEY, report: (code) => { reported.push(code); } });
  /** Two servers side by side, as during an upload: one database, one folder of keys. */
  const [service, other] = [server(), server()];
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
        askedFor: ASKED_FOR, lists: nos.map((no) => signs.late(no)), angles: [], failed: [], ended: true, noneReason: null })
    };
  };
  return { store, keys, opens, service, other, reported, person };
}
/** What the lists were asked for: the words and the answers of "Show me the paths". */
const ASKED_FOR = { line: SAVED_Q, answers: [{ question: "Up to when?", answer: "Up to 2050" }] };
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
        await w.other.save(ana.who, id, { revision: 1, doc: { ...now, page: { ...now.page, width: 3 } } }, ana.gate);
      }
      return save(...given);
    };
    expect(await w.service.finish(ana.who, ana.binding, ana.lists([1]))).toBe("KEPT");
    const read = await ana.read(id);
    expect(read.revision).toBe(3);
    expect((read.doc as SavedQuestionDoc).page.width).toBe(3);
    expect(readingOf(read).late_lists).toHaveLength(1);
  });

  it("which lists were paid and could not be used is kept beside those that came, and told to the reading that goes on; gone with the paths", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    const some = { ...ana.lists([1]), angles: ANGLES, ended: false } as SavedQuestionFinished;
    const asked = { readLine: SAVED_Q, readingLevel: "plain" };
    expect(await w.service.finish(ana.who, ana.binding, some)).toBe("KEPT");
    expect(await w.service.keptReading(ana.who, ana.binding, asked)).toMatchObject({ failed: [], ended: false });
    // Nothing else is new: that alone is worth keeping.
    expect(await w.service.finish(ana.who, ana.binding, { ...some, failed: [2, 4] } as SavedQuestionFinished)).toBe("KEPT");
    expect(await w.service.keptReading(ana.who, ana.binding, asked)).toMatchObject({ failed: [2, 4], ended: false });
    expect(readingOf(await ana.read(id)).late_lists).toHaveLength(1);
    expect(await w.service.finish(ana.who, ana.binding, { ...some, failed: [2, 4] } as SavedQuestionFinished)).toBe("NOTHING");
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

describe("a reading that stopped before its end", () => {
  const later = (ms: number): Date => new Date(Date.now() + ms);
  const QUIET = STOPPED_READING.quietMs + 5_000;
  const half = (one: Awaited<ReturnType<Awaited<ReturnType<typeof world>>["person"]>>, nos: readonly number[] = [1]) =>
    ({ ...one.lists(nos), angles: ANGLES, ended: false }) as SavedQuestionFinished;
  const dueOf = async (w: Awaited<ReturnType<typeof world>>, now: Date) => (await w.service.stopped(now, true)).due.map((one) => one.id);

  it("the rewritten question the person took: their choice is read from where the page keeps it, so its paths can still be finished", async () => {
    const w = await world();
    const ana = await w.person();
    const original = "how much nuclear do we need??";
    const made = savedDocOf(ana.signs, { check: { tryRef: TRY }, menu: null, late: [], page: { try: { id: randomUUID(), at: Date.now(), choice: { check_ref: "offer.sig", choice: "USE_REWRITE" } } } });
    const ref = signStartCheck(KEY, { ownerScope: ana.binding.ownerScope, questionLine: SAVED_Q, planKey: "premium", settingsVersion: SAVED_ACTIVE, lock: SAVED_LOCK, originalQuestionLine: original, tryRef: TRY });
    const { id } = await w.service.create(ana.who, { doc: { ...made, reading: { ...made.reading, end: "LEFT_EARLY", check: { ref, original_question_line: original } } } }, ana.gate);
    await w.service.finish(ana.who, ana.binding, { ...half(ana), checkRef: ref } as SavedQuestionFinished, id);
    expect((await w.service.takeUp(ana.who, ana.binding, id, later(QUIET)))?.choice).toEqual({ check_ref: "offer.sig", choice: "USE_REWRITE", original_question_line: original });
  });

  it("is told by its mark alone, with no copy opened; it is taken up by one server at a time and never for another person", async () => {
    const w = await world();
    const ana = await w.person();
    const bo = await w.person();
    const id = await ana.keep();
    // A copy whose reading the server has not begun to write has no mark: it is nobody's to take up.
    expect(await w.service.stopped(later(QUIET), true)).toEqual({ due: [], waiting: false });
    await w.service.finish(ana.who, ana.binding, half(ana));
    const opened = w.opens.length;
    expect(await w.service.stopped(later(1_000), true)).toEqual({ due: [], waiting: true });
    expect(await w.service.stopped(later(QUIET), true)).toEqual({ due: [{ id, ownerRef: ana.who.ownerRef, tries: 0 }], waiting: true });
    expect(w.opens).toHaveLength(opened);
    const both = await Promise.all([w.service.takeUp(ana.who, ana.binding, id, later(QUIET)), w.service.takeUp(ana.who, ana.binding, id, later(QUIET))]);
    expect(both.filter((one) => one !== null)).toEqual([{ readLine: SAVED_Q, readingLevel: "plain", choice: null, checkRef: ana.signs.check({ tryRef: TRY }), askedFor: ASKED_FOR }]);
    expect(await dueOf(w, later(3 * STOPPED_READING.againMs))).toEqual([]);
    // Heard of again after that, it is still taken: a server that stops in the middle of it is not followed by another.
    await w.service.finish(ana.who, ana.binding, half(ana, [1, 2]));
    expect(await dueOf(w, later(3 * STOPPED_READING.againMs))).toEqual([]);
    const bos = await bo.keep();
    await w.service.finish(bo.who, bo.binding, half(bo));
    const before = w.opens.length;
    expect(await w.service.takeUp(ana.who, ana.binding, bos, later(QUIET))).toBeNull();
    expect(w.opens).toHaveLength(before);
    expect(await dueOf(w, later(QUIET))).toEqual([bos]);
  });

  it("after a day the mark goes, and nothing is opened for it", async () => {
    const w = await world();
    const ana = await w.person();
    await ana.keep();
    await w.service.finish(ana.who, ana.binding, half(ana));
    const opened = w.opens.length;
    expect(await w.service.stopped(later(STOPPED_READING.withinMs + 5_000), true)).toEqual({ due: [], waiting: false });
    expect(await w.keys.listUnfinished()).toEqual([]);
    expect(w.opens).toHaveLength(opened);
  });

  it("a finished reading has no mark: not when the server puts the lists together, not when the page saves its own paths, not when no list came", async () => {
    const menu = (ana: { binding: SavedQuestionBinding }) => ({ menu: NUCLEAR_MENU, ref: signStartMenu(KEY, { ownerScope: ana.binding.ownerScope, questionLine: SAVED_Q,
      planKey: "premium", settingsVersion: SAVED_ACTIVE, menu: NUCLEAR_MENU }) });
    for (const way of ["server", "page", "none"] as const) {
      const w = await world();
      const ana = await w.person();
      const id = await ana.keep();
      await w.service.finish(ana.who, ana.binding, way === "none" ? { ...half(ana, []) } as SavedQuestionFinished : half(ana));
      expect(await w.keys.listUnfinished(), way).toHaveLength(1);
      if (way === "server") {
        await w.service.finish(ana.who, ana.binding, { kind: "MENU", readLine: SAVED_Q, readingLevel: "plain", checkRef: ana.signs.check({ tryRef: TRY }), menu: menu(ana) });
      } else if (way === "none") {
        await w.service.finish(ana.who, ana.binding, { ...half(ana, []), ended: true, noneReason: "NO_LISTS" } as SavedQuestionFinished);
      } else {
        const { doc, revision } = await ana.read(id) as { doc: SavedQuestionDoc; revision: number };
        const { unfinished: _server, ...reading } = doc.reading;
        // Refused first (another revision): the mark is still there, as the copy still is unfinished.
        await expect(w.service.save(ana.who, id, { revision: 1, doc: { ...doc, reading: { ...reading, menu: menu(ana), late_lists: [], end: "READY" } } }, ana.gate)).rejects.toThrow("SAVED_QUESTION_REVISION");
        expect(await w.keys.listUnfinished()).toHaveLength(1);
        await w.service.save(ana.who, id, { revision, doc: { ...doc, reading: { ...reading, menu: menu(ana), late_lists: [], end: "READY" } } }, ana.gate);
      }
      expect(await w.keys.listUnfinished(), way).toEqual([]);
      const opened = w.opens.length;
      expect(await w.service.stopped(later(QUIET), true), way).toEqual({ due: [], waiting: false });
      expect(await w.service.takeUp(ana.who, ana.binding, id, later(QUIET)), way).toBeNull();
      expect(w.opens.length, way).toBe(opened);
      // A mark left behind by a server that stopped between the two writes: the copy is opened once, left as it is, and the mark goes.
      const before = await ana.read(id);
      await w.keys.markUnfinished(id, { at: new Date(), tries: 0, taken: false });
      expect(await w.service.takeUp(ana.who, ana.binding, id, later(QUIET)), way).toBeNull();
      expect(await w.keys.listUnfinished(), way).toEqual([]);
      const { doc, saved_at: _when, ...rest } = await ana.read(id);
      expect({ doc, id: rest.id }, way).toEqual({ doc: before.doc, id: before.id });
    }
  });

  it("deleted, it has no mark and nothing is opened, also when it is deleted between the look and the taking up", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    await w.service.finish(ana.who, ana.binding, half(ana));
    expect(await dueOf(w, later(QUIET))).toEqual([id]);
    await w.service.remove(ana.who, id);
    const opened = w.opens.length;
    expect(await w.service.takeUp(ana.who, ana.binding, id, later(QUIET))).toBeNull();
    expect(await w.service.stopped(later(QUIET), true)).toEqual({ due: [], waiting: false });
    await w.service.takenUp({ id, ownerRef: ana.who.ownerRef, tries: 0 }, "AGAIN", new Date());
    expect(await w.keys.listUnfinished()).toEqual([]);
    expect(w.opens).toHaveLength(opened);
  });

  it("taken by another server between the look and the taking up: nothing is opened, and it stays with that one", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    await w.service.finish(ana.who, ana.binding, half(ana));
    expect(await dueOf(w, later(QUIET))).toEqual([id]);
    // As the other server left it an hour ago: heard of long since, so that only its mark says whose it is.
    const [mark] = await w.keys.listUnfinished();
    await w.keys.markUnfinished(id, { at: mark!.at, tries: 0, taken: true });
    const opened = w.opens.length;
    const written = w.store.calls.length;
    expect(await w.service.takeUp(ana.who, ana.binding, id, later(60 * 60_000))).toBeNull();
    expect(w.opens).toHaveLength(opened);
    expect(w.store.calls).toHaveLength(written);
    expect(await w.keys.listUnfinished()).toMatchObject([{ id, taken: true }]);
  });

  it("a copy that has its paths is at its end, whatever else it still says: its mark goes and nothing is taken up", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    await w.service.finish(ana.who, ana.binding, half(ana));
    // A copy a server from before wrote: the paths beside a reading still told as unfinished.
    const sealed = w.store.rows.get(id)!;
    const key = await w.keys.load(id, ana.who);
    const aad = savedQuestionAad("content", id, ana.who.ownerRef);
    const doc = savedQuestionFromStore(JSON.parse(Buffer.from(decrypt(key, sealed.content, aad)).toString("utf8"))) as SavedQuestionDoc;
    expect(doc.reading.unfinished).toMatchObject({ lists_ended: false });
    const menu = { menu: NUCLEAR_MENU, ref: signStartMenu(KEY, { ownerScope: ana.binding.ownerScope, questionLine: SAVED_Q, planKey: "premium",
      settingsVersion: SAVED_ACTIVE, menu: NUCLEAR_MENU }) };
    w.store.rows.set(id, { ...sealed, content: encrypt(key, Buffer.from(JSON.stringify({ ...doc, reading: { ...doc.reading, menu, late_lists: [] } }), "utf8"), aad) });
    expect(await w.service.takeUp(ana.who, ana.binding, id, later(QUIET))).toBeNull();
    expect(await w.keys.listUnfinished()).toEqual([]);
  });

  it("the row or the mark cannot be written: nothing is opened, and it stays there to be taken up", async () => {
    for (const broken of ["row", "mark"] as const) {
      const w = await world();
      const ana = await w.person();
      const id = await ana.keep();
      await w.service.finish(ana.who, ana.binding, half(ana));
      const save = w.store.save.bind(w.store);
      const mark = w.keys.markUnfinished.bind(w.keys);
      const no = async (): Promise<never> => { throw new Error("read only"); };
      if (broken === "row") w.store.save = no;
      else w.keys.markUnfinished = no;
      const opened = w.opens.length;
      await expect(w.service.takeUp(ana.who, ana.binding, id, later(QUIET)), broken).rejects.toBeInstanceOf(SavedQuestionUnwritableError);
      expect(w.opens, broken).toHaveLength(opened);
      w.store.save = save;
      w.keys.markUnfinished = mark;
      expect(await dueOf(w, later(QUIET)), broken).toEqual([id]);
      expect(await w.service.takeUp(ana.who, ana.binding, id, later(QUIET)), broken).not.toBeNull();
    }
  });

  it("told which copy it is, no other of the account's is opened: also when that one is gone", async () => {
    const w = await world();
    const ana = await w.person();
    const [first, second] = [await ana.keep(), await ana.keep({}, OTHER_TRY)];
    const from = w.opens.length;
    expect(await w.service.finish(ana.who, ana.binding, half(ana), first)).toBe("KEPT");
    expect(await w.service.keptReading(ana.who, ana.binding, { readLine: SAVED_Q, readingLevel: "plain" }, first)).toMatchObject({ menu: false });
    expect(new Set(w.opens.slice(from))).toEqual(new Set([first]));
    await w.service.remove(ana.who, first);
    const gone = w.opens.length;
    expect(await w.service.finish(ana.who, ana.binding, half(ana), first)).toBe("NOTHING");
    expect(await w.service.keptReading(ana.who, ana.binding, { readLine: SAVED_Q, readingLevel: "plain" }, first)).toBeNull();
    expect(w.opens.slice(gone).filter((id) => id === second)).toEqual([]);
  });

  it("two copies of the same words: the reading goes on from the one of its own try and its own answers, whichever is newer", async () => {
    const w = await world();
    const ana = await w.person();
    const line = { readLine: SAVED_Q, readingLevel: "plain" };
    const mine = { tryRef: TRY, boxHash: startBoxHashOf(ASKED_FOR.line, ASKED_FOR.answers) };
    const id = await ana.keep();
    // The planned angles alone, so each copy's answers are what it says it was asked for.
    expect(await w.service.finish(ana.who, ana.binding, half(ana, []), id)).toBe("KEPT");
    const held = await w.service.keptReading(ana.who, ana.binding, line, id);
    expect(held).toMatchObject({ boxHash: mine.boxHash, begun: true });
    // Newer ones: of another try; of the same try and other answers; of the same try, whose paths were not asked for yet.
    const otherTry = await ana.keep({}, OTHER_TRY);
    expect(await w.service.finish(ana.who, ana.binding, { ...half(ana, []), checkRef: ana.signs.check({ tryRef: OTHER_TRY }) } as SavedQuestionFinished, otherTry)).toBe("KEPT");
    expect(await w.service.keptReading(ana.who, ana.binding, { ...line, of: mine })).toEqual(held);
    const otherAnswers = await ana.keep();
    expect(await w.service.finish(ana.who, ana.binding, { ...half(ana, []), askedFor: { line: SAVED_Q, answers: [] } } as SavedQuestionFinished, otherAnswers)).toBe("KEPT");
    expect(await w.service.keptReading(ana.who, ana.binding, { ...line, of: mine })).toEqual(held);
    await ana.keep();
    expect(await w.service.keptReading(ana.who, ana.binding, { ...line, of: mine })).toEqual(held);
    // Its own gone: the one that does not say its answers is what is left, and neither of the others ever is.
    await w.service.remove(ana.who, id);
    expect(await w.service.keptReading(ana.who, ana.binding, { ...line, of: mine })).toMatchObject({ boxHash: null, begun: false });
    expect(await w.service.keptReading(ana.who, ana.binding, { ...line, of: mine }, otherTry)).toBeNull();
    expect(await w.service.keptReading(ana.who, ana.binding, { ...line, of: mine }, otherAnswers)).toBeNull();
  });

  it("held at a gate, it comes back without having used a try", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    await w.service.finish(ana.who, ana.binding, half(ana));
    let now = Date.now() + QUIET;
    for (let times = 0; times < STOPPED_READING.tries + 2; times += 1) {
      const [due] = (await w.service.stopped(new Date(now), true)).due;
      expect(due).toEqual({ id, ownerRef: ana.who.ownerRef, tries: 0 });
      expect(await w.service.takeUp(ana.who, ana.binding, id, new Date(now))).not.toBeNull();
      await w.service.takenUp(due!, "HELD", new Date(now));
      now += QUIET;
    }
  });

  it("read on another plan than today's, or signed for another person: not taken up, and not opened a second time", async () => {
    for (const over of [{ planKey: "plus" as const }, { ownerScope: "owner:someone-else" }]) {
      const w = await world();
      const ana = await w.person();
      const id = await ana.keep();
      await w.service.finish(ana.who, ana.binding, half(ana));
      const opened = w.opens.length;
      expect(await w.service.takeUp(ana.who, { ...ana.binding, ...over }, id, later(QUIET))).toBeNull();
      expect(w.opens).toHaveLength(opened + 1);
      expect(await w.service.stopped(later(QUIET), true)).toEqual({ due: [], waiting: false });
    }
  });

  it("with no AI to be reached it comes back later and later, three times in all; once an AI answered, never", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    await w.service.finish(ana.who, ana.binding, half(ana));
    let now = Date.now() + QUIET;
    for (const tries of [0, 1, 2]) {
      const [due] = (await w.service.stopped(new Date(now), true)).due;
      expect(due).toEqual({ id, ownerRef: ana.who.ownerRef, tries });
      expect(await w.service.takeUp(ana.who, ana.binding, id, new Date(now))).not.toBeNull();
      await w.service.takenUp(due!, "AGAIN", new Date(now));
      expect(await dueOf(w, new Date(now + STOPPED_READING.againMs - 1_000))).toEqual([]);
      now += STOPPED_READING.againMs;
    }
    expect(await w.service.stopped(new Date(now), true)).toEqual({ due: [], waiting: false });

    const other = await world();
    const bo = await other.person();
    const bos = await bo.keep();
    await other.service.finish(bo.who, bo.binding, half(bo));
    expect(await other.service.takeUp(bo.who, bo.binding, bos, later(QUIET))).not.toBeNull();
    await other.service.takenUp({ id: bos, ownerRef: bo.who.ownerRef, tries: 0 }, "OVER", later(QUIET));
    expect(await other.service.stopped(later(2 * STOPPED_READING.againMs), true)).toEqual({ due: [], waiting: false });
  });

  it("with no mark there is nothing to look at: the marks are read again only when this process made one, or is told to look", async () => {
    const w = await world();
    const ana = await w.person();
    let looks = 0;
    const list = w.keys.listUnfinished.bind(w.keys);
    w.keys.listUnfinished = async () => { looks += 1; return list(); };
    await w.service.stopped(new Date(), false);
    await w.service.stopped(new Date(), false);
    expect(looks).toBe(1);
    await w.service.stopped(new Date(), true);
    expect(looks).toBe(2);
    await ana.keep();
    await w.service.finish(ana.who, ana.binding, half(ana));
    for (const times of [3, 4]) {
      expect((await w.service.stopped(new Date(), false)).waiting).toBe(true);
      expect(looks).toBe(times);
    }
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

  // The way back: the release before reads the reading half strictly and does not know the outcome question or the harm mark.
  it("a reply with the outcome question goes in as a page keeps it: what the release before can read, and the whole of it beside", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    const page = ((await ana.read(id)).doc as SavedQuestionDoc).page;
    expect(await w.service.finish(ana.who, ana.binding, { kind: "CLARIFY", readLine: SAVED_Q, clarify: WITH_OUTCOME })).toBe("KEPT");
    const read = await ana.read(id);
    const doc = read.doc as SavedQuestionDoc;
    expect(read.state).toBe("READY");
    expect(doc.reading.clarify).toEqual(CLARIFY);
    expect(doc.page.kept_clarify).toEqual(WITH_OUTCOME);
    expect(PreviousDocSchema.safeParse(doc).success).toBe(true);
    // The person's own half is as they left it.
    expect(JSON.stringify(personHalfOf(doc.page))).toBe(JSON.stringify(page));
    // A page that had not heard the reply saves its next change: the reply stays, whole.
    await w.service.save(ana.who, id, { revision: 2, doc: { v: 1, reading: { ...doc.reading, clarify: null }, page: { ...page, width: 3 } } }, ana.gate);
    const after = (await ana.read(id)).doc as SavedQuestionDoc;
    expect(after.page).toMatchObject({ width: 3, kept_clarify: WITH_OUTCOME });
    expect(after.reading.clarify).toEqual(CLARIFY);
    // One that holds another reply keeps its own.
    const others: AskClarifyResponse = { source: "AI", questions: [], purpose: CLARIFY.source === "AI" ? CLARIFY.purpose : undefined };
    await w.service.save(ana.who, id, { revision: 3, doc: { v: 1, reading: { ...doc.reading, clarify: others }, page } }, ana.gate);
    const last = (await ana.read(id)).doc as SavedQuestionDoc;
    expect(last.reading.clarify).toEqual(others);
    expect(last.page).not.toHaveProperty("kept_clarify");
  });

  // A page whose own call failed has "no questions" (one open since before an upload still saves that): it never stands for the AI's reply.
  const NONE: AskClarifyResponse = { source: "NONE" };
  /** An outcome question alone: a page keeps it whole beside a reading that says "no questions", all the release before can read of it. */
  const OUTCOME_ALONE = { source: "AI", questions: [], outcome: (WITH_OUTCOME as { outcome: unknown }).outcome } as AskClarifyResponse;
  for (const [name, reply] of [["the questions", CLARIFY], ["the questions with the outcome one", WITH_OUTCOME], ["the outcome question alone", OUTCOME_ALONE]] as const) {
    const whole = savedClarifyOf(reply);
    const holds = async (ana: Awaited<ReturnType<Awaited<ReturnType<typeof world>>["person"]>>, id: string): Promise<void> => {
      const { doc } = await ana.read(id) as { doc: SavedQuestionDoc };
      expect(doc.reading.clarify).toEqual(whole.clarify);
      expect(doc.page.kept_clarify).toEqual(whole.kept_clarify);
    };

    it(`a page's "no questions" never takes the AI's reply from the copy, for the same paths or for others: ${name}`, async () => {
      const w = await world();
      const ana = await w.person();
      const id = await ana.keep();
      const { doc } = await ana.read(id) as { doc: SavedQuestionDoc };
      await w.service.finish(ana.who, ana.binding, { kind: "CLARIFY", readLine: SAVED_Q, clarify: reply });
      const failed = { ...doc, reading: { ...doc.reading, clarify: NONE } };
      await w.service.save(ana.who, id, { revision: 2, doc: { ...failed, page: { ...doc.page, width: 3 } } }, ana.gate);
      await holds(ana, id);
      // The copy says what its paths were asked for, and the page then asks for them with other answers.
      await w.service.finish(ana.who, ana.binding, { ...ana.lists([]), angles: ANGLES, ended: false } as SavedQuestionFinished);
      const { revision } = await ana.read(id);
      expect(readingOf(await ana.read(id)).asked_for).toEqual(ASKED_FOR);
      await w.service.save(ana.who, id, { revision, doc: { ...failed, page: { ...doc.page, lists_asked: true, lists_for: { line: SAVED_Q, answers: [] } } } }, ana.gate);
      await holds(ana, id);
      expect(readingOf(await ana.read(id)).asked_for).toBeUndefined();
    });

    it(`the AI's reply goes in over a page's "no questions", whichever came first: ${name}`, async () => {
      const w = await world();
      const ana = await w.person();
      const id = await ana.keep({ clarify: NONE });
      const finished: SavedQuestionFinished = { kind: "CLARIFY", readLine: SAVED_Q, clarify: reply };
      expect(await w.service.finish(ana.who, ana.binding, finished)).toBe("KEPT");
      await holds(ana, id);
      expect(await w.service.finish(ana.who, ana.binding, finished)).toBe("NOTHING");
    });
  }

  it("a copy that says 'no questions' and has no reply beside it goes on saying it", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep({ clarify: NONE });
    const { doc } = await ana.read(id) as { doc: SavedQuestionDoc };
    await w.service.save(ana.who, id, { revision: 1, doc: { ...doc, page: { ...doc.page, width: 3 } } }, ana.gate);
    expect(readingOf(await ana.read(id)).clarify).toEqual(NONE);
  });
});

describe("the answers the paths are asked for", () => {
  /** "Write the paths again" with another answer: the same check and try, other box material. */
  const OTHERWISE = { line: SAVED_Q, answers: [{ question: "Up to when?", answer: "Up to 2030" }] };
  const boxOf = (asked: typeof ASKED_FOR) => startBoxHashOf(asked.line, asked.answers);
  const signedFor = (who: SavedPerson, asked: typeof ASKED_FOR) => {
    const bound = { ownerScope: savedScopeOf(who), questionLine: SAVED_Q, planKey: "premium" as const, settingsVersion: SAVED_ACTIVE, boxHash: boxOf(asked) };
    return {
      late: (no: number) => { const { list } = savedSigner(KEY, who).late(no); return { list, ref: signStartList(KEY, { ...bound, list }) }; },
      menu: () => ({ menu: NUCLEAR_MENU, ref: signStartMenu(KEY, { ...bound, menu: NUCLEAR_MENU }) })
    };
  };
  type Ana = Awaited<ReturnType<Awaited<ReturnType<typeof world>>["person"]>>;
  const listsFor = (ana: Ana, nos: readonly number[], asked: typeof ASKED_FOR): SavedQuestionFinished =>
    ({ ...ana.lists([]), lists: nos.map((no) => signedFor(ana.who, asked).late(no)), askedFor: asked }) as SavedQuestionFinished;
  const menuFor = (ana: Ana, asked: typeof ASKED_FOR): SavedQuestionFinished =>
    ({ kind: "MENU", readLine: SAVED_Q, readingLevel: "plain", checkRef: ana.signs.check({ tryRef: TRY }), menu: signedFor(ana.who, asked).menu() });

  it("lists and paths written for other answers never go into a copy that is for these", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    expect(await w.service.finish(ana.who, ana.binding, listsFor(ana, [1], ASKED_FOR))).toBe("KEPT");
    expect(await w.service.finish(ana.who, ana.binding, listsFor(ana, [2], OTHERWISE))).toBe("NOTHING");
    expect(await w.service.finish(ana.who, ana.binding, menuFor(ana, OTHERWISE))).toBe("NOTHING");
    const read = readingOf(await ana.read(id));
    expect(read.late_lists.map((one) => one.list.list_no)).toEqual([1]);
    expect(read.menu).toBeNull();
    expect(await w.service.finish(ana.who, ana.binding, menuFor(ana, ASKED_FOR))).toBe("KEPT");
  });

  it("two copies of the same words and try: what the AIs give goes into the one of its own answers, and into one that does not say only when there is none", async () => {
    const w = await world();
    const ana = await w.person();
    const says = await ana.keep();
    const { doc } = await ana.read(says) as { doc: SavedQuestionDoc };
    await w.service.save(ana.who, says, { revision: 1, doc: { ...doc, page: { ...doc.page, lists_asked: true, lists_for: ASKED_FOR } } }, ana.gate);
    // The newer one was opened in another window, whose press the account has not heard of.
    const newer = await ana.keep();
    const held = async (id: string): Promise<readonly [number, boolean]> => {
      const reading = readingOf(await ana.read(id));
      return [reading.late_lists.length, reading.menu !== null];
    };
    expect(await w.service.finish(ana.who, ana.binding, listsFor(ana, [1, 2], ASKED_FOR))).toBe("KEPT");
    expect([await held(says), await held(newer)]).toEqual([[2, false], [0, false]]);
    expect(await w.service.finish(ana.who, ana.binding, menuFor(ana, ASKED_FOR))).toBe("KEPT");
    expect([await held(says), await held(newer)]).toEqual([[expect.any(Number), true], [0, false]]);
    // For answers neither says: the one that does not say.
    expect(await w.service.finish(ana.who, ana.binding, listsFor(ana, [1], OTHERWISE))).toBe("KEPT");
    expect(await held(newer)).toEqual([1, false]);
    expect((await held(says))[1]).toBe(true);
  });

  it("the paths asked for again with other answers replace the old ones: a save never brings the old paths back over them, and keeps the clarifying questions", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    const page = (await ana.read(id)).doc as SavedQuestionDoc;
    await w.service.finish(ana.who, ana.binding, { kind: "CLARIFY", readLine: SAVED_Q, clarify: CLARIFY });
    await w.service.finish(ana.who, ana.binding, menuFor(ana, ASKED_FOR));
    expect(readingOf(await ana.read(id)).menu).not.toBeNull();
    // The page as it stands right after "Write the paths again": no menu and no list, and what it asked for.
    const again = { ...page, page: { ...page.page, lists_asked: true, lists_for: OTHERWISE } };
    await w.service.save(ana.who, id, { revision: 3, doc: again }, ana.gate);
    const saved = readingOf(await ana.read(id));
    expect(saved.menu).toBeNull();
    expect(saved.late_lists).toEqual([]);
    expect(saved.clarify).toMatchObject({ source: "AI" });
    // The new answers' lists go in; what still comes in for the old ones does not.
    expect(await w.service.finish(ana.who, ana.binding, menuFor(ana, ASKED_FOR))).toBe("NOTHING");
    expect(await w.service.finish(ana.who, ana.binding, listsFor(ana, [1], OTHERWISE))).toBe("KEPT");
  });

  it("a page that went right after its press had not saved what it asked for: the copy says it, for the lists and then for the paths", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    await w.service.finish(ana.who, ana.binding, listsFor(ana, [1], ASKED_FOR));
    expect(readingOf(await ana.read(id)).asked_for).toEqual(ASKED_FOR);
    const { page } = (await ana.read(id)).doc as SavedQuestionDoc;
    await w.service.finish(ana.who, ana.binding, menuFor(ana, ASKED_FOR));
    const { revision, doc } = await ana.read(id) as { revision: number; doc: SavedQuestionDoc };
    expect(doc.reading.unfinished).toBeUndefined();
    expect(doc.reading.asked_for).toEqual(ASKED_FOR);
    // The page's own half is the page's: an open page would take any change in it for another window's, and stop saving.
    expect(doc.page).toEqual(page);
    // A page never writes it, and once its own half says the same the copy says it no more.
    await w.service.save(ana.who, id, { revision, doc: { ...doc, reading: { ...doc.reading, asked_for: OTHERWISE } } }, ana.gate);
    expect(readingOf(await ana.read(id)).asked_for).toEqual(ASKED_FOR);
    await w.service.save(ana.who, id, { revision: revision + 1, doc: { ...doc, page: { ...doc.page, lists_asked: true, lists_for: ASKED_FOR } } }, ana.gate);
    expect(readingOf(await ana.read(id)).asked_for).toBeUndefined();
    expect(readingOf(await ana.read(id)).menu).not.toBeNull();
  });

  it("a copy that does not say what its paths were asked for (the release before kept it) is not taken up: nothing is written from a guess", async () => {
    const w = await world();
    const ana = await w.person();
    const id = await ana.keep();
    await w.service.finish(ana.who, ana.binding, { ...listsFor(ana, [1], ASKED_FOR), ended: false, angles: ANGLES } as SavedQuestionFinished);
    // As that release leaves it: the same copy without the words and answers.
    const sealed = w.store.rows.get(id)!;
    const key = await w.keys.load(id, ana.who);
    const aad = savedQuestionAad("content", id, ana.who.ownerRef);
    const doc = savedQuestionFromStore(JSON.parse(Buffer.from(decrypt(key, sealed.content, aad)).toString("utf8"))) as SavedQuestionDoc;
    const { asked_for: said, ...reading } = doc.reading;
    expect(said).toEqual(ASKED_FOR);
    w.store.rows.set(id, { ...sealed, content: encrypt(key, Buffer.from(JSON.stringify({ ...doc, reading }), "utf8"), aad) });
    expect(await w.service.takeUp(ana.who, ana.binding, id, new Date(Date.now() + STOPPED_READING.quietMs + 5_000))).toBeNull();
    expect(readingOf(await ana.read(id)).late_lists).toHaveLength(1);
  });

  // The way back: tests/unit/way-back-saved-questions.test.ts holds the same for what the page saves.
  it("at every step the account stores a copy that the release before can open and export, and serves the page the same as ever", async () => {
    const w = await world();
    const ana = await w.person();
    const opener = savedQuestionOpener(w.keys);
    const id = await ana.keep();
    /** The stored text, through that release's own form and its data export. */
    const before = async (step: string): Promise<SavedQuestionDoc> => {
      const row = w.store.rows.get(id)!;
      const text = (await opener(ana.who.userId, ana.who.ownerRef, id, "content", row.content))!;
      const read = PreviousDocSchema.safeParse(JSON.parse(text));
      expect(read.success, `${step}: ${JSON.stringify(read.error?.issues)}`).toBe(true);
      expect(previousExport(text, { created_at: "a", updated_at: "b" }), step).toMatchObject({ read_question: SAVED_Q });
      return JSON.parse(text) as SavedQuestionDoc;
    };
    await before("kept at Next");
    await w.service.finish(ana.who, ana.binding, { kind: "CLARIFY", readLine: SAVED_Q, clarify: WITH_OUTCOME });
    await before("the questions came");
    await w.service.finish(ana.who, ana.binding, { ...listsFor(ana, [1], ASKED_FOR), ended: false, angles: ANGLES } as SavedQuestionFinished);
    const stored = await before("the first list came");
    expect(stored.reading).not.toHaveProperty("asked_for");
    const served = await ana.read(id);
    expect(served.state).toBe("READY");
    expect(readingOf(served)).toMatchObject({ asked_for: ASKED_FOR, unfinished: { lists_ended: false } });
    expect((served.doc as SavedQuestionDoc).page).not.toHaveProperty("kept_by_server");
    // A server that stopped is followed by another, which writes the copy before it asks.
    expect(await w.service.takeUp(ana.who, ana.binding, id, new Date(Date.now() + STOPPED_READING.quietMs + 5_000))).toMatchObject({ askedFor: ASKED_FOR });
    await before("taken up");
    // The page saves its own next change, and cannot write the server's part, in either place.
    const { revision, doc } = await ana.read(id) as { revision: number; doc: SavedQuestionDoc };
    await w.service.save(ana.who, id, { revision, doc: { ...doc, page: { ...doc.page, width: 3, kept_by_server: { asked_for: OTHERWISE } } } }, ana.gate);
    await before("saved by the page");
    expect(readingOf(await ana.read(id))).toMatchObject({ asked_for: ASKED_FOR, unfinished: { lists_ended: false } });
    await w.service.finish(ana.who, ana.binding, menuFor(ana, ASKED_FOR));
    await before("the paths came");
    expect(readingOf(await ana.read(id))).toMatchObject({ asked_for: ASKED_FOR, menu: { menu: { revision: expect.any(Number) } } });
    const made = await w.service.create(ana.who, { doc: { ...doc, page: { ...doc.page, kept_by_server: { asked_for: OTHERWISE } } } }, ana.gate);
    expect(readingOf(await ana.read(made.id)).asked_for).toBeUndefined();
    expect(w.reported).toEqual([]);
  });
});

/**
 * Stage 1 repairs, Task 4a: through POST /v1/asks/clarify over a real connection, which the page closes while the AI still writes. The reply is
 * let out by hand after what the person did meanwhile, so no 40 seconds pass here (ask-clarify.test.ts measures the times).
 */
describe("a clarifying answer that comes after the page has gone", () => {
  const ANA = testHttpIdentity("saved-questions-finish-ana");
  const BASE = "/v1/account/saved-questions";
  const REPLY = { questions: [{ text: "Until when?", answers: ["Until 2030", "Until 2050"] }], purpose: { text: "What do you want the answer for?", answers: ["To vote on it", "To write about it"] } };

  async function site() {
    const who: SavedPerson = { ownerRef: ANA.authenticated.ownerRef, userId: ANA.authenticated.userId };
    const signs = savedSigner(KEY, who);
    const users = new MemoryUserDekStore();
    await users.store(who.userId, generateDek());
    const service = createSavedQuestionService({ store: new FakeSavedQuestionStore(() => new Date()), keys: new MemorySavedQuestionKeyStore(users), key: KEY, report: () => undefined });
    const persons: AskClarifyChargeEntry[] = [];
    const sites: LanguageCheckSpendEntry[] = [];
    let answer!: () => void;
    const written = new Promise<void>((done) => { answer = done; });
    let reached!: () => void;
    const sent = new Promise<void>((done) => { reached = done; });
    const askClarify = createAskClarify({ limits: { perHour: 11, perDay: 22 }, clock: () => new Date(), report: () => undefined, reserve: async () => undefined,
      transportFor: (onUsage) => async () => {
        reached();
        await written;
        await onUsage({ inputTokens: 700, outputTokens: 90, projected: false });
        return JSON.stringify(REPLY);
      },
      record: async (entry) => { persons.push(entry); }, recordSite: async (entry) => { sites.push(entry); } });
    const view: AdmissionView = Object.freeze({ registerVersion: SAVED_ACTIVE, modelScorecardInForce: false });
    const api = buildApi({
      application: { submit: async () => ({ run_ref: "11111111-1111-4111-8111-111111111111", status: "QUEUED" as const }), readRunAnswer: async () => null } as unknown as AskApplication,
      sessions: { ...testSessionApplication([ANA]), readSensitiveDataConsent: async () => "given" as const }, allowedOrigin: TEST_APP_ORIGIN,
      questionCheck: { check: async () => ({ outcome: "PASS" as const }) }, startStepKey: KEY, admissionView: async () => view, savedQuestions: service, askClarify
    } as never);
    await api.listen({ port: 0, host: "127.0.0.1" });
    const { port } = api.server.address() as AddressInfo;
    const send = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) => api.inject({ method, url,
      headers: testSessionHeaders(ANA, method !== "GET"), ...(payload === undefined ? {} : { payload: payload as never }) });
    const kept = savedDocOf(signs, { menu: null, late: [] });
    const made = await send("POST", BASE, { doc: { ...kept, reading: { ...kept.reading, end: "LEFT_EARLY" } } });
    expect(made.statusCode, made.body).toBe(201);
    const id = made.json<{ id: string }>().id;
    /** The page asks, and closes its connection while the AI writes. */
    const askAndLeave = async (): Promise<void> => {
      const body = JSON.stringify({ question_line: SAVED_Q });
      const page = httpRequest({ host: "127.0.0.1", port, method: "POST", path: "/v1/asks/clarify",
        headers: { ...testSessionHeaders(ANA, true), "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) } });
      page.on("error", () => undefined);
      page.end(body);
      await sent;
      page.destroy();
      await new Promise((done) => setTimeout(done, 50));
    };
    return { api, send, id, signs, askAndLeave, answer, persons, sites };
  }

  it("the kept question is still there: it takes the answer, and the person pays for it once", async () => {
    const s = await site();
    try {
      await s.askAndLeave();
      s.answer();
      await vi.waitFor(() => { expect(s.persons).toHaveLength(1); });
      expect(s.sites).toEqual([]);
      expect(s.persons[0]).toMatchObject({ ownerRef: ANA.authenticated.ownerRef, inputTokens: 700, outputTokens: 90 });
      const read = (await s.send("GET", `${BASE}/${s.id}`)).json<{ doc: SavedQuestionDoc }>();
      expect(read.doc.reading.clarify).toMatchObject({ source: "AI", purpose: REPLY.purpose });
    } finally {
      await s.api.close();
    }
  });

  it.each(["the debate was started at 20 seconds", "the words were changed", "the question was deleted"])(
    "%s and the answer comes at 40: the person's quota at 0, the site's record at 1", async (what) => {
      const s = await site();
      try {
        await s.askAndLeave();
        if (what === "the debate was started at 20 seconds") {
          const ask: AskRequest = { question_line: SAVED_Q, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:start", composition_budget_tier: "low",
            depth_params: { depth: 1 }, decision_scope: "start from a saved question", as_of: "2026-12-24T00:00:00.000Z", steering_presets: [], plan_tier: "premium",
            steering_annotations: [], purpose_lines: { answers: [{ question: "Until when?", answer: "Until 2050" }] } };
          const started = await s.send("POST", "/v1/asks", { ...ask, saved_question_id: s.id });
          expect(started.statusCode, started.body).toBe(202);
        } else if (what === "the words were changed") {
          const other = savedDocOf(s.signs, { readLine: SAVED_OTHER_Q, check: { questionLine: SAVED_OTHER_Q }, menu: null, late: [] });
          const saved = await s.send("PUT", `${BASE}/${s.id}`, { revision: 1, doc: { ...other, reading: { ...other.reading, end: "LEFT_EARLY" } } });
          expect(saved.statusCode, saved.body).toBe(200);
        } else {
          const gone = await s.send("DELETE", `${BASE}/${s.id}`);
          expect(gone.statusCode, gone.body).toBeLessThan(300);
        }
        s.answer();
        await vi.waitFor(() => { expect(s.persons.length + s.sites.length).toBe(1); });
        expect(s.persons).toEqual([]);
        expect(s.sites).toEqual([expect.objectContaining({ providerRef: "language-check:anthropic:claude-haiku-5-5", inputTokens: 700, outputTokens: 90 })]);
        if (what === "the words were changed") {
          expect((await s.send("GET", `${BASE}/${s.id}`)).json<{ doc: SavedQuestionDoc }>().doc.reading.clarify).toBeNull();
        }
      } finally {
        await s.api.close();
      }
    });
});
