import { Link } from 'react-router-dom';
import { fr } from '../i18n/fr';

export function DirectoryPage() {
  return (
    <div className="container page-enter stack">
      <div className="page-header">
        <h1>Restaurants</h1>
        <p className="muted">Découvrez les restaurants disponibles sur {fr.appName}.</p>
      </div>
      <div className="card state-card stack">
        <p className="muted" style={{ margin: 0 }}>L’annuaire sera affiché à la mission suivante.</p>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <Link className="btn btn-primary" to="/creer-restaurant">{fr.nav.createRestaurant}</Link>
          <Link className="btn btn-secondary" to="/connexion">{fr.actions.login}</Link>
        </div>
      </div>
    </div>
  );
}
