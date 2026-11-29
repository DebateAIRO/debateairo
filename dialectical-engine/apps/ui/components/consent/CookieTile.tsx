/**
 * A cookie in the icon family (16 grid, 1.5 stroke) on a blue tile: the kit has no cookie icon, and a cookie is what the
 * bar and the storage card are about (build/app/screens/70-consent.js `cookie`). Decorative: hidden from screen readers.
 */
export function CookieTile({ size = "" }: { size?: "" | "lg" }) {
  return (
    <span className={size === "lg" ? "tile tell lg" : "tile tell"} aria-hidden="true">
      <svg className="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M8 2a6 6 0 1 0 6 6 2.4 2.4 0 0 1-3-3 2.4 2.4 0 0 1-3-3z" />
        <path d="M5.9 6.1v.1M8.1 8.4v.1M5.5 9.9v.1M9.9 11v.1" />
      </svg>
    </span>
  );
}
