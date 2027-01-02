import { cookies, headers } from "next/headers";
import { StaffInvitationPanel } from "../../../components/StaffInvitationPanel";
import { NONCE_REQUEST_HEADER } from "../../../content-security-policy.mjs";
import { LOCALE_COOKIE } from "../../../lib/i18n/locales";
import staffEnglish from "../../../messages/en/staff.json";
import staffRomanian from "../../../messages/ro/staff.json";

/**
 * The invitation's code stands after the "#" of the address, which only the browser sees, and leaves the address once it is read: a
 * reload, or the bare address, has none. This marks such a page before the card is painted, and the stylesheet (60-staff.css) then keeps
 * the room of the one sentence that comes, not of the form, which stood there empty and shrank a moment later.
 */
const NO_CODE_SCRIPT = "try{if(location.hash.length<2)document.documentElement.setAttribute('data-no-invitation','')}catch(e){}";

export default async function InvitationPage() {
    const locale = (await cookies()).get(LOCALE_COOKIE)?.value;
    const nonce = (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined;
    return <div className="main narrow">
      {/* As the layout's own script: the browser blanks a nonce once read, so the two drawings are not compared on it. */}
      {nonce === undefined ? null : <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: NO_CODE_SCRIPT }}/>}
      <StaffInvitationPanel catalog={locale === "ro" ? staffRomanian : staffEnglish}/>
    </div>;
}
