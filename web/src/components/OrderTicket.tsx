import { useEffect, useState } from 'react';
import { formatXaf } from '../lib/format';
import { formatRelativeMinutes } from '../lib/format';
import type { BoardOrder } from '../lib/types';

interface Props {
  order: BoardOrder;
  actionLabel: string;
  onAction: () => void;
  busy: boolean;
  totalXaf?: number;
}

/**
 * Bon de commande : gros numéro, table ou mode de service, plats et quantités,
 * temps écoulé (tomate au-delà de 15 min), montant total, action principale tactile.
 * Le nom du plat passe à la ligne (pas d'ellipsis), la quantité reste collée au nom en gras.
 */
export function OrderTicket({ order, actionLabel, onAction, busy, totalXaf }: Props) {
  const [minutes, setMinutes] = useState<number | null>(null);

  useEffect(() => {
    const update = () => {
      setMinutes(Math.floor(Math.max(0, Date.now() - new Date(order.createdAt).getTime()) / 60000));
    };
    update();
    const timer = setInterval(update, 60000);
    return () => clearInterval(timer);
  }, [order.createdAt]);

  const overdue = minutes !== null && minutes > 15;
  const timeLabel = minutes !== null ? formatRelativeMinutes(order.createdAt) : '';
  const isDineIn = order.serviceType === 'dine_in';
  const subtitle = isDineIn
    ? `Table ${order.tableNumber ?? '?'}`
    : order.serviceType === 'takeaway'
    ? 'À emporter'
    : 'Livraison';

  return (
    <article
      className="card order-ticket"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '0.5rem',
        overflow: 'hidden',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius)',
        background: 'var(--bg-elevated)',
        boxShadow: 'var(--shadow-sm)',
        position: 'relative',
      }}
    >
      {/* En-tête du bon : gros numéro */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          padding: '0.75rem',
          borderBottom: '3px double var(--accent-strong)',
          background: 'var(--bg-muted)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.35rem' }}>
          <span style={{ fontFamily: 'var(--font-heading)', fontWeight: 900, fontSize: '1.75rem', color: 'var(--text)' }}>
            #{order.number}
          </span>
        </div>
        <span
          style={{
            fontFamily: 'var(--font-heading)',
            fontWeight: 800,
            fontSize: '0.85rem',
            padding: '0.15rem 0.5rem',
            borderRadius: 9999,
            background: overdue ? 'var(--danger-soft)' : 'var(--success-soft)',
            color: overdue ? 'var(--danger)' : 'var(--success)',
          }}
        >
          {timeLabel || '-'}
        </span>
      </div>

      <div style={{ padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
        {/* Ligne service / table */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.9rem' }}>
          <span style={{ fontWeight: 700, color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            {isDineIn ? 'Sur place' : order.serviceType === 'takeaway' ? 'À emporter' : 'Livraison'}
          </span>
          <span style={{ fontWeight: 700, color: 'var(--text)' }}>{subtitle}</span>
          {order.guestName && (
            <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>· {order.guestName}</span>
          )}
        </div>

        {/* Plats et quantités : nom passe à la ligne, quantité collée au nom en gras */}
        <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
          {order.items.map((item, index) => (
            <li key={`${order.id}-${index}`} style={{ display: 'flex', gap: '0.5rem', fontSize: '0.95rem' }}>
              <span style={{ fontWeight: 700, color: 'var(--text)' }}>{item.quantity} × </span>
              <span style={{ color: 'var(--text)', overflowWrap: 'break-word', wordBreak: 'break-word' }}>{item.name}</span>
            </li>
          ))}
        </ul>

        {order.notes && (
          <p style={{ margin: 0, fontSize: '0.85rem', fontStyle: 'italic', color: 'var(--text-muted)', borderLeft: '3px solid var(--accent)', paddingLeft: '0.5rem' }}>
            Note : {order.notes}
          </p>
        )}

        {/* Montant total du bon */}
        {totalXaf !== null && totalXaf !== undefined && totalXaf > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: '1rem', marginTop: '0.25rem', paddingTop: '0.4rem', borderTop: '1px solid var(--border)' }}>
            <span style={{ color: 'var(--text-muted)' }}>Total</span>
            <span style={{ color: 'var(--text)' }}>{formatXaf(totalXaf)}</span>
          </div>
        )}
      </div>

      {/* Action principale, gros bouton tactile */}
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy}
        onClick={onAction}
        style={{
          width: '100%',
          minHeight: 52,
          padding: '0 1rem',
          fontSize: '1rem',
          fontWeight: 800,
          border: 'none',
          margin: '0',
        }}
      >
        {busy ? '…' : actionLabel}
      </button>
    </article>
  );
}
