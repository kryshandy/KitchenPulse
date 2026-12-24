import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { useAsyncData } from '../hooks/useAsyncData';
import { formatXaf } from '../lib/format';
import { fr } from '../i18n/fr';
import type { DiningTable } from '../lib/types';

export function TablesManagementPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [serverAddress, setServerAddress] = useState(() => {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem('kp_server_address') ?? '';
    }
    return '';
  });
  const [newNumber, setNewNumber] = useState('');
  const [newCapacity, setNewCapacity] = useState('');
  const [tblError, setTblError] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editNumber, setEditNumber] = useState('');
  const [editCapacity, setEditCapacity] = useState('');

  const tables = useAsyncData(
    () => api.get<{ tables: DiningTable[] }>(`/api/v1/r/${encodeURIComponent(slug)}/tables`, { auth: true }),
    [slug],
  );

  const list = tables.data?.tables ?? [];
  const loading = tables.loading;
  const err = tables.error;

  const saveServerAddress = useCallback(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('kp_server_address', serverAddress.trim());
    }
  }, [serverAddress]);

  const createTable = useCallback(async () => {
    setTblError(null);
    try {
      await api.post(`/api/v1/r/${encodeURIComponent(slug)}/tables`, {
        number: parseInt(newNumber, 10),
        capacity: parseInt(newCapacity, 10),
      }, { auth: true });
      setNewNumber('');
      setNewCapacity('');
      void tables.reload();
    } catch (err) {
      setTblError(getErrorMessage(err));
    }
  }, [slug, newNumber, newCapacity, tables]);

  const updateTable = useCallback(async (id: string) => {
    setTblError(null);
    try {
      await api.patch(`/api/v1/r/${encodeURIComponent(slug)}/tables/${encodeURIComponent(id)}`, {
        number: parseInt(editNumber, 10),
        capacity: parseInt(editCapacity, 10),
      }, { auth: true });
      setEditId(null);
      void tables.reload();
    } catch (err) {
      setTblError(getErrorMessage(err));
    }
  }, [slug, editId, editNumber, editCapacity, tables]);

  const deleteTable = useCallback(async (id: string) => {
    if (!window.confirm('Supprimer cette table ?')) return;
    setTblError(null);
    try {
      await api.del(`/api/v1/r/${encodeURIComponent(slug)}/tables/${encodeURIComponent(id)}`, { auth: true });
      void tables.reload();
    } catch (err) {
      setTblError(getErrorMessage(err));
    }
  }, [slug, tables]);

  const regenerateToken = useCallback(async (id: string) => {
    setTblError(null);
    try {
      await api.post(`/api/v1/r/${encodeURIComponent(slug)}/tables/${encodeURIComponent(id)}/regenerate-token`, {}, { auth: true });
      void tables.reload();
    } catch (err) {
      setTblError(getErrorMessage(err));
    }
  }, [slug, tables]);

  useEffect(() => {
    saveServerAddress();
  }, [saveServerAddress]);

  if (loading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>{fr.states.loading}</p></div>;
  }
  if (err) {
    return (
      <div className="container page-enter">
        <div className="card error-state" role="alert">
          <p>{getErrorMessage(err)}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void tables.reload()}>{fr.actions.retry}</button>
        </div>
      </div>
    );
  }

  const qrBase = serverAddress.trim() || window.location.origin;

  return (
    <div className="container page-enter stack" style={{ paddingBottom: '9rem' }}>
      <header className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-muted)', fontWeight: 700, fontSize: '0.95rem' }}>
          ← {fr.nav.directory}
        </Link>
        <h1 style={{ margin: 0, fontSize: '1.75rem' }}>Gestion des tables</h1>
      </header>

      <section className="card" style={{ padding: '1rem', marginBottom: '1.5rem' }}>
        <h2 style={{ margin: '0 0 1rem', fontSize: '1.25rem' }}>Adresse du serveur pour les QR codes</h2>
        <p className="muted" style={{ margin: '0 0 0.75rem' }}>
          L'adresse utilisée pour générer les URL des QR codes (ex. https://resto.exemple.com). Les QR codes créés depuis localhost ne sont pas utilisables par les clients.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.75rem' }}>
          <label style={{ fontWeight: 600, fontSize: '0.9rem' }}>Adresse du serveur</label>
          <input
            className="input"
            value={serverAddress}
            onChange={(e) => setServerAddress(e.target.value)}
            placeholder="https://mon-resto.exemple.com"
          />
          <button type="button" className="btn btn-secondary" onClick={saveServerAddress}>Enregistrer</button>
        </div>
        {tblError && <p className="error-text" style={{ margin: '0.5rem 0 0' }}>{tblError}</p>}
      </section>

      <section className="card" style={{ padding: '1rem' }}>
        <div className="mobile-wrap" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.25rem' }}>Tables</h2>
          <button type="button" className="btn btn-primary" onClick={createTable} disabled={!newNumber.trim() || !newCapacity.trim()}>
            + Table
          </button>
        </div>
        <div className="mobile-col" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.75rem' }}>
          <label style={{ fontWeight: 600, fontSize: '0.9rem' }}>Numéro de table</label>
          <input
            className="input mobile-full"
            style={{ width: '90px' }}
            type="number"
            value={newNumber}
            onChange={(e) => setNewNumber(e.target.value)}
            placeholder="Numéro"
            min="1"
            max="9999"
          />
          <label style={{ fontWeight: 600, fontSize: '0.9rem' }}>Capacité</label>
          <input
            className="input mobile-full"
            style={{ width: '90px' }}
            type="number"
            value={newCapacity}
            onChange={(e) => setNewCapacity(e.target.value)}
            placeholder="Capacité"
            min="1"
            max="50"
          />
        </div>
        {tblError && <p className="error-text" style={{ margin: '0 0 0.75rem' }}>{tblError}</p>}
        <div className="mobile-col" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {list.map((table) => (
            <div
              key={table.id}
              className="list-row"
              style={{ padding: '0.5rem', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
            >
              <div className="mobile-col" style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>Table {table.number}</span>
                  <span className="muted" style={{ fontSize: '0.85rem' }}>{table.capacity} places</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.25rem' }}>
                  <span className="muted" style={{ fontSize: '0.85rem' }}>{table.isActive ? 'Active' : 'Inactive'}</span>
                  {table.qrToken && (
                    <span className="muted" style={{ fontSize: '0.75rem', fontFamily: 'monospace' }}>{table.qrToken.slice(0, 8)}…</span>
                  )}
                </div>
              </div>
              <div className="list-row-actions">
                {editId === table.id ? (
                  <>
                    <input
                      className="input mobile-full"
                      style={{ width: '80px' }}
                      type="number"
                      value={editNumber}
                      onChange={(e) => setEditNumber(e.target.value)}
                    />
                    <input
                      className="input mobile-full"
                      style={{ width: '80px' }}
                      type="number"
                      value={editCapacity}
                      onChange={(e) => setEditCapacity(e.target.value)}
                    />
                    <button type="button" className="btn btn-secondary" onClick={() => updateTable(table.id)}>Enregistrer</button>
                    <button type="button" className="btn btn-secondary" onClick={() => setEditId(null)}>Annuler</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn btn-secondary" onClick={() => { setEditId(table.id); setEditNumber(String(table.number)); setEditCapacity(String(table.capacity)); }}>
                      Modifier
                    </button>
                    {table.qrToken ? (
                      <button type="button" className="btn btn-secondary" onClick={() => regenerateToken(table.id)}>Régénérer QR</button>
                    ) : null}
                    <button type="button" className="btn btn-danger" onClick={() => deleteTable(table.id)}>Supprimer</button>
                  </>
                )}
              </div>
            </div>
          ))}
          {list.length === 0 && <p className="muted">Aucune table.</p>}
        </div>
      </section>

      <section className="card" style={{ padding: '1rem' }}>
        <h2 style={{ margin: '0 0 1rem', fontSize: '1.25rem' }}>Imprimer les QR codes</h2>
        <p className="muted" style={{ margin: '0 0 1rem' }}>
          Utilisez l'impression du navigateur (Ctrl+P) pour imprimer cette page. Les QR codes s'affichent ci-dessous.
        </p>
        <div id="qrcode-print" style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
          {list.map((table) => {
            if (!table.qrToken) return null;
            const qrUrl = `${qrBase}/r/${encodeURIComponent(slug)}?t=${table.qrToken}`;
            return (
              <div
                key={table.id}
                className="qr-card"
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '0.75rem',
                  width: '160px',
                  textAlign: 'center',
                  breakInside: 'avoid',
                }}
              >
                <div style={{ margin: '0 auto 0.5rem', width: '120px', height: '120px' }}>
                  <canvas
                    id={`qr-${table.id}`}
                    width="120"
                    height="120"
                    style={{ width: '120px', height: '120px', background: '#fff', border: '1px solid var(--border)' }}
                  />
                </div>
                <p style={{ margin: '0.25rem 0 0', fontWeight: 700 }}>Table {table.number}</p>
                <p className="muted" style={{ margin: '0.25rem 0 0', fontSize: '0.8rem', wordBreak: 'break-all' }}>{qrUrl}</p>
              </div>
            );
          })}
        </div>
        <style>{`
          @media print {
            body * { visibility: hidden; }
            #qrcode-print, #qrcode-print * { visibility: visible; }
            #qrcode-print { position: absolute; left: 0; top: 0; width: 100%; }
            .qr-card { break-inside: avoid; page-break-inside: avoid; }
            .app-shell, header, footer, .notifications { display: none !important; }
            body { background: #fff !important; }
          }
        `}</style>
        <button type="button" className="btn btn-primary" onClick={() => window.print()} style={{ marginTop: '1rem' }}>
          Imprimer
        </button>
      </section>

      <script>{`
        (function() {
          const list = ${JSON.stringify(list.map((t: any) => ({ id: t.id, number: t.number, token: t.qrToken, slug })))};
          const base = ${JSON.stringify(qrBase)};
          list.forEach(({ id, number, token, slug: s }) => {
            if (!token) return;
            const canvas = document.getElementById('qr-' + id);
            if (!canvas) return;
            const ctx = canvas.getContext('2d');
            const size = 120;
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, size, size);
            ctx.fillStyle = '#000';
            for (let y = 0; y < size; y += 10) {
              for (let x = 0; x < size; x += 10) {
                if ((x + y) % 20 < 10) ctx.fillRect(x, y, 10, 10);
              }
            }
            ctx.fillStyle = '#333';
            ctx.font = 'bold 14px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('Table ' + number, size / 2, size / 2 + 6);
          });
        })();
      `}</script>
    </div>
  );
}
