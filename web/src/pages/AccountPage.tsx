import { useState, type FormEvent } from 'react';
import { useAuth } from '../app/AuthContext';
import { useNotifications } from '../app/NotificationsContext';
import { api, getErrorMessage } from '../lib/api';
import { fr } from '../i18n/fr';

export function AccountPage() {
  const { user, logout } = useAuth();
  const { notify } = useNotifications();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        <p className="muted">Gérez vos informations et votre sécurité.</p>
      </div>

      <div className="card state-card stack">
        <h2 style={{ margin: 0 }}>Profil</h2>
        <p style={{ margin: 0 }}><strong>Nom :</strong> {user?.firstName} {user?.lastName}</p>
        {user?.email ? <p style={{ margin: 0 }}><strong>E-mail :</strong> {user.email}</p> : null}
        {user?.phone ? <p style={{ margin: 0 }}><strong>Téléphone :</strong> {user.phone}</p> : null}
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
