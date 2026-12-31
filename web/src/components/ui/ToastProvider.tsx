import { createContext, useContext, useState, useCallback, useRef } from 'react';

interface Toast {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
  duration?: number;
}

interface ToastContextValue {
  show: (options: { message: string; type?: 'success' | 'error' | 'info'; duration?: number }) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

export const ToastProvider = ({ children }: { children: React.ReactNode }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);

  const show = useCallback((options: { message: string; type?: 'success' | 'error' | 'info'; duration?: number }) => {
    const id = `toast-${nextId.current++}`;
    setToasts((current) => [...current, { id, message: options.message, type: options.type ?? 'info', duration: options.duration }]);
    const duration = options.duration ?? 4000;
    setTimeout(() => {
      dismiss(id);
    }, duration);
    return id;
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  return (
    <ToastContext.Provider value={{ show, dismiss }}>
      {children}
      <div
        role="alert"
        aria-live="polite"
        className="fixed top-4 right-4 flex flex-col gap-2 z-50 w-64 space-2"
        style={{
          borderRadius: '0.5rem',
          border: '1px solid var(--border)',
          boxShadow: 'var(--shadow-lg)',
        }}
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="rounded-md border p-3 shadow-sm animate-in fade-in-pointer-events"
            style={{
              borderColor:
                toast.type === 'success'
                  ? 'rgba(47, 125, 79, 0.2)'
                : toast.type === 'error'
                  ? 'rgba(217, 67, 47, 0.2)'
                : 'rgba(245, 166, 35, 0.2)',
            }}
          >
            <div className="flex items-start gap-3">
              {toast.type === 'success' && (
                <svg
                  className="h-4 w-4 text-success"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.5 5.5a.5.5 0 010 .5h.5a.5.5 0 01-.5.5H10v2h2v-2h.5a.5.5 0 01.5.5v.5a.5.5 0 01-.5.5H10v-2H8v2H9.5v-.5z" />
                </svg>
              )}
              {toast.type === 'error' && (
                <svg
                  className="h-4 w-4 text-destructive"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.5 5.5a.5.5 0 010 .5h.5a.5.5 0 01-.5.5H10v2h2v-2h.5a.5.5 0 01.5.5v.5a.5.5 0 01-.5.5H10v-2H8v2H9.5v-.5z" />
                </svg>
              )}
              {toast.type === 'info' && (
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <circle cx="10" cy="10" r="8" />
                  <path d="M12 8l4 4m0-4l-4 4" />
                </svg>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm line-clamp-1">{toast.message}</p>
              </div>
              <button
                type="button"
                className="ml-2 rounded-md p-1 hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                onClick={() => dismiss(toast.id)}
                aria-label="Fermer"
              >
                <svg
                  className="h-3 w-3"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                >
                  <path d="M10 8L2 2m10 2l-8-8m0 0l-8 8m8-8v1" />
                </svg>
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}