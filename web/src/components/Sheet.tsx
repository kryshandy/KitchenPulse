import { useState, useEffect, useRef } from 'react';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  header?: React.ReactNode;
}

export function Sheet({ open, onClose, children, header }: SheetProps) {
  const [isOpen, setIsOpen] = useState(open);

  useEffect(() => {
    setIsOpen(open);
  }, [open]);

  const focusRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (isOpen) {
      focusRef.current?.showModal();
      const prevActive = document.activeElement as HTMLElement;
      focusRef.current?.setAttribute('data-previousfocus', prevActive?.id || '');
    } else {
      focusRef.current?.close();
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      const previous = focusRef.current?.getAttribute('data-previousfocus');
      if (previous) {
        const el = document.getElementById(previous as string);
        if (el) {
          el.focus();
        }
      }
    };
  }, []);

  if (!isOpen) return null;

  return (
    <div>
      <dialog ref={focusRef} className="sheet">
        <div className="sheet-header">
          {header || <span>Titre</span>}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            style={{
              border: 'none',
              background: 'transparent',
              fontSize: '1.5rem',
              color: 'var(--text-muted)',
              padding: 0,
              position: 'absolute',
              right: '0.75rem',
              top: '0.75rem',
            }}
          >
            ×
          </button>
        </div>
        <div className="sheet-content">{children}</div>
        <div className="sheet-actions">
          <button type="button" onClick={onClose} className="btn btn-secondary">
            Annuler
          </button>
          <button type="button" onClick={onClose} className="btn btn-primary">
            Valider
          </button>
        </div>
      </dialog>
    </div>
  );
}