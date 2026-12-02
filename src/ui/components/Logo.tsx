/** Marca Akribe: monograma "A" cuja travessa é um ✓ (degrau reverificar) + nome em minúsculas. */

export function Mark({ size = 32, dark = false, title }: { size?: number; dark?: boolean; title?: string }) {
  return (
    <svg
      width={size}
      height={size * (270 / 220)}
      viewBox="40 20 220 270"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ display: 'block', flex: 'none' }}
    >
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M78 268 L146 42 L226 268" stroke={dark ? '#FFFFFF' : '#0F2A44'} strokeWidth="30" />
        <path d="M92 184 L132 222 L208 132" stroke="#14A39A" strokeWidth="30" />
      </g>
    </svg>
  );
}

export function Logo({ height = 30, dark = false }: { height?: number; dark?: boolean }) {
  return (
    <span className="logo" style={{ display: 'inline-flex', alignItems: 'center', gap: height * 0.28 }} aria-label="akribe" role="img">
      <Mark size={height * 0.815} dark={dark} />
      <span
        aria-hidden="true"
        style={{
          fontFamily: 'var(--font)',
          fontWeight: 700,
          fontSize: height * 0.9,
          letterSpacing: '-0.02em',
          lineHeight: 1,
          color: dark ? '#fff' : 'var(--navy)',
          marginTop: -height * 0.06,
        }}
      >
        akribe
      </span>
    </span>
  );
}
