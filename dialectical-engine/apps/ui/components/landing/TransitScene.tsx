import type { JSX } from "react";

// A decorative skyline. Static SVG keeps the scene visible during hydration.
// Only the two vehicles move, in response to a choice.
export function TransitScene({ choice }: { choice: number | null }): JSX.Element {
  return (
    <svg viewBox="0 0 480 148" aria-hidden="true" className="transitScene" data-choice={choice}>
      <defs>
        <linearGradient id="evening" x2="0" y2="1">
          <stop stopColor="#272850"/><stop offset=".35" stopColor="#83567d"/>
          <stop offset=".64" stopColor="#ff9e71"/><stop offset="1" stopColor="#ffd58d"/>
        </linearGradient>
        <radialGradient id="sunset">
          <stop stopColor="#ffb151"/><stop offset="1" stopColor="#ffb151" stopOpacity="0"/>
        </radialGradient>
        <pattern id="office" width="17" height="19" patternUnits="userSpaceOnUse">
          <path fill="#f3b488" d="M2 3h3v3H2zM12 3h3v3h-3zM7 9h3v3H7zM2 15h3v3H2z"/>
          <path fill="#a5baff" d="M2 9h3v3H2zM12 15h3v3h-3z"/>
        </pattern>
        <pattern id="windows" width="10" height="8" patternUnits="userSpaceOnUse">
          <rect width="10" height="8" fill="#19263c"/><rect x="2" y="1" width="7" height="6" fill="#ffdfa1"/>
        </pattern>
        <g id="replayCar">
          <rect y="61" width="62" height="18" rx="2" fill="#d7e3ff"/>
          <rect x="2" y="64" width="58" height="8" fill="url(#windows)"/>
          <rect y="73" width="62" height="4" fill="#7694ff"/>
        </g>
      </defs>
      <rect width="480" height="148" fill="url(#evening)"/>
      <circle cx="312" cy="65" r="115" fill="url(#sunset)"/>
      <circle cx="312" cy="65" r="25" fill="#ffe5a7"/>
      <path d="M33 25h53m-28 4h60M269 42h66m-25 3h48M395 23h26" stroke="#ffd19e" opacity=".35"/>
      {Array.from({ length: 28 }, (_, i) =>
        <circle key={i} cx={(i * 193) % 480} cy={(i * 17) % 42} r=".65" fill="#fff5da" />)}
      {["#80577a", "#514267", "#262b4c"].map((fill, layer) =>
        <g key={fill}>{Array.from({ length: 21 }, (_, i) => {
          const x = i * 25 - layer * 8;
          const y = 81 + 11 * layer - ((i * 47 + layer * 13) % 27) - Math.abs(x - 304) * .11;
          return <g key={i}>
            <rect x={x + 4} y={y - (i % 3 === 0 ? 8 : 3)} width="9" height="12" fill={fill}/>
            <rect x={x} y={y} width="23" height={115 - y} fill={fill}/>
            <rect x={x + 2} y={y + 3} width="19" height={108 - y} fill="url(#office)" opacity=".55"/>
          </g>;
        })}</g>)}
      <path d="M0 85H480M27 86v38m86-38v38m86-38v38m86-38v38m86-38v38m86-38v38" stroke="#171c32" strokeWidth="8"/>
      <path d="M0 81H480" stroke="#c7cdef" strokeWidth="2"/>
      <g className="sceneRail">
        <use href="#replayCar" x="-13"/><use href="#replayCar" x="51"/>
        <use href="#replayCar" x="115"/><use href="#replayCar" x="179"/>
        <path d="M239 61h6l14 17h-20" fill="#d7e3ff"/><path d="M241 64h4l7 8h-11" fill="#19263c"/>
      </g>
      <rect y="116" width="480" height="32" fill="#20233c"/>
      <path d="M0 118H480" stroke="#e8a56a" strokeWidth="2"/>
      <path d="M0 141H480" stroke="#f7bf87" strokeDasharray="19 18"/>
      <g className="sceneBus">
        <path d="M306 129l4-22h85v22" fill="#ffab51"/>
        <rect x="312" y="110" width="80" height="10" fill="url(#windows)"/>
        <path d="M307 125l-65 9 65-6z" fill="#fff7c0" opacity=".5"/>
        <circle cx="321" cy="129" r="5" stroke="#121727" strokeWidth="4" fill="#abb5d1"/>
        <circle cx="380" cy="129" r="5" stroke="#121727" strokeWidth="4" fill="#abb5d1"/>
      </g>
    </svg>
  );
}
