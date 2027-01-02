import { headers } from "next/headers";
import { RecoveryHelpPage } from "@/components/auth/RecoveryHelpFlow";
import { LinkArrivalScript } from "@/components/auth/linkArrival";
import { publicTurnstileConfig } from "@/lib/turnstile";
import { NONCE_REQUEST_HEADER } from "../../../content-security-policy.mjs";

export default async function RecoverHelpPage() {
    // Public config only: the bot check on the start step, read per request with this page's script nonce.
    const turnstile = publicTurnstileConfig(process.env.TURNSTILE_SITE_KEY, (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined, process.env.NODE_ENV === "production");
    return <><LinkArrivalScript nonce={turnstile.nonce}/><RecoveryHelpPage turnstile={turnstile}/></>;
}
