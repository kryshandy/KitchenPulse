import { FC, useState } from 'react';

interface DialogProps {
  /** Titre du dialog */
  title: string;
  /** Message du dialog */
  message: string;
  /** Bouton principal (OK / Confirm) */
  confirmLabel?: string;
  /** Bouton secondaire (Annuler) */
  cancelLabel?: string;
  /** Gestionnaire de confirmation */
  onConfirm: () => void;
  /** Gestionnaire d'annulation */
  onCancel?: () => void;
  /** Classe CSS supplémentaire */
  className?: string;
}

/** Dialog de confirmation remplacé à window.confirm */
export const ConfirmDialog: FC<DialogProps> = ({
  title,
  message,
  confirmLabel = 'Confirmer',
  cancelLabel = 'Annuler',
  onConfirm,
  onCancel,
  className,
}) => {
  return (
    <dialog
      className={[
        'fixed',
        'inset-0',
        'z-50',
        'flex',
        'items-center',
        'justify-center',
        'bg-black/50',
        'backdrop-blur-sm',
        'rounded-lg',
        'p-6',
        'shadow-lg',
        'transition-scale',
        className,
      ].filter(Boolean).join(' ')}
      open
      onClose={() => onCancel?.()}
      role="dialog"
      aria-modal
    >
      <div className="bg-white p-6 rounded-lg w-full max-w-md mx-4 shadow-lg transform transition-scale">
        <h3 className="text-lg font-medium mb-4">{title}</h3>
        <p className="text-muted-foreground mb-6">{message}</p>
        <div className="flex justify-end gap-3">
          <button
            type="button"
            className="btn btn-ghost flex items-center gap-2"
            onClick={() => onCancel?.()}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onConfirm();
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
};