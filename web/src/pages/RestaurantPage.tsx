import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTheme } from '../app/ThemeContext';
import { useNotifications } from '../app/NotificationsContext';
import { api, getErrorMessage } from '../lib/api';
import { cartTotalXaf, clearCart, readCart, writeCart } from '../lib/cart';
import { formatXaf } from '../lib/format';
import { isValidTableToken, readTableToken, writeTableToken } from '../lib/storage';
import { rememberTrackToken } from '../lib/track';
import { useAsyncData } from '../hooks/useAsyncData';
import { CartDrawer } from '../components/CartDrawer';
import { DishCard } from '../components/DishCard';
import type { CartLine, CreatedOrder, MenuDish, MenuCategory, RestaurantPublicApi, ServiceType } from '../lib/types';
import { toRestaurantPublic } from '../lib/types';
import { fr } from '../i18n/fr';

interface CreatedOrderState {
  order: CreatedOrder;
  slug: string;
}

export function RestaurantPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const { setRestaurantTheme } = useTheme();
  const { notify } = useNotifications();

  const restaurantQuery = useAsyncData(
    async () => {
      const raw = await api.get<RestaurantPublicApi>(`/api/v1/r/${encodeURIComponent(slug)}`);
      return toRestaurantPublic(raw);
    },
    [slug],
  );
  const menuQuery = useAsyncData(
    () => api.get<{ menu: MenuCategory[] }>(`/api/v1/r/${encodeURIComponent(slug)}/menu`),
    [slug],
  );

  const restaurant = restaurantQuery.data;
  const menu = menuQuery.data?.menu ?? [];
  const [hasLoaded, setHasLoaded] = useState(false);

  useEffect(() => {
    if (restaurant || menu.length > 0) setHasLoaded(true);
  }, [restaurant, menu]);

  const cartRef = useRef<CartLine[]>(readCart(slug));
  const [cart, setCart] = useState<CartLine[]>(cartRef.current);
  const [cartOpen, setCartOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string | null>(menu[0]?.id ?? null);
  const [serviceType, setServiceType] = useState<ServiceType | ''>('');
  const [guestName, setGuestName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedOrderState | null>(null);

  const orderFormRef = useRef<HTMLDivElement>(null);
  const categorySectionRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Tous les hooks doivent être appelés avant tout return conditionnel.
  const allDishes = useMemo(() => menu.flatMap((c) => c.dishes), [menu]);

  // L'onglet actif suit le défilement manuel grâce à un IntersectionObserver.
  useEffect(() => {
    if (menu.length === 0) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.boundingClientRect.y - a.boundingClientRect.y);
        if (visible.length > 0) {
          const id = visible[0].target.getAttribute('id')?.replace('category-', '');
          if (id && id !== activeCategory) {
            setActiveCategory(id);
          }
        }
      },
      { root: null, rootMargin: '-90px 0% -60% 0%', threshold: 0 },
    );
    menu.forEach((c) => {
      const el = document.getElementById(`category-${c.id}`);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [menu, activeCategory]);

  useEffect(() => {
    // Thème restaurant: l'API publique n'expose pas les couleurs. Réinitialise à la sortie.
    return () => setRestaurantTheme(null);
  }, [setRestaurantTheme]);

  // Jeton de table depuis ?t=
  useEffect(() => {
    const t = searchParams.get('t');
    if (t && isValidTableToken(t)) {
      writeTableToken(slug, t);
    }
  }, [searchParams, slug]);

  const tableToken = useMemo(() => {
    const t = searchParams.get('t');
    if (isValidTableToken(t)) return t;
    return readTableToken(slug);
  }, [searchParams, slug]);

  // Synchronise le panier avec le localStorage quand le slug change.
  useEffect(() => {
    const next = readCart(slug);
    cartRef.current = next;
    setCart(next);
  }, [slug]);

  // Persiste le panier à chaque changement.
  useEffect(() => {
    cartRef.current = cart;
    writeCart(slug, cart);
  }, [slug, cart]);

  const availableServiceTypes = useMemo(() => {
    if (!restaurant) return [] as ServiceType[];
    const out: ServiceType[] = [];
    if (restaurant.offersDineIn) out.push('dine_in');
    if (restaurant.offersTakeaway) out.push('takeaway');
    if (restaurant.offersDelivery) out.push('delivery');
    return out;
  }, [restaurant]);

  useEffect(() => {
    if (!serviceType && availableServiceTypes.length > 0) {
      if (tableToken && availableServiceTypes.includes('dine_in')) setServiceType('dine_in');
      else setServiceType(availableServiceTypes[0]);
    }
  }, [availableServiceTypes, serviceType, tableToken]);

  const lineFor = useCallback(
    (dishId: string) => cart.find((l) => l.dishId === dishId),
    [cart],
  );

  const addDish = useCallback((dish: MenuDish) => {
    setCart((current) => {
      const found = current.find((l) => l.dishId === dish.id);
      if (found) return current.map((l) => (l.dishId === dish.id ? { ...l, quantity: l.quantity + 1 } : l));
      return [...current, { dishId: dish.id, name: dish.name, priceXaf: dish.priceXaf, quantity: 1 }];
    });
  }, []);

  const changeQty = useCallback((dishId: string, delta: number) => {
    setCart((current) =>
      current
        .map((l) => (l.dishId === dishId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    );
  }, []);

  const removeFromCart = useCallback((dishId: string) => {
    setCart((current) => current.filter((l) => l.dishId !== dishId));
  }, []);

  const scrollToCategory = useCallback((id: string) => {
    const el = categorySectionRefs.current.get(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActiveCategory(id);
  }, []);

  const scrollToOrderForm = useCallback(() => {
    if (orderFormRef.current) {
      orderFormRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  async function submitOrder() {
    if (!restaurant) return;
    setSubmitError(null);
    if (cart.length === 0) {
      setSubmitError('Votre panier est vide.');
      return;
    }
    if (!serviceType) {
      setSubmitError('Choisissez un mode de service.');
      return;
    }
    if ((serviceType === 'takeaway' || serviceType === 'delivery') && !contactPhone.trim()) {
      setSubmitError('Le téléphone est requis pour ce mode de service.');
      return;
    }
    if (serviceType === 'delivery' && !deliveryAddress.trim()) {
      setSubmitError("L'adresse de livraison est requise.");
      return;
    }
    if (serviceType === 'dine_in' && !tableToken) {
      setSubmitError('Scannez le QR code de votre table pour commander sur place.');
      return;
    }

    const body: Record<string, unknown> = {
      serviceType,
      items: cart.map((l) => ({ dishId: l.dishId, quantity: l.quantity })),
    };
    if (serviceType === 'dine_in' && tableToken) body.tableToken = tableToken;
    if (guestName.trim()) body.guestName = guestName.trim();
    if (notes.trim()) body.notes = notes.trim();
    if (contactPhone.trim()) body.contactPhone = contactPhone.trim();
    if (deliveryAddress.trim()) body.deliveryAddress = deliveryAddress.trim();

    setSubmitting(true);
    try {
      const res = await api.post<{ order: CreatedOrder }>(`/api/v1/r/${encodeURIComponent(slug)}/orders`, body);
      rememberTrackToken(slug, res.order.trackToken);
      clearCart(slug);
      setCart([]);
      setCartOpen(false);
      setCreated({ order: res.order, slug });
      notify('success', `Commande ${res.order.number} envoyée.`);
    } catch (err) {
      setSubmitError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const loading = restaurantQuery.loading || menuQuery.loading;
  const error = restaurantQuery.error ?? menuQuery.error;

  if (loading && !hasLoaded) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>Chargement…</p></div>;
  }
  // Erreur au premier chargement : écran d'erreur complet
  if ((error || !restaurant) && !hasLoaded) {
    return (
      <div className="container page-enter">
        <div className="card error-state" role="alert">
          <p>{getErrorMessage(error ?? new Error('Introuvable'))}</p>
          <button type="button" className="btn btn-secondary" onClick={() => { void restaurantQuery.reload(); void menuQuery.reload(); setHasLoaded(false); }}>Réessayer</button>
        </div>
      </div>
    );
  }

  if (created) {
    return (
      <div className="container page-enter stack">
        <div className="card state-card stack" style={{ textAlign: 'center' }}>
          <h1 style={{ margin: 0, fontSize: '2rem' }}>Commande confirmée</h1>
          <p style={{ margin: '0.5rem 0 0' }}><strong>Numéro :</strong> {created.order.number}</p>
          <p style={{ margin: '0.25rem 0 0' }}><strong>Statut :</strong> {labelStatus(created.order.status)}</p>
          <p style={{ margin: '0.25rem 0 0' }}><strong>Total :</strong> {formatXaf(created.order.totalXaf)}</p>
          <p className="muted" style={{ margin: '1rem 0 0' }}>Conservez le lien de suivi. Il vous permet de suivre la commande sans compte.</p>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center', marginTop: '1rem' }}>
            <Link className="btn btn-primary" to={`/r/${encodeURIComponent(slug)}/suivi/${encodeURIComponent(created.order.trackToken)}`}>Suivre la commande</Link>
            <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(slug)}`}>Retour au menu</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container page-enter stack" style={{ paddingBottom: '9rem' }}>
      <header className="page-header" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-muted)', fontWeight: 700, fontSize: '0.95rem', marginBottom: '0.25rem' }}>
          ← {fr.nav.directory}
        </Link>
        {restaurant ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <LogoOrInitialsInline name={restaurant.name} />
          <div>
            <h1 style={{ margin: 0, fontSize: '1.75rem' }}>{restaurant.name}</h1>
            <p className="muted" style={{ margin: '0.15rem 0 0' }}>{restaurant.city ?? 'Ville non renseignée'}{restaurant.address ? ` · ${restaurant.address}` : ''}</p>
          </div>
          {tableToken && <span style={{ background: 'var(--success-soft)', color: 'var(--success)', borderRadius: 9999, padding: '0.2rem 0.6rem', fontSize: '0.85rem', fontWeight: 700 }}>Table détectée</span>}
        </div>
        ) : null}
      </header>

      {/* Bandeau d'erreur : garde le menu à l'écran, n'affiche que si erreur après chargement initial */}
      {error != null && hasLoaded && (
        <div className="card error-state" role="alert" style={{ marginBottom: '1rem' }}>
          <p>{String(getErrorMessage(error))}</p>
          <button type="button" className="btn btn-secondary" onClick={() => { void restaurantQuery.reload(); void menuQuery.reload(); }}>Réessayer</button>
        </div>
      )}

      {menu.length === 0 ? (
        <div className="card empty-state" style={{ textAlign: 'center', padding: '3rem 1rem' }}>
          <h2 style={{ margin: '0 0 0.5rem' }}>Le menu n’est pas encore disponible.</h2>
          <p className="muted" style={{ margin: 0 }}>Revenez plus tard pour passer commande.</p>
        </div>
      ) : (
        <>
          {/* Catégories en onglets fixes (sticky en haut), défilables sur mobile */}
          <div
            style={{
              position: 'sticky',
              top: 64,
              zIndex: 10,
              background: 'var(--bg)',
              borderBottom: '1px solid var(--border)',
              paddingTop: '0.5rem',
              paddingBottom: '0.5rem',
              marginBottom: '1rem',
            }}
          >
            <div style={{ overflowX: 'auto', width: '100%', scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
              <div style={{ display: 'flex', gap: 0, minWidth: 'max-content', paddingRight: '1rem' }}>
                {menu.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => scrollToCategory(category.id)}
                    style={{
                      flex: '0 0 auto',
                      padding: '0.75rem 1rem',
                      borderBottom: `2px solid ${activeCategory === category.id ? 'var(--accent)' : 'transparent'}`,
                      border: 'none',
                      background: activeCategory === category.id ? 'var(--accent-soft)' : 'transparent',
                      color: activeCategory === category.id ? 'var(--text)' : 'var(--text-muted)',
                      fontFamily: 'var(--font-heading)',
                      fontWeight: 800,
                      fontSize: '0.95rem',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {category.name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Plats : chaque catégorie est un vrai bloc (titre + grille) avec scroll-margin-top
               pour que le titre ne soit pas caché sous les onglets. */}
          <div style={{ display: 'grid', gap: '1.5rem' }}>
            {menu.map((category) => (
              <section
                key={category.id}
                id={`category-${category.id}`}
                className="category-section"
                ref={(el) => el && categorySectionRefs.current.set(category.id, el as HTMLDivElement)}
                style={{
                  display: 'block',
                  scrollMarginTop: '80px',
                }}
              >
                <h2 style={{ margin: '0 0 0.75rem', fontSize: '1.25rem', paddingLeft: '0.25rem' }}>{category.name}</h2>
                <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
                  {category.dishes.map((dish) => (
                    <DishCard
                      key={dish.id}
                      dish={dish}
                      quantity={lineFor(dish.id)?.quantity ?? 0}
                      onAdd={addDish}
                      onDecrement={removeFromCart}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>

          {/* Panier toujours accessible (barre basse mobile + tiroir) */}
          <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, background: 'var(--bg-elevated)', borderTop: '1px solid var(--border)', zIndex: 55, padding: '0.75rem 1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
              <div>
                <p style={{ margin: 0, fontWeight: 800, fontSize: '0.95rem' }}>Votre panier</p>
                <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>{cart.reduce((sum, l) => sum + l.quantity, 0)} article(s)</p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontWeight: 800, fontSize: '1.1rem' }}>{formatXaf(cartTotalXaf(cart))}</span>
                <button type="button" className="btn btn-primary" disabled={cart.length === 0} onClick={() => setCartOpen(true)} style={{ minHeight: 44, padding: '0 1rem', fontSize: '0.95rem' }}>
                  Commander
                </button>
              </div>
            </div>
          </div>
          <CartDrawer
            lines={cart}
            onChangeQty={changeQty}
            onRemove={removeFromCart}
            onCheckout={() => { setCartOpen(false); void scrollToOrderForm(); }}
            open={cartOpen}
            onClose={() => setCartOpen(false)}
          />
        </>
      )}

      {/* Formulaire de commande (défilé au besoin depuis le tiroir) */}
      <div ref={orderFormRef} className="card" style={{ marginTop: '1rem', border: 'none', boxShadow: 'none', background: 'transparent' }}>
        <div style={{ padding: '1rem' }}>
          <h2 style={{ margin: '0 0 1rem', fontSize: '1.25rem' }}>Détails de la commande</h2>
          <div className="field">
            <label htmlFor="serviceType">Mode de service</label>
            <select id="serviceType" className="select" value={serviceType} onChange={(e) => setServiceType(e.target.value as ServiceType)}>
              <option value="">Choisir</option>
              {availableServiceTypes.map((type) => (
                <option key={type} value={type}>{labelServiceType(type)}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="guestName">Nom (facultatif)</label>
            <input id="guestName" className="input" value={guestName} onChange={(e) => setGuestName(e.target.value)} autoComplete="name" />
          </div>
          {(serviceType === 'takeaway' || serviceType === 'delivery') && (
            <div className="field">
              <label htmlFor="contactPhone">Téléphone</label>
              <input id="contactPhone" className="input" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} autoComplete="tel" />
            </div>
          )}
          {serviceType === 'delivery' && (
            <div className="field">
              <label htmlFor="deliveryAddress">Adresse de livraison</label>
              <textarea id="deliveryAddress" className="textarea" value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} />
            </div>
          )}
          <div className="field">
            <label htmlFor="notes">Note (facultatif)</label>
            <textarea id="notes" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
          </div>
          {submitError && <p className="error-text" role="alert" style={{ margin: '0.5rem 0 0' }}>{submitError}</p>}
          <button type="button" className="btn btn-primary" disabled={submitting || cart.length === 0 || !serviceType} onClick={() => void submitOrder()} style={{ width: '100%', minHeight: 52, marginTop: '0.5rem' }}>
            {submitting ? 'Envoi…' : 'Passer la commande'}
          </button>
        </div>
      </div>

      <style>{`
        @media (max-width: 719px) {
          .container { padding-bottom: 0; }
        }
      `}</style>
    </div>
  );
}

function LogoOrInitialsInline({ name }: { name: string }) {
  return (
    <div style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--accent-soft)', color: '#2E240A', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '1.1rem', flex: '0 0 auto' }}>
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function labelServiceType(type: ServiceType): string {
  switch (type) {
    case 'dine_in': return 'Sur place';
    case 'takeaway': return 'À emporter';
    case 'delivery': return 'Livraison';
  }
}

function labelStatus(status: string): string {
  const map: Record<string, string> = {
    received: 'Reçue',
    preparing: 'En préparation',
    ready: 'Prête',
    served: 'Servie',
    closed: 'Clôturée',
    cancelled: 'Annulée',
  };
  return map[status] ?? status;
}
