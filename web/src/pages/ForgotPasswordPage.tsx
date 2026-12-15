import { useState, type FormEvent } from 'react';
import { api, getErrorMessage } from '../lib/api';
import { useNotifications } from '../app/NotificationsContext';

export function ForgotPasswordPage() {
  const { notify } = useNotifications();
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.post<void>('/api/v1/auth/reset-password', { code: code.trim(), newPassword });
      notify('success', 'Mot de passe réinitialisé. Vous pouvez vous connecter.');
      setCode('');
      setNewPassword('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container page-enter">
      <div className="card state-card" style={{ maxWidth: 560, margin: '0 auto' }}>
        <div className="page-header">
          <h1>Mot de passe oublié</h1>
          <p className="muted">Un gérant ou propriétaire du restaurant peut générer un code de réinitialisation pour votre compte. Saisissez ce code avec votre nouveau mot de passe.</p>
        </div>
        <form className="stack" onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="code">Code de réinitialisation</label>
            <input id="code" className="input" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" required />
          </div>
          <div className="field">
            <label htmlFor="newPassword">Nouveau mot de passe</label>
            <input id="newPassword" className="input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={10} autoComplete="new-password" required />
          </div>
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={loading}>{loading ? 'Chargement…' : 'Réinitialiser le mot de passe'}</button>
        </form>
      </div>
    </div>
  );
}
