import { describe, expect, it } from "vitest";
import { renderMail } from "@debateai/mail-templates";
import { alarmFactsOf, allClearMail, dailyMail, earlyLimitMail, heldBySiteMail, nothingHeldMail, oneHourMail, sendAlarmMail, sendRightNowMail, tenMinutesMail, type AlarmFacts, type RightNowWords } from "../../apps/api/src/right-now-mail.js";
import { rightNowLineUpOf } from "../../apps/api/src/right-now-writer.js";
import { AFTERNOON_GATES, FULL, MODEL_OF, NEXT_MIDNIGHT, ROSTER, SEARCH, SLOW, WELL, afternoonFacts, afternoonGates, at } from "../support/rightNowAfternoon.js";

/**
 * The team's emails about debates that wait for AIs, word for word, from the scripted afternoon of tests/support/rightNowAfternoon.ts:
 * 12:55, 14:08 and 14:58. In them DeepInfra is the company at its limit, Anthropic the slow one and OpenAI the one that answers.
 */
const APP = "https://dezbatere.ro";
const lineUp = rightNowLineUpOf(afternoonGates(() => at("14:10")), { free: ROSTER, premium: ROSTER });
const factsAt = (clock: string): AlarmFacts => alarmFactsOf(afternoonFacts(clock), lineUp, at(clock), NEXT_MIDNIGHT);
const rendered = async (mail: RightNowWords) => {
  const sent: { to: string; templateId: string; locale: string; params: Readonly<Record<string, string>> }[] = [];
  await sendRightNowMail({ sendTemplated: async (message) => { sent.push(message as never); } }, "team-mailbox@example.test", mail);
  expect(sent.map(({ to, templateId, locale }) => [to, templateId, locale])).toEqual([["team-mailbox@example.test", "AI_LINE_NOTICE", "en"]]);
  return renderMail("AI_LINE_NOTICE", "en", sent[0]!.params);
};
/** The plain part, without the site's name, link lines and footer. */
const FOOT = "\n\nSent to the team by the site itself. Times are Bucharest time. This email never holds a question or a person.";
const body = (text: string): string => text.slice(0, text.indexOf(FOOT));
const LINK = "See what is going on:\nhttps://dezbatere.ro/admin/team?tab=right-now";

describe("the early email, 12:55", () => {
  it("says the share, the pace, what happens after and what to do", async () => {
    const mail = await rendered(earlyLimitMail(factsAt("12:55"), FULL, APP));
    expect(mail.subject).toBe("DeepInfra has used 80% of its limit for today");
    expect(body(mail.text)).toBe([
      "DeepInfra has used 80% of its limit for today",
      "Nothing is waiting, and every company answers. This is only an early warning.",
      "At the pace of the last hour, DeepInfra's limit is used up at about 13:45. It starts again at 00:00. After that, debates still start with Anthropic and OpenAI, as long as both answer.",
      "What you can do",
      "Raise DeepInfra's limit for today before 13:45. Or leave it: then, if only one more company fails, new debates have to wait or start with one company.",
      LINK
    ].join("\n\n"));
    expect(mail.html).toContain("used up at about <strong>13:45</strong>. It starts again at 00:00.");
  });
});

describe("the ten-minute email, 14:08", () => {
  it("equals the drawing: what waits, why, what to do, the line, who answers and what changed", async () => {
    const mail = await rendered(tenMinutesMail(factsAt("14:08"), APP));
    expect(mail.subject).toBe("5 waiting: only one AI company answers (DeepInfra at its limit, Anthropic slow)");
    expect(body(mail.text)).toBe([
      "New debates have to wait or start with one company",
      "3 debates and 2 digs are waiting, from 4 people. The oldest has waited 10 minutes, and the line is growing.",
      "Only one company answers, OpenAI. A new debate waits for the others, unless its person chooses to start with one company.",
      "What you can do",
      "Raise DeepInfra's limit for today. Then the line starts by itself within a minute or two. Or wait for Anthropic: the site keeps checking it.",
      LINK,
      "How many were waiting",
      "13:35: 0\n13:40: 0\n13:45: 0\n13:50: 0\n13:55: 0\n14:00: 1\n14:05: 4\n14:08: 5",
      "Who answers: before, and now",
      ["DeepInfra: at its limit for today since 13:42", "  13:10-13:40: 159 of 160 calls answered", "  13:55-14:05: 0 of 6 calls answered", "  The limit starts again at 00:00.",
        "Anthropic: too slow since 13:56", "  13:10-13:40: 120 of 122 calls answered", "  13:55-14:05: 14 of 40 calls answered", "  An answer usually takes 21 seconds; now 96.",
        "OpenAI: answering", "  13:10-13:40: 97 of 98 calls answered", "  13:55-14:05: 51 of 51 calls answered", "  It has used 58% of its limit for today."].join("\n"),
      "What changed before this",
      "13:42  DeepInfra used up its limit for today.\n13:56  Anthropic stopped answering in time.\nNo upload since 09:12. No gate was stopped."
    ].join("\n\n"));
    expect(mail.html).toContain("<strong>3 debates and 2 digs</strong> are waiting, from 4 people. The oldest has waited <strong>10 minutes</strong>, and the line is growing.");
    expect(mail.html).toContain("<strong>Raise DeepInfra&#39;s limit for today.</strong> Then the line starts by itself");
    expect(mail.html).toContain("Blue: calls answered. Orange: calls not answered.");
  });
  it("draws its bars as table cells with the number beside each: no picture, no script, no style sheet", async () => {
    const { html } = await rendered(tenMinutesMail(factsAt("14:08"), APP));
    expect(html).not.toMatch(/<(?:img|svg|script|style|link|iframe|object|video|form|input)\b|url\(|javascript:|\son[a-z]+=/iu);
    // The tallest column is full height; one of five is a fifth of it; nothing waiting has no bar.
    expect(html).toContain('>5<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td height="72" bgcolor="#2350D8"');
    expect(html).toContain('>1<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td height="14" bgcolor="#2350D8"');
    expect([...html.matchAll(/height="96"[^>]*>(\d+)</gu)].map((match) => match[1])).toEqual(["0", "0", "0", "0", "0", "1", "4", "5"]);
    // 14 of 40 is 35%; 159 of 160 still shows the one that failed.
    expect(html).toContain('<td width="35%" height="10" bgcolor="#2350D8"');
    expect(html).toContain('<td width="99%" height="10" bgcolor="#2350D8"');
    expect(html).toContain('<td width="65%" height="10" bgcolor="#E8701A"');
  });
});

describe("the one-hour email, 14:58", () => {
  it("equals the drawing: that nothing changed since the first email, what to do, the line and who answers", async () => {
    const mail = await rendered(oneHourMail(factsAt("14:58"), APP));
    expect(mail.subject).toBe("ONE HOUR: debates are still waiting for AIs");
    expect(body(mail.text)).toBe([
      "Still waiting after one hour",
      "9 debates and 5 digs are waiting, from 9 people. The oldest has waited one hour. When the first email went out, 5 were waiting.",
      "Nothing has changed since then. DeepInfra is still at its limit for today, and Anthropic still does not answer in time.",
      "What you can do",
      "Raise that company's limit or add another AI. Debates that wait start when two companies answer.",
      "The quickest is DeepInfra's limit for today. If nobody raises it, the line can stay until 00:00, when the limit starts again.",
      LINK,
      "How many were waiting",
      "14:00: 1\n14:10: 6\n14:20: 8\n14:30: 9\n14:40: 11\n14:50: 13\n14:58: 14",
      "Who answers: before, and now",
      ["DeepInfra: at its limit for today since 13:42", "  13:10-13:40: 159 of 160 calls answered", "  14:45-14:55: 0 of 4 calls answered",
        "  Its limit is used up until it is raised or starts again at 00:00.",
        "Anthropic: too slow since 13:56", "  13:10-13:40: 120 of 122 calls answered", "  14:45-14:55: 3 of 20 calls answered", "  An answer usually takes 21 seconds; now 104.",
        "OpenAI: answering", "  13:10-13:40: 97 of 98 calls answered", "  14:45-14:55: 22 of 22 calls answered", "  It has used 64% of its limit for today."].join("\n")
    ].join("\n\n"));
  });
  it("tells what changed since the first email when something did", () => {
    const facts = factsAt("14:58");
    const changed: AlarmFacts = { ...facts, changes: [...facts.changes, { at: at("14:30").toISOString(), kind: "ANSWERING_AGAIN", company: SLOW, reason: null, still_answering: [SLOW, WELL], email: null, until: null }] };
    expect(JSON.stringify(oneHourMail(changed, APP).blocks)).toContain("14:30: Anthropic answers again.");
    expect(JSON.stringify(oneHourMail(changed, APP).blocks)).not.toContain("Nothing has changed");
  });
});

describe("the email about what our own site makes wait", () => {
  const waiting = { debates: 3, digs: 1, people: 2, oldestMinutes: 10 };
  it("says who waits, for how long, and that it is not for AIs", async () => {
    const mail = await rendered(heldBySiteMail(waiting, true, APP));
    expect(mail.subject).toBe("4 waiting: held by our own site");
    expect(body(mail.text)).toBe(["4 waiting: held by our own site",
      "3 debates and 1 dig are waiting, from 2 people. The oldest has waited 10 minutes. They do not wait for AIs: our own site holds them, because its limit for the day is reached or all its places are taken.", LINK].join("\n\n"));
  });
  it("names no cause when another one than those two is among them, and speaks of one as one", async () => {
    const said = async (counts: AlarmFacts["waiting"], usual: boolean) => body((await rendered(heldBySiteMail(counts, usual, APP))).text).split("\n\n")[1];
    expect(await said({ ...waiting, oldestMinutes: 65 }, false)).toBe("3 debates and 1 dig are waiting, from 2 people. The oldest has waited one hour and 5 minutes. They do not wait for AIs: our own site holds them.");
    expect(await said({ debates: 0, digs: 1, people: 1, oldestMinutes: 12 }, true)).toBe("1 dig is waiting, from 1 person. The oldest has waited 12 minutes. It does not wait for AIs: our own site holds it, because its limit for the day is reached or all its places are taken.");
  });
});

describe("the email when our own site holds nothing any more", () => {
  const evening = (time: string) => new Date(`2026-12-24T${time}+02:00`);
  it("says how long the line lasted, from when to when, and the most that waited at once", async () => {
    const mail = await rendered(nothingHeldMail({ from: evening("20:10:50"), to: evening("20:45:10"), most: 4 }, evening("20:55:10"), APP));
    expect(mail.subject).toBe("All clear: nothing is held by our own site any more");
    expect(body(mail.text)).toBe(["All clear: nothing is held by our own site any more",
      "No debate and no dig is held by our own site now. The line lasted 35 minutes, from 20:10 to 20:45. At most 4 waited at once.", LINK].join("\n\n"));
  });
  it("gives the day of a time that was not today", async () => {
    const mail = await rendered(nothingHeldMail({ from: evening("23:30:00"), to: new Date(evening("23:30:00").getTime() + 3_600_000), most: 1 }, new Date(evening("23:30:00").getTime() + 4_200_000), APP));
    expect(body(mail.text)).toContain("The line lasted one hour, from 24 December, 23:30 to 00:30. At most 1 waited at once.");
  });
});

describe("the other emails, and other causes", () => {
  it("the all clear says how long the line lasted, the most that waited and who still does not answer", async () => {
    const facts = factsAt("14:58");
    const clear: AlarmFacts = { ...facts, at: at("15:06"), waiting: { debates: 0, digs: 0, people: 0, oldestMinutes: null },
      companies: facts.companies.map((company) => company.company === FULL ? { ...company, status: "ANSWERING", since: at("15:04").toISOString() } : company),
      changes: [...facts.changes, { at: at("15:06").toISOString(), kind: "LINE_EMPTY", company: null, reason: null, still_answering: [], email: null, until: null }] };
    const mail = await rendered(allClearMail(clear, APP));
    expect(mail.subject).toBe("All clear: nothing is waiting for AIs any more");
    expect(body(mail.text).split("\n\n").slice(0, 4)).toEqual([
      "Nothing is waiting for AIs any more",
      "No debate and no dig is waiting for AIs now. The line lasted one hour and 8 minutes, from 13:58 to 15:06. At most 14 waited at once.",
      "Anthropic still does not answer in time. Debates start with DeepInfra and OpenAI.", LINK]);
  });
  it("the daily email names the length", () => {
    const facts = factsAt("14:58");
    const mail = dailyMail({ ...facts, waiting: { ...facts.waiting, oldestMinutes: 25 * 60 + 3 } }, APP);
    expect([mail.kind, mail.subject, mail.headline]).toEqual(["DAILY", "STILL WAITING: debates have waited for AIs for 25 hours and 3 minutes", "Still waiting after 25 hours"]);
  });
  const only = (facts: AlarmFacts, statuses: Partial<Record<string, string>>): AlarmFacts => ({ ...facts, companies: facts.companies.map((company) => ({ ...company, status: (statuses[company.company] ?? company.status) as never })) });
  it("while no company answers, new debates cannot start, and nothing does", () => {
    const facts = only(factsAt("14:08"), { [WELL]: "GATE_SILENT" });
    const mail = tenMinutesMail(facts, APP), words = JSON.stringify(mail.blocks);
    expect(mail.headline).toBe("New debates cannot start");
    expect(words).toContain("A debate needs two companies that answer. Now none does.");
    expect(words).not.toContain("one company");
    expect(JSON.stringify(oneHourMail(only(factsAt("14:58"), { [WELL]: "GATE_SILENT" }), APP).blocks)).toContain("Nothing starts until two companies answer.");
  });
  it("where one plan has two companies and the other one, it says so of that plan alone", () => {
    const own = { ...lineUp, plans: [{ plan: "free", models: [MODEL_OF[FULL]!, MODEL_OF[WELL]!] }, { plan: "premium", models: ROSTER }] } as const;
    const facts = only(alarmFactsOf(afternoonFacts("14:08"), own, at("14:08"), NEXT_MIDNIGHT), { [SLOW]: "ANSWERING" });
    const mail = tenMinutesMail(facts, APP);
    expect(mail.headline).toBe("New debates on the Free plan have to wait or start with one company");
    expect(JSON.stringify(mail.blocks)).toContain("Now Anthropic and OpenAI answer, but new debates on the Free plan have only one company that answers. A new debate waits for the others, unless its person chooses to start with one company.");
  });
  it("where one plan has one company and the other none, it says each", () => {
    const own = { ...lineUp, plans: [{ plan: "free", models: [MODEL_OF[FULL]!, MODEL_OF[SLOW]!] }, { plan: "premium", models: ROSTER }] } as const;
    const mail = tenMinutesMail(alarmFactsOf(afternoonFacts("14:08"), own, at("14:08"), NEXT_MIDNIGHT), APP);
    expect(mail.headline).toBe("New debates on the Free plan cannot start, and new debates on the paid plans have to wait or start with one company");
    const words = JSON.stringify(mail.blocks);
    expect(words).toContain("Now OpenAI answers, but new debates on the Free plan have no company that answers. New debates on the paid plans have only one: each waits for the others, unless its person chooses to start with one company.");
    expect(words).not.toContain("not enough for");
  });
  it("the all clear says what still holds a new debate back", () => {
    const facts = factsAt("14:58");
    expect(JSON.stringify(allClearMail({ ...facts, waiting: { debates: 0, digs: 0, people: 0, oldestMinutes: null } }, APP).blocks)).toContain("For now new debates have to wait or start with one company.");
  });
  it("says of a limit that it is used up, never what became of the calls; nearly, with what the running calls may still take; and both causes of a company that fails", () => {
    const facts = factsAt("14:58");
    const limit = (more: Partial<AlarmFacts["companies"][number]["limit"]>, status = "AT_LIMIT") => JSON.stringify(oneHourMail({ ...facts, companies: facts.companies.map((company) => company.company === FULL ? { ...company, status: status as never, limit: { ...company.limit, ...more } } : company) }, APP).blocks);
    expect(limit({})).toContain("Its limit is used up until it is raised or starts again at 00:00.");
    expect(limit({})).not.toContain("away");
    expect(limit({ at_limit: false, nearly: true, used_percent: 99, with_running_percent: 99 }, "ANSWERING")).toContain("It is nearly at its limit for today: it has used 99% of it.");
    expect(limit({ at_limit: false, nearly: true, used_percent: 25, with_running_percent: 97 }, "ANSWERING")).toContain("It is nearly at its limit for today: it has used 25% of it, and up to 97% with the calls still running.");
    expect(limit({ at_limit: false, nearly: true, used_percent: 99, with_running_percent: 99 }, "FAILING")).toContain("We cannot tell why DeepInfra does not answer. It is nearly at its limit for today: it has used 99% of it.");
    expect(limit({ at_limit: false, nearly: false }, "FAILING")).toContain("We cannot tell why DeepInfra does not answer.\"");
  });
  describe("with a line-up like the live one: Free's AIs all behind one company, the paid plans' behind two", () => {
    const shared = "a second maker's", free = [MODEL_OF[FULL]!, shared];
    const shaped = { ...lineUp, plans: [{ plan: "free", models: free }, { plan: "premium", models: [...free, MODEL_OF[SLOW]!] }], modelOf: (model: string) => model === shared ? { maker: "a second maker", gate: FULL } : lineUp.modelOf(model) } as typeof lineUp;
    // The third company of the afternoon has no AI in this line-up, so it is in none of these emails.
    const facts = (clock: string, statuses: Partial<Record<string, string>>): AlarmFacts => {
      const read = afternoonFacts(clock);
      return only(alarmFactsOf({ ...read, gates: read.gates.map((gate) => gate.gate === FULL ? { ...gate, models: free } : gate) }, shaped, at(clock), NEXT_MIDNIGHT), statuses);
    };
    const HEADLINE = "New debates on the Free plan cannot start, and new debates on the paid plans have to wait or start with one company";
    it("the ten-minute email says of each plan what is true of it, in its headline and in its text", async () => {
      const mail = await rendered(tenMinutesMail(facts("14:08", { [SLOW]: "ANSWERING" }), APP));
      expect(mail.subject).toBe("5 waiting: only one AI company answers (DeepInfra at its limit)");
      expect(body(mail.text).split("\n\n").slice(0, 5)).toEqual([HEADLINE,
        "3 debates and 2 digs are waiting, from 4 people. The oldest has waited 10 minutes, and the line is growing.",
        "Now Anthropic answers, but new debates on the Free plan have no company that answers. New debates on the paid plans have only one: each waits for the others, unless its person chooses to start with one company.",
        "What you can do", "Raise DeepInfra's limit for today. Then the line starts by itself within a minute or two."]);
    });
    it("the one-hour email and the all clear hold it too", () => {
      expect(JSON.stringify(oneHourMail(facts("14:58", { [SLOW]: "ANSWERING" }), APP).blocks)).toContain("Debates that wait start when two companies answer.");
      expect(JSON.stringify(allClearMail(facts("14:58", { [SLOW]: "ANSWERING" }), APP).blocks)).toContain("For now new debates on the Free plan cannot start, and new debates on the paid plans have to wait or start with one company.");
    });
    it("the early email says it of what follows, of that company and of the other", () => {
      const words = (company: typeof FULL): string => JSON.stringify(earlyLimitMail(facts("12:55", {}), company, APP).blocks);
      expect(words(FULL)).toContain("After that, new debates on the Free plan cannot start, and new debates on the paid plans have to wait or start with one company.");
      expect(words(FULL)).toContain("If nobody raises it, that lasts until 00:00, when the limit starts again.");
      // Without the other company every plan still starts; with this one gone too, none does.
      expect(JSON.stringify(earlyLimitMail({ ...facts("12:55", {}), companies: facts("12:55", {}).companies.map((company) => company.company === SLOW ? { ...company, limit: { ...company.limit, forecast: { kind: "UNKNOWN", at: null } } } : company) }, SLOW, APP).blocks))
        .toContain("Or leave it: then, if DeepInfra fails too, new debates cannot start.");
    });
    it("the early email promises no choice that depends on which company fails next", () => {
      // Without DeepInfra, Free cannot start; without Anthropic, Free starts and only the paid plans are left with one company.
      const three = { ...shaped, plans: [{ plan: "free", models: free }, { plan: "premium", models: ROSTER }] } as typeof lineUp;
      const read = afternoonFacts("12:55"), all = alarmFactsOf({ ...read, gates: read.gates.map((gate) => gate.gate === FULL ? { ...gate, models: free } : gate) }, three, at("12:55"), NEXT_MIDNIGHT);
      const unclear: AlarmFacts = { ...all, companies: all.companies.map((company) => ({ ...company, limit: { ...company.limit, forecast: { kind: "UNKNOWN", at: null } } })) };
      expect(JSON.stringify(earlyLimitMail(unclear, WELL, APP).blocks)).toContain("Or leave it: then, if only one more company fails, some new debates cannot start.");
    });
  });
  it("the early email says only what is the same whichever company fails next", () => {
    // Free: the first two companies' AIs; paid: all three. After the web's limit nothing changes, so the limit is the third company's.
    const own = { ...lineUp, plans: [{ plan: "free", models: [MODEL_OF[FULL]!, MODEL_OF[SLOW]!] }, { plan: "premium", models: ROSTER }] } as const;
    const facts = alarmFactsOf(afternoonFacts("12:55"), own, at("12:55"), NEXT_MIDNIGHT);
    const unclear: AlarmFacts = { ...facts, companies: facts.companies.map((company) => ({ ...company, limit: { ...company.limit, forecast: { kind: "UNKNOWN", at: null } } })) };
    expect(JSON.stringify(earlyLimitMail(unclear, WELL, APP).blocks)).toContain("Or leave it: then, if only one more company fails, new debates have to wait or start with one company.");
  });
  it("a gate that is not in use is in no email", () => {
    const facts = afternoonFacts("14:08"), kept = { ...lineUp, gates: [...lineUp.gates, "nanogpt" as const] };
    const read = alarmFactsOf({ ...facts, gates: [...facts.gates, { ...facts.gates[1]!, gate: "nanogpt", status: "GATE_SILENT", models: [] }] }, kept, at("14:08"), NEXT_MIDNIGHT);
    expect(read.companies.map((company) => company.company)).toEqual([FULL, SLOW, WELL, SEARCH]);
    expect(tenMinutesMail(read, APP).subject).toBe("5 waiting: only one AI company answers (DeepInfra at its limit, Anthropic slow)");
  });
  it("says that the cause is not known when the counts do not tell it", () => {
    const facts = factsAt("14:08");
    const unclear: AlarmFacts = { ...facts, companies: facts.companies.map((company) => company.company === SLOW ? { ...company, status: "FAILING" } : company) };
    expect(JSON.stringify(tenMinutesMail(unclear, APP).blocks)).toContain("We cannot tell why Anthropic does not answer.");
  });
  it("where a company fails while its gate is nearly at its limit, raising the limit is told as something that may help", () => {
    const facts = factsAt("14:08");
    const words = (nearly: boolean) => JSON.stringify(tenMinutesMail({ ...facts, companies: facts.companies.map((company) => company.company === SLOW ? { ...company, status: "FAILING", limit: { ...company.limit, nearly } } : company) }, APP).blocks);
    expect(words(true)).toContain("Or wait for Anthropic: the site keeps checking it.");
    expect(words(true)).toContain("Anthropic is also nearly at its limit for today: raising it may help.");
    expect(words(false)).not.toContain("may help");
  });
  it("a stopped gate is named, with the reason the gate gives, and is not called a limit", () => {
    const facts = factsAt("14:08");
    const stopped: AlarmFacts = { ...facts, companies: facts.companies.map((company) => company.company === FULL ? { ...company, status: "GATE_STOPPED", stop_reason: "provider_unreachable" } : company) };
    const mail = tenMinutesMail(stopped, APP), words = JSON.stringify(mail.blocks);
    expect(mail.subject).toContain("DeepInfra's gate stopped");
    expect(words).toContain("Look at why DeepInfra's gate stopped, and reopen it.");
    expect(words).toContain("The reason the gate gives: provider_unreachable.");
    expect(words).not.toContain("Raise DeepInfra's limit");
  });
  it("the early email says what is true of the moment: a line already there, no pace yet, enough for the day, the web search", () => {
    const facts = factsAt("12:55");
    const words = (value: AlarmFacts, company = FULL): string => JSON.stringify(earlyLimitMail(value, company, APP).blocks);
    const limited = (kind: "UNKNOWN" | "LASTS_THE_DAY"): AlarmFacts => ({ ...facts, companies: facts.companies.map((company) => ({ ...company, limit: { ...company.limit, forecast: { kind, at: null } } })) });
    expect(words(limited("UNKNOWN"))).toContain("There are not enough counts yet to say when DeepInfra's limit is used up.");
    expect(words(limited("LASTS_THE_DAY"))).toContain("Nothing yet: at this pace the limit is enough for today.");
    expect(words({ ...facts, waiting: { debates: 2, digs: 0, people: 2, oldestMinutes: 3 } })).toContain("2 are waiting for AIs. Every company answers.");
    expect(words({ ...facts, waiting: { debates: 2, digs: 0, people: 2, oldestMinutes: 3 } })).not.toContain("Nothing is waiting");
    expect(words(limited("UNKNOWN"), SEARCH)).toContain("the AIs get no answers from the web search until then");
    // With only one other company left, no debate starts after the limit.
    const lone: AlarmFacts = { ...facts, companies: facts.companies.map((company) => company.company === SLOW ? { ...company, status: "TOO_SLOW" } : company) };
    expect(words(lone)).toContain("After that, new debates have to wait or start with one company.");
    expect(words({ ...lone, waiting: { debates: 1, digs: 0, people: 1, oldestMinutes: 1 } })).not.toContain("cannot start");
    // With no company left at all, nothing can start.
    const alone: AlarmFacts = { ...facts, companies: facts.companies.map((company) => company.company === FULL || company.company === SEARCH ? company : { ...company, status: "TOO_SLOW" }) };
    expect(words(alone)).toContain("After that, new debates wait.");
    expect(words(lone)).toContain("Nothing is waiting. Anthropic does not answer in time.");
  });
});

describe("what an email can hold", () => {
  it("nothing but the closed blocks: free HTML is escaped, and another shape, another key or another scheme is refused", async () => {
    const own = { kind: "TEN_MINUTES", subject: "S", headline: "H" } as const;
    const html = async (blocks: unknown): Promise<string> => (await rendered({ ...own, blocks: blocks as never })).html;
    expect(await html([{ kind: "paragraph", words: ["<b>x</b>"] }])).toContain("&lt;b&gt;x&lt;/b&gt;");
    for (const blocks of [[], [{ kind: "html", value: "x" }], [{ kind: "paragraph", words: ["x"], more: 1 }], [{ kind: "paragraph", words: [] }], [{ kind: "heading", title: "a\nb" }],
      [{ kind: "button", label: "x", url: "javascript:alert(1)" }], [{ kind: "button", label: "x", url: "http://dezbatere.ro/" }], [{ kind: "columns", points: [{ label: "14:00", value: -1 }] }]]) {
      await expect(html(blocks), JSON.stringify(blocks)).rejects.toThrow("MAIL_TEMPLATE_PARAM_INVALID:body");
    }
  });
  it("reads the counts, sends the email, then notes it; an email that was not sent is not noted", async () => {
    const steps: string[] = [];
    const input = (fails: boolean) => ({
      repository: { read: async () => { steps.push("read"); return afternoonFacts("14:08"); }, noteMail: async (kind: string) => { steps.push(`note ${kind}`); return true; } },
      channel: { sendTemplated: async (mail: { params: Readonly<Record<string, string>> }) => { if (fails) throw new Error("no mail program"); steps.push(`send ${mail.params.headline!}`); } },
      to: "team-mailbox@example.test", publicAppUrl: APP, lineUp, resetsAt: () => NEXT_MIDNIGHT, now: at("14:08"), kind: "TEN_MINUTES" as const });
    await sendAlarmMail(input(false));
    expect(steps).toEqual(["read", "send New debates have to wait or start with one company", "note TEN_MINUTES"]);
    steps.length = 0;
    await expect(sendAlarmMail(input(true))).rejects.toThrow("no mail program");
    expect(steps).toEqual(["read"]);
  });
  it("names every gate the afternoon has", () => { expect(factsAt("14:08").companies.map((company) => company.company)).toEqual([FULL, SLOW, WELL, SEARCH]); expect(AFTERNOON_GATES).toHaveLength(4); });
});
