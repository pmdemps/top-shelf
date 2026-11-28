// Hand-drawn SVG: the bottles, the bartender, the cellar, and a few small icons.

type B = { d: string; glass: string; cap: [number, number, number, number, string]; label?: [number, number, number, number, string]; band?: string };
const BOTTLES: Record<string, B> = {
  rye: { d: "M16 9h8v11q0 4 6 6 2 1 2 4v34q0 4-4 4H12q-4 0-4-4V30q0-3 2-4 6-2 6-6z", glass: "#a8571c", cap: [15, 4, 10, 6, "#1c1410"], label: [9, 40, 22, 18, "#1c1410"], band: "#c8a24a" },
  gin: { d: "M17 7h6v9l7 5v43q0 4-4 4H14q-4 0-4-4V21l7-5z", glass: "#8fc9bd", cap: [16, 2, 8, 6, "#c8a24a"], label: [12, 34, 16, 20, "#f0e6d0"], band: "#2a6a8a" },
  tequila: { d: "M15 18h10v7q0 5 6 8 4 2 4 8v23q0 4-4 4H9q-4 0-4-4V41q0-6 4-8 6-3 6-8z", glass: "#e3c46a", cap: [14, 9, 12, 10, "#8a5a2b"], label: [8, 45, 24, 13, "#f0e6d0"], band: "#2f7d4f" },
  rum: { d: "M16 7h8v13q0 5 4 9 3 3 3 8v27q0 4-4 4H13q-4 0-4-4V37q0-5 3-8 4-4 4-9z", glass: "#5b2f1a", cap: [15, 2, 10, 6, "#b3261e"], label: [10, 42, 20, 16, "#e9d8b0"], band: "#b3261e" },
  scotch: { d: "M17 5h6v19q0 4 4 7 3 2 3 6v27q0 4-4 4H14q-4 0-4-4V37q0-4 3-6 4-3 4-7z", glass: "#2f5d46", cap: [16, 0, 8, 6, "#14110f"], label: [11, 42, 18, 16, "#d9b65a"], band: "#2a1d12" },
  mezcal: { d: "M14 14h12v9q0 4 5 7 3 2 3 6v28q0 4-4 4H10q-4 0-4-4V36q0-4 3-6 5-3 5-7z", glass: "#4a4440", cap: [13, 8, 14, 7, "#c9b48a"], label: [8, 41, 24, 14, "#b8532a"], band: "#f0e6d0" },
  moonshine: { d: "M9 15h22v5q3 1 3 5v39q0 4-4 4H10q-4 0-4-4V25q0-4 3-5z", glass: "#c9dcd6", cap: [8, 8, 24, 8, "#8d9693"] },
};
export const TINT: Record<string, string> = Object.fromEntries(Object.entries(BOTTLES).map(([k, b]) => [k, b.glass]));

export function Bottle({ kind, className }: { kind: string; className?: string }) {
  const b = BOTTLES[kind] ?? BOTTLES.rye;
  const [cx, cy, cw, ch, cc] = b.cap;
  return (
    <svg viewBox="0 0 40 72" className={className} aria-hidden="true">
      <rect x={cx} y={cy} width={cw} height={ch} rx="2.5" fill={cc} />
      <path d={b.d} fill={b.glass} />
      <rect x="12" y="30" width="2.5" height="30" rx="1.25" fill="#fff" opacity=".22" />
      {b.label ? (
        <>
          <rect x={b.label[0]} y={b.label[1]} width={b.label[2]} height={b.label[3]} rx="1" fill={b.label[4]} />
          <rect x={b.label[0]} y={b.label[1] + 4} width={b.label[2]} height="2" fill={b.band} />
        </>
      ) : (
        <text x="20" y="49" textAnchor="middle" fontSize="9" fontWeight="800" fill="#2a1d12" fontFamily="sans-serif">
          XXX
        </text>
      )}
    </svg>
  );
}

// A 1920s barkeep: slick hair, handlebar mustache, bow tie, vest.
export function Bartender({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <path d="M6 64q0-20 26-20t26 20z" fill="#f0e6d0" />
      <path d="M6 64q0-18 16-20l10 20zm52 0q0-18-16-20L32 64z" fill="#2f5d46" />
      <path d="M32 47l-7-4v8zm0 0l7-4v8z" fill="#7a2a22" />
      <circle cx="32" cy="47" r="1.8" fill="#5c1f19" />
      <circle cx="32" cy="25" r="13" fill="#e3c39a" />
      <path d="M18.6 23q.4-14 13.4-14t13.4 14q-3-7-9-7.5-3 3-9.8 3.5-5 1-8 4z" fill="#2a1d12" />
      <circle cx="27" cy="24.5" r="1.4" fill="#2a1d12" />
      <circle cx="37" cy="24.5" r="1.4" fill="#2a1d12" />
      <path d="M32 30.500q-4-3-10 .5 1.5 4 5.5 3.5 3-.5 4.5-2.5 1.5 2 4.5 2.5 4 .5 5.5-3.5-6-3.5-10-.5z" fill="#2a1d12" />
    </svg>
  );
}

// The vault: stone arch, a lantern, barrels on their sides. Tap the lantern.
export function CellarScene({ dark, onLantern }: { dark: boolean; onLantern: () => void }) {
  const barrel = (x: number, y: number, r: number) => (
    <g key={`${x}-${y}`}>
      <circle cx={x} cy={y} r={r} fill="#6b4426" stroke="#24170d" strokeWidth="3" />
      <circle cx={x} cy={y} r={r - 6} fill="none" stroke="#4a2e1b" strokeWidth="1.5" />
      <path d={`M${x - r * 0.38} ${y - r * 0.9}v${r * 1.8}M${x + r * 0.38} ${y - r * 0.9}v${r * 1.8}`} stroke="#4a2e1b" strokeWidth="1.2" />
      <circle cx={x} cy={y} r="2.2" fill="#24170d" />
    </g>
  );
  return (
    <svg viewBox="0 0 360 132" className="w-full block" role="img" aria-label="A stone cellar with barrels">
      <defs>
        <radialGradient id="glow">
          <stop offset="0" stopColor="#ffb648" stopOpacity=".55" />
          <stop offset="1" stopColor="#ffb648" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M70 132V82A110 72 0 0 1 290 82v50z" fill="#0b0a09" stroke="#4a443e" strokeWidth="15" strokeDasharray="25 3" />
      <rect x="0" y="128" width="360" height="4" fill="#12100f" />
      {[132, 180, 228].map((x) => barrel(x, 103, 23))}
      {[156, 204].map((x) => barrel(x, 62, 22))}
      {!dark && <circle cx="180" cy="34" r="70" fill="url(#glow)" />}
      <path d="M180 12v10" stroke="#7d6126" strokeWidth="1.5" />
      <g onClick={onLantern} style={{ cursor: "pointer" }}>
        <rect x="165" y="8" width="30" height="36" fill="transparent" />
        <path d="M174 22h12l2 4v12h-16V26z" fill="#7d6126" />
        <rect x="175.5" y="27" width="9" height="10" rx="1" fill={dark ? "#1b1a19" : "#ffd68a"} />
      </g>
      {dark && (
        <g fill="#ffd68a" className="blink">
          <circle cx="104" cy="118" r="1.6" />
          <circle cx="110" cy="118" r="1.6" />
          <circle cx="252" cy="84" r="1.4" />
          <circle cx="257" cy="84" r="1.4" />
        </g>
      )}
      {dark && <rect width="360" height="132" fill="#000" opacity=".45" pointerEvents="none" />}
    </svg>
  );
}

// "This round's on the house."
export function Bubbles() {
  return (
    <div className="bubbles" aria-hidden="true">
      {Array.from({ length: 26 }, (_, i) => {
        const size = 7 + ((i * 7) % 15);
        return (
          <i
            key={i}
            style={{ left: `${(i * 41) % 100}%`, width: size, height: size, animationDuration: `${2.4 + (i % 5) * 0.45}s`, animationDelay: `${(i % 7) * 0.16}s` }}
          />
        );
      })}
    </div>
  );
}

const ICONS = {
  lock: "M6.5 9V7a3.5 3.5 0 0 1 7 0v2M5 9h10v8H5z",
  search: "M9 15A6 6 0 1 0 9 3a6 6 0 0 0 0 12zm4.5-1.500L18 18",
  pin: "M7 3h6l-1 6 3 3H5l3-3zM10 12v6",
  bell: "M5 14V9a5 5 0 0 1 10 0v5l1.5 2h-13zM8.5 18h3",
  copy: "M7 7V4h9v9h-3M4 7h9v9H4z",
  plus: "M10 4v12M4 10h12",
  trash: "M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11",
  pencil: "M4 16l1-4 8-8 3 3-8 8z",
  more: "M5 10h.01M10 10h.01M15 10h.01",
};
export function Icon({ name, className = "w-5 h-5" }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth={name === "more" ? 2.6 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}
