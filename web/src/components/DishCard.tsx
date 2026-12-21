import { LogoOrInitials } from './InitialsAvatar';
import type { MenuDish } from '../lib/types';

interface Props {
  dish: MenuDish;
  quantity: number;
  onAdd: (dish: MenuDish) => void;
  onDecrement: (dishId: string) => void;
}

export function DishCard({ dish, quantity, onAdd, onDecrement }: Props) {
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
