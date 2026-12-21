import { useState } from 'react';
import { NavLink, Outlet, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../app/AuthContext';
import { useTheme } from '../app/ThemeContext';
import { useMediaQuery } from '../lib/useMediaQuery';
import { fr } from '../i18n/fr';
import { Notifications } from './Notifications';

export function Layout() {
  const { isAuthenticated, user, logout } = useAuth();
  const { isDark, toggle } = useTheme();
  const location = useLocation();
  const params = useParams<{ slug?: string }>();
  const slug = params.slug;
  const inRestaurant = location.pathname.startsWith('/r/') && typeof slug === 'string';
  const isMobile = useMediaQuery('(max-width: 719px)');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = (
    <nav className="nav-links" aria-label="Navigation principale">
      <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
        {fr.nav.directory}
      </NavLink>
      {inRestaurant && slug ? (
        <NavLink to={`/r/${slug}`} end className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
          Menu
        </NavLink>
      ) : null}
      <NavLink to="/mes-commandes" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
        {fr.nav.myOrders}
      </NavLink>
      {isAuthenticated ? (
        <>
          <NavLink to="/compte" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
            {fr.nav.account}
          </NavLink>
          <NavLink to="/creer-restaurant" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
            {fr.nav.createRestaurant}
          </NavLink>
        </>
      ) : (
        <NavLink to="/connexion" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
          {fr.actions.login}
        </NavLink>
      )}
    </nav>
  );

  const themeButton = (
    <button type="button" className="btn btn-secondary" onClick={toggle} style={{ width: '100%' }}>
      {isDark ? 'Clair' : 'Sombre'}
    </button>
  );

  const logoutButton = (
    <button type="button" className="btn btn-secondary" onClick={() => void logout()} style={{ width: '100%' }}>
      {fr.actions.logout}
    </button>
  );

  return (
    <div className="app-shell">
      <a className="sr-only" href="#contenu">Aller au contenu</a>
      <header className="app-header">
        <div className="container app-header-inner">
          <NavLink to="/" className="brand" aria-label="KitchenPulse accueil">
            <span className="brand-mark" aria-hidden="true">K</span>
            <span className="brand-name">Kitchen<span>Pulse</span></span>
          </NavLink>

          {isMobile ? (
            <>
              <button
                type="button"
                className="btn btn-secondary mobile-menu-toggle"
                onClick={() => setMobileMenuOpen((open) => !open)}
                aria-expanded={mobileMenuOpen}
                aria-label={mobileMenuOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
              >
                ≡
              </button>
              {mobileMenuOpen && (
                <div className="mobile-menu-panel">
                  {navItems}
                  {themeButton}
                  {isAuthenticated ? logoutButton : null}
                </div>
              )}
            </>
          ) : (
            <div className="header-actions">
              {navItems}

              <button type="button" className="btn btn-secondary" onClick={toggle} aria-label={isDark ? 'Activer le thème clair' : 'Activer le thème sombre'}>
                {isDark ? 'Clair' : 'Sombre'}
              </button>
              {isAuthenticated ? (
                <button type="button" className="btn btn-secondary" onClick={() => void logout()}>
                  {fr.actions.logout}
                </button>
              ) : null}
            </div>
          )}
        </div>
        {isAuthenticated && user ? (
          <div className="container" style={{ paddingBottom: '0.6rem' }}>
            <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
              Connecté : {user.firstName} {user.lastName}
            </p>
          </div>
        ) : null}
      </header>

      <main id="contenu" className="main-content">
        <Outlet />
      </main>

      <footer className="app-footer">
        <div className="container">
          <p style={{ margin: 0 }}>© {new Date().getFullYear()} {fr.appName} — {fr.brandTagline}</p>
        </div>
      </footer>
      <Notifications />
    </div>
  );
}
