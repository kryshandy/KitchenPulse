import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../app/AuthContext';
import { getErrorMessage } from '../lib/api';
import { safePath } from '../lib/safePath';
import { fr } from '../i18n/fr';

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const next = safePath(new URLSearchParams(location.search).get('next'), '/');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() && !phone.trim()) {
      setError('Veuillez indiquer un e-mail ou un téléphone.');
      return;
    }
    setLoading(true);
    try {
      await register({ firstName: firstName.trim(), lastName: lastName.trim(), email, phone, password });
      setDone(true);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="container page-enter stack" style={{ maxWidth: 560, margin: '0 auto' }}>
        <div className="card state-card stack" style={{ textAlign: 'center' }}>
          <h1 style={{ margin: 0 }}>Compte cr��</h1>
          <p className="muted" style={{ margin: '0.5rem 0 0' }}>Votre compte a йt�� cr�� avec succ��s.</p>
          <div style={{ marginTop: '1.5rem' }}>
            <p className="muted" style={{ margin: '0 0 1rem' }}>Connectez-vous pour acc��der  vote compte.</p>
            <Link className="btn btn-primary" to={`/connexion?next=${encodeURIComponent(next)}`} style={{ minHeight: 48, padding: '0 1.5rem' }}>
              Se connecter
            </Link>
          </div>
        </div>
      </div>
  );
}

  return (
    <div className="container page-enter">
      <div className="card state-card" style={{ maxWidth: 560, margin: '0 auto' }}>
        <div className="page-header">
          <h1>{fr.auth.registerTitle}</h1>
          <p className="muted">Cr��ez votre compte pour commander ou g��rer un restaurant.</p>
        </div>
        <form className="stack" onSubmit={onSubmit}>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="firstName">{fr.auth.firstName}</label>
              <input id="firstName" className="input" autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="lastName">{fr.auth.lastName}</label>
              <input id="lastName" className="input" autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} required />
            </div>
          </div>
          <div className="field">
            <label htmlFor="email">{fr.auth.email} (facultatif)</label>
            <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="phone">{fr.auth.phone} (facultatif)</label>
            <input id="phone" className="input" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>Indiquez au moins un e-mail ou un t��l��phone.</p>
          <div className="field">
            <label htmlFor="password">{fr.auth.password}</label>
            <input id="password" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={10} required />
          </div>
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={loading}>{loading ? fr.actions.loading : fr.actions.register}</button>
        </form>
        <p className="muted" style={{ marginTop: '1rem' }}>
          {fr.auth.hasAccount} <Link to={`/connexion?next=${encodeURIComponent(next)}`}>{fr.actions.login}</Link>
        </p>
      </div>
    </div>
  );
}
