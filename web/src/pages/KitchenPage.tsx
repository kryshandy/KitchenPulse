import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { formatRelativeMinutes, formatTime } from '../lib/format';
import { realtime } from '../lib/socket';
import type { BoardOrder, OrderStatus } from '../lib/types';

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

export function KitchenPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [orders, setOrders] = useState<BoardOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await api.get<{ orders: BoardOrder[] }>(`/api/v1/r/${encodeURIComponent(slug)}/orders/board?statuses=received,preparing,ready`, { auth: true });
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
    const offNew = realtime.on('order:new', refresh);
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
  }, [slug, load]);

  async function advance(order: BoardOrder) {
    const next = NEXT_STATUS[order.status];
    if (!next) return;
    setBusyId(order.id);
    try {
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/orders/${encodeURIComponent(order.id)}/status`, { status: next }, { auth: true });
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  const groups = useMemo(() => {
    const by: Record<string, BoardOrder[]> = { received: [], preparing: [], ready: [] };
    for (const o of orders) {
      if (!by[o.status]) by[o.status] = [];
      by[o.status].push(o);
    }
    return by;
  }, [orders]);

  return (
    <div className="container page-enter stack">
      <div className="page-header">
        <h1>Cuisine</h1>
        <p className="muted">Suivi des commandes en temps réel.</p>
      </div>

      {error ? <div className="card error-state" role="alert"><p>{error}</p><button className="btn btn-secondary" type="button" onClick={() => void load()}>Réessayer</button></div> : null}
      {loading ? <div className="card loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>Chargement…</p></div> : null}

      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
        {(['received', 'preparing', 'ready'] as const).map((status) => (
          <section key={status} className="card" style={{ padding: '1rem' }}>
            <h2 style={{ marginTop: 0 }}>{STATUS_LABELS[status]} ({(groups[status] ?? []).length})</h2>
            <div className="stack">
              {(groups[status] ?? []).length === 0 ? <p className="muted">Aucune commande.</p> : (groups[status] ?? []).map((order) => (
                <article key={order.id} className="card" style={{ padding: '0.85rem', boxShadow: 'none' }}>
                  <div className="stack" style={{ gap: '0.5rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <strong>{order.number}</strong>
                      <span className="muted">{formatTime(order.createdAt)}</span>
                    </div>
                    <p className="muted" style={{ margin: 0 }}>{order.serviceType === 'dine_in' ? `Table ${order.tableNumber ?? '?'}` : order.serviceType === 'takeaway' ? 'À emporter' : 'Livraison'} · {formatRelativeMinutes(order.createdAt)}</p>
                    {order.notes ? <p style={{ margin: 0 }}><strong>Note :</strong> {order.notes}</p> : null}
                    <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
                      {order.items.map((item, idx) => <li key={`${order.id}-${idx}`}>{item.quantity} × {item.name}</li>)}
                    </ul>
                    {NEXT_STATUS[order.status] ? (
                      <button type="button" className="btn btn-primary" disabled={busyId === order.id} onClick={() => void advance(order)}>
                        {busyId === order.id ? '...' : `Passer à "${labelNext(NEXT_STATUS[order.status])}"`}
                      </button>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function labelNext(status?: OrderStatus): string {
  const map: Record<string, string> = { preparing: 'en préparation', ready: 'prête', served: 'servie' };
  return status ? (map[status] ?? status) : '';
}
