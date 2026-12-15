import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { api, getErrorMessage } from '../lib/api';
import { safePath } from '../lib/safePath';
import type { LocalRole, RestaurantMeResponse } from '../lib/types';
import { fr } from '../i18n/fr';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>{fr.states.loading}</p></div>;
  }
  if (!isAuthenticated) {
    const next = safePath(`${location.pathname}${location.search}${location.hash}`, '/');
    return <Navigate to={`/connexion?next=${encodeURIComponent(next)}`} replace />;
  }
  return <>{children}</>;
}

export function RequireRole({ roles, children }: { roles: readonly LocalRole[]; children: ReactNode }) {
  const { slug } = useParams<{ slug: string }>();
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();
  const safeSlug = slug ?? '';
  const [state, setState] = useState<{ loading: boolean; role: LocalRole | null; error: string | null }>({
    loading: true,
    role: null,
    error: null,
  });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    let active = true;
    setState({ loading: true, role: null, error: null });
    void (async () => {
      try {
        const res = await api.get<RestaurantMeResponse>(`/api/v1/r/${encodeURIComponent(safeSlug)}/me`, { auth: true });
        if (!active) return;
        setState({ loading: false, role: res.role, error: null });
      } catch (err) {
        if (!active) return;
        setState({ loading: false, role: null, error: getErrorMessage(err) });
      }
    })();
    return () => {
      active = false;
    };
  }, [safeSlug, isAuthenticated, isLoading, reloadKey]);

  if (isLoading || (isAuthenticated && state.loading)) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>{fr.states.loading}</p></div>;
  }

  if (!isAuthenticated) {
    const next = safePath(`${location.pathname}${location.search}${location.hash}`, '/');
    return <Navigate to={`/connexion?next=${encodeURIComponent(next)}`} replace />;
  }

  if (state.error) {
    return (
      <div className="container page-enter">
        <div className="card error-state" role="alert">
          <p>{state.error}</p>
          <button type="button" className="btn btn-secondary" onClick={() => setReloadKey((k) => k + 1)}>{fr.actions.retry}</button>
        </div>
      </div>
    );
  }

  if (!state.role || !roles.includes(state.role)) {
    return (
      <div className="container page-enter">
        <div className="card error-state" role="alert">
          <h1>Accès refusé</h1>
          <p className="muted">Vous n’avez pas les droits nécessaires pour accéder à cette page.</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
