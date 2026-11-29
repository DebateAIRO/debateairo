"use client";
import { RouteRow } from "@/components/auth/AuthParts";
import { useMfaRecoveryCatalog } from "@/components/MfaRecoveryCatalog";
import { t } from "@/lib/i18n/translate";
/** The route to the authenticator recovery, as one of the living rows under a form (30-auth.js ways). */
export function KnownPasswordRecoveryLink({ onClick }: { onClick?: () => void }) { const catalog = useMfaRecoveryCatalog(); return <RouteRow href="/recover-authenticator" onClick={onClick} text={t(catalog, "known.link")} />; }
