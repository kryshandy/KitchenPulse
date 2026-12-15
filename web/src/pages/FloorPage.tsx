import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { formatDateTime, formatXaf } from '../lib/format';
import { realtime } from '../lib/socket';
import type { BoardOrder, OrderStatus } from '../lib/types';

const STATUS_LABELS: Record<string, string> = {
  received: 'Reçue', preparing: 'En préparation', ready: 'Prête', served: 'Servie', closed: 'Clôturée', cancelled: 'Annulée',
};

export function FloorPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [orders, setOrders] = useState<BoardOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await api.get<{ orders: BoardOrder[] }>(`/api/v1/r/${encodeURIComponent(slug)}/orders/board?statuses=ready,served`, { auth: true });
      setOrders(res.orders);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => { setLoading(true); void load(); }, [load]);

  useEffect(() => {
    realtime.connect(true);
    void realtime.joinRestaurant(slug);
    const refresh = () => { void load(); };
    const offStatus = realtime.on('order:status', refresh);
    const offPay = realtime.on('payment:update', refresh);
    const offReconnect = realtime.onReconnect(() => { void realtime.joinRestaurant(slug); refresh(); });
    return () => { offStatus(); offPay(); offReconnect(); };
  }, [slug, load]);

  async function markServed(order: BoardOrder) {
    setBusyId(order.id);
    try {
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/orders/${encodeURIComponent(order.id)}/status`, { status: 'served' }, { auth: true });
      await load();
    } catch (err) { setError(getErrorMessage(err)); } finally { setBusyId(null); }
  }

  async function createAndConfirmCash(order: BoardOrder) {
    setBusyId(order.id);
    try {
      const idempotencyKey = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `cash_${order.id}_${Date.now()}`;
      const created = await api.post<{ payment: { id: string } }>(
        `/api/v1/r/${encodeURIComponent(slug)}/orders/${encodeURIComponent(order.id)}/payments`,
        { method: 'cash', idempotencyKey },
        { auth: true },
      );
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/payments/${encodeURIComponent(created.payment.id)}/confirm`, {}, { auth: true });
      await load();
    } catch (err) { setError(getErrorMessage(err)); } finally { setBusyId(null); }
  }

  const groups = useMemo(() => {
    const by: Record<string, BoardOrder[]> = { ready: [], served: [] };
    for (const o of orders) { (by[o.status] ??= []).push(o); }
    return by;
  }, [orders]);

  return (
    <div className="container page-enter stack">
      <div className="page-header">
        <h1>Service / Caisse</h1>
        <p className="muted">Commandes prêtes à servir et encaissement.</p>
      </div>
      {error ? <div className="card error-state" role="alert"><p>{error}</p><button className="btn btn-secondary" type="button" onClick={() => void load()}>Réessayer</button></div> : null}
      {loading ? <div className="card loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>Chargement…</p></div> : null}
      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        {(['ready', 'served'] as const).map((status) => (
          <section key={status} className="card" style={{ padding: '1rem' }}>
            <h2 style={{ marginTop: 0 }}>{STATUS_LABELS[status]} ({(groups[status] ?? []).length})</h2>
            <div className="stack">
              {(groups[status] ?? []).length === 0 ? <p className="muted">Aucune commande.</p> : (groups[status] ?? []).map((order) => (
                <article key={order.id} className="card" style={{ padding: '0.85rem', boxShadow: 'none' }}>
                  <div className="stack" style={{ gap: '0.5rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <strong>{order.number}</strong>
                      <span className="muted">{formatDateTime(order.createdAt)}</span>
                    </div>
                    <p className="muted" style={{ margin: 0 }}>{order.serviceType === 'dine_in' ? `Table ${order.tableNumber ?? '?'}` : order.serviceType === 'takeaway' ? 'À emporter' : 'Livraison'}{order.guestName ? ` · ${order.guestName}` : ''}</p>
                    <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>{order.items.map((item, idx) => <li key={`${order.id}-${idx}`}>{item.quantity} × {item.name}</li>)}</ul>
                    {status === 'ready' ? (
                      <button type="button" className="btn btn-primary" disabled={busyId === order.id} onClick={() => void markServed(order)}>{busyId === order.id ? '...' : 'Marquer servie'}</button>
                    ) : (
                      <button type="button" className="btn btn-primary" disabled={busyId === order.id} onClick={() => void createAndConfirmCash(order)}>{busyId === order.id ? '...' : 'Encaisser (cash)'}</button>
                    )}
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
