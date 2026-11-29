import { cookies } from "next/headers";
import { StaffAccessPanel } from "../../../components/StaffAccessPanel";
import { TeamLimitPanel } from "../../../components/TeamLimitPanel";
import { TeamAllowancePanel } from "../../../components/TeamAllowancePanel";
import { PreviewBuyersPanel } from "../../../components/PreviewBuyersPanel";
import { RecoveryPermitsPanel } from "../../../components/RecoveryPermitsPanel";
import { PublicReviewPanel } from "../../../components/PublicReviewPanel";
import { FailedStepsPanel } from "../../../components/staff/FailedStepsPanel";
import { staffWords } from "../../../components/staff/staffWords";
import { isLocale, LOCALE_COOKIE } from "../../../lib/i18n/locales";
import staffEnglish from "../../../messages/en/staff.json";
import staffRomanian from "../../../messages/ro/staff.json";
import miscEnglish from "../../../messages/en/misc.json";
import miscRomanian from "../../../messages/ro/misc.json";
/*
 * The Team page (60-staff.js): its title, then "On this page" beside the groups, in the design's order. The access panel
 * draws the title, the verification and its own groups (your access, members, audit); the others follow it in its column.
 * Each of those draws nothing unless the server lets this account read it.
 */
export default async function TeamPage() {
    const requested = (await cookies()).get(LOCALE_COOKIE)?.value;
    const locale = isLocale(requested) ? requested : "en";
    const catalog = { ...(locale === "ro" ? staffRomanian : staffEnglish), ...staffWords(locale === "ro" ? miscRomanian : miscEnglish) };
    return <StaffAccessPanel locale={locale} catalog={catalog}>
      <TeamLimitPanel locale={locale} catalog={catalog}/>
      <TeamAllowancePanel locale={locale} catalog={catalog}/>
      <PreviewBuyersPanel locale={locale} catalog={catalog}/>
      <RecoveryPermitsPanel locale={locale} catalog={catalog}/>
      <PublicReviewPanel catalog={catalog}/>
      <FailedStepsPanel locale={locale} catalog={catalog}/>
    </StaffAccessPanel>;
}
