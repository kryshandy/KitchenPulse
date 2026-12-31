import { useState } from 'react';
import { NavLink, Outlet, useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../app/AuthContext';
import { useTheme } from '../app/ThemeContext';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useAsyncData } from '../hooks/useAsyncData';
import { api } from '../lib/api';
import { fr } from '../i18n/fr';
import { Notifications } from './Notifications';
import { ToastProvider } from './components/ui/ToastProvider';
import type { RestaurantMineItem } from '../lib/types';

export function App() {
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
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [lastNotification, setLastNotification] = useState<string | null>(null);

  const { toggle: toggleTheme } = useTheme();
  const { isAuthenticated: auth, user: currentUser, logout: authLogout } = useAuth();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <ToastProvider>
        <div className="min-h-screen bg-background text-foreground">
          {/* Header */}
          <header className="border-b bg-card/50 backdrop-blur border-border">
            <div className="max-w-[1400px] mx-auto px-4 py-3 flex items-center justify-between flex-wrap gap-4">
              <NavLink to="/" className="flex items-center gap-2">
                <span className="text-xl font-bold">KitchenPulse</span>
              </NavLink>
              <div className="hidden sm:flex items-center gap-4">
                <NavLink to="/r/{slug}" className="text-sm hover:text-primary">
                  {inRestaurant ? 'Restaurant' : 'Annuaire'}
                </NavLink>
                {auth ? (
                  <NavLink to="/mes-restaurants" className="text-sm hover:text-primary">
                    Mes restaurants
                  </NavLink>
                ) : null}
                <button
                  onClick={() => setAccountMenuOpen(true)}
                  className="hidden sm:block flex items-center gap-2 text-sm"
                >
                  <span>{currentUser?.firstName || 'Invités'}</span>
                  <svg className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor">
                    <path d="M10 8L2 2m10 2l-8-8m0 0l-8 8m8-8v1" />
                  </svg>
                </button>
              </div>
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="block sm:hidden p-2 rounded-md hover:bg-accent/10"
                aria-label="Menu"
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="21" x2="21" y2="21" />
                </svg>
              </button>
            </div>
          </header>

          {/* Mobile menu */}
          {isMobile && (
            <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-md left-0 top-0 transform translate-x-full transitionDuration-300 ease-out" onClick={() => setMobileMenuOpen(false)}>
              <div className="flex flex-col min-h-screen px-8 py-12 gap-4 bg-white">
                <button
                  onClick={() => setMobileMenuOpen(false)}
                  className="absolute right-2 top-2 p-1 rounded-md hover:bg-accent/10"
                  aria-label="Fermer le menu"
                >
                  <svg className="h-5 w-5" viewBox="0 0 12 12" fill="none" stroke="currentColor">
                    <line x1="3" y1="3" x2="9" y2="9" />
                    <line x1="9" y1="3" x2="3" y2="9" />
                  </svg>
                </button>
                <NavLink to="/" className="font-bold text-lg">Accueil</NavLink>
                {auth ? (
                  <nav className="mt-4">
                    <NavLink to="/mes-restaurants" className="block hover:text-primary">Mes restaurants</NavLink>
                    <NavLink to="/parametres" className="block hover:text paramètres">Paramètres</NavLink>
                    <button
                      onClick={() => authLogout()}
                      className="w-full py-2 mt-4 text-red-600"
                    >
                      Déconnexion
                    </button>
                  </nav>
                ) : (
                  <>
                    <NavLink to="/connexion" className="block hover:text-primary">Connexion</NavLink>
                    <NavLink to="/inscription" className="block hover:text-primary">Inscription</NavLink>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Desktop sidebar on large screens */}
          {isMobile === false && auth && (
            <aside className="w-64 bg-card min-h-screen flex flex-col border-r border-border">
              <div className="p-4 border-b border-border">
                <NavLink to="/" className="font-bold text-lg">Accueil</NavLink>
              </div>
              <nav className="flex-1 p-4 space-y-2">
                <NavLink to="/r/{slug}" className="block hover:text-primary">Restaurant</NavLink>
                <NavLink to="/tables" className="block hover:text-primary">Tables</NavLink>
                <NavLink to="/menu" className="block hover:text-primary">Menu</Link>
                <NavLink to="/suivi" className="block hover:text-primary">Suivi</Link>
                {currentUser?.role === 'owner' || currentUser?.role === 'manager' ? (
                  < >
                    <NavLink to="/gestion" className="block hover:text-primary">Gestion</NavLink>
                    <NavLink to="/cantine" className="block hover:text-primary">Cantine</Link>
                  </>
                ) : null}
              </nav>
              <div className="p-4 border-t border-border">
                <button
                  onClick={() => setAccountMenuOpen(true)}
                  className="w-full py-2 text-sm text-red-600"
                >
                  Déconnexion
                </button>
              </div>
            </aside>
          )}

          <Outlet />
        </div>
      </ToastProvider>
    </div>
  );
}