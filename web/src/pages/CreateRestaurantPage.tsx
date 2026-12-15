import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, getErrorMessage } from '../lib/api';
import { safePath } from '../lib/safePath';
import { useNotifications } from '../app/NotificationsContext';

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function CreateRestaurantPage() {
  const navigate = useNavigate();
  const { notify } = useNotifications();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [city, setCity] = useState('');
  const [offersDineIn, setOffersDineIn] = useState(true);
  const [offersTakeaway, setOffersTakeaway] = useState(true);
  const [offersDelivery, setOffersDelivery] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onNameChange(value: string) {
    setName(value);
    if (!slugTouched) setSlug(slugify(value));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const body = { name: name.trim(), slug: slug.trim(), city: city.trim() || undefined, offersDineIn, offersTakeaway, offersDelivery };
      const res = await api.post<{ restaurant: { slug: string } }>('/api/v1/restaurants', body, { auth: true });
      notify('success', 'Restaurant créé.');
      navigate(safePath(`/r/${encodeURIComponent(res.restaurant.slug)}`, '/compte'), { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container page-enter">
      <div className="card state-card" style={{ maxWidth: 700, margin: '0 auto' }}>
        <div className="page-header">
          <h1>Créer un restaurant</h1>
          <p className="muted">Créez votre espace restaurant. Il sera en brouillon jusqu’à activation.</p>
        </div>
        <form className="stack" onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="name">Nom du restaurant</label>
            <input id="name" className="input" value={name} onChange={(e) => onNameChange(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="slug">Lien (slug)</label>
            <input id="slug" className="input" value={slug} onChange={(e) => { setSlugTouched(true); setSlug(e.target.value); }} pattern="[a-z0-9-]{3,40}" required />
            <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>3 à 40 caractères : minuscules, chiffres, tirets.</p>
          </div>
          <div className="field">
            <label htmlFor="city">Ville (facultatif)</label>
            <input id="city" className="input" value={city} onChange={(e) => setCity(e.target.value)} />
          </div>
          <fieldset style={{ border: '1px solid var(--border)', borderRadius: 12, padding: '0.85rem' }}>
            <legend style={{ padding: '0 0.4rem' }}>Modes de service</legend>
            <div className="stack" style={{ gap: '0.5rem' }}>
              <label><input type="checkbox" checked={offersDineIn} onChange={(e) => setOffersDineIn(e.target.checked)} /> Sur place</label>
              <label><input type="checkbox" checked={offersTakeaway} onChange={(e) => setOffersTakeaway(e.target.checked)} /> À emporter</label>
              <label><input type="checkbox" checked={offersDelivery} onChange={(e) => setOffersDelivery(e.target.checked)} /> Livraison</label>
            </div>
          </fieldset>
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={loading}>{loading ? 'Création…' : 'Créer le restaurant'}</button>
        </form>
      </div>
    </div>
  );
}
