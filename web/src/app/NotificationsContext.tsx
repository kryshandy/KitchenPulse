import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type NoticeKind = 'success' | 'error' | 'info';

export interface Notice {
  id: string;
  kind: NoticeKind;
  message: string;
}

interface NotificationsContextValue {
  notices: Notice[];
  notify: (kind: NoticeKind, message: string) => void;
  dismiss: (id: string) => void;
}

const NotificationsContext = createContext<NotificationsContextValue | undefined>(undefined);

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `n_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);

  const dismiss = useCallback((id: string) => {
    setNotices((current) => current.filter((n) => n.id !== id));
  }, []);

  const notify = useCallback((kind: NoticeKind, message: string) => {
    const id = makeId();
    setNotices((current) => [...current, { id, kind, message }]);
    window.setTimeout(() => {
      setNotices((current) => current.filter((n) => n.id !== id));
    }, 4200);
  }, []);

  const value = useMemo(() => ({ notices, notify, dismiss }), [notices, notify, dismiss]);
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error('useNotifications must be used within NotificationsProvider');
  return ctx;
}
