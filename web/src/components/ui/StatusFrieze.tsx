import { FC, useState, useEffect } from 'react';

interface StatusFriezeProps {
  /** Étiquettearia-live pour l'accessibilité */
  ariaLabel?: string;
  /** Classe CSS supplémentaire */
  className?: string;
  /** Statut courant */
  currentStep?: 'received' | 'preparing' | 'ready' | 'served';
}

/** Frise de statut de commande simplifiée */
export const StatusFrieze: FC<StatusFriezeProps> = ({
  ariaLabel = 'étapes de la commande',
  className,
  currentStep,
}) => {
  const [step, setStep] = useState(currentStep || 'received');

  useEffect(() => {
    setStep(currentStep!);
  }, [currentStep]);

  const labels: Record<string, string> = {
    received: 'Reçue',
    preparing: 'En préparation',
    ready: 'Prête',
    served: 'Servie',
  };

  const widths: Record<string, string> = {
    received: '20%',
    preparing: '40%',
    ready: '60%',
    served: '80%',
};

  return (
    <div
      className={[
        'status-frieze',
        'flex',
        'items-center',
        'gap-2',
        'px-2',
        'py-1',
        'rounded-md',
        'text-xs',
        className,
      ].filter(Boolean).join(' ')}
      aria-label={ariaLabel}
      role="status"
      aria-live="polite"
    >
      <div className="font-medium">{labels[step]}</div>
      <div className="flex gap-1">
        {[...Array(4).keys()].map((i) => {
          const s = ['received', 'preparing', 'ready', 'served'][i];
          const w = widths[s];
          const isActive = step === s;
          return (
            <div
              key={s}
              className={`w-[${w}] bg-muted rounded-full opacity-${step === s ? '100' : '50'} transition-opacity duration-300`}
            />
          );
        })}
      </div>
    </div>
  );
};