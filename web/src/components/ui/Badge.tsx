import { FC } from 'react';

interface BadgeProps {
  /** Texte du badge */
  children: React.ReactNode;
  /** Variante : default, success, danger, info, accent */
  variant?: 'default' | 'success' | 'danger' | 'info' | 'accent';
  /** Taille : small, default, large */
  size?: 'small' | 'default' | 'large';
  /** ClassName supplémentaire */
  className?: string;
}

/** Badge */
export const Badge: FC<BadgeProps> = ({
  children,
  variant = 'default',
  size = 'default',
  className,
}) => {
  const sizeStyles = {
    small: 'text-xs py-1 px-2',
    default: 'text-sm py-1.5 px-3',
    large: 'text-lg py-2 px-4',
  };

  const variantStyles = {
    default: 'bg-border text-foreground',
    success: 'bg-success/10 text-success',
    danger: 'bg-destructive/10 text-destructive',
    info: 'bg-info/10 text-info',
    accent: 'bg-accent/10 text-accent',
  };

  return (
    <span className={[
      'inline-flex items-center rounded-md',
      sizeStyles[size],
      variantStyles[variant],
      className,
    ].filter(Boolean).join(' ')}>{children}</span>
  );
};