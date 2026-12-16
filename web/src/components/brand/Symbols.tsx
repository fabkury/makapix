/**
 * The two ways into the Club: drawing pixels and lighting them up. Smooth, like
 * the rest of the interface, and drawn to sit beside Monster's buttons: white
 * outline, black inside, the Eye's pink to cyan.
 */
import { useId } from 'react';

const iris = (id: string, end: number) => (
  <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="20" y1="20" x2={end} y2={end}>
    <stop stopColor="#ff6f91" />
    <stop offset=".55" stopColor="#b9a5d6" />
    <stop offset="1" stopColor="#3fe3f4" />
  </linearGradient>
);

// A heart on a 7 x 6 LED matrix
const HEART = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];

export function DrawSymbol() {
  const id = `draw-${useId().replace(/:/g, '')}`;
  return (
    <svg className="club-symbol" viewBox="0 0 160 160" aria-hidden="true">
      <defs>{iris(id, 140)}</defs>
      <path d="M17 121c17-24 31-25 33-9 2 17-14 30-6 33 11 4 20-22 36-21 13 1 9 16 24 16 14 0 18-11 38-12" fill="none" stroke={`url(#${id})`} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round"/>
<g transform="translate(62 114) rotate(38)" strokeLinejoin="round">
      <path d="M0 0-15-31V-102a9 9 0 0 1 9-9H6a9 9 0 0 1 9 9v71z" fill="#000" stroke="#fff" strokeWidth="10.5"/>
      <path d="M0 0-15-31V-102a9 9 0 0 1 9-9H6a9 9 0 0 1 9 9v71z" fill="#101116"/>
      <path d="M-15-31v-58h30v58z" fill="#ffd43f"/>
      <path d="M-15-31v-58h9v58z" fill="#ffe68a"/>
      <path d="M7-31v-58h8v58z" fill="#e0a912"/>
      <path d="M-15-89h30v9h-30z" fill="#9a9aa2"/>
      <path d="M-15-102a9 9 0 0 1 9-9H6a9 9 0 0 1 9 9v13h-30z" fill="#ff6f91"/>
      <path d="M-15-31h30L5-10H-5z" fill="#f6e3c4"/>
      <path d="M-5.2-10.5h10.4L0 0z" fill="#22232b"/>
      </g>
      </svg>
  );
}

export function BuildSymbol() {
  const id = `build-${useId().replace(/:/g, '')}`;
  return (
    <svg className="club-symbol" viewBox="0 0 160 160" aria-hidden="true">
      <defs>{iris(id, 112)}</defs>
      <path d="m42 128-9 17M106 128l9 17" stroke="#fff" strokeWidth="7" strokeLinecap="round"/>
      <rect x="13" y="22" width="122" height="104" rx="15" fill="#000" stroke="#fff" strokeWidth="5.5"/>
      {HEART.map((row, y) =>
        Array.from(row).map((cell, x) => (
          <circle
            key={`${x}-${y}`}
            cx={30.5 + x * 14.5}
            cy={38 + y * 14.4}
            r="5.2"
            fill={cell === 'X' ? `url(#${id})` : '#2a2c36'}
          />
        )),
      )}
<g transform="translate(101 90) rotate(-45)" strokeLinejoin="round">
      <path d="M-5 0v30h-7v10c0 3 2 5 3 8v10q0 8 9 8t9-8V48c1-3 3-5 3-8V30H5V0L0-5z" fill="#000" stroke="#000" strokeWidth="13"/>
      <path d="M-5 0v30h-7v10c0 3 2 5 3 8v10q0 8 9 8t9-8V48c1-3 3-5 3-8V30H5V0L0-5z" fill="#000" stroke="#fff" strokeWidth="6.5"/>
      <path d="M-5 0v32H5V0L0-5z" fill="#c9cbd3"/>
      <path d="M-5 0v32h4V-4z" fill="#fff"/>
      <path d="M-12 30h24v10c0 3-2 5-3 8v10q0 8-9 8t-9-8V48c-1-3-3-5-3-8z" fill="#c2611f"/>
      <path d="M-12 30h8v36q-5-2-5-8V48c-1-3-3-5-3-8z" fill="#e58441"/>
      </g>
      </svg>
  );
}
