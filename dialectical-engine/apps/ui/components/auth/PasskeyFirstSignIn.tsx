"use client";
import { useEffect } from 'react';
import { installPasskeyFirstSignIn } from '@/lib/passkeyFirstSignIn';
/** Mounted once per page: "Log in" links marked data-passkey-first open the passkey sheet first where the browser can (lib/passkeyFirstSignIn.ts). */
export function PasskeyFirstSignIn() {
    useEffect(() => installPasskeyFirstSignIn(), []);
    return null;
}
