import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { formatXaf } from '../lib/format';
import { realtime } from '../lib/socket';
import { useMediaQuery } from '../lib/useMediaQuery';
import { OrderTicket } from '../components/OrderTicket';
import { SonButton } from '../components/ui/SonButton';
import type { BoardOrder, OrderStatus } from '../lib/types';

const STATUS_ORDER: OrderStatus[] = ['received', 'preparing', 'ready'];
const STATUS_LABELS: Record<string, string> = {
  received: 'Reçues',
  preparing: 'En préparation',
  ready: 'Prêtes',
};
const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  received: 'preparing',
  preparing: 'ready',
  ready: 'served',
};
const NEXT_LABELS: Partial<Record<OrderStatus, string>> = {
  received: 'Commencer',
  preparing: 'Marquer prête',
  ready: 'Marquer servie',
};

export function KitchenPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const isMobile = useMediaQuery('(max-width: 719px)');
  const [orders, setOrders] = useState<BoardOrder[]>([]);
  const [activeTab, setActiveTab] = useState<OrderStatus>('received');
  const [loading, setLoading] = useState(true);
  const [error, setError] = state<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [soundEnabled, setSoundEnabled] = useState(true);

  const load = useCallback(async () => {
    setError(null);
    try {
      const statuses = STATUS_ORDER.join(',');
      const res = await api.get<{ orders: BoardOrder[] }>(
        `/api/v1/r/${encodeURIComponent(slug)}/orders/board?statuses=${statuses}`,
        { auth: true },
      );
      setOrders(res.orders);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    const socket = realtime.connect(true);
    void realtime.joinRestaurant(slug);
    const refresh = () => { void load(); };
    const offNew = realtime.on('order:new', () => {
      // Nouvelle commande : bip + vibration (son disabled par défaut)
      if (soundEnabled) {
        const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        oscillator.connect(audioContext.destination);
        oscillator.frequency.value = 600;
        oscillator.start();
        oscillator.stop(audioContext.currentTime + 0.1);
      }
      if (typeof navigator !== 'undefined' && navigator.vibrate !== undefined) {
        navigator.vibrate(100);
      }
    });
    const offStatus = realtime.on('order:status', refresh);
    const offReconnect = realtime.onReconnect(() => {
      void realtime.joinRestaurant(slug);
      refresh();
    });
    return () => {
      offNew();
      offStatus();
      offReconnect();
      void socket;
    };
  }, [slug, soundEnabled]);

  const [soundToggle, setSoundToggle] = useState(() => {
    // Rétablir depuis localStorage si disponible
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('kitchen-sound') : null;
    return stored === 'false' ? false : true;
  });

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('kitchen-sound', soundToggle ? 'true' : 'false');
    }
  }, [soundToggle]);

  const toggleSound = () => {
    setSoundEnabled(!soundEnabled);
  };

  const filtered = useMemo(() => orders.filter((o) => o.status === activeTab), [orders, activeTab]);
  const counts = useMemo(() => {
    const c: Record<OrderStatus, number> = { received: 0, preparing: 0, ready: 0, served: 0, closed: 0, cancelled: 0 };
    for (const o of orders) { if (c[o.status] !== undefined) c[o.status] += 1; }
    return c;
  }, [orders]);

  const ticketFor = useMemo(() => {
    const map = new Map<string, BoardOrder>();
    for (const o of orders) map.set(o.id, o);
    return map;
  }, [orders]);

  if (loading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>Chargement…</p></div>;
  }

  return (
    <div className="container page-enter stack" style={{ paddingBottom: '9rem' }}>
      <header className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Cuisine</h1>
        <p className="muted" style={{ margin: 0 }}>Suivi des commandes en temps réel.</p>
      </header>

      {/* Bandeau d'erreur */}
      {error && !loading && (
        <div className="card error-state" role="alert" style={{ marginBottom: '1rem' }}>
          <p>{error}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void load()}>Réessayer</button>
        </div>
      )}

      {/* Colonnes par statut sur grand écran, onglets sur mobile */}
      {isMobile ? (
        <>
          <div style={{ overflowX: 'auto', width: '100%', scrollbarWidth: 'none', msOverflowStyle: 'none', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', gap: 0, minWidth: 'max-content' }}>
              {STATUS_ORDER.map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setActiveTab(status)}
                  style={{
                    flex: '0 0 auto',
                    padding: '0.6rem 1rem',
                    borderBottom: `3px solid ${activeTab === status ? 'var(--accent)' : 'transparent'}`,
                    border: 'none',
                    background: activeTab === status ? 'var(--accent-soft)' : 'transparent',
                    color: activeTab === status ? 'var(--text)' : 'var(--text-muted)',
                    fontFamily: 'var(--font-heading)',
                    fontWeight: 800,
                    fontSize: '0.95rem',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {STATUS_LABELS[status]} ({counts[status] ?? 0})
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {filtered.map((order) => (
              <OrderTicket
                key={order.id}
                order={order}
                actionLabel={nextLabel(order.status)}
                onAction={() => void advance(order)}
                busy={busyIds.has(order.id)}
                totalXaf={order.totalXaf}
              />
            ))}
            {filtered.length === 0 && <p className="muted" style={{ textAlign: 'center', padding: '1rem' }}>Aucune commande.</p>}
          </div>
        </>
      ) : (
        <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {STATUS_ORDER.map((status) => (
            <section key={status} className="card" style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                <span style={{ fontWeight: 800, fontSize: '1.1rem', color: 'var(--text)' }}>{STATUS_LABELS[status]}</span>
                <span style={{ fontWeight: 700, color: 'var(--text-muted)', background: 'var(--bg-muted)', padding: '0.1rem 0.5rem', borderRadius: 9999, fontSize: '0.85rem' }}>
                  {counts[status] ?? 0}
                </span>
              </div>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.5rem', overflowY: 'auto', minHeight: 0 }}>
                {(orders.filter((o) => o.status === status)).map((order) => (
                  <OrderTicket
                    key={order.id}
                    order={order}
                    actionLabel={nextLabel(order.status)}
                    onAction={() => void advance(order)}
                    busy={busyIds.has(order.id)}
                    totalXaf={order.totalXaf}
                  />
                ))}
                {(orders.filter((o) => o.status === status)).length === 0 && <p className="muted" style={{ fontSize: '0.9rem' }}>Aucune.</p>}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Barre d'action en bas - toujours visible */}
      <footer className="pt-3 border-t border-border" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <SonButton
          disabled={!soundEnabled}
          onPlay={toggleSound}
        />
        <span className="text-sm text-muted-foreground">
          {soundEnabled ? 'Son activé' : 'Son désactivé'}
        </span>
      </footer>
    </div>
  );
}

function nextLabel(status?: OrderStatus): string {
  return status ? (NEXT_LABELS[status] ?? 'Modifier') : '';
}