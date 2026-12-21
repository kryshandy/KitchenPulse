import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatXaf } from '../lib/format';
import type { CartLine } from '../lib/types';

interface Props {
  lines: CartLine[];
  onChangeQty: (dishId: string, delta: number) => void;
  onRemove: (dishId: string) => void;
  onCheckout: () => void;
  open: boolean;
  onClose: () => void;
}

export function CartDrawer({ lines, onChangeQty, onRemove, onCheckout, open, onClose }: Props) {
  const [shown, setShown] = useState(open);

  if (open && !shown) setShown(true);
  if (!open) setShown(false);

  const total = lines.reduce((sum, l) => sum + l.priceXaf * l.quantity, 0);
  const count = lines.reduce((sum, l) => sum + l.quantity, 0);

  return (
    <>
      {open && (
        <div
          className="cart-backdrop"
          onClick={onClose}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(27, 31, 36, 0.45)',
            zIndex: 60,
            backdropFilter: 'blur(4px)',
            opacity: shown ? 1 : 0,
            transition: 'opacity 200ms ease',
          }}
          aria-hidden="true"
        />
      )}
      <div
        className="cart-drawer"
        style={{
          position: 'fixed',
          top: 0,
          right: 0,
          bottom: 0,
          width: 'min(420px, 100%)',
          background: 'var(--bg-elevated)',
          borderLeft: '1px solid var(--border)',
          boxShadow: 'var(--shadow)',
          zIndex: 61,
          transform: `translateX(${open ? (shown ? 0 : '100%') : '100%'})`,
          transition: 'transform 200ms ease',
          display: 'flex',
          flexDirection: 'column',
        }}
        role="dialog"
        aria-modal="true"
        aria-label="Votre panier"
      >
        <div style={{ padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
          <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Votre panier</h2>
          <button type="button" className="btn btn-secondary" onClick={onClose} style={{ minHeight: 40, padding: '0 0.75rem', fontSize: '0.95rem' }}>
            Fermer
          </button>
        </div>
        <div style={{ flex: 1, overflow: 'auto', padding: '1rem 1.25rem' }}>
          {lines.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem 0', color: 'var(--text-muted)' }}>
              <p style={{ margin: 0, fontSize: '1rem' }}>Votre panier est vide.</p>
              <p style={{ margin: '0.5rem 0 0', fontSize: '0.9rem' }}>Ajoutez des plats depuis le menu.</p>
            </div>
          ) : (
            <>
              {lines.map((line) => (
                <div key={line.dishId} style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', borderBottom: '1px solid var(--border)', padding: '0.75rem 0' }}>
                  <div style={{ width: 64, height: 64, borderRadius: 10, background: 'var(--bg-muted)', flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border)' }}>
                    <span style={{ fontSize: '1.5rem' }}>{line.name.slice(0, 1).toUpperCase()}</span>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ margin: 0, fontWeight: 700, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{line.name}</p>
                    <p className="muted" style={{ margin: '0.2rem 0 0', fontSize: '0.9rem' }}>{formatXaf(line.priceXaf)} × {line.quantity}</p>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <button type="button" className="btn btn-secondary" onClick={() => onChangeQty(line.dishId, -1)} style={{ minHeight: 36, minWidth: 36, padding: '0 0.5rem', fontSize: '1.25rem' }}>-</button>
                    <span style={{ fontWeight: 700, minWidth: '1.5rem', textAlign: 'center' }}>{line.quantity}</span>
                    <button type="button" className="btn btn-secondary" onClick={() => onChangeQty(line.dishId, 1)} style={{ minHeight: 36, minWidth: 36, padding: '0 0.5rem', fontSize: '1.25rem' }}>+</button>
                    <button type="button" className="btn btn-danger" onClick={() => onRemove(line.dishId)} style={{ minHeight: 36, minWidth: 36, padding: '0 0.5rem', fontSize: '1.1rem', marginLeft: '0.5rem' }} aria-label={`Retirer ${line.name}`}>
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
        <div style={{ borderTop: '1px solid var(--border)', padding: '1rem 1.25rem', background: 'var(--bg)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: '1.15rem', marginBottom: '0.75rem' }}>
            <span>Total</span>
            <span>{formatXaf(total)}</span>
          </div>
          <button type="button" className="btn btn-primary" disabled={lines.length === 0} onClick={onCheckout} style={{ width: '100%', minHeight: 52, fontSize: '1.05rem' }}>
            {lines.length === 0 ? 'Panier vide' : 'Passer la commande'}
          </button>
          <p className="muted" style={{ margin: '0.5rem 0 0', fontSize: '0.85rem', textAlign: 'center' }}>
            {count} article{count > 1 ? 's' : ''}
          </p>
        </div>
        <style>{`
          @media (max-width: 719px) {
            .cart-drawer { width: 100%; right: -100%; transition: transform 200ms ease, right 0s; }
            .cart-drawer[style*="translateX(0px)"], .cart-drawer[style*="translateX(0%)"] { right: 0; }
          }
        `}</style>
      </div>
    </>
  );
}
