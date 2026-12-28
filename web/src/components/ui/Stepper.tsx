import { FC } from 'react';

interface StepperProps {
  /** Valeur actuelle */
  value: number;
  /** Pas d'incrémentation */
  step?: number;
  /** Désactiver le bouton diminuer */
  canDecrement?: boolean;
  /** Désactiver le bouton augmenter */
  canIncrement?: boolean;
  /** Classe CSS supplémentaire */
  className?: string;
}

/** Stepper de quantité */
export const Stepper: FC<StepperProps> = ({
  value,
  step = 1,
  canDecrement = true,
  canIncrement = true,
  className,
}) => (
  <div className={[
    'inline-flex items-center rounded-md bg-muted p-1',
    className,
  ].filter(Boolean).join(' ')}>
    <button
      type="button"
      className={[
        'rounded-l-md p-1 text-sm font-medium hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
        canDecrement ? '' : 'pointer-events-none cursor-not-allowed opacity-50',
      ].filter(Boolean).join(' ')}
      onClick={() => {}}
      aria-label="Décrémenter"
      disabled={!canDecrement}
    >
      -
    </button>
    <span className="mx-2">{value}</span>
    <button
      type="button"
      className={[
        'rounded-r-md p-1 text-sm font-medium hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
        canIncrement ? '' : 'pointer-events-none cursor-not-allow opacity-50',
      ].filter(Boolean).join(' ')}
      onClick={() => {}}
      aria-label="Incrémenter"
      disabled={!canIncrement}
    >
      +
    </button>
  </div>
);