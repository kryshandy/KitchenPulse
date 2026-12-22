import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { formatXaf } from '../lib/format';
import { realtime } from '../lib/socket';
import { useMediaQuery } from '../lib/useMediaQuery';
import { OrderTicket } from '../components/OrderTicket';
import type { BoardOrder, OrderStatus } from '../lib/types';

const STATUS_ORDER: OrderStatus[] = ['ready', 'served'];
const STATUS_LABELS: Record<string, string> = {
  ready: 'Prêtes',
  served: 'À encaisser',
};

export function FloorPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const isMobile = useMediaQuery('(max-width: 719px)');
  const [orders, setOrders] = useState<BoardOrder[]>([]);
  const [activeTab, setActiveTab] = useState<OrderStatus>('ready');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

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
    const offStatus = realtime.on('order:status', refresh);
    const offPay = realtime.on('payment:update', refresh);
    const offReconnect = realtime.onReconnect(() => {
      void realtime.joinRestaurant(slug);
      refresh();
    });
    return () => {
      offStatus();
      offPay();
      offReconnect();
      void socket;
    };
  }, [slug, load]);

  async function markServed(order: BoardOrder) {
    setBusyIds((prev) => new Set([...prev, order.id]));
    try {
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/orders/${encodeURIComponent(order.id)}/status`, { status: 'served' }, { auth: true });
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyIds((prev) => { const next = new Set(prev); next.delete(order.id); return next; });
    }
  }

  async function createAndConfirmCash(order: BoardOrder) {
    setBusyIds((prev) => new Set([...prev, order.id]));
    try {
      const idempotencyKey = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `cash_${order.id}_${Date.now()}`;
      const created = await api.post<{ payment: { id: string } }>(
        `/api/v1/r/${encodeURIComponent(slug)}/orders/${encodeURIComponent(order.id)}/payments`,
        { method: 'cash', idempotencyKey },
        { auth: true },
      );
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/payments/${encodeURIComponent(created.payment.id)}/confirm`, {}, { auth: true });
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusyIds((prev) => { const next = new Set(prev); next.delete(order.id); return next; });
    }
  }

  const filtered = useMemo(() => orders.filter((o) => o.status === activeTab), [orders, activeTab]);
  const counts = useMemo(() => {
    const c: Record<OrderStatus, number> = { received: 0, preparing: 0, ready: 0, served: 0, closed: 0, cancelled: 0 };
    for (const o of orders) { if (c[o.status] !== undefined) c[o.status] += 1; }
    return c;
  }, [orders]);

  if (loading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>Chargement…</p></div>;
  }

  return (
    <div className="container page-enter stack" style={{ paddingBottom: '9rem' }}>
      <header className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Service / Caisse</h1>
        <p className="muted" style={{ margin: 0 }}>Commandes prêtes à servir et encaissement.</p>
      </header>

      {/* Bandeau d'erreur : garde les commandes à l'écran, n'affiche que si erreur après chargement initial */}
      {error && !loading && (
        <div className="card error-state" role="alert" style={{ marginBottom: '1rem' }}>
          <p>{error}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void load()}>Réessayer</button>
        </div>
      )}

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
                actionLabel={order.status === 'ready' ? 'Marquer servie' : 'Encaisser (cash)'}
                onAction={() => {
                  if (order.status === 'ready') {
                    void markServed(order);
                  } else {
                    const total = order.totalXaf ?? 0;
                    if (window.confirm(`Confirmer l'encaissement de ${formatXaf(total)} ?`)) {
                      void createAndConfirmCash(order);
                    }
                  }
                }}
                busy={busyIds.has(order.id)}
                totalXaf={order.totalXaf}
              />
            ))}
            {filtered.length === 0 && <p className="muted" style={{ textAlign: 'center', padding: '1rem' }}>Aucune commande.</p>}
          </div>
        </>
      ) : (
        <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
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
                    actionLabel={order.status === 'ready' ? 'Marquer servie' : 'Encaisser (cash)'}
                    onAction={() => {
                      if (order.status === 'ready') {
                        void markServed(order);
                      } else {
                        const total = order.totalXaf ?? 0;
                        if (window.confirm(`Confirmer l'encaissement de ${formatXaf(total)} ?`)) {
                          void createAndConfirmCash(order);
                        }
                      }
                    }}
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
    </div>
  );
}


