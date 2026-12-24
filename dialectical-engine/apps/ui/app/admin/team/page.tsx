import { cookies } from "next/headers";
import { StaffAccessPanel } from "../../../components/StaffAccessPanel";
import { TeamLimitPanel } from "../../../components/TeamLimitPanel";
import { TeamAllowancePanel } from "../../../components/TeamAllowancePanel";
import { PreviewBuyersPanel } from "../../../components/PreviewBuyersPanel";
import { RecoveryPermitsPanel } from "../../../components/RecoveryPermitsPanel";
import { PublicReviewPanel } from "../../../components/PublicReviewPanel";
import { FailedStepsPanel } from "../../../components/staff/FailedStepsPanel";
import { AiCostPanel } from "../../../components/staff/AiCostPanel";
import { AiProblemsPanel } from "../../../components/staff/AiProblemsPanel";
import { AiWorkReadersPanel } from "../../../components/staff/AiWorkReadersPanel";
import { HelpChatsPanel } from "../../../components/staff/HelpChatsPanel";
import { HelpChatReadersPanel } from "../../../components/staff/HelpChatReadersPanel";
import { LateWorkPanel } from "../../../components/staff/LateWorkPanel";
import { FailedTasksPanel } from "../../../components/staff/FailedTasksPanel";
import { TeamAlarmsPanel } from "../../../components/staff/TeamAlarmsPanel";
import { GatesPanel } from "../../../components/staff/GatesPanel";
import { RightNowPanel } from "../../../components/staff/RightNowPanel";
import { staffWords } from "../../../components/staff/staffWords";
import { TeamTab } from "../../../components/staff/TeamNav";
import { isLocale, LOCALE_COOKIE } from "../../../lib/i18n/locales";
import { t } from "../../../lib/i18n/translate";
import staffEnglish from "../../../messages/en/staff.json";
import staffRomanian from "../../../messages/ro/staff.json";
import miscEnglish from "../../../messages/en/misc.json";
import miscRomanian from "../../../messages/ro/misc.json";
/*
 * The Team page (60-staff.js): its title, then the tabs beside the groups, one tab shown at a time. The access panel
 * draws the title, the verification, the tabs and its own tabs (your access, members, audit); the tabs below follow its
 * own, in this order. Each group draws nothing unless the server lets this account read it, and a tab is listed only
 * while what it holds draws something.
 *
 * ADDING A SECTION: one line below, `<TeamTab id="..." label={...}><ItsPanel locale={locale} catalog={catalog}/></TeamTab>`.
 * The id is the tab's address (`/admin/team?tab=<id>`); the label is the tab's name, read from the catalogue here (the
 * tabs already here are named in components/staff/TeamNav.tsx). Its place in the list is its place here. A group in it
 * drawn with `Tray` may pass `count` to show on the tab how many things wait there.
 */
export default async function TeamPage() {
    const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
    const locale = isLocale(requested) ? requested : "en";
    const catalog = { ...(locale === "ro" ? staffRomanian : staffEnglish), ...staffWords(locale === "ro" ? miscRomanian : miscEnglish) };
    return <StaffAccessPanel locale={locale} catalog={catalog} toolsUnlock>
      <TeamTab id="right-now" label={t(catalog, "staff.rightNow.tab")}><RightNowPanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="spending"><TeamLimitPanel locale={locale} catalog={catalog}/><TeamAllowancePanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="cost" label={t(catalog, "staff.aiCost.tab")}><AiCostPanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="gates" label={t(catalog, "staff.gates.tab")}><GatesPanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="buyers"><PreviewBuyersPanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="recovery"><RecoveryPermitsPanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="failed" label={t(catalog, "staff.failedSteps.title")}><FailedStepsPanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="problems" label={t(catalog, "staff.aiProblems.tab")}><AiProblemsPanel locale={locale} catalog={catalog}/><FailedTasksPanel locale={locale} catalog={catalog}/><TeamAlarmsPanel locale={locale} catalog={catalog}/><LateWorkPanel locale={locale} catalog={catalog}/><AiWorkReadersPanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="help-chats" label={t(catalog, "staff.helpChats.tab")}><HelpChatsPanel locale={locale} catalog={catalog}/><HelpChatReadersPanel locale={locale} catalog={catalog}/></TeamTab>
      <TeamTab id="public"><PublicReviewPanel catalog={catalog}/></TeamTab>
    </StaffAccessPanel>;
}
