import { useNotifications } from '../app/NotificationsContext';

export function Notifications() {
  const { notices, dismiss } = useNotifications();
  return (
    <div className="notifications" aria-live="polite" aria-label="Notifications">
      {notices.map((notice) => (
        <div key={notice.id} className={`notice notice-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          <span>{notice.message}</span>
          <button type="button" className="notice-close" onClick={() => dismiss(notice.id)} aria-label="Fermer la notification">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
