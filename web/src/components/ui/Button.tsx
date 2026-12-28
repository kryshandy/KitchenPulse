import { FC, MouseEvent } from 'react';

export interface ButtonProps {
  /** Label du bouton */
  children: React.ReactNode;
  /** Variante du bouton : primary, secondary, discreet, danger, loading */
  variant?: 'primary' | 'secondary' | 'discreet' | 'danger' | 'loading';
  /** Désactiver le bouton */
  disabled?: boolean;
  /** Texte alternatif pour les lecteurs d'écran */
  ariaLabel?: string;
  /** Classe CSS supplémentaire */
  className?: string;
  /** Gestionnaire de clic */
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  /** Type de bouton (submit, button, reset) */
  type?: 'submit' | 'button' | 'reset';
}

/** Bouton avec variantes visuelles et état de chargement */
export const Button: FC<ButtonProps> = ({
  children,
  variant = 'primary',
  disabled = false,
  ariaLabel,
  className,
  onClick,
  type = 'button',
}) => {
  const baseClasses = 'btn inline-flex items-center justify-center rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed';

  const variantClasses = {
    primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
    secondary: 'bg-secondary text-secondary-hover hover:bg-secondary/80',
    discreet: 'bg-muted text-muted hover:bg-muted/80',
    danger: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
    loading: 'opacity-50 cursor-not-allowed pointer-events-none',
  };

  return (
    <button
      className={`${baseClasses} ${variantClasses[variant]} ${className || ''}`}
      disabled={disabled || variant === 'loading'}
      aria-label={ariaLabel}
      onClick={onClick}
      type={type}
    >
      {variant === 'loading' ? (
        <span className="inline-block animate-spin h-4 w-4 border-2 border-current border-t-transparent rounded-full" />
      ) : (
        children
      )}
    </button>
  );
};