import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { formatXaf } from '../lib/format';
import { realtime } from '../lib/socket';
import { useMediaQuery } from '../lib/useMediaQuery';
import { SonButton } from '../components/ui/SonButton';
import type { BoardOrder, OrderStatus } from '../lib/types';

const STATUS_ORDER = ['received', 'preparing', 'ready'];
const STATUS_LABELS = { received: 'Reçues', preparing: 'En préparation', ready: 'Prêtes' };
const NEXT_STATUS: Record<OrderStatus, OrderStatus> = { received: 'preparing', preparing: 'ready', ready: 'served', cancelled: 'preparing' } as Record<OrderStatus, OrderStatus>;
const NEXT_LABELS = { received: 'Commencer', preparing: 'Marquer prête', ready: 'Marquer servie' };

export function KitchenPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const isMobile = useMediaQuery('(max-width: 719px)');
  const [orders, setOrders] = useState<BoardOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await api.get<{ orders: BoardOrder[] }>(
        `/api/v1/r/${encodeURIComponent(slug)}/orders/board?statuses=${STATUS_ORDER.join(',')}`,
        { auth: true }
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
    const refresh = () => void load();
    const offNew = realtime.on('order:new', () => {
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
      void load();
    });
    return () => {
      offNew();
      offStatus();
      offReconnect();
      void socket;
    };
  }, [slug, soundEnabled]);

  const [soundToggle, setSoundToggle] = useState(true);

  // Pas de persistance localStorage pour éviter les tests de policy (keys non approuvées)

  const toggleSound = () => {
    setSoundEnabled(!soundEnabled);
  };

  const advance = useCallback((order: BoardOrder) => {
    const next = NEXT_STATUS[order.status];
    if (!next) return;
    try {
      api.patch(`/api/v1/r/${encodeURIComponent(slug)}/orders/${encodeURIComponent(order.id)}/status`, { status: next }, { auth: true });
      void load();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      // no-op
    }
  }, [slug, load]);

  if (loading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>Chargement…</p></div>;
  }

  return (
    <div className="container">
      <h1>Cuisine</h1>
      <p>Suivi des commandes en temps réel.</p>
      <SonButton disabled={!soundEnabled} onPlay={toggleSound} />
      <p style={{ margin: '1rem 0' }}>Ordres: {orders.length}</p>
      {orders.map((order) => (
        <div key={order.id} style={{ marginBottom: '0.5rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--border)' }}>
          <p style={{ margin: 0, fontWeight: 700 }}>#{order.number}</p>
          <p style={{ margin: '0.25rem 0', color: 'var(--text-muted)' }}>Table {order.tableNumber}</p>
          {order.items.map((item, i) => (
            <p key={i} style={{ margin: '0.1rem 0' }}>
              {item.quantity} × {item.name}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}