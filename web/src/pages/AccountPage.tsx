import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../app/AuthContext';
import { useNotifications } from '../app/NotificationsContext';
import { api, getErrorMessage } from '../lib/api';
import { useAsyncData } from '../hooks/useAsyncData';
import type { RestaurantMineItem } from '../lib/types';
import { fr } from '../i18n/fr';

const ROLE_LABELS: Record<string, string> = {
  owner: 'Propriétaire',
  manager: 'Gérant',
  waiter: 'Serveur',
  cook: 'Cuisinier',
  customer: 'Client',
};

export function AccountPage() {
  const { user, logout } = useAuth();
  const { notify } = useNotifications();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = useAsyncData(() => api.get<{ restaurants: RestaurantMineItem[] }>('/api/v1/restaurants/mine', { auth: true }), []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.post<void>('/api/v1/auth/change-password', { currentPassword, newPassword }, { auth: true });
      notify('success', 'Mot de passe modifié. Veuillez vous reconnecter.');
      setCurrentPassword('');
      setNewPassword('');
      await logout();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container page-enter stack">
      <div className="page-header">
        <h1>Mon compte</h1>
        <p className="muted">Gérez vos informations et vos restaurants.</p>
      </div>

      <div className="card state-card stack">
        <h2 style={{ margin: 0 }}>Profil</h2>
        <p style={{ margin: 0 }}><strong>Nom :</strong> {user?.firstName} {user?.lastName}</p>
        {user?.email ? <p style={{ margin: 0 }}><strong>E-mail :</strong> {user.email}</p> : null}
        {user?.phone ? <p style={{ margin: 0 }}><strong>Téléphone :</strong> {user.phone}</p> : null}
      </div>

      <div className="card state-card stack">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0 }}>Mes restaurants</h2>
          <Link className="btn btn-primary" to="/creer-restaurant">{fr.nav.createRestaurant}</Link>
        </div>
        {mine.loading ? <p className="muted">Chargement…</p> : mine.error ? (
          <div className="error-state" role="alert">
            <p>{getErrorMessage(mine.error)}</p>
            <button type="button" className="btn btn-secondary" onClick={() => void mine.reload()}>Réessayer</button>
          </div>
        ) : (mine.data?.restaurants.length ?? 0) === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Vous n’avez pas encore de restaurant.</p>
        ) : (
          <div className="stack">
            {mine.data!.restaurants.map((r) => (
              <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'flex-start', borderTop: '1px solid var(--border)', paddingTop: '0.75rem', flexWrap: 'wrap' }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 700 }}>{r.name}</p>
                  <p className="muted" style={{ margin: '0.2rem 0 0' }}>{r.city ?? 'Ville non renseignée'} · {ROLE_LABELS[r.role] ?? r.role} · {r.status}</p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(r.slug)}`}>Menu</Link>
                  {(r.role === 'cook' || r.role === 'manager' || r.role === 'owner') ? <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(r.slug)}/cuisine`}>Cuisine</Link> : null}
                  {(r.role === 'waiter' || r.role === 'manager' || r.role === 'owner') ? <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(r.slug)}/service`}>Service</Link> : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card state-card">
        <h2 style={{ marginTop: 0 }}>Changer le mot de passe</h2>
        <form className="stack" onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="currentPassword">{fr.auth.currentPassword}</label>
            <input id="currentPassword" className="input" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" required />
          </div>
          <div className="field">
            <label htmlFor="newPassword">{fr.auth.newPassword}</label>
            <input id="newPassword" className="input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={10} autoComplete="new-password" required />
          </div>
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={loading}>{loading ? fr.actions.loading : 'Mettre à jour le mot de passe'}</button>
        </form>
      </div>

      <div>
        <button type="button" className="btn btn-secondary" onClick={() => void logout()}>{fr.actions.logout}</button>
      </div>
    </div>
  );
}
