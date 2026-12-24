"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { MADE_BY_NEWER_LOOK_MS, websiteIsSame } from "@/lib/v3/newVersionLoad";
import { announceNewerVersion } from "@/lib/v3/releaseWatch";

/**
 * Beside "It appears here as soon as that version is back": makes it true. When the website itself becomes another build, the watch loads
 * the page (newVersionLoad.ts). While it is the same one, the page asks the server for the debate again, in place, every minute and when
 * its tab is shown. A tab nobody sees asks nothing.
 */
export function MadeByNewerLook() {
  const router = useRouter();
  useEffect(() => { announceNewerVersion("MADE_BY_NEWER", true); }, []);
  useEffect(() => {
    let open = true;
    let looking = false;
    const look = (): void => {
      if (looking || document.visibilityState !== "visible") return;
      looking = true;
      void websiteIsSame().then((same) => { if (open && same) router.refresh(); }).finally(() => { looking = false; });
    };
    const again = setInterval(look, MADE_BY_NEWER_LOOK_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      open = false;
      clearInterval(again);
      document.removeEventListener("visibilitychange", look);
    };
  }, [router]);
  return null;
}
