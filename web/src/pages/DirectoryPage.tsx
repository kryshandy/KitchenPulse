import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { useAsyncData } from '../hooks/useAsyncData';
import { RestaurantCard } from '../components/RestaurantCard';
import type { RestaurantDirectoryItem } from '../lib/types';
import { fr } from '../i18n/fr';

export function DirectoryPage() {
  const navigate = useNavigate();
  const { data, loading, error, reload } = useAsyncData(
    () => api.get<{ restaurants: RestaurantDirectoryItem[] }>('/api/v1/restaurants'),
    [],
  );
  const [query, setQuery] = useState('');

  const restaurants = data?.restaurants ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return restaurants;
    return restaurants.filter((r) => {
      const hay = `${r.name} ${r.city ?? ''} ${r.address ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [restaurants, query]);

  // Sur un nœud restaurant, un seul restaurant : redirige directement vers son menu.
  useEffect(() => {
    if (loading || error || query.trim().length > 0) return;
    if (filtered.length === 1) {
      navigate(`/r/${encodeURIComponent(filtered[0].slug)}`, { replace: true });
    }
  }, [loading, error, query, filtered.length, filtered[0]?.slug, navigate]);

  if (loading) {
    return (
      <div className="container page-enter stack">
        <div className="card loading-state" aria-busy="true">
          <div className="spinner" aria-hidden="true" />
          <p>{fr.states.loading}</p>
        </div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="container page-enter stack">
        <div className="card error-state" role="alert">
          <p>{getErrorMessage(error)}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void reload()}>{fr.actions.retry}</button>
        </div>
      </div>
    );
  }
  if (filtered.length === 0) {
    return (
      <div className="container page-enter stack">
        <div className="card empty-state" style={{ textAlign: 'center', padding: '3rem 1rem' }}>
          <h2 style={{ margin: '0 0 0.5rem' }}>Aucun restaurant trouvé</h2>
          <p className="muted" style={{ margin: 0 }}>
            Essayez un autre terme de recherche ou revenez plus tard.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="container page-enter stack">
      <header className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--accent)', color: '#2E240A', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '1.25rem' }}>K</span>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Commander</h1>
            <p className="muted" style={{ margin: 0, fontSize: '1rem' }}>Choisissez votre restaurant et passez commande.</p>
          </div>
        </div>
      </header>

      <div className="card state-card stack">
        <div className="field">
          <label htmlFor="restaurant-search">Rechercher un restaurant</label>
          <input
            id="restaurant-search"
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Nom, ville..."
          />
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
          <Link className="btn btn-primary" to="/creer-restaurant">Créer mon restaurant</Link>
          <Link className="btn btn-secondary" to="/mes-commandes">Mes commandes</Link>
        </div>
      </div>

      <div className="muted" style={{ marginBottom: '0.5rem' }}>
        {filtered.length} restaurant{filtered.length > 1 ? 's' : ''} disponible{filtered.length > 1 ? 's' : ''}
      </div>

      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
        {filtered.map((r) => (
          <RestaurantCard key={r.slug} restaurant={r} />
        ))}
      </div>
    </div>
  );
}
