import { Suspense, lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AuthProvider } from './AuthContext';
import { NotificationsProvider } from './NotificationsContext';
import { ThemeProvider } from './ThemeContext';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Layout } from '../components/Layout';
import { RequireAuth, RequireRole } from './guards';
import { fr } from '../i18n/fr';

const DirectoryPage = lazy(() => import('../pages/DirectoryPage').then((m) => ({ default: m.DirectoryPage })));
const LoginPage = lazy(() => import('../pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('../pages/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const ForgotPasswordPage = lazy(() => import('../pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const AccountPage = lazy(() => import('../pages/AccountPage').then((m) => ({ default: m.AccountPage })));
const RestaurantPage = lazy(() => import('../pages/RestaurantPage').then((m) => ({ default: m.RestaurantPage })));
const OrderTrackingPage = lazy(() => import('../pages/OrderTrackingPage').then((m) => ({ default: m.OrderTrackingPage })));
const MyOrdersPage = lazy(() => import('../pages/MyOrdersPage').then((m) => ({ default: m.MyOrdersPage })));
const KitchenPage = lazy(() => import('../pages/KitchenPage').then((m) => ({ default: m.KitchenPage })));
const FloorPage = lazy(() => import('../pages/FloorPage').then((m) => ({ default: m.FloorPage })));
const CreateRestaurantPage = lazy(() => import('../pages/CreateRestaurantPage').then((m) => ({ default: m.CreateRestaurantPage })));
const GestionPage = lazy(() => import('../pages/GestionPage').then((m) => ({ default: m.GestionPage })));
const MenuManagementPage = lazy(() => import('../pages/MenuManagementPage').then((m) => ({ default: m.MenuManagementPage })));
const TablesManagementPage = lazy(() => import('../pages/TablesManagementPage').then((m) => ({ default: m.TablesManagementPage })));
const PersonnelManagementPage = lazy(() => import('../pages/PersonnelManagementPage').then((m) => ({ default: m.PersonnelManagementPage })));
const NotFoundPage = lazy(() => import('../pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));

function Loading() {
  return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>{fr.states.loading}</p></div>;
}

export function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <NotificationsProvider>
          <AuthProvider>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route element={<Layout />}>
                  <Route path="/" element={<DirectoryPage />} />
                  <Route path="/connexion" element={<LoginPage />} />
                  <Route path="/inscription" element={<RegisterPage />} />
                  <Route path="/mot-de-passe-oublie" element={<ForgotPasswordPage />} />
                  <Route path="/compte" element={<RequireAuth><AccountPage /></RequireAuth>} />
                  <Route path="/mes-commandes" element={<MyOrdersPage />} />
                  <Route path="/creer-restaurant" element={<RequireAuth><CreateRestaurantPage /></RequireAuth>} />
                  <Route path="/gestion" element={<RequireAuth><GestionPage /></RequireAuth>} />
                  <Route path="/r/:slug/gestion" element={<RequireAuth><RequireRole roles={['owner', 'manager']}><GestionPage /></RequireRole></RequireAuth>} />
                  <Route path="/r/:slug/gestion/carte" element={<RequireAuth><RequireRole roles={['owner', 'manager']}><MenuManagementPage /></RequireRole></RequireAuth>} />
                  <Route path="/r/:slug/gestion/tables" element={<RequireAuth><RequireRole roles={['owner', 'manager']}><TablesManagementPage /></RequireRole></RequireAuth>} />
                  <Route path="/r/:slug/gestion/personnel" element={<RequireAuth><RequireRole roles={['owner', 'manager']}><PersonnelManagementPage /></RequireRole></RequireAuth>} />
                  <Route path="/r/:slug" element={<RestaurantPage />} />
                  <Route path="/r/:slug/suivi/:trackToken" element={<OrderTrackingPage />} />
                  <Route path="/r/:slug/cuisine" element={<RequireAuth><RequireRole roles={['cook', 'manager', 'owner']}><KitchenPage /></RequireRole></RequireAuth>} />
                  <Route path="/r/:slug/service" element={<RequireAuth><RequireRole roles={['waiter', 'manager', 'owner']}><FloorPage /></RequireRole></RequireAuth>} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Routes>
            </Suspense>
          </AuthProvider>
        </NotificationsProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
