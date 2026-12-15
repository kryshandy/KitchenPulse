import { Link } from 'react-router-dom';
import { readTrackTokens } from '../lib/track';
import { isAllowedStorageKey } from '../lib/storage';

interface Group {
  slug: string;
  tokens: string[];
}

function loadGroups(): Group[] {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return [];
  const groups: Group[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (!key || !isAllowedStorageKey(key) || !key.startsWith('kp_track_')) continue;
    const slug = key.slice('kp_track_'.length);
    if (!slug) continue;
    const tokens = readTrackTokens(slug);
    if (tokens.length > 0) groups.push({ slug, tokens });
  }
  return groups.sort((a, b) => a.slug.localeCompare(b.slug));
}

export function MyOrdersPage() {
  const groups = loadGroups();

  return (
    <div className="container page-enter stack">
      <div className="page-header">
        <h1>Mes commandes</h1>
        <p className="muted">Retrouvez les commandes suivies sur cet appareil.</p>
      </div>

      {groups.length === 0 ? (
        <div className="card empty-state">
          <p className="muted" style={{ margin: 0 }}>Aucune commande suivie sur cet appareil.</p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.slug} className="card" style={{ padding: '1rem' }}>
            <h2 style={{ marginTop: 0 }}>{group.slug}</h2>
            <div className="stack">
              {group.tokens.map((token) => (
                <div key={token} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'center', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                  <span className="muted">Commande suivie</span>
                  <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(group.slug)}/suivi/${encodeURIComponent(token)}`}>Ouvrir le suivi</Link>
                </div>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
