import { Component, type ErrorInfo, type ReactNode } from 'react';
import { fr } from '../i18n/fr';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Pas de journalisation de données sensibles.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="container" style={{ padding: '2rem 0' }}>
          <div className="card state-card error-state" role="alert">
            <h1>Un problème est survenu</h1>
            <p className="muted">{fr.errors.generic}</p>
            <div>
              <button type="button" className="btn btn-primary" onClick={() => window.location.assign('/')}> 
                Retour à l'accueil
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
