import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { useAsyncData } from '../hooks/useAsyncData';
import type { RestaurantDirectoryItem } from '../lib/types';
import { fr } from '../i18n/fr';

export function DirectoryPage() {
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

  return (
    <div className="container page-enter stack">
      <div className="page-header">
        <h1>Restaurants</h1>
        <p className="muted">Découvrez les restaurants disponibles sur {fr.appName}.</p>
      </div>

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
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <Link className="btn btn-primary" to="/creer-restaurant">{fr.nav.createRestaurant}</Link>
          <Link className="btn btn-secondary" to="/mes-commandes">Mes commandes</Link>
        </div>
      </div>

      {loading ? (
        <div className="card loading-state" aria-busy="true">
          <div className="spinner" aria-hidden="true" />
          <p>{fr.states.loading}</p>
        </div>
      ) : error ? (
        <div className="card error-state" role="alert">
          <p>{getErrorMessage(error)}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void reload()}>{fr.actions.retry}</button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card empty-state">
          <p className="muted" style={{ margin: 0 }}>Aucun restaurant trouvé.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {filtered.map((r) => (
            <article key={r.slug} className="card" style={{ padding: '1rem' }}>
              <div className="stack" style={{ gap: '0.6rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  {r.logoKey ? (
                    <img src={`/uploads/${r.logoKey}`} alt="" width={48} height={48} style={{ width: 48, height: 48, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--border)' }} loading="lazy" />
                  ) : (
                    <div className="brand-mark" aria-hidden="true">{r.name.slice(0, 1).toUpperCase()}</div>
                  )}
                  <div>
                    <h2 style={{ margin: 0, fontSize: '1.1rem' }}>{r.name}</h2>
                    <p className="muted" style={{ margin: 0 }}>{r.city ?? 'Ville non renseignée'}</p>
                  </div>
                </div>
                {r.address ? <p className="muted" style={{ margin: 0 }}>{r.address}</p> : null}
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  {r.offersDineIn ? <span className="nav-link active" style={{ minHeight: 32, padding: '0.2rem 0.6rem' }}>Sur place</span> : null}
                  {r.offersTakeaway ? <span className="nav-link active" style={{ minHeight: 32, padding: '0.2rem 0.6rem' }}>À emporter</span> : null}
                  {r.offersDelivery ? <span className="nav-link active" style={{ minHeight: 32, padding: '0.2rem 0.6rem' }}>Livraison</span> : null}
                </div>
                <div>
                  <Link className="btn btn-primary" to={`/r/${encodeURIComponent(r.slug)}`}>Voir le menu</Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
