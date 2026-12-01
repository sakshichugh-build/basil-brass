// A copper charger seen from above, a slice of light across it, a torched dessert in the well.
// Drawn in flat shapes (no gradients): rings in tonal steps, one light band clipped to the plate.
export default function Plate() {
  return (
    <svg className="plate" viewBox="0 0 600 600" role="img" aria-label="A copper plate lit by a slice of light, with a torched dessert in the centre">
      <defs><clipPath id="disc"><circle cx="300" cy="300" r="292" /></clipPath></defs>
      <circle cx="300" cy="300" r="292" fill="#7a4023" />
      <circle cx="300" cy="300" r="284" fill="#a9612f" />
      <circle cx="300" cy="300" r="262" fill="#b66b39" />
      <circle cx="300" cy="300" r="238" fill="#c07643" />
      <circle cx="300" cy="300" r="214" fill="#c97f4a" />
      <g clipPath="url(#disc)">
        <polygon points="214,0 392,0 352,600 160,600" fill="#fff1d6" opacity="0.2" />
        <polygon points="262,0 348,0 316,600 236,600" fill="#fff1d6" opacity="0.2" />
        <polygon points="0,0 214,0 160,600 0,600" fill="#120c08" opacity="0.34" />
        <polygon points="392,0 600,0 600,600 352,600" fill="#120c08" opacity="0.3" />
      </g>
      <circle cx="300" cy="300" r="158" fill="#e1d4ba" />
      <circle cx="300" cy="300" r="146" fill="#efe3cc" />
      <ellipse cx="300" cy="352" rx="76" ry="14" fill="#120c08" opacity="0.18" />
      <circle cx="300" cy="300" r="70" fill="#f5ecd6" />
      <circle cx="300" cy="294" r="62" fill="#a96a30" />
      <path d="M262 288a40 40 0 0 1 70-14M270 312a46 46 0 0 0 58 6M296 268a22 22 0 0 1 30 12" fill="none" stroke="#7a4822" strokeWidth="7" strokeLinecap="round" />
      <path d="M258 304a44 44 0 0 1 8-26" fill="none" stroke="#e8c58a" strokeWidth="5" strokeLinecap="round" opacity="0.8" />
      <g>
        <circle cx="272" cy="286" r="12" fill="#e3a42a" /><circle cx="268" cy="282" r="3.5" fill="#ffe9a8" />
        <circle cx="326" cy="274" r="11" fill="#e3a42a" /><circle cx="322" cy="270" r="3.2" fill="#ffe9a8" />
        <circle cx="306" cy="322" r="12" fill="#e3a42a" /><circle cx="302" cy="318" r="3.5" fill="#ffe9a8" />
        <path d="M274 270c10-12 22-8 24 2-12 6-20 6-24-2zM326 258c8-14 20-12 22-2-10 8-18 8-22 2zM300 306c10-8 22-2 22 8-12 4-20 2-22-8z" fill="#5d8a3a" />
      </g>
    </svg>
  );
}
