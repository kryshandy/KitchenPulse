import { Link } from 'react-router-dom';
import { LogoOrInitials } from './InitialsAvatar';
import type { RestaurantDirectoryItem } from '../lib/types';

interface ChipProps {
  children: React.ReactNode;
}

function Chip({ children }: ChipProps) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.35rem',
        padding: '0.2rem 0.55rem',
        borderRadius: 9999,
        border: '1px solid var(--border)',
        background: 'transparent',
        color: 'var(--text-muted)',
        fontSize: '0.8rem',
        fontWeight: 600,
        fontFamily: 'var(--font-heading)',
      }}
    >
      {children}
    </span>
  );
}

interface Props {
  restaurant: RestaurantDirectoryItem;
}

export function RestaurantCard({ restaurant }: Props) {
  return (
    <article className="card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <Link to={`/r/${encodeURIComponent(restaurant.slug)}`} style={{ display: 'block', textDecoration: 'none' }}>
        <div style={{ padding: '1rem 1rem 0.75rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <LogoOrInitials logoKey={restaurant.logoKey} name={restaurant.name} size={44} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: '1.1rem', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
              {restaurant.name}
            </h3>
            <p className="muted" style={{ margin: '0.15rem 0 0', fontSize: '0.9rem', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
              {restaurant.city ?? 'Ville non renseignée'}
            </p>
          </div>
        </div>
        <div style={{ padding: '0 1rem 0.75rem', display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          {restaurant.offersDineIn && <Chip>Sur place</Chip>}
          {restaurant.offersTakeaway && <Chip>À emporter</Chip>}
          {restaurant.offersDelivery && <Chip>Livraison</Chip>}
        </div>
      </Link>
      <footer style={{ padding: '0.75rem 1rem', borderTop: '1px solid var(--border)', background: 'var(--bg-muted)' }}>
        <Link className="btn btn-primary" to={`/r/${encodeURIComponent(restaurant.slug)}`} style={{ width: '100%' }}>
          Voir le menu
        </Link>
      </footer>
    </article>
  );
}
