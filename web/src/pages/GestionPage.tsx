import { useAsyncData } from '../hooks/useAsyncData';
import { api } from '../lib/api';
import { formatXaf } from '../lib/format';
import { Link } from 'react-router-dom';
import { fr } from '../i18n/fr';
import type { RestaurantMineItem } from '../lib/types';

export function GestionPage() {
  const mine = useAsyncData(
    () => api.get<{ restaurants: RestaurantMineItem[] }>('/api/v1/restaurants/mine', { auth: true }),
    [],
  );

  const { data, loading, error, reload } = mine;
  const restaurants = data?.restaurants ?? [];
  const managed = restaurants.filter((r) => r.role === 'owner' || r.role === 'manager');

  if (loading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>{fr.states.loading}</p></div>;
  }
  if (error) {
    return (
      <div className="container page-enter">
        <div className="card error-state" role="alert">
          <p>{String(error)}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void reload()}>{fr.actions.retry}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="container page-enter stack">
      <header className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Gestion</h1>
        <p className="muted" style={{ margin: 0 }}>Gérez vos restaurants en tant que propriétaire ou gérant.</p>
      </header>

      {managed.length === 0 ? (
        <div className="card empty-state" style={{ textAlign: 'center', padding: '3rem 1rem' }}>
          <h2 style={{ margin: '0 0 0.5rem' }}>Aucun restaurant à gérer</h2>
          <p className="muted" style={{ margin: 0 }}>Vous n êtes propriétaire ou gérant d aucun restaurant pour le moment.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
          {managed.map((r) => (
            <article key={r.id} className="card" style={{ padding: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.25rem' }}>{r.name}</h3>
                  <p className="muted" style={{ margin: '0.25rem 0 0' }}>{r.city ?? 'Ville non renseignée'} · {r.role === 'owner' ? 'Propriétaire' : 'Gérant'}</p>
                  <p className="muted" style={{ margin: '0.25rem 0 0', fontSize: '0.85rem' }}>{r.status}</p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(r.slug)}/gestion/carte`} style={{ minHeight: 40, padding: '0 0.75rem', fontSize: '0.9rem' }}>
                    Carte
                  </Link>
                  <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(r.slug)}/gestion/tables`} style={{ minHeight: 40, padding: '0 0.75rem', fontSize: '0.9rem' }}>
                    Tables
                  </Link>
                  <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(r.slug)}/gestion/personnel`} style={{ minHeight: 40, padding: '0 0.75rem', fontSize: '0.9rem' }}>
                    Personnel
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
