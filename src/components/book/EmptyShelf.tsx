/** Ilustración propia para la biblioteca vacía: una estantería serena que espera libros. */
export function EmptyShelf({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 360 200"
      className={className}
      role="img"
      aria-label="Estantería vacía con unos cuantos libros esperando"
      focusable="false"
    >
      <ellipse cx="180" cy="176" rx="142" ry="9" fill="var(--ink)" opacity="0.07" />
      <circle cx="180" cy="96" r="82" fill="var(--accent-soft)" opacity="0.55" />
      <circle cx="262" cy="58" r="10" fill="var(--brass-soft)" />
      <circle cx="96" cy="48" r="5" fill="var(--brass-soft)" />

      {/* Estantes */}
      <path d="M58 60v116M302 60v116" stroke="var(--ink-3)" strokeWidth="2" strokeLinecap="round" opacity="0.5" />
      <path d="M58 154h244" stroke="var(--ink-2)" strokeWidth="2.4" strokeLinecap="round" opacity="0.7" />

      {/* Libros de pie, algunos inclinados */}
      <rect x="78" y="96" width="22" height="58" rx="3" fill="var(--surface)" stroke="var(--accent)" strokeWidth="2" />
      <path d="M84 106h10M84 112h10" stroke="var(--accent)" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />

      <rect x="104" y="82" width="26" height="72" rx="3" fill="var(--surface)" stroke="var(--ink-2)" strokeWidth="2" />
      <path d="M110 94h14M110 101h14M110 108h8" stroke="var(--ink-2)" strokeWidth="1.6" strokeLinecap="round" opacity="0.5" />

      <g transform="rotate(-11 150 154)">
        <rect x="136" y="98" width="24" height="56" rx="3" fill="var(--surface)" stroke="var(--brass)" strokeWidth="2" />
        <path d="M142 108h12M142 114h12" stroke="var(--brass)" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
      </g>

      <rect x="176" y="90" width="20" height="64" rx="3" fill="var(--accent)" opacity="0.92" />
      <path d="M181 102h10M181 108h10M181 114h6" stroke="var(--surface)" strokeWidth="1.8" strokeLinecap="round" opacity="0.85" />

      {/* Libro abierto apoyado */}
      <g transform="translate(214 118)">
        <path d="M0 12c12-6 24-6 34 0 10-6 22-6 34 0v26c-12-6-24-6-34 0-10-6-22-6-34 0Z" fill="var(--surface)" stroke="var(--ink-2)" strokeWidth="2" strokeLinejoin="round" />
        <path d="M34 12v26" stroke="var(--ink-2)" strokeWidth="2" />
        <path d="M10 22c7-2 12-2 17 0M10 29c7-2 12-2 17 0M41 22c7-2 12-2 17 0M41 29c7-2 12-2 17 0" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" />
      </g>
    </svg>
  );
}
