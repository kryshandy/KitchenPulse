import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTheme } from '../app/ThemeContext';
import { useNotifications } from '../app/NotificationsContext';
import { api, getErrorMessage } from '../lib/api';
import { cartCount, cartTotalXaf, clearCart, readCart, writeCart } from '../lib/cart';
import { formatXaf } from '../lib/format';
import { isValidTableToken, readTableToken, writeTableToken } from '../lib/storage';
import { rememberTrackToken } from '../lib/track';
import { useAsyncData } from '../hooks/useAsyncData';
import type { CartLine, CreatedOrder, MenuCategory, RestaurantPublic, RestaurantPublicApi, ServiceType } from '../lib/types';
import { toRestaurantPublic } from '../lib/types';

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

  useEffect(() => {
    // Thème restaurant: on ne peut appliquer que si on a les couleurs; API publique ne les expose pas.
    // On réinitialise en quittant la page.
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

  const [cart, setCart] = useState<CartLine[]>(() => readCart(slug));
  useEffect(() => {
    setCart(readCart(slug));
  }, [slug]);
  useEffect(() => {
    writeCart(slug, cart);
  }, [slug, cart]);

  const [serviceType, setServiceType] = useState<ServiceType | ''>('');
  const [guestName, setGuestName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedOrderState | null>(null);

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

  function addDish(dish: { id: string; name: string; priceXaf: number }) {
    setCart((current) => {
      const found = current.find((l) => l.dishId === dish.id);
      if (found) return current.map((l) => (l.dishId === dish.id ? { ...l, quantity: l.quantity + 1 } : l));
      return [...current, { dishId: dish.id, name: dish.name, priceXaf: dish.priceXaf, quantity: 1 }];
    });
  }

  function changeQty(dishId: string, delta: number) {
    setCart((current) =>
      current
        .map((l) => (l.dishId === dishId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    );
  }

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

  if (loading) {
    return <div className="container loading-state" aria-busy="true"><div className="spinner" aria-hidden="true" /><p>Chargement…</p></div>;
  }
  if (error || !restaurant) {
    return (
      <div className="container page-enter">
        <div className="card error-state" role="alert">
          <p>{getErrorMessage(error ?? new Error('Introuvable'))}</p>
          <button type="button" className="btn btn-secondary" onClick={() => { void restaurantQuery.reload(); void menuQuery.reload(); }}>Réessayer</button>
        </div>
      </div>
    );
  }

  if (created) {
    return (
      <div className="container page-enter stack">
        <div className="card state-card stack">
          <h1 style={{ margin: 0 }}>Commande confirmée</h1>
          <p style={{ margin: 0 }}><strong>Numéro :</strong> {created.order.number}</p>
          <p style={{ margin: 0 }}><strong>Statut :</strong> {labelStatus(created.order.status)}</p>
          <p style={{ margin: 0 }}><strong>Total :</strong> {formatXaf(created.order.totalXaf)}</p>
          <p className="muted" style={{ margin: 0 }}>Conservez le lien de suivi. Il vous permet de suivre la commande sans compte.</p>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <Link className="btn btn-primary" to={`/r/${encodeURIComponent(slug)}/suivi/${encodeURIComponent(created.order.trackToken)}`}>Suivre la commande</Link>
            <Link className="btn btn-secondary" to={`/r/${encodeURIComponent(slug)}`}>Retour au menu</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container page-enter stack">
      <div className="page-header">
        <p className="muted" style={{ margin: 0 }}><Link to="/">Restaurants</Link> / {restaurant.name}</p>
        <h1>{restaurant.name}</h1>
        <p className="muted">{restaurant.city ?? 'Ville non renseignée'}{restaurant.address ? ` · ${restaurant.address}` : ''}</p>
        {tableToken ? <p className="muted">Table détectée (QR code). Vous pouvez commander sur place.</p> : null}
      </div>

      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' }}>
        <div className="stack">
          {menu.length === 0 ? (
            <div className="card empty-state"><p className="muted" style={{ margin: 0 }}>Le menu n’est pas encore disponible.</p></div>
          ) : menu.map((category) => (
            <section key={category.id} className="card" style={{ padding: '1rem' }}>
              <h2 style={{ marginTop: 0 }}>{category.name}</h2>
              <div className="stack">
                {category.dishes.map((dish) => (
                  <div key={dish.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'flex-start', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                    <div style={{ display: 'flex', gap: '0.75rem' }}>
                      {dish.imageUrl ? (
                        <img src={dish.imageUrl} alt="" width={72} height={72} loading="lazy" style={{ width: 72, height: 72, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--border)', flex: '0 0 auto' }} />
                      ) : null}
                      <div>
                        <p style={{ margin: 0, fontWeight: 700 }}>{dish.name}</p>
                        {dish.description ? <p className="muted" style={{ margin: '0.2rem 0 0' }}>{dish.description}</p> : null}
                        <p style={{ margin: '0.35rem 0 0', fontWeight: 600 }}>{formatXaf(dish.priceXaf)}</p>
                      </div>
                    </div>
                    <button type="button" className="btn btn-secondary" onClick={() => addDish(dish)} aria-label={`Ajouter ${dish.name} au panier`}>
                      Ajouter
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="stack">
          <section className="card" style={{ padding: '1rem', position: 'sticky', top: 88 }}>
            <h2 style={{ marginTop: 0 }}>Votre commande</h2>
            {cart.length === 0 ? (
              <p className="muted">Votre panier est vide.</p>
            ) : (
              <div className="stack">
                {cart.map((line) => (
                  <div key={line.dishId} style={{ display: 'grid', gap: '0.35rem', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <span style={{ fontWeight: 600 }}>{line.name}</span>
                      <span>{formatXaf(line.priceXaf * line.quantity)}</span>
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                      <button type="button" className="btn btn-secondary" aria-label={`Retirer un ${line.name}`} onClick={() => changeQty(line.dishId, -1)} style={{ minWidth: 44 }}>-</button>
                      <span aria-label={`Quantité ${line.quantity}`}>{line.quantity}</span>
                      <button type="button" className="btn btn-secondary" aria-label={`Ajouter un ${line.name}`} onClick={() => changeQty(line.dishId, 1)} style={{ minWidth: 44 }}>+</button>
                    </div>
                  </div>
                ))}
                <p style={{ margin: 0, fontWeight: 700 }}>Total : {formatXaf(cartTotalXaf(cart))} ({cartCount(cart)} article(s))</p>
              </div>
            )}

            <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '1rem 0' }} />

            <div className="stack">
              <div className="field">
                <label htmlFor="serviceType">Mode de service</label>
                <select id="serviceType" className="select" value={serviceType} onChange={(e) => setServiceType(e.target.value as ServiceType)}>
                  {availableServiceTypes.map((type) => (
                    <option key={type} value={type}>{labelServiceType(type)}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="guestName">Nom (facultatif)</label>
                <input id="guestName" className="input" value={guestName} onChange={(e) => setGuestName(e.target.value)} autoComplete="name" />
              </div>
              {(serviceType === 'takeaway' || serviceType === 'delivery') ? (
                <div className="field">
                  <label htmlFor="contactPhone">Téléphone</label>
                  <input id="contactPhone" className="input" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} autoComplete="tel" />
                </div>
              ) : null}
              {serviceType === 'delivery' ? (
                <div className="field">
                  <label htmlFor="deliveryAddress">Adresse de livraison</label>
                  <textarea id="deliveryAddress" className="textarea" value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} />
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="notes">Note (facultatif)</label>
                <textarea id="notes" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
              </div>
              {submitError ? <p className="error-text" role="alert">{submitError}</p> : null}
              <button type="button" className="btn btn-primary" disabled={submitting || cart.length === 0} onClick={() => void submitOrder()}>
                {submitting ? 'Envoi…' : 'Passer la commande'}
              </button>
            </div>
          </section>
        </div>
      </div>

      <style>{`@media (max-width: 900px){ .container > div[style*="grid-template-columns"]{grid-template-columns: 1fr !important;} }`}</style>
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
