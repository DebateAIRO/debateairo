/**
 * The people the About page names. A name is the same in every language, so it is not catalogue text: the page draws
 * each one inside a <bdi>, which keeps the name's own letter order on a right-to-left page. A role is catalogue text
 * (`legal.about.role.*`), translated with the rest of the page.
 */
export type AboutRoleKey = "legal.about.role.founder" | "legal.about.role.engineer";
export type AboutPerson = Readonly<{ name: string; roleKey: AboutRoleKey }>;

/** The team, in the order the page lists it. */
export const ABOUT_PEOPLE: ReadonlyArray<AboutPerson> = Object.freeze([
  Object.freeze({ name: "Ștefan Nour", roleKey: "legal.about.role.founder" }),
  Object.freeze({ name: "Ciprian Dediță", roleKey: "legal.about.role.founder" }),
  Object.freeze({ name: "Vlad Miron", roleKey: "legal.about.role.engineer" })
] as const);

/** The two who sign the letter: the founders, in the team's order. */
export const ABOUT_FOUNDERS = Object.freeze(ABOUT_PEOPLE.filter((person) => person.roleKey === "legal.about.role.founder"));
