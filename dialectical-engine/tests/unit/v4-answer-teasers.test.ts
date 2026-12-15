import { describe, expect, it } from "vitest";
import { followShift, headingCutOf, teaserOf, TEASER_MARKS_MAX } from "../../apps/ui/lib/v4/answerTeasers.js";

/*
 * V 2026-12-09 (canvas "C. Focus: ring, knots and peek"): a long paragraph of the answer shows its first sentence; the rest opens
 * when the reader presses it. These are the two rules with no page in them: where a paragraph is cut, and how far the page follows
 * a paragraph that opens low in the window.
 */

const RO = "Un punct de plecare realist ar fi un acord restrâns: notificarea incidentelor grave legate de modelele avansate. "
  + "Verificarea ar putea fi făcută de un auditor independent, astfel încât statele să nu fie nevoite să își deschidă complet sistemele. "
  + "Un asemenea acord nu cere încredere deplină. Cere doar ca fiecare parte să poată vedea că cealaltă își respectă partea.";

describe("where a paragraph of the answer is cut", () => {
  it("shows the first sentence and keeps the rest, and the pieces put together are the paragraph, to the letter", () => {
    const cut = teaserOf(RO)!;
    expect(cut.first).toBe("Un punct de plecare realist ar fi un acord restrâns: notificarea incidentelor grave legate de modelele avansate. ");
    expect(cut.rest).toHaveLength(3);
    expect(cut.first + cut.rest.join("")).toBe(RO);
  });

  it("leaves a paragraph of one sentence whole", () => {
    expect(teaserOf("Rămân obiecții serioase, iar cele mai multe dintre ele privesc felul în care s-ar face verificarea.")).toBeNull();
  });

  it("leaves a paragraph whole when what it would hide is shorter than a line", () => {
    expect(teaserOf("Pragurile măsurabile sunt mai utile decât predicțiile calendaristice. Dar nu sunt suficiente.")).toBeNull();
  });

  it("does not cut after a title: the sentence goes on to its own end", () => {
    const text = "The committee led by Dr. Smith found that inspections without access to the weights reveal very little. "
      + "It also found that compute thresholds can be worked around by spreading the training across many smaller clusters. "
      + "Neither finding has been repeated by an independent group so far.";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("The committee led by Dr. Smith found that inspections without access to the weights reveal very little. ");
    expect(cut.first + cut.rest.join("")).toBe(text);
  });

  it("a short first sentence stands alone; a stub of a few letters takes the next sentence with it", () => {
    const rest = "Checking compute the way an arms treaty is checked does not seem to work, because it is sold widely and can be hidden by pooling. "
      + "Inspections without access to the weights show neither what a model can do nor what it is aimed at.";
    expect(teaserOf(`Serious objections remain. ${rest}`)!.first).toBe("Serious objections remain. ");
    expect(teaserOf(`Not so. ${rest}`)!.first).toBe("Not so. Checking compute the way an arms treaty is checked does not seem to work, because it is sold widely and can be hidden by pooling. ");
  });

  it("does not cut inside a reference to an article, a number or a pair of initials", () => {
    const text = "The duty to report comes from art. 5 of the draft, as J. R. Okafor reads it, and it applies above nr. 3 on the scale. "
      + "Everything else in the draft is voluntary, and a state can leave with twelve months of notice to the others. "
      + "That is why the critics call it a gentlemen's agreement.";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("The duty to report comes from art. 5 of the draft, as J. R. Okafor reads it, and it applies above nr. 3 on the scale. ");
  });

  it("cuts after a closing quote or bracket, and before an opening one", () => {
    const text = "Raportul spune că verificarea „nu poate fi făcută fără acces la ponderi”. "
      + "„Nimeni nu a arătat altceva”, adaugă autorii, care cer un organism independent cu drept de inspecție. "
      + "(Poziția lor nu este împărtășită de toate statele care au semnat.)";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("Raportul spune că verificarea „nu poate fi făcută fără acces la ponderi”. ");
    expect(cut.rest).toHaveLength(2);
  });

  it("cuts Chinese and Japanese text at their own full stops, where no space follows", () => {
    const text = "一个现实的起点是达成一项范围有限的协议，即通报与先进模型有关的严重事故。核查可以由独立审计机构进行，这样各国就不必完全开放自己的系统。"
      + "这样的协议并不要求完全的信任。它只要求每一方都能看到另一方在履行自己的承诺，而这一点是可以通过技术手段来确认的。";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("一个现实的起点是达成一项范围有限的协议，即通报与先进模型有关的严重事故。");
    expect(cut.first + cut.rest.join("")).toBe(text);
  });

  it("cuts text with no capital letters (Arabic, Hebrew, Hindi) at its full stops", () => {
    const text = "نقطة البداية الواقعية هي اتفاق محدود يقتصر على الإبلاغ عن الحوادث الخطيرة المرتبطة بالنماذج المتقدمة. "
      + "يمكن أن يتولى التحقق مدقق مستقل، حتى لا تضطر الدول إلى فتح أنظمتها بالكامل أمام الآخرين. هل يكفي ذلك؟ لا أحد يعرف بعد.";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("نقطة البداية الواقعية هي اتفاق محدود يقتصر على الإبلاغ عن الحوادث الخطيرة المرتبطة بالنماذج المتقدمة. ");
    expect(cut.rest.length).toBeGreaterThan(1);
    const hindi = "एक यथार्थवादी शुरुआत एक सीमित समझौता होगा जिसमें उन्नत मॉडलों से जुड़ी गंभीर घटनाओं की सूचना देना शामिल हो। "
      + "सत्यापन एक स्वतंत्र लेखा परीक्षक कर सकता है, ताकि देशों को अपनी प्रणालियाँ पूरी तरह खोलनी न पड़ें और फिर भी भरोसा बना रहे।";
    expect(teaserOf(hindi)!.rest).toHaveLength(1);
  });

  it("draws at most a few marks: a long rest is kept whole, in that many parts", () => {
    const sentences = Array.from({ length: 11 }, (_, at) => `Sentence number ${String(at + 1)} of this paragraph says one more thing about the agreement.`);
    const text = sentences.join(" ");
    const cut = teaserOf(text)!;
    expect(cut.rest).toHaveLength(TEASER_MARKS_MAX);
    expect(cut.first + cut.rest.join("")).toBe(text);
    // The parts are as even as ten sentences in four parts can be, the longer ones first.
    expect(cut.rest.map((part) => part.match(/Sentence number/gu)!.length)).toEqual([3, 3, 2, 2]);
  });

  it("cuts text written in Greek after its question mark, which is written as a semicolon", () => {
    const text = "Ένα ρεαλιστικό σημείο εκκίνησης είναι μια περιορισμένη συμφωνία. Αρκεί όμως αυτό; "
      + "Ο έλεγχος θα μπορούσε να γίνει από ανεξάρτητο ελεγκτή, ώστε τα κράτη να μη χρειαστεί να ανοίξουν πλήρως τα συστήματά τους.";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("Ένα ρεαλιστικό σημείο εκκίνησης είναι μια περιορισμένη συμφωνία. ");
    expect(cut.rest).toEqual(["Αρκεί όμως αυτό; ", "Ο έλεγχος θα μπορούσε να γίνει από ανεξάρτητο ελεγκτή, ώστε τα κράτη να μη χρειαστεί να ανοίξουν πλήρως τα συστήματά τους."]);
  });

  it("does not cut after a Greek letter and a semicolon in text that is not Greek: there the letter is a symbol and the mark a semicolon", () => {
    const text = "We measure the value of μ; then we compare it with what the older instruments found. "
      + "The two numbers differ by about one part in eleven thousand, which is more than either instrument's error allows.";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("We measure the value of μ; then we compare it with what the older instruments found. ");
    expect(cut.first + cut.rest.join("")).toBe(text);
  });

  it("keeps a line break inside the paragraph where it was", () => {
    const text = "The first sentence of this paragraph is long enough to stand alone as its teaser.\n"
      + "The second one comes after a single line break, which the page draws as a space, and it is long enough to be worth hiding.";
    const cut = teaserOf(text)!;
    expect(cut.first).toBe("The first sentence of this paragraph is long enough to stand alone as its teaser.\n");
    expect(cut.first + cut.rest.join("")).toBe(text);
  });
});

describe("how far the page follows a paragraph that opens low in the window", () => {
  const view = { top: 0, bottom: 800 };

  it("does not move when the paragraph fits", () => {
    expect(followShift({ top: 300, bottom: 560 }, view, 24)).toBe(0);
  });

  it("moves down by what hangs under the window's edge, so the end stays in view", () => {
    expect(followShift({ top: 600, bottom: 900 }, view, 24)).toBe(124);
  });

  it("never pushes the first sentence off the top: a paragraph taller than the window stops with its top in view", () => {
    expect(followShift({ top: 100, bottom: 1400 }, view, 24)).toBe(76);
    expect(followShift({ top: 24, bottom: 1400 }, view, 24)).toBe(0);
  });

  it("comes back up when the paragraph's top went above the window (one above it folded)", () => {
    expect(followShift({ top: -60, bottom: 200 }, view, 24)).toBe(-84);
  });

  it("counts a bar pinned to the window's edge as the edge", () => {
    expect(followShift({ top: 500, bottom: 760 }, { top: 56, bottom: 700 }, 24)).toBe(84);
    expect(followShift({ top: 60, bottom: 300 }, { top: 56, bottom: 700 }, 24)).toBe(-20);
  });
});

/*
 * V 2026-12-10: a panel's heading that is a whole answer (a path's line with no short label of its own) is not all in heading
 * type: its first sentence is the heading, the rest stands under it in paragraphs.
 */
describe("where a panel's heading is cut", () => {
  const LINE = "Nu există o dată credibilă la care să poți spune când ajungem la un viitor mai bun, așa că nu ar trebui să te bazezi pe un calendar. "
    + "Mai util este să urmărești semnale pe care le poți verifica acum. În cursa dintre China și SUA, concurența nu va dispărea. "
    + "Un punct de plecare realist ar fi un acord restrâns. Verificarea ar putea fi făcută de un auditor independent. "
    + "Din controlul armelor, merită preluate mecanismele, nu tratatele. Obligațiile ar trebui introduse treptat și extinse doar dacă funcționează. "
    + "Pragurile măsurabile sunt mai utile decât predicțiile calendaristice. Riscul depinde de context.";

  it("a short heading stays whole", () => {
    expect(headingCutOf("Mostly renewables, plus some nuclear")).toBeNull();
    expect(headingCutOf("A narrow agreement is possible. It can be checked. It needs little trust.")).toBeNull();
  });

  it("one long sentence stays whole: there is nowhere to cut it", () => {
    expect(headingCutOf(`${"A very long clause, and another one after it, ".repeat(12)}and then it ends.`)).toBeNull();
  });

  it("a whole answer: its first sentence, then paragraphs of about three sentences, every word kept in order", () => {
    const cut = headingCutOf(LINE)!;
    expect(cut.first).toBe("Nu există o dată credibilă la care să poți spune când ajungem la un viitor mai bun, așa că nu ar trebui să te bazezi pe un calendar.");
    expect(cut.paragraphs).toHaveLength(3);
    expect(cut.paragraphs[0]).toBe("Mai util este să urmărești semnale pe care le poți verifica acum. În cursa dintre China și SUA, concurența nu va dispărea. Un punct de plecare realist ar fi un acord restrâns.");
    expect([cut.first, ...cut.paragraphs].join(" ")).toBe(LINE);
  });

  it("a few sentences too long for a heading: the first, and the rest in even paragraphs", () => {
    const text = `A narrow agreement is possible. ${"It can be checked by an auditor both sides accept, without opening every system. ".repeat(4).trim()}`;
    const cut = headingCutOf(text)!;
    expect(cut.first).toBe("A narrow agreement is possible.");
    expect(cut.paragraphs).toHaveLength(2);
    expect([cut.first, ...cut.paragraphs].join(" ")).toBe(text);
  });

  it("the text's own paragraphs are kept", () => {
    const text = `First sentence here. Second sentence here.\n\n${"A sentence of its own paragraph, long enough to count. ".repeat(3).trim()}\n\nThe last one. And its end, which is long enough to push the whole text well past what a heading may hold, by a good margin of letters.`;
    const cut = headingCutOf(text)!;
    expect(cut.first).toBe("First sentence here.");
    expect(cut.paragraphs).toHaveLength(3);
    expect(cut.paragraphs[0]).toBe("Second sentence here.");
  });
});
