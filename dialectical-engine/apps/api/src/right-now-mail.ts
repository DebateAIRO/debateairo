import type { GateName, RightNowChange, RightNowCompany, RightNowMailKind } from "@debateai/contract";
import type { PostgresRightNowRepository, RightNowFacts } from "@debateai/db";
import type { NoticeBlock, NoticeWords } from "@debateai/mail-templates";
import { exhaustive } from "@debateai/kernel";
import { randomUUID } from "node:crypto";
import type { TemplatedMailChannel } from "./mail-channel.js";
import { WEB_SEARCH_GATE, ableToAnswer, callsOf, gateInUse, plansThatStart, plansThatStartWithOne, rightNowChangesOf, rightNowCompanyOf, type RightNowLineUp } from "./right-now.js";

/**
 * The team's emails about debates that wait for AIs: the early one about a company's daily limit, the ones at ten minutes, at an hour and
 * once a day while it lasts, and the all clear. Each is a function from the counts of the moment to the mail; none reads a clock, a gate
 * or the database, and none decides WHEN to send. Company names, counts, times and codes: never a question, a person or a debate.
 *
 *   const facts = alarmFactsOf(await repository.read(now, alarmReadFrom(now)), lineUp, now, resetsAt);
 *   await sendRightNowMail(channel, to, tenMinutesMail(facts, publicAppUrl));
 *   await repository.noteMail("TEN_MINUTES", now);
 */
const MINUTE = 60_000;
const NAMES: Readonly<Record<GateName, string>> = Object.freeze({
  deepinfra: "DeepInfra", anthropic: "Anthropic", perplexity: "Perplexity", nanogpt: "NanoGPT", openai: "OpenAI"
});
const PLAN_NAMES = Object.freeze({ free: "Free", premium: "paid" } as const);
type Plan = keyof typeof PLAN_NAMES;

/**
 * What the emails say while a new debate has one company's AIs only: it waits for the others, or its person chooses to start with that one.
 * These words stand here alone, so that they can be changed in one place. While no company answers, the other words are the true ones.
 */
export const ONE_COMPANY_WORDS = Object.freeze({
  /** After "New debates", or "New debates on the Free plan". */
  cannot: "have to wait or start with one company",
  only: (company: string): string => `Only one company answers, ${company}.`,
  choice: "A new debate waits for the others, unless its person chooses to start with one company.",
  /** After "New debates on the paid plans have only one:". */
  each: "each waits for the others, unless its person chooses to start with one company.",
  line: "Debates that wait start when two companies answer.",
  until: (reset: string): string => `have to wait until ${reset}, when the limit starts again, or start with one company`
});

export type RightNowWords = Readonly<{ subject: string; headline: string; blocks: readonly NoticeBlock[] }>;
export type RightNowMail = RightNowWords & Readonly<{ kind: RightNowMailKind }>;

export type AlarmCompany = Readonly<{
  name: string;
  /** Calls before the trouble began and in the last ten minutes; `before` is null when the counts do not reach that far back. */
  before: Readonly<{ answered: number; not_answered: number }> | null;
  now: Readonly<{ answered: number; not_answered: number }>;
}> & RightNowCompany;

export type AlarmFacts = Readonly<{
  at: Date;
  resetsAt: Date;
  waiting: Readonly<{ debates: number; digs: number; people: number; oldestMinutes: number | null }>;
  trend: "GROWING" | "SHRINKING" | "STEADY";
  /** How many waited at the end of a minute, null where that minute was not counted. */
  waitingAt: (at: Date) => number | null;
  lineSince: Date | null;
  mostWaiting: number;
  /** Every company the site can ask, the ones that do not answer first; without a gate that is not in use. */
  companies: readonly AlarmCompany[];
  windows: Readonly<{ before: readonly [Date, Date]; now: readonly [Date, Date] }>;
  plans: readonly Plan[];
  /** The plans whose debates could start if exactly these companies answered. */
  startsWith: (answering: readonly GateName[]) => readonly Plan[];
  /** The plans whose debates could then start with one company only, if their person chooses so. */
  startsWithOne: (answering: readonly GateName[]) => readonly Plan[];
  /** Every change the counts hold, oldest first. */
  changes: readonly RightNowChange[];
  lastUpload: Date | null;
  /** The first alarm email of this line, and how many waited then. */
  firstMail: Readonly<{ at: Date; waiting: number | null }> | null;
}>;

/** How far back an alarm email's counts are read: a line can last longer than the page's one hour. */
export const alarmReadFrom = (now: Date): Date => new Date(now.getTime() - 26 * 60 * MINUTE);

const floorTo = (at: number, minutes: number): number => Math.floor(at / (minutes * MINUTE)) * minutes * MINUTE;

/** The counts of the moment as an alarm email needs them. `waiting` replaces the last minute's count with a fresher one. */
export function alarmFactsOf(facts: RightNowFacts, lineUp: RightNowLineUp, now: Date, resetsAt: Date, waiting?: AlarmFacts["waiting"]): AlarmFacts {
  const asOf = facts.as_of === null ? floorTo(now.getTime(), 1) : new Date(facts.as_of).getTime();
  const from = alarmReadFrom(now).getTime();
  const line = new Map(facts.line.map((point) => [new Date(point.minute).getTime(), point.waiting]));
  const earliest = facts.line.length === 0 ? asOf : new Date(facts.line[0]!.minute).getTime();
  const counted = facts.waiting.find((row) => row.reason === "AIS");
  const waits = waiting ?? { debates: counted?.debates ?? 0, digs: counted?.digs ?? 0, people: counted?.people ?? 0,
    oldestMinutes: counted?.oldest_seconds == null ? null : Math.floor((counted.oldest_seconds * 1000 + now.getTime() - asOf) / MINUTE) };
  const total = waits.debates + waits.digs;
  const order = (company: GateName): number => lineUp.gates.indexOf(company);
  const companies = facts.gates.filter((gate) => order(gate.gate as GateName) >= 0)
    .map((gate) => rightNowCompanyOf(facts, gate, lineUp, asOf, resetsAt.getTime())).filter((company) => company.in_use);
  const troubles = companies.filter((company) => company.kind === "AI" && !ableToAnswer(company.status) && company.since !== null).map((company) => new Date(company.since!).getTime());
  const nowTo = floorTo(now.getTime(), 5), beforeTo = floorTo(Math.min(nowTo - 10 * MINUTE, ...troubles), 5);
  const windows = { before: [new Date(beforeTo - 30 * MINUTE), new Date(beforeTo)], now: [new Date(nowTo - 10 * MINUTE), new Date(nowTo)] } as const;
  const stretch = (gate: string, [start, end]: readonly [Date, Date]) => {
    const { answered, not_answered } = callsOf(facts, gate, start.getTime(), end.getTime());
    return { answered, not_answered };
  };
  const changes = rightNowChangesOf(facts, lineUp.gates.filter((gate) => gateInUse(lineUp, gate)), from);
  const started = [...changes].reverse().find((change) => change.kind === "LINE_STARTED");
  const lineSince = started === undefined ? null : new Date(started.at);
  const ofLine = facts.line.filter((point) => lineSince !== null && new Date(point.minute) >= lineSince).map((point) => point.waiting);
  const first = facts.mails.find((mail) => mail.kind === "TEN_MINUTES" && (lineSince === null || new Date(mail.at) >= lineSince));
  const earlier = line.get(floorTo(now.getTime(), 1) - 10 * MINUTE);
  const waitingAt = (at: Date): number | null => line.get(floorTo(at.getTime(), 1)) ?? null;
  return {
    at: now, resetsAt, waiting: waits,
    trend: earlier === undefined || earlier === total ? "STEADY" : earlier < total ? "GROWING" : "SHRINKING",
    waitingAt, lineSince, mostWaiting: Math.max(total, ...ofLine),
    companies: companies.map((company) => ({ ...company, name: NAMES[company.company],
      before: windows.before[0].getTime() < earliest ? null : stretch(company.company, windows.before), now: stretch(company.company, windows.now) }))
      .sort((a, b) => Number(a.kind === "WEB_SEARCH") - Number(b.kind === "WEB_SEARCH") || rank(a) - rank(b) || order(a.company) - order(b.company)),
    windows, plans: lineUp.plans.map(({ plan }) => plan),
    startsWith: (answering) => plansThatStart(facts, lineUp, new Set(answering)),
    startsWithOne: (answering) => plansThatStartWithOne(facts, lineUp, new Set(answering)),
    changes, lastUpload: facts.minute?.release_since == null ? null : new Date(facts.minute.release_since),
    firstMail: first === undefined ? null : { at: new Date(first.at), waiting: waitingAt(new Date(first.at)) }
  };
}
/** What the team can act on comes first, then the companies that may come back by themselves, then the ones that answer. */
const rank = (company: RightNowCompany): number =>
  company.status === "AT_LIMIT" ? 0 : company.status === "GATE_STOPPED" ? 1 : company.status === "GATE_CLOSED" || company.status === "GATE_SILENT" ? 2 : ableToAnswer(company.status) ? 4 : 3;

const CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Bucharest", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Bucharest", day: "numeric", month: "long" });
const clock = (at: Date | string): string => CLOCK.format(new Date(at));
/** "13:42", or "21 December, 13:42" when it was not today. */
const moment = (at: Date | string, now: Date): string => DAY.format(new Date(at)) === DAY.format(now) ? clock(at) : `${DAY.format(new Date(at))}, ${clock(at)}`;
const many = (count: number, one: string, more = `${one}s`): string => `${count} ${count === 1 ? one : more}`;
const list = (words: readonly string[], last = "and"): string => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)!}`;
const names = (companies: readonly AlarmCompany[], last = "and"): string => list(companies.map((company) => company.name), last);
const lasting = (minutes: number): string => {
  if (minutes < 60) return many(minutes, "minute");
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return `${hours === 1 ? "one hour" : `${hours} hours`}${rest === 0 ? "" : ` and ${many(rest, "minute")}`}`;
};
const paragraph = (...words: NoticeWords): NoticeBlock => ({ kind: "paragraph", words });
const heading = (title: string): NoticeBlock => ({ kind: "heading", title });
const button = (publicAppUrl: string): NoticeBlock => {
  const url = new URL("/admin/team", publicAppUrl);
  url.searchParams.set("tab", RIGHT_NOW_TAB);
  return { kind: "button", label: "See what is going on", url: url.toString() };
};
/** The Team page's tab with the same counts. */
export const RIGHT_NOW_TAB = "right-now";

const answeringOf = (facts: AlarmFacts): AlarmCompany[] => facts.companies.filter((company) => company.kind === "AI" && ableToAnswer(company.status));
const silentOf = (facts: AlarmFacts): AlarmCompany[] => facts.companies.filter((company) => company.kind === "AI" && !ableToAnswer(company.status));
const starts = (facts: AlarmFacts, companies: readonly AlarmCompany[]): readonly Plan[] => facts.startsWith(companies.map((company) => company.company));
const kindOfDebates = (facts: AlarmFacts, plans: readonly Plan[]): string =>
  plans.length === facts.plans.length ? "new debates" : `new debates on the ${list(plans.map((plan) => PLAN_NAMES[plan]))} ${plans.length === 1 && plans[0] === "free" ? "plan" : "plans"}`;
/** The plans of `stopped` whose debates can still start with one company, and the ones that cannot start at all. */
const parted = (facts: AlarmFacts, companies: readonly AlarmCompany[], stopped: readonly Plan[]): Readonly<{ one: readonly Plan[]; none: readonly Plan[] }> => {
  const withOne = facts.startsWithOne(companies.map((company) => company.company));
  return { one: stopped.filter((plan) => withOne.includes(plan)), none: stopped.filter((plan) => !withOne.includes(plan)) };
};
/** "new debates cannot start", or what their person can still do, for the plans that have too few companies. */
const cannotStart = (facts: AlarmFacts, companies: readonly AlarmCompany[], stopped: readonly Plan[]): string => {
  const { one, none } = parted(facts, companies, stopped);
  return [...(none.length === 0 ? [] : [`${kindOfDebates(facts, none)} cannot start`]), ...(one.length === 0 ? [] : [`${kindOfDebates(facts, one)} ${ONE_COMPANY_WORDS.cannot}`])].join(", and ");
};
const upper = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** "Alder at its limit", for a subject line. */
const shortly = (company: AlarmCompany): string => {
  switch (company.status) {
    case "AT_LIMIT": return `${company.name} at its limit`;
    case "TOO_SLOW": return `${company.name} slow`;
    case "BUSY": return `${company.name} busy`;
    case "FAILING": return `${company.name} failing`;
    case "GATE_STOPPED": return `${company.name}'s gate stopped`;
    case "GATE_CLOSED": return `${company.name}'s gate closed`;
    case "GATE_SILENT": return `${company.name}'s gate silent`;
    case "ANSWERING": case "NO_CALLS": case "NOT_IN_USE": return company.name;
    default: return exhaustive(company.status);
  }
};
/** "Alder is still at its limit for today", with `still` or without it. */
const stands = (company: AlarmCompany, still: boolean): string => {
  const is = still ? "is still" : "is", does = still ? "still does" : "does";
  switch (company.status) {
    case "AT_LIMIT": return `${company.name} ${is} at its limit for today`;
    case "TOO_SLOW": return `${company.name} ${does} not answer in time`;
    case "BUSY": return `${company.name} ${is} too busy to answer`;
    case "FAILING": return `${company.name} ${does} not answer`;
    case "GATE_STOPPED": return `${company.name}'s gate ${is} stopped`;
    case "GATE_CLOSED": return `${company.name}'s gate ${is} closed`;
    case "GATE_SILENT": return `${company.name}'s gate ${does} not answer the site`;
    case "ANSWERING": return `${company.name} answers`;
    case "NO_CALLS": return `nobody has asked ${company.name} lately`;
    case "NOT_IN_USE": return `${company.name}'s gate is not in use`;
    default: return exhaustive(company.status);
  }
};
const stateOf = (company: AlarmCompany, now: Date): string => {
  const since = company.since === null || company.status === "NOT_IN_USE" || ableToAnswer(company.status) ? "" : ` since ${moment(company.since, now)}`;
  switch (company.status) {
    case "AT_LIMIT": return `at its limit for today${since}`;
    case "TOO_SLOW": return `too slow${since}`;
    case "BUSY": return `too busy${since}`;
    case "FAILING": return `not answering${since}`;
    case "GATE_STOPPED": return `its gate has been stopped${since}`;
    case "GATE_CLOSED": return `its gate has been closed${since}`;
    case "GATE_SILENT": return `its gate has not answered the site${since}`;
    case "ANSWERING": return "answering";
    case "NO_CALLS": return "no calls lately";
    case "NOT_IN_USE": return "not in use";
    default: return exhaustive(company.status);
  }
};
/** How near its limit a gate is that has no room for its largest call: what is used for sure, and what the running calls may still take. */
const nearlyNote = ({ limit }: AlarmCompany): string => `It is nearly at its limit for today: ${limit.with_running_percent === limit.used_percent ? `it has used ${limit.used_percent}% of it.`
  : `it has used ${limit.used_percent}% of it, and up to ${limit.with_running_percent}% with the calls still running.`}`;
const noteOf = (company: AlarmCompany, facts: AlarmFacts, long: boolean): string | null => {
  const reset = clock(facts.resetsAt);
  switch (company.status) {
    case "AT_LIMIT": return long ? `Its limit is used up until it is raised or starts again at ${reset}.` : `The limit starts again at ${reset}.`;
    case "TOO_SLOW": return company.seconds.usual !== null && company.seconds.now !== null && company.seconds.now > company.seconds.usual
      ? `An answer usually takes ${many(company.seconds.usual, "second")}; now ${company.seconds.now}.` : `We cannot tell why ${company.name} does not answer in time.`;
    case "BUSY": return "It turns calls away because it is too busy.";
    case "FAILING": return `We cannot tell why ${company.name} does not answer.${company.limit.nearly ? ` ${nearlyNote(company)}` : ""}`;
    case "GATE_STOPPED": return company.stop_reason === null ? null : `The reason the gate gives: ${company.stop_reason}.`;
    case "GATE_CLOSED": return "The gate takes no calls outside its open hours or before it is switched on.";
    case "GATE_SILENT": return "The program that guards this company's limit does not answer. Look at the server.";
    case "ANSWERING": case "NO_CALLS": return company.limit.used_percent === null ? null
      : company.limit.nearly ? nearlyNote(company) : `It has used ${company.limit.used_percent}% of its limit for today.`;
    case "NOT_IN_USE": return null;
    default: return exhaustive(company.status);
  }
};
const changeWords = (change: RightNowChange): string | null => {
  const name = change.company === null ? "" : NAMES[change.company];
  switch (change.kind) {
    case "LIMIT_REACHED": return `${name} used up its limit for today.`;
    case "LIMIT_ROOM_AGAIN": return `${name} has room under its limit again.`;
    case "STOPPED_ANSWERING": return change.reason === "TOO_SLOW" ? `${name} stopped answering in time.` : change.reason === "BUSY" ? `${name} became too busy to answer.`
      : change.reason === "GATE_SILENT" ? `${name}'s gate stopped answering the site.` : change.reason === "GATE_CLOSED" ? `${name}'s gate closed.` : `${name} stopped answering.`;
    case "ANSWERING_AGAIN": return `${name} answers again.`;
    case "GATE_STOPPED": return `${name}'s gate stopped.`;
    case "GATE_REOPENED": return `${name}'s gate was reopened.`;
    case "UPLOAD": return "A new version of the site went up.";
    case "LIMIT_80": case "LINE_STARTED": case "LINE_EMPTY": case "EMAIL_SENT": case "NO_COUNTS": return null;
    default: return exhaustive(change.kind);
  }
};

/** The one or two sentences on what the counts say keeps debates waiting. */
function whyTheyWait(facts: AlarmFacts): string {
  const answering = answeringOf(facts), start = starts(facts, answering);
  if (facts.plans.length > 0 && start.length === facts.plans.length) return "By the last minute's counts, enough companies answer again, so the line should start by itself.";
  if (answering.length === 0) return "A debate needs two companies that answer. Now none does.";
  const stopped = facts.plans.filter((plan) => !start.includes(plan)), { one, none } = parted(facts, answering, stopped);
  if (answering.length === 1 && one.length === facts.plans.length) return `${ONE_COMPANY_WORDS.only(answering[0]!.name)} ${ONE_COMPANY_WORDS.choice}`;
  if (answering.length === 1 && start.length === 0 && one.length === 0) return `A debate needs two companies that answer. Now only ${answering[0]!.name} does.`;
  const now = `Now ${names(answering)} ${answering.length === 1 ? "answers" : "answer"}`;
  // One plan's AIs can all stand behind companies that fail while another plan's do not: each plan is told as it is.
  if (none.length > 0 && none.length < facts.plans.length) return `${now}, but ${kindOfDebates(facts, none)} have no company that answers.${one.length === 0 ? ""
    : ` ${upper(kindOfDebates(facts, one))} have only one: ${ONE_COMPANY_WORDS.each}`}`;
  if (none.length === 0) return `${now}, but ${kindOfDebates(facts, one)} have only one company that answers. ${ONE_COMPANY_WORDS.choice}`;
  return `A debate needs AIs from two makers that answer. ${now}, which is not enough for ${kindOfDebates(facts, stopped)}.`;
}

const act = (company: AlarmCompany): string | null => {
  switch (company.status) {
    case "AT_LIMIT": return `Raise ${company.name}'s limit for today.`;
    case "GATE_STOPPED": return `Look at why ${company.name}'s gate stopped, and reopen it.`;
    case "GATE_CLOSED": case "GATE_SILENT": return `Look at ${company.name}'s gate on the server.`;
    case "ANSWERING": case "NO_CALLS": case "TOO_SLOW": case "BUSY": case "FAILING": case "NOT_IN_USE": return null;
    default: return exhaustive(company.status);
  }
};

function whatYouCanDo(facts: AlarmFacts): NoticeBlock[] {
  const answering = answeringOf(facts), silent = silentOf(facts);
  const ours = silent.filter((company) => act(company) !== null), theirs = silent.filter((company) => act(company) === null);
  // The first of ours that alone lets debates start again; without one, all of ours are named.
  const enough = ours.find((company) => starts(facts, [...answering, company]).length === facts.plans.length);
  const first = enough === undefined ? ours : [enough];
  const words: (string | { bold: string })[] = [];
  if (first.length > 0) words.push({ bold: first.map((company) => act(company)).join(" ") });
  if (enough !== undefined) words.push(" Then the line starts by itself within a minute or two.");
  if (theirs.length > 0) words.push(`${words.length === 0 ? "Wait" : " Or wait"} for ${names(theirs, "or")}: the site keeps checking ${theirs.length === 1 ? "it" : "them"}.`);
  // The gate may be what holds these back; the counts cannot tell it from the company's own trouble, so it is said as a chance.
  const near = theirs.filter((company) => company.limit.nearly);
  if (near.length > 0) words.push(` ${names(near)} ${near.length === 1 ? "is" : "are"} also nearly at ${near.length === 1 ? "its limit" : "their limits"} for today: raising ${near.length === 1 ? "it" : "them"} may help.`);
  if (words.length === 0) words.push("Look at the page: every company answers, by the last minute's counts.");
  return [heading("What you can do"), paragraph(...words)];
}

/** The counts at `every`-minute marks before now, and now. */
function columns(facts: AlarmFacts, every: number, back: number): NoticeBlock {
  const now = facts.at.getTime(), last = floorTo(now - 1, every);
  const marks = Array.from({ length: back + 1 }, (_, index) => new Date(last - (back - index) * every * MINUTE));
  return { kind: "columns", points: [...marks.map((at) => ({ label: clock(at), value: facts.waitingAt(at) })), { label: clock(facts.at), value: facts.waiting.debates + facts.waiting.digs }] };
}

function whoAnswers(facts: AlarmFacts, long: boolean): NoticeBlock[] {
  const span = ([from, to]: readonly [Date, Date]): string => `${clock(from)}-${clock(to)}`;
  const companies = facts.companies.filter((company) => company.kind === "AI");
  if (companies.length === 0) return [];
  return [heading("Who answers: before, and now"), { kind: "answers", rows: companies.map((company) => ({
    name: company.name, state: stateOf(company, facts.at), note: noteOf(company, facts, long),
    calls: [...(company.before === null ? [] : [{ label: span(facts.windows.before), ...company.before }]), { label: span(facts.windows.now), ...company.now }]
  })) }];
}

function whatChanged(facts: AlarmFacts): NoticeBlock[] {
  const since = facts.at.getTime() - 3 * 60 * MINUTE;
  const rows = facts.changes.filter((change) => new Date(change.at).getTime() >= since)
    .flatMap((change) => { const words = changeWords(change); return words === null ? [] : [{ at: clock(change.at), words, kind: change.kind }]; }).slice(-6);
  const after = [
    ...(rows.some((row) => row.kind === "UPLOAD") ? [] : [facts.lastUpload === null ? "No upload in the last 3 hours." : `No upload since ${moment(facts.lastUpload, facts.at)}.`]),
    ...(rows.some((row) => row.kind === "GATE_STOPPED") ? [] : ["No gate was stopped."])
  ].join(" ");
  return [heading("What changed before this"), { kind: "moments", rows: rows.map(({ at, words }) => ({ at, words })), after: after === "" ? null : after }];
}

function waitingWords(facts: AlarmFacts): (string | { bold: string })[] {
  const { debates, digs, people, oldestMinutes } = facts.waiting;
  const kinds = list([...(debates > 0 || digs === 0 ? [many(debates, "debate")] : []), ...(digs > 0 ? [many(digs, "dig")] : [])]);
  return [{ bold: kinds }, ` ${debates + digs === 1 ? "is" : "are"} waiting, from ${many(people, "person", "people")}.`,
    ...(oldestMinutes === null ? [] : [" The oldest has waited ", { bold: lasting(oldestMinutes) }])];
}

function subjectWhy(facts: AlarmFacts): string {
  const answering = answeringOf(facts), silent = silentOf(facts);
  if (silent.length === 0) return "every AI company answers again";
  const causes = silent.map(shortly).join(", ");
  const said = answering.length === 0 ? "no AI company answers" : answering.length === 1 ? "only one AI company answers" : `${many(silent.length, "AI company does", "AI companies do")} not answer`;
  return `${said} (${causes})`;
}
/** A subject is one short line; the mail itself has every company. */
const subject = (words: string): string => words.length <= 200 ? words : `${words.slice(0, 197)}...`;

/** The email when the oldest debate or dig has waited ten minutes for AIs. */
export function tenMinutesMail(facts: AlarmFacts, publicAppUrl: string): RightNowMail {
  const answering = answeringOf(facts), start = starts(facts, answering), stopped = facts.plans.filter((plan) => !start.includes(plan));
  const trend = facts.trend === "GROWING" ? ", and the line is growing." : facts.trend === "SHRINKING" ? ", and the line is getting shorter." : ".";
  return {
    kind: "TEN_MINUTES",
    subject: subject(`${facts.waiting.debates + facts.waiting.digs} waiting: ${subjectWhy(facts)}`),
    headline: stopped.length === 0 ? "Debates are waiting for AIs" : upper(cannotStart(facts, answering, stopped)),
    blocks: [
      paragraph(...waitingWords(facts), ...(facts.waiting.oldestMinutes === null ? [] : [trend])),
      paragraph(whyTheyWait(facts)),
      ...whatYouCanDo(facts), button(publicAppUrl),
      heading("How many were waiting"), columns(facts, 5, 6),
      ...whoAnswers(facts, false), ...whatChanged(facts)
    ]
  };
}

function sinceTheFirst(facts: AlarmFacts): NoticeBlock[] {
  if (facts.firstMail === null) return [];
  const since = facts.changes.filter((change) => new Date(change.at) > facts.firstMail!.at).flatMap((change) => {
    const words = changeWords(change);
    return words === null || change.kind === "UPLOAD" ? [] : [`${clock(change.at)}: ${words}`];
  });
  if (since.length > 0) return [paragraph({ bold: "Since then:" }, ` ${since.slice(-4).join(" ")}`)];
  const silent = silentOf(facts);
  const still = list(silent.map((company) => stands(company, true)), "and");
  return [paragraph({ bold: "Nothing has changed since then." }, ...(still === "" ? [] : [` ${silent.length === 2 ? still.replace(" and ", ", and ") : still}.`]))];
}

function stillWaitingMail(facts: AlarmFacts, publicAppUrl: string, kind: "ONE_HOUR" | "DAILY"): RightNowMail {
  const silent = silentOf(facts), full = silent.filter((company) => company.status === "AT_LIMIT");
  const stoppedGates = silent.filter((company) => company.status !== "AT_LIMIT" && act(company) !== null);
  const theirs = silent.filter((company) => act(company) === null);
  const reset = clock(facts.resetsAt);
  const oldest = facts.waiting.oldestMinutes;
  const answering = answeringOf(facts), start = starts(facts, answering);
  // "Nothing starts" is true only while no plan has a company that answers.
  const nothing = start.length === 0 && parted(facts, answering, facts.plans).one.length === 0;
  const first = full.length > 0 ? `Raise ${full.length === 1 ? "that company's" : "one of those companies'"} limit or add another AI.`
    : stoppedGates.length > 0 ? `Look at ${list(stoppedGates.map((company) => `${company.name}'s`))} ${stoppedGates.length === 1 ? "gate" : "gates"} or add another AI.` : "Add another AI.";
  const quickest = full.length > 0
    ? `The quickest is ${list(full.map((company) => `${company.name}'s`), "or")} limit for today. If nobody raises it, the line can stay until ${reset}, when the limit starts again.`
    : stoppedGates.length > 0 ? stoppedGates.map((company) => act(company)).join(" ")
      : theirs.length > 0 ? `The site keeps checking ${names(theirs)}, and the line starts by itself when enough companies answer.` : "The line starts by itself when enough companies answer.";
  return {
    kind,
    subject: subject(kind === "ONE_HOUR" ? "ONE HOUR: debates are still waiting for AIs" : `STILL WAITING: debates have waited for AIs${oldest === null ? "" : ` for ${lasting(oldest)}`}`),
    headline: kind === "ONE_HOUR" ? "Still waiting after one hour" : `Still waiting${oldest === null ? "" : ` after ${lasting(Math.floor(oldest / 60) * 60)}`}`,
    blocks: [
      paragraph(...waitingWords(facts), ...(oldest === null ? [] : ["."]),
        ...(facts.firstMail === null || facts.firstMail.waiting === null ? [] : [` When the first email went out, ${facts.firstMail.waiting} ${facts.firstMail.waiting === 1 ? "was" : "were"} waiting.`])),
      ...sinceTheFirst(facts),
      heading("What you can do"),
      paragraph({ bold: `${first} ${nothing ? "Nothing starts until two companies answer." : ONE_COMPANY_WORDS.line}` }), paragraph(quickest), button(publicAppUrl),
      heading("How many were waiting"), columns(facts, 10, 5),
      ...whoAnswers(facts, true)
    ]
  };
}
/** The email when the oldest debate or dig has waited an hour for AIs. */
export const oneHourMail = (facts: AlarmFacts, publicAppUrl: string): RightNowMail => stillWaitingMail(facts, publicAppUrl, "ONE_HOUR");
/** The email of each further day the line lasts. */
export const dailyMail = (facts: AlarmFacts, publicAppUrl: string): RightNowMail => stillWaitingMail(facts, publicAppUrl, "DAILY");

/** The one email when the line is empty again. The caller sends it only where an alarm went out. */
export function allClearMail(facts: AlarmFacts, publicAppUrl: string): RightNowMail {
  const answering = answeringOf(facts), silent = silentOf(facts), start = starts(facts, answering);
  const emptied = [...facts.changes].reverse().find((change) => change.kind === "LINE_EMPTY");
  const ended = emptied !== undefined && (facts.lineSince === null || new Date(emptied.at) > facts.lineSince) ? new Date(emptied.at) : facts.at;
  const lasted = facts.lineSince === null ? [] : [` The line lasted ${lasting(Math.max(1, Math.round((ended.getTime() - facts.lineSince.getTime()) / MINUTE)))}, from ${moment(facts.lineSince, facts.at)} to ${moment(ended, facts.at)}. At most ${facts.mostWaiting} waited at once.`];
  return {
    kind: "ALL_CLEAR",
    subject: "All clear: nothing is waiting for AIs any more",
    headline: "Nothing is waiting for AIs any more",
    blocks: [
      paragraph("No debate and no dig is waiting for AIs now.", ...lasted),
      paragraph(silent.length === 0 ? "Every AI company answers. There is nothing you need to do."
        : `${upper(list(silent.map((company) => stands(company, true))))}. ${start.length === facts.plans.length ? `Debates start with ${names(answering)}.` : `For now ${cannotStart(facts, answering, facts.plans.filter((plan) => !start.includes(plan)))}.`}`),
      button(publicAppUrl),
      ...whoAnswers(facts, false)
    ]
  };
}

/**
 * The email about debates and digs that our own site makes wait, at ten minutes, at an hour and each further day. `usual`: all of them wait
 * because the day's limit is reached or every place is taken; for any other reason of the site's the mail does not name a cause.
 */
export function heldBySiteMail(waiting: AlarmFacts["waiting"], usual: boolean, publicAppUrl: string): RightNowWords {
  const total = waiting.debates + waiting.digs, one = total === 1;
  const kinds = list([...(waiting.debates > 0 ? [many(waiting.debates, "debate")] : []), ...(waiting.digs > 0 ? [many(waiting.digs, "dig")] : [])]);
  const title = `${total} waiting: held by our own site`;
  return { subject: title, headline: title, blocks: [
    paragraph({ bold: kinds }, ` ${one ? "is" : "are"} waiting, from ${many(waiting.people, "person", "people")}.`,
      ...(waiting.oldestMinutes === null ? [] : [" The oldest has waited ", { bold: lasting(waiting.oldestMinutes) }, "."]),
      ` ${one ? "It does" : "They do"} not wait for AIs: our own site holds ${one ? "it" : "them"}${usual ? ", because its limit for the day is reached or all its places are taken" : ""}.`),
    button(publicAppUrl)
  ] };
}

/** The one email when our own site holds nothing any more. The length is between the two times as they are shown. */
export function nothingHeldMail(line: Readonly<{ from: Date; to: Date; most: number }>, now: Date, publicAppUrl: string): RightNowWords {
  const minuteOf = (at: Date): number => Math.floor(at.getTime() / MINUTE);
  const title = "All clear: nothing is held by our own site any more";
  return { subject: title, headline: title, blocks: [
    paragraph(`No debate and no dig is held by our own site now. The line lasted ${lasting(Math.max(1, minuteOf(line.to) - minuteOf(line.from)))}, from ${moment(line.from, now)} to ${moment(line.to, now)}. At most ${line.most} waited at once.`),
    button(publicAppUrl)
  ] };
}

/** The early email: a company's gate has used 80% of its limit for the day. */
export function earlyLimitMail(facts: AlarmFacts, company: GateName, publicAppUrl: string): RightNowMail {
  const own = facts.companies.find((candidate) => candidate.company === company);
  if (own === undefined || own.limit.used_percent === null) throw new TypeError("RIGHT_NOW_MAIL_COMPANY_UNKNOWN");
  const reset = clock(facts.resetsAt);
  const { forecast } = own.limit;
  const runsOut = forecast.kind === "RUNS_OUT" && forecast.at !== null ? clock(forecast.at) : null;
  const total = facts.waiting.debates + facts.waiting.digs;
  const troubled = facts.companies.filter((candidate) => !ableToAnswer(candidate.status));
  const calm = total === 0 && troubled.length === 0
    ? "Nothing is waiting, and every company answers. This is only an early warning."
    : `${total === 0 ? "Nothing is waiting." : `${total} ${total === 1 ? "is" : "are"} waiting for AIs.`}${troubled.length === 0 ? " Every company answers." : ` ${upper(list(troubled.map((candidate) => stands(candidate, false))))}.`}`;
  const pace: NoticeWords = runsOut !== null ? [`At the pace of the last hour, ${own.name}'s limit is used up at about `, { bold: runsOut }, `. It starts again at ${reset}.`]
    : forecast.kind === "LASTS_THE_DAY" ? [`At the pace of the last hour, ${own.name}'s limit lasts until ${reset}, when it starts again.`]
      : [`There are not enough counts yet to say when ${own.name}'s limit is used up. It starts again at ${reset}.`];
  let after: string, choice: string;
  if (company === WEB_SEARCH_GATE) {
    after = " When it is used up, the AIs get no answers from the web search until then.";
    choice = " Or leave it: debates still start, without the web search.";
  } else {
    const rest = answeringOf(facts).filter((candidate) => candidate.company !== company);
    const start = starts(facts, rest), stopped = facts.plans.filter((plan) => !start.includes(plan));
    // The companies left whose failure would then stop debates.
    const needed = rest.filter((lost) => starts(facts, rest.filter((candidate) => candidate !== lost)).length < start.length);
    if (stopped.length > 0) {
      const { one, none } = parted(facts, rest, stopped), kinds = kindOfDebates(facts, stopped);
      after = one.length === 0 ? ` After that, ${kinds} wait.` : ` After that, ${cannotStart(facts, rest, stopped)}.`;
      choice = one.length === 0 ? ` If nobody raises it, ${kinds} wait until ${reset}, when the limit starts again.`
        : none.length === 0 ? ` If nobody raises it, ${kinds} ${ONE_COMPANY_WORDS.until(reset)}.` : ` If nobody raises it, that lasts until ${reset}, when the limit starts again.`;
    } else {
      const condition = needed.length === 0 ? "" : needed.length < rest.length ? `, as long as ${names(needed)} ${needed.length === 1 ? "answers" : "answer"}`
        : rest.length === 1 ? ", as long as it answers" : `, as long as ${rest.length === 2 ? "both" : "they all"} answer`;
      after = ` After that, debates still start with ${names(rest)}${condition}.`;
      // What follows from one more failure, said only as far as it is the same whichever of them fails.
      const then = new Set(needed.map((lost) => { const left = rest.filter((candidate) => candidate !== lost), still = starts(facts, left);
        return cannotStart(facts, left, start.filter((plan) => !still.includes(plan))); }));
      const follows = then.size === 1 ? [...then][0]! : "some new debates cannot start";
      choice = needed.length === 0 ? " Or leave it: debates go on without it."
        : ` Or leave it: then, if ${needed.length < rest.length || rest.length === 1 ? `${names(needed, "or")} fails too` : "only one more company fails"}, ${follows}.`;
    }
  }
  return {
    kind: "EARLY",
    subject: `${own.name} has used ${own.limit.used_percent}% of its limit for today`,
    headline: `${own.name} has used ${own.limit.used_percent}% of its limit for today`,
    blocks: [
      paragraph(calm), paragraph(...pace, ...(forecast.kind === "LASTS_THE_DAY" ? [] : [after])),
      heading("What you can do"),
      paragraph(forecast.kind === "LASTS_THE_DAY" ? "Nothing yet: at this pace the limit is enough for today." : `Raise ${own.name}'s limit for today${runsOut === null ? "" : ` before ${runsOut}`}.${choice}`),
      button(publicAppUrl)
    ]
  };
}

/** Hands one of these mails to the site's own mail program, for the team's mailbox. */
export async function sendRightNowMail(channel: Pick<TemplatedMailChannel, "sendTemplated">, to: string, mail: RightNowWords): Promise<void> {
  await channel.sendTemplated({ to, templateId: "AI_LINE_NOTICE", locale: "en", messageId: randomUUID(),
    params: { subject: mail.subject, headline: mail.headline, body: JSON.stringify(mail.blocks) } });
}

/**
 * Reads the counts, writes the email of this moment, sends it and notes it, so that the page's list of the day shows it. For the waiting
 * line's alarm: it decides when and how often, this decides nothing.
 */
export async function sendAlarmMail(input: Readonly<{
  repository: Pick<PostgresRightNowRepository, "read" | "noteMail">; channel: Pick<TemplatedMailChannel, "sendTemplated">; to: string; publicAppUrl: string;
  lineUp: RightNowLineUp; resetsAt: (now: Date) => Date; now: Date; kind: "TEN_MINUTES" | "ONE_HOUR" | "DAILY" | "ALL_CLEAR"; waiting?: AlarmFacts["waiting"];
}>): Promise<void> {
  const facts = alarmFactsOf(await input.repository.read(input.now, alarmReadFrom(input.now)), input.lineUp, input.now, input.resetsAt(input.now), input.waiting);
  const compose = { TEN_MINUTES: tenMinutesMail, ONE_HOUR: oneHourMail, DAILY: dailyMail, ALL_CLEAR: allClearMail }[input.kind];
  await sendRightNowMail(input.channel, input.to, compose(facts, input.publicAppUrl));
  await input.repository.noteMail(input.kind, input.now);
}
