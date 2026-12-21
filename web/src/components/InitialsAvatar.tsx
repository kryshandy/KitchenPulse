import type { SVGProps } from 'react';

interface Props {
  name: string;
  size?: number;
  className?: string;
}

export function InitialsAvatar({ name, size = 48, className }: Props) {
  const initials = name
    .split(' ')
    .map((w) => w.slice(0, 1))
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?';

  // Deterministic color based on name for visual variety
  const hue = name.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 360;

  return (
    <div
      className={className}
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        borderRadius: '999px',
        background: `hsl(${hue}, 45%, 88%)`,
        color: '#2E240A',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: 'var(--font-heading)',
        fontWeight: 800,
        fontSize: Math.round(size * 0.35),
        lineHeight: 1,
        border: '1px solid var(--border)',
      }}
      aria-hidden="true"
    >
      {initials}
    </div>
  );
}

export function LogoOrInitials({ logoKey, name, size = 48, className }: { logoKey?: string | null; name: string; size?: number; className?: string }) {
  if (logoKey) {
    return (
      <img
        src={`/uploads/${logoKey}`}
        alt=""
        width={size}
        height={size}
        className={className}
        style={{
          width: size,
          height: size,
          minWidth: size,
          minHeight: size,
          borderRadius: 12,
          objectFit: 'cover',
          border: '1px solid var(--border)',
        }}
        loading="lazy"
      />
    );
  }
  return <InitialsAvatar name={name} size={size} className={className} />;
}
