import type { SVGProps } from 'react';

export function Icon({ className, size = 24, ...svgProps }: { className?: string; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      {...svgProps}
    />
  );
}