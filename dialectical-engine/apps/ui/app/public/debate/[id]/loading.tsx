import { SupportWidget } from "@/components/support/SupportWidget";
import { PublicDebateOutline } from "./PublicDebateOutline";

/**
 * public-f6 (owner screen review, 3 Nov): while the server reads the whole debate, a plain grey outline of the page shows at once. No
 * spinner, no words and no movement; the real page replaces it as soon as the debate arrives. The outline is the page's own shape
 * (PublicDebateOutline.tsx), so nothing jumps when it does (the site's top bar is the layout's).
 * The Help button is drawn here too: each page draws its own, and without this one it went away with the page the reader came from and
 * came back with the debate (flicker check, 1 Jan 2027).
 */
export default function LoadingPublicDebate() {
  return (
    <>
      <PublicDebateOutline />
      <SupportWidget />
    </>
  );
}
