import { useState } from 'react';
import { NavLink, Outlet, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../app/AuthContext';
import { useTheme } from '../app/ThemeContext';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useAsyncData } from '../hooks/useAsyncData';
import { api } from '../lib/api';
import { fr } from '../i18n/fr';
import { Notifications } from './Notifications';
import type { RestaurantMineItem } from '../lib/types';

export function Layout() {
  const { isAuthenticated, user, logout } = useAuth();
  const { isDark, toggle } = useTheme();
  const location = useLocation();
  const params = useParams<{ slug?: string }>();
  const slug = params.slug;
  const inRestaurant = location.pathname.startsWith('/r/') && typeof slug === 'string';
  const isMobile = useMediaQuery('(max-width: 719px)');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [gestionMenuOpen, setGestionMenuOpen] = useState(false);

  const mine = useAsyncData(
    () => api.get<{ restaurants: RestaurantMineItem[] }>('/api/v1/restaurants/mine', { auth: true }),
    [],
  );
  const isOwnerOrManager = mine.data?.restaurants.some((r) => r.role === 'owner' || r.role === 'manager') ?? false;

  // Liens principaux toujours visibles sur grand écran
  const primaryNav = (
    <>
      <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
        {fr.nav.directory}
      </NavLink>
      {inRestaurant && slug ? (
        <NavLink to={`/r/${slug}`} end className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
          Menu
        </NavLink>
      ) : null}
    </>
  );

  // Liens secondaires regroupés sous "Mon compte" sur grand écran
  const secondaryNav = (
    <>
      {isAuthenticated ? (
        <>
          <NavLink to="/mes-commandes" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
            {fr.nav.myOrders}
          </NavLink>
          <NavLink to="/compte" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
            {fr.nav.account}
          </NavLink>
          <NavLink to="/creer-restaurant" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
            {fr.nav.createRestaurant}
          </NavLink>
          {isOwnerOrManager && (
            <>
              <NavLink to="/gestion" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                Gestion
              </NavLink>
            </>
          )}
        </>
      ) : (
        <NavLink to="/connexion" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
          {fr.actions.login}
        </NavLink>
      )}
    </>
  );

  // Menu mobile complet
  const mobileNav = (
    <nav className="nav-links" aria-label="Navigation principale">
      {primaryNav}
      {secondaryNav}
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
                  {mobileNav}
                  {themeButton}
                  {isAuthenticated && user && (
                    <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.75rem', marginTop: '0.75rem' }}>
                      <p className="muted" style={{ margin: '0 0 0.5rem', fontSize: '0.85rem' }}>
                        Connecté : {user.firstName} {user.lastName}
                      </p>
                    </div>
                  )}
                  {isAuthenticated ? logoutButton : null}
                </div>
              )}
            </>
          ) : (
            <div className="header-actions">
              {primaryNav}

              {/* Mon compte : menu déroulant avec liens secondaires */}
              <div className="account-menu" style={{ position: 'relative', display: 'inline-block' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setAccountMenuOpen((open) => !open)}
                  aria-expanded={accountMenuOpen}
                  aria-label={accountMenuOpen ? 'Fermer mon compte' : 'Ouvrir mon compte'}
                >
                  {isAuthenticated ? 'Mon compte' : fr.actions.login}
                  <span style={{ marginLeft: '0.4rem', fontSize: '0.8rem' }}>▾</span>
                </button>
                {accountMenuOpen && (
                  <div className="account-menu-panel">
                    {secondaryNav}
                  </div>
                )}
              </div>

              {/* Gestion : menu déroulant pour owner/manager */}
              {isOwnerOrManager && (
                <div className="account-menu" style={{ position: 'relative', display: 'inline-block' }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setGestionMenuOpen((open) => !open)}
                    aria-expanded={gestionMenuOpen}
                    aria-label={gestionMenuOpen ? 'Fermer la gestion' : 'Ouvrir la gestion'}
                  >
                    Gestion
                    <span style={{ marginLeft: '0.4rem', fontSize: '0.8rem' }}>▾</span>
                  </button>
                  {gestionMenuOpen && (
                    <div className="account-menu-panel">
                      <NavLink
                        to="/gestion/carte"
                        className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                        Carte
                      </NavLink>
                      <NavLink
                        to="/gestion/tables"
                        className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                        Tables
                      </NavLink>
                      <NavLink
                        to="/gestion/personnel"
                        className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                        Personnel
                      </NavLink>
                    </div>
                  )}
                </div>
              )}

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
      </header>

      /* ==== Bottom tabs sur mobile (cuisine, service, gestion) ==== */
      {isMobile && (
        <div className="bottom-tabs">
          <button className="bottom-tab${location.pathname.includes('/cuisine') || !location.pathname.includes('/r/') ? ' active' : ''}" aria-label="Cuisine">Cuisine</button>
          <button className="bottom-tab${location.pathname.includes('/service') ? ' active' : ''}" aria-label="Service">Service</button>
          <button className="bottom-tab${location.pathname.includes('/gestion') ? ' active' : ''}" aria-label="Gestion">Gestion</button>
        </div>
      )}

      <main id="contenu" className="main-content">
        {/* View Transitions — animation fluide entre les pages, repli sans animation */}
        <Outlet />
        {/* TODO: document.startViewTransition() pour transitions de page */}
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
