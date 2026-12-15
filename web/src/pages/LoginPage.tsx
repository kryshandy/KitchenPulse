import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../app/AuthContext';
import { useNotifications } from '../app/NotificationsContext';
import { getErrorMessage } from '../lib/api';
import { safePath } from '../lib/safePath';
import { fr } from '../i18n/fr';

export function LoginPage() {
  const { login } = useAuth();
  const { notify } = useNotifications();
  const navigate = useNavigate();
  const location = useLocation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = safePath(new URLSearchParams(location.search).get('next'), '/');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(identifier.trim(), password);
      notify('success', fr.auth.loginSuccess);
      navigate(next, { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container page-enter">
      <div className="card state-card" style={{ maxWidth: 520, margin: '0 auto' }}>
        <div className="page-header">
          <h1>{fr.auth.loginTitle}</h1>
          <p className="muted">Accédez à votre compte KitchenPulse.</p>
        </div>
        <form className="stack" onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="identifier">{fr.auth.emailOrPhone}</label>
            <input id="identifier" className="input" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="password">{fr.auth.password}</label>
            <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={loading}>{loading ? fr.actions.loading : fr.actions.login}</button>
        </form>
        <p className="muted" style={{ marginTop: '1rem' }}>
          <Link to="/mot-de-passe-oublie">{fr.auth.forgotPassword}</Link>
        </p>
        <p className="muted" style={{ marginTop: '0.5rem' }}>
          {fr.auth.noAccount} <Link to={`/inscription?next=${encodeURIComponent(next)}`}>{fr.actions.register}</Link>
        </p>
      </div>
    </div>
  );
}
