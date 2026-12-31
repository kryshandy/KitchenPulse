import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { formatDateTime, formatXaf } from '../lib/format';
import { isValidTrackToken } from '../lib/track';
import { realtime } from '../lib/socket';
import type { TrackedOrder } from '../lib/types';
import { StatusFrieze } from '../components/ui/StatusFrieze';

const STATUS_LABELS: Record<string, string> = {
  received: 'Reçue',
  preparing: 'En préparation',
  ready: 'Prête',
  served: 'Servie',
  closed: 'Clôturée',
  cancelled: 'Annulée',
};

const PAYMENT_LABELS: Record<string, string> = {
  unpaid: 'Non payé',
  pending: 'En attente',
  paid: 'Payé',
};

export function OrderTrackingPage() {
  const { slug = '', trackToken = '' } = useParams<{ slug: string; trackToken: string }>();
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const valid = isValidTrackToken(trackToken);

  const load = useCallback(async () => {
    if (!valid) {
      setError('Lien de suivi invalide.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ order: TrackedOrder }>(`/api/v1/r/${encodeURIComponent(slug)}/track/${encodeURIComponent(trackToken)}`);
      setOrder(res.order);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [slug, trackToken, valid]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!valid) return;
    const socket = realtime.connect(false);
    void realtime.trackOrder(slug, trackToken);
    const offStatus = realtime.on('order:status', () => {
      void load();
    });
    const offPayment = realtime.on('payment:update', () => {
      void load();
    });
    const offReconnect = realtime.onReconnect(() => {
      void realtime.trackOrder(slug, trackToken);
      void load();
    });
    return () => {
      offStatus();
      offPayment();
      offReconnect();
    };
  }, [slug, trackToken, valid, load]);

  async function cancel() {
    if (!order || !valid) return;
    setBusy(true);
    try {
      await api.post(`/api/v1/r/${encodeURIComponent(slug)}/orders/cancel/${encodeURIComponent(trackToken)}`);
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container page-enter stack">
      <div className="page-header">
        <p className="muted" style={{ margin: 0 }}><Link to={`/r/${encodeURIComponent(slug)}`}>Retour au restaurant</Link></p>
        <h1>Suivi de commande</h1>
      </div>

      {loading ? (
        <div className="card loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>Chargement…</p></div>
      ) : error ? (
        <div className="card error-state" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void load()}>Réessayer</button>
        </div>
      ) : order ? (
        <div className="card state-card stack">
          {/* Frise de suivi avec étapes animées */}
          <StatusFrieze aria-label="étapes de la commande" />
          
          <div className="flex items-center justify-between mb-4">
            <div>
              <p style={{ margin: 0, fontWeight: 700 }}>Commande {order.number}</p>
              <p className="muted" style={{ margin: '0.25rem 0 0' }}>{formatDateTime(order.createdAt)}</p>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span className="nav-link active">{STATUS_LABELS[order.status] ?? order.status}</span>
              <span className="nav-link">{PAYMENT_LABELS[order.paymentStatus] ?? order.paymentStatus}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 mb-4">
            <span className="text-sm font-medium">Total :</span>
            <span style={{ fontWeight: 700 }}>{formatXaf(order.totalXaf)}</span>
          </div>

          <div className="flex items-center gap-3 mb-4">
            <span className="text-sm text-muted-foreground">Statut :</span>
            <span style={{ fontWeight: 700, color: order.status === 'served' ? 'text-primary' : 'text-muted-foreground' }}>{STATUS_LABELS[order.status] ?? order.status}</span>
          </div>

          <div className="stack">
            {order.items.map((item, index) => (
              <div key={`${item.dishId}-${index}`} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                <span>{item.quantity} × {item.name}</span>
                <span>{formatXaf(item.lineTotalXaf)}</span>
              </div>
            ))}
          </div>

          <p style={{ margin: 0, fontWeight: 700 }}>Total : {formatXaf(order.totalXaf)}</p>

          {(order.status === 'received' || order.status === 'preparing') ? (
            <div>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void cancel()}>
                {busy ? 'Annulation…' : 'Annuler la commande'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}