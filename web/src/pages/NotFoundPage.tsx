import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="container page-enter">
      <div className="card state-card stack">
        <h1 style={{ margin: 0 }}>Page introuvable</h1>
        <p className="muted" style={{ margin: 0 }}>La page demandée n’existe pas.</p>
        <div>
          <Link className="btn btn-primary" to="/">Retour à l’accueil</Link>
        </div>
      </div>
    </div>
  );
}
