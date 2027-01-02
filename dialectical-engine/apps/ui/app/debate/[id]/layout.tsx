import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { readSessionCookie } from "@/lib/serverApi";
import { signInHrefFor } from "@/lib/signInWayBack";

/*
 * A debate's own page is the asker's: with no session cookie at all there is nobody to show it to, and the server knows
 * that before it draws anything. It answers with the way to sign in (as /checkout does), so a signed-out browser no
 * longer paints the page's waiting line and the "Taking you to log in…" card on its way there. It is done here and not
 * in the page because the page is drawn inside this folder's loading view: a redirect from there reaches the browser
 * only after that view is on screen. A cookie that is there but no longer valid is found by the page's own reads.
 * This is a courtesy, as the page's gate is: every read behind it is scoped to the asker by the server.
 */
export default async function DebateLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  // The same rule as the gate's own way to sign in (components/ToLogIn.tsx), which names this page as the way back.
  if (readSessionCookie(await cookies()) === null) redirect(signInHrefFor(`/debate/${id}`));
  return children;
}
