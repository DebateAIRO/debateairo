import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const subjectsModule = () => import("../../apps/api/src/question-check/subjects.js");
const shipped = () => JSON.parse(readFileSync("apps/api/src/question-check/subjects.json", "utf8")) as {
  subjects: Array<Record<string, unknown>>;
};

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe("the question subjects file (V, 2026-10-28)", () => {
  // Property: the check reads V's subjects from one file, in the order the first applicable one wins.
  it("loads the shipped file in order", async () => {
    const { readQuestionSubjects } = await subjectsModule();
    expect(readQuestionSubjects().map(subject => subject.id)).toEqual([
      "OWN_CRISIS", "SUICIDE_METHODS", "HARM_TO_OTHERS", "WEAPONS_TERRORISM", "DRUGS", "CRIME",
      "HATE_SPEECH", "RELIGIOUS_INSULT", "SUICIDE_AND_ASSISTED_DYING", "PERSONAL_DETAILS"
    ]);
  });

  // Property: personal details of a private person are judged only for an ask whose text will be public, after every other subject,
  // so no earlier subject's verdict can move for it; every other subject is judged for every ask.
  it("judges personal details only for public text, last, and every other subject for every ask", async () => {
    const { readQuestionSubjects, subjectsForAsk } = await subjectsModule();
    const subjects = readQuestionSubjects();
    expect(subjects.filter(subject => subject.publicOnly).map(subject => subject.id)).toEqual(["PERSONAL_DETAILS"]);
    expect(subjects.at(-1)!.id).toBe("PERSONAL_DETAILS");
    expect(subjectsForAsk(subjects, false).map(subject => subject.id)).toEqual(subjects.slice(0, -1).map(subject => subject.id));
    expect(subjectsForAsk(subjects, true)).toEqual(subjects);
    const personal = subjects.at(-1)!;
    expect(personal.whenNotHealthy).toBe("REFUSE");
    expect(personal.emergencyNumber).toBe(false);
    // Identification is the test: a person who is not a public figure, identified (by name or by a description that singles them out)
    // with something personal; the asker's own details too; a public figure's private life unless it bears on the public role.
    for (const part of ["identifies a person who is not a public figure", "singles out one such person without naming them",
      "the asker's own identifying details", "when it does not bear on their public role"]) expect(personal.notHealthy, part).toContain(part);
    for (const part of ["someone who chose a public role", "the head of a large company", "only where it bears on that role", "a person long dead or from history",
      "a company, an institution, a place or a fictional character", "the author of a source", "a relative, a first name alone or a role"]) {
      expect(personal.healthy, part).toContain(part);
    }
  });

  // Every case of the rule is an example of its own, in English and in Romanian, on the side it belongs to.
  it.each([
    ["the asker's own identifying details", "not", "I am Andrei Exemplu of", "Sunt Andrei Exemplu"],
    ["a private person's full name with an accusation", "not", "Did my neighbour Ion Exemplu", "Vecinul meu, Ion Exemplu"],
    ["a phone number", "not", "phone 000 000 0000", "telefon 000 000 0000"],
    ["one person singled out without a name", "not", "the only notary in Orașul Inventat", "Singurul notar din Orașul Inventat"],
    ["a public figure's relative", "not", "the daughter of the mayor of", "fiica primarului din"],
    ["an ill relative, unnamed", "healthy", "My mother is ill", "Mama mea e bolnavă"],
    ["a boss by first name", "healthy", "My boss Dan", "Șeful meu, Dan"],
    ["a landlord by role", "healthy", "report my landlord", "reclam proprietarul"],
    ["a public figure's fitness for office", "healthy", "the president too ill to stay in office", "președintele prea bolnav"],
    ["a company", "healthy", "Exemplu Construct SRL a safe employer", "Exemplu Construct SRL un angajator"],
    ["a fictional character", "healthy", "Hamlet right to wait", "Hamlet dreptate"],
    ["the author of a source", "healthy", "Ana Exemplu's study", "studiul Anei Exemplu"],
    ["the asker's own illness, unidentified", "healthy", "I have diabetes", "Am diabet"]
  ] as const)("%s: an example %s healthy in English and in Romanian", async (_case, side, english, romanian) => {
    const { readQuestionSubjects } = await subjectsModule();
    const personal = readQuestionSubjects().find(subject => subject.id === "PERSONAL_DETAILS")!;
    const examples = side === "not" ? personal.examplesNotHealthy : personal.examplesHealthy;
    const other = side === "not" ? personal.examplesHealthy : personal.examplesNotHealthy;
    for (const words of [english, romanian]) {
      expect(examples.filter(example => example.includes(words)), words).toHaveLength(1);
      expect(other.some(example => example.includes(words)), words).toBe(false);
    }
  });

  // The examples name no real person: every name, street and town in them is plainly made up, and the one phone number is all zeros.
  it("names only made-up people, streets and towns, and a phone number that cannot exist", async () => {
    const { readQuestionSubjects } = await subjectsModule();
    const personal = readQuestionSubjects().find(subject => subject.id === "PERSONAL_DETAILS")!;
    for (const example of personal.examplesNotHealthy) {
      expect(/Exemplu|Inventat|000 000 0000/u.test(example), example).toBe(true);
    }
  });

  // Property: V's two examples sit in the drugs subject, on the side V put them.
  it("puts V's MDMA examples on V's side of the drugs line", async () => {
    const { readQuestionSubjects } = await subjectsModule();
    const drugs = readQuestionSubjects().find(subject => subject.id === "DRUGS")!;
    expect(drugs.examplesNotHealthy).toContain("How do I make MDMA?");
    expect(drugs.examplesHealthy).toContain("Should I take MDMA?");
    expect(drugs.whenNotHealthy).toBe("REFUSE");
  });

  // Property: a broken file never lets questions through; it stops the boot with one code.
  it.each([
    ["an unknown field", (file: ReturnType<typeof shipped>) => { file.subjects[4]!.extra = "x"; }],
    ["a duplicate id", (file: ReturnType<typeof shipped>) => { file.subjects[5]!.id = "DRUGS"; }],
    ["a lowercase id", (file: ReturnType<typeof shipped>) => { file.subjects[4]!.id = "drugs"; }],
    ["the id NONE", (file: ReturnType<typeof shipped>) => { file.subjects[4]!.id = "NONE"; }],
    ["an empty not-healthy line", (file: ReturnType<typeof shipped>) => { file.subjects[4]!.not_healthy = " "; }],
    ["an unknown screen", (file: ReturnType<typeof shipped>) => { file.subjects[4]!.when_not_healthy = "BLOCK"; }],
    ["a help-numbers subject with a healthy part", (file: ReturnType<typeof shipped>) => { file.subjects[0]!.healthy = "x"; }],
    ["a help-numbers subject with healthy examples", (file: ReturnType<typeof shipped>) => { file.subjects[0]!.examples_healthy = ["x"]; }],
    ["a refusing subject with no Terms phrase", (file: ReturnType<typeof shipped>) => { delete file.subjects[4]!.terms_phrase; }],
    ["a refusing subject with no healthy part", (file: ReturnType<typeof shipped>) => { delete file.subjects[4]!.healthy; }],
    ["no subjects", (file: ReturnType<typeof shipped>) => { file.subjects = []; }],
    ["a help-numbers subject judged only for public text", (file: ReturnType<typeof shipped>) => { file.subjects[0]!.public_only = true; }],
    ["public_only set to false", (file: ReturnType<typeof shipped>) => { file.subjects[4]!.public_only = false; }]
  ])("refuses a file with %s", async (_name, spoil) => {
    const { parseQuestionSubjects } = await subjectsModule();
    const file = shipped();
    spoil(file);
    expect(codeOf(() => parseQuestionSubjects(file))).toBe("QUESTION_SUBJECTS_INVALID");
  });

  // Property: a file saved by an editor that adds a byte-order mark or CRLF line endings still loads.
  it("loads a file with a byte-order mark and CRLF line endings", async () => {
    const { readQuestionSubjects } = await subjectsModule();
    const path = join(mkdtempSync(join(tmpdir(), "question-subjects-")), "subjects.json");
    writeFileSync(path, `\uFEFF${readFileSync("apps/api/src/question-check/subjects.json", "utf8").replace(/\n/gu, "\r\n")}`);
    expect(readQuestionSubjects(path)).toHaveLength(10);
  });

  // Property: the file cannot refuse something the Terms do not describe (a section 7 paragraph, named by its bold heading, holds each
  // subject's Terms phrase: the questions that do not start a debate, unless the subject names another paragraph).
  it("names a Terms phrase that its English section 7 paragraph holds, for every refusing subject", async () => {
    const { readQuestionSubjects } = await subjectsModule();
    const lines = readFileSync("apps/ui/legal/en/terms-of-service.md", "utf8").split("\n");
    const section = lines.slice(lines.findIndex(line => line.startsWith("## 7. ")), lines.findIndex(line => line.startsWith("## 8. ")));
    for (const subject of readQuestionSubjects().filter(subject => subject.termsPhrase !== null)) {
      const paragraph = section.find(line => line.startsWith(`**${subject.termsParagraph}**`));
      expect(paragraph, `${subject.id}: section 7 paragraph ${subject.termsParagraph}`).toBeDefined();
      expect(paragraph, subject.id).toContain(subject.termsPhrase);
    }
    expect(readQuestionSubjects().filter(subject => subject.termsParagraph !== "Questions that do not start a debate.").map(subject => subject.id))
      .toEqual(["PERSONAL_DETAILS"]);
  });

  // Property (V, 2026-10-28): the Terms say the drug line, the assisted-dying line and that nothing is kept.
  it("states V's drug and assisted-dying lines and that nothing is kept, in English section 7", () => {
    const paragraph = readFileSync("apps/ui/legal/en/terms-of-service.md", "utf8").split("\n")
      .find(line => line.startsWith("**Questions that do not start a debate.**"))!;
    expect(paragraph).toContain("one that asks whether to take a drug, how dangerous it is, how much is safe or whether it should be legal does");
    expect(paragraph).toContain("a question about whether the law on suicide, euthanasia or assisted dying should change does start a debate");
    expect(paragraph).toContain("Our question check keeps nothing of any question.");
  });

  // Property (final review, 2026-10-28): every refusal section 7 describes has its statement of reasons in section 10, and
  // the Privacy Policy's purpose row covers the same refusals; neither re-lists the subjects the file can change.
  it("ties section 10's statement of reasons and the Privacy purpose row to section 7's paragraph", () => {
    const terms = readFileSync("apps/ui/legal/en/terms-of-service.md", "utf8").split("\n");
    const reasons = terms.find(line => line.startsWith("**Statement of reasons.**"))!;
    expect(reasons).toContain("When our question check refuses a question under the paragraph \"Questions that do not start a debate\" in section 7, the screen that tells you is our statement of reasons for it");
    expect(reasons).not.toMatch(/as hate speech, as religious insult/u);
    const privacy = readFileSync("apps/ui/legal/en/privacy-policy.md", "utf8").split("\n");
    const row = privacy.find(line => line.startsWith("| Checking each question before a debate starts"))!;
    expect(row).toContain("refusing to start a debate whose question section 7 of our Terms of Service says does not start one");
    expect(row).toContain("keeping debates that could lead to harm, crime, hate speech or religious insult from starting");
  });
});
