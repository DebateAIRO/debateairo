/**
 * The About page's words that are NOT WRITTEN YET (owner, 3 Dec 2026: the page is "filled with filler text for now").
 *
 * Every string here is a slot, in English only: it says what belongs in its place, and it is no claim about the
 * company, the team or the product. That is why none of it is in the message catalogues: a slot is not translated into
 * 35 languages only to be thrown away. The page draws each one marked `lang="en"` and `data-placeholder`, so a reader
 * of another language (and a screen reader) is told it is English, and a test can count what is still to be written.
 *
 * To write the page: replace a slot here with a catalogue key (`legal.about.*`, in every language) in
 * `app/about/page.tsx`, and delete it from this file. When this file is empty, delete it, take `robots` off the page's
 * metadata, and open `/about` in the review window (deploy/preview-auth-dev/v1/MAIN-SITE.md), where it is closed on
 * purpose until then (tests/unit/main-site-review-window.test.ts). The full footer already links the page (owner,
 * 4 Dec 2026).
 */
export type AboutPerson = Readonly<{ name: string; role: string; line: string }>;
export type AboutStep = Readonly<{ when: string; title: string; text: string }>;

const person = (role: string): AboutPerson => Object.freeze({ name: "Name Surname", role, line: "Filler: one line on what this person does here." });

export const ABOUT_PLACEHOLDER = Object.freeze({
  lead: "Filler: one sentence that says who we are and why Dialectical Engine exists.",
  letter: Object.freeze({
    opening: "Filler: the opening of the letter. Two or three sentences on the moment we decided one confident answer from one AI was not good enough, told the way we would tell it to a friend.",
    idea: "Filler: what we did about it. A short paragraph on the idea of several AIs from different companies arguing a question from all sides, and why we think a person deserves to see where they disagree.",
    quote: "Filler: the one sentence about us we want you to remember.",
    people: "Filler: who we are. A paragraph on the team, where we work from, and what each of us cares about in this product.",
    promise: "Filler: what you can hold us to. A closing paragraph on how we handle mistakes, how to reach us, and what we will not do with your questions.",
    signedBy: "Name Surname and Name Surname",
    signedAs: "Founders, Dialectical Engine"
  }),
  founded: Object.freeze({ label: "Founded", value: "Year" }),
  promise: Object.freeze({
    title: "Filler: one thing we promise",
    text: "Filler: a sentence or two that states the promise plainly, with no small print."
  }),
  storyLead: "Filler: one line that sets up the story.",
  story: Object.freeze([
    Object.freeze({ when: "Year", title: "Filler: the idea", text: "Filler: one or two lines on how it started." }),
    Object.freeze({ when: "Year", title: "Filler: the first version", text: "Filler: one or two lines on what we built first." }),
    Object.freeze({ when: "Year", title: "Filler: the public Beta", text: "Filler: one or two lines on opening it to everyone." }),
    Object.freeze({ when: "Today", title: "Filler: where we are now", text: "Filler: one or two lines on what comes next." })
  ] satisfies AboutStep[]),
  teamLead: "Filler: one line on how many we are and how we work together.",
  team: Object.freeze([person("Founder"), person("Founder"), person("Engineering"), person("Design"), person("Research"), person("Support")])
});
