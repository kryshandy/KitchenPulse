import { useEffect, useState } from 'react';
import { LogoOrInitials } from './InitialsAvatar';
import type { MenuDish } from '../lib/types';

interface Props {
  dish: MenuDish;
  quantity: number;
  onAdd: (dish: MenuDish) => void;
  onDecrement: (dishId: string) => void;
}

const MOBILE_QUERY = '(max-width: 719px)';

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(MOBILE_QUERY);
    setIsMobile(mq.matches);
    const handler = () => setIsMobile(mq.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return isMobile;
}

export function DishCard({ dish, quantity, onAdd, onDecrement }: Props) {
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <article className="card dish-card-horizontal" style={{ overflow: 'hidden', display: 'flex', flexDirection: 'row', gap: '0.75rem', alignItems: 'center', height: '110px' }}>
        <div className="dish-thumb" style={{ width: 96, height: 96, minWidth: 96, minHeight: 96, borderRadius: 'var(--radius-sm)', background: 'var(--bg-muted)', border: '1px solid var(--border)', overflow: 'hidden', flex: '0 0 auto' }}>
          {dish.imageUrl ? (
            <img src={dish.imageUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} loading="lazy" />
          ) : (
            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <LogoOrInitials logoKey={null} name={dish.name} size={96} />
            </div>
          )}
        </div>
        <div className="dish-body" style={{ flex: 1, minWidth: 0, padding: '0.25rem 0' }}>
          <h3 style={{ margin: '0 0 0.15rem', fontSize: '1rem', fontWeight: 700, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{dish.name}</h3>
          {dish.description && (
            <p className="muted" style={{ margin: '0 0 0.35rem', fontSize: '0.85rem', lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 1, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {dish.description}
            </p>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem' }}>
            <span className="dish-price" style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '1rem', color: 'var(--text)' }}>
              {dish.priceXaf.toLocaleString('fr-FR')} FCFA
            </span>
            {quantity > 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <button type="button" className="btn btn-secondary" aria-label={`Diminuer ${dish.name}`} onClick={() => onDecrement(dish.id)} style={{ minHeight: 34, minWidth: 34, padding: '0 0.4rem', fontSize: '1rem' }}>-</button>
                <span style={{ fontWeight: 700, minWidth: '1.4rem', textAlign: 'center' }}>{quantity}</span>
                <button type="button" className="btn btn-secondary" aria-label={`Augmenter ${dish.name}`} onClick={() => onAdd(dish)} style={{ minHeight: 34, minWidth: 34, padding: '0 0.4rem', fontSize: '1rem' }}>+</button>
              </div>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => onAdd(dish)} style={{ minHeight: 34, padding: '0 0.7rem', fontSize: '0.9rem' }}>
                Ajouter
              </button>
            )}
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', overflow: 'hidden' }}>
      <div style={{ position: 'relative', aspectRatio: '4 / 3', overflow: 'hidden', background: 'var(--bg-muted)', borderRadius: 'var(--radius-sm)' }}>
        {dish.imageUrl ? (
          <img
            src={dish.imageUrl}
            alt=""
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            loading="lazy"
          />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <LogoOrInitials logoKey={null} name={dish.name} size={96} />
          </div>
        )}
      </div>
      <div style={{ padding: '0.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem' }}>
          <h3 style={{ margin: 0, fontSize: '1.1rem', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
            {dish.name}
          </h3>
          <span style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '1.15rem', color: 'var(--text)' }}>
            {dish.priceXaf.toLocaleString('fr-FR')} FCFA
          </span>
        </div>
        {dish.description && (
          <p className="muted" style={{ margin: '0.25rem 0 0', fontSize: '0.9rem', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {dish.description}
          </p>
        )}
      </div>
      <footer style={{ padding: '0 0.75rem 0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        {quantity > 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <button type="button" className="btn btn-secondary" aria-label={`Diminuer ${dish.name}`} onClick={() => onDecrement(dish.id)} style={{ minHeight: 40, minWidth: 40, padding: '0 0.5rem', fontSize: '1.25rem' }}>-</button>
            <span style={{ fontWeight: 700, minWidth: '1.5rem', textAlign: 'center' }}>{quantity}</span>
            <button type="button" className="btn btn-secondary" aria-label={`Augmenter ${dish.name}`} onClick={() => onAdd(dish)} style={{ minHeight: 40, minWidth: 40, padding: '0 0.5rem', fontSize: '1.25rem' }}>+</button>
          </div>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => onAdd(dish)} style={{ flex: 1 }}>
            Ajouter
          </button>
        )}
      </footer>
    </article>
  );
}
