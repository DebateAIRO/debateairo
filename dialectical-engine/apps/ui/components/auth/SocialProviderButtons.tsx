"use client";
import { useEffect, useRef, useState } from 'react';
import { AuthProvidersResponseSchema, type AuthProvidersResponse, type ContractClient } from '@debateai/contract';
import { t, type MessageCatalog } from '@/lib/i18n/translate';
import { I } from '@/components/ui/kit';
import { safeSocialReturnPath } from '@/lib/returnPath';
import { Choice } from './AuthParts';
/**
 * The other ways in (30-auth.js providers): a choice card per provider the server offers, each with the provider's name
 * in a labelled stand-in for its mark. `separator` draws the hairline that follows the group on sign-up, only when the
 * group is shown.
 *
 * `known` is the list as the page's server read it, so the group is in the first page or not there at all: read only
 * in the browser, it arrived after the form was on screen and pushed the whole form down. Null or absent (the server's
 * read failed, or a screen with no server read of its own): the browser asks, as before. `failed` is the same for the
 * sentence a failed return shows (?social=failed), when the page's server has read the address.
 */
export function SocialProviderButtons({ client, catalog, navigate = (url: string) => window.location.assign(url), onBegin, disabled = false, separator = false, known = null, failed = false }: {
    client: Partial<Pick<ContractClient, 'authProviders' | 'beginSocialLogin'>>;
    catalog: MessageCatalog;
    navigate?: (url: string) => void;
    onBegin?: () => void;
    disabled?: boolean;
    separator?: boolean;
    known?: AuthProvidersResponse['providers'] | null;
    failed?: boolean;
}) {
    const [providers, setProviders] = useState<AuthProvidersResponse['providers']>(known ?? []);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(failed);
    const flight = useRef(false);
    const asked = known === null;
    useEffect(() => {
        let active = true;
        // A return from the company that did not complete lands here as ?social=failed (the /v1 return route).
        if (new URLSearchParams(window.location.search).get('social') === 'failed')
            setError(true);
        if (asked && client.authProviders)
            void client.authProviders().then(value => {
                const parsed = AuthProvidersResponseSchema.safeParse(value);
                if (active && parsed.success)
                    setProviders(parsed.data.providers);
            }).catch(() => {
            });
        return () => {
            active = false;
        };
    }, [client, asked]);
    if (!providers.length || !client.beginSocialLogin)
        return null;
    return <><div className="au-pick even authSocial" role="group" aria-label={t(catalog, "auth.social.methods")}>{providers.map(provider => <Choice key={provider.id} brand={provider.name} text={t(catalog, "auth.social.continue", { provider: provider.name })} disabled={busy || disabled} onClick={async () => {
                if (flight.current || disabled)
                    return;
                flight.current = true;
                onBegin?.();
                setBusy(true);
                setError(false);
                try {
                    const next = safeSocialReturnPath(new URLSearchParams(window.location.search).get('next'));
                    const result = await client.beginSocialLogin!(provider.id, { next });
                    navigate(result.authorization_url);
                }
                catch {
                    setError(true);
                    flight.current = false;
                    setBusy(false);
                }
            }}/>)}{error ? <p className="err" role="alert"><I.warn /><span>{t(catalog, "auth.social.unavailable")}</span></p> : null}</div>{separator ? <hr className="hr"/> : null}</>;
}
