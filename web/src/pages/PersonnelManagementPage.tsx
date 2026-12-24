import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { useAsyncData } from '../hooks/useAsyncData';
import { fr } from '../i18n/fr';
import type { Member } from '../lib/types';

export function PersonnelManagementPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [err, setErr] = useState<string | null>(null);
  const [inviteRole, setInviteRole] = useState<'manager' | 'waiter' | 'cook'>('waiter');
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetCode, setResetCode] = useState<string | null>(null);

  const members = useAsyncData(
    () => api.get<{ members: Member[] }>(`/api/v1/r/${encodeURIComponent(slug)}/members`, { auth: true }),
    [slug],
  );

  const list = members.data?.members ?? [];
  const loading = members.loading;
  const memberErr = members.error;

  const updateMemberRole = useCallback(async (userId: string, role: 'manager' | 'waiter' | 'cook' | 'customer') => {
    setErr(null);
    try {
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/members/${encodeURIComponent(userId)}`, { role }, { auth: true });
      void members.reload();
    } catch (e) {
      setErr(getErrorMessage(e));
    }
  }, [slug, members]);

  const toggleMemberActive = useCallback(async (userId: string, isActive: boolean) => {
    setErr(null);
    try {
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/members/${encodeURIComponent(userId)}`, { isActive }, { auth: true });
      void members.reload();
    } catch (e) {
      setErr(getErrorMessage(e));
    }
  }, [slug, members]);

  const createInvitation = useCallback(async () => {
    setErr(null);
    try {
      const res = await api.post<{ invitation: { code: string; role: string; expiresAt: string } }>(
        `/api/v1/r/${encodeURIComponent(slug)}/invitations`,
        { role: inviteRole },
        { auth: true },
      );
      setResetCode(res.invitation.code);
    } catch (e) {
      setErr(getErrorMessage(e));
    }
  }, [slug, inviteRole]);

  const resetPassword = useCallback(async (userId: string) => {
    setErr(null);
    try {
      const res = await api.post<{ resetCode: string; expiresAt: string }>(
        `/api/v1/r/${encodeURIComponent(slug)}/members/${encodeURIComponent(userId)}/password-reset`,
        {},
        { auth: true },
      );
      setResetCode(res.resetCode);
    } catch (e) {
      setErr(getErrorMessage(e));
    }
  }, [slug]);

  if (loading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>{fr.states.loading}</p></div>;
  }
  if (memberErr) {
    return (
      <div className="container page-enter">
        <div className="card error-state" role="alert">
          <p>{getErrorMessage(memberErr)}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void members.reload()}>{fr.actions.retry}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="container page-enter stack" style={{ paddingBottom: '9rem' }}>
      <header className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-muted)', fontWeight: 700, fontSize: '0.95rem' }}>
          ← {fr.nav.directory}
        </Link>
        <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Gestion du personnel</h1>
      </header>

      <section className="card" style={{ padding: '1rem', marginBottom: '1.5rem' }}>
        <h2 style={{ margin: '0 0 1rem', fontSize: '1.25rem' }}>Membres</h2>
        {err && <p className="error-text" style={{ margin: '0 0 0.75rem' }}>{err}</p>}
        <div className="mobile-col" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {list.map((m) => (
            <div
              key={m.id}
              className="list-row"
              style={{ padding: '0.5rem', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
            >
              <div className="mobile-col" style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>{m.firstName} {m.lastName}</span>
                  <span className="muted" style={{ fontSize: '0.85rem' }}>{m.role}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.25rem' }}>
                  <span className="muted" style={{ fontSize: '0.85rem' }}>{m.isActive ? 'Actif' : 'Inactif'}</span>
                  <button type="button" className="btn btn-secondary" onClick={() => toggleMemberActive(m.id, !m.isActive)}>
                    {m.isActive ? 'Désactiver' : 'Réactiver'}
                  </button>
                </div>
              </div>
              <div className="list-row-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => updateMemberRole(m.id, m.role === 'owner' ? 'customer' : 'manager')}
                  disabled={m.role === 'owner'}
                >
                  Changer rôle
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => resetPassword(m.id)}>
                  Réinitialiser MDp
                </button>
              </div>
            </div>
          ))}
          {list.length === 0 && <p className="muted">Aucun membre.</p>}
        </div>
      </section>

      <section className="card" style={{ padding: '1rem' }}>
        <h2 style={{ margin: '0 0 1rem', fontSize: '1.25rem' }}>Invitations</h2>
        <div className="mobile-col" style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
          <select
            className="input mobile-full"
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value as 'manager' | 'waiter' | 'cook')}
          >
            <option value="waiter">Serveur</option>
            <option value="cook">Cuisinier</option>
            <option value="manager">Gérant</option>
          </select>
          <button type="button" className="btn btn-primary mobile-full" onClick={createInvitation}>+ Inviter</button>
        </div>
        {resetCode && (
          <div className="card" style={{ padding: '0.75rem', background: 'var(--bg-muted)' }}>
            <p className="muted" style={{ margin: '0 0 0.5rem' }}>Code d'invitation (à transmettre à la personne) :</p>
            <input className="input" value={resetCode} readOnly />
            <p className="muted" style={{ margin: '0.5rem 0 0', fontSize: '0.85rem' }}>
              La personne doit accepter l'invitation via « Créer un compte » avec ce code.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
